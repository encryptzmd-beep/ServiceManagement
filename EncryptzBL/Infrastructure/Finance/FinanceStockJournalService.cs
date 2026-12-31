using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Inventory › Stock Journal (page 41), of the caller's branch.</summary>
    public interface IFinanceStockJournalService
    {
        Task<ApiResponse<VoucherNewDto>> NewJournal(int companyId, int locationId, int userId, DateTime? date);
        Task<ApiResponse<StockJournalPageDto>> List(int companyId, int locationId, StockJournalListQueryDto q, bool showValue);
        /// <summary>What can be used from a godown on a date.</summary>
        Task<ApiResponse<GodownStockDto>> Stock(int companyId, int locationId, GodownStockQueryDto q, bool showValue);
        /// <summary>What can be made.</summary>
        Task<ApiResponse<List<StockJournalItemDto>>> Items(int companyId);
        Task<ApiResponse<StockJournalDto>> Get(int companyId, int locationId, int voucherId, bool showValue);
        Task<ApiResponse<GodownTransferSavedDto>> Save(int companyId, int locationId, int userId, string? ip, StockJournalDto dto, bool showValue);
        Task<ApiResponse<GodownTransferSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto);
        Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId, bool showValue);
    }

    /// <summary>On the company database (ProjectDB/106_Finance_Stock_Journal.sql); the stock through fin.sp_Stock_Write (ProjectDB 93). Nothing is posted.</summary>
    public sealed class FinanceStockJournalService : BaseRepository, IFinanceStockJournalService
    {
        public const string NotFound = "Stock journal not found in this branch.";

        private readonly IFinanceVoucherService _vouchers;
        private readonly IFinanceService _finance;
        private readonly IFinanceStockCostingService _costing;
        private readonly IFinanceGodownTransferService _transfers;
        private readonly IFinanceBomService _boms;

        public FinanceStockJournalService(DbHelper db, IFinanceVoucherService vouchers, IFinanceService finance, IFinanceStockCostingService costing, IFinanceGodownTransferService transfers, IFinanceBomService boms) : base(db)
        {
            _vouchers = vouchers;
            _finance = finance;
            _costing = costing;
            _transfers = transfers;
            _boms = boms;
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

        public Task<ApiResponse<VoucherNewDto>> NewJournal(int companyId, int locationId, int userId, DateTime? date)
            => _vouchers.NewVoucher(companyId, locationId, userId, StockJournalRules.StockJournal, date);

        public Task<ApiResponse<StockJournalPageDto>> List(int companyId, int locationId, StockJournalListQueryDto q, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<StockJournalPageDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new StockJournalListQueryDto();
            if (showValue && q.Skip <= 0) await Cost(companyId, locationId);
            var take = Math.Clamp(q.Take, 1, 1000);
            var rows = await GetListAsync<StockJournalRowDto>("fin.sp_StockJournal_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@Kind", q.Kind is > 0 ? q.Kind : null), In("@ShowCancelled", q.ShowCancelled),
                In("@From", q.From?.Date), In("@To", q.To?.Date), In("@Search", q.Search?.Trim()), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            var page = new StockJournalPageDto { ShowValue = showValue, HasMore = rows.Count > take, Rows = rows.Take(take).ToList() };
            if (!showValue) foreach (var r in page.Rows) r.Value = null;
            return ApiResponse<StockJournalPageDto>.Ok(page);
        });

        public Task<ApiResponse<GodownStockDto>> Stock(int companyId, int locationId, GodownStockQueryDto q, bool showValue)
        {
            if (q != null) q.ToGodownId = null;
            return _transfers.Stock(companyId, locationId, q!, showValue);
        }

        public Task<ApiResponse<List<StockJournalItemDto>>> Items(int companyId) => Guard(async () =>
            ApiResponse<List<StockJournalItemDto>>.Ok(await GetListAsync<StockJournalItemDto>("fin.sp_StockJournal_Items", new[] { In("@CompanyId", companyId) })));

        private async Task<StockJournalDto?> Read(int companyId, int locationId, int voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_StockJournal_Get", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId) });
            var t = ds.Tables[0].ToList<StockJournalDto>().FirstOrDefault();
            if (t == null) return null;
            var lines = ds.Tables[1].ToList<StockJournalLineDto>();
            var serials = GodownTransferRules.SerialsBy(ds.Tables[2].ToList<GodownSerialRow>());
            foreach (var l in lines.Where(l => l.TrackSerial)) l.Serials = serials[GodownTransferRules.Key(l.ItemId, l.BatchNo)].ToList();
            t.Used = lines.Where(l => l.Side == 1).ToList();
            t.Made = lines.Where(l => l.Side == 2).ToList();
            t.Extras = ds.Tables[3].ToList<StockJournalExtraDto>();
            return t;
        }

        public Task<ApiResponse<StockJournalDto>> Get(int companyId, int locationId, int voucherId, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<StockJournalDto>.Fail(FinanceVoucherService.NoBranch);
            if (showValue) await Cost(companyId, locationId);
            var t = await Read(companyId, locationId, voucherId);
            if (t == null) return ApiResponse<StockJournalDto>.Fail(NotFound);
            t.ShowValue = showValue;
            if (!showValue) StockJournalRules.HideCosts(t);
            return ApiResponse<StockJournalDto>.Ok(t);
        });

        public Task<ApiResponse<GodownTransferSavedDto>> Save(int companyId, int locationId, int userId, string? ip, StockJournalDto dto, bool showValue) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<GodownTransferSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<GodownTransferSavedDto>.Fail(FinanceVoucherService.NoBranch);
            var s = await _finance.GetSettings(companyId);
            if (!s.Success || s.Data!.Values.GetValueOrDefault("Finance.Enabled") != "1") return ApiResponse<GodownTransferSavedDto>.Fail(FinanceVoucherService.NotOn);
            if (!showValue)
            {
                StockJournalRules.KeepCosts(dto, dto.VoucherId > 0 ? await Read(companyId, locationId, dto.VoucherId) : null);
                if (dto.BomItemId is > 0) StockJournalRules.TakeCosts(dto, (await _boms.OfItem(companyId, locationId, dto.BomItemId.Value, dto.VoucherDate, true)).Data);
            }
            if (StockJournalRules.Prepare(dto, Today()) is { } problem) return ApiResponse<GodownTransferSavedDto>.Fail(problem);

            string template = "{N}", period = "ALL";
            if (dto.VoucherId <= 0)
            {
                var info = await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
                {
                    In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", StockJournalRules.StockJournal), In("@UserId", userId),
                });
                var all = info.Tables[0].ToList<VoucherSeriesRow>();
                var series = dto.SeriesId is > 0 ? all.FirstOrDefault(x => x.SeriesId == dto.SeriesId) : all.FirstOrDefault(x => x.IsUserDefault) ?? all.FirstOrDefault();
                dto.SeriesId = series?.SeriesId ?? dto.SeriesId;                       // the procedure refuses a new number without a series
                if (series != null)
                {
                    template = FinanceRules.NumberTemplate(VoucherRules.FormatOf(series, dto.VoucherDate!.Value), dto.VoucherDate!.Value);
                    period = VoucherRules.PeriodKey(series.RestartOn, dto.VoucherDate.Value);
                }
            }

            var dt = await GetDataTableAsync("fin.sp_StockJournal_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", Math.Max(0, dto.VoucherId)), In("@Version", dto.Version),
                In("@VoucherDate", dto.VoucherDate), In("@FromGodownId", dto.FromGodownId > 0 ? dto.FromGodownId : null), In("@ToGodownId", dto.ToGodownId > 0 ? dto.ToGodownId : null),
                In("@Purpose", dto.Purpose), In("@DoneBy", dto.DoneBy), In("@Note", dto.Note),
                In("@Used", StockJournalRules.LinesJson(dto.Used)), In("@Made", StockJournalRules.LinesJson(dto.Made)), In("@Extras", StockJournalRules.ExtrasJson(dto.Extras)),
                 In("@SeriesId", dto.SeriesId), In("@PeriodKey", period), In("@Template", template),
                In("@ManualNo", dto.ManualNo), In("@UserId", userId), In("@Ip", ip),
            });
            return Saved(dt);
        });

        private static ApiResponse<GodownTransferSavedDto> Saved(System.Data.DataTable dt)
        {
            if (dt.Rows.Count == 0) return ApiResponse<GodownTransferSavedDto>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (!Convert.ToBoolean(r["Success"])) return ApiResponse<GodownTransferSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            return ApiResponse<GodownTransferSavedDto>.Ok(new GodownTransferSavedDto
            {
                VoucherId = Convert.ToInt32(r["VoucherId"]), VoucherNo = r["VoucherNo"] as string, Warnings = StockRules.Warnings(r["Warnings"] as string),
            }, r["Message"]?.ToString() ?? "");
        }

        public Task<ApiResponse<GodownTransferSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<GodownTransferSavedDto>.Fail(FinanceVoucherService.NoBranch);
            if (OrderRules.Reason(dto?.Reason, "Type why the stock journal is cancelled.") is { } bad) return ApiResponse<GodownTransferSavedDto>.Fail(bad);
            return Saved(await GetDataTableAsync("fin.sp_StockJournal_Cancel", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId), In("@Version", dto!.Version),
                In("@Reason", dto.Reason!.Trim()), In("@UserId", userId), In("@Ip", ip),
            }));
        });

        public Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId, bool showValue) => Guard(async () =>
        {
            if (await Read(companyId, locationId, voucherId) == null) return ApiResponse<List<VoucherAuditDto>>.Fail(NotFound);
            var all = await GetListAsync<VoucherAuditDto>("fin.sp_Voucher_History", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) });
            if (!showValue) all.ForEach(StockJournalRules.HideCosts);
            return ApiResponse<List<VoucherAuditDto>>.Ok(all);
        });
    }
}
