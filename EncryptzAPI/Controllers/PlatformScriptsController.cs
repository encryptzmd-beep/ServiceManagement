using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Platform console, company database scripts (SaaS plan, Phase 5, MainDB 49): the registry and
    /// its runs (scripts.view). Import, write and test a draft: scripts.edit. Publish and retire:
    /// scripts.publish and the e-mailed code. Run on company databases: scripts.run and the code.
    /// Mark a company's database as a test database: tenants.database and the code.
    /// </summary>
    [ApiController]
    [Route("api/sa/scripts")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("scripts.view")]
    public class PlatformScriptsController : ControllerBase
    {
        private readonly IPlatformScriptService _scripts;

        public PlatformScriptsController(IPlatformScriptService scripts) => _scripts = scripts;

        [HttpGet]
        public async Task<IActionResult> List() => Ok(await _scripts.List());

        [HttpGet("files")]
        public async Task<IActionResult> Files() => Ok(await _scripts.Shipped());

        [HttpGet("next-number")]
        public async Task<IActionResult> NextNumber() => Ok(await _scripts.NextNumber());

        /// <summary>Companies with a database (scriptId 0: without a script, for marking test databases).</summary>
        [HttpGet("{scriptId:int}/targets")]
        public async Task<IActionResult> Targets(int scriptId, [FromQuery] DbScriptTargetQuery query) => Ok(await _scripts.Targets(scriptId, query));

        [HttpGet("{scriptId:int}")]
        public async Task<IActionResult> Get(int scriptId) => Ok(await _scripts.Get(scriptId));

        [HttpGet("runs/{runId:int}")]
        public async Task<IActionResult> Run(int runId) => Ok(await _scripts.RunDetail(runId));

        [PlatformPermission("scripts.edit")]
        [HttpPost("import")]
        public async Task<IActionResult> Import() => Ok(await _scripts.Import(HttpContext.Caller()));

        [PlatformPermission("scripts.edit")]
        [HttpPost]
        public async Task<IActionResult> Save([FromBody] SaveDbScriptRequest req) => Ok(await _scripts.Save(req, HttpContext.Caller()));

        [PlatformPermission("scripts.edit")]
        [HttpPost("{scriptId:int}/delete")]
        public async Task<IActionResult> Delete(int scriptId, [FromBody] RowVerRequest req)
            => Ok(await _scripts.Delete(scriptId, req?.RowVer, HttpContext.Caller()));

        /// <summary>A test run: one company marked as a test database.</summary>
        [PlatformPermission("scripts.edit")]
        [HttpPost("{scriptId:int}/test")]
        public async Task<IActionResult> Test(int scriptId, [FromBody] CreateDbScriptRunRequest req)
            => Ok(await _scripts.Run(scriptId, req, true, HttpContext.Caller()));

        [PlatformPermission("scripts.publish")]
        [PlatformStepUp]
        [HttpPost("{scriptId:int}/publish")]
        public async Task<IActionResult> Publish(int scriptId, [FromBody] RowVerRequest req)
            => Ok(await _scripts.Publish(scriptId, req?.RowVer, HttpContext.Caller()));

        [PlatformPermission("scripts.publish")]
        [PlatformStepUp]
        [HttpPost("{scriptId:int}/retire")]
        public async Task<IActionResult> Retire(int scriptId, [FromBody] RetireDbScriptRequest req)
            => Ok(await _scripts.Retire(scriptId, req, HttpContext.Caller()));

        [PlatformPermission("scripts.run")]
        [PlatformStepUp]
        [HttpPost("{scriptId:int}/runs")]
        public async Task<IActionResult> StartRun(int scriptId, [FromBody] CreateDbScriptRunRequest req)
            => Ok(await _scripts.Run(scriptId, req, false, HttpContext.Caller()));

        [PlatformPermission("scripts.run")]
        [HttpPost("runs/{runId:int}/stop")]
        public async Task<IActionResult> Stop(int runId) => Ok(await _scripts.Stop(runId, HttpContext.Caller()));

        [PlatformPermission("tenants.database")]
        [PlatformStepUp]
        [HttpPost("test-databases/{companyId:int}")]
        public async Task<IActionResult> SetTestDatabase(int companyId, [FromBody] SetTestDatabaseRequest req)
            => Ok(await _scripts.SetTestDatabase(companyId, req?.IsTest ?? false, HttpContext.Caller()));
    }
}
