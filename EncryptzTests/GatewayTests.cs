using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using EncryptzBL.Infrastructure.User.Modules;
using Microsoft.Data.SqlClient;
using Xunit;
using R = EncryptzBL.Common.Finance.GatewayRules;

namespace EncryptzTests
{
    /// <summary>Finance › Gateway, the Finance home (page 60).</summary>
    public class GatewayTests
    {
        private static readonly DateTime Today = new(2027, 1, 1);
        private static readonly Dictionary<string, MenuRightRow> NoRows = new();

        [Theory]
        [InlineData("2027-01-01", "2026-04-01")]
        [InlineData("2027-03-31", "2026-04-01")]
        [InlineData("2027-04-01", "2027-04-01")]
        public void The_year_begins_on_1_April(string day, string start) => Assert.Equal(DateTime.Parse(start), R.YearStart(DateTime.Parse(day)));

        [Fact]
        public void Cash_and_bank_are_the_closing_of_the_cash_bank_book()
        {
            var book = FinanceReportService.BuildCashBank(
                new[] { new TrialBalanceGroupRow { GroupId = 1, Name = "Cash-in-hand", Nature = 1 }, new TrialBalanceGroupRow { GroupId = 2, Name = "Bank Accounts", Nature = 1 } },
                new[]
                {
                    new CashBankLedgerRow { LedgerId = 10, Name = "Cash", GroupId = 1, IsActive = true, Kind = 3, Opening = 1000, Debit = 500, Credit = 200, LowBalance = -50, LowDate = new(2026, 11, 2) },
                    new CashBankLedgerRow { LedgerId = 11, Name = "Counter Cash", GroupId = 1, IsActive = true, Kind = 3, Credit = 3250, LowBalance = -4000, LowDate = new(2026, 12, 29) },
                    new CashBankLedgerRow { LedgerId = 20, Name = "Federal Bank", GroupId = 2, IsActive = true, Kind = 2, Opening = 9000, Credit = 1000, LowBalance = -5, LowDate = new(2026, 12, 1) },
                    new CashBankLedgerRow { LedgerId = 21, Name = "Old account", GroupId = 2, IsActive = false, Kind = 2, Opening = 100 },
                });
            book.To = Today; book.BranchName = "Koratty";
            var m = R.Money(book);
            Assert.Equal((-1950m, 2, 8100m, 1), (m.Cash, m.CashLedgers, m.Bank, m.BankLedgers));
            Assert.Equal(book.Closing, m.Cash + m.Bank);
            // below zero now first; a bank in overdraft is not told
            Assert.Equal(new[] { ("Counter Cash", -3250m, -4000m), ("Cash", 1300m, -50m) }, m.BelowZero.Select(b => (b.Name!, b.Balance, b.Lowest)));
            Assert.Equal(new DateTime(2026, 12, 29), m.BelowZero[0].First);
        }

        private static OutstandingBillDto Bill(decimal pending, DateTime? due, string kind = "bill") => new() { Kind = kind, Pending = pending, DueDate = due };

        [Fact]
        public void Overdue_bills_and_the_bills_to_pay_in_seven_days_come_from_the_outstanding_report()
        {
            var d = R.Dues(new OutstandingDto
            {
                AsOn = Today,
                Receivables = new() { Pending = 900, Overdue = 300, Parties = { new() { Lines = { Bill(100, new(2026, 11, 30)), Bill(200, new(2026, 12, 31), "entry"), Bill(700, Today), Bill(-100, new(2026, 10, 1), "advance"), Bill(50, null, "onaccount") } } } },
                Payables = new() { Side = "C", Pending = 1000, Overdue = 40, Parties = { new() { Lines = { Bill(40, new(2026, 12, 30)), Bill(60, Today), Bill(500, new(2027, 1, 8)) } }, new() { Lines = { Bill(400, new(2027, 1, 9)) } } } },
            });
            Assert.Equal((900m, 300m, 1000m, 40m), (d.Receive, d.ReceiveOverdue, d.Pay, d.PayOverdue));
            Assert.Equal((2, 300m, 32), (d.CustomersLate.Count, d.CustomersLate.Amount, d.CustomersLate.Days));
            Assert.Equal((1, 40m, 2), (d.SuppliersLate.Count, d.SuppliersLate.Amount, d.SuppliersLate.Days));
            Assert.Equal((2, 560m, (DateTime?)Today, 0), (d.SuppliersSoon.Count, d.SuppliersSoon.Amount, d.SuppliersSoon.First, d.SuppliersSoon.Days));
            Assert.Equal(0, R.Dues(new OutstandingDto { AsOn = Today }).CustomersLate.Count);
        }

        [Fact]
        public void The_other_warnings_count_what_their_reports_show()
        {
            Assert.Equal(12500m, R.Openings(new() { Rows = { new() { Amount = 20000, DrCr = "D" }, new() { Amount = 7500, DrCr = "C" } } }).Difference);
            Assert.Equal(0m, R.Openings(new()).Difference);

            var rec = R.Recurring(new()
            {
                Schedules = { new() { Name = "Rent", VoucherAmount = 15000, DueDates = { new(2027, 1, 1) } }, new() { Name = "Internet", VoucherAmount = 999, DueDates = { new(2026, 12, 5), new(2027, 1, 1) } }, new() { Name = "Insurance" } },
            });
            Assert.Equal((2, "Internet", 999m, (DateTime?)new DateTime(2026, 12, 5)), (rec.Count, rec.Name, rec.Amount, rec.First));
            Assert.Equal(0, R.Recurring(new()).Count);

            Assert.Equal((1, "Relay"), (R.Reorder(new() { Rows = { new() { Name = "Fuse" }, new() { Name = "Relay", ToOrder = 3 } } }).Count, R.Reorder(new() { Rows = { new() { Name = "Relay", ToOrder = 3 } } }).Name));

            static StockBatchLineDto B(string no, DateTime? end, decimal qty, int godown = 1) => new() { ItemId = 5, BatchNo = no, ExpiryDate = end, Qty = qty, GodownId = godown };
            var batches = R.Batches(new()
            {
                On = Today,
                Rows = { B("A1", new(2026, 12, 31), 4), B("A2", Today, 2), B("A2", Today, 3, 2), B("A3", new(2027, 1, 31), 1), B("A4", new(2027, 2, 1), 1), B("A5", null, 9), B("A6", new(2026, 1, 1), 0) },
            });
            Assert.Equal((1, 2), (batches.Expired, batches.Soon));          // one in two godowns is one batch; it is good on its last day
        }

        [Fact]
        public void Each_part_needs_the_right_of_its_report_and_the_last_entered_only_shows_types_the_person_may_view()
        {
            var open = typeof(FinanceGatewayController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                .Where(m => !m.GetCustomAttributes().Any(a => a.GetType().Name.StartsWith("MenuRight"))).Select(m => m.Name).ToList();
            Assert.Equal(new[] { "Recent" }, open);
            Assert.NotEmpty(typeof(FinanceGatewayController).GetCustomAttributes(typeof(AppModuleAttribute), true));

            Assert.Empty(FinanceGatewayController.Allowed(new UserMenuRights(false, NoRows), FinanceGatewayController.TypeMenus));
            var all = FinanceGatewayController.Allowed(new UserMenuRights(true, NoRows), FinanceGatewayController.TypeMenus);
            Assert.Equal(Enumerable.Range(1, 22).Except(new[] { 9, 19 }), all.Order());       // Sales Order and Proforma have no page yet
            Assert.Equal(all.Count, all.Distinct().Count());
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_the_last_entered_are_of_one_branch_and_the_types_asked()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"Server=(localdb)\MSSQLLocalDB;Integrated Security=true;TrustServerCertificate=true;Database=";
            var db = "EZGW_" + Guid.NewGuid().ToString("N")[..8];
            async Task Run(string cs, string sql) { await using var c = new SqlConnection(cs); await c.OpenAsync(); await using var cmd = new SqlCommand(sql, c); await cmd.ExecuteNonQueryAsync(); }
            await Run(server + "master", $"CREATE DATABASE [{db}]");
            try
            {
                await Run(server + db, "CREATE SCHEMA fin");
                await Run(server + db, @"
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200));
CREATE TABLE fin.VoucherType (VoucherTypeId SMALLINT PRIMARY KEY, Name NVARCHAR(50));
CREATE TABLE fin.AccountGroup (GroupId INT PRIMARY KEY, LedgerKind TINYINT);
CREATE TABLE fin.Ledger (LedgerId INT PRIMARY KEY, CompanyId INT, GroupId INT, Name NVARCHAR(200));
CREATE TABLE fin.Voucher (VoucherId INT PRIMARY KEY, CompanyId INT, LocationId INT, VoucherTypeId SMALLINT, VoucherNo NVARCHAR(30), VoucherDate DATE, Amount DECIMAL(18,2), Status TINYINT, PartyLedgerId INT, CreatedBy INT, CreatedAt DATETIME2(0));
CREATE TABLE fin.VoucherItem (VoucherId INT);
CREATE TABLE fin.VoucherLedgerEntry (VoucherId INT, LineNum INT, LedgerId INT, Amount DECIMAL(18,2));
CREATE TABLE fin.CostRecalcQueue (CompanyId INT, ItemId INT, LocationId INT);
INSERT INTO dbo.Users VALUES (1, N'Anitha Mathew');
INSERT INTO fin.VoucherType VALUES (1, N'Sales Invoice'), (4, N'Payment'), (7, N'Credit Note');
INSERT INTO fin.AccountGroup VALUES (1, 3), (2, 0);
INSERT INTO fin.Ledger VALUES (10, 7, 1, N'Cash'), (11, 7, 2, N'Rent'), (12, 7, 2, N'ABC Hospital');
INSERT INTO fin.Voucher VALUES (1, 7, 1, 4, N'PV/1', '2026-12-31', 500, 1, NULL, 1, '2026-12-31T10:42:00'), (2, 7, 1, 1, N'SI/1', '2026-12-01', 900, 3, 12, 1, '2027-01-01T09:00:00'),
  (3, 7, 1, 7, N'CN/1', '2026-12-31', 50, 1, 12, 1, '2027-01-01T09:05:00'), (4, 7, 1, 7, N'CN/2', '2026-12-31', 60, 1, 12, 9, '2027-01-01T09:06:00'), (5, 7, 3, 4, N'PV/2', '2026-12-31', 70, 1, NULL, 1, '2027-01-01T09:07:00'), (6, 8, 1, 4, N'PV/3', '2026-12-31', 80, 1, NULL, 1, '2027-01-01T09:08:00');
INSERT INTO fin.VoucherItem VALUES (2), (4), (4);
INSERT INTO fin.VoucherLedgerEntry VALUES (1, 1, 10, 500), (1, 2, 11, 500);
INSERT INTO fin.CostRecalcQueue VALUES (7, 5, 1), (7, 5, 1), (7, 6, 1), (7, 7, 3), (8, 5, 1);");
                var svc = new FinanceGatewayService(new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = server + db }), null!, null!, null!, null!, new NoCosting());
                async Task<string> Numbers(int company, int branch, int[] types, int[] returns) => string.Join(",", (await svc.Recent(company, branch, types, returns)).Data!.Select(v => v.VoucherNo));
                Assert.Equal("CN/2,CN/1,SI/1,PV/1", await Numbers(7, 1, new[] { 1, 4, 7 }, new[] { 7 }));
                Assert.Equal("CN/1", await Numbers(7, 1, new[] { 7 }, Array.Empty<int>()));        // a Sales Return has a right of its own
                Assert.Equal("CN/2", await Numbers(7, 1, Array.Empty<int>(), new[] { 7 }));
                Assert.Equal("", await Numbers(7, 1, Array.Empty<int>(), Array.Empty<int>()));
                Assert.Equal("PV/2", await Numbers(7, 3, new[] { 1, 4, 7 }, new[] { 7 }));
                var list = (await svc.Recent(7, 1, new[] { 1, 4 }, Array.Empty<int>())).Data!;
                Assert.Equal(("ABC Hospital", 3, false, "Anitha Mathew", new DateTime(2027, 1, 1, 9, 0, 0)), (list[0].Name, list[0].Status, list[0].WithItems, list[0].CreatedBy, list[0].CreatedAt));
                Assert.Equal(("Rent", "Payment", 500m), (list[1].Name, list[1].TypeName, list[1].Amount));      // not the cash it was paid from
                Assert.Equal(2, (await svc.StockCost(7, 1)).Data!.Items);
                Assert.False((await svc.Recent(7, 0, new[] { 1 }, Array.Empty<int>())).Success);
            }
            finally { await Run(server + "master", $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }

        private sealed class NoCosting : IFinanceStockCostingService { public Task<int> RunPending(int companyId, int? locationId, TimeSpan limit, CancellationToken stop = default) => Task.FromResult(0); }
    }
}
