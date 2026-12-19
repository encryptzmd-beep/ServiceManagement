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
    /// Customers › History › Finance (F1.7). The Customers page runs with a Sales token, so these endpoints accept Sales
    /// (and Finance) tokens; what may be seen or done is decided by the user's Finance rights on Finance › Ledgers
    /// (judged in the ACCOUNTS application by MenuRightFilter) and by Finance being switched on for the tenant.
    ///   GET  api/party-finance/finance-status          show the tab? may create?
    ///   GET  api/party-finance/{id}/finance            the ledger and its balance per branch (View on Finance Ledgers)
    ///   POST api/party-finance/{id}/finance/ledger     create the customer's ledger (Create on Finance Ledgers)
    /// </summary>
    [ApiController]
    [Route("api/party-finance")]
    [Authorize]
    [AppModule("SALES", "ACCOUNTS")]
    public class CustomerFinanceController : ControllerBase
    {
        public const string LedgersMenu = "/finance/masters/ledgers";
        public const string FinanceOff = "Finance is not switched on for this business.";

        private readonly IFinanceLedgerService _ledgers;
        private readonly IFinanceService _finance;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public CustomerFinanceController(IFinanceLedgerService ledgers, IFinanceService finance, IMenuRightsService rights, TenantContext tenant)
        {
            _ledgers = ledgers;
            _finance = finance;
            _rights = rights;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;

        private async Task<bool> FinanceOn()
        {
            var settings = await _finance.GetSettings(Company());
            return settings.Success && settings.Data?.Values.GetValueOrDefault("Finance.Enabled") == "1";
        }

        /// <summary>Never refused: a user without Finance simply gets Visible = false.</summary>
        [HttpGet("finance-status")]
        public async Task<IActionResult> Status()
        {
            if (!await FinanceOn()) return Ok(ApiResponse<CustomerFinanceStatusDto>.Ok(new CustomerFinanceStatusDto()));
            int? location = int.TryParse(User.FindFirst("LocationId")?.Value, out var loc) && loc > 0 ? loc : null;
            var rights = await _rights.GetRights(MainIdentity.UserId(User), Company(), MenuRightRules.ModuleOf(LedgersMenu),
                User.FindFirst("PlatformAdmin")?.Value == "true", location);
            var key = MenuRightRules.NormalizePath(LedgersMenu);
            var usable = !rights.OutsidePlan.Contains(key);
            rights.Rows.TryGetValue(key, out var row);
            return Ok(ApiResponse<CustomerFinanceStatusDto>.Ok(new CustomerFinanceStatusDto
            {
                Visible = usable && (rights.FullAccess || MenuRightRules.Has(row, MenuRightKind.View)),
                CanCreate = usable && (rights.FullAccess || MenuRightRules.Has(row, MenuRightKind.Create)),
            }));
        }

        [HttpGet("{customerId:int}/finance")]
        [MenuRight(LedgersMenu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int customerId)
            => await FinanceOn() ? Ok(await _ledgers.GetCustomerFinance(Company(), customerId)) : Ok(ApiResponse<CustomerFinanceDto>.Fail(FinanceOff));

        /// <summary>A taken name comes back with Success = false and NameTaken, so the page asks for another name.</summary>
        [HttpPost("{customerId:int}/finance/ledger")]
        [MenuRight(LedgersMenu, MenuRightKind.Create)]
        public async Task<IActionResult> CreateLedger(int customerId, [FromBody] CustomerLedgerCreateDto? dto)
            => await FinanceOn()
                ? Ok(await _ledgers.CreateCustomerLedger(Company(), Caller(), customerId, dto?.Name))
                : Ok(ApiResponse<CustomerLedgerResultDto>.Fail(FinanceOff));
    }
}
