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
        // ---------------------------------------------------------------------
        // Cash / Bank book (page 16)
        // ---------------------------------------------------------------------

        [Fact]
        public void The_cash_bank_book_needs_View_on_its_menu_and_takes_the_tenant_and_branch_from_the_token()
        {
            foreach (var m in new[] { "CashBank", "CashBankMonths" })
            {
                var r = typeof(FinanceReportsController).GetMethod(m)!.GetCustomAttribute<MenuRightAttribute>()!;
                Assert.Equal((MenuRightKind.View, "/finance/reports/cash-bank"), (r.Right, r.MenuPath));
            }
            var ctl = Source("EncryptzAPI", "Controllers", "FinanceReportsController.cs");
            Assert.Contains("_reports.CashBank(_tenant.CompanyId, _tenant.LocationId, q)", ctl);
            Assert.Contains("_reports.CashBankMonths(_tenant.CompanyId, _tenant.LocationId, ledgerId, q)", ctl);
            Assert.Contains("CashBank = FinanceMenuRightsDto.Of(rights, FinanceReportsController.CashBankMenu)", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
            Assert.NotNull(typeof(FinanceMeDto).GetProperty("CashBank"));
        }

        private static CashBankLedgerRow Cb(int id, string name, int group, int kind, decimal opening, decimal dr = 0, decimal cr = 0, decimal? low = null, DateTime? lowDate = null)
            => new() { LedgerId = id, Name = name, GroupId = group, Kind = kind, IsActive = true, Opening = opening, Debit = dr, Credit = cr, BooksOpening = opening, LowBalance = low, LowDate = lowDate };

        [Fact]
        public void The_cash_bank_list_groups_the_ledgers_adds_them_up_and_marks_cash_below_zero()
        {
            var groups = new[] { G(17, 11, "Bank OD A/c", 2, 21), G(16, 3, "Bank Accounts", 1, 81), G(18, 3, "Cash-in-Hand", 1, 82), G(40, 16, "Fixed Deposits", 1, 1) };
            var day = new DateTime(2026, 12, 14);
            var ledgers = new[] { Cb(42, "SBI OD", 17, 2, -48500), Cb(28, "Federal Bank", 16, 2, 185000, 15000, 36500), Cb(41, "SBI FD", 40, 2, 10000),
                                  Cb(1, "Main Cash", 18, 3, 12400, 5000, 4750), Cb(7, "Petty Cash", 18, 3, 0, 350, 350, -350, day),
                                  Cb(9, "Bank with a dip", 16, 2, 0, 0, 0, -5, day) };   // a bank ledger is never marked
            var r = FinanceReportService.BuildCashBank(groups, ledgers);
            Assert.Equal(new[] { "Bank OD A/c", "SBI OD", "Bank Accounts", "Fixed Deposits", "SBI FD", "Bank with a dip", "Federal Bank", "Cash-in-Hand", "Main Cash", "Petty Cash" },
                         r.Rows.Select(x => x.Name));                                  // Bank OD's parent (Loans) is not a cash / bank group: it is a top row
            Assert.Equal((158900m, 20350m, 41600m, 137650m, 6), (r.Opening, r.Debit, r.Credit, r.Closing, r.Ledgers));
            Assert.Equal(195000m, r.Rows.Single(x => x.Name == "Bank Accounts").Opening);   // its sub-group included
            var neg = Assert.Single(r.BelowZero);
            Assert.Equal((7, day, -350m), (neg.LedgerId, neg.Date, neg.Balance));
        }

        [Fact]
        public void Every_month_of_the_period_is_listed_cut_to_the_period_with_its_closing()
        {
            var rows = new[] { new CashBankMonthRow { Ym = 202612, Debit = 15000, Credit = 36500 }, new CashBankMonthRow { Ym = 202702, Debit = 100 } };
            var m = FinanceReportService.BuildMonths(new DateTime(2026, 11, 15), new DateTime(2027, 2, 10), 185000, rows);
            Assert.Equal(4, m.Count);
            Assert.Equal((new DateTime(2026, 11, 15), new DateTime(2026, 11, 30), 185000m), (m[0].From, m[0].To, m[0].Closing));
            Assert.Equal((new DateTime(2026, 12, 1), new DateTime(2026, 12, 31), 15000m, 36500m, 163500m), (m[1].From, m[1].To, m[1].Debit, m[1].Credit, m[1].Closing));
            Assert.Equal(163500m, m[2].Closing);
            Assert.Equal((new DateTime(2027, 2, 1), new DateTime(2027, 2, 10), 163600m), (m[3].From, m[3].To, m[3].Closing));
            Assert.Single(FinanceReportService.BuildMonths(new DateTime(2026, 12, 20), new DateTime(2026, 12, 20), 0, Array.Empty<CashBankMonthRow>()));
        }

        [Fact]
        public async Task The_cash_bank_book_refuses_no_branch_no_ledger_and_a_bad_period_before_the_database()
        {
            var svc = new FinanceReportService(null!);
            Assert.Equal(FinanceVoucherService.NoBranch, (await svc.CashBank(7, 0, new CashBankQueryDto())).Message);
            Assert.Equal(FinanceReportService.BadPeriod, (await svc.CashBank(7, 1, new CashBankQueryDto { From = new DateTime(2026, 12, 2), To = new DateTime(2026, 12, 1) })).Message);
            Assert.Equal(FinanceReportService.NotCashBank, (await svc.CashBankMonths(7, 1, 0, new CashBankQueryDto())).Message);
            Assert.Equal(FinanceVoucherService.NoBranch, (await svc.CashBankMonths(7, 0, 5, new CashBankQueryDto())).Message);
        }

        [Fact]
        public void Script_79_only_adds_a_procedure_and_MainDB_102_adds_the_menu()
        {
            var sql = Source("EncryptzAPI", "Database", "ProjectDB", "79_Finance_Cash_Bank_Book.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b|\bALTER\s+TABLE\b|\bCREATE\s+TABLE\s+fin\.|\bDELETE\b|\bUPDATE\s+fin\.|\bINSERT\s+INTO\s+fin\.", sql);
            Assert.Contains("WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId", sql);
            Assert.Contains("WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId", sql);
            Assert.Contains("g.LedgerKind IN (2, 3)", sql);
            Assert.Contains("79_Finance_Cash_Bank_Book.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var main = Source("EncryptzAPI", "Database", "MainDB", "102_Finance_Cash_Bank_Book_Menu.sql");
            Assert.Contains("(N'/finance/reports/cash-bank', N'Finance Cash Bank Book'", main);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b|\bUPDATE\s+dbo\.", main);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", main);
        }
        // ---------------------------------------------------------------------
        // Profit & Loss (page 17)
        // ---------------------------------------------------------------------

        [Fact]
        public void The_profit_and_loss_needs_View_on_its_menu_and_takes_the_tenant_and_branch_from_the_token()
        {
            var r = typeof(FinanceReportsController).GetMethod("ProfitLoss")!.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal((MenuRightKind.View, "/finance/reports/profit-loss"), (r.Right, r.MenuPath));
            Assert.Contains("_reports.ProfitLoss(_tenant.CompanyId, _tenant.LocationId, q)", Source("EncryptzAPI", "Controllers", "FinanceReportsController.cs"));
            Assert.Contains("ProfitLoss = FinanceMenuRightsDto.Of(rights, FinanceReportsController.ProfitLossMenu)", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
            Assert.NotNull(typeof(FinanceMeDto).GetProperty("ProfitLoss"));
        }

        private static ProfitLossGroupRow Pg(int id, int? parent, string name, int nature, bool gp, int kind = 0, int sort = 0)
            => new() { GroupId = id, ParentGroupId = parent, Name = name, Nature = nature, AffectsGrossProfit = gp, LedgerKind = kind, SortOrder = sort };
        private static ProfitLossLedgerRow Pl(int id, string name, int group, decimal dr, decimal cr) => new() { LedgerId = id, Name = name, GroupId = group, IsActive = true, Debit = dr, Credit = cr };
        private static readonly ProfitLossGroupRow[] PlGroups =
        {
            Pg(25, 3, "Stock-in-Hand", 1, false, 7), Pg(14, null, "Sales Accounts", 3, true, 5, 100), Pg(6, null, "Direct Incomes", 3, true, 0, 110),
            Pg(9, null, "Indirect Incomes", 3, false, 0, 120), Pg(13, null, "Purchase Accounts", 4, true, 6, 130), Pg(5, null, "Direct Expenses", 4, true, 0, 140),
            Pg(8, null, "Indirect Expenses", 4, false, 0, 150), Pg(40, 8, "Office Expenses", 4, false, 0, 1),
        };

        [Fact]
        public void Gross_and_nett_profit_follow_Tally_and_both_sides_agree()
        {
            var ledgers = new List<ProfitLossLedgerRow>
            {
                new() { LedgerId = 50, Name = "Stock of Spare Parts", GroupId = 25, Stock = true, OpenBal = 38000, CloseBal = 41500 },
                Pl(60, "Service Charges", 14, 0, 320000), Pl(61, "Spare Parts Sales", 14, 2000, 167000), Pl(62, "AMC Income", 6, 0, 42000),
                Pl(70, "Spare Parts Purchase", 13, 110000, 0), Pl(71, "Technician Wages", 5, 96000, 0), Pl(72, "Freight Inward", 5, 4500, 0),
                Pl(80, "Salaries", 8, 120000, 0), Pl(81, "Rent", 8, 60000, 0), Pl(82, "Printing", 40, 6750, 0), Pl(83, "Electricity", 8, 18400, 0),
                Pl(84, "Discount Allowed", 8, 2500, 0), Pl(85, "Bank Charges", 8, 1180, 0),
                Pl(90, "Interest Received", 9, 0, 3400), Pl(91, "Discount Received", 9, 0, 1250),
            };
            var r = FinanceReportService.BuildProfitLoss(PlGroups, ledgers);
            Assert.Equal((38000m, 41500m), (r.OpeningStock, r.ClosingStock));
            Assert.Equal((527000m, 210500m), (r.Sales, r.DirectCost));
            Assert.Equal(320000m, r.GrossProfit);
            Assert.Equal(568500m, r.TradingTotal);
            Assert.Equal((208830m, 4650m, 115820m, 324650m), (r.IndirectExpenses, r.IndirectIncomes, r.NettProfit, r.PlTotal));
            Assert.Equal(21.98m, r.Margin);
            Assert.Equal(new[] { "Sales Accounts", "Service Charges", "Spare Parts Sales", "Direct Incomes", "AMC Income" }, r.TradingCr.Select(x => x.Name));
            Assert.Equal(-165000m, r.TradingCr.Single(x => x.Name == "Spare Parts Sales").Closing);   // a return on the sales side
            var office = r.PlDr.Single(x => x.Name == "Office Expenses");
            Assert.Equal((1, 6750m), (office.Level, office.Closing));                                    // a tenant's own sub-group inside its group
            Assert.Equal(208830m, r.PlDr.Single(x => x.Name == "Indirect Expenses").Closing);
            Assert.DoesNotContain(r.TradingDr.Concat(r.TradingCr).Concat(r.PlDr).Concat(r.PlCr), x => x.Name == "Stock-in-Hand");
        }

        [Fact]
        public void A_loss_shows_on_the_other_side_and_without_sales_there_is_no_margin()
        {
            var r = FinanceReportService.BuildProfitLoss(PlGroups, new[] { Pl(81, "Rent", 8, 25000, 0), Pl(84, "Discount Allowed", 8, 500, 0) });
            Assert.Equal((0m, 0m, -25500m, 25500m, 0m), (r.GrossProfit, r.TradingTotal, r.NettProfit, r.PlTotal, r.Sales));
            Assert.Null(r.Margin);
            // a gross loss: purchases above sales, carried to the Profit & Loss part on the left
            var g = FinanceReportService.BuildProfitLoss(PlGroups, new[] { Pl(60, "Service Charges", 14, 0, 10000), Pl(70, "Purchase", 13, 15000, 0), Pl(90, "Interest", 9, 0, 1000) });
            Assert.Equal((-5000m, 15000m, -4000m), (g.GrossProfit, g.TradingTotal, g.NettProfit));
            Assert.Equal(5000m, g.PlTotal);                                                                // left: gross loss 5,000; right: interest 1,000 + nett loss 4,000
        }

        [Fact]
        public async Task The_profit_and_loss_refuses_no_branch_and_a_bad_period_before_the_database()
        {
            var svc = new FinanceReportService(null!);
            Assert.Equal(FinanceVoucherService.NoBranch, (await svc.ProfitLoss(7, 0, new ProfitLossQueryDto())).Message);
            Assert.Equal(FinanceReportService.BadPeriod, (await svc.ProfitLoss(7, 1, new ProfitLossQueryDto { From = new DateTime(2026, 12, 2), To = new DateTime(2026, 12, 1) })).Message);
        }

        [Fact]
        public void Script_80_only_adds_a_procedure_and_MainDB_103_adds_the_menu()
        {
            var sql = Source("EncryptzAPI", "Database", "ProjectDB", "80_Finance_Profit_Loss.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b|\bALTER\s+TABLE\b|\bCREATE\s+TABLE\s+fin\.|\bDELETE\b|\bUPDATE\s+fin\.|\bINSERT\s+INTO\s+fin\.", sql);
            Assert.Contains("WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId", sql);
            Assert.Contains("WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId", sql);
            Assert.Contains("80_Finance_Profit_Loss.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var main = Source("EncryptzAPI", "Database", "MainDB", "103_Finance_Profit_Loss_Menu.sql");
            Assert.Contains("(N'/finance/reports/profit-loss', N'Finance Profit Loss'", main);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b|\bUPDATE\s+dbo\.", main);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", main);
        }
        // ---- Balance Sheet (page 18) ----

        [Fact]
        public void The_balance_sheet_needs_View_on_its_menu_and_takes_the_tenant_and_branch_from_the_token()
        {
            var r = typeof(FinanceReportsController).GetMethod("BalanceSheet")!.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal((MenuRightKind.View, "/finance/reports/balance-sheet"), (r.Right, r.MenuPath));
            Assert.Contains("_reports.BalanceSheet(_tenant.CompanyId, _tenant.LocationId, q)", Source("EncryptzAPI", "Controllers", "FinanceReportsController.cs"));
            Assert.Contains("BalanceSheet = FinanceMenuRightsDto.Of(rights, FinanceReportsController.BalanceSheetMenu)", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
            Assert.NotNull(typeof(FinanceMeDto).GetProperty("BalanceSheet"));
        }

        private static BalanceSheetGroupRow Bg(int id, int? parent, string name, int nature, int? sys, int sort) =>
            new() { GroupId = id, ParentGroupId = parent, Name = name, Nature = nature, SystemNo = sys, SortOrder = sort };
        private static BalanceSheetLedgerRow Bl(int id, string name, int group, decimal opening, decimal dr = 0, decimal cr = 0, bool pl = false) =>
            new() { LedgerId = id, Name = name, GroupId = group, IsActive = true, Opening = opening, Debit = dr, Credit = cr, PlLedger = pl };
        private static readonly BalanceSheetGroupRow[] BsGroups =
        {
            Bg(2, null, "Capital Account", 2, 2, 10), Bg(23, 2, "Reserves & Surplus", 2, 23, 11),
            Bg(11, null, "Loans (Liability)", 2, 11, 20), Bg(17, 11, "Bank OD A/c", 2, 17, 21),
            Bg(4, null, "Current Liabilities", 2, 4, 30), Bg(26, 4, "Sundry Creditors", 2, 26, 33),
            Bg(7, null, "Fixed Assets", 1, 7, 60), Bg(3, null, "Current Assets", 1, 3, 80),
            Bg(16, 3, "Bank Accounts", 1, 16, 81), Bg(27, 3, "Sundry Debtors", 1, 27, 86),
        };
        private static List<BalanceSheetLedgerRow> BsLedgers(decimal plOpening = 0, decimal plDr = 0) => new()
        {
            Bl(29, "Capital - Leo Joseph", 2, -500000),
            Bl(16, "Profit & Loss A/c", 23, plOpening, plDr, 0, pl: true),
            Bl(42, "SBI OD Account", 17, -48500),
            Bl(24, "Kerala Electricals Supply", 26, -50000, 10000, 72680),
            Bl(70, "Service Van KL-08-BX-4521", 7, 285000),
            Bl(28, "Federal Bank - Current A/c", 16, 185000, 100000, 121500),
            Bl(39, "Mary Thomas Clinic", 27, 120000, 300000, 161650),
        };

        [Fact]
        public void Liabilities_and_profit_equal_the_assets_with_the_strip_figures()
        {
            var r = FinanceReportService.BuildBalanceSheet(BsGroups, BsLedgers(), 0, 45670, 0);
            Assert.Equal(new[] { "Capital Account", "Loans (Liability)", "Current Liabilities" }, r.Liabilities.Where(x => x.Level == 0).Select(x => x.Name));
            Assert.Equal(new[] { "Fixed Assets", "Current Assets" }, r.Assets.Where(x => x.Level == 0).Select(x => x.Name));
            Assert.DoesNotContain(r.Liabilities, x => x.Name == "Profit & Loss A/c" || x.Name == "Reserves & Surplus");   // the line, not a ledger
            Assert.Equal(-112680m, r.Liabilities.Single(x => x.Name == "Current Liabilities").Closing);
            Assert.Equal(163500m, r.Assets.Single(x => x.Name == "Bank Accounts").Closing);
            Assert.Equal(45670m, r.PlCurrent);
            Assert.Equal(45670m, r.PlTotal);
            Assert.Equal(0m, r.Difference);
            Assert.Equal(706850m, r.Total);
            Assert.Equal(r.TotalAssets, r.TotalLiabilities);
            Assert.Equal(545670m, r.OwnFunds);
            Assert.Equal(161180m, r.OtherLiabilities);
            Assert.Equal(421850m, r.CurrentAssets);
            Assert.Equal(112680m, r.CurrentLiabilities);
            Assert.Equal(309170m, r.WorkingCapital);
            Assert.Equal(3.74m, r.CurrentRatio);
        }

        [Fact]
        public void The_profit_line_holds_earlier_profit_the_ledger_and_transfers_a_difference_goes_on_the_short_side()
        {
            // earlier profit 10,000, the ledger had 30,000 Cr on From, 5,000 Dr taken out in the period
            var r = FinanceReportService.BuildBalanceSheet(BsGroups, BsLedgers(-30000, 5000), 10000, 20000, 0);
            Assert.Equal(40000m, r.PlOpening);
            Assert.Equal(-5000m, r.PlTransferred);
            Assert.Equal(55000m, r.PlTotal);
            Assert.Equal(706850m - 661180m - 55000m, r.Difference);
            Assert.Equal(r.TotalAssets, r.TotalLiabilities);

            var d = FinanceReportService.BuildBalanceSheet(BsGroups, BsLedgers(), 0, 19670, 26000);     // openings 26,000 more Dr
            Assert.Equal(26000m, d.Difference);
            Assert.Equal(26000m, d.OpeningDifference);
            Assert.Equal(706850m, d.TotalLiabilities);
            Assert.Equal(706850m, d.TotalAssets);

            var loss = FinanceReportService.BuildBalanceSheet(BsGroups, BsLedgers(), 0, -25500, 0);  // a loss: assets side is short
            Assert.Equal(-25500m, loss.PlTotal);
            Assert.Equal(706850m - 661180m + 25500m, loss.Difference);

            var noCl = FinanceReportService.BuildBalanceSheet(BsGroups, BsLedgers().Where(l => l.GroupId != 26).ToList(), 0, 0, 0);
            Assert.Null(noCl.CurrentRatio);
        }

        [Fact]
        public async Task The_balance_sheet_refuses_no_branch_and_a_bad_period_before_the_database()
        {
            var svc = new FinanceReportService(null!);
            Assert.Equal(FinanceVoucherService.NoBranch, (await svc.BalanceSheet(7, 0, new BalanceSheetQueryDto())).Message);
            Assert.Equal(FinanceReportService.BadPeriod, (await svc.BalanceSheet(7, 1, new BalanceSheetQueryDto { From = new DateTime(2026, 12, 2), To = new DateTime(2026, 12, 1) })).Message);
        }

        [Fact]
        public void Script_81_only_adds_a_procedure_and_MainDB_104_adds_the_menu()
        {
            var sql = Source("EncryptzAPI", "Database", "ProjectDB", "81_Finance_Balance_Sheet.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b|\bALTER\s+TABLE\b|\bCREATE\s+TABLE\s+fin\.|\bDELETE\b|\bUPDATE\s+fin\.|\bINSERT\s+INTO\s+fin\.", sql);
            Assert.Contains("WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId", sql);
            Assert.Contains("WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId", sql);
            Assert.Contains("81_Finance_Balance_Sheet.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var main = Source("EncryptzAPI", "Database", "MainDB", "104_Finance_Balance_Sheet_Menu.sql");
            Assert.Contains("(N'/finance/reports/balance-sheet', N'Finance Balance Sheet'", main);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b|\bUPDATE\s+dbo\.", main);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", main);
        }

        // ── Voucher Register (page 19) ──

        [Fact]
        public void The_register_needs_View_on_its_menu_and_each_type_needs_View_on_its_own_page()
        {
            foreach (var name in new[] { "Months", "Register", "Print" })
            {
                var r = typeof(FinanceVoucherRegisterController).GetMethod(name)!.GetCustomAttribute<MenuRightAttribute>()!;
                Assert.Equal((MenuRightKind.View, "/finance/vouchers/register"), (r.Right, r.MenuPath));
            }
            Assert.Contains("VoucherRegister = FinanceMenuRightsDto.Of(rights, FinanceVoucherRegisterController.Menu)", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
            var src = Source("EncryptzAPI", "Controllers", "FinanceVoucherRegisterController.cs");
            Assert.Contains("_tenant.CompanyId, _tenant.LocationId", src);
            Assert.Equal(new[] { 3, 4, 5, 6, 7, 8 }, FinanceVoucherRegisterController.TypeMenus.Select(t => t.type).OrderBy(t => t));
        }

        [Fact]
        public void Only_the_types_asked_that_the_caller_may_view_are_listed_and_none_means_no_rows()
        {
            var allowed = new[] { 3, 5 };
            Assert.Equal(("3,5", true), FinanceReportService.RegisterTypes(null, allowed));
            Assert.Equal(("5", true), FinanceReportService.RegisterTypes("5,4", allowed));
            Assert.Equal(("0", true), FinanceReportService.RegisterTypes("4", allowed));
            Assert.Equal(("0", true), FinanceReportService.RegisterTypes(null, Array.Empty<int>()));
            Assert.Equal(("0", true), FinanceReportService.RegisterTypes("1,2", new[] { 1, 2 }));     // Sales and Purchase are not built
            Assert.False(FinanceReportService.RegisterTypes("3;drop", allowed).ok);
        }

        [Fact]
        public void The_other_side_and_the_first_cheque_number_are_shown_for_each_voucher()
        {
            var r = new VoucherRegisterRowDto
            {
                VoucherTypeId = 3,
                Lines =
                {
                    new LedgerReportLineDto { LineNum = 1, LedgerId = 42, LedgerName = "Bank OD A/c", LedgerKind = 2, DrCr = "D", Amount = 50500, InstrumentNo = "1234" },
                    new LedgerReportLineDto { LineNum = 2, LedgerId = 33, LedgerName = "ABC HOSPITAL", LedgerKind = 1, DrCr = "C", Amount = 48500 },
                    new LedgerReportLineDto { LineNum = 3, LedgerId = 24, LedgerName = "Anand Hardware Stores", LedgerKind = 1, DrCr = "C", Amount = 2000 },
                },
            };
            FinanceReportService.SetMainLedger(r);
            FinanceReportService.SetOtherSide(r);
            Assert.Equal(("ABC HOSPITAL", "C", 1, "Bank OD A/c", "1234"), (r.MainLedger, r.Side, r.More, r.OtherSide, r.InstrumentNo));
            r.Lines.Add(new LedgerReportLineDto { LineNum = 4, LedgerId = 1, LedgerName = "Main Cash", LedgerKind = 3, DrCr = "D", Amount = 0 });
            FinanceReportService.SetOtherSide(r);
            Assert.Equal("Bank OD A/c + 1", r.OtherSide);
            Assert.False(r.OutOfOrder);
            r.PrevDate = new DateTime(2026, 12, 21);
            Assert.True(r.OutOfOrder);
        }

        [Fact]
        public void Every_month_of_the_register_period_is_listed_cut_to_the_period()
        {
            var rows = new List<VoucherRegisterMonthRow>
            {
                new() { Ym = 202612, VoucherTypeId = 3, Vouchers = 2, Cancelled = 1, Amount = 65500 },
                new() { Ym = 202612, VoucherTypeId = 5, Vouchers = 3, Cancelled = 1, Amount = 71500 },
            };
            var m = FinanceReportService.BuildRegisterMonths(new DateTime(2026, 11, 15), new DateTime(2027, 1, 10), rows);
            Assert.Equal(new[] { 202611, 202612, 202701 }, m.Select(x => x.Ym));
            Assert.Equal((new DateTime(2026, 11, 15), new DateTime(2026, 11, 30)), (m[0].From, m[0].To));
            Assert.Equal((new DateTime(2027, 1, 1), new DateTime(2027, 1, 10)), (m[2].From, m[2].To));
            Assert.Equal((5, 2, 137000m, 2), (m[1].Vouchers, m[1].Cancelled, m[1].Amount, m[1].ByType.Count));
            Assert.Equal(0, m[0].Vouchers);
        }

        [Fact]
        public void Bulk_print_takes_up_to_200_ids_in_the_order_given()
        {
            var ok = FinanceVoucherService.PrintIds("12, 15,9,12");
            Assert.Equal(new[] { 12, 15, 9 }, ok.ids);
            Assert.Null(ok.problem);
            Assert.Equal(FinanceVoucherService.BadPrint, FinanceVoucherService.PrintIds("").problem);
            Assert.Equal(FinanceVoucherService.BadPrint, FinanceVoucherService.PrintIds("1,x").problem);
            Assert.Equal(FinanceVoucherService.BadPrint, FinanceVoucherService.PrintIds("0").problem);
            Assert.Equal(FinanceVoucherService.TooManyPrint, FinanceVoucherService.PrintIds(string.Join(",", Enumerable.Range(1, 201))).problem);
            Assert.Null(FinanceVoucherService.PrintIds(string.Join(",", Enumerable.Range(1, 200))).problem);
        }

        [Fact]
        public async Task The_register_refuses_no_branch_a_bad_period_bad_amounts_and_bad_prints_before_the_database()
        {
            var svc = new FinanceReportService(null!);
            var all = new[] { 3, 4, 5, 6 };
            Assert.Equal(FinanceVoucherService.NoBranch, (await svc.VoucherRegister(7, 0, new VoucherRegisterQueryDto(), all)).Message);
            Assert.Equal(FinanceVoucherService.NoBranch, (await svc.VoucherRegisterMonths(7, 0, new VoucherRegisterQueryDto(), all)).Message);
            Assert.Equal(FinanceReportService.BadPeriod, (await svc.VoucherRegister(7, 1, new VoucherRegisterQueryDto { From = new DateTime(2026, 12, 2), To = new DateTime(2026, 12, 1) }, all)).Message);
            Assert.Equal(FinanceReportService.BadAmounts, (await svc.VoucherRegister(7, 1, new VoucherRegisterQueryDto { AmountFrom = 500, AmountTo = 100 }, all)).Message);
            Assert.Equal(FinanceReportService.BadTypes, (await svc.VoucherRegister(7, 1, new VoucherRegisterQueryDto { Types = "a" }, all)).Message);
            var vs = new FinanceVoucherService(null!, null!);
            Assert.Equal(FinanceVoucherService.NoBranch, (await vs.GetMany(7, 0, all, new[] { 1 })).Message);
            Assert.Equal(FinanceVoucherService.TooManyPrint, (await vs.GetMany(7, 1, all, Enumerable.Range(1, 201).ToList())).Message);
        }

        [Fact]
        public void Script_82_only_adds_procedures_and_MainDB_105_adds_the_menu()
        {
            var sql = Source("EncryptzAPI", "Database", "ProjectDB", "82_Finance_Voucher_Register.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b|\bALTER\s+TABLE\b|\bCREATE\s+TABLE\s+fin\.|\bDELETE\b|\bUPDATE\s+fin\.|\bINSERT\s+INTO\s+fin\.", sql);
            Assert.Equal(2, System.Text.RegularExpressions.Regex.Matches(sql, "WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherDate <= @To").Count);
            Assert.Contains("82_Finance_Voucher_Register.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            var main = Source("EncryptzAPI", "Database", "MainDB", "105_Finance_Voucher_Register_Menu.sql");
            Assert.Contains("(N'/finance/vouchers/register', N'Finance Voucher Register'", main);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b|\bUPDATE\s+dbo\.", main);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", main);
        }

        // ---- Outstanding and Accounts (page 20) ----

        private static readonly DateTime AsOn = new(2026, 12, 21);

        [Theory]
        [InlineData(-5, false, 0)]
        [InlineData(0, false, 0)]
        [InlineData(1, false, 1)]
        [InlineData(30, false, 1)]
        [InlineData(31, false, 2)]
        [InlineData(61, false, 3)]
        [InlineData(91, false, 4)]
        [InlineData(0, true, 1)]
        [InlineData(45, true, 2)]
        public void Ageing_columns(int days, bool byBill, int bucket) => Assert.Equal(bucket, FinanceReportService.Bucket(days, byBill));

        [Fact]
        public void The_due_date_is_the_bills_own_else_the_bill_date_plus_the_credit_days()
        {
            Assert.Equal(new DateTime(2026, 12, 1), FinanceReportService.DueOf(new DateTime(2026, 11, 1), new DateTime(2026, 12, 1), 45));
            Assert.Equal(new DateTime(2026, 12, 16), FinanceReportService.DueOf(new DateTime(2026, 11, 1), null, 45));
            Assert.Equal(new DateTime(2026, 11, 1), FinanceReportService.DueOf(new DateTime(2026, 11, 1), null, null));
        }

        private static OutstandingRefRow Ref(int ledger, string no, DateTime date, DateTime? due, string drCr, decimal pending, int kind = 1)
            => new() { LedgerId = ledger, Source = "V", RefKind = kind, RefNo = no, RefDate = date, DueDate = due, DrCr = drCr, Original = pending, Pending = pending };

        [Fact]
        public void A_bill_wise_party_is_aged_by_its_bills_the_advance_is_a_minus_line_and_the_rest_is_on_account()
        {
            var party = new OutstandingPartyRow { LedgerId = 1, Name = "Mary Thomas Clinic", IsBillWise = true, CreditDays = 30, Balance = 52500 };
            var refs = new List<OutstandingRefRow>
            {
                Ref(1, "INV-0413", new DateTime(2026, 9, 1), null, "D", 15000),     // due 1 Oct: 81 days late
                Ref(1, "INV-0500", new DateTime(2026, 12, 10), null, "D", 40000),   // due 9 Jan: not due
                Ref(1, "ADV-1", new DateTime(2026, 12, 15), null, "C", 4000, 3),     // an advance received
            };
            var o = FinanceReportService.BuildOutstanding(new[] { party }, refs, Array.Empty<OutstandingEntryRow>(), AsOn, false);
            var p = Assert.Single(o.Receivables.Parties);
            Assert.Empty(o.Payables.Parties);
            Assert.Equal((40000m, 0m, 0m, 15000m, 0m), (p.NotDue, p.Days30, p.Days60, p.Days90, p.Over90));
            Assert.Equal(-4000m + 1500m, p.OnAccount);         // 52,500 − (55,000 − 4,000) = 1,500 on account, less the advance
            Assert.Equal(52500m, p.Pending);
            Assert.Equal(15000m, p.Overdue);
            Assert.Equal(2, p.Bills);
            Assert.Equal(new[] { "bill", "bill", "advance", "onaccount" }, p.Lines.Select(l => l.Kind));
            Assert.Equal(81, p.Lines[0].OverdueDays);
            Assert.Null(p.Lines[1].OverdueDays);
            Assert.Equal(-4000m, p.Lines[2].Pending);
            Assert.Equal(4000m, o.Receivables.Advances);
            Assert.Equal(52500m, o.Receivables.Pending);
        }

        [Fact]
        public void A_party_that_is_not_bill_wise_is_aged_first_in_first_out()
        {
            var party = new OutstandingPartyRow { LedgerId = 2, Name = "Anand Hardware Stores", Balance = -12000, CreditDays = null };
            var entries = new List<OutstandingEntryRow>
            {
                new() { LedgerId = 2, PostDate = new DateTime(2026, 4, 1), Credit = 20000 },                          // the opening
                new() { LedgerId = 2, PostDate = new DateTime(2026, 6, 1), Debit = 18000, VoucherId = 5, VoucherNo = "PV/0003" },
                new() { LedgerId = 2, PostDate = new DateTime(2026, 11, 1), Credit = 7000, VoucherId = 8, VoucherNo = "JV/0004" },
                new() { LedgerId = 2, PostDate = new DateTime(2026, 12, 11), Credit = 3000, VoucherId = 9, VoucherNo = "JV/0009" },
            };
            var o = FinanceReportService.BuildOutstanding(new[] { party }, Array.Empty<OutstandingRefRow>(), entries, AsOn, false);
            var p = Assert.Single(o.Payables.Parties);
            Assert.Equal(12000m, p.Balance);
            // newest first until 12,000 is covered: 3,000 (10 days), 7,000 (50 days), 2,000 of the opening (264 days)
            Assert.Equal(new[] { 2000m, 7000m, 3000m }, p.Lines.Select(l => l.Pending));
            Assert.Equal("Opening balance", p.Lines[0].RefNo);
            Assert.Equal((0m, 3000m, 7000m, 0m, 2000m, 0m), (p.NotDue, p.Days30, p.Days60, p.Days90, p.Over90, p.OnAccount));
            Assert.Equal(12000m, p.Overdue);   // no credit days: due on the day
            // by bill date the same columns
            var b = FinanceReportService.BuildOutstanding(new[] { party }, Array.Empty<OutstandingRefRow>(), entries, AsOn, true).Payables.Parties[0];
            Assert.Equal((3000m, 7000m, 2000m), (b.Days30, b.Days60, b.Over90));
        }

        [Fact]
        public void A_party_with_no_balance_is_left_out_and_the_sides_add_up()
        {
            var parties = new[]
            {
                new OutstandingPartyRow { LedgerId = 1, Name = "A", IsBillWise = true, Balance = 0 },
                new OutstandingPartyRow { LedgerId = 2, Name = "B", IsBillWise = true, Balance = 1000 },
                new OutstandingPartyRow { LedgerId = 3, Name = "C", IsBillWise = true, Balance = 2500 },
            };
            var refs = new List<OutstandingRefRow> { Ref(1, "X", AsOn, null, "D", 500), Ref(1, "Y", AsOn, null, "C", 500), Ref(3, "Z", AsOn.AddDays(-40), null, "D", 2500) };
            var o = FinanceReportService.BuildOutstanding(parties, refs, Array.Empty<OutstandingEntryRow>(), AsOn, false);
            Assert.Equal(new[] { "B", "C" }, o.Receivables.Parties.Select(p => p.Name));
            Assert.Equal((3500m, 1000m, 2500m, 2500m), (o.Receivables.Pending, o.Receivables.OnAccount, o.Receivables.Days60, o.Receivables.Overdue));
            Assert.All(o.Receivables.Parties, p => Assert.Equal(p.Balance, p.Lines.Sum(l => l.Pending)));
        }

        [Fact]
        public async Task Outstanding_and_group_vouchers_refuse_before_the_database()
        {
            var svc = new FinanceReportService(null!);
            Assert.Equal(FinanceVoucherService.NoBranch, (await svc.Outstanding(7, 0, new OutstandingQueryDto())).Message);
            Assert.Equal(FinanceVoucherService.NoBranch, (await svc.GroupVouchers(7, 0, new GroupVouchersQueryDto { GroupId = 3 })).Message);
            Assert.Equal(FinanceReportService.NoGroup, (await svc.GroupVouchers(7, 1, new GroupVouchersQueryDto())).Message);
            Assert.Equal(FinanceReportService.BadPeriod, (await svc.GroupVouchers(7, 1, new GroupVouchersQueryDto { GroupId = 3, From = new DateTime(2026, 12, 2), To = new DateTime(2026, 12, 1) })).Message);
        }

        [Fact]
        public void Outstanding_and_accounts_need_their_view_right()
        {
            var type = typeof(FinanceReportsController);
            foreach (var (m, path) in new[] { ("Outstanding", "/finance/reports/outstanding"), ("GroupSummary", "/finance/reports/accounts"), ("GroupVouchers", "/finance/reports/accounts") })
            {
                var r = type.GetMethod(m)!.GetCustomAttribute<MenuRightAttribute>()!;
                Assert.Equal((MenuRightKind.View, path), (r.Right, r.MenuPath));
            }
            var me = Source("EncryptzAPI", "Controllers", "FinanceController.cs");
            Assert.Contains("Outstanding = FinanceMenuRightsDto.Of(rights, FinanceReportsController.OutstandingMenu)", me);
            Assert.Contains("Accounts = FinanceMenuRightsDto.Of(rights, FinanceReportsController.AccountsMenu)", me);
        }

        [Fact]
        public void Script_83_only_adds_procedures_and_MainDB_106_107_add_the_menus()
        {
            var sql = Source("EncryptzAPI", "Database", "ProjectDB", "83_Finance_Outstanding_Group_Vouchers.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b|\bALTER\s+TABLE\b|\bCREATE\s+TABLE\s+fin\.|\bDELETE\b|\bUPDATE\s+fin\.|\bINSERT\s+INTO\s+fin\.", sql);
            Assert.Contains("83_Finance_Outstanding_Group_Vouchers.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            foreach (var (file, row) in new[] { ("106_Finance_Outstanding_Menu.sql", "(N'/finance/reports/outstanding', N'Finance Outstanding'"), ("107_Finance_Accounts_Menu.sql", "(N'/finance/reports/accounts', N'Finance Accounts'") })
            {
                var main = Source("EncryptzAPI", "Database", "MainDB", file);
                Assert.Contains(row, main);
                Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b|\bUPDATE\s+dbo\.", main);
                Assert.DoesNotMatch(@"(?im)^\s*USE\s", main);
            }
        }
    }
}
