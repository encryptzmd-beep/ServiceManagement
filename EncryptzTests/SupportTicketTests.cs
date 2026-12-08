using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace EncryptzTests
{
    /// <summary>SaaS plan, Phase 7: support tickets (MainDB 54).</summary>
    public class SupportTicketTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "54_Support_Tickets.sql"));

        private static string Proc(string name)
            => Regex.Match(Script(), $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        private static readonly byte[] Png = { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13 };
        private static readonly byte[] Jpeg = { 0xFF, 0xD8, 0xFF, 0xE0, 0, 16 };

        // ── the rules ────────────────────────────────────────────────────

        [Fact]
        public void A_screenshot_is_known_by_its_first_bytes_never_by_its_name()
        {
            Assert.Equal("image/png", SupportRules.ImageType(Png));
            Assert.Equal("image/jpeg", SupportRules.ImageType(Jpeg));
            Assert.Null(SupportRules.ImageType("<svg onload=alert(1)>"u8.ToArray()));
            Assert.Null(SupportRules.ImageType("<html><script>"u8.ToArray()));
            Assert.Null(SupportRules.ImageType(Array.Empty<byte>()));
        }

        [Theory]
        [InlineData("Screenshot 2026-12-08.png", "image/png", "Screenshot 2026-12-08.png")]
        [InlineData(@"C:\Users\Anjali\Desktop\error.jpeg", "image/jpeg", "error.jpg")]
        [InlineData("../../etc/passwd", "image/png", "passwd.png")]
        [InlineData("page.html", "image/png", "page.png")]
        [InlineData("<script>.png", "image/png", "script.png")]
        [InlineData("", "image/jpeg", "screenshot.jpg")]
        public void A_file_name_is_plain_and_carries_the_real_type(string name, string type, string expected)
            => Assert.Equal(expected, SupportRules.FileName(name, type));

        [Fact]
        public void A_request_needs_a_subject_and_what_happened_and_a_reply_only_text()
        {
            Assert.Null(SupportRules.MessageProblem("Invoice print is blank", "The PDF opens empty since this morning.", true));
            Assert.NotNull(SupportRules.MessageProblem("", "The PDF opens empty.", true));
            Assert.NotNull(SupportRules.MessageProblem("Invoice print", "  ", true));
            Assert.NotNull(SupportRules.MessageProblem(new string('a', 201), "text", true));
            Assert.Null(SupportRules.MessageProblem(null, "ok", false));
            Assert.NotNull(SupportRules.MessageProblem(null, new string('a', 4001), false));
        }

        [Fact]
        public void Up_to_three_pictures_of_up_to_2_MB_each()
        {
            Assert.Null(SupportRules.FilesProblem(new[] { new SupportUpload("a.png", Png), new SupportUpload("b.jpg", Jpeg) }));
            Assert.NotNull(SupportRules.FilesProblem(Enumerable.Range(0, 4).Select(i => new SupportUpload($"{i}.png", Png)).ToList()));
            var big = new byte[SupportRules.MaxFileBytes + 1];
            Png.CopyTo(big, 0);
            Assert.Contains("2 MB", SupportRules.FilesProblem(new[] { new SupportUpload("big.png", big) })!);
            Assert.Contains("PNG or JPEG", SupportRules.FilesProblem(new[] { new SupportUpload("a.pdf", "%PDF-1.7"u8.ToArray()) })!);
        }

        // ── the controllers ──────────────────────────────────────────────

        [Fact]
        public void The_company_side_is_for_a_signed_in_user_and_the_queue_needs_support_tickets()
        {
            var c = typeof(CompanySupportController);
            Assert.Equal("api/company/support", c.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.NotNull(c.GetCustomAttribute<AuthorizeAttribute>());

            var p = typeof(PlatformSupportController);
            Assert.Equal("api/sa/support", p.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.NotNull(p.GetCustomAttribute<PlatformConsoleAttribute>());
            Assert.Equal(PlatformAuthDefaults.Scheme, p.GetCustomAttribute<AuthorizeAttribute>()!.AuthenticationSchemes);
            Assert.Contains(p.GetCustomAttributes<PlatformPermissionAttribute>(), a => a.Permission == "support.tickets");
        }

        [Fact]
        public void Uploads_are_limited_before_they_are_read()
        {
            foreach (var (t, m) in new[] { (typeof(CompanySupportController), "Create"), (typeof(CompanySupportController), "Reply"), (typeof(PlatformSupportController), "Reply") })
                Assert.NotNull(t.GetMethod(m)!.GetCustomAttribute<RequestSizeLimitAttribute>());
        }

        // ── the script ───────────────────────────────────────────────────

        [Fact]
        public void The_script_only_adds_and_runs_after_53()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION|INDEX|TRIGGER|DATABASE)\b", sql);
            Assert.Contains("OBJECT_ID('dbo.TenantRestores') IS NULL", sql);
            Assert.Contains("IF OBJECT_ID('dbo.SupportTickets') IS NULL", sql);
        }

        [Fact]
        public void The_customer_never_sees_internal_notes_or_their_screenshots()
        {
            var get = Proc("sp_SupportTicket_GetForCompany");
            Assert.Contains("x.IsInternal = 0", get);
            Assert.Contains("JOIN dbo.SupportTicketMessages x ON x.MessageId = f.MessageId AND x.IsInternal = 0", get);
            Assert.Contains("IsInternal = 0", Proc("sp_SupportFile_GetForCompany"));
        }

        [Fact]
        public void Every_company_side_call_checks_the_company_and_who_may_see_the_ticket()
        {
            Assert.Contains("t.CompanyId = @CompanyId AND (@IsAdmin = 1 OR t.RaisedBy = @UserId)", Script());
            foreach (var p in new[] { "sp_SupportTicket_GetForCompany", "sp_SupportTicket_CustomerReply", "sp_SupportTicket_CustomerClose", "sp_SupportFile_GetForCompany" })
                Assert.Contains("fn_SupportTicket_Visible", Proc(p));
            Assert.Contains("dbo.CompanyUsers", Proc("sp_SupportTicket_Create"));
            Assert.Contains(">= 20", Proc("sp_SupportTicket_Create"));
        }

        [Fact]
        public void A_public_reply_tells_the_customer_and_a_note_does_not()
        {
            var reply = Proc("sp_SupportTicket_PlatformReply");
            var publicPart = reply[reply.IndexOf("IF @IsInternal = 0\n", StringComparison.Ordinal)..];
            Assert.Contains("INSERT INTO dbo.Notifications", publicPart);
            Assert.Contains("/company/support?ticket=", publicPart);
            Assert.Contains("CustomerUnread = 1", publicPart);
            Assert.Contains("N'Closed'", Proc("sp_SupportTicket_CustomerReply"));     // a closed ticket takes no reply
            Assert.Contains("DATEADD(DAY, -7", Proc("sp_SupportTickets_AutoClose"));
            Assert.Contains("'support.update'", Proc("sp_SupportTicket_Update"));
        }
    }
}
