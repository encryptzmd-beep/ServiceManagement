using EncryptzBL.Common;
using EncryptzBL.Common.Provisioning;
using Xunit;

namespace EncryptzTests
{
    /// <summary>"Continue with Google" (MainDB script 61): off until the client id is set, additive.</summary>
    public class GoogleSignInTests
    {
        private const string ScriptName = "61_Google_Sign_In.sql";

        private static string Script()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Database", "MainDB", ScriptName)))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return File.ReadAllText(Path.Combine(dir!, "EncryptzAPI", "Database", "MainDB", ScriptName));
        }

        [Fact]
        public void The_script_only_adds_and_leaves_Google_off()
        {
            var s = Script();
            Assert.Contains("SELECT 'GoogleClientId', ''", s);
            Assert.Contains("WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = 'GoogleClientId')", s);
            Assert.Contains("IF COL_LENGTH('dbo.Users', 'GoogleSubject') IS NULL", s);
            Assert.Contains("CREATE UNIQUE INDEX UX_Users_GoogleSubject ON dbo.Users (GoogleSubject) WHERE GoogleSubject IS NOT NULL", s);
            Assert.DoesNotContain("UPDATE dbo.PlatformSettings", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("DROP ", s, StringComparison.OrdinalIgnoreCase);
            // the self-registration procedure of script 60 is left as it is
            Assert.DoesNotContain("PROCEDURE dbo.sp_User_SelfRegister\n", s.Replace("\r\n", "\n"));
        }

        [Fact]
        public void A_Google_account_is_linked_once_and_never_taken_from_another_user()
        {
            var s = Script();
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_User_FindForGoogle", s);
            Assert.Contains("OR (u.Email = @Email AND u.GoogleSubject IS NULL)", s);
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_User_LinkGoogle", s);
            Assert.Contains("AND GoogleSubject IS NULL", s);
            Assert.Contains("AND NOT EXISTS (SELECT 1 FROM dbo.Users o WHERE o.GoogleSubject = @GoogleSubject)", s);
        }

        [Fact]
        public void A_Google_account_needs_a_mobile_and_consumes_its_SMS_code_with_the_account()
        {
            var s = Script();
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_User_SelfRegisterGoogle", s);
            Assert.Contains("'Enter your mobile number'", s);
            Assert.Contains("'Mobile number already registered'", s);
            Assert.Contains("'Email already registered'", s);
            Assert.Contains("Purpose = 'RegistrationMobile' AND IsUsed = 0", s);
            Assert.Contains("INSERT INTO dbo.Users (FullName, Email, MobileNumber, PasswordHash, IsActive, GoogleSubject)", s);
        }

        [Theory]
        [InlineData("")]
        [InlineData("332475330022-vqumt9p6jsiv2u6qm2lmvvbo8j0j4c5a.apps.googleusercontent.com")]
        public void A_client_id_from_Google_Cloud_or_nothing_is_accepted(string value)
        {
            var (stored, error) = PlatformSettingRules.Validate(PlatformSettingRules.GoogleClientId, "  " + value + " ");
            Assert.Null(error);
            Assert.Equal(value, stored);
        }

        [Theory]
        [InlineData("my-client")]
        [InlineData("332475330022-abc.apps.googleusercontent.com.evil.com")]
        [InlineData("GOCSPX-secret")]
        [InlineData("https://accounts.google.com")]
        public void Anything_else_is_refused(string value)
        {
            var (stored, error) = PlatformSettingRules.Validate(PlatformSettingRules.GoogleClientId, value);
            Assert.Null(stored);
            Assert.NotNull(error);
        }

        [Fact]
        public void The_client_id_is_not_a_secret()
            => Assert.False(PlatformSettingRules.IsSecret(PlatformSettingRules.GoogleClientId));

        [Fact]
        public async Task An_empty_or_oversized_credential_is_refused_without_asking_Google()
        {
            var validator = new EncryptzAPI.Middleware.GoogleIdTokenValidator(
                Microsoft.Extensions.Logging.Abstractions.NullLogger<EncryptzAPI.Middleware.GoogleIdTokenValidator>.Instance);
            const string client = "332475330022-vqumt9p6jsiv2u6qm2lmvvbo8j0j4c5a.apps.googleusercontent.com";
            Assert.Null(await validator.Validate("", client));
            Assert.Null(await validator.Validate(new string('a', 5000), client));
            Assert.Null(await validator.Validate("header.payload.signature", ""));
        }
    }
}
