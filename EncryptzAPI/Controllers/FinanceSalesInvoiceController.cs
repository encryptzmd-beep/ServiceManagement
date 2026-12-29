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
    /// Sales Invoice (ProjectDB 98, MainDB 119). The tenant, the person and the branch come from the token; an invoice of another
    /// branch is not shown or changed. Rights on Finance › Sales Invoice: View reads (and works an invoice out, the customer and the
    /// item's stock and rate), Create adds, Edit changes, the fourth tick (Delete) cancels.
    ///   GET  api/finance/sales-invoice/new?date=              series, next number, default date
    ///   GET  api/finance/sales-invoice?showCancelled&amp;seriesId&amp;from&amp;to&amp;search&amp;skip
    ///   GET  api/finance/sales-invoice/{id}                   POST api/finance/sales-invoice
    ///   POST api/finance/sales-invoice/compute                the GST, charges, totals, postings and credit; nothing saved
    ///   POST api/finance/sales-invoice/{id}/cancel            GET  api/finance/sales-invoice/{id}/history
    ///   GET  api/finance/sales-invoice/party/{id}?id=         the customer: credit limit, balance, ship-to addresses
    ///   GET  api/finance/sales-invoice/item/{itemId}?party&amp;id&amp;date&amp;qty   the rate, batches and serial numbers in stock
    ///   GET  api/finance/sales-invoice/dc-lines?party&amp;id    delivery note lines not invoiced yet (ProjectDB 99)
    /// </summary>
    [ApiController]
    [Route("api/finance/sales-invoice")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceSalesInvoiceController : ControllerBase
    {
        public const string Menu = "/finance/vouchers/sales-invoice";

        private readonly IFinanceSalesInvoiceService _sales;
        private readonly IFinanceDeliveryNoteService _dc;
        private readonly TenantContext _tenant;

        public FinanceSalesInvoiceController(IFinanceSalesInvoiceService sales, IFinanceDeliveryNoteService dc, TenantContext tenant)
        {
            _sales = sales;
            _dc = dc;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private int Branch() => _tenant.LocationId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet("new")]   // the list needs it too (series, date, books start): View is enough, the save asks for Create
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> New([FromQuery] DateTime? date = null) => Ok(await _sales.NewInvoice(Company(), Branch(), Caller(), date));

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> List([FromQuery] SalesInvoiceListQueryDto q) => Ok(await _sales.List(Company(), Branch(), q));

        [HttpGet("{id:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _sales.Get(Company(), Branch(), id));

        [HttpGet("{id:int}/history")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> History(int id) => Ok(await _sales.History(Company(), Branch(), id));

        /// <summary>The customer of an invoice: credit limit and mode, balance at all branches (without invoice <paramref name="id"/>), ship-to addresses.</summary>
        [HttpGet("party/{party:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Party(int party, [FromQuery] int id = 0) => Ok(await _sales.Party(Company(), party, id));

        /// <summary>An item on a line: the rate it takes, batches and serial numbers in stock at the branch, the customer's last rate.</summary>
        [HttpGet("item/{itemId:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Item(int itemId, [FromQuery] int? party = null, [FromQuery] int id = 0, [FromQuery] DateTime? date = null, [FromQuery] decimal? qty = null)
            => Ok(await _sales.ItemInfo(Company(), Branch(), itemId, party, id, date, qty));

        /// <summary>The delivery note lines of a customer not fully invoiced (Alt+O), besides invoice <paramref name="id"/> (ProjectDB 99).</summary>
        [HttpGet("dc-lines")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> DcLines([FromQuery] int party, [FromQuery] int id = 0) => Ok(await _dc.OpenLines(Company(), Branch(), party, id));

        /// <summary>The active salesmen of the branch.</summary>
        [HttpGet("salesmen")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Salesmen() => Ok(await _sales.Salesmen(Company(), Branch()));

        /// <summary>The open projects of the branch besides General (ProjectDB 116).</summary>
        [HttpGet("projects")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Projects() => Ok(await _sales.Projects(Company(), Branch()));

        /// <summary>The figures of an invoice being typed: nothing is saved.</summary>
        [HttpPost("compute")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Compute([FromBody] SalesInvoiceDto dto) => Ok(await _sales.Compute(Company(), Branch(), dto));

        /// <summary>Create for a new invoice, Edit for a change (by VoucherId).</summary>
        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(SalesInvoiceDto.VoucherId))]
        public async Task<IActionResult> Save([FromBody] SalesInvoiceDto dto) => Ok(await _sales.Save(Company(), Branch(), Caller(), Ip(), dto));

        /// <summary>The fourth tick (Delete in Users &amp; Roles) cancels; the receipt saved with it is cancelled too.</summary>
        [HttpPost("{id:int}/cancel")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> Cancel(int id, [FromBody] OrderActionDto dto) => Ok(await _sales.Cancel(Company(), Branch(), Caller(), Ip(), id, dto));
    }
}
