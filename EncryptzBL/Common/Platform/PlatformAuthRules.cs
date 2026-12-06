using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Configuration;

namespace EncryptzBL.Common.Platform
{
    /// <summary>
    /// Settings of the platform login (configuration section "PlatformJwt"). The key must be
    /// set on the server and must differ from Jwt:Key, so a tenant token can never be read as
    /// a platform token. Without a key the platform login answers "not configured" and the
    /// rest of the API is not affected.
    /// </summary>
    public sealed class PlatformAuthOptions
    {
        public const string Section = "PlatformJwt";
        public const string DefaultIssuer = "EncryptzPlatform";
        public const string DefaultAudience = "EncryptzPlatformConsole";
        public const string StepUpAudience = "EncryptzPlatformStepUp";

        public string Key { get; init; } = "";
        public string Issuer { get; init; } = DefaultIssuer;
        public string Audience { get; init; } = DefaultAudience;
        public int AccessMinutes { get; init; } = 15;
        public int SessionIdleMinutes { get; init; } = 60;
        public int SessionAbsoluteHours { get; init; } = 12;
        public int OtpMinutes { get; init; } = 5;
        public int StepUpMinutes { get; init; } = 5;
        public int InviteHours { get; init; } = 72;
        public int ResetMinutes { get; init; } = 30;
        public int MaxFailures { get; init; } = 5;
        public int LockMinutes { get; init; } = 15;

        /// <summary>The key is long enough and is not the tenant key.</summary>
        public bool IsConfigured(string? tenantKey)
            => PlatformAuthRules.IsUsableKey(Key) && !string.Equals(Key, tenantKey, StringComparison.Ordinal);

        public static PlatformAuthOptions From(IConfiguration config)
        {
            var s = config.GetSection(Section);
            int Int(string name, int fallback, int min, int max)
                => int.TryParse(s[name], out var v) && v >= min && v <= max ? v : fallback;

            return new PlatformAuthOptions
            {
                Key = s["Key"] ?? "",
                Issuer = string.IsNullOrWhiteSpace(s["Issuer"]) ? DefaultIssuer : s["Issuer"]!,
                Audience = string.IsNullOrWhiteSpace(s["Audience"]) ? DefaultAudience : s["Audience"]!,
                AccessMinutes = Int("AccessMinutes", 15, 5, 60),
                SessionIdleMinutes = Int("SessionIdleMinutes", 60, 15, 720),
                SessionAbsoluteHours = Int("SessionAbsoluteHours", 12, 1, 24),
                OtpMinutes = Int("OtpMinutes", 5, 2, 15),
                StepUpMinutes = Int("StepUpMinutes", 5, 1, 15),
                InviteHours = Int("InviteHours", 72, 1, 168),
                ResetMinutes = Int("ResetMinutes", 30, 10, 120),
                MaxFailures = Int("MaxFailures", 5, 3, 10),
                LockMinutes = Int("LockMinutes", 15, 5, 120)
            };
        }
    }

    /// <summary>Pure rules of the platform login (no database), kept here so they can be tested.</summary>
    public static class PlatformAuthRules
    {
        public const int MinPasswordLength = 10;
        public const int CodeLength = 6;

        /// <summary>At least 32 bytes for HMAC-SHA256.</summary>
        public static bool IsUsableKey(string? key) => !string.IsNullOrEmpty(key) && Encoding.UTF8.GetByteCount(key) >= 32;

        /// <summary>
        /// 10+ characters with a letter and a digit, not the e-mail. Returns null when the password
        /// is acceptable, else the reason.
        /// </summary>
        public static string? CheckPassword(string? password, string? email)
        {
            password ??= "";
            if (password.Length < MinPasswordLength)
                return $"Use at least {MinPasswordLength} characters.";
            if (password.Length > 128)
                return "Use at most 128 characters.";
            if (!password.Any(char.IsLetter) || !password.Any(char.IsDigit))
                return "Use letters and at least one digit.";
            if (!string.IsNullOrWhiteSpace(email)
                && password.Contains(email.Split('@')[0], StringComparison.OrdinalIgnoreCase)
                && email.Split('@')[0].Length >= 4)
                return "Do not use your e-mail name in the password.";
            return null;
        }

        /// <summary>A 6-digit code from a cryptographic source.</summary>
        public static string NewCode() => RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6");

        public static bool IsCodeShape(string? code)
            => code != null && code.Length == CodeLength && code.All(char.IsAsciiDigit);

        /// <summary>A random URL-safe token (refresh token, login challenge, link token).</summary>
        public static string NewToken(int bytes = 32)
            => Convert.ToBase64String(RandomNumberGenerator.GetBytes(bytes)).TrimEnd('=').Replace('+', '-').Replace('/', '_');

        /// <summary>What is stored for a token: SHA-256, 64 lower-case hex characters.</summary>
        public static string Hash(string token)
            => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token ?? ""))).ToLowerInvariant();

        /// <summary>A token shape we accept before touching the database.</summary>
        public static bool IsTokenShape(string? token)
            => !string.IsNullOrEmpty(token) && token.Length is >= 20 and <= 200
               && token.All(c => char.IsAsciiLetterOrDigit(c) || c == '-' || c == '_');

        public static string NormalizeEmail(string? email) => (email ?? "").Trim().ToLowerInvariant();

        /// <summary>an***a@example.com: enough to recognise the mailbox.</summary>
        public static string MaskEmail(string? email)
        {
            email ??= "";
            var at = email.IndexOf('@');
            if (at <= 2) return email;
            return email[..2] + new string('*', at - 3) + email[(at - 1)..];
        }

        /// <summary>A BCrypt hash that matches nothing, verified when the e-mail is unknown so both answers take as long.</summary>
        public static readonly string DummyHash = BCrypt.Net.BCrypt.HashPassword("dummy-" + Guid.NewGuid().ToString("N"), 11);
    }
}
