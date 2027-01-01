using System.Data;
using System.Diagnostics;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>Works out what stock costs (ProjectDB 102, 106): takes fin.CostRecalcQueue, writes the movements whose cost changed. No posting is touched.</summary>
    public interface IFinanceStockCostingService
    {
        /// <summary>Costs the waiting items (of one branch, or all) for at most the time given; the rest stay queued. Returns how many were done.</summary>
        Task<int> RunPending(int companyId, int? locationId, TimeSpan limit, CancellationToken stop = default);
    }

    public sealed class FinanceStockCostingService : BaseRepository, IFinanceStockCostingService
    {
        public FinanceStockCostingService(DbHelper db) : base(db) { }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        public sealed class PendingRow { public int ItemId { get; set; } public int LocationId { get; set; } }
        public sealed class StampRow { public int Costing { get; set; } public int Moves { get; set; } public long MaxId { get; set; } public decimal InValue { get; set; } }

        /// <summary>How often one item may be costed again in a run because something it was made from changed. A circle of stock journals over
        /// goods sold before they were made has no end; after this the last cost stays.</summary>
        public const int MaxAgain = 25;

        public async Task<int> RunPending(int companyId, int? locationId, TimeSpan limit, CancellationToken stop = default)
        {
            var clock = Stopwatch.StartNew();
            var done = 0;
            var missed = new HashSet<(int, int)>();
            var times = new Dictionary<(int, int), int>();
            while (clock.Elapsed < limit)
            {
                var ds = await GetDataSetAsync("fin.sp_StockCost_Pending", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@Take", 200) });
                var next = ds.Tables[0].ToList<PendingRow>().Where(p => !missed.Contains((p.ItemId, p.LocationId))).ToList();
                if (next.Count == 0) break;
                foreach (var p in next)
                {
                    stop.ThrowIfCancellationRequested();
                    if (clock.Elapsed >= limit) return done;
                    var follow = (times[(p.ItemId, p.LocationId)] = times.GetValueOrDefault((p.ItemId, p.LocationId)) + 1) < MaxAgain;
                    if (await One(companyId, p.ItemId, p.LocationId, follow) || await One(companyId, p.ItemId, p.LocationId, follow)) done++;
                    else missed.Add((p.ItemId, p.LocationId));      // stock keeps moving: the next run takes it
                }
            }
            return done;
        }

        private async Task<bool> One(int companyId, int itemId, int locationId, bool follow)
        {
            var ds = await GetDataSetAsync("fin.sp_StockCost_Load", new[] { In("@CompanyId", companyId), In("@ItemId", itemId), In("@LocationId", locationId) });
            var stamp = ds.Tables[0].ToList<StampRow>().FirstOrDefault();
            if (stamp == null) return false;
            var changes = StockCosting.Changes(stamp.Costing, ds.Tables[1].ToList<StockCostMove>());
            var write = new List<SqlParameter>
            {
                In("@CompanyId", companyId), In("@ItemId", itemId), In("@LocationId", locationId), In("@Costing", stamp.Costing),
                In("@Moves", stamp.Moves), In("@MaxId", stamp.MaxId), In("@InValue", stamp.InValue),
                In("@Rows", JsonSerializer.Serialize(changes.Select(c => new { id = c.Id, rate = c.Rate, value = c.Value }))),
            };
            if (!follow) write.Add(In("@Follow", false));      // a parameter of ProjectDB 106
            var result = await GetDataSetAsync("fin.sp_StockCost_Apply", write.ToArray());
            return Convert.ToBoolean(result.Tables[0].Rows[0]["Done"]);
        }
    }

    /// <summary>Finance › Reports › Stock Summary and Stock Item Ledger (page 37). Read only, of the caller's branch.</summary>
    public interface IFinanceStockReportService
    {
        Task<ApiResponse<StockSummaryDto>> Summary(int companyId, int locationId, StockSummaryQueryDto q, bool showValue);
        Task<ApiResponse<StockLedgerDto>> Ledger(int companyId, int locationId, int itemId, StockLedgerQueryDto q, bool showValue);
        /// <summary>Batch / Expiry (page 45): the batches in stock on a day, or also the used up ones.</summary>
        Task<ApiResponse<StockBatchListDto>> Batches(int companyId, int locationId, DateTime? on, bool usedUp, bool showValue);
        Task<ApiResponse<StockBatchDetailDto>> Batch(int companyId, int locationId, int itemId, string? batchNo, DateTime? on, bool showValue);
        /// <summary>Serial Tracking (page 46): where every piece of the branch is now, a part of the list at a time.</summary>
        Task<ApiResponse<SerialListDto>> Serials(int companyId, int locationId, SerialQueryDto q);
        Task<ApiResponse<SerialDetailDto>> Serial(int companyId, int locationId, int itemId, string? serialNo);
        /// <summary>Stock Analysis (page 47): what moves in the last days up to a day, what to order today, how old the stock is.</summary>
        Task<ApiResponse<StockMovementDto>> Movement(int companyId, int locationId, DateTime? on, int? days, bool showValue);
        Task<ApiResponse<StockReorderDto>> Reorder(int companyId, int locationId, bool showRate);
        Task<ApiResponse<StockAgeingDto>> Ageing(int companyId, int locationId, DateTime? on, bool showValue);
        /// <summary>Gross Profit (page 48): sales less the cost of the goods in a period, by invoice, item or project.</summary>
        Task<ApiResponse<GrossProfitDto>> GrossProfit(int companyId, int locationId, GrossProfitQueryDto q);
        Task<ApiResponse<List<ProfitLineDto>>> ProfitLines(int companyId, int locationId, int voucherId);
        /// <summary>The reorder level of an item at the branch; null = the level on the item again.</summary>
        Task<ApiResponse<bool>> SetLevel(int companyId, int locationId, int itemId, decimal? level, int userId, string? ip);
    }

    public sealed class FinanceStockReportService : BaseRepository, IFinanceStockReportService
    {
        /// <summary>How long opening the report may wait for costs; what is left shows as updating.</summary>
        public static readonly TimeSpan CostWait = TimeSpan.FromSeconds(5);

        private readonly IFinanceStockCostingService _costing;
        public FinanceStockReportService(DbHelper db, IFinanceStockCostingService costing) : base(db) => _costing = costing;

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        private static async Task<ApiResponse<T>> Guard<T>(Func<Task<ApiResponse<T>>> work)
        {
            try { return await work(); }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<T>.Fail(FinanceService.NotSetUp); }
            catch (SqlException ex) when (ex.Number == 51000) { return ApiResponse<T>.Fail(ex.Message); }
        }

        private static DateTime Today() => DateTime.UtcNow.AddMinutes(330).Date;

        /// <summary>A lock or a timeout must not close the report: the items stay queued and show as updating.</summary>
        private async Task Cost(int companyId, int locationId)
        {
            try { await _costing.RunPending(companyId, locationId, CostWait); }
            catch (SqlException ex) when (ex.Number is 1205 or 1222 or -2) { }
        }

        public Task<ApiResponse<StockSummaryDto>> Summary(int companyId, int locationId, StockSummaryQueryDto q, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<StockSummaryDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new StockSummaryQueryDto();
            var (from, to, problem) = FinanceReportService.Period(q.From, q.To, Today());
            if (problem != null) return ApiResponse<StockSummaryDto>.Fail(problem);
            if (showValue) await Cost(companyId, locationId);

            var ds = await GetDataSetAsync("fin.sp_StockSummary", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@From", from), In("@To", to), In("@AllItems", q.All),
            });
            if (ds.Tables.Count < 6) return ApiResponse<StockSummaryDto>.Fail(FinanceService.NotSetUp);
            var s = new StockSummaryDto
            {
                From = from, To = to, GodownId = q.GodownId > 0 ? q.GodownId : null, ShowValue = showValue,
                Groups = ds.Tables[2].ToList<StockGroupDto>(), Godowns = ds.Tables[3].ToList<StockSummaryGodownDto>(),
                Updating = showValue ? ds.Tables[5].ToList<StockPendingRow>().Select(p => p.Name).ToList() : new(),
                OnTheWay = await OnTheWay(companyId, locationId, to, showValue),
            };
            return ApiResponse<StockSummaryDto>.Ok(StockSummaryRules.Build(s, ds.Tables[0].ToList<StockFigureRow>(),
                ds.Tables[1].ToList<StockSummaryItemDto>(), ds.Tables[4].ToList<StockBatchRow>()));
        });

        /// <summary>What other branches sent and this one has not received by the day; null = nothing, or ProjectDB 108 has not run.</summary>
        private async Task<BranchOnTheWayDto?> OnTheWay(int companyId, int locationId, DateTime on, bool showValue)
        {
            try
            {
                var way = (await GetListAsync<BranchOnTheWayDto>("fin.sp_BranchTransfer_OnTheWay", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@On", on) })).FirstOrDefault();
                if (way == null || way.Transfers == 0) return null;
                if (!showValue) way.Value = null;
                return way;
            }
            catch (SqlException ex) when (ex.Number is 2812 or 208) { return null; }
        }

        public Task<ApiResponse<StockLedgerDto>> Ledger(int companyId, int locationId, int itemId, StockLedgerQueryDto q, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<StockLedgerDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new StockLedgerQueryDto();
            var (from, to, problem) = FinanceReportService.Period(q.From, q.To, Today());
            if (problem != null) return ApiResponse<StockLedgerDto>.Fail(problem);
            if (showValue && q.Skip <= 0) await Cost(companyId, locationId);
            var take = q.Take < 1 || q.Take > StockSummaryRules.MaxTake ? 500 : q.Take;

            var ds = await GetDataSetAsync("fin.sp_StockItemLedger", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@ItemId", itemId), In("@From", from), In("@To", to),
                In("@GodownId", q.GodownId > 0 ? q.GodownId : null), In("@Skip", Math.Max(0, q.Skip)), In("@Take", take),
            });
            var head = ds.Tables.Count > 1 ? ds.Tables[0].ToList<StockLedgerHeadDto>().FirstOrDefault() : null;
            if (head == null) return ApiResponse<StockLedgerDto>.Fail("Item not found.");
            var rows = ds.Tables[1].ToList<StockLedgerRowDto>();
            var more = rows.Count > take;
            if (more) rows = rows.Take(take).ToList();
            if (!showValue) head.Updating = false;
            return ApiResponse<StockLedgerDto>.Ok(StockSummaryRules.Shape(new StockLedgerDto
            {
                From = from, To = to, GodownId = q.GodownId > 0 ? q.GodownId : null, ShowValue = showValue, Item = head, Rows = rows, HasMore = more,
            }));
        });

        private async Task<StockBatchListDto> BatchList(int companyId, int locationId, DateTime on, bool usedUp, int? itemId, bool showValue)
        {
            var ds = await GetDataSetAsync("fin.sp_StockBatches", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@On", on), In("@UsedUp", usedUp), In("@ItemId", itemId),
            });
            var s = new StockBatchListDto
            {
                On = on, ShowValue = showValue, Groups = ds.Tables[2].ToList<StockGroupDto>(), Godowns = ds.Tables[3].ToList<StockSummaryGodownDto>(),
                Updating = showValue ? ds.Tables[4].ToList<StockPendingRow>().Select(p => p.Name).ToList() : new(),
            };
            return StockBatchRules.Build(s, ds.Tables[0].ToList<BatchItemRow>(), ds.Tables[1].ToList<StockBatchLineDto>());
        }

        /// <summary>The day of the report: today when none is given.</summary>
        private static DateTime Day(DateTime? on) => on is { } d && d.Year is >= 2000 and <= 2100 ? d.Date : Today();

        public Task<ApiResponse<StockBatchListDto>> Batches(int companyId, int locationId, DateTime? on, bool usedUp, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<StockBatchListDto>.Fail(FinanceVoucherService.NoBranch);
            if (showValue) await Cost(companyId, locationId);
            return ApiResponse<StockBatchListDto>.Ok(await BatchList(companyId, locationId, Day(on), usedUp, null, showValue));
        });

        public Task<ApiResponse<StockBatchDetailDto>> Batch(int companyId, int locationId, int itemId, string? batchNo, DateTime? on, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<StockBatchDetailDto>.Fail(FinanceVoucherService.NoBranch);
            if (showValue) await Cost(companyId, locationId);
            var batch = (batchNo ?? "").Trim();
            var day = Day(on);
            var b = StockBatchRules.Detail(await BatchList(companyId, locationId, day, true, itemId, showValue), itemId, batch);
            if (b == null) return ApiResponse<StockBatchDetailDto>.Fail($"This branch had no batch {batch} of the item up to {day:dd-MM-yyyy}.");
            var ds = await GetDataSetAsync("fin.sp_StockBatchMoves", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@ItemId", itemId), In("@BatchNo", batch), In("@On", day),
            });
            var t = ds.Tables[0].ToList<StockBatchTotalsRow>()[0];
            (b.Moves, b.QtyIn, b.QtyOut) = (t.Moves, t.QtyIn, t.QtyOut);
            b.Lines = ds.Tables[1].ToList<StockBatchMoveDto>();
            b.Customers = ds.Tables[2].ToList<StockBatchCustomerDto>();
            return ApiResponse<StockBatchDetailDto>.Ok(b);
        });

        private async Task<SerialListDto> SerialList(int companyId, int locationId, SerialQueryDto q, string? serialNo = null)
        {
            var on = Today();
            var find = q.Find?.Trim();
            var ds = await GetDataSetAsync("fin.sp_SerialList", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@Today", on), In("@Card", q.Card is >= 0 and <= 5 ? q.Card : 0),
                In("@ItemId", q.ItemId > 0 ? q.ItemId : null), In("@GodownId", q.GodownId > 0 ? q.GodownId : null),
                In("@Find", string.IsNullOrEmpty(find) ? null : find.Length > 100 ? find[..100] : find), In("@SerialNo", serialNo),
                In("@Skip", Math.Max(0, q.Skip)), In("@Take", Math.Clamp(q.Take, 1, 5000)),
            });
            return new SerialListDto
            {
                On = on, Counts = ds.Tables[0].ToList<SerialCountsDto>()[0], Rows = ds.Tables[1].ToList<SerialRowDto>(),
                Items = ds.Tables[2].ToList<SerialItemDto>(), Godowns = ds.Tables[3].ToList<StockSummaryGodownDto>(),
            };
        }

        public Task<ApiResponse<SerialListDto>> Serials(int companyId, int locationId, SerialQueryDto q) => Guard(async () => locationId <= 0
            ? ApiResponse<SerialListDto>.Fail(FinanceVoucherService.NoBranch)
            : ApiResponse<SerialListDto>.Ok(await SerialList(companyId, locationId, q ?? new())));

        public Task<ApiResponse<SerialDetailDto>> Serial(int companyId, int locationId, int itemId, string? serialNo) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<SerialDetailDto>.Fail(FinanceVoucherService.NoBranch);
            var serial = (serialNo ?? "").Trim();
            if (serial.Length is 0 or > 60) return ApiResponse<SerialDetailDto>.Fail("Choose a serial number.");
            var list = await SerialList(companyId, locationId, new SerialQueryDto { ItemId = itemId, Take = 1 }, serial);
            var piece = list.Rows.FirstOrDefault();
            if (piece == null) return ApiResponse<SerialDetailDto>.Fail($"This branch never had serial number {serial} of the item.");
            var ds = await GetDataSetAsync("fin.sp_SerialHistory", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@ItemId", itemId), In("@SerialNo", piece.SerialNo),
                In("@OutVoucherId", piece.OutVoucherId), In("@InVoucherId", piece.InVoucherId),
            });
            return ApiResponse<SerialDetailDto>.Ok(new SerialDetailDto
            {
                On = list.On, Piece = piece, Papers = ds.Tables[0].ToList<SerialPapersDto>()[0], Lines = ds.Tables[1].ToList<SerialMoveDto>(),
            });
        });

        private static List<string> Names(DataTable pending, bool showValue) => showValue ? pending.ToList<StockPendingRow>().Select(p => p.Name).ToList() : new();

        public Task<ApiResponse<GrossProfitDto>> GrossProfit(int companyId, int locationId, GrossProfitQueryDto q) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<GrossProfitDto>.Fail(FinanceVoucherService.NoBranch);
            q ??= new GrossProfitQueryDto();
            var (from, to, problem) = FinanceReportService.Period(q.From, q.To, Today());
            if (problem != null) return ApiResponse<GrossProfitDto>.Fail(problem);
            await Cost(companyId, locationId);
            var view = q.View == "item" ? 2 : q.View == "project" ? 3 : 1;
            var ds = await GetDataSetAsync("fin.sp_GrossProfit", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@From", from), In("@To", to), In("@View", view),
                In("@ItemId", view == 1 ? q.ItemId : null), In("@FinProjectId", view == 1 ? q.ProjectId : null),
            });
            var projects = view == 3 ? ds.Tables[1].ToList<ProfitProjectRowDto>() : null;
            if (projects != null) ProjectMaterialRules.AddTo(projects, await Material(companyId, locationId, from, to));
            return ApiResponse<GrossProfitDto>.Ok(new GrossProfitDto
            {
                From = from, To = to, Totals = ds.Tables[0].ToList<ProfitTotalsDto>()[0],
                Invoices = view == 1 ? ds.Tables[1].ToList<ProfitInvoiceRowDto>() : null,
                Items = view == 2 ? ds.Tables[1].ToList<ProfitItemRowDto>() : null,
                Projects = projects,
                LeftOut = ds.Tables[2].ToList<ProfitLeftOutDto>(), Groups = ds.Tables[3].ToList<StockGroupDto>(), Updating = Names(ds.Tables[4], true),
            });
        });

        /// <summary>The material of the projects; none while script 117 has not been run.</summary>
        private async Task<List<ProjectMaterialCostRow>> Material(int companyId, int locationId, DateTime from, DateTime to)
        {
            try
            {
                return await GetListAsync<ProjectMaterialCostRow>("fin.sp_ProjectMaterial_Cost", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@From", from), In("@To", to) });
            }
            catch (SqlException ex) when (ex.Number == 2812) { return new(); }
        }

        public Task<ApiResponse<List<ProfitLineDto>>> ProfitLines(int companyId, int locationId, int voucherId) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<List<ProfitLineDto>>.Fail(FinanceVoucherService.NoBranch);
            var rows = await GetListAsync<ProfitLineDto>("fin.sp_GrossProfit", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@From", Today()), In("@To", Today()), In("@View", 4), In("@VoucherId", voucherId),
            });
            foreach (var r in rows) r.NoCost = r.State == 1;
            return rows.Count == 0 ? ApiResponse<List<ProfitLineDto>>.Fail("That voucher is not in this branch.") : ApiResponse<List<ProfitLineDto>>.Ok(rows);
        });

        public Task<ApiResponse<StockMovementDto>> Movement(int companyId, int locationId, DateTime? on, int? days, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<StockMovementDto>.Fail(FinanceVoucherService.NoBranch);
            if (showValue) await Cost(companyId, locationId);
            var (day, asked) = (Day(on), StockAnalysisRules.Period(days));
            var ds = await GetDataSetAsync("fin.sp_StockAnalysis_Movement", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@On", day), In("@Days", asked),
            });
            var span = ds.Tables[0].ToList<StockMovementSpanRow>()[0];
            return ApiResponse<StockMovementDto>.Ok(new StockMovementDto
            {
                From = span.From, On = day, Days = span.Days, Asked = asked, ShowValue = showValue,
                Rows = StockAnalysisRules.Movement(ds.Tables[1].ToList<StockMovementRowDto>(), span.Days, showValue),
                Groups = ds.Tables[2].ToList<StockGroupDto>(), Updating = Names(ds.Tables[3], showValue),
            });
        });

        public Task<ApiResponse<StockReorderDto>> Reorder(int companyId, int locationId, bool showRate) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<StockReorderDto>.Fail(FinanceVoucherService.NoBranch);
            var today = Today();
            var ds = await GetDataSetAsync("fin.sp_StockAnalysis_Reorder", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@Today", today) });
            return ApiResponse<StockReorderDto>.Ok(new StockReorderDto
            {
                On = today, ShowRate = showRate, Rows = StockAnalysisRules.Reorder(ds.Tables[0].ToList<StockReorderRowDto>(), showRate), Groups = ds.Tables[1].ToList<StockGroupDto>(),
            });
        });

        public Task<ApiResponse<StockAgeingDto>> Ageing(int companyId, int locationId, DateTime? on, bool showValue) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<StockAgeingDto>.Fail(FinanceVoucherService.NoBranch);
            if (showValue) await Cost(companyId, locationId);
            var day = Day(on);
            var ds = await GetDataSetAsync("fin.sp_StockAnalysis_Ageing", new[] { In("@CompanyId", companyId), In("@LocationId", locationId), In("@On", day) });
            var below = ds.Tables[2].ToList<StockBelowZeroRow>()[0];
            return ApiResponse<StockAgeingDto>.Ok(new StockAgeingDto
            {
                On = day, ShowValue = showValue, Rows = StockAnalysisRules.Ageing(ds.Tables[0].ToList<StockAgeingRowDto>(), ds.Tables[1].ToList<StockAgeRow>(), day, showValue),
                BelowZero = below.Items, BelowZeroValue = showValue ? below.Value : null, Groups = ds.Tables[3].ToList<StockGroupDto>(), Updating = Names(ds.Tables[4], showValue),
            });
        });

        public Task<ApiResponse<bool>> SetLevel(int companyId, int locationId, int itemId, decimal? level, int userId, string? ip) => Guard(async () =>
        {
            if (locationId <= 0) return ApiResponse<bool>.Fail(FinanceVoucherService.NoBranch);
            if (level is < 0 or > 99999999) return ApiResponse<bool>.Fail("The reorder level is 0 to 9,99,99,999.");
            await ExecuteAsync("fin.sp_ItemBranchLevel_Set", new[]
            {
                In("@CompanyId", companyId), In("@LocationId", locationId), In("@ItemId", itemId), In("@Level", level is { } l ? Math.Round(l, 4) : null), In("@UserId", userId), In("@Ip", ip),
            });
            return ApiResponse<bool>.Ok(true);
        });
    }
}
