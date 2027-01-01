using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Sales Return (Credit Note with items, voucher type 7): every return is of the caller's branch. Saving brings the stock
    /// back, debits the sales and output GST and credits the customer (taken off its invoices, the rest On account).</summary>
    public interface IFinanceSalesReturnService
    {
        Task<ApiResponse<VoucherNewDto>> NewReturn(int companyId, int locationId, int userId, DateTime? date);
        Task<ApiResponse<SalesReturnPageDto>> List(int companyId, int locationId, PurchaseListQueryDto q);
        Task<ApiResponse<SalesReturnDto>> Get(int companyId, int locationId, int voucherId);
        /// <summary>The return worked out (GST at the invoice's rates, totals, postings, the customer's balance); nothing saved.</summary>
        Task<ApiResponse<SalesInvoiceComputedDto>> Compute(int companyId, int locationId, SalesReturnDto dto);
        Task<ApiResponse<PurchaseSavedDto>> Save(int companyId, int locationId, int userId, string? ip, SalesReturnDto dto);
        Task<ApiResponse<PurchaseSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto);
        Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId);
        Task<ApiResponse<SalesReturnableDto>> Returnable(int companyId, int locationId, int partyLedgerId, int voucherId, int? invoiceId);
        /// <summary>The customer's open bills at the branch (what it owes; Alt+B), without this return.</summary>
        Task<ApiResponse<PartyOpenBillsDto>> OpenBills(int companyId, int locationId, int partyLedgerId, int voucherId);
    }

    /// <summary>On the company database (ProjectDB/100_Finance_Sales_Return.sql); GST by the engine (ProjectDB 89), stock through
    /// fin.sp_Stock_Write (ProjectDB 93).</summary>
    public sealed class FinanceSalesReturnService : BaseRepository, IFinanceSalesReturnService
    {
        public const string NotFound = "Sales return not found in this branch.";

        private readonly IFinanceVoucherService _vouchers;
        private readonly IFinanceGstService _gst;
        private readonly IFinanceService _finance;

        public FinanceSalesReturnService(DbHelper db, IFinanceVoucherService vouchers, IFinanceGstService gst, IFinanceService finance) : base(db)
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
            => _vouchers.NewVoucher(companyId, locationId, userId, SalesReturnRules.CreditNote, date);

        public Task<ApiResponse<SalesReturnPageDto>> List(int companyId, int locationId, PurchaseListQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<SalesReturnPageDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new PurchaseListQueryDto();
            var take = Math.Clamp(q.Take, 1, 1000);
            var ds = await GetDataSetAsync("fin.sp_SalesReturn_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@ShowCancelled", q.ShowCancelled),
                In("@From", q.From?.Date), In("@To", q.To?.Date), In("@Search", q.Search?.Trim()), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            var c = ds.Tables[0].Rows.Count == 0 ? null : ds.Tables[0].Rows[0];
            var rows = ds.Tables[1].ToList<SalesReturnRowDto>();
            return ApiResponse<SalesReturnPageDto>.Ok(new SalesReturnPageDto
            {
                AllCount = c == null ? 0 : Convert.ToInt32(c["AllCount"]), Total = c == null ? 0 : Convert.ToDecimal(c["Total"]),
                HasMore = rows.Count > take, Rows = rows.Take(take).ToList(),
            });
        });

        private async Task<SalesReturnDto?> Read(int companyId, int voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_SalesReturn_Get", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) });
            var p = ds.Tables[0].ToList<SalesReturnDto>().FirstOrDefault();
            if (p == null || p.VoucherTypeId != SalesReturnRules.CreditNote || !p.HasItems) return null;
            p.Items = ds.Tables[1].ToList<SalesItemDto>();
            var serials = ds.Tables[2].ToList<GrvSerialRow>().ToLookup(s => s.LineNum, s => s.SerialNo ?? "");
            foreach (var i in p.Items) i.Serials = serials[i.LineNum].ToList();
            p.Postings = ds.Tables[3].ToList<PurchasePostingDto>();
            p.Hsn = ds.Tables[4].ToList<GstHsnRow>();
            p.Allocations = ds.Tables[5].ToList<ReturnAllocationDto>();
            return p;
        }

        public Task<ApiResponse<SalesReturnDto>> Get(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            var p = await Read(companyId, voucherId);
            return p == null || p.LocationId != locationId ? ApiResponse<SalesReturnDto>.Fail(NotFound) : ApiResponse<SalesReturnDto>.Ok(p);
        });

        /// <summary>The invoice lines the return lines come back on (what they keep: unit, rate, discount, GST rate, batch).</summary>
        private async Task<Dictionary<int, SalesReturnSourceLine>> Sources(int companyId, IEnumerable<int?> ids)
        {
            var list = ids.Where(i => i is > 0).Select(i => i!.Value).Distinct().ToList();
            if (list.Count == 0) return new();
            var dt = await GetDataTableByQueryAsync(
                "SELECT x.VoucherItemId, x.ItemId, x.UnitId, x.Factor, x.Rate, ISNULL(x.RateIncludesGst, t.RatesIncludeGst) AS RateIncludesGst, x.DiscountPct, x.GstRate, x.BatchNo " +
                "FROM fin.VoucherItem x JOIN fin.Voucher v ON v.VoucherId = x.VoucherId JOIN fin.Item t ON t.ItemId = x.ItemId " +
                "WHERE x.CompanyId = @CompanyId AND v.VoucherTypeId = 1 AND x.VoucherItemId IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(@Ids))",
                new[] { In("@CompanyId", companyId), In("@Ids", JsonSerializer.Serialize(list)) });
            return dt.ToList<SalesReturnSourceLine>().ToDictionary(s => s.VoucherItemId);
        }

        /// <summary>Runs the GST engine (outward), keeps the invoice's rates and makes the ledger lines (the sale's, the other way round)
        /// with the names they post to; the customer's balance before and after.</summary>
        private async Task<(SalesInvoiceComputedDto? Bill, List<PurchaseLedgerLine>? Ledger, string? Problem)> Work(int companyId, int locationId, SalesReturnDto dto)
        {
            var date = dto.VoucherDate!.Value.Date;
            var sources = await Sources(companyId, dto.Items.Select(i => i.SourceItemId));
            for (var n = 0; n < dto.Items.Count; n++)
            {
                var i = dto.Items[n];
                if (SalesReturnRules.TakeFromInvoice(i, n + 1, i.SourceItemId is { } s ? sources.GetValueOrDefault(s) : null) is { } bad) return (null, null, bad);
            }
            var lines = SalesInvoiceRules.GstLines(dto.Items);
            var rates = SalesReturnRules.InvoiceRates(dto.Items, sources);
            foreach (var l in lines)
                if (l.Key != null && rates.TryGetValue(l.Key, out var r)) l.GstRateChoice = r;

            var gst = await _gst.Preview(companyId, new GstPreviewDto
            {
                LocationId = locationId, PartyLedgerId = dto.PartyLedgerId, Date = date, Side = GstEngine.Outward, PlaceOfSupply = dto.PlaceOfSupply, Lines = lines,
            });
            if (gst.Data == null) return (null, null, gst.Message ?? "The GST could not be worked out.");
            PurchaseReturnRules.KeepBillRates(gst.Data, rates);

            var ds = await GetDataSetAsync("fin.sp_SalesInvoice_Context", new[]
            {
                In("@CompanyId", companyId), In("@PartyLedgerId", dto.PartyLedgerId),
                In("@LedgerIds", JsonSerializer.Serialize(new[] { dto.ItemLedgerId ?? 0 }.Where(i => i > 0))),
                In("@ExcludeVoucherId", dto.VoucherId > 0 ? dto.VoucherId : null),
            });
            var party = ds.Tables[0].ToList<SalesPartyDto>().FirstOrDefault();
            var ledgers = ds.Tables[1].ToList<PurchaseLedgerRow>();

            var zero = dto.Items.Select(_ => 0m).ToList();
            var (bill, posted) = SalesInvoiceRules.Apply(dto, gst.Data, gst.Data, zero);
            var ledger = SalesReturnRules.Reverse(posted);
            foreach (var i in dto.Items) i.StockValue = null;   // the procedure brings it back in at the cost it went out at
            bill.DueDate = null;
            bill.Balance = party?.Balance ?? 0;
            bill.BalanceAfter = SalesReturnRules.BalanceAfter(bill.Balance, bill.Total);
            bill.CreditLimit = null;

            string Name(PurchaseLedgerLine l)
            {
                if (l.LedgerId is > 0) return ledgers.FirstOrDefault(x => x.LedgerId == l.LedgerId)?.Name ?? $"Ledger {l.LedgerId}";
                if (l.LedgerKey == PurchaseRules.ItemsKey)
                    return (dto.ItemLedgerId is > 0 ? ledgers.FirstOrDefault(x => x.LedgerId == dto.ItemLedgerId) : ledgers.FirstOrDefault(x => x.SystemKey == "SALES"))?.Name ?? "Sales";
                return ledgers.FirstOrDefault(x => x.SystemKey == l.LedgerKey)?.Name ?? l.LedgerKey ?? "";
            }
            var n2 = 1;
            if (bill.Total > 0)
                bill.Postings.Add(new PurchasePostingDto { LineNum = n2++, LedgerId = dto.PartyLedgerId ?? 0, LedgerName = party?.Name, DrCr = "C", Amount = bill.Total });
            foreach (var g in ledger.GroupBy(l => (l.LedgerId, l.LedgerKey, l.DrCr)))
                bill.Postings.Add(new PurchasePostingDto { LineNum = n2++, LedgerId = g.Key.LedgerId ?? 0, LedgerName = Name(g.First()), DrCr = g.Key.DrCr, Amount = g.Sum(x => x.Amount) });
            return (bill, ledger, null);
        }

        public Task<ApiResponse<SalesInvoiceComputedDto>> Compute(int companyId, int locationId, SalesReturnDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<SalesInvoiceComputedDto>.Fail("Nothing to work out.");
            if (locationId <= 0) return ApiResponse<SalesInvoiceComputedDto>.Fail(FinanceVoucherService.NoBranch);
            dto.VoucherDate ??= Today();
            dto.NoteReason ??= PurchaseReturnRules.GoodsReturned;   // the reason is not needed to see the figures
            if (dto.PartyRefDate > dto.VoucherDate) dto.PartyRefDate = null;
            if (SalesReturnRules.Prepare(dto, DateTime.MaxValue) is { } problem) return ApiResponse<SalesInvoiceComputedDto>.Fail(problem);
            var (bill, _, p2) = await Work(companyId, locationId, dto);
            if (bill == null) return ApiResponse<SalesInvoiceComputedDto>.Fail(p2 ?? "The return could not be worked out.");
            return ApiResponse<SalesInvoiceComputedDto>.Ok(bill, bill.Problems.Count == 0 ? "OK" : bill.Problems[0]);
        });

        public Task<ApiResponse<PurchaseSavedDto>> Save(int companyId, int locationId, int userId, string? ip, SalesReturnDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<PurchaseSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<PurchaseSavedDto>.Fail(FinanceVoucherService.NoBranch);
            var s = await _finance.GetSettings(companyId);
            if (!s.Success || s.Data!.Values.GetValueOrDefault("Finance.Enabled") != "1") return ApiResponse<PurchaseSavedDto>.Fail(FinanceVoucherService.NotOn);
            dto.VoucherTypeId = SalesReturnRules.CreditNote;
            if (dto.VoucherId > 0)
            {
                var old = await Read(companyId, dto.VoucherId);
                if (old == null || old.LocationId != locationId) return ApiResponse<PurchaseSavedDto>.Fail(NotFound);
            }
            if (SalesReturnRules.Prepare(dto, Today()) is { } problem) return ApiResponse<PurchaseSavedDto>.Fail(problem);
            var date = dto.VoucherDate!.Value.Date;

            var (bill, ledger, p2) = await Work(companyId, locationId, dto);
            if (bill == null || ledger == null) return ApiResponse<PurchaseSavedDto>.Fail(p2 ?? "The return could not be worked out.");
            if (bill.Problems.Count > 0) return ApiResponse<PurchaseSavedDto>.Fail(bill.Problems[0]);
            if (bill.Total <= 0) return ApiResponse<PurchaseSavedDto>.Fail("The return amount must be above 0.");
            if (SalesReturnRules.Difference(ledger, bill.Total) != 0) return ApiResponse<PurchaseSavedDto>.Fail("The posting does not balance. Please try again.");

            var ds = await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", SalesReturnRules.CreditNote), In("@UserId", userId),
            });
            var series = ds.Tables[0].ToList<VoucherSeriesRow>().FirstOrDefault(x => x.SeriesId == dto.SeriesId);
            if (series == null && dto.VoucherId == 0) return ApiResponse<PurchaseSavedDto>.Fail("Choose a number series of this branch (Finance Settings › Numbering).");
            var template = series == null ? "{N}" : FinanceRules.NumberTemplate(VoucherRules.FormatOf(series, date), date);
            var period = series == null ? "ALL" : VoucherRules.PeriodKey(series.RestartOn, date);

            var dt = await GetDataTableAsync("fin.sp_SalesReturn_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", dto.VoucherId), In("@Version", dto.Version),
                In("@SeriesId", dto.SeriesId), In("@VoucherDate", date), In("@PeriodKey", period), In("@Template", template),
                In("@ManualNo", dto.VoucherId == 0 ? dto.ManualNo : null), In("@Reference", dto.Reference), In("@Narration", dto.Narration),
                In("@PartyLedgerId", dto.PartyLedgerId), In("@PartyRefNo", dto.PartyRefNo), In("@PartyRefDate", dto.PartyRefDate?.Date),
                In("@NoteReason", dto.NoteReason), In("@GodownId", dto.GodownId), In("@ItemLedgerId", dto.ItemLedgerId),
                In("@PlaceOfSupply", bill.PlaceOfSupply), In("@Amount", bill.Total), In("@Items", SalesReturnRules.ItemsJson(dto.Items)),
                In("@Ledger", PurchaseRules.LedgerJson(ledger)), In("@Gst", PurchaseRules.GstJson(bill.Hsn)),
                In("@Allocations", PurchaseReturnRules.AllocationsJson(dto.Allocations)), In("@UserId", userId), In("@Ip", ip),
            });
            if (dt.Rows.Count == 0) return ApiResponse<PurchaseSavedDto>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<PurchaseSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            var warnings = GstEngine.AfterSave(bill.Warnings).Concat(PurchaseRules.Warnings(r["Warnings"] == DBNull.Value ? null : r["Warnings"]?.ToString())).Distinct().ToList();
            // the project of its invoice (ProjectDB 116); the Gross Profit report reads it from the invoice anyway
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
            var dt = await GetDataTableAsync("fin.sp_SalesReturn_Cancel", new[]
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
            => _vouchers.OpenBills(companyId, locationId, partyLedgerId, "D", voucherId > 0 ? voucherId : null);

        public Task<ApiResponse<SalesReturnableDto>> Returnable(int companyId, int locationId, int partyLedgerId, int voucherId, int? invoiceId) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<SalesReturnableDto>.Fail(FinanceVoucherService.NoBranch);
            if (partyLedgerId <= 0) return ApiResponse<SalesReturnableDto>.Ok(new());
            var ds = await GetDataSetAsync("fin.sp_SalesReturn_Returnable", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@PartyLedgerId", partyLedgerId), In("@VoucherId", Math.Max(0, voucherId)),
                In("@InvoiceId", invoiceId is > 0 ? invoiceId : null),
            });
            return ApiResponse<SalesReturnableDto>.Ok(new SalesReturnableDto
            {
                Lines = ds.Tables[0].ToList<SalesReturnableLineDto>(), Serials = ds.Tables[1].ToList<SalesReturnableSerialDto>(),
            });
        });
    }
}
