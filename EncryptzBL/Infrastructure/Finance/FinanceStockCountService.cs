using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Inventory › Physical Stock (page 39), of the caller's branch.</summary>
    public interface IFinanceStockCountService
    {
        Task<ApiResponse<VoucherNewDto>> NewCount(int companyId, int locationId, int userId, DateTime? date);
        Task<ApiResponse<StockCountPageDto>> List(int companyId, int locationId, StockCountListQueryDto q, bool showValue);
        Task<ApiResponse<StockCountSheetDto>> Sheet(int companyId, int locationId, StockCountSheetQueryDto q, bool showValue);
        /// <summary>By its own id, or by the id of its voucher.</summary>
        Task<ApiResponse<StockCountDto>> Get(int companyId, int locationId, int? id, int? voucherId, bool showValue);
        /// <summary>Saves the count; adjust also corrects the stock (only a count already saved).</summary>
        Task<ApiResponse<StockCountSavedDto>> Save(int companyId, int locationId, int userId, string? ip, StockCountDto dto, bool adjust);
        Task<ApiResponse<StockCountSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int id, OrderActionDto dto);
        Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int id);
    }

    /// <summary>On the company database (ProjectDB/104_Finance_Physical_Stock.sql); the stock through fin.sp_Stock_Write (ProjectDB 93). Nothing is posted.</summary>
    public sealed class FinanceStockCountService : BaseRepository, IFinanceStockCountService
    {
        public const string NotFound = "Count not found in this branch.";

        private readonly IFinanceVoucherService _vouchers;
        private readonly IFinanceService _finance;
        private readonly IFinanceStockCostingService _costing;

        public FinanceStockCountService(DbHelper db, IFinanceVoucherService vouchers, IFinanceService finance, IFinanceStockCostingService costing) : base(db)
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
            catch (SqlException ex) when (ex.Number == 51000 || ex.Number == StockRules.RefusalNumber) { return ApiResponse<T>.Fail(ex.Message); }   // books lock, stock refusal
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("That number is already used in this series. Try again for the next one."); }
        }

        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        /// <summary>Costs the items that wait (5 seconds at most); a lock or a timeout must not close the page.</summary>
        private async Task Cost(int companyId, int locationId)
        {
            try { await _costing.RunPending(companyId, locationId, FinanceStockReportService.CostWait); }
            catch (SqlException ex) when (ex.Number is 1205 or 1222 or -2) { }
        }

        public Task<ApiResponse<VoucherNewDto>> NewCount(int companyId, int locationId, int userId, DateTime? date)
            => _vouchers.NewVoucher(companyId, locationId, userId, StockCountRules.PhysicalStock, date);

        public Task<ApiResponse<StockCountPageDto>> List(int companyId, int locationId, StockCountListQueryDto q, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<StockCountPageDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new StockCountListQueryDto();
            if (showValue && q.Skip <= 0) await Cost(companyId, locationId);
            var take = Math.Clamp(q.Take, 1, 1000);
            var ds = await GetDataSetAsync("fin.sp_StockCount_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@Chip", q.Chip), In("@ShowCancelled", q.ShowCancelled),
                In("@From", q.From?.Date), In("@To", q.To?.Date), In("@Search", q.Search?.Trim()), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            var page = ds.Tables[0].ToList<StockCountPageDto>().FirstOrDefault() ?? new StockCountPageDto();
            var rows = ds.Tables[1].ToList<StockCountRowDto>();
            page.HasMore = rows.Count > take;
            page.Rows = rows.Take(take).ToList();
            page.ShowValue = showValue;
            if (!showValue) foreach (var r in page.Rows) r.ShortValue = r.ExtraValue = null;
            return ApiResponse<StockCountPageDto>.Ok(page);
        });

        public Task<ApiResponse<StockCountSheetDto>> Sheet(int companyId, int locationId, StockCountSheetQueryDto q, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<StockCountSheetDto>.Fail(FinanceVoucherService.NoBranch);
            if (q?.AsOn is not { } on || on.Year is < 2000 or > 2200) return ApiResponse<StockCountSheetDto>.Fail("Enter the date of the count.");
            if (q.GodownId <= 0) return ApiResponse<StockCountSheetDto>.Fail("Choose a godown of this branch.");
            if (showValue) await Cost(companyId, locationId);
            var ds = await GetDataSetAsync("fin.sp_StockCount_Sheet", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@AsOn", on.Date), In("@GodownId", q.GodownId),
                In("@ItemGroupId", q.ItemGroupId is > 0 ? q.ItemGroupId : null), In("@AllItems", q.AllItems), In("@StockCountId", q.Id is > 0 ? q.Id : null),
            });
            var s = new StockCountSheetDto { ShowValue = showValue, Lines = ds.Tables[0].ToList<StockCountLineDto>(), Updating = Convert.ToInt32(ds.Tables[2].Rows[0]["Updating"]) };
            StockCountRules.AddSerials(s.Lines, ds.Tables[1].ToList<StockCountSerialRow>());
            if (!showValue) StockCountRules.HideValues(s.Lines);
            return ApiResponse<StockCountSheetDto>.Ok(s);
        });

        private async Task<StockCountDto?> Read(int companyId, int locationId, int? id, int? voucherId)
        {
            var ds = await GetDataSetAsync("fin.sp_StockCount_Get", new[]
                { In("@CompanyId", companyId), In("@LocationId", locationId), In("@StockCountId", id), In("@VoucherId", voucherId) });
            var c = ds.Tables[0].ToList<StockCountDto>().FirstOrDefault();
            if (c == null) return null;
            c.Lines = ds.Tables[1].ToList<StockCountLineDto>();
            StockCountRules.AddSerials(c.Lines, ds.Tables[2].ToList<StockCountSerialRow>());
            return c;
        }

        public Task<ApiResponse<StockCountDto>> Get(int companyId, int locationId, int? id, int? voucherId, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<StockCountDto>.Fail(FinanceVoucherService.NoBranch);
            if (showValue) await Cost(companyId, locationId);
            var c = await Read(companyId, locationId, id, voucherId);
            if (c == null) return ApiResponse<StockCountDto>.Fail(NotFound);
            c.ShowValue = showValue;
            if (!showValue) StockCountRules.HideValues(c.Lines);
            return ApiResponse<StockCountDto>.Ok(c);
        });

        public Task<ApiResponse<StockCountSavedDto>> Save(int companyId, int locationId, int userId, string? ip, StockCountDto dto, bool adjust) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<StockCountSavedDto>.Fail("Nothing to save.");
            if (locationId <= 0) return ApiResponse<StockCountSavedDto>.Fail(FinanceVoucherService.NoBranch);
            var s = await _finance.GetSettings(companyId);
            if (!s.Success || s.Data!.Values.GetValueOrDefault("Finance.Enabled") != "1") return ApiResponse<StockCountSavedDto>.Fail(FinanceVoucherService.NotOn);
            if (adjust && dto.StockCountId <= 0) return ApiResponse<StockCountSavedDto>.Fail("Save the count first, then adjust the stock.");
            if (StockCountRules.Prepare(dto, adjust, Today()) is { } problem) return ApiResponse<StockCountSavedDto>.Fail(problem);

            string template = "{N}", period = "ALL";
            if (adjust)
            {
                var info = await GetDataSetAsync("fin.sp_Voucher_NewInfo", new[]
                {
                    In("@CompanyId", companyId), In("@LocationId", locationId), In("@VoucherTypeId", StockCountRules.PhysicalStock), In("@UserId", userId),
                });
                var all = info.Tables[0].ToList<VoucherSeriesRow>();
                var series = dto.SeriesId is > 0 ? all.FirstOrDefault(x => x.SeriesId == dto.SeriesId) : all.FirstOrDefault(x => x.IsUserDefault) ?? all.FirstOrDefault();
                dto.SeriesId = series?.SeriesId ?? dto.SeriesId;                       // the procedure refuses a new number without a series
                if (series != null)
                {
                    template = FinanceRules.NumberTemplate(VoucherRules.FormatOf(series, dto.AsOn!.Value), dto.AsOn!.Value);
                    period = VoucherRules.PeriodKey(series.RestartOn, dto.AsOn.Value);
                }
            }

            var dt = await GetDataTableAsync("fin.sp_StockCount_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@StockCountId", Math.Max(0, dto.StockCountId)), In("@Version", dto.Version),
                In("@AsOn", dto.AsOn), In("@GodownId", dto.GodownId), In("@ItemGroupId", dto.ItemGroupId), In("@AllItems", dto.AllItems),
                In("@CountedBy", dto.CountedBy), In("@Note", dto.Note), In("@Lines", StockCountRules.LinesJson(dto.Lines)), In("@Adjust", adjust),
                In("@SeriesId", dto.SeriesId), In("@PeriodKey", period), In("@Template", template), In("@ManualNo", dto.ManualNo), In("@UserId", userId), In("@Ip", ip),
            });
            if (dt.Rows.Count == 0) return ApiResponse<StockCountSavedDto>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            var saved = new StockCountSavedDto
            {
                StockCountId = Convert.ToInt32(r["Id"]), VoucherId = r["VoucherId"] as int?, VoucherNo = r["VoucherNo"] as string,
                Warnings = StockRules.Warnings(r["Warnings"] as string), BookChanged = Convert.ToBoolean(r["BookChanged"]),
            };
            if (Convert.ToBoolean(r["Success"])) return ApiResponse<StockCountSavedDto>.Ok(saved, r["Message"]?.ToString() ?? "");
            var fail = ApiResponse<StockCountSavedDto>.Fail(r["Message"]?.ToString() ?? "");
            fail.Data = saved;                                                         // BookChanged: the page reads the books again
            return fail;
        });

        public Task<ApiResponse<StockCountSavedDto>> Cancel(int companyId, int locationId, int userId, string? ip, int id, OrderActionDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<StockCountSavedDto>.Fail(FinanceVoucherService.NoBranch);
            if (OrderRules.Reason(dto?.Reason, "Type why the count is cancelled.") is { } bad) return ApiResponse<StockCountSavedDto>.Fail(bad);
            var r = (await GetDataTableAsync("fin.sp_StockCount_Cancel", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@StockCountId", id), In("@Version", dto!.Version),
                In("@Reason", dto.Reason!.Trim()), In("@UserId", userId), In("@Ip", ip),
            })).Rows[0];
            return Convert.ToBoolean(r["Success"])
                ? ApiResponse<StockCountSavedDto>.Ok(new StockCountSavedDto { StockCountId = id, Warnings = StockRules.Warnings(r["Warnings"] as string) }, r["Message"]?.ToString() ?? "")
                : ApiResponse<StockCountSavedDto>.Fail(r["Message"]?.ToString() ?? "");
        });

        /// <summary>From the first Adjust on; a count that is still being counted has no history.</summary>
        public Task<ApiResponse<List<VoucherAuditDto>>> History(int companyId, int locationId, int id) => Guard(async () =>
        {
            var c = await Read(companyId, locationId, id, null);
            if (c == null) return ApiResponse<List<VoucherAuditDto>>.Fail(NotFound);
            if (c.VoucherId == null) return ApiResponse<List<VoucherAuditDto>>.Ok(new());
            return ApiResponse<List<VoucherAuditDto>>.Ok(await GetListAsync<VoucherAuditDto>("fin.sp_Voucher_History", new[] { In("@CompanyId", companyId), In("@VoucherId", c.VoucherId) }));
        });
    }
}
