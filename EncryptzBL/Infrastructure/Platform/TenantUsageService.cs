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
    /// <summary>The tenant health page of the platform console (tenants.view, MainDB 52).</summary>
    public interface ITenantHealthService
    {
        Task<ApiResponse<List<TenantHealthRow>>> List(TenantHealthQuery query);
        Task<ApiResponse<TenantUsageDetail>> Get(int companyId);
    }

    public sealed class TenantHealthService : BaseRepository, ITenantHealthService
    {
        public TenantHealthService(MainDbHelper db) : base(db) { }

        public async Task<ApiResponse<List<TenantHealthRow>>> List(TenantHealthQuery q)
        {
            q ??= new();
            var search = (q.Search ?? "").Trim();
            if (search.Length > 100) search = search[..100];
            return ApiResponse<List<TenantHealthRow>>.Ok(await GetListAsync<TenantHealthRow>("sp_TenantHealth_List", new[]
            {
                SqlParameterHelper.Input("@Filter", string.Equals(q.Filter, "AtRisk", StringComparison.OrdinalIgnoreCase) ? "AtRisk" : "All"),
                SqlParameterHelper.Input("@Search", search.Length == 0 ? null : search),
                SqlParameterHelper.Input("@PartnerId", q.PartnerId is > 0 ? q.PartnerId : null)
            }));
        }

        public async Task<ApiResponse<TenantUsageDetail>> Get(int companyId)
        {
            var ds = await GetDataSetAsync("sp_TenantHealth_Get", new[] { SqlParameterHelper.Input("@CompanyId", companyId) });
            var head = ds.Tables.Count > 0 ? ds.Tables[0].ToList<TenantUsageDetail>().FirstOrDefault() : null;
            if (head == null) return ApiResponse<TenantUsageDetail>.Fail("The company was not found.");
            if (ds.Tables.Count > 1) head.Days = ds.Tables[1].ToList<TenantUsageDay>();
            if (ds.Tables.Count > 2) head.Users = ds.Tables[2].ToList<TenantUsageUser>();
            return ApiResponse<TenantUsageDetail>.Ok(head);
        }
    }

    /// <summary>A company whose day is still to collect, with its database (empty when it has none).</summary>
    public sealed record UsageTarget(int CompanyId, string CompanyCode, string? ConnectionString);

    /// <summary>What the company database says about one day.</summary>
    public sealed record CompanyDayCounts(int NewComplaints, int NewSalesOrders, int NewLeads, decimal DbSizeMb);

    /// <summary>What the usage jobs do in the main database.</summary>
    public interface ITenantUsageStore
    {
        Task RecordAsync(IReadOnlyList<CompanyActivityRow> rows);
        Task<IReadOnlyList<UsageTarget>> PendingAsync(DateOnly day);
        Task SaveAsync(int companyId, DateOnly day, CompanyDayCounts? counts, string? error);
        Task<int> PurgeAsync();
    }

    public sealed class TenantUsageStore : BaseRepository, ITenantUsageStore
    {
        private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
        private readonly ITenantSecretProtector _protector;

        public TenantUsageStore(MainDbHelper db, ITenantSecretProtector protector) : base(db) => _protector = protector;

        public Task RecordAsync(IReadOnlyList<CompanyActivityRow> rows)
            => rows.Count == 0 ? Task.CompletedTask
               : ExecuteAsync("sp_CompanyActivity_Record", new[] { SqlParameterHelper.Input("@Rows", JsonSerializer.Serialize(rows, Json)) });

        public async Task<IReadOnlyList<UsageTarget>> PendingAsync(DateOnly day)
        {
            var dt = await GetDataTableAsync("sp_TenantUsage_Pending", new[] { SqlParameterHelper.Input("@Day", day.ToDateTime(TimeOnly.MinValue)) });
            var list = new List<UsageTarget>();
            foreach (DataRow r in dt.Rows)
            {
                var database = r["DatabaseName"]?.ToString() ?? "";
                string? cs = null;
                if (database.Length > 0)
                {
                    try
                    {
                        var password = _protector.Unprotect(r["DbPasswordEnc"]?.ToString() ?? "");
                        cs = TenantConnectionString.Build(r["ServerName"]?.ToString(), database, r["DbUser"]?.ToString(), password, r["ExtraOptions"]?.ToString());
                    }
                    catch { cs = ""; }                                  // the reader reports it as not readable
                }
                list.Add(new UsageTarget(Convert.ToInt32(r["CompanyId"]), r["CompanyCode"]?.ToString() ?? "", cs));
            }
            return list;
        }

        public Task SaveAsync(int companyId, DateOnly day, CompanyDayCounts? counts, string? error)
            => ExecuteAsync("sp_TenantUsage_Save", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@Day", day.ToDateTime(TimeOnly.MinValue)),
                SqlParameterHelper.Input("@NewComplaints", counts?.NewComplaints),
                SqlParameterHelper.Input("@NewSalesOrders", counts?.NewSalesOrders),
                SqlParameterHelper.Input("@NewLeads", counts?.NewLeads),
                SqlParameterHelper.Input("@DbSizeMb", counts?.DbSizeMb),
                SqlParameterHelper.Input("@Error", error is { Length: > 400 } ? error[..400] : error)
            });

        public async Task<int> PurgeAsync()
        {
            var dt = await GetDataTableAsync("sp_CompanyActivity_Purge");
            return dt.Rows.Count > 0 ? Convert.ToInt32(dt.Rows[0]["Removed"]) : 0;
        }
    }

    /// <summary>Reads one day of a company database: new records of that company and the database size.</summary>
    public interface ICompanyUsageReader
    {
        Task<CompanyDayCounts> ReadAsync(string connectionString, int companyId, DateOnly day, CancellationToken ct);
    }

    public sealed class SqlCompanyUsageReader : ICompanyUsageReader
    {
        // Complaints.CreatedAt is UTC; SalesOrders and crm.Leads keep India time. Only this company's rows,
        // and a table missing in an older database counts 0.
        internal const string Sql = @"
SET NOCOUNT ON;
DECLARE @To DATETIME2(0) = DATEADD(DAY, 1, @From);
DECLARE @Complaints INT = 0, @Orders INT = 0, @Leads INT = 0;
IF OBJECT_ID('dbo.Complaints') IS NOT NULL
    SELECT @Complaints = COUNT(*) FROM dbo.Complaints WITH (NOLOCK)
    WHERE CompanyId = @C AND CreatedAt >= DATEADD(MINUTE, -330, @From) AND CreatedAt < DATEADD(MINUTE, -330, @To);
IF OBJECT_ID('dbo.SalesOrders') IS NOT NULL
    SELECT @Orders = COUNT(*) FROM dbo.SalesOrders WITH (NOLOCK) WHERE CompanyId = @C AND CreatedAt >= @From AND CreatedAt < @To;
IF OBJECT_ID('crm.Leads') IS NOT NULL
    EXEC sys.sp_executesql N'SELECT @n = COUNT(*) FROM crm.Leads WITH (NOLOCK) WHERE CompanyId = @C AND CreatedAt >= @From AND CreatedAt < @To',
         N'@n INT OUTPUT, @C INT, @From DATETIME2(0), @To DATETIME2(0)', @n = @Leads OUTPUT, @C = @C, @From = @From, @To = @To;
SELECT @Complaints AS NewComplaints, @Orders AS NewSalesOrders, @Leads AS NewLeads,
       CAST(SUM(CAST(size AS BIGINT)) * 8 / 1024.0 AS DECIMAL(12,1)) AS DbSizeMb
FROM sys.database_files;";

        public async Task<CompanyDayCounts> ReadAsync(string connectionString, int companyId, DateOnly day, CancellationToken ct)
        {
            var cs = new SqlConnectionStringBuilder(connectionString) { Pooling = false, ConnectTimeout = 15, ApplicationName = "Encryptz usage" }.ConnectionString;
            await using var conn = new SqlConnection(cs);
            await conn.OpenAsync(ct);
            await using var cmd = new SqlCommand(Sql, conn) { CommandTimeout = UsageRules.ReadTimeoutSeconds };
            cmd.Parameters.Add("@C", SqlDbType.Int).Value = companyId;
            cmd.Parameters.Add("@From", SqlDbType.DateTime2).Value = day.ToDateTime(TimeOnly.MinValue);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            if (!await r.ReadAsync(ct)) return new CompanyDayCounts(0, 0, 0, 0);
            return new CompanyDayCounts(r.GetInt32(0), r.GetInt32(1), r.GetInt32(2), r.IsDBNull(3) ? 0 : r.GetDecimal(3));
        }
    }

    /// <summary>
    /// Collects one day for every company not collected yet: the counts from its database (a few
    /// databases at a time) and its users' activity. A database that cannot be read is saved with the
    /// reason and no counts, and is not tried again for that day.
    /// </summary>
    public sealed class TenantUsageCollector
    {
        private readonly ITenantUsageStore _store;
        private readonly ICompanyUsageReader _reader;

        public TenantUsageCollector(ITenantUsageStore store, ICompanyUsageReader reader)
        {
            _store = store;
            _reader = reader;
        }

        /// <summary>Answers the companies saved and how many of their databases could not be read.</summary>
        public async Task<(int Saved, int Failed)> RunDayAsync(DateOnly day, CancellationToken ct)
        {
            var targets = await _store.PendingAsync(day);
            int saved = 0, failed = 0;
            await Parallel.ForEachAsync(targets, new ParallelOptions { MaxDegreeOfParallelism = UsageRules.Parallel, CancellationToken = ct }, async (t, token) =>
            {
                CompanyDayCounts? counts = null;
                string? error = null;
                if (t.ConnectionString == null) { /* no database yet: activity only */ }
                else if (t.ConnectionString.Length == 0) error = "The database password could not be read.";
                else
                {
                    try { counts = await _reader.ReadAsync(t.ConnectionString, t.CompanyId, day, token); }
                    catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
                    catch (SqlException ex) { error = ApiErrorRules.CleanMessage($"SQL error {ex.Number}: {ex.Message}"); }
                    catch (Exception ex) { error = ex.GetType().Name; }
                }
                await _store.SaveAsync(t.CompanyId, day, counts, error);
                Interlocked.Increment(ref saved);
                if (error != null) Interlocked.Increment(ref failed);
            });
            return (saved, failed);
        }
    }
}
