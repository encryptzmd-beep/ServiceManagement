using EncryptzAPI.Middleware;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Sign-in of the platform console (platform staff, MainDB dbo.PlatformUsers). Separate from
    /// the company login: own key, issuer and audience. The access token is kept in memory by the
    /// console; the refresh token travels only in an httpOnly cookie limited to this path.
    /// </summary>
    [ApiController]
    [Route("api/sa/auth")]
    [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]
    [PlatformConsole]
    public class PlatformAuthController : ControllerBase
    {
        private readonly IPlatformAuthService _auth;

        public PlatformAuthController(IPlatformAuthService auth) => _auth = auth;

        [AllowAnonymous]
        [EnableRateLimiting(RateLimitPolicies.PlatformAuth)]
        [HttpPost("login")]
        public async Task<IActionResult> Login([FromBody] PlatformLoginRequest req)
            => Ok(await _auth.Login(req, HttpContext.Caller()));

        /// <summary>What the login page offers: the Google client id, empty = no Google button.</summary>
        [AllowAnonymous]
        [HttpGet("options")]
        public async Task<IActionResult> Options()
            => Ok(ApiResponse<PlatformLoginOptions>.Ok(await _auth.LoginOptions()));

        /// <summary>Continue with Google: in place of the password; the e-mailed code follows as after a password.</summary>
        [AllowAnonymous]
        [EnableRateLimiting(RateLimitPolicies.PlatformAuth)]
        [HttpPost("google")]
        public async Task<IActionResult> Google([FromBody] PlatformGoogleRequest req)
            => Ok(await _auth.GoogleLogin(req, HttpContext.Caller()));

        [AllowAnonymous]
        [EnableRateLimiting(RateLimitPolicies.PlatformAuth)]
        [HttpPost("verify")]
        public async Task<IActionResult> Verify([FromBody] PlatformVerifyRequest req)
            => Ok(Hand(await _auth.Verify(req, HttpContext.Caller())));

        [AllowAnonymous]
        [EnableRateLimiting(RateLimitPolicies.PlatformAuth)]
        [HttpPost("refresh")]
        public async Task<IActionResult> Refresh()
        {
            Request.Cookies.TryGetValue(PlatformAuthDefaults.RefreshCookie, out var token);
            var result = await _auth.Refresh(token, HttpContext.Caller());
            if (!result.Success)
                ClearCookie();
            return Ok(Hand(result));
        }

        [AllowAnonymous]
        [HttpPost("logout")]
        public async Task<IActionResult> Logout()
        {
            Request.Cookies.TryGetValue(PlatformAuthDefaults.RefreshCookie, out var token);
            await _auth.Logout(token, HttpContext.Caller());
            ClearCookie();
            return Ok(ApiResponse<string>.Ok(null, "Signed out."));
        }

        [AllowAnonymous]
        [EnableRateLimiting(RateLimitPolicies.PlatformAuth)]
        [HttpPost("password/forgot")]
        public async Task<IActionResult> ForgotPassword([FromBody] PlatformForgotRequest req)
            => Ok(await _auth.ForgotPassword(req, HttpContext.Caller()));

        [AllowAnonymous]
        [EnableRateLimiting(RateLimitPolicies.PlatformAuth)]
        [HttpPost("password/set")]
        public async Task<IActionResult> SetPassword([FromBody] PlatformSetPasswordRequest req)
            => Ok(await _auth.SetPassword(req, HttpContext.Caller()));

        [HttpPost("password/change")]
        public async Task<IActionResult> ChangePassword([FromBody] PlatformChangePasswordRequest req)
        {
            var result = await _auth.ChangePassword(req, HttpContext.Caller());
            if (result.Success)
            {
                HttpContext.ForgetPrincipal(HttpContext.Caller().PlatformUserId);
                ClearCookie();
            }
            return Ok(result);
        }

        [HttpGet("me")]
        public IActionResult Me()
            => Ok(ApiResponse<PlatformMe>.Ok(PlatformAuthService.ToMe(HttpContext.Principal()!)));

        [EnableRateLimiting(RateLimitPolicies.PlatformAuth)]
        [HttpPost("step-up/send")]
        public async Task<IActionResult> SendStepUp()
            => Ok(await _auth.SendStepUp(HttpContext.Caller()));

        [EnableRateLimiting(RateLimitPolicies.PlatformAuth)]
        [HttpPost("step-up/verify")]
        public async Task<IActionResult> VerifyStepUp([FromBody] PlatformStepUpRequest req)
            => Ok(await _auth.VerifyStepUp(req, HttpContext.Caller()));

        /// <summary>Puts the refresh token in the cookie and hands out only what the console keeps.</summary>
        private ApiResponse<PlatformSession> Hand(ApiResponse<PlatformIssuedSession> result)
        {
            if (!result.Success || result.Data == null)
                return ApiResponse<PlatformSession>.Fail(result.Message);

            Response.Cookies.Append(PlatformAuthDefaults.RefreshCookie, result.Data.RefreshToken, CookieOptions(result.Data.RefreshExpiresUtc));
            return ApiResponse<PlatformSession>.Ok(result.Data.Session, result.Message);
        }

        private void ClearCookie()
            => Response.Cookies.Delete(PlatformAuthDefaults.RefreshCookie, CookieOptions(null));

        private CookieOptions CookieOptions(DateTime? expiresUtc) => new()
        {
            HttpOnly = true,
            Secure = Request.IsHttps,
            SameSite = SameSiteMode.Strict,
            Path = PlatformAuthDefaults.RefreshCookiePath,
            Expires = expiresUtc,
            IsEssential = true
        };
    }
}
