using EncryptzBL.Common.Tenant;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.Data.SqlClient;

namespace EncryptzAPI.Provisioning
{
    /// <summary>
    /// Works out stock costs in the background (Finance page 37): every few minutes, the items waiting in each Finance
    /// tenant's queue. Off until the platform setting FinanceStockCosting is 1 (MainDB 124 adds it as 0); the Stock Summary
    /// works out what it needs itself, so off only means the first opening takes longer. An error never stops the API.
    /// </summary>
    public sealed class FinanceStockCostingWorker : BackgroundService
    {
        public const string Setting = "FinanceStockCosting";
        public static readonly TimeSpan Interval = TimeSpan.FromMinutes(5);
        /// <summary>The longest one tenant may hold the run; the rest waits for the next one.</summary>
        public static readonly TimeSpan TenantLimit = TimeSpan.FromSeconds(30);

        private readonly IServiceScopeFactory _scopes;
        private readonly IConfiguration _config;
        private readonly ILogger<FinanceStockCostingWorker> _logger;

        public FinanceStockCostingWorker(IServiceScopeFactory scopes, IConfiguration config, ILogger<FinanceStockCostingWorker> logger)
        {
            _scopes = scopes;
            _config = config;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                await Task.Delay(TimeSpan.FromMinutes(2), stoppingToken);   // let the API start first
                while (!stoppingToken.IsCancellationRequested)
                {
                    try { await RunAsync(stoppingToken); }
                    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
                    catch (Exception ex) { _logger.LogWarning("Finance stock costing: {Error}", ex.Message); }
                    await Task.Delay(Interval, stoppingToken);
                }
            }
            catch (OperationCanceledException) { /* the host is stopping */ }
        }

        private async Task RunAsync(CancellationToken stop)
        {
            var main = _config.GetConnectionString("MainConnection");
            if (string.IsNullOrEmpty(main)) return;
            var keys = new List<string>();
            await using (var conn = new SqlConnection(main))
            {
                await conn.OpenAsync(stop);
                await using (var cmd = new SqlCommand("SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = @k", conn))
                {
                    cmd.Parameters.AddWithValue("@k", Setting);
                    if ((await cmd.ExecuteScalarAsync(stop))?.ToString() != "1") return;
                }
                // only the tenants that have Finance
                await using var list = new SqlCommand(@"SELECT c.TenantKey FROM dbo.Companies c
WHERE c.IsActive = 1 AND c.TenantKey IS NOT NULL AND c.TenantKey <> ''
  AND EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s JOIN dbo.Modules m ON m.ModuleId = s.ModuleId
              WHERE s.CompanyId = c.CompanyId AND m.ModuleKey = 'ACCOUNTS' AND s.State <> N'Cancelled')", conn);
                await using var r = await list.ExecuteReaderAsync(stop);
                while (await r.ReadAsync(stop)) keys.Add(r.GetString(0));
            }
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
                    var done = await scope.ServiceProvider.GetRequiredService<IFinanceStockCostingService>().RunPending(project.CompanyId, null, TenantLimit, stop);
                    if (done > 0) _logger.LogInformation("Finance stock costing, tenant {Tenant}: {Count} items", key, done);
                }
                catch (SqlException ex) when (ex.Number is 2812 or 208) { /* script 102 has not run there yet */ }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    _logger.LogWarning("Finance stock costing, tenant {Tenant}: {Error}", key, ex.Message);
                }
            }
        }
    }
}
