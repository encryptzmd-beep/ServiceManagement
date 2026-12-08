using EncryptzBL.Common.Platform;
using EncryptzBL.Infrastructure.Platform;

namespace EncryptzAPI.Provisioning
{
    /// <summary>
    /// Every hour: reads the getting-started steps of the companies that are due (MainDB 56: not read
    /// for 6 hours, not finished, a trial or made in the last 120 days; up to 50, 4 at a time), so the
    /// platform dashboard shows each trial's progress even when nobody opens the app.
    /// </summary>
    public sealed class OnboardingWorker : BackgroundService
    {
        private readonly IServiceScopeFactory _scopes;
        private readonly ILogger<OnboardingWorker> _logger;

        public OnboardingWorker(IServiceScopeFactory scopes, ILogger<OnboardingWorker> logger)
        {
            _scopes = scopes;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                await Task.Delay(TimeSpan.FromMinutes(5), stoppingToken);   // let the API start first
                while (!stoppingToken.IsCancellationRequested)
                {
                    try
                    {
                        using var scope = _scopes.CreateScope();
                        var (read, failed) = await scope.ServiceProvider.GetRequiredService<OnboardingRunner>().RunDueAsync(stoppingToken);
                        if (read + failed > 0) _logger.LogInformation("Onboarding: {Read} companies read, {Failed} not read", read, failed);
                    }
                    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
                    catch (Exception ex)
                    {
                        // e.g. MainDB script 56 not run yet: try again next time, never stop the API
                        _logger.LogWarning("Onboarding: {Error}", ex.Message);
                    }
                    await Task.Delay(OnboardingRules.RunEvery, stoppingToken);
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
        }
    }
}
