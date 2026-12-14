using EncryptzBL.Infrastructure.Platform;

namespace EncryptzAPI.Provisioning
{
    /// <summary>
    /// Asks Razorpay every three minutes about payments that have no answer yet (MainDB 85): the customer closed the
    /// page, the webhook did not arrive, or a payment could not be recorded. Does nothing while no keys are saved.
    /// </summary>
    public sealed class OnlinePaymentWorker : BackgroundService
    {
        public static readonly TimeSpan FirstRoundAfter = TimeSpan.FromMinutes(1);
        public static readonly TimeSpan Interval = TimeSpan.FromMinutes(3);

        private readonly IServiceScopeFactory _scopes;
        private readonly ILogger<OnlinePaymentWorker> _logger;

        public OnlinePaymentWorker(IServiceScopeFactory scopes, ILogger<OnlinePaymentWorker> logger)
        {
            _scopes = scopes;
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
                        await scope.ServiceProvider.GetRequiredService<IOnlinePaymentService>().Reconcile(stoppingToken);
                    }
                    catch (Exception ex) when (ex is not OperationCanceledException)
                    {
                        // e.g. MainDB script 85 not run yet: try again next round, never stop the API
                        _logger.LogWarning("The check of online payments failed: {Error}", ex.Message);
                    }
                    await Task.Delay(Interval, stoppingToken);
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
        }
    }
}
