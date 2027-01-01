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
    /// Finance › Search everything (Ctrl+K, page 61). Read only. The tenant and the branch come from the token. Open to everyone in Finance, but each
    /// kind is looked for only with View on a page that shows it: nobody finds here what the pages would refuse.
    ///   GET api/finance/search?q=mary            a few of each kind
    ///   GET api/finance/search?q=mary&amp;only=vouchers&amp;skip=5   the next ones of a kind (ledgers, items, serials, vouchers, amount)
    /// </summary>
    [ApiController]
    [Route("api/finance/search")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceSearchController : ControllerBase
    {
        public const string LedgersMenu = "/finance/masters/ledgers";

        private readonly IFinanceSearchService _search;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public FinanceSearchController(IFinanceSearchService search, IMenuRightsService rights, TenantContext tenant) { _search = search; _rights = rights; _tenant = tenant; }

        /// <summary>A ledger or item is found with View on its list or its report; the balance and the stock only with the report.</summary>
        public static SearchScope ScopeOf(UserMenuRights rights)
        {
            bool May(string menu) => FinanceMenuRightsDto.Of(rights, menu).View;
            bool balance = May(FinanceReportsController.LedgerMenu), stock = May(FinanceStockReportController.Menu);
            return new SearchScope
            {
                Ledgers = balance || May(LedgersMenu), Balance = balance, Items = stock || May(FinanceItemsController.Menu), Stock = stock, Serials = May(FinanceStockReportController.SerialMenu),
                Types = FinanceGatewayController.Allowed(rights, FinanceGatewayController.TypeMenus), Returns = FinanceGatewayController.Allowed(rights, FinanceGatewayController.ReturnMenus),
            };
        }

        [HttpGet]
        public async Task<IActionResult> Find([FromQuery] string? q, [FromQuery] string? only = null, [FromQuery] int skip = 0)
        {
            // read as MenuRightFilter reads them (FinanceController.Me does the same)
            int? location = int.TryParse(User.FindFirst("LocationId")?.Value, out var loc) && loc > 0 ? loc : null;
            var rights = await _rights.GetRights(MainIdentity.UserId(User), _tenant.CompanyId, "ACCOUNTS", User.FindFirst("PlatformAdmin")?.Value == "true", location);
            return Ok(await _search.Find(_tenant.CompanyId, _tenant.LocationId, ScopeOf(rights), q, only, skip));
        }
    }
}
