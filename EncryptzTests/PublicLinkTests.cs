using System.Reflection;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.RateLimiting;
using Xunit;

namespace EncryptzTests
{
    /// <summary>
    /// A company's customer links name it by a random code (41_Public_Link_Code.sql): the tenant keys run in order,
    /// so a changed digit used to open another company's complaint page and portal.
    /// </summary>
    public class PublicLinkTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        [Fact]
        public void A_new_code_is_16_letters_and_digits_and_never_repeats()
        {
            var codes = Enumerable.Range(0, 2000).Select(_ => PublicLinkRules.NewCode()).ToList();
            Assert.All(codes, c => Assert.Matches("^[A-Za-z0-9]{16}$", c));
            Assert.Equal(codes.Count, codes.Distinct(StringComparer.Ordinal).Count());
            Assert.All(codes, c => Assert.True(PublicLinkRules.IsWellFormed(c)));
        }

        [Theory]
        [InlineData(null)]
        [InlineData("")]
        [InlineData("T001010")]                    // a tenant key is not a link code
        [InlineData("short123")]
        [InlineData("Ab3dEf7hJk9mNp2q'--")]
        [InlineData("Ab3dEf7h Jk9mNp2q")]
        [InlineData("Ab3dEf7hJk9mNp2qAb3dEf7hJk9mNp2qX")]   // 33
        public void Anything_but_a_code_is_not_looked_up(string? code)
            => Assert.False(PublicLinkRules.IsWellFormed(code));

        [Theory]
        [InlineData("ARYA HAREENDRANATH", "A**** H****")]
        [InlineData("Gilesh", "G****")]
        [InlineData("Al", "A****")]                // no word gives its length away
        [InlineData("  ham   joshua ", "h**** j****")]
        [InlineData("", "")]
        [InlineData(null, "")]
        public void A_name_is_masked_to_its_first_letters(string? name, string masked)
            => Assert.Equal(masked, PublicLinkRules.MaskName(name));

        [Theory]
        [InlineData("PublicLinkInfo")]
        [InlineData("CheckByMobile")]
        [InlineData("PublicQuickComplaint")]
        public void The_quick_complaint_endpoints_are_rate_limited_and_take_only_a_link_code(string action)
        {
            var method = typeof(CustomerController).GetMethod(action)!;
            Assert.NotNull(method.GetCustomAttribute<AllowAnonymousAttribute>());
            Assert.Equal(RateLimitPolicies.PublicLookup, method.GetCustomAttribute<EnableRateLimitingAttribute>()?.PolicyName);

            // the first thing each does is refuse a request that named its company by a key instead of a code
            var source = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Controllers", "CustomerController.cs"));
            var body = source[source.IndexOf($" {action}(", StringComparison.Ordinal)..];
            body = body[..body.IndexOf("\n        }", StringComparison.Ordinal)];
            Assert.Contains("if (!tenant.ViaLinkCode) return BadRequest(ApiResponse<string>.Fail(PublicLinkRules.NotValid));", body);
        }

        [Fact]
        public void The_mobile_check_gives_a_stranger_no_customer_details()
        {
            var source = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Controllers", "CustomerController.cs"));
            var body = source[source.IndexOf(" CheckByMobile(", StringComparison.Ordinal)..];
            body = body[..body.IndexOf("\n        }", StringComparison.Ordinal)];
            Assert.Contains("MobileCheckDto", body);
            Assert.Contains("PublicLinkRules.MaskName(", body);
            Assert.DoesNotContain("return Ok(result)", body);
        }

        [Fact]
        public void The_portal_resolves_a_link_code_anonymously_and_rate_limited()
        {
            var method = typeof(AuthController).GetMethod("ResolveCustomerLink")!;
            Assert.NotNull(method.GetCustomAttribute<AllowAnonymousAttribute>());
            Assert.Equal(RateLimitPolicies.PublicLookup, method.GetCustomAttribute<EnableRateLimitingAttribute>()?.PolicyName);
        }

        [Fact]
        public void The_main_database_script_keeps_codes_unique_without_a_filtered_index()
        {
            var sql = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "41_Public_Link_Code.sql"));
            Assert.Contains("PublicLinkCode = @Code COLLATE Latin1_General_BIN2", sql);
            Assert.Contains("AND c.IsActive = 1", sql);
            Assert.Contains("AND c.ProvisionStatus = 'Ready'", sql);
            // a filtered index on Companies would break every older procedure created with QUOTED_IDENTIFIER OFF that writes it
            Assert.DoesNotContain("WHERE PublicLinkCode IS NOT NULL", sql);
        }
    }
}
