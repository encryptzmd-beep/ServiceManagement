using System.Security.Claims;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using EncryptzAPI.Middleware;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// What the selected company may use (SaaS plan, Phase 3): its feature flags for every member,
    /// and for its administrators the plans, end dates and users used / licensed (the read-only
    /// Subscription page). Always answered, even when the company is over its user limit, so the
    /// screens can say why.
    /// </summary>
    [ApiController]
    [Route("api/company/entitlement")]
    [Authorize]
    public class CompanyEntitlementController : ControllerBase
    {
        private readonly IEntitlementService _entitlements;
        private readonly TenantContext _tenant;

        public CompanyEntitlementController(IEntitlementService entitlements, TenantContext tenant)
        {
            _entitlements = entitlements;
            _tenant = tenant;
        }

        [HttpGet]
        public async Task<IActionResult> Get()
        {
            var companyId = _tenant.CompanyId > 0 ? _tenant.CompanyId
                : int.TryParse(User.FindFirst("CompanyId")?.Value, out var id) ? id : 0;
            if (companyId <= 0) return Ok(ApiResponse<CompanyEntitlementDto>.Fail("Choose a company first."));

            var userId = int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : 0;
            var snapshot = await _entitlements.GetAsync(companyId);
            if (snapshot == null)
                return Ok(ApiResponse<CompanyEntitlementDto>.Ok(new CompanyEntitlementDto { BillingState = "Unassigned" }));

            var dto = snapshot.ToDto();
            dto.IsAdmin = snapshot.AdminUserIds.Contains(userId);
            if (!dto.IsAdmin)
            {
                // members see what the screens need, not the company's plans and user counts
                dto.Plans = new();
                dto.LicensedUsers = null;
                dto.LicensedBranches = null;
                dto.TierName = null;
                dto.UsedUsers = 0;
                dto.PurchasedUsers = 0;
                dto.LicensesValidUntil = null;
            }
            return Ok(ApiResponse<CompanyEntitlementDto>.Ok(dto));
        }
    }

    /// <summary>
    /// The owner's invitation of a tenant created on the platform. Reading it needs no sign-in (the
    /// page shows the company and the masked e-mail); accepting needs the owner signed in with the
    /// invited e-mail address.
    /// </summary>
    [ApiController]
    [Route("api/auth/owner-invite")]
    public class OwnerInviteController : ControllerBase
    {
        private readonly IOwnerInviteService _invites;

        public OwnerInviteController(IOwnerInviteService invites) => _invites = invites;

        [AllowAnonymous]
        [EnableRateLimiting(RateLimitPolicies.PublicLookup)]
        [HttpGet]
        public async Task<IActionResult> Get([FromQuery] string token) => Ok(await _invites.Get(token));

        [Authorize]
        [EnableRateLimiting(RateLimitPolicies.PublicLookup)]
        [HttpPost("accept")]
        public async Task<IActionResult> Accept([FromBody] OwnerInviteAcceptRequest req)
        {
            var userId = int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var id) ? id : 0;
            return Ok(await _invites.Accept(req?.Token ?? "", userId));
        }
    }
}

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// The company's own billing (SaaS plan, Phase 4), for its administrators: its GST invoices,
    /// its upgrade requests, and "Upgrade" / "Add users" requests to Encryptz or the partner.
    /// An invoice of another company is not found.
    /// </summary>
    [ApiController]
    [Route("api/company/billing")]
    [Authorize]
    public class CompanyBillingController : ControllerBase
    {
        private readonly ICompanyBillingService _billing;
        private readonly IPlatformBillingService _invoices;
        private readonly IEntitlementService _entitlements;
        private readonly TenantContext _tenant;
        private readonly IOnlinePaymentService _payments;

        public CompanyBillingController(ICompanyBillingService billing, IPlatformBillingService invoices,
            IEntitlementService entitlements, TenantContext tenant, IOnlinePaymentService payments)
        {
            _payments = payments;
            _billing = billing;
            _invoices = invoices;
            _entitlements = entitlements;
            _tenant = tenant;
        }

        /// <summary>The selected company and the caller, when the caller is one of its administrators.</summary>
        private async Task<(int CompanyId, int UserId)?> Admin()
        {
            var companyId = _tenant.CompanyId > 0 ? _tenant.CompanyId
                : int.TryParse(User.FindFirst("CompanyId")?.Value, out var id) ? id : 0;
            var userId = int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : 0;
            if (companyId <= 0 || userId <= 0) return null;
            var snapshot = await _entitlements.GetAsync(companyId);
            return snapshot != null && snapshot.AdminUserIds.Contains(userId) ? (companyId, userId) : null;
        }

        [HttpGet]
        public async Task<IActionResult> Get()
            => await Admin() is { } a ? Ok(await _billing.Page(a.CompanyId))
                : Ok(ApiResponse<CompanyBillingPage>.Fail("Only the company's administrators see its billing."));

        /// <summary>What can be paid online now, per application (MainDB 85).</summary>
        [HttpGet("pay")]
        public async Task<IActionResult> Pay()
            => await Admin() is { } a ? Ok(await _payments.TenantPage(a.CompanyId))
                : Ok(ApiResponse<PayTenantPage>.Fail("Only the administrators of the business can pay."));

        [HttpGet("invoices/{invoiceId:int}")]
        public async Task<IActionResult> Invoice(int invoiceId)
            => await Admin() is { } a ? Ok(await _invoices.Invoice(invoiceId, a.CompanyId))
                : Ok(ApiResponse<PlatformInvoice>.Fail("Only the company's administrators see its invoices."));

        [HttpPost("upgrade-requests")]
        public async Task<IActionResult> RequestUpgrade([FromBody] UpgradeRequestCreate req)
            => await Admin() is { } a ? Ok(await _billing.RequestUpgrade(a.CompanyId, a.UserId, req))
                : Ok(ApiResponse<int>.Fail("Only the company's administrators can ask for this."));
    }
}
