using System.Data;
using System.Globalization;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using EncryptzBL.Infrastructure.Platform;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Masters › Items (page 23).</summary>
    public interface IFinanceItemService
    {
        Task<ApiResponse<ItemPageDto>> Page(int companyId, int userId);
        Task<ApiResponse<ItemListDto>> List(int companyId, ItemListQuery query);
        Task<ApiResponse<ItemDetailDto>> Get(int companyId, int itemId);
        /// <summary>The stock left, in words, asked before it is deactivated; empty when none.</summary>
        Task<ApiResponse<string>> InUse(int companyId, int id);
        Task<ApiResponse<int>> Save(int companyId, int userId, string? ip, ItemDto dto);
        Task<ApiResponse<int>> SaveGroup(int companyId, int userId, string? ip, ItemGroupDto dto);
        Task<ApiResponse<ItemErpSummaryDto>> ErpSummary(int companyId);
        Task<ApiResponse<ItemFromErpResultDto>> FromErp(int companyId, int userId);
        Task<ApiResponse<ItemLinkDto?>> Link(int companyId, int? productMasterId, int? sparePartId);
        /// <summary>The rates of an HSN today when it has more than one (the item form offers them); empty otherwise.</summary>
        Task<ApiResponse<List<ItemGstOptionDto>>> GstOptions(int companyId, string? code);
    }

    /// <summary>
    /// On the company database (ProjectDB/86_Finance_Items.sql). GST is never stored on the item: it is read from
    /// the tenant's HSN list (standard or own, IFinanceHsnService) for the date. The GST % of a linked product /
    /// spare part is written from it (fin.sp_Item_SetErpGst), so the old screens show the same rate.
    /// Every save writes fin.MasterAudit (entity Item / ItemGroup).
    /// </summary>
    public sealed class FinanceItemService : BaseRepository, IFinanceItemService
    {
        private readonly IFinanceHsnService _hsn;

        public FinanceItemService(DbHelper db, IFinanceHsnService hsn) : base(db) { _hsn = hsn; }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("That name, code or barcode is already used by another item."); }
        }

        private async Task<Dictionary<string, string>> Settings(int companyId)
        {
            var dt = await GetDataTableAsync("fin.sp_Settings_Get", new[] { In("@CompanyId", companyId), In("@LocationId", 0) });
            var map = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (DataRow r in dt.Rows) map[r["SettingKey"]?.ToString() ?? ""] = r["SettingValue"]?.ToString() ?? "";
            return map;
        }

        public Task<ApiResponse<string>> InUse(int companyId, int id) => Guard(async () => ApiResponse<string>.Ok(InUseRules.Text(InUseRules.Item,
            await GetListAsync<InUseRow>("fin.sp_Master_InUse", new[] { In("@CompanyId", companyId), In("@Kind", InUseRules.Item), In("@Id", id) }))));

        public Task<ApiResponse<ItemPageDto>> Page(int companyId, int userId) => Guard(async () =>
        {
            await ExecuteAsync("fin.sp_EnsureUnitDefaults", new[] { In("@CompanyId", companyId), In("@UserId", userId) });
            var s = await Settings(companyId);
            var page = new ItemPageDto
            {
                Groups = await Groups(companyId),
                Units = await GetListAsync<ItemUnitOptionDto>("fin.sp_Unit_List", new[] { In("@CompanyId", companyId) }),
                Costing = s.GetValueOrDefault("Stock.Costing") is "FIFO" ? "FIFO" : "Average",
                Negative = s.GetValueOrDefault("Stock.Negative") is "Allow" or "Block" ? s["Stock.Negative"] : "Warn",
                TrackingAllowed = s.GetValueOrDefault("Stock.TrackingAllowed", "1") != "0",
                HsnMode = HsnRules.Mode(s.GetValueOrDefault("Gst.HsnList")),
            };
            return ApiResponse<ItemPageDto>.Ok(page);
        });

        private Task<List<ItemGroupDto>> Groups(int companyId)
            => GetListAsync<ItemGroupDto>("fin.sp_ItemGroup_List", new[] { In("@CompanyId", companyId) });

        public Task<ApiResponse<ItemListDto>> List(int companyId, ItemListQuery q) => Guard(async () =>
        {
            q ??= new ItemListQuery();
            var ds = await GetDataSetAsync("fin.sp_Item_List", new[]
            {
                In("@CompanyId", companyId), In("@Kind", q.Kind is 1 or 2 ? q.Kind : null),
                In("@Source", q.Source is "P" or "S" or "F" ? q.Source : null), In("@GroupId", q.GroupId is >= 0 ? q.GroupId : null),
                In("@Find", string.IsNullOrWhiteSpace(q.Find) ? null : q.Find.Trim()), In("@ShowInactive", q.ShowInactive),
                In("@Skip", Math.Max(0, q.Skip)), In("@Take", q.Take is >= 1 and <= 500 ? q.Take : 100),
            });
            var list = new ItemListDto
            {
                Counts = ds.Tables[0].ToList<ItemCountsDto>().FirstOrDefault() ?? new ItemCountsDto(),
                Rows = ds.Tables.Count > 1 ? ds.Tables[1].ToList<ItemListRowDto>() : new List<ItemListRowDto>(),
            };
            list.Total = list.Rows.FirstOrDefault()?.Total ?? 0;

            var rates = await _hsn.RatesFor(companyId, list.Rows.Select(r => r.HsnCode!).Where(c => c != null));
            var choices = await Choices(companyId, list.Rows.Select(r => r.ItemId));
            foreach (var r in list.Rows)
            {
                var row = r.HsnCode == null ? null : rates.GetValueOrDefault(r.HsnCode);
                r.GstText = ItemRules.GstText(r.Taxability, r.HsnCode, row);
                r.GstMulti = r.Taxability == 1 && row?.MinRate != null && row.MinRate != row.MaxRate;
                r.GstRateChoice = r.GstMulti && choices.TryGetValue(r.ItemId, out var ch) ? ch : null;
            }
            // the linked products / spare parts on this page take today's rate (cheap: only rows that differ change)
            if (list.Rows.Any(r => r.ProductMasterId != null || r.SparePartId != null)) await SetErpGst(companyId, rates, null);
            return ApiResponse<ItemListDto>.Ok(list);
        });

        private async Task SetErpGst(int companyId, Dictionary<string, HsnListRowDto> rates, int? itemId)
        {
            var single = rates.Values.Select(r => new { code = r.Code, rate = ItemRules.SingleRate(r) }).Where(x => x.rate != null).ToList();
            if (single.Count > 0)
                await ExecuteAsync("fin.sp_Item_SetErpGst", new[] { In("@CompanyId", companyId), In("@Rates", JsonSerializer.Serialize(single)), In("@ItemId", itemId) });
            // codes with more than one rate: the rate chosen on the item (ProjectDB 89)
            try { await ExecuteAsync("fin.sp_Item_SetErpGstChosen", new[] { In("@CompanyId", companyId), In("@ItemId", itemId) }); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { }
        }

        /// <summary>The rates chosen on these items (ProjectDB 89); empty before it.</summary>
        private async Task<Dictionary<int, decimal>> Choices(int companyId, IEnumerable<int> itemIds)
        {
            var ids = itemIds.Distinct().ToList();
            if (ids.Count == 0) return new();
            try
            {
                var dt = await GetDataTableAsync("fin.sp_Item_GstChoices", new[] { In("@CompanyId", companyId), In("@ItemIds", JsonSerializer.Serialize(ids)) });
                return dt.AsEnumerable().ToDictionary(r => Convert.ToInt32(r["ItemId"]), r => Convert.ToDecimal(r["GstRateChoice"]));
            }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return new(); }
        }

        /// <summary>Today's rates of a code to choose from (empty when it has one rate).</summary>
        private async Task<List<ItemGstOptionDto>> Options(int companyId, string? code)
        {
            if (string.IsNullOrWhiteSpace(code)) return new();
            try
            {
                var rows = await _hsn.RatesOn(companyId, new[] { code }, HsnStandardService.Today());
                return ItemRules.GstOptions(rows.GetValueOrDefault(code) ?? new List<HsnRateDto>());
            }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return new(); }
        }

        public Task<ApiResponse<List<ItemGstOptionDto>>> GstOptions(int companyId, string? code) => Guard(async () =>
            ApiResponse<List<ItemGstOptionDto>>.Ok(await Options(companyId, code?.Trim())));

        /// <summary>The item's opening stock per branch; empty before ProjectDB 88.</summary>
        private async Task<List<ItemStockUseDto>> StockUse(int companyId, int itemId)
        {
            try { return await GetListAsync<ItemStockUseDto>("fin.sp_Item_StockOpeningUse", new[] { In("@CompanyId", companyId), In("@ItemId", itemId) }); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return new(); }
        }

        private async Task<ItemDto?> Read(int companyId, int itemId)
        {
            var ds = await GetDataSetAsync("fin.sp_Item_Get", new[] { In("@CompanyId", companyId), In("@ItemId", itemId) });
            var item = ds.Tables[0].ToList<ItemDto>().FirstOrDefault();
            if (item != null && ds.Tables.Count > 1) item.Units = ds.Tables[1].ToList<ItemUnitDto>();
            if (item != null) item.GstRateChoice = (await Choices(companyId, new[] { item.ItemId })).TryGetValue(item.ItemId, out var c) ? c : null;
            if (item != null)
            {
                // the months of warranty (ProjectDB 114); none before it
                try
                {
                    var w = (await GetListAsync<ItemWarrantyRow>("fin.sp_Item_Warranty", new[] { In("@CompanyId", companyId), In("@ItemId", itemId) })).FirstOrDefault();
                    (item.WarrantyMonths, item.LinkWarrantyMonths) = (w?.WarrantyMonths, w?.LinkWarrantyMonths);
                }
                catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { }
            }
            return item;
        }

        public Task<ApiResponse<ItemDetailDto>> Get(int companyId, int itemId) => Guard(async () =>
        {
            var item = await Read(companyId, itemId);
            if (item == null) return ApiResponse<ItemDetailDto>.Fail("Item not found.");
            var detail = new ItemDetailDto { Item = item, Stock = await StockUse(companyId, itemId) };
            if (item.HsnCode != null)
            {
                var row = (await _hsn.RatesFor(companyId, new[] { item.HsnCode })).GetValueOrDefault(item.HsnCode);
                detail.HsnDescription = row?.Description;
                if (row?.ComingFrom is { } from) detail.GstComing = "A change from " + from.ToString("dd-MM-yyyy", CultureInfo.InvariantCulture);
                detail.GstText = ItemRules.GstText(item.Taxability, item.HsnCode, row);
                if (item.Taxability == 1) detail.GstOptions = await Options(companyId, item.HsnCode);
                if (detail.GstOptions.Count == 0) item.GstRateChoice = null;
            }
            else detail.GstText = ItemRules.GstText(item.Taxability, null, null);
            return ApiResponse<ItemDetailDto>.Ok(detail);
        });

        /// <summary>The BOMs an item is on; none where script 107 has not run yet.</summary>
        private async Task<List<string>> BomsWith(int companyId, int itemId)
        {
            try
            {
                var dt = await GetDataTableAsync("fin.sp_Bom_UsedBy", new[] { In("@CompanyId", companyId), In("@ItemId", itemId) });
                return dt.Rows.Cast<DataRow>().Select(r => r["Name"]?.ToString() ?? "").ToList();
            }
            catch (SqlException ex) when (ex.Number == 2812) { return new List<string>(); }
        }

        public Task<ApiResponse<int>> Save(int companyId, int userId, string? ip, ItemDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            if (ItemRules.Prepare(dto) is { } problem) return ApiResponse<int>.Fail(problem);

            Dictionary<string, HsnListRowDto> rates = new();
            if (dto.HsnCode != null)
            {
                rates = await _hsn.RatesFor(companyId, new[] { dto.HsnCode });
                if (!rates.ContainsKey(dto.HsnCode)) return ApiResponse<int>.Fail($"HSN/SAC {dto.HsnCode} is not in your HSN list.");
            }
            if (ItemRules.RateChoiceProblem(dto, await Options(companyId, dto.HsnCode)) is { } rateProblem) return ApiResponse<int>.Fail(rateProblem);

            ItemDto? old = null;
            if (dto.ItemId > 0)
            {
                old = await Read(companyId, dto.ItemId);
                if (old == null) return ApiResponse<int>.Fail("Item not found.");
                if (StockOpeningRules.ItemLockProblem(old, dto, await StockUse(companyId, dto.ItemId)) is { } locked)
                    return ApiResponse<int>.Fail(locked);
                if (BomRules.ItemChanges(old, dto) && BomRules.ItemLockProblem(await BomsWith(companyId, dto.ItemId)) is { } onBom)
                    return ApiResponse<int>.Fail(onBom);
            }
            else dto.IsActive = true;

            var units = JsonSerializer.Serialize(dto.Units.Select(u => new { unitId = u.UnitId, factor = u.Factor, purchase = u.IsPurchaseDefault, sales = u.IsSalesDefault }));
            var dt = await GetDataTableAsync("fin.sp_Item_Save", new[]
            {
                In("@CompanyId", companyId), In("@ItemId", dto.ItemId), In("@Version", dto.Version), In("@Kind", dto.Kind), In("@Name", dto.Name),
                In("@Code", dto.Code), In("@Barcode", dto.Barcode), In("@ItemGroupId", dto.ItemGroupId), In("@Description", dto.Description),
                In("@BaseUnitId", dto.BaseUnitId), In("@ReportUnitId", dto.ReportUnitId), In("@HsnCode", dto.HsnCode), In("@Taxability", dto.Taxability),
                In("@ItcType", dto.ItcType), In("@MaintainStock", dto.MaintainStock), In("@Costing", dto.Costing), In("@TrackBatch", dto.TrackBatch),
                In("@TrackExpiry", dto.TrackExpiry), In("@TrackSerial", dto.TrackSerial), In("@NegativeStock", dto.NegativeStock),
                In("@ReorderLevel", dto.ReorderLevel), In("@MinOrderQty", dto.MinOrderQty), In("@PurchaseRate", dto.PurchaseRate),
                In("@SalesRate", dto.SalesRate), In("@Mrp", dto.Mrp), In("@RatesIncludeGst", dto.RatesIncludeGst), In("@IsActive", dto.IsActive),
                In("@Units", units), In("@UserId", userId),
            });
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail("Could not save. Please try again");
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "");
            var id = Convert.ToInt32(r["Id"]);
            try { await ExecuteAsync("fin.sp_Item_SetGstChoice", new[] { In("@CompanyId", companyId), In("@ItemId", id), In("@Rate", dto.GstRateChoice) }); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { }

            try { await ExecuteAsync("fin.sp_Item_SetWarranty", new[] { In("@CompanyId", companyId), In("@ItemId", id), In("@Months", dto.WarrantyMonths) }); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { }

            var saved = await Read(companyId, id) ?? dto;
            var unitNames = (await GetListAsync<ItemUnitOptionDto>("fin.sp_Unit_List", new[] { In("@CompanyId", companyId) }))
                .ToDictionary(u => u.UnitId, u => u.Symbol);
            string? UnitName(int? uid) => uid is { } u ? unitNames.GetValueOrDefault(u) : null;
            await Audit(companyId, "Item", id, old == null ? 'C' : old.IsActive && !saved.IsActive ? 'D' : 'U',
                ItemRules.Changes(old, saved, UnitName), userId, ip);
            if (saved.ProductMasterId != null || saved.SparePartId != null)
            {
                if (saved.HsnCode != null) await SetErpGst(companyId, rates, id);
            }
            return ApiResponse<int>.Ok(id, r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<int>> SaveGroup(int companyId, int userId, string? ip, ItemGroupDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            dto.Name = (dto.Name ?? "").Trim();
            if (dto.Name.Length == 0) return ApiResponse<int>.Fail("Enter the group name.");
            if (dto.Name.Length > ItemRules.GroupNameMax) return ApiResponse<int>.Fail($"The group name is at most {ItemRules.GroupNameMax} characters.");
            if (InputSanitizer.Validate(("Group name", dto.Name)) is { } markup) return ApiResponse<int>.Fail(markup);

            var before = await Groups(companyId);
            var old = dto.ItemGroupId > 0 ? before.FirstOrDefault(g => g.ItemGroupId == dto.ItemGroupId) : null;
            if (dto.ItemGroupId > 0 && old == null) return ApiResponse<int>.Fail("Group not found.");

            var dt = await GetDataTableAsync("fin.sp_ItemGroup_Save", new[]
            {
                In("@CompanyId", companyId), In("@ItemGroupId", dto.ItemGroupId), In("@Version", dto.Version), In("@ParentId", dto.ParentId),
                In("@Name", dto.Name), In("@IsActive", dto.ItemGroupId > 0 ? dto.IsActive : true), In("@UserId", userId),
            });
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "");
            var id = Convert.ToInt32(r["Id"]);
            var saved = (await Groups(companyId)).FirstOrDefault(g => g.ItemGroupId == id) ?? dto;
            await Audit(companyId, "ItemGroup", id, old == null ? 'C' : old.IsActive && !saved.IsActive ? 'D' : 'U', FinanceRules.Changes(new (string, object?, object?)[]
            {
                ("Name", old?.Name, saved.Name),
                ("Under", old == null ? null : old.ParentName ?? "Primary", saved.ParentName ?? "Primary"),
                ("Active", old?.IsActive, saved.IsActive),
            }), userId, ip);
            return ApiResponse<int>.Ok(id, r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<ItemErpSummaryDto>> ErpSummary(int companyId) => Guard(async () =>
            ApiResponse<ItemErpSummaryDto>.Ok((await GetListAsync<ItemErpSummaryDto>("fin.sp_Item_ErpSummary", new[] { In("@CompanyId", companyId) })).FirstOrDefault()
                                              ?? new ItemErpSummaryDto()));

        public Task<ApiResponse<ItemFromErpResultDto>> FromErp(int companyId, int userId) => Guard(async () =>
        {
            await ExecuteAsync("fin.sp_EnsureUnitDefaults", new[] { In("@CompanyId", companyId), In("@UserId", userId) });
            var dt = await GetDataTableAsync("fin.sp_Item_FromErp", new[] { In("@CompanyId", companyId), In("@UserId", userId) });
            var made = dt.Rows.Count > 0 ? Convert.ToInt32(dt.Rows[0]["Made"]) : 0;

            // the GST % of every linked product / spare part from its HSN, as of today
            var codes = await GetDataTableByQueryAsync(
                "SELECT DISTINCT HsnCode FROM fin.Item WHERE CompanyId = @CompanyId AND HsnCode IS NOT NULL AND (ProductMasterId IS NOT NULL OR SparePartId IS NOT NULL)",
                new[] { In("@CompanyId", companyId) });
            var list = codes.Rows.Cast<DataRow>().Select(x => x["HsnCode"].ToString()!).ToList();
            for (var i = 0; i < list.Count; i += 500)
                await SetErpGst(companyId, await _hsn.RatesFor(companyId, list.Skip(i).Take(500)), null);

            var summary = (await ErpSummary(companyId)).Data ?? new ItemErpSummaryDto();
            return ApiResponse<ItemFromErpResultDto>.Ok(new ItemFromErpResultDto { Made = made, Summary = summary },
                made == 0 ? "Every product and spare part already has an item." : $"{made} item(s) made.");
        });

        public Task<ApiResponse<ItemLinkDto?>> Link(int companyId, int? productMasterId, int? sparePartId) => Guard(async () =>
        {
            if (productMasterId is not > 0 && sparePartId is not > 0) return ApiResponse<ItemLinkDto?>.Ok(null);
            var s = await Settings(companyId);
            if (s.GetValueOrDefault("Finance.Enabled") != "1") return ApiResponse<ItemLinkDto?>.Ok(null);
            var link = (await GetListAsync<ItemLinkDto>("fin.sp_Item_Link", new[]
            {
                In("@CompanyId", companyId), In("@ProductMasterId", productMasterId is > 0 ? productMasterId : null),
                In("@SparePartId", sparePartId is > 0 ? sparePartId : null),
            })).FirstOrDefault();
            if (link?.HsnCode != null)
                link.GstText = ItemRules.GstText(link.Taxability, link.HsnCode, (await _hsn.RatesFor(companyId, new[] { link.HsnCode })).GetValueOrDefault(link.HsnCode));
            else if (link != null) link.GstText = ItemRules.GstText(link.Taxability, null, null);
            return ApiResponse<ItemLinkDto?>.Ok(link);
        });

        private Task Audit(int companyId, string entity, int id, char action, string changes, int userId, string? ip)
            => changes == "[]" ? Task.CompletedTask : ExecuteAsync("fin.sp_MasterAudit_Write", new[]
            {
                In("@CompanyId", companyId), In("@EntityName", entity), In("@EntityId", id), In("@Action", action.ToString()),
                In("@Changes", changes), In("@UserId", userId), In("@Ip", ip),
            });
    }
}
