using System.Reflection;
using System.Text.Json;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace EncryptzTests
{
    /// <summary>
    /// The old Platform Admin moved into the platform console (api/sa/admin): permissions, step-up,
    /// audit without secrets, NULL "changed by" for platform users, and the old route's switch.
    /// </summary>
    public class PlatformCutoverTests
    {
        private static readonly Type[] ConsoleControllers =
            { typeof(PlatformConsoleAdminController), typeof(PlatformConsoleVerificationController) };

        private static IEnumerable<MethodInfo> Actions(Type controller)
            => controller.GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly)
                .Where(m => m.GetCustomAttributes<HttpMethodAttribute>().Any());

        private static string? Template(MethodInfo m) => m.GetCustomAttribute<HttpMethodAttribute>()?.Template;

        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        // ── the console endpoints ────────────────────────────────────────

        [Theory]
        [InlineData(typeof(PlatformConsoleAdminController))]
        [InlineData(typeof(PlatformConsoleVerificationController))]
        public void Console_controllers_take_only_platform_tokens(Type controller)
        {
            var authorize = controller.GetCustomAttribute<AuthorizeAttribute>();
            Assert.NotNull(authorize);
            Assert.Equal(PlatformAuthDefaults.Scheme, authorize!.AuthenticationSchemes);
            Assert.NotNull(controller.GetCustomAttribute<PlatformConsoleAttribute>());
            Assert.StartsWith("api/sa/admin", controller.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.DoesNotContain(Actions(controller), m => m.GetCustomAttribute<AllowAnonymousAttribute>() != null);
        }

        [Fact]
        public void Every_console_action_needs_a_platform_permission()
        {
            var missing = ConsoleControllers.SelectMany(c => Actions(c)
                    .Where(m => !m.GetCustomAttributes<PlatformPermissionAttribute>().Any()
                                && !c.GetCustomAttributes<PlatformPermissionAttribute>().Any())
                    .Select(m => c.Name + "." + m.Name))
                .ToList();

            Assert.Empty(missing);
        }

        [Theory]
        [InlineData("projects/save", "tenants.database")]
        [InlineData("db-servers/save", "dbservers.manage")]
        [InlineData("settings/save", "settings.manage")]
        public void Saves_that_touch_connections_or_settings_need_the_emailed_code(string template, string permission)
        {
            var action = Actions(typeof(PlatformConsoleAdminController)).Single(m => Template(m) == template);
            Assert.NotNull(action.GetCustomAttribute<PlatformStepUpAttribute>());
            Assert.Contains(action.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == permission);
        }

        [Fact]
        public void The_console_covers_every_platform_section_of_the_old_route_except_the_old_admins()
        {
            string Key(MethodInfo m) => m.GetCustomAttribute<HttpMethodAttribute>()!.HttpMethods.First() + " " + Template(m);

            var old = Actions(typeof(PlatformController)).Select(Key)
                .Where(k => !k.Contains("otp/") && !k.Contains("admins")).ToHashSet();
            var console = Actions(typeof(PlatformConsoleAdminController)).Select(Key).ToHashSet();

            // route constraints (:int) are added on the console side only
            var normalised = console.Select(k => k.Replace(":int", "")).ToHashSet();
            var missing = old.Where(k => !normalised.Contains(k.Replace(":int", ""))).ToList();

            Assert.Empty(missing);
        }

        [Fact]
        public void Verification_in_the_console_mirrors_the_old_route()
        {
            string Key(MethodInfo m) => m.GetCustomAttribute<HttpMethodAttribute>()!.HttpMethods.First() + " " + (Template(m) ?? "");

            var old = Actions(typeof(VerificationController)).Select(Key).ToHashSet();
            var console = Actions(typeof(PlatformConsoleVerificationController)).Select(Key).ToHashSet();
            Assert.True(old.SetEquals(console), string.Join(", ", old.Except(console)));
        }

        // ── the acting user ──────────────────────────────────────────────

        [Fact]
        public void A_platform_user_is_written_as_NULL_in_the_changed_by_columns()
        {
            var actor = PlatformActor.ForConsole(7, "Anita Menon");

            Assert.True(actor.IsPlatformAdmin);
            Assert.False(actor.IsCompanyAdmin);
            Assert.Equal(0, actor.UserId);
            Assert.Equal(7, actor.PlatformUserId);
            Assert.Null(actor.AuditUserId);
            Assert.True(actor.CanManageCompany(42));
        }

        [Fact]
        public void A_main_database_user_is_still_written_with_the_own_id()
            => Assert.Equal(15, new PlatformActor { UserId = 15 }.AuditUserId);

        [Theory]
        [InlineData("EncryptzBL/Infrastructure/User/Modules/PlatformService.cs")]
        [InlineData("EncryptzBL/Infrastructure/LoginAds/LoginAdService.cs")]
        public void No_procedure_gets_0_as_the_user_who_changed_something(string file)
        {
            var text = File.ReadAllText(Path.Combine(Root(), file));
            Assert.DoesNotContain(", actor.UserId)", text.Split('\n').Where(l => l.Contains("SqlParameterHelper.Input")).Aggregate("", (a, l) => a + l));
        }

        // ── the audit row ────────────────────────────────────────────────

        [Fact]
        public void The_audit_row_never_holds_a_database_password()
        {
            var json = PlatformAuditService.Redact(new SaveProjectRequest
            {
                ProjectId = 3, CompanyId = 3, ProjectKey = "NNV", ServerName = "10.0.0.5", DatabaseName = "EZ_NNV",
                DbUser = "ez_app", DbPassword = "S3cret!pass"
            })!;

            Assert.DoesNotContain("S3cret!pass", json);
            Assert.Contains("\"dbPassword\":\"***\"", json);
            Assert.Contains("\"projectKey\":\"NNV\"", json);   // a key that only names the company stays readable
            Assert.Contains("EZ_NNV", json);
        }

        [Fact]
        public void The_audit_row_never_holds_a_server_admin_password()
        {
            var json = PlatformAuditService.Redact(new SaveDbServerRequest { DbServerId = 1, ServerName = "sql01", AdminUser = "sa", AdminPassword = "Topsecret1" })!;
            Assert.DoesNotContain("Topsecret1", json);
        }

        [Theory]
        [InlineData("SmtpPassword", "mail-pass-123", false)]
        [InlineData("SmtpHost", "smtp.gmail.com", true)]
        [InlineData("PublicUrl", "https://serviceapp.encryptz.in", true)]
        public void A_setting_value_is_hidden_when_its_key_names_a_secret(string key, string value, bool shown)
        {
            var json = PlatformAuditService.Redact(new SavePlatformSettingRequest { SettingKey = key, SettingValue = value })!;

            Assert.Contains(key, json);
            Assert.Equal(shown, json.Contains(value));
        }

        [Fact]
        public void Secrets_are_hidden_inside_lists_and_nested_objects_too()
        {
            var json = PlatformAuditService.Redact(new { items = new[] { new { name = "a", apiKey = "k-1" } }, inner = new { token = "t-2" } })!;
            Assert.DoesNotContain("k-1", json);
            Assert.DoesNotContain("t-2", json);
            Assert.Contains("\"name\":\"a\"", json);
        }

        [Fact]
        public void Long_texts_are_cut_and_nothing_is_written_for_nothing()
        {
            var json = PlatformAuditService.Redact(new { body = new string('x', 2000) })!;
            Assert.True(json.Length < 700);
            Assert.Null(PlatformAuditService.Redact(null));
        }

        // ── the old route ────────────────────────────────────────────────

        private static IConfiguration Config(string? legacy) => new ConfigurationBuilder()
            .AddInMemoryCollection(legacy == null ? new Dictionary<string, string?>() : new Dictionary<string, string?> { [LegacyPlatformAdmin.SettingKey] = legacy })
            .Build();

        [Fact]
        public void The_old_route_stays_on_unless_it_is_switched_off()
        {
            Assert.True(LegacyPlatformAdmin.IsOn(Config(null)));
            Assert.True(LegacyPlatformAdmin.IsOn(Config("true")));
            Assert.False(LegacyPlatformAdmin.IsOn(Config("false")));
        }

        [Fact]
        public void Switching_the_old_route_off_takes_away_only_the_platform_administrator()
        {
            var text = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Controllers", "PlatformController.cs"));
            Assert.Contains("IsPlatformAdmin = _legacyOn && User.FindFirst(\"PlatformAdmin\")", text);
            // the company administrator of the own company is left alone
            Assert.Contains("IsCompanyAdmin = companyId > 0 && (User.IsInRole(\"Admin\") || User.IsInRole(\"CompanyAdmin\"))", text);

            var verification = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Controllers", "VerificationController.cs"));
            Assert.Contains("_legacyOn && User.FindFirst(\"PlatformAdmin\")", verification);
        }

        // ── the permissions ──────────────────────────────────────────────

        [Theory]
        [InlineData("tenants.database", 1)]
        [InlineData("dbservers.manage", 1)]
        [InlineData("verification.review", 0)]
        [InlineData("menus.manage", 0)]
        public void The_new_permissions_are_seeded(string key, int sensitive)
        {
            var script = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "42_Platform_Users.sql"));
            var line = script.Split('\n').Single(l => l.Contains("(N'" + key + "'"));
            Assert.Matches(@",\s*" + sensitive + @",\s*\d+\)", line);
        }

        [Fact]
        public void Every_permission_a_console_action_asks_for_is_seeded()
        {
            var script = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "42_Platform_Users.sql"));
            var asked = ConsoleControllers.Concat(new[] { typeof(PlatformUsersController) })
                .SelectMany(c => c.GetCustomAttributes<PlatformPermissionAttribute>()
                    .Concat(Actions(c).SelectMany(m => m.GetCustomAttributes<PlatformPermissionAttribute>())))
                .Select(p => p.Permission).Distinct();

            // and the ones the console checks in code (SaveCompany)
            asked = asked.Concat(new[] { "tenants.create", "tenants.edit", "tenants.suspend" });

            Assert.All(asked, key => Assert.Contains("(N'" + key + "'", script));
        }
    }
}
