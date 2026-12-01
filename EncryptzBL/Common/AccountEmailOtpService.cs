using System.Data;
using System.Security.Cryptography;
using System.Net;
using System.Net.Mail;
using EncryptzBL.DTO_s;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Common
{
    public sealed class AccountEmailOtpService : BaseRepository, IAccountEmailOtpService
    {
        private readonly IEmailService _emailService;
        private readonly PlatformSettingsReader _platformSettings;
        private readonly ILogger<AccountEmailOtpService> _logger;

        public AccountEmailOtpService(
            MainDbHelper db,
            IEmailService emailService,
            PlatformSettingsReader platformSettings,
            ILogger<AccountEmailOtpService> logger) : base(db)
        {
            _emailService = emailService;
            _platformSettings = platformSettings;
            _logger = logger;
        }

        public async Task<ApiResponse<string>> SendRegistrationCode(string email, bool customerPortal = false)
        {
            if (string.IsNullOrWhiteSpace(email))
                return ApiResponse<string>.Fail("Enter a valid e-mail address");

            var normalizedEmail = email.Trim().ToLowerInvariant();
            if (!RegistrationRules.IsEmail(normalizedEmail))
                return ApiResponse<string>.Fail("Enter a valid e-mail address");

            var code = RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6");
            var parameters = new[]
            {
                SqlParameterHelper.Input("@Email", normalizedEmail),
                SqlParameterHelper.Input("@CodeHash", BCrypt.Net.BCrypt.HashPassword(code)),
                SqlParameterHelper.Input("@ValidMinutes", 5)
            };
            var dt = await GetDataTableAsync("sp_AccountEmailOtp_Create", parameters);
            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<string>.Fail("Could not create an e-mail verification code");

            var row = dt.Rows[0];
            if (Convert.ToInt32(row["Success"]) != 1)
                return ApiResponse<string>.Fail(row["Message"]?.ToString() ?? "Could not send a verification code");

            var settings = await _platformSettings.ReadAll();
            var publicUrl = settings.TryGetValue("PublicUrl", out var configuredUrl)
                && Uri.TryCreate(configuredUrl, UriKind.Absolute, out var parsedUrl)
                    ? parsedUrl.ToString().TrimEnd('/')
                    : "https://serviceapp.encryptz.in";
            var registerPath = customerPortal ? "/customer/register" : "/register";
            var registerUrl = $"{publicUrl}{registerPath}?email={Uri.EscapeDataString(normalizedEmail)}";
            var safeEmail = WebUtility.HtmlEncode(normalizedEmail);
            var safeUrl = WebUtility.HtmlEncode(registerUrl);
            var body = $@"<h3>Verify your e-mail address</h3>
                <p>Use this six-digit code to finish creating your account:</p>
                <p style='font-size:24px;font-weight:bold;letter-spacing:4px'>{code}</p>
                <p>This code expires in five minutes. It can only be used once.</p>
                <p><a href='{safeUrl}'>Continue account registration</a></p>
                <p>If you did not request this code, you can ignore this message.</p>
                <p>Sent to {safeEmail}</p>";

            try
            {
                await _emailService.SendEmailAsync(normalizedEmail, "Verify your e-mail address", body);
                return ApiResponse<string>.Ok(null, "Verification code sent. Check your e-mail.");
            }
            catch (Exception ex) when (ex is SmtpException || ex is InvalidOperationException || ex is FormatException || ex is ArgumentException)
            {
                _logger.LogWarning("Registration e-mail OTP delivery failed ({ExceptionType}: {Reason})",
                    ex.GetType().Name, ex.InnerException?.Message ?? ex.Message);
                await ExecuteAsync("sp_AccountEmailOtp_Cancel", new[]
                {
                    SqlParameterHelper.Input("@Email", normalizedEmail)
                });
                return ApiResponse<string>.Fail("Could not send the verification code. Check the Platform Admin mail settings and try again.");
            }
        }

        public async Task<ApiResponse<int>> VerifyRegistrationCode(string email, string code)
        {
            var normalizedEmail = email?.Trim().ToLowerInvariant();
            if (!RegistrationRules.IsEmail(normalizedEmail) || string.IsNullOrWhiteSpace(code))
                return ApiResponse<int>.Fail("Enter the e-mail address and verification code");

            var dt = await GetDataTableAsync("sp_AccountEmailOtp_Get", new[]
            {
                SqlParameterHelper.Input("@Email", normalizedEmail)
            });
            if (dt == null || dt.Rows.Count == 0)
                return ApiResponse<int>.Fail("The verification code is invalid or expired");

            var row = dt.Rows[0];
            var otpId = Convert.ToInt32(row["OtpId"]);
            var hash = row["CodeHash"]?.ToString() ?? "";
            if (hash.Length == 0 || !BCrypt.Net.BCrypt.Verify(code.Trim(), hash))
            {
                await ExecuteAsync("sp_AccountEmailOtp_Fail", new[]
                {
                    SqlParameterHelper.Input("@OtpId", otpId)
                });
                return ApiResponse<int>.Fail("The verification code is invalid or expired");
            }

            return ApiResponse<int>.Ok(otpId);
        }

        public async Task<bool> ConsumeRegistrationCode(int otpId, string email)
        {
            var dt = await GetDataTableAsync("sp_AccountEmailOtp_Consume", new[]
            {
                SqlParameterHelper.Input("@OtpId", otpId),
                SqlParameterHelper.Input("@Email", email.Trim().ToLowerInvariant())
            });
            return dt != null && dt.Rows.Count > 0 && Convert.ToInt32(dt.Rows[0]["Success"]) == 1;
        }
    }
}
