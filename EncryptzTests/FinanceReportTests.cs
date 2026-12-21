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
    /// <summary>Finance › Reports › Ledger (page 13): ProjectDB 76 and MainDB 99; Daybook (page 14): ProjectDB 77 and MainDB 100. The report on a real database is checked in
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

        [Fact]
        public void The_daybook_needs_View_on_its_menu_and_takes_the_tenant_and_branch_from_the_token()
        {
            var r = typeof(FinanceReportsController).GetMethod("Daybook")!.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal((MenuRightKind.View, "/finance/reports/daybook"), (r.Right, r.MenuPath));
            Assert.Contains("_reports.Daybook(_tenant.CompanyId, _tenant.LocationId, q)", Source("EncryptzAPI", "Controllers", "FinanceReportsController.cs"));
            Assert.Contains("Daybook = FinanceMenuRightsDto.Of(rights, FinanceReportsController.DaybookMenu)", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
            Assert.NotNull(typeof(FinanceMeDto).GetProperty("Daybook"));
        }

        [Fact]
        public void The_daybook_is_of_today_without_dates_and_of_one_year_at_most()
        {
            var today = new DateTime(2026, 12, 21);
            Assert.Equal((today, today, (string?)null), FinanceReportService.DaybookPeriod(null, null, today));
            Assert.Equal((new DateTime(2026, 12, 1), new DateTime(2026, 12, 1)), (FinanceReportService.DaybookPeriod(new DateTime(2026, 12, 1), null, today).from, FinanceReportService.DaybookPeriod(new DateTime(2026, 12, 1), null, today).to));
            Assert.Null(FinanceReportService.DaybookPeriod(new DateTime(2026, 4, 1), new DateTime(2027, 3, 31), today).problem);
            Assert.Equal(FinanceReportService.DaybookTooLong, FinanceReportService.DaybookPeriod(new DateTime(2026, 4, 1), new DateTime(2027, 4, 1), today).problem);
            Assert.Equal(FinanceReportService.BadPeriod, FinanceReportService.DaybookPeriod(new DateTime(2026, 12, 2), new DateTime(2026, 12, 1), today).problem);
        }

        [Fact]
        public void The_type_filter_takes_ids_only()
        {
            Assert.Equal((null, true), FinanceReportService.DaybookTypes(null));
            Assert.Equal((null, true), FinanceReportService.DaybookTypes(" , "));
            Assert.Equal(("3,4", true), FinanceReportService.DaybookTypes("3, 4,3"));
            Assert.False(FinanceReportService.DaybookTypes("3;DROP TABLE x").ok);
            Assert.False(FinanceReportService.DaybookTypes("-1").ok);
        }

        private static LedgerReportLineDto L(int n, int ledger, string name, string drCr, decimal amount, int kind = 0)
            => new() { LineNum = n, LedgerId = ledger, LedgerName = name, DrCr = drCr, Amount = amount, LedgerKind = kind };

        [Fact]
        public void Particulars_are_the_party_of_a_receipt_or_payment_and_the_first_debit_otherwise()
        {
            var rv = new DaybookRowDto { VoucherTypeId = 3, Lines = { L(1, 28, "Federal Bank", "D", 15000, 2), L(2, 39, "Mary Thomas Clinic", "C", 10000, 1), L(3, 40, "Joseph Engineering", "C", 5000, 1) } };
            FinanceReportService.SetMainLedger(rv);
            Assert.Equal(("Mary Thomas Clinic", "C", 1), (rv.MainLedger, rv.Side, rv.More));
            var pv = new DaybookRowDto { VoucherTypeId = 4, Lines = { L(1, 1, "Main Cash", "C", 4000, 3), L(2, 23, "Kerala Electricals Supply", "D", 4000, 1) } };
            FinanceReportService.SetMainLedger(pv);
            Assert.Equal(("Kerala Electricals Supply", "D", 0), (pv.MainLedger, pv.Side, pv.More));
            var cv = new DaybookRowDto { VoucherTypeId = 6, Lines = { L(1, 28, "Federal Bank", "C", 5000, 2), L(2, 1, "Main Cash", "D", 5000, 3) } };
            FinanceReportService.SetMainLedger(cv);
            Assert.Equal(("Main Cash", "D"), (cv.MainLedger, cv.Side));
            var jv = new DaybookRowDto { VoucherTypeId = 5, Lines = { L(1, 30, "Advance to Contractors", "D", 6000), L(2, 28, "Federal Bank", "C", 6500, 2), L(3, 5, "Discount Allowed", "D", 500) } };
            FinanceReportService.SetMainLedger(jv);
            Assert.Equal(("Advance to Contractors", "D", 1), (jv.MainLedger, jv.Side, jv.More));
        }

        [Fact]
        public async Task The_daybook_refuses_no_branch_a_long_period_and_bad_types_before_the_database()
        {
            var svc = new FinanceReportService(null!);
            Assert.Equal(FinanceVoucherService.NoBranch, (await svc.Daybook(7, 0, new DaybookQueryDto())).Message);
            Assert.Equal(FinanceReportService.DaybookTooLong, (await svc.Daybook(7, 1, new DaybookQueryDto { From = new DateTime(2020, 1, 1), To = new DateTime(2026, 1, 1) })).Message);
            Assert.Equal(FinanceReportService.BadTypes, (await svc.Daybook(7, 1, new DaybookQueryDto { Types = "x" })).Message);
        }

        [Fact]
        public void Script_77_only_adds_a_procedure_and_MainDB_100_adds_the_menu()
        {
            var sql = Source("EncryptzAPI", "Database", "ProjectDB", "77_Finance_Daybook.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b|\bALTER\s+TABLE\b|\bCREATE\s+TABLE\s+fin\.|\bDELETE\b|\bUPDATE\s+fin\.|\bINSERT\s+INTO\s+fin\.", sql);
            Assert.Contains("WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId", sql);
            Assert.Contains("77_Finance_Daybook.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var main = Source("EncryptzAPI", "Database", "MainDB", "100_Finance_Daybook_Menu.sql");
            Assert.Contains("(N'/finance/reports/daybook', N'Finance Daybook'", main);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b|\bUPDATE\s+dbo\.", main);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", main);
        }

        [Fact]
        public void The_trial_balance_needs_View_on_its_menu_and_takes_the_tenant_and_branch_from_the_token()
        {
            var r = typeof(FinanceReportsController).GetMethod("TrialBalance")!.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal((MenuRightKind.View, "/finance/reports/trial-balance"), (r.Right, r.MenuPath));
            Assert.Contains("_reports.TrialBalance(_tenant.CompanyId, _tenant.LocationId, q)", Source("EncryptzAPI", "Controllers", "FinanceReportsController.cs"));
            Assert.Contains("TrialBalance = FinanceMenuRightsDto.Of(rights, FinanceReportsController.TrialBalanceMenu)", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
            Assert.NotNull(typeof(FinanceMeDto).GetProperty("TrialBalance"));
        }

        private static TrialBalanceGroupRow G(int id, int? parent, string name, int nature, int sort = 0) => new() { GroupId = id, ParentGroupId = parent, Name = name, Nature = nature, SortOrder = sort };
        private static TrialBalanceLedgerRow Lg(int id, string name, int group, decimal opening, decimal dr = 0, decimal cr = 0, decimal? books = null)
            => new() { LedgerId = id, Name = name, GroupId = group, IsActive = true, Opening = opening, Debit = dr, Credit = cr, BooksOpening = books ?? opening };

        [Fact]
        public void The_tree_lists_a_group_then_its_sub_groups_then_its_ledgers_and_adds_them_up()
        {
            var groups = new[] { G(2, null, "Capital Account", 2, 1), G(3, null, "Current Assets", 1, 3), G(16, 3, "Bank Accounts", 1, 1), G(18, 3, "Cash-in-Hand", 1, 2),
                                 G(27, 3, "Sundry Debtors", 1, 3), G(8, null, "Indirect Expenses", 4, 9), G(9, null, "Indirect Incomes", 3, 8) };
            var ledgers = new[] { Lg(29, "Capital", 2, -257900), Lg(28, "Federal Bank", 16, 185000, 15000, 36500), Lg(1, "Main Cash", 18, 12400, 5000, 4000),
                                  Lg(39, "Mary Thomas Clinic", 27, 27500, 0, 15000), Lg(33, "ABC Hospital", 27, 48500, 0, 48500), Lg(37, "Rent", 8, 0, 25000) };
            var rows = FinanceReportService.BuildTrialBalance(groups, ledgers);
            Assert.Equal(new[] { "Capital Account", "Capital", "Current Assets", "Bank Accounts", "Federal Bank", "Cash-in-Hand", "Main Cash", "Sundry Debtors", "ABC Hospital", "Mary Thomas Clinic", "Indirect Expenses", "Rent" },
                         rows.Select(r => r.Name));                                   // Indirect Incomes has no ledger: left out
            var ca = rows.Single(r => r.Name == "Current Assets");
            Assert.Equal((0, (int?)null, 273400m, 20000m, 104000m, 189400m), (ca.Level, ca.ParentGroupId, ca.Opening, ca.Debit, ca.Credit, ca.Closing));
            var sd = rows.Single(r => r.Name == "Sundry Debtors");
            Assert.Equal((1, (int?)3, 12500m), (sd.Level, sd.ParentGroupId, sd.Closing));
            var abc = rows.Single(r => r.Name == "ABC Hospital");
            Assert.Equal(("L", 2, 0m), (abc.Kind, abc.Level, abc.Closing));
        }

        [Fact]
        public void Grand_totals_agree_with_the_difference_in_opening_balances_on_the_short_side()
        {
            var groups = new[] { G(2, null, "Capital Account", 2), G(3, null, "Current Assets", 1), G(8, null, "Indirect Expenses", 4) };
            var ledgers = new List<TrialBalanceLedgerRow> { Lg(29, "Capital", 2, -257900), Lg(28, "Bank", 3, 285000, 0, 25000), Lg(37, "Rent", 8, 0, 25000) };
            var r = new TrialBalanceDto { Rows = FinanceReportService.BuildTrialBalance(groups, ledgers) };
            FinanceReportService.SetTrialBalanceTotals(r, ledgers);
            Assert.Equal((285000m, 257900m, 27100m), (r.OpeningsDebit, r.OpeningsCredit, r.OpeningDifference));
            Assert.Equal((25000m, 25000m), (r.PeriodDebit, r.PeriodCredit));
            Assert.Equal((285000m, 285000m), (r.ClosingDebit, r.ClosingCredit));   // Dr 2,60,000 + 25,000; Cr 2,57,900 + difference 27,100
            // openings that tally: no difference
            ledgers[0] = Lg(29, "Capital", 2, -285000);
            r = new TrialBalanceDto { Rows = FinanceReportService.BuildTrialBalance(groups, ledgers) };
            FinanceReportService.SetTrialBalanceTotals(r, ledgers);
            Assert.Equal((0m, 285000m, 285000m, 3), (r.OpeningDifference, r.ClosingDebit, r.ClosingCredit, r.Ledgers));
        }

        [Fact]
        public void A_loop_in_the_groups_is_never_followed_twice()
        {
            var groups = new[] { G(1, 2, "A", 1), G(2, 1, "B", 1), G(3, null, "Top", 1) };
            var rows = FinanceReportService.BuildTrialBalance(groups, new[] { Lg(5, "Cash", 3, 100) });
            Assert.Equal(new[] { "Top", "Cash" }, rows.Select(r => r.Name));
        }

        [Fact]
        public async Task The_trial_balance_refuses_no_branch_and_a_bad_period_before_the_database()
        {
            var svc = new FinanceReportService(null!);
            Assert.Equal(FinanceVoucherService.NoBranch, (await svc.TrialBalance(7, 0, new TrialBalanceQueryDto())).Message);
            Assert.Equal(FinanceReportService.BadPeriod, (await svc.TrialBalance(7, 1, new TrialBalanceQueryDto { From = new DateTime(2026, 12, 2), To = new DateTime(2026, 12, 1) })).Message);
        }

        [Fact]
        public void Script_78_only_adds_a_procedure_and_MainDB_101_adds_the_menu()
        {
            var sql = Source("EncryptzAPI", "Database", "ProjectDB", "78_Finance_Trial_Balance.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b|\bALTER\s+TABLE\b|\bCREATE\s+TABLE\s+fin\.|\bDELETE\b|\bUPDATE\s+fin\.|\bINSERT\s+INTO\s+fin\.", sql);
            Assert.Contains("WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId", sql);
            Assert.Contains("WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId", sql);
            Assert.Contains("78_Finance_Trial_Balance.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var main = Source("EncryptzAPI", "Database", "MainDB", "101_Finance_Trial_Balance_Menu.sql");
            Assert.Contains("(N'/finance/reports/trial-balance', N'Finance Trial Balance'", main);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b|\bUPDATE\s+dbo\.", main);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", main);
        }
    }
}
