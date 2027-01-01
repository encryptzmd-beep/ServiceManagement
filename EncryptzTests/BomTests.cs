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
    /// <summary>BOM (page 42): what an item is made of (ProjectDB 107, MainDB 129), and Fill from BOM in Stock Journal.</summary>
    public class BomTests
    {
        private static BomLineDto C(int item, decimal qty, decimal loss = 0) => new() { ItemId = item, ItemName = "I" + item, UnitSymbol = "NOS", Qty = qty, LossPct = loss };
        private static BomLineDto By(int item, decimal qty, decimal? cost) => new() { ItemId = item, ItemName = "I" + item, UnitSymbol = "KGS", Qty = qty, UnitCost = cost };
        private static BomDto B(int made, decimal qty, BomLineDto[] used, BomLineDto[]? by = null, params (string, decimal)[] extras) => new()
        {
            ItemId = made, ItemName = "Kit", UnitSymbol = "NOS", Qty = qty, Components = used.ToList(), ByProducts = (by ?? Array.Empty<BomLineDto>()).ToList(),
            Extras = extras.Select(e => new BomExtraDto { Name = e.Item1, Amount = e.Item2 }).ToList(),
        };

        [Fact]
        public void It_is_checked_before_the_database()
        {
            Assert.Null(BomRules.Prepare(B(1, 10, new[] { C(5, 30, 3) }, new[] { By(6, 1.5m, 610) }, (" Labour ", 750)), true));
            Assert.Equal("Choose the item made.", BomRules.Prepare(B(0, 10, new[] { C(5, 1) }), true));
            Assert.Equal("Type how many the quantities below are for.", BomRules.Prepare(B(1, 0, new[] { C(5, 1) }), true));
            Assert.Equal("Add at least one component.", BomRules.Prepare(B(1, 1, Array.Empty<BomLineDto>(), new[] { By(6, 1, 1) }), true));
            Assert.Equal("Type the quantity of I5.", BomRules.Prepare(B(1, 1, new[] { C(5, 0) }), true));
            Assert.Equal("The loss of I5 is between 0 and 100 %.", BomRules.Prepare(B(1, 1, new[] { C(5, 1, 101) }), true));
            Assert.Equal("Type the cost of one I6, or 0 when it is worth nothing.", BomRules.Prepare(B(1, 1, new[] { C(5, 1) }, new[] { By(6, 1, null) }), true));
            Assert.Null(BomRules.Prepare(B(1, 1, new[] { C(5, 1) }, new[] { By(6, 1, null) }), false));       // may not see costs, so cannot type one
            Assert.Equal("The cost of I6 is 0 or more.", BomRules.Prepare(B(1, 1, new[] { C(5, 1) }, new[] { By(6, 1, -1) }), true));
            Assert.Equal("Type what each extra cost is for, and an amount above 0.", BomRules.Prepare(B(1, 1, new[] { C(5, 1) }, null, ("", 5)), true));
        }

        [Fact]
        public void Without_the_value_right_costs_stay_and_the_history_has_no_amount()
        {
            var saved = B(1, 10, new[] { C(5, 30, 2) }, new[] { By(6, 1.5m, 610) }, ("Labour", 750));
            var sent = B(1, 10, new[] { C(5, 30, 3) }, new[] { By(6, 2, 1), By(7, 1, 9) }, ("Other", 1));
            BomRules.KeepCosts(sent, saved);
            Assert.Equal(new decimal?[] { 610, null }, sent.ByProducts.Select(l => l.UnitCost));
            Assert.Equal(("Labour", 750m), (sent.Extras.Single().Name, sent.Extras.Single().Amount));
            Assert.Equal("[{\"field\":\"I5\",\"old\":\"30 NOS, loss 2 %\",\"new\":\"30 NOS, loss 3 %\"}]", BomRules.Changes(saved, B(1, 10, new[] { C(5, 30, 3) }, new[] { By(6, 1.5m, 610) }, ("Labour", 750))));
            var all = BomRules.Changes(saved, B(1, 10, new[] { C(8, 1) }, new[] { By(6, 1.5m, 99) }, ("Labour", 800))) + BomRules.Changes(null, saved);
            Assert.Contains("\"field\":\"I5\",\"old\":\"30 NOS, loss 2 %\",\"new\":\"removed\"", all);
            Assert.Contains("Cost of I6", all);
            Assert.Contains("Extra costs", all);
            Assert.DoesNotMatch("610|750|800|99", all);
            Assert.Equal("[]", BomRules.Changes(saved, saved));
            BomRules.HideCosts(saved);
            Assert.True(saved.Extras.Count == 0 && saved.ByProducts[0].UnitCost == null);
        }

        [Fact]
        public void A_journal_filled_without_the_value_right_takes_the_costs_of_the_BOM()
        {
            var j = new StockJournalDto { Made = { new() { ItemId = 1, Qty = 20 }, new() { ItemId = 6, Qty = 3 } } };
            StockJournalRules.TakeCosts(j, B(1, 10, new[] { C(5, 30) }, new[] { By(6, 1.5m, 610) }, ("Labour", 750)));
            Assert.Equal(new decimal?[] { null, 610 }, j.Made.Select(l => l.TypedRate));
            Assert.Equal(("Labour", 1500m), (j.Extras.Single().Name, j.Extras.Single().Amount));
            var other = new StockJournalDto { Made = { new() { ItemId = 2, Qty = 20 } } };
            StockJournalRules.TakeCosts(other, B(1, 10, new[] { C(5, 30) }, null, ("Labour", 750)));           // the item of the BOM is not made
            StockJournalRules.TakeCosts(other, null);
            Assert.Empty(other.Extras);
        }

        [Fact]
        public void An_item_on_a_BOM_keeps_its_base_unit()
        {
            Assert.True(BomRules.ItemChanges(new ItemDto { BaseUnitId = 1, Kind = 1 }, new ItemDto { BaseUnitId = 2, Kind = 1 }));
            Assert.False(BomRules.ItemChanges(new ItemDto { BaseUnitId = 1, Name = "a" }, new ItemDto { BaseUnitId = 1, Name = "b" }));
            Assert.Null(BomRules.ItemLockProblem(Array.Empty<string>()));
            Assert.Contains("on the BOM of Kit", BomRules.ItemLockProblem(new[] { "Kit" }));
        }

        [Fact]
        public void The_scripts_only_add_and_every_action_needs_its_right()
        {
            var sql = Project("107_Finance_Bom.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)|\bTRUNCATE\b|\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE)\s+fin\.(?!Bom)", RegexOptions.IgnoreCase), sql);
            Assert.Contains($"(N'{FinanceBomController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "129_Finance_Bom_Menu.sql"));
            Assert.Contains(@"Database\ProjectDB\107_Finance_Bom.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.Contains("Bom", AuditTrailRules.Entities);
            static Dictionary<string, MenuRightAttribute?> Rights(Type t) => t.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly).ToDictionary(m => m.Name, m => m.GetCustomAttribute<MenuRightAttribute>());
            var rights = Rights(typeof(FinanceBomController));
            Assert.All(rights.Values, r => Assert.Equal(FinanceBomController.Menu, r?.MenuPath));
            Assert.Equal((MenuRightKind.Save, MenuRightKind.Delete, MenuRightKind.View), (rights["Save"]!.Right, rights["SetActive"]!.Right, rights["Items"]!.Right));
            Assert.Equal((FinanceStockJournalController.Menu, MenuRightKind.View), (Rights(typeof(FinanceStockJournalController))["Bom"]!.MenuPath, Rights(typeof(FinanceStockJournalController))["Boms"]!.Right));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_a_BOM_is_saved_refused_changed_and_switched_off()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZBM_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, Schema);
                await Exec(cs, @"ALTER TABLE fin.Godown ADD Kind TINYINT NOT NULL DEFAULT 1, IsDefault BIT NOT NULL DEFAULT 0;
INSERT INTO fin.Unit VALUES (2, N'MTR', 2);
INSERT INTO fin.Item VALUES
 (101, 7, 1, N'Kit', N'KIT-3M', NULL, NULL, 1, 1, NULL, 0, 0, 0, 1, NULL, 1), (102, 7, 1, N'Scrap', NULL, NULL, NULL, 2, 1, NULL, 0, 0, 0, 1, NULL, 1), (103, 7, 1, N'Pump set', NULL, NULL, NULL, 1, 1, NULL, 0, 0, 0, 1, NULL, 1),
 (104, 7, 1, N'Pipe', N'CP-14', NULL, NULL, 2, 1, NULL, 0, 0, 0, 1, 285, 1), (105, 7, 1, N'Old relay', NULL, NULL, NULL, 1, 1, NULL, 0, 0, 0, 1, NULL, 0);");
                var engine = Project("93_Finance_Stock_Engine.sql");
                await Exec(cs, engine[engine.IndexOf("IF OBJECT_ID('fin.StockMove') IS NULL", StringComparison.Ordinal)..engine.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Stock_SyncOpenings", StringComparison.Ordinal)]
                    .Split("/* ----").Where((_, i) => i < 2).Aggregate((a, b) => a + "/* ----" + b));
                var bom = Project("107_Finance_Bom.sql");
                bom = bom[..bom.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_MasterAudit_Search", StringComparison.Ordinal)] + "GO\n";    // it reads masters this small schema has not
                bom = bom.Replace("   7. The Audit Trail (script 103's), with Bom", "   7.");
                var foundation = Project("62_Finance_Foundation.sql");
                await Exec(cs, foundation[foundation.IndexOf("CREATE TABLE fin.MasterAudit", StringComparison.Ordinal)..foundation.IndexOf("IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_MasterAudit_Entity'", StringComparison.Ordinal)]);
                await Exec(cs, foundation[foundation.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_MasterAudit_Write", StringComparison.Ordinal)..foundation.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_MasterAudit_List", StringComparison.Ordinal)]);
                foreach (var sql in new[] { Project("102_Finance_Stock_Summary.sql"), Project("104_Finance_Physical_Stock.sql"), Project("105_Finance_Godown_Transfer.sql"), Project("106_Finance_Stock_Journal.sql"), bom, bom })
                    await Exec(cs, sql);
                await Exec(cs, "EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = 0, @SourceId = 1, @Moves = N'[{\"lineNo\":1,\"locationId\":1,\"godownId\":3,\"itemId\":5,\"date\":\"2026-04-01\",\"qtyIn\":10,\"qtyOut\":0,\"rate\":240}]'");

                var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var svc = new FinanceBomService(h, new FinanceStockCostingService(h));
                async Task<string> No(BomDto b) { var r = await svc.Save(7, 1, 5, null, b, true); Assert.False(r.Success); return r.Message ?? ""; }
                async Task<int> Yes(BomDto b, bool value = true) { var r = await svc.Save(7, 1, 5, null, b, value); Assert.True(r.Success, r.Message); return r.Data; }
                async Task<BomDto> Get(int id) => (await svc.Get(7, 1, id, true)).Data!;

                // 30 m of pipe with 3 % loss, 10 relays; 1.5 of scrap at 610; labour 750: for 10 kits
                var id = await Yes(B(101, 10, new[] { C(104, 30, 3), C(5, 10) }, new[] { By(102, 1.5m, 610) }, ("Labour", 750)));
                var b = await Get(id);
                Assert.Equal(("Kit", "NOS", 10m, true, true), (b.ItemName, b.UnitSymbol, b.Qty, b.IsActive, b.ItemUsable));
                Assert.Equal(new[] { (104, 30m, 3m, 285m), (5, 10m, 0m, 240m) }, b.Components.Select(l => (l.ItemId, l.Qty, l.LossPct, l.UnitCost ?? 0)));   // the purchase rate, then the stock cost
                Assert.Equal(610m, b.ByProducts.Single().UnitCost);
                var row = (await svc.List(7, 1, new(), true)).Data!.Rows.Single();
                Assert.Equal((2, 1, "Scrap", 1104.15m, "Nisha Varghese"), (row.Components, row.ByProducts, row.ByProduct, row.CostOfOne, row.ChangedBy));   // (30.9 x 285 + 2400 + 750 - 915) / 10
                Assert.Null((await svc.List(7, 1, new(), false)).Data!.Rows.Single().CostOfOne);
                Assert.Single((await svc.List(7, 1, new() { Search = "cp-14" }, false)).Data!.Rows);
                Assert.Empty((await svc.List(8, 9, new(), true)).Data!.Rows);                       // another tenant
                Assert.False((await svc.Get(8, 9, id, true)).Success);
                Assert.Equal(240m, (await svc.Cost(7, 1, 5, true)).Data!.UnitCost);
                Assert.Null((await svc.Cost(7, 1, 5, false)).Data!.UnitCost);

                // refused
                Assert.Equal("Kit already has a BOM. Open it and change it.", await No(B(101, 1, new[] { C(5, 1) })));
                Assert.Equal("Pump set cannot be a component of itself.", await No(B(103, 1, new[] { C(103, 1) })));
                Assert.Equal("Service is a service: only goods kept in stock can be on a BOM.", await No(B(103, 1, new[] { C(10, 1) })));
                Assert.Equal("Old relay is inactive. Choose another item or activate it in Masters › Items.", await No(B(103, 1, new[] { C(105, 1) })));
                Assert.Equal("Item not found.", await No(B(103, 1, new[] { C(8, 1) })));             // another tenant's item
                Assert.Equal("Compressor relay is on two lines.", await No(B(103, 1, new[] { C(5, 1), C(5, 2) })));
                Assert.Equal("Compressor relay is a component and a by-product. An item can be only one of them.", await No(B(103, 1, new[] { C(5, 1) }, new[] { By(5, 1, 1) })));
                Assert.Equal("The quantity of Compressor relay has at most 0 decimals.", await No(B(103, 1, new[] { C(5, 1.5m) })));
                Assert.Equal("Pump set is the item made. It cannot be a by-product too.", await No(B(103, 1, new[] { C(5, 1) }, new[] { By(103, 1, 1) })));

                // a circle, also through another BOM (relay <- pump <- kit), and through one that is switched off
                var pump = await Yes(B(103, 1, new[] { C(101, 1) }));
                b = await Get(id);
                b.Components.Add(C(103, 1));
                Assert.Equal("Pump set is made from Kit, so it cannot be a component of it.", await No(b));
                Assert.Equal("Pump set is made from Compressor relay, so it cannot be a component of it.", await No(B(5, 1, new[] { C(103, 1) })));
                Assert.True((await svc.SetActive(7, 5, null, pump, new() { IsActive = false, Version = (await Get(pump)).Version })).Success);
                Assert.Contains("cannot be a component", await No(b));
                Assert.Contains("inactive", await No(B(103, 1, new[] { C(5, 1) })));
                Assert.Single((await svc.List(7, 1, new(), true)).Data!.Rows);
                Assert.Equal(2, (await svc.List(7, 1, new() { ShowInactive = true }, true)).Data!.Rows.Count);
                Assert.Equal(new[] { 101 }, (await svc.Usable(7, 1)).Data!.Select(r => r.ItemId));
                Assert.False((await svc.OfItem(7, 1, 103, null, true)).Success);
                Assert.True((await svc.OfItem(7, 1, 101, null, true)).Success);

                // changed: an older copy is refused; without the value right the costs stay
                var old = await Get(id);
                old.Note = "Standard kit";
                await Yes(old);
                Assert.Contains("changed by someone else", await No(old));
                b = (await svc.Get(7, 1, id, false)).Data!;
                Assert.True(b.Extras.Count == 0 && b.Components.All(l => l.UnitCost == null));
                b.Components[0].LossPct = 5;
                await Yes(b, false);
                b = await Get(id);
                Assert.Equal((5m, 610m, 750m, "Standard kit"), (b.Components[0].LossPct, b.ByProducts[0].UnitCost, b.Extras.Single().Amount, b.Note));
                Assert.Equal(3m, Convert.ToDecimal(await One(cs, $"SELECT COUNT(*) FROM fin.MasterAudit WHERE EntityName = 'Bom' AND EntityId = {id}")));
                Assert.Equal("Kit", await One(cs, "DECLARE @t TABLE (Name NVARCHAR(200)); INSERT INTO @t EXEC fin.sp_Bom_UsedBy 7, 104; SELECT Name FROM @t"));
                Assert.Equal(11m, Convert.ToDecimal(await One(cs, "SELECT Qty FROM fin.fn_BomQty(10, 3, 0)")));
                Assert.Equal(0m, Convert.ToDecimal(await One(cs, "SELECT COUNT(*) FROM fin.StockMove WHERE SourceKind <> 0")));   // no stock moves
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
