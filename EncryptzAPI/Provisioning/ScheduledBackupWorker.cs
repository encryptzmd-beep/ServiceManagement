using EncryptzBL.Common.Platform;
using EncryptzBL.Infrastructure.Platform;

namespace EncryptzAPI.Provisioning
{
    /// <summary>
    /// Scheduled backups and restores (MainDB 53): backs up one company database after another while
    /// some are due (Back up now, or after BackupHour when ScheduledBackups is on), runs or drops one
    /// restore at a time, and every hour removes backups past their tier and checks for databases
    /// without a good backup in 26 hours. Several API processes share the work through the claims.
    /// </summary>
    public sealed class ScheduledBackupWorker : BackgroundService
    {
        private readonly IServiceScopeFactory _scopes;
        private readonly ILogger<ScheduledBackupWorker> _logger;
        private readonly Guid _workerId = Guid.NewGuid();
        private DateTime _nextCheck = DateTime.UtcNow.AddMinutes(10);

        public ScheduledBackupWorker(IServiceScopeFactory scopes, ILogger<ScheduledBackupWorker> logger)
        {
            _scopes = scopes;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                await Task.Delay(TimeSpan.FromMinutes(2), stoppingToken);   // let the API start first
                while (!stoppingToken.IsCancellationRequested)
                {
                    var worked = false;
                    try
                    {
                        using var scope = _scopes.CreateScope();
                        var runner = scope.ServiceProvider.GetRequiredService<ScheduledBackupRunner>();
                        worked = await runner.RestoreOnceAsync(_workerId, stoppingToken);
                        worked |= await runner.BackupOnceAsync(_workerId, stoppingToken);
                        var drive = scope.ServiceProvider.GetRequiredService<DriveBackupRunner>();
                        if (!worked) worked = await drive.CopyOnceAsync(_workerId, stoppingToken);   // backups first, then their copies
                        if (DateTime.UtcNow >= _nextCheck)
                        {
                            _nextCheck = DateTime.UtcNow + BackupRules.CheckEvery;
                            await runner.RemovePastTierAsync();
                            await runner.CheckMissingAsync();
                            await drive.TidyAsync(stoppingToken);
                        }
                    }
                    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
                    catch (Exception ex)
                    {
                        // e.g. MainDB script 53 not run yet: try again later, never stop the API
                        _logger.LogWarning("Scheduled backups: {Error}", ex.Message);
                    }
                    if (!worked) await Task.Delay(BackupRules.IdleWait, stoppingToken);
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
        }
    }
}
