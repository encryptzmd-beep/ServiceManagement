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

        /// <summary>The vouchers entered, changed, approved or cancelled, of the branches the caller may open.</summary>
        Task<ApiResponse<VoucherTrailPageDto>> Vouchers(Gstr1Caller who, VoucherTrailQueryDto query, bool showValue);
        /// <summary>Every version of one voucher, newest first.</summary>
        Task<ApiResponse<VoucherTrailPageDto>> Versions(Gstr1Caller who, int voucherId, bool showValue);
        Task<ApiResponse<VoucherTrailSummaryDto>> VoucherSummary(Gstr1Caller who, VoucherTrailQueryDto query);
        Task<ApiResponse<VoucherTrailFiltersDto>> VoucherFilters(Gstr1Caller who);
    }

    /// <summary>On the tenant database: fin.MasterAudit (ProjectDB 70) and fin.VoucherAudit (ProjectDB 136) of the caller's tenant only.</summary>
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

        // ── the vouchers ──

        private static SqlParameter[] Scope(Gstr1Caller who, params SqlParameter[] more) =>
            new[] { In("@CompanyId", who.CompanyId), In("@MainUserId", who.MainUserId), In("@IsAdmin", who.IsAdmin) }.Concat(more).ToArray();

        public Task<ApiResponse<VoucherTrailPageDto>> Vouchers(Gstr1Caller who, VoucherTrailQueryDto query, bool showValue) => Guard(async () =>
        {
            var q = query ?? new VoucherTrailQueryDto();
            if (VoucherTrailRules.Prepare(q, Today()) is { } problem) return ApiResponse<VoucherTrailPageDto>.Fail(problem);
            var rows = await GetListAsync<VoucherTrailDbRow>("fin.sp_VoucherAudit_Search", Scope(who, In("@From", q.From), In("@To", q.To), In("@VoucherTypeId", q.Type), In("@LocationId", q.Branch),
                In("@UserId", q.UserId), In("@Kind", q.Kind == "A" ? null : q.Kind), In("@Search", q.Search), In("@BeforeId", q.BeforeId), In("@Take", q.Take)));
            return ApiResponse<VoucherTrailPageDto>.Ok(VoucherTrailRules.Page(rows, q.Take!.Value, showValue));
        });

        public Task<ApiResponse<VoucherTrailPageDto>> Versions(Gstr1Caller who, int voucherId, bool showValue) => Guard(async () =>
        {
            var rows = await GetListAsync<VoucherTrailDbRow>("fin.sp_VoucherAudit_Search", Scope(who, In("@VoucherId", voucherId), In("@Take", AuditTrailRules.MaxTake)));
            return rows.Count == 0 ? ApiResponse<VoucherTrailPageDto>.Fail("Voucher not found in a branch you may open.")
                : ApiResponse<VoucherTrailPageDto>.Ok(VoucherTrailRules.Page(rows, AuditTrailRules.MaxTake, showValue));
        });

        public Task<ApiResponse<VoucherTrailSummaryDto>> VoucherSummary(Gstr1Caller who, VoucherTrailQueryDto query) => Guard(async () =>
        {
            var q = query ?? new VoucherTrailQueryDto();
            if (VoucherTrailRules.Prepare(q, Today()) is { } problem) return ApiResponse<VoucherTrailSummaryDto>.Fail(problem);
            return ApiResponse<VoucherTrailSummaryDto>.Ok((await GetListAsync<VoucherTrailSummaryDto>("fin.sp_VoucherAudit_Summary", Scope(who, In("@From", q.From), In("@To", q.To),
                In("@VoucherTypeId", q.Type), In("@LocationId", q.Branch), In("@UserId", q.UserId), In("@Search", q.Search)))).First());
        });

        public Task<ApiResponse<VoucherTrailFiltersDto>> VoucherFilters(Gstr1Caller who) => Guard(async () =>
        {
            var ds = await GetDataSetAsync("fin.sp_VoucherAudit_Filters", Scope(who));
            static List<VoucherTrailChoiceDto> List(System.Data.DataTable t) =>
                t.Rows.Cast<System.Data.DataRow>().Select(r => new VoucherTrailChoiceDto { Id = Convert.ToInt32(r[0]), Name = Convert.ToString(r[1]) ?? "" }).ToList();
            var types = List(ds.Tables[1]);
            foreach (var t in types) t.Name = VoucherTrailRules.TypeChoice(t.Id, t.Name);
            return ApiResponse<VoucherTrailFiltersDto>.Ok(new VoucherTrailFiltersDto { LocationId = who.LocationId, Branches = List(ds.Tables[0]), Types = types, Users = List(ds.Tables[2]) });
        });
    }
}
