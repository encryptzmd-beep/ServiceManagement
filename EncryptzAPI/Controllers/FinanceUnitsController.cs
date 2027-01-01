using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › Masters › Units (page 4). The company and the person come from the token. Everyone with
    /// Finance may read; a save follows the caller's rights on the menu Finance › Units (MainDB 91): Create
    /// for a new unit, Edit for a change or deactivating. The tenant admin always may.
    ///   GET  api/finance/units     POST api/finance/units
    ///   GET  api/finance/uqc       the 45 GST UQC codes
    /// History: GET api/finance/audit/Unit?id= (FinanceController).
    /// </summary>
    [ApiController]
    [Route("api/finance")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceUnitsController : ControllerBase
    {
        private readonly IFinanceUnitService _units;
        private readonly TenantContext _tenant;

        public FinanceUnitsController(IFinanceUnitService units, TenantContext tenant)
        {
            _units = units;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet("units")]
        public async Task<IActionResult> GetUnits() => Ok(await _units.GetUnits(Company(), Caller()));

        [HttpGet("uqc")]
        public async Task<IActionResult> GetUqcs() => Ok(await _units.GetUqcs());

        /// <summary>Create needs Create on Finance › Units, a change (or deactivating) needs Edit. The tenant admin always may.</summary>
        [HttpPost("units")]
        [MenuRight("/finance/masters/units", MenuRightKind.Save, IdProperty = nameof(UnitDto.UnitId))]
        public async Task<IActionResult> SaveUnit([FromBody] UnitDto dto)
            => Ok(await _units.SaveUnit(Company(), Caller(), Ip(), dto));
    }
}
