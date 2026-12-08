using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Platform console, tenant health (SaaS plan, Phase 7, MainDB 52; tenants.view): every tenant's last
    /// activity and use over the last weeks, the tenants at risk, and one tenant's last 30 days.
    /// </summary>
    [ApiController]
    [Route("api/sa/tenant-health")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("tenants.view")]
    public class PlatformTenantHealthController : ControllerBase
    {
        private readonly ITenantHealthService _health;

        public PlatformTenantHealthController(ITenantHealthService health) => _health = health;

        [HttpGet]
        public async Task<IActionResult> List([FromQuery] TenantHealthQuery query) => Ok(await _health.List(query));

        [HttpGet("{companyId:int}")]
        public async Task<IActionResult> Get(int companyId) => Ok(await _health.Get(companyId));
    }
}
