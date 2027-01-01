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
    /// Finance › Inventory › Project Material (page 49, voucher types 21 and 22): goods issued from stock to a project, and what came back,
    /// of the caller's branch. The company, the branch and the person come from the token.
    /// Rights on the menu Finance Project Material (MainDB 136): View reads, Create issues and takes back, Edit changes an issue, the
    /// fourth tick (Delete) cancels. Costs are sent only with View on Finance Stock Value.
    ///   GET  api/finance/project-material?kind&amp;projectId&amp;itemId&amp;showCancelled&amp;from&amp;to&amp;search&amp;skip
    ///   GET  api/finance/project-material/new?date=     GET .../new-return?date=     GET .../stock?asOn&amp;fromGodownId&amp;voucherId
    ///   GET  api/finance/project-material/projects      GET .../open?projectId=      GET .../report?from&amp;to&amp;projectId
    ///   GET  api/finance/project-material/{id}          GET .../{id}/history
    ///   POST api/finance/project-material               POST .../return              POST .../{id}/cancel
    /// </summary>
    [ApiController]
    [Route("api/finance/project-material")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceProjectMaterialController : ControllerBase
    {
        public const string Menu = "/finance/inventory/project-material";

        private readonly IFinanceProjectMaterialService _material;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public FinanceProjectMaterialController(IFinanceProjectMaterialService material, IMenuRightsService rights, TenantContext tenant)
        {
            _material = material;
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
        public async Task<IActionResult> List([FromQuery] ProjectMaterialListQueryDto q) => Ok(await _material.List(Company(), Branch(), q, await MaySeeValue()));

        [HttpGet("new")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> New([FromQuery] DateTime? date = null) => Ok(await _material.NewVoucher(Company(), Branch(), Caller(), false, date));

        [HttpGet("new-return")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> NewReturn([FromQuery] DateTime? date = null) => Ok(await _material.NewVoucher(Company(), Branch(), Caller(), true, date));

        [HttpGet("stock")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Stock([FromQuery] GodownStockQueryDto q) => Ok(await _material.Stock(Company(), Branch(), q, await MaySeeValue()));

        [HttpGet("projects")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Projects() => Ok(await _material.Projects(Company(), Branch(), await MaySeeValue()));

        [HttpGet("open")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Open([FromQuery] int projectId) => Ok(await _material.Open(Company(), Branch(), projectId, await MaySeeValue()));

        [HttpGet("report")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Report([FromQuery] DateTime? from = null, [FromQuery] DateTime? to = null, [FromQuery] int? projectId = null)
            => Ok(await _material.Report(Company(), Branch(), from, to, projectId, await MaySeeValue()));

        [HttpGet("{id:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _material.Get(Company(), Branch(), id, await MaySeeValue()));

        [HttpGet("{id:int}/history")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> History(int id) => Ok(await _material.History(Company(), Branch(), id));

        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(ProjectMaterialDto.VoucherId))]
        public async Task<IActionResult> Save([FromBody] ProjectMaterialDto dto) => Ok(await _material.Issue(Company(), Branch(), Caller(), Ip(), dto));

        [HttpPost("return")]
        [MenuRight(Menu, MenuRightKind.Create)]
        public async Task<IActionResult> TakeBack([FromBody] ProjectMaterialDto dto) => Ok(await _material.TakeBack(Company(), Branch(), Caller(), Ip(), dto));

        [HttpPost("{id:int}/cancel")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> Cancel(int id, [FromBody] OrderActionDto dto) => Ok(await _material.Cancel(Company(), Branch(), Caller(), Ip(), id, dto));
    }
}
