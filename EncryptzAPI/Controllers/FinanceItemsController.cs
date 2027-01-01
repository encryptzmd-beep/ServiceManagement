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
    /// Finance › Masters › Items (page 23, ProjectDB 86, MainDB 111). The company and the person come from the token.
    /// Everyone with Finance may read; a save follows the caller's rights on Finance › Items: Create for a new item or
    /// group, Edit for a change. The bring-in of products and spare parts is for the owner.
    ///   GET  api/finance/items/page            groups, units, stock settings, the HSN list in use
    ///   GET  api/finance/items                 the list (chips, group, find, paging)
    ///   GET  api/finance/items/{id}            one item with today's GST
    ///   POST api/finance/items                 create / alter (a linked item writes back to its product / spare part)
    ///   POST api/finance/items/groups          create / alter a group
    ///   GET  api/finance/items/erp-summary | POST api/finance/items/from-erp
    ///   GET  api/finance/items/link?productMasterId=&amp;sparePartId=   the Finance tab of the ERP screens
    ///   GET  api/finance/items/gst-options?code=   the rates of an HSN today when it has more than one (the item chooses)
    ///   GET  api/finance/items/{id}/stock?locationId=&amp;godownId=&amp;asOn=   stock by branch, godown and batch, serials in stock (ProjectDB 93)
    /// History: GET api/finance/audit/Item?id= (FinanceController).
    /// </summary>
    [ApiController]
    [Route("api/finance/items")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceItemsController : ControllerBase
    {
        public const string Menu = "/finance/masters/items";
        public const string OwnerOnly = "Only the owner (company admin) can create items from the products and spare parts.";

        private readonly IFinanceItemService _items;
        private readonly IFinanceStockService _stock;
        private readonly TenantContext _tenant;

        public FinanceItemsController(IFinanceItemService items, IFinanceStockService stock, TenantContext tenant)
        {
            _items = items;
            _stock = stock;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();
        private bool IsOwner() => ModuleAccess.IsCompanyAdminRole(User.FindFirst(ClaimTypes.Role)?.Value);

        [HttpGet("page")]
        public async Task<IActionResult> Page() => Ok(await _items.Page(Company(), Caller()));

        [HttpGet]
        public async Task<IActionResult> List([FromQuery] ItemListQuery query) => Ok(await _items.List(Company(), query));

        [HttpGet("{id:int}")]
        public async Task<IActionResult> Get(int id) => Ok(await _items.Get(Company(), id));

        /// <summary>What is still in stock, shown before the item is deactivated.</summary>
        [HttpGet("{id:int}/in-use")]
        public async Task<IActionResult> InUse(int id) => Ok(await _items.InUse(Company(), id));

        [HttpGet("{id:int}/stock")]
        public async Task<IActionResult> Stock(int id, [FromQuery] int? locationId, [FromQuery] int? godownId, [FromQuery] DateTime? asOn)
        {
            var r = await _stock.OnHand(Company(), id, locationId, godownId, asOn);
            if (r.Data != null) r.Data.BranchLevel = await _stock.BranchLevel(Company(), _tenant.LocationId, id);
            return Ok(r);
        }

        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(ItemDto.ItemId))]
        public async Task<IActionResult> Save([FromBody] ItemDto dto) => Ok(await _items.Save(Company(), Caller(), Ip(), dto));

        [HttpPost("groups")]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(ItemGroupDto.ItemGroupId))]
        public async Task<IActionResult> SaveGroup([FromBody] ItemGroupDto dto) => Ok(await _items.SaveGroup(Company(), Caller(), Ip(), dto));

        [HttpGet("erp-summary")]
        public async Task<IActionResult> ErpSummary() => Ok(await _items.ErpSummary(Company()));

        [HttpPost("from-erp")]
        public async Task<IActionResult> FromErp()
        {
            if (!IsOwner()) return StatusCode(StatusCodes.Status403Forbidden, ApiResponse<object>.Fail(OwnerOnly));
            return Ok(await _items.FromErp(Company(), Caller()));
        }

        // called from the Product and Spare parts screens, which run under their own modules; it only reads the item of the tenant's own product or part
        [HttpGet("gst-options")]
        public async Task<IActionResult> GstOptions([FromQuery] string? code) => Ok(await _items.GstOptions(Company(), code));

        [HttpGet("link")]
        [AppModule("ACCOUNTS", "SUPPLYCHAIN", "SALES", "SERVICE")]
        public async Task<IActionResult> Link([FromQuery] int? productMasterId, [FromQuery] int? sparePartId)
            => Ok(await _items.Link(Company(), productMasterId, sparePartId));
    }
}
