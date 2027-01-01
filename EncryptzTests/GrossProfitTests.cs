using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.Data.SqlClient;
using Xunit;
using static EncryptzTests.StockCountTests;

namespace EncryptzTests
{
    /// <summary>Finance › Reports › Gross Profit (page 48) and the project of a sales invoice (ProjectDB 116, MainDB 135).</summary>
    public class GrossProfitTests
    {
        [Theory]
        [InlineData(100, 80, 20, 20.0)]
        [InlineData(36000, 37200, -1200, -3.3)]
        [InlineData(12000, 0, 12000, 100.0)]
        [InlineData(-2400, -1500, -900, null)]       // more came back than was sold: no margin
        [InlineData(0, 10, -10, null)]
        public void Profit_and_margin(double sales, double cost, double profit, double? margin)
        {
            var f = new ProfitFiguresDto { Sales = (decimal)sales, Cost = (decimal)cost };
            Assert.Equal(((decimal)profit, (decimal?)margin), (f.Profit, f.Margin));
        }

        [Fact]
        public void The_scripts_only_add_and_the_page_needs_its_right()
        {
            var sql = Project("116_Finance_Gross_Profit.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bUSE\s+\[|\bALTER\s+COLUMN\b", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotContain("PROCEDURE fin.sp_SalesInvoice_Save", sql);
            Assert.Contains($"(N'{FinanceStockReportController.ProfitMenu}'", Source("EncryptzAPI", "Database", "MainDB", "135_Finance_Gross_Profit_Menu.sql"));
            Assert.Contains(@"Database\ProjectDB\116_Finance_Gross_Profit.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            foreach (var name in new[] { "GrossProfit", "ProfitLines" })
            {
                var right = typeof(FinanceStockReportController).GetMethod(name)!.GetCustomAttribute<MenuRightAttribute>();
                Assert.Equal((FinanceStockReportController.ProfitMenu, MenuRightKind.View), (right!.MenuPath, right.Right));
            }
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_the_profit_follows_the_sales_and_the_stock()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZGP_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, Schema);
                await Exec(cs, JobWorkTests.More);
                await Exec(cs, @"
ALTER TABLE fin.AccountGroup ADD Nature TINYINT, AffectsGrossProfit BIT;
ALTER TABLE fin.Voucher ADD SalesmanId INT;
ALTER TABLE fin.VoucherItem ADD ItemId INT;
CREATE TABLE fin.Salesman (SalesmanId INT PRIMARY KEY, Name NVARCHAR(60));
CREATE TABLE fin.CostCentre (CostCentreId INT PRIMARY KEY, CompanyId INT, LocationId INT, Name NVARCHAR(100));
CREATE TABLE fin.Project (FinProjectId INT PRIMARY KEY, CompanyId INT, CostCentreId INT, LocationId INT, Name NVARCHAR(150), CustomerLedgerId INT, Status TINYINT, IsDefault BIT, IsActive BIT);
CREATE TABLE fin.Posting (PostingId INT IDENTITY PRIMARY KEY, CompanyId INT, LocationId INT, VoucherId INT, LedgerId INT, PostDate DATE, Debit DECIMAL(18,2), Credit DECIMAL(18,2), CostCentreId INT, FinProjectId INT);
CREATE TABLE fin.VoucherLedgerEntry (EntryId INT IDENTITY PRIMARY KEY, VoucherId INT, CompanyId INT, LineNum INT, LedgerId INT, DrCr CHAR(1), Amount DECIMAL(18,2), CostCentreId INT, FinProjectId INT);
GO
CREATE PROCEDURE fin.sp_StockAnalysis_Movement AS RETURN;");
                var engine = Project("93_Finance_Stock_Engine.sql");
                await Exec(cs, engine[engine.IndexOf("IF OBJECT_ID('fin.StockMove') IS NULL", StringComparison.Ordinal)..engine.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Stock_SyncOpenings", StringComparison.Ordinal)]
                    .Split("/* ----").Where((_, i) => i < 2).Aggregate((a, b) => a + "/* ----" + b));
                foreach (var sql in new[] { Project("102_Finance_Stock_Summary.sql"), Project("116_Finance_Gross_Profit.sql"), Project("116_Finance_Gross_Profit.sql") })
                    await Exec(cs, sql);

                await Exec(cs, @"
INSERT INTO fin.AccountGroup (GroupId, CompanyId, Name, LedgerKind, Nature, AffectsGrossProfit) VALUES (50, 7, N'Sales Accounts', 0, 3, 1), (51, 7, N'Indirect Incomes', 0, 3, 0), (52, 7, N'Purchase Accounts', 0, 4, 1);
INSERT INTO fin.Ledger (LedgerId, CompanyId, GroupId, Name, IsSystem) VALUES (40, 7, 26, N'ABC Hospital', 0), (41, 7, 26, N'Mary Thomas Clinic', 0), (60, 7, 50, N'Sales', 1), (61, 7, 51, N'Discount received', 0), (62, 7, 52, N'Purchase', 1);
INSERT INTO fin.Salesman VALUES (2, N'Anil Kumar');
INSERT INTO fin.CostCentre VALUES (1, 7, 1, N'Service'), (2, 7, 2, N'Service'), (9, 8, 9, N'Other');
INSERT INTO fin.Project VALUES (1, 7, 1, 1, N'General', NULL, 1, 1, 1), (3, 7, 1, 1, N'ABC Hospital AMC', 40, 1, 0, 1), (4, 7, 1, 1, N'Closed job', NULL, 2, 0, 1), (5, 7, 2, 2, N'Other branch job', NULL, 1, 0, 1), (9, 8, 9, 9, N'Other tenant job', NULL, 1, 0, 1);
SET IDENTITY_INSERT fin.Voucher ON;
INSERT INTO fin.Voucher (VoucherId, CompanyId, LocationId, VoucherTypeId, VoucherNo, SeqNo, Status, PartyLedgerId, SalesmanId, VoucherDate, DcStockOut) VALUES
 (201, 7, 1, 2, N'PI/1', 1, 1, 24, NULL, '2026-12-01', NULL), (301, 7, 1, 1, N'INV/1', 1, 1, 41, 2, '2026-12-04', NULL), (310, 7, 1, 11, N'DC/1', 1, 1, 40, NULL, '2026-11-30', 1), (302, 7, 1, 1, N'INV/2', 2, 1, 40, NULL, '2026-12-09', NULL),
 (303, 7, 1, 1, N'INV/3', 3, 1, 41, NULL, '2026-12-15', NULL), (304, 7, 1, 1, N'INV/4', 4, 1, 41, NULL, '2026-12-16', NULL), (305, 7, 1, 1, N'INV/5', 5, 3, 41, NULL, '2026-12-17', NULL), (306, 7, 1, 7, N'CN/1', 1, 1, 40, NULL, '2026-12-20', NULL),
 (307, 7, 1, 7, N'CN/2', 2, 1, 41, NULL, '2026-12-21', NULL), (308, 7, 1, 8, N'DN/1', 1, 1, 24, NULL, '2026-12-21', NULL), (309, 7, 2, 1, N'INV/9', 1, 1, 41, NULL, '2026-12-10', NULL), (311, 7, 1, 1, N'INV/6', 6, 1, 41, NULL, '2027-01-02', NULL);
SET IDENTITY_INSERT fin.Voucher OFF;
INSERT INTO fin.VoucherItem (VoucherItemId, CompanyId, VoucherId, LineNum, ItemId, Qty, Factor, Taxable, SourceItemId) VALUES
 (1, 7, 301, 1, 5, 10, 1, 1500, NULL), (2, 7, 301, 2, 10, 1, 1, 400, NULL),            -- goods and a service
 (3, 7, 310, 1, 5, 20, 1, 0, NULL), (4, 7, 302, 1, 5, 1, 10, 1300, 3),                 -- 10 of the 20 that went with the delivery note
 (5, 7, 303, 1, 5, 5, 1, 450, NULL),                                                   -- below cost
 (6, 7, 304, 1, 6, 2, 1, 700, NULL), (7, 7, 304, 2, 5, 1, 1, 150, NULL),               -- one of its goods never came in
 (8, 7, 305, 1, 5, 9, 1, 9999, NULL), (9, 7, 306, 1, 5, 2, 1, 260, 4),                 -- cancelled; a return of INV/2
 (10, 7, 309, 1, 10, 1, 1, 55, NULL), (11, 7, 311, 1, 10, 1, 1, 77, NULL);
INSERT INTO fin.Posting (CompanyId, LocationId, VoucherId, LedgerId, Debit, Credit) VALUES
 (7, 1, 301, 41, 1900, 0), (7, 1, 301, 60, 0, 1900), (7, 1, 307, 60, 100, 0), (7, 1, 307, 61, 50, 0), (7, 1, 307, 41, 0, 150), (7, 1, 308, 62, 0, 70), (7, 1, 308, 24, 70, 0), (7, 1, 306, 60, 260, 0);
INSERT INTO fin.VoucherLedgerEntry (VoucherId, CompanyId, LineNum, LedgerId, DrCr, Amount) VALUES (301, 7, 1, 41, 'D', 1900), (301, 7, 2, 60, 'C', 1900);
INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot) VALUES (7, 301, 1, 'C', N'{""voucherNo"":""INV/1""}'), (7, 301, 2, 'U', N'{""voucherNo"":""INV/1""}');");
                static string M(int no, string date, decimal qin, decimal qout, int item = 5, string rate = "null") => $"{{\"lineNo\":{no},\"locationId\":1,\"godownId\":3,\"itemId\":{item},\"date\":\"{date}\",\"qtyIn\":{qin},\"qtyOut\":{qout},\"rate\":{rate}}}";
                Task Write(int voucher, params string[] moves) => Exec(cs, $"EXEC fin.sp_Stock_Write @CompanyId = 7, @SourceKind = 1, @SourceId = {voucher}, @Moves = N'[{string.Join(",", moves)}]'");
                await Write(201, M(1, "2026-11-01", 100, 0, rate: "100"));
                await Write(301, M(1, "2026-12-04", 0, 10));
                await Write(310, M(1, "2026-11-30", 0, 20));
                await Write(303, M(1, "2026-12-15", 0, 5));
                await Write(304, M(1, "2026-12-16", 0, 2, 6), M(2, "2026-12-16", 0, 1));
                await Write(306, M(1, "2026-12-20", 2, 0, rate: "100"));

                var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var svc = new FinanceStockReportService(h, new FinanceStockCostingService(h));
                Task<object?> One(string sql) => Scalar(cs, sql);
                Task SetProject(int voucher, int? project, int branch = 1) => Exec(cs, $"EXEC fin.sp_Voucher_SetProject 7, {branch}, {voucher}, {(project?.ToString() ?? "NULL")}");

                // the project: open, of the branch and tenant; on the income posting only, and in the newest version of the history
                foreach (var bad in new[] { 4, 5, 9, 77 }) await Assert.ThrowsAsync<SqlException>(() => SetProject(301, bad));
                await Assert.ThrowsAsync<SqlException>(() => SetProject(301, 3, 2));            // another branch's invoice
                await Assert.ThrowsAsync<SqlException>(() => SetProject(305, 3));               // cancelled
                await SetProject(301, 3);
                Assert.Equal("60", (await One("SELECT STRING_AGG(CONVERT(VARCHAR(9), LedgerId), ',') FROM fin.Posting WHERE FinProjectId = 3 AND CostCentreId = 1"))?.ToString());
                Assert.Equal(2, await One("SELECT LineNum FROM fin.VoucherLedgerEntry WHERE FinProjectId = 3"));
                Assert.Equal("2:ABC Hospital AMC", await One("SELECT CONCAT(Version, ':', JSON_VALUE(Snapshot, '$.project')) FROM fin.VoucherAudit WHERE Snapshot LIKE '%project%'"));
                await SetProject(301, null);
                Assert.Equal(0, await One("SELECT COUNT(*) FROM fin.Posting WHERE FinProjectId IS NOT NULL OR CostCentreId IS NOT NULL"));
                await SetProject(302, 3);
                await SetProject(306, null);                                                     // a return takes the project of its invoice
                Assert.Equal(3, await One("SELECT FinProjectId FROM fin.Voucher WHERE VoucherId = 306"));

                async Task<GrossProfitDto> Get(string view = "invoice", int? item = null, int? project = null, int company = 7, int branch = 1, string to = "2026-12-31")
                    => (await svc.GrossProfit(company, branch, new() { From = new(2026, 12, 1), To = DateTime.Parse(to), View = view, ItemId = item, ProjectId = project })).Data!;
                var g = await Get();
                Assert.Equal(new[] { "INV/1", "INV/2", "INV/3", "INV/4", "CN/1", "CN/2" }, g.Invoices!.Select(r => r.VoucherNo));
                ProfitInvoiceRowDto Row(string no) => g.Invoices!.Single(r => r.VoucherNo == no);
                Assert.Equal((1900m, 1000m, 900m, 47.4m), (Row("INV/1").Sales, Row("INV/1").Cost, Row("INV/1").Profit, Row("INV/1").Margin));
                Assert.Equal((1300m, 1000m, "ABC Hospital AMC"), (Row("INV/2").Sales, Row("INV/2").Cost, Row("INV/2").ProjectName));     // half of the delivery note
                Assert.Equal((-260m, -200m, "ABC Hospital AMC"), (Row("CN/1").Sales, Row("CN/1").Cost, Row("CN/1").ProjectName));
                Assert.Equal((-100m, 0m, 3, true), (Row("CN/2").Sales, Row("CN/2").Cost, Row("CN/2").Kind, Row("CN/2").NoCost));          // only what is taken from the sales
                Assert.True(Row("INV/4").CostUnknown);
                Assert.Equal("Anil Kumar", Row("INV/1").SalesmanName);
                Assert.Contains("Compressor relay", Row("INV/1").Items);

                var left = Assert.Single(g.LeftOut);
                Assert.Equal(("INV/4", 850m, "Never moved", 1), (left.VoucherNo, left.Sales, left.Items, left.Vouchers));
                Assert.Equal((5, 3290m, 2300m, 990m, 1, 50m), (g.Totals.Vouchers, g.Totals.Sales, g.Totals.Cost, g.Totals.Profit, g.Totals.BelowCount, g.Totals.BelowLoss));

                // the three views add up to the same
                var items = await Get("item");
                var projects = await Get("project");
                foreach (var t in new[] { items.Totals, projects.Totals }) Assert.Equal((g.Totals.Sales, g.Totals.Cost, g.Totals.BelowCount), (t.Sales, t.Cost, t.BelowCount));
                Assert.Equal((3290m, 2300m), (items.Items!.Sum(r => r.Sales), items.Items!.Sum(r => r.Cost)));
                Assert.Equal((3290m, 2300m), (projects.Projects!.Sum(r => r.Sales), projects.Projects!.Sum(r => r.Cost)));
                Assert.Equal(23m, items.Items!.Single(r => r.ItemId == 5).Qty);                  // 10 + 10 + 5 less 2
                Assert.True(items.Items!.Single(r => r.ItemId == 10).NoCost);
                Assert.Equal(new[] { "ABC Hospital AMC", null }, projects.Projects!.Select(r => r.Name));
                Assert.Equal((1040m, 800m, 2), (projects.Projects![0].Sales, projects.Projects[0].Cost, projects.Projects[0].Vouchers));

                // the invoices behind an item or a project
                Assert.Equal((400m, 1), ((await Get(item: 10)).Totals.Sales, (await Get(item: 10)).Invoices!.Count));
                Assert.Equal("CN/2", Assert.Single((await Get(item: 0)).Invoices!).VoucherNo);
                Assert.Equal(1040m, (await Get(project: 3)).Totals.Sales);
                Assert.Equal(2250m, (await Get(project: 0)).Totals.Sales);
                Assert.Equal(2, (await Get(project: 3)).Invoices!.Count);

                var lines = (await svc.ProfitLines(7, 1, 301)).Data!;
                Assert.Equal(new[] { (1500m, 1000m, false), (400m, 0m, true) }, lines.Select(l => (l.Sales, l.Cost, l.NoCost)));
                Assert.True((await svc.ProfitLines(7, 1, 304)).Data![0].CostUnknown);
                Assert.False((await svc.ProfitLines(7, 2, 301)).Success);
                Assert.False((await svc.ProfitLines(8, 1, 301)).Success);

                // the cost comes in with the purchase: the invoice joins the totals
                await Exec(cs, "SET IDENTITY_INSERT fin.Voucher ON; INSERT INTO fin.Voucher (VoucherId, CompanyId, LocationId, VoucherTypeId, VoucherNo, Status, VoucherDate) VALUES (202, 7, 1, 2, N'PI/2', 1, '2026-12-10');");
                await Write(202, M(1, "2026-12-10", 5, 0, 6, "300"));
                g = await Get();
                Assert.Empty(g.LeftOut);
                Assert.Equal((850m, 700m), (Row("INV/4").Sales, Row("INV/4").Cost));

                Assert.Equal(55m, (await Get(branch: 2)).Totals.Sales);
                Assert.Empty((await Get(company: 8)).Invoices!);
                Assert.Contains((await Get(to: "2027-01-31")).Invoices!, r => r.VoucherNo == "INV/6");
                Assert.False((await svc.GrossProfit(7, 0, new())).Success);
                Assert.False((await svc.GrossProfit(7, 1, new() { From = new(2026, 12, 2), To = new(2026, 12, 1) })).Success);
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }

        private static async Task<object?> Scalar(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new SqlCommand(sql, c);
            return await cmd.ExecuteScalarAsync();
        }
    }
}
