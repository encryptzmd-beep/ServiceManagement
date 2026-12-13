using System.Text.RegularExpressions;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Support notifications (the headset) and support e-mails (MainDB 77).</summary>
    [Collection("DevDb")]
    public class SupportNotificationTests
    {
        private const string Conn = @"Server=(localdb)\MSSQLLocalDB;Database=EZDEV_MainDB;Integrated Security=true;TrustServerCertificate=true";
        private const string Mailbox = "support.desk@example.invalid";
        private const string ClientMail = "anjali.menon@example.invalid";

        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string S77() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "77_Support_Notifications.sql"));

        private static SupportMailFacts Facts(string emails = "true", string status = "Open", bool? internalNote = false) => new()
        {
            TicketId = 7, TicketNo = "SUP-000007", Subject = "Invoice print comes out blank", Status = status, Priority = "Normal",
            CompanyName = "Arjun Electricals", CompanyCode = "DEMOOV2", ModuleName = "Operations",
            RaisedByName = "Anjali Menon", RaisedByEmail = ClientMail, AssignedTo = 1006, AssignedToName = "Sneha Nair",
            ActorName = "Sneha Nair", MessageBody = "When I print a sales invoice the page comes out blank.", MessageInternal = internalNote,
            MessageAuthor = "Sneha Nair", SupportMailbox = Mailbox, SupportEmails = emails, PublicUrl = "https://erp.example.invalid/",
        };

        // ── The script ──

        [Fact]
        public void The_script_only_adds_and_runs_again_safely()
        {
            var s = S77();
            Assert.Contains("IF OBJECT_ID('dbo.PlatformUserNotifications') IS NULL", s);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE)\b", s);
            Assert.DoesNotMatch(@"(?i)\bDELETE\s+FROM\s+dbo\.", s);
            // the settings are added once and the e-mails start switched off
            Assert.Contains("WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = v.SettingKey)", s);
            Assert.Matches(@"N'SupportEmails',\s*N'false'", s);
            // string literals stay ASCII (sqlcmd garbles other characters)
            Assert.DoesNotMatch(@"N'[^']*[^\x00-\x7F][^']*'", s);
        }

        [Fact]
        public void Only_the_people_who_handle_tickets_are_notified_and_never_the_one_who_acted()
        {
            var s = S77();
            Assert.Contains("u.IsAdmin = 1 OR EXISTS (SELECT 1 FROM dbo.PlatformUserPermissions p", s);
            Assert.Contains("p.PermissionKey = N'support.tickets'", s);
            Assert.Contains("DELETE FROM @To WHERE PlatformUserId = ISNULL(@ActorPlatformUserId, 0)", s);
            // a person reads and marks only their own notifications
            Assert.Matches(@"(?s)sp_PlatformNotifications_MarkRead.*WHERE\s+PlatformUserId\s*=\s*@PlatformUserId", s);
        }

        // ── The e-mails ──

        [Fact]
        public void Nothing_is_sent_while_support_emails_is_off()
        {
            foreach (var kind in Enum.GetValues<SupportMailKind>())
            {
                Assert.Empty(SupportMails.For(kind, Facts(emails: "false")));
                Assert.Empty(SupportMails.For(kind, Facts(emails: "")));
            }
        }

        [Fact]
        public void A_new_ticket_goes_to_the_mailbox_and_the_client()
        {
            var mails = SupportMails.For(SupportMailKind.Raised, Facts());
            Assert.Equal(2, mails.Count);
            var team = mails.Single(m => m.To == Mailbox);
            Assert.Equal("[SUP-000007] New ticket: Invoice print comes out blank", team.Subject);
            Assert.Contains("https://erp.example.invalid/platform/support/7", team.Html);
            Assert.Contains("Arjun Electricals (DEMOOV2)", team.Html);
            var client = mails.Single(m => m.To == ClientMail);
            Assert.Equal("We received your request SUP-000007", client.Subject);
            Assert.Contains("https://erp.example.invalid/company/support?ticket=7", client.Html);
            Assert.Contains("Hello Anjali Menon", client.Html);
        }

        [Fact]
        public void A_team_reply_goes_to_the_client_only_and_an_internal_note_to_nobody()
        {
            var mails = SupportMails.For(SupportMailKind.TeamReply, Facts(status: "WaitingOnCustomer"));
            var only = Assert.Single(mails);
            Assert.Equal(ClientMail, only.To);
            Assert.StartsWith("Support replied: ", only.Subject);

            Assert.Empty(SupportMails.For(SupportMailKind.TeamReply, Facts(internalNote: true)));
        }

        [Fact]
        public void A_reply_that_resolves_tells_the_client_and_the_mailbox_it_is_resolved()
        {
            var mails = SupportMails.For(SupportMailKind.TeamReply, Facts(status: "Resolved"));
            Assert.Equal(2, mails.Count);
            Assert.StartsWith("Your request is resolved: ", mails.Single(m => m.To == ClientMail).Subject);
            Assert.Equal("[SUP-000007] Resolved: Invoice print comes out blank", mails.Single(m => m.To == Mailbox).Subject);
        }

        [Fact]
        public void A_client_reply_goes_to_the_mailbox_only_and_names_who_has_it()
        {
            var only = Assert.Single(SupportMails.For(SupportMailKind.CustomerReply, Facts()));
            Assert.Equal(Mailbox, only.To);
            Assert.Equal("[SUP-000007] Client replied: Invoice print comes out blank", only.Subject);
            Assert.Contains("Sneha Nair", only.Html);
        }

        [Fact]
        public void Resolving_tells_the_client_and_the_mailbox()
        {
            var mails = SupportMails.For(SupportMailKind.Resolved, Facts(status: "Resolved"));
            Assert.Equal(new[] { ClientMail, Mailbox }.OrderBy(x => x), mails.Select(m => m.To).OrderBy(x => x));
        }

        [Fact]
        public void A_missing_or_wrong_address_is_skipped_and_text_is_encoded()
        {
            var f = Facts();
            f.SupportMailbox = "";
            f.RaisedByEmail = "not an address";
            Assert.Empty(SupportMails.For(SupportMailKind.Raised, f));

            f = Facts();
            f.Subject = "Line one\r\nBcc: x@example.invalid";
            f.MessageBody = "<script>alert(1)</script>";
            var team = SupportMails.For(SupportMailKind.Raised, f).Single(m => m.To == Mailbox);
            Assert.DoesNotContain("\n", team.Subject);
            Assert.DoesNotContain("<script>", team.Html);
            Assert.Contains("&lt;script&gt;", team.Html);
        }

        [Theory]
        [InlineData(null, SupportMails.DefaultUrl)]
        [InlineData("", SupportMails.DefaultUrl)]
        [InlineData("ftp://x", SupportMails.DefaultUrl)]
        [InlineData("https://erp.example.invalid/", "https://erp.example.invalid")]
        public void The_links_use_the_platform_address(string? stored, string expected)
            => Assert.Equal(expected, SupportMails.BaseUrl(stored));

        // ── The settings ──

        [Theory]
        [InlineData("", "")]
        [InlineData("  support.desk@example.invalid ", "support.desk@example.invalid")]
        public void The_support_mailbox_takes_an_address_or_nothing(string typed, string stored)
        {
            var (value, error) = PlatformSettingRules.Validate(PlatformSettingRules.SupportMailbox, typed);
            Assert.Null(error);
            Assert.Equal(stored, value);
        }

        [Fact]
        public void The_support_mailbox_refuses_a_wrong_address_and_the_switch_takes_true_or_false()
        {
            Assert.NotNull(PlatformSettingRules.Validate(PlatformSettingRules.SupportMailbox, "support desk").Error);
            Assert.Null(PlatformSettingRules.Validate(PlatformSettingRules.SupportEmails, "true").Error);
            Assert.Null(PlatformSettingRules.Validate(PlatformSettingRules.SupportEmails, "false").Error);
            Assert.NotNull(PlatformSettingRules.Validate(PlatformSettingRules.SupportEmails, "maybe").Error);
        }

        // ── On the dev database ──

        private static bool Db() => Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") == "1";

        [Fact]
        public async Task A_new_ticket_reaches_every_handler_and_a_hand_over_only_the_new_person_on_the_dev_database()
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

            var ticket = Convert.ToInt32(await Scalar("SELECT TOP 1 TicketId FROM dbo.SupportTickets ORDER BY TicketId"));
            var team = Convert.ToInt32(await Scalar(@"SELECT COUNT(*) FROM dbo.PlatformUsers u WHERE u.IsActive = 1
                AND (u.IsAdmin = 1 OR EXISTS (SELECT 1 FROM dbo.PlatformUserPermissions p WHERE p.PlatformUserId = u.PlatformUserId AND p.PermissionKey = N'support.tickets'))"));
            var someone = Convert.ToInt32(await Scalar(@"SELECT TOP 1 u.PlatformUserId FROM dbo.PlatformUsers u WHERE u.IsActive = 1
                AND (u.IsAdmin = 1 OR EXISTS (SELECT 1 FROM dbo.PlatformUserPermissions p WHERE p.PlatformUserId = u.PlatformUserId AND p.PermissionKey = N'support.tickets'))
                ORDER BY u.PlatformUserId DESC"));

            var notified = Convert.ToInt32(await Scalar($"EXEC dbo.sp_PlatformNotify_Support @TicketId = {ticket}, @Kind = N'NewTicket'"));
            Assert.Equal(team, notified);

            // the one who acted is not told about their own action
            await Scalar($"UPDATE dbo.SupportTickets SET AssignedTo = {someone} WHERE TicketId = {ticket}");
            Assert.Equal(0, Convert.ToInt32(await Scalar($"EXEC dbo.sp_PlatformNotify_Support @TicketId = {ticket}, @Kind = N'HandedOver', @ActorPlatformUserId = {someone}")));
            Assert.Equal(1, Convert.ToInt32(await Scalar($"EXEC dbo.sp_PlatformNotify_Support @TicketId = {ticket}, @Kind = N'HandedOver', @Note = N'zz77 note'")));
            var body = (string)(await Scalar($"SELECT TOP 1 Body FROM dbo.PlatformUserNotifications WHERE PlatformUserId = {someone} ORDER BY NotificationId DESC"))!;
            Assert.Contains("zz77 note", body);

            // mark all read leaves nothing unread for that person
            Assert.Equal(0, Convert.ToInt32(await Scalar($"EXEC dbo.sp_PlatformNotifications_MarkRead @PlatformUserId = {someone}")));

            await tx.RollbackAsync();
        }
    }
}
