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
    /// Finance › Masters › Opening Balances (page 3). The company and the person come from the token.
    /// Everyone with Finance may read; a save needs Edit on Finance › Opening Balances (MainDB 89,
    /// ticked in Users &amp; Roles). The tenant admin always may.
    ///   GET  api/finance/openings?locationId=            (none = all branches added up, read only)
    ///   POST api/finance/openings                        typed openings of plain ledgers
    ///   GET  api/finance/openings/{ledgerId}/splits?locationId=     POST api/finance/openings/splits
    ///   GET  api/finance/openings/{ledgerId}/bills?locationId=      POST api/finance/openings/bills
    /// History: GET api/finance/audit/Ledger?id= (FinanceController).
    /// </summary>
    [ApiController]
    [Route("api/finance/openings")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceOpeningsController : ControllerBase
    {
        private const string Page = "/finance/masters/openings";
        private readonly IFinanceOpeningService _openings;
        private readonly TenantContext _tenant;

        public FinanceOpeningsController(IFinanceOpeningService openings, TenantContext tenant)
        {
            _openings = openings;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet]
        public async Task<IActionResult> GetGrid([FromQuery] int? locationId)
            => Ok(await _openings.GetGrid(Company(), Caller(), locationId));

        [HttpPost]
        [MenuRight(Page, MenuRightKind.Edit)]
        public async Task<IActionResult> Save([FromBody] OpeningSaveDto dto)
            => Ok(await _openings.SaveOpenings(Company(), Caller(), Ip(), dto));

        [HttpGet("{ledgerId:int}/splits")]
        public async Task<IActionResult> GetSplits(int ledgerId, [FromQuery] int locationId)
            => Ok(await _openings.GetSplits(Company(), ledgerId, locationId));

        [HttpPost("splits")]
        [MenuRight(Page, MenuRightKind.Edit)]
        public async Task<IActionResult> SaveSplits([FromBody] OpeningSplitSaveDto dto)
            => Ok(await _openings.SaveSplits(Company(), Caller(), Ip(), dto));

        [HttpGet("{ledgerId:int}/bills")]
        public async Task<IActionResult> GetBills(int ledgerId, [FromQuery] int locationId)
            => Ok(await _openings.GetBills(Company(), ledgerId, locationId));

        [HttpPost("bills")]
        [MenuRight(Page, MenuRightKind.Edit)]
        public async Task<IActionResult> SaveBills([FromBody] OpeningBillSaveDto dto)
            => Ok(await _openings.SaveBills(Company(), Caller(), Ip(), dto));
    }
}
