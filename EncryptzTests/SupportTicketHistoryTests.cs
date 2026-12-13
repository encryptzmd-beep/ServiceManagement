using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzBL.Common.Platform;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Support ticket history and hand-over (MainDB 76).</summary>
    [Collection("DevDb")]
    public class SupportTicketHistoryTests
    {
        private const string Conn = @"Server=(localdb)\MSSQLLocalDB;Database=EZDEV_MainDB;Integrated Security=true;TrustServerCertificate=true";

        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script(string name) => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", name));
        private static string S76() => Script("76_Support_Ticket_History.sql");
        private static string Proc(string script, string name)
            => Regex.Match(script, $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        [Fact]
        public void The_script_only_adds_and_runs_again_safely()
        {
            var s = S76();
            Assert.Contains("IF OBJECT_ID('dbo.SupportTicketEvents') IS NULL", s);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE)\b", s);
            Assert.DoesNotMatch(@"(?i)\bDELETE\s+FROM\b", s);
            // the backfill copies an audit row once
            Assert.Contains("NOT EXISTS (SELECT 1 FROM dbo.SupportTicketEvents e WHERE e.AuditId = l.AuditId)", s);
            // OUTPUT INTO cannot target a table with foreign keys
            Assert.DoesNotMatch(@"INTO\s+dbo\.SupportTicketEvents\s*\(TicketId, Kind[^)]*\)\s*\n\s*WHERE", s);
        }

        [Theory]
        [InlineData("sp_SupportTicket_Update")]
        [InlineData("sp_SupportTicket_PlatformReply")]
        [InlineData("sp_SupportTicket_CustomerReply")]
        [InlineData("sp_SupportTicket_CustomerClose")]
        [InlineData("sp_SupportTickets_AutoClose")]
        public void The_changed_procedures_keep_what_they_did_and_write_an_event(string name)
        {
            var before = Proc(Script("54_Support_Tickets.sql"), name);
            var after = Proc(S76(), name);
            Assert.False(string.IsNullOrWhiteSpace(before));
            Assert.Contains("SupportTicketEvents", after);
            // the customer's bell, the audit and the messages stay as they were
            foreach (var kept in new[] { "dbo.Notifications", "sp_PlatformAudit_Write", "INSERT INTO dbo.SupportTicketMessages", "fn_SupportTicket_Visible" })
                Assert.Equal(before.Contains(kept), after.Contains(kept));
            foreach (Match m in Regex.Matches(before, @"N'[^']{12,}'"))
                Assert.Contains(m.Value, after);
        }

        [Fact]
        public void Assigning_is_for_the_support_team_and_is_audited()
        {
            var p = Proc(S76(), "sp_SupportTicket_Assign");
            Assert.Contains("PermissionKey = N'support.tickets'", p);
            Assert.Contains("u.IsActive = 1", p);
            Assert.Contains("support.assign", p);
            Assert.Contains("IsInternal", p);

            var action = typeof(PlatformSupportController).GetMethod(nameof(PlatformSupportController.Assign))!;
            Assert.NotNull(action.GetCustomAttributes(typeof(HttpPostAttribute), false).SingleOrDefault());
            Assert.True(SupportRules.MaxAssignNote <= 500);
        }

        private static bool Db() => Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") == "1";

        [Fact]
        public async Task A_hand_over_and_a_priority_change_show_in_the_history_on_the_dev_database()
        {
            if (!Db()) return;
            await using var c = new SqlConnection(Conn);
            await c.OpenAsync();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();

            async Task<object?> Scalar(string sql)
            {
                await using var cmd = new SqlCommand(sql, c, tx);
                return await cmd.ExecuteScalarAsync();
            }
            async Task<List<Dictionary<string, object?>>> Rows(string sql)
            {
                await using var cmd = new SqlCommand(sql, c, tx);
                await using var rd = await cmd.ExecuteReaderAsync();
                var list = new List<Dictionary<string, object?>>();
                while (await rd.ReadAsync())
                    list.Add(Enumerable.Range(0, rd.FieldCount).ToDictionary(rd.GetName, i => rd.IsDBNull(i) ? null : rd.GetValue(i)));
                return list;
            }

            var ticket = await Scalar("SELECT TOP 1 TicketId FROM dbo.SupportTickets WHERE Status IN (N'Open', N'WaitingOnCustomer') ORDER BY TicketId");
            if (ticket is not int t) return;
            var admin = (int)(await Scalar("SELECT TOP 1 PlatformUserId FROM dbo.PlatformUsers WHERE IsAdmin = 1 AND IsActive = 1 ORDER BY PlatformUserId"))!;
            await Scalar($"UPDATE dbo.SupportTickets SET AssignedTo = NULL, Priority = N'Normal' WHERE TicketId = {t}");
            var agent = Convert.ToInt32(await Scalar(
                "INSERT dbo.PlatformUsers (FullName, Email, PasswordHash, IsAdmin, IsActive) VALUES (N'Sneha Nair', N'sneha.nair.zz76@example.invalid', N'x', 0, 1); SELECT SCOPE_IDENTITY();"));
            await Scalar($"INSERT dbo.PlatformUserPermissions (PlatformUserId, PermissionKey) VALUES ({agent}, N'support.tickets')");

            var r = await Rows($"EXEC dbo.sp_SupportTicket_Assign @TicketId = {t}, @AssignedTo = {agent}, @Note = N'Printing issue (test zz76), you handled the last one.', @PlatformUserId = {admin}");
            Assert.Equal(1, r[0]["Success"]);
            r = await Rows($"EXEC dbo.sp_SupportTicket_Assign @TicketId = {t}, @AssignedTo = {agent}, @PlatformUserId = {admin}");
            Assert.Equal(0, r[0]["Success"]);
            Assert.Equal(true, await Scalar($"SELECT PlatformUnread FROM dbo.SupportTickets WHERE TicketId = {t}"));

            var status = (string)(await Scalar($"SELECT Status FROM dbo.SupportTickets WHERE TicketId = {t}"))!;
            r = await Rows($"EXEC dbo.sp_SupportTicket_Update @TicketId = {t}, @Status = N'{status}', @Priority = N'Urgent', @AssignedTo = {agent}, @PlatformUserId = {admin}");
            Assert.Equal(1, r[0]["Success"]);

            var history = await Rows($"EXEC dbo.sp_SupportTicket_History {t}");
            Assert.Equal("Raised", history[^1]["Kind"]);
            // newest first: the ticket may already have a history
            var assigned = history.First(h => (string)h["Kind"]! == "Assigned" && (string?)h["ToName"] == "Sneha Nair");
            Assert.Equal("Sneha Nair", assigned["ToName"]);
            Assert.Equal("Printing issue (test zz76), you handled the last one.", assigned["Note"]);
            var priority = history.First(h => (string)h["Kind"]! == "Priority");
            Assert.Equal(("Normal", "Urgent"), ((string)priority["FromValue"]!, (string)priority["ToValue"]!));
            // the hand-over note is kept as an internal note but shown once in the history
            Assert.Equal(1, await Scalar($"SELECT COUNT(*) FROM dbo.SupportTicketMessages WHERE TicketId = {t} AND IsInternal = 1 AND Body = N'Printing issue (test zz76), you handled the last one.'"));
            Assert.DoesNotContain(history, h => (string)h["Kind"]! == "Note" && (DateTime)h["At"]! == (DateTime)assigned["At"]!);

            var people = await Rows("EXEC dbo.sp_SupportTicket_Assignees");
            var sneha = people.Single(p => (int)p["PlatformUserId"]! == agent);
            Assert.Equal("Support", sneha["Role"]);
            Assert.Equal(1, sneha["OpenTickets"]);

            r = await Rows($"EXEC dbo.sp_SupportTicket_Assign @TicketId = {t}, @AssignedTo = NULL, @PlatformUserId = {admin}");
            Assert.Equal("Back in the queue.", r[0]["Message"]);

            await tx.RollbackAsync();
        }
    }
}
