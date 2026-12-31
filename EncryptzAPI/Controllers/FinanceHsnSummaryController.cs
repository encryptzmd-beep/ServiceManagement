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
    /// Finance › GST &amp; TDS › HSN Summary (page 54): what was sold and bought, by HSN / SAC code and GST rate. Reads only.
    ///   GET api/finance/hsn-summary?gstin&amp;locationId&amp;from&amp;to&amp;purchases&amp;digits&amp;split    the rows
    ///   GET api/finance/hsn-summary/documents?…&amp;code&amp;rate&amp;uqc&amp;reverseCharge&amp;registered   the documents of a row
    /// </summary>
    [ApiController]
    [Route("api/finance/hsn-summary")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceHsnSummaryController : ControllerBase
    {
        public const string Menu = "/finance/gst/hsn-summary";

        private readonly IFinanceHsnSummaryService _summary;
        private readonly TenantContext _tenant;

        public FinanceHsnSummaryController(IFinanceHsnSummaryService summary, TenantContext tenant) { _summary = summary; _tenant = tenant; }

        private Gstr1Caller Who() => new(_tenant.CompanyId, _tenant.LocationId, _tenant.MainUserId, BranchAccessRules.HasEveryBranch(User.FindFirst(ClaimTypes.Role)?.Value));

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Summary([FromQuery] HsnSummaryQueryDto q) => Ok(await _summary.Summary(Who(), q));

        [HttpGet("documents")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Documents([FromQuery] HsnSummaryQueryDto q) => Ok(await _summary.Documents(Who(), q));
    }
}
