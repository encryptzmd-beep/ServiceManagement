using System.Text.RegularExpressions;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Subscriptions billing tab counts (MainDB 79).</summary>
    public class PlatformTenantCountsTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script(string name) => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", name));

        [Fact]
        public void The_script_only_adds_a_read_only_procedure()
        {
            var s = Script("79_Platform_Tenant_Counts.sql");
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_PlatformTenants_Counts", s);
            Assert.DoesNotMatch(@"(?i)\b(DROP|DELETE|UPDATE|INSERT|ALTER\s+TABLE)\b", s);
            Assert.DoesNotMatch(@"N'[^']*[^\x00-\x7F][^']*'", s);
        }

        [Fact]
        public void The_counts_use_the_same_filters_as_the_list()
        {
            var counts = Script("79_Platform_Tenant_Counts.sql");
            var list = Script("59_Deleted_Tenants_Hidden.sql");
            // deleted tenants hidden, partner and the same search columns with the escaped LIKE
            Assert.Contains("ISNULL(c.Status, N'Active') <> N'Deleted'", counts);
            Assert.Contains("(@PartnerId IS NULL OR c.PartnerId = @PartnerId)", counts);
            foreach (Match m in Regex.Matches(list, @"c\.(CompanyName|CompanyCode|City|TenantKey) LIKE @Like ESCAPE N'\\'"))
                Assert.Contains(m.Value, counts);
            foreach (var col in new[] { "AS AllTenants", "AS Managed", "AS Unassigned" })
                Assert.Contains(col, counts);
        }

        [Fact]
        public void The_counts_have_an_endpoint_behind_tenants_view()
        {
            var c = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Controllers", "PlatformTenantsController.cs"));
            Assert.Contains("[HttpGet(\"counts\")]", c);
            Assert.Contains("[PlatformPermission(\"tenants.view\")]", c);
        }
    }
}
