using System.Diagnostics;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;

namespace EncryptzAPI.Middleware
{
    /// <summary>
    /// Records every unhandled error (HTTP 500) and every request slower than 3 seconds in
    /// ApiErrorLog (MainDB 51), with the company, the user and a correlation id. The caller of an
    /// unhandled error gets a plain message with that id ("Reference …") instead of an empty 500.
    /// Adding a row never waits on the database: ApiErrorWriter writes them in the background.
    /// </summary>
    public sealed class ApiErrorMiddleware
    {
        private readonly RequestDelegate _next;
        private readonly ApiErrorQueue _queue;
        private readonly ILogger<ApiErrorMiddleware> _logger;
        private readonly bool _development;

        public ApiErrorMiddleware(RequestDelegate next, ApiErrorQueue queue, ILogger<ApiErrorMiddleware> logger, IWebHostEnvironment env)
        {
            _next = next;
            _queue = queue;
            _logger = logger;
            _development = env.IsDevelopment();
        }

        public async Task InvokeAsync(HttpContext context)
        {
            if (HttpMethods.IsOptions(context.Request.Method))
            {
                await _next(context);
                return;
            }

            var correlationId = ApiErrorRules.CorrelationId(context.Request.Headers[ApiErrorRules.CorrelationHeader].ToString());
            context.TraceIdentifier = correlationId;
            context.Response.OnStarting(() =>
            {
                context.Response.Headers[ApiErrorRules.CorrelationHeader] = correlationId;
                return Task.CompletedTask;
            });

            var watch = Stopwatch.StartNew();
            Exception? error = null;
            try
            {
                await _next(context);
            }
            catch (Exception ex) when (!(ex is OperationCanceledException && context.RequestAborted.IsCancellationRequested))
            {
                error = ex;
                _logger.LogError(ex, "Unhandled error {CorrelationId} on {Method} {Path}", correlationId, context.Request.Method, context.Request.Path.Value);
                if (context.Response.HasStarted) { Record(context, correlationId, watch, ex); throw; }
                context.Response.StatusCode = StatusCodes.Status500InternalServerError;
                await context.Response.WriteAsJsonAsync(new
                {
                    success = false,
                    code = "SERVER_ERROR",
                    reference = correlationId,
                    message = $"Something went wrong on our side. Please try again; if it keeps happening, tell support the reference {correlationId}."
                              + (_development ? " " + ex.Message : "")
                });
            }
            Record(context, correlationId, watch, error);
        }

        private void Record(HttpContext context, string correlationId, Stopwatch watch, Exception? error)
        {
            try
            {
                var ms = (int)Math.Min(int.MaxValue, watch.ElapsedMilliseconds);
                var path = context.Request.Path.Value;
                var status = error != null ? StatusCodes.Status500InternalServerError : context.Response.StatusCode;
                var kind = ApiErrorRules.KindOf(status, ms, path, error != null);
                if (kind == null) return;

                var tenant = context.RequestServices.GetService<TenantContext>();
                _queue.Add(new ApiErrorEntry(
                    DateTime.UtcNow.AddMinutes(330), kind, status, context.Request.Method, ApiErrorRules.CleanPath(path), ApiErrorRules.Endpoint(path),
                    tenant?.CompanyId ?? 0, MainIdentity.UserId(context.User), context.Principal()?.PlatformUserId ?? 0, correlationId, ms,
                    error?.GetType().Name, ApiErrorRules.CleanMessage(error?.Message)));
            }
            catch
            {
                // the log never breaks a request
            }
        }
    }
}
