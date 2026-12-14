using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>A company whose database is read for its checklist; ConnectionString '' = the password could not be read.</summary>
    /// <param name="Modules">Its applications, "CRM,SALES" (MainDB 84); null = not known, the steps count as before.</param>
    public sealed record OnboardingTarget(int CompanyId, string CompanyCode, string ConnectionString, string? Modules = null);

    /// <summary>The checklist in the main database (MainDB 56).</summary>
    public interface IOnboardingStore
    {
        Task<IReadOnlyList<OnboardingTarget>> DueAsync(int take, int? companyId = null);
        Task SaveAsync(int companyId, OnboardingFacts? facts, string? error);
        Task<OnboardingRow?> GetAsync(int companyId);
        Task<ApiResponse<int>> DismissAsync(int companyId, int userId);
        Task<List<OnboardingTrialRow>> TrialsAsync(int? partnerId);
    }

    public sealed class OnboardingStore : BaseRepository, IOnboardingStore
    {
        private readonly ITenantSecretProtector _protector;

        public OnboardingStore(MainDbHelper db, ITenantSecretProtector protector) : base(db) => _protector = protector;

        public async Task<IReadOnlyList<OnboardingTarget>> DueAsync(int take, int? companyId = null)
        {
            var dt = await GetDataTableAsync("sp_Onboarding_Due", new[]
            {
                SqlParameterHelper.Input("@Take", take),
                SqlParameterHelper.Input("@CompanyId", companyId)
            });
            var list = new List<OnboardingTarget>();
            foreach (DataRow r in dt.Rows)
            {
                string cs;
                try
                {
                    var password = _protector.Unprotect(r["DbPasswordEnc"]?.ToString() ?? "");
                    cs = TenantConnectionString.Build(r["ServerName"]?.ToString(), r["DatabaseName"]?.ToString(), r["DbUser"]?.ToString(), password, r["ExtraOptions"]?.ToString());
                }
                catch { cs = ""; }
                list.Add(new OnboardingTarget(Convert.ToInt32(r["CompanyId"]), r["CompanyCode"]?.ToString() ?? "", cs,
                    dt.Columns.Contains("Modules") ? r["Modules"] as string : null));
            }
            return list;
        }

        public Task SaveAsync(int companyId, OnboardingFacts? facts, string? error)
        {
            var parameters = new List<SqlParameter>
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@HasLogo", facts?.HasLogo),
                SqlParameterHelper.Input("@HasBranch", facts?.HasBranch),
                SqlParameterHelper.Input("@HasCatalogue", facts?.HasCatalogue),
                SqlParameterHelper.Input("@HasFirstWork", facts?.HasFirstWork),
                SqlParameterHelper.Input("@Error", error)
            };
            // only when there is something to say: a main database without script 84 has no such parameter
            if (facts?.HasPrintDetails == true) parameters.Add(SqlParameterHelper.Input("@HasPrintDetails", true));
            return ExecuteAsync("sp_Onboarding_Save", parameters.ToArray());
        }

        public async Task<OnboardingRow?> GetAsync(int companyId)
            => (await GetListAsync<OnboardingRow>("sp_Onboarding_Get", new[] { SqlParameterHelper.Input("@CompanyId", companyId) })).FirstOrDefault();

        public async Task<ApiResponse<int>> DismissAsync(int companyId, int userId)
            => TenantDeleteService.Result(await GetDataTableAsync("sp_Onboarding_Dismiss", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@UserId", userId)
            }));

        public Task<List<OnboardingTrialRow>> TrialsAsync(int? partnerId)
            => GetListAsync<OnboardingTrialRow>("sp_Onboarding_Trials", new[] { SqlParameterHelper.Input("@PartnerId", partnerId) });
    }

    /// <summary>Reads the getting-started steps of one company database.</summary>
    public interface IOnboardingFactsReader
    {
        Task<OnboardingFacts> ReadAsync(string connectionString, int companyId, CancellationToken ct);
    }

    public sealed class SqlOnboardingFactsReader : IOnboardingFactsReader
    {
        public async Task<OnboardingFacts> ReadAsync(string connectionString, int companyId, CancellationToken ct)
        {
            var cs = new SqlConnectionStringBuilder(connectionString) { Pooling = false, ConnectTimeout = 15, ApplicationName = "Encryptz onboarding" }.ConnectionString;
            await using var conn = new SqlConnection(cs);
            await conn.OpenAsync(ct);
            await using var cmd = new SqlCommand(OnboardingRules.FactsSql, conn) { CommandTimeout = OnboardingRules.ReadTimeoutSeconds };
            cmd.Parameters.Add("@C", SqlDbType.Int).Value = companyId;
            await using var r = await cmd.ExecuteReaderAsync(ct);
            if (!await r.ReadAsync(ct)) return new OnboardingFacts(false, false, false, false);
            return new OnboardingFacts(r.GetBoolean(0), r.GetBoolean(1), r.GetBoolean(2), r.GetBoolean(3))
            {
                HasPrintDetails = r.GetBoolean(4), HasCustomer = r.GetBoolean(5), HasLead = r.GetBoolean(6),
                HasQuotation = r.GetBoolean(7), HasDespatch = r.GetBoolean(8)
            };
        }
    }

    /// <summary>Reads the company databases that are due (a few at a time) and saves what was found; one that cannot be read keeps its steps.</summary>
    public sealed class OnboardingRunner
    {
        private readonly IOnboardingStore _store;
        private readonly IOnboardingFactsReader _reader;

        public OnboardingRunner(IOnboardingStore store, IOnboardingFactsReader reader)
        {
            _store = store;
            _reader = reader;
        }

        public async Task<(int Read, int Failed)> RunAsync(IReadOnlyList<OnboardingTarget> targets, CancellationToken ct)
        {
            int read = 0, failed = 0;
            using var gate = new SemaphoreSlim(OnboardingRules.AtATime);
            await Task.WhenAll(targets.Select(async t =>
            {
                await gate.WaitAsync(ct);
                try
                {
                    OnboardingFacts? facts = null;
                    string? error = null;
                    if (t.ConnectionString.Length == 0) error = "The database password could not be read.";
                    else
                    {
                        try { facts = OnboardingRules.For(await _reader.ReadAsync(t.ConnectionString, t.CompanyId, ct), t.Modules); }
                        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                        catch (SqlException ex) { error = ApiErrorRules.CleanMessage($"SQL error {ex.Number}: {ex.Message}"); }
                        catch (Exception ex) { error = ex.GetType().Name; }   // never a message that could carry the connection string
                    }
                    await _store.SaveAsync(t.CompanyId, facts, error);
                    if (error == null) Interlocked.Increment(ref read); else Interlocked.Increment(ref failed);
                }
                finally { gate.Release(); }
            }));
            return (read, failed);
        }

        public async Task<(int Read, int Failed)> RunDueAsync(CancellationToken ct)
            => await RunAsync(await _store.DueAsync(OnboardingRules.TakeEachRun), ct);
    }

    /// <summary>The checklist for a company's administrators and the trials' progress for the platform.</summary>
    public interface IOnboardingService
    {
        /// <summary>Null data for a member who is not an administrator.</summary>
        Task<ApiResponse<OnboardingView?>> ForCompany(int companyId, bool isAdmin, CancellationToken ct = default);
        Task<ApiResponse<int>> Dismiss(int companyId, int userId);
        Task<ApiResponse<List<OnboardingTrialRow>>> Trials(int? partnerId);
    }

    public sealed class OnboardingService : IOnboardingService
    {
        /// <summary>An administrator's visit reads the company database again after this long.</summary>
        public static readonly TimeSpan FreshFor = TimeSpan.FromMinutes(10);

        private readonly IOnboardingStore _store;
        private readonly OnboardingRunner _runner;

        public OnboardingService(IOnboardingStore store, OnboardingRunner runner)
        {
            _store = store;
            _runner = runner;
        }

        public async Task<ApiResponse<OnboardingView?>> ForCompany(int companyId, bool isAdmin, CancellationToken ct = default)
        {
            if (!isAdmin || companyId <= 0) return ApiResponse<OnboardingView?>.Ok(null);
            var row = await _store.GetAsync(companyId);
            if (row == null) return ApiResponse<OnboardingView?>.Ok(null);
            if (row.CompletedAt == null && row.DismissedAt == null
                && (row.CheckedAt == null || UsageRules.IndiaNow(DateTime.UtcNow) - row.CheckedAt.Value > FreshFor))
            {
                await _runner.RunAsync(await _store.DueAsync(1, companyId), ct);
                row = await _store.GetAsync(companyId) ?? row;
            }
            return ApiResponse<OnboardingView?>.Ok(View(row));
        }

        public static OnboardingView View(OnboardingRow row)
        {
            var steps = OnboardingRules.Checklist(row.HasLogo, row.HasDetails, row.HasBranch, row.HasUser, row.HasCatalogue, row.HasFirstWork, row.Modules);
            var done = OnboardingRules.Done(steps);
            return new OnboardingView
            {
                Steps = steps,
                Done = done,
                Completed = row.CompletedAt != null || done == OnboardingRules.Steps,
                Dismissed = row.DismissedAt != null,
                CheckedAt = row.CheckedAt
            };
        }

        public Task<ApiResponse<int>> Dismiss(int companyId, int userId) => _store.DismissAsync(companyId, userId);

        public async Task<ApiResponse<List<OnboardingTrialRow>>> Trials(int? partnerId)
            => ApiResponse<List<OnboardingTrialRow>>.Ok(await _store.TrialsAsync(partnerId));
    }
}
