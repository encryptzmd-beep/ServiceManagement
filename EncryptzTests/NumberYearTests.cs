using System.Reflection;
using System.Text.RegularExpressions;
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
    /// <summary>A series that restarts never gives a number twice: the year is added by itself, a typed number is passed over (ProjectDB 134).</summary>
    public class NumberYearTests
    {
        private const string Script = "134_Finance_Number_Year.sql";
        private static readonly string[] Givers = { "sp_BranchTransfer_NewNo", "sp_DeliveryNote_Save", "sp_GodownTransfer_Save", "sp_Grv_Save", "sp_Order_Save", "sp_Purchase_Save", "sp_PurchaseReturn_Save",
                                                    "sp_SalesInvoice_Save", "sp_SalesReturn_Save", "sp_StockCount_Save", "sp_StockJournal_Save", "sp_Voucher_Save" };
        private static DateTime D(int day, int month, int year) => new(year, month, day);
        private static VoucherSeriesRow Series(int restart = 1, int fy = 0, bool month = false, string prefix = "SI", DateTime? plain = null, bool branch = false, int digits = 4) => new()
        {
            SeriesId = 1, PrefixText = prefix, Separator = "/", FyFormat = fy, IncludeMonth = month, RestartOn = restart, PlainOn = plain ?? D(1, 4, 2026), IncludeBranch = branch, BranchCode = "KRT", Digits = digits, PartOrder = "P,B,Y,M,N,S",
        };
        private static string No(VoucherSeriesRow s, DateTime date) => VoucherRules.NextNo(s, Array.Empty<SeriesCounterRow>(), date);

        [Fact]
        public void The_year_the_series_began_in_keeps_its_look_and_every_other_year_is_in_the_number()
        {
            var s = Series();
            Assert.Equal("SI/0001", No(s, D(1, 4, 2026))); Assert.Equal("SI/0001", No(s, D(31, 3, 2027)));
            Assert.Equal("SI/27-28/0001", No(s, D(1, 4, 2027))); Assert.Equal("SI/28-29/0001", No(s, D(5, 5, 2028)));
            Assert.Equal("SI/25-26/0001", No(s, D(31, 3, 2026)));       // back-dated
            Assert.Equal("SI/27-28/{N}", FinanceRules.NumberTemplate(VoucherRules.FormatOf(s, D(1, 4, 2027)), D(1, 4, 2027)));
        }

        [Fact]
        public void A_series_that_cannot_give_a_number_twice_is_left_alone()
        {
            Assert.Equal("SI/2728/0001", No(Series(fy: 3), D(1, 4, 2027)));
            Assert.Equal("SI/0001", No(Series(restart: 0), D(1, 4, 2027)));
            Assert.Equal("SI/27-28/04/0001", No(Series(restart: 2, fy: 1, month: true), D(1, 4, 2027)));
            var before = Series(); before.PlainOn = null;       // a database without the script
            Assert.Equal("SI/0001", No(before, D(1, 4, 2027)));
        }

        [Fact]
        public void A_monthly_series_gets_the_part_it_lacks()
        {
            var none = Series(restart: 2, plain: D(1, 12, 2026));
            Assert.Equal("SI/0001", No(none, D(31, 12, 2026))); Assert.Equal("SI/26-27/01/0001", No(none, D(1, 1, 2027))); Assert.Equal("SI/27-28/12/0001", No(none, D(1, 12, 2027)));
            var month = Series(restart: 2, month: true, plain: D(1, 12, 2026));
            Assert.Equal("SI/03/0001", No(month, D(1, 3, 2027))); Assert.Equal("SI/27-28/12/0001", No(month, D(1, 12, 2027)));
            var year = Series(restart: 2, fy: 1, plain: D(1, 12, 2026));
            Assert.Equal("SI/26-27/0001", No(year, D(1, 12, 2026))); Assert.Equal("SI/26-27/01/0001", No(year, D(1, 1, 2027)));
            // no number comes twice in five years, whatever the parts
            foreach (var s in new[] { none, month, year, Series(plain: D(1, 12, 2026)) })
            {
                var seen = Enumerable.Range(0, 60).Select(i => D(1, 4, 2025).AddMonths(i)).GroupBy(d => VoucherRules.PeriodKey(s.RestartOn, d)).Select(g => g.Select(d => No(s, d)).Distinct().Single()).ToList();
                Assert.Equal(seen.Count, seen.Distinct().Count());
            }
        }

        [Fact]
        public void The_short_year_is_used_when_the_number_would_be_too_long_for_gst()
        {
            Assert.Equal("SI/KRT/2728/0001", No(Series(branch: true), D(1, 4, 2027)));      // 16; with 27-28 it is 17
            Assert.Equal("INVB2B/2728/0001", No(Series(prefix: "INVB2B"), D(1, 4, 2027)));
        }

        [Fact]
        public void The_settings_page_shows_the_number_of_the_day()
        {
            var svc = new FinanceService(null!);
            var dto = new VoucherSeriesDto { PrefixText = "SI", Separator = "/", LastNo = 3, RestartOn = 1, PlainOn = D(1, 4, 2026) };
            Assert.Equal("SI/0004", svc.PreviewSeries(dto, D(31, 12, 2026)).NextNumber);
            Assert.Equal("SI/27-28/0004", svc.PreviewSeries(dto, D(1, 4, 2027)).NextNumber);
        }

        [Fact]
        public void The_script_changes_no_voucher_and_names_every_procedure_that_gives_a_number()
        {
            var sql = Project(Script);
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bDELETE\b|\bUSE\s+\[|UPDATE\s+fin\.Voucher\b"), sql);
            var dir = Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "EncryptzAPI", "Database", "ProjectDB");
            var giving = Directory.GetFiles(dir, "*.sql").Where(f => !f.Contains("134_")).Select(File.ReadAllText)
                .SelectMany(t => Regex.Split(t, @"(?=CREATE OR ALTER PROCEDURE fin\.)").Where(p => p.Contains("LastNo = LastNo + 1"))).Select(p => Regex.Match(p, @"PROCEDURE fin\.(\w+)").Groups[1].Value).Distinct().OrderBy(x => x, StringComparer.Ordinal).ToList();
            Assert.Equal(Givers.OrderBy(x => x, StringComparer.Ordinal), giving);
            Assert.All(Givers, g => Assert.Contains($"(N'{g}')", sql));
        }

        [Fact]
        public async Task The_next_number_shown_passes_over_the_used_ones()
        {
            var used = new HashSet<(int, string)>(); var calls = 0;
            async Task<string?> Next(VoucherSeriesRow s, int last = 4)
            {
                calls = 0;
                var n = await VoucherRules.NextNos(new[] { s }, new[] { new SeriesCounterRow { SeriesId = 1, PeriodKey = "2026-27", LastNo = last } }, D(31, 12, 2026), asked => { calls++; return Task.FromResult(asked.Where(a => used.Contains(a)).ToHashSet()); });
                return n.GetValueOrDefault(1);
            }
            Assert.Equal(("SI/0005", 1), (await Next(Series()), calls));
            used.Add((1, "SI/0005")); used.Add((1, "SI/0006")); used.Add((1, "SI/0008")); used.Add((2, "SI/0007"));
            Assert.Equal(("SI/0007", 1), (await Next(Series()), calls));
            for (var i = 5; i < 60; i++) used.Add((1, $"SI/{i:0000}"));
            Assert.Equal(("SI/0060", 2), (await Next(Series()), calls));
            var hand = Series(); hand.Method = 3;
            Assert.Null(await Next(hand)); Assert.Equal(0, calls);
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_a_new_year_starts_at_one_and_a_typed_number_is_passed_over()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZNY_" + Guid.NewGuid().ToString("N")[..8];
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
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Koratty');
INSERT INTO dbo.UserLocationAccess VALUES (50, 1);
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive) VALUES (1, N'Nisha Varghese', 7, 1);");
                foreach (var s in new[] { "62_Finance_Foundation.sql", "63_Finance_Ledgers.sql", "64_Finance_Openings.sql", "65_Finance_Project_Customer.sql", "67_Finance_Units.sql", "68_Finance_Godowns.sql", "69_Finance_Salesman.sql", "70_Finance_Audit_Trail.sql",
                                          "71_Finance_Custom_Fields.sql", "72_Finance_Vouchers.sql", "73_Finance_Contra.sql", "74_Finance_Receipt.sql", "75_Finance_Payment.sql", "76_Finance_Ledger_Report.sql", "77_Finance_Daybook.sql", "78_Finance_Trial_Balance.sql", "79_Finance_Cash_Bank_Book.sql", "80_Finance_Profit_Loss.sql",
                                          "81_Finance_Balance_Sheet.sql", "82_Finance_Voucher_Register.sql", "83_Finance_Outstanding_Group_Vouchers.sql", "84_Finance_Notes_Batches_Recurring.sql" }) await Exec(cs, Project(s));
                await Exec(cs, "CREATE TABLE fin.VoucherItem (VoucherId INT, CompanyId INT); CREATE TABLE fin.ChequeBounce (BounceId INT); EXEC fin.sp_EnsureDefaults @CompanyId = 7, @UserId = 1; EXEC fin.sp_EnsureLedgerDefaults @CompanyId = 7, @UserId = 1; EXEC fin.sp_BooksStart_Save @CompanyId = 7, @StartDate = '2025-04-01', @UserId = 1;");
                await Exec(cs, Project("133_Finance_Number_Gaps.sql"));

                var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var vouchers = new FinanceVoucherService(h, DispatchProxy.Create<IFinanceService, On>());
                var ledgers = new List<int>();
                await using (var c = new SqlConnection(cs)) { await c.OpenAsync(); await using var cmd = new SqlCommand("SELECT TOP (2) l.LedgerId FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId WHERE l.CompanyId = 7 AND l.IsBillWise = 0 AND l.TrackBy = 0 AND g.LedgerKind NOT IN (1, 2, 3) ORDER BY l.LedgerId", c); await using var r = await cmd.ExecuteReaderAsync(); while (await r.ReadAsync()) ledgers.Add(r.GetInt32(0)); }
                var series = await Int("SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = 5");
                Task<ApiResponse<VoucherSavedDto>> Try(DateTime date, string? no = null) => vouchers.Save(7, 1, 1, null, 5, new VoucherDto { VoucherTypeId = 5, SeriesId = series, VoucherDate = date, ManualNo = no,
                    Lines = new() { new() { LedgerId = ledgers[0], DrCr = "D", Amount = 10, Allocations = new() }, new() { LedgerId = ledgers[1], DrCr = "C", Amount = 10, Allocations = new() } } });
                async Task<string> Save(DateTime date, string? no = null) { var r = await Try(date, no); Assert.True(r.Success, r.Message); return r.Data!.VoucherNo!; }

                // the bug: the second year is refused
                Assert.Equal("JV/0001", await Save(D(1, 6, 2025))); Assert.Equal("JV/0002", await Save(D(2, 6, 2025)));
                Assert.Contains("already used", (await Try(D(1, 6, 2026))).Message);

                // a procedure that is not as expected stops the script, and none is changed
                string Giver(string name, string end) => $"CREATE OR ALTER PROCEDURE fin.{name} @CompanyId INT, @SeriesId INT, @ReceiptSeriesId INT = 0, @PeriodKey VARCHAR(7), @Template NVARCHAR(40), @ReceiptTemplate NVARCHAR(40) = NULL AS\r\nDECLARE @seq INT, @no NVARCHAR(30), @digits INT = 4, @rseq INT, @rcptNo NVARCHAR(30), @rDigits INT = 4, @rperiod VARCHAR(7) = @PeriodKey;\r\n"
                    + "UPDATE fin.SeriesCounter SET @seq = LastNo = LastNo + 1 WHERE SeriesId = @SeriesId AND PeriodKey = @PeriodKey;\r\n"
                    + $"SET @no = REPLACE(@Template, N'{{N}}', RIGHT(REPLICATE(N'0', @digits) + CAST(@seq AS NVARCHAR(10)), CASE WHEN LEN(CAST(@seq AS NVARCHAR(10))) > @digits THEN LEN(CAST(@seq AS NVARCHAR(10))) {end}\r\n"
                    + (name != "sp_SalesInvoice_Save" ? "" : "UPDATE fin.SeriesCounter SET @rseq = LastNo = LastNo + 1 WHERE SeriesId = @ReceiptSeriesId AND PeriodKey = @rperiod;\r\nSET @rcptNo = REPLACE(ISNULL(@ReceiptTemplate, N'{N}'), N'{N}', RIGHT(N'0000' + CAST(@rseq AS NVARCHAR(10)), 4));\r\n"
                        + "IF EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @ReceiptSeriesId AND VoucherNo = @rcptNo) THROW 51000, N'taken', 1;\r\n")
                    + "SELECT ISNULL(@no, N'-') + ISNULL(N' ' + @rcptNo, N'');";
                foreach (var g in Givers.Where(x => x != "sp_Voucher_Save")) await Exec(cs, Giver(g, g == "sp_StockJournal_Save" ? "ELSE 4 END));" : "ELSE @digits END));"));
                await Assert.ThrowsAsync<SqlException>(() => Exec(cs, Project(Script)));
                Assert.Equal(0, await Int("SELECT COUNT(*) FROM sys.sql_modules WHERE definition LIKE N'%passed over%'"));
                Assert.Equal("JV/0003", await Save(D(3, 6, 2025)));      // saving goes on as before
                await Exec(cs, Giver("sp_StockJournal_Save", "ELSE @digits END));"));

                await Exec(cs, Project(Script)); await Exec(cs, Project(Script));
                Assert.Equal(12, await Int("SELECT COUNT(*) FROM sys.sql_modules WHERE definition LIKE N'%passed over%'"));
                Assert.Equal(new DateTime(2025, 4, 1), await Scalar($"SELECT PlainOn FROM fin.VoucherSeries WHERE SeriesId = {series}"));
                Assert.Equal(1, await Int($"SELECT CASE WHEN PlainOn = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE) THEN 1 ELSE 0 END FROM fin.VoucherSeries WHERE VoucherTypeId = 3 AND LocationId = 1"));

                // ── a new year, and the old one goes on ─────
                Assert.Equal("JV/26-27/0001", (await vouchers.NewVoucher(7, 1, 1, 5, D(1, 6, 2026))).Data!.Series[0].NextNo);
                Assert.Equal("JV/26-27/0001", await Save(D(1, 6, 2026))); Assert.Equal("JV/26-27/0002", await Save(D(2, 6, 2026)));
                Assert.Equal("JV/0004", await Save(D(4, 6, 2025))); Assert.Equal("JV/27-28/0001", await Save(D(1, 4, 2027)));

                // ── typed ahead: passed over, two in a row too ─────
                await Exec(cs, $"UPDATE fin.VoucherSeries SET Method = 2 WHERE SeriesId = {series}");
                await Save(D(3, 6, 2026), "JV/26-27/0003"); await Save(D(3, 6, 2026), "JV/26-27/0004"); await Save(D(3, 6, 2026), "JV/26-27/0006");
                Assert.Equal("JV/26-27/0005", await Save(D(4, 6, 2026))); Assert.Equal("JV/26-27/0007", await Save(D(4, 6, 2026)));
                Assert.Equal(7, await Int($"SELECT LastNo FROM fin.SeriesCounter WHERE SeriesId = {series} AND PeriodKey = '2026-27'"));
                Assert.Contains("already", (await Try(D(5, 6, 2026), "JV/26-27/0005")).Message);

                // ── ten people at once: ten numbers ─────
                var many = await Task.WhenAll(Enumerable.Range(0, 10).Select(_ => Task.Run(() => Save(D(6, 6, 2026)))));
                Assert.Equal(Enumerable.Range(8, 10).Select(i => $"JV/26-27/{i:0000}"), many.OrderBy(x => x));

                // ── the other procedures pass over in the same way, the receipt of an invoice too ─────
                foreach (var g in Givers.Where(x => x is not ("sp_Voucher_Save" or "sp_SalesInvoice_Save")))
                {
                    await Exec(cs, $"UPDATE fin.SeriesCounter SET LastNo = 3 WHERE SeriesId = {series} AND PeriodKey = '2026-27'");
                    Assert.Equal("JV/26-27/0018", await Scalar($"EXEC fin.{g} @CompanyId = 7, @SeriesId = {series}, @PeriodKey = '2026-27', @Template = N'JV/26-27/{{N}}'"));
                }
                await Exec(cs, $"INSERT INTO fin.SeriesCounter (SeriesId, PeriodKey, LastNo) VALUES ({series}, 'R', 0)");
                Assert.Equal("- JV/0005", await Scalar($"EXEC fin.sp_SalesInvoice_Save @CompanyId = 7, @SeriesId = -1, @ReceiptSeriesId = {series}, @PeriodKey = 'R', @Template = N'X/0001', @ReceiptTemplate = N'JV/{{N}}'"));

                // ── the report and the settings ─────
                var gaps = new FinanceNumberGapService(h);
                foreach (var (year, used) in new[] { (2025, 4), (2026, 17), (2027, 1) })
                {
                    var row = (await gaps.Read(new(7, 1, 50, false), year)).Data!.Rows.Single(r => r.SeriesId == series);
                    Assert.Equal((used, 0), (row.Used, row.Others.Count));
                }
                Assert.Equal(1, await Int("SELECT CASE WHEN OBJECT_DEFINITION(OBJECT_ID('fin.sp_Series_List')) LIKE N'%MAX(c.LastNo)%' THEN 0 ELSE 1 END"));
                await Exec(cs, "EXEC fin.sp_Series_List @CompanyId = 7");

                // ── the next number shown is the one the save gives; a copy says the same ─────
                await Exec(cs, Project("135_Finance_Start_Number.sql")); await Exec(cs, Project("135_Finance_Start_Number.sql"));
                async Task<string?> Next(DateTime day) => (await vouchers.NewVoucher(7, 1, 1, 5, day)).Data!.Series[0].NextNo;
                await Save(D(7, 6, 2027), "JV/27-28/0002"); await Save(D(7, 6, 2027), "JV/27-28/0003");
                Assert.Equal("JV/27-28/0004", await Next(D(8, 6, 2027)));
                Assert.Equal("JV/27-28/0004", await Save(D(8, 6, 2027)));

                // ── the start number changed in the running year ─────
                var fy = FinanceRules.FinancialYear(TimeHelper.IndianNow).Item1.Year; var (key, yy) = ($"{fy}-{(fy + 1) % 100:00}", $"{fy % 100:00}-{(fy + 1) % 100:00}");
                async Task<int> Start(int no) => await Int($"EXEC fin.sp_Series_Save @CompanyId = 7, @SeriesId = {series}, @VoucherTypeId = 5, @LocationId = 1, @Name = N'Main', @PrefixText = N'JV', @Separator = N'/', @StartNo = {no}, @RestartOn = 1, @Method = 2, @IsDefault = 1, @UserId = 1");
                async Task<int> Last() => await Int($"SELECT ISNULL(MAX(LastNo), 0) FROM fin.SeriesCounter WHERE SeriesId = {series} AND PeriodKey = '{key}'");
                async Task Copies(DateTime day, params int[] nos)
                {
                    var p = await new FinanceRecurringService(h, vouchers).DuplicatePreview(7, 1, 1, new() { VoucherId = await Int("SELECT MAX(VoucherId) FROM fin.Voucher"), Mode = "dates", Dates = new() { day, day.AddDays(1) } }, _ => true);
                    Assert.True(p.Success, p.Message); Assert.Equal(nos.Select(n => $"JV/{yy}/{n:0000}"), p.Data!.Rows.Select(x => x.Number));
                }
                async Task<string> Why() => await Scalar($"SELECT STRING_AGG(CONCAT(PeriodKey, ' ', FromNo, '-', ToNo, ' ', Reason), '; ') WITHIN GROUP (ORDER BY GapReasonId) FROM fin.NumberGapReason WHERE SeriesId = {series}") as string ?? "";
                var now = D(20, 6, fy); await Save(now); var last = await Last();
                await Save(now, $"JV/{yy}/{last + 1:0000}"); await Save(now, $"JV/{yy}/{last + 3:0000}");
                Assert.Equal($"JV/{yy}/{last + 2:0000}", await Next(now)); await Copies(now, last + 2, last + 4);
                Assert.Equal(1, await Start(1)); Assert.Equal((last, ""), (await Last(), await Why()));       // not changed: nothing moves
                Assert.Equal(1, await Start(100)); Assert.Equal(99, await Last());
                Assert.Equal($"{key} {last + 1}-99 Start number changed to 100", await Why());
                Assert.Equal($"JV/{yy}/0100", await Next(now)); Assert.Equal($"JV/{yy}/0100", await Save(now));
                Assert.Equal(1, await Start(5)); Assert.Equal(100, await Last());                             // never back
                Assert.Equal($"JV/{yy}/0101", await Save(now)); Assert.Equal($"{key} {last + 1}-99 Start number changed to 100", await Why());      // the reason that is there stays
                Assert.Equal(1, await Start(100)); Assert.Equal(101, await Last()); Assert.Equal(1, await Start(1));
                // a year that began at 400 (the old software gave the rest) and is set back to 1 for the next one
                await Exec(cs, $"UPDATE fin.VoucherSeries SET StartNo = 400 WHERE SeriesId = {series}; INSERT INTO fin.SeriesCounter (SeriesId, PeriodKey, LastNo) VALUES ({series}, '2019-20', 450)"); Assert.Equal(1, await Start(1));
                Assert.Contains("2019-20 1-399 The numbers started at 400", await Why());
                Assert.Equal(1, await Int($"SELECT COUNT(DISTINCT CompanyId * 10 + LocationId) FROM fin.NumberGapReason"));
                var report = (await new FinanceNumberGapService(h).Read(new(7, 1, 50, false), fy)).Data!.Rows.Single(r => r.SeriesId == series);
                Assert.All(report.Gaps.Where(g => g.Kind == "missing" && g.From > last), g => Assert.NotNull(g.Reason));
                Assert.Contains(report.Gaps, g => g.To == 99 && g.Reason != null);
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}]"); }
        }
    }
}
