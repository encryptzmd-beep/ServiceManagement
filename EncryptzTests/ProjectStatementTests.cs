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
using static EncryptzTests.StockCountTests;

namespace EncryptzTests
{
    /// <summary>Finance › Reports › Project Statement (page 50) and the project of a purchase (ProjectDB 118, MainDB 137).</summary>
    public class ProjectStatementTests
    {
        private const string Script = "118_Finance_Project_Statement.sql";

        [Theory]
        [InlineData(1000, 400, 100, 300, 200, 20.0)]
        [InlineData(0, 0, 80, 20, -100, null)]          // nothing earned yet: no percent
        [InlineData(300, 400, 0, 0, -100, -33.3)]
        public void Profit_is_the_income_less_goods_material_and_expenses(double income, double goods, double material, double expenses, double profit, double? margin)
        {
            var f = new ProjectFiguresDto { Income = (decimal)income, Goods = (decimal)goods, Material = (decimal)material, Expenses = (decimal)expenses };
            Assert.Equal(((decimal)profit, (decimal?)margin), (f.Profit, f.Margin));
        }

        [Fact]
        public void The_total_of_the_lines_is_by_section()
        {
            var t = ProjectStatementRules.Total(new ProjectStatementLineDto[] { new() { Section = 1, Amount = 500 }, new() { Section = 1, Amount = -100 }, new() { Section = 2, Amount = 50 }, new() { Section = 4, Amount = 30 }, new() { Section = 3, Amount = 20 } });
            Assert.Equal((400m, 50m, 20m, 30m, 300m), (t.Income, t.Goods, t.Material, t.Expenses, t.Profit));
        }

        [Fact]
        public void The_projects_and_the_line_asked_for_are_checked()
        {
            Assert.Equal(new[] { 3, 7, 0 }, ProjectStatementRules.Projects(" 3,7,3,0 ")!);
            Assert.Empty(ProjectStatementRules.Projects(null)!);
            foreach (var bad in new[] { "3,x", "-1", "1;2", "1,2,3,4,5,6" }) Assert.Null(ProjectStatementRules.Projects(bad));
            Assert.Null(ProjectStatementRules.Line(new() { Section = 4, Kind = "L", RefId = 9 }));
            foreach (var bad in new ProjectStatementQueryDto[] { new(), new() { Section = 5, Kind = "L", RefId = 1 }, new() { Section = 1, Kind = "X", RefId = 1 }, new() { Section = 1, Kind = "L" } }) Assert.NotNull(ProjectStatementRules.Line(bad));
        }

        [Fact]
        public void The_scripts_only_add_and_the_page_needs_its_right()
        {
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bUSE\s+\[|\bALTER\s+(COLUMN|TABLE)\b", RegexOptions.IgnoreCase), Project(Script));
            Assert.DoesNotContain("PROCEDURE fin.sp_Purchase_Save", Project(Script));
            Assert.Contains($"(N'{FinanceProjectStatementController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "137_Finance_Project_Statement_Menu.sql"));
            Assert.Contains(@"Database\ProjectDB\" + Script, Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var methods = typeof(FinanceProjectStatementController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly);
            Assert.Equal(3, methods.Length);
            Assert.All(methods, m => Assert.Equal((FinanceProjectStatementController.Menu, MenuRightKind.View), (m.GetCustomAttribute<MenuRightAttribute>()!.MenuPath, m.GetCustomAttribute<MenuRightAttribute>()!.Right)));
            Assert.NotNull(typeof(FinancePurchaseController).GetMethod("Projects")!.GetCustomAttribute<MenuRightAttribute>());
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_the_statement_brings_a_project_together()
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
                await Exec(cs, JobWorkTests.More);
                await Exec(cs, @"
ALTER TABLE fin.Ledger ADD Mobile VARCHAR(15);
ALTER TABLE fin.Item ADD ProductMasterId INT, ReorderLevel DECIMAL(18,4), MinOrderQty DECIMAL(18,4);
ALTER TABLE fin.VoucherItem ADD ItemId INT, Rate DECIMAL(18,4), DiscountPct DECIMAL(5,2) DEFAULT 0, ClosedQty DECIMAL(18,4) DEFAULT 0;
ALTER TABLE fin.Voucher ADD ClosedAt DATETIME2(0), SalesmanId INT, ItemLedgerId INT;
ALTER TABLE fin.VoucherItem ADD ChargeShare DECIMAL(18,2);
CREATE TABLE fin.VoucherCharge (VoucherId INT, LineNum INT, LedgerId INT, Amount DECIMAL(18,2), AddToCost BIT);
CREATE TABLE fin.LedgerOpening (LedgerId INT, LocationId INT, CompanyId INT, Amount DECIMAL(18,2), DrCr CHAR(1));
CREATE TABLE fin.OpeningSplit (CompanyId INT, LocationId INT, LedgerId INT, CostCentreId INT, FinProjectId INT, Amount DECIMAL(18,2), DrCr CHAR(1));
CREATE TABLE fin.FinancialYear (CompanyId INT, Name VARCHAR(9), StartDate DATE, EndDate DATE, IsBooksStartYear BIT);
CREATE TABLE fin.BillAllocation (AllocationId INT, VoucherId INT, AllocType TINYINT, DrCr CHAR(1), Amount DECIMAL(18,2), AgainstAllocationId INT);
ALTER TABLE fin.AccountGroup ADD Nature TINYINT, AffectsGrossProfit BIT;
CREATE TABLE fin.VoucherItemSerial (VoucherItemId INT, SerialNo NVARCHAR(60));
CREATE TABLE dbo.ProductMaster (ProductMasterId INT PRIMARY KEY, WarrantyMonths INT);
CREATE TABLE fin.Salesman (SalesmanId INT PRIMARY KEY, Name NVARCHAR(60));
CREATE TABLE fin.CostCentre (CostCentreId INT PRIMARY KEY, CompanyId INT, LocationId INT, Name NVARCHAR(100), IsDefault BIT);
CREATE TABLE fin.Project (FinProjectId INT PRIMARY KEY, CompanyId INT, CostCentreId INT, LocationId INT, Name NVARCHAR(150), CustomerLedgerId INT, Status TINYINT, IsDefault BIT, IsActive BIT, StartDate DATE, EndDate DATE);
CREATE TABLE fin.Posting (PostingId INT IDENTITY PRIMARY KEY, CompanyId INT, LocationId INT, VoucherId INT, LedgerId INT, PostDate DATE, Debit DECIMAL(18,2), Credit DECIMAL(18,2), CostCentreId INT, FinProjectId INT);
CREATE TABLE fin.VoucherLedgerEntry (EntryId INT IDENTITY PRIMARY KEY, VoucherId INT, CompanyId INT, LineNum INT, LedgerId INT, DrCr CHAR(1), Amount DECIMAL(18,2), CostCentreId INT, FinProjectId INT);
CREATE TABLE fin.VoucherType (VoucherTypeId SMALLINT PRIMARY KEY, Name NVARCHAR(50), ShortCode VARCHAR(6), HasItems BIT, StockEffect TINYINT, PostsLedger BIT, IsGstDocument BIT, SortOrder INT);");
                var engine = Project("93_Finance_Stock_Engine.sql");
                await Exec(cs, engine[engine.IndexOf("IF OBJECT_ID('fin.StockMove') IS NULL", StringComparison.Ordinal)..engine.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Stock_SyncOpenings", StringComparison.Ordinal)]
                    .Split("/* ----").Where((_, i) => i < 2).Aggregate((a, b) => a + "/* ----" + b));
                foreach (var sql in new[] { Project("102_Finance_Stock_Summary.sql"), Project("104_Finance_Physical_Stock.sql"), Project("105_Finance_Godown_Transfer.sql"), Project("106_Finance_Stock_Journal.sql"),
                    Project("108_Finance_Branch_Transfer.sql"), JobWorkTests.Proc("110_Finance_One_Lock_Order.sql", "fin.sp_Books_Turn"), Project("112_Finance_Job_Work.sql"), Project("113_Finance_Batch_Expiry.sql"),
                    Project("114_Finance_Serial_Tracking.sql"), Project("115_Finance_Stock_Analysis.sql"), Project("116_Finance_Gross_Profit.sql"), Project("117_Finance_Project_Material.sql"), Project(Script), Project(Script) })
                    await Exec(cs, sql);
                await Exec(cs, @"
UPDATE fin.AccountGroup SET Nature = CASE GroupId WHEN 8 THEN 4 ELSE 2 END;
INSERT INTO fin.AccountGroup (GroupId, CompanyId, Name, LedgerKind, Nature, AffectsGrossProfit) VALUES (50, 7, N'Sales Accounts', 0, 3, 1), (52, 7, N'Purchase Accounts', 0, 4, 1);
INSERT INTO fin.Ledger (LedgerId, CompanyId, GroupId, Name, IsSystem, SystemKey, IsBillWise) VALUES (40, 7, 26, N'ABC Hospital', 0, NULL, 1), (41, 7, 26, N'Mary Thomas Clinic', 0, NULL, 0), (60, 7, 50, N'Sales', 1, 'SALES', 0), (62, 7, 52, N'Purchase', 1, 'PURCHASE', 0), (63, 7, 8, N'Wages', 0, NULL, 0);
INSERT INTO fin.FinancialYear VALUES (7, '2026-27', '2026-04-01', '2027-03-31', 1), (8, '2026-27', '2026-04-01', '2027-03-31', 1);
INSERT INTO fin.CostCentre VALUES (1, 7, 1, N'General', 1), (3, 7, 1, N'Service', 0), (4, 7, 1, N'Dubai', 0), (2, 7, 2, N'General', 1), (9, 8, 9, N'Other', 1);
INSERT INTO fin.Project VALUES (1, 7, 1, 1, N'General', NULL, 1, 1, 1, NULL, NULL), (3, 7, 3, 1, N'ABC Hospital AMC', 40, 1, 0, 1, '2026-10-01', '2027-09-30'), (4, 7, 1, 1, N'Closed job', NULL, 2, 0, 1, NULL, NULL), (5, 7, 2, 2, N'Other branch job', NULL, 1, 0, 1, NULL, NULL), (9, 8, 9, 9, N'Other tenant job', NULL, 1, 0, 1, NULL, NULL);
INSERT INTO fin.VoucherSeries SELECT t.T * 10 + 1, 7, t.T, 1, N'Main', CASE t.T WHEN 21 THEN N'PMI' ELSE N'PMR' END, NULL, N'/', 0, 0, 0, 'P,B,Y,M,N,S', 4, 1, 1, 1, 1, 1 FROM (VALUES (21), (22)) t (T);
INSERT INTO fin.VoucherType (VoucherTypeId, Name) SELECT x.I, x.N FROM (VALUES (1, N'Sales Invoice'), (2, N'Purchase'), (4, N'Payment'), (7, N'Sales Return'), (8, N'Purchase Return')) x (I, N) WHERE NOT EXISTS (SELECT 1 FROM fin.VoucherType t WHERE t.VoucherTypeId = x.I);
SET IDENTITY_INSERT fin.Voucher ON;
INSERT INTO fin.Voucher (VoucherId, CompanyId, LocationId, VoucherTypeId, VoucherNo, SeqNo, Status, PartyLedgerId, VoucherDate) VALUES
 (201, 7, 1, 2, N'PI/1', 1, 1, 24, '2026-11-01'), (208, 7, 1, 8, N'PR/1', 1, 1, 24, '2026-11-20'), (301, 7, 1, 1, N'INV/1', 1, 1, 40, '2026-12-04'), (302, 7, 1, 1, N'INV/2', 2, 1, 41, '2026-12-05'),
 (304, 7, 1, 1, N'INV/4', 4, 1, 41, '2026-12-06'), (306, 7, 1, 7, N'CN/1', 1, 1, 40, '2026-12-20'), (401, 7, 1, 4, N'PAY/1', 1, 1, NULL, '2026-12-10'), (309, 7, 2, 1, N'INV/9', 1, 1, 41, '2026-12-10');
SET IDENTITY_INSERT fin.Voucher OFF;
INSERT INTO fin.VoucherItem (VoucherItemId, CompanyId, VoucherId, LineNum, ItemId, Qty, Factor, Taxable, StockValue, SourceItemId) VALUES
 (1, 7, 201, 1, 5, 100, 1, 10000, 10500, NULL), (2, 7, 201, 2, 10, 1, 1, 2000, NULL, NULL),     -- goods with their freight, and a service
 (3, 7, 208, 1, 10, 1, 1, 500, NULL, 2), (4, 7, 301, 1, 5, 10, 1, 1500, NULL, NULL), (5, 7, 301, 2, 10, 1, 1, 400, NULL, NULL),
 (6, 7, 302, 1, 5, 5, 1, 900, NULL, NULL), (7, 7, 304, 1, 6, 2, 1, 700, NULL, NULL), (8, 7, 306, 1, 5, 2, 1, 300, NULL, 4), (9, 7, 309, 1, 10, 1, 1, 55, NULL, NULL);
INSERT INTO fin.VoucherCharge VALUES (201, 1, 26, 500, 1), (201, 2, 26, 300, 0);                 -- 500 in the cost of the goods, 300 not
INSERT INTO fin.Posting (CompanyId, LocationId, VoucherId, LedgerId, PostDate, Debit, Credit, CostCentreId, FinProjectId) VALUES
 (7, 1, 201, 62, '2026-11-01', 12000, 0, NULL, NULL), (7, 1, 201, 26, '2026-11-01', 800, 0, NULL, NULL), (7, 1, 201, 24, '2026-11-01', 0, 12800, NULL, NULL), (7, 1, 208, 62, '2026-11-20', 0, 500, NULL, NULL), (7, 1, 208, 24, '2026-11-20', 500, 0, NULL, NULL),
 (7, 1, 301, 60, '2026-12-04', 0, 1900, NULL, NULL), (7, 1, 302, 60, '2026-12-05', 0, 900, NULL, NULL), (7, 1, 304, 60, '2026-12-06', 0, 700, NULL, NULL), (7, 1, 306, 60, '2026-12-20', 300, 0, NULL, NULL),
 (7, 1, 401, 63, '2026-12-10', 1000, 0, 3, 3), (7, 1, 401, 63, '2026-12-10', 500, 0, 4, NULL), (7, 2, 309, 60, '2026-12-10', 0, 55, NULL, NULL);
INSERT INTO fin.LedgerOpening VALUES (63, 1, 7, 200, 'D');
INSERT INTO fin.OpeningSplit VALUES (7, 1, 63, 3, 3, 150, 'D');
INSERT INTO fin.BillAllocation VALUES (1, 301, 2, 'D', 1900, NULL), (2, 401, 1, 'C', 500, 1);");
                static string M(string date, decimal qin, decimal qout, int item = 5, string rate = "null") => $"{{\"lineNo\":1,\"locationId\":1,\"godownId\":3,\"itemId\":{item},\"date\":\"{date}\",\"qtyIn\":{qin},\"qtyOut\":{qout},\"rate\":{rate}}}";
                Task Write(int voucher, string move) => Exec(cs, $"EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = 1, @SourceId = {voucher}, @Moves = N'[{move}]'");
                await Write(201, M("2026-11-01", 100, 0, rate: "105"));
                await Write(301, M("2026-12-04", 0, 10));
                await Write(302, M("2026-12-05", 0, 5));
                await Write(304, M("2026-12-06", 0, 2, 6));
                await Write(306, M("2026-12-20", 2, 0, rate: "105"));

                var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var costing = new FinanceStockCostingService(h);
                var svc = new FinanceProjectStatementService(h, costing);
                Task SetProject(int voucher, int? project, int branch = 1) => Exec(cs, $"EXEC fin.sp_Voucher_SetProject 7, {branch}, {voucher}, {(project?.ToString() ?? "NULL")}");

                // ── the project of a purchase: open and of the branch; its return takes it over ─────
                foreach (var bad in new[] { 4, 5, 9, 77 }) await Assert.ThrowsAsync<SqlException>(() => SetProject(201, bad));
                await Assert.ThrowsAsync<SqlException>(() => SetProject(201, 3, 2));
                foreach (var v in new[] { 201, 301 }) await SetProject(v, 3);
                foreach (var v in new[] { 208, 306 }) await SetProject(v, null);
                Assert.Equal(new object?[] { 3, 3 }, new[] { await One(cs, "SELECT FinProjectId FROM fin.Voucher WHERE VoucherId = 208"), await One(cs, "SELECT FinProjectId FROM fin.Voucher WHERE VoucherId = 306") });
                Assert.Equal(0, await One(cs, "SELECT COUNT(*) FROM fin.Posting WHERE LedgerId = 24 AND FinProjectId IS NOT NULL"));      // not on the supplier

                // ── goods issued to the project ─────
                var (vouchers, finance) = (DispatchProxy.Create<IFinanceVoucherService, On>(), DispatchProxy.Create<IFinanceService, On>());
                var material = new FinanceProjectMaterialService(h, vouchers, finance, costing, new FinanceGodownTransferService(h, vouchers, finance, costing));
                var issue = await material.Issue(7, 1, 5, null, new() { VoucherDate = new(2026, 11, 28), FinProjectId = 3, GodownId = 3, Lines = new() { new() { ItemId = 5, Qty = 4 } } });
                Assert.True(issue.Success, issue.Message);

                ProjectStatementQueryDto Q(string from = "2026-04-01", string? projects = null, int? cc = null, int? section = null, string? kind = null, int? refId = null)
                    => new() { From = DateTime.Parse(from), To = new(2026, 12, 28), Projects = projects, CostCentreId = cc, Section = section, Kind = kind, RefId = refId };
                static (decimal, decimal, decimal, decimal) F(ProjectFiguresDto f) => (f.Income, f.Goods, f.Material, f.Expenses);

                // ── the list: each project in its cost centre, the rest for no project ─────
                var list = (await svc.List(7, 1, Q())).Data!;
                ProjectStatementRowDto Row(int project, int cc) => list.Rows.Single(r => r.FinProjectId == project && r.CostCentreId == cc);
                Assert.Equal(3, list.Rows.Count);
                Assert.Equal((1600m, 840m, 420m, 2950m), F(Row(3, 3)));                       // expenses: 2,000 service − 500 back + 300 freight + 1,000 wages + 150 opening
                Assert.Equal((900m, 525m, 0m, 50m), F(Row(0, 1)));                            // the rest of the opening
                Assert.Equal((0m, 0m, 0m, 500m), F(Row(0, 4)));                               // on the cost centre itself
                Assert.Equal((2500m, 1365m, 420m, 3500m), F(list.Total));
                Assert.Equal(new[] { "ABC Hospital AMC", "Closed job" }, list.Projects.Select(p => p.Name));
                Assert.Equal(("ABC Hospital", 3, true, false), (list.Projects[0].CustomerName, list.Projects[0].CostCentreId, list.Projects[0].IsOpen, list.Projects[1].IsOpen));
                Assert.Equal("General", list.CostCentres.Single(c => c.IsDefault).Name);
                var left = Assert.Single(list.LeftOut);
                Assert.Equal(("INV/4", 700m, "Never moved"), (left.VoucherNo, left.Sales, left.Items));
                var profit = (await new FinanceStockReportService(h, costing).GrossProfit(7, 1, new() { From = new(2026, 4, 1), To = new(2026, 12, 28), View = "project" })).Data!;
                Assert.Equal((profit.Totals.Cost, 1600m), (list.Total.Goods, profit.Projects!.Single(p => p.FinProjectId == 3).Sales));

                // the opening only with the day the books start; the whole project from that day to today
                Assert.Equal(2800m, (await svc.List(7, 1, Q("2026-11-01"))).Data!.Rows.Single(r => r.FinProjectId == 3).Expenses);
                var whole = (await svc.List(7, 1, new() { Whole = true })).Data!;
                Assert.Equal((new DateTime(2026, 4, 1), true), (whole.From, whole.To >= new DateTime(2026, 7, 1)));

                // ── one project ─────
                var st = (await svc.Statement(7, 1, Q(projects: "3"))).Data!;
                Assert.Equal(F(Row(3, 3)), F(st.Total));
                Assert.Equal(new[] { (1, "L", 60, 1600m, 2), (2, "G", 0, 840m, 2), (3, "I", 5, 420m, 1), (4, "I", 10, 1500m, 2), (4, "L", 63, 1150m, 1), (4, "L", 26, 300m, 1) }, st.Lines.Select(l => (l.Section, l.Kind, l.RefId, l.Amount, l.Vouchers)));
                Assert.Equal((4m, "NOS", "PMI/0001", "PAY/1", null), (st.Lines[2].Qty, st.Lines[2].UnitSymbol, st.Lines[2].VoucherNo, st.Lines[4].VoucherNo, st.Lines[0].VoucherNo));
                Assert.Equal(new[] { (202604, 0m, 150m), (202611, 0m, 2220m), (202612, 1600m, 1840m) }, st.Months.Select(m => (m.Ym, m.Income, m.Cost)));
                Assert.Equal((1, 1400m), (Assert.Single(st.Bills).Invoices, st.Bills[0].Due));
                await SetProject(302, 3);                                                                        // a customer that is not kept bill by bill
                Assert.Null((await svc.Statement(7, 1, Q(projects: "3"))).Data!.Bills.Single().Due);
                await SetProject(302, null);

                // ── several, none, a cost centre ─────
                var both = (await svc.Statement(7, 1, Q(projects: "3,0"))).Data!;
                Assert.Equal(F(list.Total), F(both.Total));
                Assert.Equal(new[] { 0, 3 }, both.Lines.Where(l => l.RefId == 60).Select(l => l.FinProjectId).Order());
                Assert.Equal((900m, 525m, 0m, 550m), F((await svc.Statement(7, 1, Q(projects: "0"))).Data!.Total));
                Assert.Equal((0m, 0m, 0m, 500m), F((await svc.Statement(7, 1, Q(cc: 4))).Data!.Total));
                Assert.Equal((900m, 525m, 0m, 50m), F((await svc.Statement(7, 1, Q(projects: "0", cc: 1))).Data!.Total));
                Assert.Contains("Choose a project", (await svc.Statement(7, 1, Q())).Message);
                Assert.Contains("at most 5", (await svc.Statement(7, 1, Q(projects: "1,2,3,4,5,6"))).Message);
                foreach (var other in new[] { "5", "9", "77" }) Assert.Contains("not in this branch", (await svc.Statement(7, 1, Q(projects: other))).Message);
                Assert.Contains("not in this branch", (await svc.Statement(7, 1, Q(cc: 2))).Message);

                // ── the vouchers of a line add up to it ─────
                async Task<List<ProjectStatementVoucherDto>> V(int section, string kind, int refId, string projects = "3") => (await svc.Vouchers(7, 1, Q(projects: projects, section: section, kind: kind, refId: refId))).Data!;
                Assert.Equal(new[] { ("INV/1", 1900m, true), ("CN/1", -300m, true) }, (await V(1, "L", 60)).Select(v => (v.VoucherNo!, v.Amount, v.WithItems)));
                Assert.Equal(new[] { ("PI/1", 2000m), ("PR/1", -500m) }, (await V(4, "I", 10)).Select(v => (v.VoucherNo!, v.Amount)));
                var wages = await V(4, "L", 63);
                Assert.Equal((null, 150m, "PAY/1", 1000m, false), (wages[0].VoucherId, wages[0].Amount, wages[1].VoucherNo, wages[1].Amount, wages[1].WithItems));
                Assert.Equal((4m, 420m), ((await V(3, "I", 5))[0].Qty, (await V(3, "I", 5))[0].Amount));
                Assert.Equal(840m, (await V(2, "G", 0)).Sum(v => v.Amount));
                Assert.Empty(await V(4, "L", 62, "3,0"));                                                     // goods of a purchase are stock, not an expense
                Assert.False((await svc.Vouchers(7, 1, Q(projects: "3"))).Success);

                // ── a cancelled voucher and a cleared project leave it ─────
                await Exec(cs, "UPDATE fin.Voucher SET Status = 3 WHERE VoucherId IN (208); DELETE fin.Posting WHERE VoucherId = 208;");
                Assert.Equal(3450m, (await svc.Statement(7, 1, Q(projects: "3"))).Data!.Total.Expenses);
                await SetProject(201, null);
                Assert.Equal(1150m, (await svc.Statement(7, 1, Q(projects: "3"))).Data!.Total.Expenses);
                Assert.Equal(4000m, (await svc.List(7, 1, Q())).Data!.Total.Expenses);

                // ── the other branch and the other tenant see their own ─────
                Assert.Equal((55m, 0m, 0m, 0m), F((await svc.List(7, 2, Q())).Data!.Total));
                Assert.Empty((await svc.List(8, 1, Q())).Data!.Rows);
                Assert.False((await svc.List(7, 0, Q())).Success);
                Assert.False((await svc.List(7, 1, new() { From = new(2026, 12, 2), To = new(2026, 12, 1) })).Success);
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
