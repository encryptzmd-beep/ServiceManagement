using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Platform console, scheduled backups and restore (SaaS plan, Phase 7, MainDB 53). The schedule needs
    /// settings.manage; a company's backups tenants.view; Back up now tenants.database; a restore, using it
    /// and discarding it tenants.delete with the e-mailed code.
    /// </summary>
    [ApiController]
    [Route("api/sa/backups")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("tenants.view")]
    public class PlatformBackupsController : ControllerBase
    {
        private readonly ITenantBackupService _backups;

        public PlatformBackupsController(ITenantBackupService backups) => _backups = backups;

        [PlatformPermission("settings.manage")]
        [HttpGet("schedule")]
        public async Task<IActionResult> Schedule() => Ok(await _backups.Schedule());

        [PlatformPermission("settings.manage")]
        [PlatformStepUp]
        [HttpPost("schedule")]
        public async Task<IActionResult> SaveSchedule([FromBody] SaveBackupScheduleRequest req) => Ok(await _backups.SaveSchedule(req, HttpContext.Caller()));

        [HttpGet("companies/{companyId:int}")]
        public async Task<IActionResult> ForCompany(int companyId) => Ok(await _backups.ForCompany(companyId));

        [PlatformPermission("tenants.database")]
        [HttpPost("companies/{companyId:int}/now")]
        public async Task<IActionResult> BackUpNow(int companyId) => Ok(await _backups.BackUpNow(companyId, HttpContext.Caller()));

        [PlatformPermission("tenants.delete")]
        [PlatformStepUp]
        [HttpPost("companies/{companyId:int}/restore")]
        public async Task<IActionResult> Restore(int companyId, [FromBody] RestoreRequest req) => Ok(await _backups.Restore(companyId, req, HttpContext.Caller()));

        [PlatformPermission("tenants.delete")]
        [PlatformStepUp]
        [HttpPost("restores/{restoreId:int}/swap")]
        public async Task<IActionResult> Swap(int restoreId, [FromBody] SwapRestoreRequest req) => Ok(await _backups.Swap(restoreId, req, HttpContext.Caller()));

        [PlatformPermission("tenants.delete")]
        [HttpPost("restores/{restoreId:int}/discard")]
        public async Task<IActionResult> Discard(int restoreId) => Ok(await _backups.Discard(restoreId, HttpContext.Caller()));
    }
}
