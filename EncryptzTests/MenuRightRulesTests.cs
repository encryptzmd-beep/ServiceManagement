using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using EncryptzBL.Infrastructure.User.Modules;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using System.Reflection;
using Xunit;

namespace EncryptzTests
{
    public class MenuRightRulesTests
    {
        private static MenuRightRow Row(bool view = true, bool create = false, bool edit = false, bool delete = false)
            => new("sales/orders", view, create, edit, delete);

        [Theory]
        [InlineData("/Sales/Orders/", "sales/orders")]
        [InlineData("sales/orders", "sales/orders")]
        [InlineData(null, "")]
        public void Paths_compare_the_same(string? given, string expected)
            => Assert.Equal(expected, MenuRightRules.NormalizePath(given));

        [Theory]
        [InlineData("/crm/leads", "CRM")]
        [InlineData("/consultancy/postings", "JOBCONSULTANCY")]
        [InlineData("sales/orders", "SALES")]
        [InlineData("/sales/quotations", "SALES")]
        [InlineData("sales/customers", "SALES")]
        [InlineData("sales/reports/gst", "SALES")]
        [InlineData("sales/despatch", "SUPPLYCHAIN")]
        [InlineData("sales/reports/pending", "SUPPLYCHAIN")]
        [InlineData("/products", "SUPPLYCHAIN")]
        [InlineData("/spare-parts", "SUPPLYCHAIN")]
        [InlineData("sales/warranty", "SERVICE")]
        [InlineData("/technicians/spare-requests", "SERVICE")]
        [InlineData("/complaints/list", "SERVICE")]
        public void A_path_belongs_to_its_module(string path, string module)
            => Assert.Equal(module, MenuRightRules.ModuleOf(path));

        [Fact]
        public void A_missing_row_or_no_view_is_no_right()
        {
            Assert.False(MenuRightRules.Has(null, MenuRightKind.Create));
            Assert.False(MenuRightRules.Has(Row(view: false, create: true), MenuRightKind.Create));
        }

        [Fact]
        public void Each_right_is_its_own()
        {
            Assert.True(MenuRightRules.Has(Row(create: true), MenuRightKind.Create));
            Assert.False(MenuRightRules.Has(Row(create: true), MenuRightKind.Edit));
            Assert.False(MenuRightRules.Has(Row(edit: true), MenuRightKind.Delete));
        }

        [Fact]
        public void Save_needs_create_for_new_edit_for_existing_and_both_when_unknown()
        {
            Assert.True(MenuRightRules.Has(Row(create: true), MenuRightKind.Save, isNewRecord: true));
            Assert.False(MenuRightRules.Has(Row(create: true), MenuRightKind.Save, isNewRecord: false));
            Assert.False(MenuRightRules.Has(Row(create: true), MenuRightKind.Save));
            Assert.True(MenuRightRules.Has(Row(create: true, edit: true), MenuRightKind.Save));
        }

        [Theory]
        [InlineData("SalesController")]
        [InlineData("CrmController")]
        [InlineData("ConsultancyController")]
        [InlineData("OwnCandidatesController")]
        [InlineData("CompanyJobsController")]
        [InlineData("ProductMasterController")]
        [InlineData("SparePartController")]
        [InlineData("TechnicianController")]
        [InlineData("ScheduleController")]
        [InlineData("PaymentsController")]
        public void Every_change_of_a_module_needs_a_right(string controller)
        {
            var type = typeof(MenuRightAttribute).Assembly.GetTypes().Single(t => t.Name == controller);
            var open = type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                .Where(m => m.GetCustomAttributes<HttpMethodAttribute>().Any(h => h.HttpMethods.Any(v => v != "GET")))
                .Where(m => m.GetCustomAttribute<MenuRightAttribute>() == null)
                .Select(m => m.Name)
                .ToList();
            Assert.Empty(open);
        }

        private sealed class FakeRights : IMenuRightsService
        {
            private readonly UserMenuRights _rights;
            public FakeRights(UserMenuRights rights) => _rights = rights;
            public Task<UserMenuRights> GetRights(int userId, int companyId, string moduleKey, bool isPlatformAdmin, int? locationId = null) => Task.FromResult(_rights);
        }

        [MenuRight("/crm/campaigns", MenuRightKind.Edit)]
        private void Action() { }

        [MenuRight("/crm/campaigns", MenuRightKind.Edit, OrMenuPath = "/crm/leads")]
        private void ActionOr() { }

        private static async Task<(ActionExecutingContext ctx, bool nextCalled)> Run(UserMenuRights rights, string action = "Action")
        {
            var attr = typeof(MenuRightRulesTests).GetMethod(action, BindingFlags.NonPublic | BindingFlags.Instance)!.GetCustomAttribute<MenuRightAttribute>()!;
            var http = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim("CompanyId", "7"), new Claim(ClaimTypes.NameIdentifier, "5") }, "test"))
            };
            var descriptor = new ActionDescriptor { EndpointMetadata = new List<object> { attr } };
            var actionContext = new ActionContext(http, new RouteData(), descriptor);
            var ctx = new ActionExecutingContext(actionContext, new List<IFilterMetadata>(), new Dictionary<string, object?>(), new object());
            var called = false;
            await new MenuRightFilter(new FakeRights(rights)).OnActionExecutionAsync(ctx, () =>
            {
                called = true;
                return Task.FromResult(new ActionExecutedContext(actionContext, new List<IFilterMetadata>(), new object()));
            });
            return (ctx, called);
        }

        private static readonly IReadOnlyDictionary<string, MenuRightRow> NoRows = new Dictionary<string, MenuRightRow>();
        private const string OutsideMessage = "This screen is not in your plan. Ask your administrator to upgrade.";

        [Fact]
        public async Task Tenant_admin_is_refused_outside_the_plan()
        {
            var (ctx, called) = await Run(new UserMenuRights(true, NoRows, new HashSet<string> { "crm/campaigns" }));
            Assert.False(called);
            var result = Assert.IsType<ObjectResult>(ctx.Result);
            Assert.Equal(403, result.StatusCode);
            Assert.Equal(OutsideMessage, result.Value!.GetType().GetProperty("message")!.GetValue(result.Value));
        }

        [Fact]
        public async Task Platform_admin_is_not_refused()
        {
            var (ctx, called) = await Run(new UserMenuRights(true, NoRows, new HashSet<string>()));
            Assert.True(called);
            Assert.Null(ctx.Result);
        }

        [Fact]
        public async Task Inside_the_plan_the_role_still_decides()
        {
            var rows = new Dictionary<string, MenuRightRow> { ["crm/campaigns"] = new("crm/campaigns", true, true, false, false) };
            var (ctx, called) = await Run(new UserMenuRights(false, rows, new HashSet<string> { "sales/orders" }));
            Assert.False(called);
            var result = Assert.IsType<ObjectResult>(ctx.Result);
            Assert.Equal(403, result.StatusCode);
            Assert.Equal("You do not have permission for this action. Ask your administrator.", result.Value!.GetType().GetProperty("message")!.GetValue(result.Value));
        }

        private static Dictionary<string, MenuRightRow> Granted(string path) => new() { [path] = new(path, true, false, true, false) };

        [Fact]
        public async Task An_alternative_path_inside_the_plan_allows_when_the_primary_is_outside()
        {
            var (ctx, called) = await Run(new UserMenuRights(false, Granted("crm/leads"), new HashSet<string> { "crm/campaigns" }), "ActionOr");
            Assert.True(called);
            Assert.Null(ctx.Result);
        }

        [Fact]
        public async Task An_alternative_outside_the_plan_does_not_give_the_only_grant()
        {
            var (ctx, called) = await Run(new UserMenuRights(false, Granted("crm/leads"), new HashSet<string> { "crm/leads" }), "ActionOr");
            Assert.False(called);
            var result = Assert.IsType<ObjectResult>(ctx.Result);
            Assert.Equal("You do not have permission for this action. Ask your administrator.", result.Value!.GetType().GetProperty("message")!.GetValue(result.Value));
        }

        [Fact]
        public async Task Both_paths_outside_the_plan_give_the_plan_message()
        {
            var (ctx, called) = await Run(new UserMenuRights(true, NoRows, new HashSet<string> { "crm/campaigns", "crm/leads" }), "ActionOr");
            Assert.False(called);
            var result = Assert.IsType<ObjectResult>(ctx.Result);
            Assert.Equal(OutsideMessage, result.Value!.GetType().GetProperty("message")!.GetValue(result.Value));
        }
    }
}
