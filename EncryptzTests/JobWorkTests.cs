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
    /// <summary>Job Work (page 44): material sent to a job worker and the finished goods received (ProjectDB 112, MainDB 131).</summary>
    public class JobWorkTests
    {
        private static readonly DateTime Today = new(2026, 12, 29);

        private static JobWorkLineDto L(int item, decimal qty, string? batch = null, params string[] serials) => new() { ItemId = item, ItemName = "Relay", Qty = qty, BatchNo = batch, Serials = serials.ToList() };
        private static JobWorkDto Out(params JobWorkLineDto[] lines) => new() { VoucherDate = Today, WorkerLedgerId = 24, GodownId = 3, Lines = lines.ToList() };
        private static StockJournalLineDto Made(int item, decimal qty, decimal? cost = null, params string[] serials) => new() { ItemId = item, ItemName = "Stand", Qty = qty, TypedRate = cost, Serials = serials.ToList() };
        private static JobWorkMaterialDto Mat(int line, decimal used, decimal back = 0, decimal lost = 0) => new() { LineNum = line, Used = used, Back = back, Lost = lost };
        private static JobWorkCostDto Charge(decimal amount, int kind = 1, string? name = null) => new() { Kind = kind, Name = name, Amount = amount };
        private static JobWorkReceiveDto In(StockJournalLineDto[] made, JobWorkMaterialDto[] material, params JobWorkCostDto[] costs)
            => new() { Version = 1, VoucherDate = Today, GodownId = 1, Made = made.ToList(), Material = material.ToList(), Costs = costs.ToList() };

        // ── the rules ─────

        [Fact]
        public void What_is_sent_is_checked_before_the_database()
        {
            string? Send(Action<JobWorkDto> change) { var j = Out(L(5, 2)); change(j); return JobWorkRules.Prepare(j, Today); }
            Assert.Null(Send(_ => { }));
            Assert.Contains("future", Send(j => j.VoucherDate = Today.AddDays(1)));
            Assert.Contains("job worker", Send(j => j.WorkerLedgerId = 0));
            Assert.Contains("leaves", Send(j => j.GodownId = 0));
            Assert.Contains("must be back", Send(j => j.ReturnKind = 4));
            Assert.Contains("to be made", Send(j => j.MakeItemId = 11));
            Assert.Contains("at least one", Send(j => j.Lines.Clear()));
            Assert.Contains("quantity", Send(j => j.Lines[0].Qty = 0));
            Assert.Contains("there twice", Send(j => j.Lines[0].Serials = new() { " A1", "a1" }));
            var lorry = Out(L(5, 2));
            (lorry.VehicleNo, lorry.MakeQty) = (" kl-64-h-2210 ", 4);
            Assert.Null(JobWorkRules.Prepare(lorry, Today));
            Assert.Equal(("KL-64-H-2210", null), (lorry.VehicleNo, lorry.MakeQty));
        }

        [Fact]
        public void What_is_received_is_checked_before_the_database()
        {
            string? Get(Action<JobWorkReceiveDto> change) { var r = In(new[] { Made(11, 2) }, new[] { Mat(1, 4) }, Charge(100)); change(r); return JobWorkRules.PrepareReceive(r, Today); }
            Assert.Null(Get(r => Assert.Null(r.Costs[0].Name)));
            Assert.Contains("future", Get(r => r.VoucherDate = Today.AddDays(1)));
            Assert.Contains("go into", Get(r => r.GodownId = 0));
            Assert.Contains("below 0", Get(r => r.Material[0].Lost = -1));
            Assert.Contains("0 or more", Get(r => r.Made[0].TypedRate = -1));
            Assert.Contains("above 0", Get(r => r.Costs[0].Amount = 0));
            Assert.Contains("each cost is for", Get(r => r.Costs.Add(Charge(10, 2))));
            Assert.Contains("there twice", Get(r => { r.Material[0].UsedSerials = new() { "A1" }; r.Material[0].LostSerials = new() { "a1" }; }));
            Assert.Contains("there twice", Get(r => r.Material.Add(Mat(1, 1))));
            Assert.Contains("Type what was received", Get(r => { r.Made.Clear(); r.Material[0].Used = 0; }));
            var named = In(new[] { Made(11, 2) }, new[] { Mat(1, 4) }, Charge(100));
            JobWorkRules.PrepareReceive(named, Today);
            Assert.Equal("Job work charge", named.Costs[0].Name);
        }

        [Fact]
        public void Warnings_costs_from_a_BOM_and_what_is_hidden()
        {
            var j = Out(L(5, 1));
            j.Lines[0].Value = 100;
            (j.WorkerState, j.WorkerGstin) = ("33", null);
            Assert.Contains("another state", JobWorkRules.SendWarnings(j, "32").Single());
            Assert.Empty(JobWorkRules.SendWarnings(j, "33"));
            j.Lines[0].Value = 60000;
            Assert.Contains("50,000", JobWorkRules.SendWarnings(j, "33").Single());
            (j.EwayBillNo, j.Lines[0].Value) = ("1", 0);
            Assert.Contains("value 0", JobWorkRules.SendWarnings(j, "32").Single());

            var r = In(new[] { Made(11, 1), Made(12, 1), Made(13, 1, 9) }, Array.Empty<JobWorkMaterialDto>());
            JobWorkRules.TakeCosts(r, new BomDto { ItemId = 11, ByProducts = { new() { ItemId = 12, UnitCost = 5 }, new() { ItemId = 13, UnitCost = 7 } } });
            Assert.Equal(new decimal?[] { null, 5, 9 }, r.Made.Select(l => l.TypedRate));

            j.Receipts.Add(new() { Lines = { new() { Value = 5, UnitCost = 5, TypedRate = 5 } }, Costs = { Charge(5) } });
            j.Lines[0].Rate = 5;
            JobWorkRules.HideCosts(j);
            Assert.True(j.Lines[0].Rate == null && j.Lines[0].Value == null && j.Receipts[0].Costs.Count == 0 && j.Receipts[0].Lines[0] is { Value: null, UnitCost: null, TypedRate: null });
        }

        [Fact]
        public void Goods_at_a_job_worker_keep_their_cost_and_what_was_made_costs_what_was_used()
        {
            // 10 bought for 1,000; 6 sent (both sides 600); 4 used of them; the rest is worth 600 after it
            StockCostMove Mv(long id, int source, int type, decimal qin, decimal qout, bool moved = false) => new() { StockMoveId = id, SourceId = source, SourceLine = 1, MoveDate = Today, VoucherTypeId = type, QtyIn = qin, QtyOut = qout, Moved = moved };
            var bought = Mv(1, 1, 2, 10, 0); bought.Value = 1000;
            foreach (var costing in new[] { StockCosting.Average, StockCosting.Fifo })
            {
                var v = StockCosting.Values(costing, new[] { bought, Mv(2, 2, 17, 0, 6, true), Mv(3, 2, 17, 6, 0, true), Mv(4, 3, 18, 0, 4), Mv(5, 4, 18, 0, 2, true), Mv(6, 4, 18, 2, 0, true) });
                Assert.Equal((600m, 600m, 400m, 200m, 200m), (v[2], v[3], v[4], v[5], v[6]));
            }
            var made = Mv(9, 3, 18, 2, 0); (made.Value, made.FixedValue) = (1, 570);
            Assert.Equal(570m, StockCosting.Values(1, new[] { made })[9]);
            Assert.All(new[] { 17, 18 }, t => Assert.Equal(2, StockCosting.DayRank(Mv(1, 1, t, 0, 1))));
            Assert.Contains("WHEN v.VoucherTypeId IN (17, 18, 20) THEN 2", Project("112_Finance_Job_Work.sql"));
        }

        [Fact]
        public void The_scripts_only_add_and_every_action_needs_its_right()
        {
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE|COLUMN)\b|\bTRUNCATE\b|\bUSE\s+\[", RegexOptions.IgnoreCase), Project("112_Finance_Job_Work.sql"));
            Assert.Contains($"(N'{FinanceJobWorkController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "131_Finance_Job_Work_Menu.sql"));
            Assert.Contains(@"Database\ProjectDB\112_Finance_Job_Work.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var rights = typeof(FinanceJobWorkController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly).ToDictionary(m => m.Name, m => m.GetCustomAttribute<MenuRightAttribute>());
            Assert.All(rights.Values, r => Assert.Equal(FinanceJobWorkController.Menu, r?.MenuPath));
            Assert.Equal((MenuRightKind.Save, MenuRightKind.Create, MenuRightKind.Delete, MenuRightKind.View, MenuRightKind.View),
                (rights["Save"]!.Right, rights["Receive"]!.Right, rights["Cancel"]!.Right, rights["Print"]!.Right, rights["Pending"]!.Right));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        /// <summary>A service the test does not reach.</summary>
        public class Never : DispatchProxy { protected override object? Invoke(MethodInfo? m, object?[]? args) => throw new NotSupportedException(m!.Name); }

        internal const string More = @"
ALTER TABLE dbo.Locations ADD GSTIN VARCHAR(15), GstRegType TINYINT, StateCode CHAR(2), IsActive BIT NOT NULL DEFAULT 1, Address NVARCHAR(200), InvoiceAddress NVARCHAR(200);
ALTER TABLE fin.Item ADD HsnCode VARCHAR(8);
ALTER TABLE fin.Voucher ADD Reference NVARCHAR(50), LinkedVoucherId INT, PlaceOfSupply CHAR(2), IsReverseCharge BIT, GstDocKind TINYINT;
DROP TABLE fin.Godown;
CREATE TABLE fin.Godown (GodownId INT IDENTITY(1,1) PRIMARY KEY, CompanyId INT, LocationId INT, Name NVARCHAR(60), Kind TINYINT NOT NULL DEFAULT 1, LedgerId INT, IsDefault BIT DEFAULT 0, IsSystem BIT DEFAULT 0, IsActive BIT DEFAULT 1, CreatedBy INT, ModifiedBy INT, ModifiedAt DATETIME2(0), UNIQUE (CompanyId, LocationId, Name));
DROP TABLE fin.Ledger;
CREATE TABLE fin.AccountGroup (GroupId INT PRIMARY KEY, CompanyId INT, SystemNo INT, Name NVARCHAR(100), LedgerKind TINYINT);
CREATE TABLE fin.Ledger (LedgerId INT PRIMARY KEY, CompanyId INT, GroupId INT, Name NVARCHAR(150), IsBillWise BIT, IsSystem BIT, SystemKey VARCHAR(30), CreatedBy INT, GSTIN CHAR(15), StateCode CHAR(2), Address NVARCHAR(500), Pin VARCHAR(10));
CREATE TABLE fin.MasterAudit (EntityName VARCHAR(40), EntityId INT, Changes NVARCHAR(MAX));
GO
CREATE PROCEDURE fin.sp_MasterAudit_Write @CompanyId INT, @EntityName VARCHAR(40), @EntityId INT, @Action CHAR(1), @Changes NVARCHAR(MAX), @UserId INT, @Ip VARCHAR(45) = NULL AS INSERT INTO fin.MasterAudit VALUES (@EntityName, @EntityId, @Changes);
GO
CREATE PROCEDURE fin.sp_Voucher_History @CompanyId INT, @VoucherId INT AS SELECT CAST(1 AS BIGINT) AS AuditId, Version, Action, Snapshot, N'Nisha' AS ChangedByName, ChangedAt, Ip FROM fin.VoucherAudit WHERE CompanyId = @CompanyId AND VoucherId = @VoucherId ORDER BY Version DESC;
GO
UPDATE dbo.Locations SET StateCode = '32';
INSERT INTO fin.AccountGroup VALUES (26, 7, 26, N'Sundry Creditors', 1), (8, 7, 8, N'Indirect Expenses', 0);
INSERT INTO fin.Ledger (LedgerId, CompanyId, GroupId, Name, IsSystem, StateCode) VALUES (24, 7, 26, N'Joseph Coatings', 0, '32'), (25, 7, 26, N'Main godown', 0, '33'), (26, 7, 8, N'Freight', 0, NULL), (27, 8, 26, N'Other tenant', 0, NULL);
SET IDENTITY_INSERT fin.Godown ON;
INSERT INTO fin.Godown (GodownId, CompanyId, LocationId, Name, Kind) VALUES (3, 7, 1, N'Back store', 2), (1, 7, 1, N'Main godown', 1), (2, 7, 2, N'Chalakudy store', 1), (9, 8, 9, N'Other', 1), (20, 7, 1, N'In transit', 9);
SET IDENTITY_INSERT fin.Godown OFF;
INSERT INTO fin.Item (ItemId, CompanyId, Kind, Name, BaseUnitId, MaintainStock, TrackBatch, TrackExpiry, TrackSerial, NegativeStock, IsActive) VALUES (11, 7, 1, N'Outdoor unit stand', 1, 1, 0, 0, 0, 1, 1), (12, 7, 1, N'Steel scrap', 1, 1, 0, 0, 0, 1, 1);
INSERT INTO fin.VoucherSeries SELECT t.T * 10 + l.L, 7, t.T, l.L, N'Main', CASE t.T WHEN 17 THEN N'JWO' ELSE N'JWI' END, NULL, N'/', 0, 0, 0, 'P,B,Y,M,N,S', 4, 1, 1, 1, 1, 1 FROM (VALUES (17), (18)) t (T) CROSS JOIN (VALUES (1), (2)) l (L);";

        internal static string Proc(string file, string name)
        {
            var sql = Project(file);
            var at = sql.IndexOf("CREATE OR ALTER PROCEDURE " + name, StringComparison.Ordinal);
            return sql[at..(sql.IndexOf("\nGO", at, StringComparison.Ordinal) + 4)];
        }

        [Fact]
        public async Task On_a_real_database_material_is_sent_used_lost_and_comes_back()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZJW_" + Guid.NewGuid().ToString("N")[..8];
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
                    Project("108_Finance_Branch_Transfer.sql"), Proc("110_Finance_One_Lock_Order.sql", "fin.sp_Books_Turn"), Project("112_Finance_Job_Work.sql"), Project("112_Finance_Job_Work.sql") })
                    await Exec(cs, sql);

                static string M(int no, int item, int qin, decimal rate, string extra = "", int godown = 3) => $"{{\"lineNo\":{no},\"locationId\":1,\"godownId\":{godown},\"itemId\":{item},\"date\":\"2026-04-01\",\"qtyIn\":{qin},\"qtyOut\":0,\"rate\":{rate}{extra}}}";
                static string Bought(decimal rate) => $"EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = 1, @SourceId = 101, @Moves = N'[{M(1, 5, 100, rate)},{M(2, 9, 5, 500, ",\"batchNo\":\"B1\",\"expiryDate\":\"2027-12-31\"")},{M(3, 4, 3, 1000, ",\"serials\":[\"A1\",\"A2\",\"A3\"]")}]'";
                await Exec(cs, "UPDATE fin.Voucher SET VoucherDate = '2026-04-01', VoucherTypeId = 2 WHERE VoucherId = 101;" + Bought(100));

                var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var (vouchers, finance, costing) = (DispatchProxy.Create<IFinanceVoucherService, On>(), DispatchProxy.Create<IFinanceService, On>(), new FinanceStockCostingService(h));
                var svc = new FinanceJobWorkService(h, vouchers, finance, costing, new FinanceGodownTransferService(h, vouchers, finance, costing), DispatchProxy.Create<IFinanceBomService, Never>());

                async Task<int> Yes(Task<ApiResponse<GodownTransferSavedDto>> work) { var r = await work; Assert.True(r.Success, r.Message); return r.Data!.VoucherId; }
                async Task<string> No(Task<ApiResponse<GodownTransferSavedDto>> work) { var r = await work; Assert.False(r.Success, r.Message); return r.Message!; }
                Task<ApiResponse<GodownTransferSavedDto>> Send(JobWorkDto j, string date = "2026-11-28", int at = 1) { j.VoucherDate = DateTime.Parse(date); return svc.Send(7, at, 5, null, j); }
                Task<ApiResponse<GodownTransferSavedDto>> Receive(int id, JobWorkReceiveDto r, string date = "2026-11-29", int at = 1) { r.VoucherDate = DateTime.Parse(date); return svc.Receive(7, at, 5, null, id, r, true); }
                Task<ApiResponse<GodownTransferSavedDto>> Cancel(int id, int version = 1, int at = 1) => svc.Cancel(7, at, 5, null, id, new() { Version = version, Reason = "Wrong" });
                async Task<JobWorkDto> Get(int id) => (await svc.Get(7, 1, id, true)).Data!;
                async Task<decimal> Held(int godown, int item) => Convert.ToDecimal(await One(cs, $"SELECT ISNULL(SUM(QtyIn - QtyOut), 0) FROM fin.StockMove WHERE CompanyId = 7 AND GodownId = {godown} AND ItemId = {item}"));
                async Task<decimal> Worth(int item) => Convert.ToDecimal(await One(cs, $"SELECT ISNULL(SUM(CASE WHEN QtyIn > 0 THEN Value ELSE -Value END), 0) FROM fin.StockMove WHERE CompanyId = 7 AND LocationId = 1 AND ItemId = {item}"));
                static JobWorkMaterialDto Ser(JobWorkMaterialDto m, string[]? used = null, string[]? back = null, string[]? lost = null) { m.UsedSerials = (used ?? Array.Empty<string>()).ToList(); m.BackSerials = (back ?? Array.Empty<string>()).ToList(); m.LostSerials = (lost ?? Array.Empty<string>()).ToList(); return m; }
                static StockJournalLineDto[] Stand(decimal qty) => new[] { Made(11, qty) };
                var nothing = Array.Empty<StockJournalLineDto>();

                // ── refused before anything is sent ─────
                Assert.Contains("Choose the job worker", await No(Send(new() { WorkerLedgerId = 26, GodownId = 3, Lines = { L(5, 1) } })));       // not a party
                Assert.Contains("Choose the job worker", await No(Send(new() { WorkerLedgerId = 27, GodownId = 3, Lines = { L(5, 1) } })));       // another tenant's
                Assert.Contains("Choose the godown", await No(Send(new() { WorkerLedgerId = 24, GodownId = 2, Lines = { L(5, 1) } })));           // another branch's
                Assert.Contains("In transit", await No(Send(new() { WorkerLedgerId = 24, GodownId = 20, Lines = { L(5, 1) } })));
                Assert.Contains("on two lines", await No(Send(Out(L(5, 1), L(5, 2)))));
                Assert.Contains("one serial number for each piece of Split AC", await No(Send(Out(L(4, 2, null, "A1")))));
                Assert.Contains("before the books start", await No(Send(Out(L(5, 1)), "2026-03-01")));
                var same = Out(L(5, 1)); (same.MakeItemId, same.MakeQty) = (5, 1);
                Assert.Contains("sent itself", await No(Send(same)));
                Assert.Equal(0, await One(cs, "SELECT COUNT(*) FROM fin.Godown WHERE Kind = 5"));                                                    // nothing was left behind

                // ── sent: the job worker gets a godown, the stock of the branch stays ─────
                var o = Out(L(5, 60), L(9, 2, "B1"), L(4, 2, null, "A1", "A2"));
                (o.MakeItemId, o.MakeQty) = (11, 20);
                var first = await Send(o);
                var a = await Yes(Task.FromResult(first));
                Assert.Contains("the material is with Joseph Coatings", first.Message);
                var j = await Get(a);
                Assert.Equal(("JWO/0001", 9000m, new DateTime(2027, 11, 28), "Outdoor unit stand"), (j.VoucherNo, j.Lines.Sum(l => l.Value), j.ReturnBy, j.MakeItem));
                var there = j.WorkerGodownId;
                Assert.Equal((40m, 60m, 2m, 2m), (await Held(3, 5), await Held(there, 5), await Held(there, 9), await Held(there, 4)));
                Assert.Equal((10000m, 0), (await Worth(5), await One(cs, "SELECT COUNT(*) FROM fin.MasterAudit WHERE Changes NOT LIKE '%Joseph Coatings%'")));
                var line = (await svc.List(7, 1, new() { State = 1, Search = "A2" }, true)).Data!;
                Assert.Equal((1, 1, 1, 3), (line.OpenChallans, line.Rows.Count, line.Rows[0].State, line.Rows[0].OpenLines));
                Assert.Null((await svc.List(7, 1, new(), false)).Data!.Rows[0].Value);
                Assert.False((await svc.Get(7, 2, a, true)).Success);                                                                              // not of this branch
                Assert.Contains("rate", (await svc.History(7, 1, a, true)).Data![0].Snapshot);
                Assert.DoesNotContain("rate", (await svc.History(7, 1, a, false)).Data![0].Snapshot);

                // nobody else takes goods out of it
                async Task<string> Refused(int godown) => (await Assert.ThrowsAsync<Microsoft.Data.SqlClient.SqlException>(() => Exec(cs, $"EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = 1, @SourceId = 102, @Moves = N'[{M(1, 5, 1, 1, "", godown)}]'"))).Message;
                Assert.Contains("Joseph Coatings is the stock at a job worker", await Refused(there));
                Assert.Contains("In transit is used by branch transfers only", await Refused(20));

                // ── what cannot be received ─────
                Assert.Contains("Relay: 65 NOS entered, only 60 NOS is with Joseph Coatings on JWO/0001", (await No(Receive(a, In(Stand(12), new[] { Mat(1, 61, 2, 2) })))).Replace("Compressor relay", "Relay"));
                Assert.Contains("before the challan date 28-11-2026", await No(Receive(a, In(Stand(1), new[] { Mat(1, 1) }), "2026-11-27")));
                Assert.Contains("no material is used", await No(Receive(a, In(Stand(1), Array.Empty<JobWorkMaterialDto>()))));
                Assert.Contains("nothing is received", await No(Receive(a, In(nothing, new[] { Mat(1, 1) }))));
                Assert.Contains("go into the finished goods", await No(Receive(a, In(nothing, new[] { Mat(1, 0, 1) }, Charge(10)))));
                Assert.Contains("under Back unused", await No(Receive(a, In(new[] { Made(5, 1) }, new[] { Mat(1, 1) }))));
                Assert.Contains("one serial number for each piece", await No(Receive(a, In(Stand(1), new[] { Mat(3, 1) }))));
                Assert.Contains("A3 of Split AC is not with", await No(Receive(a, In(Stand(1), new[] { Ser(Mat(3, 1), new[] { "A3" }) }))));
                Assert.Contains("not on JWO/0001", await No(Receive(a, In(Stand(1), new[] { Mat(9, 1) }))));
                Assert.Contains("more than the used material", await No(Receive(a, In(new[] { Made(11, 1), Made(12, 1, 999) }, new[] { Mat(1, 1) }))));
                Assert.Contains("Choose the challan", await No(Receive(a, In(Stand(1), new[] { Mat(1, 1) }), at: 2)));
                var into = In(Stand(1), new[] { Mat(1, 1) }); into.GodownId = there;
                Assert.Contains("Choose the godown the goods go into", await No(Receive(a, into)));

                // ── 12 of 20: 31 used, 4 back, 1 lost; charge 1,020, freight 150, scrap at 10 ─────
                var part = In(new[] { Made(11, 12), Made(12, 3, 10) }, new[] { Mat(1, 31, 4, 1), Ser(Mat(3, 1), new[] { "A1" }) }, Charge(1020), Charge(150, 2, "Freight"));
                var got = await Receive(a, part);
                Assert.Contains("JWI/0001 saved: JWO/0001 stays open.", got.Message);
                var g1 = await Yes(Task.FromResult(got));
                j = await Get(g1);                                                                                                               // the receipt opens its challan
                Assert.Equal((a, (int?)g1, 12m), (j.VoucherId, j.OpenReceiptId, j.MadeQty));
                Assert.Equal((31m, 4m, 1m, 24m), (j.Lines[0].Used, j.Lines[0].Back, j.Lines[0].Lost, j.Lines[0].Pending));
                Assert.Equal(new[] { "A2" }, j.Lines[2].OpenSerials);
                Assert.Equal((5240m, 30m), (j.Receipts[0].Lines[0].Value, j.Receipts[0].Lines[1].Value));                                         // 3,100 + 1,000 + 1,170 − 30
                Assert.Equal((4m, 12m, 24m, 40m, 1m), (await Held(1, 5), await Held(1, 11), await Held(there, 5), await Held(3, 5), await Held(there, 4)));
                Assert.Equal((6800m, 5240m, 2000m), (await Worth(5), await Worth(11), await Worth(4)));
                Assert.Equal(2, (await svc.List(7, 1, new(), true)).Data!.Rows[0].State);
                var rec = (await svc.List(7, 1, new() { Side = 2, Search = "JWO/0001" }, true)).Data!.Rows.Single();
                Assert.Equal(("JWI/0001", "JWO/0001", 12m, 5270m), (rec.VoucherNo, rec.ChallanNo, rec.Qty!.Value, rec.Value!.Value));

                // the purchase is corrected later: the challan keeps its value, the made goods cost more
                await Exec(cs, Bought(120));
                await costing.RunPending(7, 1, TimeSpan.FromSeconds(20));
                j = await Get(a);
                Assert.Equal((5860m, 6000m), (j.Receipts[0].Lines[0].Value, j.Lines[0].Value));                                                   // 31 × 20 more
                Assert.Equal(0, await One(cs, "SELECT COUNT(*) FROM fin.CostRecalcQueue"));
                Assert.Equal(0, await One(cs, "SELECT COUNT(*) FROM (SELECT b.ValueIn, (SELECT SUM(m.Value) FROM fin.StockMove m WHERE m.QtyIn > 0 AND m.LocationId = b.LocationId AND m.GodownId = b.GodownId AND m.ItemId = b.ItemId AND YEAR(m.MoveDate) * 100 + MONTH(m.MoveDate) = b.Ym) AS V FROM fin.StockMonthBalance b) x WHERE x.ValueIn <> ISNULL(x.V, 0)"));

                // ── the reports ─────
                var p = (await svc.Pending(7, 1, new(2026, 11, 30), null, true)).Data!.Rows;
                Assert.Equal("Compressor relay 60/31/4/1/24 2880|Samsung S26 2/0/0/0/2 1000|Split AC 2/1/0/0/1 1000", string.Join("|", p.Select(x => $"{x.ItemName} {x.Sent:0}/{x.Used:0}/{x.Back:0}/{x.Lost:0}/{x.Pending:0} {x.Value:0}")));
                Assert.Equal(2, p[0].Days);
                Assert.Equal(60m, (await svc.Pending(7, 1, new(2026, 11, 28), 24, false)).Data!.Rows[0].Pending);                                 // before the receipt
                Assert.Empty((await svc.Pending(7, 1, new(2026, 11, 27), null, true)).Data!.Rows);
                Assert.Empty((await svc.Pending(7, 2, new(2026, 11, 30), null, true)).Data!.Rows);
                var all = await Ledger(cs, 5, null);
                Assert.Equal("used by Joseph Coatings|lost at Joseph Coatings", string.Join("|", all.Where(n => n.Contains("Joseph"))));
                Assert.Equal("from Back store|used by Joseph Coatings|back unused from Joseph Coatings|lost at Joseph Coatings", string.Join("|", await Ledger(cs, 5, there)));
                Assert.Contains("sent to Joseph Coatings", await Ledger(cs, 5, 3));
                Assert.Contains("made by Joseph Coatings", await Ledger(cs, 11, null));
                Assert.Equal("5: 60/64/60/4", await Moved(cs, 5));

                // ── nothing before it is changed ─────
                j.Lines[0].Qty = 10;
                Assert.Contains("cannot be changed: goods are received against it (JWI/0001)", await No(Send(j)));
                Assert.Contains("Cancel the receipt JWI/0001 first", await No(Cancel(a)));
                var rest = In(Stand(8), new[] { Mat(1, 24), Mat(2, 0, 2), Ser(Mat(3, 0, 0, 1), lost: new[] { "A2" }) }, Charge(680));
                var done = await Receive(a, rest, "2026-11-30");
                Assert.Contains("JWO/0001 is closed", done.Message);
                Assert.Equal((0, 1), ((await svc.List(7, 1, new() { State = 1 }, true)).Data!.OpenChallans, (await svc.List(7, 1, new() { State = 2 }, true)).Data!.Rows.Count));
                Assert.Equal(0m, await Held(there, 5) + await Held(there, 9) + await Held(there, 4));
                Assert.Contains("only 0 NOS is with", await No(Receive(a, In(Stand(1), new[] { Mat(1, 1) }), "2026-11-30")));

                // the last receipt first
                Assert.Contains("Cancel the later receipt JWI/0002 first", await No(Cancel(g1)));
                Assert.Contains("not found in this branch", await No(Cancel(g1, at: 2)));
                await Yes(Cancel(done.Data!.VoucherId));
                await Yes(Cancel(g1));
                Assert.Equal((60m, 0m, 2m), (await Held(there, 5), await Held(1, 11), await Held(there, 4)));
                j = await Get(a);
                Assert.Equal((60m, "Wrong"), (j.Lines[0].Pending, j.Receipts[0].CancelReason));

                // changed while nothing is received: the number stays; another job worker with the name of a godown, in another state
                j.Lines = new() { L(5, 10) };
                (j.WorkerLedgerId, j.MakeItemId, j.ReturnKind) = (25, null, 2);
                var moved = await Send(j);
                Assert.Contains(moved.Data!.Warnings, w => w.Contains("another state"));
                j = await Get(a);
                Assert.Equal(("JWO/0001", 1200m, new DateTime(2029, 11, 28)), (j.VoucherNo, j.Lines.Single().Value, j.ReturnBy));
                Assert.Equal("Main godown (job worker)", await One(cs, $"SELECT Name FROM fin.Godown WHERE GodownId = {j.WorkerGodownId}"));
                Assert.Equal((0m, 90m), (await Held(there, 5), await Held(3, 5)));
                var old = In(Stand(1), new[] { Mat(1, 1) });
                Assert.Contains("Reload to see the latest", await No(Receive(a, old)));                                                            // the old copy was open
                await Exec(cs, "INSERT INTO fin.Setting VALUES (7, 0, 'Books.LockedUpTo', N'2026-11-28');");
                Assert.Contains("locked", await No(Cancel(a, 2)));
                Assert.Contains("locked", await No(Send(Out(L(5, 1)))));
                await Exec(cs, "DELETE FROM fin.Setting WHERE SettingKey = 'Books.LockedUpTo';");
                await Yes(Cancel(a, 2));
                Assert.Equal((100m, 5m, 3m), (await Held(3, 5), await Held(3, 9), await Held(3, 4)));
                Assert.Contains("already cancelled", await No(Cancel(a, 3)));
                await Yes(Send(Out(L(5, 5))));
                Assert.Equal(2, await One(cs, "SELECT COUNT(*) FROM fin.Godown WHERE Kind = 5"));                                                    // the godown is used again
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }

        /// <summary>Who the lines of the item ledger name, in November 2026.</summary>
        private static async Task<List<string>> Ledger(string cs, int item, int? godown)
        {
            await using var c = new Microsoft.Data.SqlClient.SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new Microsoft.Data.SqlClient.SqlCommand($"EXEC fin.sp_StockItemLedger @CompanyId = 7, @LocationId = 1, @ItemId = {item}, @From = '2026-11-01', @To = '2026-11-30', @GodownId = {godown?.ToString() ?? "NULL"}", c);
            await using var r = await cmd.ExecuteReaderAsync();
            await r.NextResultAsync();
            var names = new List<string>();
            while (await r.ReadAsync()) names.Add(r["PartyName"] as string ?? "");
            return names;
        }

        /// <summary>In, out and what of them only moved between godowns, as the Stock Summary gives them for November 2026.</summary>
        private static async Task<string> Moved(string cs, int item)
        {
            await using var c = new Microsoft.Data.SqlClient.SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new Microsoft.Data.SqlClient.SqlCommand("EXEC fin.sp_StockSummary @CompanyId = 7, @LocationId = 1, @From = '2026-11-01', @To = '2026-11-30'", c);
            await using var r = await cmd.ExecuteReaderAsync();
            decimal sentIn = 0, total = 0, sentOut = 0, back = 0;
            while (await r.ReadAsync())
            {
                if ((int)r["ItemId"] != item) continue;
                total += (decimal)r["MovedInQty"];
                if ((int)r["GodownId"] == 1) back += (decimal)r["MovedInQty"];
                else sentIn += (decimal)r["MovedInQty"];
                if ((int)r["GodownId"] == 3) sentOut += (decimal)r["MovedOutQty"];
            }
            return $"{item}: {sentIn:0}/{total:0}/{sentOut:0}/{back:0}";
        }
    }
}
