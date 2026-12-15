using System.Text.RegularExpressions;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Cancel a ticket with a reason; a yes when work started; a despatch ticket refused (61_Cancel_Ticket.sql).</summary>
    public class CancelTicketTests
    {
        private const string File61 = "61_Cancel_Ticket.sql";

        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script() => Source("EncryptzAPI", "Database", "ProjectDB", File61);

        private static string Procedure()
        {
            var sql = Script();
            var start = sql.IndexOf("CREATE OR ALTER PROCEDURE dbo.sp_Complaint_Cancel\n", StringComparison.Ordinal);
            Assert.True(start >= 0, "sp_Complaint_Cancel is not in the script");
            return sql[start..sql.IndexOf("\nGO\n", start, StringComparison.Ordinal)];
        }

        // ── the script ──

        [Fact]
        public void The_script_only_adds_is_re_runnable_and_shipped()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*(USE|DROP|TRUNCATE)\b", sql);
            Assert.DoesNotMatch(@"(?im)^\s*CREATE\s+PROCEDURE\b", sql);
            Assert.DoesNotMatch(@"(?i)ALTER\s+TABLE", sql);
            Assert.Contains("IF NOT EXISTS (SELECT 1 FROM dbo.ComplaintStatuses WHERE StatusName = 'Cancelled')", sql);
            Assert.Equal(61, DbScriptRules.NumberOf(TenantScript.ParseFollowUp(File61, sql).Key));
            Assert.Contains(@"Database\ProjectDB\" + File61, Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }

        [Fact]
        public void The_procedure_refuses_finished_and_despatch_tickets_and_needs_a_reason_and_a_yes()
        {
            var body = Procedure();
            Assert.Contains("@StatusName IN ('WorkCompleted', 'Closed', 'Cancelled')", body);
            Assert.Contains("WHERE d.InstallationComplaintId = @ComplaintId AND d.[Status] <> 'Cancelled'", body);
            Assert.Contains("'Please give a reason for cancelling.'", body);
            Assert.Contains("@Started = 1 AND ISNULL(@ConfirmWorkStarted, 0) = 0", body);
            // the history stays: nothing is deleted, the reason goes on the timeline
            Assert.DoesNotMatch(@"(?i)\bDELETE\b", body);
            Assert.Contains("INSERT INTO dbo.ComplaintTimeline", body);
            Assert.Contains("INSERT INTO dbo.AssignmentAuditLog", body);
            // a check never changes anything
            Assert.Contains("IF @Message IS NOT NULL OR @CheckOnly = 1\n    BEGIN\n        ROLLBACK TRANSACTION;", body);
        }

        // ── the API ──

        [Fact]
        public void Only_users_with_the_edit_right_of_Tickets_can_check_or_cancel()
        {
            var api = Source("EncryptzAPI", "Controllers", "ComplaintController.cs");
            Assert.Matches(@"\[MenuRight\(""/complaints/list"", MenuRightKind\.Edit\)\]\s*\[HttpGet\(""\{id\}/cancel-check""\)\]", api);
            Assert.Matches(@"\[MenuRight\(""/complaints/list"", MenuRightKind\.Edit\)\]\s*\[HttpPost\(""\{id\}/cancel""\)\]", api);
            var svc = Source("EncryptzBL", "Infrastructure", "Complients", "Modules", "ComplaintService.cs");
            Assert.Contains("GetDataTableAsync(\"sp_Complaint_Cancel\"", svc);
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_a_ticket_is_cancelled_with_its_history_kept()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZCT_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
            async Task Exec(string connection, string sql)
            {
                await using var c = new SqlConnection(connection);
                await c.OpenAsync();
                foreach (var batch in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline).Where(b => b.Trim().Length > 0))
                {
                    await using var cmd = new SqlCommand(batch, c);
                    await cmd.ExecuteNonQueryAsync();
                }
            }
            async Task<Dictionary<string, object>> Cancel(int id, string? reason, bool yes = false, bool checkOnly = false)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand("dbo.sp_Complaint_Cancel", c) { CommandType = System.Data.CommandType.StoredProcedure };
                cmd.Parameters.AddWithValue("@ComplaintId", id);
                cmd.Parameters.AddWithValue("@Reason", (object?)reason ?? DBNull.Value);
                cmd.Parameters.AddWithValue("@ActionBy", 5);
                cmd.Parameters.AddWithValue("@ConfirmWorkStarted", yes);
                cmd.Parameters.AddWithValue("@CheckOnly", checkOnly);
                await using var r = await cmd.ExecuteReaderAsync();
                Assert.True(await r.ReadAsync());
                return Enumerable.Range(0, r.FieldCount).ToDictionary(r.GetName, r.GetValue);
            }
            async Task<object?> Scalar(string sql)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand(sql, c);
                return await cmd.ExecuteScalarAsync();
            }

            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                // only what the procedure reads
                await Exec(cs, @"
CREATE TABLE dbo.ComplaintStatuses (StatusId INT IDENTITY PRIMARY KEY, StatusName NVARCHAR(50), StatusColor NVARCHAR(7), SortOrder INT, CompanyId INT, ProjectId INT, LocationId INT);
CREATE TABLE dbo.Customers (CustomerId INT PRIMARY KEY, CustomerName NVARCHAR(200));
CREATE TABLE dbo.Complaints (ComplaintId INT PRIMARY KEY, ComplaintNumber NVARCHAR(50), ComplaintNo NVARCHAR(50), Subject NVARCHAR(500), CustomerId INT, StatusId INT, IsActive BIT, UpdatedAt DATETIME2);
CREATE TABLE dbo.ComplaintTimeline (TimelineId INT IDENTITY PRIMARY KEY, ComplaintId INT, StatusId INT, Remarks NVARCHAR(500), ActionBy INT, ActionAt DATETIME2, CreatedAt DATETIME2, UpdatedAt DATETIME2);
CREATE TABLE dbo.Despatches (DespatchId INT PRIMARY KEY, DespatchNo NVARCHAR(50), InstallationComplaintId INT, [Status] NVARCHAR(20));
CREATE TABLE dbo.AssignmentAuditLog (LogId INT IDENTITY PRIMARY KEY, AssignmentId INT, ComplaintId INT, [Action] NVARCHAR(20), OldTechnicianId INT, OldRole NVARCHAR(20), ChangedBy INT, Remarks NVARCHAR(500));
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200));
CREATE TABLE dbo.Technicians (TechnicianId INT PRIMARY KEY, UserId INT);
CREATE TABLE dbo.TechnicianProfiles (UserId INT PRIMARY KEY, AvailabilityStatus INT);
CREATE TABLE dbo.TechnicianAssignments (AssignmentId INT IDENTITY PRIMARY KEY, ComplaintId INT, TechnicianId INT, AssignmentRole NVARCHAR(20), [Status] NVARCHAR(20), UpdatedAt DATETIME2);
CREATE TABLE dbo.TechnicianSiteArrivals (Id INT IDENTITY PRIMARY KEY, ComplaintId INT);
CREATE TABLE dbo.ServiceImages (Id INT IDENTITY PRIMARY KEY, ComplaintId INT);
CREATE TABLE dbo.SparePartRequests (Id INT IDENTITY PRIMARY KEY, ComplaintId INT);
CREATE TABLE dbo.RepairPartRequests (Id INT IDENTITY PRIMARY KEY, ComplaintId INT);
CREATE TABLE dbo.ComplaintPayments (Id INT IDENTITY PRIMARY KEY, ComplaintId INT);
CREATE TABLE dbo.Schedules (ScheduleId INT IDENTITY PRIMARY KEY, ComplaintId INT, IsActive BIT, ModifiedBy INT, ModifiedDate DATETIME2);
GO
INSERT INTO dbo.ComplaintStatuses (StatusName, SortOrder, CompanyId, ProjectId, LocationId) VALUES ('New', 1, 0, 0, 0), ('InProgress', 2, 0, 0, 0), ('Closed', 4, 0, 0, 0);
INSERT INTO dbo.Customers VALUES (1, N'Anitha Varghese');
INSERT INTO dbo.Complaints VALUES
  (1, 'CMP-0001', NULL, N'AC not cooling', 1, 1, 1, NULL),
  (2, 'CMP-0002', NULL, N'Water leaking', 1, 2, 1, NULL),
  (3, 'CMP-0003', NULL, N'New installation', 1, 1, 1, NULL),
  (4, 'CMP-0004', NULL, N'Remote', 1, 3, 1, NULL);
INSERT INTO dbo.Despatches VALUES (9, 'DSP-0009', 3, 'Despatched');
INSERT INTO dbo.Users VALUES (20, N'Joseph Mathew');
INSERT INTO dbo.Technicians VALUES (7, 20);
INSERT INTO dbo.TechnicianProfiles VALUES (20, 2);
INSERT INTO dbo.TechnicianAssignments (ComplaintId, TechnicianId, AssignmentRole, [Status]) VALUES (1, 7, 'Lead', 'Assigned'), (2, 7, 'Lead', 'InProgress');
INSERT INTO dbo.TechnicianSiteArrivals (ComplaintId) VALUES (2);
INSERT INTO dbo.ServiceImages (ComplaintId) VALUES (2), (2);
INSERT INTO dbo.Schedules (ComplaintId, IsActive) VALUES (1, 1);");
                await Exec(cs, Script());
                await Exec(cs, Script());   // safe to re-run
                Assert.Equal(1, await Scalar("SELECT COUNT(*) FROM dbo.ComplaintStatuses WHERE StatusName = 'Cancelled'"));

                // refused: no reason, a closed ticket, a despatch ticket
                Assert.Contains("reason", (string)(await Cancel(1, "  "))["Message"]);
                Assert.Contains("closed", (string)(await Cancel(4, "Duplicate"))["Message"]);
                var despatch = await Cancel(3, "Duplicate");
                Assert.False((bool)despatch["Success"]);
                Assert.Equal("DSP-0009", despatch["DespatchNo"]);

                // work started: the check lists it, the cancel needs the yes
                var check = await Cancel(2, null, checkOnly: true);
                Assert.True((bool)check["Success"]);
                Assert.True((bool)check["WorkStarted"]);
                Assert.Equal("Joseph Mathew (In Progress)", check["Technicians"]);
                Assert.Equal(1, check["Visits"]);
                Assert.Equal(2, check["Photos"]);
                Assert.False((bool)(await Cancel(2, "Customer replaced the unit"))["Success"]);
                Assert.Equal("InProgress", await Scalar("SELECT cs.StatusName FROM dbo.Complaints c JOIN dbo.ComplaintStatuses cs ON cs.StatusId = c.StatusId WHERE c.ComplaintId = 2"));
                Assert.True((bool)(await Cancel(2, "Customer replaced the unit", yes: true))["Success"]);
                Assert.Equal("Cancelled: Customer replaced the unit (work had started)", await Scalar("SELECT TOP 1 Remarks FROM dbo.ComplaintTimeline WHERE ComplaintId = 2 ORDER BY TimelineId DESC"));
                Assert.Equal(2, await Scalar("SELECT COUNT(*) FROM dbo.ServiceImages WHERE ComplaintId = 2"));   // history kept

                // a new ticket: cancelled, the technician comes off and is free again, the schedule is off
                var done = await Cancel(1, "Duplicate ticket");
                Assert.True((bool)done["Success"]);
                Assert.Equal("Cancelled", await Scalar("SELECT cs.StatusName FROM dbo.Complaints c JOIN dbo.ComplaintStatuses cs ON cs.StatusId = c.StatusId WHERE c.ComplaintId = 1"));
                Assert.Equal("Removed", await Scalar("SELECT [Status] FROM dbo.TechnicianAssignments WHERE ComplaintId = 1"));
                Assert.Equal(2, await Scalar("SELECT COUNT(*) FROM dbo.AssignmentAuditLog"));
                Assert.Equal(1, await Scalar("SELECT AvailabilityStatus FROM dbo.TechnicianProfiles WHERE UserId = 20"));
                Assert.Equal(false, await Scalar("SELECT IsActive FROM dbo.Schedules WHERE ComplaintId = 1"));
                Assert.Equal(5, await Scalar("SELECT ActionBy FROM dbo.ComplaintTimeline WHERE ComplaintId = 1"));
                // twice: refused
                Assert.False((bool)(await Cancel(1, "Again"))["Success"]);
            }
            finally
            {
                SqlConnection.ClearAllPools();
                await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}]");
            }
        }
    }
}
