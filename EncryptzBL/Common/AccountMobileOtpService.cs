using System.Security.Cryptography;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common
{
    /// <summary>
    /// The SMS code that proves a new account's mobile number. Off unless the platform setting
    /// RegistrationMobileOtp is true. Same rules as the e-mail code: hashed, five minutes, one
    /// send a minute, five tries, consumed by the procedure that creates the account (script 60).
    /// </summary>
    public interface IAccountMobileOtpService
    {
        /// <summary>Whether a new account must verify its mobile number (Platform Admin › Settings).</summary>
        Task<bool> IsRequired();
        /// <summary>
        /// Sends the SMS code. For a platform account (customerPortal false) a number that is already on a
        /// user is refused first, so no SMS is paid for; a customer-portal customer may join another company
        /// with the same number.
        /// </summary>
        Task<ApiResponse<string>> SendRegistrationCode(string mobile, bool customerPortal = false);
        /// <summary>Sends the SMS code to a signed-in person's own number (no "already registered" check).</summary>
        Task<ApiResponse<string>> SendOwnNumberCode(string mobile, int? userId = null, int? companyId = null);
        /// <summary>The OtpId of a valid code (not consumed), with the number in E.164 form.</summary>
        Task<ApiResponse<(int OtpId, string E164)>> VerifyRegistrationCode(string mobile, string code);
        /// <summary>Marks a verified code used; false when it is no longer valid.</summary>
        Task<bool> ConsumeRegistrationCode(int otpId, string e164);
    }

    public sealed class AccountMobileOtpService : BaseRepository, IAccountMobileOtpService
    {
        private readonly ISmsSender _sms;
        private readonly PlatformSettingsReader _settings;

        public AccountMobileOtpService(MainDbHelper db, ISmsSender sms, PlatformSettingsReader settings) : base(db)
        {
            _sms = sms;
            _settings = settings;
        }

        public async Task<bool> IsRequired()
        {
            var all = await _settings.ReadAll();
            return all.TryGetValue(PlatformSettingRules.RegistrationMobileOtp, out var v)
                && bool.TryParse(v, out var on) && on;
        }

        public const string AlreadyRegistered = "This mobile number is already registered. Sign in, or use another number.";

        public Task<ApiResponse<string>> SendRegistrationCode(string mobile, bool customerPortal = false)
            => SendCode(mobile, checkTaken: !customerPortal, customerPortal ? SmsTypes.CustomerPortal : SmsTypes.SignUp, null, null);

        public Task<ApiResponse<string>> SendOwnNumberCode(string mobile, int? userId = null, int? companyId = null)
            => SendCode(mobile, checkTaken: false, SmsTypes.OwnNumber, userId, companyId);

        private async Task<ApiResponse<string>> SendCode(string mobile, bool checkTaken, string smsType, int? userId, int? companyId)
        {
            if (!await IsRequired())
                return ApiResponse<string>.Fail("Mobile verification is not switched on");

            var e164 = RegistrationRules.ToE164(mobile);
            if (e164 == null)
                return ApiResponse<string>.Fail("Enter a valid mobile number (10 digits)");

            if (checkTaken)
            {
                var exists = await GetDataTableAsync("sp_AccountMobileOtp_UserExists", new[]
                {
                    SqlParameterHelper.Input("@Digits", e164.TrimStart('+'))
                });
                if (exists != null && exists.Rows.Count > 0 && Convert.ToInt32(exists.Rows[0]["UserExists"]) == 1)
                    return ApiResponse<string>.Fail(AlreadyRegistered);
            }

            var code = RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6");
            var dt = await GetDataTableAsync("sp_AccountMobileOtp_Create", new[]
            {
                SqlParameterHelper.Input("@MobileNumber", e164),
                SqlParameterHelper.Input("@CodeHash", BCrypt.Net.BCrypt.HashPassword(code)),
                SqlParameterHelper.Input("@ValidMinutes", 5)
            });
            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<string>.Fail("Could not create a mobile verification code");
            if (Convert.ToInt32(dt.Rows[0]["Success"]) != 1)
                return ApiResponse<string>.Fail(dt.Rows[0]["Message"]?.ToString() ?? "Could not send a verification code");

            var error = await _sms.SendOtpAsync(e164, code);
            await LogSms(smsType, companyId, userId, e164, error);
            if (error != null)
            {
                // the code was never delivered: let the person ask again at once
                await ExecuteAsync("sp_AccountMobileOtp_Cancel", new[] { SqlParameterHelper.Input("@MobileNumber", e164) });
                return ApiResponse<string>.Fail(error);
            }
            return ApiResponse<string>.Ok(null, "Verification code sent by SMS.");
        }

        /// <summary>Writes the SMS to the SMS log (MainDB 83) for Reports. A failure here never stops the code being sent.</summary>
        private async Task LogSms(string smsType, int? companyId, int? userId, string e164, string? error)
        {
            try
            {
                await ExecuteAsync("sp_SmsLog_Add", new[]
                {
                    SqlParameterHelper.Input("@SmsType", smsType),
                    SqlParameterHelper.Input("@CompanyId", companyId is > 0 ? companyId : null),
                    SqlParameterHelper.Input("@UserId", userId is > 0 ? userId : null),
                    SqlParameterHelper.Input("@MobileMasked", SmsTypes.Mask(e164)),
                    SqlParameterHelper.Input("@Sent", error == null),
                    SqlParameterHelper.Input("@Error", error)
                });
            }
            catch
            {
                // the log is for reports only: the person still gets the code
            }
        }

        public async Task<ApiResponse<(int OtpId, string E164)>> VerifyRegistrationCode(string mobile, string code)
        {
            var e164 = RegistrationRules.ToE164(mobile);
            if (e164 == null || string.IsNullOrWhiteSpace(code))
                return ApiResponse<(int, string)>.Fail("Enter the mobile number and its verification code");

            var dt = await GetDataTableAsync("sp_AccountMobileOtp_Get", new[] { SqlParameterHelper.Input("@MobileNumber", e164) });
            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<(int, string)>.Fail("The mobile verification code is invalid or expired");

            var row = dt.Rows[0];
            var otpId = Convert.ToInt32(row["OtpId"]);
            var hash = row["CodeHash"]?.ToString() ?? "";
            if (hash.Length == 0 || !BCrypt.Net.BCrypt.Verify(code.Trim(), hash))
            {
                await ExecuteAsync("sp_AccountMobileOtp_Fail", new[] { SqlParameterHelper.Input("@OtpId", otpId) });
                return ApiResponse<(int, string)>.Fail("The mobile verification code is invalid or expired");
            }
            return ApiResponse<(int, string)>.Ok((otpId, e164));
        }

        public async Task<bool> ConsumeRegistrationCode(int otpId, string e164)
        {
            var dt = await GetDataTableAsync("sp_AccountMobileOtp_Consume", new[]
            {
                SqlParameterHelper.Input("@OtpId", otpId),
                SqlParameterHelper.Input("@MobileNumber", e164)
            });
            return dt != null && dt.Rows.Count > 0 && Convert.ToInt32(dt.Rows[0]["Success"]) == 1;
        }
    }
}
