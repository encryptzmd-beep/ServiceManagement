using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>Scheduled backups and restore in the platform console (MainDB 53).</summary>
    public interface ITenantBackupService
    {
        Task<ApiResponse<BackupSchedule>> Schedule();
        Task<ApiResponse<int>> SaveSchedule(SaveBackupScheduleRequest req, PlatformCaller caller);
        Task<ApiResponse<CompanyBackups>> ForCompany(int companyId);
        Task<ApiResponse<int>> BackUpNow(int companyId, PlatformCaller caller);
        Task<ApiResponse<int>> Restore(int companyId, RestoreRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> Swap(int restoreId, SwapRestoreRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> Discard(int restoreId, PlatformCaller caller);
    }

    public sealed class TenantBackupService : BaseRepository, ITenantBackupService
    {
        private readonly IConnectionResolver _resolver;

        public TenantBackupService(MainDbHelper db, IConnectionResolver resolver) : base(db) => _resolver = resolver;

        public async Task<ApiResponse<BackupSchedule>> Schedule()
        {
            var ds = await GetDataSetAsync("sp_TenantBackups_Schedule");
            var s = ds.Tables.Count > 0 ? ds.Tables[0].ToList<BackupSchedule>().FirstOrDefault() ?? new() : new();
            if (ds.Tables.Count > 1) s.Missing = ds.Tables[1].ToList<BackupMissingRow>();
            if (ds.Tables.Count > 2) s.DriveFailed = ds.Tables[2].ToList<BackupDriveFailedRow>();
            return ApiResponse<BackupSchedule>.Ok(s);
        }

        public async Task<ApiResponse<int>> SaveSchedule(SaveBackupScheduleRequest req, PlatformCaller caller)
        {
            req ??= new();
            if (BackupRules.ScheduleProblem(req.Hour, req.KeepDaily, req.KeepWeekly, req.KeepMonthly, req.CopyFolder) is { } problem)
                return ApiResponse<int>.Fail(problem);
            return TenantDeleteService.Result(await GetDataTableAsync("sp_TenantBackups_SaveSchedule", new[]
            {
                SqlParameterHelper.Input("@IsOn", req.IsOn),
                SqlParameterHelper.Input("@Hour", req.Hour),
                SqlParameterHelper.Input("@CopyFolder", (req.CopyFolder ?? "").Trim()),
                SqlParameterHelper.Input("@KeepDaily", req.KeepDaily),
                SqlParameterHelper.Input("@KeepWeekly", req.KeepWeekly),
                SqlParameterHelper.Input("@KeepMonthly", req.KeepMonthly),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));
        }

        public async Task<ApiResponse<CompanyBackups>> ForCompany(int companyId)
        {
            var ds = await GetDataSetAsync("sp_TenantBackups_ForCompany", new[] { SqlParameterHelper.Input("@CompanyId", companyId) });
            var head = ds.Tables.Count > 0 ? ds.Tables[0].ToList<CompanyBackupHead>().FirstOrDefault() : null;
            if (head == null) return ApiResponse<CompanyBackups>.Fail("The tenant was not found.");
            return ApiResponse<CompanyBackups>.Ok(new CompanyBackups
            {
                Company = head,
                Backups = ds.Tables.Count > 1 ? ds.Tables[1].ToList<CompanyBackupRow>() : new(),
                Restores = ds.Tables.Count > 2 ? ds.Tables[2].ToList<TenantRestoreRow>() : new()
            });
        }

        public async Task<ApiResponse<int>> BackUpNow(int companyId, PlatformCaller caller)
            => TenantDeleteService.Result(await GetDataTableAsync("sp_TenantBackup_RequestNow", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));

        public async Task<ApiResponse<int>> Restore(int companyId, RestoreRequest req, PlatformCaller caller)
        {
            if (req == null || req.TenantBackupId <= 0) return ApiResponse<int>.Fail("Choose the backup to restore.");
            return TenantDeleteService.Result(await GetDataTableAsync("sp_TenantRestore_Request", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@TenantBackupId", req.TenantBackupId),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }), "RestoreId");
        }

        public async Task<ApiResponse<int>> Swap(int restoreId, SwapRestoreRequest req, PlatformCaller caller)
        {
            if (string.IsNullOrWhiteSpace(req?.ConfirmCode)) return ApiResponse<int>.Fail("Type the tenant code to confirm.");
            var dt = await GetDataTableAsync("sp_TenantRestore_Swap", new[]
            {
                SqlParameterHelper.Input("@RestoreId", restoreId),
                SqlParameterHelper.Input("@ConfirmCode", req.ConfirmCode.Trim()),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            var result = TenantDeleteService.Result(dt);
            // the next request of the company is routed to the restored database (this API process;
            // another one keeps its cached route until it restarts)
            if (result.Success && dt.Rows.Count > 0 && dt.Rows[0]["TenantKey"] is string key && key.Length > 0) _resolver.Evict(key);
            return result;
        }

        public async Task<ApiResponse<int>> Discard(int restoreId, PlatformCaller caller)
            => TenantDeleteService.Result(await GetDataTableAsync("sp_TenantRestore_Discard", new[]
            {
                SqlParameterHelper.Input("@RestoreId", restoreId),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));
    }

    // ── the worker side ────────────────────────────────────────────────

    /// <summary>A company database to back up, with the login to its server (decrypted: never log it).</summary>
    public sealed record BackupClaim(int CompanyId, string CompanyCode, string DatabaseName, string Reason, string ServerName,
                                     string LoginName, string Password, string ExtraOptions, string BackupFolder, string CopyFolder);

    /// <summary>A restore to run (Running) or a restored database to drop (Discarding).</summary>
    public sealed record RestoreClaim(int RestoreId, int CompanyId, string CompanyCode, string Status, string NewDatabaseName,
                                      string LiveDatabaseName, string FilePath, string ServerName, string LoginName, string Password, string ExtraOptions);

    public sealed record PastTierBackup(int TenantBackupId, string FilePath, string? CopyPath);

    public interface IScheduledBackupStore
    {
        Task<BackupClaim?> ClaimBackupAsync(Guid workerId);
        Task<(int Id, string? Tier)> SaveBackupAsync(BackupClaim c, Guid workerId, string path, long? size, DateTime startedAt, bool verified, string? error);
        Task CopiedAsync(int tenantBackupId, string? copyPath, string? error);
        Task<IReadOnlyList<PastTierBackup>> PastTierAsync();
        Task RemovedAsync(int tenantBackupId, bool removed, string? note);
        Task<IReadOnlyList<BackupMissingRow>> MissingAsync();
        Task<RestoreClaim?> ClaimRestoreAsync(Guid workerId);
        Task FinishRestoreAsync(int restoreId, Guid workerId, string? error);
    }

    public sealed class ScheduledBackupStore : BaseRepository, IScheduledBackupStore
    {
        private readonly ITenantSecretProtector _protector;

        public ScheduledBackupStore(MainDbHelper db, ITenantSecretProtector protector) : base(db) => _protector = protector;

        private string Password(object? enc)
        {
            try { return _protector.Unprotect(enc?.ToString() ?? ""); }
            catch { return ""; }
        }

        private static string S(DataRow r, string column) => r[column] == DBNull.Value ? "" : r[column]?.ToString() ?? "";

        public async Task<BackupClaim?> ClaimBackupAsync(Guid workerId)
        {
            var dt = await GetDataTableAsync("sp_TenantBackup_Claim", new[] { SqlParameterHelper.Input("@WorkerId", workerId) });
            if (dt.Rows.Count == 0) return null;
            var r = dt.Rows[0];
            return new BackupClaim(Convert.ToInt32(r["CompanyId"]), S(r, "CompanyCode"), S(r, "DatabaseName"), S(r, "Reason"), S(r, "ServerName"),
                                   S(r, "LoginName"), Password(r["PasswordEnc"]), S(r, "ExtraOptions"), S(r, "BackupFolder"), S(r, "CopyFolder"));
        }

        public async Task<(int Id, string? Tier)> SaveBackupAsync(BackupClaim c, Guid workerId, string path, long? size, DateTime startedAt, bool verified, string? error)
        {
            var dt = await GetDataTableAsync("sp_TenantBackup_Save", new[]
            {
                SqlParameterHelper.Input("@CompanyId", c.CompanyId),
                SqlParameterHelper.Input("@WorkerId", workerId),
                SqlParameterHelper.Input("@Reason", c.Reason),
                SqlParameterHelper.Input("@ServerName", c.ServerName),
                SqlParameterHelper.Input("@DatabaseName", c.DatabaseName),
                SqlParameterHelper.Input("@FilePath", path),
                SqlParameterHelper.Input("@SizeBytes", size),
                SqlParameterHelper.Input("@StartedAt", startedAt),
                SqlParameterHelper.Input("@Verified", verified),
                SqlParameterHelper.Input("@Error", error)
            });
            if (dt.Rows.Count == 0) return (0, null);
            return (Convert.ToInt32(dt.Rows[0]["TenantBackupId"]), dt.Rows[0]["Tier"] == DBNull.Value ? null : dt.Rows[0]["Tier"].ToString());
        }

        public Task CopiedAsync(int tenantBackupId, string? copyPath, string? error)
            => ExecuteAsync("sp_TenantBackup_Copied", new[]
            {
                SqlParameterHelper.Input("@TenantBackupId", tenantBackupId),
                SqlParameterHelper.Input("@CopyPath", copyPath),
                SqlParameterHelper.Input("@Error", error)
            });

        public async Task<IReadOnlyList<PastTierBackup>> PastTierAsync()
        {
            var dt = await GetDataTableAsync("sp_TenantBackups_PastTier");
            return dt.Rows.Cast<DataRow>()
                     .Select(r => new PastTierBackup(Convert.ToInt32(r["TenantBackupId"]), S(r, "FilePath"), r["CopyPath"] == DBNull.Value ? null : S(r, "CopyPath")))
                     .ToList();
        }

        public Task RemovedAsync(int tenantBackupId, bool removed, string? note)
            => ExecuteAsync("sp_TenantBackup_Removed", new[]
            {
                SqlParameterHelper.Input("@TenantBackupId", tenantBackupId),
                SqlParameterHelper.Input("@Removed", removed),
                SqlParameterHelper.Input("@Note", note)
            });

        public async Task<IReadOnlyList<BackupMissingRow>> MissingAsync()
            => await GetListAsync<BackupMissingRow>("sp_TenantBackups_Missing");

        public async Task<RestoreClaim?> ClaimRestoreAsync(Guid workerId)
        {
            var dt = await GetDataTableAsync("sp_TenantRestore_Claim", new[] { SqlParameterHelper.Input("@WorkerId", workerId) });
            if (dt.Rows.Count == 0) return null;
            var r = dt.Rows[0];
            return new RestoreClaim(Convert.ToInt32(r["RestoreId"]), Convert.ToInt32(r["CompanyId"]), S(r, "CompanyCode"), S(r, "Status"),
                                    S(r, "NewDatabaseName"), S(r, "LiveDatabaseName"), S(r, "FilePath"), S(r, "ServerName"),
                                    S(r, "LoginName"), Password(r["PasswordEnc"]), S(r, "ExtraOptions"));
        }

        public Task FinishRestoreAsync(int restoreId, Guid workerId, string? error)
            => ExecuteAsync("sp_TenantRestore_Finish", new[]
            {
                SqlParameterHelper.Input("@RestoreId", restoreId),
                SqlParameterHelper.Input("@WorkerId", workerId),
                SqlParameterHelper.Input("@Error", error)
            });
    }

    /// <summary>The SQL side: backup, verify, restore into a new database, drop a restored one (from master, not pooled).</summary>
    public interface IBackupSqlServer
    {
        Task<long?> BackupAsync(string server, string login, string password, string extra, string database, string path, string label, CancellationToken ct);
        Task VerifyAsync(string server, string login, string password, string extra, string path, CancellationToken ct);
        Task RestoreAsync(string server, string login, string password, string extra, string path, string newDatabase, CancellationToken ct);
        Task DropRestoredAsync(string server, string login, string password, string extra, string database, CancellationToken ct);
    }

    public sealed class SqlBackupServer : IBackupSqlServer
    {
        private static string Master(string server, string login, string password, string extra)
        {
            try
            {
                return new SqlConnectionStringBuilder(TenantConnectionString.Build(server, "master", login, password, extra))
                       { InitialCatalog = "master", Pooling = false, ConnectTimeout = 15, ApplicationName = "Encryptz backups" }.ConnectionString;
            }
            catch
            {
                throw new InvalidOperationException("The connection settings of the database server are not valid.");
            }
        }

        public async Task<long?> BackupAsync(string server, string login, string password, string extra, string database, string path, string label, CancellationToken ct)
        {
            await using var conn = new SqlConnection(Master(server, login, password, extra));
            await conn.OpenAsync(ct);
            // the names go in as values: no text becomes SQL
            await using (var cmd = new SqlCommand("BACKUP DATABASE @Db TO DISK = @Path WITH CHECKSUM, COPY_ONLY, INIT, FORMAT, NAME = @Name;", conn)
                         { CommandTimeout = TenantDeleteRules.BackupTimeoutSeconds })
            {
                cmd.Parameters.Add("@Db", SqlDbType.NVarChar, 128).Value = database;
                cmd.Parameters.Add("@Path", SqlDbType.NVarChar, 600).Value = path;
                cmd.Parameters.Add("@Name", SqlDbType.NVarChar, 128).Value = label.Length > 128 ? label[..128] : label;
                await cmd.ExecuteNonQueryAsync(ct);
            }
            try
            {
                await using var size = new SqlCommand("SELECT TOP 1 backup_size FROM msdb.dbo.backupset WHERE database_name = @Db ORDER BY backup_set_id DESC;", conn);
                size.Parameters.Add("@Db", SqlDbType.NVarChar, 128).Value = database;
                var value = await size.ExecuteScalarAsync(ct);
                return value is null or DBNull ? null : Convert.ToInt64(value);
            }
            catch (SqlException) { return null; }
        }

        public async Task VerifyAsync(string server, string login, string password, string extra, string path, CancellationToken ct)
        {
            await using var conn = new SqlConnection(Master(server, login, password, extra));
            await conn.OpenAsync(ct);
            await using var cmd = new SqlCommand("RESTORE VERIFYONLY FROM DISK = @Path WITH CHECKSUM;", conn) { CommandTimeout = TenantDeleteRules.BackupTimeoutSeconds };
            cmd.Parameters.Add("@Path", SqlDbType.NVarChar, 600).Value = path;
            await cmd.ExecuteNonQueryAsync(ct);
        }

        public async Task RestoreAsync(string server, string login, string password, string extra, string path, string newDatabase, CancellationToken ct)
        {
            if (!BackupRules.IsRestoreName(newDatabase)) throw new InvalidOperationException("Not a name a restore may create.");
            await using var conn = new SqlConnection(Master(server, login, password, extra));
            await conn.OpenAsync(ct);

            await using (var exists = new SqlCommand("SELECT DB_ID(@Db);", conn))
            {
                exists.Parameters.Add("@Db", SqlDbType.NVarChar, 128).Value = newDatabase;
                if (await exists.ExecuteScalarAsync(ct) is not (null or DBNull))
                    throw new InvalidOperationException($"A database {newDatabase} is already on the server. Discard this restore and ask again.");
            }

            string dataDir = "", logDir = "";
            await using (var dirs = new SqlCommand("SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS NVARCHAR(400)), CAST(SERVERPROPERTY('InstanceDefaultLogPath') AS NVARCHAR(400));", conn))
            await using (var r = await dirs.ExecuteReaderAsync(ct))
                if (await r.ReadAsync(ct)) { dataDir = r.IsDBNull(0) ? "" : r.GetString(0); logDir = r.IsDBNull(1) ? dataDir : r.GetString(1); }

            var files = new List<(string Logical, string Type, string Physical)>();
            await using (var list = new SqlCommand("RESTORE FILELISTONLY FROM DISK = @Path;", conn) { CommandTimeout = 600 })
            {
                list.Parameters.Add("@Path", SqlDbType.NVarChar, 600).Value = path;
                await using var r = await list.ExecuteReaderAsync(ct);
                while (await r.ReadAsync(ct))
                    files.Add((r["LogicalName"].ToString()!, r["Type"].ToString()!, r["PhysicalName"].ToString()!));
            }
            if (files.Count == 0) throw new InvalidOperationException("The backup lists no files.");

            // RESTORE takes every name as a variable: MOVE @L0 TO @P0, ...
            await using var cmd = new SqlCommand { Connection = conn, CommandTimeout = TenantDeleteRules.BackupTimeoutSeconds };
            var moves = new List<string>();
            for (var i = 0; i < files.Count; i++)
            {
                var (logical, type, physical) = files[i];
                var dir = type == "L" ? logDir : dataDir;
                if (string.IsNullOrEmpty(dir)) dir = Path.GetDirectoryName(physical.Replace('/', Path.DirectorySeparatorChar)) ?? "";
                var ext = Path.GetExtension(physical);
                var target = TenantDeleteRules.BackupPath(dir, $"{newDatabase}_{i}{(string.IsNullOrEmpty(ext) ? (type == "L" ? ".ldf" : ".mdf") : ext)}");
                cmd.Parameters.Add($"@L{i}", SqlDbType.NVarChar, 128).Value = logical;
                cmd.Parameters.Add($"@P{i}", SqlDbType.NVarChar, 600).Value = target;
                moves.Add($"MOVE @L{i} TO @P{i}");
            }
            cmd.Parameters.Add("@Db", SqlDbType.NVarChar, 128).Value = newDatabase;
            cmd.Parameters.Add("@Path", SqlDbType.NVarChar, 600).Value = path;
            cmd.CommandText = $"RESTORE DATABASE @Db FROM DISK = @Path WITH CHECKSUM, RECOVERY, {string.Join(", ", moves)};";
            await cmd.ExecuteNonQueryAsync(ct);
        }

        public async Task DropRestoredAsync(string server, string login, string password, string extra, string database, CancellationToken ct)
        {
            if (!BackupRules.IsRestoreName(database)) throw new InvalidOperationException("Only a database a restore made is dropped here.");
            await using var conn = new SqlConnection(Master(server, login, password, extra));
            await conn.OpenAsync(ct);
            await using var cmd = new SqlCommand(
                "IF DB_ID(@Db) IS NOT NULL BEGIN DECLARE @q NVARCHAR(300) = QUOTENAME(@Db); " +
                "EXEC (N'ALTER DATABASE ' + @q + N' SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ' + @q + N';'); END", conn) { CommandTimeout = 300 };
            cmd.Parameters.Add("@Db", SqlDbType.NVarChar, 128).Value = database;
            await cmd.ExecuteNonQueryAsync(ct);
        }
    }

    /// <summary>Copies a backup off the database server (from the API server: both folders must be reachable from it).</summary>
    public interface IBackupCopier
    {
        Task CopyAsync(string from, string to, CancellationToken ct);
    }

    public sealed class FileBackupCopier : IBackupCopier
    {
        public async Task CopyAsync(string from, string to, CancellationToken ct)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(to)!);
            var temp = to + ".part";
            await using (var src = new FileStream(from, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 20, useAsync: true))
            await using (var dst = new FileStream(temp, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 20, useAsync: true))
                await src.CopyToAsync(dst, ct);
            if (new FileInfo(temp).Length != new FileInfo(from).Length) throw new IOException("The copy is not the size of the backup.");
            File.Move(temp, to, overwrite: true);
        }
    }

    /// <summary>
    /// One step of scheduled backups at a time: back up a company database (WITH CHECKSUM, then RESTORE
    /// VERIFYONLY), copy it off the server, remove backups past their tier, raise an alert for databases
    /// without a good backup in 26 hours, and run or drop a restore. Never throws for one company.
    /// </summary>
    public sealed class ScheduledBackupRunner
    {
        private readonly IScheduledBackupStore _store;
        private readonly IBackupSqlServer _sql;
        private readonly IBackupCopier _copier;
        private readonly IBackupFiles _files;
        private readonly IPlatformMonitorStore _alerts;
        private readonly ILogger<ScheduledBackupRunner> _logger;
        private readonly Func<DateTime> _indiaNow;

        public ScheduledBackupRunner(IScheduledBackupStore store, IBackupSqlServer sql, IBackupCopier copier, IBackupFiles files,
                                     IPlatformMonitorStore alerts, ILogger<ScheduledBackupRunner> logger)
            : this(store, sql, copier, files, alerts, logger, () => DateTime.UtcNow.AddMinutes(330)) { }

        public ScheduledBackupRunner(IScheduledBackupStore store, IBackupSqlServer sql, IBackupCopier copier, IBackupFiles files,
                                     IPlatformMonitorStore alerts, ILogger<ScheduledBackupRunner> logger, Func<DateTime> indiaNow)
        {
            _store = store;
            _sql = sql;
            _copier = copier;
            _files = files;
            _alerts = alerts;
            _logger = logger;
            _indiaNow = indiaNow;
        }

        /// <summary>Backs up one company database. False when there was none to do.</summary>
        public async Task<bool> BackupOnceAsync(Guid workerId, CancellationToken ct)
        {
            var c = await _store.ClaimBackupAsync(workerId);
            if (c == null) return false;

            var started = _indiaNow();
            var path = "";
            string? error = TenantDeleteRules.FolderProblem(c.BackupFolder);
            long? size = null;
            if (error == null)
            {
                path = TenantDeleteRules.BackupPath(c.BackupFolder, TenantDeleteRules.BackupFileName(c.DatabaseName, started));
                try
                {
                    size = await _sql.BackupAsync(c.ServerName, c.LoginName, c.Password, c.ExtraOptions, c.DatabaseName, path, $"Encryptz {c.Reason.ToLowerInvariant()} {c.CompanyCode}", ct);
                    await _sql.VerifyAsync(c.ServerName, c.LoginName, c.Password, c.ExtraOptions, path, ct);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch (Exception ex) { error = Clean(ex.Message, c.Password); }
            }

            var (id, tier) = await _store.SaveBackupAsync(c, workerId, path.Length > 0 ? path : "(no folder)", size, started, error == null, error);
            if (error != null)
            {
                _logger.LogWarning("Backup of company {CompanyId} failed", c.CompanyId);
                return true;
            }
            _logger.LogInformation("Backup of company {CompanyId}: {Tier} {Id}", c.CompanyId, tier ?? c.Reason, id);

            if (id > 0 && c.CopyFolder.Trim().Length > 0)
            {
                var to = BackupRules.CopyPath(c.CopyFolder.Trim(), c.CompanyCode, path);
                try
                {
                    await _copier.CopyAsync(path, to, ct);
                    await _store.CopiedAsync(id, to, null);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch (Exception ex) { await _store.CopiedAsync(id, null, ApiErrorRules.CleanMessage(ex.GetType().Name + ": " + ex.Message)); }
            }
            return true;
        }

        /// <summary>Removes the files of scheduled backups past their tier (and their copies).</summary>
        public async Task<int> RemovePastTierAsync()
        {
            var removed = 0;
            foreach (var b in await _store.PastTierAsync())
            {
                try
                {
                    var any = false;
                    foreach (var file in new[] { b.FilePath, b.CopyPath })
                    {
                        if (string.IsNullOrEmpty(file) || !_files.Exists(file)) continue;
                        _files.Delete(file);
                        any = true;
                    }
                    await _store.RemovedAsync(b.TenantBackupId, true, any ? null : "The file was not reachable from the API server (or already gone).");
                    removed++;
                }
                catch (Exception ex)
                {
                    _logger.LogWarning("Backup {BackupId} could not be removed ({ErrorType})", b.TenantBackupId, ex.GetType().Name);
                    try { await _store.RemovedAsync(b.TenantBackupId, false, "Could not be removed: " + ApiErrorRules.CleanMessage(ex.Message)); } catch { /* next time */ }
                }
            }
            return removed;
        }

        /// <summary>One lasting alert while some company database has no good backup in 26 hours; cleared when all have.</summary>
        public async Task<int> CheckMissingAsync()
        {
            var missing = await _store.MissingAsync();
            if (missing.Count == 0)
            {
                await _alerts.ClearAsync(BackupRules.MissingKey, "Every tenant database has a good backup again.");
                return 0;
            }
            var names = string.Join(", ", missing.Take(10).Select(m => m.CompanyName)) + (missing.Count > 10 ? $" and {missing.Count - 10} more" : "");
            var reason = missing.Select(m => m.LastError).FirstOrDefault(e => !string.IsNullOrEmpty(e));
            await _alerts.RaiseAsync(BackupRules.MissingKey, "BackupFailed", "Critical",
                missing.Count == 1 ? "1 tenant database has no good backup in 26 hours" : $"{missing.Count} tenant databases have no good backup in 26 hours",
                names + "." + (reason != null ? " Last error: " + reason : ""), "/platform/maintenance", null, once: false);
            return missing.Count;
        }

        /// <summary>Runs one restore, or drops one discarded restored database. False when there was none.</summary>
        public async Task<bool> RestoreOnceAsync(Guid workerId, CancellationToken ct)
        {
            var r = await _store.ClaimRestoreAsync(workerId);
            if (r == null) return false;
            string? error = null;
            try
            {
                if (r.Status == "Discarding")
                {
                    if (string.Equals(r.NewDatabaseName, r.LiveDatabaseName, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("The company works on this database: it is not dropped.");
                    await _sql.DropRestoredAsync(r.ServerName, r.LoginName, r.Password, r.ExtraOptions, r.NewDatabaseName, ct);
                }
                else
                {
                    await _sql.RestoreAsync(r.ServerName, r.LoginName, r.Password, r.ExtraOptions, r.FilePath, r.NewDatabaseName, ct);
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception ex) { error = Clean(ex.Message, r.Password); }
            await _store.FinishRestoreAsync(r.RestoreId, workerId, error);
            _logger.LogInformation("Restore {RestoreId} of company {CompanyId}: {Result}", r.RestoreId, r.CompanyId, error == null ? "done" : "failed");
            return true;
        }

        private static string Clean(string text, string password)
        {
            var result = text ?? "";
            if (!string.IsNullOrEmpty(password)) result = result.Replace(password, "***", StringComparison.Ordinal);
            return ApiErrorRules.CleanMessage(result) ?? "Failed.";
        }
    }
}
