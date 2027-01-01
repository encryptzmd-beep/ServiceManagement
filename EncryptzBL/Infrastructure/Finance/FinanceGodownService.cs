using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Masters › Godowns (page 5).</summary>
    public interface IFinanceGodownService
    {
        Task<ApiResponse<GodownPageDto>> GetPage(int companyId, int userId);
        Task<ApiResponse<int>> SaveGodown(int companyId, int userId, string? ip, GodownDto dto);
        /// <summary>What is in the godown now, in words; empty when nothing.</summary>
        Task<ApiResponse<string>> InUse(int companyId, int id);
    }

    /// <summary>On the company database (ProjectDB/68_Finance_Godowns.sql). Every save writes fin.MasterAudit (entity Godown).</summary>
    public sealed class FinanceGodownService : BaseRepository, IFinanceGodownService
    {
        public FinanceGodownService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("That godown name is already used in this branch. Choose another."); }
        }

        private Task<List<GodownDto>> List(int companyId)
            => GetListAsync<GodownDto>("fin.sp_Godown_List", new[] { In("@CompanyId", companyId), In("@LocationId", null) });

        public Task<ApiResponse<GodownPageDto>> GetPage(int companyId, int userId) => Guard(async () =>
        {
            await ExecuteAsync("fin.sp_EnsureGodownDefaults", new[] { In("@CompanyId", companyId), In("@UserId", userId) });
            var branches = await GetListAsync<GodownBranchDto>("fin.sp_Branch_List", new[] { In("@CompanyId", companyId) });
            var page = new GodownPageDto
            {
                MultipleGodowns = await MultipleGodowns(companyId),
                Branches = branches,
                Godowns = await List(companyId),
            };
            return ApiResponse<GodownPageDto>.Ok(page);
        });

        private async Task<bool> MultipleGodowns(int companyId)
        {
            var dt = await GetDataTableAsync("fin.sp_Settings_Get", new[] { In("@CompanyId", companyId), In("@LocationId", 0) });
            foreach (System.Data.DataRow r in dt.Rows)
                if (string.Equals(r["SettingKey"]?.ToString(), "Stock.MultipleGodowns", StringComparison.Ordinal))
                    return r["SettingValue"]?.ToString() == "1";
            return false;
        }

        private Task<List<InUseRow>> Holds(int companyId, int id)
            => GetListAsync<InUseRow>("fin.sp_Master_InUse", new[] { In("@CompanyId", companyId), In("@Kind", InUseRules.Godown), In("@Id", id) });

        public Task<ApiResponse<string>> InUse(int companyId, int id) => Guard(async () => ApiResponse<string>.Ok(InUseRules.Text(InUseRules.Godown, await Holds(companyId, id))));

        public Task<ApiResponse<int>> SaveGodown(int companyId, int userId, string? ip, GodownDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            if (GodownRules.Prepare(dto) is { } problem) return ApiResponse<int>.Fail(problem);

            var before = await List(companyId);
            GodownDto? old = null;
            if (dto.GodownId > 0)
            {
                old = before.FirstOrDefault(g => g.GodownId == dto.GodownId);
                if (old == null) return ApiResponse<int>.Fail("Godown not found.");
                if (GodownRules.ChangeProblem(old, dto) is { } locked) return ApiResponse<int>.Fail(locked);
                if (old.IsActive && !dto.IsActive && InUseRules.GodownProblem(old.Name, await Holds(companyId, old.GodownId)) is { } holds)
                    return ApiResponse<int>.Fail(holds);
            }
            else dto.IsActive = true;

            var dt = await GetDataTableAsync("fin.sp_Godown_Save", new[]
            {
                In("@CompanyId", companyId), In("@GodownId", dto.GodownId), In("@Version", dto.Version), In("@LocationId", dto.LocationId),
                In("@Name", dto.Name), In("@Kind", dto.Kind), In("@LedgerId", dto.LedgerId), In("@Address", dto.Address),
                In("@IsDefault", dto.IsDefault), In("@IsActive", dto.IsActive), In("@UserId", userId),
            });
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "");
            var id = Convert.ToInt32(r["Id"]);

            // audit from what is stored now (the ledger's name), and the godown that lost the ★
            var after = await List(companyId);
            var saved = after.FirstOrDefault(g => g.GodownId == id) ?? dto;
            await Audit(companyId, id, old == null ? 'C' : old.IsActive && !saved.IsActive ? 'D' : 'U', GodownRules.Changes(old, saved), userId, ip);
            if (saved.IsDefault)
                foreach (var lost in before.Where(g => g.IsDefault && g.LocationId == saved.LocationId && g.GodownId != id))
                {
                    var now = after.FirstOrDefault(g => g.GodownId == lost.GodownId);
                    if (now != null) await Audit(companyId, lost.GodownId, 'U', GodownRules.Changes(lost, now), userId, ip);
                }
            return ApiResponse<int>.Ok(id, r["Message"]?.ToString() ?? "");
        });

        private Task Audit(int companyId, int id, char action, string changes, int userId, string? ip)
            => changes == "[]" ? Task.CompletedTask : ExecuteAsync("fin.sp_MasterAudit_Write", new[]
            {
                In("@CompanyId", companyId), In("@EntityName", "Godown"), In("@EntityId", id), In("@Action", action.ToString()),
                In("@Changes", changes), In("@UserId", userId), In("@Ip", ip),
            });
    }
}
