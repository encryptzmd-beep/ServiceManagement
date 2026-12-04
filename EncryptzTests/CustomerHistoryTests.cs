using System.Text.RegularExpressions;
using Xunit;

namespace EncryptzTests
{
    // ── Customers: the history of a customer, quotations, sales orders and complaints with technicians (40_Customer_History.sql) ──
    public class CustomerHistoryTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script40() => Read("EncryptzAPI", "Database", "ProjectDB", "40_Customer_History.sql");
        private static string Proc(string s, string name)
            => Regex.Match(s, @"CREATE OR ALTER PROCEDURE " + Regex.Escape(name) + @"(?=\s)(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        [Fact]
        public void Quotations_are_the_latest_revision_in_the_users_company_and_branch()
        {
            var p = Proc(Script40(), "dbo.sp_Customer_History");
            Assert.Contains("q2.RevisionNo > q.RevisionNo", p);
            Assert.Contains("(@CompanyId  IS NULL OR q.CompanyId  = @CompanyId)", p);
            Assert.Contains("(@LocationId IS NULL OR l.LocationId = @LocationId)", p);
            Assert.Contains("l.IsDeleted = 0", p);
        }

        [Fact]
        public void Complaints_name_their_technicians_without_removed_assignments()
        {
            var p = Proc(Script40(), "dbo.sp_Customer_History");
            Assert.Contains("ISNULL(a.[Status], '') <> 'Removed'", p);
            Assert.Contains("ISNULL(tech.Names, legacy.FullName)                             AS TechnicianNames", p);
        }

        [Fact]
        public void The_script_is_shipped_and_loads()
        {
            Assert.Contains(@"Database\ProjectDB\40_Customer_History.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("40_Customer_History.sql", Script40()).Batches);
        }

        [Fact]
        public void The_endpoint_needs_the_customers_view_right()
        {
            var c = Read("EncryptzAPI", "Controllers", "SalesController.cs");
            Assert.Matches(new Regex(@"\[MenuRight\(""/sales/customers"", MenuRightKind\.View\)\]\s*\[AppModule\(""SALES"", ""CRM""\)\]\s*\[HttpGet\(""customers/\{id:int\}/history""\)\]"), c);
        }
    }
}
