using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using R = EncryptzBL.Common.Finance.GatewayRules;

namespace EncryptzBL.Infrastructure.Finance
{
    public interface IFinanceGatewayService
    {
        Task<ApiResponse<GatewayMoneyDto>> Money(int companyId, int locationId);
        Task<ApiResponse<GatewayDuesDto>> Dues(int companyId, int locationId);
        Task<ApiResponse<GatewayOpeningsDto>> Openings(int companyId, int locationId, int userId);
        Task<ApiResponse<GatewayRecurringDto>> Recurring(int companyId, int locationId);
        Task<ApiResponse<GatewayReorderDto>> Reorder(int companyId, int locationId);
        Task<ApiResponse<GatewayBatchesDto>> Batches(int companyId, int locationId);
        Task<ApiResponse<GatewayStockCostDto>> StockCost(int companyId, int locationId);
        /// <summary>The last vouchers entered, of the types given. Notes with items (Sales / Purchase Return) have a right of their own.</summary>
        Task<ApiResponse<List<GatewayVoucherDto>>> Recent(int companyId, int locationId, IReadOnlyCollection<int> types, IReadOnlyCollection<int> returnTypes);
    }

    /// <summary>
    /// Finance › Gateway (page 60). Every figure is asked of the service of its report, so that the home and the report never differ;
    /// nothing is kept or changed here. Only one branch: the one chosen at the top.
    /// </summary>
    public sealed class FinanceGatewayService : BaseRepository, IFinanceGatewayService
    {
        /// <summary>The home does not wait longer than this for stock costs; what is left is told.</summary>
        public static readonly TimeSpan CostWait = TimeSpan.FromSeconds(2);

        private readonly IFinanceReportService _reports;
        private readonly IFinanceOpeningService _openings;
        private readonly IFinanceRecurringService _recurring;
        private readonly IFinanceStockReportService _stock;
        private readonly IFinanceStockCostingService _costing;

        public FinanceGatewayService(DbHelper db, IFinanceReportService reports, IFinanceOpeningService openings, IFinanceRecurringService recurring,
                                     IFinanceStockReportService stock, IFinanceStockCostingService costing) : base(db)
        {
            _reports = reports; _openings = openings; _recurring = recurring; _stock = stock; _costing = costing;
        }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);
        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        private static async Task<ApiResponse<T>> Guard<T>(int locationId, Func<Task<ApiResponse<T>>> work)
        {
            if (locationId <= 0) return ApiResponse<T>.Fail(FinanceVoucherService.NoBranch);
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
        }

        private static Task<ApiResponse<TOut>> Take<TIn, TOut>(int locationId, Func<Task<ApiResponse<TIn>>> read, Func<TIn, TOut> pick) => Guard(locationId, async () =>
        {
            var r = await read();
            return r.Success && r.Data != null ? ApiResponse<TOut>.Ok(pick(r.Data)) : ApiResponse<TOut>.Fail(r.Message);
        });

        public Task<ApiResponse<GatewayMoneyDto>> Money(int companyId, int locationId)
            => Take(locationId, () => _reports.CashBank(companyId, locationId, new CashBankQueryDto { From = R.YearStart(Today()), To = Today(), Zero = true }), R.Money);

        public Task<ApiResponse<GatewayDuesDto>> Dues(int companyId, int locationId)
            => Take(locationId, () => _reports.Outstanding(companyId, locationId, new OutstandingQueryDto { AsOn = Today() }), R.Dues);

        public Task<ApiResponse<GatewayOpeningsDto>> Openings(int companyId, int locationId, int userId)
            => Take(locationId, () => _openings.GetGrid(companyId, userId, locationId), R.Openings);

        public Task<ApiResponse<GatewayRecurringDto>> Recurring(int companyId, int locationId)
            => Take(locationId, () => _recurring.Schedules(companyId, locationId), R.Recurring);

        public Task<ApiResponse<GatewayReorderDto>> Reorder(int companyId, int locationId)
            => Take(locationId, () => _stock.Reorder(companyId, locationId, false), R.Reorder);

        public Task<ApiResponse<GatewayBatchesDto>> Batches(int companyId, int locationId)
            => Take(locationId, () => _stock.Batches(companyId, locationId, null, false, false), R.Batches);

        public Task<ApiResponse<GatewayStockCostDto>> StockCost(int companyId, int locationId) => Guard(locationId, async () =>
        {
            try { await _costing.RunPending(companyId, locationId, CostWait); }
            catch (SqlException ex) when (ex.Number is 1205 or 1222 or -2) { }      // busy: the items stay in the queue and are told
            var t = await GetDataTableByQueryAsync("SELECT COUNT(DISTINCT ItemId) FROM fin.CostRecalcQueue WHERE CompanyId = @CompanyId AND LocationId = @LocationId",
                new[] { In("@CompanyId", companyId), In("@LocationId", locationId) });
            return ApiResponse<GatewayStockCostDto>.Ok(new() { Items = Convert.ToInt32(t.Rows[0][0]) });
        });

        public Task<ApiResponse<List<GatewayVoucherDto>>> Recent(int companyId, int locationId, IReadOnlyCollection<int> types, IReadOnlyCollection<int> returnTypes) => Guard(locationId, async () =>
        {
            if (types.Count == 0 && returnTypes.Count == 0) return ApiResponse<List<GatewayVoucherDto>>.Ok(new());
            var t = await GetDataTableByQueryAsync(RecentSql, new[]
            {
                In("@Take", R.Recent), In("@CompanyId", companyId), In("@LocationId", locationId), In("@Types", string.Join(',', types)), In("@Returns", string.Join(',', returnTypes)),
            });
            return ApiResponse<List<GatewayVoucherDto>>.Ok(t.ToList<GatewayVoucherDto>());
        });

        // the newest first: by the day and time it was entered, not by its date
        private const string RecentSql = @"
SELECT TOP (@Take) v.VoucherId, CAST(v.VoucherTypeId AS INT) AS VoucherTypeId, t.Name AS TypeName, v.VoucherNo, v.VoucherDate, v.Amount, CAST(v.Status AS INT) AS Status, w.WithItems,
       COALESCE(p.Name, e.Name) AS Name, u.FullName AS CreatedBy, v.CreatedAt
FROM fin.Voucher v
JOIN fin.VoucherType t ON t.VoucherTypeId = v.VoucherTypeId
CROSS APPLY (SELECT CAST(CASE WHEN v.VoucherTypeId IN (7, 8) AND EXISTS (SELECT 1 FROM fin.VoucherItem i WHERE i.VoucherId = v.VoucherId) THEN 1 ELSE 0 END AS BIT) AS WithItems) w
LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId AND p.CompanyId = v.CompanyId
LEFT JOIN dbo.Users u ON u.UserId = v.CreatedBy
OUTER APPLY (SELECT TOP (1) l.Name FROM fin.VoucherLedgerEntry x JOIN fin.Ledger l ON l.LedgerId = x.LedgerId JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
             WHERE x.VoucherId = v.VoucherId ORDER BY CASE WHEN g.LedgerKind IN (2, 3) THEN 1 ELSE 0 END, x.Amount DESC, x.LineNum) e
WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId
  AND ((w.WithItems = 0 AND v.VoucherTypeId IN (SELECT TRY_CONVERT(INT, value) FROM STRING_SPLIT(@Types, ',')))
    OR (w.WithItems = 1 AND v.VoucherTypeId IN (SELECT TRY_CONVERT(INT, value) FROM STRING_SPLIT(@Returns, ','))))
ORDER BY v.VoucherId DESC";
    }
}
