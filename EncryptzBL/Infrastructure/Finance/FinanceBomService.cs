using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Masters › BOM (page 42), of the tenant; the costs shown are those of the caller's branch.</summary>
    public interface IFinanceBomService
    {
        Task<ApiResponse<BomPageDto>> List(int companyId, int locationId, BomListQueryDto q, bool showValue);
        Task<ApiResponse<List<BomItemDto>>> Items(int companyId);
        /// <summary>What one of an item costs today at the branch.</summary>
        Task<ApiResponse<BomCostDto>> Cost(int companyId, int locationId, int itemId, bool showValue);
        Task<ApiResponse<BomDto>> Get(int companyId, int locationId, int bomId, bool showValue);
        Task<ApiResponse<int>> Save(int companyId, int locationId, int userId, string? ip, BomDto dto, bool showValue);
        Task<ApiResponse<int>> SetActive(int companyId, int userId, string? ip, int bomId, BomActiveDto dto);
        Task<ApiResponse<List<FinanceAuditDto>>> History(int companyId, int bomId);
        /// <summary>Fill from BOM: the items with an active BOM.</summary>
        Task<ApiResponse<List<BomRowDto>>> Usable(int companyId, int locationId);
        /// <summary>Fill from BOM: the active BOM of an item, with the costs of a day.</summary>
        Task<ApiResponse<BomDto>> OfItem(int companyId, int locationId, int itemId, DateTime? asOn, bool showValue);
    }

    /// <summary>On the company database (ProjectDB/107_Finance_Bom.sql). Every save writes fin.MasterAudit (entity Bom), without amounts.</summary>
    public sealed class FinanceBomService : BaseRepository, IFinanceBomService
    {
        public const string NotFound = "BOM not found.";
        private const int MaxUsable = 5000;

        private readonly IFinanceStockCostingService _costing;

        public FinanceBomService(DbHelper db, IFinanceStockCostingService costing) : base(db) { _costing = costing; }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);
        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("This item already has a BOM. Open it and change it."); }
        }

        /// <summary>Costs the items that wait (5 seconds at most); a lock or a timeout must not close the page.</summary>
        private async Task RunCosts(int companyId, int locationId)
        {
            try { await _costing.RunPending(companyId, locationId, FinanceStockReportService.CostWait); }
            catch (SqlException ex) when (ex.Number is 1205 or 1222 or -2) { }
        }

        private Task<List<BomRowDto>> Rows(int companyId, int locationId, bool showInactive, bool onlyUsable, string? search, bool withCost, int skip, int take)
            => GetListAsync<BomRowDto>("fin.sp_Bom_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@AsOn", Today()), In("@ShowInactive", showInactive), In("@OnlyUsable", onlyUsable),
                In("@Search", search), In("@WithCost", withCost), In("@Skip", skip), In("@Take", take),
            });

        public Task<ApiResponse<BomPageDto>> List(int companyId, int locationId, BomListQueryDto q, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<BomPageDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new BomListQueryDto();
            if (showValue && q.Skip <= 0) await RunCosts(companyId, locationId);
            var take = Math.Clamp(q.Take, 1, 1000);
            var rows = await Rows(companyId, locationId, q.ShowInactive, false, q.Search?.Trim(), showValue, Math.Max(0, q.Skip), take);
            return ApiResponse<BomPageDto>.Ok(new BomPageDto { ShowValue = showValue, HasMore = rows.Count > take, Rows = rows.Take(take).ToList() });
        });

        public Task<ApiResponse<List<BomRowDto>>> Usable(int companyId, int locationId) => Guard(async () =>
            ApiResponse<List<BomRowDto>>.Ok((await Rows(companyId, locationId, false, true, null, false, 0, MaxUsable)).Take(MaxUsable).ToList()));

        public Task<ApiResponse<List<BomItemDto>>> Items(int companyId) => Guard(async () =>
            ApiResponse<List<BomItemDto>>.Ok(await GetListAsync<BomItemDto>("fin.sp_Bom_Items", new[] { In("@CompanyId", companyId) })));

        public Task<ApiResponse<BomCostDto>> Cost(int companyId, int locationId, int itemId, bool showValue) => Guard(async () =>
        {
            if (!showValue) return ApiResponse<BomCostDto>.Ok(new BomCostDto { ItemId = itemId });
            var rows = await GetListAsync<BomCostDto>("fin.sp_Bom_Cost", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@AsOn", Today()), In("@ItemId", itemId) });
            return rows.FirstOrDefault() is { } c ? ApiResponse<BomCostDto>.Ok(c) : ApiResponse<BomCostDto>.Fail("Item not found.");
        });

        private async Task<BomDto?> Read(int companyId, int locationId, int? bomId, int? itemId, DateTime asOn, bool withCost)
        {
            var ds = await GetDataSetAsync("fin.sp_Bom_Get", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@BomId", bomId), In("@ItemId", itemId), In("@AsOn", asOn.Date), In("@WithCost", withCost),
            });
            var b = ds.Tables[0].ToList<BomDto>().FirstOrDefault();
            if (b == null) return null;
            var lines = ds.Tables[1].ToList<BomLineDto>();
            b.Components = lines.Where(l => l.Side == 1).ToList();
            b.ByProducts = lines.Where(l => l.Side == 2).ToList();
            b.Extras = ds.Tables[2].ToList<BomExtraDto>();
            return b;
        }

        private static ApiResponse<BomDto> Shown(BomDto b, bool showValue)
        {
            b.ShowValue = showValue;
            if (!showValue) BomRules.HideCosts(b);
            return ApiResponse<BomDto>.Ok(b);
        }

        public Task<ApiResponse<BomDto>> Get(int companyId, int locationId, int bomId, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<BomDto>.Fail(FinanceVoucherService.NoBranch);
            if (showValue) await RunCosts(companyId, locationId);
            var b = await Read(companyId, locationId, bomId, null, Today(), showValue);
            return b == null ? ApiResponse<BomDto>.Fail(NotFound) : Shown(b, showValue);
        });

        public Task<ApiResponse<BomDto>> OfItem(int companyId, int locationId, int itemId, DateTime? asOn, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<BomDto>.Fail(FinanceVoucherService.NoBranch);
            var on = asOn is { Year: >= 2000 and <= 2200 } d ? d.Date : Today();
            var b = itemId > 0 ? await Read(companyId, locationId, null, itemId, on, showValue) : null;
            return b is not { IsActive: true, ItemUsable: true } ? ApiResponse<BomDto>.Fail("This item has no active BOM.") : Shown(b, showValue);
        });

        public Task<ApiResponse<int>> Save(int companyId, int locationId, int userId, string? ip, BomDto dto, bool showValue) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            var old = dto.BomId > 0 ? await Read(companyId, locationId, dto.BomId, null, Today(), false) : null;
            if (dto.BomId > 0 && old == null) return ApiResponse<int>.Fail(NotFound);
            if (!showValue) BomRules.KeepCosts(dto, old);
            if (BomRules.Prepare(dto, showValue) is { } problem) return ApiResponse<int>.Fail(problem);
            var saved = await Saved("fin.sp_Bom_Save", new[]
            {
                In("@CompanyId", companyId), In("@BomId", Math.Max(0, dto.BomId)), In("@Version", dto.Version), In("@ItemId", dto.ItemId), In("@Qty", dto.Qty), In("@Note", dto.Note),
                In("@Lines", BomRules.LinesJson(dto)), In("@Extras", BomRules.ExtrasJson(dto)), In("@UserId", userId),
            });
            if (!saved.Success) return saved;
            // as saved: the names and units of the items, not what the browser sent
            var now = await Read(companyId, locationId, saved.Data, null, Today(), false);
            if (now != null) await Audit(companyId, saved.Data, old == null ? 'C' : 'U', BomRules.Changes(old, now), userId, ip);
            return saved;
        });

        public Task<ApiResponse<int>> SetActive(int companyId, int userId, string? ip, int bomId, BomActiveDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            var saved = await Saved("fin.sp_Bom_SetActive", new[]
            {
                In("@CompanyId", companyId), In("@BomId", bomId), In("@Version", dto.Version), In("@IsActive", dto.IsActive), In("@UserId", userId),
            });
            if (saved.Success) await Audit(companyId, bomId, dto.IsActive ? 'U' : 'D', FinanceRules.Changes(new (string, object?, object?)[] { ("Active", !dto.IsActive, dto.IsActive) }), userId, ip);
            return saved;
        });

        private async Task<ApiResponse<int>> Saved(string procedure, SqlParameter[] parameters)
        {
            var dt = await GetDataTableAsync(procedure, parameters);
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            return Convert.ToBoolean(r["Success"]) ? ApiResponse<int>.Ok(Convert.ToInt32(r["Id"]), r["Message"]?.ToString() ?? "") : ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "");
        }

        private Task Audit(int companyId, int id, char action, string changes, int userId, string? ip)
            => changes == "[]" ? Task.CompletedTask : ExecuteAsync("fin.sp_MasterAudit_Write", new[]
            {
                In("@CompanyId", companyId), In("@EntityName", BomRules.Entity), In("@EntityId", id), In("@Action", action.ToString()), In("@Changes", changes), In("@UserId", userId), In("@Ip", ip),
            });

        public Task<ApiResponse<List<FinanceAuditDto>>> History(int companyId, int bomId) => Guard(async () =>
            ApiResponse<List<FinanceAuditDto>>.Ok(await GetListAsync<FinanceAuditDto>("fin.sp_MasterAudit_List", new[]
            {
                In("@CompanyId", companyId), In("@EntityName", BomRules.Entity), In("@EntityId", bomId), In("@Top", 200),
            })));
    }
}
