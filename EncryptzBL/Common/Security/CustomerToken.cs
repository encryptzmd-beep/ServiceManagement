using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;

namespace EncryptzBL.Common.Security
{
    /// <summary>
    /// The sign-in token of the customer portal. It carries Jwt:Issuer and Jwt:Audience like the tokens of the
    /// staff: the API checks both when they are configured, and refuses every call of a token without them.
    /// </summary>
    public static class CustomerToken
    {
        public static string Create(IConfiguration configuration, DateTime expiresUtc, IEnumerable<Claim> claims)
        {
            var handler = new JwtSecurityTokenHandler();
            return handler.WriteToken(handler.CreateToken(new SecurityTokenDescriptor
            {
                Subject = new ClaimsIdentity(claims),
                Issuer = Configured(configuration["Jwt:Issuer"]),
                Audience = Configured(configuration["Jwt:Audience"]),
                // read as UTC; hours, not days: the token sits in the browser storage
                Expires = expiresUtc,
                // signed with Jwt:Key only: no built-in fallback key that anyone could read in the source
                SigningCredentials = new SigningCredentials(TenantJwtKeys.SigningKey(configuration), SecurityAlgorithms.HmacSha256Signature)
            }));
        }

        private static string? Configured(string? value) => string.IsNullOrWhiteSpace(value) ? null : value;
    }
}
