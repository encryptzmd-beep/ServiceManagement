using System.Reflection;
using System.Security.Claims;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace EncryptzTests
{
    /// <summary>SaaS plan, Phase 7: support access (MainDB 55).</summary>
    public class SupportAccessTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "55_Support_Access.sql"));

        private static string Proc(string name)
            => Regex.Match(Script(), $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        private static readonly DateTime Ends = new(2026, 12, 8, 18, 30, 0);
        private static SupportSession Session(string mode = "ReadOnly") => new(12, 3, mode, 7, "Arjun Menon", Ends);

        private static ClaimsPrincipal Principal(IEnumerable<Claim> claims)
            => new(new ClaimsIdentity(claims.Append(new Claim("CompanyId", "3")), "test"));

        // ── the rules ────────────────────────────────────────────────────

        [Fact]
        public void Access_is_read_only_or_full_for_1_to_24_hours()
        {
            Assert.Null(SupportAccessRules.GrantProblem("ReadOnly", 1));
            Assert.Null(SupportAccessRules.GrantProblem("Full", 24));
            Assert.NotNull(SupportAccessRules.GrantProblem("Full", 0));
            Assert.NotNull(SupportAccessRules.GrantProblem("Full", 25));
            Assert.NotNull(SupportAccessRules.GrantProblem("Admin", 2));
        }

        [Fact]
        public void A_code_is_random_url_safe_and_only_its_hash_is_kept()
        {
            var a = SupportAccessRules.NewCode();
            Assert.True(SupportAccessRules.LooksLikeCode(a));
            Assert.NotEqual(a, SupportAccessRules.NewCode());
            Assert.Equal(32, SupportAccessRules.Hash(a).Length);
            Assert.False(SupportAccessRules.LooksLikeCode("short"));
            Assert.False(SupportAccessRules.LooksLikeCode(new string('a', 42) + "/"));
        }

        [Fact]
        public void A_session_goes_into_the_token_and_comes_back_whole()
        {
            var back = SupportSession.From(Principal(Session("Full").Claims()));
            Assert.Equal(Session("Full"), back);
            Assert.False(back!.ReadOnly);
            Assert.True(SupportSession.From(Principal(Session().Claims()))!.ReadOnly);
            Assert.Null(SupportSession.From(Principal(Array.Empty<Claim>())));
        }

        [Fact]
        public void A_damaged_support_token_is_still_a_support_token_but_has_no_session()
        {
            var claims = Session().Claims().Where(c => c.Type != SupportSession.GrantClaim);
            var user = Principal(claims);
            Assert.True(SupportSession.IsSupport(user));
            Assert.Null(SupportSession.From(user));
            Assert.Null(SupportSession.From(Principal(Session().Claims().Select(c => c.Type == SupportSession.ModeClaim ? new Claim(c.Type, "Owner") : c))));
        }

        [Theory]
        [InlineData("GET", "/api/complaints", true)]
        [InlineData("POST", "/api/complaints", false)]
        [InlineData("PUT", "/api/company-access/print-settings", false)]
        [InlineData("DELETE", "/api/complaints/4", false)]
        [InlineData("POST", "/api/auth/set-scope", true)]
        [InlineData("POST", "/api/auth/select-company", true)]
        [InlineData("POST", "/api/notifications/read", false)]
        public void A_read_only_session_saves_nothing(string method, string path, bool passes)
        {
            Assert.Equal(passes, SupportAccessRules.Refusal(Session(), method, path) == null);
            Assert.Null(SupportAccessRules.Refusal(Session("Full"), method, path));
        }

        [Fact]
        public void Outside_the_applications_only_company_pages_and_nothing_personal()
        {
            Assert.True(SupportAccessRules.AllowedOutside("AuthController", "SetScope", "POST"));
            Assert.True(SupportAccessRules.AllowedOutside("CompanyAccessController", "SavePrintSettings", "PUT"));
            Assert.True(SupportAccessRules.AllowedOutside("CompanyEntitlementController", "Get", "GET"));
            Assert.False(SupportAccessRules.AllowedOutside("CompanyBillingController", "RequestUpgrade", "POST"));
            Assert.False(SupportAccessRules.AllowedOutside("CompanySupportAccessController", "Grant", "POST"));
            Assert.False(SupportAccessRules.AllowedOutside("CompanySupportController", "Create", "POST"));
            Assert.False(SupportAccessRules.AllowedOutside("NotificationsController", "GetMine", "GET"));
            Assert.True(SupportAccessRules.AllowedOutside("NotificationsController", "Banners", "GET"));
            foreach (var personal in new[] { "WalletController", "MessagesController", "JobsController", "VerificationController", "OwnerInviteController" })
                Assert.False(SupportAccessRules.AllowedOutside(personal, "Get", "GET"));
            foreach (var own in new[] { "ChangePassword", "ChangeMyPassword", "UpdateMyProfile", "GetMyProfile", "AcceptInvitation", "CreateCompany", "SaveUser", "InviteUser", "Login" })
                Assert.False(SupportAccessRules.AllowedOutside("AuthController", own, "POST"));
        }

        [Fact]
        public void Every_controller_and_action_named_for_support_exists()
        {
            var api = typeof(AuthController).Assembly;
            foreach (var (controller, actions) in SupportAccessRules.Outside)
            {
                var type = api.GetTypes().SingleOrDefault(t => t.Name == controller);
                Assert.True(type != null, controller);
                foreach (var a in actions ?? Array.Empty<string>())
                    if (a != SupportAccessRules.Read) Assert.True(type!.GetMethod(a) != null, $"{controller}.{a}");
            }
        }

        // ── the middleware ───────────────────────────────────────────────

        private sealed class FakeAccess : ISupportAccessService
        {
            public SupportAccessCheck? Answer;
            public readonly List<(string Method, string Path, int Status)> Logged = new();
            public Task<SupportAccessCheck?> Check(int grantId) => Task.FromResult(Answer);
            public Task Log(SupportSession s, string method, string path, int statusCode) { Logged.Add((method, path, statusCode)); return Task.CompletedTask; }
            public Task<ApiResponse<SupportAccessView>> ForCompany(int companyId, bool withHistory, bool forTenant = false) => throw new NotSupportedException();
            public Task<ApiResponse<int>> Grant(int companyId, int userId, SupportAccessGrantRequest req) => throw new NotSupportedException();
            public Task<ApiResponse<int>> End(int companyId, int userId) => throw new NotSupportedException();
            public Task<ApiResponse<string>> Open(int companyId, PlatformCaller caller) => throw new NotSupportedException();
            public Task<SupportAccessRedeemed?> Redeem(string code) => throw new NotSupportedException();
            public Task<(ApiResponse<string> Result, List<SupportAccessAdmin> Admins)> Override(int companyId, SupportAccessOverrideRequest req, PlatformCaller caller) => throw new NotSupportedException();
            public Task<bool> OverrideOn() => Task.FromResult(false);
        }

        private static async Task<(HttpContext Ctx, bool Called)> Run(FakeAccess access, string method, string path, IEnumerable<Claim> claims)
        {
            var ctx = new DefaultHttpContext { User = Principal(claims) };
            ctx.Request.Method = method;
            ctx.Request.Path = path;
            ctx.Response.Body = new MemoryStream();
            var called = false;
            await new SupportSessionMiddleware(c => { called = true; c.Response.StatusCode = 200; return Task.CompletedTask; },
                NullLogger<SupportSessionMiddleware>.Instance).InvokeAsync(ctx, access);
            return (ctx, called);
        }

        private static SupportAccessCheck Active(int company = 3) => new() { GrantId = 12, CompanyId = company, Mode = "ReadOnly", IsActive = true };

        [Fact]
        public async Task A_session_goes_on_only_while_the_access_is_on_for_its_company()
        {
            var access = new FakeAccess { Answer = Active() };
            var (ok, called) = await Run(access, "GET", "/api/complaints", Session().Claims());
            Assert.True(called);
            Assert.Equal(("GET", "/api/complaints", 200), access.Logged.Single());

            foreach (var answer in new[] { null, new SupportAccessCheck { GrantId = 12, CompanyId = 3, IsActive = false }, Active(company: 4) })
            {
                var (ctx, next) = await Run(new FakeAccess { Answer = answer }, "GET", "/api/complaints", Session().Claims());
                Assert.False(next);
                Assert.Equal(401, ctx.Response.StatusCode);
            }
        }

        [Fact]
        public async Task A_write_of_a_read_only_session_is_refused_and_logged()
        {
            var access = new FakeAccess { Answer = Active() };
            var (ctx, called) = await Run(access, "POST", "/api/complaints", Session().Claims());
            Assert.False(called);
            Assert.Equal(EntitlementGate.Locked, ctx.Response.StatusCode);
            Assert.Equal(("POST", "/api/complaints", EntitlementGate.Locked), access.Logged.Single());
        }

        [Fact]
        public async Task Other_tokens_pass_without_a_check_or_a_log()
        {
            var access = new FakeAccess();
            var (_, called) = await Run(access, "POST", "/api/complaints", new[] { new Claim("TenantUserId", "4") });
            Assert.True(called);
            Assert.Empty(access.Logged);
        }

        [Fact]
        public async Task A_support_session_is_not_counted_as_tenant_activity()
        {
            var tracker = new CompanyActivityTracker();
            var services = new ServiceCollection().AddScoped(_ => new TenantContext { CompanyId = 3, MainUserId = 4 }).BuildServiceProvider();
            var ctx = new DefaultHttpContext { RequestServices = services.CreateScope().ServiceProvider, User = Principal(Session().Claims()) };
            ctx.Request.Method = "GET";
            ctx.Request.Path = "/api/complaints";
            await new CompanyActivityMiddleware(_ => Task.CompletedTask, tracker).InvokeAsync(ctx);
            Assert.Empty(tracker.Drain(DateTime.UtcNow.AddMinutes(330)));
        }

        [Fact]
        public void The_session_is_checked_after_the_tenant_and_before_the_entitlement_and_the_counter()
        {
            var program = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Program.cs"));
            int At(string s) => program.IndexOf(s, StringComparison.Ordinal);
            Assert.True(At("UseMiddleware<TenantResolutionMiddleware>") < At("UseMiddleware<SupportSessionMiddleware>"));
            Assert.True(At("UseMiddleware<SupportSessionMiddleware>") < At("UseMiddleware<EntitlementMiddleware>"));
            Assert.Contains("options.Filters.Add<SupportBoundaryFilter>()", program);
        }

        // ── the controllers and the script ───────────────────────────────

        [Fact]
        public void Opening_a_tenant_needs_tenants_support_and_the_code()
        {
            var t = typeof(PlatformSupportAccessController);
            Assert.Equal("api/sa/support-access", t.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.NotNull(t.GetCustomAttribute<PlatformConsoleAttribute>());
            var open = t.GetMethod(nameof(PlatformSupportAccessController.Open))!;
            Assert.Contains(open.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == "tenants.support");
            Assert.NotNull(open.GetCustomAttribute<PlatformStepUpAttribute>());
            Assert.Contains(t.GetMethod(nameof(PlatformSupportAccessController.Get))!.GetCustomAttributes<PlatformPermissionAttribute>(), p => p.Permission == "tenants.view");
            Assert.Equal("api/company/support-access", typeof(CompanySupportAccessController).GetCustomAttribute<RouteAttribute>()!.Template);
        }

        [Fact]
        public void The_script_only_adds_and_a_code_opens_one_tab_once()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION|INDEX|TRIGGER|DATABASE)\b", sql);
            Assert.Contains("OBJECT_ID('dbo.SupportTickets') IS NULL", sql);
            var redeem = Proc("sp_SupportAccess_Redeem");
            Assert.Contains("UsedAt IS NULL AND ExpiresAt > @Now", redeem);
            Assert.Contains("g.EndedAt IS NULL AND g.EndsAt > @Now", redeem);
            Assert.Contains("DATEADD(MINUTE, 2, @Now)", Proc("sp_SupportAccess_Open"));
            Assert.Contains("'tenant.support.open'", Proc("sp_SupportAccess_Open"));
            Assert.Contains("INSERT INTO dbo.Notifications", Proc("sp_SupportAccess_Open"));
            Assert.Contains("BETWEEN 1 AND 24", Proc("sp_SupportAccess_Grant"));
            Assert.Contains("EndReason = N'Replaced'", Proc("sp_SupportAccess_Grant"));
        }
    }
}
