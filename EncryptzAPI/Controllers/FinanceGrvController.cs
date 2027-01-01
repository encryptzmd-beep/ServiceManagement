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
    /// Goods Received (GRV, ProjectDB 95, MainDB 116). The tenant, the person and the branch come from the token; a GRV of
    /// another branch is not shown or changed. Rights on Finance › Goods Received: View reads (and the open order lines to pick),
    /// Create adds, Edit changes, the fourth tick (Delete) cancels.
    ///   GET  api/finance/orders/receipt-note/new?date=          series, next number, default date
    ///   GET  api/finance/orders/receipt-note?chip&amp;showCancelled&amp;from&amp;to&amp;search&amp;skip
    ///   GET  api/finance/orders/receipt-note/{id}               POST api/finance/orders/receipt-note
    ///   POST api/finance/orders/receipt-note/{id}/cancel        GET  api/finance/orders/receipt-note/{id}/history
    ///   GET  api/finance/orders/receipt-note/order-lines?party=  the open lines of the supplier's approved orders
    /// </summary>
    [ApiController]
    [Route("api/finance/orders/receipt-note")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceGrvController : ControllerBase
    {
        public const string Menu = "/finance/vouchers/goods-received";

        private readonly IFinanceGrvService _grv;
        private readonly IFinanceOrderService _orders;
        private readonly TenantContext _tenant;

        public FinanceGrvController(IFinanceGrvService grv, IFinanceOrderService orders, TenantContext tenant)
        {
            _grv = grv;
            _orders = orders;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private int Branch() => _tenant.LocationId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet("new")]   // the list needs it too (series, date, books start): View is enough, the save asks for Create
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> New([FromQuery] DateTime? date = null) => Ok(await _grv.NewGrv(Company(), Branch(), Caller(), date));

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> List([FromQuery] GrvListQueryDto q) => Ok(await _grv.List(Company(), Branch(), q));

        [HttpGet("{id:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _grv.Get(Company(), Branch(), id));

        [HttpGet("{id:int}/history")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> History(int id) => Ok(await _grv.History(Company(), Branch(), id));

        /// <summary>The open lines of approved orders of one supplier (or all), for picking on a GRV.</summary>
        [HttpGet("order-lines")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> OrderLines([FromQuery] int? party = null) => Ok(await _orders.PendingLines(Company(), Branch(), party));

        /// <summary>Create for a new GRV, Edit for a change (by VoucherId).</summary>
        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(GrvDto.VoucherId))]
        public async Task<IActionResult> Save([FromBody] GrvDto dto) => Ok(await _grv.Save(Company(), Branch(), Caller(), Ip(), dto));

        /// <summary>The fourth tick (Delete in Users &amp; Roles) cancels.</summary>
        [HttpPost("{id:int}/cancel")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> Cancel(int id, [FromBody] OrderActionDto dto) => Ok(await _grv.Cancel(Company(), Branch(), Caller(), Ip(), id, dto));
    }
}
