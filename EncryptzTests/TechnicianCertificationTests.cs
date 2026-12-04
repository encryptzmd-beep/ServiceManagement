using Xunit;

namespace EncryptzTests
{
    // ── Editing a technician on the Technicians screen must not wipe the certification it does not show ──
    public class TechnicianCertificationTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");

        [Fact]
        public void An_update_without_a_certification_keeps_the_saved_one()
        {
            var service = Read("EncryptzBL", "Infrastructure", "Technician", "modules", "TechnicianService.cs");
            Assert.Contains("if (dto.CertificationDetails == null)", service);
            Assert.Contains("SELECT CertificationDetails FROM dbo.TechnicianProfiles WHERE ProfileId = @ProfileId", service);

            Assert.Null(new EncryptzBL.DTO_s.TechnicianUpdateDto().CertificationDetails);
        }

        [Fact]
        public void The_screen_sends_no_certification_when_editing_or_deactivating()
        {
            var screen = Read("encryptzUI", "src", "app", "Encryptz", "components", "technician-list-component", "technician-list-component.ts");
            Assert.Equal(2, screen.Split("certificationDetails: null").Length - 1);   // editTech and setActive
        }
    }
}
