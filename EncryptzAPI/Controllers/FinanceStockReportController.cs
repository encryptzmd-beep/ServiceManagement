using EncryptzBL.Common;
using EncryptzAPI.Middleware;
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
    /// Finance › Reports › Stock Summary and Stock Item Ledger (page 37). Read only. The company and the branch come from the
    /// token. View on Finance Stock Summary opens it; cost and value are sent only with View on Finance Stock Value (MainDB 124).
    ///   GET api/finance/stock-report/summary?from=&amp;to=&amp;godownId=&amp;all=
    ///   GET api/finance/stock-report/items/{itemId}?from=&amp;to=&amp;godownId=&amp;skip=&amp;take=
    /// and Batch / Expiry (page 45), opened by View on Finance Batch Expiry (MainDB 132):
    ///   GET api/finance/stock-report/batches?on=&amp;usedUp=
    ///   GET api/finance/stock-report/batches/{itemId}?batch=&amp;on=
    /// and Serial Tracking (page 46), opened by View on Finance Serial Tracking (MainDB 133); it has no cost:
    ///   GET api/finance/stock-report/serials?card=&amp;itemId=&amp;godownId=&amp;find=&amp;skip=&amp;take=
    ///   GET api/finance/stock-report/serials/{itemId}?serial=
    /// and Stock Analysis (page 47), opened by View on Finance Stock Analysis (MainDB 134); Edit sets the reorder level of the branch:
    ///   GET api/finance/stock-report/movement?on=&amp;days=     GET .../reorder     GET .../ageing?on=
    ///   PUT api/finance/stock-report/reorder/{itemId}/level
    ///   GET api/finance/stock-report/gross-profit?from=&amp;to=&amp;view=&amp;itemId=&amp;projectId=     GET .../gross-profit/{voucherId}
    /// </summary>
    [ApiController]
    [Route("api/finance/stock-report")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceStockReportController : ControllerBase
    {
        public const string Menu = "/finance/reports/stock-summary";
        public const string ValueMenu = "/finance/reports/stock-summary/value";
        public const string BatchMenu = "/finance/reports/batches";
        public const string SerialMenu = "/finance/reports/serials";
        public const string AnalysisMenu = "/finance/reports/stock-analysis";
        public const string ProfitMenu = "/finance/reports/gross-profit";

        private readonly IFinanceStockReportService _stock;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public FinanceStockReportController(IFinanceStockReportService stock, IMenuRightsService rights, TenantContext tenant)
        {
            _stock = stock;
            _rights = rights;
            _tenant = tenant;
        }

        /// <summary>Whether the caller may see what stock costs (read as MenuRightFilter reads the rights).</summary>
        private Task<bool> MaySeeValue() => MayView(ValueMenu);

        private async Task<bool> MayView(params string[] menus)
        {
            int? location = int.TryParse(User.FindFirst("LocationId")?.Value, out var loc) && loc > 0 ? loc : null;
            var rights = await _rights.GetRights(MainIdentity.UserId(User), _tenant.CompanyId, "ACCOUNTS",
                User.FindFirst("PlatformAdmin")?.Value == "true", location);
            return menus.Any(m => FinanceMenuRightsDto.Of(rights, m).View);
        }

        [HttpGet("summary")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Summary([FromQuery] StockSummaryQueryDto q)
            => Ok(await _stock.Summary(_tenant.CompanyId, _tenant.LocationId, q, await MaySeeValue()));

        [HttpGet("items/{itemId:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Ledger(int itemId, [FromQuery] StockLedgerQueryDto q)
            => Ok(await _stock.Ledger(_tenant.CompanyId, _tenant.LocationId, itemId, q, await MaySeeValue()));

        [HttpGet("batches")]
        [MenuRight(BatchMenu, MenuRightKind.View)]
        public async Task<IActionResult> Batches([FromQuery] DateTime? on, [FromQuery] bool usedUp = false)
            => Ok(await _stock.Batches(_tenant.CompanyId, _tenant.LocationId, on, usedUp, await MaySeeValue()));

        [HttpGet("batches/{itemId:int}")]
        [MenuRight(BatchMenu, MenuRightKind.View)]
        public async Task<IActionResult> Batch(int itemId, [FromQuery] string? batch, [FromQuery] DateTime? on)
            => Ok(await _stock.Batch(_tenant.CompanyId, _tenant.LocationId, itemId, batch, on, await MaySeeValue()));

        [HttpGet("serials")]
        [MenuRight(SerialMenu, MenuRightKind.View)]
        public async Task<IActionResult> Serials([FromQuery] SerialQueryDto q)
            => Ok(await _stock.Serials(_tenant.CompanyId, _tenant.LocationId, q));

        [HttpGet("serials/{itemId:int}")]
        [MenuRight(SerialMenu, MenuRightKind.View)]
        public async Task<IActionResult> Serial(int itemId, [FromQuery] string? serial)
            => Ok(await _stock.Serial(_tenant.CompanyId, _tenant.LocationId, itemId, serial));

        [HttpGet("movement")]
        [MenuRight(AnalysisMenu, MenuRightKind.View)]
        public async Task<IActionResult> Movement([FromQuery] DateTime? on, [FromQuery] int? days)
            => Ok(await _stock.Movement(_tenant.CompanyId, _tenant.LocationId, on, days, await MaySeeValue()));

        /// <summary>The last rate is a purchase rate, not a stock value: who may see purchase orders sees it too.</summary>
        [HttpGet("reorder")]
        [MenuRight(AnalysisMenu, MenuRightKind.View)]
        public async Task<IActionResult> Reorder()
            => Ok(await _stock.Reorder(_tenant.CompanyId, _tenant.LocationId, await MayView(ValueMenu, FinanceOrdersController.Menu)));

        [HttpPut("reorder/{itemId:int}/level")]
        [MenuRight(AnalysisMenu, MenuRightKind.Edit)]
        public async Task<IActionResult> SetLevel(int itemId, [FromBody] ReorderLevelDto dto)
            => Ok(await _stock.SetLevel(_tenant.CompanyId, _tenant.LocationId, itemId, dto?.Level, MainIdentity.UserId(User), HttpContext.Connection.RemoteIpAddress?.ToString()));

        /// <summary>The right to this page is the right to see what the goods cost: no Stock Value needed.</summary>
        [HttpGet("gross-profit")]
        [MenuRight(ProfitMenu, MenuRightKind.View)]
        public async Task<IActionResult> GrossProfit([FromQuery] GrossProfitQueryDto q)
            => Ok(await _stock.GrossProfit(_tenant.CompanyId, _tenant.LocationId, q));

        [HttpGet("gross-profit/{voucherId:int}")]
        [MenuRight(ProfitMenu, MenuRightKind.View)]
        public async Task<IActionResult> ProfitLines(int voucherId)
            => Ok(await _stock.ProfitLines(_tenant.CompanyId, _tenant.LocationId, voucherId));

        [HttpGet("ageing")]
        [MenuRight(AnalysisMenu, MenuRightKind.View)]
        public async Task<IActionResult> Ageing([FromQuery] DateTime? on)
            => Ok(await _stock.Ageing(_tenant.CompanyId, _tenant.LocationId, on, await MaySeeValue()));
    }
}
