using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › Masters › Godowns (page 5). The company and the person come from the token. Everyone with
    /// Finance may read; a save follows the caller's rights on the menu Finance › Godowns (MainDB 92): Create
    /// for a new godown, Edit for a change, a new default or deactivating. The tenant admin always may.
    /// The branch of a godown must be one of the tenant's (checked by fin.sp_Godown_Save).
    ///   GET  api/finance/godowns     every branch with its godowns, and the Multiple godowns setting
    ///   POST api/finance/godowns
    /// History: GET api/finance/audit/Godown?id= (FinanceController).
    /// </summary>
    [ApiController]
    [Route("api/finance")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceGodownsController : ControllerBase
    {
        private readonly IFinanceGodownService _godowns;
        private readonly TenantContext _tenant;

        public FinanceGodownsController(IFinanceGodownService godowns, TenantContext tenant)
        {
            _godowns = godowns;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet("godowns")]
        public async Task<IActionResult> GetGodowns() => Ok(await _godowns.GetPage(Company(), Caller()));

        /// <summary>What is in the godown now, in words.</summary>
        [HttpGet("godowns/{id:int}/in-use")]
        public async Task<IActionResult> InUse(int id) => Ok(await _godowns.InUse(Company(), id));

        /// <summary>Create needs Create on Finance › Godowns, a change (default, deactivating) needs Edit. The tenant admin always may.</summary>
        [HttpPost("godowns")]
        [MenuRight("/finance/masters/godowns", MenuRightKind.Save, IdProperty = nameof(GodownDto.GodownId))]
        public async Task<IActionResult> SaveGodown([FromBody] GodownDto dto)
            => Ok(await _godowns.SaveGodown(Company(), Caller(), Ip(), dto));
    }
}
