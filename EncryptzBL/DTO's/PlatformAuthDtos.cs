namespace EncryptzBL.DTO_s
{
    // ── Platform login ──────────────────────────────────────────────────────

    public class PlatformLoginRequest
    {
        public string Email { get; set; } = "";
        public string Password { get; set; } = "";
    }

    /// <summary>What the console login offers: the Google client id, empty = no Google button (MainDB 64).</summary>
    public class PlatformLoginOptions
    {
        public string GoogleClientId { get; set; } = "";
    }

    /// <summary>"Continue with Google" on the console login: the Google ID token.</summary>
    public class PlatformGoogleRequest
    {
        public string Credential { get; set; } = "";
    }

    /// <summary>The password was right: a code went to the e-mail. Send the challenge back with the code.</summary>
    public class PlatformLoginChallenge
    {
        public string Challenge { get; set; } = "";
        public string MaskedEmail { get; set; } = "";
        public int ValidMinutes { get; set; }
    }

    public class PlatformVerifyRequest
    {
        public string Challenge { get; set; } = "";
        public string Code { get; set; } = "";
    }

    /// <summary>What the console keeps in memory. The refresh token travels in an httpOnly cookie only.</summary>
    public class PlatformSession
    {
        public string AccessToken { get; set; } = "";
        public int ExpiresInSeconds { get; set; }
        public PlatformMe Me { get; set; } = new();
    }

    /// <summary>Internal: a session as the service returns it to the controller (with the refresh token for the cookie).</summary>
    public class PlatformIssuedSession
    {
        public PlatformSession Session { get; set; } = new();
        public string RefreshToken { get; set; } = "";
        public DateTime RefreshExpiresUtc { get; set; }
    }

    public class PlatformMe
    {
        public int PlatformUserId { get; set; }
        public string FullName { get; set; } = "";
        public string Email { get; set; } = "";
        public string MobileNumber { get; set; } = "";
        public bool IsAdmin { get; set; }
        public List<string> Permissions { get; set; } = new();
    }

    public class PlatformForgotRequest
    {
        public string Email { get; set; } = "";
    }

    public class PlatformSetPasswordRequest
    {
        public string Token { get; set; } = "";
        public string NewPassword { get; set; } = "";
    }

    public class PlatformChangePasswordRequest
    {
        public string CurrentPassword { get; set; } = "";
        public string NewPassword { get; set; } = "";
    }

    public class PlatformStepUpRequest
    {
        public string Code { get; set; } = "";
    }

    public class PlatformStepUpResult
    {
        /// <summary>Sent back as X-Platform-StepUp on a sensitive call.</summary>
        public string StepUpToken { get; set; } = "";
        public int ValidMinutes { get; set; }
    }

    // ── Platform users screen ───────────────────────────────────────────────

    public class PlatformUserDto
    {
        public int PlatformUserId { get; set; }
        public string FullName { get; set; } = "";
        public string Email { get; set; } = "";
        public string MobileNumber { get; set; } = "";
        public bool IsAdmin { get; set; }
        public bool IsActive { get; set; }
        public bool HasPassword { get; set; }
        public DateTime? LastLoginAt { get; set; }
        public DateTime CreatedAt { get; set; }
        public List<string> Permissions { get; set; } = new();
    }

    public class PlatformPermissionDto
    {
        public string PermissionKey { get; set; } = "";
        public string Name { get; set; } = "";
        public string GroupName { get; set; } = "";
        public bool IsSensitive { get; set; }
        public int SortOrder { get; set; }
    }

    public class PlatformUsersPage
    {
        public List<PlatformUserDto> Users { get; set; } = new();
        public List<PlatformPermissionDto> Permissions { get; set; } = new();
    }

    public class SavePlatformUserRequest
    {
        public int PlatformUserId { get; set; }
        public string FullName { get; set; } = "";
        public string Email { get; set; } = "";
        public string? MobileNumber { get; set; }
        public bool IsAdmin { get; set; }
        public bool IsActive { get; set; } = true;
        public List<string> Permissions { get; set; } = new();
    }

    // ── Audit ───────────────────────────────────────────────────────────────

    public class PlatformAuditQuery
    {
        public long? BeforeId { get; set; }
        public int Take { get; set; } = 50;
        public int? PlatformUserId { get; set; }
        public int? CompanyId { get; set; }
        public string? Action { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
    }

    public class PlatformAuditRow
    {
        public long AuditId { get; set; }
        public DateTime At { get; set; }
        public int? PlatformUserId { get; set; }
        public string UserName { get; set; } = "";
        public string Action { get; set; } = "";
        public string? EntityType { get; set; }
        public string? EntityId { get; set; }
        public int? CompanyId { get; set; }
        public string? CompanyName { get; set; }
        public string? BeforeJson { get; set; }
        public string? AfterJson { get; set; }
        public string? Ip { get; set; }
    }

    /// <summary>Who is calling, as the platform controllers pass it to the services.</summary>
    public class PlatformCaller
    {
        public int PlatformUserId { get; set; }
        public string Ip { get; set; } = "";
        public string UserAgent { get; set; } = "";
    }
}
