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
    /// </summary>
    [ApiController]
    [Route("api/finance/stock-report")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceStockReportController : ControllerBase
    {
        public const string Menu = "/finance/reports/stock-summary";
        public const string ValueMenu = "/finance/reports/stock-summary/value";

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
        private async Task<bool> MaySeeValue()
        {
            int? location = int.TryParse(User.FindFirst("LocationId")?.Value, out var loc) && loc > 0 ? loc : null;
            var rights = await _rights.GetRights(MainIdentity.UserId(User), _tenant.CompanyId, "ACCOUNTS",
                User.FindFirst("PlatformAdmin")?.Value == "true", location);
            return FinanceMenuRightsDto.Of(rights, ValueMenu).View;
        }

        [HttpGet("summary")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Summary([FromQuery] StockSummaryQueryDto q)
            => Ok(await _stock.Summary(_tenant.CompanyId, _tenant.LocationId, q, await MaySeeValue()));

        [HttpGet("items/{itemId:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Ledger(int itemId, [FromQuery] StockLedgerQueryDto q)
            => Ok(await _stock.Ledger(_tenant.CompanyId, _tenant.LocationId, itemId, q, await MaySeeValue()));
    }
}
