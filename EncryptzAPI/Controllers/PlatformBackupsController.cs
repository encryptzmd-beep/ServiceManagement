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
        private readonly IBackupDriveService _drive;

        public PlatformBackupsController(ITenantBackupService backups, IBackupDriveService drive)
        {
            _backups = backups;
            _drive = drive;
        }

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

        // ── Google Drive (MainDB 82): settings.manage; connecting, the settings and the key need the e-mailed code ──

        [PlatformPermission("settings.manage")]
        [HttpGet("drive")]
        public async Task<IActionResult> Drive() => Ok(await _drive.Status());

        [PlatformPermission("settings.manage")]
        [PlatformStepUp]
        [HttpPost("drive/connect")]
        public async Task<IActionResult> DriveConnect([FromBody] BackupDriveConnectRequest req) => Ok(await _drive.Connect(req, HttpContext.Caller()));

        [PlatformPermission("settings.manage")]
        [HttpPost("drive/callback")]
        public async Task<IActionResult> DriveCallback([FromBody] BackupDriveCallbackRequest req) => Ok(await _drive.Callback(req, HttpContext.Caller()));

        [PlatformPermission("settings.manage")]
        [PlatformStepUp]
        [HttpPost("drive/disconnect")]
        public async Task<IActionResult> DriveDisconnect() => Ok(await _drive.Disconnect(HttpContext.Caller()));

        [PlatformPermission("settings.manage")]
        [PlatformStepUp]
        [HttpPost("drive")]
        public async Task<IActionResult> DriveSave([FromBody] SaveBackupDriveRequest req) => Ok(await _drive.Save(req, HttpContext.Caller()));

        [PlatformPermission("settings.manage")]
        [PlatformStepUp]
        [HttpPost("drive/key")]
        public async Task<IActionResult> DriveKey() => Ok(await _drive.ShowKey(HttpContext.Caller()));

        [PlatformPermission("settings.manage")]
        [HttpPost("drive/key-saved")]
        public async Task<IActionResult> DriveKeySaved() => Ok(await _drive.KeySaved(HttpContext.Caller()));

        [PlatformPermission("tenants.database")]
        [HttpPost("drive/copy/{tenantBackupId:int}")]
        public async Task<IActionResult> DriveCopyNow(int tenantBackupId) => Ok(await _drive.CopyNow(tenantBackupId, HttpContext.Caller()));
    }
}
