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
    /// <summary>Branch Transfer (page 43): goods sent to another branch and received there (ProjectDB 108, MainDB 130).</summary>
    public class BranchTransferTests
    {
        private static readonly DateTime Today = new(2026, 12, 27);
        private const string Kerala = "32AABCZ1234F1ZT", Kerala2 = "32AABCZ1234F2ZS", TamilNadu = "33AABCZ1234F1ZR";

        private static BranchTransferLineDto L(int item, decimal qty, decimal? rate = null, string? batch = null, params string[] serials)
            => new() { ItemId = item, ItemName = "Relay", Qty = qty, Rate = rate, BatchNo = batch, Serials = serials.ToList() };
        private static BranchTransferDto T(int to, params BranchTransferLineDto[] lines) => new() { VoucherDate = Today, FromGodownId = 3, ToLocationId = to, Lines = lines.ToList() };
        private static BranchReceiveDto R(string date, int godown, params BranchReceiveLineDto[] lines) => new() { Version = 1, VoucherDate = DateTime.Parse(date), GodownId = godown, Lines = lines.ToList() };
        private static BranchReceiveLineDto G(int line, decimal got, decimal notSent = 0, decimal lost = 0) => new() { LineNum = line, Received = got, NotSent = notSent, Lost = lost };

        // ── the rules ─────

        [Theory]
        [InlineData(Kerala, "32", Kerala, "32", 1, null)]                     // one registration
        [InlineData(Kerala, "32", TamilNadu, "33", 2, null)]
        [InlineData(Kerala, "32", Kerala2, "32", 2, null)]                    // two registrations of the tenant in one state
        [InlineData(Kerala, "32", null, "32", 1, null)]                       // a place of the same registration
        [InlineData(null, "32", null, "32", 1, null)]
        [InlineData(Kerala, "32", null, "33", 0, "To is in another state and has no GSTIN.")]
        [InlineData(null, "32", TamilNadu, "33", 0, "From has no GSTIN")]
        [InlineData(Kerala, "32", null, null, 0, "Set the state of To")]
        public void The_GSTIN_of_the_two_branches_decides_the_document(string? a, string? sa, string? b, string? sb, int document, string? problem)
        {
            var (doc, why) = BranchTransferRules.Document(new() { Name = "From", Gstin = a, StateCode = sa }, new() { Name = "To", Gstin = b, StateCode = sb });
            Assert.Equal(document, doc);
            if (problem == null) Assert.Null(why); else Assert.Contains(problem, why);
        }

        [Fact]
        public void What_is_sent_and_received_is_checked_before_the_database()
        {
            string? Send(Action<BranchTransferDto> change) { var t = T(2, L(5, 2)); change(t); return BranchTransferRules.Prepare(t, Today); }
            Assert.Null(Send(_ => { }));
            Assert.Contains("future", Send(t => t.VoucherDate = Today.AddDays(1)));
            Assert.Contains("leave", Send(t => t.FromGodownId = 0));
            Assert.Contains("branch", Send(t => t.ToLocationId = 0));
            Assert.Contains("at least one", Send(t => t.Lines.Clear()));
            Assert.Contains("quantity", Send(t => t.Lines[0].Qty = 0));
            Assert.Contains("0 or more", Send(t => t.Lines[0].Rate = -1));
            Assert.Contains("ticked twice", Send(t => t.Lines[0].Serials = new() { " A1", "a1" }));
            var lorry = T(2, L(5, 2));
            lorry.VehicleNo = " kl-64-h-2210 ";
            Assert.Null(BranchTransferRules.Prepare(lorry, Today));
            Assert.Equal("KL-64-H-2210", lorry.VehicleNo);

            string? Get(Action<BranchReceiveDto> change, bool back = false) { var r = R("2026-12-27", 2, G(1, 1)); change(r); return BranchTransferRules.PrepareReceive(r, Today, back); }
            Assert.Null(Get(_ => { }));
            Assert.Null(Get(r => r.Lines.Clear(), true));                      // take back: everything that waits
            Assert.Contains("Type what was received", Get(r => r.Lines[0].Received = 0));
            Assert.Contains("below 0", Get(r => r.Lines[0].Lost = -1));
            Assert.Contains("godown", Get(r => r.GodownId = 0));
            Assert.Contains("received on a future date", Get(r => r.VoucherDate = Today.AddDays(1)));
            Assert.Contains("ticked twice", Get(r => { r.Lines[0].ReceivedSerials = new() { "A1" }; r.Lines[0].LostSerials = new() { "a1" }; }));
        }

        [Fact]
        public void The_page_warns_without_an_eway_bill_and_hides_values()
        {
            var t = T(2, L(5, 1, 60000));
            t.Lines[0].Value = 60000;
            Assert.Contains("e-way bill", BranchTransferRules.SendWarnings(t, 60000).Single());
            Assert.Empty(BranchTransferRules.SendWarnings(t, 50000));
            t.EwayBillNo = "1";
            t.Lines[0].Value = 0;
            Assert.Contains("sent at the value 0", BranchTransferRules.SendWarnings(t, 60000).Single());

            t.Total = t.GoodsValue = 5; t.Ledger.Add(new());
            t.Receipts.Add(new() { Total = 5, Lines = { new() { Value = 5 } } });
            BranchTransferRules.HideValues(t);
            Assert.True(t.Total == null && t.GoodsValue == null && t.Lines[0].Rate == null && t.Lines[0].Value == null && t.Receipts[0].Total == null && t.Receipts[0].Lines[0].Value == null && t.Ledger.Count == 0);
        }

        [Fact]
        public void The_scripts_only_add_and_every_action_needs_its_right()
        {
            var sql = Project("108_Finance_Branch_Transfer.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)|\bTRUNCATE\b|\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.Contains($"(N'{FinanceBranchTransferController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "130_Finance_Branch_Transfer_Menu.sql"));
            Assert.Contains(@"Database\ProjectDB\108_Finance_Branch_Transfer.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var rights = typeof(FinanceBranchTransferController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly).ToDictionary(m => m.Name, m => m.GetCustomAttribute<MenuRightAttribute>());
            Assert.All(rights.Values, r => Assert.Equal(FinanceBranchTransferController.Menu, r?.MenuPath));
            Assert.Equal((MenuRightKind.Save, MenuRightKind.Create, MenuRightKind.Create, MenuRightKind.Delete, MenuRightKind.View),
                (rights["Save"]!.Right, rights["Receive"]!.Right, rights["TakeBack"]!.Right, rights["Cancel"]!.Right, rights["Print"]!.Right));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        /// <summary>HSN 8536 has 18% and 5%; 8415 has 18%.</summary>
        public class Hsn : DispatchProxy
        {
            protected override object? Invoke(MethodInfo? m, object?[]? args)
            {
                static HsnRateDto Rate(decimal r) => new() { FromDate = new DateTime(2026, 1, 1), GstRate = r, IsVerified = true };
                return m!.Name == "RatesOn" ? Task.FromResult(new Dictionary<string, List<HsnRateDto>> { ["8536"] = new() { Rate(18), Rate(5) }, ["8415"] = new() { Rate(18) } }) : throw new NotSupportedException(m.Name);
            }
        }

        private const string More = @"
ALTER TABLE dbo.Locations ADD GSTIN VARCHAR(15), GstRegType TINYINT, StateCode CHAR(2), IsActive BIT NOT NULL DEFAULT 1, Address NVARCHAR(200), InvoiceAddress NVARCHAR(200);
ALTER TABLE fin.Item ADD HsnCode VARCHAR(8), Taxability TINYINT NOT NULL DEFAULT 1, ItcType TINYINT NOT NULL DEFAULT 1, RatesIncludeGst BIT NOT NULL DEFAULT 0, GstRateChoice DECIMAL(5,3);
ALTER TABLE fin.Godown ADD Kind TINYINT NOT NULL DEFAULT 1, IsDefault BIT NOT NULL DEFAULT 0;
ALTER TABLE fin.Voucher ADD Reference NVARCHAR(50), LinkedVoucherId INT, PlaceOfSupply CHAR(2), IsReverseCharge BIT, GstDocKind TINYINT;
DROP TABLE fin.Ledger;
CREATE TABLE fin.AccountGroup (GroupId INT PRIMARY KEY, CompanyId INT, SystemNo INT, Name NVARCHAR(100));
CREATE TABLE fin.Ledger (LedgerId INT IDENTITY(1,1) PRIMARY KEY, CompanyId INT, GroupId INT, Name NVARCHAR(150), IsBillWise BIT, IsSystem BIT, SystemKey VARCHAR(30), CreatedBy INT, GSTIN CHAR(15), GstRegType TINYINT, StateCode CHAR(2), GstSupplyType TINYINT, GstTds BIT, Country NVARCHAR(50), UNIQUE (CompanyId, Name));
CREATE TABLE fin.PartyAddress (AddressId INT, CompanyId INT, LedgerId INT, StateCode CHAR(2), IsDefault BIT);
CREATE TABLE fin.BranchLut (CompanyId INT, LocationId INT, Arn NVARCHAR(20), ValidFrom DATE, ValidTo DATE);
CREATE TABLE fin.VoucherLedgerEntry (EntryId INT IDENTITY(1,1), VoucherId INT, CompanyId INT, LineNum SMALLINT, LedgerId INT, DrCr CHAR(1), Amount DECIMAL(18,2) CHECK (Amount > 0));
CREATE TABLE fin.Posting (PostingId INT IDENTITY(1,1), CompanyId INT, LocationId INT, VoucherId INT, LedgerId INT, PostDate DATE, Debit DECIMAL(18,2), Credit DECIMAL(18,2));
CREATE TABLE fin.LedgerMonthBalance (CompanyId INT, LocationId INT, LedgerId INT, Ym INT, Debit DECIMAL(18,2), Credit DECIMAL(18,2), PRIMARY KEY (CompanyId, LocationId, LedgerId, Ym));
CREATE TABLE fin.FinancialYear (FinYearId INT IDENTITY(1,1), CompanyId INT, Name VARCHAR(9), StartDate DATE, EndDate DATE);
CREATE TABLE fin.VoucherGst (VoucherId INT, CompanyId INT, LocationId INT, HsnCode VARCHAR(8), GstRate DECIMAL(5,3), CessPercent DECIMAL(7,3), IsReverseCharge BIT, Qty DECIMAL(18,4), Taxable DECIMAL(18,2), Cgst DECIMAL(18,2), Sgst DECIMAL(18,2), Igst DECIMAL(18,2), Cess DECIMAL(18,2));
GO
UPDATE dbo.Locations SET GSTIN = '" + Kerala + @"', GstRegType = 1, StateCode = '32';
UPDATE dbo.Locations SET LocationName = N'Aluva' WHERE LocationId = 2;
INSERT INTO dbo.Locations (LocationId, CompanyId, LocationName, LocationCode, GSTIN, GstRegType, StateCode) VALUES (3, 7, N'Coimbatore', N'CBE', '" + TamilNadu + @"', 1, '33'), (4, 7, N'Kottayam', N'KTM', '" + Kerala2 + @"', 2, '32'), (5, 7, N'Salem', N'SLM', NULL, 3, '33');
UPDATE fin.Item SET HsnCode = CASE ItemId WHEN 4 THEN '8415' ELSE '8536' END;
INSERT INTO fin.Godown (GodownId, CompanyId, LocationId, Name, IsActive, Kind) VALUES (20, 7, 1, N'In transit', 1, 9), (30, 7, 3, N'Coimbatore store', 1, 1), (40, 7, 4, N'Kottayam store', 1, 1);
INSERT INTO fin.AccountGroup VALUES (1, 7, 1, N'Branch / Divisions'), (8, 7, 8, N'Indirect Expenses'), (13, 7, 13, N'Purchase Accounts'), (14, 7, 14, N'Sales Accounts'), (20, 7, 20, N'Duties & Taxes');
INSERT INTO fin.Ledger (CompanyId, GroupId, Name, IsSystem, SystemKey) VALUES (7, 20, N'CGST', 1, 'CGST'), (7, 20, N'SGST', 1, 'SGST'), (7, 20, N'IGST', 1, 'IGST'), (7, 20, N'Cess', 1, 'CESS'), (7, 8, N'Round Off', 1, 'ROUND_OFF');
INSERT INTO fin.Setting VALUES (7, 0, 'Invoice.Rounding', N'1');
INSERT INTO fin.VoucherSeries SELECT 100 + t.T * 10 + l.L, 7, t.T, l.L, N'Main', CASE t.T WHEN 15 THEN N'BTO' ELSE N'BTI' END, NULL, N'/', 0, 0, 0, 'P,B,Y,M,N,S', 4, 1, 1, 1, 1, 1 FROM (VALUES (15), (16)) t (T) CROSS JOIN (VALUES (1), (2), (3), (4)) l (L);";

        private static string Proc(string file, string name)
        {
            var sql = Project(file);
            var at = sql.IndexOf("CREATE OR ALTER PROCEDURE " + name, StringComparison.Ordinal);
            return sql[at..(sql.IndexOf("\nGO", at, StringComparison.Ordinal) + 4)];
        }

        [Fact]
        public async Task On_a_real_database_goods_are_sent_received_lost_and_taken_back()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZBT_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, Schema);
                await Exec(cs, More);
                var engine = Project("93_Finance_Stock_Engine.sql");
                await Exec(cs, engine[engine.IndexOf("IF OBJECT_ID('fin.StockMove') IS NULL", StringComparison.Ordinal)..engine.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Stock_SyncOpenings", StringComparison.Ordinal)]
                    .Split("/* ----").Where((_, i) => i < 2).Aggregate((a, b) => a + "/* ----" + b));
                foreach (var sql in new[] { Project("102_Finance_Stock_Summary.sql"), Project("104_Finance_Physical_Stock.sql"), Project("105_Finance_Godown_Transfer.sql"), Project("106_Finance_Stock_Journal.sql"),
                    Proc("89_Finance_Gst_Engine.sql", "fin.sp_VoucherGst_Write"), Proc("92_Finance_Gst_Overrides.sql", "fin.sp_Gst_Context"), Project("108_Finance_Branch_Transfer.sql"), Project("108_Finance_Branch_Transfer.sql") })
                    await Exec(cs, sql);

                static string M(int no, int item, int qin, decimal rate, string extra = "") => $"{{\"lineNo\":{no},\"locationId\":1,\"godownId\":3,\"itemId\":{item},\"date\":\"2026-04-01\",\"qtyIn\":{qin},\"qtyOut\":0,\"rate\":{rate}{extra}}}";
                await Exec(cs, $"EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = 0, @SourceId = 1, @Moves = N'[{M(1, 5, 30, 100)},{M(2, 9, 5, 500, ",\"batchNo\":\"B1\",\"expiryDate\":\"2027-12-31\"")},{M(3, 4, 4, 1000, ",\"serials\":[\"A1\",\"A2\",\"A3\",\"A4\"]")}]'");

                var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var vouchers = DispatchProxy.Create<IFinanceVoucherService, On>();
                var finance = DispatchProxy.Create<IFinanceService, On>();
                var costing = new FinanceStockCostingService(h);
                var hsn = DispatchProxy.Create<IFinanceHsnService, Hsn>();
                var svc = new FinanceBranchTransferService(h, vouchers, finance, costing, new FinanceGstService(h, hsn), hsn, new FinanceGodownTransferService(h, vouchers, finance, costing));

                async Task<int> Yes(Task<ApiResponse<GodownTransferSavedDto>> work) { var r = await work; Assert.True(r.Success, r.Message); return r.Data!.VoucherId; }
                async Task<string> No(Task<ApiResponse<GodownTransferSavedDto>> work) { var r = await work; Assert.False(r.Success, r.Message); return r.Message!; }
                Task<ApiResponse<GodownTransferSavedDto>> Send(BranchTransferDto t, bool value = true) { t.VoucherDate = t.VoucherDate == Today ? new DateTime(2026, 11, 28) : t.VoucherDate; return svc.Save(7, 1, 5, null, t, value); }
                Task<ApiResponse<GodownTransferSavedDto>> Receive(int id, int at, BranchReceiveDto r) => svc.Receive(7, at, 5, null, id, r, false);
                Task<ApiResponse<GodownTransferSavedDto>> Back(int id) => svc.Receive(7, 1, 5, null, id, R("2026-11-30", 3), true);
                Task<ApiResponse<GodownTransferSavedDto>> Cancel(int id, int at = 1) => svc.Cancel(7, at, 5, null, id, new() { Version = 1, Reason = "Wrong" });
                async Task<BranchTransferDto> Get(int id, int at = 1) => (await svc.Get(7, at, id, true)).Data!;
                async Task<decimal> Held(int location, int item) => Convert.ToDecimal(await One(cs, $"SELECT ISNULL(SUM(QtyIn - QtyOut), 0) FROM fin.StockMove WHERE CompanyId = 7 AND LocationId = {location} AND ItemId = {item}"));
                async Task<decimal> Net(int location, string key) => Convert.ToDecimal(await One(cs, $"SELECT ISNULL(SUM(p.Debit - p.Credit), 0) FROM fin.Posting p JOIN fin.Ledger l ON l.LedgerId = p.LedgerId WHERE p.LocationId = {location} AND l.SystemKey = '{key}'"));
                async Task Balanced()
                {
                    Assert.Equal(0, await One(cs, "SELECT COUNT(*) FROM (SELECT VoucherId FROM fin.Posting GROUP BY VoucherId HAVING SUM(Debit) <> SUM(Credit)) x"));
                    Assert.Equal(0, await One(cs, "SELECT COUNT(*) FROM fin.LedgerMonthBalance b FULL JOIN (SELECT LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate) AS Ym, SUM(Debit) AS D, SUM(Credit) AS C FROM fin.Posting GROUP BY LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate)) p ON p.LocationId = b.LocationId AND p.LedgerId = b.LedgerId AND p.Ym = b.Ym WHERE ISNULL(b.Debit, 0) <> ISNULL(p.D, 0) OR ISNULL(b.Credit, 0) <> ISNULL(p.C, 0)"));
                    Assert.Equal(0, await One(cs, "SELECT COUNT(*) FROM (SELECT b.ValueIn, (SELECT SUM(m.Value) FROM fin.StockMove m WHERE m.QtyIn > 0 AND m.LocationId = b.LocationId AND m.GodownId = b.GodownId AND m.ItemId = b.ItemId AND YEAR(m.MoveDate) * 100 + MONTH(m.MoveDate) = b.Ym) AS V FROM fin.StockMonthBalance b) x WHERE x.ValueIn <> ISNULL(x.V, 0)"));
                }

                // ── the same GSTIN: a challan at cost ─────
                var a = await Yes(Send(T(2, L(5, 20), L(9, 2, null, "B1"), L(4, 2, null, null, "A1", "A2"))));
                var t = await Get(a);
                Assert.Equal(("BTO/0001", 1, 5000m, 5000m, "Aluva", true), (t.VoucherNo, t.Document, t.GoodsValue, t.Total, t.ToBranch, t.IsSender));
                Assert.Equal((10m, 3m, 2m, 0m), (await Held(1, 5), await Held(1, 9), await Held(1, 4), await Held(2, 5)));
                Assert.Equal((5000m, -5000m), (await Net(1, "BRANCH_2"), await Net(1, "BRANCH_OUT")));
                Assert.Equal((1, 1), ((await svc.List(7, 2, new() { Side = 2 }, true)).Data!.Coming, (await svc.List(7, 1, new() { State = 1, Search = "A2" }, true)).Data!.Rows.Count));
                Assert.Empty((await svc.List(7, 3, new() { Side = 2 }, true)).Data!.Rows);                             // not of this branch
                Assert.False((await svc.Get(7, 3, a, true)).Success);
                Assert.Null((await svc.Get(7, 2, a, false)).Data!.Lines[0].Value);
                Assert.Contains("not coming to this branch", await No(Receive(a, 3, R("2026-11-29", 30, G(1, 1)))));
                Assert.Contains("cannot be before 28-11-2026", await No(Receive(a, 2, R("2026-11-27", 2, G(1, 1)))));
                Assert.Contains("20 NOS of Compressor relay is on the way", await No(Receive(a, 2, R("2026-11-29", 2, G(1, 19, 1, 1)))));
                Assert.Contains("one serial number for each piece of Split AC", await No(Receive(a, 2, R("2026-11-29", 2, G(3, 1)))));
                var wrong = G(3, 1); wrong.ReceivedSerials.Add("A3");
                Assert.Contains("A3 is not on the way", await No(Receive(a, 2, R("2026-11-29", 2, wrong))));
                Assert.Contains("go into", await No(Receive(a, 2, R("2026-11-29", 3, G(1, 1)))));                      // a godown of the other branch
                Assert.Contains("Nothing waits", await No(Back(a)));

                // 18 of 20 came, one was not sent, one is lost; the ACs come later
                var got = await Yes(Receive(a, 2, R("2026-11-29", 2, G(1, 18, 1, 1), G(2, 2))));
                Assert.Equal((18m, 2m, 0m), (await Held(2, 5), await Held(2, 9), await Held(2, 4)));
                Assert.Equal((2800m, 100m, -2900m), (await Net(2, "BRANCH_IN"), await Net(2, "TRANSIT_LOSS"), await Net(2, "BRANCH_1")));
                t = await Get(a);
                Assert.Equal((18m, 1m, 1m, 0m), (t.Lines[0].Received, t.Lines[0].NotSent, t.Lines[0].Lost, t.Lines[0].OnTheWay));
                Assert.Equal(new[] { "A1", "A2" }, t.Lines[2].OpenSerials);
                Assert.Contains("Aluva has received these goods. Cancel its receipt BTI/0001 first.", await No(Cancel(a)));
                t.Lines[0].Qty = 1;
                Assert.Contains("Aluva has received these goods", await No(Send(t)));
                var way = await OnTheWay(cs);
                Assert.Equal((1, 2m, 2000m), (way.Transfers, way.Qty, way.Value!.Value));

                // the sender takes the one back at what it cost; then the receipt cannot be cancelled before that
                var back = await Yes(Back(a));
                Assert.Equal((11m, 4900m, -4900m), (await Held(1, 5), await Net(1, "BRANCH_2"), await Net(1, "BRANCH_OUT")));
                Assert.Contains("Koratty has taken back what was not sent. Cancel its BTI/0001 first.", await No(Cancel(got, 2)));
                Assert.Contains("Transfer not found", await No(Cancel(got)));                                          // the receipt is Aluva's
                var acs = G(3, 1, 0, 1); acs.ReceivedSerials.Add("A1"); acs.LostSerials.Add("A2");
                var last = await Yes(Receive(a, 2, R("2026-11-30", 2, acs)));
                Assert.Equal((1m, 4900m, -4900m, 1100m), (await Held(2, 4), await Net(1, "BRANCH_2"), await Net(2, "BRANCH_1"), await Net(2, "TRANSIT_LOSS")));   // equal and opposite
                Assert.Equal(1, (await svc.List(7, 1, new() { State = 3 }, true)).Data!.Rows.Count);
                await Balanced();
                await Yes(Cancel(back));
                await Yes(Cancel(got, 2));
                Assert.Equal((0m, 1m, 10m), (await Held(2, 5), await Held(2, 4), await Held(1, 5)));
                Assert.Equal(20m, (await Get(a)).Lines[0].OnTheWay);
                Assert.Equal("Wrong", (await Get(a)).Receipts[0].CancelReason);
                await Yes(Cancel(last, 2));
                await Balanced();
                Assert.Equal(0m, await Net(2, "BRANCH_1"));

                // changed while everything is on the way: the number stays; without the value right the value stays too
                t = await Get(a);
                t.Lines = new() { L(5, 10, 120.5m) };
                await Yes(Send(t));
                t = await Get(a);
                Assert.Equal(("BTO/0001", 1205m, 20m), (t.VoucherNo, t.Total, await Held(1, 5)));
                Assert.Contains("Reload to see the latest", await No(Receive(a, 2, R("2026-11-29", 2, G(1, 10)))));    // Aluva had the old copy open
                t.Lines = new() { L(5, 4, 1), L(9, 1, 1, "B1") };
                await Yes(Send(t, false));
                Assert.Equal(new decimal?[] { 482, 500 }, (await Get(a)).Lines.Select(l => l.Value));
                Assert.True((await svc.Cancel(7, 1, 5, null, a, new() { Version = 3, Reason = "Wrong" })).Success);
                Assert.Equal((30m, 5m, 4m, 0m), (await Held(1, 5), await Held(1, 9), await Held(1, 4), await Net(1, "BRANCH_2")));

                // ── another state: IGST, the rate of 8536 is chosen on the line, rounded to the rupee ─────
                Assert.Contains("Choose the rate of the line", await No(Send(T(3, L(5, 3, 33.33m)))));
                var line = L(5, 3, 33.33m); line.GstRateChoice = 18;
                var p = (await svc.Preview(7, 1, new() { VoucherDate = new(2026, 11, 28), FromGodownId = 3, ToLocationId = 3, Lines = { line, L(4, 2, 1000, null, "A1", "A2") } }, true)).Data!;
                Assert.Equal(("IGST", 2, 2099.99m, 378m, 0.01m, 2478m), (p.TaxMode, p.Document, p.GoodsValue, p.Igst, p.RoundOff, p.Total));
                Assert.Equal(("18,5", 0), (string.Join(",", p.Lines[0].Rates), p.Lines[1].Rates.Count));
                var b = await Yes(Send(T(3, line, L(4, 2, 1000, null, "A1", "A2"))));
                Assert.Equal((2478m, -2099.99m, -378m, -0.01m), (await Net(1, "BRANCH_3"), await Net(1, "BRANCH_OUT"), await Net(1, "IGST"), await Net(1, "ROUND_OFF")));
                var first = G(2, 0, 1, 1); first.NotSentSerials.Add("A1"); first.LostSerials.Add("A2");
                await Yes(Receive(b, 3, R("2026-11-29", 30, first, G(1, 1))));
                await Yes(Receive(b, 3, R("2026-11-29", 30, G(1, 1))));
                await Yes(Receive(b, 3, R("2026-11-29", 30, G(1, 1))));
                await Yes(Back(b));
                Assert.Equal((99.99m, 18m, 1180m, 0.01m), (await Net(3, "BRANCH_IN"), await Net(3, "IGST"), await Net(3, "TRANSIT_LOSS"), await Net(3, "ROUND_OFF")));   // no input tax on the lost one
                Assert.Equal((1298m, -1298m), (await Net(1, "BRANCH_3"), await Net(3, "BRANCH_1")));
                Assert.Equal((3m, 3m), (await Held(1, 4), await Held(3, 5)));
                Assert.Equal(99.99m, await One(cs, "SELECT SUM(Value) FROM fin.StockMove WHERE LocationId = 3 AND QtyIn > 0"));
                Assert.Equal(1000m, await One(cs, "SELECT Taxable FROM fin.VoucherGst g JOIN fin.Voucher v ON v.VoucherId = g.VoucherId WHERE v.VoucherTypeId = 16 AND v.LocationId = 1"));
                await Balanced();

                // ── the same state, another registration (composition): CGST + SGST, and the tax is part of the cost there ─────
                var c = await Yes(Send(T(4, L(4, 1, 1000, null, "A3"))));
                Assert.Equal((-90m, -90m), (await Net(1, "CGST"), await Net(1, "SGST")));
                var ac = G(1, 1); ac.ReceivedSerials.Add("A3");
                await Yes(Receive(c, 4, R("2026-11-29", 40, ac)));
                Assert.Equal((1180m, 0m, 1180m), (await Net(4, "BRANCH_IN"), await Net(4, "CGST"), await One(cs, "SELECT SUM(Value) FROM fin.StockMove WHERE LocationId = 4")));

                // nothing was sent at all: with the take back the invoice is undone to the paisa
                var d = await Yes(Send(T(3, L(4, 1, 1000.10m, null, "A4"))));
                var none = G(1, 0, 1); none.NotSentSerials.Add("A4");
                await Yes(Receive(d, 3, R("2026-11-29", 30, none)));
                await Yes(Back(d));
                Assert.Equal((1298m, -1298m), (await Net(1, "BRANCH_3"), await Net(3, "BRANCH_1")));
                await Balanced();

                // refusals, and the ledger of the item
                Assert.Contains("Salem is in another state and has no GSTIN", await No(Send(T(5, L(5, 1)))));
                Assert.Contains("Choose the branch", await No(Send(T(9, L(5, 1)))));                                   // another tenant's
                Assert.Contains("In transit", await No(Send(new() { VoucherDate = new(2026, 11, 28), FromGodownId = 20, ToLocationId = 2, Lines = { L(5, 1) } })));
                Assert.Contains("A2 of Split AC is not in stock", await No(Send(T(2, L(4, 2, null, null, "A1", "A2")))));
                Assert.Contains("on two lines", await No(Send(T(2, L(5, 1), L(5, 2)))));
                Assert.Contains("before the books start", await No(Send(new() { VoucherDate = new(2026, 3, 1), FromGodownId = 3, ToLocationId = 2, Lines = { L(5, 1) } })));
                await Exec(cs, "INSERT INTO fin.Setting VALUES (7, 0, 'Books.LockedUpTo', N'2026-11-30');");
                Assert.Contains("locked", await No(Send(T(2, L(5, 1)))));
                Assert.Contains("locked", await No(Cancel(c)));
                Assert.Equal("to Coimbatore|taken back, not sent to Coimbatore", string.Join("|", (await Names(cs, 1, 4)).Distinct().Where(n => n.Contains("Coimbatore"))));
                Assert.Equal("from Koratty", (await Names(cs, 3, 5)).Distinct().Single());
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }

        /// <summary>What is on the way to Aluva on 30-11-2026.</summary>
        private static async Task<BranchOnTheWayDto> OnTheWay(string cs)
        {
            await using var c = new Microsoft.Data.SqlClient.SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new Microsoft.Data.SqlClient.SqlCommand("EXEC fin.sp_BranchTransfer_OnTheWay 7, 2, '2026-11-30'", c);
            await using var r = await cmd.ExecuteReaderAsync();
            await r.ReadAsync();
            return new() { Transfers = r.GetInt32(0), Qty = r.GetDecimal(1), Value = r.GetDecimal(2) };
        }

        private static async Task<List<string>> Names(string cs, int location, int item)
        {
            await using var c = new Microsoft.Data.SqlClient.SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new Microsoft.Data.SqlClient.SqlCommand($"EXEC fin.sp_StockItemLedger @CompanyId = 7, @LocationId = {location}, @ItemId = {item}, @From = '2026-11-01', @To = '2026-11-30'", c);
            await using var r = await cmd.ExecuteReaderAsync();
            await r.NextResultAsync();
            var list = new List<string>();
            while (await r.ReadAsync()) list.Add(r["PartyName"] as string ?? "");
            return list;
        }
    }
}
