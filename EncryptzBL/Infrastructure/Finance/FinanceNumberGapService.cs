using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using R = EncryptzBL.Common.Finance.NumberGapRules;

namespace EncryptzBL.Infrastructure.Finance
{
    public interface IFinanceNumberGapService
    {
        /// <summary>year: the year the financial year begins in; null = the present one.</summary>
        Task<ApiResponse<NumberGapsDto>> Read(Gstr1Caller who, int? year);
        Task<ApiResponse<int>> SaveReason(Gstr1Caller who, int userId, string? ip, GapReasonSaveDto dto);
    }

    /// <summary>Voucher Number Gaps (page 58) on the tenant database (ProjectDB/133_Finance_Number_Gaps.sql): of the branches the person may open.</summary>
    public sealed class FinanceNumberGapService : BaseRepository, IFinanceNumberGapService
    {
        public FinanceNumberGapService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);
        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
        }

        public Task<ApiResponse<NumberGapsDto>> Read(Gstr1Caller who, int? year) => Guard(async () =>
        {
            if (who.LocationId <= 0) return ApiResponse<NumberGapsDto>.Fail(FinanceVoucherService.NoBranch);
            var today = Today();
            var y = year ?? R.YearOf(today);
            if (y is < 2000 or > 2098) return ApiResponse<NumberGapsDto>.Fail("Choose a financial year.");
            var (from, to, key) = R.Year(y);
            var ds = await GetDataSetAsync("fin.sp_NumberGaps", new[]
            {
                In("@CompanyId", who.CompanyId), In("@MainUserId", who.MainUserId), In("@IsAdmin", who.IsAdmin), In("@From", from), In("@To", to), In("@YearKey", key), In("@Take", R.MaxCancelled + 1),
            });
            var cancelled = ds.Tables[5].ToList<GapCancelledRow>();
            return ApiResponse<NumberGapsDto>.Ok(new NumberGapsDto
            {
                Year = y, From = from, To = to, LocationId = who.LocationId, Cut = cancelled.Count > R.MaxCancelled,
                Years = ds.Tables[0].Rows.Cast<System.Data.DataRow>().Select(r => R.YearOf(Convert.ToDateTime(r["StartDate"]))).Append(R.YearOf(today)).Append(y).Distinct().OrderDescending().ToList(),
                Branches = ds.Tables[1].ToList<GapBranchDto>(),
                Rows = R.Rows(ds.Tables[2].ToList<GapSeriesRow>(), ds.Tables[3].ToList<SeriesCounterRow>(), ds.Tables[4].ToList<GapRunRow>(), cancelled.Take(R.MaxCancelled).ToList(), ds.Tables[6].ToList<GapReasonRow>(), from, to, today),
            });
        });

        public Task<ApiResponse<int>> SaveReason(Gstr1Caller who, int userId, string? ip, GapReasonSaveDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            if (R.CheckReason(dto) is { } problem) return ApiResponse<int>.Fail(problem);
            var now = await Read(who, dto.Year);
            if (!now.Success) return ApiResponse<int>.Fail(now.Message);
            // only numbers that are missing now, in a branch the person may open
            var row = now.Data!.Rows.FirstOrDefault(r => r.SeriesId == dto.SeriesId && r.PeriodKey == dto.PeriodKey && string.Equals(r.Stem, dto.Stem, StringComparison.OrdinalIgnoreCase));
            var gap = row?.Gaps.FirstOrDefault(g => g.Kind == "missing" && g.From == dto.From && g.To == dto.To);
            if (row == null || gap == null) return ApiResponse<int>.Fail("These numbers are not missing any more, or not in a branch you may open. Reload the page.");
            if (gap.Reason == dto.Reason) return ApiResponse<int>.Ok(dto.SeriesId, "Reason saved.");
            var r = (await GetDataTableAsync("fin.sp_NumberGap_ReasonSave", new[]
            {
                In("@CompanyId", who.CompanyId), In("@SeriesId", row.SeriesId), In("@PeriodKey", row.PeriodKey), In("@Stem", row.Stem), In("@FromNo", gap.From), In("@ToNo", gap.To), In("@Reason", dto.Reason), In("@UserId", userId),
            })).Rows[0];
            if (!Convert.ToBoolean(r["Success"])) return ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "Could not save.");
            // in the Audit Trail under the series, old reason and new
            var name = gap.From == gap.To ? gap.FromNo : $"{gap.FromNo} to {gap.ToNo}";
            await ExecuteAsync("fin.sp_MasterAudit_Write", new[]
            {
                In("@CompanyId", who.CompanyId), In("@EntityName", "VoucherSeries"), In("@EntityId", row.SeriesId), In("@Action", "U"),
                In("@Changes", FinanceRules.Changes(new (string, object?, object?)[] { ($"Reason for missing {name}", gap.Reason, dto.Reason) })), In("@UserId", userId), In("@Ip", ip),
            });
            return ApiResponse<int>.Ok(Convert.ToInt32(r["Id"]), "Reason saved.");
        });
    }
}
