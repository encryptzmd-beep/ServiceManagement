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
    /// Finance › Inventory › Godown Transfer (page 40, voucher type 20): goods moved from one godown of the branch to another. The
    /// company, the branch and the person come from the token. Rights on the menu Finance Godown Transfer (MainDB 127): View reads,
    /// Create moves goods, Edit changes a transfer, the fourth tick (Delete) cancels. Costs and values are sent only with View on
    /// Finance Stock Value.
    ///   GET  api/finance/godown-transfers?godownId&amp;showCancelled&amp;from&amp;to&amp;search&amp;skip     GET api/finance/godown-transfers/new?date=
    ///   GET  api/finance/godown-transfers/stock?asOn&amp;fromGodownId&amp;toGodownId&amp;voucherId        what can be moved
    ///   GET  api/finance/godown-transfers/{id}     GET api/finance/godown-transfers/{id}/history
    ///   POST api/finance/godown-transfers          POST api/finance/godown-transfers/{id}/cancel
    /// </summary>
    [ApiController]
    [Route("api/finance/godown-transfers")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceGodownTransferController : ControllerBase
    {
        public const string Menu = "/finance/inventory/godown-transfer";

        private readonly IFinanceGodownTransferService _transfers;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public FinanceGodownTransferController(IFinanceGodownTransferService transfers, IMenuRightsService rights, TenantContext tenant)
        {
            _transfers = transfers;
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
        public async Task<IActionResult> List([FromQuery] GodownTransferListQueryDto q) => Ok(await _transfers.List(Company(), Branch(), q, await MaySeeValue()));

        [HttpGet("new")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> New([FromQuery] DateTime? date = null) => Ok(await _transfers.NewTransfer(Company(), Branch(), Caller(), date));

        [HttpGet("stock")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Stock([FromQuery] GodownStockQueryDto q) => Ok(await _transfers.Stock(Company(), Branch(), q, await MaySeeValue()));

        [HttpGet("{id:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _transfers.Get(Company(), Branch(), id, await MaySeeValue()));

        [HttpGet("{id:int}/history")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> History(int id) => Ok(await _transfers.History(Company(), Branch(), id));

        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(GodownTransferDto.VoucherId))]
        public async Task<IActionResult> Save([FromBody] GodownTransferDto dto) => Ok(await _transfers.Save(Company(), Branch(), Caller(), Ip(), dto));

        [HttpPost("{id:int}/cancel")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> Cancel(int id, [FromBody] OrderActionDto dto) => Ok(await _transfers.Cancel(Company(), Branch(), Caller(), Ip(), id, dto));
    }
}
