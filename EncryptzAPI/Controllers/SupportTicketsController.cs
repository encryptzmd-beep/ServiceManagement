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
    /// Help (SaaS plan, Phase 7, MainDB 54): a signed-in member of the selected company asks the platform
    /// team for help (subject, product, what happened, up to 3 screenshots), follows the answers and
    /// replies. A member sees the requests they raised; the company's administrators see all of them.
    /// </summary>
    [ApiController]
    [Route("api/company/support")]
    [Authorize]
    public class CompanySupportController : ControllerBase
    {
        private readonly ISupportTicketService _support;
        private readonly IEntitlementService _entitlements;
        private readonly TenantContext _tenant;

        public CompanySupportController(ISupportTicketService support, IEntitlementService entitlements, TenantContext tenant)
        {
            _support = support;
            _entitlements = entitlements;
            _tenant = tenant;
        }

        /// <summary>The selected company and the caller (a main-database user, never a customer of the portal).</summary>
        private async Task<SupportCaller?> Caller()
        {
            var companyId = _tenant.CompanyId > 0 ? _tenant.CompanyId
                : int.TryParse(User.FindFirst("CompanyId")?.Value, out var id) ? id : 0;
            var userId = MainIdentity.UserId(User);
            if (companyId <= 0 || userId <= 0) return null;
            var snapshot = await _entitlements.GetAsync(companyId);
            return new SupportCaller(companyId, userId, snapshot != null && snapshot.AdminUserIds.Contains(userId));
        }

        private static readonly ApiResponse<int> NoCompany = ApiResponse<int>.Fail("Choose a company first.");

        /// <summary>The products of the selected company (MainDB 78).</summary>
        [HttpGet("products")]
        public async Task<IActionResult> Products()
            => await Caller() is { } c ? Ok(await _support.Products(c.CompanyId)) : Ok(ApiResponse<List<SupportProduct>>.Fail("Choose a company first."));

        /// <summary>The number the call back form starts with (MainDB 78).</summary>
        [HttpGet("callback/phone")]
        public async Task<IActionResult> CallbackPhone()
            => await Caller() is { } c ? Ok(await _support.CallerPhone(c)) : Ok(ApiResponse<string?>.Fail("Choose a company first."));

        /// <summary>Ask the team to call back (MainDB 78).</summary>
        [HttpPost("callback")]
        public async Task<IActionResult> Callback([FromBody] SupportCallbackRequest req)
            => await Caller() is { } c ? Ok(await _support.RequestCallback(c, req)) : Ok(NoCompany);

        [HttpGet]
        public async Task<IActionResult> Mine()
            => await Caller() is { } c ? Ok(await _support.Mine(c)) : Ok(ApiResponse<List<SupportTicketRow>>.Fail("Choose a company first."));

        [HttpPost]
        [RequestSizeLimit(SupportRules.MaxRequestBytes)]
        public async Task<IActionResult> Create([FromForm] string? subject, [FromForm] string? body, [FromForm] int? moduleId, [FromForm] List<IFormFile>? files)
        {
            if (await Caller() is not { } c) return Ok(NoCompany);
            var (uploads, problem) = await SupportUploads.ReadAsync(files);
            return Ok(problem != null ? ApiResponse<int>.Fail(problem) : await _support.Create(c, moduleId, subject, body, uploads));
        }

        [HttpGet("{ticketId:int}")]
        public async Task<IActionResult> Get(int ticketId)
            => await Caller() is { } c ? Ok(await _support.GetForCompany(c, ticketId)) : Ok(ApiResponse<SupportTicketDetail>.Fail("Choose a company first."));

        [HttpPost("{ticketId:int}/reply")]
        [RequestSizeLimit(SupportRules.MaxRequestBytes)]
        public async Task<IActionResult> Reply(int ticketId, [FromForm] string? body, [FromForm] List<IFormFile>? files)
        {
            if (await Caller() is not { } c) return Ok(NoCompany);
            var (uploads, problem) = await SupportUploads.ReadAsync(files);
            return Ok(problem != null ? ApiResponse<int>.Fail(problem) : await _support.CustomerReply(c, ticketId, body, uploads));
        }

        [HttpPost("{ticketId:int}/close")]
        public async Task<IActionResult> Close(int ticketId)
            => await Caller() is { } c ? Ok(await _support.CustomerClose(c, ticketId)) : Ok(NoCompany);

        [HttpGet("files/{fileId:int}")]
        public async Task<IActionResult> File(int fileId)
        {
            if (await Caller() is not { } c || await _support.FileForCompany(c, fileId) is not { } f) return NotFound();
            return SupportUploads.Send(this, f);
        }
    }

    /// <summary>
    /// Platform console, support tickets (SaaS plan, Phase 7, MainDB 54; support.tickets): the queue with its
    /// filters, a ticket with its conversation, replies and internal notes, status, priority and assignment.
    /// </summary>
    [ApiController]
    [Route("api/sa/support")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("support.tickets")]
    public class PlatformSupportController : ControllerBase
    {
        private readonly ISupportTicketService _support;

        public PlatformSupportController(ISupportTicketService support) => _support = support;

        [HttpGet]
        public async Task<IActionResult> Queue([FromQuery] SupportQueueQuery query) => Ok(await _support.Queue(HttpContext.Caller().PlatformUserId, query));

        [HttpGet("unread")]
        public async Task<IActionResult> Unread() => Ok(await _support.Unread(HttpContext.Caller().PlatformUserId));

        [HttpGet("assignees")]
        public async Task<IActionResult> Assignees() => Ok(await _support.Assignees());

        // ── MainDB 78: writing a ticket down for a client, call backs ──

        [HttpGet("clients")]
        public async Task<IActionResult> Clients([FromQuery] string? search) => Ok(await _support.Clients(search));

        [HttpGet("clients/{companyId:int}/people")]
        public async Task<IActionResult> ClientPeople(int companyId) => Ok(await _support.ClientPeople(companyId));

        [HttpGet("clients/{companyId:int}/products")]
        public async Task<IActionResult> ClientProducts(int companyId) => Ok(await _support.Products(companyId));

        [HttpPost]
        [RequestSizeLimit(SupportRules.MaxRequestBytes)]
        public async Task<IActionResult> CreateForClient([FromForm] SupportCreateForClientRequest req, [FromForm] List<IFormFile>? files)
        {
            var (uploads, problem) = await SupportUploads.ReadAsync(files);
            return Ok(problem != null ? ApiResponse<int>.Fail(problem) : await _support.CreateForClient(req, uploads, HttpContext.Caller()));
        }

        [HttpPost("{ticketId:int}/call")]
        public async Task<IActionResult> LogCall(int ticketId, [FromBody] SupportLogCallRequest req) => Ok(await _support.LogCall(ticketId, req, HttpContext.Caller()));

        [HttpGet("{ticketId:int}")]
        public async Task<IActionResult> Get(int ticketId) => Ok(await _support.GetForPlatform(HttpContext.Caller().PlatformUserId, ticketId));

        [HttpPost("{ticketId:int}/reply")]
        [RequestSizeLimit(SupportRules.MaxRequestBytes)]
        public async Task<IActionResult> Reply(int ticketId, [FromForm] string? body, [FromForm] bool isInternal, [FromForm] string? status, [FromForm] List<IFormFile>? files)
        {
            var (uploads, problem) = await SupportUploads.ReadAsync(files);
            if (problem != null) return Ok(ApiResponse<int>.Fail(problem));
            return Ok(await _support.PlatformReply(ticketId, new SupportReplyRequest { Body = body ?? "", IsInternal = isInternal, Status = status }, uploads, HttpContext.Caller()));
        }

        [HttpPost("{ticketId:int}")]
        public async Task<IActionResult> Update(int ticketId, [FromBody] SupportUpdateRequest req) => Ok(await _support.Update(ticketId, req, HttpContext.Caller()));

        [HttpGet("{ticketId:int}/history")]
        public async Task<IActionResult> History(int ticketId) => Ok(await _support.History(ticketId));

        [HttpPost("{ticketId:int}/assign")]
        public async Task<IActionResult> Assign(int ticketId, [FromBody] SupportAssignRequest req) => Ok(await _support.Assign(ticketId, req, HttpContext.Caller()));

        [HttpGet("files/{fileId:int}")]
        public async Task<IActionResult> File(int fileId)
            => await _support.FileForPlatform(fileId) is { } f ? SupportUploads.Send(this, f) : NotFound();
    }

    /// <summary>
    /// The headset list of the signed-in platform user (MainDB 77): their support notifications, newest
    /// first, and marking them read. Each person sees only their own.
    /// </summary>
    [ApiController]
    [Route("api/sa/notifications")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    public class PlatformNotificationsController : ControllerBase
    {
        private readonly IPlatformNotificationService _notifications;

        public PlatformNotificationsController(IPlatformNotificationService notifications) => _notifications = notifications;

        [HttpGet]
        public async Task<IActionResult> List() => Ok(await _notifications.List(HttpContext.Caller().PlatformUserId));

        /// <summary>One notification read, or all of them without an id.</summary>
        [HttpPost("read")]
        public async Task<IActionResult> Read([FromQuery] int? id) => Ok(await _notifications.MarkRead(HttpContext.Caller().PlatformUserId, id));
    }

    /// <summary>Reading and sending the screenshots of support messages.</summary>
    internal static class SupportUploads
    {
        /// <summary>The bytes of the screenshots, or why they are not taken (the declared size is checked before reading).</summary>
        public static async Task<(IReadOnlyList<SupportUpload> Files, string? Problem)> ReadAsync(List<IFormFile>? files)
        {
            var list = new List<SupportUpload>();
            if (files == null) return (list, null);
            if (files.Count > SupportRules.MaxFiles) return (list, $"Attach up to {SupportRules.MaxFiles} screenshots.");
            foreach (var f in files)
            {
                if (f.Length <= 0) return (list, "A screenshot is empty.");
                if (f.Length > SupportRules.MaxFileBytes) return (list, "A screenshot is larger than 2 MB.");
                using var memory = new MemoryStream((int)f.Length);
                await f.CopyToAsync(memory);
                list.Add(new SupportUpload(f.FileName ?? "", memory.ToArray()));
            }
            return (list, null);
        }

        /// <summary>Shown as a picture, never run as a page: its own type, nosniff, no caching.</summary>
        public static IActionResult Send(ControllerBase controller, SupportFileContent f)
        {
            var type = SupportRules.ImageType(f.Content) ?? "application/octet-stream";
            controller.Response.Headers["Cache-Control"] = "private, no-store";
            controller.Response.Headers["X-Content-Type-Options"] = "nosniff";
            controller.Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
            return controller.File(f.Content, type);
        }
    }
}
