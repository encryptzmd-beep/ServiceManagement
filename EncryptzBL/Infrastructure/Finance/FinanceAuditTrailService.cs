using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Audit › Audit Trail (page 7). Read only.</summary>
    public interface IFinanceAuditTrailService
    {
        Task<ApiResponse<AuditTrailPageDto>> Search(int companyId, AuditTrailQueryDto query);
        Task<ApiResponse<List<AuditTrailUserDto>>> Users(int companyId);
    }

    /// <summary>On the company database (ProjectDB/70_Finance_Audit_Trail.sql): fin.MasterAudit of the caller's company only.</summary>
    public sealed class FinanceAuditTrailService : BaseRepository, IFinanceAuditTrailService
    {
        public FinanceAuditTrailService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
        }

        /// <summary>The tenant's date: the audit rows are written in India time (fin.MasterAudit.At).</summary>
        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        public Task<ApiResponse<AuditTrailPageDto>> Search(int companyId, AuditTrailQueryDto query) => Guard(async () =>
        {
            var q = query ?? new AuditTrailQueryDto();
            if (AuditTrailRules.Prepare(q, Today()) is { } problem) return ApiResponse<AuditTrailPageDto>.Fail(problem);
            var rows = await GetListAsync<AuditTrailRowDto>("fin.sp_MasterAudit_Search", new[]
            {
                In("@CompanyId", companyId), In("@From", q.From), In("@To", q.To), In("@EntityName", q.Entity),
                In("@UserId", q.UserId), In("@Action", q.Action), In("@Search", q.Search), In("@BeforeId", q.BeforeId), In("@Take", q.Take),
            });
            return ApiResponse<AuditTrailPageDto>.Ok(AuditTrailRules.Page(rows, q.Take!.Value));
        });

        public Task<ApiResponse<List<AuditTrailUserDto>>> Users(int companyId) => Guard(async () =>
            ApiResponse<List<AuditTrailUserDto>>.Ok(await GetListAsync<AuditTrailUserDto>("fin.sp_MasterAudit_Users", new[] { In("@CompanyId", companyId) })));
    }
}
