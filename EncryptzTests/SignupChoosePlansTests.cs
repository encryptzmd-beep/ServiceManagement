using System.Data;
using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.DTO_s;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>MainDB 84: a new customer chooses the applications and a plan for each.</summary>
    [Collection("DevDb")]
    public class SignupChoosePlansTests
    {
        private const string Conn = @"Server=(localdb)\MSSQLLocalDB;Database=EZDEV_MainDB;Integrated Security=true;TrustServerCertificate=true";

        private static string Script()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs"))) dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return File.ReadAllText(Path.Combine(dir!, "EncryptzAPI", "Database", "MainDB", "84_Signup_Choose_Plans.sql")).Replace("\r\n", "\n");
        }

        private static string Proc(string name)
            => Regex.Match(Script(), $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        // ── the script ───────────────────────────────────────────────────

        [Fact]
        public void The_script_only_adds_is_safe_to_run_again_and_starts_switched_off()
        {
            var s = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", s);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION|CONSTRAINT)\b", s);
            Assert.Contains("SELECT 'SignupChoosePlans', 'false'\nWHERE NOT EXISTS", s);
            foreach (Match m in Regex.Matches(s, @"ALTER TABLE dbo\.(\w+) ADD (\w+)"))
                Assert.Contains($"IF COL_LENGTH('dbo.{m.Groups[1].Value}', '{m.Groups[2].Value}') IS NULL", s);
            Assert.DoesNotMatch(@"(?i)UPDATE dbo\.Companies SET FreePlanTierId", s);          // no existing tenant is changed
        }

        [Fact]
        public void Switched_off_a_tenant_is_made_as_before()
        {
            var p = Proc("sp_Company_Create");
            Assert.Contains("@ProductsJson    NVARCHAR(MAX) = NULL", p);
            Assert.Contains("m.ModuleKey IN ('SALES', 'SUPPLYCHAIN')", p);
            Assert.Contains("CASE WHEN @Choose = 1 THEN 1 END)", p);                              // the Basic limit only for the new steps
            Assert.Contains("sp_getapplock", p);
        }

        // ── the rules ────────────────────────────────────────────────────

        private static SignupProduct Pick(int module, int plan, string? cycle = null) => new() { ModuleId = module, PlanId = plan, BillingCycle = cycle };

        [Fact]
        public void Nothing_chosen_twice_chosen_or_an_unknown_cycle_is_refused()
        {
            Assert.Equal(SignupPlanRules.ChooseOne, SignupPlanRules.Problem(null));
            Assert.Equal(SignupPlanRules.ChooseOne, SignupPlanRules.Problem(Array.Empty<SignupProduct>()));
            Assert.Equal("Choose one plan for each application", SignupPlanRules.Problem(new[] { Pick(3, 1), Pick(3, 2) }));
            Assert.Equal("Choose one plan for each application", SignupPlanRules.Problem(new[] { Pick(3, 0) }));
            Assert.Equal("Choose how often each paid plan is billed", SignupPlanRules.Problem(new[] { Pick(3, 1, "Weekly") }));
            Assert.Null(SignupPlanRules.Problem(new[] { Pick(3, 1, "Monthly"), Pick(11, 8) }));
        }

        [Fact]
        public void The_new_steps_need_address_city_and_phone()
        {
            NewCompany C(string? a, string? c, string? p) => new("VARMA REFRIGERATION", "VARMARF", "Head Office", a, c, p);
            Assert.Equal("Enter the address", SignupPlanRules.MissingDetails(C(null, "Palakkad", "1")));
            Assert.Equal("Enter the city", SignupPlanRules.MissingDetails(C("12/4 Market Road", null, "1")));
            Assert.Equal("Enter the phone number", SignupPlanRules.MissingDetails(C("12/4 Market Road", "Palakkad", null)));
            Assert.Null(SignupPlanRules.MissingDetails(C("12/4 Market Road", "Palakkad", "9000012345")));
        }

        [Fact]
        public void The_customer_reads_business_not_company()
        {
            Assert.Equal("Enter the business name", SignupPlanRules.InBusinessWords("Enter the company name"));
            Assert.Equal("You can create 2 businesses. You have reached the limit.", SignupPlanRules.InBusinessWords(CompanyCreateRules.LimitMessage(2, 2, false)!));
        }

        [Fact]
        public void A_later_plan_says_only_what_it_adds()
        {
            var free = new SignupPlan { PlanId = 1, ModuleId = 3, PlanName = "Free", IsFree = true, ShowAds = true, IncludedUsers = 1 };
            var basic = new SignupPlan { PlanId = 2, ModuleId = 3, PlanName = "Basic", IncludedUsers = 3 };
            var menus = new[] { new SignupPlanMenu { PlanId = 1, MenuName = "Leads" }, new SignupPlanMenu { PlanId = 2, MenuName = "Leads" }, new SignupPlanMenu { PlanId = 2, MenuName = "CRM Reports" } };
            var features = new[]
            {
                new SignupPlanFeature { PlanId = 1, FeatureKey = "MaxBranches", Name = "Branches", ValueType = "Limit", Value = "1" },
                new SignupPlanFeature { PlanId = 2, FeatureKey = "MaxBranches", Name = "Branches", ValueType = "Limit", Value = "-1" },
                new SignupPlanFeature { PlanId = 2, FeatureKey = "CustomerPortal", Name = "Customer portal", ValueType = "Flag", Value = "1" },
                new SignupPlanFeature { PlanId = 2, FeatureKey = "MaxTechnicians", Name = "Technicians", ValueType = "Limit", Value = "11" },
            };
            Assert.Equal(new[] { "1 user, 1 branch", "Leads" }, SignupPlanRules.Points(free, null, menus, features));
            Assert.Equal(new[] { "Everything in Free", "3 users, any number of branches", "No ads", "CRM Reports", "Customer portal", "Technicians: 11" },
                SignupPlanRules.Points(basic, free, menus, features));
        }

        [Theory]
        [InlineData("")]
        [InlineData("false")]
        [InlineData("TRUE")]
        public void The_switch_is_true_or_false(string typed)
            => Assert.Equal(typed == "TRUE" ? "true" : "false", PlatformSettingRules.Validate(PlatformSettingRules.SignupChoosePlans, typed).Value);

        // ── the endpoints ────────────────────────────────────────────────

        [Fact]
        public void The_catalogue_and_help_need_a_login_and_help_is_rate_limited()
        {
            foreach (var name in new[] { "GetSignupCatalogue", "SetupHelp" })
                Assert.NotNull(typeof(AuthController).GetMethod(name)!.GetCustomAttribute<AuthorizeAttribute>());
            Assert.Equal(RateLimitPolicies.CompanyCreation, typeof(AuthController).GetMethod("SetupHelp")!.GetCustomAttribute<EnableRateLimitingAttribute>()!.PolicyName);
        }

        // ── getting started ──────────────────────────────────────────────

        [Theory]
        [InlineData(null, "/technicians/list", "/complaints/register")]
        [InlineData("SERVICE,SALES,SUPPLYCHAIN", "/technicians/list", "/complaints/register")]
        [InlineData("CRM", "/crm/leads", "/crm/quotations")]
        [InlineData("SALES", "/sales/customers", "/sales/orders")]
        [InlineData("SALES,SUPPLYCHAIN", "/products", "/sales/orders")]
        [InlineData("SUPPLYCHAIN", "/products", "/sales/despatch")]
        [InlineData("SERVICE", "/technicians/list", "/complaints/register")]
        public void The_steps_open_pages_of_the_applications_the_tenant_has(string? modules, string catalogue, string work)
        {
            var steps = OnboardingRules.Checklist(false, false, false, false, false, false, modules);
            Assert.Equal(5, steps.Count);
            Assert.Equal(catalogue, steps[3].Link);
            Assert.Equal(work, steps[4].Link);
        }

        [Fact]
        public void A_CRM_tenant_is_counted_by_its_leads_and_quotations()
        {
            var raw = new OnboardingFacts(true, true, false, false) { HasLead = true, HasQuotation = true, HasPrintDetails = true };
            var crm = OnboardingRules.For(raw, "CRM");
            Assert.True(crm.HasCatalogue && crm.HasFirstWork && crm.HasPrintDetails);
            var ops = OnboardingRules.For(raw, "SERVICE,CRM");
            Assert.False(ops.HasCatalogue || ops.HasFirstWork);
            Assert.False(OnboardingRules.For(raw, null).HasPrintDetails);        // a main database without script 84
        }

        // ── on the dev database, always rolled back ──────────────────────

        private static bool Db() => Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") == "1";

        private sealed class Dev : IAsyncDisposable
        {
            private readonly SqlConnection _c = new(Conn);
            private SqlTransaction _tx = null!;
            public int UserId;

            public async Task<Dev> Open(bool choose)
            {
                await _c.OpenAsync();
                _tx = (SqlTransaction)await _c.BeginTransactionAsync();
                await Scalar($"UPDATE dbo.PlatformSettings SET SettingValue = '{(choose ? "true" : "false")}' WHERE SettingKey = 'SignupChoosePlans'");
                UserId = Convert.ToInt32(await Scalar("SELECT TOP (1) UserId FROM dbo.Users WHERE IsActive = 1 ORDER BY UserId"));
                return this;
            }
            public async Task<object?> Scalar(string sql) { await using var cmd = new SqlCommand(sql, _c, _tx); return await cmd.ExecuteScalarAsync(); }
            public async Task<(bool Ok, string Message, int Id)> Create(string? json)
            {
                await using var cmd = new SqlCommand("dbo.sp_Company_Create", _c, _tx) { CommandType = CommandType.StoredProcedure };
                cmd.Parameters.AddWithValue("@CompanyName", "VARMA REFRIGERATION TEST");
                cmd.Parameters.AddWithValue("@CompanyCode", "ZZVARMA84");
                cmd.Parameters.AddWithValue("@FirstBranchName", "Head Office");
                cmd.Parameters.AddWithValue("@CreatedBy", UserId);
                cmd.Parameters.AddWithValue("@IsPlatformAdmin", true);
                cmd.Parameters.AddWithValue("@ProductsJson", (object?)json ?? DBNull.Value);
                await using var r = await cmd.ExecuteReaderAsync();
                Assert.True(await r.ReadAsync());
                Assert.Equal("", r["ErrorDetail"].ToString());
                return (Convert.ToInt32(r["Success"]) == 1, r["Message"].ToString()!, Convert.ToInt32(r["CompanyId"]));
            }
            public async Task<int> Count(string from) => Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM " + from));
            /// <summary>A paid plan of CRM with a monthly price and a Standard screen, made for the test.</summary>
            public async Task<(int Module, int Free, int Paid)> Crm()
            {
                var module = Convert.ToInt32(await Scalar("SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = 'CRM'"));
                var free = Convert.ToInt32(await Scalar($"SELECT TOP (1) PlanId FROM dbo.Plans WHERE ModuleId = {module} AND IsFree = 1 AND IsActive = 1"));
                var paid = Convert.ToInt32(await Scalar($@"INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName, TierId, GraceDays) VALUES ({module}, N'ZZT84', N'Test Standard', 2, 7); SELECT SCOPE_IDENTITY();"));
                await Scalar($"INSERT INTO dbo.PlanPrices (PlanId, BillingCycle, Price, GstPercent, EffectiveFrom) VALUES ({paid}, N'Monthly', 799, 18, '2026-01-01')");
                await Scalar($"UPDATE TOP (1) dbo.MenuItems SET TierId = 2 WHERE AppModuleId = {module} AND IsActive = 1 AND MenuPath = '/crm/reports'");
                return (module, free, paid);
            }
            public async ValueTask DisposeAsync()
            {
                if (_tx.Connection != null) await _tx.RollbackAsync();
                await _c.DisposeAsync();
            }
        }

        [Fact]
        public async Task Only_the_chosen_application_is_added_and_a_paid_plan_starts_its_trial()
        {
            if (!Db()) return;
            await using var d = await new Dev().Open(choose: true);
            var (module, _, paid) = await d.Crm();
            var (ok, message, id) = await d.Create($"[{{\"moduleId\":{module},\"planId\":{paid},\"billingCycle\":\"Monthly\",\"price\":799}}]");
            Assert.True(ok, message);
            Assert.Equal(1, await d.Count($"dbo.CompanyModules WHERE CompanyId = {id}"));
            Assert.Equal(1, await d.Count($"dbo.UserModuleAccess WHERE CompanyId = {id}"));
            Assert.Equal(1, await d.Count($@"dbo.CompanySubscriptions WHERE CompanyId = {id} AND State = N'Trial' AND BillingCycle = N'Monthly'
                AND DATEDIFF(DAY, StartDate, TrialEndsOn) = 14"));
            Assert.Equal(1, await d.Count($"dbo.UpgradeRequests WHERE CompanyId = {id} AND Source = N'SignUp' AND WantedPlanId = {paid} AND Price = 799 AND Status = N'Open'"));
            Assert.Equal(1, await d.Count($"dbo.Companies WHERE CompanyId = {id} AND BillingState = N'Managed' AND FreePlanTierId = 1"));
            // the paid plan has the Standard screen
            Assert.Equal(1, await d.Count($"dbo.SubscriptionMenus sm JOIN dbo.CompanySubscriptions s ON s.SubscriptionId = sm.SubscriptionId JOIN dbo.MenuItems m ON m.MenuId = sm.MenuId WHERE s.CompanyId = {id} AND m.MenuPath = '/crm/reports'"));
        }

        [Fact]
        public async Task Free_gives_a_new_tenant_the_Basic_screens_and_asks_nobody_to_call()
        {
            if (!Db()) return;
            await using var d = await new Dev().Open(choose: true);
            var (module, free, _) = await d.Crm();
            var (ok, message, id) = await d.Create($"[{{\"moduleId\":{module},\"planId\":{free}}}]");
            Assert.True(ok, message);
            Assert.Equal(1, await d.Count($"dbo.CompanySubscriptions WHERE CompanyId = {id} AND State = N'Free' AND TrialEndsOn IS NULL"));
            Assert.Equal(0, await d.Count($"dbo.UpgradeRequests WHERE CompanyId = {id}"));
            string Menu(string path) => $"dbo.SubscriptionMenus sm JOIN dbo.CompanySubscriptions s ON s.SubscriptionId = sm.SubscriptionId JOIN dbo.MenuItems m ON m.MenuId = sm.MenuId WHERE s.CompanyId = {id} AND m.MenuPath = '{path}'";
            Assert.Equal(1, await d.Count(Menu("/crm/leads")));
            Assert.Equal(0, await d.Count(Menu("/crm/reports")));
            var menuId = await d.Scalar("SELECT MenuId FROM dbo.MenuItems WHERE MenuPath = '/crm/reports'");
            Assert.Equal(0, await d.Count($"dbo.fn_Menu_GrantTargets({menuId}) WHERE CompanyId = {id}"));

            // a tenant made another way keeps what the Free plan gave before
            await d.Scalar($"UPDATE dbo.Companies SET FreePlanTierId = NULL WHERE CompanyId = {id}");
            Assert.Equal(1, await d.Count($"dbo.fn_Menu_GrantTargets({menuId}) WHERE CompanyId = {id}"));
            await d.Scalar($"DECLARE @S INT = (SELECT SubscriptionId FROM dbo.CompanySubscriptions WHERE CompanyId = {id}); EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @S, @Retake = 1");
            Assert.Equal(1, await d.Count(Menu("/crm/reports")));
        }

        [Fact]
        public async Task A_wrong_choice_is_refused_and_nothing_is_written()
        {
            if (!Db()) return;
            await using var d = await new Dev().Open(choose: true);
            var (module, free, paid) = await d.Crm();
            var sales = Convert.ToInt32(await d.Scalar("SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = 'SALES'"));
            Assert.Equal("Choose at least one application", (await d.Create(null)).Message);
            Assert.Equal("Choose at least one application", (await d.Create("[]")).Message);
            Assert.StartsWith("One of the plans is no longer available", (await d.Create($"[{{\"moduleId\":{sales},\"planId\":{free}}}]")).Message);
            Assert.Equal("Choose how often each paid plan is billed", (await d.Create($"[{{\"moduleId\":{module},\"planId\":{paid},\"billingCycle\":\"Yearly\"}}]")).Message);
            Assert.StartsWith("The price of a plan has changed", (await d.Create($"[{{\"moduleId\":{module},\"planId\":{paid},\"billingCycle\":\"Monthly\",\"price\":1}}]")).Message);
            await d.Scalar($"UPDATE dbo.Plans SET IsPublic = 0 WHERE PlanId = {paid}");
            Assert.StartsWith("One of the plans is no longer available", (await d.Create($"[{{\"moduleId\":{module},\"planId\":{paid},\"billingCycle\":\"Monthly\"}}]")).Message);
            Assert.Equal(0, await d.Count("dbo.Companies WHERE CompanyCode = 'ZZVARMA84'"));
        }

        [Fact]
        public async Task Switched_off_the_three_applications_are_added_whatever_is_sent()
        {
            if (!Db()) return;
            await using var d = await new Dev().Open(choose: false);
            var (module, free, _) = await d.Crm();
            var (ok, message, id) = await d.Create($"[{{\"moduleId\":{module},\"planId\":{free}}}]");
            Assert.True(ok, message);
            Assert.Equal("Company created. Its database is being set up.", message);
            Assert.Equal(0, await d.Count($"dbo.CompanyModules WHERE CompanyId = {id} AND ModuleId = {module}"));
            Assert.Equal(3, await d.Count($"dbo.CompanyModules WHERE CompanyId = {id}"));
            Assert.Equal(0, await d.Count($"dbo.CompanySubscriptions WHERE CompanyId = {id}"));       // sp_Company_ApplySignupPlans adds them, as before
            Assert.Equal(1, await d.Count($"dbo.Companies WHERE CompanyId = {id} AND FreePlanTierId IS NULL"));
        }

        [Fact]
        public async Task Help_is_only_for_the_creator_of_a_failed_set_up()
        {
            if (!Db()) return;
            await using var d = await new Dev().Open(choose: true);
            var (module, free, _) = await d.Crm();
            var id = (await d.Create($"[{{\"moduleId\":{module},\"planId\":{free}}}]")).Id;
            Task<object?> Help(int user) => d.Scalar($"EXEC dbo.sp_Company_SetupHelp @CompanyId = {id}, @UserId = {user}, @Subject = N'{SignupPlanRules.HelpSubject}'");
            Assert.Null(await Help(d.UserId));                                  // still being set up
            await d.Scalar($"UPDATE dbo.Companies SET ProvisionStatus = 'Failed' WHERE CompanyId = {id}");
            Assert.Equal(id, Convert.ToInt32(await Help(d.UserId)));
            Assert.Null(await Help(d.UserId + 999999));
        }
    }
}
