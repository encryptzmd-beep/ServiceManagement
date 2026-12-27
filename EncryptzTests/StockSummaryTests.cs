using System.Text.Json;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Provisioning;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>What stock costs (Average / FIFO), the Stock Summary and the Stock Item Ledger (ProjectDB 102, MainDB 124).</summary>
    public class StockSummaryTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Project(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);

        private static StockCostMove In(long id, int day, decimal qty, decimal value) => new() { StockMoveId = id, SourceId = (int)id, MoveDate = new DateTime(2026, 12, day), QtyIn = qty, Value = value, IsCosted = true, VoucherTypeId = 2 };
        private static StockCostMove Out(long id, int day, decimal qty) => new() { StockMoveId = id, SourceId = (int)id, MoveDate = new DateTime(2026, 12, day), QtyOut = qty, VoucherTypeId = 1 };
        private static StockCostMove Back(long id, int day, decimal qty, long sale) => new() { StockMoveId = id, SourceId = (int)id, MoveDate = new DateTime(2026, 12, day), QtyIn = qty, Value = 1, IsCosted = true, VoucherTypeId = 7, FromMoveId = sale };

        // ── the cost ─────

        [Fact]
        public void Average_and_fifo_cost_a_sale_differently()
        {
            var m = new[] { In(1, 1, 10, 1000), In(2, 2, 10, 1400), Out(3, 3, 12) };
            Assert.Equal(1440m, StockCosting.Values(StockCosting.Average, m)[3]);              // 12 at 120
            Assert.Equal(1280m, StockCosting.Values(StockCosting.Fifo, m)[3]);                 // 10 at 100, 2 at 140
        }

        [Fact]
        public void A_later_purchase_does_not_change_an_earlier_sale_but_a_back_dated_one_does()
        {
            Assert.Equal(500m, StockCosting.Values(1, new[] { In(1, 1, 10, 1000), Out(2, 5, 5), In(3, 9, 10, 9000) })[2]);
            Assert.Equal(750m, StockCosting.Values(1, new[] { In(1, 1, 10, 1000), Out(2, 5, 5), In(3, 2, 10, 2000) })[2]);
        }

        [Theory]
        [InlineData(StockCosting.Average)]
        [InlineData(StockCosting.Fifo)]
        public void An_empty_shelf_is_worth_nothing_in_spite_of_rounding(int costing)
        {
            var v = StockCosting.Values(costing, new[] { In(1, 1, 3, 100), Out(2, 2, 1), Out(3, 3, 1), Out(4, 4, 1) });
            Assert.Equal(33.33m, v[2]);
            Assert.Equal(100m, v[2] + v[3] + v[4]);
        }

        [Theory]
        [InlineData(StockCosting.Average)]
        [InlineData(StockCosting.Fifo)]
        public void Stock_sold_before_it_came_in_takes_the_purchase_that_covers_it(int costing)
        {
            var before = new[] { In(1, 1, 2, 100), Out(2, 2, 5) };
            Assert.Equal(250m, StockCosting.Values(costing, before)[2]);                       // 2 at 50, and 3 at the last known 50
            var v = StockCosting.Values(costing, before.Concat(new[] { In(3, 3, 10, 600), Out(4, 4, 7) }));
            Assert.Equal(280m, v[2]);                                                          // the 3 cost 60 after all
            Assert.Equal(420m, v[4]);
            Assert.Equal(0m, StockCosting.Values(costing, new[] { Out(1, 1, 5) })[1]);         // no cost known yet
        }

        [Fact]
        public void A_shortage_is_covered_by_more_than_one_purchase()
        {
            var v = StockCosting.Values(1, new[] { Out(1, 1, 5), In(2, 2, 2, 20), In(3, 3, 4, 80) });
            Assert.Equal(80m, v[1]);                                                           // 2 at 10, 3 at 20; 1 at 20 is left
        }

        [Fact]
        public void A_sales_return_comes_back_at_what_its_sale_went_out_at()
        {
            var v = StockCosting.Values(1, new[] { In(1, 1, 10, 1000), Out(2, 2, 4), In(3, 3, 6, 1800), Back(4, 4, 2, 2) });
            Assert.Equal(400m, v[2]);
            Assert.Equal(200m, v[4]);
        }

        [Fact]
        public void On_one_day_inward_then_outward_then_returns()
        {
            var v = StockCosting.Values(1, new[] { Back(9, 5, 1, 2), Out(2, 5, 2), In(3, 5, 4, 400) });
            Assert.Equal(200m, v[2]);
            Assert.Equal(100m, v[9]);
        }

        [Fact]
        public void A_purchase_return_goes_out_at_its_bills_cost()
        {
            StockCostMove Ret(decimal qty, decimal cost) { var r = Out(3, 3, qty); r.VoucherTypeId = 8; r.FixedValue = cost; r.FromMoveId = 2; return r; }
            var goods = new[] { In(1, 1, 10, 1000), In(2, 2, 10, 1400) };
            Assert.Equal(280m, StockCosting.Values(1, goods.Append(Ret(2, 280)))[3]);
            Assert.Equal(280m, StockCosting.Values(2, goods.Append(Ret(2, 280)))[3]);          // from its own purchase, not the oldest
            Assert.Equal(2400m, StockCosting.Values(1, goods.Append(Ret(20, 2800)))[3]);       // all of it: nothing is left behind
        }

        [Fact]
        public void Only_what_changed_is_written()
        {
            var sale = Out(2, 2, 4);
            Assert.Equal(new StockCostChange(2, 100, 400), Assert.Single(StockCosting.Changes(1, new[] { In(1, 1, 10, 1000), sale })));
            sale.Value = 400; sale.IsCosted = true;
            Assert.Empty(StockCosting.Changes(1, new[] { In(1, 1, 10, 1000), sale }));
        }

        [Theory]
        [InlineData(StockCosting.Average)]
        [InlineData(StockCosting.Fifo)]
        public void Any_mix_of_movements_adds_up(int costing)
        {
            var rnd = new Random(37);
            for (var run = 0; run < 200; run++)
            {
                var moves = new List<StockCostMove>();
                decimal qty = 0, bought = 0;
                for (var i = 1; i <= 40; i++)
                    if (rnd.Next(2) == 0) { var q = rnd.Next(1, 9); var v = rnd.Next(100, 99999) / 100m; moves.Add(In(i, 1 + i / 2, q, v)); qty += q; bought += v; }
                    else { var q = rnd.Next(1, 9); moves.Add(Out(i, 1 + i / 2, q)); qty -= q; }
                if (qty >= 0) moves.Add(Out(99, 28, qty == 0 ? 1 : qty)); else moves.Add(In(99, 28, -qty, 500));
                if (qty == 0) moves.Add(In(100, 29, 1, 500));
                bought += qty <= 0 ? 500 : 0;
                var cost = StockCosting.Values(costing, moves);
                Assert.Equal(bought, moves.Where(m => m.QtyOut > 0).Sum(m => cost[m.StockMoveId]));   // everything went out: all the money did
            }
        }

        // ── the report ─────

        private static StockSummaryDto Report(bool value, int? godown = null)
        {
            var s = new StockSummaryDto { ShowValue = value, GodownId = godown, Godowns = new() { new() { GodownId = 3, Name = "Back store" }, new() { GodownId = 1, Name = "Main godown" } } };
            return StockSummaryRules.Build(s,
                new StockFigureRow[]
                {
                    new() { ItemId = 7, GodownId = 3, OpenQty = 1, OpenValue = 45000, InQty = 3, InValue = 156000 },
                    new() { ItemId = 7, GodownId = 1, OpenQty = 1, OpenValue = 46000, InQty = 1, InValue = 52000 },
                    new() { ItemId = 9, GodownId = 3, InQty = 5, InValue = 291150 },
                },
                new StockSummaryItemDto[] { new() { ItemId = 7, Name = "Cassette AC 2 ton" }, new() { ItemId = 9, Name = "Samsung S26", TrackBatch = true } },
                new StockBatchRow[]
                {
                    new() { ItemId = 9, GodownId = 3, BatchNo = "S26-DEC26", Qty = 2 },
                    new() { ItemId = 9, GodownId = 3, BatchNo = "S26-B1", ExpiryDate = new DateTime(2027, 12, 31), Qty = 3 },
                });
        }

        [Fact]
        public void Godowns_and_batches_add_up_to_the_item()
        {
            var s = Report(true);
            var ac = s.Items[0];
            Assert.Equal((2m, 91000m, 4m, 208000m, 6m, 299000m), (ac.OpenQty, ac.OpenValue, ac.InQty, ac.InValue, ac.CloseQty, ac.CloseValue));
            Assert.Equal(new decimal?[] { 199333.33m, 99666.67m }, s.ByGodown.Where(g => g.ItemId == 7).Select(g => g.Value));
            Assert.Equal(new[] { "S26-B1", "S26-DEC26" }, s.Batches.Select(b => b.BatchNo));       // the first to expire first
            Assert.Equal(291150m, s.Batches.Sum(b => b.Value));
        }

        [Fact]
        public void One_godown_shows_its_quantities_and_closing_value_only()
        {
            var s = Report(true, 1);
            var ac = Assert.Single(s.Items);                                                       // the phone is not in that godown
            Assert.Equal(2m, ac.CloseQty);
            Assert.Equal(99666.67m, ac.CloseValue);
            Assert.Null(ac.OpenValue);
            Assert.Null(ac.InValue);
        }

        [Fact]
        public void Without_the_value_right_no_cost_leaves_the_api()
        {
            var json = JsonSerializer.Serialize(Report(false));
            Assert.DoesNotMatch(new Regex("\"(Open|In|Out|Close)?(Value|Rate)\":[0-9]"), json);
            var l = StockSummaryRules.Shape(new StockLedgerDto
            {
                ShowValue = false, Item = new() { OpenQty = 5, OpenValue = 900, InQty = 1, InValue = 100 }, Rows = new() { new() { QtyIn = 1, Value = 100, BalQty = 6, BalValue = 1000 } },
            });
            Assert.Equal(6m, l.Item.CloseQty);
            Assert.DoesNotMatch(new Regex("\"(Open|In|Out|Close|Bal)?(Value|Rate)\":[0-9]"), JsonSerializer.Serialize(l));
        }

        [Fact]
        public void The_scripts_only_add_and_the_background_run_is_off()
        {
            var sql = Project("102_Finance_Stock_Summary.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)|\bTRUNCATE\b|\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE)\s+fin\.(Voucher|Posting|Ledger)", RegexOptions.IgnoreCase), sql);   // costing posts nothing
            Assert.Contains(@"Database\ProjectDB\102_Finance_Stock_Summary.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var menu = Source("EncryptzAPI", "Database", "MainDB", "124_Finance_Stock_Summary_Menu.sql");
            Assert.Contains($"(N'{FinanceStockReportController.Menu}'", menu);
            Assert.Contains($"(N'{FinanceStockReportController.ValueMenu}'", menu);
            Assert.Contains($"SELECT N'{FinanceStockCostingWorker.Setting}', N'0'", menu);
            Assert.DoesNotContain("sales-register", menu);
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        private static async Task Exec(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            foreach (var batch in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline).Where(b => b.Trim().Length > 0))
            {
                await using var cmd = new SqlCommand(batch, c) { CommandTimeout = 100 };
                await cmd.ExecuteNonQueryAsync();
            }
        }

        private static async Task<List<object?[]>> Rows(string cs, string sql, int result = 0)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new SqlCommand(sql, c) { CommandTimeout = 100 };
            await using var r = await cmd.ExecuteReaderAsync();
            for (var i = 0; i < result; i++) await r.NextResultAsync();
            var list = new List<object?[]>();
            while (await r.ReadAsync()) { var v = new object[r.FieldCount]; r.GetValues(v); list.Add(v.Select(x => x == DBNull.Value ? null : x).ToArray()); }
            return list;
        }

        /// <summary>On a copy of nothing: the stock tables of script 93 and just enough around them for script 102.</summary>
        [Fact]
        public async Task On_a_real_database_the_cost_is_written_and_the_report_ties()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZSS_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, @"
CREATE SCHEMA fin;
GO
CREATE TABLE fin.Setting (CompanyId INT, LocationId INT, SettingKey VARCHAR(60), SettingValue NVARCHAR(200));
CREATE TABLE fin.Unit (UnitId INT PRIMARY KEY, Symbol NVARCHAR(10), Decimals TINYINT);
CREATE TABLE fin.ItemGroup (ItemGroupId INT PRIMARY KEY, CompanyId INT, ParentId INT, Name NVARCHAR(100));
CREATE TABLE fin.Item (ItemId INT PRIMARY KEY, CompanyId INT, Kind TINYINT, Name NVARCHAR(200), Code NVARCHAR(50), ItemGroupId INT, BaseUnitId INT, MaintainStock BIT, Costing TINYINT, TrackBatch BIT, TrackExpiry BIT, TrackSerial BIT, NegativeStock TINYINT, IsActive BIT);
CREATE TABLE fin.Godown (GodownId INT PRIMARY KEY, CompanyId INT, LocationId INT, Name NVARCHAR(100), IsActive BIT);
CREATE TABLE fin.Ledger (LedgerId INT PRIMARY KEY, CompanyId INT, Name NVARCHAR(200));
CREATE TABLE fin.Voucher (VoucherId INT PRIMARY KEY, CompanyId INT, VoucherTypeId SMALLINT, VoucherNo NVARCHAR(40), Status TINYINT, PartyLedgerId INT, DcStockOut BIT);
CREATE TABLE fin.VoucherItem (VoucherItemId INT PRIMARY KEY, CompanyId INT, VoucherId INT, LineNum INT, SourceItemId INT, Qty DECIMAL(18,4), FreeQty DECIMAL(18,4), Factor DECIMAL(18,4), Taxable DECIMAL(18,2), StockValue DECIMAL(18,2));
GO
CREATE PROCEDURE fin.sp_SalesReturn_Save AS RETURN;
GO
CREATE PROCEDURE fin.sp_Grv_Revalue AS RETURN;
GO
INSERT INTO fin.Unit VALUES (1, N'NOS', 0);
INSERT INTO fin.Item VALUES (5, 7, 1, N'Compressor relay', N'CR-220', NULL, 1, 1, NULL, 0, 0, 0, 1, 1), (6, 7, 1, N'Unused', NULL, NULL, 1, 1, NULL, 0, 0, 0, 1, 1), (8, 8, 1, N'Other tenant', NULL, NULL, 1, 1, NULL, 0, 0, 0, 1, 1);
INSERT INTO fin.Godown VALUES (3, 7, 1, N'Back store', 1), (1, 7, 1, N'Main godown', 1), (9, 8, 1, N'Other', 1);
INSERT INTO fin.Ledger VALUES (40, 7, N'Joseph Engineering Works');
INSERT INTO fin.Voucher VALUES (101, 7, 12, N'GRN/0001', 1, 40, NULL), (102, 7, 1, N'INV/0001', 1, 40, NULL), (103, 7, 7, N'CN/0001', 1, 40, NULL), (104, 7, 2, N'PI/0001', 1, 40, NULL), (201, 8, 2, N'X', 1, NULL, NULL);
INSERT INTO fin.VoucherItem VALUES (1, 7, 101, 1, NULL, 10, 0, 1, 1000, NULL), (2, 7, 102, 1, NULL, 12, 0, 1, 3000, NULL), (3, 7, 103, 1, 2, 3, 0, 1, 750, NULL);");
                // the real stock engine: its tables and the write
                var engine = Project("93_Finance_Stock_Engine.sql");
                await Exec(cs, engine[engine.IndexOf("IF OBJECT_ID('fin.StockMove') IS NULL", StringComparison.Ordinal)..engine.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Stock_SyncOpenings", StringComparison.Ordinal)]
                    .Split("/* ----").Where((_, i) => i < 2).Aggregate((a, b) => a + "/* ----" + b));
                var script = Project("102_Finance_Stock_Summary.sql");
                await Exec(cs, script);
                await Exec(cs, script);                                                            // safe to re-run

                Task Write(int kind, int source, string lines, int company = 7)
                    => Exec(cs, $"EXEC fin.sp_Stock_Write @CompanyId = {company}, @SourceKind = {kind}, @SourceId = {source}, @Moves = N'{lines}'");
                static string Line(string date, decimal qin, decimal qout, decimal? rate, int godown = 3, int item = 5)
                    => $"[{{\"lineNo\":1,\"locationId\":1,\"godownId\":{godown},\"itemId\":{item},\"date\":\"{date}\",\"qtyIn\":{qin},\"qtyOut\":{qout},\"rate\":{(rate == null ? "null" : rate.ToString())}}}]";
                await Write(0, 1, Line("2026-04-01", 5, 0, 80));
                await Write(1, 101, Line("2026-11-10", 10, 0, 100));
                await Write(1, 102, Line("2026-12-05", 0, 12, null));
                await Write(1, 103, Line("2026-12-20", 3, 0, 1, godown: 1));
                await Write(1, 201, Line("2026-12-20", 4, 0, 10, godown: 9, item: 8), company: 8);

                var costing = new EncryptzBL.Infrastructure.Finance.FinanceStockCostingService(new DbHelper(new EncryptzBL.Common.Tenant.TenantContext { CompanyId = 7, ServiceDbConnectionString = cs }));
                Assert.Equal(1, await costing.RunPending(7, 1, TimeSpan.FromSeconds(20)));
                Assert.Equal(0, await costing.RunPending(7, 1, TimeSpan.FromSeconds(20)));          // nothing waits any more
                async Task<decimal> Cost(int voucher) => (decimal)(await Rows(cs, $"SELECT Value FROM fin.StockMove WHERE SourceKind = 1 AND SourceId = {voucher}"))[0][0]!;
                Assert.Equal(1120m, await Cost(102));                                              // 1,400 for 15, 12 of them
                Assert.Equal(280m, await Cost(103));                                               // 3 come back at what they went out at
                Assert.Single(await Rows(cs, "SELECT * FROM fin.CostRecalcQueue"));                // the other tenant's stays its own

                async Task<StockSummaryItemDto> Item(string from, string to)
                {
                    var svc = new EncryptzBL.Infrastructure.Finance.FinanceStockReportService(new DbHelper(new EncryptzBL.Common.Tenant.TenantContext { CompanyId = 7, ServiceDbConnectionString = cs }), costing);
                    var s = await svc.Summary(7, 1, new StockSummaryQueryDto { From = DateTime.Parse(from), To = DateTime.Parse(to) }, true);
                    Assert.True(s.Success, s.Message);
                    return Assert.Single(s.Data!.Items);
                }
                static (decimal, decimal?, decimal, decimal?, decimal, decimal?, decimal, decimal?) F(StockFiguresDto i) => (i.OpenQty, i.OpenValue, i.InQty, i.InValue, i.OutQty, i.OutValue, i.CloseQty, i.CloseValue);
                Assert.Equal((5m, 400m, 13m, 1280m, 12m, 1120m, 6m, 560m), F(await Item("2026-04-01", "2027-03-31")));   // whole months
                Assert.Equal((15m, 1400m, 3m, 280m, 12m, 1120m, 6m, 560m), F(await Item("2026-12-01", "2026-12-31")));
                Assert.Equal((3m, 280m, 3m, 280m, 0m, 0m, 6m, 560m), F(await Item("2026-12-10", "2026-12-25")));         // part of a month
                Assert.Equal((5m, 400m, 10m, 1000m, 12m, 1120m, 3m, 280m), F(await Item("2026-10-15", "2026-12-10")));   // both ends cut a month

                // the ledger ends where the summary does
                var ledger = await new EncryptzBL.Infrastructure.Finance.FinanceStockReportService(new DbHelper(new EncryptzBL.Common.Tenant.TenantContext { CompanyId = 7, ServiceDbConnectionString = cs }), costing)
                    .Ledger(7, 1, 5, new StockLedgerQueryDto { From = new DateTime(2026, 4, 1), To = new DateTime(2027, 3, 31) }, true);
                Assert.Equal(new[] { "GRN/0001", "INV/0001", "CN/0001" }, ledger.Data!.Rows.Select(r => r.VoucherNo));
                Assert.Equal((6m, (decimal?)560m), (ledger.Data.Rows[^1].BalQty, ledger.Data.Rows[^1].BalValue));
                Assert.Equal((6m, (decimal?)560m), (ledger.Data.Item.CloseQty, ledger.Data.Item.CloseValue));
                Assert.False((await new EncryptzBL.Infrastructure.Finance.FinanceStockReportService(new DbHelper(new EncryptzBL.Common.Tenant.TenantContext { CompanyId = 7, ServiceDbConnectionString = cs }), costing).Ledger(7, 1, 8, new(), true)).Success);   // another tenant's item

                // a bill that makes the GRV dearer costs the sale again
                await Exec(cs, "INSERT INTO fin.VoucherItem VALUES (4, 7, 104, 1, 1, 10, 0, 1, 1600, 1600); EXEC fin.sp_Grv_Revalue @CompanyId = 7, @GrvId = 101;");
                Assert.Equal(1600m, (await Item("2026-04-01", "2027-03-31")).InValue - await Cost(103));
                Assert.Equal(1600m, await Cost(102));                                              // 2,000 for 15, 12 of them

                // the setting changes to FIFO: costed again without a stock write
                await Exec(cs, "INSERT INTO fin.Setting VALUES (7, 0, 'Stock.Costing', N'FIFO');");
                Assert.Equal(1, await costing.RunPending(7, 1, TimeSpan.FromSeconds(20)));
                Assert.Equal(1520m, await Cost(102));                                              // 5 at 80, 7 at 160

                // stock that moved after the load is not overwritten
                Assert.False((bool)(await Rows(cs, "EXEC fin.sp_StockCost_Apply 7, 5, 1, 1, 99, 1, 0, N'[]'"))[0][0]!);
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
