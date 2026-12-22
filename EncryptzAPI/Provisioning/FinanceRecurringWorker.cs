using EncryptzBL.Common.Tenant;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.Data.SqlClient;

namespace EncryptzAPI.Provisioning
{
    /// <summary>
    /// The night run of recurring schedules (Finance page 21): once a day after 06:00 India time, posts every
    /// schedule marked "Post automatically" that is due, in each tenant. Off until the platform setting
    /// FinanceRecurringAutoPost is 1 (MainDB 108 adds it as 0). A schedule is "Ask me first" by default and is
    /// never posted here. A tenant without Finance is skipped; an error never stops the API.
    /// </summary>
    public sealed class FinanceRecurringWorker : BackgroundService
    {
        public const string Setting = "FinanceRecurringAutoPost";
        public const int RunAfterHour = 6;
        public static readonly TimeSpan Interval = TimeSpan.FromMinutes(30);

        private readonly IServiceScopeFactory _scopes;
        private readonly IConfiguration _config;
        private readonly ILogger<FinanceRecurringWorker> _logger;
        private DateTime _ranOn = DateTime.MinValue;

        public FinanceRecurringWorker(IServiceScopeFactory scopes, IConfiguration config, ILogger<FinanceRecurringWorker> logger)
        {
            _scopes = scopes;
            _config = config;
            _logger = logger;
        }

        /// <summary>Whether the run is due: after 06:00 India time and not yet today.</summary>
        public static bool Due(DateTime indiaNow, DateTime ranOn) => indiaNow.Hour >= RunAfterHour && ranOn.Date < indiaNow.Date;

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                await Task.Delay(TimeSpan.FromMinutes(3), stoppingToken);   // let the API start first
                while (!stoppingToken.IsCancellationRequested)
                {
                    var now = DateTime.UtcNow.AddMinutes(330);
                    if (Due(now, _ranOn))
                    {
                        try
                        {
                            await RunAsync(now.Date, stoppingToken);
                            _ranOn = now.Date;   // done, or off: look again tomorrow
                        }
                        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
                        catch (Exception ex) { _logger.LogWarning("Finance recurring night run: {Error}", ex.Message); }
                    }
                    await Task.Delay(Interval, stoppingToken);
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
        }

        /// <summary>False when the platform setting is off.</summary>
        private async Task<bool> RunAsync(DateTime today, CancellationToken stop)
        {
            var main = _config.GetConnectionString("MainConnection");
            if (string.IsNullOrEmpty(main)) return false;
            var keys = new List<string>();
            await using (var conn = new SqlConnection(main))
            {
                await conn.OpenAsync(stop);
                await using (var cmd = new SqlCommand("SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = @k", conn))
                {
                    cmd.Parameters.AddWithValue("@k", Setting);
                    if ((await cmd.ExecuteScalarAsync(stop))?.ToString() != "1") return false;
                }
                await using var list = new SqlCommand("SELECT TenantKey FROM dbo.Companies WHERE IsActive = 1 AND TenantKey IS NOT NULL AND TenantKey <> ''", conn);
                await using var r = await list.ExecuteReaderAsync(stop);
                while (await r.ReadAsync(stop)) keys.Add(r.GetString(0));
            }
            var made = 0;
            foreach (var key in keys)
            {
                stop.ThrowIfCancellationRequested();
                try
                {
                    using var scope = _scopes.CreateScope();
                    var resolver = scope.ServiceProvider.GetRequiredService<IConnectionResolver>();
                    var project = await resolver.GetProjectScopeAsync(key);
                    if (project == null) continue;
                    var tenant = scope.ServiceProvider.GetRequiredService<TenantContext>();
                    tenant.CompanyId = project.CompanyId;
                    tenant.ProjectId = project.ProjectId;
                    tenant.ProjectKey = project.ProjectKey;
                    tenant.ServiceDbConnectionString = await resolver.GetServiceConnectionAsync(key);
                    made += await scope.ServiceProvider.GetRequiredService<IFinanceRecurringService>().PostAutoDue(project.CompanyId, today);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    _logger.LogWarning("Finance recurring night run, tenant {Tenant}: {Error}", key, ex.Message);
                }
            }
            if (made > 0) _logger.LogInformation("Finance recurring night run: {Count} vouchers posted", made);
            return true;
        }
    }
}
