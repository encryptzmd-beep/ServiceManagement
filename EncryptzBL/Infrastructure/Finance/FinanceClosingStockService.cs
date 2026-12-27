using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Inventory › Closing Stock (page 38), of the caller's branch.</summary>
    public interface IFinanceClosingStockService
    {
        Task<ApiResponse<ClosingStockPageDto>> Page(int companyId, int locationId, bool showValue);
        Task<ApiResponse<ClosingStockValueDto>> Value(int companyId, int locationId, DateTime? asOn);
        Task<ApiResponse<int>> Save(int companyId, int locationId, int userId, string? ip, ClosingStockDto dto);
        Task<ApiResponse<int>> Delete(int companyId, int locationId, int userId, string? ip, int id, long version);
    }

    /// <summary>On the company database (ProjectDB/103_Finance_Closing_Stock.sql). Every change writes fin.MasterAudit (entity ClosingStock). Nothing is posted.</summary>
    public sealed class FinanceClosingStockService : BaseRepository, IFinanceClosingStockService
    {
        private readonly IFinanceStockCostingService _costing;
        public FinanceClosingStockService(DbHelper db, IFinanceStockCostingService costing) : base(db) => _costing = costing;

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("The closing stock on that date is already entered. Open it to change it."); }
        }

        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        /// <summary>Costs the items that wait (5 seconds at most); a lock or a timeout must not close the page.</summary>
        private async Task Cost(int companyId, int locationId)
        {
            try { await _costing.RunPending(companyId, locationId, FinanceStockReportService.CostWait); }
            catch (SqlException ex) when (ex.Number is 1205 or 1222 or -2) { }
        }

        private async Task<ClosingStockPageDto?> Read(int companyId, int locationId)
        {
            var ds = await GetDataSetAsync("fin.sp_ClosingStock_List", new[] { In("@CompanyId", companyId), In("@LocationId", locationId) });
            var page = ds.Tables.Count > 1 ? ds.Tables[0].ToList<ClosingStockPageDto>().FirstOrDefault() : null;
            if (page != null) page.Entries = ds.Tables[1].ToList<ClosingStockDto>();
            return page;
        }

        public Task<ApiResponse<ClosingStockPageDto>> Page(int companyId, int locationId, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<ClosingStockPageDto>.Fail(FinanceVoucherService.NoBranch);
            if (showValue) await Cost(companyId, locationId);
            var page = await Read(companyId, locationId);
            if (page == null) return ApiResponse<ClosingStockPageDto>.Fail(FinanceService.NotSetUp);
            page.ShowValue = showValue && page.HasStock;
            if (!page.ShowValue)
            {
                page.OpeningStockValue = null;
                page.Updating = 0;
                foreach (var e in page.Entries) e.StockValue = null;
            }
            return ApiResponse<ClosingStockPageDto>.Ok(page);
        });

        public Task<ApiResponse<ClosingStockValueDto>> Value(int companyId, int locationId, DateTime? asOn) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<ClosingStockValueDto>.Fail(FinanceVoucherService.NoBranch);
            if (asOn is not { } day || day.Year is < 2000 or > 2200) return ApiResponse<ClosingStockValueDto>.Fail("Enter the date.");
            await Cost(companyId, locationId);
            var row = (await GetListAsync<ClosingStockValueDto>("fin.sp_ClosingStock_Value", new[]
                { In("@CompanyId", companyId), In("@LocationId", locationId), In("@AsOn", day.Date) })).FirstOrDefault();
            return row == null ? ApiResponse<ClosingStockValueDto>.Fail(FinanceService.NotSetUp) : ApiResponse<ClosingStockValueDto>.Ok(row);
        });

        public Task<ApiResponse<int>> Save(int companyId, int locationId, int userId, string? ip, ClosingStockDto dto) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<int>.Fail(FinanceVoucherService.NoBranch);
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            if (ClosingStockRules.Prepare(dto, Today()) is { } problem) return ApiResponse<int>.Fail(problem);
            var before = await Read(companyId, locationId);
            var old = dto.ClosingStockId > 0 ? before?.Entries.FirstOrDefault(e => e.ClosingStockId == dto.ClosingStockId) : null;
            if (dto.ClosingStockId > 0 && old == null) return ApiResponse<int>.Fail("Closing stock not found.");

            var r = (await GetDataTableAsync("fin.sp_ClosingStock_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@ClosingStockId", Math.Max(0, dto.ClosingStockId)), In("@Version", dto.Version),
                In("@AsOn", dto.AsOn), In("@Amount", dto.Amount), In("@Note", dto.Note), In("@UserId", userId),
            })).Rows[0];
            if (!Convert.ToBoolean(r["Success"])) return ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "");
            var id = Convert.ToInt32(r["Id"]);
            await Audit(companyId, id, old == null ? "C" : "U", ClosingStockRules.Changes(old, dto, before?.BranchName), userId, ip);
            return ApiResponse<int>.Ok(id, r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<int>> Delete(int companyId, int locationId, int userId, string? ip, int id, long version) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<int>.Fail(FinanceVoucherService.NoBranch);
            var before = await Read(companyId, locationId);
            var old = before?.Entries.FirstOrDefault(e => e.ClosingStockId == id);
            if (old == null) return ApiResponse<int>.Fail("Closing stock not found.");
            var r = (await GetDataTableAsync("fin.sp_ClosingStock_Delete", new[]
                { In("@CompanyId", companyId), In("@LocationId", locationId), In("@ClosingStockId", id), In("@Version", version) })).Rows[0];
            if (!Convert.ToBoolean(r["Success"])) return ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "");
            await Audit(companyId, id, "D", ClosingStockRules.Changes(old, null, before!.BranchName), userId, ip);
            return ApiResponse<int>.Ok(id, r["Message"]?.ToString() ?? "");
        });

        private Task Audit(int companyId, int id, string action, string changes, int userId, string? ip)
            => changes == "[]" ? Task.CompletedTask : ExecuteAsync("fin.sp_MasterAudit_Write", new[]
            {
                In("@CompanyId", companyId), In("@EntityName", ClosingStockRules.AuditEntity), In("@EntityId", id), In("@Action", action),
                In("@Changes", changes), In("@UserId", userId), In("@Ip", ip),
            });
    }
}
