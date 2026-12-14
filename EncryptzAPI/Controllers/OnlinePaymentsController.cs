using System.Security.Claims;
using System.Text;
using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Paying for the own business (MainDB 85): at sign-up, and from the Subscription tab. The caller must be an
    /// administrator of the business, read from the database for every payment (a new business is not in the token
    /// yet). Amounts are worked out here, never taken from the browser.
    /// </summary>
    [ApiController]
    [Route("api/online-payments")]
    [Authorize]
    [EnableRateLimiting(RateLimitPolicies.PublicLookup)]
    public class OnlinePaymentsController : ControllerBase
    {
        private readonly IOnlinePaymentService _payments;

        public OnlinePaymentsController(IOnlinePaymentService payments) => _payments = payments;

        private int UserId => int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var id) ? id : 0;

        [HttpGet("options")]
        public async Task<IActionResult> Options() => Ok(await _payments.Options());

        [HttpPost("start")]
        public async Task<IActionResult> Start([FromBody] PayStartRequest req) => Ok(await _payments.Start(req, UserId));

        [HttpPost("finish")]
        public async Task<IActionResult> Finish([FromBody] PayFinishRequest req) => Ok(await _payments.Finish(req, UserId));

        [HttpGet("{orderKey:guid}")]
        public async Task<IActionResult> Status(Guid orderKey) => Ok(await _payments.Status(orderKey, UserId));

        [HttpGet("{orderKey:guid}/invoice")]
        public async Task<IActionResult> Invoice(Guid orderKey) => Ok(await _payments.Invoice(orderKey, UserId));
    }

    /// <summary>
    /// The page of a payment link: no sign-in, the token of the link is the key. It is sent in the body, so it is
    /// not written to the logs of the server.
    /// </summary>
    [ApiController]
    [Route("api/pay")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimitPolicies.PublicLookup)]
    public class PaymentLinkController : ControllerBase
    {
        private readonly IOnlinePaymentService _payments;

        public PaymentLinkController(IOnlinePaymentService payments) => _payments = payments;

        [HttpPost("open")]
        public async Task<IActionResult> Open([FromBody] PayLinkRequest req) => Ok(await _payments.OpenLink(req.Token));

        [HttpPost("start")]
        public async Task<IActionResult> Start([FromBody] PayLinkRequest req) => Ok(await _payments.StartLink(req.Token, req.Buyer));

        [HttpPost("finish")]
        public async Task<IActionResult> Finish([FromBody] PayLinkRequest req) => Ok(await _payments.FinishLink(req.Token, req.Finish));

        [HttpPost("status")]
        public async Task<IActionResult> Status([FromBody] PayLinkRequest req) => Ok(await _payments.LinkStatus(req.Token, req.OrderKey ?? Guid.Empty));

        [HttpPost("invoice")]
        public async Task<IActionResult> Invoice([FromBody] PayLinkRequest req) => Ok(await _payments.LinkInvoice(req.Token, req.OrderKey ?? Guid.Empty));
    }

    /// <summary>The notices of Razorpay. Only a notice signed with the webhook secret is looked at.</summary>
    [ApiController]
    [Route("api/payments/razorpay/webhook")]
    [AllowAnonymous]
    public class RazorpayWebhookController : ControllerBase
    {
        private const int MaxBytes = 256 * 1024;
        private readonly IOnlinePaymentService _payments;

        public RazorpayWebhookController(IOnlinePaymentService payments) => _payments = payments;

        [HttpPost]
        [RequestSizeLimit(MaxBytes)]
        public async Task<IActionResult> Post()
        {
            // the signature is over the text exactly as it came
            using var reader = new StreamReader(Request.Body, new UTF8Encoding(false));
            var body = await reader.ReadToEndAsync();
            var ok = await _payments.Webhook(body, Request.Headers["X-Razorpay-Signature"].FirstOrDefault(), Request.Headers["X-Razorpay-Event-Id"].FirstOrDefault());
            return ok ? Ok() : BadRequest();
        }
    }

    /// <summary>
    /// Platform console: the Online payments page (invoices.view), payment links (payments.record) and the check of
    /// the Razorpay keys (settings.manage).
    /// </summary>
    [ApiController]
    [Route("api/sa/online-payments")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    public class PlatformOnlinePaymentsController : ControllerBase
    {
        private readonly IOnlinePaymentService _payments;

        public PlatformOnlinePaymentsController(IOnlinePaymentService payments) => _payments = payments;

        [PlatformPermission("invoices.view")]
        [HttpGet]
        public async Task<IActionResult> List([FromQuery] OnlinePaymentQuery query) => Ok(await _payments.List(query));

        /// <summary>Two yes/no answers and the seller's state, for every console user: Create tenant and Settings show them.</summary>
        [HttpGet("ready")]
        public async Task<IActionResult> Ready() => Ok(await _payments.Ready());

        [PlatformPermission("settings.manage")]
        [HttpPost("check")]
        public async Task<IActionResult> Check() => Ok(await _payments.CheckConnection());

        [PlatformPermission("payments.record")]
        [HttpGet("link-form/{companyId:int}")]
        public async Task<IActionResult> LinkForm(int companyId) => Ok(await _payments.LinkForm(companyId));

        [PlatformPermission("payments.record")]
        [HttpPost("links")]
        public async Task<IActionResult> SendLink([FromBody] SendPaymentLinkRequest req) => Ok(await _payments.SendLink(req, HttpContext.Caller()));

        [PlatformPermission("payments.record")]
        [HttpPost("links/{linkId:int}/send")]
        public async Task<IActionResult> SendAgain(int linkId) => Ok(await _payments.SendLinkAgain(linkId, HttpContext.Caller()));

        [PlatformPermission("payments.record")]
        [HttpGet("links/{linkId:int}/url")]
        public async Task<IActionResult> Url(int linkId) => Ok(await _payments.LinkUrl(linkId));

        [PlatformPermission("payments.record")]
        [HttpPost("links/{linkId:int}/cancel")]
        public async Task<IActionResult> Cancel(int linkId) => Ok(await _payments.CancelLink(linkId, HttpContext.Caller()));
    }
}
