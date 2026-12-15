using System.Security.Claims;
using System.Security.Cryptography;
using System.Globalization;

namespace EncryptzBL.Common.Platform
{
    /// <summary>
    /// A support session (SaaS plan, Phase 7, MainDB 55): a company token issued to a platform user
    /// while a company administrator has given access. It works as that administrator, carries the
    /// access it belongs to, and is checked, limited and logged on every request.
    /// </summary>
    public sealed record SupportSession(int GrantId, int CompanyId, string Mode, int PlatformUserId, string PlatformUserName, DateTime EndsAt)
    {
        public const string SupportClaim = "Support";
        public const string GrantClaim = "SupportGrantId";
        public const string ModeClaim = "SupportMode";
        public const string PlatformUserClaim = "SupportPlatformUserId";
        public const string PlatformNameClaim = "SupportPlatformUserName";
        public const string EndsClaim = "SupportEndsAt";

        public bool ReadOnly => Mode != SupportAccessRules.Full;

        public IEnumerable<Claim> Claims() => new[]
        {
            new Claim(SupportClaim, "true"),
            new Claim(GrantClaim, GrantId.ToString(CultureInfo.InvariantCulture)),
            new Claim(ModeClaim, Mode),
            new Claim(PlatformUserClaim, PlatformUserId.ToString(CultureInfo.InvariantCulture)),
            new Claim(PlatformNameClaim, PlatformUserName),
            new Claim(EndsClaim, EndsAt.ToString("s", CultureInfo.InvariantCulture))
        };

        /// <summary>True for any token that says it is a support session (even a damaged one).</summary>
        public static bool IsSupport(ClaimsPrincipal? user) => user?.FindFirst(SupportClaim) != null;

        /// <summary>The session of a support token, or null (not a support token, or a claim is missing).</summary>
        public static SupportSession? From(ClaimsPrincipal? user)
        {
            if (!IsSupport(user)) return null;
            static int Int(string? v) => int.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) ? n : 0;
            var grant = Int(user!.FindFirst(GrantClaim)?.Value);
            var company = Int(user.FindFirst("CompanyId")?.Value);
            var platformUser = Int(user.FindFirst(PlatformUserClaim)?.Value);
            var mode = user.FindFirst(ModeClaim)?.Value ?? "";
            if (grant <= 0 || company <= 0 || platformUser <= 0 || !SupportAccessRules.IsMode(mode)) return null;
            DateTime.TryParse(user.FindFirst(EndsClaim)?.Value, CultureInfo.InvariantCulture, DateTimeStyles.None, out var ends);
            return new SupportSession(grant, company, mode, platformUser, user.FindFirst(PlatformNameClaim)?.Value ?? "", ends);
        }
    }

    public static class SupportAccessRules
    {
        public const string ReadOnlyMode = "ReadOnly", Full = "Full";
        public const string EndedCode = "SUPPORT_ENDED", ReadOnlyCode = "SUPPORT_READ_ONLY", NotHereCode = "SUPPORT_NOT_HERE";

        public static bool IsMode(string? mode) => mode is ReadOnlyMode or Full;

        /// <summary>Why access cannot be given, or null.</summary>
        public static string? GrantProblem(string? mode, int hours)
            => !IsMode(mode) ? "Choose read-only or full access."
             : hours is < 1 or > 24 ? "Access is given for 1 to 24 hours."
             : null;

        /// <summary>Kinds of access (MainDB 86): given by the tenant, or opened by support without consent.</summary>
        public const string Given = "Given", Override = "Override";
        /// <summary>Opening without consent lasts at most this many hours.</summary>
        public const int MaxOverrideHours = 4;
        public const int MinReason = 10, MaxReason = 500;

        /// <summary>Why a tenant cannot be opened without its consent, or null.</summary>
        public static string? OverrideProblem(string? mode, int hours, string? reason)
        {
            var why = (reason ?? "").Trim();
            return !IsMode(mode) ? "Choose read-only or full access."
                 : hours < 1 || hours > MaxOverrideHours ? $"Open it for 1 to {MaxOverrideHours} hours."
                 : why.Length < MinReason ? $"Write why the tenant is opened (at least {MinReason} characters)."
                 : why.Length > MaxReason ? $"The reason is up to {MaxReason} characters."
                 : null;
        }

        /// <summary>A new one-time code for a support tab: 32 random bytes, URL-safe.</summary>
        public static string NewCode()
            => Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_');

        /// <summary>What the database keeps of a code: its SHA-256.</summary>
        public static byte[] Hash(string code) => SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(code ?? ""));

        /// <summary>A code as it was made: 43 URL-safe characters.</summary>
        public static bool LooksLikeCode(string? code)
            => code is { Length: 43 } && code.All(ch => char.IsAsciiLetterOrDigit(ch) || ch is '-' or '_');

        /// <summary>Writes that stay open in a read-only session: choosing the company, module and branch (they change no data).</summary>
        private static readonly string[] OpenWhileReadOnly = { "/api/auth/select-company", "/api/auth/set-scope" };

        /// <summary>Null when the request may go on, else the code and message of the refusal.</summary>
        public static (string Code, string Message)? Refusal(SupportSession s, string? method, string? path)
        {
            if (s.ReadOnly && !Tenant.EntitlementGate.IsRead(method)
                && !OpenWhileReadOnly.Any(p => string.Equals((path ?? "").TrimEnd('/'), p, StringComparison.OrdinalIgnoreCase)))
                return (ReadOnlyCode, "This support session is read-only: nothing can be saved.");
            return null;
        }

        /// <summary>The path kept in the log: no query, up to 300 characters.</summary>
        public static string LogPath(string? path)
        {
            var p = path ?? "";
            return p.Length > 300 ? p[..300] : p;
        }

        /// <summary>
        /// Where a support session may go outside the applications (endpoints without [AppModule]):
        /// the controller, and its actions (null = every action; Read = only GET).
        /// Everything personal of the administrator (wallet, messages, job profile, password) is not here.
        /// </summary>
        public static readonly IReadOnlyDictionary<string, string[]?> Outside = new Dictionary<string, string[]?>(StringComparer.Ordinal)
        {
            ["AuthController"] = new[] { "SelectCompany", "GetModules", "GetProjects", "GetLocations", "SetScope", "GetUserCompanies",
                                         "GetMenus", "GetUsers", "GetRoles", "GetMenuAccess", "GetCompanyUsers", "GetAvailableRoles" },
            ["CompanyAccessController"] = null,
            ["MenuRightsController"] = null,
            ["CompanyController"] = new[] { Read },
            ["CompanyEntitlementController"] = new[] { Read },
            ["CompanyBillingController"] = new[] { Read },
            ["CompanySupportController"] = new[] { Read },
            ["CompanySupportAccessController"] = new[] { Read },
            ["NotificationsController"] = new[] { "Banners" },
        };

        public const string Read = "*GET";

        /// <summary>May a support session call this action of a controller that belongs to no application?</summary>
        public static bool AllowedOutside(string controller, string action, string? method)
        {
            if (!Outside.TryGetValue(controller, out var actions)) return false;
            if (actions == null) return true;
            return actions.Contains(action) || (actions.Contains(Read) && Tenant.EntitlementGate.IsRead(method));
        }
    }
}
