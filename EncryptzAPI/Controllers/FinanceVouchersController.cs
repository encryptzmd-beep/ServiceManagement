using EncryptzAPI.Middleware;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Vouchers (page 9): the shell, first used by Journal. The company, the person and the branch come from
    /// the token (the branch chosen at the top of the screen); a voucher of another branch is not shown or changed.
    /// Rights on Finance › Journal (MainDB 95): View reads, Create adds, Edit changes, the fourth tick (Delete)
    /// cancels. The tenant admin always may.
    ///   GET  api/finance/vouchers/new?type=5&amp;date=      series, next number, default date, last narrations
    ///   GET  api/finance/vouchers?type=5&amp;from&amp;to&amp;search&amp;cancelled&amp;skip
    ///   GET  api/finance/vouchers/{id}                  POST api/finance/vouchers
    ///   POST api/finance/vouchers/{id}/cancel           GET  api/finance/vouchers/{id}/history
    ///   GET  api/finance/ledgers/{id}/balance?exclude=  the line panel
    /// </summary>
    [ApiController]
    [Route("api/finance")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceVouchersController : ControllerBase
    {
        public const string JournalMenu = "/finance/vouchers/journal";

        private readonly IFinanceVoucherService _vouchers;
        private readonly TenantContext _tenant;

        public FinanceVouchersController(IFinanceVoucherService vouchers, TenantContext tenant)
        {
            _vouchers = vouchers;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private int Branch() => _tenant.LocationId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet("vouchers/new")]
        [MenuRight(JournalMenu, MenuRightKind.Create)]
        public async Task<IActionResult> NewVoucher([FromQuery] int type = VoucherRules.Journal, [FromQuery] DateTime? date = null)
            => Ok(await _vouchers.NewVoucher(Company(), Branch(), Caller(), type, date));

        [HttpGet("vouchers")]
        [MenuRight(JournalMenu, MenuRightKind.View)]
        public async Task<IActionResult> List([FromQuery] VoucherListQueryDto q) => Ok(await _vouchers.List(Company(), Branch(), q));

        [HttpGet("vouchers/{id:int}")]
        [MenuRight(JournalMenu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _vouchers.Get(Company(), Branch(), id));

        [HttpGet("vouchers/{id:int}/history")]
        [MenuRight(JournalMenu, MenuRightKind.View)]
        public async Task<IActionResult> History(int id) => Ok(await _vouchers.History(Company(), Branch(), id));

        /// <summary>Create for a new voucher, Edit for a change (by VoucherId).</summary>
        [HttpPost("vouchers")]
        [MenuRight(JournalMenu, MenuRightKind.Save, IdProperty = nameof(VoucherDto.VoucherId))]
        public async Task<IActionResult> Save([FromBody] VoucherDto dto) => Ok(await _vouchers.Save(Company(), Branch(), Caller(), Ip(), dto));

        /// <summary>The fourth tick of Finance › Journal (Delete in Users &amp; Roles) cancels.</summary>
        [HttpPost("vouchers/{id:int}/cancel")]
        [MenuRight(JournalMenu, MenuRightKind.Delete)]
        public async Task<IActionResult> Cancel(int id, [FromBody] VoucherCancelDto dto) => Ok(await _vouchers.Cancel(Company(), Branch(), Caller(), Ip(), id, dto));

        [HttpGet("ledgers/{id:int}/balance")]
        public async Task<IActionResult> LedgerBalance(int id, [FromQuery] int? exclude = null)
            => Ok(await _vouchers.LedgerBalance(Company(), Branch(), id, exclude));
    }
}
