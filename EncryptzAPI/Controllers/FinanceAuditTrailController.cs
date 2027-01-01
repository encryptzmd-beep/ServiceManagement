using System.Security.Claims;
using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using EncryptzBL.Infrastructure.User.Modules;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › Audit › Audit Trail (page 7): every change to a Finance master or voucher, newest first. Read only.
    /// The tenant comes from the token. Every read needs View on the menu Finance › Audit Trail (MainDB 94);
    /// the tenant admin always may.
    ///   GET api/finance/audit-trail?from=&amp;to=&amp;entity=&amp;userId=&amp;action=&amp;search=&amp;beforeId=&amp;take=
    ///   GET api/finance/audit-trail/users
    /// The vouchers, of the branches the person may open:
    ///   GET api/finance/audit-trail/vouchers?from=&amp;to=&amp;type=&amp;branch=&amp;userId=&amp;kind=&amp;search=&amp;beforeId=&amp;take=
    ///   GET api/finance/audit-trail/vouchers/summary     the counts on top, with the same filters
    ///   GET api/finance/audit-trail/vouchers/filters     the branches, types and users to choose from
    ///   GET api/finance/audit-trail/vouchers/{id}        every version of one voucher
    /// </summary>
    [ApiController]
    [Route("api/finance")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceAuditTrailController : ControllerBase
    {
        public const string Menu = "/finance/audit/trail";

        private readonly IFinanceAuditTrailService _audit;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public FinanceAuditTrailController(IFinanceAuditTrailService audit, IMenuRightsService rights, TenantContext tenant)
        {
            _audit = audit;
            _rights = rights;
            _tenant = tenant;
        }

        [HttpGet("audit-trail")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Search([FromQuery] AuditTrailQueryDto query) => Ok(await _audit.Search(_tenant.CompanyId, query));

        [HttpGet("audit-trail/users")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Users() => Ok(await _audit.Users(_tenant.CompanyId));

        private Gstr1Caller Who() => new(_tenant.CompanyId, _tenant.LocationId, _tenant.MainUserId, BranchAccessRules.HasEveryBranch(User.FindFirst(ClaimTypes.Role)?.Value));

        /// <summary>View on Finance Stock Value: what stock costs is left out of the versions for anyone else, as on the vouchers' own pages.</summary>
        private async Task<bool> MaySeeValue()
        {
            int? location = int.TryParse(User.FindFirst("LocationId")?.Value, out var loc) && loc > 0 ? loc : null;
            var rights = await _rights.GetRights(MainIdentity.UserId(User), _tenant.CompanyId, "ACCOUNTS", User.FindFirst("PlatformAdmin")?.Value == "true", location);
            return FinanceMenuRightsDto.Of(rights, FinanceStockReportController.ValueMenu).View;
        }

        [HttpGet("audit-trail/vouchers")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Vouchers([FromQuery] VoucherTrailQueryDto query) => Ok(await _audit.Vouchers(Who(), query, await MaySeeValue()));

        [HttpGet("audit-trail/vouchers/summary")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> VoucherSummary([FromQuery] VoucherTrailQueryDto query) => Ok(await _audit.VoucherSummary(Who(), query));

        [HttpGet("audit-trail/vouchers/filters")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> VoucherFilters() => Ok(await _audit.VoucherFilters(Who()));

        [HttpGet("audit-trail/vouchers/{id:int}")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Versions(int id) => Ok(await _audit.Versions(Who(), id, await MaySeeValue()));
    }
}
