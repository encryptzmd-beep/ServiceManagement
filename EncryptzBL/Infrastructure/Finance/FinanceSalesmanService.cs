using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Masters › Salesman (page 6).</summary>
    public interface IFinanceSalesmanService
    {
        Task<ApiResponse<SalesmanPageDto>> GetPage(int companyId);
        Task<ApiResponse<int>> SaveSalesman(int companyId, int userId, string? ip, SalesmanDto dto);
    }

    /// <summary>On the company database (ProjectDB/69_Finance_Salesman.sql). Every save writes fin.MasterAudit (entity Salesman).</summary>
    public sealed class FinanceSalesmanService : BaseRepository, IFinanceSalesmanService
    {
        public FinanceSalesmanService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("That name, code or user is already used in this branch."); }
        }

        private Task<List<SalesmanDto>> List(int companyId)
            => GetListAsync<SalesmanDto>("fin.sp_Salesman_List", new[] { In("@CompanyId", companyId) });

        public Task<ApiResponse<SalesmanPageDto>> GetPage(int companyId) => Guard(async () =>
            ApiResponse<SalesmanPageDto>.Ok(new SalesmanPageDto
            {
                Branches = await GetListAsync<GodownBranchDto>("fin.sp_Branch_List", new[] { In("@CompanyId", companyId) }),
                Salesmen = await List(companyId),
                Users = await GetListAsync<SalesmanUserDto>("fin.sp_Salesman_Users", new[] { In("@CompanyId", companyId) }),
            }));

        public Task<ApiResponse<int>> SaveSalesman(int companyId, int userId, string? ip, SalesmanDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            if (SalesmanRules.Prepare(dto) is { } problem) return ApiResponse<int>.Fail(problem);

            SalesmanDto? old = null;
            if (dto.SalesmanId > 0)
            {
                old = (await List(companyId)).FirstOrDefault(s => s.SalesmanId == dto.SalesmanId);
                if (old == null) return ApiResponse<int>.Fail("Salesman not found.");
                if (SalesmanRules.ChangeProblem(old, dto) is { } locked) return ApiResponse<int>.Fail(locked);
            }
            else dto.IsActive = true;

            var dt = await GetDataTableAsync("fin.sp_Salesman_Save", new[]
            {
                In("@CompanyId", companyId), In("@SalesmanId", dto.SalesmanId), In("@Version", dto.Version), In("@LocationId", dto.LocationId),
                In("@Name", dto.Name), In("@Code", dto.Code), In("@Mobile", dto.Mobile), In("@Email", dto.Email),
                In("@LinkUserId", dto.UserId), In("@IsActive", dto.IsActive), In("@UserId", userId),
            });
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "");
            var id = Convert.ToInt32(r["Id"]);

            // the audit names the user as stored
            var saved = (await List(companyId)).FirstOrDefault(s => s.SalesmanId == id) ?? dto;
            var changes = SalesmanRules.Changes(old, saved);
            if (changes != "[]")
                await ExecuteAsync("fin.sp_MasterAudit_Write", new[]
                {
                    In("@CompanyId", companyId), In("@EntityName", "Salesman"), In("@EntityId", id),
                    In("@Action", (old == null ? 'C' : old.IsActive && !saved.IsActive ? 'D' : 'U').ToString()),
                    In("@Changes", changes), In("@UserId", userId), In("@Ip", ip),
                });
            return ApiResponse<int>.Ok(id, r["Message"]?.ToString() ?? "");
        });
    }
}
