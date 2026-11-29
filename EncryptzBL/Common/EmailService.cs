using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Tenant;
using Microsoft.Extensions.Logging;
using System.Net;
using System.Net.Mail;
using System.Threading.Tasks;

namespace EncryptzBL.Common
{
    /// <summary>The mail server as configured in Platform Admin settings.</summary>
    public sealed record SmtpOptions(string Host, int Port, bool EnableSsl, string UserName, string Password, string FromEmail, string FromName);

    public class EmailService : IEmailService
    {
        private readonly PlatformSettingsReader _settings;
        private readonly ITenantSecretProtector _protector;
        private readonly ILogger<EmailService> _logger;

        public EmailService(PlatformSettingsReader settings, ITenantSecretProtector protector, ILogger<EmailService> logger)
        {
            _settings = settings;
            _protector = protector;
            _logger = logger;
        }

        public async Task SendEmailAsync(string to, string subject, string body, bool isHtml = true)
        {
            var smtp = Resolve(await _settings.ReadAll(), Unprotect);

            using (var client = new SmtpClient(smtp.Host, smtp.Port))
            {
                client.Credentials = new NetworkCredential(smtp.UserName, smtp.Password);
                client.EnableSsl = smtp.EnableSsl;

                var mailMessage = new MailMessage
                {
                    From = new MailAddress(smtp.FromEmail, smtp.FromName),
                    Subject = subject,
                    Body = body,
                    IsBodyHtml = isHtml
                };
                mailMessage.To.Add(to);

                await client.SendMailAsync(mailMessage);
            }
        }

        /// <summary>SMTP configuration is read only from MainDB PlatformSettings.</summary>
        internal static SmtpOptions Resolve(IReadOnlyDictionary<string, string> settings, Func<string, string> unprotect)
        {
            string Required(string key)
            {
                if (!settings.TryGetValue(key, out var value) || string.IsNullOrWhiteSpace(value))
                    throw new InvalidOperationException($"Mail setting '{key}' is missing from Platform Admin settings.");
                return value.Trim();
            }

            var encryptedPassword = Required(PlatformSettingRules.SmtpPassword);
            if (!settings.TryGetValue(PlatformSettingRules.SmtpPort, out var portText)
                || !int.TryParse(portText, out var port) || port < 1 || port > 65535)
                throw new InvalidOperationException("A valid SMTP port is required in Platform Admin settings.");

            var sslText = settings.TryGetValue(PlatformSettingRules.SmtpEnableSsl, out var configuredSsl)
                ? configuredSsl
                : "";
            var enableSsl = true;
            if (!string.IsNullOrWhiteSpace(sslText) && !bool.TryParse(sslText, out enableSsl))
                throw new InvalidOperationException("The SMTP SSL setting is invalid in Platform Admin settings.");
            var fromName = settings.TryGetValue(PlatformSettingRules.SmtpFromName, out var configuredFromName)
                && !string.IsNullOrWhiteSpace(configuredFromName)
                    ? configuredFromName.Trim()
                    : "Service Management";
            return new SmtpOptions(
                Required(PlatformSettingRules.SmtpHost),
                port,
                enableSsl,
                Required(PlatformSettingRules.SmtpUserName),
                unprotect(encryptedPassword),
                Required(PlatformSettingRules.SmtpFromEmail),
                fromName);
        }

        /// <summary>The stored password; a decryption failure is surfaced instead of using another source.</summary>
        private string Unprotect(string stored)
        {
            try
            {
                return _protector.Unprotect(stored);
            }
            catch (Exception ex)
            {
                _logger.LogWarning("The mail password of Platform Admin could not be decrypted ({ExceptionType})", ex.GetType().Name);
                throw new InvalidOperationException("The mail password in Platform Admin settings could not be decrypted.", ex);
            }
        }
    }
}
