using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Platform console, deleting a tenant (SaaS plan, Phase 6, MainDB 50). Reading what a delete
    /// would do: tenants.view. Deleting (the company code typed, a reason) and calling a delete off:
    /// tenants.delete and the e-mailed code. The TenantDeleteWorker does the backup and the drop.
    /// </summary>
    [ApiController]
    [Route("api/sa/tenants")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("tenants.view")]
    public class PlatformTenantDeleteController : ControllerBase
    {
        private readonly ITenantDeleteService _deletes;

        public PlatformTenantDeleteController(ITenantDeleteService deletes) => _deletes = deletes;

        [HttpGet("{companyId:int}/delete")]
        public async Task<IActionResult> Check(int companyId) => Ok(await _deletes.Check(companyId));

        [PlatformPermission("tenants.delete")]
        [PlatformStepUp]
        [HttpPost("{companyId:int}/delete")]
        public async Task<IActionResult> Delete(int companyId, [FromBody] TenantDeleteRequest req)
            => Ok(await _deletes.Request(companyId, req, HttpContext.Caller()));

        /// <summary>A tenant whose database is not on its server (MainDB 58): Deleted at once, nothing dropped.</summary>
        [PlatformPermission("tenants.delete")]
        [PlatformStepUp]
        [HttpPost("{companyId:int}/remove")]
        public async Task<IActionResult> Remove(int companyId, [FromBody] TenantDeleteRequest req)
            => Ok(await _deletes.Remove(companyId, req, HttpContext.Caller()));

        [PlatformPermission("tenants.delete")]
        [PlatformStepUp]
        [HttpPost("{companyId:int}/delete/cancel")]
        public async Task<IActionResult> Cancel(int companyId, [FromBody] ReasonRequest req)
            => Ok(await _deletes.Cancel(companyId, req, HttpContext.Caller()));
    }

    /// <summary>Platform console, broadcasts to users (broadcasts.send): write, send, withdraw.</summary>
    [ApiController]
    [Route("api/sa/broadcasts")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("broadcasts.send")]
    public class PlatformBroadcastsController : ControllerBase
    {
        private readonly IBroadcastService _broadcasts;

        public PlatformBroadcastsController(IBroadcastService broadcasts) => _broadcasts = broadcasts;

        [HttpGet]
        public async Task<IActionResult> List() => Ok(await _broadcasts.List());

        [HttpGet("{broadcastId:int}")]
        public async Task<IActionResult> Get(int broadcastId) => Ok(await _broadcasts.Get(broadcastId));

        [HttpPost]
        public async Task<IActionResult> Save([FromBody] SaveBroadcastRequest req) => Ok(await _broadcasts.Save(req, HttpContext.Caller()));

        [PlatformStepUp]
        [HttpPost("{broadcastId:int}/publish")]
        public async Task<IActionResult> Publish(int broadcastId, [FromBody] RowVerRequest req)
            => Ok(await _broadcasts.Publish(broadcastId, req?.RowVer, HttpContext.Caller()));

        [HttpPost("{broadcastId:int}/withdraw")]
        public async Task<IActionResult> Withdraw(int broadcastId) => Ok(await _broadcasts.Withdraw(broadcastId, HttpContext.Caller()));

        [HttpPost("{broadcastId:int}/delete")]
        public async Task<IActionResult> Delete(int broadcastId) => Ok(await _broadcasts.Delete(broadcastId, HttpContext.Caller()));
    }

    /// <summary>
    /// Platform console, maintenance and backups (settings.manage): read-only for every tenant or for
    /// chosen ones, the message users get, where tenant backups go and how long they are kept.
    /// Every change asks for the e-mailed code.
    /// </summary>
    [ApiController]
    [Route("api/sa/maintenance")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("settings.manage")]
    public class PlatformMaintenanceController : ControllerBase
    {
        private readonly IMaintenanceService _maintenance;
        private readonly ITenantDeleteService _deletes;

        public PlatformMaintenanceController(IMaintenanceService maintenance, ITenantDeleteService deletes)
        {
            _maintenance = maintenance;
            _deletes = deletes;
        }

        [HttpGet]
        public async Task<IActionResult> Get() => Ok(await _maintenance.Get());

        [PlatformStepUp]
        [HttpPost]
        public async Task<IActionResult> Save([FromBody] SaveMaintenanceRequest req) => Ok(await _maintenance.Save(req, HttpContext.Caller()));

        [PlatformStepUp]
        [HttpPost("companies/{companyId:int}")]
        public async Task<IActionResult> SetCompany(int companyId, [FromBody] MaintenanceCompanyRequest req)
            => Ok(await _maintenance.SetCompany(companyId, req?.On ?? false, HttpContext.Caller()));

        [HttpGet("backups")]
        public async Task<IActionResult> Backups() => Ok(await _deletes.Backups(null));

        [PlatformStepUp]
        [HttpPost("backups")]
        public async Task<IActionResult> SaveBackups([FromBody] SaveBackupSettingsRequest req)
            => Ok(await _maintenance.SaveBackups(req, HttpContext.Caller()));
    }

    /// <summary>Platform console, ads (ads.manage): the address of the ads page, and the plans that show ads.</summary>
    [ApiController]
    [Route("api/sa/ads")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("ads.manage")]
    public class PlatformAdsController : ControllerBase
    {
        private readonly IMaintenanceService _maintenance;

        public PlatformAdsController(IMaintenanceService maintenance) => _maintenance = maintenance;

        [HttpGet]
        public async Task<IActionResult> Get() => Ok(await _maintenance.Ads());

        [HttpPost]
        public async Task<IActionResult> Save([FromBody] SaveAdsRequest req) => Ok(await _maintenance.SaveAds(req, HttpContext.Caller()));
    }
}
