using System.Security.Claims;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › GST &amp; TDS › GSTR-1 (page 51): the return of outward supplies of a GSTIN, for all its branches together.
    /// The tenant and the person come from the token; somebody who may not open every branch of the GSTIN gets no return.
    ///   GET api/finance/gstr1?gstin&amp;ym=202612&amp;quarter        the tables, checks, HSN summary and documents issued
    ///   GET api/finance/gstr1/documents?section=b2b&amp;search&amp;skip   the documents of a table
    ///   GET api/finance/gstr1/file                             the JSON file for the GST portal
    ///   PUT api/finance/gstr1/shipping-bill                    the shipping bill of an export invoice
    /// </summary>
    [ApiController]
    [Route("api/finance/gstr1")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceGstr1Controller : ControllerBase
    {
        public const string Menu = "/finance/gst/gstr1";

        private readonly IFinanceGstr1Service _gstr1;
        private readonly TenantContext _tenant;

        public FinanceGstr1Controller(IFinanceGstr1Service gstr1, TenantContext tenant)
        {
            _gstr1 = gstr1;
            _tenant = tenant;
        }

        private Gstr1Caller Who() => new(_tenant.CompanyId, _tenant.LocationId, _tenant.MainUserId, BranchAccessRules.HasEveryBranch(User.FindFirst(ClaimTypes.Role)?.Value));

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Return([FromQuery] Gstr1QueryDto q) => Ok(await _gstr1.Return(Who(), q));

        [HttpGet("documents")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Documents([FromQuery] Gstr1QueryDto q) => Ok(await _gstr1.Documents(Who(), q));

        [HttpGet("file")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> JsonFile([FromQuery] Gstr1QueryDto q) => Ok(await _gstr1.File(Who(), q));

        [HttpPut("shipping-bill")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> ShippingBill([FromBody] GstShippingBillDto dto) => Ok(await _gstr1.SaveShippingBill(Who(), User.GetTenantUserId(), dto));
    }
}
