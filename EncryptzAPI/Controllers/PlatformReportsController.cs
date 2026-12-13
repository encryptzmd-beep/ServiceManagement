using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Platform console, Reports (MainDB 83): support tickets (support.tickets), tenant onboarding
    /// (tenants.view) and the SMS log (settings.manage). Read only; the page groups the rows and
    /// downloads them as Excel or PDF.
    /// </summary>
    [ApiController]
    [Route("api/sa/reports")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    public class PlatformReportsController : ControllerBase
    {
        private readonly IPlatformReportService _reports;

        public PlatformReportsController(IPlatformReportService reports) => _reports = reports;

        [HttpGet("choices")]
        public async Task<IActionResult> Choices()
        {
            var p = HttpContext.Principal();
            return Ok(await _reports.Choices(new ReportAccess(
                p?.Has("support.tickets") == true, p?.Has("tenants.view") == true, p?.Has("settings.manage") == true)));
        }

        [HttpGet("tickets")]
        [PlatformPermission("support.tickets")]
        public async Task<IActionResult> Tickets([FromQuery] ReportQuery query) => Ok(await _reports.Tickets(query));

        [HttpGet("onboarding")]
        [PlatformPermission("tenants.view")]
        public async Task<IActionResult> Onboarding([FromQuery] ReportQuery query) => Ok(await _reports.Onboarding(query));

        [HttpGet("sms")]
        [PlatformPermission("settings.manage")]
        public async Task<IActionResult> Sms([FromQuery] ReportQuery query) => Ok(await _reports.Sms(query));
    }
}
