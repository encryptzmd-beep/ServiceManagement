using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>A company script file shipped with the API (Database/ProjectDB/NN_Name.sql).</summary>
    public sealed record ShippedScriptFile(string Key, int Number, string Text);

    /// <summary>The company script files next to the API's binaries, numbered 10 and up, in number order.</summary>
    public interface IShippedScripts
    {
        IReadOnlyList<ShippedScriptFile> All();
    }

    public sealed class ShippedScriptsFolder : IShippedScripts
    {
        private readonly string _folder;

        public ShippedScriptsFolder(string? folder = null)
            => _folder = folder ?? Path.Combine(AppContext.BaseDirectory, "Database", "ProjectDB");

        public IReadOnlyList<ShippedScriptFile> All()
        {
            if (!Directory.Exists(_folder)) return Array.Empty<ShippedScriptFile>();
            return Directory.GetFiles(_folder, "*.sql")
                .Select(f => (File: f, Key: DbScriptRules.KeyOfFile(Path.GetFileName(f))))
                .Where(x => x.Key != null)
                .Select(x => new ShippedScriptFile(x.Key!, DbScriptRules.NumberOf(x.Key), File.ReadAllText(x.File)))
                .OrderBy(x => x.Number).ThenBy(x => x.Key, StringComparer.OrdinalIgnoreCase)
                .ToList();
        }
    }

    /// <summary>
    /// Company database scripts in the platform console (SaaS plan, Phase 5, MainDB 49): the registry,
    /// importing the files shipped with the API, drafts written in the console, the test run, publish,
    /// retire, runs on company databases and the test databases. The runs themselves are done by the
    /// DbScriptRunWorker; every save writes its audit row in its own procedure.
    /// </summary>
    public interface IPlatformScriptService
    {
        Task<ApiResponse<List<DbScriptRow>>> List();
        Task<ApiResponse<DbScriptDetail>> Get(int scriptId);
        Task<ApiResponse<List<ShippedDbScript>>> Shipped();
        Task<ApiResponse<ImportDbScriptsResult>> Import(PlatformCaller caller);
        Task<ApiResponse<int>> Save(SaveDbScriptRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> Delete(int scriptId, string? rowVer, PlatformCaller caller);
        Task<ApiResponse<int>> Publish(int scriptId, string? rowVer, PlatformCaller caller);
        Task<ApiResponse<int>> Retire(int scriptId, RetireDbScriptRequest req, PlatformCaller caller);
        Task<ApiResponse<List<DbScriptTarget>>> Targets(int scriptId, DbScriptTargetQuery query);
        Task<ApiResponse<DbScriptRunStarted>> Run(int scriptId, CreateDbScriptRunRequest req, bool test, PlatformCaller caller);
        Task<ApiResponse<DbScriptRunDetail>> RunDetail(int runId);
        Task<ApiResponse<int>> Stop(int runId, PlatformCaller caller);
        Task<ApiResponse<int>> SetTestDatabase(int companyId, bool isTest, PlatformCaller caller);
        /// <summary>The number a new script takes: one more than every script known (registry and files).</summary>
        Task<ApiResponse<int>> NextNumber();
    }

    public class PlatformScriptService : BaseRepository, IPlatformScriptService
    {
        private readonly IShippedScripts _files;
        private readonly string _mainDatabase;

        public PlatformScriptService(MainDbHelper db, IShippedScripts files, IConfiguration config) : base(db)
        {
            _files = files;
            try { _mainDatabase = new SqlConnectionStringBuilder(config.GetConnectionString("MainConnection") ?? "").InitialCatalog ?? ""; }
            catch { _mainDatabase = ""; }
        }

        public async Task<ApiResponse<List<DbScriptRow>>> List()
            => ApiResponse<List<DbScriptRow>>.Ok(await GetListAsync<DbScriptRow>("sp_DbScripts_List"));

        public async Task<ApiResponse<DbScriptDetail>> Get(int scriptId)
        {
            var ds = await GetDataSetAsync("sp_DbScript_Get", new[] { SqlParameterHelper.Input("@ScriptId", scriptId) });
            var detail = ds.Tables.Count > 0 ? ds.Tables[0].ToList<DbScriptDetail>().FirstOrDefault() : null;
            if (detail == null) return ApiResponse<DbScriptDetail>.Fail("The script was not found.");
            detail.Runs = ds.Tables.Count > 1 ? ds.Tables[1].ToList<DbScriptRunRow>() : new();
            if (detail.Source == "File")
            {
                var file = _files.All().FirstOrDefault(f => string.Equals(f.Key, detail.ScriptKey, StringComparison.OrdinalIgnoreCase));
                detail.FileChanged = file != null && DbScriptRules.Checksum(file.Text) != detail.Checksum;
            }
            return ApiResponse<DbScriptDetail>.Ok(detail);
        }

        public async Task<ApiResponse<List<ShippedDbScript>>> Shipped()
        {
            var registry = (await GetListAsync<DbScriptRow>("sp_DbScripts_List"))
                .ToDictionary(r => r.ScriptKey, StringComparer.OrdinalIgnoreCase);
            var list = _files.All().Select(f =>
            {
                var sum = DbScriptRules.Checksum(f.Text);
                return new ShippedDbScript
                {
                    ScriptKey = f.Key, Number = f.Number, Title = DbScriptRules.TitleOf(f.Key, f.Text), Checksum = sum,
                    Baseline = f.Number <= DbScriptRules.BaselineThrough,
                    State = !registry.TryGetValue(f.Key, out var r) ? "New" : r.Checksum == sum ? "Imported" : "Changed",
                    Problem = DbScriptRules.SafetyProblem(f.Text, _mainDatabase)
                };
            }).ToList();
            return ApiResponse<List<ShippedDbScript>>.Ok(list);
        }

        /// <summary>
        /// Every shipped file the registry does not have yet, in number order: up to 53 as published
        /// (they are on every company database already), later ones as drafts to test and publish.
        /// </summary>
        public async Task<ApiResponse<ImportDbScriptsResult>> Import(PlatformCaller caller)
        {
            var registry = await GetListAsync<DbScriptRow>("sp_DbScripts_List");
            var known = registry.Select(r => r.ScriptKey).ToHashSet(StringComparer.OrdinalIgnoreCase);
            // a console script published with a higher number already runs before a file numbered below it
            var highestConsole = registry.Where(r => r.Source == "Console" && r.Status != "Draft").Select(r => r.RunOrder).DefaultIfEmpty(0).Max();
            var result = new ImportDbScriptsResult();
            foreach (var f in _files.All().Where(f => !known.Contains(f.Key)))
            {
                if (DbScriptRules.SafetyProblem(f.Text, _mainDatabase) is { } problem)
                {
                    result.Messages.Add($"{f.Key}: not imported. {problem}");
                    continue;
                }
                var dt = await GetDataTableAsync("sp_DbScript_Import", new[]
                {
                    SqlParameterHelper.Input("@ScriptKey", f.Key),
                    SqlParameterHelper.Input("@Title", DbScriptRules.TitleOf(f.Key, f.Text)),
                    SqlParameterHelper.Input("@Description", DbScriptRules.DescriptionOf(f.Text)),
                    SqlParameterHelper.Input("@Body", f.Text),
                    SqlParameterHelper.Input("@Checksum", DbScriptRules.Checksum(f.Text)),
                    SqlParameterHelper.Input("@RunOrder", f.Number),
                    SqlParameterHelper.Input("@Baseline", f.Number <= DbScriptRules.BaselineThrough),
                    SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                    SqlParameterHelper.Input("@Ip", caller.Ip)
                });
                var r = Result(dt, "ScriptId");
                if (r.Success) result.Imported++;
                result.Messages.Add($"{f.Key}: {r.Message}");
                if (r.Success && f.Number < highestConsole)
                    result.Messages.Add($"{f.Key}: its number is below {highestConsole}, a script already published in the console. On the companies that have {highestConsole} it runs after it.");
            }
            var message = result.Imported == 0 ? "Nothing new to import." : $"{result.Imported} imported.";
            return ApiResponse<ImportDbScriptsResult>.Ok(result, message);
        }

        public async Task<ApiResponse<int>> Save(SaveDbScriptRequest req, PlatformCaller caller)
        {
            if (req != null) req.ScriptKey = (req.ScriptKey ?? "").Trim();
            if (DbScriptRules.SaveProblem(req, _mainDatabase) is { } problem) return ApiResponse<int>.Fail(problem);
            var dt = await GetDataTableAsync("sp_DbScript_Save", new[]
            {
                SqlParameterHelper.Input("@ScriptId", req!.ScriptId),
                SqlParameterHelper.Input("@Title", req.Title.Trim()),
                SqlParameterHelper.Input("@Description", (req.Description ?? "").Trim()),
                SqlParameterHelper.Input("@Body", req.Body),
                SqlParameterHelper.Input("@Checksum", DbScriptRules.Checksum(req.Body)),
                SqlParameterHelper.Input("@RowVer", req.RowVer),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Result(dt, "ScriptId");
        }

        public async Task<ApiResponse<int>> Delete(int scriptId, string? rowVer, PlatformCaller caller)
            => Result(await GetDataTableAsync("sp_DbScript_Delete", new[]
            {
                SqlParameterHelper.Input("@ScriptId", scriptId),
                SqlParameterHelper.Input("@RowVer", rowVer),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }), null);

        public async Task<ApiResponse<int>> Publish(int scriptId, string? rowVer, PlatformCaller caller)
        {
            if (!CatalogueRules.IsRowVer(rowVer)) return ApiResponse<int>.Fail("Open the script again before publishing.");
            // a console draft gets its number now: after every shipped file too (the database adds the registry)
            var detail = await Get(scriptId);
            var slug = DbScriptRules.Slug(detail.Data?.Title);
            var minNumber = DbScriptRules.NextNumber(Array.Empty<int>(), _files.All().Select(f => f.Number));
            return Result(await GetDataTableAsync("sp_DbScript_Publish", new[]
            {
                SqlParameterHelper.Input("@ScriptId", scriptId),
                SqlParameterHelper.Input("@RowVer", rowVer),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip),
                SqlParameterHelper.Input("@Slug", slug),
                SqlParameterHelper.Input("@MinNumber", minNumber)
            }), "ScriptId");
        }

        public async Task<ApiResponse<int>> Retire(int scriptId, RetireDbScriptRequest req, PlatformCaller caller)
        {
            if (SubscriptionRules.ReasonProblem(req?.Reason) is { } problem) return ApiResponse<int>.Fail(problem);
            return Result(await GetDataTableAsync("sp_DbScript_Retire", new[]
            {
                SqlParameterHelper.Input("@ScriptId", scriptId),
                SqlParameterHelper.Input("@Reason", req!.Reason.Trim()),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }), null);
        }

        public async Task<ApiResponse<List<DbScriptTarget>>> Targets(int scriptId, DbScriptTargetQuery query)
        {
            query ??= new DbScriptTargetQuery();
            var search = (query.Search ?? "").Trim();
            return ApiResponse<List<DbScriptTarget>>.Ok(await GetListAsync<DbScriptTarget>("sp_DbScript_Targets", new[]
            {
                SqlParameterHelper.Input("@ScriptId", scriptId),
                SqlParameterHelper.Input("@PartnerId", query.PartnerId is > 0 ? query.PartnerId : null),
                SqlParameterHelper.Input("@ModuleId", query.ModuleId is > 0 ? query.ModuleId : null),
                SqlParameterHelper.Input("@PlanId", query.PlanId is > 0 ? query.PlanId : null),
                SqlParameterHelper.Input("@Search", search.Length == 0 ? null : search.Length > 100 ? search[..100] : search),
                SqlParameterHelper.Input("@OnlyPending", query.OnlyPending),
                SqlParameterHelper.Input("@OnlyTest", query.OnlyTest)
            }));
        }

        public async Task<ApiResponse<DbScriptRunStarted>> Run(int scriptId, CreateDbScriptRunRequest req, bool test, PlatformCaller caller)
        {
            if (DbScriptRules.RunProblem(req, test) is { } problem) return ApiResponse<DbScriptRunStarted>.Fail(problem);
            var mode = test ? "Test" : req.Mode;
            var dt = await GetDataTableAsync("sp_DbScriptRun_Create", new[]
            {
                SqlParameterHelper.Input("@ScriptId", scriptId),
                SqlParameterHelper.Input("@Mode", mode),
                SqlParameterHelper.Input("@CompanyIdsJson", mode == "AllPending" ? null : JsonSerializer.Serialize(req.CompanyIds ?? new List<int>())),
                SqlParameterHelper.Input("@StopOnFailure", test || req.StopOnFailure),
                SqlParameterHelper.Input("@RequestedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            if (dt.Rows.Count == 0) return ApiResponse<DbScriptRunStarted>.Fail("Could not start the run.");
            var row = dt.Rows[0];
            var message = row["Message"]?.ToString() ?? "";
            if (Convert.ToInt32(row["Success"]) != 1) return ApiResponse<DbScriptRunStarted>.Fail(message);
            return ApiResponse<DbScriptRunStarted>.Ok(new DbScriptRunStarted
            {
                RunId = Convert.ToInt32(row["RunId"]), Targets = Convert.ToInt32(row["Targets"])
            }, message);
        }

        public async Task<ApiResponse<DbScriptRunDetail>> RunDetail(int runId)
        {
            var ds = await GetDataSetAsync("sp_DbScriptRun_Get", new[] { SqlParameterHelper.Input("@RunId", runId) });
            var run = ds.Tables.Count > 0 ? ds.Tables[0].ToList<DbScriptRunDetail>().FirstOrDefault() : null;
            if (run == null) return ApiResponse<DbScriptRunDetail>.Fail("The run was not found.");
            run.Targets = ds.Tables.Count > 1 ? ds.Tables[1].ToList<DbScriptRunTargetRow>() : new();
            return ApiResponse<DbScriptRunDetail>.Ok(run);
        }

        public async Task<ApiResponse<int>> Stop(int runId, PlatformCaller caller)
            => Result(await GetDataTableAsync("sp_DbScriptRun_Stop", new[]
            {
                SqlParameterHelper.Input("@RunId", runId),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }), null);

        public async Task<ApiResponse<int>> SetTestDatabase(int companyId, bool isTest, PlatformCaller caller)
            => Result(await GetDataTableAsync("sp_Company_SetTestDatabase", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@IsTest", isTest),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }), null);

        public async Task<ApiResponse<int>> NextNumber()
        {
            var registry = await GetListAsync<DbScriptRow>("sp_DbScripts_List");
            return ApiResponse<int>.Ok(DbScriptRules.NextNumber(registry.Select(r => r.RunOrder), _files.All().Select(f => f.Number)));
        }

        private static ApiResponse<int> Result(DataTable dt, string? idColumn)
        {
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail("Could not save.");
            var row = dt.Rows[0];
            var message = row["Message"]?.ToString() ?? "";
            if (Convert.ToInt32(row["Success"]) != 1) return ApiResponse<int>.Fail(message.Length > 0 ? message : "Could not save.");
            var id = idColumn != null && dt.Columns.Contains(idColumn) ? Convert.ToInt32(row[idColumn]) : 0;
            return ApiResponse<int>.Ok(id, message);
        }
    }
}
