using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Platform console: tenants with their plans, user licenses and partner, and the Create Tenant
    /// wizard (SaaS plan, Phase 3). Reading needs tenants.view. Plans, licenses and the billing state
    /// need subscriptions.change and the e-mailed code; creating needs tenants.create and the code;
    /// a partner change needs tenants.edit. Each save writes its audit row in its procedure.
    /// </summary>
    [ApiController]
    [Route("api/sa/tenants")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("tenants.view")]
    public class PlatformTenantsController : ControllerBase
    {
        private readonly IPlatformTenantService _tenants;
        private readonly IPlatformBillingService _billing;
        private readonly IOnlinePaymentService _payments;

        public PlatformTenantsController(IPlatformTenantService tenants, IPlatformBillingService billing, IOnlinePaymentService payments)
        {
            _tenants = tenants;
            _billing = billing;
            _payments = payments;
        }

        [HttpGet]
        public async Task<IActionResult> List([FromQuery] PlatformTenantQuery query) => Ok(await _tenants.List(query));

        /// <summary>How many tenants each billing tab holds (MainDB 79).</summary>
        [HttpGet("counts")]
        public async Task<IActionResult> Counts([FromQuery] PlatformTenantQuery query) => Ok(await _tenants.Counts(query));

        [HttpGet("options")]
        public async Task<IActionResult> Options() => Ok(await _tenants.Options());

        [HttpGet("{companyId:int}")]
        public async Task<IActionResult> Get(int companyId) => Ok(await _tenants.Get(companyId));

        /// <summary>Address, billing details, members with their contacts, database and server (MainDB 71).
        /// The server, login and options only with tenants.database.</summary>
        [HttpGet("{companyId:int}/profile")]
        public async Task<IActionResult> Profile(int companyId)
            => Ok(await _tenants.Profile(companyId, HttpContext.Principal()?.Has("tenants.database") == true));

        [PlatformPermission("subscriptions.change")]
        [PlatformStepUp]
        [HttpPost("{companyId:int}/subscriptions/set")]
        public async Task<IActionResult> SetSubscription(int companyId, [FromBody] SetSubscriptionRequest req)
        {
            req.CompanyId = companyId;
            return Ok(await _tenants.SetSubscription(req, HttpContext.Caller()));
        }

        [PlatformPermission("subscriptions.change")]
        [PlatformStepUp]
        [HttpPost("{companyId:int}/subscriptions/cancel")]
        public async Task<IActionResult> CancelSubscription(int companyId, [FromBody] CancelSubscriptionRequest req)
            => Ok(await _tenants.CancelSubscription(companyId, req, HttpContext.Caller()));

        [PlatformPermission("subscriptions.change")]
        [PlatformStepUp]
        [HttpPost("{companyId:int}/licenses/set")]
        public async Task<IActionResult> SetLicenses(int companyId, [FromBody] SetLicensesRequest req)
        {
            req.CompanyId = companyId;
            return Ok(await _tenants.SetLicenses(req, HttpContext.Caller()));
        }

        [PlatformPermission("subscriptions.change")]
        [PlatformStepUp]
        [HttpPost("{companyId:int}/billing-state")]
        public async Task<IActionResult> SetBillingState(int companyId, [FromBody] SetBillingStateRequest req)
        {
            req.CompanyId = companyId;
            return Ok(await _tenants.SetBillingState(req, HttpContext.Caller()));
        }

        /// <summary>Put a tenant without plans on plans: every plan in one save (MainDB 74).</summary>
        [PlatformPermission("subscriptions.change")]
        [PlatformStepUp]
        [HttpPost("{companyId:int}/put-on-plans")]
        public async Task<IActionResult> PutOnPlans(int companyId, [FromBody] PutOnPlansRequest req)
        {
            req.CompanyId = companyId;
            return Ok(await _tenants.PutOnPlans(req, HttpContext.Caller()));
        }

        [PlatformPermission("tenants.edit")]
        [HttpPost("{companyId:int}/partner")]
        public async Task<IActionResult> SetPartner(int companyId, [FromBody] SetTenantPartnerRequest req)
        {
            req.CompanyId = companyId;
            return Ok(await _tenants.SetPartner(req, HttpContext.Caller()));
        }

        [PlatformPermission("tenants.create")]
        [PlatformStepUp]
        [HttpPost("create")]
        public async Task<IActionResult> Create([FromBody] CreateTenantRequest req)
        {
            // recording a payment or asking for one needs its own permission
            if (req?.Payment is { Way: "Received" or "Link" } && HttpContext.Principal()?.Has("payments.record") != true)
                return Ok(ApiResponse<CreateTenantResult>.Fail("You do not have the permission to record payments. Choose No payment now."));
            if (await _payments.CreateTenantProblem(req!) is { } problem) return Ok(ApiResponse<CreateTenantResult>.Fail(problem));
            var result = await _tenants.Create(req!, HttpContext.Caller());
            if (result is { Success: true, Data: { } made }) await _payments.AfterTenantCreated(req!, made, HttpContext.Caller());
            return Ok(result);
        }

        /// <summary>Status history, buyer details and upgrade requests of the tenant (Phase 4).</summary>
        [HttpGet("{companyId:int}/operations")]
        public async Task<IActionResult> Operations(int companyId) => Ok(await _billing.Operations(companyId));

        [PlatformPermission("subscriptions.extend")]
        [PlatformStepUp]
        [HttpPost("{companyId:int}/subscriptions/extend")]
        public async Task<IActionResult> Extend(int companyId, [FromBody] ExtendSubscriptionRequest req)
            => Ok(await _billing.Extend(companyId, req, HttpContext.Caller()));

        [PlatformPermission("tenants.suspend")]
        [PlatformStepUp]
        [HttpPost("{companyId:int}/status")]
        public async Task<IActionResult> SetStatus(int companyId, [FromBody] SetTenantStatusRequest req)
            => Ok(await _billing.SetStatus(companyId, req, HttpContext.Caller()));

        [PlatformPermission("tenants.create")]
        [HttpPost("{companyId:int}/owner-invite")]
        public async Task<IActionResult> RenewOwnerInvite(int companyId)
            => Ok(await _tenants.RenewOwnerInvite(companyId, HttpContext.Caller()));
    }

    /// <summary>
    /// Platform console: feature flags, switched on tenant by tenant (settings.manage). A new feature
    /// ships with its flag off; it is turned on for a test tenant, a few tenants, then everyone.
    /// </summary>
    [ApiController]
    [Route("api/sa/flags")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("settings.manage")]
    public class PlatformFlagsController : ControllerBase
    {
        private readonly IPlatformTenantService _tenants;

        public PlatformFlagsController(IPlatformTenantService tenants) => _tenants = tenants;

        [HttpGet]
        public async Task<IActionResult> List() => Ok(await _tenants.Flags());

        [PlatformStepUp]
        [HttpPost("save")]
        public async Task<IActionResult> Save([FromBody] SaveFeatureFlagRequest req)
            => Ok(await _tenants.SaveFlag(req, HttpContext.Caller()));

        [PlatformStepUp]
        [HttpPost("company")]
        public async Task<IActionResult> SetCompany([FromBody] SetCompanyFlagRequest req)
            => Ok(await _tenants.SetCompanyFlag(req, HttpContext.Caller()));
    }
}
