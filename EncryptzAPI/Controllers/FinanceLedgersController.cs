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

        /// <summary>Create needs Create on Finance › Ledgers, a change (or deactivating) needs Edit. The tenant admin always may.</summary>
        [HttpPost("ledgers")]
        [MenuRight("/finance/masters/ledgers", MenuRightKind.Save, IdProperty = nameof(LedgerDto.LedgerId))]
        public async Task<IActionResult> SaveLedger([FromBody] LedgerDto dto)
            => Ok(await _ledgers.SaveLedger(Company(), Caller(), Ip(), dto));
    }
}
