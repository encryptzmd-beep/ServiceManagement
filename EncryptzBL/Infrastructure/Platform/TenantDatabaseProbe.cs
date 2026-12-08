using EncryptzBL.Common;
using EncryptzBL.Common.Tenant;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>
    /// Whether a tenant's database is on its server, asked of the server itself (MainDB 58): true = it
    /// is there, false = the server answered and it is not (or the tenant never had one), null = not
    /// known (the server could not be reached, the login was refused, or it is being built now).
    /// Only a sure false lets a tenant be removed without a backup.
    /// </summary>
    public interface ITenantDatabaseProbe
    {
        Task<bool?> ExistsAsync(int companyId, CancellationToken ct = default);
    }

    public sealed class TenantDatabaseProbe : BaseRepository, ITenantDatabaseProbe
    {
        private readonly ITenantSecretProtector _protector;
        private readonly ILogger<TenantDatabaseProbe> _logger;

        public TenantDatabaseProbe(MainDbHelper db, ITenantSecretProtector protector, ILogger<TenantDatabaseProbe> logger) : base(db)
        {
            _protector = protector;
            _logger = logger;
        }

        public async Task<bool?> ExistsAsync(int companyId, CancellationToken ct = default)
        {
            var dt = await GetDataTableByQueryAsync(
                "SELECT ProvisionStatus, ServerName, DatabaseName, DbUser, DbPasswordEnc, ExtraOptions FROM dbo.Companies WHERE CompanyId = @CompanyId",
                new[] { SqlParameterHelper.Input("@CompanyId", companyId) });
            if (dt.Rows.Count == 0) return null;
            var r = dt.Rows[0];
            string S(string c) => r[c] is DBNull ? "" : r[c]?.ToString()?.Trim() ?? "";

            var answer = Decide(S("ProvisionStatus"), S("DatabaseName"), S("ServerName"), S("DbUser"));
            if (answer != Unknown) return answer == Missing ? false : null;

            string password;
            try { password = _protector.Unprotect(S("DbPasswordEnc")); }
            catch { return null; }
            if (string.IsNullOrEmpty(password)) return null;

            try
            {
                var cs = new SqlConnectionStringBuilder(TenantConnectionString.Build(S("ServerName"), "master", S("DbUser"), password, S("ExtraOptions")))
                         { InitialCatalog = "master", Pooling = false, ConnectTimeout = 8, ApplicationName = "Encryptz console" }.ConnectionString;
                await using var conn = new SqlConnection(cs);
                await conn.OpenAsync(ct);
                await using var cmd = new SqlCommand("SELECT CASE WHEN DB_ID(@Db) IS NULL THEN 0 ELSE 1 END;", conn) { CommandTimeout = 10 };
                cmd.Parameters.Add("@Db", System.Data.SqlDbType.NVarChar, 128).Value = S("DatabaseName");
                return Convert.ToInt32(await cmd.ExecuteScalarAsync(ct)) == 1;
            }
            catch (Exception ex) when (ex is SqlException or InvalidOperationException or ArgumentException)
            {
                _logger.LogInformation("Could not ask the server of company {CompanyId} whether its database is there: {Error}", companyId, ex.Message);
                return null;
            }
        }

        public const string Missing = "missing", Unknown = "ask", NotSure = "unknown";

        /// <summary>
        /// What can be said without asking the server: a tenant being built is not known; one that never
        /// got a database name (never built) has none; one without a server or login cannot be asked.
        /// </summary>
        public static string Decide(string provisionStatus, string databaseName, string serverName, string dbUser)
        {
            if (provisionStatus == "Provisioning") return NotSure;
            if (databaseName.Length == 0) return provisionStatus is "None" or "Failed" or "" ? Missing : NotSure;
            if (serverName.Length == 0 || dbUser.Length == 0) return NotSure;
            return Unknown;
        }
    }
}
