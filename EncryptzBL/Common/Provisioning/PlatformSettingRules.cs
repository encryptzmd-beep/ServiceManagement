using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Common.Provisioning
{
    /// <summary>The platform settings that exist and what their values may be.</summary>
    public static class PlatformSettingRules
    {
        /// <summary>How many companies one user may create (platform administrators are exempt).</summary>
        public const string MaxCompaniesPerUser = "MaxCompaniesPerUser";

        /// <summary>
        /// A database on the tenant server whose lookup rows (roles, statuses, settings,
        /// menus) a new company database starts with. Empty = the script's built-in defaults.
        /// </summary>
        public const string TenantLookupSourceDb = "TenantLookupSourceDb";

        /// <summary>The credits a new individual starts with.</summary>
        public const string WelcomeCredits = "WelcomeCredits";

        /// <summary>The credits the inviter earns when an invited friend is onboarded (the friend gets the welcome credits).</summary>
        public const string ReferralCredits = "ReferralCredits";

        /// <summary>When the wallet started; set by the database script, not editable.</summary>
        public const string WalletStartedAt = "WalletStartedAt";

        /// <summary>The address of the platform, used in the links of mails (invites): https://host[/path], no trailing /.</summary>
        public const string PublicUrl = "PublicUrl";

        // Mail settings are stored and read from MainDB PlatformSettings.
        public const string SmtpHost = "SmtpHost";
        public const string SmtpPort = "SmtpPort";
        public const string SmtpEnableSsl = "SmtpEnableSsl";
        public const string SmtpUserName = "SmtpUserName";
        /// <summary>Stored encrypted (ITenantSecretProtector); never shown again, only replaced.</summary>
        public const string SmtpPassword = "SmtpPassword";
        public const string SmtpFromEmail = "SmtpFromEmail";
        public const string SmtpFromName = "SmtpFromName";

        // SMS (StartMessaging) for the mobile verification code of a new account.
        /// <summary>true = a new account must verify its mobile number by SMS (off by default).</summary>
        public const string RegistrationMobileOtp = "RegistrationMobileOtp";
        /// <summary>The StartMessaging API key (sm_live_...). Stored encrypted; never shown again, only replaced.</summary>
        public const string SmsApiKey = "SmsApiKey";
        /// <summary>Optional DLT template id sent with every OTP.</summary>
        public const string SmsTemplateId = "SmsTemplateId";

        // Google sign-in (MainDB 61).
        /// <summary>The Google OAuth web client id; empty = no "Continue with Google" (off by default).</summary>
        public const string GoogleClientId = "GoogleClientId";
        /// <summary>The secret of the same OAuth client: needed to connect Google Drive for backups (MainDB 82). Stored encrypted; never shown again, only replaced.</summary>
        public const string GoogleClientSecret = "GoogleClientSecret";
        /// <summary>true = a new Google account may skip the SMS code and verify the mobile later (MainDB 63; off by default).</summary>
        public const string GoogleSignUpVerifyLater = "GoogleSignUpVerifyLater";
        /// <summary>true = "Continue with Google" on the platform console login (MainDB 64; off by default).</summary>
        public const string PlatformGoogleSignIn = "PlatformGoogleSignIn";
        /// <summary>true = a new customer chooses the applications and a plan for each (MainDB 84; off by default: Operations, Sales and Supply Chain are added).</summary>
        public const string SignupChoosePlans = "SignupChoosePlans";
        // Online payments (MainDB 85).
        /// <summary>Off (default), Test or Live.</summary>
        public const string RazorpayMode = "RazorpayMode";
        /// <summary>The key id of the Razorpay account (rzp_test_... or rzp_live_...); public, the checkout window shows it.</summary>
        public const string RazorpayKeyId = "RazorpayKeyId";
        /// <summary>Stored encrypted; never shown again, only replaced.</summary>
        public const string RazorpayKeySecret = "RazorpayKeySecret";
        /// <summary>The secret typed for the webhook in the Razorpay dashboard. Stored encrypted; never shown again, only replaced.</summary>
        public const string RazorpayWebhookSecret = "RazorpayWebhookSecret";
        // Support tickets (MainDB 77).
        /// <summary>The address that hears of new tickets, client replies and resolved tickets.</summary>
        public const string SupportMailbox = "SupportMailbox";
        /// <summary>true = support tickets are e-mailed to the mailbox and the client (off by default).</summary>
        public const string SupportEmails = "SupportEmails";
        /// <summary>true = a platform user with tenants.support.override may open a tenant without its consent (MainDB 86; off by default).</summary>
        public const string SupportAccessOverride = "SupportAccessOverride";

        /// <summary>Days a browser stays trusted after the sign-in code (MainDB 65); 0 = always ask the code (default), at most 90.</summary>
        public const string PlatformTrustBrowserDays = "PlatformTrustBrowserDays";
        public const int MaxTrustBrowserDays = 90;

        /// <summary>The stored days as a number: 0 (off) for anything missing or out of range.</summary>
        public static int TrustBrowserDays(string? stored)
            => int.TryParse((stored ?? "").Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var d) && d <= MaxTrustBrowserDays ? d : 0;

        /// <summary>What the settings list shows instead of a stored secret.</summary>
        public const string SecretMask = "********";

        /// <summary>A setting that is stored encrypted and never shown.</summary>
        public static bool IsSecret(string? key) => key == SmtpPassword || key == SmsApiKey || key == GoogleClientSecret
            || key == RazorpayKeySecret || key == RazorpayWebhookSecret;

        private static readonly Regex GoogleClient = new(@"^[0-9]{6,30}-[a-z0-9]{10,64}\.apps\.googleusercontent\.com\z", RegexOptions.CultureInvariant);

        private static readonly Regex TemplateId = new(@"^[A-Za-z0-9_\-]*\z", RegexOptions.CultureInvariant);

        private static readonly Regex HostName = new(@"^[A-Za-z0-9]([A-Za-z0-9\-\.]{0,251}[A-Za-z0-9])?\z", RegexOptions.CultureInvariant);

        private static readonly Regex DatabaseName = new(@"^[A-Za-z0-9_]{1,128}\z", RegexOptions.CultureInvariant);
        private static readonly string[] SystemDatabases = { "master", "model", "msdb", "tempdb" };

        /// <summary>The value to store, or the reason it is refused.</summary>
        public static (string? Value, string? Error) Validate(string? key, string? value)
        {
            var text = (value ?? "").Trim();

            switch (key)
            {
                case MaxCompaniesPerUser:
                    return int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var n) && n <= 100
                        ? (n.ToString(CultureInfo.InvariantCulture), null)
                        : (null, "Enter a number from 0 to 100");

                case PlatformTrustBrowserDays:
                    if (text.Length == 0) return ("0", null);
                    return int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var days) && days <= MaxTrustBrowserDays
                        ? (days.ToString(CultureInfo.InvariantCulture), null)
                        : (null, $"Enter a number of days from 0 to {MaxTrustBrowserDays} (0 = always ask the code)");

                case WelcomeCredits:
                case ReferralCredits:
                    return int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var credits)
                        && credits <= Wallet.WalletRules.MaxCredits
                        ? (credits.ToString(CultureInfo.InvariantCulture), null)
                        : (null, "Enter a number from 0 to 100000");

                case TenantLookupSourceDb:
                    if (text.Length == 0)
                        return ("", null);

                    if (!DatabaseName.IsMatch(text)
                        || SystemDatabases.Contains(text, StringComparer.OrdinalIgnoreCase))
                        return (null, "Enter the plain name of a company database, or leave it empty");

                    return (text, null);

                case PublicUrl:
                    var url = text.TrimEnd('/');
                    return url.Length <= 200
                        && Uri.TryCreate(url, UriKind.Absolute, out var uri)
                        && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp)
                        && uri.Query.Length == 0 && uri.Fragment.Length == 0 && uri.UserInfo.Length == 0
                        ? (url, null)
                        : (null, "Enter the address of the platform, such as https://serviceapp.encryptz.in");

                case SmtpHost:
                    return text.Length == 0 || HostName.IsMatch(text)
                        ? (text, null)
                        : (null, "Enter the name of the mail server, such as smtp.gmail.com, or leave it empty");

                case SmtpPort:
                    if (text.Length == 0) return ("", null);
                    return int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var port) && port is >= 1 and <= 65535
                        ? (port.ToString(CultureInfo.InvariantCulture), null)
                        : (null, "Enter a port from 1 to 65535, such as 587, or leave it empty");

                case SmtpEnableSsl:
                    if (text.Length == 0) return ("", null);
                    return bool.TryParse(text, out var ssl)
                        ? (ssl ? "true" : "false", null)
                        : (null, "Enter true or false, or leave it empty");

                case SmtpUserName:
                    return text.Length <= 256 && !text.Any(c => char.IsWhiteSpace(c) || char.IsControl(c))
                        ? (text, null)
                        : (null, "Enter the login of the mail server without spaces, or leave it empty");

                case SmtpPassword:
                    // the spaces of a Gmail app password are part of what is typed: kept as typed
                    var secret = value ?? "";
                    if (secret == SecretMask) return (null, "Type the new password, or leave it empty to clear it");
                    return secret.Length <= 200 && !secret.Any(char.IsControl)
                        ? (secret.Trim(), null)
                        : (null, "The password is longer than 200 characters");

                case SmtpFromEmail:
                    return text.Length == 0 || RegistrationRules.IsEmail(text)
                        ? (text, null)
                        : (null, "Enter the e-mail address mails are sent from, or leave it empty");

                case SmtpFromName:
                    return text.Length <= 100 && !text.Any(char.IsControl)
                        ? (text, null)
                        : (null, "Enter a name of at most 100 characters, or leave it empty");

                case SupportMailbox:
                    return text.Length == 0 || RegistrationRules.IsEmail(text)
                        ? (text, null)
                        : (null, "Enter the e-mail address of the support team, or leave it empty");

                case RegistrationMobileOtp:
                case GoogleSignUpVerifyLater:
                case PlatformGoogleSignIn:
                case SupportEmails:
                case SupportAccessOverride:
                case SignupChoosePlans:
                    if (text.Length == 0) return ("false", null);
                    return bool.TryParse(text, out var mobileOtp)
                        ? (mobileOtp ? "true" : "false", null)
                        : (null, "Enter true or false");

                case SmsApiKey:
                    if ((value ?? "") == SecretMask) return (null, "Type the new key, or leave it empty to clear it");
                    return text.Length <= 200 && !text.Any(c => char.IsWhiteSpace(c) || char.IsControl(c))
                        ? (text, null)
                        : (null, "Enter the SMS API key without spaces, or leave it empty");

                case SmsTemplateId:
                    return text.Length <= 100 && TemplateId.IsMatch(text)
                        ? (text, null)
                        : (null, "Enter the template id (letters, digits, - and _), or leave it empty");

                case RazorpayMode:
                    return text.Length == 0 ? ("Off", null)
                        : new[] { "Off", "Test", "Live" }.FirstOrDefault(m => m.Equals(text, StringComparison.OrdinalIgnoreCase)) is { } mode ? (mode, null)
                        : (null, "Choose Off, Test or Live");

                case RazorpayKeyId:
                    return text.Length == 0 || Platform.OnlinePayRules.IsKeyId(text)
                        ? (text, null)
                        : (null, "Enter the key ID from the Razorpay dashboard (starts with rzp_test_ or rzp_live_), or leave it empty");

                case RazorpayKeySecret:
                case RazorpayWebhookSecret:
                    if ((value ?? "") == SecretMask) return (null, "Type the new secret, or leave it empty to clear it");
                    return text.Length <= 200 && !text.Any(c => char.IsWhiteSpace(c) || char.IsControl(c))
                        ? (text, null)
                        : (null, "Enter the secret without spaces, or leave it empty");

                case GoogleClientSecret:
                    if ((value ?? "") == SecretMask) return (null, "Type the new secret, or leave it empty to clear it");
                    return text.Length <= 200 && !text.Any(c => char.IsWhiteSpace(c) || char.IsControl(c))
                        ? (text, null)
                        : (null, "Enter the client secret from Google Cloud without spaces, or leave it empty");

                case GoogleClientId:
                    return text.Length == 0 || GoogleClient.IsMatch(text)
                        ? (text, null)
                        : (null, "Enter the OAuth client id from Google Cloud (ends with .apps.googleusercontent.com), or leave it empty");

                default:
                    return (null, "Unknown setting");
            }
        }

        // ---- the options of a database server (DbServers.ExtraOptions) ----

        /// <summary>DbServers.ExtraOptions / Companies.ExtraOptions.</summary>
        public const int MaxServerOptionsLength = 400;

        private const string ForbiddenOptions = "The options must not set the server, database, login or password";

        /// <summary>The keywords as the builder names them: a synonym that carries a value ends up here.</summary>
        private static readonly string[] ForbiddenKeywords =
        {
            "Data Source", "Initial Catalog", "User ID", "Password", "Integrated Security",
            "AttachDBFilename", "Failover Partner", "Authentication"
        };

        /// <summary>
        /// The same keywords with their synonyms, as they can be typed. Needed besides the
        /// builder: a keyword WITHOUT a value ("Database=") is dropped by the builder, but
        /// appended to a connection string it still replaces what was set before it.
        /// </summary>
        private static readonly HashSet<string> ForbiddenTyped = new(StringComparer.OrdinalIgnoreCase)
        {
            "data source", "server", "address", "addr", "network address",
            "initial catalog", "database",
            "user id", "uid", "user",
            "password", "pwd",
            "integrated security", "trusted_connection",
            "attachdbfilename", "extended properties", "initial file name",
            "failover partner", "failoverpartner",
            "authentication"
        };

        /// <summary>
        /// The options a platform administrator types for a database server. They are copied
        /// to every company created on it and appended, as typed, to that company's connection
        /// string (TenantConnectionString.Build), where a later keyword replaces an earlier
        /// one. So they must be real connection options and must not say where to connect or
        /// as whom: that would send every request of a new company somewhere else.
        /// Returns the text to store ("" for none), or the reason it is refused.
        /// </summary>
        public static (string? Value, string? Error) ValidateServerOptions(string? options)
        {
            var text = (options ?? "").Trim();

            if (text.Length == 0)
                return ("", null);

            if (text.Length > MaxServerOptionsLength)
                return (null, "The options are too long");

            SqlConnectionStringBuilder builder;
            try
            {
                builder = new SqlConnectionStringBuilder(text);
            }
            catch (Exception)
            {
                // unknown keyword, bad value, bad quoting
                return (null, "The options are not valid connection options");
            }

            foreach (var keyword in ForbiddenKeywords)
            {
                if (builder.ShouldSerialize(keyword))
                    return (null, ForbiddenOptions);
            }

            // Every "name=" as typed. Splitting at ';' also cuts through a quoted value that
            // contains one: that can only refuse more, never less.
            foreach (var part in text.Split(';'))
            {
                var equals = part.IndexOf('=');
                if (equals < 0)
                    continue;

                var name = Regex.Replace(part.Substring(0, equals).Trim(), @"\s+", " ");
                if (ForbiddenTyped.Contains(name))
                    return (null, ForbiddenOptions);
            }

            return (text, null);
        }
    }
}
