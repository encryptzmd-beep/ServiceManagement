using System.Data;
using System.Globalization;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Purchase Return (Debit Note with items, voucher type 8): every return is of the caller's branch. Saving takes the stock
    /// out, credits the purchase and input GST and debits the supplier (taken off its bills, the rest On account).</summary>
    public interface IFinancePurchaseReturnService
    {
        Task<ApiResponse<VoucherNewDto>> NewReturn(int companyId, int locationId, int userId, DateTime? date);
        Task<ApiResponse<PurchaseReturnPageDto>> List(int companyId, int locationId, PurchaseListQueryDto q);
        Task<ApiResponse<PurchaseReturnDto>> Get(int companyId, int locationId, int voucherId);
        /// <summary>The return worked out (GST at the bill's rates, totals, postings); nothing saved.</summary>
        Task<ApiResponse<PurchaseComputedDto>> Compute(int companyId, int locationId, PurchaseReturnDto dto);
        Task<ApiResponse<PurchaseSavedDto>> Save(int companyId, int locationId, int userId, string? ip, PurchaseReturnDto dto);
        Task<ApiResponse<PurchaseSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto);
        Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId);
        Task<ApiResponse<PurchaseReturnableDto>> Returnable(int companyId, int locationId, int partyLedgerId, int voucherId, int? billId);
        /// <summary>The supplier's open bills at the branch (what the tenant owes; Alt+B), without this return.</summary>
        Task<ApiResponse<PartyOpenBillsDto>> OpenBills(int companyId, int locationId, int partyLedgerId, int voucherId);
    }

    /// <summary>On the company database (ProjectDB/97_Finance_Purchase_Return.sql); GST by the engine (ProjectDB 89), stock through
    /// fin.sp_Stock_Write (ProjectDB 93).</summary>
    public sealed class FinancePurchaseReturnService : BaseRepository, IFinancePurchaseReturnService
    {
        public const string NotFound = "Purchase return not found in this branch.";

        private readonly IFinanceVoucherService _vouchers;
        private readonly IFinanceGstService _gst;
        private readonly IFinanceService _finance;

        public FinancePurchaseReturnService(DbHelper db, IFinanceVoucherService vouchers, IFinanceGstService gst, IFinanceService finance) : base(db)
        {
            _vouchers = vouchers;
            _gst = gst;
            _finance = finance;
        }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 51000 || ex.Number == StockRules.RefusalNumber) { return ApiResponse<T>.Fail(ex.Message); }   // books lock, stock refusal
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("That number is already used. Save again."); }
        }

        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        public Task<ApiResponse<VoucherNewDto>> NewReturn(int companyId, int locationId, int userId, DateTime? date)
            => _vouchers.NewVoucher(companyId, locationId, userId, PurchaseReturnRules.DebitNote, date);

        public Task<ApiResponse<PurchaseReturnPageDto>> List(int companyId, int locationId, PurchaseListQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<PurchaseReturnPageDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new PurchaseListQueryDto();
            var take = Math.Clamp(q.Take, 1, 1000);
            var ds = await GetDataSetAsync("fin.sp_PurchaseReturn_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@ShowCancelled", q.ShowCancelled),
                In("@From", q.From?.Date), In("@To", q.To?.Date), In("@Search", q.Search?.Trim()), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            var c = ds.Tables[0].Rows.Count == 0 ? null : ds.Tables[0].Rows[0];
            var rows = ds.Tables[1].ToList<PurchaseReturnRowDto>();
            return ApiResponse<PurchaseReturnPageDto>.Ok(new PurchaseReturnPageDto
            {
                AllCount = c == null ? 0 : Convert.ToInt32(c["AllCount"]), Total = c == null ? 0 : Convert.ToDecimal(c["Total"]),
                HasMore = rows.Count > take, Rows = rows.Take(take).ToList(),
            });
        });

        private async Task<PurchaseReturnDto?> Read(int companyId, int voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_PurchaseReturn_Get", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) });
            var p = ds.Tables[0].ToList<PurchaseReturnDto>().FirstOrDefault();
            if (p == null || p.VoucherTypeId != PurchaseReturnRules.DebitNote || !p.HasItems) return null;
            p.Items = ds.Tables[1].ToList<PurchaseItemDto>();
            var serials = ds.Tables[2].ToList<GrvSerialRow>().ToLookup(s => s.LineNum, s => s.SerialNo ?? "");
            foreach (var i in p.Items) i.Serials = serials[i.LineNum].ToList();
            p.Postings = ds.Tables[3].ToList<PurchasePostingDto>();
            p.Hsn = ds.Tables[4].ToList<GstHsnRow>();
            p.Allocations = ds.Tables[5].ToList<ReturnAllocationDto>();
            return p;
        }

        public Task<ApiResponse<PurchaseReturnDto>> Get(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            var p = await Read(companyId, voucherId);
            return p == null || p.LocationId != locationId ? ApiResponse<PurchaseReturnDto>.Fail(NotFound) : ApiResponse<PurchaseReturnDto>.Ok(p);
        });

        /// <summary>The bill lines the return lines go back on (what they keep: unit, rate, discount, GST rate).</summary>
        private async Task<Dictionary<int, ReturnSourceLine>> Sources(int companyId, IEnumerable<int?> ids)
        {
            var list = ids.Where(i => i is > 0).Select(i => i!.Value).Distinct().ToList();
            if (list.Count == 0) return new();
            var dt = await GetDataTableByQueryAsync(
                "SELECT x.VoucherItemId, x.ItemId, x.UnitId, x.Factor, x.Rate, x.DiscountPct, x.GstRate FROM fin.VoucherItem x JOIN fin.Voucher v ON v.VoucherId = x.VoucherId " +
                "WHERE x.CompanyId = @CompanyId AND v.VoucherTypeId = 2 AND x.VoucherItemId IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(@Ids))",
                new[] { In("@CompanyId", companyId), In("@Ids", JsonSerializer.Serialize(list)) });
            return dt.ToList<ReturnSourceLine>().ToDictionary(s => s.VoucherItemId);
        }

        /// <summary>Runs the GST engine (inward), keeps the bill's rates and makes the ledger lines with the names they post to.</summary>
        private async Task<(PurchaseComputedDto? Bill, List<PurchaseLedgerLine>? Ledger, string? Problem)> Work(int companyId, int locationId, PurchaseReturnDto dto)
        {
            var date = dto.VoucherDate!.Value.Date;
            var sources = await Sources(companyId, dto.Items.Select(i => i.SourceItemId));
            for (var n = 0; n < dto.Items.Count; n++)
            {
                var i = dto.Items[n];
                if (PurchaseReturnRules.TakeFromBill(i, n + 1, i.SourceItemId is { } s ? sources.GetValueOrDefault(s) : null) is { } bad) return (null, null, bad);
            }
            var values = dto.Items.Select(i => PurchaseRules.LineValue(i.Qty, i.Rate, i.DiscountPct)).ToList();
            var zero = dto.Items.Select(_ => 0m).ToList();
            var lines = PurchaseRules.GstLines(dto.Items, values, zero, dto.IsReverseCharge);
            var billRates = new Dictionary<string, decimal>();
            for (var n = 0; n < dto.Items.Count; n++)
                if (dto.Items[n].SourceItemId is { } s && sources.TryGetValue(s, out var src) && src.GstRate is { } rate)
                {
                    lines[n].GstRateChoice = rate;
                    billRates[n.ToString(CultureInfo.InvariantCulture)] = rate;
                }

            var gst = await _gst.Preview(companyId, new GstPreviewDto
            {
                LocationId = locationId, PartyLedgerId = dto.PartyLedgerId, Date = date, Side = GstEngine.Inward, PlaceOfSupply = dto.PlaceOfSupply,
                ReverseCharge = dto.IsReverseCharge, Lines = lines,
            });
            if (gst.Data == null) return (null, null, gst.Message ?? "The GST could not be worked out.");
            PurchaseReturnRules.KeepBillRates(gst.Data, billRates);

            var ledgerIds = new[] { dto.ItemLedgerId ?? 0 }.Where(id => id > 0).ToList();
            var ds = await GetDataSetAsync("fin.sp_Purchase_Context", new[]
            {
                In("@CompanyId", companyId), In("@PartyLedgerId", dto.PartyLedgerId), In("@LedgerIds", JsonSerializer.Serialize(ledgerIds)),
            });
            var party = ds.Tables[0].ToList<PurchasePartyRow>().FirstOrDefault();
            var ledgers = ds.Tables[1].ToList<PurchaseLedgerRow>();

            var (bill, posted) = PurchaseRules.Apply(dto, gst.Data, values, zero, zero, dto.Items.Select(_ => false).ToList());
            var ledger = PurchaseReturnRules.Reverse(posted);
            foreach (var i in dto.Items) i.StockValue = null;   // a bill line goes out at its cost in (the procedure), a typed one is costed later

            string Name(PurchaseLedgerLine l)
            {
                if (l.LedgerId is > 0) return ledgers.FirstOrDefault(x => x.LedgerId == l.LedgerId)?.Name ?? $"Ledger {l.LedgerId}";
                if (l.LedgerKey == PurchaseRules.ItemsKey)
                    return (dto.ItemLedgerId is > 0 ? ledgers.FirstOrDefault(x => x.LedgerId == dto.ItemLedgerId) : ledgers.FirstOrDefault(x => x.SystemKey == "PURCHASE"))?.Name ?? "Purchase";
                return ledgers.FirstOrDefault(x => x.SystemKey == l.LedgerKey)?.Name ?? (l.LedgerKey == PurchaseRules.RcmPayable ? "GST RCM Payable" : l.LedgerKey ?? "");
            }
            var n2 = 1;
            if (bill.Total > 0)
                bill.Postings.Add(new PurchasePostingDto { LineNum = n2++, LedgerId = dto.PartyLedgerId ?? 0, LedgerName = party?.Name, DrCr = "D", Amount = bill.Total });
            foreach (var g in ledger.GroupBy(l => (l.LedgerId, l.LedgerKey, l.DrCr)))
                bill.Postings.Add(new PurchasePostingDto { LineNum = n2++, LedgerId = g.Key.LedgerId ?? 0, LedgerName = Name(g.First()), DrCr = g.Key.DrCr, Amount = g.Sum(x => x.Amount) });
            return (bill, ledger, null);
        }

        public Task<ApiResponse<PurchaseComputedDto>> Compute(int companyId, int locationId, PurchaseReturnDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<PurchaseComputedDto>.Fail("Nothing to work out.");
            if (locationId <= 0) return ApiResponse<PurchaseComputedDto>.Fail(FinanceVoucherService.NoBranch);
            dto.VoucherDate ??= Today();
            dto.NoteReason ??= PurchaseReturnRules.GoodsReturned;   // the reason is not needed to see the figures
            if (PurchaseReturnRules.Prepare(dto, DateTime.MaxValue) is { } problem) return ApiResponse<PurchaseComputedDto>.Fail(problem);
            var (bill, _, p2) = await Work(companyId, locationId, dto);
            if (bill == null) return ApiResponse<PurchaseComputedDto>.Fail(p2 ?? "The return could not be worked out.");
            return ApiResponse<PurchaseComputedDto>.Ok(bill, bill.Problems.Count == 0 ? "OK" : bill.Problems[0]);
        });

        public Task<ApiResponse<PurchaseSavedDto>> Save(int companyId, int locationId, int userId, string? ip, PurchaseReturnDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<PurchaseSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<PurchaseSavedDto>.Fail(FinanceVoucherService.NoBranch);
            var s = await _finance.GetSettings(companyId);
            if (!s.Success || s.Data!.Values.GetValueOrDefault("Finance.Enabled") != "1") return ApiResponse<PurchaseSavedDto>.Fail(FinanceVoucherService.NotOn);
            dto.VoucherTypeId = PurchaseReturnRules.DebitNote;
            if (dto.VoucherId > 0)
            {
                var old = await Read(companyId, dto.VoucherId);
                if (old == null || old.LocationId != locationId) return ApiResponse<PurchaseSavedDto>.Fail(NotFound);
            }
            if (PurchaseReturnRules.Prepare(dto, Today()) is { } problem) return ApiResponse<PurchaseSavedDto>.Fail(problem);
            var date = dto.VoucherDate!.Value.Date;

            var (bill, ledger, p2) = await Work(companyId, locationId, dto);
            if (bill == null || ledger == null) return ApiResponse<PurchaseSavedDto>.Fail(p2 ?? "The return could not be worked out.");
            if (bill.Problems.Count > 0) return ApiResponse<PurchaseSavedDto>.Fail(bill.Problems[0]);
            if (bill.Total <= 0) return ApiResponse<PurchaseSavedDto>.Fail("The return amount must be above 0.");
            if (PurchaseReturnRules.Difference(ledger, bill.Total) != 0) return ApiResponse<PurchaseSavedDto>.Fail("The posting does not balance. Please try again.");

            var ds = await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", PurchaseReturnRules.DebitNote), In("@UserId", userId),
            });
            var series = ds.Tables[0].ToList<VoucherSeriesRow>().FirstOrDefault(x => x.SeriesId == dto.SeriesId);
            if (series == null && dto.VoucherId == 0) return ApiResponse<PurchaseSavedDto>.Fail("Choose a number series of this branch (Finance Settings › Numbering).");
            var template = series == null ? "{N}" : FinanceRules.NumberTemplate(VoucherRules.FormatOf(series, date), date);
            var period = series == null ? "ALL" : VoucherRules.PeriodKey(series.RestartOn, date);

            var dt = await GetDataTableAsync("fin.sp_PurchaseReturn_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", dto.VoucherId), In("@Version", dto.Version),
                In("@SeriesId", dto.SeriesId), In("@VoucherDate", date), In("@PeriodKey", period), In("@Template", template),
                In("@ManualNo", dto.VoucherId == 0 ? dto.ManualNo : null), In("@Reference", dto.Reference), In("@Narration", dto.Narration),
                In("@PartyLedgerId", dto.PartyLedgerId), In("@PartyRefNo", dto.PartyRefNo), In("@PartyRefDate", dto.PartyRefDate?.Date),
                In("@NoteReason", dto.NoteReason), In("@GodownId", dto.GodownId), In("@ItemLedgerId", dto.ItemLedgerId),
                In("@PlaceOfSupply", bill.PlaceOfSupply), In("@IsReverseCharge", bill.ReverseChargeTax > 0 || dto.IsReverseCharge),
                In("@Amount", bill.Total), In("@Items", PurchaseReturnRules.ItemsJson(dto.Items)),
                In("@Ledger", PurchaseRules.LedgerJson(ledger)), In("@Gst", PurchaseRules.GstJson(bill.Hsn)),
                In("@Allocations", PurchaseReturnRules.AllocationsJson(dto.Allocations)), In("@UserId", userId), In("@Ip", ip),
            });
            if (dt.Rows.Count == 0) return ApiResponse<PurchaseSavedDto>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<PurchaseSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            var warnings = GstEngine.AfterSave(bill.Warnings).Concat(PurchaseRules.Warnings(r["Warnings"] == DBNull.Value ? null : r["Warnings"]?.ToString())).Distinct().ToList();
            // the project of its bill (ProjectDB 118): its services come off the project
            try { await ExecuteAsync("fin.sp_Voucher_SetProject", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", Convert.ToInt32(r["Id"])) }); }
            catch (SqlException) { }
            return ApiResponse<PurchaseSavedDto>.Ok(new PurchaseSavedDto
            {
                VoucherId = Convert.ToInt32(r["Id"]), VoucherNo = r["VoucherNo"]?.ToString(), Warnings = warnings,
            }, r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<PurchaseSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<PurchaseSavedDto>.Fail(FinanceVoucherService.NoBranch);
            if (OrderRules.Reason(dto?.Reason, "Type why the return is cancelled.") is { } bad) return ApiResponse<PurchaseSavedDto>.Fail(bad);
            var dt = await GetDataTableAsync("fin.sp_PurchaseReturn_Cancel", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId), In("@Version", dto!.Version),
                In("@Reason", dto.Reason!.Trim()), In("@UserId", userId), In("@Ip", ip),
            });
            if (dt.Rows.Count == 0) return ApiResponse<PurchaseSavedDto>.Fail("Could not cancel. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<PurchaseSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            return ApiResponse<PurchaseSavedDto>.Ok(new PurchaseSavedDto
            {
                VoucherId = voucherId, Warnings = PurchaseRules.Warnings(r["Warnings"] == DBNull.Value ? null : r["Warnings"]?.ToString()),
            }, r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            var p = await Read(companyId, voucherId);
            if (p == null || p.LocationId != locationId) return ApiResponse<List<VoucherAuditDto>>.Fail(NotFound);
            return ApiResponse<List<VoucherAuditDto>>.Ok(await GetListAsync<VoucherAuditDto>("fin.sp_Voucher_History",
                new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) }));
        });

        public Task<ApiResponse<PartyOpenBillsDto>> OpenBills(int companyId, int locationId, int partyLedgerId, int voucherId)
            => _vouchers.OpenBills(companyId, locationId, partyLedgerId, "C", voucherId > 0 ? voucherId : null);

        public Task<ApiResponse<PurchaseReturnableDto>> Returnable(int companyId, int locationId, int partyLedgerId, int voucherId, int? billId) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<PurchaseReturnableDto>.Fail(FinanceVoucherService.NoBranch);
            if (partyLedgerId <= 0) return ApiResponse<PurchaseReturnableDto>.Ok(new());
            var ds = await GetDataSetAsync("fin.sp_PurchaseReturn_Returnable", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@PartyLedgerId", partyLedgerId), In("@VoucherId", Math.Max(0, voucherId)),
                In("@BillId", billId is > 0 ? billId : null),
            });
            return ApiResponse<PurchaseReturnableDto>.Ok(new PurchaseReturnableDto
            {
                Lines = ds.Tables[0].ToList<ReturnableLineDto>(), Serials = ds.Tables[1].ToList<ReturnableSerialDto>(),
            });
        });
    }
}
