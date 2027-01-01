using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Physical Stock (page 39): counting a godown and correcting the stock to the count (ProjectDB 104, MainDB 126).</summary>
    public class StockCountTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        internal static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        internal static string Project(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);

        // ── what the correction costs ─────

        internal static StockCostMove Move(long id, int day, decimal qin, decimal qout, decimal? value = null, int type = 2)
            => new() { StockMoveId = id, SourceId = (int)id, MoveDate = new DateTime(2026, 12, day), QtyIn = qin, QtyOut = qout, Value = value, IsCosted = value != null, VoucherTypeId = type };

        [Fact]
        public void A_shortage_goes_out_at_cost_and_an_extra_comes_in_at_the_cost_of_what_is_there()
        {
            var bought = new[] { Move(1, 1, 10, 0, 1000), Move(2, 2, 10, 0, 1400) };
            Assert.Equal(360m, StockCosting.Values(StockCosting.Average, bought.Append(Move(3, 5, 0, 3, type: 14)))[3]);
            Assert.Equal(300m, StockCosting.Values(StockCosting.Fifo, bought.Append(Move(3, 5, 0, 3, type: 14)))[3]);
            foreach (var costing in new[] { StockCosting.Average, StockCosting.Fifo })
                Assert.Equal(240m, StockCosting.Values(costing, bought.Append(Move(3, 5, 2, 0, 1, 14)))[3]);              // 2,400 for 20; not the 1 written
        }

        [Fact]
        public void An_extra_on_an_empty_shelf_takes_the_last_known_cost_and_without_one_what_was_written()
        {
            Assert.Equal(200m, StockCosting.Values(1, new[] { Move(1, 1, 5, 0, 500), Move(2, 2, 0, 5, type: 1), Move(3, 3, 2, 0, 1, 14) })[3]);
            Assert.Equal(70m, StockCosting.Values(1, new[] { Move(3, 3, 2, 0, 70, 14) })[3]);
            // counted 3 where the books say −2: the 5 found cover the 2 sold too early
            var v = StockCosting.Values(1, new[] { Move(1, 1, 1, 0, 50), Move(2, 2, 0, 3, type: 1), Move(3, 3, 5, 0, 1, 14), Move(4, 4, 0, 3, type: 1) });
            Assert.Equal((150m, 250m, 150m), (v[2], v[3], v[4]));
        }

        [Fact]
        public void The_count_is_the_last_thing_of_its_day_whatever_was_saved_after_it()
        {
            // counted first (id 1), then a purchase of the same day is saved (id 9)
            var v = StockCosting.Values(1, new[] { Move(1, 5, 0, 1, type: 14), Move(2, 1, 1, 0, 100), Move(9, 5, 1, 0, 300) });
            Assert.Equal(200m, v[1]);
            Assert.Equal(5, StockCosting.DayRank(Move(1, 5, 1, 0, type: 14)));
            Assert.Equal(new[] { 0, 1, 1, 2, 2, 3, 4 }, new[] { Move(1, 5, 1, 0), Move(1, 5, 1, 0, type: 13), Move(1, 5, 0, 1, type: 13), Move(1, 5, 1, 0, type: 20), Move(1, 5, 0, 1, type: 20), Move(1, 5, 0, 1, type: 1), Move(1, 5, 1, 0, type: 7) }.Select(StockCosting.DayRank));
            Assert.Contains("WHEN v.VoucherTypeId = 14 THEN 5 WHEN v.VoucherTypeId = 13 THEN 1 WHEN v.VoucherTypeId = 20 THEN 2 WHEN m.QtyOut > 0 THEN 3 WHEN v.VoucherTypeId = 7 THEN 4 ELSE 0 END AS DayRank", Project("106_Finance_Stock_Journal.sql"));
        }

        // ── the rules ─────

        private static readonly DateTime Today = new(2026, 12, 27);
        private static StockCountDto Count(string? on = "2026-12-27", params StockCountLineDto[] lines)
            => new() { AsOn = on == null ? null : DateTime.Parse(on), GodownId = 3, Lines = lines.ToList() };
        private static StockCountLineDto L(int item, decimal? counted, decimal book = 5, string? batch = null, int? reason = null) => new() { ItemId = item, ItemName = "Relay", BookQty = book, CountedQty = counted, BatchNo = batch, Reason = reason };

        [Fact]
        public void A_count_needs_a_date_a_godown_and_lines_and_is_adjusted_from_its_day_on()
        {
            Assert.Null(StockCountRules.Prepare(Count(lines: L(5, null)), false, Today));
            Assert.Contains("at least one", StockCountRules.Prepare(Count(lines: L(5, null)), true, Today));
            Assert.Null(StockCountRules.Prepare(Count(lines: L(5, 0)), true, Today));                                    // 0 is a count
            Assert.Null(StockCountRules.Prepare(Count("2026-12-31", L(5, 1)), false, Today));                            // prepared ahead
            Assert.Contains("from that day on", StockCountRules.Prepare(Count("2026-12-31", L(5, 1)), true, Today));
            Assert.Contains("after this financial year", StockCountRules.Prepare(Count("2027-04-01", L(5, 1)), false, Today));
            Assert.Contains("date", StockCountRules.Prepare(Count(null, L(5, 1)), false, Today));
            Assert.Contains("nothing to count", StockCountRules.Prepare(Count(), false, Today));
            Assert.Contains("0 or more", StockCountRules.Prepare(Count(lines: L(5, -1)), false, Today));
            Assert.Contains("reason", StockCountRules.Prepare(Count(lines: L(5, 1, reason: 9)), false, Today));
            var g = Count(lines: L(5, 1));
            g.GodownId = 0;
            Assert.Contains("godown", StockCountRules.Prepare(g, false, Today));
            var twice = L(4, 2);
            twice.Serials = new() { new() { SerialNo = " LG-1 ", Found = true }, new() { SerialNo = "lg-1", Found = true } };
            Assert.Contains("ticked twice", StockCountRules.Prepare(Count(lines: twice), false, Today));
        }

        [Fact]
        public void The_lines_say_what_was_seen_and_costs_can_be_left_out()
        {
            var l = L(4, 1);
            l.Serials = new() { new() { SerialNo = "A", Found = true, InBook = true }, new() { SerialNo = "B", InBook = true } };
            var json = StockCountRules.LinesJson(new[] { l });
            Assert.Contains("\"found\":[\"A\"],\"missing\":[\"B\"]", json);
            Assert.Contains("\"book\":5,\"counted\":1", json);
            Assert.Contains("\"counted\":null", StockCountRules.LinesJson(new[] { L(4, null) }));
            l.UnitCost = 5; l.InValue = 6; l.OutValue = 7;
            StockCountRules.HideValues(new[] { l });
            Assert.Null(l.UnitCost ?? l.InValue ?? l.OutValue);
        }

        // ── scripts and rights ─────

        [Fact]
        public void The_scripts_only_add_post_nothing_and_every_action_needs_its_right()
        {
            var sql = Project("104_Finance_Physical_Stock.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)|\bTRUNCATE\b|\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE)\s+fin\.(Posting|LedgerMonthBalance|VoucherLedgerEntry|StockMove|StockMonthBalance)\b", RegexOptions.IgnoreCase), sql);
            Assert.Contains($"(N'{FinanceStockCountController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "126_Finance_Physical_Stock_Menu.sql"));
            Assert.Contains(@"Database\ProjectDB\104_Finance_Physical_Stock.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var rights = typeof(FinanceStockCountController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                .ToDictionary(m => m.Name, m => m.GetCustomAttribute<MenuRightAttribute>());
            Assert.All(rights.Values, r => Assert.Equal(FinanceStockCountController.Menu, r?.MenuPath));
            Assert.Equal((MenuRightKind.Save, MenuRightKind.Edit, MenuRightKind.Delete), (rights["Save"]!.Right, rights["Adjust"]!.Right, rights["Cancel"]!.Right));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        internal static async Task Exec(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            foreach (var batch in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline).Where(b => b.Trim().Length > 0))
            {
                await using var cmd = new SqlCommand(batch, c) { CommandTimeout = 100 };
                await cmd.ExecuteNonQueryAsync();
            }
        }
        internal static async Task<object?> One(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new SqlCommand(sql, c);
            var v = await cmd.ExecuteScalarAsync();
            return v == DBNull.Value ? null : v;
        }

        /// <summary>Finance is switched on; nothing else of these services is used here.</summary>
        public class On : DispatchProxy
        {
            protected override object? Invoke(MethodInfo? m, object?[]? args) => m!.Name == "GetSettings"
                ? Task.FromResult(ApiResponse<FinanceSettingsDto>.Ok(new FinanceSettingsDto { Values = new() { ["Finance.Enabled"] = "1" } }))
                : throw new NotSupportedException(m.Name);
        }

        internal const string Schema = @"
CREATE SCHEMA fin;
GO
CREATE TABLE dbo.Locations (LocationId INT PRIMARY KEY, CompanyId INT, LocationName NVARCHAR(100), LocationCode NVARCHAR(10));
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(100));
CREATE TABLE fin.Setting (CompanyId INT, LocationId INT, SettingKey VARCHAR(60), SettingValue NVARCHAR(200));
CREATE TABLE fin.Unit (UnitId INT PRIMARY KEY, Symbol NVARCHAR(10), Decimals TINYINT);
CREATE TABLE fin.ItemGroup (ItemGroupId INT PRIMARY KEY, CompanyId INT, ParentId INT, Name NVARCHAR(100));
CREATE TABLE fin.Item (ItemId INT PRIMARY KEY, CompanyId INT, Kind TINYINT, Name NVARCHAR(200), Code NVARCHAR(50), Barcode NVARCHAR(40), ItemGroupId INT, BaseUnitId INT, MaintainStock BIT, Costing TINYINT, TrackBatch BIT, TrackExpiry BIT, TrackSerial BIT, NegativeStock TINYINT, PurchaseRate DECIMAL(18,2), IsActive BIT);
CREATE TABLE fin.Godown (GodownId INT PRIMARY KEY, CompanyId INT, LocationId INT, Name NVARCHAR(100), IsActive BIT);
CREATE TABLE fin.Ledger (LedgerId INT PRIMARY KEY, CompanyId INT, Name NVARCHAR(200));
CREATE TABLE fin.VoucherSeries (SeriesId INT PRIMARY KEY, CompanyId INT, VoucherTypeId SMALLINT, LocationId INT, Name NVARCHAR(50), PrefixText NVARCHAR(10), SuffixText NVARCHAR(10), Separator NVARCHAR(3), IncludeBranch BIT, FyFormat TINYINT, IncludeMonth BIT, PartOrder VARCHAR(20), Digits TINYINT, StartNo INT, RestartOn TINYINT, Method TINYINT, IsDefault BIT, IsActive BIT);
CREATE TABLE fin.SeriesCounter (SeriesId INT, PeriodKey VARCHAR(7), LastNo INT, PRIMARY KEY (SeriesId, PeriodKey));
CREATE TABLE fin.Voucher (VoucherId INT IDENTITY(1000,1) PRIMARY KEY, CompanyId INT, LocationId INT, VoucherTypeId SMALLINT, SeriesId INT, VoucherNo NVARCHAR(30), SeqNo INT, PeriodKey VARCHAR(7), VoucherDate DATE, Narration NVARCHAR(500), Amount DECIMAL(18,2), Status TINYINT DEFAULT 1, CancelReason NVARCHAR(200), CancelledBy INT, CancelledAt DATETIME2(0), Version INT DEFAULT 1, CreatedBy INT, CreatedAt DATETIME2(0), ModifiedBy INT, ModifiedAt DATETIME2(0), GodownId INT, PartyLedgerId INT, DcStockOut BIT);
CREATE TABLE fin.VoucherItem (VoucherItemId INT PRIMARY KEY, CompanyId INT, VoucherId INT, LineNum INT, SourceItemId INT, Qty DECIMAL(18,4), FreeQty DECIMAL(18,4), Factor DECIMAL(18,4), Taxable DECIMAL(18,2), StockValue DECIMAL(18,2));
CREATE TABLE fin.VoucherAudit (CompanyId INT, VoucherId INT, Version INT, Action CHAR(1), Snapshot NVARCHAR(MAX), ChangedBy INT, ChangedAt DATETIME2(0), Ip VARCHAR(45));
CREATE TABLE fin.ClosingStock (X INT);
GO
CREATE PROCEDURE fin.sp_SalesReturn_Save AS RETURN;
GO
CREATE PROCEDURE fin.sp_Grv_Revalue AS RETURN;
GO
CREATE FUNCTION fin.fn_BooksLockedUpTo (@CompanyId INT) RETURNS DATE AS BEGIN RETURN (SELECT TRY_CONVERT(DATE, SettingValue, 23) FROM fin.Setting WHERE CompanyId = @CompanyId AND SettingKey = 'Books.LockedUpTo'); END
GO
CREATE PROCEDURE fin.sp_Voucher_NewInfo @CompanyId INT, @LocationId INT, @VoucherTypeId SMALLINT, @UserId INT AS
SELECT s.*, l.LocationCode AS BranchCode, CAST(0 AS BIT) AS IsUserDefault FROM fin.VoucherSeries s JOIN dbo.Locations l ON l.LocationId = s.LocationId
WHERE s.CompanyId = @CompanyId AND s.VoucherTypeId = @VoucherTypeId AND s.LocationId = @LocationId;
GO
INSERT INTO dbo.Locations VALUES (1, 7, N'Koratty', N'KRT'), (2, 7, N'Chalakudy', N'CKD'), (9, 8, N'Other tenant', N'X');
INSERT INTO dbo.Users VALUES (5, N'Nisha Varghese');
INSERT INTO fin.Setting VALUES (7, 0, 'Books.StartDate', N'2026-04-01');
INSERT INTO fin.Unit VALUES (1, N'NOS', 0);
INSERT INTO fin.ItemGroup VALUES (1, 7, NULL, N'Spares'), (2, 7, 1, N'Relays');
INSERT INTO fin.Item VALUES
 (5, 7, 1, N'Compressor relay', N'CR-220', NULL, 2, 1, 1, NULL, 0, 0, 0, 1, NULL, 1), (9, 7, 1, N'Samsung S26', NULL, NULL, NULL, 1, 1, NULL, 1, 1, 0, 1, NULL, 1),
 (4, 7, 1, N'Split AC', N'SAC-15', NULL, NULL, 1, 1, NULL, 0, 0, 1, 1, NULL, 1), (6, 7, 1, N'Never moved', NULL, NULL, 1, 1, 1, NULL, 0, 0, 0, 1, 25, 1),
 (10, 7, 2, N'Service', NULL, NULL, NULL, 1, 0, NULL, 0, 0, 0, NULL, NULL, 1), (8, 8, 1, N'Other tenant', NULL, NULL, NULL, 1, 1, NULL, 0, 0, 0, 1, NULL, 1);
INSERT INTO fin.Godown VALUES (3, 7, 1, N'Back store', 1), (1, 7, 1, N'Main godown', 1), (2, 7, 2, N'Chalakudy store', 1), (9, 8, 9, N'Other', 1);
INSERT INTO fin.VoucherSeries VALUES (14, 7, 14, 1, N'Main', N'PS', NULL, N'/', 0, 0, 0, 'P,B,Y,M,N,S', 4, 1, 1, 1, 1, 1);
SET IDENTITY_INSERT fin.Voucher ON;
INSERT INTO fin.Voucher (VoucherId, CompanyId, LocationId, VoucherTypeId, VoucherNo, Status) VALUES (101, 7, 1, 12, N'GRN/0001', 1), (102, 7, 1, 1, N'INV/0001', 1);
SET IDENTITY_INSERT fin.Voucher OFF;";

        [Fact]
        public async Task On_a_real_database_a_count_is_saved_adjusted_changed_and_cancelled()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZPS_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, Schema);
                var engine = Project("93_Finance_Stock_Engine.sql");
                await Exec(cs, engine[engine.IndexOf("IF OBJECT_ID('fin.StockMove') IS NULL", StringComparison.Ordinal)..engine.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Stock_SyncOpenings", StringComparison.Ordinal)]
                    .Split("/* ----").Where((_, i) => i < 2).Aggregate((a, b) => a + "/* ----" + b));
                await Exec(cs, Project("102_Finance_Stock_Summary.sql"));
                await Exec(cs, Project("104_Finance_Physical_Stock.sql"));
                await Exec(cs, Project("104_Finance_Physical_Stock.sql"));                         // safe to re-run

                Task Write(int kind, int source, string lines) => Exec(cs, $"EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = {kind}, @SourceId = {source}, @Moves = N'{lines}'");
                static string M(int no, int item, string date, int qin, int qout, decimal rate, string extra = "", int godown = 3)
                    => $"{{\"lineNo\":{no},\"locationId\":1,\"godownId\":{godown},\"itemId\":{item},\"date\":\"{date}\",\"qtyIn\":{qin},\"qtyOut\":{qout},\"rate\":{rate}{extra}}}";
                await Write(0, 1, $"[{M(1, 5, "2026-04-01", 10, 0, 100)},{M(2, 9, "2026-04-01", 2, 0, 500, ",\"batchNo\":\"B1\",\"expiryDate\":\"2027-12-31\"")},{M(3, 4, "2026-04-01", 3, 0, 1000, ",\"serials\":[\"A1\",\"A2\",\"A3\"]")},{M(4, 5, "2026-04-01", 4, 0, 100, "", 1)}]");

                FinanceStockCountService Svc()
                {
                    var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                    return new(h, DispatchProxy.Create<IFinanceVoucherService, On>(), DispatchProxy.Create<IFinanceService, On>(), new FinanceStockCostingService(h));
                }
                async Task<List<StockCountLineDto>> Sheet(int godown = 3, int? id = null, bool all = false, int? group = null, string on = "2026-11-30", int location = 1)
                    => (await Svc().Sheet(7, location, new() { AsOn = DateTime.Parse(on), GodownId = godown, Id = id, AllItems = all, ItemGroupId = group }, true)).Data!.Lines;
                async Task<StockCountDto> Get(int id) => (await Svc().Get(7, 1, id, null, true)).Data!;
                Task<ApiResponse<StockCountSavedDto>> Save(StockCountDto c, bool adjust = false) => Svc().Save(7, 1, 5, null, c, adjust);
                async Task<decimal> Stock(int item) => Convert.ToDecimal(await One(cs, $"SELECT ISNULL(SUM(QtyIn - QtyOut), 0) FROM fin.StockMove WHERE CompanyId = 7 AND GodownId = 3 AND ItemId = {item}"));

                // what there is to count
                var lines = await Sheet();
                Assert.Equal(new[] { "Compressor relay", "Samsung S26", "Split AC" }, lines.Select(l => l.ItemName));
                Assert.Equal(new[] { (10m, 100m), (2m, 500m), (3m, 1000m) }, lines.Select(l => (l.BookQty, l.UnitCost!.Value)));
                Assert.Equal(new[] { "A1", "A2", "A3" }, lines[2].Serials.Select(s => s.SerialNo));
                Assert.Equal("Compressor relay", Assert.Single(await Sheet(group: 1)).ItemName);                       // with its sub-groups
                Assert.Contains(await Sheet(all: true), l => l.ItemName == "Never moved" && l.BookQty == 0 && l.UnitCost == 25);
                Assert.Empty(await Sheet(godown: 9));                                                                  // another tenant's godown
                Assert.Empty(await Sheet(location: 2));                                                                // another branch
                Assert.Null((await Svc().Sheet(7, 1, new() { AsOn = Today, GodownId = 3 }, false)).Data!.Lines[0].UnitCost);

                // counted and saved: the stock does not move and there is no number
                lines[0].CountedQty = 8; lines[0].Reason = 2;
                lines[2].Serials.Single(s => s.SerialNo == "A1").Found = true;
                lines[2].Serials.Single(s => s.SerialNo == "A3").Found = true;
                lines[2].Serials.Add(new() { SerialNo = "Z9", Found = true });
                lines[2].CountedQty = 3;
                var doc = new StockCountDto { AsOn = new DateTime(2026, 11, 30), GodownId = 3, CountedBy = "Store team", Lines = lines };
                Assert.Contains("Save the count first", (await Save(doc, true)).Message);
                var saved = await Save(doc);
                Assert.True(saved.Success, saved.Message);
                Assert.Contains("2 of 3 counted", saved.Message);
                Assert.Equal(10m, await Stock(5));
                Assert.Equal(2, await One(cs, "SELECT COUNT(*) FROM fin.Voucher"));
                var id = saved.Data!.StockCountId;
                Assert.False((await Svc().Get(7, 2, id, null, true)).Success);                                         // not the other branch's

                // read again: the ticks and the count are there; a stale copy is refused
                var c = await Get(id);
                c.Lines = await Sheet(id: id);
                Assert.Equal(new decimal?[] { 8, null, 3 }, c.Lines.Select(l => l.CountedQty));
                Assert.Equal(new[] { ("A1", true, true), ("A2", true, false), ("A3", true, true), ("Z9", false, true) }, c.Lines[2].Serials.Select(s => (s.SerialNo!, s.InBook, s.Found)));
                var old = c.Version;
                Assert.True((await Save(c)).Success);
                Assert.Contains("Reload to see the latest", (await Save(c)).Message);
                c.Version = (await Get(id)).Version;
                Assert.NotEqual(old, c.Version);

                // the books moved while it was on screen: adjusting is refused and says so
                await Write(1, 102, $"[{M(1, 5, "2026-11-20", 0, 1, 0)}]");
                var moved = await Save(c, true);
                Assert.False(moved.Success);
                Assert.True(moved.Data!.BookChanged);
                Assert.Contains("changed from 10 to 9", moved.Message);
                Assert.Equal(9m, await Stock(5));

                c.Lines = await Sheet(id: id);
                Assert.Equal((9m, 8m), (c.Lines[0].BookQty, c.Lines[0].CountedQty!.Value));
                var done = await Save(c, true);
                Assert.True(done.Success, done.Message);
                Assert.Equal("PS/0001", done.Data!.VoucherNo);
                Assert.Contains("2 lines", done.Message);
                Assert.Equal((8m, 2m, 3m), (await Stock(5), await Stock(9), await Stock(4)));                          // the batch was not counted: untouched
                c = await Get(id);
                Assert.Equal((2, 0), (c.Status, c.ChangedItems));
                Assert.Equal((100m, 1000m, 1000m), (c.Lines[0].OutValue!.Value, c.Lines[2].OutValue!.Value, c.Lines[2].InValue!.Value));
                Assert.Equal(new[] { 1000m, 1100m }, (await Svc().List(7, 1, new(), true)).Data!.Rows.Select(r => new[] { r.ExtraValue!.Value, r.ShortValue!.Value }).Single());
                Assert.Null((await Svc().List(7, 1, new(), false)).Data!.Rows.Single().ShortValue);
                Assert.Empty((await Svc().List(7, 2, new(), true)).Data!.Rows);
                Assert.Equal(id, (await Svc().Get(7, 1, null, c.VoucherId, true)).Data!.StockCountId);                 // from the item ledger

                // a voucher saved later with an earlier date: one line has changed; worked out again the shelf is what was counted
                await Write(1, 102, $"[{M(1, 5, "2026-11-20", 0, 3, 0)}]");
                c = await Get(id);
                Assert.Equal((1, 6m), (c.ChangedItems, await Stock(5)));
                c.Lines = await Sheet(id: id);
                Assert.Equal(7m, c.Lines[0].BookQty);                                                                  // without its own correction
                done = await Save(c, true);
                Assert.Equal(("PS/0001", 8m), (done.Data!.VoucherNo, await Stock(5)));
                Assert.Equal(0, (await Get(id)).ChangedItems);

                // the same day later: it stands on the first count, and the first one does not see it
                var second = new StockCountDto { AsOn = new DateTime(2026, 11, 30), GodownId = 3, Lines = await Sheet() };
                Assert.Equal(8m, second.Lines[0].BookQty);
                second.Lines[0].CountedQty = 6;
                second.Lines.Add(new() { ItemId = 9, BatchNo = "B2", ExpiryDate = new DateTime(2028, 1, 31), CountedQty = 1, TrackBatch = true });
                second.StockCountId = (await Save(second)).Data!.StockCountId;
                second.Version = (await Get(second.StockCountId)).Version;
                Assert.Equal("PS/0002", (await Save(second, true)).Data!.VoucherNo);
                Assert.Equal((6m, 3m), (await Stock(5), await Stock(9)));
                Assert.Equal(500m, (await Get(second.StockCountId)).Lines.Single(l => l.BatchNo == "B2").InValue);
                Assert.Equal((0, 7m), ((await Get(id)).ChangedItems, (await Sheet(id: id))[0].BookQty));

                // refusals
                async Task<string> Refused(Action<StockCountDto> change)
                {
                    var x = new StockCountDto { AsOn = new DateTime(2026, 11, 30), GodownId = 3, Lines = await Sheet() };
                    x.Lines[0].CountedQty = 1;
                    change(x);
                    var r = await Save(x);
                    Assert.False(r.Success);
                    return r.Message!;
                }
                Assert.Contains("books start", await Refused(x => x.AsOn = new DateTime(2026, 3, 1)));
                Assert.Contains("godown of this branch", await Refused(x => x.GodownId = 2));
                Assert.Contains("Item not found", await Refused(x => x.Lines[0].ItemId = 8));
                Assert.Contains("does not keep stock", await Refused(x => x.Lines[0].ItemId = 10));
                Assert.Contains("too many decimals", await Refused(x => x.Lines[0].CountedQty = 1.5m));
                Assert.Contains("one serial number for each piece", await Refused(x => x.Lines.Single(l => l.TrackSerial).CountedQty = 2));
                Assert.Contains("batch number", await Refused(x => x.Lines.Add(new() { ItemId = 9, CountedQty = 1 })));
                Assert.Contains("two lines", await Refused(x => x.Lines.Add(new() { ItemId = 5, CountedQty = 1 })));

                // cancelled: the stock is as before that count, the number stays
                Assert.True((await Svc().Cancel(7, 1, 5, null, second.StockCountId, new() { Version = (await Get(second.StockCountId)).Version, Reason = "Counted twice" })).Success);
                Assert.Equal((8m, 2m), (await Stock(5), await Stock(9)));
                Assert.Equal("already cancelled", Regex.Match((await Svc().Cancel(7, 1, 5, null, second.StockCountId, new() { Version = 1, Reason = "x" })).Message!, "already cancelled").Value);
                Assert.Single((await Svc().List(7, 1, new(), true)).Data!.Rows);
                Assert.Equal(2, (await Svc().List(7, 1, new() { ShowCancelled = true }, true)).Data!.Rows.Count);

                // the books lock
                await Exec(cs, "INSERT INTO fin.Setting VALUES (7, 0, 'Books.LockedUpTo', N'2026-11-30');");
                c = await Get(id);
                c.AsOn = new DateTime(2026, 12, 1);
                Assert.Contains("locked", (await Save(c)).Message);
                Assert.Equal("CUCX", await One(cs, "SELECT STRING_AGG(Action, '') WITHIN GROUP (ORDER BY VoucherId, Version) FROM fin.VoucherAudit"));
                Assert.Equal(0m, await One(cs, "SELECT SUM(Amount) FROM fin.Voucher WHERE VoucherTypeId = 14"));
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
