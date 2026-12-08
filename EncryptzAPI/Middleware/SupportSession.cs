using EncryptzBL.Common.Platform;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Filters;

namespace EncryptzAPI.Middleware
{
    /// <summary>
    /// A support session (SaaS plan, Phase 7, MainDB 55), right after the tenant is resolved: the access
    /// must still be on and for this company (else 401 SUPPORT_ENDED, the tab signs out), a read-only
    /// session saves nothing (423 SUPPORT_READ_ONLY), and every request is logged for the company and
    /// the platform. Other tokens pass untouched.
    /// </summary>
    public sealed class SupportSessionMiddleware
    {
        private readonly RequestDelegate _next;
        private readonly ILogger<SupportSessionMiddleware> _logger;

        public SupportSessionMiddleware(RequestDelegate next, ILogger<SupportSessionMiddleware> logger)
        {
            _next = next;
            _logger = logger;
        }

        public async Task InvokeAsync(HttpContext context, ISupportAccessService access)
        {
            if (!SupportSession.IsSupport(context.User) || HttpMethods.IsOptions(context.Request.Method))
            {
                await _next(context);
                return;
            }

            var session = SupportSession.From(context.User);
            var check = session == null ? null : await access.Check(session.GrantId);
            if (session == null || check is not { IsActive: true } || check.CompanyId != session.CompanyId)
            {
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                await context.Response.WriteAsJsonAsync(new { success = false, code = SupportAccessRules.EndedCode,
                    message = "The company has ended support access, or it has run out." });
                return;
            }

            var path = context.Request.Path.Value ?? "";
            if (SupportAccessRules.Refusal(session, context.Request.Method, path) is { } refusal)
            {
                context.Response.StatusCode = EncryptzBL.Common.Tenant.EntitlementGate.Locked;
                await context.Response.WriteAsJsonAsync(new { success = false, code = refusal.Code, message = refusal.Message });
                await LogAsync(access, session, context.Request.Method, path, context.Response.StatusCode);
                return;
            }

            try
            {
                await _next(context);
            }
            finally
            {
                await LogAsync(access, session, context.Request.Method, path, context.Response.StatusCode);
            }
        }

        private async Task LogAsync(ISupportAccessService access, SupportSession session, string method, string path, int status)
        {
            try { await access.Log(session, method, path, status); }
            catch (Exception ex) { _logger.LogWarning(ex, "Support access log failed for grant {GrantId}", session.GrantId); }
        }

    }

    /// <summary>
    /// What a support session may call: every endpoint of an application ([AppModule]: the module
    /// boundary then holds it to its module), and outside the applications only the company pages of
    /// <see cref="SupportAccessRules.Outside"/>. Nothing personal of the administrator it works as
    /// (wallet, messages, job profile, own password and profile) and no anonymous page is affected.
    /// </summary>
    public sealed class SupportBoundaryFilter : IAuthorizationFilter
    {
        public void OnAuthorization(AuthorizationFilterContext context)
        {
            var user = context.HttpContext.User;
            if (!SupportSession.IsSupport(user)) return;

            var metadata = context.ActionDescriptor.EndpointMetadata;
            if (metadata.OfType<IAllowAnonymous>().Any() || metadata.OfType<AppModuleAttribute>().Any()) return;

            if (context.ActionDescriptor is ControllerActionDescriptor action
                && SupportAccessRules.AllowedOutside(action.ControllerTypeInfo.Name, action.MethodInfo.Name, context.HttpContext.Request.Method))
                return;

            context.Result = new ObjectResult(new { success = false, code = SupportAccessRules.NotHereCode, message = "Not available in a support session." })
            {
                StatusCode = StatusCodes.Status403Forbidden
            };
        }
    }
}
