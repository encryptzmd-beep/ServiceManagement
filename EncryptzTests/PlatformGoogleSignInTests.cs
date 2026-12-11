using EncryptzBL.Common.Provisioning;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Platform console "Continue with Google" (MainDB script 64): off by default, password replaced, e-mail code kept.</summary>
    public class PlatformGoogleSignInTests
    {
        private const string ScriptName = "64_Platform_Google_Sign_In.sql";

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

        [Fact]
        public void The_script_only_adds_and_leaves_Google_off()
        {
            var s = Script();
            Assert.Contains("run 42_Platform_Users.sql and 61_Google_Sign_In.sql before this script", s);
            Assert.Contains("IF COL_LENGTH('dbo.PlatformUsers', 'GoogleSubject') IS NULL", s);
            Assert.Contains("CREATE UNIQUE INDEX UX_PlatformUsers_GoogleSubject ON dbo.PlatformUsers (GoogleSubject) WHERE GoogleSubject IS NOT NULL", s);
            Assert.Contains("SELECT 'PlatformGoogleSignIn', 'false'", s);
            Assert.Contains("WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = 'PlatformGoogleSignIn')", s);
            Assert.DoesNotContain("DROP ", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("UPDATE dbo.PlatformSettings", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("DELETE ", s, StringComparison.OrdinalIgnoreCase);
        }

        [Fact]
        public void A_Google_account_is_linked_once_and_never_taken_from_another_platform_user()
        {
            var s = Script();
            Assert.Contains("OR (Email = @Email AND GoogleSubject IS NULL)", s);
            Assert.Contains("ORDER BY CASE WHEN GoogleSubject = @GoogleSubject THEN 0 ELSE 1 END", s);
            Assert.Contains("AND GoogleSubject IS NULL\n      AND NOT EXISTS (SELECT 1 FROM dbo.PlatformUsers o WHERE o.GoogleSubject = @GoogleSubject)", s);
        }

        [Fact]
        public void Google_replaces_the_password_only_and_the_email_code_is_still_sent()
        {
            var svc = Service();
            var start = svc.IndexOf("public async Task<ApiResponse<PlatformLoginChallenge>> GoogleLogin(", StringComparison.Ordinal);
            Assert.True(start > 0);
            var body = svc[start..svc.IndexOf("private async Task<ApiResponse<PlatformLoginChallenge>> SendLoginCode(", start, StringComparison.Ordinal)];
            // off unless the console setting is on; the token checked for our client id
            Assert.Contains("await _googleSettings.PlatformClientId()", body);
            Assert.Contains("_google.Validate(req?.Credential ?? \"\", clientId)", body);
            // only an active platform user, not locked
            Assert.Contains("if (row == null || !Convert.ToBoolean(row[\"IsActive\"]))", body);
            Assert.Contains("lockedSeconds > 0", body);
            // the same second step as after the password: a code to the platform user's own e-mail, no session yet
            // (a browser the user trusted signs in without it, MainDB 65)
            Assert.Contains("return await TrustedSignIn(userId, caller) ?? await SendLoginCode(", body);
            Assert.DoesNotContain("sp_PlatformSession_Create", body);
            Assert.DoesNotContain("Issue(", body);
        }

        [Fact]
        public void The_password_login_sends_the_same_code()
            => Assert.Contains("return await TrustedSignIn(userId, caller)\n                ?? await SendLoginCode(userId, row[\"Email\"].ToString()!, row[\"FullName\"].ToString()!, caller);\n        }\n\n        public async Task<PlatformLoginOptions> LoginOptions()", Service());

        [Theory]
        [InlineData("", "false")]
        [InlineData("true", "true")]
        public void The_setting_takes_true_or_false(string typed, string stored)
        {
            var (value, error) = PlatformSettingRules.Validate(PlatformSettingRules.PlatformGoogleSignIn, typed);
            Assert.Null(error);
            Assert.Equal(stored, value);
        }

        [Fact]
        public void The_setting_refuses_other_text()
            => Assert.NotNull(PlatformSettingRules.Validate(PlatformSettingRules.PlatformGoogleSignIn, "yes please").Error);
    }
}
