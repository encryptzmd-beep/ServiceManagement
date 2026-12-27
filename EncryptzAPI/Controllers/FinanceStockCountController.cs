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
    /// Finance › Inventory › Physical Stock (page 39, voucher type 14): the goods of a godown are counted and the stock is corrected
    /// to the count. The company, the branch and the person come from the token. Rights on the menu Finance Physical Stock (MainDB 126):
    /// View reads, Create starts a count, Edit changes one and adjusts the stock, the fourth tick (Delete) cancels. Costs and values are
    /// sent only with View on Finance Stock Value.
    ///   GET  api/finance/stock-counts?chip&amp;showCancelled&amp;from&amp;to&amp;search&amp;skip     GET api/finance/stock-counts/new?date=
    ///   GET  api/finance/stock-counts/sheet?asOn&amp;godownId&amp;itemGroupId&amp;allItems&amp;id       the lines to count
    ///   GET  api/finance/stock-counts/{id}      GET api/finance/stock-counts/voucher/{voucherId}      GET api/finance/stock-counts/{id}/history
    ///   POST api/finance/stock-counts           POST api/finance/stock-counts/adjust                  POST api/finance/stock-counts/{id}/cancel
    /// </summary>
    [ApiController]
    [Route("api/finance/stock-counts")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceStockCountController : ControllerBase
    {
        public const string Menu = "/finance/inventory/physical-stock";

        private readonly IFinanceStockCountService _counts;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public FinanceStockCountController(IFinanceStockCountService counts, IMenuRightsService rights, TenantContext tenant)
        {
            _counts = counts;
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
        public async Task<IActionResult> List([FromQuery] StockCountListQueryDto q) => Ok(await _counts.List(Company(), Branch(), q, await MaySeeValue()));

        [HttpGet("new")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> New([FromQuery] DateTime? date = null) => Ok(await _counts.NewCount(Company(), Branch(), Caller(), date));

        [HttpGet("sheet")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Sheet([FromQuery] StockCountSheetQueryDto q) => Ok(await _counts.Sheet(Company(), Branch(), q, await MaySeeValue()));

        [HttpGet("{id:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _counts.Get(Company(), Branch(), id, null, await MaySeeValue()));

        /// <summary>The count of a voucher: how the Stock Item Ledger opens it.</summary>
        [HttpGet("voucher/{voucherId:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> OfVoucher(int voucherId) => Ok(await _counts.Get(Company(), Branch(), null, voucherId, await MaySeeValue()));

        [HttpGet("{id:int}/history")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> History(int id) => Ok(await _counts.History(Company(), Branch(), id));

        /// <summary>Saves the count; the stock is not touched (a count already adjusted is adjusted again).</summary>
        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(StockCountDto.StockCountId))]
        public async Task<IActionResult> Save([FromBody] StockCountDto dto) => Ok(await _counts.Save(Company(), Branch(), Caller(), Ip(), dto, false));

        /// <summary>Saves a count that is already there and corrects the stock to it.</summary>
        [HttpPost("adjust")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Adjust([FromBody] StockCountDto dto) => Ok(await _counts.Save(Company(), Branch(), Caller(), Ip(), dto, true));

        [HttpPost("{id:int}/cancel")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> Cancel(int id, [FromBody] OrderActionDto dto) => Ok(await _counts.Cancel(Company(), Branch(), Caller(), Ip(), id, dto));
    }
}
