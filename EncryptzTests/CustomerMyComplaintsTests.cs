using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>My Complaints of the customer portal: every complaint is on one page, and the counts are of all of them (ProjectDB 126).</summary>
    public class CustomerMyComplaintsTests
    {
        private const string Script = "126_Customer_My_Complaints.sql";

        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Sql() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "ProjectDB", Script)).Replace("\r\n", "\n");

        [Fact]
        public void The_script_changes_one_procedure_and_no_data()
        {
            var sql = Sql();
            Assert.All(sql, c => Assert.True(c < 128));
            Assert.DoesNotMatch(new Regex(@"\b(DROP|DELETE|TRUNCATE|UPDATE|INSERT|ALTER TABLE)\b"), sql);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.Single(Regex.Matches(sql, "CREATE OR ALTER PROCEDURE"));
            Assert.Contains(@"Database\ProjectDB\" + Script, File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "EncryptzAPI.csproj")));
        }

        [Fact]
        public void The_page_carries_the_counts_and_what_the_screen_shows()
        {
            var row = new CustomerComplaintListDto
            {
                ComplaintId = 7, Description = "Water leaking", SerialNumber = "SN-1001", NatureOfJob = "Repair", IsWarranty = true, WarrantyStatus = "In Warranty",
                WarrantyExpiryDate = new DateTime(2027, 8, 14), IsCustomerConfirmed = true, ClosedAt = new DateTime(2026, 12, 18), TotalCount = 23, OpenCount = 6, ClosedCount = 16
            };
            var page = new MyComplaintsPage(new List<CustomerComplaintListDto> { row }, 3, 10);
            Assert.Equal((23, 6, 16, 3, 10, 3), (page.TotalCount, page.OpenCount, page.ClosedCount, page.PageNumber, page.PageSize, page.TotalPages));
            var c = Assert.Single(page.Items);
            Assert.Equal(("Water leaking", "SN-1001", "Repair", true, "In Warranty", row.WarrantyExpiryDate, true, row.ClosedAt),
                         (c.Description, c.SerialNumber, c.NatureOfJob, c.IsWarranty, c.WarrantyStatus, c.WarrantyExpiryDate, c.IsCustomerConfirmed, c.ClosedAt));

            var none = new MyComplaintsPage(new List<CustomerComplaintListDto>(), 1, 10);
            Assert.Equal((0, 0, 0, 0), (none.TotalCount, none.OpenCount, none.ClosedCount, none.TotalPages));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────
        // customer 1: 23 complaints, all of the same moment (6 open, 16 closed, 1 cancelled), and one that was deleted; customer 2: one
        private const string Tables = @"
CREATE TABLE dbo.Users (UserId INT, FullName NVARCHAR(150), MobileNumber NVARCHAR(20));
CREATE TABLE dbo.Technicians (TechnicianId INT, UserId INT);
CREATE TABLE dbo.TechnicianAssignments (AssignmentId INT, ComplaintId INT, TechnicianId INT, AssignmentRole NVARCHAR(20), Status NVARCHAR(30), AssignedAt DATETIME2);
CREATE TABLE dbo.Products (ProductId INT, ProductName NVARCHAR(100), SerialNumber NVARCHAR(50), Brand NVARCHAR(50), WarrantyExpiryDate DATE);
CREATE TABLE dbo.ComplaintStatuses (StatusId INT, StatusName NVARCHAR(50), StatusColor NVARCHAR(7));
CREATE TABLE dbo.Complaints (ComplaintId INT, ComplaintNumber NVARCHAR(30), CustomerId INT, ProductId INT, Subject NVARCHAR(200), Description NVARCHAR(500), Priority NVARCHAR(20),
    StatusId INT, SLADeadline DATETIME2, CreatedAt DATETIME2, UpdatedAt DATETIME2, ClosedAt DATETIME2, IsCustomerConfirmed BIT, NatureOfJob NVARCHAR(50), IsWarranty BIT, IsActive BIT);
INSERT INTO dbo.ComplaintStatuses VALUES (1, N'New', '#1'), (4, N'Closed', '#4'), (10, N'Cancelled', '#10');
INSERT INTO dbo.Complaints (ComplaintId, ComplaintNumber, CustomerId, Subject, Description, Priority, StatusId, CreatedAt, IsActive)
SELECT v, CONCAT('CMP-2026-', RIGHT(CONCAT('000', v), 4)), CASE WHEN v = 25 THEN 2 ELSE 1 END, N'Remote not working', N'-', N'Low',
       CASE WHEN v <= 16 THEN 4 WHEN v = 17 THEN 10 ELSE 1 END, '2026-12-01 09:00', CASE WHEN v = 24 THEN 0 END
FROM (SELECT TOP 25 ROW_NUMBER() OVER (ORDER BY object_id) FROM sys.all_objects) x(v);
UPDATE dbo.Complaints SET IsCustomerConfirmed = 1, ClosedAt = '2026-12-18 10:00' WHERE ComplaintId = 16;";

        private static async Task<(List<int> Ids, string Counts, string Confirmed)> Read(string cs, int customer, int page)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new SqlCommand($"EXEC dbo.sp_Customer_GetMyComplaints {customer}, NULL, {page}, 10;", c);
            await using var r = await cmd.ExecuteReaderAsync();
            var ids = new List<int>();
            string counts = "", confirmed = "";
            while (await r.ReadAsync())
            {
                ids.Add((int)r["ComplaintId"]);
                counts = $"{r["TotalCount"]}/{r["OpenCount"]}/{r["ClosedCount"]}";
                if ((bool)r["IsCustomerConfirmed"]) confirmed += $"{r["ComplaintId"]} {(DateTime)r["ClosedAt"]:dd MMM}";
            }
            return (ids, counts, confirmed);
        }

        [Fact]
        public async Task Every_complaint_is_on_one_page_and_the_counts_are_of_all()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZMC_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await StockCountTests.Exec(master, $"CREATE DATABASE [{db}] COLLATE SQL_Latin1_General_CP1_CI_AS");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await StockCountTests.Exec(cs, Tables);
                await StockCountTests.Exec(cs, Sql());
                await StockCountTests.Exec(cs, Sql());                       // safe to re-run

                var pages = new[] { await Read(cs, 1, 1), await Read(cs, 1, 2), await Read(cs, 1, 3) };
                Assert.Equal(Enumerable.Range(1, 23).Reverse(), pages.SelectMany(p => p.Ids));   // newest number first, each once
                Assert.All(pages, p => Assert.Equal("23/6/16", p.Counts));   // the cancelled one is in the total only
                Assert.Equal("16 18 Dec", string.Concat(pages.Select(p => p.Confirmed)));
                Assert.Empty((await Read(cs, 1, 4)).Ids);

                var other = await Read(cs, 2, 1);
                Assert.Equal(new[] { 25 }, other.Ids);
                Assert.Equal("1/1/0", other.Counts);
            }
            finally { await StockCountTests.Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
