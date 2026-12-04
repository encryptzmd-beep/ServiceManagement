using Xunit;

namespace EncryptzTests
{
    // ── An inactive technician (Technicians > Deactivate) is not offered for, nor given, a new job ──
    public class InactiveTechnicianAssignmentTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Ui(params string[] parts) => Read(new[] { "encryptzUI", "src", "app", "Encryptz", "components" }.Concat(parts).ToArray());

        [Fact]
        public void The_api_refuses_to_assign_an_inactive_technician()
        {
            var service = Read("EncryptzBL", "Infrastructure", "Technician", "modules", "TechnicianService.cs");
            var assign = service.Substring(service.IndexOf("public async Task<ApiResponse<int>> AssignTechnician("));
            assign = assign.Substring(0, assign.IndexOf("sp_Complaint_AssignTechnician"));
            Assert.Contains("SELECT MAX(CAST(tp.IsActive AS INT)) FROM dbo.Technicians t", assign);
            Assert.Contains("This technician is inactive", assign);
        }

        [Theory]
        [InlineData("technician-assignment-component", "technician-assignment-component.ts")]
        [InlineData("complaint-dashboard-component", "complaint-dashboard-component.ts")]
        public void The_assign_screens_list_only_active_technicians(string folder, string file)
        {
            var screen = Ui(folder, file);
            Assert.Contains("import { activeOnly } from '../shared/active-technicians';", screen);
            Assert.Equal(2, screen.Split("activeOnly(d").Length - 1);   // the list and the list after a quick add
            Assert.Contains("isActive !== false", Ui("shared", "active-technicians.ts"));
        }
    }
}
