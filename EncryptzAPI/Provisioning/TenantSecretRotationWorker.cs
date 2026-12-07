using EncryptzBL.Common.Tenant;

namespace EncryptzAPI.Provisioning
{
    /// <summary>
    /// While Tenant:PreviousSecretKeys is set (a key rotation), writes every stored password in the
    /// main database again with the current Tenant:SecretKey: once a minute after start, then
    /// every six hours until all are done. Does nothing when no previous key is set.
    /// See tools/secrets/rotate-keys.js.
    /// </summary>
    public sealed class TenantSecretRotationWorker : BackgroundService
    {
        public static readonly TimeSpan FirstRoundAfter = TimeSpan.FromMinutes(1);
        public static readonly TimeSpan Interval = TimeSpan.FromHours(6);

        private readonly IConfiguration _configuration;
        private readonly IServiceScopeFactory _scopes;
        private readonly ITenantSecretProtector _protector;
        private readonly ILogger<TenantSecretRotationWorker> _logger;

        public TenantSecretRotationWorker(IConfiguration configuration, IServiceScopeFactory scopes,
            ITenantSecretProtector protector, ILogger<TenantSecretRotationWorker> logger)
        {
            _configuration = configuration;
            _scopes = scopes;
            _protector = protector;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            if (!TenantSecretRotator.IsRotating(_configuration))
                return;

            try
            {
                await Task.Delay(FirstRoundAfter, stoppingToken);
                while (!stoppingToken.IsCancellationRequested)
                {
                    try
                    {
                        using var scope = _scopes.CreateScope();
                        var store = scope.ServiceProvider.GetRequiredService<ITenantSecretStore>();
                        var result = await TenantSecretRotator.RunAsync(store, _protector, _logger);
                        if (result.Complete)
                            return;
                    }
                    catch (Exception ex)
                    {
                        // e.g. MainDB script 45 not run yet: try again next round, never stop the API
                        _logger.LogWarning("Key rotation round failed: {Error}", ex.Message);
                    }
                    await Task.Delay(Interval, stoppingToken);
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
        }
    }
}
