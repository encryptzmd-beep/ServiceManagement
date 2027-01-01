using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>The customer sees the steps of the own complaint, never the remarks or names of the staff (ProjectDB 124).</summary>
    public class CustomerTimelineTests
    {
        private const string Script = "124_Customer_Timeline.sql";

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

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────
        private const string Tables = @"
CREATE TABLE dbo.Users (UserId INT, FullName NVARCHAR(150), MobileNumber NVARCHAR(20));
CREATE TABLE dbo.Technicians (TechnicianId INT, UserId INT);
CREATE TABLE dbo.TechnicianProfiles (UserId INT, Specialization NVARCHAR(50), Rating DECIMAL(3,2));
CREATE TABLE dbo.Customers (CustomerId INT, CustomerName NVARCHAR(150), MobileNumber NVARCHAR(20), City NVARCHAR(50));
CREATE TABLE dbo.Products (ProductId INT, ProductName NVARCHAR(100), SerialNumber NVARCHAR(50), Brand NVARCHAR(50), WarrantyExpiryDate DATE);
CREATE TABLE dbo.ComplaintStatuses (StatusId INT, StatusName NVARCHAR(50), StatusColor NVARCHAR(7));
CREATE TABLE dbo.Complaints (ComplaintId INT, ComplaintNumber NVARCHAR(30), CustomerId INT, ProductId INT, Subject NVARCHAR(200), Description NVARCHAR(500), Priority NVARCHAR(20),
    StatusId INT, SLADeadline DATETIME2, CreatedAt DATETIME2, UpdatedAt DATETIME2, IsCustomerConfirmed BIT, Category NVARCHAR(50), BrandName NVARCHAR(50), NatureOfJob NVARCHAR(50), IsWarranty BIT);
CREATE TABLE dbo.TechnicianAssignments (AssignmentId INT, ComplaintId INT, TechnicianId INT, AssignmentRole NVARCHAR(20), Status NVARCHAR(30), AssignedAt DATETIME2, CompletedAt DATETIME2);
CREATE TABLE dbo.ComplaintTimeline (TimelineId INT IDENTITY, ComplaintId INT, StatusId INT, Remarks NVARCHAR(500), ActionBy INT, ActionAt DATETIME2, CreatedAt DATETIME2, UpdatedAt DATETIME2);
CREATE TABLE dbo.AssignmentAuditLog (AuditId INT IDENTITY, AssignmentId INT, ComplaintId INT, [Action] NVARCHAR(50), OldTechnicianId INT, NewTechnicianId INT, NewRole NVARCHAR(20), ChangedBy INT, Remarks NVARCHAR(500), ChangedAt DATETIME2, CreatedAt DATETIME2);
INSERT INTO dbo.Users VALUES (1, N'Nisha Office', NULL), (2, N'Sijo Kochi', NULL), (3, N'Jibin Thevara', NULL);
INSERT INTO dbo.Technicians VALUES (1, 2), (2, 3);
INSERT INTO dbo.Customers VALUES (1, N'Rahul Nair', NULL, NULL), (2, N'Anu Thomas', NULL, NULL);
INSERT INTO dbo.ComplaintStatuses VALUES (1, N'New', '#1'), (2, N'InProgress', '#2'), (3, N'WorkCompleted', '#3'), (4, N'Closed', '#4'), (6, N'OnHold', '#6'), (10, N'Cancelled', '#10');
INSERT INTO dbo.Complaints (ComplaintId, CustomerId, Subject, StatusId, CreatedAt) SELECT v, 1, N'Outdoor unit noise', 2, '2026-12-01 09:00' FROM (VALUES (1), (2), (3), (4), (5)) x(v);
INSERT INTO dbo.TechnicianAssignments VALUES (1, 1, 1, N'Primary', N'Completed', NULL, NULL), (2, 3, 2, N'Primary', N'Removed', NULL, NULL), (3, 5, 1, N'Primary', N'Assigned', '2026-12-01 09:05', NULL);
-- complaint 1. IST: ActionAt or CreatedAt typed by the procedure; UTC: written by the server
INSERT INTO dbo.ComplaintTimeline (ComplaintId, StatusId, Remarks, ActionBy, ActionAt, CreatedAt, UpdatedAt) VALUES
 (1, 1, N'secret registered',  1, '2026-12-01 09:00', '2026-12-01 09:00', '2026-12-01 09:00'),
 (1, 1, N'secret note 1',      1, '2026-12-01 04:00', '2026-12-01 09:30', NULL),
 (1, 2, N'secret note 2',      1, '2026-12-01 05:00', '2026-12-01 10:30', NULL),
 (1, 6, N'secret on leave',    1, '2026-12-01 06:00', '2026-12-01 06:00', NULL),
 (1, 6, N'secret note 3',      1, '2026-12-01 06:10', '2026-12-01 11:40', NULL),
 (1, 3, N'secret all done',    1, '2026-12-01 08:01', '2026-12-01 13:31', NULL),
 (1, 4, N'secret closed',      1, '2026-12-01 15:00', '2026-12-01 09:30', NULL),
 (1, 2, N'secret reopened',    1, '2026-12-01 16:00', '2026-12-01 16:00', '2026-12-01 16:00'),
 (3, 10, N'secret duplicate',  1, '2026-12-01 12:00', '2026-12-01 12:00', '2026-12-01 12:00'),
 (4, 2, N'secret by phone',    1, '2026-12-01 12:00', '2026-12-01 12:00', '2026-12-01 12:00'),
 (5, 2, N'secret note',        1, '2026-12-01 06:00', '2026-12-01 11:30', NULL);
INSERT INTO dbo.AssignmentAuditLog (AssignmentId, ComplaintId, [Action], OldTechnicianId, NewTechnicianId, NewRole, ChangedBy, Remarks, ChangedAt, CreatedAt) VALUES
 (1, 1, N'Created', NULL, 2, N'Primary', 1, N'secret', '2026-12-01 04:30', '2026-12-01 04:30'),
 (1, 1, N'Reassigned', 2, 1, N'Primary', 1, N'secret', '2026-12-01 10:15', '2026-12-01 04:45'),
 (1, 1, N'Reassigned', 1, 1, N'Support', 1, N'secret', '2026-12-01 10:16', '2026-12-01 04:46'),
 (1, 1, N'Updated', NULL, NULL, NULL, 1, N'secret', '2026-12-01 10:17', '2026-12-01 04:47'),
 (1, NULL, N'InProgress', NULL, 1, N'Primary', 2, N'secret', '2026-12-01 07:00', '2026-12-01 07:00'),
 (NULL, 1, N'CustomerReply', NULL, NULL, NULL, 9, N'Please come after 4 PM', '2026-12-01 07:15', '2026-12-01 07:15'),
 (1, 1, N'Completed', NULL, 1, N'Primary', 2, N'secret', '2026-12-01 08:00', '2026-12-01 08:00'),
 (2, 3, N'Removed', 2, NULL, NULL, 1, N'secret', '2026-12-01 06:30', '2026-12-01 06:30');";

        private static async Task<List<string>> Lines(string cs, int complaint, int customer)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new SqlCommand($"EXEC dbo.sp_Customer_GetComplaintDetail {complaint}, {customer};", c);
            await using var r = await cmd.ExecuteReaderAsync();
            var lines = new List<string>();
            var all = "";
            for (var set = 0; ; set++)
            {
                while (await r.ReadAsync())
                {
                    all += string.Join("|", Enumerable.Range(0, r.FieldCount).Select(i => r.GetValue(i)));
                    if (set == 2) lines.Add($"{(DateTime)r["ActionAt"]:HH:mm} {r["StatusName"]}{(r["TechnicianName"] is string t ? " / " + t : "")}{(r["Remarks"] is string m ? " / " + m : "")}");
                }
                if (!await r.NextResultAsync()) break;
            }
            Assert.DoesNotContain("secret", all);
            Assert.DoesNotContain("Nisha", all);
            return lines;
        }

        [Fact]
        public async Task The_customer_gets_the_steps_in_order_without_the_words_of_the_staff()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZCT_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await StockCountTests.Exec(master, $"CREATE DATABASE [{db}] COLLATE SQL_Latin1_General_CP1_CI_AS");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await StockCountTests.Exec(cs, Tables);
                await StockCountTests.Exec(cs, Sql());
                await StockCountTests.Exec(cs, Sql());                       // safe to re-run

                Assert.Equal(new[]
                {
                    "16:00 InProgress",                                      // opened again
                    "15:00 Closed",
                    "13:30 Work completed / Sijo Kochi",
                    "12:45 Your message / Please come after 4 PM",
                    "12:30 Work started / Sijo Kochi",
                    "11:30 OnHold",
                    "10:15 Technician changed / Sijo Kochi",
                    "10:00 Technician assigned / Jibin Thevara",
                    "09:00 Complaint registered",
                }, await Lines(cs, 1, 1));
                Assert.Equal(new[] { "09:00 Complaint registered" }, await Lines(cs, 2, 1));
                Assert.Equal(new[] { "12:00 Cancelled", "09:00 Complaint registered" }, await Lines(cs, 3, 1));
                Assert.Equal(new[] { "12:00 InProgress", "09:00 Complaint registered" }, await Lines(cs, 4, 1));   // no technician: the status itself
                Assert.Equal(new[] { "09:00 Complaint registered" }, await Lines(cs, 5, 1));   // a comment on an older assignment is no step
                Assert.Empty(await Lines(cs, 1, 2));                         // another customer
            }
            finally { await StockCountTests.Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
