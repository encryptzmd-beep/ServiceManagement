using EncryptzBL.Common.Provisioning;

namespace EncryptzAPI.Provisioning
{
    /// <summary>
    /// Runs the company database scripts started in the platform console (MainDB 49): looks for a
    /// queued run every 5 seconds, works through it (DbScriptRunner: up to 4 databases at a time),
    /// then looks again at once. A run of an API that stopped is taken over 2 minutes after its last
    /// sign of life; its unfinished databases run again (company scripts are safe to re-run).
    /// </summary>
    public sealed class DbScriptRunWorker : BackgroundService
    {
        public static readonly TimeSpan Idle = TimeSpan.FromSeconds(5);
        public static readonly TimeSpan AfterError = TimeSpan.FromMinutes(1);

        private readonly IServiceScopeFactory _scopes;
        private readonly ILogger<DbScriptRunWorker> _logger;
        private readonly Guid _workerId = Guid.NewGuid();

        public DbScriptRunWorker(IServiceScopeFactory scopes, ILogger<DbScriptRunWorker> logger)
        {
            _scopes = scopes;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(20), stoppingToken);   // let the API start first
                while (!stoppingToken.IsCancellationRequested)
                {
                    bool worked;
                    try
                    {
                        using var scope = _scopes.CreateScope();
                        worked = await scope.ServiceProvider.GetRequiredService<DbScriptRunner>().RunOnceAsync(_workerId, stoppingToken);
                    }
                    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
                    catch (Exception ex)
                    {
                        // e.g. MainDB script 49 not run yet: try again later, never stop the API
                        _logger.LogWarning("Script runner: {Error}", ex.Message);
                        await Task.Delay(AfterError, stoppingToken);
                        continue;
                    }
                    if (!worked) await Task.Delay(Idle, stoppingToken);
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
        }
    }
}
