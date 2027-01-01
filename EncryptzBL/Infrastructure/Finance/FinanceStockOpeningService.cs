using System.Data;
using System.Globalization;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Finance › Masters › Opening Balances › Stock (page 25).</summary>
    public interface IFinanceStockOpeningService
    {
        Task<ApiResponse<StockOpeningGridDto>> Grid(int companyId, int userId, StockOpeningQuery q);
        Task<ApiResponse<List<StockOpeningRowDto>>> Detail(int companyId, int locationId, int itemId);
        Task<ApiResponse<int>> Save(int companyId, int userId, string? ip, StockOpeningSaveDto dto);
        Task<ApiResponse<List<SpareStockDto>>> FromSpareParts(int companyId, int locationId);
    }

    /// <summary>
    /// On the company database (ProjectDB/88_Finance_Stock_Openings.sql). A save replaces the rows of each item in
    /// the branch and rewrites the branch's Opening Stock ledger; every changed item gets a History row
    /// (fin.MasterAudit, entity Item): "Opening stock Koratty: old → new".
    /// </summary>
    public sealed class FinanceStockOpeningService : BaseRepository, IFinanceStockOpeningService
    {
        public FinanceStockOpeningService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 51000 || ex.Number == 51010) { return ApiResponse<T>.Fail(ex.Message); }   // the books lock (ProjectDB 91), the stock engine (93)
            catch (SqlException ex) when (ex.Number == 2627 || ex.Number == 2601) { return ApiResponse<T>.Fail("A batch or serial number is used twice. Open the page again."); }
        }

        private async Task<string?> BranchName(int companyId, int locationId)
            => (await GetListAsync<FinanceBranchDto>("fin.sp_Branch_List", new[] { In("@CompanyId", companyId) }))
                .FirstOrDefault(b => b.LocationId == locationId)?.LocationName;

        private async Task<List<StockGodownDto>> Godowns(int companyId, int locationId)
        {
            var dt = await GetDataTableAsync("fin.sp_Godown_List", new[] { In("@CompanyId", companyId), In("@LocationId", locationId) });
            return dt.AsEnumerable()
                .Where(r => Convert.ToBoolean(r["IsActive"]) && Convert.ToInt32(r["Kind"]) is not (5 or 9))   // the stock at a job worker comes from Job Work
                .Select(r => new StockGodownDto { GodownId = Convert.ToInt32(r["GodownId"]), Name = r["Name"].ToString() ?? "", IsDefault = Convert.ToBoolean(r["IsDefault"]) })
                .ToList();
        }

        private async Task<(StockOpeningGridDto Head, List<StockOpeningItemDto> Rows)> List(int companyId, StockOpeningQuery q)
        {
            var ds = await GetDataSetAsync("fin.sp_StockOpening_List", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", q.LocationId is > 0 ? q.LocationId : null), In("@GroupId", q.GroupId),
                In("@Find", string.IsNullOrWhiteSpace(q.Find) ? null : q.Find.Trim()), In("@Chip", q.Chip is >= 0 and <= 3 ? q.Chip : 0),
                In("@Skip", Math.Max(0, q.Skip)), In("@Take", q.Take is > 0 and <= 5000 ? q.Take : 200),
            });
            var head = ds.Tables[0].ToList<StockOpeningGridDto>().FirstOrDefault() ?? new StockOpeningGridDto();
            return (head, ds.Tables[1].ToList<StockOpeningItemDto>());
        }

        public Task<ApiResponse<StockOpeningGridDto>> Grid(int companyId, int userId, StockOpeningQuery q) => Guard(async () =>
        {
            q ??= new StockOpeningQuery();
            await ExecuteAsync("fin.sp_EnsureLedgerDefaults", new[] { In("@CompanyId", companyId), In("@UserId", userId) });
            await ExecuteAsync("fin.sp_EnsureGodownDefaults", new[] { In("@CompanyId", companyId), In("@UserId", userId) });
            var (head, rows) = await List(companyId, q);
            head.Rows = rows;
            if (q.LocationId is > 0) head.Godowns = await Godowns(companyId, q.LocationId.Value);
            return ApiResponse<StockOpeningGridDto>.Ok(head);
        });

        private async Task<List<StockOpeningRowDto>> ReadRows(int companyId, int locationId, int itemId)
        {
            var ds = await GetDataSetAsync("fin.sp_StockOpening_Detail", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@ItemId", itemId) });
            var rows = ds.Tables[0].ToList<StockOpeningRowDto>();
            var serials = ds.Tables.Count > 1 ? ds.Tables[1].ToList<StockOpeningSerialDto>() : new();
            foreach (var r in rows) r.Serials = serials.Where(s => s.StockOpeningId == r.StockOpeningId).Select(s => s.SerialNo).ToList();
            return rows;
        }

        public Task<ApiResponse<List<StockOpeningRowDto>>> Detail(int companyId, int locationId, int itemId) => Guard(async () =>
            ApiResponse<List<StockOpeningRowDto>>.Ok(await ReadRows(companyId, locationId, itemId)));

        public Task<ApiResponse<int>> Save(int companyId, int userId, string? ip, StockOpeningSaveDto dto) => Guard(async () =>
        {
            if (await FinanceBooksLockService.OpeningsProblem(() => GetListAsync<BooksLockDto>("fin.sp_BooksLock_Get", new[] { In("@CompanyId", companyId) })) is { } booksLocked) return ApiResponse<int>.Fail(booksLocked);
            if (dto == null || dto.Items == null || dto.Items.Count == 0) return ApiResponse<int>.Fail("Nothing to save.");
            var branch = await BranchName(companyId, dto.LocationId);
            if (branch == null) return ApiResponse<int>.Fail("Choose the branch.");

            await ExecuteAsync("fin.sp_EnsureGodownDefaults", new[] { In("@CompanyId", companyId), In("@UserId", userId) });
            var godowns = await Godowns(companyId, dto.LocationId);
            var (_, all) = await List(companyId, new StockOpeningQuery { LocationId = dto.LocationId, Take = 5000 });
            var items = all.ToDictionary(i => i.ItemId);
            if (StockOpeningRules.Prepare(dto, items, godowns.FirstOrDefault(g => g.IsDefault)?.GodownId) is { } problem)
                return ApiResponse<int>.Fail(problem);

            var before = new Dictionary<int, List<StockOpeningRowDto>>();
            foreach (var it in dto.Items) before[it.ItemId] = await ReadRows(companyId, dto.LocationId, it.ItemId);

            static string? D(DateTime? d) => d?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            var json = JsonSerializer.Serialize(dto.Items.Select(it => new
            {
                itemId = it.ItemId, version = it.Version,
                rows = it.Rows.Select(r => new { godownId = r.GodownId, batchNo = r.BatchNo, mfgDate = D(r.MfgDate), expiryDate = D(r.ExpiryDate), qty = r.Qty, rate = r.Rate, serials = r.Serials }),
            }));
            var dt = await GetDataTableAsync("fin.sp_StockOpening_Save", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", dto.LocationId), In("@Items", json), In("@UserId", userId),
            });
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail("Could not save. Please try again");
            var ok = Convert.ToInt32(dt.Rows[0]["Success"]) == 1;
            var message = dt.Rows[0]["Message"]?.ToString() ?? "";
            if (!ok) return ApiResponse<int>.Fail(message);

            var names = godowns.ToDictionary(g => g.GodownId, g => g.Name);
            foreach (var it in dto.Items)
            {
                var item = items[it.ItemId];
                var after = await ReadRows(companyId, dto.LocationId, it.ItemId);
                var changes = FinanceRules.Changes(new (string, object?, object?)[]
                {
                    ("Opening stock " + branch, StockOpeningRules.Text(before[it.ItemId], item.UnitSymbol, item.Decimals, names),
                                                StockOpeningRules.Text(after, item.UnitSymbol, item.Decimals, names)),
                });
                if (changes == "[]") continue;
                await ExecuteAsync("fin.sp_MasterAudit_Write", new[]
                {
                    In("@CompanyId", companyId), In("@EntityName", "Item"), In("@EntityId", it.ItemId), In("@Action", "U"),
                    In("@Changes", changes), In("@UserId", userId), In("@Ip", ip),
                });
            }
            return ApiResponse<int>.Ok(dto.Items.Count, message);
        });

        public Task<ApiResponse<List<SpareStockDto>>> FromSpareParts(int companyId, int locationId) => Guard(async () =>
            ApiResponse<List<SpareStockDto>>.Ok(await GetListAsync<SpareStockDto>("fin.sp_StockOpening_FromSpareParts", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId),
            })));
    }
}
