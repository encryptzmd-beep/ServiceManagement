using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>The history of a complaint says "Status → Completed", not "Status ? Completed" (ProjectDB 123).</summary>
    public class ComplaintStatusTextTests
    {
        private const string Script = "123_Complaint_Status_Text.sql";

        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Project(string file) => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "ProjectDB", file)).Replace("\r\n", "\n");

        [Fact]
        public void The_script_only_changes_one_text_and_the_lines_of_the_system()
        {
            var sql = Project(Script);
            Assert.All(sql, c => Assert.True(c < 128));                                 // the same result however the file is read
            Assert.DoesNotMatch(new Regex(@"\b(DROP|DELETE|TRUNCATE)\b", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.Contains("[Action] IN (N'StatusChanged', N'Completed')", sql);
            Assert.Contains(@"Database\ProjectDB\" + Script, File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "EncryptzAPI.csproj")));
            Assert.Single(Regex.Matches(Project("60_Complaint_Audit.sql"), @"CONCAT\('Status . ', @Status\)"));   // what the script looks for
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────
        private static string Procedure(string sign) => $@"
/* CREATE the PROCEDURE again: a comment above it */
CREATE OR ALTER PROCEDURE dbo.sp_ManageComplaintDetails @Status NVARCHAR(50) AS
BEGIN
    INSERT INTO AssignmentAuditLog (Action, Remarks)
    VALUES (CASE WHEN @Status = 'Completed' THEN 'Completed' ELSE 'StatusChanged' END,
                     CONCAT('Status {sign} ', @Status));
END";

        [Theory]
        [InlineData("→")]
        [InlineData("â†’")]        // a procedure stored from a script read with the wrong code page
        public async Task New_and_old_lines_get_the_arrow_and_other_remarks_stay(string sign)
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZCS_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await StockCountTests.Exec(master, $"CREATE DATABASE [{db}] COLLATE SQL_Latin1_General_CP1_CI_AS");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                Task Exec(string sql) => StockCountTests.Exec(cs, sql);
                async Task<string> All() => (string)(await StockCountTests.One(cs, "SELECT STRING_AGG(ISNULL(Remarks, N'-'), N'|') WITHIN GROUP (ORDER BY AuditId) FROM dbo.AssignmentAuditLog"))!;
                await Exec("CREATE TABLE dbo.AssignmentAuditLog (AuditId INT IDENTITY, [Action] NVARCHAR(50), Remarks NVARCHAR(500));");
                await Exec("CREATE PROCEDURE dbo.sp_ManageComplaintDetails @Status NVARCHAR(50) AS SELECT 1;");
                await Exec("INSERT INTO dbo.AssignmentAuditLog VALUES (N'Completed', N'Status ? Completed');");
                await Assert.ThrowsAsync<SqlException>(() => Exec(Project(Script)));       // not as expected: nothing is changed
                Assert.Equal("Status ? Completed", await All());

                await Exec(Procedure(sign));
                await Exec("EXEC dbo.sp_ManageComplaintDetails N'InProgress';");
                await Exec(@"INSERT INTO dbo.AssignmentAuditLog VALUES (N'StatusChanged', N'Status â†’ InProgress'), (N'Reassigned', N'Status ? asked by the customer'),
                             (N'Completed', N'Is the Status ? Completed'), (N'Completed', N'Gas filled'), (N'StatusChanged', NULL);");
                await Exec(Project(Script));
                const string expected = "Status → Completed|Status → InProgress|Status → InProgress|Status ? asked by the customer|Is the Status ? Completed|Gas filled|-";
                Assert.Equal(expected, await All());
                await Exec("EXEC dbo.sp_ManageComplaintDetails N'Completed';");
                Assert.Equal(expected + "|Status → Completed", await All());

                await Exec(Project(Script));                                               // safe to re-run
                Assert.Equal(expected + "|Status → Completed", await All());
            }
            finally { await StockCountTests.Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
