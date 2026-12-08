using EncryptzBL.Common.Tenant;

namespace EncryptzAPI.Provisioning
{
    /// <summary>
    /// Runs the subscription sweep two minutes after start and then every hour (so the day change
    /// in India is picked up within the hour). The procedure does nothing while
    /// PlatformSettings.SubscriptionEnforcement is off, and nothing twice on the same day.
    /// </summary>
    public sealed class SubscriptionSweepWorker : BackgroundService
    {
        public static readonly TimeSpan FirstRoundAfter = TimeSpan.FromMinutes(2);
        public static readonly TimeSpan Interval = TimeSpan.FromHours(1);

        private readonly IServiceScopeFactory _scopes;
        private readonly EntitlementCache _cache;
        private readonly ILogger<SubscriptionSweepWorker> _logger;

        public SubscriptionSweepWorker(IServiceScopeFactory scopes, EntitlementCache cache, ILogger<SubscriptionSweepWorker> logger)
        {
            _scopes = scopes;
            _cache = cache;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                await Task.Delay(FirstRoundAfter, stoppingToken);
                while (!stoppingToken.IsCancellationRequested)
                {
                    try
                    {
                        using var scope = _scopes.CreateScope();
                        var result = await scope.ServiceProvider.GetRequiredService<ISubscriptionSweepStore>().RunAsync();
                        foreach (var companyId in result.Companies) _cache.Remove(companyId);
                        if (result.EnteredGrace + result.DroppedToFree + result.Reminders > 0)
                            _logger.LogInformation("Subscription sweep: {Grace} entered grace, {Free} dropped to Free, {Reminders} reminders",
                                result.EnteredGrace, result.DroppedToFree, result.Reminders);
                    }
                    catch (Exception ex)
                    {
                        // e.g. MainDB script 47 not run yet: try again next round, never stop the API
                        _logger.LogWarning("Subscription sweep failed: {Error}", ex.Message);
                    }
                    await Task.Delay(Interval, stoppingToken);
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
        }
    }
}
