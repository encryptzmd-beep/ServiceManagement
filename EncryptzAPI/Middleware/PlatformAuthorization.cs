using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.Extensions.Caching.Memory;
using System.IdentityModel.Tokens.Jwt;

namespace EncryptzAPI.Middleware
{
    /// <summary>Names shared by the platform console endpoints.</summary>
    public static class PlatformAuthDefaults
    {
        /// <summary>The authentication scheme of platform tokens (PlatformJwt:Key). Never the default scheme.</summary>
        public const string Scheme = "Platform";
        /// <summary>The refresh token: httpOnly, SameSite=Strict, sent only to the auth endpoints.</summary>
        public const string RefreshCookie = "ez_pf_rt";
        public const string RefreshCookiePath = "/api/sa/auth";
        /// <summary>A trusted browser (MainDB 65): httpOnly, SameSite=Strict, same path; lets the sign-in skip the e-mailed code.</summary>
        public const string TrustCookie = "ez_pf_tb";
        /// <summary>Sent with a sensitive call, after the step-up code.</summary>
        public const string StepUpHeader = "X-Platform-StepUp";
        public const string PrincipalItem = "PlatformPrincipal";
        /// <summary>How long a loaded principal is reused. A change made here is seen at once (the cache is cleared).</summary>
        public static readonly TimeSpan PrincipalCacheTime = TimeSpan.FromSeconds(30);

        public static string CacheKey(int platformUserId) => "platform-principal:" + platformUserId;

        public static PlatformPrincipal? Principal(this HttpContext http)
            => http.Items.TryGetValue(PrincipalItem, out var p) ? p as PlatformPrincipal : null;

        public static PlatformCaller Caller(this HttpContext http) => new()
        {
            PlatformUserId = http.Principal()?.PlatformUserId ?? 0,
            Ip = http.Connection.RemoteIpAddress?.ToString() ?? "",
            UserAgent = http.Request.Headers.UserAgent.ToString(),
            TrustToken = http.Request.Cookies.TryGetValue(TrustCookie, out var trust) ? trust : null
        };

        /// <summary>Clears the cached principal, after the user's admin flag, permissions or password changed.</summary>
        public static void ForgetPrincipal(this HttpContext http, int platformUserId)
            => http.RequestServices.GetRequiredService<IMemoryCache>().Remove(CacheKey(platformUserId));
    }

    /// <summary>
    /// Every platform console controller carries this, next to
    /// [Authorize(AuthenticationSchemes = PlatformAuthDefaults.Scheme)]. It loads the platform
    /// user behind the token and refuses the call when the user is inactive or the token's
    /// security stamp is old (password, permissions or active flag changed since).
    /// </summary>
    [AttributeUsage(AttributeTargets.Class)]
    public sealed class PlatformConsoleAttribute : Attribute, IAsyncActionFilter, IOrderedFilter
    {
        public int Order => -1000;

        public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
        {
            if (context.ActionDescriptor.EndpointMetadata.OfType<Microsoft.AspNetCore.Authorization.IAllowAnonymous>().Any())
            {
                await next();
                return;
            }

            var http = context.HttpContext;
            var user = http.User;
            var kind = user.FindFirst(PlatformTokenService.KindClaim)?.Value;
            var stamp = user.FindFirst(PlatformTokenService.StampClaim)?.Value;
            var id = int.TryParse(user.FindFirst(JwtRegisteredClaimNames.Sub)?.Value, out var v) ? v : 0;

            if (user.Identity?.IsAuthenticated != true || kind != "access" || id <= 0 || string.IsNullOrEmpty(stamp))
            {
                context.Result = Refuse(StatusCodes.Status401Unauthorized, "SIGN_IN", "Sign in to the platform console.");
                return;
            }

            var cache = http.RequestServices.GetRequiredService<IMemoryCache>();
            if (!cache.TryGetValue(PlatformAuthDefaults.CacheKey(id), out PlatformPrincipal? principal))
            {
                principal = await http.RequestServices.GetRequiredService<IPlatformAuthService>().GetPrincipal(id);
                cache.Set(PlatformAuthDefaults.CacheKey(id), principal, PlatformAuthDefaults.PrincipalCacheTime);
            }

            if (principal == null || !principal.IsActive
                || !string.Equals(principal.SecurityStamp, stamp, StringComparison.OrdinalIgnoreCase))
            {
                context.Result = Refuse(StatusCodes.Status401Unauthorized, "SIGN_IN", "Your session has ended. Sign in again.");
                return;
            }

            http.Items[PlatformAuthDefaults.PrincipalItem] = principal;
            await next();
        }

        internal static ObjectResult Refuse(int status, string code, string message)
            => new(new { success = false, code, message }) { StatusCode = status };
    }

    /// <summary>The platform user needs this permission (an administrator has all of them).</summary>
    [AttributeUsage(AttributeTargets.Class | AttributeTargets.Method, AllowMultiple = true)]
    public sealed class PlatformPermissionAttribute : Attribute, IAsyncActionFilter, IOrderedFilter
    {
        public string Permission { get; }
        public int Order => -900;

        public PlatformPermissionAttribute(string permission) => Permission = permission;

        public Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
        {
            var principal = context.HttpContext.Principal();
            if (principal == null || !principal.Has(Permission))
            {
                context.Result = PlatformConsoleAttribute.Refuse(StatusCodes.Status403Forbidden, "NO_PERMISSION",
                    "You do not have the permission for this.");
                return Task.CompletedTask;
            }
            return next();
        }
    }

    /// <summary>
    /// A sensitive action: the platform user must have entered a fresh e-mailed code
    /// (header X-Platform-StepUp, valid a few minutes, bound to the user and the security stamp).
    /// </summary>
    [AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
    public sealed class PlatformStepUpAttribute : Attribute, IAsyncActionFilter, IOrderedFilter
    {
        public int Order => -800;

        public Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
        {
            var http = context.HttpContext;
            var principal = http.Principal();
            var token = http.Request.Headers[PlatformAuthDefaults.StepUpHeader].FirstOrDefault();
            var tokens = http.RequestServices.GetRequiredService<IPlatformTokenService>();

            if (principal == null || !tokens.IsValidStepUp(token, principal.PlatformUserId, principal.SecurityStamp))
            {
                context.Result = PlatformConsoleAttribute.Refuse(StatusCodes.Status403Forbidden, "STEP_UP",
                    "Enter the code sent to your e-mail to confirm this action.");
                return Task.CompletedTask;
            }
            return next();
        }
    }
}
