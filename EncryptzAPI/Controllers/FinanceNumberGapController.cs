using System.Security.Claims;
using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using EncryptzBL.Infrastructure.User.Modules;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › Audit › Voucher Number Gaps (page 58). The tenant and the person come from the token; only branches the person may open.
    ///   GET  api/finance/number-gaps?year          every series of the year: missing and cancelled numbers
    ///   POST api/finance/number-gaps/reason        writes why numbers are missing
    /// </summary>
    [ApiController]
    [Route("api/finance/number-gaps")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceNumberGapController : ControllerBase
    {
        public const string Menu = "/finance/audit/number-gaps";

        private readonly IFinanceNumberGapService _gaps;
        private readonly TenantContext _tenant;

        public FinanceNumberGapController(IFinanceNumberGapService gaps, TenantContext tenant) { _gaps = gaps; _tenant = tenant; }

        private Gstr1Caller Who() => new(_tenant.CompanyId, _tenant.LocationId, _tenant.MainUserId, BranchAccessRules.HasEveryBranch(User.FindFirst(ClaimTypes.Role)?.Value));

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Read([FromQuery] int? year) => Ok(await _gaps.Read(Who(), year));

        [HttpPost("reason")]
        [MenuRight(Menu, MenuRightKind.Create)]
        public async Task<IActionResult> Reason([FromBody] GapReasonSaveDto dto) => Ok(await _gaps.SaveReason(Who(), User.GetTenantUserId(), HttpContext.Connection.RemoteIpAddress?.ToString(), dto));
    }
}
