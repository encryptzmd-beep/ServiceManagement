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
using R = EncryptzBL.Common.Finance.BankRecRules;

namespace EncryptzTests
{
    /// <summary>Finance › Banking › Bank Reconciliation and Statement templates (page 56; ProjectDB 131, MainDB 143).</summary>
    public class BankRecTests
    {
        private const string Script = "131_Finance_Bank_Reconciliation.sql";
        private static readonly DateTime Today = new(2026, 12, 31);
        private static DateTime D(int day, int month = 12) => new(2026, month, day);
        /// <summary>Plus = received.</summary>
        private static BankEntryRow E(int id, decimal amount, int day = 10, string no = "", int? type = 1, string? party = "Joseph Textiles", string? reference = null, int month = 12)
            => new() { VoucherId = id, DrCr = amount > 0 ? "D" : "C", Amount = Math.Abs(amount), EntryDate = D(day, month), RefNo = no, RefType = type, Party = party, Reference = reference, VoucherNo = $"V/{id}" };
        private static BankLineRow L(int id, decimal amount, int day = 12, string text = "TRANSFER", string? no = null, decimal? balance = null)
            => new() { LineId = id, LineDate = D(day), Text = text, RefNo = no, Deposited = Math.Max(0, amount), Withdrawn = Math.Max(0, -amount), Balance = balance };
        private static R.Found Match(BankLineRow[] l, BankEntryRow[] e, params BankApartRow[] apart) => R.Match(l, e, apart);

        // ── matching ─────

        [Fact]
        public void The_number_and_the_amount_together_are_sure()
        {
            Assert.Single(Match(new[] { L(1, -100, text: "CLG CHQ 000231 JOSEPH") }, new[] { E(5, -100, no: "231") }).Sure);
            Assert.Single(Match(new[] { L(1, -100, no: "000231") }, new[] { E(5, -100, no: "000231") }).Sure);
            Assert.Single(Match(new[] { L(1, 250, text: "NEFT-SBIN0026123456-MARY") }, new[] { E(5, 250, no: "sbin0026123456", type: 2) }).Sure);
            Assert.Single(Match(new[] { L(1, 250, text: "UPI 634512340987 PAYMENT") }, new[] { E(5, 250, type: 5, reference: "634512340987") }).Sure);
            Assert.Empty(Match(new[] { L(1, -100, text: "CHQ 000231") }, new[] { E(5, 100, no: "000231") }).Sure);                  // the other side
            Assert.Empty(Match(new[] { L(1, -101, text: "CHQ 000231") }, new[] { E(5, -100, no: "000231") }).Sure);
            Assert.Empty(Match(new[] { L(1, -100, text: "HOUSE 12 RENT") }, new[] { E(5, -100, no: "12", type: 9) }).Sure);          // too short to prove anything
            Assert.Empty(Match(new[] { L(1, -100, text: "CHQ 000000") }, new[] { E(5, -100, no: "000000") }).Sure);
            Assert.Empty(Match(new[] { L(1, -100, text: "CHQ 000231") }, new[] { E(5, -100, no: "000231", month: 5) }).Sure);        // seven months before
        }

        [Fact]
        public void Two_that_could_be_it_are_for_a_person()
        {
            var r = Match(new[] { L(1, -100, text: "CHQ 000231") }, new[] { E(5, -100, no: "000231", day: 11), E(6, -100, no: "000231", day: 2) });
            Assert.Empty(r.Sure);
            Assert.Equal((5, 1), (r.Perhaps[1].Entry.VoucherId, r.Perhaps[1].Others));
            Assert.Empty(Match(new[] { L(1, -100, text: "CHQ 000231"), L(2, -100, text: "CHQ 000231", day: 13) }, new[] { E(5, -100, no: "000231") }).Sure);
        }

        [Fact]
        public void The_same_amount_is_perhaps_and_the_name_and_the_nearest_day_decide()
        {
            var r = Match(new[] { L(1, 500, text: "NEFT MARY THOMAS"), L(2, 500, day: 13) }, new[] { E(5, 500, day: 12, party: "Al Noor Trading"), E(6, 500, day: 1, party: "Mary Thomas"), E(7, 499) });
            Assert.Equal((6, 5), (r.Perhaps[1].Entry.VoucherId, r.Perhaps[2].Entry.VoucherId));
            Assert.Empty(Match(new[] { L(1, 500, day: 1) }, new[] { E(5, 500, day: 20) }).Perhaps);                                   // the entry is much later
            // an entry with a line of its own is no choice; one with a typed date is
            var taken = E(5, 500); taken.LineId = 9; var typed = E(6, 500); typed.MatchId = 3; typed.ClearDate = D(11);
            Assert.Equal(6, Match(new[] { L(1, 500) }, new[] { taken, typed }).Perhaps[1].Entry.VoucherId);
        }

        [Fact]
        public void What_a_person_took_apart_stays_apart()
        {
            var e = E(5, -100, no: "000231");
            var r = Match(new[] { L(1, -100, text: "CHQ 000231") }, new[] { e }, new BankApartRow { LineId = 1, VoucherId = 5, DrCr = "C", Amount = 100, RefNo = "000231", Nth = 1 });
            Assert.Empty(r.Sure); Assert.Empty(r.Perhaps);
        }

        [Fact]
        public void A_big_account_is_matched_quickly()
        {
            var e = Enumerable.Range(1, 40000).Select(i => E(i, i % 3 == 0 ? -500 : 100 + i % 700, i % 28 + 1, i.ToString("000000"))).ToArray();
            var l = Enumerable.Range(1, 5000).Select(i => L(i, i % 3 == 0 ? -500 : 100 + i % 700, i % 28 + 1, i % 2 == 0 ? $"CHQ {i:000000}" : "TRANSFER")).ToArray();
            var t = System.Diagnostics.Stopwatch.StartNew();
            var r = Match(l, e);
            Assert.True(t.ElapsedMilliseconds < 5000, $"{t.ElapsedMilliseconds} ms");
            Assert.Equal((2500, 2500), (r.Sure.Count, r.Perhaps.Count));
        }

        // ── the day ─────

        [Fact]
        public void The_books_the_open_entries_and_the_lines_explain_the_balance_of_the_bank()
        {
            var after = E(3, -40, 20); after.ClearDate = Today.AddDays(3); after.MatchId = 1;
            var ahead = E(4, 70); ahead.EntryDate = Today.AddDays(2); ahead.ClearDate = D(30); ahead.MatchId = 2;
            var r = new BankRecDto { To = Today };
            var entries = new[] { E(1, -100), E(2, 250), after, ahead, new BankEntryRow { OldEntryId = 9, DrCr = "C", Amount = 5, EntryDate = D(1, 3), Party = "Mary" } };
            var lines = new[] { L(1, -12, text: "CHARGES"), L(2, 250) };
            R.Show(r, new BankHeadRow { BookBalance = 1000, BankBalance = 1223, LastLine = D(30) }, entries, lines, Match(lines, entries));
            Assert.Equal((3, 145m, 1, 250m, 70m), (r.PaidCount, r.Paid, r.ReceivedCount, r.Received, r.Ahead));
            Assert.Equal((965m, 258m, 238m, 20m), (r.ShouldBe, r.Difference, r.LinesNet, r.NotExplained));
            Assert.Equal((4, 1, 2), (r.EntryCount, r.AheadEntries.Count, r.LineCount));
            Assert.Equal((null, "v:2:D:250.00:1:"), (r.Lines[0].Perhaps, r.Lines[1].Perhaps!.Key));
            Assert.Contains(r.Entries, e => e.Key == "o:9");
            R.Show(r, new BankHeadRow { BookBalance = 1000 }, entries, Array.Empty<BankLineRow>(), new());
            Assert.Null(r.Difference); Assert.Null(r.NotExplained);
        }

        [Fact]
        public void Several_vouchers_of_one_line_must_come_to_its_amount()
        {
            Assert.Null(R.SameProblem(L(1, 300), new[] { E(1, 100), E(2, 200) }));
            Assert.Null(R.SameProblem(L(1, 980), new[] { E(1, 1000), E(2, -20) }));              // the bank kept its charge
            Assert.Equal("The chosen entries come to 100.00 received, the line of the bank is 300.00 received.", R.SameProblem(L(1, 300), new[] { E(1, 100) }));
            Assert.NotNull(R.SameProblem(L(1, 300), Array.Empty<BankEntryRow>()));
            Assert.Equal(new[] { 2, 3, 1 }, R.Choices(L(1, 300), new[] { E(1, -300), E(2, 300), E(3, 50), E(4, 300, month: 3) }).Select(e => e.VoucherId));
        }

        [Fact]
        public void The_clear_date_is_a_day_that_can_be()
        {
            Assert.Null(R.DateProblem(D(10), D(31), Today));
            Assert.Null(R.DateProblem(D(10), D(2), Today));
            Assert.Contains("after today", R.DateProblem(D(10), Today.AddDays(1), Today));
            Assert.Contains("long before", R.DateProblem(D(10), D(1, 9), Today));
            Assert.NotNull(R.DateProblem(D(10), null, Today));
        }

        // ── import ─────

        private static BankImportLineDto I(int day, decimal amount, decimal? balance = null, string text = "TRANSFER") => new() { Date = D(day), Text = text, Withdrawn = Math.Max(0, -amount), Deposited = Math.Max(0, amount), Balance = balance };

        [Fact]
        public void Lines_are_checked_and_lines_from_before_are_left_out()
        {
            var (lines, no) = R.Read(new[] { I(3, 10, 110, "  A   B "), I(2, 5), I(3, 10, 120) }, Today);
            Assert.Null(no);
            Assert.Equal(new[] { "TRANSFER", "A B", "TRANSFER" }, lines.Select(l => l.Text));
            Assert.Contains("no lines", R.Read(null, Today).Problem);
            Assert.Contains("order of day and month", R.Read(new[] { new BankImportLineDto { Date = Today.AddDays(1), Deposited = 1 } }, Today).Problem);
            Assert.Contains("an amount withdrawn or", R.Read(new[] { new BankImportLineDto { Date = D(1), Deposited = 1, Withdrawn = 1 } }, Today).Problem);
            Assert.Contains("an amount withdrawn or", R.Read(new[] { new BankImportLineDto { Date = D(1), Deposited = -1 } }, Today).Problem);
            Assert.Contains("wrong way round", R.Read(new[] { I(1, 10, 100), I(2, 10, 90), I(3, 10, 80), I(4, 10, 70) }, Today).Problem);
            Assert.Contains("20,000", R.Read(Enumerable.Repeat(I(1, 1), 20001).ToList(), Today).Problem);

            var two = new[] { L(0, 100), L(0, 100), L(0, 50) };
            Assert.Equal(2, R.New(two, new[] { L(0, 100) }).Count);                               // two equal lines of a day are two
            Assert.Empty(R.New(two, two));
        }

        [Fact]
        public void A_template_says_every_column_it_needs()
        {
            BankTemplateDto T() => new() { Name = " Federal  Bank ", DateOrder = 1, AmountKind = 1, ColDate = "Date", ColText = "Particulars", ColOut = "Withdrawals", ColIn = "Deposits", ColAmount = "x", ColSide = "y" };
            string? P(Action<BankTemplateDto> change) { var t = T(); change(t); return R.Template(t); }
            var ok = T();
            Assert.Null(R.Template(ok));
            Assert.Equal(("Federal Bank", null, null), (ok.Name, ok.ColAmount, ok.ColSide));
            Assert.Contains("name", P(t => t.Name = " ")); Assert.Contains("date", P(t => t.ColDate = "")); Assert.Contains("description", P(t => t.ColText = null));
            Assert.Contains("same column", P(t => t.ColIn = t.ColOut)); Assert.Contains("amount", P(t => { t.AmountKind = 3; t.ColAmount = null; }));
            Assert.NotNull(P(t => t.DateOrder = 4)); Assert.NotNull(P(t => t.AmountKind = 0));
            Assert.Null(P(t => { t.AmountKind = 2; t.ColOut = null; }));
        }

        // ── script and rights ─────

        [Fact]
        public void The_script_changes_no_table_that_was_there_and_the_page_needs_its_right()
        {
            var sql = Project(Script);
            foreach (Match m in Regex.Matches(sql, @"(?:UPDATE|DELETE|INSERT INTO|DELETE FROM)\s+fin\.(\w+)")) Assert.StartsWith("Bank", m.Groups[1].Value);
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bUSE\s+\[|\bALTER\s+(COLUMN|TABLE)\b"), sql);
            Assert.Contains($"(N'{FinanceBankRecController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "143_Finance_Bank_Reconciliation_Menu.sql"));
            Assert.Contains(R.AuditEntity, AuditTrailRules.Entities); Assert.Contains(R.TemplateEntity, AuditTrailRules.Entities);
            var rights = typeof(FinanceBankRecController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly).ToDictionary(x => x.Name, x => x.GetCustomAttribute<MenuRightAttribute>()!);
            Assert.All(rights.Values, r => Assert.Equal(FinanceBankRecController.Menu, r.MenuPath));
            Assert.Equal("Choices:Edit Clear:Edit Cleared:View ClearOlder:Edit Day:View Import:Create Match:Edit OldRemove:Edit OldSave:Edit Preview:Create Same:Edit Statements:View TakeBack:Create TemplateRemove:Edit Templates:View TemplateSave:Edit Undo:Edit",
                string.Join(" ", rights.OrderBy(x => x.Key, StringComparer.OrdinalIgnoreCase).Select(x => $"{x.Key}:{x.Value.Right}")));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_an_account_is_cleared_imported_and_undone()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZBR_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, Gstr1Tests.Tables);
                await Exec(cs, GstFiledTests.Audit);
                await Exec(cs, @"
ALTER TABLE fin.Voucher ADD Reference NVARCHAR(60);
ALTER TABLE fin.Ledger ADD GroupId INT DEFAULT 1, IsActive BIT DEFAULT 1, BankName NVARCHAR(100), AccountNo NVARCHAR(30);
CREATE TABLE fin.AccountGroup (GroupId INT PRIMARY KEY, CompanyId INT, LedgerKind TINYINT);
CREATE TABLE fin.FinancialYear (FinancialYearId INT IDENTITY PRIMARY KEY, CompanyId INT, StartDate DATE, IsBooksStartYear BIT);
CREATE TABLE fin.LedgerOpening (LedgerId INT, CompanyId INT, LocationId INT, Amount DECIMAL(18,2), DrCr CHAR(1));
CREATE TABLE fin.LedgerMonthBalance (CompanyId INT, LocationId INT, LedgerId INT, Ym INT, Debit DECIMAL(18,2), Credit DECIMAL(18,2));
CREATE TABLE fin.Posting (PostingId INT IDENTITY PRIMARY KEY, CompanyId INT, LocationId INT, VoucherId INT, LedgerId INT, PostDate DATE, Debit DECIMAL(18,2), Credit DECIMAL(18,2));
CREATE TABLE fin.VoucherLedgerEntry (EntryId INT IDENTITY PRIMARY KEY, VoucherId INT, CompanyId INT, LineNum INT, LedgerId INT, DrCr CHAR(1), Amount DECIMAL(18,2), InstrumentType TINYINT, InstrumentNo NVARCHAR(30), InstrumentDate DATE);");
                await Exec(cs, @"
INSERT INTO fin.AccountGroup VALUES (1, 7, 0), (2, 7, 2), (3, 8, 2);
INSERT INTO fin.FinancialYear VALUES (7, '2026-04-01', 1);
INSERT INTO dbo.Users VALUES (5, N'Nisha Varghese');
INSERT INTO dbo.Locations VALUES (1, 7, N'Koratty', NULL, 1, 1), (2, 7, N'Aluva', NULL, 1, 1), (9, 8, N'Other tenant', NULL, 1, 1);
INSERT INTO dbo.UserLocationAccess VALUES (50, 1), (50, 2), (51, 1);
INSERT INTO fin.Ledger (LedgerId, CompanyId, Name, GroupId, AccountNo) VALUES (28, 7, N'Federal Bank', 2, N'10020034567'), (29, 7, N'State Bank', 2, NULL), (40, 7, N'Joseph Textiles', 1, NULL), (41, 7, N'Mary Thomas', 1, NULL), (90, 8, N'Not ours', 3, NULL);
INSERT INTO fin.LedgerOpening VALUES (28, 7, 1, 1000, 'D');
INSERT INTO fin.LedgerMonthBalance VALUES (7, 1, 28, 202612, 0, 0), (7, 2, 28, 202612, 0, 0), (7, 1, 29, 202612, 0, 0);
INSERT INTO fin.Voucher (VoucherId, CompanyId, LocationId, VoucherTypeId, VoucherNo, VoucherDate, PartyLedgerId, Amount) VALUES
 (1, 7, 1, 4, N'PV/1', '2026-12-01', NULL, 100), (2, 7, 2, 3, N'RV/1', '2026-12-02', NULL, 250), (3, 7, 1, 3, N'RV/2', '2026-12-03', NULL, 60), (4, 7, 1, 3, N'RV/3', '2026-12-04', NULL, 40), (5, 7, 1, 4, N'PV/2', '2026-12-05', NULL, 30), (6, 7, 1, 4, N'PV/3', '2026-11-20', NULL, 11), (7, 7, 1, 4, N'PV/4', '2026-12-29', NULL, 7);
INSERT INTO fin.VoucherLedgerEntry (VoucherId, CompanyId, LineNum, LedgerId, DrCr, Amount, InstrumentType, InstrumentNo) VALUES
 (1, 7, 1, 28, 'C', 100, 1, N'000231'), (1, 7, 2, 40, 'D', 100, NULL, NULL), (2, 7, 1, 28, 'D', 250, 2, N'SBIN0026123456'), (2, 7, 2, 41, 'C', 250, NULL, NULL), (3, 7, 1, 28, 'D', 60, NULL, NULL), (3, 7, 2, 41, 'C', 60, NULL, NULL),
 (4, 7, 1, 28, 'D', 40, NULL, NULL), (4, 7, 2, 40, 'C', 40, NULL, NULL), (5, 7, 1, 28, 'C', 30, NULL, NULL), (5, 7, 2, 40, 'D', 30, NULL, NULL), (6, 7, 1, 28, 'C', 11, NULL, NULL), (6, 7, 2, 40, 'D', 11, NULL, NULL), (7, 7, 1, 28, 'C', 7, NULL, NULL), (7, 7, 2, 40, 'D', 7, NULL, NULL);
INSERT INTO fin.Posting (CompanyId, LocationId, VoucherId, LedgerId, PostDate, Debit, Credit)
SELECT 7, v.LocationId, v.VoucherId, e.LedgerId, v.VoucherDate, CASE e.DrCr WHEN 'D' THEN e.Amount ELSE 0 END, CASE e.DrCr WHEN 'C' THEN e.Amount ELSE 0 END FROM fin.Voucher v JOIN fin.VoucherLedgerEntry e ON e.VoucherId = v.VoucherId;");

                var svc = new FinanceBankRecService(new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs }));
                Gstr1Caller all = new(7, 1, 50, false), one = new(7, 1, 51, false), owner = new(7, 1, 99, true);
                Assert.Equal(FinanceService.NotSetUp, (await svc.Day(all, 28, Today)).Message);
                await Exec(cs, Project(Script)); await Exec(cs, Project(Script));

                BankRecDto d = null!;
                async Task Load(DateTime? to = null) => d = (await svc.Day(all, 28, to ?? Today)).Data!;
                string Open() => string.Join(" ", d.Entries.Select(e => e.VoucherNo ?? "old"));
                string Lines() => string.Join(" ", d.Lines.Select(l => $"{l.Text}={l.Perhaps?.VoucherNo}"));
                string K(string no) => d.Entries.Single(e => e.VoucherNo == no).Key;

                // ── who may open it ─────
                await Load();
                Assert.Equal(("Federal Bank, State Bank", 1202m, 7, "PV/3 PV/1 RV/1 RV/2 RV/3 PV/2 PV/4"), (string.Join(", ", d.Banks.Select(b => b.Name)), d.BookBalance, d.EntryCount, Open()));
                Assert.Equal((1000m, null, new DateTime(2026, 4, 1)), (d.ShouldBe, d.BankBalance, d.BooksStart));
                Assert.Contains("Aluva, a branch you cannot open", (await svc.Day(one, 28, Today)).Message);
                Assert.Equal(new[] { "State Bank" }, (await svc.Day(one, 0, Today)).Data!.Banks.Select(b => b.Name));
                Assert.False((await svc.Clear(one, 5, null, new() { LedgerId = 28, Key = K("PV/1"), Date = D(3) })).Success);
                Assert.False((await svc.Day(owner, 90, Today)).Success);

                // ── a date by hand ─────
                Assert.True((await svc.Clear(all, 5, null, new() { LedgerId = 28, Key = K("PV/2"), Date = D(8) })).Success);
                Assert.False((await svc.Clear(all, 5, null, new() { LedgerId = 28, Key = K("PV/1"), Date = Today.AddYears(50) })).Success);
                Assert.False((await svc.Clear(all, 5, null, new() { LedgerId = 29, Key = K("PV/1"), Date = D(8) })).Success);
                await Load();
                Assert.DoesNotContain("PV/2", Open());
                await Load(D(6));                                                                                       // open on that day, cleared later
                Assert.Equal(D(8), d.Entries.Single(e => e.VoucherNo == "PV/2").ClearDate);

                // ── the statement: number and amount together are matched at once ─────
                BankImportLineDto X(int day, decimal n, decimal bal, string text) => I(day, n, bal, text);
                var file = new[] { X(3, -100, 900, "CHQ 000231"), X(4, 250, 1150, "NEFT SBIN0026123456"), X(8, -30, 1120, "PAID X"), X(9, 100, 1220, "CASH DEP"), X(10, -5, 1215, "CHARGES") };
                BankImportDto F(params BankImportLineDto[] l) => new() { LedgerId = 28, FileName = @"C:\x\dec.xlsx", Lines = l.ToList() };
                var p = (await svc.Preview(all, F(file))).Data!;
                Assert.Equal((D(3), D(10), 5, 0), (p.From, p.To, p.Lines, p.Before));
                var made = (await svc.Import(all, 5, null, F(file))).Data!;
                Assert.Equal((5, 2), (made.Lines, made.Matched));
                await Load();
                Assert.Equal(("PV/3 RV/2 RV/3 PV/4", "PAID X=PV/2 CASH DEP= CHARGES="), (Open(), Lines()));             // the typed date may be this line
                Assert.Equal((1215m, 1202m + 18 - 100, 95m, 95m - 65m), (d.BankBalance, d.ShouldBe, d.Difference, d.NotExplained));
                Assert.Contains("imported before", (await svc.Import(all, 5, null, F(file))).Message);
                Assert.Equal((1, 5), ((await svc.Preview(all, F(file.Append(X(11, 1, 1216, "INTEREST")).ToArray()))).Data! is var q ? (q.Lines, q.Before) : default));

                // ── by hand: the typed date gives way to the line; several receipts are one deposit ─────
                async Task<ApiResponse<int>> Same(string text, params string[] keys) => await svc.Same(all, 5, null, new() { LedgerId = 28, LineId = d.Lines.Single(l => l.Text == text).LineId, Keys = keys.ToList() });
                var paid = d.Lines.Single(l => l.Text == "PAID X").Perhaps!.Key;
                Assert.False((await Same("CASH DEP", K("RV/2"))).Success);
                Assert.True((await Same("CASH DEP", K("RV/2"), K("RV/3"))).Success);
                Assert.False((await Same("CHARGES", K("RV/2"))).Success);                                              // cleared meanwhile
                Assert.True((await Same("PAID X", paid)).Success);
                await Load();
                Assert.Equal(("PV/3 PV/4", "CHARGES=", -5m, 0m), (Open(), Lines(), d.Difference, d.NotExplained));
                var c = (await svc.Cleared(all, 28, Today, null, 0)).Data!;
                Assert.Equal((5, "4 4 3 2 2"), (c.Total, string.Join(" ", c.Rows.Select(r => r.How))));
                Assert.Equal(("Nisha Varghese", "Mary Thomas"), (c.Rows[0].ByName, c.Rows.Single(r => r.VoucherNo == "RV/1").Party));
                Assert.Equal(new[] { "RV/1" }, (await svc.Cleared(all, 28, Today, "sbin0026", 0)).Data!.Rows.Select(r => r.VoucherNo));
                Assert.Equal(1, (await svc.Cleared(all, 28, Today, "250", 0)).Data!.Total);
                Assert.Equal(0, (await svc.Cleared(all, 28, Today, "%", 0)).Data!.Total);

                // ── a voucher changed later opens again, the others of its line too ─────
                await Exec(cs, "UPDATE fin.Posting SET Debit = 41 WHERE VoucherId = 4 AND LedgerId = 28; UPDATE fin.VoucherLedgerEntry SET Amount = 41 WHERE VoucherId = 4 AND LedgerId = 28;");
                await Load();
                Assert.Equal(("PV/3 RV/2 RV/3 PV/4", "CASH DEP= CHARGES="), (Open(), Lines()));
                await Exec(cs, "UPDATE fin.Posting SET Debit = 40 WHERE VoucherId = 4 AND LedgerId = 28; UPDATE fin.VoucherLedgerEntry SET Amount = 40 WHERE VoucherId = 4 AND LedgerId = 28; DELETE fin.Posting WHERE VoucherId = 1;");
                await Load();                                                                                           // put right again: it holds; PV/1 cancelled: its line is open
                Assert.Equal(("PV/3 PV/4", "CHQ 000231= CHARGES="), (Open(), Lines()));

                // ── undo is not matched again by itself ─────
                var m = (await svc.Cleared(all, 28, Today, "RV/1", 0)).Data!.Rows.Single().MatchId;
                Assert.False((await svc.Undo(all, 5, null, new() { LedgerId = 29, Id = m })).Success);
                Assert.True((await svc.Undo(all, 5, null, new() { LedgerId = 28, Id = m })).Success);
                Assert.False((await svc.Undo(all, 5, null, new() { LedgerId = 28, Id = m })).Success);
                Assert.Equal(0, (await svc.Match(all, 5, null, new() { LedgerId = 28 })).Data);
                await Load();
                Assert.Equal(("PV/3 RV/1 PV/4", 0), (Open(), d.Sure));
                Assert.Equal("RV/1", (await svc.Choices(all, 28, d.Lines.Single(l => l.Deposited == 250).LineId)).Data![0].VoucherNo);
                Assert.True((await Same("NEFT SBIN0026123456", K("RV/1"))).Success);

                // ── before the books, older entries, take back ─────
                async Task<ApiResponse<int>> Old(DateTime day) => await svc.OldSave(all, 5, null, new() { LedgerId = 28, Date = day, Party = "Paul Mathew", RefNo = "000199", Amount = 5 });
                Assert.Contains("in the books", (await Old(D(1, 4))).Message);
                var old = (await Old(D(28, 3))).Data;
                await Load();
                Assert.Equal(("old PV/3 PV/4", "Paul Mathew", "CHARGES"), (Open(), d.Entries[0].Party, d.Lines[^1].Text));
                Assert.True((await svc.OldRemove(all, 5, null, new() { LedgerId = 28, Id = old })).Success);
                Assert.Equal(1, (await svc.ClearOlder(all, 5, null, new() { LedgerId = 28, UpTo = D(30, 11) })).Data);
                Assert.False((await svc.ClearOlder(all, 5, null, new() { LedgerId = 28, UpTo = D(30, 11), Count = 2 })).Success);
                Assert.Equal(1, (await svc.ClearOlder(all, 5, null, new() { LedgerId = 28, UpTo = D(30, 11), Count = 1 })).Data);
                var s = Assert.Single((await svc.Statements(all, 28)).Data!);
                Assert.Equal(("dec.xlsx", 5, "Nisha Varghese"), (s.FileName, s.Lines, s.ByName));
                Assert.True((await svc.TakeBack(all, 5, null, new() { LedgerId = 28, Id = s.StatementId })).Success);
                await Load();
                Assert.Equal((0, null, "RV/1 RV/2 RV/3 PV/2 PV/4"), (d.LineCount, d.BankBalance, Open()));
                Assert.Equal(5, (await svc.Import(all, 5, null, F(file))).Data!.Lines);

                // ── templates: one for two accounts ─────
                BankTemplateDto T(int id, string name, params int[] a) => new() { TemplateId = id, Name = name, ColDate = "Date", ColText = "Particulars", ColOut = "Dr", ColIn = "Cr", Accounts = a.ToList() };
                var t1 = (await svc.TemplateSave(all, 5, null, T(0, "Federal Bank", 28, 29, 90))).Data;
                Assert.Equal(new[] { 28, 29 }, (await svc.Templates(all)).Data!.Templates.Single().Accounts.OrderBy(x => x));
                Assert.Contains("this name already", (await svc.TemplateSave(all, 5, null, T(0, "federal bank"))).Message);
                Assert.True((await svc.TemplateSave(one, 5, null, T(t1, "Federal Bank"))).Success);                    // who may not open Federal Bank leaves its choice alone
                Assert.Equal(new[] { 28 }, (await svc.Templates(all)).Data!.Templates.Single().Accounts);
                Assert.Contains("branch you cannot open", (await svc.TemplateRemove(one, 5, null, t1)).Message);
                await Load(); Assert.Equal(t1, d.Banks[0].TemplateId);
                Assert.True((await svc.TemplateRemove(all, 5, null, t1)).Success);
                await Load(); Assert.Null(d.Banks[0].TemplateId);

                await Exec(cs, @"CREATE TABLE #a (Id INT, Name NVARCHAR(100)); INSERT INTO #a EXEC fin.sp_MasterAudit_Search 7;
IF NOT EXISTS (SELECT 1 FROM #a WHERE Name = 'Federal Bank') THROW 50000, 'no audit name', 1;
IF NOT EXISTS (SELECT 1 FROM fin.MasterAudit WHERE Changes LIKE '%Undone%RV/1%250.00%') OR NOT EXISTS (SELECT 1 FROM fin.MasterAudit WHERE Changes LIKE '%taken back%dec.xlsx%') OR NOT EXISTS (SELECT 1 FROM fin.MasterAudit WHERE Changes LIKE '%removed%Paul Mathew%') THROW 50000, 'the audit does not say what', 1;
IF NOT EXISTS (SELECT 1 FROM fin.MasterAudit WHERE EntityName = 'BankTemplate') THROW 50000, 'no audit of the template', 1;");
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}]"); }
        }
    }
}
