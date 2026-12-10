using EncryptzBL.Common.Provisioning;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Google sign-up "Skip, verify later" (MainDB script 63): additive, off by default, the number proved by SMS.</summary>
    public class MobileVerifyLaterTests
    {
        private const string ScriptName = "63_Mobile_Verify_Later.sql";

        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Database", "MainDB", ScriptName)))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script()
            => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", ScriptName)).Replace("\r\n", "\n");

        [Fact]
        public void The_script_only_adds_and_leaves_the_skip_off()
        {
            var s = Script();
            Assert.Contains("run 62_Registration_No_Duplicates.sql before this script", s);
            Assert.Contains("SET NOEXEC ON;", s);
            Assert.Contains("IF COL_LENGTH('dbo.Users', 'MobileVerifiedE164') IS NULL", s);
            Assert.Contains("IF COL_LENGTH('dbo.Users', 'MobileVerifyLater') IS NULL", s);
            Assert.Contains("SELECT 'GoogleSignUpVerifyLater', 'false'", s);
            Assert.Contains("WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = 'GoogleSignUpVerifyLater')", s);
            Assert.DoesNotContain("DROP ", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("UPDATE dbo.PlatformSettings", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("DELETE ", s, StringComparison.OrdinalIgnoreCase);
            // existing accounts are left alone: the only UPDATE of Users is the person's own confirmation
            Assert.Single(System.Text.RegularExpressions.Regex.Matches(s, @"UPDATE dbo\.Users\b"));
        }

        [Fact]
        public void The_registration_procedures_keep_the_duplicate_checks_of_62()
        {
            var s = Script();
            foreach (var proc in new[] { "sp_User_SelfRegister\n", "sp_User_SelfRegisterGoogle\n" })
            {
                var start = s.IndexOf("CREATE OR ALTER PROCEDURE dbo." + proc, StringComparison.Ordinal);
                Assert.True(start >= 0, proc);
                var body = s[start..s.IndexOf("\nGO", start, StringComparison.Ordinal)];
                var locked = body.IndexOf("sp_getapplock", StringComparison.Ordinal);
                var mobile = body.IndexOf("dbo.tvf_User_MobileTaken(@MobileNumber)", StringComparison.Ordinal);
                var insert = body.IndexOf("INSERT INTO dbo.Users", StringComparison.Ordinal);
                Assert.True(locked > 0 && locked < mobile && mobile < insert, proc);
                Assert.Contains("CASE WHEN @MobileOtpId IS NOT NULL THEN @MobileE164 END", body);
            }
        }

        [Fact]
        public void Only_a_Google_account_that_skipped_is_marked_verify_later()
        {
            var s = Script();
            Assert.Contains("@VerifyLater   BIT = 0", s);
            Assert.Contains("CASE WHEN @MobileOtpId IS NULL AND @VerifyLater = 1 THEN 1 ELSE 0 END", s);
            var self = s.IndexOf("CREATE OR ALTER PROCEDURE dbo.sp_User_SelfRegister\n", StringComparison.Ordinal);
            var selfBody = s[self..s.IndexOf("\nGO", self, StringComparison.Ordinal)];
            Assert.DoesNotContain("MobileVerifyLater", selfBody);
        }

        [Fact]
        public void Confirming_consumes_the_code_of_the_number_and_records_it()
        {
            var s = Script();
            var start = s.IndexOf("CREATE OR ALTER PROCEDURE dbo.sp_User_ConfirmMobile", StringComparison.Ordinal);
            Assert.True(start >= 0);
            var body = s[start..s.IndexOf("\nGO", start, StringComparison.Ordinal)];
            Assert.Contains("WHERE OtpId = @MobileOtpId AND MobileNumber = @MobileE164", body);
            Assert.Contains("AND Purpose = 'RegistrationMobile' AND IsUsed = 0", body);
            Assert.Contains("SET MobileVerifiedE164 = @MobileE164, MobileVerifyLater = 0", body);
            Assert.True(body.IndexOf("UPDATE dbo.Otp", StringComparison.Ordinal) < body.IndexOf("UPDATE dbo.Users", StringComparison.Ordinal));
        }

        [Theory]
        [InlineData("", "false")]
        [InlineData("true", "true")]
        [InlineData("FALSE", "false")]
        public void The_setting_takes_true_or_false(string typed, string stored)
        {
            var (value, error) = PlatformSettingRules.Validate(PlatformSettingRules.GoogleSignUpVerifyLater, typed);
            Assert.Null(error);
            Assert.Equal(stored, value);
        }

        [Fact]
        public void The_setting_refuses_other_text()
            => Assert.NotNull(PlatformSettingRules.Validate(PlatformSettingRules.GoogleSignUpVerifyLater, "maybe").Error);

        [Fact]
        public void The_API_skips_the_code_only_when_the_setting_allows_it()
        {
            var auth = File.ReadAllText(Path.Combine(Root(), "EncryptzBL", "Infrastructure", "User", "Modules", "AuthService.cs"));
            Assert.Contains("string.IsNullOrWhiteSpace(dto.MobileOtpCode) && dto.VerifyLater && await _googleSettings.VerifyLater()", auth);
            Assert.Contains("SqlParameterHelper.Input(\"@VerifyLater\", verifyLater)", auth);
            // the own-number code is sent only while the account still has to verify
            Assert.Contains("if (!status.Data.NeedsVerify) return ApiResponse<string>.Fail(\"Your mobile number is already verified\");", auth);
        }
    }
}
