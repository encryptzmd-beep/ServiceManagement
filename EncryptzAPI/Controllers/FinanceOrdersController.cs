using System.Security.Claims;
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
    /// Purchase Order (ProjectDB 94, MainDB 115). The tenant, the person and the branch come from the token; an order of
    /// another branch is not shown or changed. Rights on Finance › Purchase Order: View reads, Create adds, Edit changes and
    /// short-closes, the fourth tick (Delete) cancels. Approving is for the approver role the order needs (Finance Settings ›
    /// Approvals) or the tenant admin, with View.
    ///   GET  api/finance/orders/purchase/new?date=           series, next number, default date
    ///   GET  api/finance/orders/purchase?chip&amp;from&amp;to&amp;search&amp;skip    counts and rows
    ///   GET  api/finance/orders/purchase/{id}                POST api/finance/orders/purchase
    ///   POST api/finance/orders/purchase/{id}/approve        POST api/finance/orders/purchase/{id}/send-back
    ///   POST api/finance/orders/purchase/{id}/short-close    POST api/finance/orders/purchase/{id}/cancel
    ///   GET  api/finance/orders/purchase/{id}/history        GET  api/finance/orders/purchase/pending?party=
    /// </summary>
    [ApiController]
    [Route("api/finance/orders/purchase")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceOrdersController : ControllerBase
    {
        public const string Menu = "/finance/vouchers/purchase-order";

        private readonly IFinanceOrderService _orders;
        private readonly TenantContext _tenant;

        public FinanceOrdersController(IFinanceOrderService orders, TenantContext tenant)
        {
            _orders = orders;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private int Branch() => _tenant.LocationId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();
        private bool IsOwner() => ModuleAccess.IsCompanyAdminRole(User.FindFirst(ClaimTypes.Role)?.Value);

        [HttpGet("new")]   // the list needs it too (series, date, books start): View is enough, the save asks for Create
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> New([FromQuery] DateTime? date = null) => Ok(await _orders.NewOrder(Company(), Branch(), Caller(), date));

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> List([FromQuery] OrderListQueryDto q) => Ok(await _orders.List(Company(), Branch(), q));

        [HttpGet("{id:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _orders.Get(Company(), Branch(), Caller(), IsOwner(), id));

        [HttpGet("{id:int}/history")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> History(int id) => Ok(await _orders.History(Company(), Branch(), id));

        /// <summary>The open lines of approved orders (of one supplier): for the goods-received note and the bill.</summary>
        [HttpGet("pending")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Pending([FromQuery] int? party = null) => Ok(await _orders.PendingLines(Company(), Branch(), party));

        /// <summary>Create for a new order, Edit for a change (by VoucherId).</summary>
        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(OrderDto.VoucherId))]
        public async Task<IActionResult> Save([FromBody] OrderDto dto) => Ok(await _orders.Save(Company(), Branch(), Caller(), Ip(), dto));

        [HttpPost("{id:int}/approve")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Approve(int id, [FromBody] OrderActionDto dto)
            => Ok(await _orders.Approve(Company(), Branch(), Caller(), IsOwner(), Ip(), id, true, dto));

        [HttpPost("{id:int}/send-back")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> SendBack(int id, [FromBody] OrderActionDto dto)
            => Ok(await _orders.Approve(Company(), Branch(), Caller(), IsOwner(), Ip(), id, false, dto));

        [HttpPost("{id:int}/short-close")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> ShortClose(int id, [FromBody] OrderActionDto dto) => Ok(await _orders.ShortClose(Company(), Branch(), Caller(), Ip(), id, dto));

        /// <summary>The fourth tick (Delete in Users &amp; Roles) cancels.</summary>
        [HttpPost("{id:int}/cancel")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> Cancel(int id, [FromBody] OrderActionDto dto) => Ok(await _orders.Cancel(Company(), Branch(), Caller(), Ip(), id, dto));
    }
}
