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
    /// Finance › Masters › Item Groups (page 24, ProjectDB 87, MainDB 112). Everyone with Finance may read;
    /// a save follows the caller's rights on Finance › Item Groups: Create for a new group, Edit for a change.
    ///   GET  api/finance/item-groups      the tree with item counts and the Primary count
    ///   POST api/finance/item-groups      create / rename / move / deactivate (a category group renames the product category)
    /// History: GET api/finance/audit/ItemGroup?id= (FinanceController).
    /// </summary>
    [ApiController]
    [Route("api/finance/item-groups")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceItemGroupsController : ControllerBase
    {
        public const string Menu = "/finance/masters/item-groups";

        private readonly IFinancePriceListService _lists;
        private readonly IFinanceItemService _items;
        private readonly TenantContext _tenant;

        public FinanceItemGroupsController(IFinancePriceListService lists, IFinanceItemService items, TenantContext tenant)
        {
            _lists = lists;
            _items = items;
            _tenant = tenant;
        }

        [HttpGet]
        public async Task<IActionResult> Tree() => Ok(await _lists.GroupTree(_tenant.CompanyId));

        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(ItemGroupDto.ItemGroupId))]
        public async Task<IActionResult> Save([FromBody] ItemGroupDto dto)
            => Ok(await _items.SaveGroup(_tenant.CompanyId, User.GetTenantUserId(), HttpContext.Connection.RemoteIpAddress?.ToString(), dto));
    }

    /// <summary>
    /// Finance › Masters › Price Lists (page 24, ProjectDB 87, MainDB 112). Everyone with Finance may read;
    /// Create for a new list, Edit for a change and for rates.
    ///   GET  api/finance/price-lists                  lists, branches, groups
    ///   POST api/finance/price-lists                  create / alter a list
    ///   GET  api/finance/price-lists/{id}/rates       the grid as on a date (group, find, paging)
    ///   POST api/finance/price-lists/{id}/rates       rates from a date (a new row per rate; null = back to the item's rate)
    ///   POST api/finance/price-lists/{id}/fill        Fill rates: the suggested rates only, nothing saved
    ///   POST api/finance/price-lists/{id}/import      the check of an Excel sheet, nothing saved
    ///   GET  api/finance/price?itemId=&amp;ledgerId=&amp;locationId=&amp;date=&amp;qty=   the rate a voucher takes
    /// History: GET api/finance/audit/PriceList?id= (FinanceController).
    /// </summary>
    [ApiController]
    [Route("api/finance/price-lists")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinancePriceListsController : ControllerBase
    {
        public const string Menu = "/finance/masters/price-lists";

        private readonly IFinancePriceListService _lists;
        private readonly TenantContext _tenant;

        public FinancePriceListsController(IFinancePriceListService lists, TenantContext tenant)
        {
            _lists = lists;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet]
        public async Task<IActionResult> Page() => Ok(await _lists.Page(Company()));

        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(PriceListDto.PriceListId))]
        public async Task<IActionResult> Save([FromBody] PriceListDto dto) => Ok(await _lists.Save(Company(), Caller(), Ip(), dto));

        [HttpGet("{id:int}/rates")]
        public async Task<IActionResult> Rates(int id, [FromQuery] PriceRateQuery query) => Ok(await _lists.Rates(Company(), id, query));

        [HttpPost("{id:int}/rates")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        [RequestSizeLimit(4_000_000)]
        public async Task<IActionResult> SaveRates(int id, [FromBody] PriceRateSaveDto dto) => Ok(await _lists.SaveRates(Company(), Caller(), Ip(), id, dto));

        [HttpPost("{id:int}/fill")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Fill(int id, [FromBody] PriceFillDto dto) => Ok(await _lists.Fill(Company(), id, dto));

        [HttpPost("{id:int}/import")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        [RequestSizeLimit(4_000_000)]
        public async Task<IActionResult> Import(int id, [FromBody] PriceImportDto dto) => Ok(await _lists.ImportCheck(Company(), id, dto));

        [HttpGet("/api/finance/price")]
        public async Task<IActionResult> Price([FromQuery] int itemId, [FromQuery] int? ledgerId, [FromQuery] int? locationId,
                                               [FromQuery] DateTime? date, [FromQuery] decimal? qty)
            => Ok(await _lists.PriceFor(Company(), itemId, ledgerId, locationId, date, qty));
    }
}
