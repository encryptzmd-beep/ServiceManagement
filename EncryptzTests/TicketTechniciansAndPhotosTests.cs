using Xunit;

namespace EncryptzTests
{
    // ── Tickets: add another technician in the ticket window; the completion photos on every Complete ──
    public class TicketTechniciansAndPhotosTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Popup(string ext) => Read("encryptzUI", "src", "app", "Encryptz", "components",
            "complaint-detail-popup-component", "complaint-detail-popup-component." + ext);

        [Fact]
        public void Complete_in_the_ticket_window_needs_the_photos_of_the_setting()
        {
            var s = Read("EncryptzBL", "Infrastructure", "Dashboard", "Modules", "DashboardService.cs");
            var at = s.IndexOf("if (status == \"Completed\")", StringComparison.Ordinal);
            Assert.True(at > 0, "no photo check before completing in the ticket window");
            Assert.True(at < s.IndexOf("\"sp_Assignment_UpdateStatus\"", StringComparison.Ordinal));
            Assert.Contains("ServiceWorkflowRules.MinPhotosKey", s);
            Assert.Contains("ServiceWorkflowRules.PhotoProblem(", s);
            // the window shows the refusal itself, not a general error
            Assert.Contains("e?.error?.message || e?.error?.Message || 'Error marking complete'", Popup("ts"));
        }

        [Fact]
        public void The_tickets_list_window_can_add_another_technician()
        {
            Assert.Contains("[allowAddTechnician]=\"true\"",
                Read("encryptzUI", "src", "app", "Encryptz", "components", "complaint-list-component", "complaint-list-component.html"));
            var ts = Popup("ts");
            Assert.Contains("@Input() allowAddTechnician = false;", ts);
            Assert.Contains("this.api.assignTechnician({", ts);
            // a technician already working on the ticket is not offered again
            Assert.Contains("return this.addTechList().filter(t => !busy.has(Number(t.technicianId)));", ts);
            var html = Popup("html");
            Assert.Contains("(click)=\"openAddTechnician()\"", html);
            Assert.Contains("appRight=\"create\" appRightMenu=\"/complaints/assign\" class=\"cd-btn-add\" (click)=\"openAddTechnician()\"", html);
        }
    }
}
