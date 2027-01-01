using System.Reflection;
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
    /// <summary>Godown Transfer (page 40): goods from one godown of a branch to another (ProjectDB 105, MainDB 127).</summary>
    public class GodownTransferTests
    {
        // ── what it is worth, and that it changes nothing else ─────

        private static StockCostMove[] Transfer(long id, int day, decimal qty)
        {
            var pair = new[] { Move(id, day, 0, qty, type: 20), Move(id + 1, day, qty, 0, 1, 20) };
            foreach (var m in pair) m.SourceId = (int)id;
            return pair;
        }

        [Fact]
        public void A_transfer_is_worth_what_the_goods_cost_on_both_sides()
        {
            var bought = new[] { Move(1, 1, 10, 0, 1000), Move(2, 2, 10, 0, 1400) };
            var average = StockCosting.Values(StockCosting.Average, bought.Concat(Transfer(3, 5, 12)));
            Assert.Equal((1440m, 1440m), (average[3], average[4]));
            var fifo = StockCosting.Values(StockCosting.Fifo, bought.Concat(Transfer(3, 5, 12)));
            Assert.Equal((1280m, 1280m), (fifo[3], fifo[4]));                                      // 10 at 100 and 2 at 140
        }

        [Theory]
        [InlineData(StockCosting.Average)]
        [InlineData(StockCosting.Fifo)]
        public void Everything_else_costs_the_same_with_and_without_transfers(int costing)
        {
            var trade = new[] { Move(1, 1, 10, 0, 1000), Move(2, 2, 10, 0, 1400), Move(5, 6, 0, 12, type: 1), Move(6, 7, 0, 12, type: 1), Move(9, 8, 5, 0, 900), Move(10, 9, 1, 0, 1, 14) };
            var plain = StockCosting.Values(costing, trade);
            var with = StockCosting.Values(costing, trade.Concat(Transfer(3, 5, 4)).Concat(Transfer(7, 7, 6)).Concat(Transfer(11, 9, 1)));
            Assert.All(plain, p => Assert.Equal(p.Value, with[p.Key]));
        }

        [Fact]
        public void Goods_bought_on_the_day_can_be_moved_on_that_day_and_what_is_not_there_takes_the_last_cost()
        {
            Assert.Equal(200m, StockCosting.Values(1, Transfer(1, 5, 2).Append(Move(9, 5, 4, 0, 400)))[1]);
            Assert.Equal(300m, StockCosting.Values(1, Transfer(5, 5, 3).Append(Move(1, 1, 2, 0, 200)))[6]);
            Assert.Equal(0m, StockCosting.Values(1, Transfer(1, 5, 2))[2]);
        }

        [Fact]
        public void The_summary_of_the_branch_leaves_transfers_out_and_a_godown_shows_them()
        {
            StockSummaryDto Sum(int? godown) => StockSummaryRules.Build(
                new StockSummaryDto { GodownId = godown, ShowValue = true, Godowns = new() { new() { GodownId = 1 }, new() { GodownId = 3 } } },
                new[]
                {
                    new StockFigureRow { ItemId = 5, GodownId = 3, OpenQty = 10, OpenValue = 1000, InQty = 2, InValue = 200, OutQty = 5, OutValue = 500, MovedOutQty = 4, MovedOutValue = 400 },
                    new StockFigureRow { ItemId = 5, GodownId = 1, InQty = 4, InValue = 400, MovedInQty = 4, MovedInValue = 400 },
                },
                new[] { new StockSummaryItemDto { ItemId = 5 } }, Array.Empty<StockBatchRow>());
            var all = Sum(null).Items.Single();
            Assert.Equal((10m, 2m, 1m, 11m), (all.OpenQty, all.InQty, all.OutQty, all.CloseQty));
            Assert.Equal((200m, 100m, 1100m), (all.InValue!.Value, all.OutValue!.Value, all.CloseValue!.Value));
            Assert.Equal((2m, 5m, 7m), (Sum(3).Items.Single().InQty, Sum(3).Items.Single().OutQty, Sum(3).Items.Single().CloseQty));
            Assert.Equal((4m, 4m), (Sum(1).Items.Single().InQty, Sum(1).Items.Single().CloseQty));
        }

        // ── the rules ─────

        private static readonly DateTime Today = new(2026, 12, 27);
        private static GodownTransferLineDto L(int item, decimal qty, string? batch = null, params string[] serials) => new() { ItemId = item, ItemName = "Relay", Qty = qty, BatchNo = batch, Serials = serials.ToList() };
        private static GodownTransferDto T(params GodownTransferLineDto[] lines) => new() { VoucherDate = Today, FromGodownId = 3, ToGodownId = 1, Lines = lines.ToList() };

        [Fact]
        public void A_transfer_needs_a_date_two_godowns_and_quantities()
        {
            string? Check(Action<GodownTransferDto> change) { var t = T(L(5, 2)); change(t); return GodownTransferRules.Prepare(t, Today); }
            Assert.Null(Check(_ => { }));
            Assert.Contains("date", Check(t => t.VoucherDate = null));
            Assert.Contains("future", Check(t => t.VoucherDate = Today.AddDays(1)));
            Assert.Contains("leave", Check(t => t.FromGodownId = 0));
            Assert.Contains("go into", Check(t => t.ToGodownId = 0));
            Assert.Equal("Choose two different godowns.", Check(t => t.ToGodownId = 3));
            Assert.Contains("at least one", Check(t => t.Lines.Clear()));
            Assert.Contains("quantity", Check(t => t.Lines[0].Qty = 0));
            Assert.Contains("ticked twice", Check(t => t.Lines[0].Serials = new() { " A1", "a1" }));
            Assert.Contains("\"itemId\":5,\"batchNo\":null,\"qty\":2,\"serials\":[\"A1\"]", GodownTransferRules.LinesJson(new[] { L(5, 2, null, "A1") }));
        }

        [Fact]
        public void The_scripts_only_add_post_nothing_and_every_action_needs_its_right()
        {
            var sql = Project("105_Finance_Godown_Transfer.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)|\bTRUNCATE\b|\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE)\s+fin\.(Posting|LedgerMonthBalance|VoucherLedgerEntry|StockMove|StockMonthBalance)\b", RegexOptions.IgnoreCase), sql);
            Assert.Contains($"(N'{FinanceGodownTransferController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "127_Finance_Godown_Transfer_Menu.sql"));
            Assert.Contains(@"Database\ProjectDB\105_Finance_Godown_Transfer.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var rights = typeof(FinanceGodownTransferController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                .ToDictionary(m => m.Name, m => m.GetCustomAttribute<MenuRightAttribute>());
            Assert.All(rights.Values, r => Assert.Equal(FinanceGodownTransferController.Menu, r?.MenuPath));
            Assert.Equal((MenuRightKind.Save, MenuRightKind.Delete, MenuRightKind.View), (rights["Save"]!.Right, rights["Cancel"]!.Right, rights["Stock"]!.Right));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_goods_are_moved_changed_and_put_back()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZGT_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, Schema);
                await Exec(cs, @"ALTER TABLE fin.Godown ADD Kind TINYINT NOT NULL DEFAULT 1, IsDefault BIT NOT NULL DEFAULT 0;
GO
INSERT INTO fin.Godown (GodownId, CompanyId, LocationId, Name, IsActive, Kind) VALUES (20, 7, 1, N'In transit', 1, 9), (21, 7, 1, N'Joseph Coatings', 1, 5), (22, 7, 1, N'Old store', 0, 2);
INSERT INTO fin.VoucherSeries VALUES (20, 7, 20, 1, N'Main', N'GT', NULL, N'/', 0, 0, 0, 'P,B,Y,M,N,S', 4, 1, 1, 1, 1, 1);");
                var engine = Project("93_Finance_Stock_Engine.sql");
                await Exec(cs, engine[engine.IndexOf("IF OBJECT_ID('fin.StockMove') IS NULL", StringComparison.Ordinal)..engine.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Stock_SyncOpenings", StringComparison.Ordinal)]
                    .Split("/* ----").Where((_, i) => i < 2).Aggregate((a, b) => a + "/* ----" + b));
                await Exec(cs, Project("102_Finance_Stock_Summary.sql"));
                await Exec(cs, Project("104_Finance_Physical_Stock.sql"));
                await Exec(cs, Project("105_Finance_Godown_Transfer.sql"));
                await Exec(cs, Project("105_Finance_Godown_Transfer.sql"));                        // safe to re-run

                Task Write(int kind, int source, string lines) => Exec(cs, $"EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = {kind}, @SourceId = {source}, @Moves = N'{lines}'");
                static string M(int no, int item, string date, int qin, int qout, decimal rate, string extra = "", int godown = 3)
                    => $"{{\"lineNo\":{no},\"locationId\":1,\"godownId\":{godown},\"itemId\":{item},\"date\":\"{date}\",\"qtyIn\":{qin},\"qtyOut\":{qout},\"rate\":{rate}{extra}}}";
                await Write(0, 1, $"[{M(1, 5, "2026-04-01", 10, 0, 100)},{M(2, 9, "2026-04-01", 2, 0, 500, ",\"batchNo\":\"B1\",\"expiryDate\":\"2027-12-31\"")},{M(3, 4, "2026-04-01", 3, 0, 1000, ",\"serials\":[\"A1\",\"A2\",\"A3\"]")},{M(4, 5, "2026-04-01", 4, 0, 100, "", 1)}]");

                FinanceGodownTransferService Svc()
                {
                    var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                    return new(h, DispatchProxy.Create<IFinanceVoucherService, On>(), DispatchProxy.Create<IFinanceService, On>(), new FinanceStockCostingService(h));
                }
                async Task<List<GodownStockRowDto>> Stock(int from = 3, int to = 1, int? id = null, string on = "2026-11-30", int location = 1)
                    => (await Svc().Stock(7, location, new() { AsOn = DateTime.Parse(on), FromGodownId = from, ToGodownId = to, VoucherId = id }, true)).Data!.Rows;
                async Task<GodownTransferDto> Get(int id) => (await Svc().Get(7, 1, id, true)).Data!;
                Task<ApiResponse<GodownTransferSavedDto>> Save(GodownTransferDto t) => Svc().Save(7, 1, 5, null, t);
                async Task<decimal> Held(int godown, int item) => Convert.ToDecimal(await One(cs, $"SELECT ISNULL(SUM(QtyIn - QtyOut), 0) FROM fin.StockMove WHERE CompanyId = 7 AND GodownId = {godown} AND ItemId = {item}"));
                static GodownTransferDto On(string date, params GodownTransferLineDto[] lines) { var t = T(lines); t.VoucherDate = DateTime.Parse(date); return t; }

                // what can be moved
                var rows = await Stock();
                Assert.Equal(new[] { ("Compressor relay", 10m, 4m, 100m), ("Samsung S26", 2m, 0m, 500m), ("Split AC", 3m, 0m, 1000m) }, rows.Select(r => (r.ItemName!, r.FromQty, r.ToQty, r.UnitCost!.Value)));
                Assert.Equal(new[] { "A1", "A2", "A3" }, rows[2].Serials);
                Assert.Equal("B1", rows[1].BatchNo);
                Assert.Empty(await Stock(on: "2026-03-31"));
                Assert.Empty(await Stock(from: 9));                                                // another tenant's godown
                Assert.Empty(await Stock(location: 2));                                            // another branch
                Assert.Null((await Svc().Stock(7, 1, new() { AsOn = Today, FromGodownId = 3 }, false)).Data!.Rows[0].UnitCost);

                // moved
                var saved = await Save(On("2026-11-30", L(5, 3), L(9, 1, "B1"), L(4, 2, null, "A1", "A3")));
                Assert.True(saved.Success, saved.Message);
                Assert.Equal("GT/0001", saved.Data!.VoucherNo);
                Assert.Contains("Main godown", saved.Message);
                var id = saved.Data.VoucherId;
                Assert.Equal((7m, 7m, 1m, 1m, 1m, 2m), (await Held(3, 5), await Held(1, 5), await Held(3, 9), await Held(1, 9), await Held(3, 4), await Held(1, 4)));
                Assert.Equal(new[] { "A1", "A3" }, (await Stock(from: 1, to: 3)).Single(r => r.TrackSerial).Serials);
                var t = await Get(id);
                Assert.Equal(("Back store", "Main godown", 1), (t.FromGodown, t.ToGodown, t.Status));
                Assert.Equal(new decimal?[] { 300, 500, 2000 }, t.Lines.Select(l => l.Value));
                Assert.Equal((new DateTime(2027, 12, 31), 2), (t.Lines[1].ExpiryDate, t.Lines[2].Serials.Count));
                Assert.Null((await Svc().Get(7, 1, id, false)).Data!.Lines[0].Value);
                Assert.False((await Svc().Get(7, 2, id, true)).Success);                           // not the other branch's
                Assert.Equal(0, await One(cs, $"SELECT COUNT(*) FROM (SELECT ItemId FROM fin.StockMove WHERE SourceKind = 1 AND SourceId = {id} GROUP BY ItemId HAVING SUM(QtyIn - QtyOut) <> 0 OR SUM(CASE WHEN QtyIn > 0 THEN Value ELSE -Value END) <> 0) x"));

                // the reports: nothing for the branch, in and out for a godown
                async Task<List<Dictionary<string, object?>>> Read(string sql, int table)
                {
                    await using var c = new Microsoft.Data.SqlClient.SqlConnection(cs);
                    await c.OpenAsync();
                    await using var cmd = new Microsoft.Data.SqlClient.SqlCommand(sql, c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    for (var i = 0; i < table; i++) await r.NextResultAsync();
                    var list = new List<Dictionary<string, object?>>();
                    while (await r.ReadAsync()) list.Add(Enumerable.Range(0, r.FieldCount).ToDictionary(r.GetName, i => r.IsDBNull(i) ? null : r.GetValue(i)));
                    return list;
                }
                List<Dictionary<string, object?>> figures = new();
                for (var i = 0; i < 6 && !figures.Any(f => f.ContainsKey("MovedInQty")); i++)
                    figures = await Read("EXEC fin.sp_StockSummary @CompanyId = 7, @LocationId = 1, @From = '2026-11-01', @To = '2026-11-30'", i);
                var into = figures.Single(f => (int)f["ItemId"]! == 5 && (int)f["GodownId"]! == 1);
                Assert.Equal((3m, 3m, 300m), (Convert.ToDecimal(into["InQty"]), Convert.ToDecimal(into["MovedInQty"]), Convert.ToDecimal(into["MovedInValue"])));
                Assert.Equal(Convert.ToDecimal(into["InValue"]), Convert.ToDecimal(into["MovedInValue"]));
                async Task<List<Dictionary<string, object?>>> Ledger(string godown)
                {
                    for (var i = 0; i < 6; i++)
                        if (await Read($"EXEC fin.sp_StockItemLedger @CompanyId = 7, @LocationId = 1, @ItemId = 5, @From = '2026-11-01', @To = '2026-11-30'{godown}", i) is { Count: > 0 } x && x[0].ContainsKey("PartyName")) return x;
                    return new();
                }
                Assert.Empty(await Ledger(""));
                Assert.Equal("to Main godown", (await Ledger(", @GodownId = 3")).Single()["PartyName"]);
                Assert.Equal("from Back store", (await Ledger(", @GodownId = 1")).Single()["PartyName"]);

                // changed: the number stays, and what it moved before is not in the way
                Assert.Equal(10m, (await Stock(id: id))[0].FromQty);
                t.Lines[0].Qty = 10;
                t.Lines[2].Qty = 1; t.Lines[2].Serials.Remove("A3");
                var again = await Save(t);
                Assert.True(again.Success, again.Message);
                Assert.Equal(("GT/0001", 0m, 14m, 2m), (again.Data!.VoucherNo, await Held(3, 5), await Held(1, 5), await Held(3, 4)));
                Assert.Contains("Reload to see the latest", (await Save(t)).Message);              // the old copy

                // a serial moved on: the first transfer cannot be taken back
                var onward = await Save(new() { VoucherDate = new DateTime(2026, 11, 30), FromGodownId = 1, ToGodownId = 3, Lines = new() { L(4, 1, null, "A1") } });
                Assert.Equal("GT/0002", onward.Data!.VoucherNo);

                // refusals
                async Task<string> Refused(GodownTransferDto x, Action<GodownTransferDto>? change = null)
                {
                    change?.Invoke(x);
                    var r = await Save(x);
                    Assert.False(r.Success);
                    return r.Message!;
                }
                Assert.Contains("A9", await Refused(On("2026-11-30", L(4, 1, null, "A9"))));
                Assert.Contains("one serial number for each piece", await Refused(On("2026-11-30", L(4, 2, null, "A1"))));
                Assert.Contains("batch", await Refused(On("2026-11-30", L(9, 1))));
                Assert.Contains("two lines", await Refused(On("2026-11-30", L(5, 1), L(5, 2))));
                Assert.Contains("too many decimals", await Refused(On("2026-11-30", L(5, 1.5m))));
                Assert.Contains("Item not found", await Refused(On("2026-11-30", L(8, 1))));
                Assert.Contains("does not keep stock", await Refused(On("2026-11-30", L(10, 1))));
                Assert.Contains("books start", await Refused(On("2026-03-01", L(5, 1))));
                Assert.Contains("go into", await Refused(On("2026-11-30", L(5, 1)), x => x.ToGodownId = 2));       // the other branch's
                Assert.Contains("go into", await Refused(On("2026-11-30", L(5, 1)), x => x.ToGodownId = 22));      // switched off
                Assert.Contains("In transit", await Refused(On("2026-11-30", L(5, 1)), x => x.ToGodownId = 20));
                Assert.Contains("job worker", await Refused(On("2026-11-30", L(5, 1)), x => x.ToGodownId = 21));

                // list
                async Task<List<GodownTransferRowDto>> List(GodownTransferListQueryDto q, bool value = true, int location = 1) => (await Svc().List(7, location, q, value)).Data!.Rows;
                Assert.Equal(new[] { "GT/0002", "GT/0001" }, (await List(new())).Select(r => r.VoucherNo));
                Assert.Equal((3, "Compressor relay", 2500m), (await List(new()))[1] is var row ? (row.Lines, row.FirstItem, row.Value!.Value) : default);
                Assert.Equal("GT/0001", (await List(new() { Search = "relay" })).Single().VoucherNo);
                Assert.Equal(2, (await List(new() { Search = "A1", GodownId = 1 })).Count);
                Assert.Empty(await List(new() { GodownId = 22 }));
                Assert.Null((await List(new(), false))[0].Value);
                Assert.Empty(await List(new(), location: 2));

                // cancelled: the goods are back, the number stays
                async Task<ApiResponse<GodownTransferSavedDto>> Cancel(int v) => await Svc().Cancel(7, 1, 5, null, v, new() { Version = (await Get(v)).Version, Reason = "Wrong godown" });
                var blocked = await Cancel(id);
                Assert.False(blocked.Success);
                Assert.Contains("A1", blocked.Message);
                Assert.True((await Cancel(onward.Data.VoucherId)).Success);
                var back = await Cancel(id);
                Assert.True(back.Success, back.Message);
                Assert.Equal((10m, 4m, 3m, 0m, 2m), (await Held(3, 5), await Held(1, 5), await Held(3, 4), await Held(1, 4), await Held(3, 9)));
                Assert.Empty(await List(new()));
                Assert.Equal(2, (await List(new() { ShowCancelled = true })).Count);
                Assert.Equal(3, (await Get(id)).Lines.Count);
                Assert.Contains("already cancelled", (await Cancel(id)).Message);

                // the books lock
                await Exec(cs, "INSERT INTO fin.Setting VALUES (7, 0, 'Books.LockedUpTo', N'2026-11-30');");
                Assert.Contains("locked", await Refused(On("2026-11-30", L(5, 1))));
                Assert.Equal("CUXCX", await One(cs, "SELECT STRING_AGG(Action, '') WITHIN GROUP (ORDER BY VoucherId, Version) FROM fin.VoucherAudit"));
                Assert.Equal(0m, await One(cs, "SELECT SUM(Amount) FROM fin.Voucher WHERE VoucherTypeId = 20"));
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
