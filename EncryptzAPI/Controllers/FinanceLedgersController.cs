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
    /// Finance › Masters (page 2): account groups and ledgers. The company and the person come from the
    /// token. Everyone with Finance may read; a save follows the caller's rights on the menus
    /// Finance › Groups and Finance › Ledgers (MainDB 88, ticked in Users &amp; Roles). The tenant admin always may.
    ///   GET  api/finance/groups            POST api/finance/groups
    ///   GET  api/finance/ledgers?search=&amp;groupId=&amp;filter=&amp;inactive=&amp;afterName=&amp;take=
    ///   GET  api/finance/ledgers/{id}      POST api/finance/ledgers
    ///   GET  api/finance/customer-ledgers  POST api/finance/customer-ledgers/sync (owner)
    ///   POST api/finance/customers/{id}/ledger  (Finance Settings; the Customers page uses api/party-finance/{id}/finance)
    /// History: GET api/finance/audit/Ledger?id= and api/finance/audit/Group?id= (FinanceController).
    /// </summary>
    [ApiController]
    [Route("api/finance")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceLedgersController : ControllerBase
    {
        private readonly IFinanceLedgerService _ledgers;
        private readonly TenantContext _tenant;

        public FinanceLedgersController(IFinanceLedgerService ledgers, TenantContext tenant)
        {
            _ledgers = ledgers;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet("groups")]
        public async Task<IActionResult> GetGroups() => Ok(await _ledgers.GetGroups(Company(), Caller()));

        /// <summary>Create needs Create on Finance › Groups, a change (or deactivating) needs Edit. The tenant admin always may.</summary>
        [HttpPost("groups")]
        [MenuRight("/finance/masters/groups", MenuRightKind.Save, IdProperty = nameof(AccountGroupDto.GroupId))]
        public async Task<IActionResult> SaveGroup([FromBody] AccountGroupDto dto)
            => Ok(await _ledgers.SaveGroup(Company(), Caller(), Ip(), dto));

        [HttpGet("ledgers")]
        public async Task<IActionResult> ListLedgers([FromQuery] LedgerQueryDto query)
            => Ok(await _ledgers.ListLedgers(Company(), Caller(), query));

        [HttpGet("ledgers/{id:int}")]
        public async Task<IActionResult> GetLedger(int id) => Ok(await _ledgers.GetLedger(Company(), id));

        /// <summary>The balance still on it, shown before the ledger is deactivated.</summary>
        [HttpGet("ledgers/{id:int}/in-use")]
        public async Task<IActionResult> LedgerInUse(int id) => Ok(await _ledgers.InUse(Company(), id));

        /// <summary>Create needs Create on Finance › Ledgers, a change (or deactivating) needs Edit. The tenant admin always may.</summary>
        [HttpPost("ledgers")]
        [MenuRight("/finance/masters/ledgers", MenuRightKind.Save, IdProperty = nameof(LedgerDto.LedgerId))]
        public async Task<IActionResult> SaveLedger([FromBody] LedgerDto dto)
            => Ok(await _ledgers.SaveLedger(Company(), Caller(), Ip(), dto));

        // ── customer ledgers (F1.7): one ledger per customer, contact fields from the customer ──

        /// <summary>Finance Settings › Parties &amp; credit: counts and the billing customers whose name is already a ledger.</summary>
        [HttpGet("customer-ledgers")]
        public async Task<IActionResult> CustomerLedgerSummary() => Ok(await _ledgers.GetCustomerLedgerSummary(Company()));

        /// <summary>A ledger for every billing customer that has none; owner only, like the rest of Finance Settings.</summary>
        [HttpPost("customer-ledgers/sync")]
        public async Task<IActionResult> SyncCustomerLedgers()
            => ModuleAccess.IsCompanyAdminRole(User.FindFirst(ClaimTypes.Role)?.Value)
                ? Ok(await _ledgers.SyncCustomerLedgers(Company(), Caller()))
                : StatusCode(StatusCodes.Status403Forbidden, ApiResponse<object>.Fail(FinanceController.OwnerOnly));

        /// <summary>
        /// Finance Settings: the ledger of one customer that needs a name (Create on Finance › Ledgers). A taken name comes back
        /// with NameTaken. The Customers page (a Sales token) uses CustomerFinanceController instead.
        /// </summary>
        [HttpPost("customers/{customerId:int}/ledger")]
        [MenuRight("/finance/masters/ledgers", MenuRightKind.Create)]
        public async Task<IActionResult> CreateCustomerLedger(int customerId, [FromBody] CustomerLedgerCreateDto? dto)
            => Ok(await _ledgers.CreateCustomerLedger(Company(), Caller(), customerId, dto?.Name));
    }
}
