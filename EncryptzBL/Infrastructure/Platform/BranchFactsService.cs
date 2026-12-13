using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>The branches of a company as MainDB needs them (MainDB 75).</summary>
    public sealed record BranchFacts(int? HeadOfficeLocationId, int ActiveBranches, IReadOnlyList<PlatformLocationDto> Branches);

    /// <summary>
    /// Reads a company's branches from its own database and writes the head office (pinned once) and the
    /// number of active branches to MainDB (sp_Company_SetBranchFacts). Null when the company database
    /// cannot be read or MainDB 75 is not run.
    /// </summary>
    public interface IBranchFactsService
    {
        Task<BranchFacts?> Refresh(int companyId);
        /// <summary>Writes facts already read (the branch list of the caller).</summary>
        Task<BranchFacts?> Save(int companyId, IReadOnlyList<PlatformLocationDto> branches);
    }

    public class BranchFactsService : BaseRepository, IBranchFactsService
    {
        private readonly IConnectionResolver _connectionResolver;
        private readonly ILogger<BranchFactsService> _logger;

        public BranchFactsService(MainDbHelper db, IConnectionResolver connectionResolver, ILogger<BranchFactsService> logger) : base(db)
        {
            _connectionResolver = connectionResolver;
            _logger = logger;
        }

        public async Task<BranchFacts?> Refresh(int companyId)
        {
            try
            {
                var project = await GetDataTableAsync("sp_Platform_GetProject", new[] { SqlParameterHelper.Input("@ProjectId", companyId) });
                if (project == null || project.Rows.Count == 0) return null;
                var key = project.Rows[0]["ProjectKey"]?.ToString() ?? "";
                if (key.Length == 0) return null;
                var scopeId = Convert.ToInt32(project.Rows[0]["TenantScopeId"]);

                var companyDb = new ExplicitDbHelper(await _connectionResolver.GetServiceConnectionAsync(key));
                var dt = await companyDb.ExecuteDataTableAsync("sp_Location_GetAll", new[]
                {
                    SqlParameterHelper.Input("@CompanyId", companyId),
                    SqlParameterHelper.Input("@ProjectId", scopeId)
                });
                return await Save(companyId, dt.ToList<PlatformLocationDto>());
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Reading the branches of company {CompanyId} failed", companyId);
                return null;
            }
        }

        public async Task<BranchFacts?> Save(int companyId, IReadOnlyList<PlatformLocationDto> branches)
        {
            var headOffice = BranchSubscriptionRules.HeadOffice(branches.Select(b => b.LocationId));
            var active = branches.Count(b => b.IsActive);
            try
            {
                var dt = await GetDataTableAsync("sp_Company_SetBranchFacts", new[]
                {
                    SqlParameterHelper.Input("@CompanyId", companyId),
                    SqlParameterHelper.Input("@HeadOfficeLocationId", headOffice ?? 0),
                    SqlParameterHelper.Input("@ActiveBranches", active)
                });
                // the head office stays the one pinned first
                var pinned = dt != null && dt.Rows.Count > 0 && dt.Rows[0]["HeadOfficeLocationId"] != DBNull.Value
                    ? Convert.ToInt32(dt.Rows[0]["HeadOfficeLocationId"]) : headOffice;
                return new BranchFacts(pinned, active, branches);
            }
            catch (SqlException ex)
            {
                // MainDB 75 not run yet (2812) or MainDB busy: the caller's own work goes on
                if (ex.Number != 2812) _logger.LogWarning(ex, "Saving the branch facts of company {CompanyId} failed", companyId);
                return new BranchFacts(headOffice, active, branches);
            }
        }
    }
}
