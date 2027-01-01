using System.Security.Claims;
using EncryptzAPI.Controllers;
using EncryptzBL.Common;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.User.Modules;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Finance theme chooser (MainDB 121): the allowed themes, the save endpoint and the script.</summary>
    public class FinanceThemeTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Main(string file) => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", file)).Replace("\r\n", "\n");

        private sealed class FakePrefs : IUserPreferenceService
        {
            public readonly Dictionary<(int, string), string> Rows = new();
            public Task<string?> Get(int userId, string key) => Task.FromResult(Rows.TryGetValue((userId, key), out var v) ? v : null);
            public Task<bool> Set(int userId, string key, string value) { Rows[(userId, key)] = value; return Task.FromResult(true); }
        }

        private static FinanceController Controller(params (string Type, string Value)[] claims)
        {
            var c = new FinanceController(null!, new TenantContext { CompanyId = 7 });
            var identity = claims.Length == 0 ? new ClaimsIdentity() : new ClaimsIdentity(claims.Select(x => new Claim(x.Type, x.Value)), "test");
            c.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(identity) } };
            return c;
        }

        private static FinanceController Signed(int userId) =>
            Controller((ClaimTypes.NameIdentifier, userId.ToString()), ("PlatformAdmin", "false"));

        [Theory]
        [InlineData("navy", "navy")]
        [InlineData("Teal", "teal")]
        [InlineData(" LIGHT ", "light")]
        [InlineData("dark", "dark")]
        public void Parse_accepts_the_four_themes(string value, string expected) =>
            Assert.Equal(expected, FinanceThemeRules.Parse(value));

        [Theory]
        [InlineData(null)]
        [InlineData("")]
        [InlineData("red")]
        [InlineData("navy;drop table")]
        public void Parse_refuses_anything_else(string? value) => Assert.Null(FinanceThemeRules.Parse(value));

        [Fact]
        public void A_missing_or_unknown_stored_value_shows_navy()
        {
            Assert.Equal("navy", FinanceThemeRules.OrDefault(null));
            Assert.Equal("navy", FinanceThemeRules.OrDefault("pink"));
            Assert.Equal("dark", FinanceThemeRules.OrDefault("dark"));
            Assert.Equal("navy", new FinanceMeDto().Theme);
        }

        [Fact]
        public async Task Save_keeps_the_theme_against_the_signed_in_person()
        {
            var prefs = new FakePrefs();
            var r = await Signed(41).SaveTheme(new FinanceThemeDto { Theme = "Teal" }, prefs);
            Assert.IsType<OkObjectResult>(r);
            Assert.Equal("teal", prefs.Rows[(41, FinanceThemeRules.Key)]);
            Assert.Single(prefs.Rows);
        }

        [Fact]
        public async Task Save_refuses_an_unknown_theme_and_keeps_nothing()
        {
            var prefs = new FakePrefs();
            var r = await Signed(41).SaveTheme(new FinanceThemeDto { Theme = "purple" }, prefs);
            Assert.IsType<BadRequestObjectResult>(r);
            Assert.Empty(prefs.Rows);
        }

        [Fact]
        public async Task Save_refuses_a_caller_who_is_not_a_main_user()
        {
            var prefs = new FakePrefs();
            var customer = Controller((ClaimTypes.NameIdentifier, "41"), ("PlatformAdmin", "false"), ("CustomerId", "9"));
            var r = await customer.SaveTheme(new FinanceThemeDto { Theme = "dark" }, prefs);
            Assert.Equal(StatusCodes.Status403Forbidden, Assert.IsType<ObjectResult>(r).StatusCode);
            Assert.Empty(prefs.Rows);
        }

        [Fact]
        public void Script_121_is_additive_and_safe_to_re_run()
        {
            var sql = Main("121_User_Preferences.sql");
            Assert.Contains("IF OBJECT_ID('dbo.UserPreference') IS NULL", sql);
            Assert.Contains("CONSTRAINT PK_UserPreference PRIMARY KEY (UserId, PrefKey)", sql);
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_UserPreference_Get", sql);
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_UserPreference_Set", sql);
            Assert.DoesNotContain("DROP TABLE", sql);
            Assert.DoesNotContain("ALTER TABLE dbo.Users", sql);
            Assert.DoesNotContain("USE ", sql.Split("*/", 2)[1]);
        }
    }
}
