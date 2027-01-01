using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Masters › Item Groups and Price Lists (page 24).</summary>
    public interface IFinancePriceListService
    {
        Task<ApiResponse<ItemGroupTreeDto>> GroupTree(int companyId);
        Task<ApiResponse<PriceListPageDto>> Page(int companyId);
        Task<ApiResponse<int>> Save(int companyId, int userId, string? ip, PriceListDto dto);
        Task<ApiResponse<PriceRateGridDto>> Rates(int companyId, int priceListId, PriceRateQuery query);
        Task<ApiResponse<int>> SaveRates(int companyId, int userId, string? ip, int priceListId, PriceRateSaveDto dto);
        Task<ApiResponse<List<PriceFillRowDto>>> Fill(int companyId, int priceListId, PriceFillDto dto);
        Task<ApiResponse<List<PriceImportRowDto>>> ImportCheck(int companyId, int priceListId, PriceImportDto dto);
        Task<ApiResponse<PriceForDto>> PriceFor(int companyId, int itemId, int? ledgerId, int? locationId, DateTime? date, decimal? qty);
    }

    /// <summary>
    /// On the company database (ProjectDB/87_Finance_Item_Groups_Price_Lists.sql). A new rate is a new row from its
    /// date, so a voucher of an older date keeps its rate. Every list save and rate save writes fin.MasterAudit (PriceList).
    /// </summary>
    public sealed class FinancePriceListService : BaseRepository, IFinancePriceListService
    {
        private const string Fmt = "dd-MM-yyyy";

        public FinancePriceListService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);
        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("That name is already used by another price list."); }
        }

        public Task<ApiResponse<ItemGroupTreeDto>> GroupTree(int companyId) => Guard(async () =>
        {
            var ds = await GetDataSetAsync("fin.sp_ItemGroup_Tree", new[] { In("@CompanyId", companyId) });
            var tree = new ItemGroupTreeDto { Groups = ds.Tables[0].ToList<ItemGroupTreeRowDto>() };
            if (ds.Tables.Count > 1 && ds.Tables[1].Rows.Count > 0) tree.PrimaryCount = Convert.ToInt32(ds.Tables[1].Rows[0]["PrimaryCount"]);
            return ApiResponse<ItemGroupTreeDto>.Ok(tree);
        });

        private Task<List<PriceListDto>> Lists(int companyId)
            => GetListAsync<PriceListDto>("fin.sp_PriceList_List", new[] { In("@CompanyId", companyId) });

        public Task<ApiResponse<PriceListPageDto>> Page(int companyId) => Guard(async () =>
        {
            var branches = await GetListAsync<FinanceBranchDto>("fin.sp_Branch_List", new[] { In("@CompanyId", companyId) });
            return ApiResponse<PriceListPageDto>.Ok(new PriceListPageDto
            {
                Lists = await Lists(companyId),
                Branches = branches.Where(b => b.IsActive).Select(b => new PriceListBranchDto { LocationId = b.LocationId, LocationName = b.LocationName }).ToList(),
                Groups = await GetListAsync<ItemGroupDto>("fin.sp_ItemGroup_List", new[] { In("@CompanyId", companyId) }),
            });
        });

        public Task<ApiResponse<int>> Save(int companyId, int userId, string? ip, PriceListDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            if (dto.PriceListId <= 0) { dto.PriceListId = 0; dto.IsActive = true; }
            if (PriceListRules.Prepare(dto) is { } problem) return ApiResponse<int>.Fail(problem);
            var before = await Lists(companyId);
            var old = dto.PriceListId > 0 ? before.FirstOrDefault(p => p.PriceListId == dto.PriceListId) : null;
            if (dto.PriceListId > 0 && old == null) return ApiResponse<int>.Fail("Price list not found.");

            var dt = await GetDataTableAsync("fin.sp_PriceList_Save", new[]
            {
                In("@CompanyId", companyId), In("@PriceListId", dto.PriceListId), In("@Version", dto.Version), In("@Name", dto.Name),
                In("@LocationId", dto.LocationId), In("@RatesIncludeGst", dto.RatesIncludeGst), In("@IsDefault", dto.IsDefault),
                In("@IsActive", dto.IsActive), In("@UserId", userId),
            });
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "");
            var id = Convert.ToInt32(r["Id"]);
            var after = await Lists(companyId);
            var saved = after.FirstOrDefault(p => p.PriceListId == id) ?? dto;
            await Audit(companyId, "PriceList", id, old == null ? 'C' : old.IsActive && !saved.IsActive ? 'D' : 'U', PriceListRules.Changes(old, saved), userId, ip);
            // the list that stopped being the default
            if (saved.IsDefault)
                foreach (var was in before.Where(p => p.IsDefault && p.PriceListId != id))
                    await Audit(companyId, "PriceList", was.PriceListId, 'U', FinanceRules.Changes(new (string, object?, object?)[] { ("Default", true, false) }), userId, ip);
            return ApiResponse<int>.Ok(id, r["Message"]?.ToString() ?? "");
        });

        private async Task<List<PriceRateRowDto>> Grid(int companyId, int priceListId, DateTime asOn, int? groupId, string? find, int skip, int take, bool withRate = false)
        {
            var args = new List<SqlParameter>
            {
                In("@CompanyId", companyId), In("@PriceListId", priceListId), In("@AsOn", asOn.Date),
                In("@GroupId", groupId is >= 0 ? groupId : null), In("@Find", string.IsNullOrWhiteSpace(find) ? null : find.Trim()),
                In("@Skip", Math.Max(0, skip)), In("@Take", take),
            };
            if (withRate) args.Add(In("@WithRate", true));   // only then: a database without ProjectDB 90 still answers the plain grid
            var rows = await GetListAsync<PriceRateRowDto>("fin.sp_PriceListRate_Grid", args.ToArray());
            foreach (var row in rows)
            {
                if (string.IsNullOrEmpty(row.Slabs)) continue;
                row.SlabList = JsonSerializer.Deserialize<List<PriceSlabDto>>(row.Slabs, new JsonSerializerOptions { PropertyNameCaseInsensitive = true }) ?? new();
                row.Slabs = null;
            }
            return rows;
        }

        private async Task<bool> ListExists(int companyId, int priceListId)
            => (await Lists(companyId)).Any(p => p.PriceListId == priceListId);

        public Task<ApiResponse<PriceRateGridDto>> Rates(int companyId, int priceListId, PriceRateQuery q) => Guard(async () =>
        {
            q ??= new PriceRateQuery();
            if (!await ListExists(companyId, priceListId)) return ApiResponse<PriceRateGridDto>.Fail("Price list not found.");
            var rows = await Grid(companyId, priceListId, q.AsOn ?? Today(), q.GroupId, q.Find, q.Skip, q.Take is >= 1 and <= 2000 ? q.Take : 200, q.WithRate);
            return ApiResponse<PriceRateGridDto>.Ok(new PriceRateGridDto { Rows = rows, Total = rows.FirstOrDefault()?.Total ?? 0 });
        });

        public Task<ApiResponse<int>> SaveRates(int companyId, int userId, string? ip, int priceListId, PriceRateSaveDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<int>.Fail("Nothing to save.");
            if (PriceListRules.PrepareRows(dto) is { } problem) return ApiResponse<int>.Fail(problem);
            var rows = JsonSerializer.Serialize(dto.Rows.Select(r => new { itemId = r.ItemId, fromQty = r.FromQty, rate = r.Rate, discountPct = r.DiscountPct }));
            var dt = await GetDataTableAsync("fin.sp_PriceListRate_Save", new[]
            {
                In("@CompanyId", companyId), In("@PriceListId", priceListId), In("@FromDate", dto.FromDate!.Value.Date), In("@Rows", rows), In("@UserId", userId),
            });
            var r = dt.Rows[0];
            if (Convert.ToInt32(r["Success"]) != 1) return ApiResponse<int>.Fail(r["Message"]?.ToString() ?? "");
            var n = Convert.ToInt32(r["Id"]);
            var cleared = dto.Rows.Count(x => x.Rate == null && x.DiscountPct == null);
            var text = $"{n} {(n == 1 ? "rate" : "rates")} from {dto.FromDate.Value.ToString(Fmt)}" + (cleared > 0 ? $" ({cleared} cleared)" : "");
            await Audit(companyId, "PriceList", priceListId, 'U', FinanceRules.Changes(new (string, object?, object?)[] { ("Rates", null, text) }), userId, ip);
            return ApiResponse<int>.Ok(n, r["Message"]?.ToString() ?? "");
        });

        public Task<ApiResponse<List<PriceFillRowDto>>> Fill(int companyId, int priceListId, PriceFillDto dto) => Guard(async () =>
        {
            if (dto == null) return ApiResponse<List<PriceFillRowDto>>.Fail("Nothing to fill.");
            if (dto.Percent is < -100 or > 1000) return ApiResponse<List<PriceFillRowDto>>.Fail("The percent is -100 to 1000.");
            if (dto.Round is not (0 or 1 or 5 or 10)) dto.Round = 0;
            var lists = await Lists(companyId);
            if (!lists.Any(p => p.PriceListId == priceListId)) return ApiResponse<List<PriceFillRowDto>>.Fail("Price list not found.");
            if (dto.SourceListId == priceListId) return ApiResponse<List<PriceFillRowDto>>.Fail("Choose another list to fill from.");
            if (dto.SourceListId is > 0 && !lists.Any(p => p.PriceListId == dto.SourceListId)) return ApiResponse<List<PriceFillRowDto>>.Fail("Price list not found.");

            var asOn = dto.AsOn ?? Today();
            var target = await Grid(companyId, priceListId, asOn, dto.GroupId, dto.Find, 0, PriceListRules.MaxRows);
            Dictionary<int, decimal?> source = dto.SourceListId is > 0
                ? (await Grid(companyId, dto.SourceListId.Value, asOn, dto.GroupId, dto.Find, 0, PriceListRules.MaxRows)).ToDictionary(x => x.ItemId, x => x.Rate)
                : target.ToDictionary(x => x.ItemId, x => x.SalesRate);
            var result = new List<PriceFillRowDto>();
            foreach (var t in target)
            {
                if (dto.OnlyEmpty && t.Rate != null) continue;
                if (PriceListRules.FillRate(source.GetValueOrDefault(t.ItemId), dto.Percent, dto.Round) is not { } v || v == t.Rate) continue;
                result.Add(new PriceFillRowDto { ItemId = t.ItemId, Name = t.Name, OldRate = t.Rate, NewRate = v });
            }
            return ApiResponse<List<PriceFillRowDto>>.Ok(result, result.Count == 0 ? "No rate changes." : $"{result.Count} rate(s) to change. Check them and save.");
        });

        public Task<ApiResponse<List<PriceImportRowDto>>> ImportCheck(int companyId, int priceListId, PriceImportDto dto) => Guard(async () =>
        {
            if (dto?.Rows == null || dto.Rows.Count == 0) return ApiResponse<List<PriceImportRowDto>>.Fail("The sheet has no rows.");
            if (dto.Rows.Count > PriceListRules.MaxRows) return ApiResponse<List<PriceImportRowDto>>.Fail($"At most {PriceListRules.MaxRows} rows at a time.");
            if (!await ListExists(companyId, priceListId)) return ApiResponse<List<PriceImportRowDto>>.Fail("Price list not found.");
            var grid = await Grid(companyId, priceListId, dto.AsOn ?? Today(), null, null, 0, 100_000);
            var byCode = new Dictionary<string, (int, string, decimal?)>(StringComparer.OrdinalIgnoreCase);
            foreach (var g in grid.Where(g => !string.IsNullOrWhiteSpace(g.Code))) byCode.TryAdd(g.Code!.Trim(), (g.ItemId, g.Name, g.Rate));
            PriceListRules.CheckImport(dto.Rows, byCode);
            var ready = dto.Rows.Count(r => r.Ready);
            return ApiResponse<List<PriceImportRowDto>>.Ok(dto.Rows, $"{ready} of {dto.Rows.Count} rows are ready.");
        });

        public Task<ApiResponse<PriceForDto>> PriceFor(int companyId, int itemId, int? ledgerId, int? locationId, DateTime? date, decimal? qty) => Guard(async () =>
        {
            var p = (await GetListAsync<PriceForDto>("fin.sp_Price_For", new[]
            {
                In("@CompanyId", companyId), In("@ItemId", itemId), In("@LedgerId", ledgerId is > 0 ? ledgerId : null),
                In("@LocationId", locationId is > 0 ? locationId : null), In("@Date", (date ?? Today()).Date), In("@Qty", qty is > 0 ? qty : 1m),
            })).FirstOrDefault();
            return p == null ? ApiResponse<PriceForDto>.Fail("Item not found.") : ApiResponse<PriceForDto>.Ok(p);
        });

        private Task Audit(int companyId, string entity, int id, char action, string changes, int userId, string? ip)
            => changes == "[]" ? Task.CompletedTask : ExecuteAsync("fin.sp_MasterAudit_Write", new[]
            {
                In("@CompanyId", companyId), In("@EntityName", entity), In("@EntityId", id), In("@Action", action.ToString()),
                In("@Changes", changes), In("@UserId", userId), In("@Ip", ip),
            });
    }
}
