using EncryptzBL.Common.Tenant;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace EncryptzAPI.Middleware
{
    /// <summary>
    /// The module (MainDB.Modules.ModuleKey) a controller's endpoints belong to. An endpoint several
    /// modules work with names them all; one on an action replaces the one of its controller.
    /// </summary>
    [AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
    public sealed class AppModuleAttribute : Attribute
    {
        public AppModuleAttribute(string moduleKey, params string[] alsoModuleKeys)
        {
            ModuleKey = moduleKey;
            ModuleKeys = new[] { moduleKey }.Concat(alsoModuleKeys).ToArray();
        }

        public string ModuleKey { get; }

        public IReadOnlyList<string> ModuleKeys { get; }

        public bool Accepts(string? moduleKey) => ModuleKeys.Contains(moduleKey ?? "", StringComparer.OrdinalIgnoreCase);
    }

    /// <summary>
    /// A staff token is issued for ONE module at set-scope, after the company's
    /// subscription and the user's grant were checked. Endpoints only accept a
    /// token issued for one of their modules. Customers have their own boundary
    /// (CustomerBoundaryFilter); tokens issued before modules existed are let through
    /// until they expire.
    /// </summary>
    public class ModuleBoundaryFilter : IAuthorizationFilter
    {
        public void OnAuthorization(AuthorizationFilterContext context)
        {
            var required = context.ActionDescriptor.EndpointMetadata.OfType<AppModuleAttribute>().LastOrDefault();
            if (required == null)
                return;

            if (context.ActionDescriptor.EndpointMetadata.OfType<IAllowAnonymous>().Any())
                return;

            var user = context.HttpContext.User;
            if (user?.Identity?.IsAuthenticated != true || user.IsInRole("Customer"))
                return;

            if (TenantClaims.IsLegacyToken(user))
                return;

            if (required.Accepts(TenantClaims.GetModuleKey(user)))
                return;

            context.Result = new ObjectResult(new { success = false, message = "Open this module from the module list first" })
            {
                StatusCode = StatusCodes.Status403Forbidden
            };
        }
    }
}
