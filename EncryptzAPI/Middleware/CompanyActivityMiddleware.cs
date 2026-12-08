using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;

namespace EncryptzAPI.Middleware
{
    /// <summary>
    /// Counts each request of a signed-in company user (company and user known from the token) for
    /// tenant usage (MainDB 52). Only a counter in memory: CompanyActivityWriter writes it every minute.
    /// Support sessions are not counted.
    /// </summary>
    public sealed class CompanyActivityMiddleware
    {
        private readonly RequestDelegate _next;
        private readonly CompanyActivityTracker _tracker;

        public CompanyActivityMiddleware(RequestDelegate next, CompanyActivityTracker tracker)
        {
            _next = next;
            _tracker = tracker;
        }

        public Task InvokeAsync(HttpContext context)
        {
            try
            {
                // a support session (MainDB 55) is Encryptz at work, not the company: never counted
                if (!HttpMethods.IsOptions(context.Request.Method) && context.Request.Path.StartsWithSegments("/api")
                    && !SupportSession.IsSupport(context.User))
                {
                    var tenant = context.RequestServices.GetService<TenantContext>();
                    if (tenant is { CompanyId: > 0, MainUserId: > 0 })
                        _tracker.Hit(tenant.CompanyId, tenant.MainUserId, UsageRules.IndiaNow(DateTime.UtcNow));
                }
            }
            catch
            {
                // counting never breaks a request
            }
            return _next(context);
        }
    }
}
