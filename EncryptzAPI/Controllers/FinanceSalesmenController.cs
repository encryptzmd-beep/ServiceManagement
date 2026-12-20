using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › Masters › Salesman (page 6). The company and the person come from the token. Everyone with
    /// Finance may read; a save follows the caller's rights on the menu Finance › Salesman (MainDB 93): Create
    /// for a new salesman, Edit for a change or deactivating. The tenant admin always may.
    /// The branch and the linked user must be the tenant's (checked by fin.sp_Salesman_Save).
    ///   GET  api/finance/salesmen     every branch, its salesmen, and the staff users for the link
    ///   POST api/finance/salesmen
    /// History: GET api/finance/audit/Salesman?id= (FinanceController).
    /// </summary>
    [ApiController]
    [Route("api/finance")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceSalesmenController : ControllerBase
    {
        private readonly IFinanceSalesmanService _salesmen;
        private readonly TenantContext _tenant;

        public FinanceSalesmenController(IFinanceSalesmanService salesmen, TenantContext tenant)
        {
            _salesmen = salesmen;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet("salesmen")]
        public async Task<IActionResult> GetSalesmen() => Ok(await _salesmen.GetPage(Company()));

        /// <summary>Create needs Create on Finance › Salesman, a change (or deactivating) needs Edit. The tenant admin always may.</summary>
        [HttpPost("salesmen")]
        [MenuRight("/finance/masters/salesman", MenuRightKind.Save, IdProperty = nameof(SalesmanDto.SalesmanId))]
        public async Task<IActionResult> SaveSalesman([FromBody] SalesmanDto dto)
            => Ok(await _salesmen.SaveSalesman(Company(), Caller(), Ip(), dto));
    }
}
