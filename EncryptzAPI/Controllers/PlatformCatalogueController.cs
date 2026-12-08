using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Platform console: plans, prices and features of each product, and the user license price
    /// (SaaS plan, Phase 2). Reading needs plans.manage; every change also needs the e-mailed code
    /// (plan and price changes are sensitive). Each save writes its audit row in its procedure.
    /// Nothing here limits or bills a company yet.
    /// </summary>
    [ApiController]
    [Route("api/sa/catalogue")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("plans.manage")]
    public class PlatformCatalogueController : ControllerBase
    {
        private readonly IPlatformCatalogueService _catalogue;

        public PlatformCatalogueController(IPlatformCatalogueService catalogue) => _catalogue = catalogue;

        [HttpGet]
        public async Task<IActionResult> Get() => Ok(await _catalogue.Catalogue());

        [PlatformStepUp]
        [HttpPost("plans/save")]
        public async Task<IActionResult> SavePlan([FromBody] SavePlanRequest req)
            => Ok(await _catalogue.SavePlan(req, HttpContext.Caller()));

        [PlatformStepUp]
        [HttpPost("plans/price")]
        public async Task<IActionResult> SetPlanPrice([FromBody] SetPriceRequest req)
            => Ok(await _catalogue.SetPlanPrice(req, HttpContext.Caller()));

        [PlatformStepUp]
        [HttpPost("features/save")]
        public async Task<IActionResult> SaveFeature([FromBody] SaveFeatureRequest req)
            => Ok(await _catalogue.SaveFeature(req, HttpContext.Caller()));

        [HttpGet("license-prices")]
        public async Task<IActionResult> LicensePrices() => Ok(await _catalogue.LicensePrices());

        [PlatformStepUp]
        [HttpPost("license-prices/set")]
        public async Task<IActionResult> SetLicensePrice([FromBody] SetPriceRequest req)
            => Ok(await _catalogue.SetLicensePrice(req, HttpContext.Caller()));
    }

    /// <summary>
    /// Platform console: the sales partners who bring companies (partners.manage). Direct is the
    /// partner of self sign-ups and cannot be switched off. Each save writes its audit row.
    /// </summary>
    [ApiController]
    [Route("api/sa/partners")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    [PlatformPermission("partners.manage")]
    public class PlatformPartnersController : ControllerBase
    {
        private readonly IPlatformCatalogueService _catalogue;

        public PlatformPartnersController(IPlatformCatalogueService catalogue) => _catalogue = catalogue;

        [HttpGet]
        public async Task<IActionResult> List([FromQuery] string? search = null, [FromQuery] bool includeInactive = false)
            => Ok(await _catalogue.Partners(search, includeInactive));

        [HttpPost("save")]
        public async Task<IActionResult> Save([FromBody] SaveSalesPartnerRequest req)
            => Ok(await _catalogue.SavePartner(req, HttpContext.Caller()));
    }
}
