using System.Data;
using System.Globalization;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>The stock engine (ProjectDB 93): every stock line goes in through Write; stock is read through OnHand.</summary>
    public interface IFinanceStockService
    {
        /// <summary>Replaces the stock lines of one source (a voucher, or the openings of a branch). Ok carries the negative-stock warnings.</summary>
        Task<ApiResponse<List<string>>> Write(int companyId, int sourceKind, int sourceId, IReadOnlyList<StockMoveInput> moves);
        Task<ApiResponse<StockItemDto>> OnHand(int companyId, int itemId, int? locationId, int? godownId, DateTime? asOn);
        /// <summary>The reorder level of an item at one branch; null = the level on the item (or ProjectDB 115 has not run).</summary>
        Task<decimal?> BranchLevel(int companyId, int locationId, int itemId);
    }

    public sealed class FinanceStockService : BaseRepository, IFinanceStockService
    {
        public FinanceStockService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == StockRules.RefusalNumber || ex.Number == 51000) { return ApiResponse<T>.Fail(ex.Message); }
        }

        /// <summary>The lines as fin.sp_Stock_Write reads them.</summary>
        public static string Json(IEnumerable<StockMoveInput> moves)
        {
            static string? D(DateTime? d) => d?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            return JsonSerializer.Serialize(moves.Select(m => new
            {
                lineNo = m.LineNo, locationId = m.LocationId, godownId = m.GodownId, itemId = m.ItemId,
                batchNo = string.IsNullOrWhiteSpace(m.BatchNo) ? null : m.BatchNo.Trim(), expiryDate = D(m.ExpiryDate), date = D(m.Date),
                qtyIn = m.QtyIn, qtyOut = m.QtyOut, rate = m.Rate,
                serials = m.Serials.Select(s => s?.Trim() ?? "").Where(s => s.Length > 0),
            }));
        }

        public Task<ApiResponse<List<string>>> Write(int companyId, int sourceKind, int sourceId, IReadOnlyList<StockMoveInput> moves) => Guard(async () =>
        {
            if (sourceKind is not (StockRules.SourceOpening or StockRules.SourceVoucher) || sourceId <= 0) return ApiResponse<List<string>>.Fail("Unknown stock source.");
            if (StockRules.Problem(moves) is { } problem) return ApiResponse<List<string>>.Fail(problem);
            var warnings = SqlParameterHelper.Output("@Warnings", SqlDbType.NVarChar);
            warnings.Size = -1;
            await ExecuteAsync("fin.sp_Stock_Write", new[]
            {
                In("@CompanyId", companyId), In("@SourceKind", sourceKind), In("@SourceId", sourceId), In("@Moves", Json(moves)), warnings,
            });
            return ApiResponse<List<string>>.Ok(StockRules.Warnings(warnings.Value as string));
        });

        public async Task<decimal?> BranchLevel(int companyId, int locationId, int itemId)
        {
            try
            {
                var t = (await GetDataSetAsync("fin.sp_ItemBranchLevel_Get", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@ItemId", itemId) })).Tables[0];
                return t.Rows.Count == 0 ? null : Convert.ToDecimal(t.Rows[0][0]);
            }
            catch (SqlException ex) when (ex.Number is 2812 or 208) { return null; }
        }

        public Task<ApiResponse<StockItemDto>> OnHand(int companyId, int itemId, int? locationId, int? godownId, DateTime? asOn) => Guard(async () =>
        {
            var ds = await GetDataSetAsync("fin.sp_Stock_OnHand", new[]
            {
                In("@CompanyId", companyId), In("@ItemId", itemId), In("@LocationId", locationId is > 0 ? locationId : null),
                In("@GodownId", godownId is > 0 ? godownId : null), In("@AsOn", asOn?.Date),
            });
            var rows = ds.Tables[0].ToList<StockOnHandDto>();
            var serials = ds.Tables.Count > 1 ? ds.Tables[1].ToList<StockSerialDto>() : new List<StockSerialDto>();
            return ApiResponse<StockItemDto>.Ok(new StockItemDto { ItemId = itemId, Rows = rows, Serials = serials, Total = rows.Sum(r => r.Qty) });
        });
    }
}
