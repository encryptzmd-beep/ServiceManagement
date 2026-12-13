using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Platform console, the overview dashboard of /platform (MainDB 69). Any platform user may
    /// open it; each block is filled only with its permission: tenants (tenants.view), money
    /// (invoices.view), support tickets (support.tickets).
    /// </summary>
    [ApiController]
    [Route("api/sa/overview")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    public class PlatformOverviewController : ControllerBase
    {
        private readonly IPlatformOverviewService _overview;

        public PlatformOverviewController(IPlatformOverviewService overview) => _overview = overview;

        [HttpGet]
        public async Task<IActionResult> Get([FromQuery] PlatformOverviewQuery query)
        {
            var p = HttpContext.Principal();
            var access = new OverviewAccess(
                p?.Has("tenants.view") == true,
                p?.Has("invoices.view") == true,
                p?.Has("support.tickets") == true);
            return Ok(await _overview.Get(query, access));
        }
    }
}
