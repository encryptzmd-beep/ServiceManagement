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
