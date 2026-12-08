using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Xunit;

namespace EncryptzTests
{
    /// <summary>SaaS plan, Phase 4: dashboard, extend, suspend, payments, GST invoices, upgrade requests.</summary>
    public class BillingTests
    {
        private static readonly DateTime Today = new(2026, 12, 8);

        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "48_Platform_Billing.sql"));

        private static string Proc(string sql, string name)
            => Regex.Match(sql, $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        // ── GST ──────────────────────────────────────────────────────────

        [Theory]
        [InlineData("27AAPFU0939F1ZV", true)]
        [InlineData("29AAGCB7383J1Z4", true)]
        [InlineData("33aaach7409r1z8", true)]    // lower case is taken
        [InlineData("27AAPFU0939F1ZA", false)]   // wrong check character
        [InlineData("99AAPFU0939F1ZV", false)]   // no such state
        [InlineData("27AAPFU0939F1Z", false)]
        [InlineData("", false)]
        [InlineData(null, false)]
        public void A_GSTIN_needs_its_shape_a_state_and_its_check_character(string? gstin, bool valid)
            => Assert.Equal(valid, BillingRules.IsGstin(gstin));

        [Fact]
        public void GST_is_CGST_and_SGST_within_the_state_and_IGST_outside_it()
        {
            Assert.Equal((90.00m, 90.00m, 0m), BillingRules.Gst(999.99m, 18, interState: false));
            Assert.Equal((0m, 0m, 1800.00m), BillingRules.Gst(10000m, 18, interState: true));
            Assert.Equal((0.05m, 0.05m, 0m), BillingRules.Gst(1.11m, 9, interState: false));   // 0.04995 rounds up
            Assert.Equal((0m, 0m, 0m), BillingRules.Gst(500m, 0, interState: false));
        }

        [Fact]
        public void Invoice_numbers_follow_the_financial_year_and_fit_16_characters()
        {
            Assert.Equal("2627", BillingRules.FinancialYear(new DateTime(2026, 4, 1)));
            Assert.Equal("2526", BillingRules.FinancialYear(new DateTime(2026, 3, 31)));
            var no = BillingRules.InvoiceNo("ENCZ", Today, 1);
            Assert.Equal("ENCZ/2627/00001", no);
            Assert.True(no.Length <= 16);
        }

        [Fact]
        public void A_period_ends_the_day_before_the_same_date_after_the_cycles()
        {
            Assert.Equal(new DateTime(2027, 1, 7), BillingRules.PeriodEnd(Today, "Monthly", 1));
            Assert.Equal(new DateTime(2027, 12, 7), BillingRules.PeriodEnd(Today, "Yearly", 1));
            Assert.Equal(new DateTime(2027, 6, 7), BillingRules.PeriodEnd(Today, "Quarterly", 2));
        }

        // ── the forms ────────────────────────────────────────────────────

        private static RecordPlatformPaymentRequest Payment() => new()
        {
            RequestKey = Guid.NewGuid(), CompanyId = 4, Mode = "UPI", PaidOn = Today, BuyerName = "Malabar Cool Services",
            BuyerStateCode = "32",
            Lines =
            {
                new RecordPaymentLine { Kind = "Plan", ModuleId = 1, PlanId = 11, BillingCycle = "Monthly", Periods = 1,
                                        FromDate = Today, ToDate = new DateTime(2027, 1, 7), Description = "Operations Professional", Taxable = 999, GstPercent = 18 },
                new RecordPaymentLine { Kind = "Users", Users = 2, BillingCycle = "Monthly", Periods = 1,
                                        FromDate = Today, ToDate = new DateTime(2027, 1, 7), Description = "2 extra users", Taxable = 400, GstPercent = 18 }
            }
        };

        [Fact]
        public void A_payment_is_checked_before_it_is_recorded()
        {
            Assert.Null(BillingRules.PaymentProblem(Payment(), Today));

            var p = Payment(); p.RequestKey = Guid.Empty;
            Assert.Contains("again", BillingRules.PaymentProblem(p, Today));
            p = Payment(); p.PaidOn = Today.AddDays(1);
            Assert.Contains("future", BillingRules.PaymentProblem(p, Today));
            p = Payment(); p.BuyerGstin = "33AAACH7409R1Z8";      // Tamil Nadu GSTIN, Kerala chosen
            Assert.Contains("state", BillingRules.PaymentProblem(p, Today));
            p = Payment(); p.BuyerGstin = "32AAACH7409R1Z8";      // wrong check character for Kerala
            Assert.Contains("not valid", BillingRules.PaymentProblem(p, Today));
            p = Payment(); p.Lines.Add(p.Lines[0]);
            Assert.Contains("once", BillingRules.PaymentProblem(p, Today));
            p = Payment(); p.Lines[0].Taxable = 10.555m;
            Assert.Contains("two decimals", BillingRules.PaymentProblem(p, Today));
            p = Payment(); p.Lines[1].ToDate = Today.AddDays(-1);
            Assert.Contains("dates", BillingRules.PaymentProblem(p, Today));
            p = Payment(); p.Lines.Clear();
            Assert.Contains("at least one", BillingRules.PaymentProblem(p, Today));
            p = Payment(); p.Mode = "Crypto";
            Assert.Contains("how it was paid", BillingRules.PaymentProblem(p, Today));
        }

        [Fact]
        public void The_seller_needs_a_valid_GSTIN_of_its_state()
        {
            var r = new SaveBillingProfileRequest
            {
                SellerName = "Encryptz Technologies", SellerGstin = "27AAPFU0939F1ZV", SellerStateCode = "27",
                SellerAddress = "Pune", SacCode = "997331", InvoicePrefix = "EZ", RowVer = "0x00000000000007D1"
            };
            Assert.Null(BillingRules.ProfileProblem(r));
            r.SellerStateCode = "32";
            Assert.Contains("state", BillingRules.ProfileProblem(r));
            r.SellerStateCode = "27"; r.InvoicePrefix = "TOOLONG";
            Assert.Contains("prefix", BillingRules.ProfileProblem(r));
            r.InvoicePrefix = "EZ"; r.SacCode = "99";
            Assert.Contains("SAC", BillingRules.ProfileProblem(r));
        }

        [Fact]
        public void Extending_needs_a_date_from_today_a_reason_and_the_row_version()
        {
            var r = new ExtendSubscriptionRequest { SubscriptionId = 3, NewEndsOn = Today.AddDays(10), Reason = "Goodwill", RowVer = "0x00000000000007D1" };
            Assert.Null(BillingRules.ExtendProblem(r, Today));
            Assert.Contains("past", BillingRules.ExtendProblem(new ExtendSubscriptionRequest { SubscriptionId = 3, NewEndsOn = Today.AddDays(-1), Reason = "x", RowVer = r.RowVer }, Today));
            Assert.Contains("reason", BillingRules.ExtendProblem(new ExtendSubscriptionRequest { SubscriptionId = 3, NewEndsOn = Today, Reason = " ", RowVer = r.RowVer }, Today));
            Assert.Contains("again", BillingRules.ExtendProblem(new ExtendSubscriptionRequest { SubscriptionId = 3, NewEndsOn = Today, Reason = "x", RowVer = "" }, Today));
        }

        [Fact]
        public void An_upgrade_request_says_what_is_wanted()
        {
            Assert.Null(BillingRules.UpgradeProblem(new UpgradeRequestCreate { Kind = "Users", WantedUsers = 3 }));
            Assert.Null(BillingRules.UpgradeProblem(new UpgradeRequestCreate { Kind = "Plan", ModuleKey = "SERVICE" }));
            Assert.NotNull(BillingRules.UpgradeProblem(new UpgradeRequestCreate { Kind = "Users", WantedUsers = 0 }));
            Assert.NotNull(BillingRules.UpgradeProblem(new UpgradeRequestCreate { Kind = "Plan" }));
            Assert.NotNull(BillingRules.UpgradeProblem(new UpgradeRequestCreate { Kind = "Gift" }));
        }

        [Fact]
        public void A_suspended_company_is_told_why()
        {
            var s = new EntitlementSnapshot { CompanyId = 3, Status = "Suspended", SuspendReason = "Unpaid since October" };
            var refusal = EntitlementGate.Refusal(s, 5, "/api/complaint/list")!.Value;
            Assert.Equal(EntitlementGate.SuspendedCode, refusal.Code);
            Assert.Contains("Unpaid since October", refusal.Message);
            Assert.DoesNotContain(":", BillingRules.SuspendedMessage(null));
        }

        // ── the controllers ──────────────────────────────────────────────

        private static MethodInfo Action(Type controller, string name) => controller.GetMethod(name)!;

        [Theory]
        [InlineData(typeof(PlatformOperationsController), "api/sa/operations", "tenants.view")]
        [InlineData(typeof(PlatformBillingController), "api/sa/billing", "invoices.view")]
        public void The_console_controllers_need_a_platform_user_and_a_permission(Type controller, string route, string permission)
        {
            Assert.Equal(PlatformAuthDefaults.Scheme, controller.GetCustomAttribute<AuthorizeAttribute>()!.AuthenticationSchemes);
            Assert.NotNull(controller.GetCustomAttribute<PlatformConsoleAttribute>());
            Assert.Equal(route, controller.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.Contains(controller.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == permission);
        }

        [Theory]
        [InlineData(typeof(PlatformTenantsController), nameof(PlatformTenantsController.Extend), "subscriptions.extend", true)]
        [InlineData(typeof(PlatformTenantsController), nameof(PlatformTenantsController.SetStatus), "tenants.suspend", true)]
        [InlineData(typeof(PlatformBillingController), nameof(PlatformBillingController.RecordPayment), "payments.record", true)]
        [InlineData(typeof(PlatformBillingController), nameof(PlatformBillingController.SaveProfile), "settings.manage", true)]
        [InlineData(typeof(PlatformOperationsController), nameof(PlatformOperationsController.CloseUpgradeRequest), "subscriptions.change", false)]
        public void Each_change_has_its_permission_and_the_code_where_it_is_sensitive(Type controller, string action, string permission, bool stepUp)
        {
            var method = Action(controller, action);
            Assert.Contains(method.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == permission);
            Assert.Equal(stepUp, method.GetCustomAttribute<PlatformStepUpAttribute>() != null);
        }

        [Fact]
        public void The_company_billing_needs_a_signed_in_user()
        {
            var t = typeof(CompanyBillingController);
            Assert.Equal("api/company/billing", t.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.NotNull(t.GetCustomAttribute<AuthorizeAttribute>());
            Assert.DoesNotContain(t.GetMethods().Where(m => m.GetCustomAttributes<HttpMethodAttribute>().Any()),
                m => m.GetCustomAttribute<AllowAnonymousAttribute>() != null);
        }

        // ── the script ───────────────────────────────────────────────────

        [Fact]
        public void The_script_only_adds_and_is_safe_to_rerun()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION|INDEX|TRIGGER)\b", sql);
            Assert.DoesNotMatch(@"(?i)ALTER\s+TABLE\s+dbo\.\w+\s+ALTER\s+COLUMN", sql);
            foreach (var table in new[] { "CompanyStatusEvents", "PlatformBillingProfile", "PlatformInvoiceSeries", "PlatformPayments",
                                          "PlatformPaymentLines", "PlatformInvoices", "PlatformInvoiceLines", "UpgradeRequests" })
                Assert.Contains($"IF OBJECT_ID('dbo.{table}') IS NULL", sql);
            Assert.Matches(@"IF COL_LENGTH\('dbo\.Companies', 'SuspendReason'\) IS NULL", sql);
        }

        [Fact]
        public void Every_change_writes_its_audit_row_and_a_payment_is_recorded_once()
        {
            var sql = Script();
            foreach (var (proc, action) in new[] { ("sp_Subscription_Extend", "subscription.extend"), ("sp_Company_SetStatus", "tenant.suspend"),
                                                   ("sp_PlatformPayment_Record", "payment.record"), ("sp_PlatformBillingProfile_Save", "billing.profile"),
                                                   ("sp_UpgradeRequest_Close", "upgrade.close") })
                Assert.Contains($"'{action}'", Proc(sql, proc));

            var record = Proc(sql, "sp_PlatformPayment_Record");
            Assert.Contains("WHERE RequestKey = @RequestKey", record);
            Assert.Contains("This payment was already recorded.", record);
            Assert.Contains("UX_PlatformPayments_RequestKey", sql);
            Assert.Contains("UX_PlatformInvoices_No", sql);
        }

        [Fact]
        public void Suspending_keeps_IsActive_in_step_and_the_entitlement_carries_the_reason()
        {
            var sql = Script();
            var status = Proc(sql, "sp_Company_SetStatus");
            Assert.Contains("IsActive = CASE WHEN @Suspend = 1 THEN 0 ELSE 1 END", status);
            Assert.Contains("EntitlementVersion = EntitlementVersion + 1", status);
            Assert.Contains("c.SuspendReason", Proc(sql, "sp_Company_GetEntitlement"));
        }

        [Fact]
        public void A_tenant_reads_only_its_own_invoices()
            => Assert.Contains("(@CompanyId IS NULL OR i.CompanyId = @CompanyId)", Proc(Script(), "sp_PlatformInvoice_Get"));
    }
}
