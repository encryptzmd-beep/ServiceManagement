using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>
    /// The owner's invitation of a tenant made on the platform (MainDB 47). The link carries a
    /// random token; only its SHA-256 is stored. The owner signs in, or creates an account, with
    /// the invited e-mail address and accepts: they become the company's administrator.
    /// </summary>
    public interface IOwnerInviteService
    {
        Task<ApiResponse<OwnerInviteInfo>> Get(string token);
        Task<ApiResponse<int>> Accept(string token, int userId);
    }

    public class OwnerInviteService : BaseRepository, IOwnerInviteService
    {
        public OwnerInviteService(MainDbHelper db) : base(db) { }

        public async Task<ApiResponse<OwnerInviteInfo>> Get(string token)
        {
            if (!PlatformAuthRules.IsTokenShape(token)) return ApiResponse<OwnerInviteInfo>.Fail("This invitation link is not valid.");
            var info = (await GetListAsync<OwnerInviteInfo>("sp_OwnerInvite_Get", new[]
            {
                SqlParameterHelper.Input("@TokenHash", PlatformAuthRules.Hash(token))
            })).FirstOrDefault();
            return info == null
                ? ApiResponse<OwnerInviteInfo>.Fail("This invitation link is not valid.")
                : ApiResponse<OwnerInviteInfo>.Ok(info);
        }

        public async Task<ApiResponse<int>> Accept(string token, int userId)
        {
            if (userId <= 0) return ApiResponse<int>.Fail("Please sign in again.");
            if (!PlatformAuthRules.IsTokenShape(token)) return ApiResponse<int>.Fail("This invitation link is not valid.");
            var dt = await GetDataTableAsync("sp_OwnerInvite_Accept", new[]
            {
                SqlParameterHelper.Input("@TokenHash", PlatformAuthRules.Hash(token)),
                SqlParameterHelper.Input("@UserId", userId)
            });
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail("The invitation could not be accepted.");
            var row = dt.Rows[0];
            return Convert.ToInt32(row["Success"]) == 1
                ? ApiResponse<int>.Ok(Convert.ToInt32(row["CompanyId"]), row["Message"]?.ToString() ?? "")
                : ApiResponse<int>.Fail(row["Message"]?.ToString() ?? "The invitation could not be accepted.");
        }
    }
}
