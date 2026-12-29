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
    /// <summary>Project Material (page 49): goods issued from stock to a project and taken back (ProjectDB 117, MainDB 136).</summary>
    public class ProjectMaterialTests
    {
        private static readonly DateTime Today = new(2026, 12, 29);
        private const string Script = "117_Finance_Project_Material.sql";

        // ── the cost ─────

        [Theory]
        [InlineData(StockCosting.Average)]
        [InlineData(StockCosting.Fifo)]
        public void Goods_go_out_at_cost_and_come_back_at_what_they_went_out_at(int costing)
        {
            var back = Move(5, 9, 2, 0, 1, ProjectMaterialRules.Return);
            back.FromMoveId = 2;
            var v = StockCosting.Values(costing, new[] { Move(1, 1, 10, 0, 1000), Move(2, 5, 0, 4, type: ProjectMaterialRules.Issue), Move(3, 7, 10, 0, 3000), back, Move(6, 10, 0, 18, type: 1) });
            Assert.Equal((400m, 200m), (v[2], v[5]));
            Assert.Equal(4000m - 400 + 200, v[6]);                                                  // nothing is left on an empty shelf
        }

        [Fact]
        public void On_one_day_goods_come_back_after_they_went_out()
        {
            Assert.Equal((3, 4), (StockCosting.DayRank(Move(1, 5, 0, 1, type: 21)), StockCosting.DayRank(Move(1, 5, 1, 0, type: 22))));
            var back = Move(1, 5, 1, 0, 1, 22);
            back.FromMoveId = 2;
            Assert.Equal(90m, StockCosting.Values(1, new[] { back, Move(2, 5, 0, 1, type: 21), Move(3, 5, 5, 0, 450) })[1]);
        }

        // ── the rules ─────

        private static ProjectMaterialLineDto L(int item, decimal qty, string? batch = null, params string[] serials) => new() { ItemId = item, ItemName = "Relay", Qty = qty, BatchNo = batch, Serials = serials.ToList() };
        private static ProjectMaterialLineDto R(int line, decimal qty, params string[] serials) => new() { IssueLineId = line, ItemName = "Relay", Qty = qty, Serials = serials.ToList() };
        private static ProjectMaterialDto D(params ProjectMaterialLineDto[] lines) => new() { VoucherDate = Today, FinProjectId = 3, GodownId = 3, HandledBy = "Anil Kumar", Lines = lines.ToList() };

        [Fact]
        public void An_issue_and_a_return_need_a_date_a_project_a_godown_and_quantities()
        {
            string? Check(Action<ProjectMaterialDto> change, bool back = false) { var d = D(back ? R(7, 1) : L(5, 1)); change(d); return ProjectMaterialRules.Prepare(d, back, Today); }
            Assert.Null(Check(_ => { }));
            Assert.Null(Check(_ => { }, true));
            Assert.Contains("date", Check(d => d.VoucherDate = null));
            Assert.Contains("issued on a future", Check(d => d.VoucherDate = Today.AddDays(1)));
            Assert.Contains("come back on a future", Check(d => d.VoucherDate = Today.AddDays(1), true));
            Assert.Contains("project", Check(d => d.FinProjectId = 0));
            Assert.Contains("leave", Check(d => d.GodownId = 0));
            Assert.Contains("go into", Check(d => d.GodownId = 0, true));
            Assert.Contains("at least one item", Check(d => d.Lines.Clear()));
            Assert.Contains("what came back", Check(d => d.Lines.Clear(), true));
            Assert.Contains("quantity of Relay", Check(d => d.Lines[0].Qty = 0));
            Assert.Contains("not found", Check(d => d.Lines[0].ItemId = 0));
            Assert.Contains("not found", Check(d => d.Lines[0].IssueLineId = null, true));
            Assert.Contains("ticked twice", Check(d => d.Lines[0].Serials = new() { "K1", " k1 " }));
            Assert.Contains("100 characters", Check(d => d.HandledBy = new string('a', 101)));
            Assert.Contains("200 characters", Check(d => d.Note = new string('a', 201)));
            var trimmed = D(L(5, 1, " B1 "));
            trimmed.HandledBy = "  ";
            ProjectMaterialRules.Prepare(trimmed, false, Today);
            Assert.Equal((null, "B1"), (trimmed.HandledBy, trimmed.Lines[0].BatchNo));
        }

        [Fact]
        public void Without_the_value_right_no_cost_is_sent_and_an_unknown_cost_is_told()
        {
            var d = D(L(5, 1), L(6, 1));
            (d.Lines[0].Value, d.Lines[0].UnitCost, d.Lines[1].ItemName) = (100, 100, "Sensor");
            Assert.StartsWith("Sensor: the cost is not known yet", Assert.Single(ProjectMaterialRules.IssueWarnings(d)));
            ProjectMaterialRules.HideCosts(d);
            Assert.All(d.Lines, l => Assert.True(l.Value == null && l.UnitCost == null));
        }

        [Fact]
        public void The_material_stands_beside_the_gross_profit_of_a_project()
        {
            var rows = new List<ProfitProjectRowDto> { new() { FinProjectId = 3, Name = "ABC Hospital AMC", Sales = 1000, Cost = 400 }, new() { FinProjectId = null, Sales = 50 } };
            ProjectMaterialRules.AddTo(rows, new[] { new ProjectMaterialCostRow { FinProjectId = 3, Material = 150 }, new() { FinProjectId = 4, Name = "New job", Material = 80 }, new() { FinProjectId = 5, Name = "All back", Material = 0 } });
            Assert.Equal((600m, 150m, 450m, 45.0m), (rows[0].Profit, rows[0].Material, rows[0].AfterMaterial, rows[0].AfterMargin));
            Assert.Equal((3, 0m), (rows.Count, rows[1].Material));
            Assert.Equal(("New job", 0m, -80m, null, true), (rows[2].Name, rows[2].Profit, rows[2].AfterMaterial, rows[2].AfterMargin, rows[2].NoCost));
        }

        [Fact]
        public void The_scripts_only_add_and_every_action_needs_its_right()
        {
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bUSE\s+\[|\bALTER\s+(COLUMN|TABLE)\b", RegexOptions.IgnoreCase), Project(Script));
            Assert.Contains($"(N'{FinanceProjectMaterialController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "136_Finance_Project_Material_Menu.sql"));
            Assert.Contains(@"Database\ProjectDB\" + Script, Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var rights = typeof(FinanceProjectMaterialController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly).ToDictionary(m => m.Name, m => m.GetCustomAttribute<MenuRightAttribute>());
            Assert.All(rights.Values, r => Assert.Equal(FinanceProjectMaterialController.Menu, r?.MenuPath));
            Assert.Equal((MenuRightKind.Save, MenuRightKind.Create, MenuRightKind.Delete), (rights["Save"]!.Right, rights["TakeBack"]!.Right, rights["Cancel"]!.Right));
            Assert.All(rights.Where(r => r.Key is not ("Save" or "TakeBack" or "Cancel")), r => Assert.Equal(MenuRightKind.View, r.Value!.Right));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_goods_go_to_a_project_and_come_back()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZPM_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, Schema);
                await Exec(cs, JobWorkTests.More);
                await Exec(cs, @"
ALTER TABLE fin.Ledger ADD Mobile VARCHAR(15);
ALTER TABLE fin.Item ADD ProductMasterId INT, ReorderLevel DECIMAL(18,4), MinOrderQty DECIMAL(18,4);
ALTER TABLE fin.VoucherItem ADD ItemId INT, Rate DECIMAL(18,4), DiscountPct DECIMAL(5,2) DEFAULT 0, ClosedQty DECIMAL(18,4) DEFAULT 0;
ALTER TABLE fin.Voucher ADD ClosedAt DATETIME2(0), SalesmanId INT;
ALTER TABLE fin.AccountGroup ADD Nature TINYINT, AffectsGrossProfit BIT;
CREATE TABLE fin.VoucherItemSerial (VoucherItemId INT, SerialNo NVARCHAR(60));
CREATE TABLE dbo.ProductMaster (ProductMasterId INT PRIMARY KEY, WarrantyMonths INT);
CREATE TABLE fin.Salesman (SalesmanId INT PRIMARY KEY, Name NVARCHAR(60));
CREATE TABLE fin.CostCentre (CostCentreId INT PRIMARY KEY, CompanyId INT, LocationId INT, Name NVARCHAR(100));
CREATE TABLE fin.Project (FinProjectId INT PRIMARY KEY, CompanyId INT, CostCentreId INT, LocationId INT, Name NVARCHAR(150), CustomerLedgerId INT, Status TINYINT, IsDefault BIT, IsActive BIT);
CREATE TABLE fin.Posting (PostingId INT IDENTITY PRIMARY KEY, CompanyId INT, LocationId INT, VoucherId INT, LedgerId INT, PostDate DATE, Debit DECIMAL(18,2), Credit DECIMAL(18,2), CostCentreId INT, FinProjectId INT);
CREATE TABLE fin.VoucherLedgerEntry (EntryId INT IDENTITY PRIMARY KEY, VoucherId INT, CompanyId INT, LineNum INT, LedgerId INT, DrCr CHAR(1), Amount DECIMAL(18,2), CostCentreId INT, FinProjectId INT);
CREATE TABLE fin.VoucherType (VoucherTypeId SMALLINT PRIMARY KEY, Name NVARCHAR(50), ShortCode VARCHAR(6), HasItems BIT, StockEffect TINYINT, PostsLedger BIT, IsGstDocument BIT, SortOrder INT);");
                var engine = Project("93_Finance_Stock_Engine.sql");
                await Exec(cs, engine[engine.IndexOf("IF OBJECT_ID('fin.StockMove') IS NULL", StringComparison.Ordinal)..engine.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Stock_SyncOpenings", StringComparison.Ordinal)]
                    .Split("/* ----").Where((_, i) => i < 2).Aggregate((a, b) => a + "/* ----" + b));
                foreach (var sql in new[] { Project("102_Finance_Stock_Summary.sql"), Project("104_Finance_Physical_Stock.sql"), Project("105_Finance_Godown_Transfer.sql"), Project("106_Finance_Stock_Journal.sql"),
                    Project("108_Finance_Branch_Transfer.sql"), JobWorkTests.Proc("110_Finance_One_Lock_Order.sql", "fin.sp_Books_Turn"), Project("112_Finance_Job_Work.sql"), Project("113_Finance_Batch_Expiry.sql"),
                    Project("114_Finance_Serial_Tracking.sql"), Project("115_Finance_Stock_Analysis.sql"), Project("116_Finance_Gross_Profit.sql"), Project(Script), Project(Script) })
                    await Exec(cs, sql);
                await Exec(cs, @"
INSERT INTO fin.Ledger (LedgerId, CompanyId, GroupId, Name, IsSystem) VALUES (40, 7, 26, N'ABC Hospital', 0);
INSERT INTO fin.CostCentre VALUES (1, 7, 1, N'Service'), (2, 7, 2, N'Service'), (9, 8, 9, N'Other');
INSERT INTO fin.Project VALUES (1, 7, 1, 1, N'General', NULL, 1, 1, 1), (3, 7, 1, 1, N'ABC Hospital AMC', 40, 1, 0, 1), (4, 7, 1, 1, N'Closed job', NULL, 2, 0, 1), (5, 7, 2, 2, N'Other branch job', NULL, 1, 0, 1), (9, 8, 9, 9, N'Other tenant job', NULL, 1, 0, 1);
INSERT INTO fin.VoucherSeries SELECT t.T * 10 + l.L, 7, t.T, l.L, N'Main', CASE t.T WHEN 21 THEN N'PMI' ELSE N'PMR' END, NULL, N'/', 0, 0, 0, 'P,B,Y,M,N,S', 4, 1, 1, 1, 1, 1 FROM (VALUES (21), (22)) t (T) CROSS JOIN (VALUES (1), (2)) l (L);
SET IDENTITY_INSERT fin.Voucher ON;
INSERT INTO fin.Voucher (VoucherId, CompanyId, LocationId, VoucherTypeId, VoucherNo, Status, VoucherDate) VALUES (202, 7, 1, 2, N'PI/2', 1, '2026-12-20');
SET IDENTITY_INSERT fin.Voucher OFF;
UPDATE fin.Voucher SET VoucherDate = '2026-04-01', VoucherTypeId = 2 WHERE VoucherId = 101;");
                static string M(int no, int item, int qin, decimal rate, string extra = "") => $"{{\"lineNo\":{no},\"locationId\":1,\"godownId\":3,\"itemId\":{item},\"date\":\"2026-04-01\",\"qtyIn\":{qin},\"qtyOut\":0,\"rate\":{rate}{extra}}}";
                static string Bought(decimal rate) => $"EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = 1, @SourceId = 101, @Moves = N'[{M(1, 5, 100, rate)},{M(2, 9, 5, 500, ",\"batchNo\":\"B1\",\"expiryDate\":\"2027-12-31\"")},{M(3, 4, 3, 1000, ",\"serials\":[\"A1\",\"A2\",\"A3\"]")}]'";
                await Exec(cs, Bought(100));

                var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var (vouchers, finance, costing) = (DispatchProxy.Create<IFinanceVoucherService, On>(), DispatchProxy.Create<IFinanceService, On>(), new FinanceStockCostingService(h));
                var svc = new FinanceProjectMaterialService(h, vouchers, finance, costing, new FinanceGodownTransferService(h, vouchers, finance, costing));
                var reports = new FinanceStockReportService(h, costing);

                async Task<int> Yes(Task<ApiResponse<GodownTransferSavedDto>> work) { var r = await work; Assert.True(r.Success, r.Message); return r.Data!.VoucherId; }
                async Task<string> No(Task<ApiResponse<GodownTransferSavedDto>> work) { var r = await work; Assert.False(r.Success, r.Message); return r.Message!; }
                Task<ApiResponse<GodownTransferSavedDto>> Issue(ProjectMaterialDto d, string date = "2026-11-28", int at = 1) { d.VoucherDate = DateTime.Parse(date); return svc.Issue(7, at, 5, null, d); }
                Task<ApiResponse<GodownTransferSavedDto>> Back(ProjectMaterialDto d, string date = "2026-11-29", int at = 1) { d.VoucherDate = DateTime.Parse(date); d.GodownId = d.GodownId == 3 ? 1 : d.GodownId; return svc.TakeBack(7, at, 5, null, d); }
                Task<ApiResponse<GodownTransferSavedDto>> Cancel(int id, int version = 1, int at = 1) => svc.Cancel(7, at, 5, null, id, new() { Version = version, Reason = "Wrong project" });
                async Task<ProjectMaterialDto> Get(int id) => (await svc.Get(7, 1, id, true)).Data!;
                async Task<decimal> Held(int godown, int item) => Convert.ToDecimal(await One(cs, $"SELECT ISNULL(SUM(QtyIn - QtyOut), 0) FROM fin.StockMove WHERE CompanyId = 7 AND GodownId = {godown} AND ItemId = {item}"));
                async Task<ProjectMaterialReportDto> Used(bool value = true, int at = 1) => (await svc.Report(7, at, new(2026, 11, 1), new(2026, 12, 31), null, value)).Data!;
                async Task Closed(bool closed) => await Exec(cs, $"UPDATE fin.Project SET Status = {(closed ? 2 : 1)} WHERE FinProjectId = 3");
                ProjectMaterialDto On(int project, params ProjectMaterialLineDto[] lines) { var d = D(lines); d.FinProjectId = project; return d; }
                ProjectMaterialDto From(int godown, params ProjectMaterialLineDto[] lines) { var d = D(lines); d.GodownId = godown; return d; }

                // ── refused: nothing is written ─────
                foreach (var other in new[] { 5, 9, 77 }) Assert.Contains("Choose a project of this branch", await No(Issue(On(other, L(5, 1)))));
                Assert.Contains("Closed job is closed", await No(Issue(On(4, L(5, 1)))));
                Assert.Contains("Choose the godown", await No(Issue(From(2, L(5, 1)))));                        // another branch's
                Assert.Contains("In transit", await No(Issue(From(20, L(5, 1)))));
                Assert.Contains("on two lines", await No(Issue(D(L(5, 1), L(5, 2)))));
                Assert.Contains("Choose the batch", await No(Issue(D(L(9, 1)))));
                Assert.Contains("one serial number for each piece", await No(Issue(D(L(4, 2, null, "A1")))));
                Assert.Contains("does not keep stock", await No(Issue(D(L(10, 1)))));
                Assert.Contains("Item not found", await No(Issue(D(L(8, 1)))));                                  // another tenant's
                Assert.Contains("before the books start", await No(Issue(D(L(5, 1)), "2026-03-01")));
                Assert.Equal(0, await One(cs, "SELECT COUNT(*) FROM fin.ProjectMaterial"));

                // ── issued at the cost of the stock ─────
                var first = await Issue(D(L(5, 40), L(9, 2, "B1"), L(4, 2, null, "A1", "A2")));
                Assert.Equal("PMI/0001 saved: issued to ABC Hospital AMC.", first.Message);
                Assert.Empty(first.Data!.Warnings);
                var a = await Yes(Task.FromResult(first));
                var d = await Get(a);
                Assert.Equal(("PMI/0001", 7000m, "ABC Hospital", "Anil Kumar", "Back store"), (d.VoucherNo, d.Lines.Sum(l => l.Value), d.CustomerName, d.HandledBy, d.Godown));
                Assert.Equal((new DateTime(2027, 12, 31), 2, 100m), (d.Lines[1].ExpiryDate, d.Lines[2].Serials.Count, d.Lines[0].UnitCost));
                Assert.Equal((60m, 3m, 1m), (await Held(3, 5), await Held(3, 9), await Held(3, 4)));
                Assert.Equal((0, 0m), (await One(cs, $"SELECT COUNT(*) FROM fin.Posting"), Convert.ToDecimal(await One(cs, $"SELECT Amount FROM fin.Voucher WHERE VoucherId = {a}"))));   // nothing is posted
                Assert.False((await svc.Get(7, 2, a, true)).Success);
                Assert.False((await svc.Get(8, 1, a, true)).Success);
                var hidden = (await svc.Get(7, 1, a, false)).Data!;
                Assert.All(hidden.Lines, l => Assert.True(l.Value == null && l.UnitCost == null));

                // the other pages name the project
                Assert.Equal("ABC Hospital AMC", (await reports.Serials(7, 1, new() { Find = "A1" })).Data!.Rows.Single().WhereName);
                Assert.Contains((await reports.Ledger(7, 1, 5, new() { From = new(2026, 11, 1), To = new(2026, 11, 30) }, true)).Data!.Rows, l => l.PartyName == "used by project ABC Hospital AMC");
                Assert.Equal(40m, (await reports.Movement(7, 1, new(2026, 12, 28), 90, true)).Data!.Rows.Single(r => r.ItemId == 5).WentOut);

                // ── what cannot come back ─────
                var open = (await svc.Open(7, 1, 3, true)).Data!;
                Assert.Equal(new[] { (5, 40m, 100m), (9, 2m, 500m), (4, 2m, 1000m) }, open.Select(o => (o.ItemId, o.Pending, o.UnitCost!.Value)));
                Assert.Equal(new[] { "A1", "A2" }, open[2].Serials);
                Assert.Empty((await svc.Open(7, 2, 3, true)).Data!);
                Assert.Null((await svc.Open(7, 1, 3, false)).Data![0].UnitCost);
                var (relay, phone, ac) = (open[0].IssueLineId, open[1].IssueLineId, open[2].IssueLineId);
                Assert.Contains("only 40 NOS of PMI/0001 can still come back", await No(Back(D(R(relay, 41)))));
                Assert.Contains("cannot come back before that", await No(Back(D(R(relay, 1)), "2026-11-27")));
                Assert.Contains("A3 is not with the project", await No(Back(D(R(ac, 1, "A3")))));
                Assert.Contains("one serial number for each piece", await No(Back(D(R(ac, 1)))));
                Assert.Contains("line is there twice", await No(Back(D(R(relay, 1), R(relay, 1)))));
                Assert.Contains("Reload", await No(Back(On(1, R(relay, 1)))));                                    // not a line of that project
                Assert.Contains("Choose the godown", await No(Back(From(2, R(relay, 1)))));

                // ── taken back, also from a closed project, into another godown ─────
                await Closed(true);
                Assert.Contains("is closed", await No(Issue(D(L(5, 1)))));
                var more = D(L(5, 41), L(9, 2, "B1"), L(4, 2, null, "A1", "A2")); (more.VoucherId, more.Version) = (a, 1);
                Assert.Contains("not more of", await No(Issue(more)));                                            // an edit is no way around it
                var b = await Yes(Back(D(R(relay, 10), R(phone, 1), R(ac, 1, "A2"))));
                await Closed(false);
                var ret = await Get(b);
                Assert.Equal(("PMR/0001", 2, 2500m, "PMI/0001", "Main godown"), (ret.VoucherNo, ret.Kind, ret.Lines.Sum(l => l.Value), ret.Lines[0].IssueNo, ret.Godown));
                Assert.Equal((10m, 1m, 1m), (await Held(1, 5), await Held(1, 9), await Held(1, 4)));
                d = await Get(a);
                Assert.Equal((10m, "PMR/0001"), (d.Lines[0].Back, d.Returns.Single().VoucherNo));
                Assert.Contains("A2 is not with the project", await No(Back(D(R(ac, 1, "A2")))));
                Assert.Contains("only 30 NOS", await No(Back(D(R(relay, 31)))));
                Assert.Equal("A1", (await svc.Open(7, 1, 3, true)).Data!.Single(o => o.IssueLineId == ac).Serials.Single());

                var list = (await svc.List(7, 1, new(), true)).Data!;
                Assert.Equal((1, 7000m, true, "Compressor relay, Samsung S26, Split AC"), (list.Vouchers, list.Value, list.Rows[0].PartBack, list.Rows[0].Items));
                Assert.Equal((2, 4500m), ((await svc.List(7, 1, new() { Kind = 0 }, true)).Data!.Vouchers, (await svc.List(7, 1, new() { Kind = 0 }, true)).Data!.Value));
                Assert.Equal((30m, 3000m), ((await svc.List(7, 1, new() { Kind = 0, ItemId = 5 }, true)).Data!.Rows.Sum(r => r.Kind == 1 ? r.Qty : -r.Qty), (await svc.List(7, 1, new() { Kind = 0, ItemId = 5 }, true)).Data!.Value));
                Assert.Equal((null, null), ((await svc.List(7, 1, new(), false)).Data!.Value, (await svc.List(7, 1, new(), false)).Data!.Rows[0].Value));
                Assert.Empty((await svc.List(7, 1, new() { ProjectId = 1 }, true)).Data!.Rows);
                Assert.Single((await svc.List(7, 1, new() { Search = "A1" }, true)).Data!.Rows);
                Assert.Empty((await svc.List(7, 2, new() { Kind = 0 }, true)).Data!.Rows);

                // ── the purchase is corrected later: the project, and what came back, cost more ─────
                await Exec(cs, Bought(120));
                await costing.RunPending(7, 1, TimeSpan.FromSeconds(20));
                Assert.Equal((4800m, 1200m), ((await Get(a)).Lines[0].Value, (await Get(b)).Lines[0].Value));
                var report = await Used();
                Assert.Equal((1, 1), (report.Issues, report.Returns));
                Assert.Equal(new[] { (5, 40m, 10m, 3600m), (4, 2m, 1m, 1000m), (9, 2m, 1m, 500m) }, report.Rows.Select(r => (r.ItemId, r.Issued, r.Back, r.IssuedValue!.Value - r.BackValue!.Value)));
                Assert.All((await Used(false)).Rows, r => Assert.True(r.IssuedValue == null && r.BackValue == null));
                Assert.Empty((await Used(at: 2)).Rows);
                Assert.Equal(5100m, (await svc.Projects(7, 1, true)).Data!.Single(p => p.FinProjectId == 3).Value);
                Assert.Equal(new[] { "ABC Hospital AMC", "Closed job" }, (await svc.Projects(7, 1, true)).Data!.Select(p => p.Name));      // General has no material
                var stock = (await reports.Summary(7, 1, new() { From = new(2026, 11, 1), To = new(2026, 12, 28) }, true)).Data!;
                Assert.Equal(12000m + 2500 + 3000 - 5100, stock.Items.Sum(i => i.CloseValue));                                         // stock and projects are the purchases
                var profit = (await reports.GrossProfit(7, 1, new() { From = new(2026, 11, 1), To = new(2026, 12, 28), View = "project" })).Data!;
                Assert.Equal((5100m, -5100m, 0m), (profit.Projects!.Single().Material, profit.Projects!.Single().AfterMaterial, profit.Totals.Cost));

                // ── an issue something came back from stays as it is ─────
                Assert.Contains("goods came back from it (PMR/0001)", await No(Issue(d)));
                Assert.Contains("Cancel PMR/0001 first", await No(Cancel(a)));
                Assert.Contains("not found in this branch", await No(Cancel(b, at: 2)));
                await Yes(Cancel(b));
                Assert.Equal((0m, 40m), (await Held(1, 5), (await svc.Open(7, 1, 3, true)).Data![0].Pending));

                // changed: the number stays, the old copy is refused
                d = await Get(a);
                (d.Lines, d.Note) = (new() { L(5, 25) }, "Panel wiring");
                await Yes(Issue(d));
                Assert.Contains("Reload to see the latest", await No(Issue(d)));
                d = await Get(a);
                Assert.Equal(("PMI/0001", 2, 3000m, 75m, 3m), (d.VoucherNo, d.Version, d.Lines.Single().Value, await Held(3, 5), await Held(3, 4)));
                Assert.Equal(3, (await Get(b)).Lines.Count);                                                      // the cancelled return can still be read
                var history = (await svc.History(7, 1, a)).Data!;
                Assert.Equal(2, history.Count);
                Assert.Contains("Panel wiring", history[0].Snapshot);
                Assert.DoesNotMatch("(?i)cost|rate|value", history[0].Snapshot);                              // it is shown without the value right too
                Assert.False((await svc.History(7, 2, a)).Success);

                // locked books, then cancelled
                await Exec(cs, "INSERT INTO fin.Setting VALUES (7, 0, 'Books.LockedUpTo', N'2026-11-28');");
                Assert.Contains("locked", await No(Issue(D(L(5, 1)))));
                Assert.Contains("locked", await No(Issue(d, "2026-12-01")));
                Assert.Contains("locked", await No(Cancel(a, 2)));
                await Exec(cs, "DELETE FROM fin.Setting WHERE SettingKey = 'Books.LockedUpTo';");
                await Yes(Cancel(a, 2));
                Assert.Contains("already cancelled", await No(Cancel(a, 3)));
                Assert.Contains("cancelled issue cannot be changed", await No(Issue(d)));
                Assert.Equal((100m, 5m, 3m, 0), (await Held(3, 5), await Held(3, 9), await Held(3, 4), (await Used()).Rows.Count));
                Assert.Equal((0, 1), ((await svc.List(7, 1, new(), true)).Data!.Rows.Count, (await svc.List(7, 1, new() { ShowCancelled = true }, true)).Data!.Rows.Count));

                // ── goods whose purchase is not entered yet: told, and costed when it is ─────
                var none = await Issue(D(L(6, 2)), "2026-12-10");
                Assert.Contains(none.Data!.Warnings, w => w.StartsWith("Never moved: the cost is not known yet"));
                Assert.True((await Used()).Rows.Single().NoCost);
                await Exec(cs, $"EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = 1, @SourceId = 202, @Moves = N'[{M(1, 6, 5, 300).Replace("2026-04-01", "2026-12-20")}]'");
                Assert.Equal((600m, false), ((await Used()).Rows.Single().IssuedValue, (await Used()).Rows.Single().NoCost));
                Assert.Equal(0, await One(cs, "SELECT COUNT(*) FROM fin.CostRecalcQueue"));
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
