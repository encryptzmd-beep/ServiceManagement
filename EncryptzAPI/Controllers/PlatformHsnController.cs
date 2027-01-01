using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Platform console › HSN / SAC (MainDB 109): the standard list every tenant on it reads live. Permission hsn.manage.
    ///   GET api/sa/hsn/stats | GET api/sa/hsn | GET api/sa/hsn/{code}
    ///   POST api/sa/hsn (code) | POST api/sa/hsn/rates | POST api/sa/hsn/verify | POST api/sa/hsn/import (check or apply)
    /// </summary>
    [ApiController]
    [Route("api/sa/hsn")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("hsn.manage")]
    public class PlatformHsnController : ControllerBase
    {
        private readonly IHsnStandardService _hsn;

        public PlatformHsnController(IHsnStandardService hsn) => _hsn = hsn;

        private int Caller() => HttpContext.Caller().PlatformUserId;

        [HttpGet("stats")]
        public async Task<IActionResult> Stats([FromQuery] DateTime? asOn) => Ok(await _hsn.Stats(asOn));

        [HttpGet]
        public async Task<IActionResult> List([FromQuery] HsnListQuery query) => Ok(await _hsn.List(query));

        [HttpGet("{code}")]
        public async Task<IActionResult> Get(string code) => Ok(await _hsn.Get(code));

        [HttpPost]
        public async Task<IActionResult> Save([FromBody] HsnSaveDto dto) => Ok(await _hsn.Save(dto, Caller()));

        [HttpPost("rates")]
        public async Task<IActionResult> AddRate([FromBody] HsnRateAddDto dto) => Ok(await _hsn.AddRate(dto, Caller()));

        [HttpPost("verify")]
        public async Task<IActionResult> Verify([FromBody] HsnVerifyDto dto) => Ok(await _hsn.Verify(dto, Caller()));

        [HttpPost("import")]
        [RequestSizeLimit(4_000_000)]
        public async Task<IActionResult> Import([FromBody] HsnImportDto dto) => Ok(await _hsn.Import(dto, Caller()));
    }
}
