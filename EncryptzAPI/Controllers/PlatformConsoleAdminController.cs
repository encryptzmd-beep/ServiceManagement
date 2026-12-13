using EncryptzAPI.Middleware;
using EncryptzBL.Common.LoginAds;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.LoginAds;
using EncryptzBL.Infrastructure.Platform;
using EncryptzBL.Infrastructure.Provisioning;
using EncryptzBL.Infrastructure.User.Modules;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// The old Platform Admin (api/Platform) in the platform console: companies, their databases,
    /// branches, members and module and branch access, the application catalogue, database servers,
    /// settings, login ads and the menu tree. Same services and procedures as api/Platform, so both
    /// paths behave alike while they run side by side; here the caller is a platform user, every
    /// action needs a platform permission, sensitive saves need the e-mailed code (step-up), and
    /// every change writes an audit row.
    ///
    /// A platform user has no row in dbo.Users: the "changed by" columns of these tables get NULL
    /// (PlatformActor.AuditUserId) and who did it is in dbo.PlatformAuditLog.
    /// </summary>
    [ApiController]
    [Route("api/sa/admin")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    public class PlatformConsoleAdminController : ControllerBase
    {
        private readonly IPlatformService _service;
        private readonly ILoginAdService _loginAds;
        private readonly ICompanyProvisioningService _provisioning;
        private readonly IPlatformAuditService _audit;

        /// <summary>A login ad image of at most 2 MB plus the form fields (as api/Platform).</summary>
        private const long LoginAdUploadLimit = 2_621_440;

        public PlatformConsoleAdminController(IPlatformService service, ILoginAdService loginAds,
            ICompanyProvisioningService provisioning, IPlatformAuditService audit)
        {
            _service = service;
            _loginAds = loginAds;
            _provisioning = provisioning;
            _audit = audit;
        }

        // ── COMPANIES (tenants) ───────────────────

        [PlatformPermission("tenants.view")]
        [HttpGet("companies")]
        public async Task<IActionResult> GetCompanies()
            => Ok(await _service.GetCompanies(Actor()));

        /// <summary>
        /// A new company needs tenants.create, a change tenants.edit. Switching a company off or on
        /// is a suspension: it needs tenants.suspend and the step-up code as well.
        /// </summary>
        [PlatformPermission("tenants.view")]
        [HttpPost("companies/save")]
        public async Task<IActionResult> SaveCompany([FromBody] PlatformCompanyDto dto)
        {
            if (dto == null)
                return Ok(ApiResponse<int>.Fail("Nothing to save"));

            var isNew = dto.CompanyId == 0;
            if (Refused(isNew ? "tenants.create" : "tenants.edit") is { } refusal)
                return refusal;

            var suspending = false;
            if (!isNew)
            {
                var current = (await _service.GetCompanies(Actor())).Data?.FirstOrDefault(c => c.CompanyId == dto.CompanyId);
                if (current == null)
                    return Ok(ApiResponse<int>.Fail("Company not found"));

                suspending = current.IsActive != dto.IsActive;
                if (suspending && (Refused("tenants.suspend") ?? RefusedWithoutStepUp()) is { } suspendRefusal)
                    return suspendRefusal;
            }

            var result = await _service.SaveCompany(dto, Actor());
            if (result.Success)
            {
                var id = isNew ? result.Data : dto.CompanyId;
                var action = isNew ? "company.create" : suspending ? (dto.IsActive ? "company.reactivate" : "company.suspend") : "company.edit";
                await Audit(action, "Company", id, id, dto);
            }
            return Ok(result);
        }

        [PlatformPermission("tenants.edit")]
        [HttpPost("companies/{companyId:int}/retry-provision")]
        [EnableRateLimiting(RateLimitPolicies.CompanyCreation)]
        public async Task<IActionResult> RetryProvision(int companyId)
        {
            var me = HttpContext.Principal()!;
            // the platform user id only passes the "signed in" check; the procedure lets a platform administrator retry any company
            var result = await _provisioning.RetryProvision(companyId, me.PlatformUserId, isPlatformAdmin: true);
            if (result.Success)
                await Audit("company.retryprovision", "Company", companyId, companyId, null);
            return Ok(result);
        }

        // ── PROJECTS + DATABASE ───────────────────

        [PlatformPermission("tenants.view")]
        [HttpGet("projects")]
        public async Task<IActionResult> GetProjects([FromQuery] int companyId = 0)
            => Ok(await _service.GetProjects(companyId, Actor()));

        [PlatformPermission("tenants.database")]
        [PlatformStepUp]
        [HttpPost("projects/save")]
        public async Task<IActionResult> SaveProject([FromBody] SaveProjectRequest req)
        {
            var result = await _service.SaveProject(req, Actor());
            if (result.Success)
                await Audit(req?.ProjectId == 0 ? "database.connect" : "database.edit", "CompanyDatabase", result.Data, req?.CompanyId, req);
            return Ok(result);
        }

        [PlatformPermission("tenants.database")]
        [HttpPost("projects/test-connection")]
        public async Task<IActionResult> TestConnection([FromBody] SaveProjectRequest req)
            => Ok(await _service.TestConnection(req, Actor()));

        // ── LOCATIONS (branches) ──────────────────

        [PlatformPermission("tenants.view")]
        [HttpGet("projects/{projectId:int}/locations")]
        public async Task<IActionResult> GetLocations(int projectId)
            => Ok(await _service.GetLocations(projectId, Actor()));

        [PlatformPermission("tenants.edit")]
        [HttpPost("projects/{projectId:int}/locations/save")]
        public async Task<IActionResult> SaveLocation(int projectId, [FromBody] PlatformLocationDto dto)
        {
            var result = await _service.SaveLocation(projectId, dto, Actor());
            if (result.Success)
                await Audit(dto?.LocationId == 0 ? "branch.create" : "branch.edit", "Branch", result.Data, projectId, dto);
            return Ok(result);
        }

        // ── APPLICATIONS PER BRANCH (MainDB 72) ───

        [PlatformPermission("tenants.view")]
        [HttpGet("companies/{companyId:int}/branch-applications")]
        public async Task<IActionResult> GetBranchApplications(int companyId)
            => Ok(await _service.GetBranchApplications(companyId, Actor()));

        [PlatformPermission("tenants.edit")]
        [PlatformStepUp]
        [HttpPost("companies/{companyId:int}/branch-applications")]
        public async Task<IActionResult> SetBranchApplications(int companyId, [FromBody] SetBranchApplicationsRequest req)
        {
            var result = await _service.SetBranchApplications(companyId, req, Actor());
            if (result.Success)
                await Audit("branch.applications", "Branch", req.LocationId, companyId, req);
            return Ok(result);
        }

        // ── PROJECT ACCESS ────────────────────────

        [PlatformPermission("tenants.view")]
        [HttpGet("projects/{projectId:int}/access")]
        public async Task<IActionResult> GetProjectAccess(int projectId)
            => Ok(await _service.GetProjectAccess(projectId, Actor()));

        [PlatformPermission("tenants.edit")]
        [HttpPost("projects/{projectId:int}/access")]
        public async Task<IActionResult> SetProjectAccess(int projectId, [FromBody] SetProjectAccessRequest req)
        {
            var result = await _service.SetProjectAccess(projectId, req, Actor());
            if (result.Success)
                await Audit("access.database", "User", req?.UserId, projectId, req);
            return Ok(result);
        }

        // ── MEMBERS OF A COMPANY ──────────────────

        [PlatformPermission("tenants.view")]
        [HttpGet("companies/{companyId:int}/members")]
        public async Task<IActionResult> GetCompanyMembers(int companyId)
            => Ok(await _service.GetCompanyMembers(companyId, Actor()));

        [PlatformPermission("tenants.edit")]
        [HttpPost("companies/{companyId:int}/members")]
        public async Task<IActionResult> AddCompanyMember(int companyId, [FromBody] AddCompanyMemberRequest req)
        {
            var result = await _service.AddCompanyMember(companyId, req, Actor());
            if (result.Success)
                await Audit("member.add", "User", result.Data, companyId, new { req?.RoleName });
            return Ok(result);
        }

        [PlatformPermission("tenants.edit")]
        [HttpPost("companies/{companyId:int}/members/{memberId:int}/role")]
        public async Task<IActionResult> SetCompanyMemberRole(int companyId, int memberId, [FromBody] SetCompanyMemberRoleRequest req)
        {
            var result = await _service.SetCompanyMemberRole(companyId, memberId, req, Actor());
            if (result.Success)
                await Audit("member.role", "User", memberId, companyId, req);
            return Ok(result);
        }

        // ── APPLICATIONS (the catalogue) ──────────

        [PlatformPermission("plans.manage")]
        [HttpGet("applications")]
        public async Task<IActionResult> GetApplications()
            => Ok(await _service.GetApplications(Actor()));

        [PlatformPermission("plans.manage")]
        [HttpPost("applications/save")]
        public async Task<IActionResult> SaveApplication([FromBody] ApplicationDto dto)
        {
            var result = await _service.SaveApplication(dto, Actor());
            if (result.Success)
                await Audit(dto?.ModuleId == 0 ? "application.create" : "application.edit", "Application", result.Data, null, dto);
            return Ok(result);
        }

        // ── MODULES OF A COMPANY ──────────────────

        [PlatformPermission("tenants.view")]
        [HttpGet("companies/{companyId:int}/modules")]
        public async Task<IActionResult> GetCompanyModules(int companyId)
            => Ok(await _service.GetCompanyModules(companyId, Actor()));

        [PlatformPermission("tenants.edit")]
        [HttpPost("companies/{companyId:int}/modules")]
        public async Task<IActionResult> SetCompanyModule(int companyId, [FromBody] SetCompanyModuleRequest req)
        {
            var result = await _service.SetCompanyModule(companyId, req, Actor());
            if (result.Success)
                await Audit(req?.IsEnabled == true ? "module.on" : "module.off", "Module", req?.ModuleKey, companyId, req);
            return Ok(result);
        }

        [PlatformPermission("tenants.view")]
        [HttpGet("companies/{companyId:int}/modules/{moduleKey}/access")]
        public async Task<IActionResult> GetModuleAccess(int companyId, string moduleKey)
            => Ok(await _service.GetModuleAccess(companyId, moduleKey, Actor()));

        [PlatformPermission("tenants.edit")]
        [HttpPost("companies/{companyId:int}/modules/{moduleKey}/access")]
        public async Task<IActionResult> SetModuleAccess(int companyId, string moduleKey, [FromBody] SetProjectAccessRequest req)
        {
            var result = await _service.SetModuleAccess(companyId, moduleKey, req, Actor());
            if (result.Success)
                await Audit("access.module", "User", req?.UserId, companyId, new { moduleKey, req?.UserId, req?.HasAccess });
            return Ok(result);
        }

        // ── BRANCH ACCESS ─────────────────────────

        [PlatformPermission("tenants.view")]
        [HttpGet("companies/{companyId:int}/branch-access")]
        public async Task<IActionResult> GetBranchAccess(int companyId)
            => Ok(await _service.GetBranchAccess(companyId, Actor()));

        [PlatformPermission("tenants.edit")]
        [HttpPost("companies/{companyId:int}/branch-access")]
        public async Task<IActionResult> SetBranchAccess(int companyId, [FromBody] SetBranchAccessRequest req)
        {
            var result = await _service.SetBranchAccess(companyId, req, Actor());
            if (result.Success)
                await Audit("access.branch", "User", req?.UserId, companyId, req);
            return Ok(result);
        }

        // ── DATABASE SERVERS ──────────────────────

        [PlatformPermission("dbservers.manage")]
        [HttpGet("db-servers")]
        public async Task<IActionResult> GetDbServers()
            => Ok(await _service.GetDbServers(Actor()));

        [PlatformPermission("dbservers.manage")]
        [PlatformStepUp]
        [HttpPost("db-servers/save")]
        public async Task<IActionResult> SaveDbServer([FromBody] SaveDbServerRequest req)
        {
            var result = await _service.SaveDbServer(req, Actor());
            if (result.Success)
                await Audit(req?.DbServerId == 0 ? "dbserver.create" : "dbserver.edit", "DbServer", result.Data, null, req);
            return Ok(result);
        }

        [PlatformPermission("dbservers.manage")]
        [HttpPost("db-servers/test")]
        public async Task<IActionResult> TestDbServer([FromBody] SaveDbServerRequest req)
            => Ok(await _service.TestDbServer(req, Actor()));

        // ── SETTINGS ──────────────────────────────

        [PlatformPermission("settings.manage")]
        [HttpGet("settings")]
        public async Task<IActionResult> GetSettings()
            => Ok(await _service.GetSettings(Actor()));

        [PlatformPermission("settings.manage")]
        [PlatformStepUp]
        [HttpPost("settings/save")]
        public async Task<IActionResult> SaveSetting([FromBody] SavePlatformSettingRequest req)
        {
            var result = await _service.SaveSetting(req, Actor());
            if (result.Success)
                await Audit("setting.save", "Setting", req?.SettingKey, null, req);
            return Ok(result);
        }

        // ── LOGIN ADS ─────────────────────────────

        [PlatformPermission("ads.manage")]
        [HttpGet("login-ads")]
        public async Task<IActionResult> GetLoginAds()
            => Ok(await _loginAds.ListAll(Actor()));

        [PlatformPermission("ads.manage")]
        [HttpGet("login-ads/{id:int}/image")]
        public async Task<IActionResult> GetLoginAdImage(int id)
        {
            var image = await _loginAds.GetAdminImage(id, Actor());
            if (image == null)
                return NotFound();

            Response.Headers["X-Content-Type-Options"] = "nosniff";
            Response.Headers["Cache-Control"] = "private, no-store";
            return File(image.Content, LoginAdRules.ContentTypeFor(image.FileName));
        }

        [PlatformPermission("ads.manage")]
        [HttpPost("login-ads/save")]
        [RequestSizeLimit(LoginAdUploadLimit)]
        public async Task<IActionResult> SaveLoginAd([FromForm] SaveLoginAdForm form)
        {
            LoginAdUpload? image = null;
            if (form.File != null)
            {
                // the declared length is checked before anything is read into memory
                if (form.File.Length > LoginAdRules.MaxImageBytes)
                    return Ok(ApiResponse<int>.Fail("The image is larger than 2 MB"));

                using var memory = new MemoryStream((int)form.File.Length);
                await form.File.CopyToAsync(memory);
                image = new LoginAdUpload(form.File.FileName ?? "", memory.ToArray());
            }

            var result = await _loginAds.Save(form, image, Actor());
            if (result.Success)
                await Audit(form.LoginAdId == 0 ? "loginad.create" : "loginad.edit", "LoginAd", result.Data, null,
                    new { form.Title, form.Tag, form.LinkUrl, form.ShowFrom, form.ShowUntil, form.IsActive, ImageChanged = image != null });
            return Ok(result);
        }

        [PlatformPermission("ads.manage")]
        [HttpPost("login-ads/{id:int}/active")]
        public async Task<IActionResult> SetLoginAdActive(int id, [FromBody] SetLoginAdActiveRequest req)
        {
            var result = await _loginAds.SetActive(id, req?.IsActive ?? false, Actor());
            if (result.Success)
                await Audit(req?.IsActive == true ? "loginad.show" : "loginad.hide", "LoginAd", id, null, null);
            return Ok(result);
        }

        [PlatformPermission("ads.manage")]
        [HttpPost("login-ads/reorder")]
        public async Task<IActionResult> ReorderLoginAds([FromBody] List<int> ids)
        {
            var result = await _loginAds.Reorder(ids, Actor());
            if (result.Success)
                await Audit("loginad.reorder", "LoginAd", null, null, new { Order = ids });
            return Ok(result);
        }

        [PlatformPermission("ads.manage")]
        [HttpDelete("login-ads/{id:int}")]
        public async Task<IActionResult> DeleteLoginAd(int id)
        {
            var result = await _loginAds.Delete(id, Actor());
            if (result.Success)
                await Audit("loginad.delete", "LoginAd", id, null, null);
            return Ok(result);
        }

        // ── MENU TREE ─────────────────────────────

        [PlatformPermission("menus.manage")]
        [HttpGet("menus")]
        public async Task<IActionResult> GetMenus()
            => Ok(await _service.GetMenus(Actor()));

        [PlatformPermission("menus.manage")]
        [HttpPost("menus/save")]
        public async Task<IActionResult> SaveMenu([FromBody] PlatformMenuDto dto)
        {
            var result = await _service.SaveMenu(dto, Actor());
            if (result.Success)
                await Audit(dto?.MenuId == 0 ? "menu.create" : "menu.edit", "Menu", result.Data, null, dto);
            return Ok(result);
        }

        // ── HELPERS ───────────────────────────────

        private PlatformActor Actor()
        {
            var me = HttpContext.Principal()!;
            return PlatformActor.ForConsole(me.PlatformUserId, me.FullName);
        }

        /// <summary>A 403 like [PlatformPermission] gives, or null when the user has the permission.</summary>
        private IActionResult? Refused(string permission)
            => HttpContext.Principal()?.Has(permission) == true
                ? null
                : PlatformConsoleAttribute.Refuse(StatusCodes.Status403Forbidden, "NO_PERMISSION", "You do not have the permission for this.");

        /// <summary>A 403 like [PlatformStepUp] gives, or null when a fresh step-up token came with the call.</summary>
        private IActionResult? RefusedWithoutStepUp()
        {
            var me = HttpContext.Principal();
            var token = Request.Headers[PlatformAuthDefaults.StepUpHeader].FirstOrDefault();
            var tokens = HttpContext.RequestServices.GetRequiredService<IPlatformTokenService>();
            return me != null && tokens.IsValidStepUp(token, me.PlatformUserId, me.SecurityStamp)
                ? null
                : PlatformConsoleAttribute.Refuse(StatusCodes.Status403Forbidden, "STEP_UP", "Enter the code sent to your e-mail to confirm this action.");
        }

        private Task Audit(string action, string entityType, object? entityId, int? companyId, object? after)
            => _audit.Write(HttpContext.Caller(), action, entityType, entityId?.ToString(), companyId, after);
    }
}
