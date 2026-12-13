using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Platform console, DB maintenance (MainDB 81). Looking needs scripts.run. Starting an update needs
    /// scripts.run and the e-mailed code; with drafts also scripts.publish (the tested drafts are
    /// published first). The tools on one company database need tenants.database; those that change it
    /// also the code.
    /// </summary>
    [ApiController]
    [Route("api/sa/db-maintenance")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("scripts.run")]
    public class PlatformDbMaintenanceController : ControllerBase
    {
        private readonly IDbMaintenanceService _maintenance;

        public PlatformDbMaintenanceController(IDbMaintenanceService maintenance) => _maintenance = maintenance;

        [HttpGet("companies")]
        public async Task<IActionResult> Companies([FromQuery] string? search) => Ok(await _maintenance.Companies(search));

        [HttpGet("updates")]
        public async Task<IActionResult> Updates() => Ok(await _maintenance.Updates());

        [HttpGet("updates/{updateId:int}")]
        public async Task<IActionResult> Get(int updateId) => Ok(await _maintenance.Get(updateId));

        [HttpGet("log")]
        public async Task<IActionResult> Log([FromQuery] DbMaintenanceLogQuery query) => Ok(await _maintenance.Log(query));

        [PlatformStepUp]
        [HttpPost("updates")]
        public async Task<IActionResult> Start([FromBody] StartDbUpdateRequest req)
        {
            if (req?.Mode == DbMaintenanceRules.WithDrafts && HttpContext.Principal()?.Has("scripts.publish") != true)
                return Ok(ApiResponse<DbUpdateStarted>.Fail("Publishing the drafts needs the permission to publish scripts."));
            return Ok(await _maintenance.Start(req!, HttpContext.Caller()));
        }

        [HttpPost("updates/{updateId:int}/stop")]
        public async Task<IActionResult> Stop(int updateId) => Ok(await _maintenance.Stop(updateId, HttpContext.Caller()));

        /// <summary>File sizes: reads only.</summary>
        [PlatformPermission("tenants.database")]
        [HttpGet("companies/{companyId:int}/files")]
        public async Task<IActionResult> Files(int companyId)
            => Ok(await _maintenance.RunTool(companyId, DbMaintenanceRules.FileSizes, HttpContext.Caller()));

        /// <summary>Reorganize or rebuild the indexes, shrink the data or the log.</summary>
        [PlatformPermission("tenants.database")]
        [PlatformStepUp]
        [HttpPost("companies/{companyId:int}/tools/{tool}")]
        public async Task<IActionResult> Tool(int companyId, string tool)
        {
            if (!DbMaintenanceRules.Tools.Contains(tool) || !DbMaintenanceRules.Changes(tool))
                return Ok(ApiResponse<DbToolResult>.Fail("Choose a tool."));
            return Ok(await _maintenance.RunTool(companyId, tool, HttpContext.Caller()));
        }
    }
}
