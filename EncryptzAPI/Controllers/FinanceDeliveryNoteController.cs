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
    /// Delivery Note (DC, ProjectDB 99, MainDB 120). The tenant, the person and the branch come from the token; a DC of another
    /// branch is not shown or changed. Rights on Finance › Delivery Note: View reads, Create adds, Edit changes, the fourth tick
    /// (Delete) cancels. The DC lines an invoice picks are read with the Sales Invoice right (api/finance/sales-invoice/dc-lines).
    ///   GET  api/finance/delivery-note/new?date=          series, next number, default date
    ///   GET  api/finance/delivery-note?chip&amp;showCancelled&amp;from&amp;to&amp;search&amp;skip
    ///   GET  api/finance/delivery-note/{id}               POST api/finance/delivery-note
    ///   POST api/finance/delivery-note/{id}/cancel        GET  api/finance/delivery-note/{id}/history
    ///   GET  api/finance/delivery-note/pending/{party}?id=  the customer's DCs not fully invoiced
    /// </summary>
    [ApiController]
    [Route("api/finance/delivery-note")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceDeliveryNoteController : ControllerBase
    {
        public const string Menu = "/finance/vouchers/delivery-note";

        private readonly IFinanceDeliveryNoteService _dc;
        private readonly TenantContext _tenant;

        public FinanceDeliveryNoteController(IFinanceDeliveryNoteService dc, TenantContext tenant)
        {
            _dc = dc;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private int Branch() => _tenant.LocationId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet("new")]   // the list needs it too (series, date, books start): View is enough, the save asks for Create
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> New([FromQuery] DateTime? date = null) => Ok(await _dc.NewNote(Company(), Branch(), Caller(), date));

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> List([FromQuery] DeliveryNoteListQueryDto q) => Ok(await _dc.List(Company(), Branch(), q));

        [HttpGet("{id:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _dc.Get(Company(), Branch(), id));

        [HttpGet("{id:int}/history")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> History(int id) => Ok(await _dc.History(Company(), Branch(), id));

        /// <summary>The customer's DCs not fully invoiced (besides DC <paramref name="id"/>).</summary>
        [HttpGet("pending/{party:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Pending(int party, [FromQuery] int id = 0) => Ok(await _dc.Pending(Company(), Branch(), party, id));

        /// <summary>Create for a new DC, Edit for a change (by VoucherId).</summary>
        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(DeliveryNoteDto.VoucherId))]
        public async Task<IActionResult> Save([FromBody] DeliveryNoteDto dto) => Ok(await _dc.Save(Company(), Branch(), Caller(), Ip(), dto));

        /// <summary>The fourth tick (Delete in Users &amp; Roles) cancels.</summary>
        [HttpPost("{id:int}/cancel")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> Cancel(int id, [FromBody] OrderActionDto dto) => Ok(await _dc.Cancel(Company(), Branch(), Caller(), Ip(), id, dto));
    }
}
