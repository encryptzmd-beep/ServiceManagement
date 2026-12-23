using System.Text.RegularExpressions;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>
    /// The stock engine (ProjectDB 93): every stock line is a fin.StockMove written by fin.sp_Stock_Write; the openings
    /// are the first moves; negative stock Allow / Warn / Block; serial numbers never twice in stock, never out when not
    /// in stock; month balances and the cost queue follow every write.
    /// </summary>
    public class StockEngineTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Project(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);

        private static StockMoveInput Line(decimal qtyIn = 0, decimal qtyOut = 0, params string[] serials) => new()
        {
            LineNo = 1, LocationId = 1, GodownId = 3, ItemId = 4, Date = new DateTime(2026, 12, 1), QtyIn = qtyIn, QtyOut = qtyOut, Rate = qtyIn > 0 ? 10 : null,
            Serials = serials.ToList(),
        };

        // ── rules ─────

        [Theory]
        [InlineData(null, "Allow", 1)]
        [InlineData(null, "Warn", 2)]
        [InlineData(null, "Block", 3)]
        [InlineData(null, "", 2)]
        [InlineData(null, null, 2)]
        [InlineData(3, "Allow", 3)]
        [InlineData(1, "Block", 1)]
        [InlineData(9, "Block", 3)]
        public void Negative_stock_follows_the_item_then_the_setting(int? item, string? setting, int expected)
            => Assert.Equal(expected, StockRules.NegativeMode(item, setting));

        [Fact]
        public void A_line_moves_a_quantity_in_or_out_never_both_or_neither()
        {
            Assert.Null(StockRules.Problem(new[] { Line(qtyIn: 5) }));
            Assert.Null(StockRules.Problem(new[] { Line(qtyOut: 2) }));
            Assert.Null(StockRules.Problem(Array.Empty<StockMoveInput>()));            // a source with no stock lines left
            const string both = "Each stock line moves a quantity above 0 in or out, at a rate of 0 or more.";
            Assert.Equal(both, StockRules.Problem(new[] { Line() }));
            Assert.Equal(both, StockRules.Problem(new[] { Line(qtyIn: 1, qtyOut: 1) }));
            Assert.Equal(both, StockRules.Problem(new[] { Line(qtyIn: -1) }));
            Assert.Equal(both, StockRules.Problem(new[] { new StockMoveInput { LocationId = 1, GodownId = 3, ItemId = 4, Date = DateTime.Today, QtyIn = 1, Rate = -1 } }));
            Assert.Equal("Item not found.", StockRules.Problem(new[] { new StockMoveInput { LocationId = 1, GodownId = 3, Date = DateTime.Today, QtyIn = 1 } }));
            Assert.Equal("Choose a godown of the branch.", StockRules.Problem(new[] { new StockMoveInput { ItemId = 4, LocationId = 1, Date = DateTime.Today, QtyIn = 1 } }));
            Assert.Equal("A stock line has no date.", StockRules.Problem(new[] { new StockMoveInput { ItemId = 4, LocationId = 1, GodownId = 3, QtyIn = 1 } }));
            Assert.Equal("Nothing to write.", StockRules.Problem(null));
        }

        [Fact]
        public void Serial_numbers_are_not_typed_twice_in_a_line()
        {
            Assert.Equal("Serial number LG1 is typed twice.", StockRules.Problem(new[] { Line(2, 0, "LG1", "lg1") }));
            Assert.Null(StockRules.Problem(new[] { Line(2, 0, "LG1", "LG2", " ") }));
        }

        [Fact]
        public void Warnings_come_back_one_per_line()
        {
            Assert.Empty(StockRules.Warnings(null));
            Assert.Empty(StockRules.Warnings(" "));
            Assert.Equal(new[] { "A", "B" }, StockRules.Warnings("A\nB\n"));
        }

        [Fact]
        public void The_lines_go_to_the_database_as_json_in_the_base_unit()
        {
            var json = FinanceStockService.Json(new[] { new StockMoveInput
            {
                LineNo = 2, LocationId = 1, GodownId = 3, ItemId = 4, BatchNo = " B12 ", ExpiryDate = new DateTime(2027, 5, 31), Date = new DateTime(2026, 12, 23),
                QtyIn = 2, Rate = 36900, Serials = new() { " LG1 ", "", "LG2" },
            } });
            Assert.Contains("\"lineNo\":2", json);
            Assert.Contains("\"batchNo\":\"B12\"", json);
            Assert.Contains("\"expiryDate\":\"2027-05-31\"", json);
            Assert.Contains("\"date\":\"2026-12-23\"", json);
            Assert.Contains("\"serials\":[\"LG1\",\"LG2\"]", json);
        }

        [Fact]
        public void The_script_only_adds_and_is_in_the_project()
        {
            var sql = Project("93_Finance_Stock_Engine.sql");
            Assert.DoesNotMatch(@"(?im)^\s*(DROP\s+TABLE\s+(?!#)|TRUNCATE|ALTER\s+TABLE)", sql);
            foreach (var t in new[] { "StockMove", "StockMoveSerial", "StockMonthBalance", "CostRecalcQueue" })
                Assert.Contains($"IF OBJECT_ID('fin.{t}') IS NULL", sql);
            Assert.Contains("THROW 51010", sql);
            Assert.Contains("EXEC fin.sp_Stock_SyncOpenings", sql);
            Assert.Contains("93_Finance_Stock_Engine.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            // the item list reads the stock from the moves now
            Assert.Contains("FROM fin.StockMonthBalance sb WHERE sb.CompanyId = @CompanyId AND sb.ItemId = i.ItemId) AS StockQty", sql);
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
            var v = await cmd.ExecuteScalarAsync();
            return v == DBNull.Value ? null : v;
        }

        private const string Answer = "CREATE TABLE #r (Success BIT, Message NVARCHAR(400), Id INT); INSERT INTO #r ";

        [Fact]
        public async Task On_a_real_database_stock_moves_hold_the_rules()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZSE_" + Guid.NewGuid().ToString("N")[..8];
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
INSERT INTO dbo.SpareParts (PartName, PartNumber, StockQuantity, IsActive, CompanyId, LocationId) VALUES (N'Run capacitor 45 uF', 'CAP-45', 12, 1, 7, 1);");
                await Exec(cs, Project("62_Finance_Foundation.sql"));
                await Exec(cs, Project("63_Finance_Ledgers.sql"));
                await Exec(cs, "EXEC fin.sp_EnsureDefaults @CompanyId = 7; EXEC fin.sp_EnsureLedgerDefaults @CompanyId = 7, @UserId = 11;");
                await Exec(cs, "UPDATE fin.Setting SET SettingValue = N'2026-04-01' WHERE CompanyId = 7 AND SettingKey = 'Books.StartDate';");
                await Exec(cs, Project("64_Finance_Openings.sql"));
                await Exec(cs, Project("67_Finance_Units.sql"));
                await Exec(cs, Project("68_Finance_Godowns.sql"));
                await Exec(cs, "EXEC fin.sp_EnsureGodownDefaults @CompanyId = 7, @UserId = 11;");
                await Exec(cs, "IF OBJECT_ID('fin.CustomField') IS NULL CREATE TABLE fin.CustomField (CustomFieldId INT IDENTITY PRIMARY KEY, CompanyId INT, Label NVARCHAR(100));");
                await Exec(cs, Project("86_Finance_Items.sql"));
                await Exec(cs, Project("88_Finance_Stock_Openings.sql"));
                await Exec(cs, Project("93_Finance_Stock_Engine.sql"));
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

                // the openings are the first moves, dated the books start
                Assert.Equal("Opening stock of 2 items saved.", (string?)await Scalar(cs, Answer + "EXEC fin.sp_StockOpening_Save @CompanyId = 7, @LocationId = 1, @Items = N'" +
                    $"[{{\"itemId\":{cap},\"version\":0,\"rows\":[{{\"godownId\":{main1},\"qty\":12,\"rate\":55.5}}]}}," +
                    $"{{\"itemId\":{ac},\"version\":0,\"rows\":[{{\"godownId\":{main1},\"qty\":2,\"rate\":36900,\"serials\":[\"LG1\",\"LG2\"]}}]}}]" +
                    "', @UserId = 11; SELECT Message FROM #r"));
                Assert.Equal(2, await Scalar(cs, "SELECT COUNT(*) FROM fin.StockMove WHERE SourceKind = 0 AND SourceId = 1 AND MoveDate = '2026-04-01'"));
                Assert.Equal(2, await Scalar(cs, "SELECT COUNT(*) FROM fin.StockMoveSerial WHERE Direction = 1"));
                Assert.Equal(666.00m, await Scalar(cs, $"SELECT ValueIn FROM fin.StockMonthBalance WHERE ItemId = {cap} AND Ym = 202604"));
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand("EXEC fin.sp_Item_List @CompanyId = 7, @Find = N'Run capacitor'", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    await r.NextResultAsync();                                     // result 2: the rows
                    Assert.True(await r.ReadAsync());
                    Assert.Equal(12.0000m, r.GetDecimal(r.GetOrdinal("StockQty")));
                }

                async Task<string?> Write(int voucher, string moves, int company = 7)
                {
                    try
                    {
                        return (string?)await Scalar(cs, $"DECLARE @w NVARCHAR(MAX); EXEC fin.sp_Stock_Write @CompanyId = {company}, @SourceKind = 1, @SourceId = {voucher}, " +
                                                         $"@Moves = N'{moves}', @Warnings = @w OUTPUT; SELECT ISNULL(@w, N'ok')");
                    }
                    catch (SqlException ex) when (ex.Number == 51010) { return "refused: " + ex.Message; }
                }
                string Out(int item, decimal qty, string date, int godown = 0, int location = 1, string serials = "[]")
                    => $"[{{\"lineNo\":1,\"locationId\":{location},\"godownId\":{(godown == 0 ? main1 : godown)},\"itemId\":{item},\"date\":\"{date}\",\"qtyOut\":{qty},\"serials\":{serials}}}]";
                async Task<decimal> Stock(int item) => Convert.ToDecimal(await Scalar(cs, $"SELECT ISNULL(SUM(QtyIn - QtyOut), 0) FROM fin.StockMove WHERE ItemId = {item}"));

                // a sale within stock; then one beyond it warns (the setting is Warn) and is kept
                Assert.Equal("ok", await Write(101, Out(cap, 5, "2026-12-01")));
                Assert.Equal(7m, await Stock(cap));
                Assert.Equal(5.0000m, await Scalar(cs, $"SELECT QtyOut FROM fin.StockMonthBalance WHERE ItemId = {cap} AND Ym = 202612"));
                Assert.Equal("Not enough stock of Run capacitor 45 uF in Main godown on 02-12-2026: short by 3 NOS.", await Write(102, Out(cap, 10, "2026-12-02")));
                Assert.Equal(-3m, await Stock(cap));
                Assert.Equal(new DateTime(2026, 4, 1), await Scalar(cs, $"SELECT FromDate FROM fin.CostRecalcQueue WHERE ItemId = {cap} AND LocationId = 1"));

                // the item blocks negative stock: the same write is refused and the old lines stay
                await Exec(cs, $"UPDATE fin.Item SET NegativeStock = 3 WHERE ItemId = {cap}");
                Assert.Equal("refused: Not enough stock of Run capacitor 45 uF in Main godown on 02-12-2026: short by 3 NOS.", await Write(102, Out(cap, 10, "2026-12-02")));
                Assert.Equal(1, await Scalar(cs, "SELECT COUNT(*) FROM fin.StockMove WHERE SourceKind = 1 AND SourceId = 102"));
                Assert.Equal("ok", await Write(102, "[]"));                       // the voucher has no stock lines any more
                Assert.Equal(7m, await Stock(cap));

                // back-dated: a sale before 01-12 that leaves too little for the sale of 01-12 is refused on that day
                Assert.Equal("ok", await Write(103, Out(cap, 6, "2026-11-30")));
                Assert.Equal("refused: Not enough stock of Run capacitor 45 uF in Main godown on 01-12-2026: short by 1 NOS.", await Write(104, Out(cap, 2, "2026-11-29")));
                Assert.Equal(1m, await Stock(cap));

                // a lower opening that would leave the later sales short is refused with the opening save
                var capVersion = await Scalar(cs, $"SELECT MAX(CONVERT(BIGINT, RowVer)) FROM fin.StockOpening WHERE ItemId = {cap}");
                var refused = await Assert.ThrowsAsync<SqlException>(() => Scalar(cs, Answer + "EXEC fin.sp_StockOpening_Save @CompanyId = 7, @LocationId = 1, @Items = N'" +
                    $"[{{\"itemId\":{cap},\"version\":{capVersion},\"rows\":[{{\"godownId\":{main1},\"qty\":10,\"rate\":55.5}}]}}]" +
                    "', @UserId = 11; SELECT Message FROM #r"));
                Assert.Equal(51010, refused.Number);
                Assert.Equal(12.0000m, await Scalar(cs, $"SELECT Qty FROM fin.StockOpening WHERE ItemId = {cap}"));

                // serial numbers
                Assert.Equal("refused: Serial number LG3 of Split AC 1.5 T is not in stock.", await Write(105, Out(ac, 1, "2026-12-05", serials: "[\"LG3\"]")));
                Assert.Equal("refused: Type one serial number for each piece of Split AC 1.5 T.", await Write(105, Out(ac, 2, "2026-12-05", serials: "[\"LG1\"]")));
                Assert.Equal("ok", await Write(105, Out(ac, 1, "2026-12-05", serials: "[\"LG1\"]")));
                Assert.Equal("refused: Serial number LG2 of Split AC 1.5 T is already in stock.", await Write(106,
                    $"[{{\"lineNo\":1,\"locationId\":1,\"godownId\":{main1},\"itemId\":{ac},\"date\":\"2026-12-06\",\"qtyIn\":1,\"rate\":36000,\"serials\":[\"LG2\"]}}]"));
                Assert.Equal("ok", await Write(106,                               // LG1 comes back (a sales return)
                    $"[{{\"lineNo\":1,\"locationId\":1,\"godownId\":{main1},\"itemId\":{ac},\"date\":\"2026-12-06\",\"qtyIn\":1,\"rate\":36000,\"serials\":[\"LG1\"]}}]"));
                Assert.Equal("LG1,LG2", await Scalar(cs, $"SELECT STRING_AGG(SerialNo, ',') WITHIN GROUP (ORDER BY SerialNo) FROM (SELECT ms.SerialNo FROM fin.StockMoveSerial ms WHERE ms.ItemId = {ac} GROUP BY ms.SerialNo HAVING SUM(ms.Direction) > 0) x"));
                Assert.Equal("refused: Serial number LG2 of Split AC 1.5 T is not in Main godown.", await Write(107, Out(ac, 1, "2026-12-07", godown: main2, location: 2, serials: "[\"LG2\"]")));

                // lines that do not belong
                Assert.Equal("refused: Choose a godown of the branch.", await Write(108, Out(cap, 1, "2026-12-08", godown: main2, location: 1)));
                Assert.Equal("refused: AC service visit does not keep stock.", await Write(108, Out(visit, 1, "2026-12-08")));
                Assert.Equal("refused: Item not found.", await Write(108, Out(cap, 1, "2026-12-08", location: 3), company: 8));

                // the script again: the opening moves are written again, the voucher moves stay
                var before = await Scalar(cs, "SELECT COUNT(*) FROM fin.StockMove");
                await Exec(cs, Project("93_Finance_Stock_Engine.sql"));
                Assert.Equal(before, await Scalar(cs, "SELECT COUNT(*) FROM fin.StockMove"));
                Assert.Equal(1m, await Stock(cap));
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
