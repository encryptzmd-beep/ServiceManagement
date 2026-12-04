using System.Security.Claims;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Settings.Modules;
using EncryptzBL.Infrastructure.User.Modules;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Users &amp; Roles of the selected company, outside the modules. Open to the tenant admin
    /// and to members the tenant admin granted it; the service checks this on every call.
    /// </summary>
    [ApiController]
    [Route("api/company-access")]
    [Authorize]
    public class CompanyAccessController : ControllerBase
    {
        private readonly ICompanyAccessService _service;

        public CompanyAccessController(ICompanyAccessService service) => _service = service;

        [HttpGet("me")]
        public async Task<IActionResult> GetMe() => Ok(await _service.GetMe(Actor()));

        [HttpGet]
        public async Task<IActionResult> GetOverview() => Ok(await _service.GetOverview(Actor()));

        [HttpPost("roles")]
        public async Task<IActionResult> SaveRole([FromBody] SaveCompanyRoleRequest req)
            => Ok(await _service.SaveRole(req, Actor()));

        [HttpDelete("roles/{companyRoleId:int}")]
        public async Task<IActionResult> DeleteRole(int companyRoleId)
            => Ok(await _service.DeleteRole(companyRoleId, Actor()));

        [HttpPost("users")]
        public async Task<IActionResult> SaveUser([FromBody] SaveCompanyUserRequest req)
            => Ok(await _service.SaveUser(req, Actor()));

        [HttpPost("managers")]
        public async Task<IActionResult> SetManager([FromBody] SetCompanyManagerRequest req)
            => Ok(await _service.SetManager(req, Actor()));

        /// <summary>The company's logo, seal, bank and other details printed on its documents.</summary>
        [HttpGet("print-settings")]
        public async Task<IActionResult> GetPrintSettings() => Ok(await _service.GetPrintSettings(Actor()));

        [HttpPut("print-settings")]
        public async Task<IActionResult> SavePrintSettings([FromBody] SavePrintSettingsRequest req)
            => Ok(await _service.SavePrintSettings(req, Actor()));

        /// <summary>The code of the company's quick complaint and customer portal links (any member of the company).</summary>
        [HttpGet("customer-links")]
        public async Task<IActionResult> GetCustomerLinks() => Ok(await _service.GetCustomerLinks(Actor()));

        /// <summary>A new code for the customer links (company admins): the links handed out so far stop working.</summary>
        [HttpPost("customer-links/renew")]
        public async Task<IActionResult> RenewCustomerLinks() => Ok(await _service.RenewCustomerLinks(Actor()));

        /// <summary>
        /// The company logo of Print Settings for the header of every signed-in screen, or '' when there is none.
        /// Any member of the company may read it: it is the logo, not the other print settings.
        /// </summary>
        [HttpGet("logo")]
        public async Task<IActionResult> GetLogo([FromServices] ISettingsService settings)
        {
            try
            {
                var logo = (await settings.GetAll("Print")).FirstOrDefault(r => r.SettingKey == "Print.CompanyLogo")?.SettingValue;
                var shown = !string.IsNullOrEmpty(logo) && PrintSettingRules.Problem("Print.CompanyLogo", logo, "image") == null ? logo : "";
                return Ok(ApiResponse<string>.Ok(shown));
            }
            catch (Microsoft.Data.SqlClient.SqlException)
            {
                return Ok(ApiResponse<string>.Ok(""));   // a company database without print settings: the header shows the name
            }
        }

        /// <summary>Who is calling and for which company: from the token, never from the body.</summary>
        private PlatformActor Actor() => new()
        {
            UserId = int.TryParse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var id) ? id : 0,
            UserName = User.FindFirst(ClaimTypes.Name)?.Value ?? "",
            IsPlatformAdmin = User.FindFirst("PlatformAdmin")?.Value == "true",
            CompanyId = int.TryParse(User.FindFirst("CompanyId")?.Value, out var company) ? company : 0
        };
    }
}
