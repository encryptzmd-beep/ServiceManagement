using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Xunit;
using static EncryptzTests.StockCountTests;

namespace EncryptzTests
{
    /// <summary>Finance › Reports › Stock Analysis (page 47): movement, reorder and ageing (ProjectDB 115, MainDB 134).</summary>
    public class StockAnalysisTests
    {
        private static StockMovementRowDto Row(decimal qty, decimal wentOut, decimal value = 100) => new() { Qty = qty, WentOut = wentOut, Value = value };

        [Fact]
        public void Movement_is_told_by_how_long_the_stock_lasts()
        {
            StockMovementRowDto One(decimal qty, decimal wentOut, int days = 90) => Assert.Single(StockAnalysisRules.Movement(new[] { Row(qty, wentOut) }, days, true));
            Assert.Equal((StockAnalysisRules.Fast, 24, 15m), (One(12, 45).Moves, One(12, 45).Lasts, One(12, 45).InMonth));
            Assert.Equal((StockAnalysisRules.Fast, StockAnalysisRules.Normal), (One(30, 90).Moves, One(31, 90).Moves));
            Assert.Equal((StockAnalysisRules.Normal, StockAnalysisRules.Slow), (One(90, 90).Moves, One(91, 90).Moves));
            Assert.Equal((StockAnalysisRules.NotMoving, null), (One(5, 0).Moves, One(5, 0).Lasts));
            Assert.Equal((StockAnalysisRules.NotMoving, 0m), (One(5, -2).Moves, One(5, -2).WentOut));       // more came back than went out
            Assert.Equal((StockAnalysisRules.OutOfStock, 20m), (One(0, 60).Moves, One(0, 60).InMonth));
            Assert.Equal(StockAnalysisRules.OutOfStock, One(-3, 1).Moves);
            Assert.Empty(StockAnalysisRules.Movement(new[] { Row(0, 0), Row(-1, 0) }, 90, true));
            Assert.Null(Assert.Single(StockAnalysisRules.Movement(new[] { Row(1, 1) }, 90, false)).Value);
            Assert.Equal((90, 90, 180), (StockAnalysisRules.Period(null), StockAnalysisRules.Period(7), StockAnalysisRules.Period(180)));
        }

        [Theory]
        [InlineData(0, 0, 0, 20, null, 10, 0, 20)]
        [InlineData(12, 5, 0, 25, null, 5, 0, 8)]
        [InlineData(46, 0, 0, 50, null, 25, 0, 25)]       // at least the minimum order
        [InlineData(20, 30, 0, 50, null, null, 0, 0)]     // on order: the level is reached
        [InlineData(20, 0, 30, 50, null, null, 0, 0)]     // on the way from another branch
        [InlineData(5, 0, 0, 50, 10, null, 0, 5)]         // the branch has its own level
        [InlineData(0, 0, 0, 50, 0, 5, 0, 0)]             // never at this branch
        [InlineData(0, 0, 0, null, null, 5, 0, 0)]
        [InlineData(-2, 0, 0, 3, null, null, 0, 5)]
        [InlineData(0.25, 0, 0, 2, null, null, 0, 2)]     // whole pieces
        [InlineData(0.25, 0, 0, 2, null, null, 2, 1.75)]
        public void What_to_order(double qty, double onOrder, double onTheWay, object? item, object? branch, object? min, int decimals, double expected)
        {
            static decimal? D(object? v) => v == null ? null : Convert.ToDecimal(v);
            var r = new StockReorderRowDto { Qty = (decimal)qty, OnOrder = (decimal)onOrder, OnTheWay = (decimal)onTheWay, ItemLevel = D(item), BranchLevel = D(branch), MinOrderQty = D(min), Decimals = decimals, LastRate = 10, Days = 90 };
            StockAnalysisRules.Reorder(new() { r }, true);
            Assert.Equal(((decimal)expected, (decimal)expected * 10), (r.ToOrder, r.Amount));
            StockAnalysisRules.Reorder(new() { r }, false);
            Assert.Null(r.LastRate);
            Assert.Null(r.Amount);
        }

        [Fact]
        public void Ages_and_their_values_add_up_to_the_item()
        {
            var on = new DateTime(2026, 12, 29);
            Assert.Equal(new[] { 0, 0, 1, 1, 2, 3, 3, 4 }, new[] { 0, 30, 31, 60, 90, 91, 180, 181 }.Select(d => StockAnalysisRules.Age(on, on.AddDays(-d))));
            StockAgeRow D(int item, int back, decimal qty, bool opening = false) => new() { ItemId = item, InDate = on.AddDays(-back), Qty = qty, Opening = opening };
            List<StockAgeingRowDto> Rows() => new() { new() { ItemId = 1, Name = "Relay", Qty = 3, Value = 100 }, new() { ItemId = 2, Name = "Cleaner", Qty = 24, Value = 4320 } };
            var days = new[] { D(1, 5, 1), D(1, 40, 1), D(1, 100, 1), D(2, 272, 24, true) };
            var r = StockAnalysisRules.Ageing(Rows(), days, on, true);
            Assert.Equal(new[] { "Cleaner", "Relay" }, r.Select(x => x.Name));           // the oldest first
            Assert.True(r[0].Opening);
            Assert.Equal(new[] { 1m, 1, 0, 1, 0 }, r[1].Ages);
            Assert.Equal(new[] { 33.33m, 33.33m, 0, 33.34m, 0 }, r[1].AgeValues);
            Assert.False(r[1].Opening);
            var hidden = JsonSerializer.Serialize(StockAnalysisRules.Ageing(Rows(), days, on, false));
            Assert.Contains("\"Value\":null,\"Ages\"", hidden);
            Assert.DoesNotContain("4320", hidden);
        }

        [Fact]
        public void The_scripts_only_add_and_the_page_needs_its_rights()
        {
            var sql = Project("115_Finance_Stock_Analysis.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bUSE\s+\[|\bALTER\s+(COLUMN|TABLE)\b", RegexOptions.IgnoreCase), sql);
            Assert.Contains($"(N'{FinanceStockReportController.AnalysisMenu}'", Source("EncryptzAPI", "Database", "MainDB", "134_Finance_Stock_Analysis_Menu.sql"));
            Assert.Contains(@"Database\ProjectDB\115_Finance_Stock_Analysis.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            foreach (var (name, kind) in new[] { ("Movement", MenuRightKind.View), ("Reorder", MenuRightKind.View), ("Ageing", MenuRightKind.View), ("SetLevel", MenuRightKind.Edit) })
            {
                var right = typeof(FinanceStockReportController).GetMethod(name)!.GetCustomAttribute<MenuRightAttribute>();
                Assert.Equal((FinanceStockReportController.AnalysisMenu, kind), (right!.MenuPath, right.Right));
            }
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_movement_reorder_and_ageing_follow_the_vouchers()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZSA_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, Schema);
                await Exec(cs, JobWorkTests.More);
                await Exec(cs, @"
ALTER TABLE fin.Ledger ADD Mobile VARCHAR(15);
ALTER TABLE fin.Item ADD ProductMasterId INT, ReorderLevel DECIMAL(18,4), MinOrderQty DECIMAL(18,4);
ALTER TABLE fin.VoucherItem ADD ItemId INT, Rate DECIMAL(18,4), DiscountPct DECIMAL(5,2) DEFAULT 0, ClosedQty DECIMAL(18,4) DEFAULT 0;
ALTER TABLE fin.Voucher ADD ClosedAt DATETIME2(0);
CREATE TABLE fin.VoucherItemSerial (VoucherItemId INT, SerialNo NVARCHAR(60));
CREATE TABLE dbo.ProductMaster (ProductMasterId INT PRIMARY KEY, WarrantyMonths INT);");
                var engine = Project("93_Finance_Stock_Engine.sql");
                await Exec(cs, engine[engine.IndexOf("IF OBJECT_ID('fin.StockMove') IS NULL", StringComparison.Ordinal)..engine.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Stock_SyncOpenings", StringComparison.Ordinal)]
                    .Split("/* ----").Where((_, i) => i < 2).Aggregate((a, b) => a + "/* ----" + b));
                foreach (var sql in new[] { Project("102_Finance_Stock_Summary.sql"), Project("104_Finance_Physical_Stock.sql"), Project("105_Finance_Godown_Transfer.sql"), Project("106_Finance_Stock_Journal.sql"),
                    Project("108_Finance_Branch_Transfer.sql"), JobWorkTests.Proc("110_Finance_One_Lock_Order.sql", "fin.sp_Books_Turn"), Project("112_Finance_Job_Work.sql"), Project("113_Finance_Batch_Expiry.sql"),
                    Project("114_Finance_Serial_Tracking.sql"), Project("115_Finance_Stock_Analysis.sql"), Project("115_Finance_Stock_Analysis.sql") })
                    await Exec(cs, sql);

                await Exec(cs, @"
INSERT INTO fin.Ledger (LedgerId, CompanyId, GroupId, Name, IsSystem) VALUES (40, 7, 26, N'Kerala Electricals Supply', 0), (41, 7, 26, N'ABC Hospital', 0);
UPDATE fin.Item SET ReorderLevel = 20, MinOrderQty = 5 WHERE ItemId = 5;
SET IDENTITY_INSERT fin.Voucher ON;
INSERT INTO fin.Voucher (VoucherId, CompanyId, LocationId, VoucherTypeId, VoucherNo, Status, PartyLedgerId, VoucherDate) VALUES
 (201, 7, 1, 2, N'PI/1', 1, 40, '2026-06-01'), (202, 7, 1, 2, N'PI/2', 1, 24, '2026-11-20'), (203, 7, 1, 1, N'INV/1', 1, 41, NULL), (204, 7, 1, 7, N'CN/1', 1, 41, NULL), (205, 7, 1, 20, N'GT/1', 1, NULL, NULL),
 (206, 7, 1, 8, N'DN/1', 1, 40, NULL), (207, 7, 1, 15, N'BT/1', 1, NULL, NULL), (208, 7, 1, 10, N'PO/1', 1, 40, '2026-12-20'), (209, 7, 1, 10, N'PO/2', 2, 40, '2026-12-21'), (210, 7, 1, 12, N'GRN/2', 1, 40, '2026-12-22'),
 (211, 7, 1, 10, N'PO/3', 3, 40, '2026-12-23'), (212, 7, 1, 14, N'PS/1', 1, NULL, NULL), (213, 7, 1, 1, N'INV/0', 1, 41, NULL);
SET IDENTITY_INSERT fin.Voucher OFF;
INSERT INTO fin.VoucherItem (VoucherItemId, CompanyId, VoucherId, LineNum, ItemId, Qty, Factor, Rate, DiscountPct, ClosedQty, SourceItemId) VALUES
 (1, 7, 201, 1, 5, 30, 1, 90, 0, 0, NULL), (2, 7, 202, 1, 5, 1, 10, 1000, 10, 0, NULL), (3, 7, 208, 1, 5, 1, 10, 900, 0, 0, NULL), (4, 7, 209, 1, 5, 2, 1, 90, 0, 0, NULL), (5, 7, 210, 1, 5, 7, 1, 90, 0, 0, 3), (6, 7, 211, 1, 5, 99, 1, 90, 0, 0, NULL);");
                static string M(int no, string date, decimal qin, decimal qout, int item = 5, decimal? rate = 100, int godown = 3) => $"{{\"lineNo\":{no},\"locationId\":1,\"godownId\":{godown},\"itemId\":{item},\"date\":\"{date}\",\"qtyIn\":{qin},\"qtyOut\":{qout},\"rate\":{rate?.ToString() ?? "null"}}}";
                Task Write(int voucher, params string[] moves) => Exec(cs, $"EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = 1, @SourceId = {voucher}, @Moves = N'[{string.Join(",", moves)}]'");
                await Write(201, M(1, "2026-06-01", 30, 0), M(2, "2026-06-01", 8, 0, 11));
                await Write(213, M(1, "2026-07-01", 0, 1, 11));                       // before the period
                await Write(202, M(1, "2026-11-20", 10, 0));
                await Write(203, M(1, "2026-12-01", 0, 20));
                await Write(204, M(1, "2026-12-05", 2, 0));                           // came back: less went out, and it is not new stock
                await Write(205, M(1, "2026-12-06", 0, 5), M(2, "2026-12-06", 5, 0, godown: 1));
                await Write(206, M(1, "2026-12-07", 0, 4));                           // back to the supplier: not a use
                await Write(207, M(1, "2026-12-08", 0, 3));                           // sent to another branch

                var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var svc = new FinanceStockReportService(h, new FinanceStockCostingService(h));
                var on = new DateTime(2026, 12, 29);

                var mv = (await svc.Movement(7, 1, on, 90, true)).Data!;
                Assert.Equal((new DateTime(2026, 10, 1), 90), (mv.From, mv.Days));
                var relay = mv.Rows.Single(r => r.ItemId == 5);
                Assert.Equal((15m, 21m, 7m, StockAnalysisRules.Normal, new DateTime(2026, 12, 8)), (relay.Qty, relay.WentOut, relay.InMonth, relay.Moves, relay.LastOut));
                var stand = mv.Rows.Single(r => r.ItemId == 11);
                Assert.Equal((StockAnalysisRules.NotMoving, new DateTime(2026, 7, 1), (DateTime?)null), (stand.Moves, stand.LastOut, stand.FirstIn));
                Assert.Equal(212, (await svc.Movement(7, 1, on, 365, true)).Data!.Days);                          // the stock starts on 01-06
                Assert.Equal(new DateTime(2026, 6, 1), (await svc.Movement(7, 1, new(2026, 6, 20), 30, true)).Data!.Rows.Single(r => r.ItemId == 11).FirstIn);

                var age = (await svc.Ageing(7, 1, on, true)).Data!;
                var a = age.Rows.Single(r => r.ItemId == 5);
                Assert.Equal(new[] { 0m, 10, 0, 0, 5 }, a.Ages);                       // the return and the transfer are not new
                Assert.Equal((new DateTime(2026, 6, 1), a.Value!.Value), (a.Oldest!.Value, a.AgeValues!.Sum()));
                var summary = (await svc.Summary(7, 1, new() { From = new(2026, 4, 1), To = on }, true)).Data!;
                Assert.Equal(summary.Items.Sum(i => i.CloseValue), age.Rows.Sum(r => r.Value));
                Assert.Equal(age.Rows.Sum(r => r.Value), mv.Rows.Sum(r => r.Value));
                Assert.Equal(40m, (await svc.Ageing(7, 1, new(2026, 11, 30), false)).Data!.Rows.Single(r => r.ItemId == 5).Qty);
                Assert.Null((await svc.Ageing(7, 1, on, false)).Data!.Rows[0].Value);

                // reorder: stock 15 + on order (10 less 7 received, and 2 that wait for approval) = 20, the level: nothing. With 30 at the branch: 10
                async Task<StockReorderRowDto> Reorder(int item = 5, bool rate = true) => (await svc.Reorder(7, 1, rate)).Data!.Rows.Single(r => r.ItemId == item);
                var o = await Reorder();
                Assert.Equal((15m, 5m, 0m, 0m), (o.Qty, o.OnOrder, o.OnTheWay, o.ToOrder));
                Assert.Equal(("Joseph Coatings", 90m), (o.SupplierName, o.LastRate));                             // the last bill, for one piece, less the discount
                Assert.True((await svc.SetLevel(7, 1, 5, 30, 5, null)).Success);
                Assert.True((await svc.SetLevel(7, 1, 5, 30, 5, null)).Success);                                  // no change: not on the Audit Trail again
                o = await Reorder();
                Assert.Equal((20m, 30m, 10m, 900m), (o.ItemLevel, o.BranchLevel, o.ToOrder, o.Amount));
                Assert.Null((await Reorder(rate: false)).LastRate);
                Assert.Equal(30m, await new FinanceStockService(h).BranchLevel(7, 1, 5));
                Assert.Null(await new FinanceStockService(h).BranchLevel(7, 2, 5));
                Assert.True((await svc.SetLevel(7, 1, 5, null, 5, null)).Success);
                Assert.Null((await Reorder()).BranchLevel);
                var trail = await new Probe(h).Trail();
                Assert.Equal(2, trail.Count);
                Assert.Equal("[{\"field\":\"Reorder level, Koratty\",\"old\":\"\",\"new\":\"30\"}]", trail[0].Changes);
                Assert.Null((await Reorder(11)).ItemLevel);                                                       // in stock without a level: told as such
                foreach (var (company, branch, item, level) in new (int, int, int, decimal?)[] { (7, 1, 8, 5), (7, 1, 10, 5), (7, 9, 5, 5), (7, 0, 5, 5), (7, 1, 5, -1) })
                    Assert.False((await svc.SetLevel(company, branch, item, level, 5, null)).Success);            // another tenant's item, a service, another tenant's branch, no branch, below 0

                // below zero: no age, told apart
                await Write(212, M(1, "2026-12-20", 0, 9, 12, null));
                var below = (await svc.Ageing(7, 1, on, true)).Data!;
                Assert.Equal(1, below.BelowZero);
                Assert.DoesNotContain(below.Rows, r => r.ItemId == 12);

                foreach (var (company, branch) in new[] { (7, 2), (8, 1) })
                {
                    Assert.Empty((await svc.Movement(company, branch, on, 90, true)).Data!.Rows);
                    Assert.Empty((await svc.Ageing(company, branch, on, true)).Data!.Rows);
                    Assert.DoesNotContain((await svc.Reorder(company, branch, true)).Data!.Rows, r => r.Qty != 0 || r.OnOrder != 0 || r.SupplierId != null);
                }
                Assert.False((await svc.Movement(7, 0, on, 90, true)).Success);
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }

        private sealed class AuditRow { public string Changes { get; set; } = ""; }
        private sealed class Probe(DbHelper db) : BaseRepository(db)
        {
            public Task<List<AuditRow>> Trail() => GetListAsync<AuditRow>("sp_executesql", new[] { SqlParameterHelper.Input("@stmt", "SELECT Changes FROM fin.MasterAudit WHERE EntityName = 'Item' AND EntityId = 5") });
        }
    }
}
