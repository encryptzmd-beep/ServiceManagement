using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Finance › Reports › Ledger (page 13): ProjectDB 76 and MainDB 99. The report on a real database is checked in
    /// FinanceVoucherTests (EZ_LOCALDB_TESTS=1), on the vouchers made there.</summary>
    public class FinanceReportTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");

        [Fact]
        public void The_ledger_report_needs_View_on_its_menu_and_takes_the_tenant_and_branch_from_the_token()
        {
            var type = typeof(FinanceReportsController);
            foreach (var m in new[] { "Ledger", "LedgerBills" })
            {
                var r = type.GetMethod(m)!.GetCustomAttribute<MenuRightAttribute>()!;
                Assert.Equal(MenuRightKind.View, r.Right);
                Assert.Equal("/finance/reports/ledger", r.MenuPath);
            }
            Assert.NotNull(type.GetCustomAttribute<Microsoft.AspNetCore.Authorization.AuthorizeAttribute>());
            var src = Source("EncryptzAPI", "Controllers", "FinanceReportsController.cs");
            Assert.Contains("_reports.Ledger(_tenant.CompanyId, _tenant.LocationId, q)", src);
            Assert.Contains("_reports.LedgerBills(_tenant.CompanyId, _tenant.LocationId, ledgerId, settled)", src);
            Assert.Contains("LedgerReport = FinanceMenuRightsDto.Of(rights, FinanceReportsController.LedgerMenu)", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
            Assert.NotNull(typeof(FinanceMeDto).GetProperty("LedgerReport"));
        }

        [Fact]
        public void Without_dates_the_period_is_the_financial_year_and_a_wrong_period_is_refused()
        {
            var (f, t, p) = FinanceReportService.Period(null, null, new DateTime(2026, 12, 21));
            Assert.Equal((new DateTime(2026, 4, 1), new DateTime(2027, 3, 31), (string?)null), (f, t, p));
            Assert.Equal(new DateTime(2025, 4, 1), FinanceReportService.Period(null, null, new DateTime(2026, 2, 3)).from);
            Assert.Equal(FinanceReportService.BadPeriod, FinanceReportService.Period(new DateTime(2026, 5, 1), new DateTime(2026, 4, 1), DateTime.Today).problem);
            Assert.Equal(FinanceReportService.TooLong, FinanceReportService.Period(new DateTime(2010, 4, 1), new DateTime(2026, 4, 1), DateTime.Today).problem);
        }

        [Fact]
        public async Task No_branch_or_no_ledger_is_refused_before_the_database()
        {
            var svc = new FinanceReportService(null!);
            Assert.Equal(FinanceVoucherService.NoBranch, (await svc.Ledger(7, 0, new LedgerReportQueryDto { LedgerId = 1 })).Message);
            Assert.Equal(FinanceReportService.NoLedger, (await svc.Ledger(7, 1, new LedgerReportQueryDto())).Message);
            Assert.Equal(FinanceReportService.NoLedger, (await svc.LedgerBills(7, 1, 0, false)).Message);
        }

        [Fact]
        public void Script_76_only_adds_an_index_and_procedures_and_MainDB_99_adds_the_menu()
        {
            var sql = Source("EncryptzAPI", "Database", "ProjectDB", "76_Finance_Ledger_Report.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b|\bALTER\s+TABLE\b|\bCREATE\s+TABLE\s+fin\.|\bDELETE\b|\bUPDATE\s+fin\.|\bINSERT\s+INTO\s+fin\.", sql);
            Assert.Contains("IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Posting_LedgerDate'", sql);
            // every read of the books is of the tenant and the branch
            foreach (Match m in Regex.Matches(sql, @"FROM fin\.Posting p\s+WHERE ([^\n]+)"))
                Assert.Contains("p.CompanyId = @CompanyId AND p.LocationId = @LocationId", m.Groups[1].Value);
            Assert.Contains("76_Finance_Ledger_Report.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var main = Source("EncryptzAPI", "Database", "MainDB", "99_Finance_Ledger_Report_Menu.sql");
            Assert.Contains("(N'/finance/reports/ledger', N'Finance Ledger Report'", main);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b|\bUPDATE\s+dbo\.", main);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", main);
        }
    }
}
