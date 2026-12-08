using System.Data;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Common.Provisioning
{
    /// <summary>A tenant the worker took to delete, with its database server's login (decrypted: never log it).</summary>
    public sealed record TenantDeleteClaim(int CompanyId, string CompanyCode, string DatabaseName, string? Step, string ServerName,
                                           string AdminUser, string AdminPassword, string ExtraOptions, string BackupFolder, bool HasBackup);

    public sealed record TenantBackupDone(string ServerName, string DatabaseName, string FilePath, long? SizeBytes, DateTime StartedAt, bool Verified);

    public sealed record ExpiredBackup(int TenantBackupId, string FilePath);

    /// <summary>The main-database side of a delete (MainDB 50).</summary>
    public interface ITenantDeleteStore
    {
        Task<TenantDeleteClaim?> ClaimAsync(Guid workerId);
        /// <summary>False: the tenant is no longer this worker's (called off, or taken over).</summary>
        Task<bool> StepAsync(int companyId, Guid workerId, string step);
        /// <summary>0: the tenant is no longer this worker's.</summary>
        Task<int> RecordBackupAsync(int companyId, Guid workerId, TenantBackupDone backup);
        Task FinishAsync(int companyId, Guid workerId, string? error);
        Task<IReadOnlyList<ExpiredBackup>> ExpiredBackupsAsync();
        Task BackupRemovedAsync(int tenantBackupId, bool removed, string? note);
    }

    /// <summary>What is done on the tenant's database server: from its master database, with the server's login.</summary>
    public interface ITenantBackupServer
    {
        Task<bool> DatabaseExistsAsync(TenantDeleteClaim c, CancellationToken ct);
        /// <summary>BACKUP DATABASE … WITH CHECKSUM to the file. Answers its size when the server tells it.</summary>
        Task<long?> BackupAsync(TenantDeleteClaim c, string path, CancellationToken ct);
        /// <summary>RESTORE VERIFYONLY … WITH CHECKSUM: throws when the backup cannot be read back.</summary>
        Task VerifyAsync(TenantDeleteClaim c, string path, CancellationToken ct);
        Task DropAsync(TenantDeleteClaim c, CancellationToken ct);
    }

    /// <summary>The backup files as the API server sees them (a folder on the same machine, or a share).</summary>
    public interface IBackupFiles
    {
        bool Exists(string path);
        void Delete(string path);
    }

    public sealed class BackupFiles : IBackupFiles
    {
        public bool Exists(string path) => File.Exists(path);
        public void Delete(string path) => File.Delete(path);
    }

    /// <summary>
    /// Deletes one tenant at a time (SaaS plan, Phase 6): backup WITH CHECKSUM, RESTORE VERIFYONLY,
    /// record the backup, drop the database, Deleted. Any failure stops it: the tenant is DeleteFailed
    /// with the error and its database stays. Only a database the platform built (EZ_TEN_…) is touched.
    /// A database that is no longer there is taken as dropped only when this delete has a verified
    /// backup of it. Never throws.
    /// </summary>
    public sealed class TenantDeleteRunner
    {
        private readonly ITenantDeleteStore _store;
        private readonly ITenantBackupServer _server;
        private readonly IBackupFiles _files;
        private readonly ILogger<TenantDeleteRunner> _logger;
        private readonly Func<DateTime> _indiaNow;

        public TenantDeleteRunner(ITenantDeleteStore store, ITenantBackupServer server, IBackupFiles files, ILogger<TenantDeleteRunner> logger)
            : this(store, server, files, logger, () => DateTime.UtcNow.AddMinutes(330)) { }

        public TenantDeleteRunner(ITenantDeleteStore store, ITenantBackupServer server, IBackupFiles files, ILogger<TenantDeleteRunner> logger, Func<DateTime> indiaNow)
        {
            _store = store;
            _server = server;
            _files = files;
            _logger = logger;
            _indiaNow = indiaNow;
        }

        /// <summary>Deletes one tenant. False when there was none to delete.</summary>
        public async Task<bool> RunOnceAsync(Guid workerId, CancellationToken ct)
        {
            var c = await _store.ClaimAsync(workerId);
            if (c == null) return false;

            if (!TenantDatabaseName.IsGenerated(c.DatabaseName))
            {
                await SafeFinish(c, workerId, "Its database was not built by the platform. Nothing was deleted: delete it by hand on its server.");
                return true;
            }
            if (TenantDeleteRules.FolderProblem(c.BackupFolder) is { } folder)
            {
                await SafeFinish(c, workerId, folder + " Nothing was deleted.");
                return true;
            }

            try
            {
                if (!await _server.DatabaseExistsAsync(c, ct))
                {
                    await SafeFinish(c, workerId, c.HasBackup ? null
                        : $"The database {c.DatabaseName} is not on {c.ServerName} and this delete has no backup of it. Nothing was deleted; check the server by hand.");
                    return true;
                }

                if (!await _store.StepAsync(c.CompanyId, workerId, "Backup")) return true;
                var started = _indiaNow();
                var path = TenantDeleteRules.BackupPath(c.BackupFolder, TenantDeleteRules.BackupFileName(c.DatabaseName, started));
                var size = await _server.BackupAsync(c, path, ct);

                if (!await _store.StepAsync(c.CompanyId, workerId, "Verify")) return true;
                await _server.VerifyAsync(c, path, ct);

                var backupId = await _store.RecordBackupAsync(c.CompanyId, workerId, new TenantBackupDone(c.ServerName, c.DatabaseName, path, size, started, true));
                if (backupId <= 0) return true;

                if (!await _store.StepAsync(c.CompanyId, workerId, "Drop")) return true;
                await _server.DropAsync(c, ct);

                await SafeFinish(c, workerId, null);
                _logger.LogInformation("Tenant delete: company {CompanyId} deleted, backup {BackupId}", c.CompanyId, backupId);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                // the host is stopping: another start takes the delete over after 15 minutes
            }
            catch (Exception ex)
            {
                await SafeFinish(c, workerId, Clean(ex.Message, c) + " The database was not dropped.");
            }
            return true;
        }

        /// <summary>Removes the backup files older than the retention days (when the API server can reach them).</summary>
        public async Task<int> RemoveExpiredBackupsAsync()
        {
            var removed = 0;
            foreach (var b in await _store.ExpiredBackupsAsync())
            {
                try
                {
                    if (!_files.Exists(b.FilePath))
                    {
                        await _store.BackupRemovedAsync(b.TenantBackupId, false, "Not reachable from the API server (or already gone). Remove it by hand on the database server.");
                        continue;
                    }
                    _files.Delete(b.FilePath);
                    await _store.BackupRemovedAsync(b.TenantBackupId, true, null);
                    removed++;
                }
                catch (Exception ex)
                {
                    _logger.LogWarning("Tenant backups: {BackupId} could not be removed ({ErrorType})", b.TenantBackupId, ex.GetType().Name);
                    try { await _store.BackupRemovedAsync(b.TenantBackupId, false, "Could not be removed: " + ex.Message); } catch { /* next time */ }
                }
            }
            return removed;
        }

        private async Task SafeFinish(TenantDeleteClaim c, Guid workerId, string? error)
        {
            try { await _store.FinishAsync(c.CompanyId, workerId, error); }
            catch (Exception ex)
            {
                _logger.LogWarning("Tenant delete: company {CompanyId} could not be closed ({ErrorType}); it is taken over later", c.CompanyId, ex.GetType().Name);
            }
        }

        private static string Clean(string text, TenantDeleteClaim c)
        {
            var result = text ?? "";
            if (!string.IsNullOrEmpty(c.AdminPassword)) result = result.Replace(c.AdminPassword, "***", StringComparison.Ordinal);
            return result.Length > 1500 ? result[..1500] : result;
        }
    }

    /// <summary>The SQL side of a delete, from the master database of the tenant's server (not pooled).</summary>
    public sealed class SqlTenantBackupServer : ITenantBackupServer
    {
        private static string Master(TenantDeleteClaim c) => SqlTenantDatabaseServer.Master(new ProvisionJob
        {
            CompanyId = c.CompanyId, ServerName = c.ServerName, AdminUser = c.AdminUser, AdminPassword = c.AdminPassword, ExtraOptions = c.ExtraOptions
        });

        public async Task<bool> DatabaseExistsAsync(TenantDeleteClaim c, CancellationToken ct)
        {
            await using var conn = new SqlConnection(Master(c));
            await conn.OpenAsync(ct);
            await using var cmd = new SqlCommand("SELECT DB_ID(@Name);", conn);
            cmd.Parameters.Add("@Name", SqlDbType.NVarChar, 128).Value = c.DatabaseName;
            return await cmd.ExecuteScalarAsync(ct) is not (null or DBNull);
        }

        public async Task<long?> BackupAsync(TenantDeleteClaim c, string path, CancellationToken ct)
        {
            await using var conn = new SqlConnection(Master(c));
            await conn.OpenAsync(ct);
            // the names go in as values: no text of the request becomes SQL
            await using (var cmd = new SqlCommand(
                "BACKUP DATABASE @Db TO DISK = @Path WITH CHECKSUM, COPY_ONLY, INIT, FORMAT, NAME = @Name;", conn)
                { CommandTimeout = TenantDeleteRules.BackupTimeoutSeconds })
            {
                cmd.Parameters.Add("@Db", SqlDbType.NVarChar, 128).Value = c.DatabaseName;
                cmd.Parameters.Add("@Path", SqlDbType.NVarChar, 600).Value = path;
                cmd.Parameters.Add("@Name", SqlDbType.NVarChar, 128).Value = "Encryptz tenant delete " + c.CompanyCode;
                await cmd.ExecuteNonQueryAsync(ct);
            }
            try
            {
                await using var size = new SqlCommand(
                    "SELECT TOP 1 backup_size FROM msdb.dbo.backupset WHERE database_name = @Db ORDER BY backup_set_id DESC;", conn);
                size.Parameters.Add("@Db", SqlDbType.NVarChar, 128).Value = c.DatabaseName;
                var value = await size.ExecuteScalarAsync(ct);
                return value is null or DBNull ? null : Convert.ToInt64(value);
            }
            catch (SqlException) { return null; }   // the login may not read msdb: the size is only for the list
        }

        public async Task VerifyAsync(TenantDeleteClaim c, string path, CancellationToken ct)
        {
            await using var conn = new SqlConnection(Master(c));
            await conn.OpenAsync(ct);
            await using var cmd = new SqlCommand("RESTORE VERIFYONLY FROM DISK = @Path WITH CHECKSUM;", conn)
            { CommandTimeout = TenantDeleteRules.BackupTimeoutSeconds };
            cmd.Parameters.Add("@Path", SqlDbType.NVarChar, 600).Value = path;
            await cmd.ExecuteNonQueryAsync(ct);
        }

        public async Task DropAsync(TenantDeleteClaim c, CancellationToken ct)
        {
            await using var conn = new SqlConnection(Master(c));
            await conn.OpenAsync(ct);
            await using var cmd = new SqlCommand(SqlTenantDatabaseServer.DropDatabaseSql(c.DatabaseName), conn) { CommandTimeout = 300 };
            await cmd.ExecuteNonQueryAsync(ct);
        }
    }

    public sealed class TenantDeleteStore : BaseRepository, ITenantDeleteStore
    {
        private readonly ITenantSecretProtector _protector;

        public TenantDeleteStore(MainDbHelper db, ITenantSecretProtector protector) : base(db) => _protector = protector;

        public async Task<TenantDeleteClaim?> ClaimAsync(Guid workerId)
        {
            var dt = await GetDataTableAsync("sp_TenantDelete_Claim", new[] { SqlParameterHelper.Input("@WorkerId", workerId) });
            if (dt.Rows.Count == 0) return null;
            var r = dt.Rows[0];
            string password;
            try { password = _protector.Unprotect(r["AdminPasswordEnc"]?.ToString() ?? ""); }
            catch { password = ""; }
            return new TenantDeleteClaim(Convert.ToInt32(r["CompanyId"]), r["CompanyCode"]?.ToString() ?? "", r["DatabaseName"]?.ToString() ?? "",
                r["DeleteStep"] == DBNull.Value ? null : r["DeleteStep"].ToString(), r["ServerName"]?.ToString() ?? "",
                r["AdminUser"]?.ToString() ?? "", password, r["ExtraOptions"]?.ToString() ?? "", r["BackupFolder"]?.ToString() ?? "",
                Convert.ToBoolean(r["HasBackup"]));
        }

        public async Task<bool> StepAsync(int companyId, Guid workerId, string step)
        {
            var dt = await GetDataTableAsync("sp_TenantDelete_Step", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@WorkerId", workerId),
                SqlParameterHelper.Input("@Step", step)
            });
            return dt.Rows.Count > 0 && Convert.ToBoolean(dt.Rows[0]["Go"]);
        }

        public async Task<int> RecordBackupAsync(int companyId, Guid workerId, TenantBackupDone b)
        {
            var dt = await GetDataTableAsync("sp_TenantBackup_Record", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@WorkerId", workerId),
                SqlParameterHelper.Input("@ServerName", b.ServerName),
                SqlParameterHelper.Input("@DatabaseName", b.DatabaseName),
                SqlParameterHelper.Input("@FilePath", b.FilePath),
                SqlParameterHelper.Input("@SizeBytes", b.SizeBytes),
                SqlParameterHelper.Input("@StartedAt", b.StartedAt),
                SqlParameterHelper.Input("@Verified", b.Verified)
            });
            return dt.Rows.Count > 0 ? Convert.ToInt32(dt.Rows[0]["TenantBackupId"]) : 0;
        }

        public Task FinishAsync(int companyId, Guid workerId, string? error)
            => GetDataTableAsync("sp_TenantDelete_Finish", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@WorkerId", workerId),
                SqlParameterHelper.Input("@Error", error)
            });

        public async Task<IReadOnlyList<ExpiredBackup>> ExpiredBackupsAsync()
        {
            var dt = await GetDataTableAsync("sp_TenantBackups_Expired");
            return dt.Rows.Cast<DataRow>().Select(r => new ExpiredBackup(Convert.ToInt32(r["TenantBackupId"]), r["FilePath"]?.ToString() ?? "")).ToList();
        }

        public Task BackupRemovedAsync(int tenantBackupId, bool removed, string? note)
            => ExecuteAsync("sp_TenantBackup_Removed", new[]
            {
                SqlParameterHelper.Input("@TenantBackupId", tenantBackupId),
                SqlParameterHelper.Input("@Removed", removed),
                SqlParameterHelper.Input("@Note", note)
            });
    }
}
