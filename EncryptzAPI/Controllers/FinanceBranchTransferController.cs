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
    /// Finance › Inventory › Branch Transfer (page 43, voucher types 15 and 16): goods sent from the caller's branch to another one, and
    /// received there. The company, the branch and the person come from the token; a transfer is seen by the two branches of it only.
    /// Rights on the menu Finance Branch Transfer (MainDB 130): View reads, Create sends, receives and takes back, Edit changes a
    /// transfer, the fourth tick (Delete) cancels. Values and ledger entries are sent only with View on Finance Stock Value, except to
    /// the print: a challan and an invoice must show the value of the goods.
    ///   GET  api/finance/branch-transfers?side&amp;otherId&amp;state&amp;showCancelled&amp;from&amp;to&amp;search&amp;skip
    ///   GET  api/finance/branch-transfers/new?date=        GET api/finance/branch-transfers/new-receipt?date=
    ///   GET  api/finance/branch-transfers/stock?asOn&amp;fromGodownId&amp;voucherId       what can be sent
    ///   POST api/finance/branch-transfers/preview                                  the value and the GST of what is typed
    ///   GET  api/finance/branch-transfers/{id}     GET .../{id}/print     GET .../{id}/history
    ///   POST api/finance/branch-transfers          POST .../{id}/receive  POST .../{id}/take-back  POST .../{id}/cancel
    /// </summary>
    [ApiController]
    [Route("api/finance/branch-transfers")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceBranchTransferController : ControllerBase
    {
        public const string Menu = "/finance/inventory/branch-transfer";

        private readonly IFinanceBranchTransferService _transfers;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public FinanceBranchTransferController(IFinanceBranchTransferService transfers, IMenuRightsService rights, TenantContext tenant)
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
        public async Task<IActionResult> List([FromQuery] BranchTransferListQueryDto q) => Ok(await _transfers.List(Company(), Branch(), q, await MaySeeValue()));

        [HttpGet("new")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> New([FromQuery] DateTime? date = null) => Ok(await _transfers.NewTransfer(Company(), Branch(), Caller(), date));

        [HttpGet("new-receipt")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> NewReceipt([FromQuery] DateTime? date = null) => Ok(await _transfers.NewReceipt(Company(), Branch(), Caller(), date));

        [HttpPost("preview")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Preview([FromBody] BranchTransferDto dto) => Ok(await _transfers.Preview(Company(), Branch(), dto, await MaySeeValue()));

        [HttpGet("stock")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Stock([FromQuery] GodownStockQueryDto q) => Ok(await _transfers.Stock(Company(), Branch(), q, await MaySeeValue()));

        [HttpGet("{id:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _transfers.Get(Company(), Branch(), id, await MaySeeValue()));

        [HttpGet("{id:int}/print")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Print(int id) => Ok(await _transfers.Get(Company(), Branch(), id, true));

        [HttpGet("{id:int}/history")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> History(int id) => Ok(await _transfers.History(Company(), Branch(), id));

        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(BranchTransferDto.VoucherId))]
        public async Task<IActionResult> Save([FromBody] BranchTransferDto dto) => Ok(await _transfers.Save(Company(), Branch(), Caller(), Ip(), dto, await MaySeeValue()));

        [HttpPost("{id:int}/receive")]
        [MenuRight(Menu, MenuRightKind.Create)]
        public async Task<IActionResult> Receive(int id, [FromBody] BranchReceiveDto dto) => Ok(await _transfers.Receive(Company(), Branch(), Caller(), Ip(), id, dto, false));

        [HttpPost("{id:int}/take-back")]
        [MenuRight(Menu, MenuRightKind.Create)]
        public async Task<IActionResult> TakeBack(int id, [FromBody] BranchReceiveDto dto) => Ok(await _transfers.Receive(Company(), Branch(), Caller(), Ip(), id, dto, true));

        [HttpPost("{id:int}/cancel")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> Cancel(int id, [FromBody] OrderActionDto dto) => Ok(await _transfers.Cancel(Company(), Branch(), Caller(), Ip(), id, dto));
    }
}
