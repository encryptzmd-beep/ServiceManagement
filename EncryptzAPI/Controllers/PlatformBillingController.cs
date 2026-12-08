using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Platform console, operations (SaaS plan, Phase 4): the dashboard and the tenants' upgrade
    /// requests (tenants.view). Closing a request needs subscriptions.change.
    /// </summary>
    [ApiController]
    [Route("api/sa/operations")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("tenants.view")]
    public class PlatformOperationsController : ControllerBase
    {
        private readonly IPlatformBillingService _billing;

        public PlatformOperationsController(IPlatformBillingService billing) => _billing = billing;

        [HttpGet("dashboard")]
        public async Task<IActionResult> Dashboard([FromQuery] PlatformDashboardQuery query) => Ok(await _billing.Dashboard(query));

        [HttpGet("dashboard/list")]
        public async Task<IActionResult> DashboardList([FromQuery] PlatformDashboardQuery query) => Ok(await _billing.DashboardList(query));

        [HttpGet("upgrade-requests")]
        public async Task<IActionResult> UpgradeRequests([FromQuery] string? status, [FromQuery] int? afterId)
            => Ok(await _billing.UpgradeRequests(status, afterId));

        [PlatformPermission("subscriptions.change")]
        [HttpPost("upgrade-requests/{id:int}/close")]
        public async Task<IActionResult> CloseUpgradeRequest(int id, [FromBody] CloseUpgradeRequest req)
            => Ok(await _billing.CloseUpgradeRequest(id, req, HttpContext.Caller()));
    }

    /// <summary>
    /// Platform console, billing (SaaS plan, Phase 4): payments with their GST invoices (invoices.view),
    /// recording a payment (payments.record and the e-mailed code) and the seller printed on the
    /// invoices (settings.manage and the code to change).
    /// </summary>
    [ApiController]
    [Route("api/sa/billing")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("invoices.view")]
    public class PlatformBillingController : ControllerBase
    {
        private readonly IPlatformBillingService _billing;

        public PlatformBillingController(IPlatformBillingService billing) => _billing = billing;

        [HttpGet("invoices")]
        public async Task<IActionResult> Invoices([FromQuery] InvoiceQuery query) => Ok(await _billing.Invoices(query));

        [HttpGet("invoices/{invoiceId:int}")]
        public async Task<IActionResult> Invoice(int invoiceId) => Ok(await _billing.Invoice(invoiceId));

        [PlatformPermission("payments.record")]
        [PlatformStepUp]
        [HttpPost("payments")]
        public async Task<IActionResult> RecordPayment([FromBody] RecordPlatformPaymentRequest req)
            => Ok(await _billing.RecordPayment(req, HttpContext.Caller()));

        [HttpGet("profile")]
        public async Task<IActionResult> Profile() => Ok(await _billing.Profile());

        [PlatformPermission("settings.manage")]
        [PlatformStepUp]
        [HttpPost("profile")]
        public async Task<IActionResult> SaveProfile([FromBody] SaveBillingProfileRequest req)
            => Ok(await _billing.SaveProfile(req, HttpContext.Caller()));
    }
}
