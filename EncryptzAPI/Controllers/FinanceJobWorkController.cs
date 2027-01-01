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
    /// Finance › Inventory › Job Work (page 44, voucher types 17 and 18): material sent to a job worker, and the goods received from them,
    /// of the caller's branch. The company, the branch and the person come from the token.
    /// Rights on the menu Finance Job Work (MainDB 131): View reads, Create sends and receives, Edit changes a challan, the fourth tick
    /// (Delete) cancels. Costs are sent only with View on Finance Stock Value, except to the print of the challan: it must show the value.
    ///   GET  api/finance/job-work?side&amp;workerId&amp;state&amp;showCancelled&amp;from&amp;to&amp;search&amp;skip
    ///   GET  api/finance/job-work/pending?asOn&amp;workerId          what the job workers have
    ///   GET  api/finance/job-work/new?date=      GET .../new-receipt?date=      GET .../stock?asOn&amp;fromGodownId&amp;toGodownId&amp;voucherId
    ///   GET  api/finance/job-work/items          GET .../boms                   GET .../boms/{itemId}?asOn=
    ///   GET  api/finance/job-work/{id}           GET .../{id}/print             GET .../{id}/history
    ///   POST api/finance/job-work                POST .../{id}/receive          POST .../{id}/cancel
    /// </summary>
    [ApiController]
    [Route("api/finance/job-work")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceJobWorkController : ControllerBase
    {
        public const string Menu = "/finance/inventory/job-work";

        private readonly IFinanceJobWorkService _work;
        private readonly IFinanceStockJournalService _journals;
        private readonly IFinanceBomService _boms;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public FinanceJobWorkController(IFinanceJobWorkService work, IFinanceStockJournalService journals, IFinanceBomService boms, IMenuRightsService rights, TenantContext tenant)
        {
            _work = work;
            _journals = journals;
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
        public async Task<IActionResult> List([FromQuery] JobWorkListQueryDto q) => Ok(await _work.List(Company(), Branch(), q, await MaySeeValue()));

        [HttpGet("pending")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Pending([FromQuery] DateTime? asOn = null, [FromQuery] int? workerId = null) => Ok(await _work.Pending(Company(), Branch(), asOn, workerId, await MaySeeValue()));

        [HttpGet("new")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> New([FromQuery] DateTime? date = null) => Ok(await _work.NewVoucher(Company(), Branch(), Caller(), false, date));

        [HttpGet("new-receipt")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> NewReceipt([FromQuery] DateTime? date = null) => Ok(await _work.NewVoucher(Company(), Branch(), Caller(), true, date));

        [HttpGet("stock")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Stock([FromQuery] GodownStockQueryDto q) => Ok(await _work.Stock(Company(), Branch(), q, await MaySeeValue()));

        /// <summary>What can be made: every active goods item that keeps stock.</summary>
        [HttpGet("items")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Items() => Ok(await _journals.Items(Company()));

        /// <summary>Fill from BOM: the active BOMs, without costs. The right on this page is enough; the BOM page has its own.</summary>
        [HttpGet("boms")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Boms() => Ok(await _boms.Usable(Company(), Branch()));

        [HttpGet("boms/{itemId:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Bom(int itemId, [FromQuery] DateTime? asOn = null) => Ok(await _boms.OfItem(Company(), Branch(), itemId, asOn, await MaySeeValue()));

        [HttpGet("{id:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _work.Get(Company(), Branch(), id, await MaySeeValue()));

        /// <summary>For the print of the challan: with the value of the goods.</summary>
        [HttpGet("{id:int}/print")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Print(int id)
        {
            var r = await _work.Get(Company(), Branch(), id, true);
            if (r.Data != null) r.Data.Receipts.Clear();                                  // their costs are not on the challan
            return Ok(r);
        }

        [HttpGet("{id:int}/history")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> History(int id) => Ok(await _work.History(Company(), Branch(), id, await MaySeeValue()));

        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(JobWorkDto.VoucherId))]
        public async Task<IActionResult> Save([FromBody] JobWorkDto dto) => Ok(await _work.Send(Company(), Branch(), Caller(), Ip(), dto));

        [HttpPost("{id:int}/receive")]
        [MenuRight(Menu, MenuRightKind.Create)]
        public async Task<IActionResult> Receive(int id, [FromBody] JobWorkReceiveDto dto) => Ok(await _work.Receive(Company(), Branch(), Caller(), Ip(), id, dto, await MaySeeValue()));

        [HttpPost("{id:int}/cancel")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> Cancel(int id, [FromBody] OrderActionDto dto) => Ok(await _work.Cancel(Company(), Branch(), Caller(), Ip(), id, dto));
    }
}
