using System.Text.RegularExpressions;
using EncryptzBL.Common.Platform;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Call backs and tickets written down for a client (MainDB 78).</summary>
    [Collection("DevDb")]
    public class SupportCallbackTests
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
        private static string S78() => Script("78_Support_Callback_And_Client_Tickets.sql");
        private static string Proc(string script, string name)
            => Regex.Match(script, $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        // ── The script ──

        [Fact]
        public void The_script_only_adds_and_runs_again_safely()
        {
            var s = S78();
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|CONSTRAINT)\b", s);
            Assert.DoesNotMatch(@"(?i)\bDELETE\s+FROM\s+dbo\.", s);
            foreach (var col in new[] { "Kind", "Channel", "CreatedByPlatformUserId", "CallbackPhone", "CallbackWhen", "CalledAt", "CalledBy" })
                Assert.Contains($"IF COL_LENGTH('dbo.SupportTickets', '{col}') IS NULL", s);
            // existing tickets stay requests
            Assert.Contains("Kind NVARCHAR(10) NOT NULL CONSTRAINT DF_SupportTickets_Kind DEFAULT (N'Request')", s);
            Assert.DoesNotMatch(@"N'[^']*[^\x00-\x7F][^']*'", s);
        }

        [Fact]
        public void The_Help_list_gets_the_last_message_the_client_can_see()
        {
            var p = Proc(S78(), "sp_SupportTickets_Mine");
            foreach (var col in new[] { "AS LastBody", "AS LastAuthorKind", "AS LastAuthorName", "AS LastIsMine" })
                Assert.Contains(col, p);
            // never an internal note, only the newest message, cut short
            Assert.Contains("x.IsInternal = 0", p);
            Assert.Contains("ORDER BY x.MessageId DESC", p);
            Assert.Contains("LEFT(lm.Body, 160)", p);
            // the company and member filter stays
            Assert.Contains("WHERE t.CompanyId = @CompanyId AND (@IsAdmin = 1 OR t.RaisedBy = @UserId)", p);
        }

        [Theory]
        [InlineData("54_Support_Tickets.sql", "sp_SupportTickets_Mine")]
        [InlineData("54_Support_Tickets.sql", "sp_SupportTicket_GetForCompany")]
        [InlineData("54_Support_Tickets.sql", "sp_SupportTickets_Queue")]
        [InlineData("54_Support_Tickets.sql", "sp_SupportTicket_GetForPlatform")]
        [InlineData("76_Support_Ticket_History.sql", "sp_SupportTicket_History")]
        [InlineData("77_Support_Notifications.sql", "sp_PlatformNotify_Support")]
        [InlineData("77_Support_Notifications.sql", "sp_SupportTicket_MailFacts")]
        public void The_changed_procedures_keep_what_they_returned(string earlier, string name)
        {
            var before = Proc(Script(earlier), name);
            var after = Proc(S78(), name);
            Assert.False(string.IsNullOrWhiteSpace(before));
            Assert.False(string.IsNullOrWhiteSpace(after));
            // every column and text of the earlier version is still there
            foreach (Match m in Regex.Matches(before, @"\bAS\s+(\w+)\b|N'[^']{8,}'"))
                Assert.Contains(m.Value, after);
            // the company sees only its own tickets, as before
            if (before.Contains("fn_SupportTicket_Visible")) Assert.Contains("fn_SupportTicket_Visible", after);
            if (before.Contains("@IsAdmin = 1 OR t.RaisedBy = @UserId")) Assert.Contains("@IsAdmin = 1 OR t.RaisedBy = @UserId", after);
        }

        [Fact]
        public void A_ticket_for_a_client_needs_an_active_member_and_one_of_its_products()
        {
            var p = Proc(S78(), "sp_SupportTicket_CreateForClient");
            Assert.Contains("cu.CompanyId = @CompanyId AND cu.UserId = @UserId AND cu.IsActive = 1 AND u.IsActive = 1", p);
            Assert.Contains("EXEC dbo.sp_SupportTicket_ProductsFor @CompanyId = @CompanyId", p);
            Assert.Contains("N'Pick the product the problem is in.'", p);
            Assert.Contains("N'support.create'", p);
            // the client is told in their bell
            Assert.Contains("INSERT INTO dbo.Notifications", p);
        }

        [Fact]
        public void A_call_back_is_one_at_a_time_and_counts_towards_the_daily_limit()
        {
            var p = Proc(S78(), "sp_SupportTicket_RequestCallback");
            Assert.Contains("Kind = N'Callback' AND CalledAt IS NULL", p);
            Assert.Contains(">= 20", p);
            Assert.Contains("cu.CompanyId = @CompanyId AND cu.UserId = @UserId AND cu.IsActive = 1", p);
        }

        // ── The phone number ──

        [Theory]
        [InlineData("+91 98470 12345", "+91 98470 12345")]
        [InlineData(" 9847012345 ", "9847012345")]
        [InlineData("+91 (98470)-12345", "+91 98470 12345")]
        [InlineData("0484 2345678", "0484 2345678")]
        public void A_phone_number_is_tidied(string typed, string expected) => Assert.Equal(expected, SupportRules.Phone(typed));

        [Theory]
        [InlineData(null)]
        [InlineData("")]
        [InlineData("12345")]
        [InlineData("call me")]
        [InlineData("98470+12345")]
        [InlineData("+91 98470 12345 98470 12345")]
        public void A_wrong_phone_number_is_refused(string? typed) => Assert.Null(SupportRules.Phone(typed));

        // ── The e-mails ──

        private static SupportMailFacts Facts(string kind = "Request", string? createdBy = null) => new()
        {
            TicketId = 11, TicketNo = "SUP-000011", Subject = "GST rate on spare parts", Status = "Open", Priority = "Normal",
            CompanyName = "Arjun Electricals", CompanyCode = "DEMOOV2", ModuleName = "Sales",
            RaisedByName = "Vishnu Prasad", RaisedByEmail = "vishnu.prasad@example.invalid",
            MessageBody = "Please call me back.", SupportMailbox = "support.desk@example.invalid", SupportEmails = "true",
            PublicUrl = "https://erp.example.invalid", Kind = kind, CallbackPhone = "+91 90000 00021", CallbackWhen = "Afternoon",
            CreatedByName = createdBy, Channel = createdBy == null ? null : "Phone",
        };

        [Fact]
        public void A_call_back_tells_the_mailbox_whom_to_call_and_the_client_when()
        {
            var mails = SupportMails.For(SupportMailKind.Raised, Facts("Callback"));
            var team = mails.Single(m => m.To == "support.desk@example.invalid");
            Assert.Equal("[SUP-000011] Call back requested: GST rate on spare parts", team.Subject);
            Assert.Contains("+91 90000 00021", team.Html);
            Assert.Contains("in the afternoon", team.Html);
            var client = mails.Single(m => m.To == "vishnu.prasad@example.invalid");
            Assert.Equal("We will call you back (SUP-000011)", client.Subject);
            Assert.Contains(SupportMails.CallbackHours, client.Html);
        }

        [Fact]
        public void A_ticket_written_down_by_the_team_says_who_noted_it()
        {
            var mails = SupportMails.For(SupportMailKind.Raised, Facts(createdBy: "Sneha Nair"));
            Assert.Contains("Sneha Nair wrote down a ticket for the client (by phone)", mails.Single(m => m.To == "support.desk@example.invalid").Html);
            var client = mails.Single(m => m.To == "vishnu.prasad@example.invalid");
            Assert.Equal("We received your request SUP-000011", client.Subject);
            Assert.Contains("Sneha Nair from Encryptz support noted your request", client.Html);
        }

        [Theory]
        [InlineData(null, "as soon as possible")]
        [InlineData("Asap", "as soon as possible")]
        [InlineData("Morning", "in the morning")]
        [InlineData("Evening", "in the evening")]
        public void The_call_time_reads_as_words(string? when, string words) => Assert.Equal(words, SupportMails.When(when));

        // ── On the dev database ──

        private static bool Db() => Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") == "1";

        [Fact]
        public async Task Tickets_for_a_client_and_call_backs_are_checked_on_the_dev_database()
        {
            if (!Db()) return;
            await using var c = new SqlConnection(Conn);
            await c.OpenAsync();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();

            async Task<(int Success, string Message, int TicketId)> Run(string sql)
            {
                await using var cmd = new SqlCommand(sql, c, tx);
                await using var r = await cmd.ExecuteReaderAsync();
                await r.ReadAsync();
                return (Convert.ToInt32(r["Success"]), r["Message"].ToString()!, Convert.ToInt32(r["TicketId"]));
            }
            async Task<object?> Scalar(string sql)
            {
                await using var cmd = new SqlCommand(sql, c, tx);
                return await cmd.ExecuteScalarAsync();
            }

            // a company with an active member and a product
            var row = await Scalar(@"SELECT TOP 1 CONCAT(cu.CompanyId, ':', cu.UserId) FROM dbo.CompanyUsers cu
                JOIN dbo.Users u ON u.UserId = cu.UserId JOIN dbo.Companies co ON co.CompanyId = cu.CompanyId
                WHERE cu.IsActive = 1 AND u.IsActive = 1 AND co.IsActive = 1 AND co.DeletedAt IS NULL ORDER BY cu.CompanyId DESC");
            if (row is not string pair) return;
            var company = int.Parse(pair.Split(':')[0]);
            var user = int.Parse(pair.Split(':')[1]);
            var product = Convert.ToInt32(await Scalar($"CREATE TABLE #p (ModuleId INT, ModuleKey NVARCHAR(50), ModuleName NVARCHAR(150)); INSERT INTO #p EXEC dbo.sp_SupportTicket_ProductsFor {company}; SELECT TOP 1 ModuleId FROM #p; DROP TABLE #p;"));
            var admin = Convert.ToInt32(await Scalar("SELECT TOP 1 PlatformUserId FROM dbo.PlatformUsers WHERE IsActive = 1 AND IsAdmin = 1 ORDER BY PlatformUserId"));

            Assert.Equal(0, (await Run($"EXEC dbo.sp_SupportTicket_CreateForClient @PlatformUserId={admin}, @CompanyId={company}, @UserId={user}, @ModuleId=NULL, @Subject=N'zz78 print', @Body=N'Blank page'")).Success);
            Assert.Equal(0, (await Run($"EXEC dbo.sp_SupportTicket_CreateForClient @PlatformUserId={admin}, @CompanyId={company}, @UserId=-1, @ModuleId={product}, @Subject=N'zz78 print', @Body=N'Blank page'")).Success);

            var made = await Run($"EXEC dbo.sp_SupportTicket_CreateForClient @PlatformUserId={admin}, @CompanyId={company}, @UserId={user}, @ModuleId={product}, @Subject=N'zz78 print', @Body=N'Blank page', @Channel=N'WhatsApp'");
            Assert.Equal(1, made.Success);
            Assert.Equal("WhatsApp|Request|" + admin + "|0",
                await Scalar($"SELECT CONCAT(Channel, '|', Kind, '|', CreatedByPlatformUserId, '|', CAST(PlatformUnread AS INT)) FROM dbo.SupportTickets WHERE TicketId = {made.TicketId}"));
            Assert.Equal(1, Convert.ToInt32(await Scalar($"SELECT COUNT(*) FROM dbo.Notifications WHERE UserId = {user} AND Link = N'/company/support?ticket={made.TicketId}'")));

            // any waiting call back of this person is out of the way for the test
            await Scalar($"UPDATE dbo.SupportTickets SET CalledAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE RaisedBy = {user} AND Kind = N'Callback' AND CalledAt IS NULL");
            var call = await Run($"EXEC dbo.sp_SupportTicket_RequestCallback @CompanyId={company}, @UserId={user}, @ModuleId={product}, @Subject=N'zz78 call', @Phone=N'+91 90000 00021', @When=N'Evening'");
            Assert.Equal(1, call.Success);
            Assert.Contains("in the evening", call.Message);
            var again = await Run($"EXEC dbo.sp_SupportTicket_RequestCallback @CompanyId={company}, @UserId={user}, @ModuleId={product}, @Subject=N'zz78 again', @Phone=N'+91 90000 00021'");
            Assert.Equal(0, again.Success);
            Assert.Contains("already asked for a call back", again.Message);

            await Scalar($"EXEC dbo.sp_SupportTicket_MarkCalled {call.TicketId}, {admin}");
            Assert.NotNull(await Scalar($"SELECT CalledAt FROM dbo.SupportTickets WHERE TicketId = {call.TicketId}"));
            // once called, another call back may be asked for
            Assert.Equal(1, (await Run($"EXEC dbo.sp_SupportTicket_RequestCallback @CompanyId={company}, @UserId={user}, @ModuleId={product}, @Subject=N'zz78 again', @Phone=N'+91 90000 00021'")).Success);

            await tx.RollbackAsync();
        }
    }
}
