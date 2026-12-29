using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Purchase Return: Debit Note with items (ProjectDB 97, MainDB 118). The tenant, the person and the branch come from the token;
    /// a return of another branch is not shown or changed. Rights on Finance › Purchase Return: View reads (and works a return out,
    /// and the bill lines that can go back), Create adds, Edit changes, the fourth tick (Delete) cancels.
    ///   GET  api/finance/purchase-return/new?date=              series, next number, default date
    ///   GET  api/finance/purchase-return?showCancelled&amp;from&amp;to&amp;search&amp;skip
    ///   GET  api/finance/purchase-return/{id}                   POST api/finance/purchase-return
    ///   POST api/finance/purchase-return/compute                the GST (at the bill's rates), totals and postings; nothing saved
    ///   POST api/finance/purchase-return/{id}/cancel            GET  api/finance/purchase-return/{id}/history
    ///   GET  api/finance/purchase-return/returnable?party=&amp;id=&amp;bill=   the supplier's bill lines that can still go back, and their serials
    /// </summary>
    [ApiController]
    [Route("api/finance/purchase-return")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinancePurchaseReturnController : ControllerBase
    {
        public const string Menu = "/finance/vouchers/purchase-return";

        private readonly IFinancePurchaseReturnService _returns;
        private readonly TenantContext _tenant;

        public FinancePurchaseReturnController(IFinancePurchaseReturnService returns, TenantContext tenant)
        {
            _returns = returns;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private int Branch() => _tenant.LocationId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet("new")]   // the list needs it too (series, date, books start): View is enough, the save asks for Create
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> New([FromQuery] DateTime? date = null) => Ok(await _returns.NewReturn(Company(), Branch(), Caller(), date));

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> List([FromQuery] PurchaseListQueryDto q) => Ok(await _returns.List(Company(), Branch(), q));

        [HttpGet("{id:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _returns.Get(Company(), Branch(), id));

        [HttpGet("{id:int}/history")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> History(int id) => Ok(await _returns.History(Company(), Branch(), id));

        /// <summary>The bill lines of one supplier that can still go back (bill = one bill only).</summary>
        [HttpGet("returnable")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Returnable([FromQuery] int party, [FromQuery] int id = 0, [FromQuery] int? bill = null)
            => Ok(await _returns.Returnable(Company(), Branch(), party, id, bill));

        /// <summary>The supplier's open bills (Alt+B: the bills the return is taken off).</summary>
        [HttpGet("open-bills/{party:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> OpenBills(int party, [FromQuery] int id = 0) => Ok(await _returns.OpenBills(Company(), Branch(), party, id));

        /// <summary>The figures of a return being typed: nothing is saved.</summary>
        [HttpPost("compute")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Compute([FromBody] PurchaseReturnDto dto) => Ok(await _returns.Compute(Company(), Branch(), dto));

        /// <summary>Create for a new return, Edit for a change (by VoucherId).</summary>
        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(PurchaseReturnDto.VoucherId))]
        public async Task<IActionResult> Save([FromBody] PurchaseReturnDto dto) => Ok(await _returns.Save(Company(), Branch(), Caller(), Ip(), dto));

        /// <summary>The fourth tick (Delete in Users &amp; Roles) cancels.</summary>
        [HttpPost("{id:int}/cancel")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> Cancel(int id, [FromBody] OrderActionDto dto) => Ok(await _returns.Cancel(Company(), Branch(), Caller(), Ip(), id, dto));
    }
}
