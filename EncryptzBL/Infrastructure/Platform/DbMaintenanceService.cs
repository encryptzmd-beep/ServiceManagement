using System.Data;
using System.Diagnostics;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>
    /// DB maintenance in the platform console (MainDB 81): bring the company databases up to date (an
    /// update = one script run per script, worked through in number order by the script runner), the
    /// log of every script run, and the tools on one company database.
    /// </summary>
    public interface IDbMaintenanceService
    {
        Task<ApiResponse<List<DbMaintenanceCompany>>> Companies(string? search);
        Task<ApiResponse<DbUpdateStarted>> Start(StartDbUpdateRequest req, PlatformCaller caller);
        Task<ApiResponse<List<DbUpdateRow>>> Updates();
        Task<ApiResponse<DbUpdateDetail>> Get(int updateId);
        Task<ApiResponse<int>> Stop(int updateId, PlatformCaller caller);
        Task<ApiResponse<List<DbMaintenanceLogRow>>> Log(DbMaintenanceLogQuery query);
        Task<ApiResponse<DbToolResult>> RunTool(int companyId, string tool, PlatformCaller caller);
    }

    public sealed class DbMaintenanceService : BaseRepository, IDbMaintenanceService
    {
        private readonly IPlatformScriptService _scripts;
        private readonly ITenantSecretProtector _protector;

        public DbMaintenanceService(MainDbHelper db, IPlatformScriptService scripts, ITenantSecretProtector protector) : base(db)
        {
            _scripts = scripts;
            _protector = protector;
        }

        public async Task<ApiResponse<List<DbMaintenanceCompany>>> Companies(string? search)
        {
            var text = (search ?? "").Trim();
            return ApiResponse<List<DbMaintenanceCompany>>.Ok(await GetListAsync<DbMaintenanceCompany>("sp_DbMaintenance_Companies", new[]
            {
                SqlParameterHelper.Input("@Search", text.Length == 0 ? null : text.Length > 100 ? text[..100] : text)
            }));
        }

        public async Task<ApiResponse<DbUpdateStarted>> Start(StartDbUpdateRequest req, PlatformCaller caller)
        {
            req ??= new();
            if (DbMaintenanceRules.StartProblem(req.Mode, req.UpToNumber, req.CompanyIds) is { } problem)
                return ApiResponse<DbUpdateStarted>.Fail(problem);

            var published = new List<string>();
            if (req.Mode == DbMaintenanceRules.WithDrafts)
            {
                // the tested drafts first, oldest first: each gets the next number (MainDB 80)
                var list = (await _scripts.List()).Data ?? new();
                foreach (var id in DbMaintenanceRules.DraftsToPublish(list.Select(s => (s.ScriptId, s.Status, s.Tested))))
                {
                    var detail = await _scripts.Get(id);
                    if (!detail.Success || detail.Data == null) continue;
                    var result = await _scripts.Publish(id, detail.Data.RowVer, caller);
                    if (!result.Success)
                        return ApiResponse<DbUpdateStarted>.Fail($"{detail.Data.Title}: {result.Message} Nothing was run.");
                    published.Add(result.Message);
                }
            }

            var dt = await GetDataTableAsync("sp_DbMaintenance_Start", new[]
            {
                SqlParameterHelper.Input("@Mode", req.Mode),
                SqlParameterHelper.Input("@UpToNumber", req.Mode == DbMaintenanceRules.UpTo ? req.UpToNumber : null),
                SqlParameterHelper.Input("@CompanyIdsJson", JsonSerializer.Serialize(req.CompanyIds.Where(id => id > 0).Distinct())),
                SqlParameterHelper.Input("@RequestedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            if (dt.Rows.Count == 0) return ApiResponse<DbUpdateStarted>.Fail("Could not start the update.");
            var row = dt.Rows[0];
            var message = row["Message"]?.ToString() ?? "";
            if (Convert.ToInt32(row["Success"]) != 1) return ApiResponse<DbUpdateStarted>.Fail(message);
            return ApiResponse<DbUpdateStarted>.Ok(new DbUpdateStarted
            {
                UpdateId = Convert.ToInt32(row["UpdateId"]), Scripts = Convert.ToInt32(row["Scripts"]),
                Runs = Convert.ToInt32(row["Runs"]), Published = published
            }, message);
        }

        public async Task<ApiResponse<List<DbUpdateRow>>> Updates()
            => ApiResponse<List<DbUpdateRow>>.Ok(await GetListAsync<DbUpdateRow>("sp_DbMaintenance_Updates"));

        public async Task<ApiResponse<DbUpdateDetail>> Get(int updateId)
        {
            var ds = await GetDataSetAsync("sp_DbMaintenance_Get", new[] { SqlParameterHelper.Input("@UpdateId", updateId) });
            var head = ds.Tables.Count > 0 ? ds.Tables[0].ToList<DbUpdateDetail>().FirstOrDefault() : null;
            if (head == null) return ApiResponse<DbUpdateDetail>.Fail("The update was not found.");
            head.Scripts = ds.Tables.Count > 1 ? ds.Tables[1].ToList<DbUpdateScript>() : new();
            head.Cells = ds.Tables.Count > 2 ? ds.Tables[2].ToList<DbUpdateCell>() : new();
            return ApiResponse<DbUpdateDetail>.Ok(head);
        }

        public async Task<ApiResponse<int>> Stop(int updateId, PlatformCaller caller)
        {
            var dt = await GetDataTableAsync("sp_DbMaintenance_Stop", new[]
            {
                SqlParameterHelper.Input("@UpdateId", updateId),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail("Could not stop.");
            var row = dt.Rows[0];
            var message = row["Message"]?.ToString() ?? "";
            return Convert.ToInt32(row["Success"]) == 1 ? ApiResponse<int>.Ok(updateId, message) : ApiResponse<int>.Fail(message);
        }

        public async Task<ApiResponse<List<DbMaintenanceLogRow>>> Log(DbMaintenanceLogQuery query)
        {
            query ??= new();
            var status = query.Status is "Succeeded" or "Failed" or "Skipped" ? query.Status : null;
            var search = (query.Search ?? "").Trim();
            var rows = await GetListAsync<DbMaintenanceLogRow>("sp_DbMaintenance_Log", new[]
            {
                SqlParameterHelper.Input("@CompanyId", query.CompanyId is > 0 ? query.CompanyId : null),
                SqlParameterHelper.Input("@Status", status),
                SqlParameterHelper.Input("@Search", search.Length == 0 ? null : search.Length > 100 ? search[..100] : search),
                SqlParameterHelper.Input("@Page", Math.Max(1, query.Page)),
                SqlParameterHelper.Input("@PerPage", 50)
            });
            return ApiResponse<List<DbMaintenanceLogRow>>.Ok(rows, "Success", rows.FirstOrDefault()?.Total ?? 0);
        }

        /// <summary>
        /// One tool on one company's database, with the company's own connection (never another
        /// database). Every tool, worked or not, writes an audit row. Errors carry the server's text,
        /// never the connection string or the password.
        /// </summary>
        public async Task<ApiResponse<DbToolResult>> RunTool(int companyId, string tool, PlatformCaller caller)
        {
            var sql = DbMaintenanceRules.Sql(tool);
            if (sql == null) return ApiResponse<DbToolResult>.Fail("Choose a tool.");
            var dt = await GetDataTableAsync("sp_DbMaintenance_Connection", new[] { SqlParameterHelper.Input("@CompanyId", companyId) });
            if (dt.Rows.Count == 0) return ApiResponse<DbToolResult>.Fail("The company has no database to work on.");
            var c = dt.Rows[0];
            var result = new DbToolResult
            {
                Tool = tool, CompanyName = c["CompanyName"]?.ToString() ?? "", CompanyCode = c["CompanyCode"]?.ToString() ?? "",
                DatabaseName = c["DatabaseName"]?.ToString() ?? ""
            };

            string password;
            try { password = _protector.Unprotect(c["DbPasswordEnc"]?.ToString() ?? ""); }
            catch { password = ""; }
            string connectionString;
            try
            {
                connectionString = new SqlConnectionStringBuilder(TenantConnectionString.Build(c["ServerName"]?.ToString() ?? "", result.DatabaseName,
                        c["DbUser"]?.ToString() ?? "", password, c["ExtraOptions"]?.ToString() ?? ""))
                    { InitialCatalog = result.DatabaseName, Pooling = false, ConnectTimeout = 15, ApplicationName = "Encryptz DB maintenance" }.ConnectionString;
            }
            catch
            {
                return ApiResponse<DbToolResult>.Fail("The database connection of this company is not complete.");
            }

            var watch = Stopwatch.StartNew();
            string message;
            try
            {
                await using var conn = new SqlConnection(connectionString);
                await conn.OpenAsync();
                await using (var current = new SqlCommand("SELECT DB_NAME();", conn))
                    if (!string.Equals((await current.ExecuteScalarAsync())?.ToString(), result.DatabaseName, StringComparison.OrdinalIgnoreCase))
                        return ApiResponse<DbToolResult>.Fail($"The connection is not in the database {result.DatabaseName}. Nothing was run.");

                if (tool == DbMaintenanceRules.FileSizes)
                {
                    await using var cmd = new SqlCommand(sql, conn) { CommandTimeout = 60 };
                    var table = new DataTable();
                    await using (var reader = await cmd.ExecuteReaderAsync()) table.Load(reader);
                    result.Files = table.ToList<DbFileSize>();
                    result.DurationMs = (int)watch.ElapsedMilliseconds;
                    return ApiResponse<DbToolResult>.Ok(result, "Done.");
                }

                await using (var cmd = new SqlCommand(sql, conn) { CommandTimeout = DbMaintenanceRules.ToolTimeoutSeconds })
                    message = DbMaintenanceRules.Done(tool, Convert.ToInt32(await cmd.ExecuteScalarAsync() ?? 0));
                result.DurationMs = (int)watch.ElapsedMilliseconds;
                await using (var sizes = new SqlCommand(DbMaintenanceRules.Sql(DbMaintenanceRules.FileSizes), conn) { CommandTimeout = 60 })
                {
                    var table = new DataTable();
                    await using (var reader = await sizes.ExecuteReaderAsync()) table.Load(reader);
                    result.Files = table.ToList<DbFileSize>();
                }
            }
            catch (Exception ex)
            {
                var text = ex.Message ?? "";
                text = text.Replace(connectionString, "***", StringComparison.OrdinalIgnoreCase);
                if (password.Length > 0) text = text.Replace(password, "***", StringComparison.Ordinal);
                if (text.Length > 1000) text = text[..1000];
                await Audit(companyId, tool, false, text, caller);
                return ApiResponse<DbToolResult>.Fail($"{DbMaintenanceRules.Label(tool)} did not work: {text}");
            }

            await Audit(companyId, tool, true, message, caller);
            return ApiResponse<DbToolResult>.Ok(result, message);
        }

        private Task Audit(int companyId, string tool, bool success, string message, PlatformCaller caller)
            => GetDataTableAsync("sp_DbMaintenance_ToolAudit", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@Tool", tool),
                SqlParameterHelper.Input("@Success", success),
                SqlParameterHelper.Input("@Message", message),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
    }
}
