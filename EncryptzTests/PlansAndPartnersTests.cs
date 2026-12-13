using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.DTO_s;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Xunit;

namespace EncryptzTests
{
    /// <summary>SaaS plan, Phase 2: plans, prices, features, user license price and sales partners.</summary>
    public class PlansAndPartnersTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "46_Plans_And_Partners.sql"));

        private static IEnumerable<MethodInfo> Actions(Type controller)
            => controller.GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly)
                .Where(m => m.GetCustomAttributes<HttpMethodAttribute>().Any());

        // ── endpoints ────────────────────────────────────────────────────

        [Theory]
        [InlineData(typeof(PlatformCatalogueController), "api/sa/catalogue", "plans.manage")]
        [InlineData(typeof(PlatformPartnersController), "api/sa/partners", "partners.manage")]
        public void The_endpoints_take_only_platform_tokens_and_need_their_permission(Type controller, string route, string permission)
        {
            Assert.Equal(PlatformAuthDefaults.Scheme, controller.GetCustomAttribute<AuthorizeAttribute>()!.AuthenticationSchemes);
            Assert.NotNull(controller.GetCustomAttribute<PlatformConsoleAttribute>());
            Assert.Equal(route, controller.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.Contains(controller.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == permission);
            Assert.DoesNotContain(Actions(controller), m => m.GetCustomAttribute<AllowAnonymousAttribute>() != null);
        }

        [Fact]
        public void Every_plan_and_price_change_asks_for_the_emailed_code()
        {
            var writes = Actions(typeof(PlatformCatalogueController)).Where(m => m.GetCustomAttribute<HttpPostAttribute>() != null).ToList();
            Assert.Equal(10, writes.Count);  // + plan remove, menu grant, feature grant, branch price set (MainDB 66), feature tiers (67), shared feature (68)
            Assert.All(writes, m => Assert.NotNull(m.GetCustomAttribute<PlatformStepUpAttribute>()));
            Assert.All(Actions(typeof(PlatformCatalogueController)).Where(m => m.GetCustomAttribute<HttpGetAttribute>() != null),
                m => Assert.Null(m.GetCustomAttribute<PlatformStepUpAttribute>()));
        }

        // ── rules ────────────────────────────────────────────────────────

        private static SavePlanRequest Plan() => new() { ModuleId = 1, PlanCode = "pro", PlanName = "Professional", IncludedUsers = 3, GraceDays = 7 };

        [Fact]
        public void A_valid_plan_passes()
        {
            Assert.Null(CatalogueRules.PlanProblem(Plan()));
            var trial = Plan(); trial.IsDefaultTrial = true; trial.TrialDays = 14;
            Assert.Null(CatalogueRules.PlanProblem(trial));
        }

        [Theory]
        [InlineData("x")]
        [InlineData("has space")]
        [InlineData("PRO!")]
        public void A_plan_code_is_letters_digits_dash_or_underscore(string code)
        {
            var p = Plan(); p.PlanCode = code;
            Assert.NotNull(CatalogueRules.PlanProblem(p));
        }

        [Fact]
        public void Plan_rules_refuse_what_the_procedure_would_refuse()
        {
            var noTier = Plan(); noTier.TierId = 0;   // users are licensed per company now; the tier replaces this rule
            var freeTrial = Plan(); freeTrial.IsFree = true; freeTrial.IsDefaultTrial = true; freeTrial.TrialDays = 7;
            var trialNoDays = Plan(); trialNoDays.IsDefaultTrial = true;
            var edited = Plan(); edited.PlanId = 5; edited.RowVer = null;
            var twice = Plan(); twice.Features = new() { new() { FeatureKey = "MaxBranches", Value = 1 }, new() { FeatureKey = "MaxBranches", Value = 2 } };
            var belowLimit = Plan(); belowLimit.Features = new() { new() { FeatureKey = "MaxBranches", Value = -2 } };

            foreach (var p in new[] { noTier, freeTrial, trialNoDays, edited, twice, belowLimit })
                Assert.NotNull(CatalogueRules.PlanProblem(p));

            edited.RowVer = "0x00000000000007D4";
            Assert.Null(CatalogueRules.PlanProblem(edited));
        }

        [Fact]
        public void A_price_starts_today_or_later_in_a_known_cycle()
        {
            var today = new DateTime(2026, 12, 8);
            SetPriceRequest P(string cycle, int days, decimal? price = 999, decimal gst = 18)
                => new() { PlanId = 1, BillingCycle = cycle, Price = price, GstPercent = gst, EffectiveFrom = today.AddDays(days) };

            Assert.Null(CatalogueRules.PriceProblem(P("Monthly", 0), today, true));
            Assert.Null(CatalogueRules.PriceProblem(P("Yearly", 30, price: null), today, true));     // ends the price
            Assert.NotNull(CatalogueRules.PriceProblem(P("Monthly", -1), today, true));
            Assert.NotNull(CatalogueRules.PriceProblem(P("Weekly", 0), today, true));
            Assert.NotNull(CatalogueRules.PriceProblem(P("Monthly", 0, price: -1), today, true));
            Assert.NotNull(CatalogueRules.PriceProblem(P("Monthly", 0, price: 9.999m), today, true));
            Assert.NotNull(CatalogueRules.PriceProblem(P("Monthly", 0, gst: 30), today, true));
            var license = P("Monthly", 0); license.PlanId = 0;
            Assert.Null(CatalogueRules.PriceProblem(license, today, needsPlan: false));
            Assert.NotNull(CatalogueRules.PriceProblem(license, today, needsPlan: true));
        }

        [Fact]
        public void Feature_and_partner_rules()
        {
            Assert.Null(CatalogueRules.FeatureProblem(new() { ModuleId = 1, FeatureKey = "CustomerPortal", Name = "Customer portal", ValueType = "Flag" }));
            Assert.NotNull(CatalogueRules.FeatureProblem(new() { ModuleId = 1, FeatureKey = "Customer Portal", Name = "x", ValueType = "Flag" }));
            Assert.NotNull(CatalogueRules.FeatureProblem(new() { ModuleId = 1, FeatureKey = "Users", Name = "x", ValueType = "Text" }));

            var partner = new SaveSalesPartnerRequest { PartnerCode = "tcr-01", PartnerName = "Thrissur Systems", Email = "joseph@example.invalid", GSTIN = "32ABCDE1234F1Z5" };
            Assert.Null(CatalogueRules.PartnerProblem(partner));
            Assert.NotNull(CatalogueRules.PartnerProblem(new() { PartnerCode = "TCR", PartnerName = "X", GSTIN = "32ABC" }));
            Assert.NotNull(CatalogueRules.PartnerProblem(new() { PartnerCode = "TCR", PartnerName = "X", Email = "not-an-email" }));
            Assert.NotNull(CatalogueRules.PartnerProblem(new() { PartnerId = 3, PartnerCode = "TCR", PartnerName = "X" }));   // no row version
        }

        // ── the script ───────────────────────────────────────────────────

        [Fact]
        public void The_script_only_adds_and_is_safe_to_rerun()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION|INDEX)\b", sql);
            Assert.DoesNotMatch(@"(?i)ALTER\s+TABLE\s+dbo\.\w+\s+ALTER\s+COLUMN", sql);
            foreach (var table in new[] { "Plans", "PlanPrices", "ModuleFeatures", "PlanFeatures", "UserLicensePrices", "SalesPartners", "CompanyPartnerHistory" })
                Assert.Contains($"IF OBJECT_ID('dbo.{table}') IS NULL", sql);
            Assert.Contains("IF COL_LENGTH('dbo.Companies', 'PartnerId') IS NULL", sql);
        }

        [Fact]
        public void Every_existing_and_new_company_gets_Direct_without_changing_the_old_inserts()
        {
            var sql = Script();
            Assert.Contains("DEFAULT (dbo.fn_SalesPartner_DirectId()) WITH VALUES", sql);
            // the function is created once: the column default depends on it
            Assert.Contains("IF OBJECT_ID('dbo.fn_SalesPartner_DirectId') IS NULL", sql);
            Assert.DoesNotContain("CREATE OR ALTER FUNCTION dbo.fn_SalesPartner_DirectId", sql);
        }

        [Fact]
        public void Every_save_procedure_writes_its_audit_row_inside_the_transaction()
        {
            var sql = Script();
            foreach (var proc in new[] { "sp_Plan_Save", "sp_PlanPrice_Set", "sp_UserLicensePrice_Set", "sp_ModuleFeature_Save", "sp_SalesPartner_Save" })
            {
                var body = Regex.Match(sql, $@"CREATE OR ALTER PROCEDURE dbo\.{proc}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;
                Assert.False(string.IsNullOrEmpty(body), proc);
                var audit = body.IndexOf("EXEC dbo.sp_PlatformAudit_Write", StringComparison.Ordinal);
                var commit = body.LastIndexOf("COMMIT TRANSACTION", StringComparison.Ordinal);
                Assert.True(audit > 0 && commit > audit, proc + " writes the audit row before COMMIT");
            }
        }

        [Fact]
        public void The_catalogue_keeps_one_Free_plan_and_price_history()
        {
            var sql = Script();
            Assert.Contains("CREATE UNIQUE INDEX UX_Plans_Free ON dbo.Plans(ModuleId) WHERE IsFree = 1 AND IsActive = 1", sql);
            Assert.Contains("CREATE UNIQUE INDEX UX_PlanPrices_Open ON dbo.PlanPrices(PlanId, BillingCycle) WHERE EffectiveTo IS NULL", sql);
            Assert.Contains("A price already started on that date", sql);       // a started price is never changed
            Assert.Contains("Someone else changed this plan meanwhile", sql);   // row version
        }
    }
}
