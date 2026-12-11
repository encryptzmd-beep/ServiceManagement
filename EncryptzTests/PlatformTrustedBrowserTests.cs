using EncryptzBL.Common.Provisioning;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Platform console "Trust this browser" (MainDB script 65): off by default, code still asked for sensitive actions.</summary>
    public class PlatformTrustedBrowserTests
    {
        private const string ScriptName = "65_Platform_Trusted_Browsers.sql";

        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Database", "MainDB", ScriptName)))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script() => Read("EncryptzAPI", "Database", "MainDB", ScriptName);
        private static string Service() => Read("EncryptzBL", "Infrastructure", "Platform", "PlatformAuthService.cs");
        private static string Controller() => Read("EncryptzAPI", "Controllers", "PlatformAuthController.cs");

        private static string Between(string text, string from, string to)
        {
            var start = text.IndexOf(from, StringComparison.Ordinal);
            Assert.True(start >= 0, from);
            var end = text.IndexOf(to, start + from.Length, StringComparison.Ordinal);
            Assert.True(end > start, to);
            return text[start..end];
        }

        [Fact]
        public void The_script_only_adds_and_leaves_trusting_off()
        {
            var s = Script();
            Assert.Contains("IF OBJECT_ID('dbo.PlatformTrustedBrowsers') IS NULL\nCREATE TABLE dbo.PlatformTrustedBrowsers", s);
            Assert.Contains("SELECT 'PlatformTrustBrowserDays', '0'", s);
            Assert.Contains("WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = 'PlatformTrustBrowserDays')", s);
            Assert.DoesNotContain("DROP ", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("DELETE ", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("UPDATE dbo.PlatformSettings", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("UPDATE dbo.PlatformUsers", s, StringComparison.OrdinalIgnoreCase);
        }

        [Fact]
        public void Only_a_hash_of_the_token_is_stored()
        {
            var s = Script();
            Assert.Contains("TokenHash       CHAR(64)         NOT NULL,      -- SHA-256 hex of the cookie token", s);
            Assert.Contains("CONSTRAINT UQ_PlatformTrustedBrowsers_Token UNIQUE (TokenHash)", s);
            Assert.Contains("SqlParameterHelper.Input(\"@TokenHash\", PlatformAuthRules.Hash(trust))", Service());
        }

        [Fact]
        public void A_trusted_browser_ends_on_expiry_forget_inactive_user_or_password_change()
        {
            var check = Between(Script(), "CREATE OR ALTER PROCEDURE dbo.sp_PlatformTrustedBrowser_Check", "\nGO");
            Assert.Contains("AND b.PlatformUserId = @PlatformUserId", check);
            Assert.Contains("AND b.RevokedAt IS NULL", check);
            Assert.Contains("AND b.ExpiresAt > @Now", check);
            Assert.Contains("AND u.IsActive = 1", check);
            Assert.Contains("AND u.SecurityStamp = b.SecurityStamp", check);
            // the stamp is copied when trusted; a password change or reset gives the user a new one (script 42)
            Assert.Contains("SELECT u.PlatformUserId, @TokenHash, u.SecurityStamp", Script());
            Assert.Contains("SecurityStamp = NEWID()", Read("EncryptzAPI", "Database", "MainDB", "42_Platform_Users.sql"));
        }

        [Fact]
        public void Trusting_is_audited_and_limited_to_90_days()
        {
            var s = Script();
            Assert.Contains("IF @Days NOT BETWEEN 1 AND 90", s);
            Assert.Contains("@Action = N'auth.browser.trust'", s);
            Assert.Contains("@Action = N'auth.browser.forget'", s);
        }

        [Fact]
        public void Forget_touches_only_the_callers_own_browsers()
        {
            var forget = Between(Script(), "CREATE OR ALTER PROCEDURE dbo.sp_PlatformTrustedBrowser_Forget", "\nGO");
            Assert.Contains("WHERE PlatformUserId = @PlatformUserId", forget);
            Assert.Contains("SqlParameterHelper.Input(\"@PlatformUserId\", caller.PlatformUserId)", Between(Service(), "public async Task<ApiResponse<string>> ForgetTrustedBrowser(", "// ── Principal"));
        }

        [Fact]
        public void The_password_is_still_checked_before_a_trusted_browser_skips_the_code()
        {
            var login = Between(Service(), "public async Task<ApiResponse<PlatformLoginChallenge>> Login(", "public async Task<PlatformLoginOptions> LoginOptions()");
            Assert.True(login.IndexOf("if (!matched)", StringComparison.Ordinal) < login.IndexOf("TrustedSignIn(userId, caller)", StringComparison.Ordinal));
            Assert.True(login.IndexOf("lockedSeconds > 0", StringComparison.Ordinal) < login.IndexOf("TrustedSignIn(userId, caller)", StringComparison.Ordinal));
        }

        [Fact]
        public void A_trusted_sign_in_needs_the_setting_on_and_a_live_token()
        {
            var trusted = Between(Service(), "private async Task<ApiResponse<PlatformLoginChallenge>?> TrustedSignIn(", "public async Task<ApiResponse<PlatformLoginChallenge>> GoogleLogin(");
            Assert.Contains("if (!PlatformAuthRules.IsTokenShape(caller?.TrustToken) || await TrustBrowserDays() == 0)\n                return null;", trusted);
            Assert.Contains("sp_PlatformTrustedBrowser_Check", trusted);
            Assert.Contains("!principal.IsActive", trusted);
        }

        [Fact]
        public void A_browser_is_trusted_only_when_asked_and_the_setting_is_on()
        {
            var verify = Between(Service(), "public async Task<ApiResponse<PlatformIssuedSession>> Verify(", "private async Task<ApiResponse<PlatformIssuedSession>> StartSession(");
            Assert.Contains("|| !req.TrustBrowser)\n                return issued;", verify);
            Assert.Contains("if (days > 0)", verify);
        }

        [Fact]
        public void The_step_up_code_is_unchanged()
        {
            var stepUp = Between(Service(), "public async Task<ApiResponse<string>> SendStepUp(", "// ── Trusted browsers");
            Assert.DoesNotContain("Trust", stepUp);
        }

        [Fact]
        public void The_cookie_is_httpOnly_strict_and_the_token_never_goes_to_the_page()
        {
            var c = Controller();
            Assert.Contains("Response.Cookies.Append(PlatformAuthDefaults.TrustCookie, result.Data.TrustToken, CookieOptions(result.Data.TrustExpiresUtc));", c);
            Assert.Contains("HttpOnly = true,", c);
            Assert.Contains("SameSite = SameSiteMode.Strict,", c);
            Assert.Contains("[System.Text.Json.Serialization.JsonIgnore]\n        public PlatformIssuedSession? Issued", Read("EncryptzBL", "DTO's", "PlatformAuthDtos.cs"));
        }

        [Theory]
        [InlineData("", "0")]
        [InlineData("0", "0")]
        [InlineData(" 30 ", "30")]
        [InlineData("90", "90")]
        public void The_setting_takes_0_to_90_days(string typed, string stored)
        {
            var (value, error) = PlatformSettingRules.Validate(PlatformSettingRules.PlatformTrustBrowserDays, typed);
            Assert.Null(error);
            Assert.Equal(stored, value);
        }

        [Theory]
        [InlineData("91")]
        [InlineData("-1")]
        [InlineData("thirty")]
        public void The_setting_refuses_anything_else(string typed)
            => Assert.NotNull(PlatformSettingRules.Validate(PlatformSettingRules.PlatformTrustBrowserDays, typed).Error);

        [Theory]
        [InlineData(null, 0)]
        [InlineData("", 0)]
        [InlineData("30", 30)]
        [InlineData("500", 0)]
        [InlineData("x", 0)]
        public void A_missing_or_wrong_stored_value_means_off(string? stored, int days)
            => Assert.Equal(days, PlatformSettingRules.TrustBrowserDays(stored));
    }
}
