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
    /// Finance Settings › Custom fields (page 8). The company and the person come from the token.
    /// Everyone with Finance may read (the ledger form shows the fields); only the owner (company admin)
    /// adds, changes or moves a field, as on the rest of Finance Settings. The values are saved with the
    /// ledger (FinanceLedgersController, Finance Ledgers rights).
    ///   GET  api/finance/custom-fields          POST api/finance/custom-fields
    ///   POST api/finance/custom-fields/move
    ///   GET  api/finance/custom-values          every ledger's values (the ledger list, Excel)
    /// History: GET api/finance/audit/CustomField?id= (FinanceController).
    /// </summary>
    [ApiController]
    [Route("api/finance")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceCustomFieldsController : ControllerBase
    {
        private readonly IFinanceCustomFieldService _fields;
        private readonly TenantContext _tenant;

        public FinanceCustomFieldsController(IFinanceCustomFieldService fields, TenantContext tenant)
        {
            _fields = fields;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        /// <summary>Decided by the token's role, never by the request.</summary>
        private bool IsOwner() => ModuleAccess.IsCompanyAdminRole(User.FindFirst(ClaimTypes.Role)?.Value);
        private IActionResult Refused() => StatusCode(StatusCodes.Status403Forbidden, ApiResponse<object>.Fail(FinanceController.OwnerOnly));

        [HttpGet("custom-fields")]
        public async Task<IActionResult> GetFields() => Ok(await _fields.GetFields(Company()));

        [HttpPost("custom-fields")]
        public async Task<IActionResult> SaveField([FromBody] CustomFieldDto dto)
        {
            if (!IsOwner()) return Refused();
            return Ok(await _fields.SaveField(Company(), Caller(), Ip(), dto));
        }

        [HttpPost("custom-fields/move")]
        public async Task<IActionResult> MoveField([FromBody] CustomFieldMoveDto dto)
        {
            if (!IsOwner()) return Refused();
            return Ok(await _fields.MoveField(Company(), Caller(), dto));
        }

        [HttpGet("custom-values")]
        public async Task<IActionResult> GetValues() => Ok(await _fields.GetValues(Company(), null));
    }
}
