using System.Security.Claims;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › GST &amp; TDS › GSTR-2B Reconciliation (page 55): what the suppliers filed beside the purchases in the books.
    /// The tenant and the person come from the token; only for who may open every branch of the GSTIN. Nothing is sent to the portal.
    ///   GET  api/finance/gstr2b?gstin&amp;ym=202612                 the month, matched
    ///   GET  api/finance/gstr2b/choices?gstin&amp;ym&amp;docKey       the bills a document may be matched with by hand
    ///   POST api/finance/gstr2b/preview | import               the downloaded file: what is in it; save it
    ///   POST api/finance/gstr2b/decide | undo                  same bill, not the same bill, accept, not ours
    /// </summary>
    [ApiController]
    [Route("api/finance/gstr2b")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceGstr2bController : ControllerBase
    {
        public const string Menu = "/finance/gst/gstr2b";
        /// <summary>A month of a big buyer is some megabytes.</summary>
        private const long MostBytes = 28_000_000;

        private readonly IFinanceGstr2bService _gstr2b;
        private readonly TenantContext _tenant;

        public FinanceGstr2bController(IFinanceGstr2bService gstr2b, TenantContext tenant) { _gstr2b = gstr2b; _tenant = tenant; }

        private Gstr1Caller Who() => new(_tenant.CompanyId, _tenant.LocationId, _tenant.MainUserId, BranchAccessRules.HasEveryBranch(User.FindFirst(ClaimTypes.Role)?.Value));
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Month([FromQuery] string? gstin, [FromQuery] int ym) => Ok(await _gstr2b.Month(Who(), gstin, ym));

        [HttpGet("choices")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Choices([FromQuery] string? gstin, [FromQuery] int ym, [FromQuery] string? docKey) => Ok(await _gstr2b.Choices(Who(), gstin, ym, docKey));

        [HttpPost("preview")]
        [MenuRight(Menu, MenuRightKind.Create)]
        [RequestSizeLimit(MostBytes)]
        public async Task<IActionResult> Preview([FromBody] Gstr2bImportDto dto) => Ok(await _gstr2b.Preview(Who(), dto));

        [HttpPost("import")]
        [MenuRight(Menu, MenuRightKind.Create)]
        [RequestSizeLimit(MostBytes)]
        public async Task<IActionResult> Import([FromBody] Gstr2bImportDto dto) => Ok(await _gstr2b.Import(Who(), User.GetTenantUserId(), Ip(), dto));

        [HttpPost("decide")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Decide([FromBody] Gstr2bDecideDto dto) => Ok(await _gstr2b.Decide(Who(), User.GetTenantUserId(), Ip(), dto));

        [HttpPost("undo")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Undo([FromBody] Gstr2bUndoDto dto) => Ok(await _gstr2b.Undo(Who(), User.GetTenantUserId(), Ip(), dto));
    }
}
