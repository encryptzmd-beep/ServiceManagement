using EncryptzBL.Common;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    /// <summary>The SMS code of a new account (MainDB script 60, StartMessaging): off by default, additive.</summary>
    public class AccountMobileVerificationTests
    {
        private const string ScriptName = "60_Account_Mobile_Verification.sql";

        private static string Script()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Database", "MainDB", ScriptName)))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return File.ReadAllText(Path.Combine(dir!, "EncryptzAPI", "Database", "MainDB", ScriptName));
        }

        // ── the script ──

        [Fact]
        public void The_script_adds_the_settings_switched_off_and_never_overwrites_them()
        {
            var s = Script();
            Assert.Contains("('RegistrationMobileOtp', 'false')", s);
            Assert.Contains("('SmsApiKey',", s);
            Assert.Contains("('SmsTemplateId',", s);
            Assert.Contains("WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = v.SettingKey)", s);
            Assert.DoesNotContain("UPDATE dbo.PlatformSettings", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("DROP ", s, StringComparison.OrdinalIgnoreCase);
        }

        [Fact]
        public void The_account_procedures_take_the_mobile_code_as_optional_and_consume_it_with_the_account()
        {
            var s = Script();
            Assert.Contains("@MobileOtpId   INT = NULL", s);
            Assert.Contains("@MobileOtpId  INT = NULL", s);
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_User_SelfRegister", s);
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_CustomerPortal_Register", s);
            Assert.Contains("Purpose = 'RegistrationMobile'", s);
            Assert.Contains("CreatedAt > DATEADD(SECOND, -60, GETDATE())", s);
        }

        [Fact]
        public void A_registered_number_is_found_however_it_was_typed_before_any_SMS_is_sent()
        {
            var s = Script();
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_AccountMobileOtp_UserExists", s);
            // spaces, dashes, + and brackets of the stored number are ignored; an Indian number also matches its 10 digits or 0 + 10 digits
            Assert.Contains("REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(u.MobileNumber, ' ', ''), '-', ''), '+', ''), '(', ''), ')', '')", s);
            Assert.Contains("n.D = @Local OR n.D = '0' + @Local", s);
        }

        [Fact]
        public void Only_a_platform_sign_up_is_refused_for_a_registered_number()
        {
            // a customer-portal customer may join another company with the same number
            var src = File.ReadAllText(Path.Combine(RepoRoot(), "EncryptzBL", "Common", "AccountMobileOtpService.cs"));
            var check = src.IndexOf("sp_AccountMobileOtp_UserExists", StringComparison.Ordinal);
            var send = src.IndexOf("_sms.SendOtpAsync", StringComparison.Ordinal);
            Assert.True(check > 0 && send > check, "the number must be checked before the SMS is sent");
            Assert.Contains("=> SendCode(mobile, checkTaken: !customerPortal,", src);
            Assert.Contains("if (checkTaken)", src);
        }

        [Fact]
        public void The_account_procedures_need_the_email_or_the_mobile_code()
        {
            var s = Script();
            Assert.Contains("@EmailOtpId    INT = NULL", s);
            Assert.Contains("@EmailOtpId   INT = NULL", s);
            Assert.Equal(2, Count(s, "IF @EmailOtpId IS NULL AND @MobileOtpId IS NULL"));
            Assert.Equal(2, Count(s, "IF @EmailOtpId IS NOT NULL"));
        }

        private static int Count(string s, string part) => (s.Length - s.Replace(part, "").Length) / part.Length;

        // ── e-mail OR mobile (RegistrationVerification) ──

        private sealed class FakeEmailOtp : IAccountEmailOtpService
        {
            public int Verified;
            public Task<ApiResponse<string>> SendRegistrationCode(string email, bool customerPortal = false) => throw new NotSupportedException();
            public Task<ApiResponse<int>> VerifyRegistrationCode(string email, string code)
            {
                Verified++;
                return Task.FromResult(code == "111111" ? ApiResponse<int>.Ok(11) : ApiResponse<int>.Fail("The verification code is invalid or expired"));
            }
            public Task<bool> ConsumeRegistrationCode(int otpId, string email) => throw new NotSupportedException();
        }

        private sealed class FakeMobileOtp(bool on) : IAccountMobileOtpService
        {
            public int Verified;
            public Task<bool> IsRequired() => Task.FromResult(on);
            public Task<ApiResponse<string>> SendRegistrationCode(string mobile, bool customerPortal = false) => throw new NotSupportedException();
            public Task<ApiResponse<string>> SendOwnNumberCode(string mobile, int? userId = null, int? companyId = null) => throw new NotSupportedException();
            public Task<ApiResponse<(int OtpId, string E164)>> VerifyRegistrationCode(string mobile, string code)
            {
                Verified++;
                return Task.FromResult(code == "222222"
                    ? ApiResponse<(int OtpId, string E164)>.Ok((22, "+919876543210"))
                    : ApiResponse<(int OtpId, string E164)>.Fail("The SMS code is invalid or expired"));
            }
            public Task<bool> ConsumeRegistrationCode(int otpId, string e164) => throw new NotSupportedException();
        }

        private static Task<RegistrationVerification.Result> Check(bool smsOn, string? emailCode, string? mobileCode, FakeMobileOtp? mobile = null)
            => RegistrationVerification.Check(new FakeEmailOtp(), mobile ?? new FakeMobileOtp(smsOn),
                "anjali@example.invalid", emailCode, "9876543210", mobileCode);

        [Fact]
        public async Task With_SMS_off_the_email_code_is_required()
        {
            var none = await Check(false, "", null);
            Assert.Equal("The verification code is invalid or expired", none.Error);
            var ok = await Check(false, "111111", null);
            Assert.Null(ok.Error);
            Assert.Equal(11, ok.EmailOtpId);
            Assert.Null(ok.MobileOtpId);
        }

        [Fact]
        public async Task With_SMS_off_an_SMS_code_is_ignored()
        {
            var mobile = new FakeMobileOtp(false);
            var r = await Check(false, "111111", "222222", mobile);
            Assert.Null(r.Error);
            Assert.Null(r.MobileOtpId);
            Assert.Equal(0, mobile.Verified);
        }

        [Fact]
        public async Task With_SMS_on_a_verified_mobile_alone_is_enough()
        {
            var r = await Check(true, null, "222222");
            Assert.Null(r.Error);
            Assert.Null(r.EmailOtpId);
            Assert.Equal(22, r.MobileOtpId);
            Assert.Equal("+919876543210", r.MobileE164);
        }

        [Fact]
        public async Task With_SMS_on_a_verified_email_alone_is_enough()
        {
            var r = await Check(true, "111111", " ");
            Assert.Null(r.Error);
            Assert.Equal(11, r.EmailOtpId);
            Assert.Null(r.MobileOtpId);
        }

        [Fact]
        public async Task With_SMS_on_both_codes_are_kept()
        {
            var r = await Check(true, "111111", "222222");
            Assert.Equal((11, 22), (r.EmailOtpId, r.MobileOtpId));
        }

        [Fact]
        public async Task With_SMS_on_no_code_is_refused()
        {
            var r = await Check(true, null, "");
            Assert.Equal(RegistrationVerification.NeedOne, r.Error);
        }

        [Theory]
        [InlineData("000000", "222222", "The verification code is invalid or expired")]
        [InlineData("111111", "000000", "The SMS code is invalid or expired")]
        [InlineData(null, "000000", "The SMS code is invalid or expired")]
        public async Task A_code_that_is_given_must_be_right(string? emailCode, string mobileCode, string error)
        {
            var r = await Check(true, emailCode, mobileCode);
            Assert.Equal(error, r.Error);
            Assert.Null(r.EmailOtpId);
            Assert.Null(r.MobileOtpId);
        }

        private static string RepoRoot()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !Directory.Exists(Path.Combine(dir, "EncryptzBL")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        // ── the number sent to StartMessaging ──

        [Theory]
        [InlineData("9876543210", "+919876543210")]
        [InlineData("98765 43210", "+919876543210")]
        [InlineData("09876543210", "+919876543210")]
        [InlineData("919876543210", "+919876543210")]
        [InlineData("+91 98765-43210", "+919876543210")]
        [InlineData("+971501234567", "+971501234567")]
        public void A_mobile_number_is_sent_in_E164_form(string input, string expected)
            => Assert.Equal(expected, RegistrationRules.ToE164(input));

        [Theory]
        [InlineData("")]
        [InlineData("12345")]
        [InlineData("abc9876543210")]
        [InlineData("98765432101")]
        public void A_number_that_is_not_a_mobile_gets_no_SMS(string input)
            => Assert.Null(RegistrationRules.ToE164(input));

        // ── the settings ──

        [Fact]
        public void The_SMS_key_is_a_secret()
        {
            Assert.True(PlatformSettingRules.IsSecret(PlatformSettingRules.SmsApiKey));
            Assert.False(PlatformSettingRules.IsSecret(PlatformSettingRules.SmsTemplateId));
            Assert.Equal((null, "Type the new key, or leave it empty to clear it"),
                PlatformSettingRules.Validate(PlatformSettingRules.SmsApiKey, PlatformSettingRules.SecretMask));
            Assert.Equal(("sm_live_abc123", (string?)null), PlatformSettingRules.Validate(PlatformSettingRules.SmsApiKey, " sm_live_abc123 "));
            Assert.Null(PlatformSettingRules.Validate(PlatformSettingRules.SmsApiKey, "sm live").Value);
        }

        [Theory]
        [InlineData("true", "true")]
        [InlineData("False", "false")]
        [InlineData("", "false")]
        public void The_switch_is_true_or_false(string input, string expected)
            => Assert.Equal((expected, (string?)null), PlatformSettingRules.Validate(PlatformSettingRules.RegistrationMobileOtp, input));

        [Fact]
        public void The_switch_refuses_anything_else()
            => Assert.Null(PlatformSettingRules.Validate(PlatformSettingRules.RegistrationMobileOtp, "yes").Value);

        [Theory]
        [InlineData("", true)]
        [InlineData("1207161234567890123", true)]
        [InlineData("otp_template-1", true)]
        [InlineData("bad id", false)]
        public void The_template_id_is_letters_digits_dash_and_underscore(string input, bool ok)
            => Assert.Equal(ok, PlatformSettingRules.Validate(PlatformSettingRules.SmsTemplateId, input).Value != null);
    }
}
