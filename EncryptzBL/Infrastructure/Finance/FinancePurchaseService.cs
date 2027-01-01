using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Purchase Invoice (voucher type 2): every bill is of the caller's branch. Saving posts the purchase, the input GST and the
    /// supplier's bill, and brings in the stock that did not come on a GRV.</summary>
    public interface IFinancePurchaseService
    {
        Task<ApiResponse<VoucherNewDto>> NewPurchase(int companyId, int locationId, int userId, DateTime? date);
        Task<ApiResponse<PurchasePageDto>> List(int companyId, int locationId, PurchaseListQueryDto q);
        Task<ApiResponse<PurchaseDto>> Get(int companyId, int locationId, int voucherId);
        /// <summary>The bill worked out (GST, charges, totals, postings); nothing saved.</summary>
        Task<ApiResponse<PurchaseComputedDto>> Compute(int companyId, int locationId, PurchaseDto dto);
        Task<ApiResponse<PurchaseSavedDto>> Save(int companyId, int locationId, int userId, string? ip, PurchaseDto dto);
        Task<ApiResponse<PurchaseSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto);
        Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId);
        Task<ApiResponse<List<PurchaseOpenLineDto>>> OpenLines(int companyId, int locationId, int partyLedgerId, int voucherId);
        /// <summary>The open projects of the branch besides General: none = no Project box.</summary>
        Task<ApiResponse<List<SalesProjectPickDto>>> Projects(int companyId, int locationId);
    }

    /// <summary>On the company database (ProjectDB/96_Finance_Purchase_Invoice.sql); GST by the engine (ProjectDB 89), stock through
    /// fin.sp_Stock_Write (ProjectDB 93).</summary>
    public sealed class FinancePurchaseService : BaseRepository, IFinancePurchaseService
    {
        public const string NotFound = "Purchase not found in this branch.";

        private readonly IFinanceVoucherService _vouchers;
        private readonly IFinanceGstService _gst;
        private readonly IFinanceService _finance;
        private readonly ApprovalGate _gate;

        public FinancePurchaseService(DbHelper db, IFinanceVoucherService vouchers, IFinanceGstService gst, IFinanceService finance) : base(db)
        {
            _vouchers = vouchers;
            _gst = gst;
            _finance = finance;
            _gate = new ApprovalGate(db);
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

        public Task<ApiResponse<VoucherNewDto>> NewPurchase(int companyId, int locationId, int userId, DateTime? date)
            => _vouchers.NewVoucher(companyId, locationId, userId, PurchaseRules.Purchase, date);

        public Task<ApiResponse<PurchasePageDto>> List(int companyId, int locationId, PurchaseListQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<PurchasePageDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new PurchaseListQueryDto();
            var take = Math.Clamp(q.Take, 1, 1000);
            var ds = await GetDataSetAsync("fin.sp_Purchase_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@ShowCancelled", q.ShowCancelled),
                In("@From", q.From?.Date), In("@To", q.To?.Date), In("@Search", q.Search?.Trim()), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            var c = ds.Tables[0].Rows.Count == 0 ? null : ds.Tables[0].Rows[0];
            var rows = ds.Tables[1].ToList<PurchaseRowDto>();
            return ApiResponse<PurchasePageDto>.Ok(new PurchasePageDto
            {
                AllCount = c == null ? 0 : Convert.ToInt32(c["AllCount"]), Total = c == null ? 0 : Convert.ToDecimal(c["Total"]),
                HasMore = rows.Count > take, Rows = rows.Take(take).ToList(),
            });
        });

        private async Task<PurchaseDto?> Read(int companyId, int voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_Purchase_Get", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) });
            var p = ds.Tables[0].ToList<PurchaseDto>().FirstOrDefault();
            if (p == null || p.VoucherTypeId != PurchaseRules.Purchase) return null;
            p.Items = ds.Tables[1].ToList<PurchaseItemDto>();
            var serials = ds.Tables[2].ToList<GrvSerialRow>().ToLookup(s => s.LineNum, s => s.SerialNo ?? "");
            foreach (var i in p.Items) i.Serials = serials[i.LineNum].ToList();
            p.Charges = ds.Tables[3].ToList<PurchaseChargeDto>();
            p.Postings = ds.Tables[4].ToList<PurchasePostingDto>();
            p.Hsn = ds.Tables[5].ToList<GstHsnRow>();
            p.Returns = await GetListAsync<GrvBillDto>("fin.sp_Purchase_Returns", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) });
            await ReadProject(companyId, p);
            return p;
        }

        /// <summary>The project of the bill; none while ProjectDB 116 has not run.</summary>
        private async Task ReadProject(int companyId, PurchaseDto p)
        {
            try
            {
                var dt = await GetDataTableByQueryAsync(
                    "SELECT v.FinProjectId, p.Name FROM fin.Voucher v JOIN fin.Project p ON p.FinProjectId = v.FinProjectId WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId",
                    new[] { In("@VoucherId", p.VoucherId), In("@CompanyId", companyId) });
                if (dt.Rows.Count == 0) return;
                p.FinProjectId = Convert.ToInt32(dt.Rows[0]["FinProjectId"]);
                p.ProjectName = dt.Rows[0]["Name"]?.ToString();
            }
            catch (SqlException ex) when (ex.Number == 207) { }
        }

        public Task<ApiResponse<List<SalesProjectPickDto>>> Projects(int companyId, int locationId) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<List<SalesProjectPickDto>>.Fail(FinanceVoucherService.NoBranch);
            // before ProjectDB 118 a purchase cannot keep a project: no box
            var dt = await GetDataTableByQueryAsync(
                "SELECT p.FinProjectId, p.Name, c.Name AS CostCentre, p.CustomerLedgerId FROM fin.Project p JOIN fin.CostCentre c ON c.CostCentreId = p.CostCentreId " +
                "WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND p.IsActive = 1 AND p.Status = 1 AND p.IsDefault = 0 AND OBJECT_ID('fin.sp_ProjectStatement') IS NOT NULL ORDER BY p.Name",
                new[] { In("@CompanyId", companyId), In("@LocationId", locationId) });
            return ApiResponse<List<SalesProjectPickDto>>.Ok(dt.ToList<SalesProjectPickDto>());
        });

        public Task<ApiResponse<PurchaseDto>> Get(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            var p = await Read(companyId, voucherId);
            return p == null || p.LocationId != locationId ? ApiResponse<PurchaseDto>.Fail(NotFound) : ApiResponse<PurchaseDto>.Ok(p);
        });

        /// <summary>Shares the charges, runs the GST engine (inward) and makes the ledger lines with the names they post to.</summary>
        private async Task<(PurchaseComputedDto? Bill, List<PurchaseLedgerLine>? Ledger, string? Problem)> Work(int companyId, int locationId, PurchaseDto dto)
        {
            var date = dto.VoucherDate!.Value.Date;
            var values = dto.Items.Select(i => PurchaseRules.LineValue(i.Qty, i.Rate, i.DiscountPct)).ToList();
            var shared = PurchaseRules.ShareCharges(values, dto.Charges);
            if (shared == null) return (null, null, "Charges are shared over the items by value: give the items a rate first.");
            var (share, costShare) = shared.Value;

            var gst = await _gst.Preview(companyId, new GstPreviewDto
            {
                LocationId = locationId, PartyLedgerId = dto.PartyLedgerId, Date = date, Side = GstEngine.Inward, PlaceOfSupply = dto.PlaceOfSupply,
                ReverseCharge = dto.IsReverseCharge, Lines = PurchaseRules.GstLines(dto.Items, values, share, dto.IsReverseCharge),
            });
            if (gst.Data == null) return (null, null, gst.Message ?? "The GST could not be worked out.");

            var ledgerIds = dto.Charges.Select(c => c.LedgerId).Append(dto.ItemLedgerId ?? 0).Where(id => id > 0).Distinct().ToList();
            var ds = await GetDataSetAsync("fin.sp_Purchase_Context", new[]
            {
                In("@CompanyId", companyId), In("@PartyLedgerId", dto.PartyLedgerId), In("@LedgerIds", JsonSerializer.Serialize(ledgerIds)),
            });
            var party = ds.Tables[0].ToList<PurchasePartyRow>().FirstOrDefault();
            var ledgers = ds.Tables[1].ToList<PurchaseLedgerRow>();
            var items = await ItemsKeepStock(companyId, dto.Items.Select(i => i.ItemId));
            var keeps = dto.Items.Select(i => items.Contains(i.ItemId)).ToList();

            var (bill, ledger) = PurchaseRules.Apply(dto, gst.Data, values, share, costShare, keeps);
            bill.DueDate = dto.DueDate?.Date ?? (dto.PartyRefDate == null ? null : dto.PartyRefDate.Value.Date.AddDays(party?.CreditDays ?? 0));

            // the names: the supplier first, then the lines in order
            string Name(PurchaseLedgerLine l)
            {
                if (l.LedgerId is > 0) return ledgers.FirstOrDefault(x => x.LedgerId == l.LedgerId)?.Name ?? $"Ledger {l.LedgerId}";
                if (l.LedgerKey == PurchaseRules.ItemsKey)
                    return (dto.ItemLedgerId is > 0 ? ledgers.FirstOrDefault(x => x.LedgerId == dto.ItemLedgerId) : ledgers.FirstOrDefault(x => x.SystemKey == "PURCHASE"))?.Name ?? "Purchase";
                return ledgers.FirstOrDefault(x => x.SystemKey == l.LedgerKey)?.Name ?? (l.LedgerKey == PurchaseRules.RcmPayable ? "GST RCM Payable" : l.LedgerKey ?? "");
            }
            var n = 1;
            if (bill.Total > 0)
                bill.Postings.Add(new PurchasePostingDto { LineNum = n++, LedgerId = dto.PartyLedgerId ?? 0, LedgerName = party?.Name, DrCr = "C", Amount = bill.Total });
            foreach (var g in ledger.GroupBy(l => (l.LedgerId, l.LedgerKey, l.DrCr)))
                bill.Postings.Add(new PurchasePostingDto { LineNum = n++, LedgerId = g.Key.LedgerId ?? 0, LedgerName = Name(g.First()), DrCr = g.Key.DrCr, Amount = g.Sum(x => x.Amount) });
            return (bill, ledger, null);
        }

        private async Task<HashSet<int>> ItemsKeepStock(int companyId, IEnumerable<int> itemIds)
        {
            var ids = itemIds.Where(i => i > 0).Distinct().ToList();
            var dt = await GetDataTableByQueryAsync(
                "SELECT ItemId FROM fin.Item WHERE CompanyId = @CompanyId AND Kind = 1 AND MaintainStock = 1 AND ItemId IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(@Ids))",
                new[] { In("@CompanyId", companyId), In("@Ids", JsonSerializer.Serialize(ids)) });
            return dt.Rows.Cast<DataRow>().Select(r => Convert.ToInt32(r["ItemId"])).ToHashSet();
        }

        public Task<ApiResponse<PurchaseComputedDto>> Compute(int companyId, int locationId, PurchaseDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<PurchaseComputedDto>.Fail("Nothing to work out.");
            if (locationId <= 0) return ApiResponse<PurchaseComputedDto>.Fail(FinanceVoucherService.NoBranch);
            dto.VoucherDate ??= Today();
            // the bill number and date are not needed to see the figures
            var refNo = dto.PartyRefNo;
            var refDate = dto.PartyRefDate;
            dto.PartyRefNo ??= "-";
            dto.PartyRefDate ??= dto.VoucherDate;
            if (dto.PartyRefDate > dto.VoucherDate) dto.PartyRefDate = dto.VoucherDate;
            if (dto.DueDate < dto.PartyRefDate) dto.DueDate = null;
            if (PurchaseRules.Prepare(dto, DateTime.MaxValue) is { } problem) return ApiResponse<PurchaseComputedDto>.Fail(problem);
            dto.PartyRefNo = refNo;
            dto.PartyRefDate = refDate;
            var (bill, _, p2) = await Work(companyId, locationId, dto);
            if (bill == null) return ApiResponse<PurchaseComputedDto>.Fail(p2 ?? "The bill could not be worked out.");
            return ApiResponse<PurchaseComputedDto>.Ok(bill, bill.Problems.Count == 0 ? "OK" : bill.Problems[0]);
        });

        /// <summary>A purchase above the amount of a rule waits for approval instead (ProjectDB 137).</summary>
        public Task<ApiResponse<PurchaseSavedDto>> Save(int companyId, int locationId, int userId, string? ip, PurchaseDto dto) => Guard(async () =>
        {
            if (dto == null || ApprovalGate.InScope) return await SaveCore(companyId, locationId, userId, ip, dto!);
            var request = dto.ApprovalId ?? 0;
            // the same bill may be waiting already, where the check of the save does not see it
            if (!dto.ConfirmDuplicate && dto.PartyLedgerId is > 0 && !string.IsNullOrWhiteSpace(dto.PartyRefNo)
                && (await _gate.Waiting(companyId, locationId, PurchaseRules.Purchase, dto.PartyLedgerId.Value, dto.PartyRefNo.Trim(), request)).FirstOrDefault() is { } same)
                return new ApiResponse<PurchaseSavedDto>
                {
                    Success = false, Data = new PurchaseSavedDto { NeedsConfirm = true },
                    Message = $"Bill {same.PartyRefNo} of this supplier, entered by {same.MadeByName}, is waiting for approval already. Save this one too?",
                };
            var call = new GateCall(companyId, locationId, userId, ip, PurchaseRules.Purchase, dto.VoucherId, request, dto.ApprovalVersion, null, JsonSerializer.Serialize(dto, ApprovalRules.Json));
            return await _gate.Run(call, () => SaveCore(companyId, locationId, userId, ip, dto), s => s.VoucherId, async id =>
                await Read(companyId, id) is not { } p ? null
                    : new GateVoucher(p.Amount, p.VoucherDate!.Value.Date, p.PartyLedgerId, p.PartyName, p.PartyRefNo, p.Narration, ApprovalRules.View(p, dto)),
                id => new PurchaseSavedDto { VoucherId = dto.VoucherId, ApprovalId = id });
        });

        private Task<ApiResponse<PurchaseSavedDto>> SaveCore(int companyId, int locationId, int userId, string? ip, PurchaseDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<PurchaseSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<PurchaseSavedDto>.Fail(FinanceVoucherService.NoBranch);
            var s = await _finance.GetSettings(companyId);
            if (!s.Success || s.Data!.Values.GetValueOrDefault("Finance.Enabled") != "1") return ApiResponse<PurchaseSavedDto>.Fail(FinanceVoucherService.NotOn);
            dto.VoucherTypeId = PurchaseRules.Purchase;
            PurchaseDto? old = null;
            if (dto.VoucherId > 0)
            {
                old = await Read(companyId, dto.VoucherId);
                if (old == null || old.LocationId != locationId) return ApiResponse<PurchaseSavedDto>.Fail(NotFound);
                if (PurchaseReturnRules.HasReturns(old.VoucherNo, old.Returns) is { } kept) return ApiResponse<PurchaseSavedDto>.Fail(kept);
            }
            if (PurchaseRules.Prepare(dto, Today()) is { } problem) return ApiResponse<PurchaseSavedDto>.Fail(problem);
            var date = dto.VoucherDate!.Value.Date;
            if (dto.FinProjectId is <= 0) dto.FinProjectId = null;
            if (dto.FinProjectId != null && dto.FinProjectId != old?.FinProjectId && (await Projects(companyId, locationId)).Data?.Any(x => x.FinProjectId == dto.FinProjectId) != true)
                return ApiResponse<PurchaseSavedDto>.Fail("Choose an open project of this branch.");

            var (bill, ledger, p2) = await Work(companyId, locationId, dto);
            if (bill == null || ledger == null) return ApiResponse<PurchaseSavedDto>.Fail(p2 ?? "The bill could not be worked out.");
            if (bill.Problems.Count > 0) return ApiResponse<PurchaseSavedDto>.Fail(bill.Problems[0]);
            if (PurchaseRules.Difference(ledger, bill.Total) != 0) return ApiResponse<PurchaseSavedDto>.Fail("The posting does not balance. Please try again.");

            var ds = await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", PurchaseRules.Purchase), In("@UserId", userId),
            });
            var series = ds.Tables[0].ToList<VoucherSeriesRow>().FirstOrDefault(x => x.SeriesId == dto.SeriesId);
            if (series == null && dto.VoucherId == 0) return ApiResponse<PurchaseSavedDto>.Fail("Choose a number series of this branch (Finance Settings › Numbering).");
            var template = series == null ? "{N}" : FinanceRules.NumberTemplate(VoucherRules.FormatOf(series, date), date);
            var period = series == null ? "ALL" : VoucherRules.PeriodKey(series.RestartOn, date);

            var values = new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", dto.VoucherId), In("@Version", dto.Version),
                In("@SeriesId", dto.SeriesId), In("@VoucherDate", date), In("@PeriodKey", period), In("@Template", template),
                In("@ManualNo", dto.VoucherId == 0 ? dto.ManualNo : null), In("@Reference", dto.Reference), In("@Narration", dto.Narration),
                In("@PartyLedgerId", dto.PartyLedgerId), In("@PartyRefNo", dto.PartyRefNo), In("@PartyRefDate", dto.PartyRefDate?.Date),
                In("@DueDate", dto.DueDate?.Date), In("@GodownId", dto.GodownId), In("@ItemLedgerId", dto.ItemLedgerId),
                In("@PlaceOfSupply", bill.PlaceOfSupply), In("@IsReverseCharge", bill.ReverseChargeTax > 0 || dto.IsReverseCharge),
                In("@Amount", bill.Total), In("@Items", PurchaseRules.ItemsJson(dto.Items)), In("@Charges", PurchaseRules.ChargesJson(dto.Charges)),
                In("@Ledger", PurchaseRules.LedgerJson(ledger)), In("@Gst", PurchaseRules.GstJson(bill.Hsn)),
                In("@ConfirmDuplicate", dto.ConfirmDuplicate), In("@UserId", userId), In("@Ip", ip),
            };
            var dt = ApprovalGate.InScope ? await GetDataTableByQueryAsync(ApprovalGate.Call("fin.sp_Purchase_Save", values), values)
                                          : await GetDataTableAsync("fin.sp_Purchase_Save", values);
            if (dt.Rows.Count == 0) return ApiResponse<PurchaseSavedDto>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1)
            {
                var ask = r["NeedsConfirm"] != DBNull.Value && Convert.ToBoolean(r["NeedsConfirm"]);
                return ask
                    ? new ApiResponse<PurchaseSavedDto> { Success = false, Message = r["Message"]?.ToString() ?? "", Data = new PurchaseSavedDto { NeedsConfirm = true } }
                    : ApiResponse<PurchaseSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            }
            var warnings = GstEngine.AfterSave(bill.Warnings).Concat(PurchaseRules.Warnings(r["Warnings"] == DBNull.Value ? null : r["Warnings"]?.ToString())).Distinct().ToList();
            // a bill that has no project and had none is saved as before
            if (dto.FinProjectId != null || old?.FinProjectId != null)
                try { await ExecuteAsync("fin.sp_Voucher_SetProject", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", Convert.ToInt32(r["Id"])), In("@FinProjectId", dto.FinProjectId) }); }
                catch (SqlException) { warnings.Insert(0, "The purchase is saved, but its project is not: open it and save again."); }
            return ApiResponse<PurchaseSavedDto>.Ok(new PurchaseSavedDto
            {
                VoucherId = Convert.ToInt32(r["Id"]), VoucherNo = r["VoucherNo"]?.ToString(), Warnings = warnings,
            }, r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<PurchaseSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<PurchaseSavedDto>.Fail(FinanceVoucherService.NoBranch);
            if (OrderRules.Reason(dto?.Reason, "Type why the purchase is cancelled.") is { } bad) return ApiResponse<PurchaseSavedDto>.Fail(bad);
            var bill = await Read(companyId, voucherId);
            if (bill == null || bill.LocationId != locationId) return ApiResponse<PurchaseSavedDto>.Fail(NotFound);
            if (PurchaseReturnRules.HasReturns(bill.VoucherNo, bill.Returns) is { } kept) return ApiResponse<PurchaseSavedDto>.Fail(kept);
            var dt = await GetDataTableAsync("fin.sp_Purchase_Cancel", new[]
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

        public Task<ApiResponse<List<PurchaseOpenLineDto>>> OpenLines(int companyId, int locationId, int partyLedgerId, int voucherId) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<List<PurchaseOpenLineDto>>.Fail(FinanceVoucherService.NoBranch);
            if (partyLedgerId <= 0) return ApiResponse<List<PurchaseOpenLineDto>>.Ok(new());
            return ApiResponse<List<PurchaseOpenLineDto>>.Ok(await GetListAsync<PurchaseOpenLineDto>("fin.sp_Purchase_OpenLines", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@PartyLedgerId", partyLedgerId), In("@VoucherId", Math.Max(0, voucherId)),
            }));
        });
    }
}
