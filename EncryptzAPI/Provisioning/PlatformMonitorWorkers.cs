using EncryptzBL.Common.Platform;
using EncryptzBL.Infrastructure.Platform;

namespace EncryptzAPI.Provisioning
{
    /// <summary>
    /// Writes the rows of ApiErrorQueue to ApiErrorLog (MainDB 51), up to 200 at a time, at most every
    /// two seconds. When the database cannot take them (script 51 not run, database down) they are
    /// dropped with one warning: the log must never pile up or slow the API.
    /// </summary>
    public sealed class ApiErrorWriter : BackgroundService
    {
        private readonly ApiErrorQueue _queue;
        private readonly IServiceScopeFactory _scopes;
        private readonly ILogger<ApiErrorWriter> _logger;
        private DateTime _quietUntil = DateTime.MinValue;

        public ApiErrorWriter(ApiErrorQueue queue, IServiceScopeFactory scopes, ILogger<ApiErrorWriter> logger)
        {
            _queue = queue;
            _scopes = scopes;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                while (await _queue.Reader.WaitToReadAsync(stoppingToken))
                {
                    await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken);   // gather a few
                    var rows = _queue.Take(200);
                    if (rows.Count == 0) continue;
                    try
                    {
                        using var scope = _scopes.CreateScope();
                        await scope.ServiceProvider.GetRequiredService<IPlatformMonitorStore>().WriteErrorsAsync(rows);
                    }
                    catch (Exception ex)
                    {
                        if (DateTime.UtcNow >= _quietUntil)
                        {
                            _quietUntil = DateTime.UtcNow.AddMinutes(10);
                            _logger.LogWarning("API error log: {Count} rows not written ({Error})", rows.Count, ex.GetType().Name);
                        }
                    }
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
        }
    }

    /// <summary>
    /// Every 5 minutes: raises the alerts found in the main database (error spike, failed builds,
    /// script runs and deletes) and checks that every active database server answers. Twice a day
    /// removes log rows older than ApiErrorRetentionDays.
    /// </summary>
    public sealed class PlatformMonitorWorker : BackgroundService
    {
        private readonly IServiceScopeFactory _scopes;
        private readonly ILogger<PlatformMonitorWorker> _logger;
        private DateTime _nextPurge = DateTime.UtcNow.AddMinutes(10);

        public PlatformMonitorWorker(IServiceScopeFactory scopes, ILogger<PlatformMonitorWorker> logger)
        {
            _scopes = scopes;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                await Task.Delay(TimeSpan.FromMinutes(1), stoppingToken);   // let the API start first
                while (!stoppingToken.IsCancellationRequested)
                {
                    try
                    {
                        using var scope = _scopes.CreateScope();
                        var (raised, down) = await scope.ServiceProvider.GetRequiredService<PlatformMonitor>().RunOnceAsync(stoppingToken);
                        if (raised > 0 || down > 0) _logger.LogWarning("Platform alerts: {Raised} new, {Down} database servers not answering", raised, down);
                        if (DateTime.UtcNow >= _nextPurge)
                        {
                            _nextPurge = DateTime.UtcNow + AlertRules.PurgeEvery;
                            await scope.ServiceProvider.GetRequiredService<IPlatformMonitorStore>().PurgeErrorsAsync();
                        }
                    }
                    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
                    catch (Exception ex)
                    {
                        // e.g. MainDB script 51 not run yet: try again next time, never stop the API
                        _logger.LogWarning("Platform alerts: {Error}", ex.Message);
                    }
                    await Task.Delay(AlertRules.ScanEvery, stoppingToken);
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
        }
    }
}
