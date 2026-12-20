using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › Audit › Audit Trail (page 7): every change to a Finance master, newest first. Read only.
    /// The company comes from the token. Both reads need View on the menu Finance › Audit Trail (MainDB 94);
    /// the tenant admin always may.
    ///   GET api/finance/audit-trail?from=&amp;to=&amp;entity=&amp;userId=&amp;action=&amp;search=&amp;beforeId=&amp;take=
    ///   GET api/finance/audit-trail/users
    /// </summary>
    [ApiController]
    [Route("api/finance")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceAuditTrailController : ControllerBase
    {
        public const string Menu = "/finance/audit/trail";

        private readonly IFinanceAuditTrailService _audit;
        private readonly TenantContext _tenant;

        public FinanceAuditTrailController(IFinanceAuditTrailService audit, TenantContext tenant)
        {
            _audit = audit;
            _tenant = tenant;
        }

        [HttpGet("audit-trail")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Search([FromQuery] AuditTrailQueryDto query) => Ok(await _audit.Search(_tenant.CompanyId, query));

        [HttpGet("audit-trail/users")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Users() => Ok(await _audit.Users(_tenant.CompanyId));
    }
}
