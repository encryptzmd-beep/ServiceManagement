using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › Reports (page 13: Ledger; page 14: Daybook; page 15: Trial Balance; page 16: Cash / Bank book). Read only. The company and the branch come from the token (the branch chosen at
    /// the top of the screen). View on Finance › Ledger Report (MainDB 99) / Finance › Daybook (MainDB 100) / Finance › Trial Balance (MainDB 101) / Finance › Cash Bank Book (MainDB 102); the tenant admin always may. Opening, changing or
    /// adding a voucher from the report goes through the voucher pages and their own rights.
    ///   GET api/finance/reports/ledger?ledgerId=&amp;from=&amp;to=&amp;skip=&amp;take=
    ///   GET api/finance/reports/ledger/{ledgerId}/bills?settled=
    ///   GET api/finance/reports/daybook?from=&amp;to=&amp;types=&amp;cancelled=&amp;skip=&amp;take=
    ///   GET api/finance/reports/trial-balance?from=&amp;to=&amp;zero=
    ///   GET api/finance/reports/cash-bank?from=&amp;to=&amp;zero=
    ///   GET api/finance/reports/cash-bank/{ledgerId}/months?from=&amp;to=
    /// </summary>
    [ApiController]
    [Route("api/finance/reports")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceReportsController : ControllerBase
    {
        public const string LedgerMenu = "/finance/reports/ledger";
        public const string DaybookMenu = "/finance/reports/daybook";
        public const string TrialBalanceMenu = "/finance/reports/trial-balance";
        public const string CashBankMenu = "/finance/reports/cash-bank";

        private readonly IFinanceReportService _reports;
        private readonly TenantContext _tenant;

        public FinanceReportsController(IFinanceReportService reports, TenantContext tenant)
        {
            _reports = reports;
            _tenant = tenant;
        }

        [HttpGet("ledger")]
        [MenuRight(LedgerMenu, MenuRightKind.View)]
        public async Task<IActionResult> Ledger([FromQuery] LedgerReportQueryDto q)
            => Ok(await _reports.Ledger(_tenant.CompanyId, _tenant.LocationId, q));

        [HttpGet("ledger/{ledgerId:int}/bills")]
        [MenuRight(LedgerMenu, MenuRightKind.View)]
        public async Task<IActionResult> LedgerBills(int ledgerId, [FromQuery] bool settled = false)
            => Ok(await _reports.LedgerBills(_tenant.CompanyId, _tenant.LocationId, ledgerId, settled));

        [HttpGet("daybook")]
        [MenuRight(DaybookMenu, MenuRightKind.View)]
        public async Task<IActionResult> Daybook([FromQuery] DaybookQueryDto q)
            => Ok(await _reports.Daybook(_tenant.CompanyId, _tenant.LocationId, q));

        [HttpGet("trial-balance")]
        [MenuRight(TrialBalanceMenu, MenuRightKind.View)]
        public async Task<IActionResult> TrialBalance([FromQuery] TrialBalanceQueryDto q)
            => Ok(await _reports.TrialBalance(_tenant.CompanyId, _tenant.LocationId, q));

        [HttpGet("cash-bank")]
        [MenuRight(CashBankMenu, MenuRightKind.View)]
        public async Task<IActionResult> CashBank([FromQuery] CashBankQueryDto q)
            => Ok(await _reports.CashBank(_tenant.CompanyId, _tenant.LocationId, q));

        [HttpGet("cash-bank/{ledgerId:int}/months")]
        [MenuRight(CashBankMenu, MenuRightKind.View)]
        public async Task<IActionResult> CashBankMonths(int ledgerId, [FromQuery] CashBankQueryDto q)
            => Ok(await _reports.CashBankMonths(_tenant.CompanyId, _tenant.LocationId, ledgerId, q));
    }
}
