using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Platform console, errors and alerts (SaaS plan, Phase 7, MainDB 51; health.view): the failing
    /// and slow requests of the last day or week by tenant and endpoint, the latest rows, and the
    /// platform's alerts (seen, closed).
    /// </summary>
    [ApiController]
    [Route("api/sa/health")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("health.view")]
    public class PlatformHealthController : ControllerBase
    {
        private readonly IPlatformHealthService _health;

        public PlatformHealthController(IPlatformHealthService health) => _health = health;

        [HttpGet("errors/summary")]
        public async Task<IActionResult> Summary([FromQuery] int days = 1) => Ok(await _health.Summary(days));

        [HttpGet("errors")]
        public async Task<IActionResult> Errors([FromQuery] ApiErrorQuery query) => Ok(await _health.Errors(query));

        [HttpGet("alerts")]
        public async Task<IActionResult> Alerts([FromQuery] bool all = false)
            => Ok(await _health.Alerts(HttpContext.Caller().PlatformUserId, !all));

        [HttpGet("alerts/unread")]
        public async Task<IActionResult> Unread() => Ok(await _health.Unread(HttpContext.Caller().PlatformUserId));

        [HttpPost("alerts/read")]
        public async Task<IActionResult> MarkRead([FromBody] MarkAlertReadRequest? req)
            => Ok(await _health.MarkRead(HttpContext.Caller().PlatformUserId, req?.AlertId));

        [HttpPost("alerts/{alertId:int}/resolve")]
        public async Task<IActionResult> Resolve(int alertId, [FromBody] ResolveAlertRequest? req)
            => Ok(await _health.Resolve(alertId, req, HttpContext.Caller()));
    }

    public class MarkAlertReadRequest
    {
        /// <summary>Null: every open alert.</summary>
        public int? AlertId { get; set; }
    }
}
