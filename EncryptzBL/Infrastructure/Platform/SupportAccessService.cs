using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using System.Collections.Concurrent;
using System.Data;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>Support access (MainDB 55): given by a company administrator, opened by a platform user with tenants.support.</summary>
    public interface ISupportAccessService
    {
        Task<ApiResponse<SupportAccessView>> ForCompany(int companyId, bool withHistory);
        Task<ApiResponse<int>> Grant(int companyId, int userId, SupportAccessGrantRequest req);
        Task<ApiResponse<int>> End(int companyId, int userId);
        /// <summary>A one-time code for a support tab of the company's current access (audited).</summary>
        Task<ApiResponse<string>> Open(int companyId, PlatformCaller caller);
        Task<SupportAccessRedeemed?> Redeem(string code);
        /// <summary>Whether the access of a session is still on (kept 10 seconds; an end is seen within that).</summary>
        Task<SupportAccessCheck?> Check(int grantId);
        Task Log(SupportSession session, string method, string path, int statusCode);
    }

    public sealed class SupportAccessService : BaseRepository, ISupportAccessService
    {
        /// <summary>The checks of this process, kept 10 seconds: grant id → the check and when it was read.</summary>
        private static readonly ConcurrentDictionary<int, (SupportAccessCheck? Check, DateTime At)> Checks = new();
        private static readonly TimeSpan CheckFor = TimeSpan.FromSeconds(10);

        public SupportAccessService(MainDbHelper db) : base(db) { }

        public async Task<ApiResponse<SupportAccessView>> ForCompany(int companyId, bool withHistory)
        {
            var ds = await GetDataSetAsync("sp_SupportAccess_ForCompany", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@WithLog", withHistory)
            });
            var grants = ds.Tables.Count > 0 ? ds.Tables[0].ToList<SupportAccessGrantRow>() : new();
            return ApiResponse<SupportAccessView>.Ok(new SupportAccessView
            {
                Current = grants.FirstOrDefault(g => g.IsActive),
                CanManage = withHistory,
                Grants = withHistory ? grants : new(),
                Log = withHistory && ds.Tables.Count > 1 ? ds.Tables[1].ToList<SupportAccessLogRow>() : new()
            });
        }

        public async Task<ApiResponse<int>> Grant(int companyId, int userId, SupportAccessGrantRequest req)
        {
            req ??= new();
            if (SupportAccessRules.GrantProblem(req.Mode, req.Hours) is { } problem) return ApiResponse<int>.Fail(problem);
            var note = (req.Note ?? "").Trim();
            if (note.Length > 300) return ApiResponse<int>.Fail("The note is up to 300 characters.");
            return TenantDeleteService.Result(await GetDataTableAsync("sp_SupportAccess_Grant", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@UserId", userId),
                SqlParameterHelper.Input("@Mode", req.Mode),
                SqlParameterHelper.Input("@Hours", req.Hours),
                SqlParameterHelper.Input("@TicketId", req.TicketId is > 0 ? req.TicketId : null),
                SqlParameterHelper.Input("@Note", note.Length == 0 ? null : note)
            }), "GrantId");
        }

        public async Task<ApiResponse<int>> End(int companyId, int userId)
        {
            var result = TenantDeleteService.Result(await GetDataTableAsync("sp_SupportAccess_End", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@UserId", userId)
            }));
            // this process sees the end at once; another one within 10 seconds
            Checks.Clear();
            return result;
        }

        public async Task<ApiResponse<string>> Open(int companyId, PlatformCaller caller)
        {
            var code = SupportAccessRules.NewCode();
            var dt = await GetDataTableAsync("sp_SupportAccess_Open", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@PlatformUserId", caller.PlatformUserId),
                new SqlParameter("@CodeHash", SqlDbType.Binary, 32) { Value = SupportAccessRules.Hash(code) },
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            var result = TenantDeleteService.Result(dt, "GrantId");
            return result.Success ? ApiResponse<string>.Ok(code, result.Message) : ApiResponse<string>.Fail(result.Message);
        }

        public async Task<SupportAccessRedeemed?> Redeem(string code)
        {
            if (!SupportAccessRules.LooksLikeCode(code)) return null;
            var dt = await GetDataTableAsync("sp_SupportAccess_Redeem", new[]
            {
                new SqlParameter("@CodeHash", SqlDbType.Binary, 32) { Value = SupportAccessRules.Hash(code) }
            });
            return dt.ToList<SupportAccessRedeemed>().FirstOrDefault();
        }

        public async Task<SupportAccessCheck?> Check(int grantId)
        {
            var now = DateTime.UtcNow;
            if (Checks.TryGetValue(grantId, out var kept) && now - kept.At < CheckFor) return kept.Check;
            var dt = await GetDataTableAsync("sp_SupportAccess_Check", new[] { SqlParameterHelper.Input("@GrantId", grantId) });
            var check = dt.ToList<SupportAccessCheck>().FirstOrDefault();
            if (Checks.Count > 1000)
                foreach (var old in Checks.Where(c => now - c.Value.At >= CheckFor).Select(c => c.Key).ToList()) Checks.TryRemove(old, out _);
            Checks[grantId] = (check, now);
            return check;
        }

        public Task Log(SupportSession session, string method, string path, int statusCode)
            => ExecuteAsync("sp_SupportAccess_LogRequest", new[]
            {
                SqlParameterHelper.Input("@GrantId", session.GrantId),
                SqlParameterHelper.Input("@CompanyId", session.CompanyId),
                SqlParameterHelper.Input("@PlatformUserId", session.PlatformUserId),
                SqlParameterHelper.Input("@Method", method),
                SqlParameterHelper.Input("@Path", SupportAccessRules.LogPath(path)),
                SqlParameterHelper.Input("@StatusCode", statusCode)
            });
    }
}
