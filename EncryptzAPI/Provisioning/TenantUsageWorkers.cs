using EncryptzBL.Common.Platform;
using EncryptzBL.Infrastructure.Platform;

namespace EncryptzAPI.Provisioning
{
    /// <summary>
    /// Every minute writes the counted activity of company users to CompanyUserActivity (MainDB 52).
    /// Rows that cannot be written are kept for the next minute (up to a limit), then dropped with one
    /// warning: usage must never slow the API.
    /// </summary>
    public sealed class CompanyActivityWriter : BackgroundService
    {
        private readonly CompanyActivityTracker _tracker;
        private readonly IServiceScopeFactory _scopes;
        private readonly ILogger<CompanyActivityWriter> _logger;
        private DateTime _quietUntil = DateTime.MinValue;

        public CompanyActivityWriter(CompanyActivityTracker tracker, IServiceScopeFactory scopes, ILogger<CompanyActivityWriter> logger)
        {
            _tracker = tracker;
            _scopes = scopes;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                while (!stoppingToken.IsCancellationRequested)
                {
                    await Task.Delay(UsageRules.FlushEvery, stoppingToken);
                    await FlushAsync();
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
            await FlushAsync();                                   // the last minute before a restart
        }

        private async Task FlushAsync()
        {
            var rows = _tracker.Drain(UsageRules.IndiaNow(DateTime.UtcNow));
            if (rows.Count == 0) return;
            try
            {
                using var scope = _scopes.CreateScope();
                await scope.ServiceProvider.GetRequiredService<ITenantUsageStore>().RecordAsync(rows);
            }
            catch (Exception ex)
            {
                _tracker.Return(rows);
                if (DateTime.UtcNow >= _quietUntil)
                {
                    _quietUntil = DateTime.UtcNow.AddMinutes(30);
                    _logger.LogWarning("Company activity: {Count} rows not written yet ({Error})", rows.Count, ex.GetType().Name);
                }
            }
        }
    }

    /// <summary>
    /// Every 30 minutes after 01:30 India time: collects the usage of the last days not collected yet
    /// (TenantUsageDaily) and removes activity rows older than 120 days. A day already collected is
    /// skipped by the database, so this is cheap after the first run of the night.
    /// </summary>
    public sealed class TenantUsageWorker : BackgroundService
    {
        private readonly IServiceScopeFactory _scopes;
        private readonly ILogger<TenantUsageWorker> _logger;
        private DateOnly _purgedOn;

        public TenantUsageWorker(IServiceScopeFactory scopes, ILogger<TenantUsageWorker> logger)
        {
            _scopes = scopes;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                await Task.Delay(TimeSpan.FromMinutes(3), stoppingToken);   // let the API start first
                while (!stoppingToken.IsCancellationRequested)
                {
                    try
                    {
                        var days = UsageRules.DaysToCollect(DateTime.UtcNow);
                        if (days.Count > 0)
                        {
                            using var scope = _scopes.CreateScope();
                            var collector = scope.ServiceProvider.GetRequiredService<TenantUsageCollector>();
                            foreach (var day in days)
                            {
                                var (saved, failed) = await collector.RunDayAsync(day, stoppingToken);
                                if (saved > 0) _logger.LogInformation("Tenant usage {Day}: {Saved} companies, {Failed} databases not read", day, saved, failed);
                            }
                            if (_purgedOn != days[^1])
                            {
                                _purgedOn = days[^1];
                                await scope.ServiceProvider.GetRequiredService<ITenantUsageStore>().PurgeAsync();
                            }
                        }
                    }
                    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
                    catch (Exception ex)
                    {
                        // e.g. MainDB script 52 not run yet: try again next time, never stop the API
                        _logger.LogWarning("Tenant usage: {Error}", ex.Message);
                    }
                    await Task.Delay(UsageRules.CheckEvery, stoppingToken);
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
        }
    }
}
