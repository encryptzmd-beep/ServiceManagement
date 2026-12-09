using System.Net;
using System.Net.Http.Json;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Tenant;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Common
{
    /// <summary>Sends a one-time code by SMS.</summary>
    public interface ISmsSender
    {
        /// <summary>Null when the SMS was accepted, otherwise the sentence the person is shown.</summary>
        Task<string?> SendOtpAsync(string e164Mobile, string code, CancellationToken ct = default);
    }

    /// <summary>
    /// StartMessaging (https://api.startmessaging.com): POST /otp/send with the X-API-Key header and
    /// { phoneNumber, templateId?, variables: { otp, appName } }. We make the code ourselves and check it
    /// ourselves (dbo.Otp); StartMessaging only delivers it. The key and the optional DLT template id are
    /// Platform Admin settings (SmsApiKey is stored encrypted).
    /// </summary>
    public sealed class StartMessagingSmsSender : ISmsSender
    {
        public const string BaseUrl = "https://api.startmessaging.com/";
        public const string AppName = "Encryptz";

        private readonly HttpClient _http;
        private readonly PlatformSettingsReader _settings;
        private readonly ITenantSecretProtector _protector;
        private readonly ILogger<StartMessagingSmsSender> _logger;

        public StartMessagingSmsSender(HttpClient http, PlatformSettingsReader settings, ITenantSecretProtector protector, ILogger<StartMessagingSmsSender> logger)
        {
            _http = http;
            _settings = settings;
            _protector = protector;
            _logger = logger;
        }

        public async Task<string?> SendOtpAsync(string e164Mobile, string code, CancellationToken ct = default)
        {
            var settings = await _settings.ReadAll();
            if (!settings.TryGetValue(PlatformSettingRules.SmsApiKey, out var storedKey) || string.IsNullOrWhiteSpace(storedKey))
                return "SMS is not set up. Ask the platform administrator to enter the SMS API key.";

            string apiKey;
            try
            {
                apiKey = _protector.Unprotect(storedKey);
            }
            catch (Exception ex)
            {
                _logger.LogWarning("The SMS API key could not be decrypted ({ExceptionType})", ex.GetType().Name);
                return "SMS is not set up correctly. Ask the platform administrator to enter the SMS API key again.";
            }

            settings.TryGetValue(PlatformSettingRules.SmsTemplateId, out var templateId);
            var body = new Dictionary<string, object>
            {
                ["phoneNumber"] = e164Mobile,
                ["variables"] = new Dictionary<string, string> { ["otp"] = code, ["appName"] = AppName }
            };
            if (!string.IsNullOrWhiteSpace(templateId))
                body["templateId"] = templateId.Trim();

            using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(new Uri(BaseUrl), "otp/send"))
            {
                Content = JsonContent.Create(body)
            };
            request.Headers.Add("X-API-Key", apiKey);

            try
            {
                using var response = await _http.SendAsync(request, ct);
                if (response.IsSuccessStatusCode)
                    return null;

                // never log the key or the code: only the status
                _logger.LogWarning("SMS OTP delivery refused by StartMessaging ({StatusCode})", (int)response.StatusCode);
                return response.StatusCode switch
                {
                    HttpStatusCode.TooManyRequests => "Too many codes were sent to this number. Wait a few minutes and try again.",
                    HttpStatusCode.PaymentRequired => "SMS could not be sent right now. Please try again later.",
                    HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden => "SMS is not set up correctly. Ask the platform administrator to check the SMS API key.",
                    HttpStatusCode.BadRequest or HttpStatusCode.UnprocessableEntity => "The SMS could not be sent to this number. Check the mobile number.",
                    _ => "The SMS could not be sent. Please try again."
                };
            }
            catch (Exception ex) when (ex is HttpRequestException || ex is TaskCanceledException)
            {
                _logger.LogWarning("SMS OTP delivery failed ({ExceptionType})", ex.GetType().Name);
                return "The SMS could not be sent. Please try again.";
            }
        }
    }
}
