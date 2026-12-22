using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>
    /// Stock openings (page 25, ProjectDB 88): goods on hand on the books start per branch, godown and batch, with serial
    /// numbers; the value is the branch's Opening Stock ledger; an item with opening stock keeps its stock flags.
    /// </summary>
    public class StockOpeningTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Project(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);

        private static Dictionary<int, StockOpeningItemDto> Items() => new()
        {
            [1] = new() { ItemId = 1, Name = "Copper pipe 1/4\"", UnitSymbol = "MTR", Decimals = 2 },
            [2] = new() { ItemId = 2, Name = "Refrigerant R32", UnitSymbol = "KGS", Decimals = 3, TrackBatch = true, TrackExpiry = true },
            [3] = new() { ItemId = 3, Name = "Split AC 1.5 T", UnitSymbol = "NOS", Decimals = 0, TrackSerial = true },
        };

        private static StockOpeningSaveDto One(int itemId, params StockOpeningRowDto[] rows)
            => new() { LocationId = 1, Items = new() { new() { ItemId = itemId, Rows = rows.ToList() } } };

        // ── rules ──

        [Fact]
        public void Rows_go_to_the_default_godown_and_follow_the_unit_decimals()
        {
            var d = One(1, new StockOpeningRowDto { Qty = 12.5m, Rate = 210.123456m }, new StockOpeningRowDto { GodownId = 4, Qty = 0, Rate = 1 });
            Assert.Null(StockOpeningRules.Prepare(d, Items(), 3));
            var r = Assert.Single(d.Items[0].Rows);           // the 0 row is dropped
            Assert.Equal(3, r.GodownId);
            Assert.Equal(210.1235m, r.Rate);

            Assert.Equal("Copper pipe 1/4\": MTR takes 2 decimal(s).", StockOpeningRules.Prepare(One(1, new StockOpeningRowDto { Qty = 1.234m, Rate = 1 }), Items(), 3));
            Assert.Contains("cannot be less than 0", StockOpeningRules.Prepare(One(1, new StockOpeningRowDto { Qty = -1, Rate = 1 }), Items(), 3));
            Assert.Contains("rate cannot be less than 0", StockOpeningRules.Prepare(One(1, new StockOpeningRowDto { Qty = 1, Rate = -1 }), Items(), 3));
            Assert.Contains("no default godown", StockOpeningRules.Prepare(One(1, new StockOpeningRowDto { Qty = 1, Rate = 1 }), Items(), null));
            Assert.Contains("a godown is used twice", StockOpeningRules.Prepare(One(1, new StockOpeningRowDto { GodownId = 3, Qty = 1, Rate = 1 }, new StockOpeningRowDto { GodownId = 3, Qty = 2, Rate = 1 }), Items(), 3));
            Assert.Equal("An item was not found. Open the page again.", StockOpeningRules.Prepare(One(99, new StockOpeningRowDto { Qty = 1, Rate = 1 }), Items(), 3));
            Assert.Equal("Nothing to save.", StockOpeningRules.Prepare(new StockOpeningSaveDto { LocationId = 1 }, Items(), 3));
        }

        [Fact]
        public void Batches_need_a_number_and_an_expiry_and_serials_one_per_piece()
        {
            Assert.Contains("type the batch number", StockOpeningRules.Prepare(One(2, new StockOpeningRowDto { Qty = 5, Rate = 75 }), Items(), 3));
            Assert.Contains("type the expiry date of batch R32-2511", StockOpeningRules.Prepare(One(2, new StockOpeningRowDto { BatchNo = "R32-2511", Qty = 5, Rate = 75 }), Items(), 3));
            Assert.Contains("expires before it was made", StockOpeningRules.Prepare(One(2, new StockOpeningRowDto { BatchNo = "B1", Qty = 5, Rate = 75,
                MfgDate = new DateTime(2026, 2, 1), ExpiryDate = new DateTime(2026, 1, 1) }), Items(), 3));
            Assert.Contains("batch b1 is twice in one godown", StockOpeningRules.Prepare(One(2,
                new StockOpeningRowDto { BatchNo = "B1", Qty = 1, Rate = 1, ExpiryDate = new DateTime(2028, 1, 1) },
                new StockOpeningRowDto { BatchNo = "b1", Qty = 1, Rate = 1, ExpiryDate = new DateTime(2028, 1, 1) }), Items(), 3), StringComparison.OrdinalIgnoreCase);

            // a plain item keeps no batch or serials
            var plain = One(1, new StockOpeningRowDto { Qty = 2, Rate = 1, BatchNo = "X", Serials = new() { "S1" } });
            Assert.Null(StockOpeningRules.Prepare(plain, Items(), 3));
            Assert.Null(plain.Items[0].Rows[0].BatchNo);
            Assert.Empty(plain.Items[0].Rows[0].Serials);

            Assert.Contains("2 piece(s) need 2 serial number(s); 1 typed", StockOpeningRules.Prepare(One(3, new StockOpeningRowDto { Qty = 2, Rate = 1, Serials = new() { "A1", " " } }), Items(), 3));
            Assert.Equal("Serial number A1 is typed twice.", StockOpeningRules.Prepare(One(3,
                new StockOpeningRowDto { GodownId = 3, Qty = 1, Rate = 1, Serials = new() { "A1" } },
                new StockOpeningRowDto { GodownId = 4, Qty = 1, Rate = 1, Serials = new() { "a1" } }), Items(), 3));
            var ok = One(3, new StockOpeningRowDto { Qty = 2, Rate = 36900, Serials = new() { " LG1 ", "LG2" } });
            Assert.Null(StockOpeningRules.Prepare(ok, Items(), 3));
            Assert.Equal(new[] { "LG1", "LG2" }, ok.Items[0].Rows[0].Serials);
        }

        [Fact]
        public void The_audit_text_names_godown_batch_qty_and_rate()
        {
            var rows = new[]
            {
                new StockOpeningRowDto { GodownId = 3, BatchNo = "R32-2511", Qty = 5, Rate = 75, ExpiryDate = new DateTime(2028, 10, 1) },
                new StockOpeningRowDto { GodownId = 1, GodownName = "Main godown", BatchNo = "R32-2602", Qty = 3.5m, Rate = 78.5714m },
            };
            Assert.Equal("Back store batch R32-2511 5.000 KGS @ 75.00 exp 10-2028; Main godown batch R32-2602 3.500 KGS @ 78.5714",
                StockOpeningRules.Text(rows, "KGS", 3, new Dictionary<int, string> { [3] = "Back store" }));
            Assert.Null(StockOpeningRules.Text(Array.Empty<StockOpeningRowDto>(), "NOS", 0));
        }

        [Fact]
        public void An_item_with_opening_stock_keeps_its_stock_flags_and_unit()
        {
            var old = new ItemDto { ItemId = 5, Kind = 1, MaintainStock = true, TrackBatch = true, BaseUnitId = 2 };
            ItemDto Copy() => new() { ItemId = 5, Kind = 1, MaintainStock = true, TrackBatch = true, BaseUnitId = 2 };
            var uses = new List<ItemStockUseDto> { new() { LocationName = "Koratty", Qty = 5, NoExpiry = 1 } };

            Assert.Null(StockOpeningRules.ItemLockProblem(old, Copy(), new List<ItemStockUseDto>()));
            Assert.Null(StockOpeningRules.ItemLockProblem(old, Copy(), uses));
            var a = Copy(); a.TrackBatch = false;
            Assert.Equal("Track batch cannot be changed. This item has opening stock at Koratty.", StockOpeningRules.ItemLockProblem(old, a, uses));
            var b = Copy(); b.BaseUnitId = 3;
            Assert.StartsWith("The base unit cannot be changed.", StockOpeningRules.ItemLockProblem(old, b, uses));
            var c = Copy(); c.MaintainStock = false;
            Assert.StartsWith("Maintain stock cannot be changed.", StockOpeningRules.ItemLockProblem(old, c, uses));
            var e = Copy(); e.TrackSerial = true;
            Assert.StartsWith("Track serial numbers cannot be changed.", StockOpeningRules.ItemLockProblem(old, e, uses));
            var x = Copy(); x.TrackExpiry = true;
            Assert.StartsWith("Type the expiry date of every batch", StockOpeningRules.ItemLockProblem(old, x, uses));
            uses[0].NoExpiry = 0;
            Assert.Null(StockOpeningRules.ItemLockProblem(old, x, uses));
        }

        [Fact]
        public void The_stock_tab_lives_on_the_opening_balances_page_and_needs_edit_to_save()
        {
            var t = typeof(FinanceOpeningsController);
            var save = t.GetMethod(nameof(FinanceOpeningsController.SaveStock))!;
            Assert.Equal("stock", save.GetCustomAttribute<HttpPostAttribute>()!.Template);
            var right = save.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal("/finance/masters/openings", right.MenuPath);
            Assert.Equal(MenuRightKind.Edit, right.Right);
            foreach (var dto in new[] { typeof(StockOpeningSaveDto), typeof(StockOpeningQuery), typeof(StockOpeningItemSaveDto) })
                Assert.DoesNotContain("CompanyId", string.Join(",", dto.GetProperties().Select(p => p.Name)));
            Assert.Contains("88_Finance_Stock_Openings.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }

        [Fact]
        public void The_script_only_adds()
        {
            var sql = Project("88_Finance_Stock_Openings.sql");
            Assert.DoesNotMatch(@"(?im)^\s*(DROP\s+TABLE\s+(?!#)|TRUNCATE|ALTER\s+TABLE\s+dbo\.)", sql);
            Assert.Contains("IF OBJECT_ID('fin.StockOpening') IS NULL", sql);
            Assert.Contains("IF OBJECT_ID('fin.StockOpeningSerial') IS NULL", sql);
            Assert.Contains("SystemKey = 'OPENING_STOCK'", sql);
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        private static async Task Exec(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            foreach (var batch in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline).Where(b => b.Trim().Length > 0))
            {
                await using var cmd = new SqlCommand(batch, c) { CommandTimeout = 300 };
                await cmd.ExecuteNonQueryAsync();
            }
        }

        private static async Task<object?> Scalar(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new SqlCommand(sql, c) { CommandTimeout = 120 };
            return await cmd.ExecuteScalarAsync();
        }

        private const string Answer = "CREATE TABLE #r (Success BIT, Message NVARCHAR(400), Id INT); INSERT INTO #r ";

        [Fact]
        public async Task On_a_real_database_openings_hold_and_make_the_opening_stock_ledger()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZSO_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL,
                            LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), Email NVARCHAR(200) NULL, CompanyId INT NOT NULL, IsActive BIT NULL, UserType NVARCHAR(50) NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
CREATE TABLE dbo.ProductMaster (ProductMasterId INT IDENTITY PRIMARY KEY, ProductCode VARCHAR(50) NULL, ProductName VARCHAR(200) NULL, Category VARCHAR(100) NULL,
                                SubCategory VARCHAR(100) NULL, MRP DECIMAL(18,2) NULL, IsActive BIT NULL, UpdatedDate DATETIME NULL, CompanyId INT NOT NULL,
                                ProjectId INT NOT NULL DEFAULT 1, LocationId INT NOT NULL DEFAULT 1, HsnSac NVARCHAR(20) NULL, GstPercent DECIMAL(5,2) NULL, SalesRate DECIMAL(18,2) NULL);
CREATE TABLE dbo.SpareParts (SparePartId INT IDENTITY PRIMARY KEY, PartName NVARCHAR(200) NOT NULL, PartNumber NVARCHAR(100) NULL, StockQuantity INT NULL,
                             UnitPrice DECIMAL(10,2) NULL, IsActive BIT NULL, CompanyId INT NULL, ProjectId INT NOT NULL DEFAULT 1, LocationId INT NOT NULL DEFAULT 1,
                             HsnSac NVARCHAR(20) NULL, GstPercent DECIMAL(5,2) NULL, MRP DECIMAL(18,2) NULL, SalesRate DECIMAL(18,2) NULL);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Koratty'), (7, 1, N'Angamaly'), (8, 1, N'Other tenant');
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive) VALUES (11, N'Anil Varghese', 7, 1);
INSERT INTO dbo.SpareParts (PartName, PartNumber, StockQuantity, IsActive, CompanyId, LocationId) VALUES
    (N'Run capacitor 45 uF', 'CAP-45', 12, 1, 7, 1), (N'Copper pipe', 'CP-14', 0, 1, 7, 1), (N'Fan motor', 'FM-1', 4, 1, 7, 2);");
                await Exec(cs, Project("62_Finance_Foundation.sql"));
                await Exec(cs, Project("63_Finance_Ledgers.sql"));
                await Exec(cs, "EXEC fin.sp_EnsureDefaults @CompanyId = 7; EXEC fin.sp_EnsureLedgerDefaults @CompanyId = 7, @UserId = 11;");
                await Exec(cs, Project("64_Finance_Openings.sql"));
                await Exec(cs, Project("67_Finance_Units.sql"));
                await Exec(cs, Project("68_Finance_Godowns.sql"));
                await Exec(cs, "EXEC fin.sp_EnsureGodownDefaults @CompanyId = 7, @UserId = 11;");
                await Exec(cs, "IF OBJECT_ID('fin.CustomField') IS NULL CREATE TABLE fin.CustomField (CustomFieldId INT IDENTITY PRIMARY KEY, CompanyId INT, Label NVARCHAR(100));");
                await Exec(cs, Project("86_Finance_Items.sql"));
                await Exec(cs, Project("88_Finance_Stock_Openings.sql"));
                await Exec(cs, Project("88_Finance_Stock_Openings.sql"));   // twice: safe to re-run
                await Exec(cs, "EXEC fin.sp_Item_FromErp @CompanyId = 7, @UserId = 11");
                await Exec(cs, @"
DECLARE @nos INT = (SELECT TOP 1 UnitId FROM fin.Unit WHERE CompanyId = 7 AND Symbol = 'NOS');
INSERT INTO fin.Item (CompanyId, Kind, Name, Code, BaseUnitId, TrackSerial, PurchaseRate) VALUES (7, 1, N'Split AC 1.5 T', 'SAC-15', @nos, 1, 36900);
INSERT INTO fin.Item (CompanyId, Kind, Name, Code, BaseUnitId, MaintainStock) VALUES (7, 2, N'AC service visit', 'SV', @nos, 0);");

                var cap = Convert.ToInt32(await Scalar(cs, "SELECT ItemId FROM fin.Item WHERE Code = 'CAP-45'"));
                var ac = Convert.ToInt32(await Scalar(cs, "SELECT ItemId FROM fin.Item WHERE Code = 'SAC-15'"));
                var visit = Convert.ToInt32(await Scalar(cs, "SELECT ItemId FROM fin.Item WHERE Code = 'SV'"));
                var main1 = Convert.ToInt32(await Scalar(cs, "SELECT GodownId FROM fin.Godown WHERE LocationId = 1 AND IsDefault = 1"));
                var main2 = Convert.ToInt32(await Scalar(cs, "SELECT GodownId FROM fin.Godown WHERE LocationId = 2 AND IsDefault = 1"));
                var transit = Convert.ToInt32(await Scalar(cs, "SELECT GodownId FROM fin.Godown WHERE LocationId = 1 AND Kind = 9"));
                async Task<string> Save(int location, string items)
                    => (string)(await Scalar(cs, Answer + $"EXEC fin.sp_StockOpening_Save @CompanyId = 7, @LocationId = {location}, @Items = N'{items}', @UserId = 11; SELECT Message FROM #r"))!;
                async Task<long> Ver(int item, int location)
                    => Convert.ToInt64(await Scalar(cs, $"SELECT ISNULL(MAX(CONVERT(BIGINT, RowVer)), 0) FROM fin.StockOpening WHERE ItemId = {item} AND LocationId = {location}"));
                async Task<decimal?> Ledger(int location)
                    => (decimal?)await Scalar(cs, $"SELECT o.Amount FROM fin.LedgerOpening o JOIN fin.Ledger l ON l.LedgerId = o.LedgerId WHERE l.SystemKey = 'OPENING_STOCK' AND o.LocationId = {location} AND o.DrCr = 'D'");

                // spare parts with stock at Koratty and no opening: only the capacitor
                Assert.Equal(cap, await Scalar(cs, "CREATE TABLE #s (ItemId INT, Name NVARCHAR(200), Code NVARCHAR(100), Qty DECIMAL(18,4), PurchaseRate DECIMAL(18,2), TrackBatch BIT, TrackSerial BIT); " +
                                                   "INSERT INTO #s EXEC fin.sp_StockOpening_FromSpareParts @CompanyId = 7, @LocationId = 1; SELECT CASE WHEN COUNT(*) = 1 THEN MAX(ItemId) END FROM #s"));

                Assert.Equal("Opening stock of 2 items saved.", await Save(1,
                    $"[{{\"itemId\":{cap},\"version\":0,\"rows\":[{{\"godownId\":{main1},\"qty\":12,\"rate\":55.5}}]}}," +
                    $"{{\"itemId\":{ac},\"version\":0,\"rows\":[{{\"godownId\":{main1},\"qty\":2,\"rate\":36900,\"serials\":[\"LG1\",\"LG2\"]}}]}}]"));
                Assert.Equal(74466.00m, await Ledger(1));                       // 12 x 55.5 + 2 x 36,900
                Assert.Equal(2, await Scalar(cs, "SELECT COUNT(*) FROM fin.StockOpeningSerial"));

                // the same serial at another branch, a stale version, a service, In transit, a missing serial: refused
                Assert.Equal("Serial number LG1 is already in stock at Koratty.", await Save(2,
                    $"[{{\"itemId\":{ac},\"version\":0,\"rows\":[{{\"godownId\":{main2},\"qty\":1,\"rate\":36900,\"serials\":[\"LG1\"]}}]}}]"));
                Assert.Equal("Someone else changed the opening stock of Run capacitor 45 uF. Open it again.", await Save(1,
                    $"[{{\"itemId\":{cap},\"version\":0,\"rows\":[]}}]"));
                Assert.Equal("AC service visit does not keep stock.", await Save(1,
                    $"[{{\"itemId\":{visit},\"version\":0,\"rows\":[{{\"godownId\":{main1},\"qty\":1,\"rate\":1}}]}}]"));
                Assert.Equal("Choose an active godown of this branch.", await Save(1,
                    $"[{{\"itemId\":{cap},\"version\":{await Ver(cap, 1)},\"rows\":[{{\"godownId\":{transit},\"qty\":1,\"rate\":1}}]}}]"));
                Assert.Equal("Choose an active godown of this branch.", await Save(1,
                    $"[{{\"itemId\":{cap},\"version\":{await Ver(cap, 1)},\"rows\":[{{\"godownId\":{main2},\"qty\":1,\"rate\":1}}]}}]"));
                Assert.Equal("Type one serial number for each piece of Split AC 1.5 T.", await Save(1,
                    $"[{{\"itemId\":{ac},\"version\":{await Ver(ac, 1)},\"rows\":[{{\"godownId\":{main1},\"qty\":3,\"rate\":36900,\"serials\":[\"LG1\",\"LG2\"]}}]}}]"));
                Assert.Equal("Item not found.", (string)(await Scalar(cs, Answer + $"EXEC fin.sp_StockOpening_Save @CompanyId = 8, @LocationId = 3, @Items = N'[{{\"itemId\":{cap},\"version\":0,\"rows\":[]}}]', @UserId = 11; SELECT Message FROM #r"))!);

                // a second branch has its own ledger opening; removing an item's rows lowers the value
                Assert.Equal("Opening stock of 1 item saved.", await Save(2,
                    $"[{{\"itemId\":{cap},\"version\":0,\"rows\":[{{\"godownId\":{main2},\"qty\":3,\"rate\":60}}]}}]"));
                Assert.Equal(180.00m, await Ledger(2));
                Assert.Equal("Opening stock of 1 item saved.", await Save(1, $"[{{\"itemId\":{cap},\"version\":{await Ver(cap, 1)},\"rows\":[]}}]"));
                Assert.Equal(73800.00m, await Ledger(1));
                Assert.Equal("Opening stock of 1 item saved.", await Save(1, $"[{{\"itemId\":{ac},\"version\":{await Ver(ac, 1)},\"rows\":[]}}]"));
                Assert.Null(await Ledger(1));                                    // nothing left: the opening is removed
                Assert.Equal(0, await Scalar(cs, "SELECT COUNT(*) FROM fin.StockOpeningSerial"));

                // the item list shows the opening stock of all branches; the use per branch locks the item form
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand("EXEC fin.sp_Item_List @CompanyId = 7", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    await r.NextResultAsync();                                   // past the counts
                    var stock = new Dictionary<int, object>();
                    while (await r.ReadAsync()) stock[(int)r["ItemId"]] = r["StockQty"];
                    Assert.Equal(3m, stock[cap]);
                    Assert.Equal(DBNull.Value, stock[ac]);
                }
                Assert.Equal("Angamaly", await Scalar(cs, "CREATE TABLE #u (LocationId INT, LocationName NVARCHAR(200), Qty DECIMAL(18,4), Amount DECIMAL(18,2), RowsCount INT, NoExpiry INT, SerialCount INT); " +
                                                         $"INSERT INTO #u EXEC fin.sp_Item_StockOpeningUse @CompanyId = 7, @ItemId = {cap}; SELECT LocationName FROM #u"));
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
