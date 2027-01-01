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
    /// Finance › GST &amp; TDS › Filed Returns (page 53): which GSTR-1 and GSTR-3B were filed, and what was changed after that.
    /// The tenant and the person come from the token; only for who may open every branch of the GSTIN.
    ///   GET  api/finance/gst-filed?gstin&amp;fy=2026&amp;quarter          the returns of the year, changes after filing
    ///   GET  api/finance/gst-filed/status?type=1&amp;gstin&amp;ym&amp;quarter  one return: its mark and its figures now
    ///   POST api/finance/gst-filed/mark | undo | report | report-undo
    ///   GET  api/finance/gst-filed/ask?voucherId&amp;date&amp;inward&amp;what=save|cancel|bill   the question before a save or a cancel (everybody with Finance)
    /// </summary>
    [ApiController]
    [Route("api/finance/gst-filed")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceGstFiledController : ControllerBase
    {
        public const string Menu = "/finance/gst/filed";

        private readonly IFinanceGstFiledService _filed;
        private readonly TenantContext _tenant;

        public FinanceGstFiledController(IFinanceGstFiledService filed, TenantContext tenant)
        {
            _filed = filed;
            _tenant = tenant;
        }

        private Gstr1Caller Who() => new(_tenant.CompanyId, _tenant.LocationId, _tenant.MainUserId, BranchAccessRules.HasEveryBranch(User.FindFirst(ClaimTypes.Role)?.Value));
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Year([FromQuery] string? gstin, [FromQuery] int fy, [FromQuery] bool? quarter) => Ok(await _filed.Year(Who(), gstin, fy, quarter));

        [HttpGet("status")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Status([FromQuery] string? gstin, [FromQuery] int ym, [FromQuery] bool quarter, [FromQuery] int type, [FromQuery] bool figures) => Ok(await _filed.Status(Who(), gstin, ym, quarter, type, figures));

        [HttpPost("mark")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Mark([FromBody] GstFiledMarkDto dto) => Ok(await _filed.Mark(Who(), User.GetTenantUserId(), Ip(), dto));

        [HttpPost("undo")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Undo([FromBody] GstFiledUndoDto dto) => Ok(await _filed.Undo(Who(), User.GetTenantUserId(), Ip(), dto));

        [HttpPost("report")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Report([FromBody] GstFiledReportDto dto) => Ok(await _filed.Report(Who(), User.GetTenantUserId(), Ip(), dto));

        [HttpPost("report-undo")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> ReportUndo([FromBody] GstFiledReportDto dto) => Ok(await _filed.ReportUndo(Who(), User.GetTenantUserId(), Ip(), dto));

        /// <summary>No menu right: whoever saves a voucher is asked. The answer holds only the names of the filed returns.</summary>
        [HttpGet("ask")]
        public async Task<IActionResult> Ask([FromQuery] GstFiledAskQueryDto q) => Ok(await _filed.Ask(_tenant.CompanyId, _tenant.LocationId, q));
    }
}
