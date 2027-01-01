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
    /// Finance › Audit › Approvals (page 59): the vouchers that wait for approval, of the branches the person may open. No right of its own:
    /// the approver role of a voucher (Finance Settings › Approvals) and the tenant admin see and decide it, the person who entered it sees it.
    /// The database decides both, for every call.
    ///   GET  api/finance/approvals?state=&amp;type=&amp;branch=&amp;madeBy=&amp;search=&amp;skip=&amp;take=
    ///   GET  api/finance/approvals/count                 the number on the menu
    ///   GET  api/finance/approvals/waiting?type=&amp;party=&amp;except=
    ///   GET  api/finance/approvals/{kind}/{id}           kind: r a voucher outside the books, o a purchase order
    ///   POST api/finance/approvals/{kind}/{id}/approve   POST api/finance/approvals/{kind}/{id}/send-back
    ///   POST api/finance/approvals/r/{id}/withdraw
    /// </summary>
    [ApiController]
    [Route("api/finance/approvals")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceApprovalsController : ControllerBase
    {
        private readonly IFinanceApprovalService _approvals;
        private readonly TenantContext _tenant;

        public FinanceApprovalsController(IFinanceApprovalService approvals, TenantContext tenant) { _approvals = approvals; _tenant = tenant; }

        private ApprovalCaller Who()
        {
            var role = User.FindFirst(ClaimTypes.Role)?.Value;
            return new(_tenant.CompanyId, _tenant.LocationId, _tenant.MainUserId, BranchAccessRules.HasEveryBranch(role), User.GetTenantUserId(), ModuleAccess.IsCompanyAdminRole(role),
                HttpContext.Connection.RemoteIpAddress?.ToString());
        }

        [HttpGet]
        public async Task<IActionResult> List([FromQuery] ApprovalQueryDto q) => Ok(await _approvals.List(Who(), q));

        [HttpGet("count")]
        public async Task<IActionResult> Count() => Ok(await _approvals.Count(Who()));

        [HttpGet("waiting")]
        public async Task<IActionResult> Waiting([FromQuery] int type, [FromQuery] int party, [FromQuery] int except = 0) => Ok(await _approvals.Waiting(Who(), type, party, except));

        [HttpGet("{kind:regex(^[[ro]]$)}/{id:int}")]
        public async Task<IActionResult> Get(string kind, int id) => Ok(await _approvals.Get(Who(), kind.ToUpperInvariant(), id));

        [HttpPost("{kind:regex(^[[ro]]$)}/{id:int}/approve")]
        public async Task<IActionResult> Approve(string kind, int id, [FromBody] ApprovalActionDto dto) => Ok(await _approvals.Approve(Who(), kind.ToUpperInvariant(), id, dto));

        [HttpPost("{kind:regex(^[[ro]]$)}/{id:int}/send-back")]
        public async Task<IActionResult> SendBack(string kind, int id, [FromBody] ApprovalActionDto dto) => Ok(await _approvals.SendBack(Who(), kind.ToUpperInvariant(), id, dto));

        [HttpPost("r/{id:int}/withdraw")]
        public async Task<IActionResult> Withdraw(int id, [FromBody] ApprovalActionDto dto) => Ok(await _approvals.Withdraw(Who(), id, dto));
    }
}
