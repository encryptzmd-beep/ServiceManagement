using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;
using Microsoft.Data.SqlClient;

namespace EncryptzAPI.Middleware
{
    /// <summary>
    /// Right after TenantResolutionMiddleware: a request of a company that is suspended, or of a
    /// non-administrator while the company has more active users than licenses, or a write while the
    /// company is read-only for maintenance (MainDB 50), is refused with
    /// HTTP 423 and a message (EntitlementGate). A company that is Unassigned, or every company
    /// while PlatformSettings.SubscriptionEnforcement is off, is never limited.
    /// </summary>
    public class EntitlementMiddleware
    {
        private readonly RequestDelegate _next;

        public EntitlementMiddleware(RequestDelegate next) => _next = next;

        public async Task InvokeAsync(HttpContext context, TenantContext tenant, IEntitlementService entitlements)
        {
            if (tenant.CompanyId > 0 && !string.IsNullOrEmpty(tenant.ServiceDbConnectionString)
                && !EntitlementGate.IsAlwaysOpen(context.Request.Path.Value))
            {
                var snapshot = await entitlements.GetAsync(tenant.CompanyId);
                if (EntitlementGate.Refusal(snapshot, tenant.MainUserId, context.Request.Path.Value, context.Request.Method) is { } refusal)
                {
                    context.Response.StatusCode = EntitlementGate.Locked;
                    await context.Response.WriteAsJsonAsync(new { success = false, code = refusal.Code, message = refusal.Message });
                    return;
                }
            }

            await _next(context);
        }
    }

    /// <summary>
    /// A limit the database refuses with its own message (the user limit of MainDB 47, THROW 51010 /
    /// 51011, from whichever procedure added the member) reaches the caller as that message with
    /// HTTP 409, instead of a server error.
    /// </summary>
    public class DatabaseLimitMiddleware
    {
        private readonly RequestDelegate _next;

        public DatabaseLimitMiddleware(RequestDelegate next) => _next = next;

        public async Task InvokeAsync(HttpContext context)
        {
            try
            {
                await _next(context);
            }
            catch (SqlException ex) when (SubscriptionRules.IsLimitError(ex.Number) && !context.Response.HasStarted)
            {
                context.Response.Clear();
                context.Response.StatusCode = StatusCodes.Status409Conflict;
                await context.Response.WriteAsJsonAsync(new { success = false, code = "LIMIT", message = ex.Message });
            }
        }
    }
}
