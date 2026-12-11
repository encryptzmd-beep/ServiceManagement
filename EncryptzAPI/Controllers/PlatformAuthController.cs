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
            => Ok(HandLogin(await _auth.Login(req, HttpContext.Caller())));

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
            => Ok(HandLogin(await _auth.GoogleLogin(req, HttpContext.Caller())));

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

        /// <summary>The browsers the signed-in platform user trusted (MainDB 65).</summary>
        [HttpGet("trusted-browsers")]
        public async Task<IActionResult> TrustedBrowsers()
            => Ok(await _auth.TrustedBrowsers(HttpContext.Caller()));

        /// <summary>Forgets one trusted browser; this browser's cookie goes too when it is the one.</summary>
        [HttpPost("trusted-browsers/{id:long}/forget")]
        public async Task<IActionResult> ForgetTrustedBrowser(long id)
        {
            var caller = HttpContext.Caller();
            var mine = (await _auth.TrustedBrowsers(caller)).Data?.Any(b => b.Id == id && b.IsThisBrowser) == true;
            var result = await _auth.ForgetTrustedBrowser(id, caller);
            if (result.Success && mine)
                Response.Cookies.Delete(PlatformAuthDefaults.TrustCookie, CookieOptions(null));
            return Ok(result);
        }

        /// <summary>Forgets every trusted browser of the signed-in platform user.</summary>
        [HttpPost("trusted-browsers/forget-all")]
        public async Task<IActionResult> ForgetAllTrustedBrowsers()
        {
            var result = await _auth.ForgetTrustedBrowser(null, HttpContext.Caller());
            if (result.Success)
                Response.Cookies.Delete(PlatformAuthDefaults.TrustCookie, CookieOptions(null));
            return Ok(result);
        }

        /// <summary>Puts the refresh token (and a new trusted-browser token) in cookies and hands out only what the console keeps.</summary>
        private ApiResponse<PlatformSession> Hand(ApiResponse<PlatformIssuedSession> result)
        {
            if (!result.Success || result.Data == null)
                return ApiResponse<PlatformSession>.Fail(result.Message);

            Response.Cookies.Append(PlatformAuthDefaults.RefreshCookie, result.Data.RefreshToken, CookieOptions(result.Data.RefreshExpiresUtc));
            if (!string.IsNullOrEmpty(result.Data.TrustToken))
                Response.Cookies.Append(PlatformAuthDefaults.TrustCookie, result.Data.TrustToken, CookieOptions(result.Data.TrustExpiresUtc));
            return ApiResponse<PlatformSession>.Ok(result.Data.Session, result.Message);
        }

        /// <summary>A sign-in on a trusted browser comes back signed in: its refresh token goes to the cookie, the session to the console.</summary>
        private ApiResponse<PlatformLoginChallenge> HandLogin(ApiResponse<PlatformLoginChallenge> result)
        {
            var issued = result.Data?.Issued;
            if (!result.Success || issued == null)
                return result;

            Response.Cookies.Append(PlatformAuthDefaults.RefreshCookie, issued.RefreshToken, CookieOptions(issued.RefreshExpiresUtc));
            result.Data!.Session = issued.Session;
            result.Data.Issued = null;
            return result;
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
