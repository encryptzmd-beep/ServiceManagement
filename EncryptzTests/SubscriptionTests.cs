using System.Data;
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
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace EncryptzTests
{
    /// <summary>SaaS plan, Phase 3: subscriptions, user licenses, limits, feature flags and tenant creation.</summary>
    public class SubscriptionTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "47_Subscriptions.sql"));

        private static IEnumerable<MethodInfo> Actions(Type controller)
            => controller.GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly)
                .Where(m => m.GetCustomAttributes<HttpMethodAttribute>().Any());

        private static readonly DateTime Today = new(2026, 12, 8);

        // ── the gate ─────────────────────────────────────────────────────

        private static EntitlementSnapshot Snap(bool enforced = true, string billing = "Managed", int? licensed = 2, int used = 3,
            string status = "Active", params int[] admins)
            => new()
            {
                CompanyId = 7, Enforced = enforced, BillingState = billing, LicensedUsers = licensed, UsedUsers = used, Status = status,
                AdminUserIds = new HashSet<int>(admins.Length == 0 ? new[] { 1 } : admins)
            };

        [Fact]
        public void Nothing_is_limited_while_enforcement_is_off_or_the_company_is_Unassigned()
        {
            Assert.Null(EntitlementGate.Refusal(Snap(enforced: false), 5, "/api/complaint/list"));
            Assert.Null(EntitlementGate.Refusal(Snap(billing: "Unassigned", licensed: null), 5, "/api/complaint/list"));
            Assert.Null(EntitlementGate.Refusal(null, 5, "/api/complaint/list"));   // MainDB 47 not run, or unreadable
        }

        [Fact]
        public void Over_the_user_limit_only_administrators_and_customers_work()
        {
            var s = Snap();
            Assert.True(s.OverUserLimit);
            Assert.Equal(EntitlementGate.UserLimitCode, EntitlementGate.Refusal(s, 5, "/api/complaint/list")!.Value.Code);
            Assert.Null(EntitlementGate.Refusal(s, 1, "/api/complaint/list"));       // an administrator
            Assert.Null(EntitlementGate.Refusal(s, 0, "/api/customer-portal/x"));    // a customer token
            Assert.Null(EntitlementGate.Refusal(Snap(used: 2), 5, "/api/complaint/list"));   // at the limit is fine
        }

        [Fact]
        public void A_suspended_company_is_refused_but_sign_in_and_the_entitlement_stay_open()
        {
            var s = Snap(enforced: false, used: 1, status: "Suspended");
            Assert.Equal(EntitlementGate.SuspendedCode, EntitlementGate.Refusal(s, 1, "/api/complaint/list")!.Value.Code);
            Assert.Null(EntitlementGate.Refusal(s, 1, "/api/auth/user-companies"));
            Assert.Null(EntitlementGate.Refusal(s, 1, "/api/company/entitlement"));
        }

        [Fact]
        public void The_gate_runs_after_the_tenant_is_known_and_before_authorization()
        {
            var program = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Program.cs"));
            var tenant = program.IndexOf("app.UseMiddleware<TenantResolutionMiddleware>()", StringComparison.Ordinal);
            var gate = program.IndexOf("app.UseMiddleware<EntitlementMiddleware>()", StringComparison.Ordinal);
            var authz = program.IndexOf("app.UseAuthorization()", StringComparison.Ordinal);
            var cors = program.IndexOf("app.UseCors(", StringComparison.Ordinal);
            var limit = program.IndexOf("app.UseMiddleware<DatabaseLimitMiddleware>()", StringComparison.Ordinal);
            Assert.True(tenant > 0 && gate > tenant && authz > gate);
            Assert.True(limit > cors, "a 409 of the database limit still carries the CORS headers");
        }

        // ── the snapshot and its cache ───────────────────────────────────

        private static DataSet EntitlementData()
        {
            var ds = new DataSet();
            var c = ds.Tables.Add();
            foreach (var col in new[] { "CompanyId", "Status", "BillingState", "EntitlementVersion", "Enforced", "LicensedUsers", "UsedUsers", "ShowAds", "PurchasedUsers", "LicensesValidUntil" })
                c.Columns.Add(col, typeof(object));
            c.Rows.Add(7, "Active", "Managed", 4, true, 3, 2, true, 1, new DateTime(2027, 1, 1));
            var p = ds.Tables.Add();
            foreach (var col in new[] { "ModuleKey", "ModuleName", "PlanCode", "PlanName", "State", "BillingCycle", "StartDate", "TrialEndsOn", "PeriodEndsOn", "GraceEndsOn", "ShowAds", "IncludedUsers" })
                p.Columns.Add(col, typeof(object));
            p.Rows.Add("SERVICE", "Operations", "PRO", "Professional", "Trial", DBNull.Value, Today, Today.AddDays(14), DBNull.Value, DBNull.Value, false, 2);
            var f = ds.Tables.Add();
            foreach (var col in new[] { "ModuleKey", "FeatureKey", "Value" }) f.Columns.Add(col, typeof(object));
            f.Rows.Add("SERVICE", "MaxBranches", 3);
            var fl = ds.Tables.Add();
            fl.Columns.Add("FlagKey", typeof(object)); fl.Columns.Add("IsOn", typeof(object));
            fl.Rows.Add("NewDashboard", true); fl.Rows.Add("Beta", false);
            var a = ds.Tables.Add();
            a.Columns.Add("UserId", typeof(object));
            a.Rows.Add(11);
            return ds;
        }

        [Fact]
        public void The_snapshot_reads_the_five_result_sets()
        {
            var s = EntitlementSnapshot.From(EntitlementData())!;
            Assert.True(s.Limited);
            Assert.False(s.OverUserLimit);
            Assert.True(s.IsOn("newdashboard"));
            Assert.False(s.IsOn("Beta"));
            Assert.Equal(3, s.Features["SERVICE"]["MaxBranches"]);
            Assert.Equal(Today.AddDays(14), s.Plans.Single().EndsOn);
            Assert.Contains(11, s.AdminUserIds);
            Assert.True(s.ToDto().ShowAds);
            Assert.Null(EntitlementSnapshot.From(new DataSet()));
        }

        private sealed class CountingStore : IEntitlementStore
        {
            public int Reads;
            public bool Fail;
            public Task<EntitlementSnapshot?> LoadAsync(int companyId)
            {
                Reads++;
                if (Fail) throw new InvalidOperationException("Could not find stored procedure 'sp_Company_GetEntitlement'");
                return Task.FromResult<EntitlementSnapshot?>(new EntitlementSnapshot { CompanyId = companyId });
            }
        }

        [Fact]
        public async Task The_snapshot_is_read_once_per_half_minute_and_again_after_a_change()
        {
            var now = new DateTime(2026, 12, 8, 10, 0, 0, DateTimeKind.Utc);
            var cache = new EntitlementCache(() => now);
            var store = new CountingStore();
            var service = new EntitlementService(store, cache, new TenantContext { CompanyId = 7 }, NullLogger<EntitlementService>.Instance);

            await service.GetAsync(7);
            await service.GetAsync(7);
            Assert.Equal(1, store.Reads);

            service.Invalidate(7);
            await service.GetAsync(7);
            Assert.Equal(2, store.Reads);

            now = now.Add(EntitlementService.CacheFor).AddSeconds(1);
            await service.GetAsync(7);
            Assert.Equal(3, store.Reads);
        }

        [Fact]
        public async Task An_unreadable_entitlement_limits_nothing_and_is_not_asked_on_every_request()
        {
            var store = new CountingStore { Fail = true };
            var service = new EntitlementService(store, new EntitlementCache(), new TenantContext { CompanyId = 7 }, NullLogger<EntitlementService>.Instance);
            Assert.Null(await service.GetAsync(7));
            Assert.Null(await service.GetAsync(7));
            Assert.Equal(1, store.Reads);
            Assert.False(await service.IsOnAsync("NewDashboard"));
        }

        // ── rules ────────────────────────────────────────────────────────

        [Fact]
        public void Subscription_rules_refuse_what_the_procedure_would_refuse()
        {
            SetSubscriptionRequest R(string mode, DateTime? ends, string? cycle = null) =>
                new() { CompanyId = 1, ModuleId = 1, PlanId = 2, Mode = mode, EndsOn = ends, BillingCycle = cycle };
            Assert.Null(SubscriptionRules.SubscriptionProblem(R("Trial", Today.AddDays(14)), Today));
            Assert.Null(SubscriptionRules.SubscriptionProblem(R("Paid", Today.AddYears(1), "Yearly"), Today));
            Assert.Null(SubscriptionRules.SubscriptionProblem(R("Free", null), Today));
            Assert.NotNull(SubscriptionRules.SubscriptionProblem(R("Trial", Today), Today));                 // not after today
            Assert.NotNull(SubscriptionRules.SubscriptionProblem(R("Paid", Today.AddMonths(1)), Today));      // no cycle
            Assert.NotNull(SubscriptionRules.SubscriptionProblem(R("Trial", Today.AddDays(400)), Today));     // over a year
            Assert.NotNull(SubscriptionRules.SubscriptionProblem(R("Gift", Today.AddDays(5)), Today));
            var badVer = R("Free", null); badVer.RowVer = "abc";
            Assert.NotNull(SubscriptionRules.SubscriptionProblem(badVer, Today));
        }

        [Fact]
        public void Extra_users_need_a_date_and_a_reason_is_required_for_changes()
        {
            Assert.Null(SubscriptionRules.LicensesProblem(new SetLicensesRequest { CompanyId = 1, PurchasedUsers = 0 }, Today));
            Assert.Null(SubscriptionRules.LicensesProblem(new SetLicensesRequest { CompanyId = 1, PurchasedUsers = 3, ValidUntil = Today }, Today));
            Assert.NotNull(SubscriptionRules.LicensesProblem(new SetLicensesRequest { CompanyId = 1, PurchasedUsers = 3 }, Today));
            Assert.NotNull(SubscriptionRules.LicensesProblem(new SetLicensesRequest { CompanyId = 1, PurchasedUsers = -1 }, Today));
            Assert.NotNull(SubscriptionRules.ReasonProblem("  "));
            Assert.Null(SubscriptionRules.ReasonProblem("Paid by UPI"));
        }

        private static CreateTenantRequest Tenant() => new()
        {
            RequestKey = Guid.NewGuid(), CompanyName = "Kochi Motors", CompanyCode = "km-01", PartnerId = 1,
            OwnerEmail = "joseph.varghese@example.invalid",
            Products = new() { new CreateTenantProduct { ModuleId = 1, PlanId = 2, Mode = "Trial", EndsOn = Today.AddDays(14) } }
        };

        [Fact]
        public void The_create_tenant_form_is_checked_before_the_database()
        {
            Assert.Null(SubscriptionRules.CreateTenantProblem(Tenant(), Today));
            var noKey = Tenant(); noKey.RequestKey = Guid.Empty;
            var badCode = Tenant(); badCode.CompanyCode = "k m";
            var noMail = Tenant(); noMail.OwnerEmail = "joseph";
            var noApp = Tenant(); noApp.Products.Clear();
            var twice = Tenant(); twice.Products.Add(new CreateTenantProduct { ModuleId = 1, PlanId = 3, Mode = "Free" });
            var users = Tenant(); users.PurchasedUsers = 2;
            foreach (var bad in new[] { noKey, badCode, noMail, noApp, twice, users })
                Assert.NotNull(SubscriptionRules.CreateTenantProblem(bad, Today));
        }

        [Fact]
        public void Flags_referral_codes_and_branch_limits()
        {
            Assert.Null(SubscriptionRules.FlagProblem(new SaveFeatureFlagRequest { FlagKey = "Crm.NewBoard", Name = "New board", IsNew = true }));
            Assert.NotNull(SubscriptionRules.FlagProblem(new SaveFeatureFlagRequest { FlagKey = "new board", Name = "x", IsNew = true }));
            Assert.NotNull(SubscriptionRules.FlagProblem(new SaveFeatureFlagRequest { FlagKey = "Crm.NewBoard", Name = "x" }));   // edit without row version

            Assert.Equal("43B7JG6AR4", SubscriptionRules.CleanReferral(" 43b7jg6ar4 "));
            Assert.Null(SubscriptionRules.CleanReferral("x'; DROP"));
            Assert.Null(SubscriptionRules.CleanReferral(null));

            Assert.Null(SubscriptionRules.BranchLimitProblem(null, 10));   // not limited
            Assert.Null(SubscriptionRules.BranchLimitProblem(-1, 10));     // no limit
            Assert.Null(SubscriptionRules.BranchLimitProblem(3, 2));
            Assert.NotNull(SubscriptionRules.BranchLimitProblem(3, 3));
            Assert.True(SubscriptionRules.IsLimitError(51010) && SubscriptionRules.IsLimitError(51011) && !SubscriptionRules.IsLimitError(2627));
        }

        // ── endpoints ────────────────────────────────────────────────────

        [Theory]
        [InlineData(typeof(PlatformTenantsController), "api/sa/tenants", "tenants.view")]
        [InlineData(typeof(PlatformFlagsController), "api/sa/flags", "settings.manage")]
        public void The_platform_endpoints_take_only_platform_tokens_and_need_their_permission(Type controller, string route, string permission)
        {
            Assert.Equal(PlatformAuthDefaults.Scheme, controller.GetCustomAttribute<AuthorizeAttribute>()!.AuthenticationSchemes);
            Assert.NotNull(controller.GetCustomAttribute<PlatformConsoleAttribute>());
            Assert.Equal(route, controller.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.Contains(controller.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == permission);
            Assert.DoesNotContain(Actions(controller), m => m.GetCustomAttribute<AllowAnonymousAttribute>() != null);
        }

        [Theory]
        [InlineData(nameof(PlatformTenantsController.SetSubscription), "subscriptions.change", true)]
        [InlineData(nameof(PlatformTenantsController.CancelSubscription), "subscriptions.change", true)]
        [InlineData(nameof(PlatformTenantsController.SetLicenses), "subscriptions.change", true)]
        [InlineData(nameof(PlatformTenantsController.SetBillingState), "subscriptions.change", true)]
        [InlineData(nameof(PlatformTenantsController.PutOnPlans), "subscriptions.change", true)]
        [InlineData(nameof(PlatformTenantsController.Create), "tenants.create", true)]
        [InlineData(nameof(PlatformTenantsController.RenewOwnerInvite), "tenants.create", false)]
        [InlineData(nameof(PlatformTenantsController.SetPartner), "tenants.edit", false)]
        public void Each_change_has_its_permission_and_sensitive_ones_ask_for_the_code(string action, string permission, bool stepUp)
        {
            var method = typeof(PlatformTenantsController).GetMethod(action)!;
            Assert.Contains(method.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == permission);
            Assert.Equal(stepUp, method.GetCustomAttribute<PlatformStepUpAttribute>() != null);
        }

        [Fact]
        public void Flag_changes_ask_for_the_code()
        {
            Assert.All(Actions(typeof(PlatformFlagsController)).Where(m => m.GetCustomAttribute<HttpPostAttribute>() != null),
                m => Assert.NotNull(m.GetCustomAttribute<PlatformStepUpAttribute>()));
        }

        [Fact]
        public void The_owner_invitation_is_read_without_sign_in_and_accepted_signed_in()
        {
            var t = typeof(OwnerInviteController);
            Assert.Equal("api/auth/owner-invite", t.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.NotNull(t.GetMethod(nameof(OwnerInviteController.Get))!.GetCustomAttribute<AllowAnonymousAttribute>());
            Assert.NotNull(t.GetMethod(nameof(OwnerInviteController.Accept))!.GetCustomAttribute<AuthorizeAttribute>());
            Assert.NotNull(typeof(CompanyEntitlementController).GetCustomAttribute<AuthorizeAttribute>());
        }

        // ── the script ───────────────────────────────────────────────────

        private static string Proc(string sql, string name)
            => Regex.Match(sql, $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        [Fact]
        public void The_script_only_adds_is_safe_to_rerun_and_starts_switched_off()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION|INDEX|TRIGGER)\b", sql);
            Assert.DoesNotMatch(@"(?i)ALTER\s+TABLE\s+dbo\.\w+\s+ALTER\s+COLUMN", sql);
            foreach (var table in new[] { "CompanySubscriptions", "SubscriptionEvents", "CompanyLicenses", "LicenseEvents", "SubscriptionReminders",
                                          "FeatureFlags", "CompanyFeatureFlags", "TenantOwnerInvites", "TenantCreateRequests" })
                Assert.Contains($"IF OBJECT_ID('dbo.{table}') IS NULL", sql);
            foreach (var column in new[] { "Status", "BillingState", "EntitlementVersion" })
                Assert.Contains($"IF COL_LENGTH('dbo.Companies', '{column}') IS NULL", sql);
            // existing companies: nothing limited
            Assert.Contains("DEFAULT (N'Unassigned') WITH VALUES", sql);
            Assert.Contains("DEFAULT (N'Active') WITH VALUES", sql);
            Assert.Contains("VALUES (N'SubscriptionEnforcement', N'0')", sql);
        }

        [Fact]
        public void The_user_limit_holds_for_every_way_a_member_is_added_and_under_two_admins_at_once()
        {
            var sql = Script();
            Assert.Contains("CREATE OR ALTER TRIGGER dbo.TR_CompanyUsers_LicenseLimit ON dbo.CompanyUsers", sql);
            Assert.Contains("AFTER INSERT, UPDATE", sql);
            Assert.Contains("sp_getapplock", sql);
            Assert.Contains("WITH (READPAST)", sql);
            Assert.Contains("IF dbo.fn_Subscriptions_Enforced() = 0 RETURN;", sql);
            Assert.Contains("c.BillingState = N'Managed'", sql);
            Assert.Contains("THROW 51010", sql);
        }

        [Fact]
        public void Every_platform_save_writes_its_audit_row_inside_the_transaction()
        {
            var sql = Script();
            foreach (var proc in new[] { "sp_Subscription_Set", "sp_Subscription_Cancel", "sp_CompanyLicense_Set", "sp_Company_SetBillingState",
                                         "sp_Company_SetPartner", "sp_Platform_CreateTenant", "sp_OwnerInvite_Accept", "sp_OwnerInvite_Renew",
                                         "sp_FeatureFlag_Save", "sp_CompanyFeatureFlag_Set" })
            {
                var body = Proc(sql, proc);
                Assert.False(string.IsNullOrEmpty(body), proc);
                var audit = body.IndexOf("EXEC dbo.sp_PlatformAudit_Write", StringComparison.Ordinal);
                var commit = body.LastIndexOf("COMMIT TRANSACTION", StringComparison.Ordinal);
                Assert.True(audit > 0 && commit > audit, proc + " writes the audit row before COMMIT");
            }
        }

        [Fact]
        public void The_sweep_touches_only_Managed_companies_while_enforced_and_keeps_history()
        {
            var body = Proc(Script(), "sp_Subscription_Sweep");
            Assert.Contains("IF dbo.fn_Subscriptions_Enforced() = 0", body);
            Assert.Contains("c.BillingState = N'Managed'", body);
            Assert.Contains("N'EnteredGrace'", body);
            Assert.Contains("N'DroppedToFree'", body);
            Assert.Contains("NOT EXISTS (SELECT 1 FROM dbo.SubscriptionReminders", body);   // one reminder per date and step
        }

        [Fact]
        public void Tenant_creation_is_idempotent_and_stores_only_the_hash_of_the_invite()
        {
            var body = Proc(Script(), "sp_Platform_CreateTenant");
            Assert.Contains("FROM dbo.TenantCreateRequests WHERE RequestKey = @RequestKey", body);
            Assert.Contains("@InviteTokenHash", body);
            Assert.DoesNotContain("@InviteToken ", body);
            Assert.Contains("'Provisioning'", body);
            var accept = Proc(Script(), "sp_OwnerInvite_Accept");
            Assert.Contains("LOWER(Email) = LOWER(@Email)", accept);   // only the invited e-mail
            Assert.Contains("@Used IS NOT NULL", accept);              // single use
        }
    }
}
