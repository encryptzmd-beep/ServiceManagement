using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>The errors page and the alerts of the platform console (health.view, MainDB 51).</summary>
    public interface IPlatformHealthService
    {
        Task<ApiResponse<ApiErrorSummary>> Summary(int days);
        Task<ApiResponse<List<ApiErrorRow>>> Errors(ApiErrorQuery query);
        Task<ApiResponse<List<PlatformAlertRow>>> Alerts(int platformUserId, bool openOnly);
        Task<ApiResponse<PlatformAlertCount>> Unread(int platformUserId);
        Task<ApiResponse<PlatformAlertCount>> MarkRead(int platformUserId, int? alertId);
        Task<ApiResponse<int>> Resolve(int alertId, ResolveAlertRequest? req, PlatformCaller caller);
    }

    public sealed class PlatformHealthService : BaseRepository, IPlatformHealthService
    {
        public PlatformHealthService(MainDbHelper db) : base(db) { }

        public async Task<ApiResponse<ApiErrorSummary>> Summary(int days)
        {
            days = days == 7 ? 7 : 1;
            var ds = await GetDataSetAsync("sp_ApiErrors_Summary", new[] { SqlParameterHelper.Input("@Days", days) });
            var s = new ApiErrorSummary { Days = days };
            if (ds.Tables.Count > 0) s.Totals = ds.Tables[0].ToList<ApiErrorTotals>().FirstOrDefault() ?? new();
            if (ds.Tables.Count > 1) s.Tenants = ds.Tables[1].ToList<ApiErrorByTenant>();
            if (ds.Tables.Count > 2) s.Endpoints = ds.Tables[2].ToList<ApiErrorByEndpoint>();
            if (ds.Tables.Count > 3) s.Buckets = ds.Tables[3].ToList<ApiErrorBucket>();
            return ApiResponse<ApiErrorSummary>.Ok(s);
        }

        public async Task<ApiResponse<List<ApiErrorRow>>> Errors(ApiErrorQuery q)
        {
            q ??= new();
            var kind = q.Kind is ApiErrorRules.Error or ApiErrorRules.Slow ? q.Kind : null;
            var search = (q.Search ?? "").Trim();
            if (search.Length > 100) search = search[..100];
            return ApiResponse<List<ApiErrorRow>>.Ok(await GetListAsync<ApiErrorRow>("sp_ApiErrors_List", new[]
            {
                SqlParameterHelper.Input("@Days", q.Days is 1 or 7 or 30 ? q.Days : 1),
                SqlParameterHelper.Input("@Kind", kind),
                SqlParameterHelper.Input("@CompanyId", q.CompanyId is > 0 ? q.CompanyId : null),
                SqlParameterHelper.Input("@Endpoint", string.IsNullOrWhiteSpace(q.Endpoint) ? null : q.Endpoint.Trim()),
                SqlParameterHelper.Input("@Search", search.Length == 0 ? null : search),
                SqlParameterHelper.Input("@BeforeId", q.BeforeId is > 0 ? q.BeforeId : null),
                SqlParameterHelper.Input("@Take", Math.Clamp(q.Take, 1, 200))
            }));
        }

        public async Task<ApiResponse<List<PlatformAlertRow>>> Alerts(int platformUserId, bool openOnly)
            => ApiResponse<List<PlatformAlertRow>>.Ok(await GetListAsync<PlatformAlertRow>("sp_PlatformAlerts_List", new[]
            {
                SqlParameterHelper.Input("@PlatformUserId", platformUserId),
                SqlParameterHelper.Input("@OpenOnly", openOnly)
            }));

        public async Task<ApiResponse<PlatformAlertCount>> Unread(int platformUserId)
        {
            var dt = await GetDataTableAsync("sp_PlatformAlerts_Unread", new[] { SqlParameterHelper.Input("@PlatformUserId", platformUserId) });
            return ApiResponse<PlatformAlertCount>.Ok(dt.ToList<PlatformAlertCount>().FirstOrDefault() ?? new());
        }

        public async Task<ApiResponse<PlatformAlertCount>> MarkRead(int platformUserId, int? alertId)
        {
            var dt = await GetDataTableAsync("sp_PlatformAlert_MarkRead", new[]
            {
                SqlParameterHelper.Input("@PlatformUserId", platformUserId),
                SqlParameterHelper.Input("@AlertId", alertId is > 0 ? alertId : null)
            });
            return ApiResponse<PlatformAlertCount>.Ok(dt.ToList<PlatformAlertCount>().FirstOrDefault() ?? new());
        }

        public async Task<ApiResponse<int>> Resolve(int alertId, ResolveAlertRequest? req, PlatformCaller caller)
        {
            var note = (req?.Note ?? "").Trim();
            if (note.Length > 400) return ApiResponse<int>.Fail("The note is up to 400 characters.");
            return TenantDeleteService.Result(await GetDataTableAsync("sp_PlatformAlert_Resolve", new[]
            {
                SqlParameterHelper.Input("@AlertId", alertId),
                SqlParameterHelper.Input("@Note", note.Length == 0 ? null : note),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }), "AlertId");
        }
    }

    /// <summary>A database server to check, with its login decrypted (never logged).</summary>
    public sealed record HealthServer(int DbServerId, string ServerName, string AdminUser, string AdminPassword, string ExtraOptions);

    /// <summary>What the background jobs of monitoring do in the main database.</summary>
    public interface IPlatformMonitorStore
    {
        Task WriteErrorsAsync(IReadOnlyList<ApiErrorEntry> rows);
        Task<int> PurgeErrorsAsync();
        /// <summary>Raises the alerts found in the main database; answers how many are new.</summary>
        Task<int> ScanAsync();
        Task<IReadOnlyList<HealthServer>> ServersAsync();
        Task RaiseAsync(string key, string kind, string severity, string title, string body, string link, int? companyId, bool once);
        Task ClearAsync(string key, string? note);
    }

    public sealed class PlatformMonitorStore : BaseRepository, IPlatformMonitorStore
    {
        private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
        private readonly ITenantSecretProtector _protector;

        public PlatformMonitorStore(MainDbHelper db, ITenantSecretProtector protector) : base(db) => _protector = protector;

        public Task WriteErrorsAsync(IReadOnlyList<ApiErrorEntry> rows)
            => rows.Count == 0 ? Task.CompletedTask
               : ExecuteAsync("sp_ApiErrorLog_Write", new[] { SqlParameterHelper.Input("@Rows", JsonSerializer.Serialize(rows, Json)) });

        public async Task<int> PurgeErrorsAsync()
        {
            var dt = await GetDataTableAsync("sp_ApiErrorLog_Purge");
            return dt.Rows.Count > 0 ? Convert.ToInt32(dt.Rows[0]["Removed"]) : 0;
        }

        public async Task<int> ScanAsync()
        {
            var dt = await GetDataTableAsync("sp_PlatformAlerts_Scan");
            return dt.Rows.Count > 0 ? Convert.ToInt32(dt.Rows[0]["Raised"]) : 0;
        }

        public async Task<IReadOnlyList<HealthServer>> ServersAsync()
        {
            var dt = await GetDataTableAsync("sp_PlatformHealth_Servers");
            var list = new List<HealthServer>();
            foreach (DataRow r in dt.Rows)
            {
                string password;
                try { password = _protector.Unprotect(r["AdminPasswordEnc"]?.ToString() ?? ""); }
                catch { password = ""; }
                list.Add(new HealthServer(Convert.ToInt32(r["DbServerId"]), r["ServerName"]?.ToString() ?? "", r["AdminUser"]?.ToString() ?? "",
                                          password, r["ExtraOptions"]?.ToString() ?? ""));
            }
            return list;
        }

        public Task RaiseAsync(string key, string kind, string severity, string title, string body, string link, int? companyId, bool once)
            => GetDataTableAsync("sp_PlatformAlert_Raise", new[]
            {
                SqlParameterHelper.Input("@AlertKey", key),
                SqlParameterHelper.Input("@Kind", kind),
                SqlParameterHelper.Input("@Severity", severity),
                SqlParameterHelper.Input("@Title", title.Length > 200 ? title[..200] : title),
                SqlParameterHelper.Input("@Body", body.Length > 1000 ? body[..1000] : body),
                SqlParameterHelper.Input("@Link", link),
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@Once", once)
            });

        public Task ClearAsync(string key, string? note)
            => GetDataTableAsync("sp_PlatformAlert_Clear", new[]
            {
                SqlParameterHelper.Input("@AlertKey", key),
                SqlParameterHelper.Input("@Note", note)
            });
    }

    /// <summary>Whether a database server answers (from its master database, its own login, not pooled).</summary>
    public interface IServerProbe
    {
        /// <summary>Null when it answers, else why not (without the connection string or password).</summary>
        Task<string?> ProblemAsync(HealthServer server, CancellationToken ct);
    }

    public sealed class SqlServerProbe : IServerProbe
    {
        public async Task<string?> ProblemAsync(HealthServer s, CancellationToken ct)
        {
            string cs;
            try
            {
                cs = new SqlConnectionStringBuilder(TenantConnectionString.Build(s.ServerName, "master", s.AdminUser, s.AdminPassword, s.ExtraOptions))
                     { InitialCatalog = "master", Pooling = false, ConnectTimeout = AlertRules.ServerTimeoutSeconds }.ConnectionString;
            }
            catch { return "The connection settings of the server are not valid."; }
            try
            {
                await using var conn = new SqlConnection(cs);
                await conn.OpenAsync(ct);
                await using var cmd = new SqlCommand("SELECT 1;", conn) { CommandTimeout = AlertRules.ServerTimeoutSeconds };
                await cmd.ExecuteScalarAsync(ct);
                return null;
            }
            catch (SqlException ex)
            {
                var text = ex.Message.Replace(s.AdminPassword.Length > 0 ? s.AdminPassword : "\u0000", "***", StringComparison.Ordinal);
                return ApiErrorRules.CleanMessage($"SQL error {ex.Number}: {text}");
            }
            catch (Exception ex) when (ex is not OperationCanceledException) { return ex.GetType().Name; }
        }
    }

    /// <summary>One pass of monitoring: scan the main database, check the database servers.</summary>
    public sealed class PlatformMonitor
    {
        private readonly IPlatformMonitorStore _store;
        private readonly IServerProbe _probe;

        public PlatformMonitor(IPlatformMonitorStore store, IServerProbe probe)
        {
            _store = store;
            _probe = probe;
        }

        /// <summary>Answers the alerts raised by the scan and the servers that did not answer.</summary>
        public async Task<(int Raised, int ServersDown)> RunOnceAsync(CancellationToken ct)
        {
            var raised = await _store.ScanAsync();
            var down = 0;
            foreach (var s in await _store.ServersAsync())
            {
                var key = AlertRules.ServerKey(s.DbServerId);
                var problem = await _probe.ProblemAsync(s, ct);
                if (problem == null)
                {
                    await _store.ClearAsync(key, "The server answers again.");
                    continue;
                }
                down++;
                await _store.RaiseAsync(key, "ServerDown", "Critical", $"Database server {s.ServerName} cannot be reached",
                                        problem + " New companies cannot be built and its companies cannot work.", "/platform/admin?servers", null, once: false);
            }
            return (raised, down);
        }
    }
}
