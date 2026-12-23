using System.Text.RegularExpressions;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Goods Received (ProjectDB 95, MainDB 116): the rules, the scripts, and a journey on LocalDB (EZ_LOCALDB_TESTS=1).</summary>
    public class GoodsReceivedTests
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

        private static readonly DateTime Today = new(2026, 12, 23);
        private static GrvDto Grv(params GrvItemDto[] items) => new() { VoucherDate = Today, PartyLedgerId = 5, GodownId = 3, Items = items.ToList() };
        private static GrvItemDto Line(int item, decimal qty, decimal rate, params string[] serials) => new() { ItemId = item, Qty = qty, Rate = rate, UnitId = 1, Serials = serials.ToList() };

        [Fact]
        public void Prepare_refuses_what_needs_no_database()
        {
            var g = Grv(Line(1, 1, 10)); g.VoucherDate = Today.AddDays(1);
            Assert.Equal("Goods cannot be received on a future date.", GrvRules.Prepare(g, Today));
            g = Grv(Line(1, 1, 10)); g.GodownId = null;
            Assert.Equal("Choose the godown the goods go into.", GrvRules.Prepare(g, Today));
            g = Grv(Line(1, 1, 10)); g.PartyRefDate = Today.AddDays(1);
            Assert.Equal("The challan date is after the date the goods came.", GrvRules.Prepare(g, Today));
            Assert.Equal("Add at least one item.", GrvRules.Prepare(Grv(new GrvItemDto()), Today));
            Assert.Equal("Line 1: type the quantity received.", GrvRules.Prepare(Grv(Line(1, 0, 10)), Today));
            Assert.Equal("Serial number LG1 is typed twice.", GrvRules.Prepare(Grv(Line(1, 2, 10, "LG1", " lg1 ")), Today));
            Assert.Equal("Serial number LG1 is typed twice.", GrvRules.Prepare(Grv(Line(1, 1, 10, "LG1"), Line(2, 1, 10, "LG1")), Today));
        }

        [Fact]
        public void Prepare_drops_empty_lines_trims_and_works_out_the_value()
        {
            var g = Grv(Line(1, 20, 180), new GrvItemDto(), Line(2, 2, 36900, " A1 ", "", "A2"));
            g.Items[0].DiscountPct = 5;
            g.Items[0].SourceItemId = 0;
            Assert.Null(GrvRules.Prepare(g, Today));
            Assert.Equal(2, g.Items.Count);
            Assert.Equal(3420.00m, g.Items[0].Taxable);
            Assert.Null(g.Items[0].SourceItemId);
            Assert.Equal(new[] { "A1", "A2" }, g.Items[1].Serials);
            Assert.Equal(77220.00m, g.Amount);
        }

        [Fact]
        public void Items_json_has_the_names_the_procedure_reads()
        {
            var json = GrvRules.ItemsJson(new[] { new GrvItemDto { ItemId = 3, Qty = 2, UnitId = 1, Rate = 5, SourceItemId = 9, ExpiryDate = new DateTime(2027, 6, 30), Serials = { "S1", "S2" } } });
            foreach (var k in new[] { "sourceItemId", "itemId", "godownId", "qty", "unitId", "factor", "rate", "discountPct", "taxable", "batchNo", "expiryDate", "lineNote", "serials" })
                Assert.Contains($"\"{k}\"", json);
            Assert.Contains("\"2027-06-30\"", json);
            Assert.Contains("[\"S1\",\"S2\"]", json);
            Assert.Contains("WITH (sourceItemId INT, itemId INT, godownId INT, qty DECIMAL(18,4)", Project("95_Finance_Goods_Received.sql"));
            Assert.Equal(new[] { "a", "b" }, GrvRules.Warnings("a\n b \n"));
            Assert.Empty(GrvRules.Warnings(null));
        }

        [Fact]
        public void Scripts_only_add_and_are_safe_to_re_run()
        {
            var sql = Project("95_Finance_Goods_Received.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\bDELETE\s+FROM\s+fin\.Voucher\b", RegexOptions.IgnoreCase), sql);
            Assert.Contains("COL_LENGTH('fin.VoucherItem', 'BatchNo') IS NULL", sql);
            Assert.Contains("EXEC fin.sp_Stock_Write", sql);
            var menu = Main("116_Finance_Goods_Received_Menu.sql");
            Assert.Contains("/finance/vouchers/goods-received", menu);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), menu);
            Assert.Contains(@"Database\ProjectDB\95_Finance_Goods_Received.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.Equal("Partly billed", GrvRules.StateName(GrvRules.StatePartly));
            Assert.Equal("Not billed", GrvRules.StateName(GrvRules.StateNotBilled));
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

        /// <summary>Runs a procedure that answers Success, Message (…): the message, prefixed "ok: " when it worked; a THROW comes back as "refused: ".</summary>
        private static async Task<string> Answer(string cs, string exec)
        {
            try
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand(exec, c) { CommandTimeout = 120 };
                await using var r = await cmd.ExecuteReaderAsync();
                Assert.True(await r.ReadAsync());
                return (r.GetBoolean(0) ? "ok: " : "") + r.GetString(1);
            }
            catch (SqlException ex) when (ex.Number == StockRules.RefusalNumber) { return "refused: " + ex.Message; }
        }

        [Fact]
        public async Task On_a_real_database_goods_come_in_against_an_order_and_go_out_on_cancel()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZGRV_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL,
                            LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), Email NVARCHAR(200) NULL, CompanyId INT NOT NULL, IsActive BIT NULL, UserType NVARCHAR(50) NULL, RoleId INT NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
CREATE TABLE dbo.ProductMaster (ProductMasterId INT IDENTITY PRIMARY KEY, ProductCode VARCHAR(50) NULL, ProductName VARCHAR(200) NULL, Category VARCHAR(100) NULL,
                                SubCategory VARCHAR(100) NULL, MRP DECIMAL(18,2) NULL, IsActive BIT NULL, UpdatedDate DATETIME NULL, CompanyId INT NOT NULL,
                                ProjectId INT NOT NULL DEFAULT 1, LocationId INT NOT NULL DEFAULT 1, HsnSac NVARCHAR(20) NULL, GstPercent DECIMAL(5,2) NULL, SalesRate DECIMAL(18,2) NULL);
CREATE TABLE dbo.SpareParts (SparePartId INT IDENTITY PRIMARY KEY, PartName NVARCHAR(200) NOT NULL, PartNumber NVARCHAR(100) NULL, StockQuantity INT NULL,
                             UnitPrice DECIMAL(10,2) NULL, IsActive BIT NULL, CompanyId INT NULL, ProjectId INT NOT NULL DEFAULT 1, LocationId INT NOT NULL DEFAULT 1,
                             HsnSac NVARCHAR(20) NULL, GstPercent DECIMAL(5,2) NULL, MRP DECIMAL(18,2) NULL, SalesRate DECIMAL(18,2) NULL);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Koratty'), (7, 1, N'Aluva');
INSERT INTO dbo.Roles (RoleId, RoleName, CompanyId, IsActive) VALUES (1, N'Admin', 7, 1), (2, N'Accounts Manager', 7, 1);
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive, RoleId) VALUES (1, N'Leo Joseph', 7, 1, 1), (2, N'Anitha Mathew', 7, 1, 2);");
                foreach (var s in new[] { "62_Finance_Foundation.sql", "63_Finance_Ledgers.sql", "64_Finance_Openings.sql", "65_Finance_Project_Customer.sql",
                                          "67_Finance_Units.sql", "68_Finance_Godowns.sql", "69_Finance_Salesman.sql", "70_Finance_Audit_Trail.sql", "71_Finance_Custom_Fields.sql",
                                          "72_Finance_Vouchers.sql", "73_Finance_Contra.sql", "74_Finance_Receipt.sql", "75_Finance_Payment.sql", "86_Finance_Items.sql",
                                          "88_Finance_Stock_Openings.sql", "93_Finance_Stock_Engine.sql", "94_Finance_Purchase_Order.sql" })
                    await Exec(cs, Project(s));
                await Exec(cs, Project("95_Finance_Goods_Received.sql"));
                await Exec(cs, Project("95_Finance_Goods_Received.sql"));   // twice: safe to re-run
                await Exec(cs, @"EXEC fin.sp_EnsureDefaults @CompanyId = 7, @UserId = 1; EXEC fin.sp_EnsureLedgerDefaults @CompanyId = 7, @UserId = 1;
                                 EXEC fin.sp_EnsureGodownDefaults @CompanyId = 7, @UserId = 1;
                                 EXEC fin.sp_BooksStart_Save @CompanyId = 7, @StartDate = '2026-04-01', @UserId = 1;");
                int Id(object? o) => Convert.ToInt32(o);
                var creditors = Id(await Scalar(cs, "SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = 7 AND Name = N'Sundry Creditors'"));
                await Exec(cs, $"INSERT INTO fin.Ledger (CompanyId, GroupId, Name) VALUES (7, {creditors}, N'Kerala Electricals Supply'), (7, {creditors}, N'Anand Hardware Stores');");
                var supplier = Id(await Scalar(cs, "SELECT LedgerId FROM fin.Ledger WHERE Name = N'Kerala Electricals Supply'"));
                var other = Id(await Scalar(cs, "SELECT LedgerId FROM fin.Ledger WHERE Name = N'Anand Hardware Stores'"));
                await Exec(cs, @"DECLARE @nos INT = (SELECT TOP 1 UnitId FROM fin.Unit WHERE CompanyId = 7 AND Symbol = 'NOS');
INSERT INTO fin.Item (CompanyId, Kind, Name, Code, BaseUnitId) VALUES (7, 1, N'Compressor relay', 'CR-220', @nos);
INSERT INTO fin.Item (CompanyId, Kind, Name, Code, BaseUnitId, TrackSerial) VALUES (7, 1, N'Split AC 1.5 T', 'SAC-15', @nos, 1);
INSERT INTO fin.Item (CompanyId, Kind, Name, Code, BaseUnitId, TrackBatch) VALUES (7, 1, N'Copper pipe', 'CP-14', @nos, 1);");
                var relay = Id(await Scalar(cs, "SELECT ItemId FROM fin.Item WHERE Code = 'CR-220'"));
                var ac = Id(await Scalar(cs, "SELECT ItemId FROM fin.Item WHERE Code = 'SAC-15'"));
                var pipe = Id(await Scalar(cs, "SELECT ItemId FROM fin.Item WHERE Code = 'CP-14'"));
                var nos = Id(await Scalar(cs, "SELECT TOP 1 UnitId FROM fin.Unit WHERE CompanyId = 7 AND Symbol = 'NOS'"));
                var poSeries = Id(await Scalar(cs, "SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 10 AND IsDefault = 1"));
                var series = Id(await Scalar(cs, "SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 12 AND IsDefault = 1"));
                var godown = Id(await Scalar(cs, "SELECT TOP 1 GodownId FROM fin.Godown WHERE CompanyId = 7 AND LocationId = 1 ORDER BY GodownId"));

                // the order: 20 relays, 4 ACs
                string PoItem(int item, decimal qty, decimal rate) =>
                    $"{{\"voucherItemId\":0,\"itemId\":{item},\"qty\":{qty},\"unitId\":{nos},\"factor\":1,\"rate\":{rate},\"discountPct\":0,\"taxable\":{qty * rate},\"amount\":{qty * rate}}}";
                Assert.Equal("ok: PO/0001 saved.", await Answer(cs, $"EXEC fin.sp_Order_Save @CompanyId = 7, @LocationId = 1, @SeriesId = {poSeries}, @VoucherDate = '2026-12-15', " +
                    $"@PeriodKey = '2026-27', @Template = N'PO/{{N}}', @PartyLedgerId = {supplier}, @DueDate = '2026-12-30', @Items = N'[{PoItem(relay, 20, 171)},{PoItem(ac, 4, 36900)}]', @UserId = 1"));
                var po = Id(await Scalar(cs, "SELECT VoucherId FROM fin.Voucher WHERE VoucherNo = 'PO/0001'"));
                var poRelay = Id(await Scalar(cs, $"SELECT VoucherItemId FROM fin.VoucherItem WHERE VoucherId = {po} AND ItemId = {relay}"));
                var poAc = Id(await Scalar(cs, $"SELECT VoucherItemId FROM fin.VoucherItem WHERE VoucherId = {po} AND ItemId = {ac}"));

                string Item(int item, decimal qty, decimal rate, int source = 0, string serials = "", string batch = "") =>
                    $"{{\"sourceItemId\":{source},\"itemId\":{item},\"qty\":{qty},\"unitId\":{nos},\"factor\":1,\"rate\":{rate},\"discountPct\":0,\"taxable\":{qty * rate}," +
                    $"\"batchNo\":{(batch == "" ? "null" : "\"" + batch + "\"")},\"serials\":[{serials}]}}";
                Task<string> Save(string items, int id = 0, int party = 0, string date = "2026-12-20", string challan = "KES/DC/7781")
                    => Answer(cs, $"DECLARE @v BIGINT = (SELECT CONVERT(BIGINT, RowVer) FROM fin.Voucher WHERE VoucherId = {id}); " +
                                  $"EXEC fin.sp_Grv_Save @CompanyId = 7, @LocationId = 1, @VoucherId = {id}, @Version = @v, @SeriesId = {series}, @VoucherDate = '{date}', " +
                                  $"@PeriodKey = '2026-27', @Template = N'GRV/{{N}}', @PartyLedgerId = {(party == 0 ? supplier : party)}, @PartyRefNo = N'{challan}', " +
                                  $"@GodownId = {godown}, @Items = N'[{items}]', @UserId = 1");
                Task<decimal> Stock(int item) => Scalar(cs, $"SELECT ISNULL(SUM(QtyIn - QtyOut), 0) FROM fin.StockMove WHERE CompanyId = 7 AND ItemId = {item}").ContinueWith(t => Convert.ToDecimal(t.Result));
                Task<byte> PoState() => Scalar(cs, $"SELECT fin.fn_OrderState({po})").ContinueWith(t => Convert.ToByte(t.Result));

                // refusals before anything is saved
                Assert.StartsWith("Received 6 of Split AC 1.5 T is more than pending on PO/0001 (4).", await Save(Item(ac, 6, 36900, poAc, "\"A1\",\"A2\",\"A3\",\"A4\",\"A5\",\"A6\"")));
                Assert.Equal("Line 1: PO/0001 is of another supplier.", await Save(Item(relay, 1, 171, poRelay), party: other));
                Assert.StartsWith("Goods cannot be received before the order date of PO/0001", await Save(Item(relay, 1, 171, poRelay), date: "2026-12-10"));
                Assert.Equal("refused: Type one serial number for each piece of Split AC 1.5 T.", await Save(Item(ac, 2, 36900, poAc, "\"A1\"")));
                Assert.Equal("refused: Type the batch number of Copper pipe.", await Save(Item(pipe, 15, 95)));
                Assert.Equal(0m, await Stock(ac));

                // the GRV: 20 relays and 2 ACs from the order, 15 m pipe without
                Assert.Equal("ok: GRV/0001 saved: the stock is in.",
                    await Save(Item(relay, 20, 171, poRelay) + "," + Item(ac, 2, 36900, poAc, "\"LG24A0091\",\"LG24A0092\"") + "," + Item(pipe, 15, 95, batch: "CP-2612")));
                var grv = Id(await Scalar(cs, "SELECT VoucherId FROM fin.Voucher WHERE VoucherNo = 'GRV/0001'"));
                Assert.Equal(20m, await Stock(relay));
                Assert.Equal(2m, await Stock(ac));
                Assert.Equal(15m, await Stock(pipe));
                Assert.Equal(OrderRules.StatePartly, await PoState());
                Assert.Equal(78645.00m, Convert.ToDecimal(await Scalar(cs, $"SELECT Amount FROM fin.Voucher WHERE VoucherId = {grv}")));
                Assert.Equal(0, Id(await Scalar(cs, $"SELECT COUNT(*) FROM fin.Posting WHERE VoucherId = {grv}")));   // nothing in the accounts
                Assert.Equal(GrvRules.StateNotBilled, Convert.ToByte(await Scalar(cs, $"SELECT fin.fn_GrvState({grv})")));

                // the same serial again, on a second GRV: refused, nothing saved
                Assert.Equal("refused: Serial number LG24A0091 of Split AC 1.5 T is already in stock.", await Save(Item(ac, 1, 36900, poAc, "\"LG24A0091\""), challan: "KES/DC/7790"));
                Assert.Equal(1, Id(await Scalar(cs, "SELECT COUNT(*) FROM fin.Voucher WHERE VoucherTypeId = 12")));

                // the rest of the order: 2 ACs; the same challan only warns
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand($"EXEC fin.sp_Grv_Save @CompanyId = 7, @LocationId = 1, @SeriesId = {series}, @VoucherDate = '2026-12-21', @PeriodKey = '2026-27', " +
                        $"@Template = N'GRV/{{N}}', @PartyLedgerId = {supplier}, @PartyRefNo = N'KES/DC/7781', @GodownId = {godown}, " +
                        $"@Items = N'[{Item(ac, 2, 36900, poAc, "\"LG24A0093\",\"LG24A0094\"")}]', @UserId = 1", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    Assert.True(await r.ReadAsync());
                    Assert.True(r.GetBoolean(0));
                    Assert.Equal("Challan KES/DC/7781 of this supplier is already on GRV/0001 (20-12-2026).", r.GetString(r.GetOrdinal("Warnings")));
                }
                Assert.Equal(OrderRules.StateReceived, await PoState());
                var grv2 = Id(await Scalar(cs, "SELECT VoucherId FROM fin.Voucher WHERE VoucherNo = 'GRV/0002'"));

                // a change rewrites the stock: 18 relays instead of 20
                Assert.Equal("ok: GRV/0001 changed.",
                    await Save(Item(relay, 18, 171, poRelay) + "," + Item(ac, 2, 36900, poAc, "\"LG24A0091\",\"LG24A0092\"") + "," + Item(pipe, 15, 95, batch: "CP-2612"), grv));
                Assert.Equal(18m, await Stock(relay));
                Assert.Equal(OrderRules.StatePartly, await PoState());

                // the lines and their serial numbers
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand($"EXEC fin.sp_Grv_Get @CompanyId = 7, @VoucherId = {grv}", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    Assert.True(await r.ReadAsync());
                    await r.NextResultAsync();
                    var pending = new List<decimal?>();
                    while (await r.ReadAsync()) pending.Add(r.IsDBNull(r.GetOrdinal("Pending")) ? null : r.GetDecimal(r.GetOrdinal("Pending")));
                    Assert.Equal(new decimal?[] { 20m, 2m, null }, pending.ToArray());
                    await r.NextResultAsync();
                    var serials = new List<string>();
                    while (await r.ReadAsync()) serials.Add(r.GetString(1));
                    Assert.Equal(new[] { "LG24A0091", "LG24A0092" }, serials);
                }

                // a bill line picked from the GRV: billed; the GRV can no longer change or be cancelled
                await Exec(cs, $@"INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Amount)
SELECT 7, 1, 2, SeriesId, N'PB/0007', 7, '2026-27', '2026-12-22', 0 FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 2 AND IsDefault = 1;
INSERT INTO fin.VoucherItem (VoucherId, CompanyId, LineNum, ItemId, Qty, UnitId, Factor, Rate, Taxable, Amount, SourceItemId)
SELECT SCOPE_IDENTITY(), 7, 1, {ac}, 2, {nos}, 1, 36900, 0, 0, VoucherItemId FROM fin.VoucherItem WHERE VoucherId = {grv2};");
                Assert.Equal(GrvRules.StateBilled, Convert.ToByte(await Scalar(cs, $"SELECT fin.fn_GrvState({grv2})")));
                Assert.Equal("GRV/0002 is billed (PB/0007). Change or cancel the bill first.",
                    await Answer(cs, $"EXEC fin.sp_Grv_Cancel @CompanyId = 7, @LocationId = 1, @VoucherId = {grv2}, @Version = {await Scalar(cs, $"SELECT CONVERT(BIGINT, RowVer) FROM fin.Voucher WHERE VoucherId = {grv2}")}, @Reason = N'x', @UserId = 1"));

                // 10 relays went out later and the tenant blocks negative stock: cancelling GRV/0001 is refused
                await Exec(cs, $@"INSERT INTO fin.Setting (CompanyId, LocationId, SettingKey, SettingValue, ModifiedBy) SELECT 7, 0, 'Stock.Negative', N'Block', 1
WHERE NOT EXISTS (SELECT 1 FROM fin.Setting WHERE CompanyId = 7 AND LocationId = 0 AND SettingKey = 'Stock.Negative');
UPDATE fin.Setting SET SettingValue = N'Block' WHERE CompanyId = 7 AND LocationId = 0 AND SettingKey = 'Stock.Negative';
EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = 1, @SourceId = 99999,
     @Moves = N'[{{""lineNo"":1,""locationId"":1,""godownId"":{godown},""itemId"":{relay},""date"":""2026-12-22"",""qtyIn"":0,""qtyOut"":10}}]';");
                string Cancel(int id, string reason) => $"DECLARE @v BIGINT = (SELECT CONVERT(BIGINT, RowVer) FROM fin.Voucher WHERE VoucherId = {id}); " +
                    $"EXEC fin.sp_Grv_Cancel @CompanyId = 7, @LocationId = 1, @VoucherId = {id}, @Version = @v, @Reason = N'{reason}', @UserId = 1";
                Assert.StartsWith("refused: ", await Answer(cs, Cancel(grv, "Wrong supplier")));
                Assert.Equal(18m, await Stock(relay) + 10m);

                // without that sale it goes: the stock is out again and the order waits once more
                await Exec(cs, "DELETE FROM fin.StockMove WHERE SourceId = 99999;");
                Assert.Equal("Type why the GRV is cancelled.", await Answer(cs, Cancel(grv, " ")));
                Assert.Equal("ok: GRV/0001 cancelled: its stock is out again.", await Answer(cs, Cancel(grv, "Wrong supplier")));
                Assert.Equal(0m, await Stock(relay));
                Assert.Equal(0m, await Stock(pipe));
                Assert.Equal(2m, await Stock(ac));   // GRV/0002 stays
                Assert.Equal(GrvRules.StateCancelled, Convert.ToByte(await Scalar(cs, $"SELECT fin.fn_GrvState({grv})")));
                Assert.Equal(OrderRules.StatePartly, await PoState());
                Assert.Equal("A cancelled GRV cannot be changed.", await Save(Item(relay, 1, 171, poRelay), grv));

                // the list
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand("EXEC fin.sp_Grv_List @CompanyId = 7, @LocationId = 1, @Chip = 2, @ShowCancelled = 1, @Search = N'LG24A0093'", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    Assert.True(await r.ReadAsync());
                    Assert.Equal(1, r.GetInt32(r.GetOrdinal("BilledCount")));
                    Assert.Equal(1, r.GetInt32(r.GetOrdinal("AllCount")));
                    await r.NextResultAsync();
                    Assert.True(await r.ReadAsync());
                    Assert.Equal("GRV/0002", r.GetString(r.GetOrdinal("VoucherNo")));
                    Assert.Equal("PO/0001", r.GetString(r.GetOrdinal("Orders")));
                }
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
