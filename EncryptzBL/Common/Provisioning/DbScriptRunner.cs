using System.Data;
using System.Diagnostics;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Common.Provisioning
{
    /// <summary>A run the worker claimed: the script as it is now, and the databases still to do.</summary>
    /// <remarks>DraftKey: the key the script had as a draft (MainDB 80), null when it never had another.</remarks>
    public sealed record ScriptRunClaim(int RunId, string Mode, bool StopOnFailure, int ScriptId, string ScriptKey, string Checksum,
                                        string Body, bool SameVersion, IReadOnlyList<int> RunTargetIds, string? DraftKey = null);

    /// <summary>Where one company's database is. The password is decrypted: never log it, never store it.</summary>
    public sealed record ScriptTargetConnection(int CompanyId, string CompanyCode, string ServerName, string DatabaseName,
                                                string DbUser, string Password, string ExtraOptions);

    /// <summary>Go false: the run was stopped or is no longer this worker's. Connection null: the company has no database any more.</summary>
    public sealed record ScriptTargetBegin(bool Go, ScriptTargetConnection? Connection);

    /// <summary>Applied: the database has the script now (it ran, or it had it); AppliedChecksum is what it has (null = baseline).</summary>
    public sealed record ScriptTargetResult(string Status, string? Message, int DurationMs, bool Applied, string? AppliedChecksum)
    {
        public static ScriptTargetResult Failed(string message, int ms = 0) => new("Failed", message, ms, false, null);
    }

    /// <summary>The main-database side of a run (MainDB 49).</summary>
    public interface IDbScriptRunStore
    {
        Task<ScriptRunClaim?> ClaimAsync(Guid workerId);
        Task<ScriptTargetBegin> BeginTargetAsync(int runTargetId, Guid workerId);
        Task FinishTargetAsync(int runTargetId, Guid workerId, ScriptTargetResult result);
        Task HeartbeatAsync(int runId, Guid workerId);
        Task FinishRunAsync(int runId, Guid workerId, string? reason);
    }

    /// <summary>Runs one script on one company database and records it in its dbo.SchemaHistory.</summary>
    public interface IDbScriptExecutor
    {
        Task<ScriptTargetResult> RunAsync(ScriptTargetConnection target, ScriptRunClaim run, IReadOnlyList<string> batches, CancellationToken ct);
    }

    /// <summary>
    /// Works through one claimed run: up to <see cref="Parallel"/> databases at a time, each one
    /// begun and finished in the main database (so a stop or another worker's take-over is seen
    /// between databases). With "stop after the first failure" no new database starts after a
    /// failure; what did not start is recorded as skipped. A run whose script changed after it was
    /// started does not run at all. Never throws: the worker must survive every run.
    /// </summary>
    public sealed class DbScriptRunner
    {
        public const int Parallel = 4;
        public static readonly TimeSpan HeartbeatEvery = TimeSpan.FromSeconds(30);

        private readonly IDbScriptRunStore _store;
        private readonly IDbScriptExecutor _executor;
        private readonly ILogger<DbScriptRunner> _logger;

        public DbScriptRunner(IDbScriptRunStore store, IDbScriptExecutor executor, ILogger<DbScriptRunner> logger)
        {
            _store = store;
            _executor = executor;
            _logger = logger;
        }

        /// <summary>Claims and works through one run. False when there was nothing to do.</summary>
        public async Task<bool> RunOnceAsync(Guid workerId, CancellationToken ct)
        {
            var claim = await _store.ClaimAsync(workerId);
            if (claim == null) return false;

            if (!claim.SameVersion)
            {
                await SafeFinishRun(claim, workerId, "Not run: the script was changed after this run was started. Start it again.");
                return true;
            }

            var batches = SqlBatchSplitter.Split(claim.Body);
            var failures = 0;
            using var gate = new SemaphoreSlim(Parallel);
            using var heartbeatStop = CancellationTokenSource.CreateLinkedTokenSource(ct);
            var heartbeat = HeartbeatAsync(claim.RunId, workerId, heartbeatStop.Token);

            var work = claim.RunTargetIds.Select(async id =>
            {
                await gate.WaitAsync(ct);
                try
                {
                    if (claim.StopOnFailure && Volatile.Read(ref failures) > 0) return;

                    ScriptTargetBegin begin;
                    try { begin = await _store.BeginTargetAsync(id, workerId); }
                    catch (Exception ex)
                    {
                        _logger.LogWarning("Script run {RunId}: a database could not be started ({ErrorType})", claim.RunId, ex.GetType().Name);
                        return;
                    }
                    if (!begin.Go) return;

                    ScriptTargetResult result;
                    if (begin.Connection == null)
                        result = new ScriptTargetResult("Skipped", "The company has no database any more.", 0, false, null);
                    else
                    {
                        try { result = await _executor.RunAsync(begin.Connection, claim, batches, ct); }
                        catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }   // taken over after a restart
                        catch (Exception ex) { result = ScriptTargetResult.Failed(ex.Message); }
                    }

                    if (result.Status == "Failed") Interlocked.Increment(ref failures);
                    try { await _store.FinishTargetAsync(id, workerId, result); }
                    catch (Exception ex)
                    {
                        _logger.LogWarning("Script run {RunId}: the result of a database could not be recorded ({ErrorType})", claim.RunId, ex.GetType().Name);
                    }
                }
                finally { gate.Release(); }
            }).ToList();

            try { await Task.WhenAll(work); }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { /* the host is stopping: another start takes the run over */ }

            heartbeatStop.Cancel();
            try { await heartbeat; } catch (OperationCanceledException) { }

            if (ct.IsCancellationRequested) return true;

            await SafeFinishRun(claim, workerId,
                claim.StopOnFailure && failures > 0 ? "Not run: the run stopped after the first failure." : null);
            _logger.LogInformation("Script run {RunId} ({ScriptKey}) finished, {Failures} failed", claim.RunId, claim.ScriptKey, failures);
            return true;
        }

        private async Task HeartbeatAsync(int runId, Guid workerId, CancellationToken ct)
        {
            while (!ct.IsCancellationRequested)
            {
                await Task.Delay(HeartbeatEvery, ct);
                try { await _store.HeartbeatAsync(runId, workerId); }
                catch (Exception ex) { _logger.LogWarning("Script run {RunId}: heartbeat failed ({ErrorType})", runId, ex.GetType().Name); }
            }
        }

        private async Task SafeFinishRun(ScriptRunClaim claim, Guid workerId, string? reason)
        {
            try { await _store.FinishRunAsync(claim.RunId, workerId, reason); }
            catch (Exception ex)
            {
                _logger.LogWarning("Script run {RunId}: could not be closed ({ErrorType}); it is taken over later", claim.RunId, ex.GetType().Name);
            }
        }
    }

    /// <summary>
    /// Runs a script on a company database: on the database the company points to and nowhere else,
    /// after reading its dbo.SchemaHistory (skip when it has the script, refuse another version), batch
    /// by batch (split on GO), then records it in the history. The connection is not pooled and names
    /// itself "Encryptz script runner" (54_Schema_History leaves the recording to it). Errors carry
    /// the server's text, never the connection string or the password.
    /// </summary>
    public sealed class SqlDbScriptExecutor : IDbScriptExecutor
    {
        public const string ApplicationName = "Encryptz script runner";

        public async Task<ScriptTargetResult> RunAsync(ScriptTargetConnection target, ScriptRunClaim run, IReadOnlyList<string> batches, CancellationToken ct)
        {
            var watch = Stopwatch.StartNew();
            string connectionString;
            try
            {
                connectionString = new SqlConnectionStringBuilder(
                    TenantConnectionString.Build(target.ServerName, target.DatabaseName, target.DbUser, target.Password, target.ExtraOptions))
                { InitialCatalog = target.DatabaseName, Pooling = false, ConnectTimeout = 15, ApplicationName = ApplicationName }.ConnectionString;
            }
            catch
            {
                return ScriptTargetResult.Failed("The database connection of this company is not complete.");
            }

            try
            {
                await using var conn = new SqlConnection(connectionString);
                await conn.OpenAsync(ct);

                await using (var current = new SqlCommand("SELECT DB_NAME();", conn))
                {
                    var name = (await current.ExecuteScalarAsync(ct))?.ToString();
                    if (!string.Equals(name, target.DatabaseName, StringComparison.OrdinalIgnoreCase))
                        return ScriptTargetResult.Failed($"The connection is not in the database {target.DatabaseName}. Nothing was run.");
                }

                var (historyExists, hasRow, rowSum, appliedAt) = await ReadHistoryAsync(conn, run.ScriptKey, ct);
                if (historyExists && !hasRow && !string.IsNullOrEmpty(run.DraftKey))
                {
                    // a test database that ran the draft with this text has it: record it under its published key
                    var draft = await ReadHistoryAsync(conn, run.DraftKey, ct);
                    if (DbScriptRules.RanAsDraft(draft.HasRow, draft.Checksum, run.Checksum))
                    {
                        await RecordAsync(conn, run.ScriptKey, run.Checksum, $"Platform console, run {run.RunId} (tested as {run.DraftKey})", 0, "Runner", ct);
                        return new ScriptTargetResult("Skipped", $"Already has this script (it ran here as the draft {run.DraftKey}).", (int)watch.ElapsedMilliseconds, true, run.Checksum);
                    }
                }
                var (action, message) = DbScriptRules.Decide(historyExists, hasRow, rowSum, appliedAt, run.Checksum,
                    DbScriptRules.CreatesHistoryTable(run.Body), run.Mode == "Test");
                if (action == "Skip") return new ScriptTargetResult("Skipped", message, (int)watch.ElapsedMilliseconds, true, rowSum);
                if (action == "Refuse") return ScriptTargetResult.Failed(message!, (int)watch.ElapsedMilliseconds);

                await using (var off = new SqlCommand("SET NOEXEC OFF;", conn)) await off.ExecuteNonQueryAsync(ct);
                var number = 0;
                foreach (var batch in batches)
                {
                    number++;
                    ct.ThrowIfCancellationRequested();
                    try { await SqlTenantDatabaseServer.RunBatchAsync(conn, batch, ct); }
                    catch (SqlException ex) when (!ct.IsCancellationRequested)
                    {
                        return ScriptTargetResult.Failed(Clean($"Batch {number} of {batches.Count}: {ex.Message}", target), (int)watch.ElapsedMilliseconds);
                    }
                }
                await using (var off = new SqlCommand("SET NOEXEC OFF;", conn)) await off.ExecuteNonQueryAsync(ct);

                await RecordAsync(conn, run.ScriptKey, run.Checksum, $"Platform console, run {run.RunId}", (int)watch.ElapsedMilliseconds, "Runner", ct);
                return new ScriptTargetResult("Succeeded", null, (int)watch.ElapsedMilliseconds, true, run.Checksum);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception ex)
            {
                return ScriptTargetResult.Failed(Clean(ex.Message, target, connectionString), (int)watch.ElapsedMilliseconds);
            }
        }

        internal static async Task<(bool Exists, bool HasRow, string? Checksum, DateTime? AppliedAt)> ReadHistoryAsync(SqlConnection conn, string key, CancellationToken ct)
        {
            await using (var exists = new SqlCommand("SELECT CASE WHEN OBJECT_ID('dbo.SchemaHistory') IS NULL THEN 0 ELSE 1 END;", conn))
                if (Convert.ToInt32(await exists.ExecuteScalarAsync(ct)) == 0) return (false, false, null, null);

            await using var cmd = new SqlCommand("SELECT Checksum, AppliedAt FROM dbo.SchemaHistory WHERE ScriptKey = @Key;", conn);
            cmd.Parameters.Add("@Key", SqlDbType.NVarChar, 100).Value = key;
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct)) return (true, false, null, null);
            return (true, true, reader.IsDBNull(0) ? null : reader.GetString(0).Trim(), reader.IsDBNull(1) ? null : reader.GetDateTime(1));
        }

        /// <summary>Adds the script to the database's history, or gives a row without a checksum (baseline, by hand) its checksum.</summary>
        internal static async Task RecordAsync(SqlConnection conn, string key, string checksum, string by, int ms, string source, CancellationToken ct)
        {
            const string sql = @"
MERGE dbo.SchemaHistory AS h
USING (SELECT @Key AS ScriptKey) AS s ON h.ScriptKey = s.ScriptKey
WHEN MATCHED THEN UPDATE SET Checksum = @Sum, AppliedAt = SYSUTCDATETIME(), AppliedBy = @By, DurationMs = @Ms, Source = @Source
WHEN NOT MATCHED THEN INSERT (ScriptKey, Checksum, AppliedBy, DurationMs, Source) VALUES (@Key, @Sum, @By, @Ms, @Source);";
            await using var cmd = new SqlCommand(sql, conn);
            cmd.Parameters.Add("@Key", SqlDbType.NVarChar, 100).Value = key;
            cmd.Parameters.Add("@Sum", SqlDbType.Char, 64).Value = checksum;
            cmd.Parameters.Add("@By", SqlDbType.NVarChar, 200).Value = by;
            cmd.Parameters.Add("@Ms", SqlDbType.Int).Value = ms;
            cmd.Parameters.Add("@Source", SqlDbType.VarChar, 20).Value = source;
            await cmd.ExecuteNonQueryAsync(ct);
        }

        private static string Clean(string text, ScriptTargetConnection target, string? connectionString = null)
        {
            var result = text ?? "";
            if (!string.IsNullOrEmpty(connectionString)) result = result.Replace(connectionString, "***", StringComparison.OrdinalIgnoreCase);
            if (!string.IsNullOrEmpty(target.Password)) result = result.Replace(target.Password, "***", StringComparison.Ordinal);
            return result.Length > 2000 ? result[..2000] : result;
        }
    }

    /// <summary>The main-database side of script runs (MainDB 49).</summary>
    public sealed class DbScriptRunStore : BaseRepository, IDbScriptRunStore
    {
        private readonly ITenantSecretProtector _protector;

        public DbScriptRunStore(MainDbHelper db, ITenantSecretProtector protector) : base(db) => _protector = protector;

        public async Task<ScriptRunClaim?> ClaimAsync(Guid workerId)
        {
            var ds = await GetDataSetAsync("sp_DbScriptRun_Claim", new[] { SqlParameterHelper.Input("@WorkerId", workerId) });
            if (ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0) return null;
            var r = ds.Tables[0].Rows[0];
            var targets = ds.Tables.Count > 1 ? ds.Tables[1].Rows.Cast<DataRow>().Select(t => Convert.ToInt32(t["RunTargetId"])).ToList() : new List<int>();
            return new ScriptRunClaim(Convert.ToInt32(r["RunId"]), r["Mode"].ToString()!, Convert.ToBoolean(r["StopOnFailure"]),
                Convert.ToInt32(r["ScriptId"]), r["ScriptKey"].ToString()!, r["Checksum"].ToString()!.Trim(), r["Body"].ToString()!,
                Convert.ToBoolean(r["SameVersion"]), targets,
                r.Table.Columns.Contains("DraftKey") && r["DraftKey"] != DBNull.Value ? r["DraftKey"].ToString() : null);
        }

        public async Task<ScriptTargetBegin> BeginTargetAsync(int runTargetId, Guid workerId)
        {
            var dt = await GetDataTableAsync("sp_DbScriptRunTarget_Begin", new[]
            {
                SqlParameterHelper.Input("@RunTargetId", runTargetId),
                SqlParameterHelper.Input("@WorkerId", workerId)
            });
            if (dt.Rows.Count == 0) return new ScriptTargetBegin(true, null);
            var row = dt.Rows[0];
            if (!Convert.ToBoolean(row["Go"])) return new ScriptTargetBegin(false, null);
            if (!dt.Columns.Contains("DatabaseName")) return new ScriptTargetBegin(true, null);

            string password;
            try { password = _protector.Unprotect(row["DbPasswordEnc"]?.ToString() ?? ""); }
            catch { password = ""; }
            return new ScriptTargetBegin(true, new ScriptTargetConnection(
                Convert.ToInt32(row["CompanyId"]), row["CompanyCode"]?.ToString() ?? "", row["ServerName"]?.ToString() ?? "",
                row["DatabaseName"]?.ToString() ?? "", row["DbUser"]?.ToString() ?? "", password, row["ExtraOptions"]?.ToString() ?? ""));
        }

        public Task FinishTargetAsync(int runTargetId, Guid workerId, ScriptTargetResult result)
            => GetDataTableAsync("sp_DbScriptRunTarget_Finish", new[]
            {
                SqlParameterHelper.Input("@RunTargetId", runTargetId),
                SqlParameterHelper.Input("@WorkerId", workerId),
                SqlParameterHelper.Input("@Status", result.Status),
                SqlParameterHelper.Input("@Message", result.Message),
                SqlParameterHelper.Input("@DurationMs", result.DurationMs),
                SqlParameterHelper.Input("@Applied", result.Applied),
                SqlParameterHelper.Input("@AppliedSum", result.AppliedChecksum)
            });

        public Task HeartbeatAsync(int runId, Guid workerId)
            => GetDataTableAsync("sp_DbScriptRun_Heartbeat", new[]
            {
                SqlParameterHelper.Input("@RunId", runId),
                SqlParameterHelper.Input("@WorkerId", workerId)
            });

        public Task FinishRunAsync(int runId, Guid workerId, string? reason)
            => GetDataTableAsync("sp_DbScriptRun_Finish", new[]
            {
                SqlParameterHelper.Input("@RunId", runId),
                SqlParameterHelper.Input("@WorkerId", workerId),
                SqlParameterHelper.Input("@Reason", reason)
            });
    }
}
