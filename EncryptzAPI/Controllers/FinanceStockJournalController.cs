using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using EncryptzBL.Infrastructure.User.Modules;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › Inventory › Stock Journal (page 41, voucher type 13): goods used and goods made from them. The company, the branch and
    /// the person come from the token. Rights on the menu Finance Stock Journal (MainDB 128): View reads, Create saves a new one, Edit
    /// changes one, the fourth tick (Delete) cancels. Costs are sent, and taken, only with View on Finance Stock Value.
    ///   GET  api/finance/stock-journals?kind&amp;showCancelled&amp;from&amp;to&amp;search&amp;skip     GET api/finance/stock-journals/new?date=
    ///   GET  api/finance/stock-journals/stock?asOn&amp;fromGodownId&amp;voucherId    what can be used     GET api/finance/stock-journals/items   what can be made
    ///   GET  api/finance/stock-journals/boms     the items that can be filled from a BOM     GET api/finance/stock-journals/boms/{itemId}?asOn=     one BOM
    ///   GET  api/finance/stock-journals/{id}     GET api/finance/stock-journals/{id}/history
    ///   POST api/finance/stock-journals          POST api/finance/stock-journals/{id}/cancel
    /// </summary>
    [ApiController]
    [Route("api/finance/stock-journals")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceStockJournalController : ControllerBase
    {
        public const string Menu = "/finance/inventory/stock-journal";

        private readonly IFinanceStockJournalService _journals;
        private readonly IFinanceBomService _boms;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public FinanceStockJournalController(IFinanceStockJournalService journals, IFinanceBomService boms, IMenuRightsService rights, TenantContext tenant)
        {
            _journals = journals;
            _boms = boms;
            _rights = rights;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private int Branch() => _tenant.LocationId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        private async Task<bool> MaySeeValue()
        {
            int? location = int.TryParse(User.FindFirst("LocationId")?.Value, out var loc) && loc > 0 ? loc : null;
            var rights = await _rights.GetRights(MainIdentity.UserId(User), _tenant.CompanyId, "ACCOUNTS",
                User.FindFirst("PlatformAdmin")?.Value == "true", location);
            return FinanceMenuRightsDto.Of(rights, FinanceStockReportController.ValueMenu).View;
        }

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> List([FromQuery] StockJournalListQueryDto q) => Ok(await _journals.List(Company(), Branch(), q, await MaySeeValue()));

        [HttpGet("new")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> New([FromQuery] DateTime? date = null) => Ok(await _journals.NewJournal(Company(), Branch(), Caller(), date));

        [HttpGet("stock")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Stock([FromQuery] GodownStockQueryDto q) => Ok(await _journals.Stock(Company(), Branch(), q, await MaySeeValue()));

        [HttpGet("items")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Items() => Ok(await _journals.Items(Company()));

        /// <summary>Fill from BOM: the active BOMs, without costs. The right on this page is enough; the BOM page has its own.</summary>
        [HttpGet("boms")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Boms() => Ok(await _boms.Usable(Company(), Branch()));

        [HttpGet("boms/{itemId:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Bom(int itemId, [FromQuery] DateTime? asOn = null) => Ok(await _boms.OfItem(Company(), Branch(), itemId, asOn, await MaySeeValue()));

        [HttpGet("{id:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _journals.Get(Company(), Branch(), id, await MaySeeValue()));

        [HttpGet("{id:int}/history")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> History(int id) => Ok(await _journals.History(Company(), Branch(), id, await MaySeeValue()));

        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(StockJournalDto.VoucherId))]
        public async Task<IActionResult> Save([FromBody] StockJournalDto dto) => Ok(await _journals.Save(Company(), Branch(), Caller(), Ip(), dto, await MaySeeValue()));

        [HttpPost("{id:int}/cancel")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> Cancel(int id, [FromBody] OrderActionDto dto) => Ok(await _journals.Cancel(Company(), Branch(), Caller(), Ip(), id, dto));
    }
}
