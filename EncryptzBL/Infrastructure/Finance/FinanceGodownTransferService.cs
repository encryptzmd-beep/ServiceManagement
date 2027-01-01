using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Inventory › Godown Transfer (page 40), of the caller's branch.</summary>
    public interface IFinanceGodownTransferService
    {
        Task<ApiResponse<VoucherNewDto>> NewTransfer(int companyId, int locationId, int userId, DateTime? date);
        Task<ApiResponse<GodownTransferPageDto>> List(int companyId, int locationId, GodownTransferListQueryDto q, bool showValue);
        /// <summary>What can be moved out of a godown on a date.</summary>
        Task<ApiResponse<GodownStockDto>> Stock(int companyId, int locationId, GodownStockQueryDto q, bool showValue);
        Task<ApiResponse<GodownTransferDto>> Get(int companyId, int locationId, int voucherId, bool showValue);
        Task<ApiResponse<GodownTransferSavedDto>> Save(int companyId, int locationId, int userId, string? ip, GodownTransferDto dto);
        Task<ApiResponse<GodownTransferSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int voucherId, OrderActionDto dto);
        Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId);
    }

    /// <summary>On the company database (ProjectDB/105_Finance_Godown_Transfer.sql); the stock through fin.sp_Stock_Write (ProjectDB 93). Nothing is posted.</summary>
    public sealed class FinanceGodownTransferService : BaseRepository, IFinanceGodownTransferService
    {
        public const string NotFound = "Transfer not found in this branch.";

        private readonly IFinanceVoucherService _vouchers;
        private readonly IFinanceService _finance;
        private readonly IFinanceStockCostingService _costing;

        public FinanceGodownTransferService(DbHelper db, IFinanceVoucherService vouchers, IFinanceService finance, IFinanceStockCostingService costing) : base(db)
        {
            _vouchers = vouchers;
            _finance = finance;
            _costing = costing;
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

        public Task<ApiResponse<VoucherNewDto>> NewTransfer(int companyId, int locationId, int userId, DateTime? date)
            => _vouchers.NewVoucher(companyId, locationId, userId, GodownTransferRules.GodownTransfer, date);

        public Task<ApiResponse<GodownTransferPageDto>> List(int companyId, int locationId, GodownTransferListQueryDto q, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<GodownTransferPageDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new GodownTransferListQueryDto();
            if (showValue && q.Skip <= 0) await Cost(companyId, locationId);
            var take = Math.Clamp(q.Take, 1, 1000);
            var rows = await GetListAsync<GodownTransferRowDto>("fin.sp_GodownTransfer_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@GodownId", q.GodownId is > 0 ? q.GodownId : null), In("@ShowCancelled", q.ShowCancelled),
                In("@From", q.From?.Date), In("@To", q.To?.Date), In("@Search", q.Search?.Trim()), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            var page = new GodownTransferPageDto { ShowValue = showValue, HasMore = rows.Count > take, Rows = rows.Take(take).ToList() };
            if (!showValue) foreach (var r in page.Rows) r.Value = null;
            return ApiResponse<GodownTransferPageDto>.Ok(page);
        });

        public Task<ApiResponse<GodownStockDto>> Stock(int companyId, int locationId, GodownStockQueryDto q, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<GodownStockDto>.Fail(FinanceVoucherService.NoBranch);
            if (q?.AsOn is not { } on || on.Year is < 2000 or > 2200) return ApiResponse<GodownStockDto>.Fail("Enter the date.");
            if (q.FromGodownId <= 0) return ApiResponse<GodownStockDto>.Fail("Choose the godown the goods leave.");
            if (showValue) await Cost(companyId, locationId);
            var ds = await GetDataSetAsync("fin.sp_GodownTransfer_Stock", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@AsOn", on.Date), In("@FromGodownId", q.FromGodownId),
                In("@ToGodownId", q.ToGodownId is > 0 ? q.ToGodownId : null), In("@VoucherId", q.VoucherId is > 0 ? q.VoucherId : null),
            });
            var s = new GodownStockDto { ShowValue = showValue, Rows = ds.Tables[0].ToList<GodownStockRowDto>() };
            var serials = GodownTransferRules.SerialsBy(ds.Tables[1].ToList<GodownSerialRow>());
            foreach (var r in s.Rows)
            {
                if (r.TrackSerial) r.Serials = serials[GodownTransferRules.Key(r.ItemId, r.BatchNo)].ToList();
                if (!showValue) r.UnitCost = null;
            }
            return ApiResponse<GodownStockDto>.Ok(s);
        });

        private async Task<GodownTransferDto?> Read(int companyId, int locationId, int voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_GodownTransfer_Get", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId) });
            var t = ds.Tables[0].ToList<GodownTransferDto>().FirstOrDefault();
            if (t == null) return null;
            t.Lines = ds.Tables[1].ToList<GodownTransferLineDto>();
            var serials = GodownTransferRules.SerialsBy(ds.Tables[2].ToList<GodownSerialRow>());
            foreach (var l in t.Lines.Where(l => l.TrackSerial)) l.Serials = serials[GodownTransferRules.Key(l.ItemId, l.BatchNo)].ToList();
            return t;
        }

        public Task<ApiResponse<GodownTransferDto>> Get(int companyId, int locationId, int voucherId, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<GodownTransferDto>.Fail(FinanceVoucherService.NoBranch);
            if (showValue) await Cost(companyId, locationId);
            var t = await Read(companyId, locationId, voucherId);
            if (t == null) return ApiResponse<GodownTransferDto>.Fail(NotFound);
            t.ShowValue = showValue;
            if (!showValue) foreach (var l in t.Lines) l.UnitCost = l.Value = null;
            return ApiResponse<GodownTransferDto>.Ok(t);
        });

        public Task<ApiResponse<GodownTransferSavedDto>> Save(int companyId, int locationId, int userId, string? ip, GodownTransferDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<GodownTransferSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<GodownTransferSavedDto>.Fail(FinanceVoucherService.NoBranch);
            var s = await _finance.GetSettings(companyId);
            if (!s.Success || s.Data!.Values.GetValueOrDefault("Finance.Enabled") != "1") return ApiResponse<GodownTransferSavedDto>.Fail(FinanceVoucherService.NotOn);
            if (GodownTransferRules.Prepare(dto, Today()) is { } problem) return ApiResponse<GodownTransferSavedDto>.Fail(problem);

            string template = "{N}", period = "ALL";
            if (dto.VoucherId <= 0)
            {
                var info = await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
                {
                    In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", GodownTransferRules.GodownTransfer), In("@UserId", userId),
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

            var dt = await GetDataTableAsync("fin.sp_GodownTransfer_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", Math.Max(0, dto.VoucherId)), In("@Version", dto.Version),
                In("@VoucherDate", dto.VoucherDate), In("@FromGodownId", dto.FromGodownId), In("@ToGodownId", dto.ToGodownId), In("@MovedBy", dto.MovedBy), In("@Note", dto.Note),
                In("@Lines", GodownTransferRules.LinesJson(dto.Lines)), In("@SeriesId", dto.SeriesId), In("@PeriodKey", period), In("@Template", template),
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
            if (OrderRules.Reason(dto?.Reason, "Type why the transfer is cancelled.") is { } bad) return ApiResponse<GodownTransferSavedDto>.Fail(bad);
            return Saved(await GetDataTableAsync("fin.sp_GodownTransfer_Cancel", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherId", voucherId), In("@Version", dto!.Version),
                In("@Reason", dto.Reason!.Trim()), In("@UserId", userId), In("@Ip", ip),
            }));
        });

        public Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            if (await Read(companyId, locationId, voucherId) == null) return ApiResponse<List<VoucherAuditDto>>.Fail(NotFound);
            return ApiResponse<List<VoucherAuditDto>>.Ok(await GetListAsync<VoucherAuditDto>("fin.sp_Voucher_History", new[] { In("@CompanyId", companyId), In("@VoucherId", voucherId) }));
        });
    }
}
