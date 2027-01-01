using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    public interface IFinanceProjectStatementService
    {
        Task<ApiResponse<ProjectStatementListDto>> List(int companyId, int locationId, ProjectStatementQueryDto q);
        /// <summary>The statement of 1 to 5 projects, or of a cost centre.</summary>
        Task<ApiResponse<ProjectStatementDto>> Statement(int companyId, int locationId, ProjectStatementQueryDto q);
        Task<ApiResponse<List<ProjectStatementVoucherDto>>> Vouchers(int companyId, int locationId, ProjectStatementQueryDto q);
    }

    /// <summary>Reads only, on the company database (ProjectDB/118_Finance_Project_Statement.sql).</summary>
    public sealed class FinanceProjectStatementService : BaseRepository, IFinanceProjectStatementService
    {
        private readonly IFinanceStockCostingService _costing;

        public FinanceProjectStatementService(DbHelper db, IFinanceStockCostingService costing) : base(db) => _costing = costing;

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
        }

        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        /// <summary>Costs the items that wait (5 seconds at most); a lock or a timeout must not close the page.</summary>
        private async Task Cost(int companyId, int locationId)
        {
            try { await _costing.RunPending(companyId, locationId, FinanceStockReportService.CostWait); }
            catch (SqlException ex) when (ex.Number is 1205 or 1222 or -2) { }
        }

        private async Task<(DateTime From, DateTime To, string? Problem)> Period(int companyId, ProjectStatementQueryDto q)
        {
            if (!q.Whole) return FinanceReportService.Period(q.From, q.To, Today());
            var dt = await GetDataTableByQueryAsync("SELECT TOP (1) StartDate FROM fin.FinancialYear WHERE CompanyId = @CompanyId ORDER BY IsBooksStartYear DESC, StartDate", new[] { In("@CompanyId", companyId) });
            var today = Today();
            return (dt.Rows.Count > 0 ? Convert.ToDateTime(dt.Rows[0][0]) : new DateTime(today.Month < 4 ? today.Year - 1 : today.Year, 4, 1), today, null);
        }

        private Task<DataSet> Read(int companyId, int locationId, DateTime from, DateTime to, int view, List<int> projects, ProjectStatementQueryDto q) => GetDataSetAsync("fin.sp_ProjectStatement", new[]
        {
            In("@CompanyId", companyId), In("@LocationId", locationId), In("@From", from), In("@To", to), In("@View", view),
            In("@Projects", projects.Count == 0 ? null : JsonSerializer.Serialize(projects)), In("@CostCentreId", q.CostCentreId is > 0 ? q.CostCentreId : null),
            In("@Section", view == 3 ? q.Section : null), In("@Kind", view == 3 ? q.Kind : null), In("@RefId", view == 3 ? q.RefId : null),
        });

        private static T Names<T>(T d, DataSet ds, int at, DateTime from, DateTime to) where T : ProjectStatementBaseDto
        {
            (d.From, d.To) = (from, to);
            d.Projects = ds.Tables[at].ToList<ProjectStatementProjectDto>();
            d.CostCentres = ds.Tables[at + 1].ToList<ProjectStatementCentreDto>();
            d.LeftOut = ds.Tables[at + 2].ToList<ProfitLeftOutDto>();
            d.Updating = ds.Tables[at + 3].ToList<StockPendingRow>().Select(p => p.Name).ToList();
            return d;
        }

        public Task<ApiResponse<ProjectStatementListDto>> List(int companyId, int locationId, ProjectStatementQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<ProjectStatementListDto>.Fail(FinanceVoucherService.NoBranch);
            q = new ProjectStatementQueryDto { From = q?.From, To = q?.To, Whole = q?.Whole ?? false };
            var (from, to, problem) = await Period(companyId, q);
            if (problem != null) return ApiResponse<ProjectStatementListDto>.Fail(problem);
            await Cost(companyId, locationId);
            var ds = await Read(companyId, locationId, from, to, 1, new(), q);
            var d = Names(new ProjectStatementListDto { Rows = ds.Tables[0].ToList<ProjectStatementRowDto>() }, ds, 1, from, to);
            d.Total = ProjectStatementRules.Total(d.Rows);
            return ApiResponse<ProjectStatementListDto>.Ok(d);
        });

        public Task<ApiResponse<ProjectStatementDto>> Statement(int companyId, int locationId, ProjectStatementQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<ProjectStatementDto>.Fail(FinanceVoucherService.NoBranch);
            var ids = ProjectStatementRules.Projects(q?.Projects);
            if (ids == null) return ApiResponse<ProjectStatementDto>.Fail($"Choose at most {ProjectStatementRules.MaxProjects} projects.");
            if (ids.Count == 0 && q!.CostCentreId is not > 0) return ApiResponse<ProjectStatementDto>.Fail("Choose a project.");
            var (from, to, problem) = await Period(companyId, q!);
            if (problem != null) return ApiResponse<ProjectStatementDto>.Fail(problem);
            await Cost(companyId, locationId);
            var ds = await Read(companyId, locationId, from, to, 2, ids, q!);
            var d = Names(new ProjectStatementDto
            {
                Lines = ds.Tables[0].ToList<ProjectStatementLineDto>(), Months = ds.Tables[1].ToList<ProjectStatementMonthDto>(), Bills = ds.Tables[2].ToList<ProjectStatementBillsDto>(),
            }, ds, 3, from, to);
            if (ids.Any(id => id != 0 && d.Projects.All(p => p.FinProjectId != id))) return ApiResponse<ProjectStatementDto>.Fail("That project is not in this branch.");
            if (q!.CostCentreId is > 0 && d.CostCentres.All(c => c.CostCentreId != q.CostCentreId)) return ApiResponse<ProjectStatementDto>.Fail("That cost centre is not in this branch.");
            d.Total = ProjectStatementRules.Total(d.Lines);
            return ApiResponse<ProjectStatementDto>.Ok(d);
        });

        public Task<ApiResponse<List<ProjectStatementVoucherDto>>> Vouchers(int companyId, int locationId, ProjectStatementQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<List<ProjectStatementVoucherDto>>.Fail(FinanceVoucherService.NoBranch);
            q ??= new();
            var ids = ProjectStatementRules.Projects(q.Projects);
            if (ids == null || ProjectStatementRules.Line(q) != null) return ApiResponse<List<ProjectStatementVoucherDto>>.Fail(ProjectStatementRules.Line(q) ?? "Choose a project.");
            var (from, to, problem) = await Period(companyId, q);
            if (problem != null) return ApiResponse<List<ProjectStatementVoucherDto>>.Fail(problem);
            var ds = await Read(companyId, locationId, from, to, 3, ids, q);
            return ApiResponse<List<ProjectStatementVoucherDto>>.Ok(ds.Tables[0].ToList<ProjectStatementVoucherDto>());
        });
    }
}
