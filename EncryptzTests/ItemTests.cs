using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Crm;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>
    /// Items (page 23, ProjectDB 86, MainDB 111): one Finance item per product / spare part with the same values
    /// everywhere, Finance-only items, units, GST from the HSN list.
    /// </summary>
    public class ItemTests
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

        private static ItemDto Item() => new() { Kind = 1, Name = "  Capacitor 45 MFD ", Code = " SP-0201 ", BaseUnitId = 5, HsnCode = "85 32", SalesRate = 260, Mrp = 300 };

        // ── rules ──

        [Fact]
        public void An_item_is_trimmed_and_needs_a_name_a_base_unit_and_a_valid_hsn()
        {
            var ok = Item();
            Assert.Null(ItemRules.Prepare(ok));
            Assert.Equal("Capacitor 45 MFD", ok.Name);
            Assert.Equal("SP-0201", ok.Code);
            Assert.Equal("8532", ok.HsnCode);

            Assert.Equal("Enter the item name.", ItemRules.Prepare(new ItemDto { Kind = 1, Name = " ", BaseUnitId = 5 }));
            Assert.Equal("Choose the base unit.", ItemRules.Prepare(new ItemDto { Kind = 1, Name = "Relay" }));
            Assert.Equal("Choose Goods or Service.", ItemRules.Prepare(new ItemDto { Kind = 3, Name = "Relay", BaseUnitId = 5 }));
            Assert.Equal("HSN/SAC is 2 to 8 digits.", ItemRules.Prepare(new ItemDto { Kind = 1, Name = "Relay", BaseUnitId = 5, HsnCode = "85A" }));
            Assert.Equal("A service needs a SAC (99…).", ItemRules.Prepare(new ItemDto { Kind = 2, Name = "AMC", BaseUnitId = 5, HsnCode = "8415" }));
            Assert.Equal("Goods need an HSN code; 99… is a SAC for services.", ItemRules.Prepare(new ItemDto { Kind = 1, Name = "Relay", BaseUnitId = 5, HsnCode = "998719" }));
            Assert.Contains("at most 200", ItemRules.Prepare(new ItemDto { Kind = 1, Name = new string('x', 201), BaseUnitId = 5 }));
            Assert.Contains("between 0", ItemRules.Prepare(new ItemDto { Kind = 1, Name = "Relay", BaseUnitId = 5, SalesRate = -1 }));
        }

        [Fact]
        public void A_service_has_no_stock_and_expiry_needs_batch()
        {
            var s = new ItemDto { Kind = 2, Name = "Installation charges", BaseUnitId = 9, HsnCode = "998717", TrackSerial = true, TrackBatch = true, ReorderLevel = 5, Costing = 2 };
            Assert.Null(ItemRules.Prepare(s));
            Assert.False(s.MaintainStock || s.TrackBatch || s.TrackSerial || s.TrackExpiry);
            Assert.Null(s.ReorderLevel);
            Assert.Null(s.Costing);

            Assert.Equal("Track expiry needs Track batch.", ItemRules.Prepare(new ItemDto { Kind = 1, Name = "Medicine", BaseUnitId = 5, TrackExpiry = true }));
            Assert.Equal("Batch and serial numbers need Maintain stock.", ItemRules.Prepare(new ItemDto { Kind = 1, Name = "Packing", BaseUnitId = 5, MaintainStock = false, TrackSerial = true }));
        }

        [Fact]
        public void Other_units_are_checked()
        {
            ItemDto With(params ItemUnitDto[] u) { var d = Item(); d.Units = u.ToList(); return d; }
            Assert.Null(ItemRules.Prepare(With(new ItemUnitDto { UnitId = 7, Factor = 12, IsPurchaseDefault = true }, new ItemUnitDto { UnitId = 8, Factor = 6 })));
            Assert.Equal("The base unit cannot be added again.", ItemRules.Prepare(With(new ItemUnitDto { UnitId = 5, Factor = 1 })));
            Assert.Equal("BOX is already in the list.", ItemRules.Prepare(With(new ItemUnitDto { UnitId = 7, Factor = 12 }, new ItemUnitDto { UnitId = 7, UnitSymbol = "BOX", Factor = 10 })));
            Assert.Equal("The factor must be more than 0.", ItemRules.Prepare(With(new ItemUnitDto { UnitId = 7, Factor = 0 })));
            Assert.Equal("The factor has at most 6 decimals.", ItemRules.Prepare(With(new ItemUnitDto { UnitId = 7, Factor = 0.1234567m })));
            Assert.Equal("Only one unit can be the sales default.", ItemRules.Prepare(With(new ItemUnitDto { UnitId = 7, Factor = 12, IsSalesDefault = true }, new ItemUnitDto { UnitId = 8, Factor = 6, IsSalesDefault = true })));
            var report = With(new ItemUnitDto { UnitId = 7, Factor = 12 });
            report.ReportUnitId = 8;
            Assert.Equal("The GST report unit must be the base unit or one of the other units.", ItemRules.Prepare(report));
            var baseReport = Item();
            baseReport.ReportUnitId = 5;
            Assert.Null(ItemRules.Prepare(baseReport));
            Assert.Null(baseReport.ReportUnitId);   // the base unit is stored as "no report unit"
        }

        [Fact]
        public void Gst_text_comes_from_the_hsn_row_and_taxability()
        {
            var one = new HsnListRowDto { Code = "8415", MinRate = 18, MaxRate = 18 };
            var two = new HsnListRowDto { Code = "6403", MinRate = 5, MaxRate = 18 };
            Assert.Equal("18%", ItemRules.GstText(1, "8415", one));
            Assert.Equal("5% / 18%", ItemRules.GstText(1, "6403", two));
            Assert.Equal("Exempt", ItemRules.GstText(2, "8415", one));
            Assert.Equal("", ItemRules.GstText(1, null, null));
            Assert.Equal("", ItemRules.GstText(1, "8415", new HsnListRowDto { Code = "8415" }));
            Assert.Equal(18m, ItemRules.SingleRate(one));
            Assert.Null(ItemRules.SingleRate(two));
        }

        [Fact]
        public void The_audit_lists_what_changed_with_unit_names()
        {
            var old = Item(); ItemRules.Prepare(old); old.GroupName = "Spare parts";
            var now = Item(); ItemRules.Prepare(now); now.GroupName = "Spare parts"; now.SalesRate = 280;
            now.Units = new() { new ItemUnitDto { UnitId = 7, Factor = 10, IsPurchaseDefault = true } };
            string? Name(int? id) => id switch { 5 => "NOS", 7 => "BOX", _ => null };
            var changes = ItemRules.Changes(old, now, Name);
            Assert.Contains("\"field\":\"Sales rate\",\"old\":\"260\",\"new\":\"280\"", changes);
            Assert.Contains("BOX = 10 (purchase)", changes);
            Assert.DoesNotContain("\"Name\"", changes);
        }

        [Fact]
        public void The_old_screens_accept_every_gst_rate_of_the_hsn_master()
        {
            Assert.Equal(HsnRules.Rates, CrmRules.GstRates);
            Assert.Contains(40m, CrmRules.GstRates);
            Assert.Contains(3m, CrmRules.GstRates);
        }

        // ── API and scripts ──

        [Fact]
        public void The_bring_in_is_owner_only_and_saves_follow_the_menu_rights()
        {
            var t = typeof(FinanceItemsController);
            Assert.Equal("/finance/masters/items", FinanceItemsController.Menu);
            var save = t.GetMethod(nameof(FinanceItemsController.Save))!.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal(FinanceItemsController.Menu, save.MenuPath);
            Assert.Equal(MenuRightKind.Save, save.Right);
            Assert.NotNull(t.GetMethod(nameof(FinanceItemsController.SaveGroup))!.GetCustomAttribute<MenuRightAttribute>());
            // the Finance tab of the Product and Spare parts screens reads the link under their modules
            var link = t.GetMethod(nameof(FinanceItemsController.Link))!.GetCustomAttribute<AppModuleAttribute>()!;
            Assert.True(link.Accepts("SUPPLYCHAIN") && link.Accepts("SERVICE") && link.Accepts("SALES") && link.Accepts("ACCOUNTS"));
            Assert.False(t.GetCustomAttribute<AppModuleAttribute>()!.Accepts("SUPPLYCHAIN"));
            Assert.Contains("IsOwner()", Source("EncryptzAPI", "Controllers", "FinanceItemsController.cs"));
            Assert.Contains("\"Item\", \"ItemGroup\"", Source("EncryptzBL", "Common", "Finance", "AuditTrailRules.cs"));
            Assert.Contains("86_Finance_Items.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.Contains("N'/finance/masters/items'", Main("111_Finance_Items_Menu.sql"));
        }

        [Fact]
        public void The_script_only_adds_and_the_triggers_never_stop_an_erp_save()
        {
            var sql = Project("86_Finance_Items.sql");
            Assert.DoesNotMatch(@"(?im)^\s*(DROP\s+TABLE\s+(?!#)|TRUNCATE|ALTER\s+TABLE\s+dbo\.)", sql);
            Assert.Contains("IF OBJECT_ID('fin.Item') IS NULL", sql);
            foreach (var trg in new[] { "trg_ProductMaster_FinanceItem", "trg_SpareParts_FinanceItem" })
            {
                var body = Regex.Match(sql, @"CREATE OR ALTER TRIGGER dbo\." + trg + @"[\s\S]*?\nEND\nGO").Value;
                Assert.Contains("SET XACT_ABORT OFF", body);
                Assert.Contains("BEGIN CATCH", body);
                Assert.Contains("SESSION_CONTEXT(N'fin.ItemPush') = 1", body);
            }
            // the follow runs inside an ERP save: it must not switch XACT_ABORT on
            var follow = Regex.Match(sql, @"CREATE OR ALTER PROCEDURE fin\.sp_Item_FollowErp[\s\S]*?\nEND\nGO").Value;
            Assert.DoesNotContain("XACT_ABORT ON", follow);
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

        /// <summary>A company database with the Finance foundation, units and the ERP's product / spare part tables.</summary>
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
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Head Office');
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive) VALUES (11, N'Anil Varghese', 7, 1);");
            await Exec(cs, Project("62_Finance_Foundation.sql"));
            await Exec(cs, Project("67_Finance_Units.sql"));
            await Exec(cs, "IF OBJECT_ID('fin.CustomField') IS NULL CREATE TABLE fin.CustomField (CustomFieldId INT IDENTITY PRIMARY KEY, CompanyId INT, Label NVARCHAR(100));");
            await Exec(cs, Project("86_Finance_Items.sql"));
            await Exec(cs, Project("86_Finance_Items.sql"));   // twice: safe to re-run
        }

        [Fact]
        public async Task On_a_real_database_the_bring_in_links_once_and_erp_saves_follow()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            await WithDatabase(async cs =>
            {
                await Build(cs);
                await Exec(cs, @"
INSERT INTO dbo.ProductMaster (ProductCode, ProductName, Category, SubCategory, MRP, IsActive, CompanyId, HsnSac, GstPercent, SalesRate)
VALUES ('AC-15S', 'Split AC 1.5 Ton 5 Star', 'Air conditioners', 'Split', 48990, 1, 7, '8415', 28, 42500),
       ('AC-10W', 'Compressor relay', 'Air conditioners', NULL, 32490, 1, 7, '8415', 28, 28900);
INSERT INTO dbo.SpareParts (PartName, PartNumber, IsActive, CompanyId, HsnSac, MRP, SalesRate)
VALUES (N'Compressor relay', N'SP-0042', 1, 7, '8536', 520, 450), (N'Copper pipe 1/4 inch', N'AC-10W', 1, NULL, '7411', NULL, 380);");

                // nothing happens before the bring-in
                Assert.Equal(0, await Scalar(cs, "SELECT COUNT(*) FROM fin.Item"));
                Assert.Equal(4, await Scalar(cs, "EXEC fin.sp_Item_FromErp @CompanyId = 7, @UserId = 11"));
                Assert.Equal(0, await Scalar(cs, "EXEC fin.sp_Item_FromErp @CompanyId = 7, @UserId = 11"));   // again: nothing doubled
                // a name taken by the product gets the code; a code taken stays empty; a spare part with no company is taken in
                Assert.Equal("Compressor relay (SP-0042)", await Scalar(cs, "SELECT Name FROM fin.Item i JOIN dbo.SpareParts s ON s.SparePartId = i.SparePartId WHERE s.PartNumber = N'SP-0042'"));
                Assert.Equal(DBNull.Value, await Scalar(cs, "SELECT Code FROM fin.Item i JOIN dbo.SpareParts s ON s.SparePartId = i.SparePartId WHERE s.PartNumber = N'AC-10W'"));
                // categories became groups, spare parts their own group
                Assert.Equal("Air conditioners", await Scalar(cs, "SELECT p.Name FROM fin.Item i JOIN fin.ItemGroup g ON g.ItemGroupId = i.ItemGroupId JOIN fin.ItemGroup p ON p.ItemGroupId = g.ParentId WHERE i.Code = 'AC-15S'"));
                Assert.Equal(2, await Scalar(cs, "SELECT COUNT(*) FROM fin.Item i JOIN fin.ItemGroup g ON g.ItemGroupId = i.ItemGroupId WHERE g.Name = N'Spare parts'"));
                Assert.Equal(4, await Scalar(cs, "SELECT COUNT(*) FROM fin.MasterAudit WHERE EntityName = 'Item' AND Action = 'C'"));

                // a product save: the item follows (name, rate) with an audit row
                await Exec(cs, "UPDATE dbo.ProductMaster SET ProductName = 'Split AC 1.5 Ton Inverter', SalesRate = 41000 WHERE ProductCode = 'AC-15S'");
                Assert.Equal(41000m, await Scalar(cs, "SELECT SalesRate FROM fin.Item WHERE Code = 'AC-15S'"));
                Assert.Equal("Split AC 1.5 Ton Inverter", await Scalar(cs, "SELECT Name FROM fin.Item WHERE Code = 'AC-15S'"));
                Assert.Contains("Product saved", (string)(await Scalar(cs, "SELECT TOP 1 Changes FROM fin.MasterAudit WHERE EntityName = 'Item' AND Action = 'U' ORDER BY AuditId DESC"))!);
                // a new name another item has is not taken
                await Exec(cs, "UPDATE dbo.ProductMaster SET ProductName = 'Copper pipe 1/4 inch' WHERE ProductCode = 'AC-15S'");
                Assert.Equal("Split AC 1.5 Ton Inverter", await Scalar(cs, "SELECT Name FROM fin.Item WHERE Code = 'AC-15S'"));

                // a new spare part gets an item only once Finance is on
                await Exec(cs, "INSERT INTO dbo.SpareParts (PartName, PartNumber, IsActive, CompanyId, HsnSac, SalesRate) VALUES (N'Capacitor 45 MFD', N'SP-0201', 1, 7, '8532', 260)");
                Assert.Equal(0, await Scalar(cs, "SELECT COUNT(*) FROM fin.Item WHERE Code = N'SP-0201'"));
                await Exec(cs, @"IF EXISTS (SELECT 1 FROM fin.Setting WHERE CompanyId = 7 AND LocationId = 0 AND SettingKey = 'Finance.Enabled')
                                     UPDATE fin.Setting SET SettingValue = N'1' WHERE CompanyId = 7 AND LocationId = 0 AND SettingKey = 'Finance.Enabled'
                                 ELSE INSERT INTO fin.Setting (CompanyId, LocationId, SettingKey, SettingValue) VALUES (7, 0, 'Finance.Enabled', N'1');");
                await Exec(cs, "INSERT INTO dbo.SpareParts (PartName, PartNumber, IsActive, CompanyId, HsnSac, SalesRate) VALUES (N'Fan motor', N'SP-0300', 1, 7, '8501', 1900)");
                Assert.Equal(1, await Scalar(cs, "SELECT COUNT(*) FROM fin.Item WHERE Code = N'SP-0300'"));

                // a deleted spare part leaves its item as Finance only, inactive
                await Exec(cs, "DELETE FROM dbo.SpareParts WHERE PartNumber = N'SP-0300'");
                Assert.Equal(1, await Scalar(cs, "SELECT COUNT(*) FROM fin.Item WHERE Code = N'SP-0300' AND SparePartId IS NULL AND IsActive = 0"));
                // a broken item row never stops the ERP save
                await Exec(cs, "UPDATE dbo.SpareParts SET PartName = N'Compressor relay 30A' WHERE PartNumber = N'SP-0042'");
                Assert.Equal("Compressor relay 30A", await Scalar(cs, "SELECT PartName FROM dbo.SpareParts WHERE PartNumber = N'SP-0042'"));
                // another tenant's list stays empty
                Assert.Equal(0, await Scalar(cs, "SELECT COUNT(*) FROM fin.Item WHERE CompanyId = 8"));
            });
        }

        [Fact]
        public async Task On_a_real_database_an_item_save_writes_back_to_its_spare_part_and_gst_follows_the_hsn()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            await WithDatabase(async cs =>
            {
                await Build(cs);
                await Exec(cs, "INSERT INTO dbo.SpareParts (PartName, PartNumber, IsActive, CompanyId, HsnSac, GstPercent, MRP, SalesRate) VALUES (N'Compressor relay', N'SP-0042', 1, 7, '8536', 28, 520, 450)");
                await Exec(cs, "EXEC fin.sp_Item_FromErp @CompanyId = 7, @UserId = 11");
                var id = Convert.ToInt32(await Scalar(cs, "SELECT ItemId FROM fin.Item WHERE Code = N'SP-0042'"));
                var nos = Convert.ToInt32(await Scalar(cs, "SELECT UnitId FROM fin.Unit WHERE CompanyId = 7 AND Symbol = N'NOS'"));
                var box = Convert.ToInt32(await Scalar(cs, "SELECT UnitId FROM fin.Unit WHERE CompanyId = 7 AND Symbol = N'BOX'"));
                var ver = Convert.ToInt64(await Scalar(cs, $"SELECT CONVERT(BIGINT, RowVer) FROM fin.Item WHERE ItemId = {id}"));

                var units = $"[{{\"unitId\":{box},\"factor\":10,\"purchase\":true,\"sales\":false}}]";
                await Exec(cs, $@"EXEC fin.sp_Item_Save @CompanyId = 7, @ItemId = {id}, @Version = {ver}, @Kind = 1, @Name = N'Compressor relay 30A', @Code = N'SP-0042',
                    @BaseUnitId = {nos}, @HsnCode = '8536', @SalesRate = 470, @Mrp = 540, @Units = N'{units}', @UserId = 11");
                Assert.Equal("Compressor relay 30A", await Scalar(cs, "SELECT PartName FROM dbo.SpareParts WHERE PartNumber = N'SP-0042'"));
                Assert.Equal(470m, await Scalar(cs, "SELECT SalesRate FROM dbo.SpareParts WHERE PartNumber = N'SP-0042'"));
                Assert.Equal(1, await Scalar(cs, $"SELECT COUNT(*) FROM fin.ItemUnit WHERE ItemId = {id} AND IsPurchaseDefault = 1"));
                // the write-back did not come round again as a "spare part saved" change
                Assert.Equal(0, await Scalar(cs, "SELECT COUNT(*) FROM fin.MasterAudit WHERE EntityName = 'Item' AND Changes LIKE N'%Spare part saved%'"));

                // a save on an older copy is refused
                Assert.Equal("Someone else changed this item. Open it again to see the new values.",
                    await Scalar(cs, $"CREATE TABLE #r (Success BIT, Message NVARCHAR(400), Id INT); INSERT INTO #r EXEC fin.sp_Item_Save @CompanyId = 7, @ItemId = {id}, @Version = {ver}, @Kind = 1, @Name = N'x', @BaseUnitId = {nos}, @UserId = 11; SELECT Message FROM #r"));
                // another tenant cannot save it (refused; the item is unchanged)
                Assert.Equal(false,
                    await Scalar(cs, $"CREATE TABLE #r (Success BIT, Message NVARCHAR(400), Id INT); INSERT INTO #r EXEC fin.sp_Item_Save @CompanyId = 8, @ItemId = {id}, @Version = 1, @Kind = 1, @Name = N'x', @BaseUnitId = {nos}, @UserId = 11; SELECT Success FROM #r"));
                Assert.Equal("Compressor relay 30A", await Scalar(cs, $"SELECT Name FROM fin.Item WHERE ItemId = {id}"));

                // the GST % of the spare part follows the HSN rate of today; exempt gives 0
                await Exec(cs, "EXEC fin.sp_Item_SetErpGst @CompanyId = 7, @Rates = N'[{\"code\":\"8536\",\"rate\":18}]'");
                Assert.Equal(18m, await Scalar(cs, "SELECT GstPercent FROM dbo.SpareParts WHERE PartNumber = N'SP-0042'"));
                await Exec(cs, $"UPDATE fin.Item SET Taxability = 2 WHERE ItemId = {id}");
                await Exec(cs, "EXEC fin.sp_Item_SetErpGst @CompanyId = 7, @Rates = N'[{\"code\":\"8536\",\"rate\":18}]'");
                Assert.Equal(0m, await Scalar(cs, "SELECT GstPercent FROM dbo.SpareParts WHERE PartNumber = N'SP-0042'"));

                // a Finance-only service: no stock columns allowed by the table
                await Exec(cs, $"EXEC fin.sp_Item_Save @CompanyId = 7, @ItemId = 0, @Kind = 2, @Name = N'Installation charges', @BaseUnitId = {nos}, @HsnCode = '998717', @TrackSerial = 1, @UserId = 11");
                Assert.Equal(false, await Scalar(cs, "SELECT TrackSerial FROM fin.Item WHERE Name = N'Installation charges'"));
                await Assert.ThrowsAsync<SqlException>(() => Exec(cs, "UPDATE fin.Item SET MaintainStock = 1 WHERE Name = N'Installation charges'"));
            });
        }
    }
}
