using System.Reflection;
using System.Security.Claims;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Xunit;

namespace EncryptzTests
{
    public class ModuleBoundaryFilterTests
    {
        private static AuthorizationFilterContext Context(object[] metadata, params Claim[] claims)
        {
            var http = new DefaultHttpContext();
            if (claims.Length > 0)
                http.User = new ClaimsPrincipal(new ClaimsIdentity(claims, "test"));

            var descriptor = new ActionDescriptor { EndpointMetadata = metadata.ToList() };
            return new AuthorizationFilterContext(
                new ActionContext(http, new RouteData(), descriptor), new List<IFilterMetadata>());
        }

        private static readonly object[] ServiceEndpoint = { new AppModuleAttribute("SERVICE") };

        [Fact]
        public void A_technician_can_be_added_from_the_despatch_page()
        {
            // Supply Chain › Despatch › Assign a technician › New technician
            var create = typeof(TechnicianController).GetMethod("Create")!;
            var module = create.GetCustomAttributes<AppModuleAttribute>().Last();
            Assert.True(module.Accepts("SUPPLYCHAIN"));
            Assert.True(module.Accepts("SERVICE"));
            Assert.Equal("/technicians/list", create.GetCustomAttribute<MenuRightAttribute>()!.MenuPath);
        }

        [Fact]
        public void The_job_card_can_be_shared_from_the_despatch_page()
        {
            // Supply Chain › Despatch › View Installation Job › Technicians › PDF / Share Job Card
            var module = typeof(TechnicianController).GetMethod("GetJobCard")!.GetCustomAttributes<AppModuleAttribute>().Last();
            Assert.True(module.Accepts("SUPPLYCHAIN"));
            Assert.True(module.Accepts("SERVICE"));
        }

        [Fact]
        public void A_token_for_the_module_passes()
        {
            var context = Context(ServiceEndpoint,
                new Claim("TenantKey", "K"), new Claim("ModuleKey", "service"), new Claim(ClaimTypes.Role, "Technician"));

            new ModuleBoundaryFilter().OnAuthorization(context);

            Assert.Null(context.Result);
        }

        [Theory]
        [InlineData("")]
        [InlineData("SALES")]
        public void A_token_for_no_module_or_another_module_is_refused(string moduleKey)
        {
            var context = Context(ServiceEndpoint,
                new Claim("TenantKey", "K"), new Claim("ModuleKey", moduleKey), new Claim(ClaimTypes.Role, "Admin"));

            new ModuleBoundaryFilter().OnAuthorization(context);

            var result = Assert.IsType<ObjectResult>(context.Result);
            Assert.Equal(StatusCodes.Status403Forbidden, result.StatusCode);
        }

        [Fact]
        public void A_token_issued_before_modules_existed_passes()
        {
            var context = Context(ServiceEndpoint,
                new Claim("ProjectKey", "C001-P001"), new Claim(ClaimTypes.Role, "Technician"));

            new ModuleBoundaryFilter().OnAuthorization(context);

            Assert.Null(context.Result);
        }

        [Theory]
        [InlineData("SALES", true)]
        [InlineData("crm", true)]
        [InlineData("SERVICE", false)]
        public void An_endpoint_of_several_modules_accepts_each_of_them(string moduleKey, bool accepted)
        {
            var context = Context(new object[] { new AppModuleAttribute("SUPPLYCHAIN"), new AppModuleAttribute("CRM", "SALES") },
                new Claim("TenantKey", "K"), new Claim("ModuleKey", moduleKey), new Claim(ClaimTypes.Role, "Admin"));

            new ModuleBoundaryFilter().OnAuthorization(context);

            Assert.Equal(accepted, context.Result == null);
        }

        [Fact]
        public void Customers_and_anonymous_callers_are_not_checked_here()
        {
            var customer = Context(ServiceEndpoint, new Claim("TenantKey", "K"), new Claim(ClaimTypes.Role, "Customer"));
            new ModuleBoundaryFilter().OnAuthorization(customer);
            Assert.Null(customer.Result);

            var anonymous = Context(ServiceEndpoint);
            new ModuleBoundaryFilter().OnAuthorization(anonymous);
            Assert.Null(anonymous.Result);
        }

        [Fact]
        public void Endpoints_without_a_module_are_not_checked()
        {
            var context = Context(Array.Empty<object>(), new Claim("TenantKey", "K"), new Claim("ModuleKey", ""));

            new ModuleBoundaryFilter().OnAuthorization(context);

            Assert.Null(context.Result);
        }

        [Fact]
        public void Every_business_controller_declares_its_module()
        {
            // JobsController is a personal application: it works without a company, on the
            // Personal DB, so it has no module of a company to declare (see MainIdentity).
            // JobPostingsController is the same application. CompanyJobsController is the first
            // page of Job Consultancy; it works on the Personal DB with the company-stage token
            // (no branch, no company database), so HiringAccess checks the subscription and the
            // access on every call instead of the module claim of a scoped token.
            var controlPlane = new[]
            {
                "AuthController", "CompanyController", "PlatformController", "WeatherForecastController",
                "CompanyAccessController", // Users & Roles belong to the company, outside every module
                "MenuRightsController", // the caller's own rights, asked per module by the screens
                "JobsController", "JobPostingsController", "CompanyJobsController", "VerificationController", "ConsultancyController", "NotificationsController",
                "LoginAdsController",  // the sign-in page, before anyone has a company
                "PublicJobsController", // the public job pages: no login, no company
                "PublicProfilesController", // a profile a person shared: no login, no company
                "MessagesController",  // a person and a company: the Personal DB, HiringAccess on the company side
                "OwnCandidatesController", // Job Consultancy: HiringAccess on every call, as ConsultancyController
                "WalletController", // credits and invites of a person: the main database, no company
                "PlatformAuthController", "PlatformUsersController", // the platform console: own scheme, no company
                "PlatformConsoleAdminController", "PlatformConsoleVerificationController", "PlatformDocsController",
                "PlatformCatalogueController", "PlatformPartnersController",
                "PlatformTenantsController", "PlatformFlagsController", // the platform console: tenants, plans, flags
                "CompanyEntitlementController", "OwnerInviteController", // the company's plans and flags; an owner's invitation, before a company is chosen
                "PlatformOperationsController", "PlatformBillingController", // the platform console: dashboard, payments, invoices
                "PlatformOverviewController", // the platform console: Overview dashboard (MainDB 69)
                "PlatformNotificationsController", // the platform console: a platform user's own support notifications (MainDB 77)
                "CompanyBillingController", // the company's own invoices and upgrade requests (any application)
                "OnlinePaymentsController", "PaymentLinkController", "RazorpayWebhookController", "PlatformOnlinePaymentsController", // paying for the plans (MainDB 85): checked per tenant, by link, by signature, in the console
                "PlatformScriptsController", // the platform console: company database scripts
                "PlatformTenantDeleteController", "PlatformBroadcastsController", "PlatformMaintenanceController", "PlatformAdsController", // the platform console: delete, broadcasts, maintenance, ads
                "PlatformHealthController", // the platform console: errors and alerts
                "PlatformTenantHealthController", // the platform console: tenant health and usage
                "PlatformBackupsController", // the platform console: scheduled backups and restore
                "PlatformDbMaintenanceController", // the platform console: company database maintenance
                "PlatformReportsController", // the platform console: Reports (MainDB 83)
                "PlatformHsnController", // the platform console: the standard HSN / SAC list (MainDB 109), no company
                "CompanySupportController", "PlatformSupportController", // Help of every application, and its platform queue
                "CompanySupportAccessController", "PlatformSupportAccessController", // support access: given by the company, opened from the console
                "CompanyOnboardingController", "PlatformOnboardingController" // the getting-started checklist of every application
            };

            var untagged = typeof(AuthController).Assembly.GetTypes()
                .Where(t => typeof(ControllerBase).IsAssignableFrom(t) && !t.IsAbstract)
                .Where(t => !controlPlane.Contains(t.Name))
                .Where(t => t.GetCustomAttribute<AppModuleAttribute>() == null)
                .Select(t => t.Name)
                .OrderBy(n => n)
                .ToList();

            Assert.Empty(untagged);
        }

        [Fact]
        public void A_token_with_neither_key_claim_is_refused_on_a_module_endpoint()
        {
            var context = Context(ServiceEndpoint, new Claim(ClaimTypes.Role, "Admin"));

            new ModuleBoundaryFilter().OnAuthorization(context);

            var result = Assert.IsType<ObjectResult>(context.Result);
            Assert.Equal(StatusCodes.Status403Forbidden, result.StatusCode);
        }

        [Fact]
        public void Endpoints_that_allow_anonymous_are_not_checked()
        {
            var context = Context(new object[] { new AppModuleAttribute("SERVICE"), new AllowAnonymousAttribute() },
                new Claim("TenantKey", "K"), new Claim("ModuleKey", ""), new Claim(ClaimTypes.Role, "Admin"));

            new ModuleBoundaryFilter().OnAuthorization(context);

            Assert.Null(context.Result);
        }

        [Fact]
        public void Every_module_controller_requires_a_login()
        {
            var open = typeof(AuthController).Assembly.GetTypes()
                .Where(t => typeof(ControllerBase).IsAssignableFrom(t) && !t.IsAbstract)
                .Where(t => t.GetCustomAttribute<AppModuleAttribute>() != null)
                .Where(t => t.GetCustomAttribute<AuthorizeAttribute>() == null)
                .Select(t => t.Name)
                .OrderBy(n => n)
                .ToList();

            Assert.Empty(open);
        }
    }
}
