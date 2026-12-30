using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>The "Internal note" tick of a ticket comment is saved and read back (ProjectDB 125).</summary>
    public class InternalNoteTests
    {
        private const string Script = "125_Internal_Note.sql";

        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Project(string file) => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "ProjectDB", file)).Replace("\r\n", "\n");

        [Fact]
        public void The_script_only_adds_and_finds_its_places_in_the_procedure()
        {
            var sql = Project(Script);
            Assert.All(sql, c => Assert.True(c < 128));
            Assert.DoesNotMatch(new Regex(@"\b(DROP|DELETE|TRUNCATE|UPDATE)\b"), sql);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.Contains(@"Database\ProjectDB\" + Script, File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "EncryptzAPI.csproj")));
            var proc = Project("60_Complaint_Audit.sql");
            foreach (var name in new[] { "read0", "line0", "vals0" })
                Assert.Single(Regex.Matches(proc, Regex.Escape(Regex.Match(sql, $@"@{name} NVARCHAR\(200\) = N'([^']+)'").Groups[1].Value)));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────
        private const string Tables = @"
CREATE TABLE dbo.Complaints (ComplaintId INT, StatusId INT);
CREATE TABLE dbo.ComplaintStatuses (StatusId INT, StatusName NVARCHAR(50));
CREATE TABLE dbo.Roles (RoleId INT, RoleName NVARCHAR(50));
CREATE TABLE dbo.Users (UserId INT, FullName NVARCHAR(150), RoleId INT);
CREATE TABLE dbo.ComplaintTimeline (TimelineId INT IDENTITY, ComplaintId INT, StatusId INT, Remarks NVARCHAR(500), ActionBy INT, ActionAt DATETIME2 DEFAULT GETUTCDATE(), CreatedAt DATETIME2);
CREATE TABLE dbo.Technicians (TechnicianId INT, UserId INT);
CREATE TABLE dbo.TechnicianAssignments (AssignmentId INT, ComplaintId INT, TechnicianId INT, AssignedBy INT, AssignedAt DATETIME2, CompletedAt DATETIME2, Status NVARCHAR(30),
    Notes NVARCHAR(500), WorkDone NVARCHAR(500), CompletionRemarks NVARCHAR(500));
INSERT INTO dbo.Complaints VALUES (1, 2);
INSERT INTO dbo.ComplaintTimeline (ComplaintId, StatusId, Remarks) VALUES (1, 2, N'older comment');";

        [Fact]
        public async Task The_tick_is_kept_and_an_unknown_procedure_changes_nothing()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZIN_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await StockCountTests.Exec(master, $"CREATE DATABASE [{db}] COLLATE SQL_Latin1_General_CP1_CI_AS");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                Task Exec(string sql) => StockCountTests.Exec(cs, sql);
                await Exec(Tables);
                await Exec("CREATE PROCEDURE dbo.sp_ManageComplaintDetails AS SELECT 1;");
                await Assert.ThrowsAsync<SqlException>(() => Exec(Project(Script)));
                Assert.Null(await StockCountTests.One(cs, "SELECT COL_LENGTH('dbo.ComplaintTimeline', 'IsInternal')"));   // not even the column

                // the comment parts of the real procedure (script 60), without the rest of it
                var all = Project("60_Complaint_Audit.sql");
                string Part(string from, string to)
                {
                    var at = all.IndexOf(from, StringComparison.Ordinal);
                    Assert.True(at >= 0);
                    return all[at..(all.IndexOf(to, at, StringComparison.Ordinal) + to.Length)];
                }
                await Exec(@"/* the PROCEDURE of comments */
CREATE OR ALTER PROCEDURE [dbo].[sp_ManageComplaintDetails] @OperationType NVARCHAR(50), @ComplaintId INT = NULL, @CommentId INT = NULL,
    @CommentText NVARCHAR(MAX) = NULL, @IsInternal BIT = 0, @UserId INT = NULL AS
BEGIN
    IF @OperationType = 'READ' BEGIN " + Part("SELECT CommentId, Comment, PostedByRole", "ORDER BY PostedAt DESC;") + " END\n"
                    + Part("ELSE IF @OperationType = 'ADD_COMMENT'", "CAST(NULL AS INT) AS RequestId;\n        END") + "\nEND");
                await Exec(Project(Script));
                await Exec(Project(Script));                                               // safe to re-run

                await Exec("EXEC dbo.sp_ManageComplaintDetails @OperationType = 'ADD_COMMENT', @ComplaintId = 1, @CommentText = N'call before 10', @UserId = 1, @IsInternal = 1;");
                await Exec("EXEC dbo.sp_ManageComplaintDetails @OperationType = 'ADD_COMMENT', @ComplaintId = 1, @CommentText = N'part ordered', @UserId = 1, @IsInternal = 0;");
                await Exec("EXEC dbo.sp_ManageComplaintDetails @OperationType = 'ADD_COMMENT', @ComplaintId = 1, @CommentText = N'no tick sent', @UserId = 1, @IsInternal = NULL;");
                Assert.Equal("older comment 0|call before 10 1|part ordered 0|no tick sent 0", await StockCountTests.One(cs,
                    "SELECT STRING_AGG(CONCAT(Remarks, N' ', IsInternal), N'|') WITHIN GROUP (ORDER BY TimelineId) FROM dbo.ComplaintTimeline"));

                await Exec("CREATE TABLE #r (Id INT, Comment NVARCHAR(500), R NVARCHAR(50), P NVARCHAR(50), At DATETIME2, IsInternal BIT, S NVARCHAR(50));"
                    + "INSERT INTO #r EXEC dbo.sp_ManageComplaintDetails @OperationType = 'READ', @ComplaintId = 1; SELECT * INTO dbo.Shown FROM #r;");
                Assert.Equal("older comment 0|call before 10 1|part ordered 0|no tick sent 0", await StockCountTests.One(cs,
                    "SELECT STRING_AGG(CONCAT(Comment, N' ', IsInternal), N'|') WITHIN GROUP (ORDER BY Id) FROM dbo.Shown"));

                var def = (string)(await StockCountTests.One(cs, "SELECT OBJECT_DEFINITION(OBJECT_ID('dbo.sp_ManageComplaintDetails'))"))!;
                Assert.Contains("ct.IsInternal AS IsInternal,", def);
                Assert.DoesNotContain("CAST(0 AS BIT) AS IsInternal,", def);
                Assert.Equal(1, Regex.Matches(def, @"CreatedAt, IsInternal\)").Count);          // the other history lines are as before
            }
            finally { await StockCountTests.Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
