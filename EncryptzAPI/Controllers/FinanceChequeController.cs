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
    /// Finance › Banking › Cheque Register (page 57). The tenant and the person come from the token; only branches the person may open.
    ///   GET  api/finance/cheques?issued&amp;from&amp;to&amp;ledgerId&amp;locationId   the cheques and what became of them
    ///   GET  …/bounce?voucherId&amp;lineNum                            what marking a cheque as bounced enters
    ///   POST …/bounce                                               enters it; needs Create on the page of that voucher too
    ///   POST …/undo                                                 cancels that voucher; needs Cancel on its page too
    /// </summary>
    [ApiController]
    [Route("api/finance/cheques")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceChequeController : ControllerBase
    {
        public const string Menu = "/finance/banking/cheques";

        private readonly IFinanceChequeService _cheques;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public FinanceChequeController(IFinanceChequeService cheques, IMenuRightsService rights, TenantContext tenant) { _cheques = cheques; _rights = rights; _tenant = tenant; }

        private Gstr1Caller Who() => new(_tenant.CompanyId, _tenant.LocationId, _tenant.MainUserId, BranchAccessRules.HasEveryBranch(User.FindFirst(ClaimTypes.Role)?.Value));
        private int Me() => User.GetTenantUserId();
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        /// <summary>The voucher types whose page gives this person the right (read as MenuRightFilter reads them).</summary>
        private async Task<List<int>> Types(Func<FinanceMenuRightsDto, bool> right)
        {
            int? location = int.TryParse(User.FindFirst("LocationId")?.Value, out var loc) && loc > 0 ? loc : null;
            var rights = await _rights.GetRights(MainIdentity.UserId(User), _tenant.CompanyId, "ACCOUNTS", User.FindFirst("PlatformAdmin")?.Value == "true", location);
            return FinanceVoucherRegisterController.TypeMenus.Where(t => right(FinanceMenuRightsDto.Of(rights, t.menu))).Select(t => t.type).ToList();
        }

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Register([FromQuery] ChequeQueryDto q) => Ok(await _cheques.Register(Who(), q));

        [HttpGet("bounce")]
        [MenuRight(Menu, MenuRightKind.Create)]
        public async Task<IActionResult> Plan([FromQuery] int voucherId, [FromQuery] int lineNum) => Ok(await _cheques.Plan(Who(), Me(), await Types(r => r.Create), voucherId, lineNum));

        [HttpPost("bounce")]
        [MenuRight(Menu, MenuRightKind.Create)]
        public async Task<IActionResult> Bounce([FromBody] ChequeBounceDto dto) => Ok(await _cheques.Bounce(Who(), Me(), Ip(), await Types(r => r.Create), dto));

        [HttpPost("undo")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> Undo([FromBody] ChequeUndoDto dto) => Ok(await _cheques.Undo(Who(), Me(), Ip(), await Types(r => r.Delete), dto));
    }
}
