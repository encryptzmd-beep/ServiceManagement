using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>Platform console: the platform staff and their permissions, and the audit log.</summary>
    [ApiController]
    [Route("api/sa")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    public class PlatformUsersController : ControllerBase
    {
        private readonly IPlatformUserService _users;

        public PlatformUsersController(IPlatformUserService users) => _users = users;

        [PlatformPermission("platformusers.manage")]
        [HttpGet("users")]
        public async Task<IActionResult> List()
            => Ok(await _users.List());

        [PlatformPermission("platformusers.manage")]
        [PlatformStepUp]
        [HttpPost("users/save")]
        public async Task<IActionResult> Save([FromBody] SavePlatformUserRequest req)
        {
            var result = await _users.Save(req, HttpContext.Caller());
            if (result.Success)
                HttpContext.ForgetPrincipal(result.Data);
            return Ok(result);
        }

        [PlatformPermission("platformusers.manage")]
        [HttpPost("users/{platformUserId:int}/invite")]
        public async Task<IActionResult> ResendInvite(int platformUserId)
            => Ok(await _users.ResendInvite(platformUserId, HttpContext.Caller()));

        [PlatformPermission("audit.view")]
        [HttpGet("audit")]
        public async Task<IActionResult> Audit([FromQuery] PlatformAuditQuery query)
            => Ok(await _users.Audit(query));
    }
}
