using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Support access without the tenant's consent (MainDB 86).</summary>
    public class SupportAccessOverrideTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "86_Support_Access_Override.sql"));

        private static string Proc(string name)
            => Regex.Match(Script(), $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        [Fact]
        public void Opening_without_consent_is_read_only_or_full_for_1_to_4_hours_with_a_reason()
        {
            const string why = "Customer called: invoice print is blank.";
            Assert.Null(SupportAccessRules.OverrideProblem("ReadOnly", 1, why));
            Assert.Null(SupportAccessRules.OverrideProblem("Full", 4, why));
            Assert.NotNull(SupportAccessRules.OverrideProblem("Full", 5, why));
            Assert.NotNull(SupportAccessRules.OverrideProblem("Full", 0, why));
            Assert.NotNull(SupportAccessRules.OverrideProblem("Admin", 1, why));
            Assert.NotNull(SupportAccessRules.OverrideProblem("ReadOnly", 1, "   short  "));
            Assert.NotNull(SupportAccessRules.OverrideProblem("ReadOnly", 1, null));
            Assert.NotNull(SupportAccessRules.OverrideProblem("ReadOnly", 1, new string('x', 501)));
        }

        [Fact]
        public void It_needs_its_own_permission_and_the_code()
        {
            var m = typeof(PlatformSupportAccessController).GetMethod(nameof(PlatformSupportAccessController.Override))!;
            Assert.Contains(m.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == "tenants.support.override");
            Assert.NotNull(m.GetCustomAttribute<PlatformStepUpAttribute>());
            Assert.Equal("{companyId:int}/override", m.GetCustomAttribute<HttpPostAttribute>()!.Template);
        }

        [Fact]
        public void The_setting_is_true_or_false_and_off_when_empty()
        {
            Assert.Equal(("false", (string?)null), PlatformSettingRules.Validate(PlatformSettingRules.SupportAccessOverride, ""));
            Assert.Equal(("true", (string?)null), PlatformSettingRules.Validate(PlatformSettingRules.SupportAccessOverride, " True "));
            Assert.NotNull(PlatformSettingRules.Validate(PlatformSettingRules.SupportAccessOverride, "yes").Error);
        }

        [Fact]
        public void The_script_only_adds_and_is_off_by_default()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION|INDEX|TRIGGER|DATABASE|CONSTRAINT)\b", sql);
            Assert.DoesNotMatch(@"(?i)\bDELETE\s+FROM\s+dbo\.SupportAccessGrants", sql);
            Assert.Contains("SELECT 'SupportAccessOverride', 'false'", sql);
            Assert.Contains("IF COL_LENGTH('dbo.SupportAccessGrants', 'Kind') IS NULL", sql);
            // the permission is added, given to nobody
            Assert.DoesNotContain("PlatformUserPermissions", sql);
        }

        [Fact]
        public void The_procedure_checks_everything_and_tells_nobody_at_the_tenant()
        {
            var p = Proc("sp_SupportAccess_Override");
            Assert.Contains("SettingKey = 'SupportAccessOverride'", p);
            Assert.Contains("NOT BETWEEN 1 AND 4", p);
            Assert.Contains("LEN(@Reason) < 10", p);
            Assert.Contains("Status, N'Active') = N'Active'", p);
            // a tenant that gave access is opened as usual, not overridden
            Assert.Contains("FROM dbo.SupportAccessGrants WHERE CompanyId = @CompanyId AND EndedAt IS NULL AND EndsAt > @Now", p);
            Assert.Contains("ORDER BY cu.CompanyUserId", p);
            Assert.Contains("N'Override'", p);
            Assert.Contains("DATEADD(MINUTE, 2, @Now)", p);
            // the tenant is not told (user's decision, 2026-12-15): no bell notice
            Assert.DoesNotContain("dbo.Notifications", p);
            Assert.Contains("'tenant.support.override'", p);
            Assert.Contains("g.Kind, g.Reason, ou.FullName AS OverrideByName", Proc("sp_SupportAccess_ForCompany"));
        }

        [Fact]
        public void The_tenant_does_not_see_an_access_opened_without_consent()
        {
            var p = Proc("sp_SupportAccess_ForCompany");
            Assert.Contains("@ForTenant BIT = 0", p);
            Assert.Contains("(@ForTenant = 0 OR g.Kind = N'Given')", p);
            Assert.Contains("og.Kind = N'Override'", p);
            // the tenant's own page asks for the tenant view
            var src = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Controllers", "SupportAccessController.cs"));
            Assert.Contains("ForCompany(companyId, isAdmin, forTenant: true)", src);
        }

        [Fact]
        public void No_e_mail_is_sent_to_the_tenant_administrators()
        {
            // the tenant is not told at all (user's decision, 2026-12-15)
            var ctor = Assert.Single(typeof(EncryptzAPI.Controllers.PlatformSupportAccessController).GetConstructors());
            Assert.Equal(new[] { typeof(ISupportAccessService) }, ctor.GetParameters().Select(p => p.ParameterType).ToArray());
        }
    }
}
