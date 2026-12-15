using System.Reflection;
using System.Security.Claims;
using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Jobs;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Jobs;
using EncryptzBL.Infrastructure.User.Modules;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace EncryptzTests
{
    /// <summary>
    /// HR &amp; Payroll publishes jobs as a direct employer with the recruitment pages of Job Consultancy
    /// (MainDB 87, PersonalDB 30, X-Hiring-App: HR).
    /// </summary>
    public class HrRecruitmentTests
    {
        private static CompanyResponseDto Member() => new() { CompanyId = 2, CompanyName = "Ruby Motors Pvt Ltd", RoleInCompany = "Admin" };

        private static List<ModuleDto> Catalogue(string consultancy, string hr) => new()
        {
            new ModuleDto { ModuleKey = "JOBCONSULTANCY", State = consultancy },
            new ModuleDto { ModuleKey = "PAYROLL", State = hr },
        };

        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");

        // ── who may hire in which application ────────────────────────────────

        [Fact]
        public void HR_and_Payroll_is_judged_by_its_own_application()
        {
            Assert.Null(HiringAccess.Refusal(Member(), Catalogue("NotSubscribed", "Available"), HiringApp.Hr));
            Assert.Equal(HiringAccess.HrNotSubscribed, HiringAccess.Refusal(Member(), Catalogue("Available", "NotSubscribed"), HiringApp.Hr));
            Assert.Equal(HiringAccess.HrNoAccess, HiringAccess.Refusal(Member(), Catalogue("Available", "NoAccess"), HiringApp.Hr));
            Assert.Equal(HiringAccess.HrNotReleased, HiringAccess.Refusal(Member(), Catalogue("Available", "ComingSoon"), HiringApp.Hr));
            // Job Consultancy is not given by HR & Payroll either
            Assert.Equal(HiringAccess.NotSubscribed, HiringAccess.Refusal(Member(), Catalogue("NotSubscribed", "Available")));
        }

        [Fact]
        public void The_refusals_of_HR_and_Payroll_are_answered_with_403()
        {
            foreach (var message in new[] { HiringAccess.HrNotReleased, HiringAccess.HrNotSubscribed, HiringAccess.HrNoAccess, HiringAccess.ConsultancyOnly })
                Assert.True(HiringAccess.IsRefusal(message));
            Assert.False(HiringAccess.IsRefusal("Not found"));
        }

        [Theory]
        [InlineData("HR", HiringApp.Hr)]
        [InlineData(" hr ", HiringApp.Hr)]
        [InlineData("", HiringApp.Consultancy)]
        [InlineData(null, HiringApp.Consultancy)]
        [InlineData("PAYROLL", HiringApp.Consultancy)]
        public void Only_the_header_HR_chooses_HR_and_Payroll(string? header, HiringApp app)
            => Assert.Equal(app, HiringAccess.FromHeader(header));

        [Fact]
        public void The_two_applications_have_their_key_their_kind_of_job_and_their_menu()
        {
            Assert.Equal("PAYROLL", HiringAccess.ModuleKeyOf(HiringApp.Hr));
            Assert.Equal("JOBCONSULTANCY", HiringAccess.ModuleKeyOf(HiringApp.Consultancy));
            Assert.Equal("Employer", HiringAccess.PostedViaOf(HiringApp.Hr));
            Assert.Equal("Recruiter", HiringAccess.PostedViaOf(HiringApp.Consultancy));
            Assert.Equal("/hr/postings", HiringAccess.MenuPathFor("/consultancy/postings", HiringApp.Hr));
            Assert.Equal("/consultancy/postings", HiringAccess.MenuPathFor("/consultancy/postings", HiringApp.Consultancy));
            Assert.Equal("/crm/leads", HiringAccess.MenuPathFor("/crm/leads", HiringApp.Hr));
            Assert.Equal("PAYROLL", MenuRightRules.ModuleOf("/hr/postings"));
            Assert.Equal("PAYROLL", MenuRightRules.ModuleOf("hr"));
            Assert.Equal("SERVICE", MenuRightRules.ModuleOf("/hrm/x"));
        }

        [Fact]
        public void The_header_is_read_from_the_request()
        {
            var http = new DefaultHttpContext();
            Assert.Equal(HiringApp.Consultancy, HttpHiringAppContext.Of(http));
            http.Request.Headers[HiringAccess.Header] = "HR";
            Assert.Equal(HiringApp.Hr, new HttpHiringAppContext(new HttpContextAccessor { HttpContext = http }).Current);
        }

        // ── the rights of a shared page are those of HR & Payroll's menu ─────

        private sealed class RecordingRights : IMenuRightsService
        {
            public readonly List<string> Modules = new();
            private readonly UserMenuRights _rights;
            public RecordingRights(UserMenuRights rights) => _rights = rights;
            public Task<UserMenuRights> GetRights(int userId, int companyId, string moduleKey, bool isPlatformAdmin, int? locationId = null)
            {
                Modules.Add(moduleKey);
                return Task.FromResult(_rights);
            }
        }

        [MenuRight("/consultancy/postings", MenuRightKind.Edit)]
        private void EditPosting() { }

        private static async Task<(bool Called, RecordingRights Rights)> Run(string? header, params string[] rowsWithEdit)
        {
            var rows = rowsWithEdit.ToDictionary(p => p, p => new MenuRightRow(p, true, false, true, false));
            var rights = new RecordingRights(new UserMenuRights(false, rows, new HashSet<string>()));
            var attr = typeof(HrRecruitmentTests).GetMethod(nameof(EditPosting), BindingFlags.NonPublic | BindingFlags.Instance)!.GetCustomAttribute<MenuRightAttribute>()!;
            var http = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim("CompanyId", "2"), new Claim(ClaimTypes.NameIdentifier, "5") }, "test"))
            };
            if (header != null) http.Request.Headers[HiringAccess.Header] = header;
            var actionContext = new ActionContext(http, new RouteData(), new ActionDescriptor { EndpointMetadata = new List<object> { attr } });
            var ctx = new ActionExecutingContext(actionContext, new List<IFilterMetadata>(), new Dictionary<string, object?>(), new object());
            var called = false;
            await new MenuRightFilter(rights).OnActionExecutionAsync(ctx, () =>
            {
                called = true;
                return Task.FromResult(new ActionExecutedContext(actionContext, new List<IFilterMetadata>(), new object()));
            });
            return (called, rights);
        }

        [Fact]
        public async Task A_call_of_HR_and_Payroll_needs_the_right_on_its_own_menu()
        {
            var (called, rights) = await Run("HR", "hr/postings");
            Assert.True(called);
            Assert.Equal(new[] { "PAYROLL" }, rights.Modules);

            // the right on Job Consultancy's menu does not open HR & Payroll's jobs
            Assert.False((await Run("HR", "consultancy/postings")).Called);
        }

        [Fact]
        public async Task A_call_of_Job_Consultancy_is_judged_as_before()
        {
            var (called, rights) = await Run(null, "consultancy/postings");
            Assert.True(called);
            Assert.Equal(new[] { "JOBCONSULTANCY" }, rights.Modules);
            Assert.False((await Run(null, "hr/postings")).Called);
        }

        // ── HR & Payroll has no clients, placements or own candidates ────────

        private sealed class HrApp : IHiringAppContext { public HiringApp Current => HiringApp.Hr; }

        [Fact]
        public async Task The_pages_only_Job_Consultancy_has_are_refused_to_HR_and_Payroll()
        {
            var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>()).Build();
            var jobs = new JobsService(new PersonalDbHelper(config), NullLogger<JobsService>.Instance, hiringApp: new HrApp());

            Assert.Equal(HiringAccess.ConsultancyOnly, (await jobs.GetClients(11, 2)).Message);
            Assert.Equal(HiringAccess.ConsultancyOnly, (await jobs.GetPlacements(11, 2)).Message);
            Assert.Equal(HiringAccess.ConsultancyOnly, (await jobs.GetPostingClients(11, 2)).Message);
            Assert.Equal(HiringAccess.ConsultancyOnly, (await jobs.GetOwnCandidates(11, 2, null, 1)).Message);
        }

        [Fact]
        public void The_service_gets_the_application_of_the_request()
        {
            var registration = Read("EncryptzAPI", "SrvInjection", "ServiceRegistration.cs");
            Assert.Contains("AddScoped<EncryptzBL.Common.Jobs.IHiringAppContext, EncryptzAPI.Middleware.HttpHiringAppContext>", registration);
            Assert.Contains("services.AddHttpContextAccessor();", registration);

            var company = Read("EncryptzBL", "Infrastructure", "Jobs", "JobsService.Company.cs");
            // the jobs and the dashboard of each application are its own; a new job carries its kind
            Assert.Equal(3, System.Text.RegularExpressions.Regex.Matches(company, @"In\(""@PostedVia"", HiringAccess\.PostedViaOf\(App\)\)").Count);
            var consultancy = Read("EncryptzBL", "Infrastructure", "Jobs", "JobsService.Consultancy.cs");
            Assert.Contains("GetApplicationDatabase(userId, companyId, HiringAccess.ModuleKeyOf(App))", consultancy);
        }

        // ── the scripts ─────────────────────────────────────────────────────

        [Fact]
        public void Every_job_of_today_stays_a_recruiters_and_the_script_runs_again()
        {
            var sql = Read("EncryptzAPI", "Database", "PersonalDB", "30_Jobs_Posted_Via.sql");

            Assert.Contains("IF COL_LENGTH('jobs.Postings', 'PostedVia') IS NULL", sql);
            Assert.Contains("DEFAULT ('Recruiter')", sql);
            Assert.Contains("CHECK (PostedVia IN ('Employer', 'Recruiter'))", sql);
            Assert.DoesNotContain("UPDATE jobs.Postings SET PostedVia", sql);
            Assert.DoesNotContain("DROP ", sql);
            // an application changes only its own jobs
            Assert.Contains("AND (@PostedVia IS NULL OR PostedVia = @PostedVia);", sql);
            Assert.Contains("ISNULL(@PostedVia, 'Recruiter')", sql);
        }

        [Fact]
        public void A_job_of_HR_and_Payroll_tells_HR_and_Payroll()
        {
            var sql = Read("EncryptzAPI", "Database", "PersonalDB", "30_Jobs_Posted_Via.sql");

            foreach (var proc in new[] { "sp_Application_Apply", "sp_Application_Withdraw", "sp_Admin_Posting_Decide", "sp_Message_Person_Send" })
            {
                var start = sql.IndexOf("CREATE OR ALTER PROCEDURE jobs." + proc + "\n", StringComparison.Ordinal);
                Assert.True(start >= 0, proc);
                var body = sql.Substring(start, sql.IndexOf("\nGO", start, StringComparison.Ordinal) - start);
                Assert.Contains("CASE WHEN p.PostedVia = 'Employer' THEN 'PAYROLL' ELSE 'JOBCONSULTANCY' END AS App", body);
                Assert.Contains("'/hr/", body);
                Assert.DoesNotContain("'JOBCONSULTANCY' AS App", body);
            }
        }

        [Fact]
        public void HR_and_Payroll_gets_its_name_and_its_menu_without_touching_a_name_given_later()
        {
            var sql = Read("EncryptzAPI", "Database", "MainDB", "87_HR_Payroll_Recruitment_Menus.sql");

            Assert.Contains("WHERE ModuleId = @Hr AND ModuleName = N'Payroll';", sql);
            foreach (var path in new[] { "/hr/dashboard", "/hr/postings", "/hr/candidates", "/hr/messages" })
                Assert.Contains("N'" + path + "'", sql);
            Assert.Contains("WHERE NOT EXISTS (SELECT 1 FROM dbo.MenuItems m WHERE m.MenuPath = i.ItemPath)", sql);
            Assert.Contains("r.RoleName IN ('Admin', 'CompanyAdmin')", sql);
            Assert.DoesNotContain("IsReleased = 1", sql);
        }
    }
}
