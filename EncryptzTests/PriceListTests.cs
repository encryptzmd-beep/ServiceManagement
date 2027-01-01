using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>
    /// Item groups and price lists (page 24, ProjectDB 87, MainDB 112): a group and its product category keep the same
    /// name both ways; price lists with dated rates and quantity slabs; the rate a voucher takes.
    /// </summary>
    public class PriceListTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Project(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);
        private static string Main(string file) => Source("EncryptzAPI", "Database", "MainDB", file);

        // ── rules ──

        [Fact]
        public void A_list_is_trimmed_and_the_default_is_active_and_for_all_branches()
        {
            var p = new PriceListDto { Name = "  Wholesale ", LocationId = 0 };
            Assert.Null(PriceListRules.Prepare(p));
            Assert.Equal("Wholesale", p.Name);
            Assert.Null(p.LocationId);
            Assert.Equal("Enter the price list name.", PriceListRules.Prepare(new PriceListDto { Name = " " }));
            Assert.Contains("at most 60", PriceListRules.Prepare(new PriceListDto { Name = new string('x', 61) }));
            Assert.Contains("cannot be inactive", PriceListRules.Prepare(new PriceListDto { Name = "Retail", IsDefault = true, IsActive = false }));
            Assert.Equal("The default list is for all branches.", PriceListRules.Prepare(new PriceListDto { Name = "Retail", IsDefault = true, LocationId = 3 }));
        }

        [Fact]
        public void Rates_to_save_are_checked_and_one_per_item_and_slab()
        {
            var d = new PriceRateSaveDto
            {
                FromDate = new DateTime(2027, 1, 1),
                Rows = new() { new() { ItemId = 4, Rate = 100.456m }, new() { ItemId = 4, Rate = 99 }, new() { ItemId = 4, FromQty = 10, Rate = 90 } },
            };
            Assert.Null(PriceListRules.PrepareRows(d));
            Assert.Equal(2, d.Rows.Count);
            Assert.Equal(99m, d.Rows.Single(r => r.FromQty == 0).Rate);

            Assert.Equal("Choose the date the rates count from.", PriceListRules.PrepareRows(new PriceRateSaveDto { Rows = new() { new() { ItemId = 1, Rate = 1 } } }));
            Assert.Equal("Nothing to save.", PriceListRules.PrepareRows(new PriceRateSaveDto { FromDate = DateTime.Today }));
            Assert.Contains("less than 0", PriceListRules.PrepareRows(new PriceRateSaveDto { FromDate = DateTime.Today, Rows = new() { new() { ItemId = 1, Rate = -1 } } }));
            Assert.Contains("0 to 100", PriceListRules.PrepareRows(new PriceRateSaveDto { FromDate = DateTime.Today, Rows = new() { new() { ItemId = 1, Rate = 5, DiscountPct = 101 } } }));
            // a cleared rate (null) is allowed: the item goes back to its own rate
            Assert.Null(PriceListRules.PrepareRows(new PriceRateSaveDto { FromDate = DateTime.Today, Rows = new() { new() { ItemId = 1, Rate = null } } }));
        }

        [Fact]
        public void Fill_rates_add_the_percent_and_round()
        {
            Assert.Equal(46150m, PriceListRules.FillRate(41950, 10, 10));      // 46145 -> 46150
            Assert.Equal(46090m, PriceListRules.FillRate(41900, 10, 1));
            Assert.Equal(265m, PriceListRules.FillRate(240, 10, 5));            // 264 -> 265
            Assert.Equal(237.6m, PriceListRules.FillRate(264, -10, 0));
            Assert.Null(PriceListRules.FillRate(null, 10, 10));
            Assert.Equal(0m, PriceListRules.FillRate(100, -100, 0));
            Assert.Equal(90m, PriceListRules.Net(100, 10));
        }

        [Fact]
        public void The_import_check_matches_codes_and_says_what_is_wrong()
        {
            var items = new Dictionary<string, (int, string, decimal?)>(StringComparer.OrdinalIgnoreCase)
            {
                ["CR-220"] = (5, "Compressor relay", 240m), ["SAC-15"] = (4, "Split AC 1.5 ton", null),
            };
            var rows = new List<PriceImportRowDto>
            {
                new() { Line = 2, Code = " cr-220 ", Rate = 230 },
                new() { Line = 3, Code = "SAC-15", Rate = 40000, FromQty = 5 },
                new() { Line = 4, Code = "XX-1", Rate = 10 },
                new() { Line = 5, Code = "CR-220" },
                new() { Line = 6, Code = "CR-220", Rate = 220 },
                new() { Line = 7, Code = "", Rate = 1 },
            };
            PriceListRules.CheckImport(rows, items);
            Assert.True(rows[0].Ready); Assert.Equal(5, rows[0].ItemId); Assert.Equal(240m, rows[0].OldRate);
            Assert.True(rows[1].Ready);
            Assert.Equal("No active item has this code.", rows[2].Problem);
            Assert.Equal("No rate.", rows[3].Problem);
            Assert.Contains("twice", rows[4].Problem);
            Assert.Equal("No item code.", rows[5].Problem);
        }

        [Fact]
        public void The_list_audit_names_the_branch()
        {
            var o = new PriceListDto { Name = "Dealer", IsActive = true };
            var n = new PriceListDto { Name = "Dealer", LocationName = "Calicut", IsActive = true, RatesIncludeGst = true };
            var text = PriceListRules.Changes(o, n);
            Assert.Contains("All branches", text);
            Assert.Contains("Calicut", text);
            Assert.DoesNotContain("\"Name\"", text);
        }

        [Fact]
        public void A_party_keeps_its_price_list_and_other_ledgers_lose_it()
        {
            var party = new LedgerDto { Name = "Malabar Traders", PriceListId = 3, PriceListName = "Wholesale" };
            LedgerRules.Prepare(party, LedgerKind.Party);
            Assert.Equal(3, party.PriceListId);
            var expense = new LedgerDto { Name = "Rent", PriceListId = 3, PriceListName = "Wholesale" };
            LedgerRules.Prepare(expense, LedgerKind.Other);
            Assert.Null(expense.PriceListId);
            Assert.Contains("Price list", LedgerRules.Changes(new LedgerDto { Name = "Malabar Traders" }, party));
        }

        // ── API and scripts ──

        [Fact]
        public void Saves_follow_the_menu_rights_of_their_pages()
        {
            Assert.Equal("/finance/masters/item-groups", FinanceItemGroupsController.Menu);
            Assert.Equal("/finance/masters/price-lists", FinancePriceListsController.Menu);
            var g = typeof(FinanceItemGroupsController).GetMethod(nameof(FinanceItemGroupsController.Save))!.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal(FinanceItemGroupsController.Menu, g.MenuPath);
            Assert.Equal(MenuRightKind.Save, g.Right);
            var t = typeof(FinancePriceListsController);
            Assert.Equal(MenuRightKind.Save, t.GetMethod(nameof(FinancePriceListsController.Save))!.GetCustomAttribute<MenuRightAttribute>()!.Right);
            foreach (var m in new[] { nameof(FinancePriceListsController.SaveRates), nameof(FinancePriceListsController.Fill), nameof(FinancePriceListsController.Import) })
            {
                var r = t.GetMethod(m)!.GetCustomAttribute<MenuRightAttribute>()!;
                Assert.Equal(FinancePriceListsController.Menu, r.MenuPath);
                Assert.Equal(MenuRightKind.Edit, r.Right);
            }
            Assert.True(t.GetCustomAttribute<AppModuleAttribute>()!.Accepts("ACCOUNTS"));
            Assert.Contains("\"ItemGroup\", \"PriceList\"", Source("EncryptzBL", "Common", "Finance", "AuditTrailRules.cs"));
            Assert.Contains("87_Finance_Item_Groups_Price_Lists.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.Contains("90_Finance_Price_List_Filter.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var filter = Project("90_Finance_Price_List_Filter.sql");
            Assert.DoesNotMatch(@"(?im)^\s*(DROP\s+|TRUNCATE|ALTER\s+TABLE|CREATE\s+TABLE)", filter);
            Assert.Contains("@WithRate    BIT = 0", filter);
            var menu = Main("112_Finance_Item_Groups_Price_Lists_Menu.sql");
            Assert.Contains("N'/finance/masters/item-groups'", menu);
            Assert.Contains("N'/finance/masters/price-lists'", menu);
        }

        [Fact]
        public void The_script_only_adds_and_the_category_trigger_never_stops_a_save()
        {
            var sql = Project("87_Finance_Item_Groups_Price_Lists.sql");
            Assert.DoesNotMatch(@"(?im)^\s*(DROP\s+TABLE\s+(?!#)|TRUNCATE|ALTER\s+TABLE\s+dbo\.)", sql);
            Assert.Contains("IF OBJECT_ID('fin.PriceList') IS NULL", sql);
            Assert.Contains("IF COL_LENGTH('fin.Ledger', 'PriceListId') IS NULL", sql);
            var trg = Regex.Match(sql, @"CREATE OR ALTER TRIGGER dbo\.trg_ProductCategories_FinanceGroup[\s\S]*?\nEND\nGO").Value;
            Assert.Contains("SET XACT_ABORT OFF", trg);
            Assert.Contains("BEGIN CATCH", trg);
            Assert.Contains("SESSION_CONTEXT(N'fin.ItemPush') = 1", trg);
            // the audit search knows price lists
            Assert.Contains("WHEN 'PriceList'", sql);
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

        private static async Task WithDatabase(Func<string, Task> work)
        {
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZIT_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try { await work($"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true"); }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }

        private const string Answer = "CREATE TABLE #r (Success BIT, Message NVARCHAR(400), Id INT); INSERT INTO #r ";

        /// <summary>A company database with Finance, items, the product categories and two branches.</summary>
        private static async Task Build(string cs)
        {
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
CREATE TABLE dbo.ProductCategories (CategoryId INT IDENTITY PRIMARY KEY, ParentId INT NULL REFERENCES dbo.ProductCategories (CategoryId), Name NVARCHAR(100) NOT NULL,
                                    IsActive BIT NOT NULL DEFAULT 1, CreatedAt DATETIME2 NOT NULL DEFAULT SYSDATETIME(), UpdatedAt DATETIME2 NULL);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Head Office'), (7, 1, N'Calicut'), (8, 1, N'Other tenant');
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive) VALUES (11, N'Anil Varghese', 7, 1);
INSERT INTO dbo.ProductCategories (ParentId, Name) VALUES (NULL, N'Air conditioners');
INSERT INTO dbo.ProductCategories (ParentId, Name) VALUES (1, N'Split');
INSERT INTO dbo.ProductMaster (ProductCode, ProductName, Category, SubCategory, IsActive, CompanyId, HsnSac, SalesRate)
VALUES ('AC-15S', 'Split AC 1.5 Ton 5 Star', 'Air conditioners', 'Split', 1, 7, '8415', 42000);");
            await Exec(cs, Project("62_Finance_Foundation.sql"));
            await Exec(cs, Project("67_Finance_Units.sql"));
            await Exec(cs, @"IF OBJECT_ID('fin.CustomField') IS NULL CREATE TABLE fin.CustomField (CustomFieldId INT IDENTITY PRIMARY KEY, CompanyId INT, Label NVARCHAR(100));
                             IF OBJECT_ID('fin.Ledger') IS NULL CREATE TABLE fin.Ledger (LedgerId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, Name NVARCHAR(150) NOT NULL);");
            await Exec(cs, Project("86_Finance_Items.sql"));
            await Exec(cs, Project("87_Finance_Item_Groups_Price_Lists.sql"));
            await Exec(cs, Project("87_Finance_Item_Groups_Price_Lists.sql"));   // twice: safe to re-run
            await Exec(cs, Project("90_Finance_Price_List_Filter.sql"));
            await Exec(cs, Project("90_Finance_Price_List_Filter.sql"));
            await Exec(cs, "EXEC fin.sp_Item_FromErp @CompanyId = 7, @UserId = 11");
        }

        private static async Task<long> Ver(string cs, string group)
            => Convert.ToInt64(await Scalar(cs, $"SELECT CONVERT(BIGINT, RowVer) FROM fin.ItemGroup WHERE Name = N'{group}'"));

        [Fact]
        public async Task On_a_real_database_a_group_and_its_category_keep_one_name()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            await WithDatabase(async cs =>
            {
                await Build(cs);
                var split = Convert.ToInt32(await Scalar(cs, "SELECT ItemGroupId FROM fin.ItemGroup WHERE Name = N'Split'"));
                var top = Convert.ToInt32(await Scalar(cs, "SELECT ItemGroupId FROM fin.ItemGroup WHERE Name = N'Air conditioners'"));

                // rename the sub-category group: the category and the product's text follow, the item stays in its group
                await Exec(cs, $"EXEC fin.sp_ItemGroup_Save @CompanyId = 7, @ItemGroupId = {split}, @Version = {await Ver(cs, "Split")}, @ParentId = {top}, @Name = N'Split units', @UserId = 11");
                Assert.Equal("Split units", await Scalar(cs, "SELECT Name FROM dbo.ProductCategories WHERE CategoryId = 2"));
                Assert.Equal("Split units", await Scalar(cs, "SELECT SubCategory FROM dbo.ProductMaster WHERE ProductCode = 'AC-15S'"));
                Assert.Equal(split, await Scalar(cs, "SELECT ItemGroupId FROM fin.Item WHERE Code = 'AC-15S'"));

                // rename the category on the Products screen (category, then the products' text): the group follows, no new group
                var groups = await Scalar(cs, "SELECT COUNT(*) FROM fin.ItemGroup");
                await Exec(cs, @"UPDATE dbo.ProductCategories SET Name = N'Air Conditioners & Coolers' WHERE CategoryId = 1;
                                 UPDATE dbo.ProductMaster SET Category = 'Air Conditioners & Coolers' WHERE Category = 'Air conditioners';");
                Assert.Equal("Air Conditioners & Coolers", await Scalar(cs, $"SELECT Name FROM fin.ItemGroup WHERE ItemGroupId = {top}"));
                Assert.Equal(groups, await Scalar(cs, "SELECT COUNT(*) FROM fin.ItemGroup"));
                Assert.Equal(split, await Scalar(cs, "SELECT ItemGroupId FROM fin.Item WHERE Code = 'AC-15S'"));
                Assert.Equal(1, await Scalar(cs, $"SELECT COUNT(*) FROM fin.MasterAudit WHERE EntityName = 'ItemGroup' AND EntityId = {top} AND Changes LIKE N'%Product category renamed%'"));

                // a group under its own sub-group, a taken name, a deactivate with items: refused
                Assert.Equal("A group cannot go under itself or one of its own sub-groups.",
                    await Scalar(cs, Answer + $"EXEC fin.sp_ItemGroup_Save @CompanyId = 7, @ItemGroupId = {top}, @Version = {await Ver(cs, "Air Conditioners & Coolers")}, @ParentId = {split}, @Name = N'Air Conditioners & Coolers', @UserId = 11; SELECT Message FROM #r"));
                Assert.Equal("\"Split units\" is already an item group.",
                    await Scalar(cs, Answer + "EXEC fin.sp_ItemGroup_Save @CompanyId = 7, @ItemGroupId = 0, @Name = N'split units', @UserId = 11; SELECT Message FROM #r"));
                Assert.Equal("Air Conditioners & Coolers still has 1 active item. Move them to another group, or deactivate them, first.",
                    await Scalar(cs, Answer + $"EXEC fin.sp_ItemGroup_Save @CompanyId = 7, @ItemGroupId = {top}, @Version = {await Ver(cs, "Air Conditioners & Coolers")}, @Name = N'Air Conditioners & Coolers', @IsActive = 0, @UserId = 11; SELECT Message FROM #r"));
                Assert.Equal("Someone else changed this group. Open it again to see the new values.",
                    await Scalar(cs, Answer + $"EXEC fin.sp_ItemGroup_Save @CompanyId = 7, @ItemGroupId = {top}, @Version = 1, @Name = N'X', @UserId = 11; SELECT Message FROM #r"));
                // the tree counts the item in the group and in its parent
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand("EXEC fin.sp_ItemGroup_Tree @CompanyId = 7", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    var total = new Dictionary<int, (int Items, int Total, int Level)>();
                    while (await r.ReadAsync()) total[(int)r["ItemGroupId"]] = ((int)r["ItemCount"], (int)r["TotalCount"], (int)r["CategoryLevel"]);
                    Assert.Equal((0, 1, 1), total[top]);
                    Assert.Equal((1, 1, 2), total[split]);
                }
            });
        }

        [Fact]
        public async Task On_a_real_database_the_rate_comes_from_the_party_list_then_the_default_then_the_item()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            await WithDatabase(async cs =>
            {
                await Build(cs);
                var item = Convert.ToInt32(await Scalar(cs, "SELECT ItemId FROM fin.Item WHERE Code = 'AC-15S'"));
                var retail = Convert.ToInt32(await Scalar(cs, Answer + "EXEC fin.sp_PriceList_Save @CompanyId = 7, @Name = N'Retail', @IsDefault = 1, @UserId = 11; SELECT Id FROM #r"));
                var dealer = Convert.ToInt32(await Scalar(cs, Answer + "EXEC fin.sp_PriceList_Save @CompanyId = 7, @Name = N'Dealer', @LocationId = 2, @UserId = 11; SELECT Id FROM #r"));
                Assert.Equal("\"Retail\" is already a price list.", await Scalar(cs, Answer + "EXEC fin.sp_PriceList_Save @CompanyId = 7, @Name = N'retail', @UserId = 11; SELECT Message FROM #r"));
                Assert.Equal("Choose one of your branches.", await Scalar(cs, Answer + "EXEC fin.sp_PriceList_Save @CompanyId = 7, @Name = N'X', @LocationId = 3, @UserId = 11; SELECT Message FROM #r"));

                async Task Rates(int list, string date, string json)
                    => Assert.Equal(true, await Scalar(cs, Answer + $"EXEC fin.sp_PriceListRate_Save @CompanyId = 7, @PriceListId = {list}, @FromDate = '{date}', @Rows = N'{json}', @UserId = 11; SELECT Success FROM #r"));
                await Rates(retail, "2027-01-01", $"[{{\"itemId\":{item},\"rate\":41500}},{{\"itemId\":{item},\"fromQty\":5,\"rate\":40500}}]");
                await Rates(retail, "2027-02-01", $"[{{\"itemId\":{item},\"rate\":41900}}]");
                await Rates(dealer, "2027-01-01", $"[{{\"itemId\":{item},\"rate\":39000,\"discountPct\":2}}]");
                // the grid: every item, or (ProjectDB 90) only the items with a list rate on the date
                async Task<int> GridCount(int list, string date, int? withRate)
                {
                    await using var c = new SqlConnection(cs);
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand($"EXEC fin.sp_PriceListRate_Grid @CompanyId = 7, @PriceListId = {list}, @AsOn = '{date}'{(withRate == null ? "" : $", @WithRate = {withRate}")}", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    var n = 0;
                    while (await r.ReadAsync()) n++;
                    return n;
                }
                Assert.Equal(1, await GridCount(retail, "2026-12-31", null));     // as before: every item
                Assert.Equal(0, await GridCount(retail, "2026-12-31", 1));        // no list rate yet on that date
                Assert.Equal(1, await GridCount(retail, "2027-01-15", 1));
                Assert.Equal(1, await GridCount(retail, "2026-12-31", 0));
                await Exec(cs, "INSERT INTO fin.Ledger (CompanyId, Name) VALUES (7, N'Malabar Traders'), (7, N'Walk-in')");
                await Exec(cs, $"EXEC fin.sp_Ledger_PriceListSet @CompanyId = 7, @LedgerId = 1, @PriceListId = {dealer}");
                // another tenant's list is refused
                Assert.Equal(false, await Scalar(cs, Answer + $"EXEC fin.sp_Ledger_PriceListSet @CompanyId = 8, @LedgerId = 1, @PriceListId = {dealer}; SELECT Success FROM #r"));

                async Task<(string Source, decimal Rate)> Price(int? ledger, int? loc, string date, decimal qty)
                {
                    await using var c = new SqlConnection(cs);
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand($"EXEC fin.sp_Price_For @CompanyId = 7, @ItemId = {item}, @LedgerId = {(ledger?.ToString() ?? "NULL")}, @LocationId = {(loc?.ToString() ?? "NULL")}, @Date = '{date}', @Qty = {qty}", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    Assert.True(await r.ReadAsync());
                    return ((string)r["Source"], (decimal)r["NetRate"]);
                }
                Assert.Equal(("Item", 42000m), await Price(null, 1, "2026-12-31", 1));            // before any list rate
                Assert.Equal(("Default", 41500m), await Price(2, 1, "2027-01-15", 1));            // a party without a list: the default
                Assert.Equal(("Default", 40500m), await Price(2, 1, "2027-01-15", 6));            // the slab of the quantity
                Assert.Equal(("Default", 41900m), await Price(2, 1, "2027-02-01", 1));            // the latest rate on or before the date
                Assert.Equal(("Default", 40500m), await Price(2, 1, "2027-02-01", 6));            // the slab of January still counts
                Assert.Equal(("Party", 38220m), await Price(1, 2, "2027-01-15", 1));              // the party's list at its branch, less 2 %
                Assert.Equal(("Default", 41500m), await Price(1, 1, "2027-01-15", 1));            // a one-branch list is not used at another branch

                // a cleared rate falls back
                await Rates(dealer, "2027-03-01", $"[{{\"itemId\":{item},\"rate\":null}}]");
                Assert.Equal(("Default", 41900m), await Price(1, 2, "2027-03-05", 1));
                // the same date again corrects the rate in place
                await Rates(retail, "2027-02-01", $"[{{\"itemId\":{item},\"rate\":41800}}]");
                Assert.Equal(("Default", 41800m), await Price(2, 1, "2027-02-10", 1));
                Assert.Equal(1, await Scalar(cs, $"SELECT COUNT(*) FROM fin.PriceListRate WHERE PriceListId = {retail} AND FromDate = '2027-02-01'"));

                // one default per tenant; a one-branch list cannot be it
                Assert.Equal("The default list is for all branches.", await Scalar(cs, Answer + $"EXEC fin.sp_PriceList_Save @CompanyId = 7, @PriceListId = {dealer}, @Version = {Convert.ToInt64(await Scalar(cs, $"SELECT CONVERT(BIGINT, RowVer) FROM fin.PriceList WHERE PriceListId = {dealer}"))}, @Name = N'Dealer', @LocationId = 2, @IsDefault = 1, @UserId = 11; SELECT Message FROM #r"));
                var wholesale = Convert.ToInt32(await Scalar(cs, Answer + "EXEC fin.sp_PriceList_Save @CompanyId = 7, @Name = N'Wholesale', @IsDefault = 1, @UserId = 11; SELECT Id FROM #r"));
                Assert.Equal(wholesale, await Scalar(cs, "SELECT PriceListId FROM fin.PriceList WHERE CompanyId = 7 AND IsDefault = 1"));
                // an item of another tenant is refused
                Assert.Equal(false, await Scalar(cs, Answer + $"EXEC fin.sp_PriceListRate_Save @CompanyId = 8, @PriceListId = {retail}, @FromDate = '2027-01-01', @Rows = N'[{{\"itemId\":{item},\"rate\":1}}]', @UserId = 11; SELECT Success FROM #r"));
            });
        }
    }
}
