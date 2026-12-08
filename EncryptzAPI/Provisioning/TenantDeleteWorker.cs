using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;

namespace EncryptzAPI.Provisioning
{
    /// <summary>
    /// Deletes the tenants a platform user asked to delete (MainDB 50), one at a time: backup, verify,
    /// drop (TenantDeleteRunner). Looks again every 15 seconds when there is none. A delete of an API
    /// that stopped is taken over 15 minutes after its last step. Every 6 hours, removes the backup
    /// files older than the retention days (off while the setting is 0).
    /// </summary>
    public sealed class TenantDeleteWorker : BackgroundService
    {
        public static readonly TimeSpan AfterError = TimeSpan.FromMinutes(1);
        public static readonly TimeSpan CleanEvery = TimeSpan.FromHours(6);

        private readonly IServiceScopeFactory _scopes;
        private readonly ILogger<TenantDeleteWorker> _logger;
        private readonly Guid _workerId = Guid.NewGuid();
        private DateTime _nextClean = DateTime.UtcNow.AddMinutes(5);

        public TenantDeleteWorker(IServiceScopeFactory scopes, ILogger<TenantDeleteWorker> logger)
        {
            _scopes = scopes;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(30), stoppingToken);   // let the API start first
                while (!stoppingToken.IsCancellationRequested)
                {
                    bool worked;
                    try
                    {
                        using var scope = _scopes.CreateScope();
                        var runner = scope.ServiceProvider.GetRequiredService<TenantDeleteRunner>();
                        worked = await runner.RunOnceAsync(_workerId, stoppingToken);
                        if (DateTime.UtcNow >= _nextClean)
                        {
                            _nextClean = DateTime.UtcNow + CleanEvery;
                            var removed = await runner.RemoveExpiredBackupsAsync();
                            if (removed > 0) _logger.LogInformation("Tenant backups: {Count} old backup files removed", removed);
                        }
                    }
                    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
                    catch (Exception ex)
                    {
                        // e.g. MainDB script 50 not run yet: try again later, never stop the API
                        _logger.LogWarning("Tenant delete: {Error}", ex.Message);
                        await Task.Delay(AfterError, stoppingToken);
                        continue;
                    }
                    if (!worked) await Task.Delay(TenantDeleteRules.IdleWait, stoppingToken);
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
        }
    }
}
