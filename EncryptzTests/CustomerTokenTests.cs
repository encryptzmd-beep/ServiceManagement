using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text.RegularExpressions;
using EncryptzBL.Common.Security;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;
using Xunit;

namespace EncryptzTests
{
    /// <summary>The token of the customer portal is accepted by the API that issued it.</summary>
    public class CustomerTokenTests
    {
        private static IConfiguration Config(string? issuer, string? audience) => new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Jwt:Key"] = "a-test-key-that-is-long-enough-for-hmac-sha256", ["Jwt:Issuer"] = issuer, ["Jwt:Audience"] = audience,
        }).Build();

        /// <summary>The checks of Program.cs (AddJwtBearer).</summary>
        private static ClaimsPrincipal Accept(IConfiguration c, string token) => new JwtSecurityTokenHandler().ValidateToken(token, new TokenValidationParameters
        {
            ValidateIssuer = !string.IsNullOrWhiteSpace(c["Jwt:Issuer"]), ValidIssuer = c["Jwt:Issuer"],
            ValidateAudience = !string.IsNullOrWhiteSpace(c["Jwt:Audience"]), ValidAudience = c["Jwt:Audience"],
            ValidateLifetime = true, ValidateIssuerSigningKey = true, IssuerSigningKeys = TenantJwtKeys.ValidationKeys(c),
        }, out _);

        private static readonly Claim[] Claims = { new(ClaimTypes.NameIdentifier, "7"), new(ClaimTypes.Role, "Customer"), new("CustomerId", "12"), new("TenantKey", "T000628") };

        [Theory]
        [InlineData("EncryptzAPI", "EncryptzAPIUsers")]
        [InlineData(null, null)]           // a server without the two settings
        [InlineData("", " ")]
        public void A_customer_token_passes_the_checks_of_the_api(string? issuer, string? audience)
        {
            var config = Config(issuer, audience);
            var user = Accept(config, CustomerToken.Create(config, DateTime.UtcNow.AddHours(12), Claims));
            Assert.True(user.IsInRole("Customer"));
            Assert.Equal("7", user.FindFirst(ClaimTypes.NameIdentifier)!.Value);
            Assert.Equal("12", user.FindFirst("CustomerId")!.Value);
            Assert.Equal("T000628", user.FindFirst("TenantKey")!.Value);
        }

        [Fact]
        public void A_token_of_another_audience_or_an_expired_one_is_still_refused()
        {
            var config = Config("EncryptzAPI", "EncryptzAPIUsers");
            Assert.Throws<SecurityTokenInvalidAudienceException>(() => Accept(config, CustomerToken.Create(Config("EncryptzAPI", "SomebodyElse"), DateTime.UtcNow.AddHours(1), Claims)));
            var old = new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken("EncryptzAPI", "EncryptzAPIUsers", Claims, DateTime.UtcNow.AddHours(-3), DateTime.UtcNow.AddHours(-1),
                new SigningCredentials(TenantJwtKeys.SigningKey(config), SecurityAlgorithms.HmacSha256)));
            Assert.Throws<SecurityTokenExpiredException>(() => Accept(config, old));
        }

        [Fact]
        public void An_account_without_a_password_is_answered_like_a_wrong_password()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzBL"))) dir = dir.Parent;
            string Source(params string[] path) => File.ReadAllText(Path.Combine(new[] { dir!.FullName, "EncryptzBL", "Infrastructure" }.Concat(path).ToArray()));
            Assert.Matches(new Regex(@"string\.IsNullOrEmpty\(customer\.PasswordHash\) \|\| !BCrypt"), Source("Customer", "Modules", "CustomerService.cs"));
            Assert.Matches(new Regex(@"string\.IsNullOrEmpty\(passwordHash\) \|\| !BCrypt\.Net\.BCrypt\.Verify\(password, passwordHash\)"), Source("User", "Modules", "AuthService.cs"));
        }
    }
}
