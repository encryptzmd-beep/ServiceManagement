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
using R = EncryptzBL.Common.Finance.NumberGapRules;

namespace EncryptzTests
{
    /// <summary>Finance › Audit › Voucher Number Gaps (page 58; ProjectDB 133, MainDB 145).</summary>
    public class NumberGapTests
    {
        private const string Script = "133_Finance_Number_Gaps.sql";
        private static readonly DateTime Today = new(2026, 12, 31);
        private static DateTime D(int day, int month = 8, int year = 2026) => new(year, month, day);
        private static GapSeriesRow Series(int method = 1, int restart = 1, int start = 1, string? prefix = "INV") => new() { SeriesId = 1, VoucherTypeId = 1, TypeName = "Sales Invoice", LocationId = 1, BranchName = "Kochi", Name = "Main", PrefixText = prefix, Separator = "/", PartOrder = "P,B,Y,M,N,S", Digits = 4, StartNo = start, RestartOn = restart, Method = method, IsActive = true };
        private static GapRunRow Run(int from, int to, int typed = 0, string pre = "INV/", string key = "2026-27", int yr = 1, DateTime? date = null, string fmt = "0000", int cancelled = 0) => new()
        {
            SeriesId = 1, PeriodKey = key, Typed = typed, Stem = typed == 0 ? "" : pre, Yr = yr, FromNo = from, ToNo = to, Used = to - from + 1, Cancelled = cancelled,
            FirstId = from, FirstNo = pre + from.ToString(fmt), FirstDate = date ?? D(1), LastId = to, LastNo = pre + to.ToString(fmt), LastDate = date ?? D(2),
        };
        private static List<GapSeriesDto> Rows(GapSeriesRow s, int? counter, GapRunRow[] runs, GapReasonRow[]? why = null, string key = "2026-27", int year = 2026, GapCancelledRow[]? gone = null)
        {
            var (from, to, _) = R.Year(year);
            return R.Rows(new[] { s }, counter is int n ? new[] { new SeriesCounterRow { SeriesId = 1, PeriodKey = key, LastNo = n } } : Array.Empty<SeriesCounterRow>(), runs, gone ?? Array.Empty<GapCancelledRow>(), why ?? Array.Empty<GapReasonRow>(), from, to, Today);
        }
        private static string Text(GapSeriesDto r) => string.Join(", ", r.Gaps.Select(g => $"{g.Kind} {g.FromNo}{(g.From == g.To ? "" : ">" + g.ToNo)} {g.Count}"));

        [Fact]
        public void A_series_in_order_has_no_gap()
        {
            var r = Assert.Single(Rows(Series(), 5, new[] { Run(1, 5, cancelled: 2) }));
            Assert.Equal(("INV/0001", "INV/0005", 5, 2, 0L, 0L), (r.FirstNo, r.LastNo, r.Used, r.Cancelled, r.Missing, r.ToCome));
            Assert.Empty(r.Gaps);
            // the cancelled ones in the order of their numbers, not of their dates
            GapCancelledRow C(int n, DateTime d) => new() { SeriesId = 1, PeriodKey = "2026-27", SeqNo = n, VoucherNo = $"INV/{n:0000}", VoucherDate = d };
            Assert.Equal(new[] { "INV/0002", "INV/0004" }, Assert.Single(Rows(Series(), 5, new[] { Run(1, 5) }, gone: new[] { C(4, D(1)), C(2, D(9)) })).CancelledNos.Select(c => c.VoucherNo));
        }

        [Fact]
        public void Holes_at_the_start_in_between_and_at_the_end_are_missing()
        {
            var r = Assert.Single(Rows(Series(), 12, new[] { Run(3, 4), Run(6, 9) }));
            Assert.Equal("missing INV/0001>INV/0002 2, missing INV/0005 1, missing INV/0010>INV/0012 3", Text(r));
            Assert.Equal(6, r.Missing);
            Assert.Null(r.Gaps[0].Before); Assert.Equal("INV/0004", r.Gaps[1].Before!.VoucherNo); Assert.Equal("INV/0006", r.Gaps[1].After!.VoucherNo); Assert.Null(r.Gaps[2].After);
            // every voucher of the period is gone
            Assert.Equal("missing INV/0001>INV/0002 2", Text(Assert.Single(Rows(Series(), 2, Array.Empty<GapRunRow>()))));
            // a counter that gave nothing yet is no series of the year
            Assert.Empty(Rows(Series(start: 101), 100, Array.Empty<GapRunRow>()));
        }

        [Fact]
        public void Numbers_above_the_counter_are_still_to_come_and_become_missing_when_the_year_is_over()
        {
            var runs = new[] { Run(1, 10), Run(12, 12), Run(20, 20, 1) };
            Assert.Equal("missing INV/0011 1, later INV/0013>INV/0019 7", Text(Assert.Single(Rows(Series(2), 12, runs))));
            // one hole on both sides of the counter
            Assert.Equal("missing INV/0011>INV/0012 2, later INV/0013>INV/0019 7", Text(Assert.Single(Rows(Series(2), 12, new[] { Run(1, 10), Run(20, 20, 1) }))));
            var old = runs.Select(r => { r.PeriodKey = "2025-26"; r.FirstDate = r.LastDate = D(1, 8, 2025); return r; }).ToArray();
            Assert.Equal("missing INV/0011 1, missing INV/0013>INV/0019 7", Text(Assert.Single(Rows(Series(2), 12, old, key: "2025-26", year: 2025))));
            var closed = Series(2); closed.IsActive = false;
            Assert.Equal(0, Assert.Single(Rows(closed, 12, new[] { Run(1, 12), Run(20, 20, 1) })).ToCome);
        }

        [Fact]
        public void A_typed_number_of_another_look_is_beside_the_series()
        {
            var r = Assert.Single(Rows(Series(2), 5, new[] { Run(1, 5), Run(2026, 2026, 1, "FEB-", fmt: "0"), new GapRunRow { SeriesId = 1, PeriodKey = "2026-27", Typed = 1, Stem = "OLD", FirstNo = "OLD", LastNo = "OLD", Used = 1, FirstDate = D(3), LastDate = D(3) } }));
            Assert.Empty(r.Gaps); Assert.Equal(new[] { "FEB-2026", "OLD" }, r.Others); Assert.Equal((7, 2), (r.Used, r.OtherCount));
            // the prefix was changed in the middle of the year: the earlier numbers still count
            Assert.Equal("missing SI/0004 1", Text(Assert.Single(Rows(Series(), 8, new[] { Run(1, 3, pre: "SI/"), Run(5, 6, pre: "SI/"), Run(7, 8) }))));
        }

        [Fact]
        public void Paper_books_are_apart_by_the_text_before_the_number()
        {
            var rows = Rows(Series(3, prefix: "X"), null, new[] { Run(101, 113, 1, "CB-", fmt: "0"), Run(115, 126, 1, "CB-", fmt: "0", cancelled: 1), Run(7, 9, 1, "DB-", fmt: "0") },
                gone: new[] { new GapCancelledRow { SeriesId = 1, PeriodKey = "2026-27", Typed = 1, Stem = "CB-", VoucherNo = "CB-120" } });
            Assert.Equal(new[] { "CB-", "DB-" }, rows.Select(r => r.Stem));
            Assert.Equal("missing CB-114 1", Text(rows[0])); Assert.Equal((25, 1, "CB-101", "CB-126"), (rows[0].Used, rows[0].CancelledNos.Count, rows[0].FirstNo, rows[0].LastNo));
            Assert.Empty(rows[1].Gaps); Assert.Empty(rows[1].CancelledNos);
            // typed in the look of the series: from the first number typed
            Assert.Equal("missing INV/0053 1", Text(Assert.Single(Rows(Series(3), null, new[] { Run(51, 52, 1), Run(54, 60, 1) }))));
        }

        [Fact]
        public void A_series_that_never_restarts_shows_a_gap_in_one_year_only()
        {
            GapRunRow[] runs() => new[] { Run(1, 10, key: "ALL", yr: 0, date: D(1, 1, 2026)), Run(12, 20, key: "ALL", date: D(5, 5)), Run(23, 23, key: "ALL", yr: 2, date: D(5, 5, 2027)) };
            var now = Assert.Single(Rows(Series(restart: 0), 23, runs(), key: "ALL"));
            Assert.Equal("missing INV/0011 1", Text(now)); Assert.Equal(("INV/0012", "INV/0020", 9), (now.FirstNo, now.LastNo, now.Used));
            var before = runs(); before[0].Yr = 1; before[1].Yr = 2; before[2].Yr = 2;
            Assert.Empty(Assert.Single(Rows(Series(restart: 0), 23, before, key: "ALL", year: 2025)).Gaps);
        }

        [Fact]
        public void Months_are_rows_of_their_own_and_a_past_month_has_nothing_to_come()
        {
            Assert.Equal(D(30, 11), R.PeriodEnd(2, "2026-11", D(31, 3, 2027))); Assert.Null(R.PeriodEnd(0, "ALL", Today)); Assert.Equal(D(31, 3, 2027), R.PeriodEnd(1, "2026-27", D(31, 3, 2027)));
            var runs = new[] { Run(1, 2, key: "2026-11"), Run(5, 5, 1, key: "2026-11"), Run(1, 1, key: "2026-12"), Run(3, 3, 1, key: "2026-12") };
            var rows = R.Rows(new[] { Series(2, 2) }, new[] { new SeriesCounterRow { SeriesId = 1, PeriodKey = "2026-11", LastNo = 2 }, new SeriesCounterRow { SeriesId = 1, PeriodKey = "2026-12", LastNo = 1 } }, runs, Array.Empty<GapCancelledRow>(), Array.Empty<GapReasonRow>(), D(1, 4), D(31, 3, 2027), Today);
            Assert.Equal(new[] { "missing INV/0003>INV/0004 2", "later INV/0002 1" }, rows.Select(Text));
        }

        [Fact]
        public void A_reason_holds_for_the_numbers_it_was_written_for()
        {
            GapReasonRow W(int a, int b) => new() { SeriesId = 1, PeriodKey = "2026-27", FromNo = a, ToNo = b, Reason = "Old software", WrittenBy = "Anitha Joseph", WrittenAt = D(3) };
            string? Why(int a, int b) => Assert.Single(Assert.Single(Rows(Series(), 9, new[] { Run(1, 3), Run(6, 9) }, new[] { W(a, b) })).Gaps).Reason;
            Assert.Equal("Old software", Why(4, 5)); Assert.Equal("Old software", Why(4, 7)); Assert.Null(Why(4, 4));
            Assert.Contains("Type the reason", R.CheckReason(new() { Reason = " " })); Assert.Contains("200", R.CheckReason(new() { Reason = new string('x', 201) })); Assert.Null(R.CheckReason(new() { Reason = "ok" }));
        }

        [Fact]
        public void A_huge_number_is_one_range()
        {
            var g = Assert.Single(Assert.Single(Rows(Series(3), null, new[] { Run(1, 1, 1), Run(int.MaxValue, int.MaxValue, 1) })).Gaps);
            Assert.Equal((2, int.MaxValue - 1), (g.From, g.To));
        }

        [Fact]
        public void The_script_only_adds_and_the_page_needs_its_right()
        {
            var sql = Project(Script);
            foreach (Match m in Regex.Matches(sql, @"(?:UPDATE|INSERT INTO|DELETE FROM)\s+fin\.(\w+)")) Assert.Equal("NumberGapReason", m.Groups[1].Value);
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bUSE\s+\[|\bALTER\s+(COLUMN|TABLE)\b"), sql);
            Assert.Contains($"(N'{FinanceNumberGapController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "145_Finance_Number_Gaps_Menu.sql"));
            var rights = typeof(FinanceNumberGapController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly).ToDictionary(x => x.Name, x => x.GetCustomAttribute<MenuRightAttribute>()!);
            Assert.All(rights.Values, r => Assert.Equal(FinanceNumberGapController.Menu, r.MenuPath));
            Assert.Equal("Read:View Reason:Create", string.Join(" ", rights.OrderBy(x => x.Key).Select(x => $"{x.Key}:{x.Value.Right}")));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_the_numbers_of_the_vouchers_are_read_and_a_reason_is_kept()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZNG_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                async Task<object?> Scalar(string sql) { await using var c = new SqlConnection(cs); await c.OpenAsync(); await using var cmd = new SqlCommand(sql, c); return await cmd.ExecuteScalarAsync(); }
                async Task<int> Int(string sql) => Convert.ToInt32(await Scalar(sql));
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL, LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), Email NVARCHAR(200) NULL, CompanyId INT NOT NULL, IsActive BIT NULL, UserType NVARCHAR(50) NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
CREATE TABLE dbo.UserLocationAccess (MainUserId INT, LocationId INT);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Koratty'), (8, 1, N'Other tenant'), (7, 1, N'Aluva');
INSERT INTO dbo.UserLocationAccess VALUES (50, 1), (50, 3), (51, 3);
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive) VALUES (1, N'Nisha Varghese', 7, 1);");
                foreach (var s in new[] { "62_Finance_Foundation.sql", "63_Finance_Ledgers.sql", "64_Finance_Openings.sql", "65_Finance_Project_Customer.sql", "67_Finance_Units.sql", "68_Finance_Godowns.sql", "69_Finance_Salesman.sql", "70_Finance_Audit_Trail.sql",
                                          "71_Finance_Custom_Fields.sql", "72_Finance_Vouchers.sql", "73_Finance_Contra.sql", "74_Finance_Receipt.sql", "75_Finance_Payment.sql", "76_Finance_Ledger_Report.sql", "77_Finance_Daybook.sql", "78_Finance_Trial_Balance.sql", "79_Finance_Cash_Bank_Book.sql", "80_Finance_Profit_Loss.sql", "81_Finance_Balance_Sheet.sql", "82_Finance_Voucher_Register.sql", "83_Finance_Outstanding_Group_Vouchers.sql", "84_Finance_Notes_Batches_Recurring.sql" }) await Exec(cs, Project(s));
                // what the script asks for of the scripts in between
                await Exec(cs, @"CREATE TABLE fin.VoucherItem (VoucherId INT, CompanyId INT); CREATE TABLE fin.ChequeBounce (BounceId INT);
EXEC fin.sp_EnsureDefaults @CompanyId = 7, @UserId = 1; EXEC fin.sp_EnsureLedgerDefaults @CompanyId = 7, @UserId = 1; EXEC fin.sp_BooksStart_Save @CompanyId = 7, @StartDate = '2025-04-01', @UserId = 1;");
                var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var vouchers = new FinanceVoucherService(h, DispatchProxy.Create<IFinanceService, On>());
                var svc = new FinanceNumberGapService(h);
                Gstr1Caller all = new(7, 1, 50, false), one = new(7, 3, 51, false), stranger = new(8, 2, 50, false);
                Assert.Equal(FinanceService.NotSetUp, (await svc.Read(all, 2026)).Message);
                await Exec(cs, Project(Script)); await Exec(cs, Project(Script));

                var ledgers = new List<int>();
                await using (var c = new SqlConnection(cs)) { await c.OpenAsync(); await using var cmd = new SqlCommand("SELECT TOP (2) l.LedgerId FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId WHERE l.CompanyId = 7 AND l.IsBillWise = 0 AND l.TrackBy = 0 AND g.LedgerKind NOT IN (1, 2, 3) ORDER BY l.LedgerId", c); await using var rd = await cmd.ExecuteReaderAsync(); while (await rd.ReadAsync()) ledgers.Add(rd.GetInt32(0)); }
                var series = await Int("SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 5");
                async Task<VoucherSavedDto> Save(DateTime date, string? no = null)
                {
                    var r = await vouchers.Save(7, 1, 1, null, 5, new VoucherDto { VoucherTypeId = 5, SeriesId = series, VoucherDate = date, ManualNo = no, Lines = new() { new() { LedgerId = ledgers[0], DrCr = "D", Amount = 10, Allocations = new() }, new() { LedgerId = ledgers[1], DrCr = "C", Amount = 10, Allocations = new() } } });
                    Assert.True(r.Success, r.Message); return r.Data!;
                }
                async Task<GapSeriesDto> Jv(int year = 2026) { var r = await svc.Read(all, year); Assert.True(r.Success, r.Message); return r.Data!.Rows.Single(x => x.SeriesId == series); }

                var made = new List<VoucherSavedDto>();
                for (var i = 0; i < 6; i++) made.Add(await Save(D(1 + i, 6)));
                Assert.Empty((await Jv()).Gaps);
                var v2 = (await vouchers.GetAny(7, 1, made[1].VoucherId)).Data!;
                Assert.True((await vouchers.Cancel(7, 1, 1, null, 5, v2.VoucherId, new() { Version = v2.Version, Reason = "Entered twice" })).Success);
                var row = await Jv();
                Assert.Equal((6, 1, 0L), (row.Used, row.Cancelled, row.Missing));
                var gone = Assert.Single(row.CancelledNos); Assert.Equal((made[1].VoucherNo, "Nisha Varghese", "Entered twice"), (gone.VoucherNo, gone.CancelledBy, gone.CancelReason)); Assert.NotNull(gone.CancelledAt);

                // the next number typed ahead: still to come; the look is that of the series
                await Exec(cs, $"UPDATE fin.VoucherSeries SET Method = 2 WHERE SeriesId = {series}");
                await Save(D(10, 6), Regex.Replace(made[5].VoucherNo, "6$", "9"));
                row = await Jv(); var g = Assert.Single(row.Gaps);
                Assert.Equal(("later", 7, 8, made[5].VoucherNo), (g.Kind, g.From, g.To, g.Before!.VoucherNo));
                Assert.Contains("not missing any more", (await svc.SaveReason(all, 1, null, new() { Year = 2026, SeriesId = series, PeriodKey = "2026-27", From = 7, To = 8, Reason = "x" })).Message);

                // a row taken out in the database: missing, between its neighbours
                await Exec(cs, $"DISABLE TRIGGER ALL ON fin.Voucher; UPDATE fin.Voucher SET SeqNo = 900, VoucherNo = N'ODD' WHERE VoucherId = {made[3].VoucherId}; ENABLE TRIGGER ALL ON fin.Voucher;");
                row = await Jv(); g = row.Gaps[0];
                Assert.Equal(("missing", 4, 4, made[3].VoucherNo, made[2].VoucherNo, made[4].VoucherNo), (g.Kind, g.From, g.To, g.FromNo, g.Before!.VoucherNo, g.After!.VoucherNo));
                Assert.Equal(new[] { "ODD" }, row.Others);

                // ── the reason ─────
                GapReasonSaveDto W(string why) => new() { Year = 2026, SeriesId = series, PeriodKey = "2026-27", From = 4, To = 4, Reason = why };
                Assert.Contains("Type the reason", (await svc.SaveReason(all, 1, null, W(" "))).Message);
                Assert.Contains("branch you may open", (await svc.SaveReason(one, 1, null, W("x"))).Message);
                Assert.False((await svc.SaveReason(stranger, 1, null, W("x"))).Success);
                Assert.Equal(0, await Int("SELECT COUNT(*) FROM fin.NumberGapReason"));
                Assert.True((await svc.SaveReason(all, 1, null, W("Printed from the old software"))).Success);
                Assert.True((await svc.SaveReason(all, 1, null, W("Page torn"))).Success);
                g = (await Jv()).Gaps[0]; Assert.Equal(("Page torn", "Nisha Varghese"), (g.Reason, g.WrittenBy));
                Assert.Equal(1, await Int("SELECT COUNT(*) FROM fin.NumberGapReason"));
                var audit = (string)(await Scalar("SELECT TOP (1) Changes FROM fin.MasterAudit WHERE EntityName = 'VoucherSeries' ORDER BY AuditId DESC"))!;
                Assert.Contains("Printed from the old software", audit); Assert.Contains("Page torn", audit); Assert.Contains("Reason for missing", audit);

                // ── who sees what, and the other years ─────
                var other = (await svc.Read(one, 2026)).Data!;
                Assert.Equal(new[] { "Aluva" }, other.Branches.Select(b => b.Name)); Assert.DoesNotContain(other.Rows, r => r.LocationId == 1);
                Assert.Empty((await svc.Read(stranger, 2026)).Data!.Rows);
                await Exec(cs, $"UPDATE fin.VoucherSeries SET FyFormat = 1 WHERE SeriesId = {series}");      // the year in the number: JV/0001 is taken in 2026-27
                await Save(D(5, 5, 2025));
                Assert.Equal((1, 0), ((await Jv(2025)).Used, (await Jv(2025)).Gaps.Count));
                Assert.Equal(new[] { 2026, 2025 }, (await svc.Read(all, 2026)).Data!.Years);
                Assert.Contains("financial year", (await svc.Read(all, 1900)).Message);
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}]"); }
        }
    }
}
