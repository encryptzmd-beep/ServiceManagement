using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using EncryptzBL.Common.Platform;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>Who a platform token belongs to, as loaded from the database for each request (cached briefly).</summary>
    public sealed class PlatformPrincipal
    {
        public int PlatformUserId { get; init; }
        public string FullName { get; init; } = "";
        public string Email { get; init; } = "";
        public string MobileNumber { get; init; } = "";
        public bool IsAdmin { get; init; }
        public bool IsActive { get; init; }
        public string SecurityStamp { get; init; } = "";
        public IReadOnlySet<string> Permissions { get; init; } = new HashSet<string>();

        public bool Has(string permission) => IsAdmin || Permissions.Contains(permission);
    }

    /// <summary>
    /// Signs and checks the platform tokens. They use their own key (PlatformJwt:Key), issuer and
    /// audience; a tenant token (Jwt:Key) can never pass here, and the other way round.
    /// </summary>
    public interface IPlatformTokenService
    {
        PlatformAuthOptions Options { get; }
        bool IsConfigured { get; }
        string CreateAccessToken(PlatformPrincipal principal);
        string CreateStepUpToken(PlatformPrincipal principal);
        /// <summary>True when the step-up token is ours, unexpired, for this user and this security stamp.</summary>
        bool IsValidStepUp(string? token, int platformUserId, string securityStamp);
        TokenValidationParameters AccessValidation();
    }

    public sealed class PlatformTokenService : IPlatformTokenService
    {
        public const string StampClaim = "pstamp";
        public const string KindClaim = "pkind";

        private readonly SymmetricSecurityKey _key;

        public PlatformAuthOptions Options { get; }
        public bool IsConfigured { get; }

        public PlatformTokenService(IConfiguration config)
        {
            Options = PlatformAuthOptions.From(config);
            // Must differ from Jwt:Key and from every key in Jwt:PreviousKeys.
            IsConfigured = Options.IsConfigured(config["Jwt:Key"])
                && !EncryptzBL.Common.Security.ConfigList.Read(config, EncryptzBL.Common.Security.TenantJwtKeys.PreviousKeysPath)
                    .Contains(Options.Key, StringComparer.Ordinal);
            // Not configured: a random key nobody knows, so no platform token can ever validate.
            var keyText = IsConfigured ? Options.Key : PlatformAuthRules.NewToken(48);
            _key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(keyText));
        }

        public string CreateAccessToken(PlatformPrincipal p)
            => Create(p, Options.Audience, "access", TimeSpan.FromMinutes(Options.AccessMinutes));

        public string CreateStepUpToken(PlatformPrincipal p)
            => Create(p, PlatformAuthOptions.StepUpAudience, "stepup", TimeSpan.FromMinutes(Options.StepUpMinutes));

        public bool IsValidStepUp(string? token, int platformUserId, string securityStamp)
        {
            if (!IsConfigured || string.IsNullOrWhiteSpace(token) || token.Length > 4096)
                return false;
            try
            {
                var principal = new JwtSecurityTokenHandler { MapInboundClaims = false }.ValidateToken(token, Validation(PlatformAuthOptions.StepUpAudience), out _);
                return principal.FindFirst(KindClaim)?.Value == "stepup"
                    && principal.FindFirst(JwtRegisteredClaimNames.Sub)?.Value == platformUserId.ToString()
                    && string.Equals(principal.FindFirst(StampClaim)?.Value, securityStamp, StringComparison.OrdinalIgnoreCase);
            }
            catch (Exception)
            {
                return false;
            }
        }

        public TokenValidationParameters AccessValidation() => Validation(Options.Audience);

        private TokenValidationParameters Validation(string audience) => new()
        {
            ValidateIssuer = true,
            ValidIssuer = Options.Issuer,
            ValidateAudience = true,
            ValidAudience = audience,
            ValidateLifetime = true,
            ClockSkew = TimeSpan.FromSeconds(30),
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = _key,
            ValidAlgorithms = new[] { SecurityAlgorithms.HmacSha256 },
            NameClaimType = JwtRegisteredClaimNames.Name,
            RoleClaimType = "role"
        };

        private string Create(PlatformPrincipal p, string audience, string kind, TimeSpan life)
        {
            if (!IsConfigured)
                throw new InvalidOperationException("PlatformJwt:Key is not configured.");

            var now = DateTime.UtcNow;
            var token = new JwtSecurityToken(
                issuer: Options.Issuer,
                audience: audience,
                claims: new[]
                {
                    new Claim(JwtRegisteredClaimNames.Sub, p.PlatformUserId.ToString()),
                    new Claim(JwtRegisteredClaimNames.Name, p.FullName),
                    new Claim(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString("N")),
                    new Claim(StampClaim, p.SecurityStamp),
                    new Claim(KindClaim, kind)
                },
                notBefore: now,
                expires: now.Add(life),
                signingCredentials: new SigningCredentials(_key, SecurityAlgorithms.HmacSha256));

            return new JwtSecurityTokenHandler().WriteToken(token);
        }
    }
}
