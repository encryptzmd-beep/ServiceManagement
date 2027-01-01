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
    /// <summary>Stock Journal (page 41): goods used and goods made from them (ProjectDB 106, MainDB 128).</summary>
    public class StockJournalTests
    {
        // ── the cost ─────

        [Theory]
        [InlineData(StockCosting.Average)]
        [InlineData(StockCosting.Fifo)]
        public void A_made_item_comes_in_at_what_was_used_and_can_be_sold_on_the_same_day(int costing)
        {
            var made = Move(5, 5, 10, 0, 1, 13);
            made.FixedValue = 26100;
            var v = StockCosting.Values(costing, new[] { Move(1, 5, 0, 4, type: 1), made });      // sold before it was typed
            Assert.Equal((26100m, 10440m), (v[5], v[1]));
            made.FixedValue = null;                                                              // a used item still waits: as written
            Assert.Equal(1m, StockCosting.Values(costing, new[] { made })[5]);
        }

        [Fact]
        public void Goods_bought_on_the_day_can_be_used_on_that_day()
            => Assert.Equal(200m, StockCosting.Values(1, new[] { Move(1, 5, 0, 2, type: 13), Move(9, 5, 4, 0, 400) })[1]);

        // ── the rules ─────

        private static readonly DateTime Today = new(2026, 12, 27);
        private static StockJournalLineDto L(int item, decimal qty, decimal? rate = null, string? batch = null, params string[] serials)
            => new() { ItemId = item, ItemName = "Item " + item, Qty = qty, TypedRate = rate, BatchNo = batch, Serials = serials.ToList() };
        private static StockJournalDto J(StockJournalLineDto[] used, StockJournalLineDto[] made, params (string, decimal)[] extras) => new()
        {
            VoucherDate = Today, FromGodownId = 3, ToGodownId = 1, Used = used.ToList(), Made = made.ToList(), Extras = extras.Select(e => new StockJournalExtraDto { Name = e.Item1, Amount = e.Item2 }).ToList(),
        };

        [Fact]
        public void A_journal_needs_a_date_goods_and_a_purpose_when_nothing_is_made()
        {
            string? Check(Action<StockJournalDto> change) { var j = J(new[] { L(5, 2) }, new[] { L(6, 1) }, ("Labour", 10)); change(j); return StockJournalRules.Prepare(j, Today); }
            Assert.Null(Check(_ => { }));
            Assert.Contains("date", Check(j => j.VoucherDate = null));
            Assert.Contains("future", Check(j => j.VoucherDate = Today.AddDays(1)));
            Assert.Contains("at least one", Check(j => { j.Used.Clear(); j.Made.Clear(); }));
            Assert.Contains("used from", Check(j => j.FromGodownId = 0));
            Assert.Contains("go into", Check(j => j.ToGodownId = 0));
            Assert.Null(Check(j => { j.Used.Clear(); j.FromGodownId = 0; }));
            Assert.Null(Check(j => j.ToGodownId = 3));                                            // used and made in one godown
            Assert.Equal("Item 5 is on both sides. An item is either used or made.", Check(j => j.Made[0] = L(5, 1)));
            Assert.Contains("quantity", Check(j => j.Made[0].Qty = 0));
            Assert.Contains("0 or more", Check(j => j.Made[0].TypedRate = -1));
            Assert.Contains("there twice", Check(j => j.Made[0].Serials = new() { "K1", " k1 " }));
            Assert.Contains("extra cost", Check(j => j.Extras[0].Name = " "));
            Assert.Contains("extra cost", Check(j => j.Extras[0].Amount = 0));
            Assert.Contains("add what was made", Check(j => { j.Made.Clear(); j.Purpose = 1; }));
            Assert.Contains("used for", Check(j => { j.Made.Clear(); j.Extras.Clear(); }));
            Assert.Null(Check(j => { j.Made.Clear(); j.Extras.Clear(); j.Purpose = 2; }));
        }

        [Fact]
        public void Without_the_value_right_costs_are_neither_shown_nor_changed()
        {
            var saved = J(new[] { L(5, 2) }, new[] { L(6, 1), L(7, 1, 610, "b1") }, ("Labour", 750));
            var sent = J(new[] { L(5, 2, 9) }, new[] { L(6, 1, 99), L(7, 2, null, "B1 "), L(8, 1, 5) }, ("Bribe", 9));
            StockJournalRules.KeepCosts(sent, saved);
            Assert.Equal(new decimal?[] { null, 610, null }, sent.Made.Select(l => l.TypedRate));
            Assert.Equal(("Labour", 750m), (sent.Extras.Single().Name, sent.Extras.Single().Amount));
            StockJournalRules.KeepCosts(sent, null);
            Assert.Empty(sent.Extras);
            saved.Used[0].UnitCost = saved.Used[0].Value = 5;
            StockJournalRules.HideCosts(saved);
            Assert.True(saved.Used.Concat(saved.Made).All(l => l.UnitCost == null && l.Value == null && l.TypedRate == null) && saved.Extras.Count == 0);
        }

        [Fact]
        public void The_scripts_only_add_post_nothing_and_every_action_needs_its_right()
        {
            var sql = Project("106_Finance_Stock_Journal.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)|\bTRUNCATE\b|\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE)\s+fin\.(Posting|LedgerMonthBalance|VoucherLedgerEntry)\b", RegexOptions.IgnoreCase), sql);
            Assert.Contains($"(N'{FinanceStockJournalController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "128_Finance_Stock_Journal_Menu.sql"));
            Assert.Contains(@"Database\ProjectDB\106_Finance_Stock_Journal.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var rights = typeof(FinanceStockJournalController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                .ToDictionary(m => m.Name, m => m.GetCustomAttribute<MenuRightAttribute>());
            Assert.All(rights.Values, r => Assert.Equal(FinanceStockJournalController.Menu, r?.MenuPath));
            Assert.Equal((MenuRightKind.Save, MenuRightKind.Delete, MenuRightKind.View), (rights["Save"]!.Right, rights["Cancel"]!.Right, rights["Items"]!.Right));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_goods_are_used_and_made_and_the_cost_follows()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZSJ_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, Schema);
                await Exec(cs, @"ALTER TABLE fin.Godown ADD Kind TINYINT NOT NULL DEFAULT 1, IsDefault BIT NOT NULL DEFAULT 0;
ALTER TABLE fin.VoucherAudit ADD AuditId INT IDENTITY(1,1) NOT NULL;
GO
INSERT INTO fin.Godown (GodownId, CompanyId, LocationId, Name, IsActive, Kind) VALUES (20, 7, 1, N'In transit', 1, 9), (21, 7, 1, N'Joseph Coatings', 1, 5);
INSERT INTO fin.VoucherSeries VALUES (13, 7, 13, 1, N'Main', N'SJ', NULL, N'/', 0, 0, 0, 'P,B,Y,M,N,S', 4, 1, 1, 1, 1, 1);
" + NewItems);
                var engine = Project("93_Finance_Stock_Engine.sql");
                await Exec(cs, engine[engine.IndexOf("IF OBJECT_ID('fin.StockMove') IS NULL", StringComparison.Ordinal)..engine.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Stock_SyncOpenings", StringComparison.Ordinal)]
                    .Split("/* ----").Where((_, i) => i < 2).Aggregate((a, b) => a + "/* ----" + b));
                foreach (var f in new[] { "102_Finance_Stock_Summary.sql", "104_Finance_Physical_Stock.sql", "105_Finance_Godown_Transfer.sql", "106_Finance_Stock_Journal.sql", "106_Finance_Stock_Journal.sql" })
                    await Exec(cs, Project(f));
                var vouchers = Project("72_Finance_Vouchers.sql");
                await Exec(cs, vouchers[vouchers.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Voucher_History", StringComparison.Ordinal)..vouchers.IndexOf("/* the last narrations of a type", StringComparison.Ordinal)]);

                Task Write(int kind, int source, string lines) => Exec(cs, $"EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = {kind}, @SourceId = {source}, @Moves = N'{lines}'");
                static string M(int no, int item, string date, int qin, int qout, decimal rate, string extra = "", int godown = 3)
                    => $"{{\"lineNo\":{no},\"locationId\":1,\"godownId\":{godown},\"itemId\":{item},\"date\":\"{date}\",\"qtyIn\":{qin},\"qtyOut\":{qout},\"rate\":{rate}{extra}}}";
                // 5 relay (100), 9 phone by batch (500), 4 AC by serial (1000); 101 kit, 102 scrap, 103 serial kit are made
                string Opening(decimal relay) => $"[{M(1, 5, "2026-04-01", 10, 0, relay)},{M(2, 9, "2026-04-01", 2, 0, 500, ",\"batchNo\":\"B1\",\"expiryDate\":\"2027-12-31\"")},{M(3, 4, "2026-04-01", 3, 0, 1000, ",\"serials\":[\"A1\",\"A2\",\"A3\"]")}]";
                await Write(0, 1, Opening(100));

                DbHelper Db() => new(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                FinanceStockJournalService Svc()
                {
                    var h = Db();
                    var (v, f, c) = (DispatchProxy.Create<IFinanceVoucherService, On>(), DispatchProxy.Create<IFinanceService, On>(), new FinanceStockCostingService(h));
                    return new(h, v, f, c, new FinanceGodownTransferService(h, v, f, c), new FinanceBomService(h, c));
                }
                async Task<StockJournalDto> Get(int id) => (await Svc().Get(7, 1, id, true)).Data!;
                Task<ApiResponse<GodownTransferSavedDto>> Save(StockJournalDto j, bool value = true) => Svc().Save(7, 1, 5, null, j, value);
                async Task<int> Saved(StockJournalDto j) { var r = await Save(j); Assert.True(r.Success, r.Message); return r.Data!.VoucherId; }
                async Task<decimal> Num(string sql) => Convert.ToDecimal(await One(cs, sql) ?? 0m);
                Task<decimal> Held(int godown, int item) => Num($"SELECT SUM(QtyIn - QtyOut) FROM fin.StockMove WHERE CompanyId = 7 AND GodownId = {godown} AND ItemId = {item}");
                Task<decimal> Worth(int item) => Num($"SELECT SUM(CASE WHEN QtyIn > 0 THEN Value ELSE -Value END) FROM fin.StockMove WHERE CompanyId = 7 AND ItemId = {item}");
                static StockJournalDto On(string date, StockJournalLineDto[] used, StockJournalLineDto[] made, params (string, decimal)[] extras) { var j = J(used, made, extras); j.VoucherDate = DateTime.Parse(date); return j; }
                static StockJournalLineDto[] Q(params StockJournalLineDto[] l) => l;

                Assert.Equal(new[] { 101, 102, 103 }, (await Svc().Items(7)).Data!.Select(i => i.ItemId).Where(i => i > 100).Order());
                Assert.DoesNotContain((await Svc().Items(7)).Data!, i => i.ItemId == 10);          // a service
                Assert.Equal(10m, (await Svc().Stock(7, 1, new() { AsOn = Today, FromGodownId = 3 }, true)).Data!.Rows.Single(r => r.ItemId == 5).FromQty);

                // used and made: 4 x 100 + 500 + 1000 + labour 100 = 2000; scrap 2 x 25 typed; 3 kits share 1950
                var id = await Saved(On("2026-11-10", Q(L(5, 4), L(9, 1, batch: "B1"), L(4, 1, null, null, "A2")), Q(L(101, 3), L(102, 2, 25)), ("Labour", 60), ("Freight", 40)));
                var j = await Get(id);
                Assert.Equal(("SJ/0001", "Back store", "Main godown", 1, null), (j.VoucherNo, j.FromGodown, j.ToGodown, j.Status, j.Purpose));
                Assert.Equal(new decimal?[] { 400, 500, 1000 }, j.Used.Select(l => l.Value));
                Assert.Equal(new decimal?[] { 1950, 50 }, j.Made.Select(l => l.Value));
                Assert.Equal(new decimal?[] { null, 25 }, j.Made.Select(l => l.TypedRate));
                Assert.Equal((650m, 0), (j.Made[0].UnitCost!.Value, j.Updating));
                Assert.Equal(new[] { ("Labour", 60m), ("Freight", 40m) }, j.Extras.Select(e => (e.Name!, e.Amount)));
                Assert.Equal(new[] { "A2" }, j.Used[2].Serials);
                Assert.Equal((6m, 1m, 2m, 3m, 2m), (await Held(3, 5), await Held(3, 9), await Held(3, 4), await Held(1, 101), await Held(1, 102)));
                Assert.False((await Svc().Get(7, 2, id, true)).Success);                            // the other branch
                Assert.False((await Svc().Get(8, 1, id, true)).Success);                            // another tenant
                var hidden = (await Svc().Get(7, 1, id, false)).Data!;
                Assert.True(hidden.Extras.Count == 0 && hidden.Made.All(l => l.TypedRate == null && l.Value == null));

                // a kit made into something else, and the purchase cost corrected afterwards: both follow, to the last paisa
                var second = await Saved(On("2026-11-12", Q(L(101, 2)), Q(L(103, 2, null, null, "K1", "K2"))));
                Assert.Equal(1300m, (await Get(second)).Made[0].Value);
                await Write(0, 1, Opening(130));                                                    // 4 x 130: 120 more
                Assert.Equal(new decimal?[] { 2070, 50 }, (await Get(id)).Made.Select(l => l.Value));
                Assert.Equal(1380m, (await Get(second)).Made[0].Value);
                Assert.Equal((690m, 1380m), (await Worth(101), await Worth(103)));
                Assert.Equal(0m, await Num("SELECT COUNT(*) FROM fin.CostRecalcQueue"));
                Assert.Equal(0m, await Num("SELECT COUNT(*) FROM fin.StockMonthBalance b CROSS APPLY (SELECT SUM(CASE WHEN m.QtyIn > 0 THEN m.Value ELSE 0 END) AS I, SUM(CASE WHEN m.QtyOut > 0 THEN m.Value ELSE 0 END) AS O FROM fin.StockMove m WHERE m.CompanyId = b.CompanyId AND m.LocationId = b.LocationId AND m.GodownId = b.GodownId AND m.ItemId = b.ItemId AND YEAR(m.MoveDate) * 100 + MONTH(m.MoveDate) = b.Ym) x WHERE x.I <> b.ValueIn OR x.O <> b.ValueOut"));

                // changed by someone who may not see costs: the typed cost and the extra costs stay; the number stays
                hidden.Made[0].Qty = 5; hidden.Version = (await Get(id)).Version;
                var edited = await Save(hidden, false);
                Assert.True(edited.Success, edited.Message);
                j = await Get(id);
                Assert.Equal(("SJ/0001", 2, 25m), (j.VoucherNo, j.Extras.Count, j.Made[1].TypedRate!.Value));
                Assert.Equal((2070m, 414m), (j.Made[0].Value!.Value, j.Made[0].UnitCost!.Value));
                Assert.Equal(828m, (await Get(second)).Made[0].Value);
                Assert.Contains("Reload to see the latest", (await Save(hidden, false)).Message);

                // shares that do not divide: 100 over 3 items; the paise add up
                var odd = await Saved(On("2026-11-13", Q(), Q(L(101, 1), L(102, 1)), ("Cost", 100.01m)));
                Assert.Equal(100.01m, (await Get(odd)).Made.Sum(l => l.Value));

                // only used, only made
                var use = On("2026-11-14", Q(L(5, 1)), Q());
                use.Purpose = 2;
                var waste = await Saved(use);
                Assert.Equal((2, 0, 130m), ((await Get(waste)).Purpose, (await Get(waste)).ToGodownId, (await Get(waste)).Used[0].Value!.Value));
                var added = await Saved(On("2026-11-15", Q(), Q(L(102, 4, 12.5m))));
                Assert.Equal((50m, 0), ((await Get(added)).Made[0].Value, (await Get(added)).FromGodownId));

                // the ledger of an item says made or used
                async Task<string?> Party(int item, int voucher) => (await Svc_Ledger(cs, item)).Single(r => r.VoucherId == voucher).PartyName;
                Assert.Equal(("made", "used", "used: Wastage"), (await Party(101, id), await Party(101, second), await Party(5, waste)));

                // refusals
                async Task<string> Refused(StockJournalDto x, Action<StockJournalDto>? change = null) { change?.Invoke(x); var r = await Save(x); Assert.False(r.Success); return r.Message!; }
                Assert.Contains("nothing is used", await Refused(On("2026-11-16", Q(), Q(L(101, 1)))));
                Assert.Contains("more than the used goods", await Refused(On("2026-11-16", Q(L(5, 1)), Q(L(102, 1, 5000)))));
                Assert.Contains("A9", await Refused(On("2026-11-16", Q(L(4, 1, null, null, "A9")), Q(L(101, 1)))));
                Assert.Contains("K1", await Refused(On("2026-11-16", Q(L(5, 1)), Q(L(103, 1, null, null, "K1")))));       // already in stock
                Assert.Contains("one serial number for each piece", await Refused(On("2026-11-16", Q(L(5, 1)), Q(L(103, 2, null, null, "K5")))));
                Assert.Contains("batch", await Refused(On("2026-11-16", Q(L(5, 1)), Q(L(9, 1)))));
                Assert.Contains("two lines", await Refused(On("2026-11-16", Q(L(5, 1), L(5, 1)), Q(L(101, 1)))));
                Assert.Contains("Item not found", await Refused(On("2026-11-16", Q(L(5, 1)), Q(L(8, 1)))));
                Assert.Contains("does not keep stock", await Refused(On("2026-11-16", Q(L(5, 1)), Q(L(10, 1)))));
                Assert.Contains("books start", await Refused(On("2026-03-01", Q(L(5, 1)), Q(L(101, 1)))));
                Assert.Contains("used from", await Refused(On("2026-11-16", Q(L(5, 1)), Q(L(101, 1))), x => x.FromGodownId = 2));       // the other branch's
                Assert.Contains("In transit", await Refused(On("2026-11-16", Q(L(5, 1)), Q(L(101, 1))), x => x.ToGodownId = 20));
                Assert.Contains("Job Work", await Refused(On("2026-11-16", Q(L(5, 1)), Q(L(101, 1))), x => x.ToGodownId = 21));

                // list
                async Task<List<StockJournalRowDto>> List(StockJournalListQueryDto q, bool value = true, int location = 1) => (await Svc().List(7, location, q, value)).Data!.Rows;
                Assert.Equal(new[] { "SJ/0005", "SJ/0004", "SJ/0003", "SJ/0002", "SJ/0001" }, (await List(new())).Select(r => r.VoucherNo));
                Assert.Equal(new[] { 3, 2, 3, 1, 1 }, (await List(new())).Select(r => r.Kind));
                var first = (await List(new())).Last();
                Assert.Equal((3, 2, "Kit", 2120m), (first.UsedLines, first.MadeLines, first.MadeItem, first.Value!.Value));
                Assert.Equal("SJ/0004", (await List(new() { Kind = 2 })).Single().VoucherNo);
                Assert.Equal("SJ/0002", (await List(new() { Search = "K2" })).Single().VoucherNo);
                Assert.Null((await List(new(), false))[0].Value);
                Assert.Empty(await List(new(), location: 2));

                // a circle over goods used before they were there ends, and says a finite cost
                var ring1 = await Saved(On("2026-11-20", Q(L(104, 5)), Q(L(105, 5)), ("Work", 10)));
                await Saved(On("2026-11-21", Q(L(105, 5)), Q(L(104, 9)), ("Work", 10)));
                Assert.True(await new FinanceStockCostingService(Db()).RunPending(7, 1, TimeSpan.FromSeconds(20)) < 200);
                Assert.Equal(0m, await Num("SELECT COUNT(*) FROM fin.CostRecalcQueue"));
                Assert.InRange((await Get(ring1)).Made[0].Value!.Value, 10m, 1000m);

                // cancelled: the stock is as it was
                async Task<ApiResponse<GodownTransferSavedDto>> Cancel(int v) => await Svc().Cancel(7, 1, 5, null, v, new() { Version = (await Get(v)).Version, Reason = "Typed twice" });
                var used = On("2026-11-22", Q(L(103, 1, null, null, "K1")), Q());
                used.Purpose = 4; used.FromGodownId = 1;
                var gone = await Saved(used);
                var blocked = await Cancel(second);
                Assert.False(blocked.Success);
                Assert.Contains("K1", blocked.Message);
                Assert.True((await Cancel(gone)).Success);
                Assert.True((await Cancel(second)).Success);
                var back = await Cancel(id);
                Assert.True(back.Success, back.Message);
                Assert.Equal((9m, 2m, 3m, 0m), (await Held(3, 5), await Held(3, 9), await Held(3, 4), await Held(1, 103)));
                Assert.Contains("already cancelled", (await Cancel(id)).Message);
                Assert.Equal(3, (await Get(id)).Used.Count);

                await Exec(cs, "INSERT INTO fin.Setting VALUES (7, 0, 'Books.LockedUpTo', N'2026-11-30');");
                Assert.Contains("locked", await Refused(On("2026-11-30", Q(L(5, 1)), Q(L(101, 1)))));
                Assert.Equal(0m, await Num("SELECT SUM(Amount) FROM fin.Voucher WHERE VoucherTypeId = 13"));
                // the history has the extra costs, for those who may see costs only
                Assert.Contains("Labour", string.Concat((await Svc().History(7, 1, id, true)).Data!.Select(a => a.Snapshot)));
                var noCosts = string.Concat((await Svc().History(7, 1, id, false)).Data!.Select(a => a.Snapshot));
                Assert.Contains("SJ/", noCosts);
                Assert.DoesNotContain("Labour", noCosts);
                Assert.DoesNotContain("\"rate\"", noCosts);
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }

        private static async Task<List<StockLedgerRowDto>> Svc_Ledger(string cs, int item)
        {
            await using var c = new Microsoft.Data.SqlClient.SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new Microsoft.Data.SqlClient.SqlCommand($"EXEC fin.sp_StockItemLedger @CompanyId = 7, @LocationId = 1, @ItemId = {item}, @From = '2026-11-01', @To = '2026-11-30'", c);
            await using var r = await cmd.ExecuteReaderAsync();
            var list = new List<StockLedgerRowDto>();
            do
            {
                if (!Enumerable.Range(0, r.FieldCount).Any(i => r.GetName(i) == "PartyName")) continue;
                while (await r.ReadAsync()) list.Add(new() { VoucherId = Convert.ToInt32(r["VoucherId"]), PartyName = r["PartyName"] as string });
            } while (await r.NextResultAsync());
            return list;
        }
        private const string NewItems = @"INSERT INTO fin.Item VALUES
 (101, 7, 1, N'Kit', N'KIT-3M', NULL, NULL, 1, 1, NULL, 0, 0, 0, 1, NULL, 1), (102, 7, 1, N'Scrap', NULL, NULL, NULL, 1, 1, NULL, 0, 0, 0, 1, NULL, 1), (103, 7, 1, N'Serial kit', NULL, NULL, NULL, 1, 1, NULL, 0, 0, 1, 1, NULL, 1),
 (104, 7, 1, N'Ring A', NULL, NULL, NULL, 1, 1, NULL, 0, 0, 0, 1, NULL, 0), (105, 7, 1, N'Ring B', NULL, NULL, NULL, 1, 1, NULL, 0, 0, 0, 1, NULL, 0);";
    }
}
