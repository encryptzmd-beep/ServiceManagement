using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Sales Invoice (voucher type 1): every invoice is of the caller's branch. Saving posts the sale, the output GST and the
    /// customer's bill, takes the stock out, and saves the money received with it as a linked receipt.</summary>
    public interface IFinanceSalesInvoiceService
    {
        Task<ApiResponse<VoucherNewDto>> NewInvoice(int companyId, int locationId, int userId, DateTime? date);
        Task<ApiResponse<SalesInvoicePageDto>> List(int companyId, int locationId, SalesInvoiceListQueryDto q);
        Task<ApiResponse<SalesInvoiceDto>> Get(int companyId, int locationId, int voucherId);
        /// <summary>The invoice worked out (GST, charges, totals, postings, credit); nothing saved.</summary>
        Task<ApiResponse<SalesInvoiceComputedDto>> Compute(int companyId, int locationId, SalesInvoiceDto dto);
        Task<ApiResponse<SalesInvoiceSavedDto>> Save(int companyId, int locationId, int userId, string? ip, SalesInvoiceDto dto);
        Task<ApiResponse<SalesInvoiceSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto);
        Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId);
        /// <summary>The customer: credit limit, balance at all branches (without <paramref name="voucherId"/> and its receipt), ship-to addresses.</summary>
        Task<ApiResponse<SalesPartyDto>> Party(int companyId, int partyLedgerId, int voucherId);
        /// <summary>What a line takes of an item: its rate (price lists, then the item's), batches and serial numbers in stock at the branch, the customer's last rate.</summary>
        Task<ApiResponse<SalesItemInfoDto>> ItemInfo(int companyId, int locationId, int itemId, int? partyLedgerId, int voucherId, DateTime? date, decimal? qty);
        /// <summary>The active salesmen of the branch (for the invoice header).</summary>
        Task<ApiResponse<List<SalesmanPickDto>>> Salesmen(int companyId, int locationId);
        /// <summary>The open projects of the branch besides General (ProjectDB 116); empty = no Project box.</summary>
        Task<ApiResponse<List<SalesProjectPickDto>>> Projects(int companyId, int locationId);
    }

    /// <summary>On the company database (ProjectDB/98_Finance_Sales_Invoice.sql); GST by the engine (ProjectDB 89), stock through
    /// fin.sp_Stock_Write (ProjectDB 93), rates by fin.sp_Price_For (ProjectDB 87).</summary>
    public sealed class FinanceSalesInvoiceService : BaseRepository, IFinanceSalesInvoiceService
    {
        public const string NotFound = "Invoice not found in this branch.";

        private readonly IFinanceVoucherService _vouchers;
        private readonly IFinanceGstService _gst;
        private readonly IFinanceService _finance;

        public FinanceSalesInvoiceService(DbHelper db, IFinanceVoucherService vouchers, IFinanceGstService gst, IFinanceService finance) : base(db)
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

        public Task<ApiResponse<VoucherNewDto>> NewInvoice(int companyId, int locationId, int userId, DateTime? date)
            => _vouchers.NewVoucher(companyId, locationId, userId, SalesInvoiceRules.SalesInvoice, date);

        public Task<ApiResponse<SalesInvoicePageDto>> List(int companyId, int locationId, SalesInvoiceListQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<SalesInvoicePageDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new SalesInvoiceListQueryDto();
            var take = Math.Clamp(q.Take, 1, 1000);
            var ds = await GetDataSetAsync("fin.sp_SalesInvoice_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@ShowCancelled", q.ShowCancelled), In("@SeriesId", q.SeriesId is > 0 ? q.SeriesId : null),
                In("@From", q.From?.Date), In("@To", q.To?.Date), In("@Search", q.Search?.Trim()), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            var c = ds.Tables[0].Rows.Count == 0 ? null : ds.Tables[0].Rows[0];
            var rows = ds.Tables[1].ToList<SalesInvoiceRowDto>();
            return ApiResponse<SalesInvoicePageDto>.Ok(new SalesInvoicePageDto
            {
                AllCount = c == null ? 0 : Convert.ToInt32(c["AllCount"]), Total = c == null ? 0 : Convert.ToDecimal(c["Total"]),
                HasMore = rows.Count > take, Rows = rows.Take(take).ToList(),
            });
        });

        private async Task<SalesInvoiceDto?> Read(int companyId, int voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_SalesInvoice_Get", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) });
            var p = ds.Tables[0].ToList<SalesInvoiceDto>().FirstOrDefault();
            if (p == null || p.VoucherTypeId != SalesInvoiceRules.SalesInvoice) return null;
            p.Items = ds.Tables[1].ToList<SalesItemDto>();
            var serials = ds.Tables[2].ToList<GrvSerialRow>().ToLookup(s => s.LineNum, s => s.SerialNo ?? "");
            foreach (var i in p.Items) i.Serials = serials[i.LineNum].ToList();
            p.Charges = ds.Tables[3].ToList<PurchaseChargeDto>();
            p.Postings = ds.Tables[4].ToList<PurchasePostingDto>();
            p.Hsn = ds.Tables[5].ToList<GstHsnRow>();
            p.Returns = await Returns(companyId, voucherId);
            await ReadProject(companyId, p);
            return p;
        }

        /// <summary>The project of the invoice; none while ProjectDB 116 has not run.</summary>
        private async Task ReadProject(int companyId, SalesInvoiceDto p)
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
            // before ProjectDB 116 an invoice cannot keep a project: no box
            var dt = await GetDataTableByQueryAsync(
                "SELECT p.FinProjectId, p.Name, c.Name AS CostCentre, p.CustomerLedgerId FROM fin.Project p JOIN fin.CostCentre c ON c.CostCentreId = p.CostCentreId " +
                "WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND p.IsActive = 1 AND p.Status = 1 AND p.IsDefault = 0 AND OBJECT_ID('fin.sp_Voucher_SetProject') IS NOT NULL ORDER BY p.Name",
                new[] { In("@CompanyId", companyId), In("@LocationId", locationId) });
            return ApiResponse<List<SalesProjectPickDto>>.Ok(dt.ToList<SalesProjectPickDto>());
        });

        /// <summary>The sales returns of the invoice (ProjectDB 100); none when that script has not run yet.</summary>
        private async Task<List<GrvBillDto>> Returns(int companyId, int voucherId)
        {
            try { return await GetListAsync<GrvBillDto>("fin.sp_SalesInvoice_Returns", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) }); }
            catch (SqlException ex) when (ex.Number == 2812) { return new(); }
        }

        public Task<ApiResponse<SalesInvoiceDto>> Get(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            var p = await Read(companyId, voucherId);
            return p == null || p.LocationId != locationId ? ApiResponse<SalesInvoiceDto>.Fail(NotFound) : ApiResponse<SalesInvoiceDto>.Ok(p);
        });

        private async Task<(SalesPartyDto? Party, List<PurchaseLedgerRow> Ledgers, string Mode)> Context(int companyId, int? partyLedgerId, IEnumerable<int> ledgerIds, int voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_SalesInvoice_Context", new[]
            {
                In("@CompanyId", companyId), In("@PartyLedgerId", partyLedgerId), In("@LedgerIds", JsonSerializer.Serialize(ledgerIds.Where(i => i > 0).Distinct())),
                In("@ExcludeVoucherId", voucherId > 0 ? voucherId : null),
            });
            var party = ds.Tables[0].ToList<SalesPartyDto>().FirstOrDefault();
            if (party != null) party.ShipTo = ds.Tables[2].ToList<SalesShipToDto>();
            var mode = ds.Tables[3].ToList<SalesModeRow>().FirstOrDefault()?.CreditLimitMode ?? "Warn";
            return (party, ds.Tables[1].ToList<PurchaseLedgerRow>(), mode);
        }

        public Task<ApiResponse<SalesPartyDto>> Party(int companyId, int partyLedgerId, int voucherId) => Guard(async () =>
        {
            var (party, _, _) = await Context(companyId, partyLedgerId, Array.Empty<int>(), voucherId);
            return party == null ? ApiResponse<SalesPartyDto>.Fail("Customer not found.") : ApiResponse<SalesPartyDto>.Ok(party);
        });

        public Task<ApiResponse<SalesItemInfoDto>> ItemInfo(int companyId, int locationId, int itemId, int? partyLedgerId, int voucherId, DateTime? date, decimal? qty) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<SalesItemInfoDto>.Fail(FinanceVoucherService.NoBranch);
            if (itemId <= 0) return ApiResponse<SalesItemInfoDto>.Fail("Item not found.");
            var price = (await GetListAsync<PriceForDto>("fin.sp_Price_For", new[]
            {
                In("@CompanyId", companyId), In("@ItemId", itemId), In("@LedgerId", partyLedgerId is > 0 ? partyLedgerId : null), In("@LocationId", locationId),
                In("@Date", (date ?? Today()).Date), In("@Qty", qty is > 0 ? qty : 1m),
            })).FirstOrDefault();
            if (price == null) return ApiResponse<SalesItemInfoDto>.Fail("Item not found.");
            var incl = await GetDataTableByQueryAsync(
                "SELECT CAST(CASE WHEN @ListId IS NOT NULL THEN (SELECT RatesIncludeGst FROM fin.PriceList WHERE PriceListId = @ListId AND CompanyId = @CompanyId) " +
                "ELSE (SELECT RatesIncludeGst FROM fin.Item WHERE ItemId = @ItemId AND CompanyId = @CompanyId) END AS BIT) AS Incl",
                new[] { In("@ListId", price.PriceListId), In("@ItemId", itemId), In("@CompanyId", companyId) });
            var ds = await GetDataSetAsync("fin.sp_SalesInvoice_ItemStock", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@ItemId", itemId), In("@VoucherId", Math.Max(0, voucherId)),
                In("@PartyLedgerId", partyLedgerId is > 0 ? partyLedgerId : null),
            });
            var last = ds.Tables[2].ToList<SalesLastRow>().FirstOrDefault();
            return ApiResponse<SalesItemInfoDto>.Ok(new SalesItemInfoDto
            {
                Rate = price.Rate, Source = price.Source, DiscountPct = price.DiscountPct,
                RateIncludesGst = incl.Rows.Count > 0 && incl.Rows[0]["Incl"] != DBNull.Value && Convert.ToBoolean(incl.Rows[0]["Incl"]),
                LastRate = last?.LastRate, LastInclGst = last?.LastInclGst, LastDate = last?.LastDate, LastNo = last?.LastNo,
                Batches = ds.Tables[0].ToList<SalesBatchDto>(), Serials = ds.Tables[1].ToList<SalesSerialDto>(),
            });
        });

        public Task<ApiResponse<List<SalesmanPickDto>>> Salesmen(int companyId, int locationId) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<List<SalesmanPickDto>>.Fail(FinanceVoucherService.NoBranch);
            var dt = await GetDataTableByQueryAsync(
                "SELECT SalesmanId, Name, Code FROM fin.Salesman WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND IsActive = 1 ORDER BY Name",
                new[] { In("@CompanyId", companyId), In("@LocationId", locationId) });
            return ApiResponse<List<SalesmanPickDto>>.Ok(dt.ToList<SalesmanPickDto>());
        });

        /// <summary>A line sent without the mark takes the item's own setting, and is saved with it (a return of the line reads the mark).</summary>
        private async Task MarkRates(int companyId, List<SalesItemDto> items)
        {
            var open = items.Where(i => i.RateIncludesGst == null && i.ItemId > 0).ToList();
            if (open.Count == 0) return;
            var dt = await GetDataTableByQueryAsync(
                "SELECT ItemId, RatesIncludeGst FROM fin.Item WHERE CompanyId = @CompanyId AND ItemId IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(@Ids))",
                new[] { In("@CompanyId", companyId), In("@Ids", JsonSerializer.Serialize(open.Select(i => i.ItemId).Distinct())) });
            var incl = dt.Rows.Cast<System.Data.DataRow>().ToDictionary(r => Convert.ToInt32(r["ItemId"]), r => r["RatesIncludeGst"] != DBNull.Value && Convert.ToBoolean(r["RatesIncludeGst"]));
            foreach (var i in open) i.RateIncludesGst = incl.GetValueOrDefault(i.ItemId);
        }

        /// <summary>Runs the GST engine (outward; a second pass shares the charges over the lines), makes the ledger lines with their
        /// names and works out the customer's credit.</summary>
        private async Task<(SalesInvoiceComputedDto? Bill, List<PurchaseLedgerLine>? Ledger, string? Problem)> Work(int companyId, int locationId, SalesInvoiceDto dto)
        {
            var date = dto.VoucherDate!.Value.Date;
            var (party, ledgers, mode) = await Context(companyId, dto.PartyLedgerId, dto.Charges.Select(c => c.LedgerId).Append(dto.ItemLedgerId ?? 0), dto.VoucherId);
            var shipTo = party?.ShipTo.FirstOrDefault(a => a.AddressId == dto.ShipToAddressId);
            await MarkRates(companyId, dto.Items);
            var preview = new GstPreviewDto
            {
                LocationId = locationId, PartyLedgerId = dto.PartyLedgerId, Date = date, Side = GstEngine.Outward, PlaceOfSupply = dto.PlaceOfSupply,
                ShipToState = shipTo == null ? null : GstEngine.StateOf(shipTo.Gstin, shipTo.StateCode), Lines = SalesInvoiceRules.GstLines(dto.Items),
            };
            var first = await _gst.Preview(companyId, preview);
            if (first.Data == null) return (null, null, first.Message ?? "The GST could not be worked out.");
            var values = SalesInvoiceRules.Values(dto.Items.Count, first.Data);
            var shared = PurchaseRules.ShareCharges(values, dto.Charges);
            if (shared == null) return (null, null, "Charges are shared over the items by value: give the items a rate first.");
            var share = shared.Value.Share;
            var gst = first.Data;
            if (dto.Charges.Count > 0)
            {
                preview.Lines = SalesInvoiceRules.ChargeLines(dto.Items, first.Data, values, share);
                var second = await _gst.Preview(companyId, preview);
                if (second.Data == null) return (null, null, second.Message ?? "The GST could not be worked out.");
                gst = second.Data;
            }

            var (bill, ledger) = SalesInvoiceRules.Apply(dto, first.Data, gst, share);
            bill.DueDate = dto.DueDate?.Date ?? date.AddDays(party?.CreditDays ?? 0);
            bill.Balance = party?.Balance ?? 0;
            bill.BalanceAfter = bill.Balance + bill.Total - dto.ReceivedAmount;
            bill.CreditLimit = party?.CreditLimit is > 0 ? party.CreditLimit : null;
            bill.CreditMode = SalesInvoiceRules.CreditMode(party?.CreditLimitMode, mode);
            if (SalesInvoiceRules.OverLimit(party?.Name, bill.CreditLimit, bill.BalanceAfter, bill.CreditMode) is { } over) bill.Warnings.Insert(0, over);

            // the names: the customer first, then the lines in order
            string Name(PurchaseLedgerLine l)
            {
                if (l.LedgerId is > 0) return ledgers.FirstOrDefault(x => x.LedgerId == l.LedgerId)?.Name ?? $"Ledger {l.LedgerId}";
                if (l.LedgerKey == PurchaseRules.ItemsKey)
                    return (dto.ItemLedgerId is > 0 ? ledgers.FirstOrDefault(x => x.LedgerId == dto.ItemLedgerId) : ledgers.FirstOrDefault(x => x.SystemKey == "SALES"))?.Name ?? "Sales";
                return ledgers.FirstOrDefault(x => x.SystemKey == l.LedgerKey)?.Name ?? l.LedgerKey ?? "";
            }
            var n = 1;
            if (bill.Total > 0)
                bill.Postings.Add(new PurchasePostingDto { LineNum = n++, LedgerId = dto.PartyLedgerId ?? 0, LedgerName = party?.Name, DrCr = "D", Amount = bill.Total });
            foreach (var g in ledger.GroupBy(l => (l.LedgerId, l.LedgerKey, l.DrCr)))
                bill.Postings.Add(new PurchasePostingDto { LineNum = n++, LedgerId = g.Key.LedgerId ?? 0, LedgerName = Name(g.First()), DrCr = g.Key.DrCr, Amount = g.Sum(x => x.Amount) });
            return (bill, ledger, null);
        }

        public Task<ApiResponse<SalesInvoiceComputedDto>> Compute(int companyId, int locationId, SalesInvoiceDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<SalesInvoiceComputedDto>.Fail("Nothing to work out.");
            if (locationId <= 0) return ApiResponse<SalesInvoiceComputedDto>.Fail(FinanceVoucherService.NoBranch);
            dto.VoucherDate ??= Today();
            if (dto.DueDate < dto.VoucherDate) dto.DueDate = null;
            if (dto.PartyRefDate > dto.VoucherDate) dto.PartyRefDate = null;
            // the received-now ledger is not needed to see the figures
            var ledger = dto.ReceivedLedgerId;
            if (dto.ReceivedAmount > 0 && dto.ReceivedLedgerId is null or <= 0) dto.ReceivedLedgerId = int.MaxValue;
            if (SalesInvoiceRules.Prepare(dto, DateTime.MaxValue) is { } problem) return ApiResponse<SalesInvoiceComputedDto>.Fail(problem);
            dto.ReceivedLedgerId = ledger;
            var (bill, _, p2) = await Work(companyId, locationId, dto);
            if (bill == null) return ApiResponse<SalesInvoiceComputedDto>.Fail(p2 ?? "The invoice could not be worked out.");
            return ApiResponse<SalesInvoiceComputedDto>.Ok(bill, bill.Problems.Count == 0 ? "OK" : bill.Problems[0]);
        });

        public Task<ApiResponse<SalesInvoiceSavedDto>> Save(int companyId, int locationId, int userId, string? ip, SalesInvoiceDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<SalesInvoiceSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<SalesInvoiceSavedDto>.Fail(FinanceVoucherService.NoBranch);
            var s = await _finance.GetSettings(companyId);
            if (!s.Success || s.Data!.Values.GetValueOrDefault("Finance.Enabled") != "1") return ApiResponse<SalesInvoiceSavedDto>.Fail(FinanceVoucherService.NotOn);
            dto.VoucherTypeId = SalesInvoiceRules.SalesInvoice;
            SalesInvoiceDto? old = null;
            if (dto.VoucherId > 0)
            {
                old = await Read(companyId, dto.VoucherId);
                if (old == null || old.LocationId != locationId) return ApiResponse<SalesInvoiceSavedDto>.Fail(NotFound);
                if (SalesReturnRules.HasReturns(old.VoucherNo, old.Returns) is { } kept) return ApiResponse<SalesInvoiceSavedDto>.Fail(kept);
            }
            if (SalesInvoiceRules.Prepare(dto, Today()) is { } problem) return ApiResponse<SalesInvoiceSavedDto>.Fail(problem);
            var date = dto.VoucherDate!.Value.Date;
            if (dto.FinProjectId is <= 0) dto.FinProjectId = null;
            if (dto.FinProjectId != null && dto.FinProjectId != old?.FinProjectId && (await Projects(companyId, locationId)).Data?.Any(x => x.FinProjectId == dto.FinProjectId) != true)
                return ApiResponse<SalesInvoiceSavedDto>.Fail("Choose an open project of this branch.");

            var (bill, ledger, p2) = await Work(companyId, locationId, dto);
            if (bill == null || ledger == null) return ApiResponse<SalesInvoiceSavedDto>.Fail(p2 ?? "The invoice could not be worked out.");
            if (bill.Problems.Count > 0) return ApiResponse<SalesInvoiceSavedDto>.Fail(bill.Problems[0]);
            if (SalesInvoiceRules.Difference(ledger, bill.Total) != 0) return ApiResponse<SalesInvoiceSavedDto>.Fail("The posting does not balance. Please try again.");

            var ds = await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", SalesInvoiceRules.SalesInvoice), In("@UserId", userId),
            });
            var series = ds.Tables[0].ToList<VoucherSeriesRow>().FirstOrDefault(x => x.SeriesId == dto.SeriesId);
            if (series == null && dto.VoucherId == 0) return ApiResponse<SalesInvoiceSavedDto>.Fail("Choose a number series of this branch (Finance Settings › Numbering).");
            var template = series == null ? "{N}" : FinanceRules.NumberTemplate(VoucherRules.FormatOf(series, date), date);
            var period = series == null ? "ALL" : VoucherRules.PeriodKey(series.RestartOn, date);

            // the receipt of the money received now: numbered in the receipt series (a change keeps its number)
            VoucherSeriesRow? rs = null;
            if (dto.ReceivedAmount > 0 && old?.ReceiptId is not > 0)
            {
                var rds = await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
                {
                    In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", SalesInvoiceRules.Receipt), In("@UserId", userId),
                });
                var all = rds.Tables[0].ToList<VoucherSeriesRow>();
                rs = SalesInvoiceRules.ReceiptSeries(all);
                if (rs == null)
                    return ApiResponse<SalesInvoiceSavedDto>.Fail(all.Count > 0
                        ? "The receipt series is numbered by hand: save the money received on the Receipt page."
                        : "Received now needs a receipt number series of this branch (Finance Settings › Numbering).");
            }

            var dt = await GetDataTableAsync("fin.sp_SalesInvoice_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", dto.VoucherId), In("@Version", dto.Version),
                In("@SeriesId", dto.SeriesId), In("@VoucherDate", date), In("@PeriodKey", period), In("@Template", template),
                In("@ManualNo", dto.VoucherId == 0 ? dto.ManualNo : null), In("@Reference", dto.Reference), In("@Narration", dto.Narration),
                In("@PartyLedgerId", dto.PartyLedgerId), In("@PartyRefNo", dto.PartyRefNo), In("@PartyRefDate", dto.PartyRefDate?.Date),
                In("@DueDate", dto.DueDate?.Date), In("@GodownId", dto.GodownId), In("@ItemLedgerId", dto.ItemLedgerId), In("@SalesmanId", dto.SalesmanId),
                In("@ShipToAddressId", dto.ShipToAddressId), In("@PlaceOfSupply", bill.PlaceOfSupply), In("@GstDocKind", bill.DocKind),
                In("@Amount", bill.Total), In("@Items", SalesInvoiceRules.ItemsJson(dto.Items)), In("@Charges", SalesInvoiceRules.ChargesJson(dto.Charges)),
                In("@Ledger", PurchaseRules.LedgerJson(ledger)), In("@Gst", PurchaseRules.GstJson(bill.Hsn)),
                In("@ReceivedLedgerId", dto.ReceivedLedgerId), In("@ReceivedAmount", dto.ReceivedAmount), In("@ReceivedInstrument", dto.ReceivedInstrument),
                In("@ReceivedRef", dto.ReceivedRef), In("@ReceiptSeriesId", rs?.SeriesId),
                In("@ReceiptTemplate", rs == null ? null : FinanceRules.NumberTemplate(VoucherRules.FormatOf(rs, date), date)),
                In("@ReceiptPeriodKey", rs == null ? null : VoucherRules.PeriodKey(rs.RestartOn, date)),
                In("@ConfirmCredit", dto.ConfirmCredit), In("@UserId", userId), In("@Ip", ip),
            });
            if (dt.Rows.Count == 0) return ApiResponse<SalesInvoiceSavedDto>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1)
            {
                var ask = r["NeedsConfirm"] != DBNull.Value && Convert.ToBoolean(r["NeedsConfirm"]);
                return ask
                    ? new ApiResponse<SalesInvoiceSavedDto> { Success = false, Message = r["Message"]?.ToString() ?? "", Data = new SalesInvoiceSavedDto { NeedsConfirm = true } }
                    : ApiResponse<SalesInvoiceSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            }
            // the credit warning comes back from the procedure when it was saved anyway
            var warnings = GstEngine.AfterSave(bill.Warnings).Where(w => !w.Contains("credit limit")).Concat(PurchaseRules.Warnings(r["Warnings"] == DBNull.Value ? null : r["Warnings"]?.ToString())).Distinct().ToList();
            // an invoice that has no project and had none is saved as before
            if (dto.FinProjectId != null || old?.FinProjectId != null)
                try { await ExecuteAsync("fin.sp_Voucher_SetProject", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", Convert.ToInt32(r["Id"])), In("@FinProjectId", dto.FinProjectId) }); }
                catch (SqlException) { warnings.Insert(0, "The invoice is saved, but its project is not: open it and save again."); }
            return ApiResponse<SalesInvoiceSavedDto>.Ok(new SalesInvoiceSavedDto
            {
                VoucherId = Convert.ToInt32(r["Id"]), VoucherNo = r["VoucherNo"]?.ToString(), ReceiptNo = r["ReceiptNo"] == DBNull.Value ? null : r["ReceiptNo"]?.ToString(),
                Warnings = warnings,
            }, r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<SalesInvoiceSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<SalesInvoiceSavedDto>.Fail(FinanceVoucherService.NoBranch);
            if (OrderRules.Reason(dto?.Reason, "Type why the invoice is cancelled.") is { } bad) return ApiResponse<SalesInvoiceSavedDto>.Fail(bad);
            var inv = await Read(companyId, voucherId);
            if (inv == null || inv.LocationId != locationId) return ApiResponse<SalesInvoiceSavedDto>.Fail(NotFound);
            if (SalesReturnRules.HasReturns(inv.VoucherNo, inv.Returns) is { } kept) return ApiResponse<SalesInvoiceSavedDto>.Fail(kept);
            var dt = await GetDataTableAsync("fin.sp_SalesInvoice_Cancel", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId), In("@Version", dto!.Version),
                In("@Reason", dto.Reason!.Trim()), In("@UserId", userId), In("@Ip", ip),
            });
            if (dt.Rows.Count == 0) return ApiResponse<SalesInvoiceSavedDto>.Fail("Could not cancel. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<SalesInvoiceSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            return ApiResponse<SalesInvoiceSavedDto>.Ok(new SalesInvoiceSavedDto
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
    }
}
