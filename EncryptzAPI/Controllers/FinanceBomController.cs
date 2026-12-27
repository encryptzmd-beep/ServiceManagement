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
    /// Finance › Masters › BOM (page 42): what an item is made of, for all branches of the tenant. The tenant, the branch (for the costs)
    /// and the person come from the token. Rights on the menu Finance BOM (MainDB 129): View reads, Create adds, Edit changes, the fourth
    /// tick (Delete) deactivates and activates. Costs are sent, and taken, only with View on Finance Stock Value.
    ///   GET  api/finance/boms?showInactive&amp;search&amp;skip     GET api/finance/boms/items     GET api/finance/boms/cost/{itemId}
    ///   GET  api/finance/boms/{id}     GET api/finance/boms/{id}/history
    ///   POST api/finance/boms          POST api/finance/boms/{id}/active
    /// </summary>
    [ApiController]
    [Route("api/finance/boms")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceBomController : ControllerBase
    {
        public const string Menu = "/finance/masters/bom";

        private readonly IFinanceBomService _boms;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public FinanceBomController(IFinanceBomService boms, IMenuRightsService rights, TenantContext tenant)
        {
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
        public async Task<IActionResult> List([FromQuery] BomListQueryDto q) => Ok(await _boms.List(Company(), Branch(), q, await MaySeeValue()));

        [HttpGet("items")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Items() => Ok(await _boms.Items(Company()));

        [HttpGet("cost/{itemId:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Cost(int itemId) => Ok(await _boms.Cost(Company(), Branch(), itemId, await MaySeeValue()));

        [HttpGet("{id:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _boms.Get(Company(), Branch(), id, await MaySeeValue()));

        [HttpGet("{id:int}/history")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> History(int id) => Ok(await _boms.History(Company(), id));

        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(BomDto.BomId))]
        public async Task<IActionResult> Save([FromBody] BomDto dto) => Ok(await _boms.Save(Company(), Branch(), Caller(), Ip(), dto, await MaySeeValue()));

        [HttpPost("{id:int}/active")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> SetActive(int id, [FromBody] BomActiveDto dto) => Ok(await _boms.SetActive(Company(), Caller(), Ip(), id, dto));
    }
}
