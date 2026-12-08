using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// The getting-started checklist of the selected company (SaaS plan, Phase 7, MainDB 56), for its
    /// administrators: five steps worked out from the company's data; Hide stops the strip.
    /// </summary>
    [ApiController]
    [Route("api/company/onboarding")]
    [Authorize]
    public class CompanyOnboardingController : ControllerBase
    {
        private readonly IOnboardingService _onboarding;
        private readonly IEntitlementService _entitlements;
        private readonly TenantContext _tenant;

        public CompanyOnboardingController(IOnboardingService onboarding, IEntitlementService entitlements, TenantContext tenant)
        {
            _onboarding = onboarding;
            _entitlements = entitlements;
            _tenant = tenant;
        }

        private async Task<(int CompanyId, int UserId, bool IsAdmin)> Caller()
        {
            var companyId = _tenant.CompanyId > 0 ? _tenant.CompanyId
                : int.TryParse(User.FindFirst("CompanyId")?.Value, out var id) ? id : 0;
            var userId = MainIdentity.UserId(User);
            if (companyId <= 0 || userId <= 0 || SupportSession.IsSupport(User)) return (companyId, userId, false);
            var snapshot = await _entitlements.GetAsync(companyId);
            return (companyId, userId, snapshot != null && snapshot.AdminUserIds.Contains(userId));
        }

        [HttpGet]
        public async Task<IActionResult> Get(CancellationToken ct)
        {
            var (companyId, _, isAdmin) = await Caller();
            return Ok(await _onboarding.ForCompany(companyId, isAdmin, ct));
        }

        [HttpPost("dismiss")]
        public async Task<IActionResult> Dismiss()
        {
            var (companyId, userId, isAdmin) = await Caller();
            if (!isAdmin) return Ok(ApiResponse<int>.Fail("Only an administrator of the company can hide it."));
            return Ok(await _onboarding.Dismiss(companyId, userId));
        }
    }

    /// <summary>Platform console: the trials with their getting-started progress (dashboard; tenants.view).</summary>
    [ApiController]
    [Route("api/sa/onboarding")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("tenants.view")]
    public class PlatformOnboardingController : ControllerBase
    {
        private readonly IOnboardingService _onboarding;

        public PlatformOnboardingController(IOnboardingService onboarding) => _onboarding = onboarding;

        [HttpGet("trials")]
        public async Task<IActionResult> Trials([FromQuery] int? partnerId) => Ok(await _onboarding.Trials(partnerId is > 0 ? partnerId : null));
    }
}
