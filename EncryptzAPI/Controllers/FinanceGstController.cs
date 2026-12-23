using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance GST engine (F3.5, ProjectDB 89, MainDB 113). The company comes from the token. Everyone with Finance may
    /// ask; nothing is saved (the item vouchers write fin.VoucherGst when they save).
    ///   POST api/finance/gst/preview   the tax of the lines of a voucher: CGST + SGST or IGST, reverse charge, cess,
    ///                                  HSN summary, rounding, and the problems that stop a save
    /// </summary>
    [ApiController]
    [Route("api/finance/gst")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceGstController : ControllerBase
    {
        private readonly IFinanceGstService _gst;
        private readonly TenantContext _tenant;

        public FinanceGstController(IFinanceGstService gst, TenantContext tenant)
        {
            _gst = gst;
            _tenant = tenant;
        }

        [HttpPost("preview")]
        public async Task<IActionResult> Preview([FromBody] GstPreviewDto dto) => Ok(await _gst.Preview(_tenant.CompanyId, dto));
    }
}
