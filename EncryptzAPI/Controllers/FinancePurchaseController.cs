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
    /// Purchase Invoice (ProjectDB 96, MainDB 117). The tenant, the person and the branch come from the token; a bill of another
    /// branch is not shown or changed. Rights on Finance › Purchase: View reads (and works a bill out, and the open GRV / order
    /// lines to pick), Create adds, Edit changes, the fourth tick (Delete) cancels.
    ///   GET  api/finance/purchase/new?date=                series, next number, default date
    ///   GET  api/finance/purchase?showCancelled&amp;from&amp;to&amp;search&amp;skip
    ///   GET  api/finance/purchase/{id}                     POST api/finance/purchase
    ///   POST api/finance/purchase/compute                  the GST, charges, totals and postings; nothing saved
    ///   POST api/finance/purchase/{id}/cancel              GET  api/finance/purchase/{id}/history
    ///   GET  api/finance/purchase/open-lines?party=&amp;id=    goods received not billed, then order lines not received
    /// </summary>
    [ApiController]
    [Route("api/finance/purchase")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinancePurchaseController : ControllerBase
    {
        public const string Menu = "/finance/vouchers/purchase";

        private readonly IFinancePurchaseService _purchase;
        private readonly TenantContext _tenant;

        public FinancePurchaseController(IFinancePurchaseService purchase, TenantContext tenant)
        {
            _purchase = purchase;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private int Branch() => _tenant.LocationId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet("new")]   // the list needs it too (series, date, books start): View is enough, the save asks for Create
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> New([FromQuery] DateTime? date = null) => Ok(await _purchase.NewPurchase(Company(), Branch(), Caller(), date));

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> List([FromQuery] PurchaseListQueryDto q) => Ok(await _purchase.List(Company(), Branch(), q));

        /// <summary>The open projects of the branch besides General (ProjectDB 118).</summary>
        [HttpGet("projects")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Projects() => Ok(await _purchase.Projects(Company(), Branch()));

        [HttpGet("{id:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _purchase.Get(Company(), Branch(), id));

        [HttpGet("{id:int}/history")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> History(int id) => Ok(await _purchase.History(Company(), Branch(), id));

        /// <summary>The GRV lines not billed and the order lines not received of one supplier, for picking on a bill.</summary>
        [HttpGet("open-lines")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> OpenLines([FromQuery] int party, [FromQuery] int id = 0) => Ok(await _purchase.OpenLines(Company(), Branch(), party, id));

        /// <summary>The figures of a bill being typed: nothing is saved.</summary>
        [HttpPost("compute")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Compute([FromBody] PurchaseDto dto) => Ok(await _purchase.Compute(Company(), Branch(), dto));

        /// <summary>Create for a new bill, Edit for a change (by VoucherId).</summary>
        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(PurchaseDto.VoucherId))]
        public async Task<IActionResult> Save([FromBody] PurchaseDto dto) => Ok(await _purchase.Save(Company(), Branch(), Caller(), Ip(), dto));

        /// <summary>The fourth tick (Delete in Users &amp; Roles) cancels.</summary>
        [HttpPost("{id:int}/cancel")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> Cancel(int id, [FromBody] OrderActionDto dto) => Ok(await _purchase.Cancel(Company(), Branch(), Caller(), Ip(), id, dto));
    }
}
