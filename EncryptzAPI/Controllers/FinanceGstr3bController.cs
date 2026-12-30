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
    /// Finance › GST &amp; TDS › GSTR-3B (page 52): tax on sales, input tax credit and what is to be paid, of a GSTIN with all its branches.
    /// The tenant and the person come from the token; somebody who may not open every branch of the GSTIN gets no return.
    ///   GET api/finance/gstr3b?gstin&amp;ym=202612&amp;quarter       the lines, how the credit is used, checks
    ///   GET api/finance/gstr3b/documents?section=oth&amp;search&amp;skip  the documents of a line
    ///   GET api/finance/gstr3b/left?gstin&amp;ym                  the credit the period before left
    ///   PUT api/finance/gstr3b/amounts                        the amounts the books do not hold
    /// </summary>
    [ApiController]
    [Route("api/finance/gstr3b")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceGstr3bController : ControllerBase
    {
        public const string Menu = "/finance/gst/gstr3b";

        private readonly IFinanceGstr3bService _gstr3b;
        private readonly TenantContext _tenant;

        public FinanceGstr3bController(IFinanceGstr3bService gstr3b, TenantContext tenant)
        {
            _gstr3b = gstr3b;
            _tenant = tenant;
        }

        private Gstr1Caller Who() => new(_tenant.CompanyId, _tenant.LocationId, _tenant.MainUserId, BranchAccessRules.HasEveryBranch(User.FindFirst(ClaimTypes.Role)?.Value));

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Return([FromQuery] Gstr1QueryDto q) => Ok(await _gstr3b.Return(Who(), q));

        [HttpGet("documents")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Documents([FromQuery] Gstr1QueryDto q) => Ok(await _gstr3b.Documents(Who(), q));

        [HttpGet("left")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Left([FromQuery] Gstr1QueryDto q) => Ok(await _gstr3b.LeftBefore(Who(), q));

        [HttpPut("amounts")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Amounts([FromBody] Gstr3bAmountsDto dto) => Ok(await _gstr3b.SaveAmounts(Who(), User.GetTenantUserId(), dto));
    }
}
