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
    /// Support access of the selected company (SaaS plan, Phase 7, MainDB 55). Every member sees whether
    /// Encryptz support has access now (the strip at the top of the pages); the administrators give it
    /// (1 to 24 hours, read-only or full), end it, and see the history and every request made with it.
    /// </summary>
    [ApiController]
    [Route("api/company/support-access")]
    [Authorize]
    public class CompanySupportAccessController : ControllerBase
    {
        private readonly ISupportAccessService _access;
        private readonly IEntitlementService _entitlements;
        private readonly TenantContext _tenant;

        public CompanySupportAccessController(ISupportAccessService access, IEntitlementService entitlements, TenantContext tenant)
        {
            _access = access;
            _entitlements = entitlements;
            _tenant = tenant;
        }

        /// <summary>The company and the caller; IsAdmin only for a company user (never in a support session).</summary>
        private async Task<(int CompanyId, int UserId, bool IsAdmin)> Caller()
        {
            var companyId = _tenant.CompanyId > 0 ? _tenant.CompanyId
                : int.TryParse(User.FindFirst("CompanyId")?.Value, out var id) ? id : 0;
            var userId = MainIdentity.UserId(User);
            if (companyId <= 0 || userId <= 0) return (0, 0, false);
            var snapshot = await _entitlements.GetAsync(companyId);
            var admin = snapshot != null && snapshot.AdminUserIds.Contains(userId) && !SupportSession.IsSupport(User);
            return (companyId, userId, admin);
        }

        [HttpGet]
        public async Task<IActionResult> Get()
        {
            var (companyId, _, isAdmin) = await Caller();
            if (companyId <= 0) return Ok(ApiResponse<SupportAccessView>.Fail("Choose a company first."));
            // the accesses support opened without consent are not shown to the tenant (MainDB 86)
            return Ok(await _access.ForCompany(companyId, isAdmin, forTenant: true));
        }

        [HttpPost]
        public async Task<IActionResult> Grant([FromBody] SupportAccessGrantRequest req)
        {
            var (companyId, userId, isAdmin) = await Caller();
            if (!isAdmin) return Ok(ApiResponse<int>.Fail("Only an administrator of the company can give support access."));
            return Ok(await _access.Grant(companyId, userId, req));
        }

        [HttpPost("end")]
        public async Task<IActionResult> End()
        {
            var (companyId, userId, isAdmin) = await Caller();
            if (!isAdmin) return Ok(ApiResponse<int>.Fail("Only an administrator of the company can end support access."));
            return Ok(await _access.End(companyId, userId));
        }
    }

    /// <summary>
    /// Platform console, support access (MainDB 55): a tenant's access, its history and log (tenants.view),
    /// and Open (tenants.support with the e-mailed code): a one-time code for a support tab.
    /// </summary>
    [ApiController]
    [Route("api/sa/support-access")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    public class PlatformSupportAccessController : ControllerBase
    {
        private readonly ISupportAccessService _access;

        public PlatformSupportAccessController(ISupportAccessService access)
        {
            _access = access;
        }

        [HttpGet("{companyId:int}")]
        [PlatformPermission("tenants.view")]
        public async Task<IActionResult> Get(int companyId)
        {
            var view = await _access.ForCompany(companyId, true);
            if (view.Data != null) view.Data.OverrideOn = await _access.OverrideOn();
            return Ok(view);
        }

        [HttpPost("{companyId:int}/open")]
        [PlatformPermission("tenants.support")]
        [PlatformStepUp]
        public async Task<IActionResult> Open(int companyId) => Ok(await _access.Open(companyId, HttpContext.Caller()));

        /// <summary>
        /// Opens a tenant that has not given access (MainDB 86): tenants.support.override, the e-mailed code and
        /// the setting SupportAccessOverride; read-only or full for 1 to 4 hours with a reason. The tenant's
        /// tenant is not told and does not see this access; it is audited and shown in the console only.
        /// </summary>
        [HttpPost("{companyId:int}/override")]
        [PlatformPermission("tenants.support.override")]
        [PlatformStepUp]
        public async Task<IActionResult> Override(int companyId, [FromBody] SupportAccessOverrideRequest req)
        {
            var (result, _) = await _access.Override(companyId, req, HttpContext.Caller());
            return Ok(result);
        }

    }
}
