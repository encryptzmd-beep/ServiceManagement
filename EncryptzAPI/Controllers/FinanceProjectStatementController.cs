using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › Reports › Project Statement (page 50): what each project and cost centre of the caller's branch earned and cost.
    /// The company and the branch come from the token. View on the menu Finance Project Statement (MainDB 137) shows the costs too,
    /// as in Gross Profit: no Stock Value needed.
    ///   GET api/finance/project-statement?from&amp;to | whole=true             every project and cost centre
    ///   GET api/finance/project-statement/lines?projects=3,7 | costCentreId=   the statement of them
    ///   GET api/finance/project-statement/vouchers?projects&amp;section&amp;kind&amp;refId   the vouchers of a line
    /// </summary>
    [ApiController]
    [Route("api/finance/project-statement")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceProjectStatementController : ControllerBase
    {
        public const string Menu = "/finance/reports/project-statement";

        private readonly IFinanceProjectStatementService _report;
        private readonly TenantContext _tenant;

        public FinanceProjectStatementController(IFinanceProjectStatementService report, TenantContext tenant)
        {
            _report = report;
            _tenant = tenant;
        }

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> List([FromQuery] ProjectStatementQueryDto q) => Ok(await _report.List(_tenant.CompanyId, _tenant.LocationId, q));

        [HttpGet("lines")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Lines([FromQuery] ProjectStatementQueryDto q) => Ok(await _report.Statement(_tenant.CompanyId, _tenant.LocationId, q));

        [HttpGet("vouchers")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Vouchers([FromQuery] ProjectStatementQueryDto q) => Ok(await _report.Vouchers(_tenant.CompanyId, _tenant.LocationId, q));
    }
}
