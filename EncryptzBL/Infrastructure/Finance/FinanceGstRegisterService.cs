using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Reports › Sales Register / Purchase Register (page 36). Read only, of the caller's branch.</summary>
    public interface IFinanceGstRegisterService
    {
        Task<ApiResponse<GstRegisterMonthsDto>> Months(int companyId, int locationId, string side, GstRegisterQueryDto q);
        Task<ApiResponse<GstRegisterRowsDto>> Rows(int companyId, int locationId, string side, GstRegisterQueryDto q);
    }

    /// <summary>On the company database (ProjectDB/101_Finance_Gst_Registers.sql).</summary>
    public sealed class FinanceGstRegisterService : BaseRepository, IFinanceGstRegisterService
    {
        public FinanceGstRegisterService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 51000) { return ApiResponse<T>.Fail(ex.Message); }
        }

        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        public Task<ApiResponse<GstRegisterMonthsDto>> Months(int companyId, int locationId, string side, GstRegisterQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<GstRegisterMonthsDto>.Fail(FinanceVoucherService.NoBranch);
            var s = GstRegisterRules.SideOf(side);
            if (s == null) return ApiResponse<GstRegisterMonthsDto>.Fail(GstRegisterRules.BadSide);
            q ??= new GstRegisterQueryDto();
            var (from, to, problem) = FinanceReportService.Period(q.From, q.To, Today());
            if (problem != null) return ApiResponse<GstRegisterMonthsDto>.Fail(problem);

            var ds = await GetDataSetAsync("fin.sp_GstRegister_Months", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@Side", s), In("@From", from), In("@To", to),
                In("@SeriesId", q.SeriesId > 0 ? q.SeriesId : null), In("@Returns", q.Returns),
            });
            if (ds.Tables.Count < 2) return ApiResponse<GstRegisterMonthsDto>.Fail(FinanceService.NotSetUp);
            var months = GstRegisterRules.BuildMonths(from, to, ds.Tables[0].ToList<GstRegisterMonthRow>());
            return ApiResponse<GstRegisterMonthsDto>.Ok(new GstRegisterMonthsDto
            {
                Side = s, From = from, To = to, Months = months, Totals = GstRegisterRules.Sum(months),
                Series = ds.Tables[1].ToList<GstRegisterSeriesDto>(),
            });
        });

        public Task<ApiResponse<GstRegisterRowsDto>> Rows(int companyId, int locationId, string side, GstRegisterQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<GstRegisterRowsDto>.Fail(FinanceVoucherService.NoBranch);
            var s = GstRegisterRules.SideOf(side);
            if (s == null) return ApiResponse<GstRegisterRowsDto>.Fail(GstRegisterRules.BadSide);
            q ??= new GstRegisterQueryDto();
            var (from, to, problem) = FinanceReportService.Period(q.From, q.To, Today());
            if (problem != null) return ApiResponse<GstRegisterRowsDto>.Fail(problem);
            var take = q.Take < 1 || q.Take > GstRegisterRules.MaxTake ? 200 : q.Take;

            var ds = await GetDataSetAsync("fin.sp_GstRegister_Rows", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@Side", s), In("@From", from), In("@To", to),
                In("@SeriesId", q.SeriesId > 0 ? q.SeriesId : null), In("@Returns", q.Returns), In("@Cancelled", q.Cancelled),
                In("@Search", string.IsNullOrWhiteSpace(q.Search) ? null : q.Search.Trim()), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            if (ds.Tables.Count < 2) return ApiResponse<GstRegisterRowsDto>.Fail(FinanceService.NotSetUp);
            var head = ds.Tables[0].ToList<GstRegisterTotalsDto>().FirstOrDefault() ?? new GstRegisterTotalsDto();
            var all = ds.Tables[0].Rows.Count > 0 && ds.Tables[0].Rows[0]["AllCount"] != DBNull.Value ? Convert.ToInt32(ds.Tables[0].Rows[0]["AllCount"]) : 0;
            var rows = ds.Tables[1].ToList<GstRegisterRowDto>();
            var more = rows.Count > take;
            if (more) rows = rows.Take(take).ToList();
            return ApiResponse<GstRegisterRowsDto>.Ok(new GstRegisterRowsDto { Side = s, From = from, To = to, AllCount = all, Totals = head, Rows = rows, HasMore = more });
        });
    }
}
