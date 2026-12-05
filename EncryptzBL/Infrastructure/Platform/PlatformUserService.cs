using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>The Platform Users screen and the audit log (MainDB).</summary>
    public interface IPlatformUserService
    {
        Task<ApiResponse<PlatformUsersPage>> List();
        /// <summary>Saves; a new user gets an invite link by e-mail. Data = the user id.</summary>
        Task<ApiResponse<int>> Save(SavePlatformUserRequest req, PlatformCaller caller);
        Task<ApiResponse<string>> ResendInvite(int platformUserId, PlatformCaller caller);
        Task<ApiResponse<List<PlatformAuditRow>>> Audit(PlatformAuditQuery query);
    }

    public class PlatformUserService : BaseRepository, IPlatformUserService
    {
        private readonly IPlatformAuthService _auth;

        public PlatformUserService(MainDbHelper db, IPlatformAuthService auth) : base(db)
        {
            _auth = auth;
        }

        public async Task<ApiResponse<PlatformUsersPage>> List()
        {
            var ds = await GetDataSetAsync("sp_PlatformUser_List");
            var users = ds.Tables[0].Rows.Cast<DataRow>().Select(r => new PlatformUserDto
            {
                PlatformUserId = Convert.ToInt32(r["PlatformUserId"]),
                FullName = r["FullName"].ToString() ?? "",
                Email = r["Email"].ToString() ?? "",
                MobileNumber = r["MobileNumber"].ToString() ?? "",
                IsAdmin = Convert.ToBoolean(r["IsAdmin"]),
                IsActive = Convert.ToBoolean(r["IsActive"]),
                HasPassword = Convert.ToBoolean(r["HasPassword"]),
                LastLoginAt = r["LastLoginAt"] == DBNull.Value ? null : Convert.ToDateTime(r["LastLoginAt"]),
                CreatedAt = Convert.ToDateTime(r["CreatedAt"]),
                Permissions = (r["Permissions"] as string ?? "")
                    .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList()
            }).ToList();

            var permissions = ds.Tables.Count > 1 ? ds.Tables[1].ToList<PlatformPermissionDto>() : new();
            return ApiResponse<PlatformUsersPage>.Ok(new PlatformUsersPage { Users = users, Permissions = permissions });
        }

        public async Task<ApiResponse<int>> Save(SavePlatformUserRequest req, PlatformCaller caller)
        {
            if (req == null)
                return ApiResponse<int>.Fail("Nothing to save.");
            if ((req.FullName ?? "").Trim().Length is 0 or > 200)
                return ApiResponse<int>.Fail("Give the name (up to 200 characters).");
            if ((req.Email ?? "").Trim().Length is 0 or > 256)
                return ApiResponse<int>.Fail("Give a valid e-mail.");
            if ((req.MobileNumber ?? "").Trim().Length > 20)
                return ApiResponse<int>.Fail("The mobile number is too long.");

            var keys = (req.Permissions ?? new()).Where(k => !string.IsNullOrWhiteSpace(k) && k.Length <= 60)
                                                 .Select(k => k.Trim()).Distinct(StringComparer.Ordinal).ToList();

            var dt = await GetDataTableAsync("sp_PlatformUser_Save", new[]
            {
                SqlParameterHelper.Input("@PlatformUserId", req.PlatformUserId),
                SqlParameterHelper.Input("@FullName", req.FullName),
                SqlParameterHelper.Input("@Email", req.Email),
                SqlParameterHelper.Input("@MobileNumber", req.MobileNumber),
                SqlParameterHelper.Input("@IsAdmin", req.IsAdmin),
                SqlParameterHelper.Input("@IsActive", req.IsActive),
                SqlParameterHelper.Input("@PermissionsJson", JsonSerializer.Serialize(keys)),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });

            if (dt.Rows.Count == 0 || Convert.ToInt32(dt.Rows[0]["Success"]) != 1)
                return ApiResponse<int>.Fail(dt.Rows.Count > 0 ? dt.Rows[0]["Message"]?.ToString() : "Could not save.");

            var id = Convert.ToInt32(dt.Rows[0]["PlatformUserId"]);
            var isNew = Convert.ToBoolean(dt.Rows[0]["IsNew"]);

            if (isNew && req.IsActive)
            {
                var invite = await _auth.SendInvite(id, caller);
                return ApiResponse<int>.Ok(id, invite.Success
                    ? "Platform user added. An invitation to set the password was e-mailed."
                    : "Platform user added, but the invitation was not sent: " + invite.Message);
            }

            return ApiResponse<int>.Ok(id, "Platform user saved.");
        }

        public Task<ApiResponse<string>> ResendInvite(int platformUserId, PlatformCaller caller)
            => _auth.SendInvite(platformUserId, caller);

        public async Task<ApiResponse<List<PlatformAuditRow>>> Audit(PlatformAuditQuery query)
        {
            query ??= new();
            var action = string.IsNullOrWhiteSpace(query.Action) ? null : query.Action.Trim();
            if (action != null && (action.Length > 80 || action.IndexOfAny(new[] { '%', '_', '[' }) >= 0))
                return ApiResponse<List<PlatformAuditRow>>.Fail("The action filter is not valid.");

            var rows = await GetListAsync<PlatformAuditRow>("sp_PlatformAudit_List", new[]
            {
                SqlParameterHelper.Input("@BeforeId", query.BeforeId),
                SqlParameterHelper.Input("@Take", Math.Clamp(query.Take, 1, 200)),
                SqlParameterHelper.Input("@PlatformUserId", query.PlatformUserId),
                SqlParameterHelper.Input("@CompanyId", query.CompanyId),
                SqlParameterHelper.Input("@Action", action),
                SqlParameterHelper.Input("@From", query.From?.Date),
                SqlParameterHelper.Input("@To", query.To?.Date)
            });
            return ApiResponse<List<PlatformAuditRow>>.Ok(rows);
        }
    }
}
