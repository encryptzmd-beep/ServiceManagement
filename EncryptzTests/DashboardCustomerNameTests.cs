using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Company script 58: the dashboard's SLA list shows the ticket's own customer and carries its id.</summary>
    public class DashboardCustomerNameTests
    {
        private const string File58 = "58_Dashboard_Customer_Name.sql";

        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "ProjectDB", File58));

        [Fact]
        public void The_customer_is_read_from_the_customers_never_from_the_users()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?i)JOIN\s+(dbo\.)?Users\s+\w+\s+ON\s+c\.CustomerId", sql);
            Assert.Equal(3, sql.Split("LEFT JOIN Customers cu ON c.CustomerId = cu.CustomerId").Length - 1);
            Assert.Contains("SELECT  c.ComplaintId, c.ComplaintNumber AS ComplaintNo, c.Subject, c.SLADeadline", sql);
        }

        [Fact]
        public void The_script_changes_procedures_only_is_re_runnable_and_shipped()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*(USE|DROP|DELETE|UPDATE|INSERT|ALTER\s+TABLE|CREATE\s+TABLE|CREATE\s+PROCEDURE)\b", sql);
            Assert.Equal(58, DbScriptRules.NumberOf(TenantScript.ParseFollowUp(File58, sql).Key));
            Assert.Contains(@"Database\ProjectDB\" + File58, File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "EncryptzAPI.csproj")));
        }

        [Theory]
        [InlineData(true, 26)]
        [InlineData(false, 0)]     // a database without the script yet: the list still opens
        public void The_API_reads_the_SLA_list_with_and_without_the_ticket_id(bool withId, int expected)
        {
            var t = new DataTable();
            if (withId) t.Columns.Add("ComplaintId", typeof(int));
            t.Columns.Add("ComplaintNo", typeof(string));
            t.Columns.Add("CustomerName", typeof(string));
            var row = t.NewRow();
            if (withId) row["ComplaintId"] = 26;
            row["ComplaintNo"] = "CMP-2026-0026";
            row["CustomerName"] = "Thomas Kurian";
            t.Rows.Add(row);

            var item = Assert.Single(t.ToList<SLABreachItem>());
            Assert.Equal(expected, item.ComplaintId);
            Assert.Equal("Thomas Kurian", item.CustomerName);
        }
    }
}
