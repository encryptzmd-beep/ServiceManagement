using System.Text.RegularExpressions;
using EncryptzBL.Common;
using Xunit;

namespace EncryptzTests
{
    /// <summary>MainDB 59 and the API: a deleted tenant is history, out of the working lists, and never changed.</summary>
    public class DeletedTenantsHiddenTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray()));
        private static string Script() => Read("EncryptzAPI", "Database", "MainDB", "59_Deleted_Tenants_Hidden.sql");
        private static string Proc(string sql, string name)
            => Regex.Match(sql, $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        [Fact]
        public void The_lists_and_the_dashboard_leave_deleted_tenants_out()
        {
            var sql = Script().Replace("\r\n", "\n");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\b(DROP|ALTER)\s+(TABLE|COLUMN|DATABASE)\b|\bCREATE\s+TABLE\b", sql);

            var list = Proc(sql, "sp_PlatformTenants_List");
            Assert.Contains("@IncludeDeleted BIT          = 0", list);
            Assert.Contains("(@IncludeDeleted = 1 OR ISNULL(c.Status, N'Active') <> N'Deleted')", list);

            const string live = "ISNULL(c.Status, N'Active') NOT IN (N'Deleting', N'Deleted')";
            Assert.Equal(2, Regex.Matches(Proc(sql, "sp_PlatformDashboard"), Regex.Escape(live)).Count);
            Assert.Equal(3, Regex.Matches(Proc(sql, "sp_PlatformDashboard_List"), Regex.Escape(live)).Count);
        }

        [Fact]
        public void The_rewritten_procedures_keep_everything_else_of_the_earlier_ones()
        {
            var sql = Script().Replace("\r\n", "\n");
            foreach (var (file, name) in new[] { ("47_Subscriptions.sql", "sp_PlatformTenants_List"), ("48_Platform_Billing.sql", "sp_PlatformDashboard"), ("48_Platform_Billing.sql", "sp_PlatformDashboard_List") })
            {
                var before = Proc(Read("EncryptzAPI", "Database", "MainDB", file).Replace("\r\n", "\n"), name);
                var after = Proc(sql, name);
                foreach (var line in before.Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0 && !l.StartsWith("@Take") && !l.StartsWith("WHERE")))
                    Assert.Contains(line, after);
            }
        }

        [Fact]
        public void Every_change_of_a_tenant_in_the_console_is_refused_once_it_is_deleted()
        {
            Assert.Contains("deleted", BaseRepository.TenantClosedMessage);
            var tenants = Read("EncryptzBL", "Infrastructure", "Platform", "PlatformTenantService.cs");
            var billing = Read("EncryptzBL", "Infrastructure", "Platform", "PlatformBillingService.cs");
            var platform = Read("EncryptzBL", "Infrastructure", "User", "Modules", "PlatformService.cs");
            foreach (var sp in new[] { "sp_Subscription_Set", "sp_Subscription_Cancel", "sp_CompanyLicense_Set", "sp_Company_SetBillingState", "sp_Company_SetPartner", "sp_CompanyFeatureFlag_Set" })
                Assert.Matches(@"TenantClosedAsync\([^)]*\)\)[^\n]*\n\s*\n?\s*var dt = await GetDataTableAsync\(""" + sp + @"""", tenants.Replace("\r\n", "\n"));
            Assert.Equal(2, Regex.Matches(billing, "TenantClosedAsync").Count);
            Assert.Equal(2, Regex.Matches(platform, "TenantClosedAsync").Count);
        }
    }
}
