using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Inventory › Branch Transfer (page 43): what the caller's branch sent, and what comes to it.</summary>
    public interface IFinanceBranchTransferService
    {
        /// <summary>The next number and the branches goods can be sent to.</summary>
        Task<ApiResponse<BranchTransferNewDto>> NewTransfer(int companyId, int locationId, int userId, DateTime? date);
        /// <summary>The next number of a receipt, or of goods taken back.</summary>
        Task<ApiResponse<VoucherNewDto>> NewReceipt(int companyId, int locationId, int userId, DateTime? date);
        Task<ApiResponse<BranchTransferPageDto>> List(int companyId, int locationId, BranchTransferListQueryDto q, bool showValue);
        /// <summary>What can be sent out of a godown on a date.</summary>
        Task<ApiResponse<GodownStockDto>> Stock(int companyId, int locationId, GodownStockQueryDto q, bool showValue);
        /// <summary>The value and the GST of what is typed; nothing is saved.</summary>
        Task<ApiResponse<BranchTransferPreviewDto>> Preview(int companyId, int locationId, BranchTransferDto dto, bool showValue);
        Task<ApiResponse<BranchTransferDto>> Get(int companyId, int locationId, int voucherId, bool showValue);
        Task<ApiResponse<GodownTransferSavedDto>> Save(int companyId, int locationId, int userId, string? ip, BranchTransferDto dto, bool showValue);
        /// <summary>At the branch the goods go to; or, with takeBack, at the sender: what was not sent goes back into its stock.</summary>
        Task<ApiResponse<GodownTransferSavedDto>> Receive(int companyId, int locationId, int userId, string? ip, int transferId, BranchReceiveDto dto, bool takeBack);
        /// <summary>A transfer nothing was received of, a receipt, or goods taken back.</summary>
        Task<ApiResponse<GodownTransferSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto);
        Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId);
    }

    /// <summary>On the company database (ProjectDB/108_Finance_Branch_Transfer.sql); the stock through fin.sp_Stock_Write (ProjectDB 93), the tax by <see cref="GstEngine"/>.</summary>
    public sealed class FinanceBranchTransferService : BaseRepository, IFinanceBranchTransferService
    {
        public const string NotFound = "Transfer not found in this branch.";
        public const string OneBranch = "You have one branch. Goods can be sent when a second branch is there.";

        private readonly IFinanceVoucherService _vouchers;
        private readonly IFinanceService _finance;
        private readonly IFinanceStockCostingService _costing;
        private readonly IFinanceGstService _gst;
        private readonly IFinanceHsnService _hsn;
        private readonly IFinanceGodownTransferService _godowns;

        public FinanceBranchTransferService(DbHelper db, IFinanceVoucherService vouchers, IFinanceService finance, IFinanceStockCostingService costing,
            IFinanceGstService gst, IFinanceHsnService hsn, IFinanceGodownTransferService godowns) : base(db)
        {
            _vouchers = vouchers;
            _finance = finance;
            _costing = costing;
            _gst = gst;
            _hsn = hsn;
            _godowns = godowns;
        }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number is 51000 or 51010 || ex.Number == StockRules.RefusalNumber) { return ApiResponse<T>.Fail(ex.Message); }   // books lock, stock refusal
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("That number is already used in this series. Try again for the next one."); }
        }

        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        /// <summary>Costs the items that wait (5 seconds at most); a lock or a timeout must not close the page.</summary>
        private async Task Cost(int companyId, int locationId)
        {
            try { await _costing.RunPending(companyId, locationId, FinanceStockReportService.CostWait); }
            catch (SqlException ex) when (ex.Number is 1205 or 1222 or -2) { }
        }

        private async Task<(BranchChoiceDto? Own, List<BranchChoiceDto> Others)> Branches(int companyId, int locationId)
        {
            var all = await GetListAsync<BranchChoiceDto>("fin.sp_BranchTransfer_Branches", new[] { In("@CompanyId", companyId), In("@LocationId", locationId) });
            var own = all.FirstOrDefault(b => b.LocationId == locationId);
            var others = all.Where(b => b.LocationId != locationId).ToList();
            if (own != null) foreach (var b in others) (b.Document, b.Problem) = BranchTransferRules.Document(own, b);
            return (own, others);
        }

        /// <summary>A branch added after Finance was switched on gets its number series the first time it is used.</summary>
        private async Task<ApiResponse<VoucherNewDto>> NewVoucher(int companyId, int locationId, int userId, int type, DateTime? date)
        {
            var v = await _vouchers.NewVoucher(companyId, locationId, userId, type, date);
            if (!v.Success || v.Data!.Series.Count > 0) return v;
            await _finance.EnsureDefaults(companyId, userId);
            return await _vouchers.NewVoucher(companyId, locationId, userId, type, date);
        }

        public Task<ApiResponse<BranchTransferNewDto>> NewTransfer(int companyId, int locationId, int userId, DateTime? date) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<BranchTransferNewDto>.Fail(FinanceVoucherService.NoBranch);
            var (own, others) = await Branches(companyId, locationId);
            if (own == null) return ApiResponse<BranchTransferNewDto>.Fail(FinanceVoucherService.NoBranch);
            var v = await NewVoucher(companyId, locationId, userId, BranchTransferRules.Out, date);
            if (!v.Success) return ApiResponse<BranchTransferNewDto>.Fail(v.Message ?? "");
            return ApiResponse<BranchTransferNewDto>.Ok(new BranchTransferNewDto { Voucher = v.Data!, Branch = own, Others = others });
        });

        public Task<ApiResponse<VoucherNewDto>> NewReceipt(int companyId, int locationId, int userId, DateTime? date)
            => Guard(() => NewVoucher(companyId, locationId, userId, BranchTransferRules.In, date));

        public Task<ApiResponse<BranchTransferPageDto>> List(int companyId, int locationId, BranchTransferListQueryDto q, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<BranchTransferPageDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new BranchTransferListQueryDto();
            var take = Math.Clamp(q.Take, 1, 1000);
            var ds = await GetDataSetAsync("fin.sp_BranchTransfer_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@Side", q.Side == 2 ? 2 : 1), In("@OtherId", q.OtherId is > 0 ? q.OtherId : null), In("@State", q.State is >= 1 and <= 3 ? q.State : null),
                In("@ShowCancelled", q.ShowCancelled), In("@From", q.From?.Date), In("@To", q.To?.Date), In("@Search", q.Search?.Trim()), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            var rows = ds.Tables[0].ToList<BranchTransferRowDto>();
            var page = new BranchTransferPageDto { ShowValue = showValue, HasMore = rows.Count > take, Rows = rows.Take(take).ToList(), Coming = Convert.ToInt32(ds.Tables[1].Rows[0]["Coming"]) };
            if (!showValue) foreach (var r in page.Rows) r.Value = r.Gst = null;
            return ApiResponse<BranchTransferPageDto>.Ok(page);
        });

        public Task<ApiResponse<GodownStockDto>> Stock(int companyId, int locationId, GodownStockQueryDto q, bool showValue)
        {
            if (q != null) q.ToGodownId = null;
            return _godowns.Stock(companyId, locationId, q!, showValue);
        }

        private async Task<BranchTransferDto?> Read(int companyId, int locationId, int voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_BranchTransfer_Get", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId) });
            var t = ds.Tables[0].ToList<BranchTransferDto>().FirstOrDefault();
            if (t == null) return null;
            t.IsSender = t.FromLocationId == locationId;
            t.Lines = ds.Tables[1].ToList<BranchTransferLineDto>();
            var serials = ds.Tables[2].ToList<BranchSerialRow>().ToLookup(s => s.LineNum);
            foreach (var l in t.Lines.Where(l => l.TrackSerial))
            {
                l.Serials = serials[l.LineNum ?? 0].Select(s => s.SerialNo ?? "").ToList();
                l.OpenSerials = serials[l.LineNum ?? 0].Where(s => s.Outcome == 0).Select(s => s.SerialNo ?? "").ToList();
            }
            t.Receipts = ds.Tables[3].ToList<BranchReceiptDto>();
            var parts = ds.Tables[4].ToList<BranchReceiptLineDto>().ToLookup(x => x.VoucherId);
            foreach (var r in t.Receipts) r.Lines = parts[r.VoucherId].ToList();
            t.Ledger = ds.Tables[5].ToList<BranchLedgerEntryDto>();
            return t;
        }

        public Task<ApiResponse<BranchTransferDto>> Get(int companyId, int locationId, int voucherId, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<BranchTransferDto>.Fail(FinanceVoucherService.NoBranch);
            var t = await Read(companyId, locationId, voucherId);
            if (t == null) return ApiResponse<BranchTransferDto>.Fail(NotFound);
            t.ShowValue = showValue;
            if (!showValue) BranchTransferRules.HideValues(t);
            return ApiResponse<BranchTransferDto>.Ok(t);
        });

        /// <summary>
        /// The document, the value of each line and its GST. A line without a typed value goes at the cost of the day; who may not see
        /// values cannot type one: the value of a saved line stays, a new one goes at cost.
        /// </summary>
        private async Task<(string? Problem, int Document, GstResultDto? Gst)> WorkOut(int companyId, int locationId, BranchTransferDto dto, bool showValue)
        {
            var (own, others) = await Branches(companyId, locationId);
            if (own == null) return (FinanceVoucherService.NoBranch, 0, null);
            if (others.Count == 0) return (OneBranch, 0, null);
            var to = others.FirstOrDefault(b => b.LocationId == dto.ToLocationId);
            if (to == null) return ("Choose the branch the goods go to.", 0, null);
            if (to.Document == 0) return (to.Problem, 0, null);

            if (!showValue)
            {
                var saved = dto.VoucherId > 0 ? (await Read(companyId, locationId, dto.VoucherId))?.Lines : null;
                foreach (var l in dto.Lines) l.Rate = saved?.FirstOrDefault(s => GodownTransferRules.Key(s.ItemId, s.BatchNo) == GodownTransferRules.Key(l.ItemId, l.BatchNo))?.Rate;
            }
            if (dto.Lines.Any(l => l.Rate == null))
            {
                var stock = await Stock(companyId, locationId, new GodownStockQueryDto { AsOn = dto.VoucherDate, FromGodownId = dto.FromGodownId, VoucherId = dto.VoucherId }, true);
                if (!stock.Success) return (stock.Message, 0, null);
                var cost = stock.Data!.Rows.Where(r => r.UnitCost != null).GroupBy(r => r.ItemId).ToDictionary(g => g.Key, g => g.First().UnitCost!.Value);
                foreach (var l in dto.Lines.Where(l => l.Rate == null)) l.Rate = Math.Round(cost.GetValueOrDefault(l.ItemId), 4, MidpointRounding.AwayFromZero);
            }
            foreach (var l in dto.Lines) l.Value = GstEngine.Paise(l.Qty * l.Rate!.Value);
            if (to.Document == BranchTransferRules.Challan) return (null, to.Document, null);

            var gst = await _gst.Preview(companyId, new GstPreviewDto
            {
                LocationId = locationId, PartyLocationId = to.LocationId, Date = dto.VoucherDate!.Value, Side = GstEngine.Outward,
                Lines = dto.Lines.Select((l, n) => new GstLineInput { Key = n.ToString(), ItemId = l.ItemId, Qty = l.Qty, Rate = l.Rate!.Value, RatesIncludeGst = false, GstRateChoice = l.GstRateChoice }).ToList(),
            });
            return gst.Success ? (null, to.Document, gst.Data) : (gst.Message, 0, null);
        }

        public Task<ApiResponse<BranchTransferPreviewDto>> Preview(int companyId, int locationId, BranchTransferDto dto, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<BranchTransferPreviewDto>.Fail(FinanceVoucherService.NoBranch);
            if (dto?.VoucherDate is not { } on || on.Year is < 2000 or > 2200) return ApiResponse<BranchTransferPreviewDto>.Fail("Enter the date.");
            if (BranchTransferRules.Lines(dto) is { } bad) return ApiResponse<BranchTransferPreviewDto>.Fail(bad);
            var (problem, document, gst) = await WorkOut(companyId, locationId, dto, showValue);
            if (problem != null) return ApiResponse<BranchTransferPreviewDto>.Fail(problem);

            var p = new BranchTransferPreviewDto
            {
                Document = document, ShowValue = showValue, TaxMode = gst?.TaxMode ?? "No GST", GstDocKind = gst?.DocKind ?? 0, PlaceOfSupply = gst?.PlaceOfSupply,
                GoodsValue = dto.Lines.Sum(l => l.Value), Cgst = gst?.Cgst ?? 0, Sgst = gst?.Sgst ?? 0, Igst = gst?.Igst ?? 0, Cess = gst?.Cess ?? 0, RoundOff = gst?.RoundOff ?? 0,
                Total = gst?.Total ?? dto.Lines.Sum(l => l.Value), Problems = gst?.Problems ?? new(), Warnings = gst?.Warnings ?? new(),
            };
            var codes = gst?.Lines.Where(l => !string.IsNullOrEmpty(l.HsnCode)).Select(l => l.HsnCode!).Distinct().ToList() ?? new();
            var rates = codes.Count > 0 ? await _hsn.RatesOn(companyId, codes, on.Date) : new();
            for (var n = 0; n < dto.Lines.Count; n++)
            {
                var g = gst?.Lines.FirstOrDefault(x => x.Key == n.ToString());
                var choices = g?.HsnCode is { Length: > 0 } code && rates.TryGetValue(code, out var all) ? all.Select(r => r.GstRate).Distinct().OrderByDescending(r => r).ToList() : new();
                p.Lines.Add(new BranchPreviewLineDto
                {
                    ItemId = dto.Lines[n].ItemId, HsnCode = g?.HsnCode, Rates = choices.Count > 1 ? choices : new(), GstRate = g?.GstRate ?? 0, Note = g?.Note,
                    Rate = dto.Lines[n].Rate, Value = dto.Lines[n].Value, Tax = g is { Charged: true } ? g.Cgst + g.Sgst + g.Igst + g.Cess : 0,
                });
            }
            if (!showValue) BranchTransferRules.HideValues(p);
            return ApiResponse<BranchTransferPreviewDto>.Ok(p);
        });

        /// <summary>The series, and how a new number of it is written.</summary>
        private async Task<(int? SeriesId, string Template, string Period)> Number(int companyId, int locationId, int userId, int type, int? seriesId, DateTime on)
        {
            async Task<List<VoucherSeriesRow>> Series() => (await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", type), In("@UserId", userId),
            })).Tables[0].ToList<VoucherSeriesRow>();
            var all = await Series();
            if (all.Count == 0) { await _finance.EnsureDefaults(companyId, userId); all = await Series(); }
            var series = seriesId is > 0 ? all.FirstOrDefault(x => x.SeriesId == seriesId) : all.FirstOrDefault(x => x.IsUserDefault) ?? all.FirstOrDefault();
            return series == null ? (seriesId, "{N}", "ALL")                              // the procedure refuses a new number without a series
                : (series.SeriesId, FinanceRules.NumberTemplate(VoucherRules.FormatOf(series, on), on), VoucherRules.PeriodKey(series.RestartOn, on));
        }

        private async Task<string?> NotOn(int companyId)
        {
            var s = await _finance.GetSettings(companyId);
            return !s.Success || s.Data!.Values.GetValueOrDefault("Finance.Enabled") != "1" ? FinanceVoucherService.NotOn : null;
        }

        public Task<ApiResponse<GodownTransferSavedDto>> Save(int companyId, int locationId, int userId, string? ip, BranchTransferDto dto, bool showValue) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<GodownTransferSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<GodownTransferSavedDto>.Fail(FinanceVoucherService.NoBranch);
            if (await NotOn(companyId) is { } off) return ApiResponse<GodownTransferSavedDto>.Fail(off);
            if (BranchTransferRules.Prepare(dto, Today()) is { } bad) return ApiResponse<GodownTransferSavedDto>.Fail(bad);
            await Cost(companyId, locationId);
            var (problem, document, gst) = await WorkOut(companyId, locationId, dto, showValue);
            if ((problem ?? gst?.Problems.FirstOrDefault()) is { } why) return ApiResponse<GodownTransferSavedDto>.Fail(why);
            var (series, template, period) = dto.VoucherId > 0 ? (dto.SeriesId, "{N}", "ALL") : await Number(companyId, locationId, userId, BranchTransferRules.Out, dto.SeriesId, dto.VoucherDate!.Value);

            var dt = await GetDataTableAsync("fin.sp_BranchTransfer_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", Math.Max(0, dto.VoucherId)), In("@Version", dto.Version), In("@VoucherDate", dto.VoucherDate),
                In("@FromGodownId", dto.FromGodownId), In("@ToLocationId", dto.ToLocationId), In("@Document", document), In("@GstDocKind", gst?.DocKind), In("@PlaceOfSupply", gst?.PlaceOfSupply),
                In("@VehicleNo", dto.VehicleNo), In("@Transporter", dto.Transporter), In("@EwayBillNo", dto.EwayBillNo), In("@Note", dto.Note), In("@RoundOff", gst?.RoundOff ?? 0),
                In("@Lines", BranchTransferRules.LinesJson(dto.Lines, gst)), In("@Gst", gst == null ? null : PurchaseRules.GstJson(gst.Hsn)), In("@SeriesId", series), In("@PeriodKey", period),
                In("@Template", template), In("@ManualNo", dto.ManualNo), In("@UserId", userId), In("@Ip", ip),
            });
            var saved = Saved(dt);
            if (saved.Success)
            {
                var total = gst?.Total ?? dto.Lines.Sum(l => l.Value ?? 0);
                saved.Data!.Warnings.AddRange(BranchTransferRules.SendWarnings(dto, total));
                if (gst != null) saved.Data.Warnings.AddRange(GstEngine.AfterSave(gst.Warnings));
            }
            return saved;
        });

        private static ApiResponse<GodownTransferSavedDto> Saved(DataTable dt)
        {
            if (dt.Rows.Count == 0) return ApiResponse<GodownTransferSavedDto>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (!Convert.ToBoolean(r["Success"])) return ApiResponse<GodownTransferSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            return ApiResponse<GodownTransferSavedDto>.Ok(new GodownTransferSavedDto
            {
                VoucherId = Convert.ToInt32(r["VoucherId"]), VoucherNo = r["VoucherNo"] as string, Warnings = StockRules.Warnings(r["Warnings"] as string),
            }, r["Message"]?.ToString() ?? "");
        }

        public Task<ApiResponse<GodownTransferSavedDto>> Receive(int companyId, int locationId, int userId, string? ip, int transferId, BranchReceiveDto dto, bool takeBack) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<GodownTransferSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<GodownTransferSavedDto>.Fail(FinanceVoucherService.NoBranch);
            if (await NotOn(companyId) is { } off) return ApiResponse<GodownTransferSavedDto>.Fail(off);
            if (BranchTransferRules.PrepareReceive(dto, Today(), takeBack) is { } bad) return ApiResponse<GodownTransferSavedDto>.Fail(bad);
            if (takeBack) await Cost(companyId, locationId);                             // the goods come back at what they cost when they left
            var (series, template, period) = await Number(companyId, locationId, userId, BranchTransferRules.In, dto.SeriesId, dto.VoucherDate!.Value);
            return Saved(await GetDataTableAsync("fin.sp_BranchTransfer_Receive", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@TransferId", transferId), In("@Version", dto.Version), In("@Kind", takeBack ? 2 : 1), In("@VoucherDate", dto.VoucherDate),
                In("@GodownId", dto.GodownId), In("@HandledBy", dto.HandledBy), In("@Note", dto.Note), In("@Lines", BranchTransferRules.ReceiveJson(dto.Lines)), In("@SeriesId", series),
                In("@PeriodKey", period), In("@Template", template), In("@ManualNo", dto.ManualNo), In("@UserId", userId), In("@Ip", ip),
            }));
        });

        public Task<ApiResponse<GodownTransferSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<GodownTransferSavedDto>.Fail(FinanceVoucherService.NoBranch);
            if (OrderRules.Reason(dto?.Reason, "Type why it is cancelled.") is { } bad) return ApiResponse<GodownTransferSavedDto>.Fail(bad);
            return Saved(await GetDataTableAsync("fin.sp_BranchTransfer_Cancel", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId), In("@Version", dto!.Version), In("@Reason", dto.Reason!.Trim()), In("@UserId", userId), In("@Ip", ip),
            }));
        });

        public Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            if (await Read(companyId, locationId, voucherId) == null) return ApiResponse<List<VoucherAuditDto>>.Fail(NotFound);
            return ApiResponse<List<VoucherAuditDto>>.Ok(await GetListAsync<VoucherAuditDto>("fin.sp_Voucher_History", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) }));
        });
    }
}
