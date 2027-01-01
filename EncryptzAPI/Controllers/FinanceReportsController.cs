using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › Reports (page 13: Ledger; page 14: Daybook; page 15: Trial Balance; page 16: Cash / Bank book; page 17: Profit &amp; Loss). Read only. The company and the branch come from the token (the branch chosen at
    /// the top of the screen). View on Finance › Ledger Report (MainDB 99) / Finance › Daybook (MainDB 100) / Finance › Trial Balance (MainDB 101) / Finance › Cash Bank Book (MainDB 102) / Finance › Profit Loss (MainDB 103); the tenant admin always may. Opening, changing or
    /// adding a voucher from the report goes through the voucher pages and their own rights.
    ///   GET api/finance/reports/ledger?ledgerId=&amp;from=&amp;to=&amp;skip=&amp;take=
    ///   GET api/finance/reports/ledger/{ledgerId}/bills?settled=
    ///   GET api/finance/reports/daybook?from=&amp;to=&amp;types=&amp;cancelled=&amp;skip=&amp;take=
    ///   GET api/finance/reports/trial-balance?from=&amp;to=&amp;zero=
    ///   GET api/finance/reports/cash-bank?from=&amp;to=&amp;zero=
    ///   GET api/finance/reports/cash-bank/{ledgerId}/months?from=&amp;to=
    ///   GET api/finance/reports/profit-loss?from=&amp;to=
    ///   GET api/finance/reports/outstanding?asOn=&amp;basis=&amp;groupId=   (Finance › Outstanding, MainDB 106)
    ///   GET api/finance/reports/group-summary?from=&amp;to=&amp;zero=   (Finance › Accounts, MainDB 107: the trial balance, opened group by group)
    ///   GET api/finance/reports/group-vouchers?groupId=&amp;from=&amp;to=&amp;skip=&amp;take=   (Finance › Accounts)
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
        public const string ProfitLossMenu = "/finance/reports/profit-loss";
        public const string BalanceSheetMenu = "/finance/reports/balance-sheet";
        public const string OutstandingMenu = "/finance/reports/outstanding";
        public const string AccountsMenu = "/finance/reports/accounts";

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

        [HttpGet("profit-loss")]
        [MenuRight(ProfitLossMenu, MenuRightKind.View)]
        public async Task<IActionResult> ProfitLoss([FromQuery] ProfitLossQueryDto q)
            => Ok(await _reports.ProfitLoss(_tenant.CompanyId, _tenant.LocationId, q));

        [HttpGet("balance-sheet")]
        [MenuRight(BalanceSheetMenu, MenuRightKind.View)]
        public async Task<IActionResult> BalanceSheet([FromQuery] BalanceSheetQueryDto q)
            => Ok(await _reports.BalanceSheet(_tenant.CompanyId, _tenant.LocationId, q));

        [HttpGet("outstanding")]
        [MenuRight(OutstandingMenu, MenuRightKind.View)]
        public async Task<IActionResult> Outstanding([FromQuery] OutstandingQueryDto q)
            => Ok(await _reports.Outstanding(_tenant.CompanyId, _tenant.LocationId, q));

        [HttpGet("group-summary")]
        [MenuRight(AccountsMenu, MenuRightKind.View)]
        public async Task<IActionResult> GroupSummary([FromQuery] TrialBalanceQueryDto q)
            => Ok(await _reports.TrialBalance(_tenant.CompanyId, _tenant.LocationId, q));

        [HttpGet("group-vouchers")]
        [MenuRight(AccountsMenu, MenuRightKind.View)]
        public async Task<IActionResult> GroupVouchers([FromQuery] GroupVouchersQueryDto q)
            => Ok(await _reports.GroupVouchers(_tenant.CompanyId, _tenant.LocationId, q));
    }
}
