using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Masters › Units (page 4).</summary>
    public interface IFinanceUnitService
    {
        Task<ApiResponse<List<UnitDto>>> GetUnits(int companyId, int userId);
        Task<ApiResponse<List<UqcDto>>> GetUqcs();
        Task<ApiResponse<int>> SaveUnit(int companyId, int userId, string? ip, UnitDto dto);
    }

    /// <summary>On the company database (ProjectDB/67_Finance_Units.sql). Every save writes fin.MasterAudit (entity Unit).</summary>
    public sealed class FinanceUnitService : BaseRepository, IFinanceUnitService
    {
        public FinanceUnitService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("That symbol is already a unit. Choose another."); }
        }

        private Task<List<UnitDto>> List(int companyId)
            => GetListAsync<UnitDto>("fin.sp_Unit_List", new[] { In("@CompanyId", companyId) });

        public Task<ApiResponse<List<UnitDto>>> GetUnits(int companyId, int userId) => Guard(async () =>
        {
            await ExecuteAsync("fin.sp_EnsureUnitDefaults", new[] { In("@CompanyId", companyId), In("@UserId", userId) });
            return ApiResponse<List<UnitDto>>.Ok(await List(companyId));
        });

        public Task<ApiResponse<List<UqcDto>>> GetUqcs() => Guard(async () =>
            ApiResponse<List<UqcDto>>.Ok(await GetListAsync<UqcDto>("fin.sp_Uqc_List", Array.Empty<SqlParameter>())));

        public Task<ApiResponse<int>> SaveUnit(int companyId, int userId, string? ip, UnitDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            if (UnitRules.Prepare(dto) is { } problem) return ApiResponse<int>.Fail(problem);

            UnitDto? old = null;
            if (dto.UnitId > 0)
            {
                old = (await List(companyId)).FirstOrDefault(u => u.UnitId == dto.UnitId);
                if (old == null) return ApiResponse<int>.Fail("Unit not found.");
                if (UnitRules.SystemProblem(old, dto) is { } locked) return ApiResponse<int>.Fail(locked);
            }
            else dto.IsActive = true;

            var dt = await GetDataTableAsync("fin.sp_Unit_Save", new[]
            {
                In("@CompanyId", companyId), In("@UnitId", dto.UnitId), In("@Version", dto.Version), In("@Symbol", dto.Symbol),
                In("@Name", dto.Name), In("@UqcCode", dto.UqcCode), In("@UqcFactor", dto.UqcFactor), In("@Decimals", dto.Decimals),
                In("@IsActive", dto.IsActive), In("@UserId", userId),
            });
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "");
            var id = Convert.ToInt32(r["Id"]);

            var changes = UnitRules.Changes(old, dto);
            if (changes != "[]")
                await ExecuteAsync("fin.sp_MasterAudit_Write", new[]
                {
                    In("@CompanyId", companyId), In("@EntityName", "Unit"), In("@EntityId", id),
                    In("@Action", (old == null ? 'C' : old.IsActive && !dto.IsActive ? 'D' : 'U').ToString()),
                    In("@Changes", changes), In("@UserId", userId), In("@Ip", ip),
                });
            return ApiResponse<int>.Ok(id, r["Message"]?.ToString() ?? "");
        });
    }
}
