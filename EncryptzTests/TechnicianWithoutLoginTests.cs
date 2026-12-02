using System.Text.RegularExpressions;
using Xunit;

namespace EncryptzTests
{
    // ── A technician without an email: no login; the back office works the jobs (37_Technician_Without_Login.sql) ──
    public class TechnicianWithoutLoginTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script37() => Read("EncryptzAPI", "Database", "ProjectDB", "37_Technician_Without_Login.sql");
        private static string Proc(string s, string name)
            => Regex.Match(s, @"CREATE OR ALTER PROCEDURE " + Regex.Escape(name) + @"(?=\s)(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        [Fact]
        public void The_technician_lives_only_in_the_company_database_with_no_login()
        {
            var create = Proc(Script37(), "dbo.sp_Technician_CreateWithoutLogin");
            // no MainDB user, no email, no password: nothing to sign in with
            Assert.Contains("VALUES (NULL, LEFT(@FullName, 150), NULL, @MobileNumber, NULL, @RoleId, 1,", create);
            Assert.Contains("@CompanyId, @ProjectId, @LocationId, 1);", create);   // Technicians.WithoutLogin = 1
            Assert.Contains("is already used by", create);                          // mobile is unique in dbo.Users
            Assert.Contains("ALTER TABLE dbo.Technicians ADD WithoutLogin BIT NOT NULL", Script37());
        }

        [Fact]
        public void The_technicians_page_lists_them_and_keeps_hiding_the_legacy_rows()
        {
            var list = Proc(Script37(), "dbo.sp_Technician_GetAll");
            Assert.Contains("(u.MainUserId IS NOT NULL OR t.WithoutLogin = 1)", list);
            Assert.Contains("AS HasLogin", list);
        }

        [Fact]
        public void The_sync_never_switches_them_off()
        {
            // sp_Tenant_SyncUsers only deactivates rows linked to MainDB
            var sync = Read("EncryptzAPI", "Database", "ProjectDB", "04_MainDb_User_Sync.sql");
            Assert.Contains("WHERE u.MainUserId IS NOT NULL\n      AND u.CompanyId = @CompanyId", sync);
        }

        [Fact]
        public void A_blank_email_creates_a_technician_without_login_and_needs_a_mobile()
        {
            var service = Read("EncryptzBL", "Infrastructure", "Technician", "modules", "TechnicianService.cs");
            Assert.Contains("if (string.IsNullOrWhiteSpace(dto.Email))\n                return await CreateWithoutLogin(dto);", service);
            Assert.Contains("\"sp_Technician_CreateWithoutLogin\"", service);
            Assert.DoesNotContain("Email is required", service);
            Assert.Contains("SalesInputRules.NormalizeMobile(dto.MobileNumber)", service);
        }

        [Fact]
        public void The_back_office_can_upload_their_photos_from_the_ticket()
        {
            var controller = Read("EncryptzAPI", "Controllers", "TechnicianController.cs");
            Assert.Contains("[MenuRight(\"/technicians/work-orders\", MenuRightKind.Edit, AllowTechnician = true, OrMenuPath = \"/complaints/list\")]\n        [HttpPost(\"{technicianId}/upload-image\")]", controller);
        }

        [Fact]
        public void The_script_is_shipped_and_loads()
        {
            Assert.Contains(@"Database\ProjectDB\37_Technician_Without_Login.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("37_Technician_Without_Login.sql", Script37()).Batches);
        }
    }
}
