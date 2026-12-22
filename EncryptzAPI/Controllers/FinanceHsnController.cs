using System.Security.Claims;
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
    /// Finance › Masters › HSN / SAC (page 22, MainDB 109, ProjectDB 85). Everyone with Finance reads the list the
    /// tenant uses: the Encryptz standard list (live) or its own list. Changing the own list follows the menu
    /// rights on /finance/masters/hsn; switching the list (Finance › Settings › GST) is for the owner.
    ///   GET  api/finance/hsn/mode | POST api/finance/hsn/mode
    ///   GET  api/finance/hsn | GET api/finance/hsn/{code}
    ///   POST api/finance/hsn (code) | POST api/finance/hsn/rates | POST api/finance/hsn/import
    ///   GET  api/finance/hsn/standard-changes | POST api/finance/hsn/standard-changes
    /// </summary>
    [ApiController]
    [Route("api/finance/hsn")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceHsnController : ControllerBase
    {
        public const string Menu = "/finance/masters/hsn";
        public const string OwnerOnly = "Only the owner (company admin) can choose which HSN / SAC list the tenant uses.";

        private readonly IFinanceHsnService _hsn;
        private readonly TenantContext _tenant;

        public FinanceHsnController(IFinanceHsnService hsn, TenantContext tenant)
        {
            _hsn = hsn;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();
        private bool IsOwner() => ModuleAccess.IsCompanyAdminRole(User.FindFirst(ClaimTypes.Role)?.Value);

        [HttpGet("mode")]
        public async Task<IActionResult> Mode() => Ok(await _hsn.Mode(Company()));

        [HttpPost("mode")]
        public async Task<IActionResult> SetMode([FromBody] HsnModeSaveDto dto)
        {
            if (!IsOwner()) return StatusCode(StatusCodes.Status403Forbidden, ApiResponse<object>.Fail(OwnerOnly));
            return Ok(await _hsn.SetMode(Company(), Caller(), Ip(), dto?.Mode));
        }

        [HttpGet]
        public async Task<IActionResult> List([FromQuery] HsnListQuery query) => Ok(await _hsn.List(Company(), query));

        [HttpGet("standard-changes")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> StandardChanges() => Ok(await _hsn.StandardChanges(Company()));

        [HttpPost("standard-changes")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Decide([FromBody] HsnDecideDto dto) => Ok(await _hsn.Decide(Company(), Caller(), dto));

        [HttpGet("{code}")]
        public async Task<IActionResult> Get(string code) => Ok(await _hsn.Get(Company(), code));

        /// <summary>A new code needs Create, a change Edit.</summary>
        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(HsnSaveDto.HsnSacId))]
        public async Task<IActionResult> Save([FromBody] HsnSaveDto dto) => Ok(await _hsn.Save(Company(), Caller(), dto));

        [HttpPost("rates")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> AddRate([FromBody] HsnRateAddDto dto) => Ok(await _hsn.AddRate(Company(), Caller(), dto));

        [HttpPost("import")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        [RequestSizeLimit(4_000_000)]
        public async Task<IActionResult> Import([FromBody] HsnImportDto dto) => Ok(await _hsn.Import(Company(), Caller(), dto));
    }
}
