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
    /// Finance › Reports › Sales Register and Purchase Register (page 36). Read only. The company and the branch come from the
    /// token (the branch chosen at the top of the screen). View on Finance › Sales Register / Purchase Register (MainDB 123);
    /// the tenant admin always may.
    ///   GET api/finance/gst-register/sales/months?from=&amp;to=&amp;seriesId=&amp;returns=
    ///   GET api/finance/gst-register/sales/rows?from=&amp;to=&amp;seriesId=&amp;returns=&amp;cancelled=&amp;search=&amp;skip=&amp;take=
    ///   the same under purchase/
    /// </summary>
    [ApiController]
    [Route("api/finance/gst-register")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceGstRegisterController : ControllerBase
    {
        public const string SalesMenu = "/finance/reports/sales-register";
        public const string PurchaseMenu = "/finance/reports/purchase-register";

        private readonly IFinanceGstRegisterService _registers;
        private readonly TenantContext _tenant;

        public FinanceGstRegisterController(IFinanceGstRegisterService registers, TenantContext tenant)
        {
            _registers = registers;
            _tenant = tenant;
        }

        [HttpGet("sales/months")]
        [MenuRight(SalesMenu, MenuRightKind.View)]
        public async Task<IActionResult> SalesMonths([FromQuery] GstRegisterQueryDto q)
            => Ok(await _registers.Months(_tenant.CompanyId, _tenant.LocationId, GstRegisterRules.Sales, q));

        [HttpGet("sales/rows")]
        [MenuRight(SalesMenu, MenuRightKind.View)]
        public async Task<IActionResult> SalesRows([FromQuery] GstRegisterQueryDto q)
            => Ok(await _registers.Rows(_tenant.CompanyId, _tenant.LocationId, GstRegisterRules.Sales, q));

        [HttpGet("purchase/months")]
        [MenuRight(PurchaseMenu, MenuRightKind.View)]
        public async Task<IActionResult> PurchaseMonths([FromQuery] GstRegisterQueryDto q)
            => Ok(await _registers.Months(_tenant.CompanyId, _tenant.LocationId, GstRegisterRules.Purchase, q));

        [HttpGet("purchase/rows")]
        [MenuRight(PurchaseMenu, MenuRightKind.View)]
        public async Task<IActionResult> PurchaseRows([FromQuery] GstRegisterQueryDto q)
            => Ok(await _registers.Rows(_tenant.CompanyId, _tenant.LocationId, GstRegisterRules.Purchase, q));
    }
}
