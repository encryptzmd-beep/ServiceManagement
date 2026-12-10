using EncryptzBL.Common;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;

namespace EncryptzAPI.Middleware
{
    /// <summary>
    /// Checks a Google ID token against Google's published keys (fetched from its OpenID
    /// configuration and cached; refreshed when Google rotates them). Singleton.
    /// </summary>
    public sealed class GoogleIdTokenValidator : IGoogleIdTokenValidator
    {
        private static readonly string[] Issuers = { "accounts.google.com", "https://accounts.google.com" };

        private readonly ConfigurationManager<OpenIdConnectConfiguration> _google = new(
            "https://accounts.google.com/.well-known/openid-configuration",
            new OpenIdConnectConfigurationRetriever(),
            new HttpDocumentRetriever { RequireHttps = true });

        private readonly JsonWebTokenHandler _handler = new();
        private readonly ILogger<GoogleIdTokenValidator> _logger;

        public GoogleIdTokenValidator(ILogger<GoogleIdTokenValidator> logger) => _logger = logger;

        public async Task<GoogleIdentity?> Validate(string idToken, string clientId)
        {
            if (string.IsNullOrWhiteSpace(idToken) || idToken.Length > 4096 || string.IsNullOrWhiteSpace(clientId))
                return null;

            OpenIdConnectConfiguration config;
            try
            {
                config = await _google.GetConfigurationAsync(CancellationToken.None);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Google sign-in: Google's keys could not be read.");
                return null;
            }

            var result = await _handler.ValidateTokenAsync(idToken, new TokenValidationParameters
            {
                ValidIssuers = Issuers,
                ValidAudience = clientId,
                IssuerSigningKeys = config.SigningKeys,
                ValidateIssuerSigningKey = true,
                ValidateLifetime = true,
                ClockSkew = TimeSpan.FromMinutes(2)
            });

            if (!result.IsValid)
            {
                // the keys may have been rotated: read them again next time
                if (result.Exception is SecurityTokenSignatureKeyNotFoundException) _google.RequestRefresh();
                return null;
            }

            var claims = result.Claims;
            var subject = claims.TryGetValue("sub", out var s) ? s?.ToString() : null;
            var email = claims.TryGetValue("email", out var e) ? e?.ToString() : null;
            var verified = claims.TryGetValue("email_verified", out var v)
                && (v is bool b ? b : string.Equals(v?.ToString(), "true", StringComparison.OrdinalIgnoreCase));
            var name = claims.TryGetValue("name", out var n) ? n?.ToString() : null;

            if (string.IsNullOrEmpty(subject) || subject.Length > 64 || !verified || !RegistrationRules.IsEmail(email ?? ""))
                return null;

            return new GoogleIdentity(subject, email!.Trim().ToLowerInvariant(), (name ?? "").Trim());
        }
    }
}
