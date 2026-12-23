using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>
    /// Books lock (page 26, ProjectDB 91, MainDB 114): one date for the tenant; no voucher dated on or before it is added,
    /// changed or cancelled; the opening balances are closed while the books start inside it; a reopen needs a reason.
    /// </summary>
    public class BooksLockTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Project(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);
        private static string Main(string file) => Source("EncryptzAPI", "Database", "MainDB", file);

        private static readonly DateTime Today = new(2026, 12, 23);
        private static DateTime D(int y, int m, int d) => new(y, m, d);

        // ── rules ──

        [Fact]
        public void A_lock_moves_forward_freely_and_a_reopen_needs_a_reason()
        {
            var start = D(2026, 4, 1);
            Assert.Null(BooksLockRules.SaveProblem(null, new BooksLockSaveDto { LockedUpTo = D(2026, 11, 30) }, start, Today));
            Assert.Null(BooksLockRules.SaveProblem(D(2026, 9, 30), new BooksLockSaveDto { LockedUpTo = D(2026, 11, 30) }, start, Today));
            Assert.Equal(BooksLockRules.NoChange, BooksLockRules.SaveProblem(D(2026, 11, 30), new BooksLockSaveDto { LockedUpTo = D(2026, 11, 30) }, start, Today));
            Assert.Equal(BooksLockRules.NotAfterToday, BooksLockRules.SaveProblem(null, new BooksLockSaveDto { LockedUpTo = D(2026, 12, 24) }, start, Today));
            Assert.Equal(BooksLockRules.NotBeforeStart, BooksLockRules.SaveProblem(null, new BooksLockSaveDto { LockedUpTo = D(2026, 3, 30) }, start, Today));
            // the opening day (the day before the books start) may be locked
            Assert.Null(BooksLockRules.SaveProblem(null, new BooksLockSaveDto { LockedUpTo = D(2026, 3, 31) }, start, Today));

            // back, or cleared: a reopen
            Assert.Equal(BooksLockRules.ReasonNeeded, BooksLockRules.SaveProblem(D(2026, 11, 30), new BooksLockSaveDto { LockedUpTo = D(2026, 9, 30) }, start, Today));
            Assert.Equal(BooksLockRules.ReasonNeeded, BooksLockRules.SaveProblem(D(2026, 11, 30), new BooksLockSaveDto { LockedUpTo = null, Reason = "  " }, start, Today));
            Assert.Null(BooksLockRules.SaveProblem(D(2026, 11, 30), new BooksLockSaveDto { LockedUpTo = null, Reason = "Correct the March GST entry" }, start, Today));
            Assert.True(BooksLockRules.IsReopen(D(2026, 11, 30), null));
            Assert.True(BooksLockRules.IsReopen(D(2026, 11, 30), D(2026, 10, 31)));
            Assert.False(BooksLockRules.IsReopen(null, D(2026, 10, 31)));
            Assert.False(BooksLockRules.IsReopen(D(2026, 10, 31), D(2026, 11, 30)));
        }

        [Fact]
        public void The_openings_are_closed_while_the_books_start_inside_the_lock()
        {
            Assert.False(BooksLockRules.OpeningsLocked(null, D(2026, 4, 1)));
            Assert.False(BooksLockRules.OpeningsLocked(D(2026, 3, 31), D(2026, 4, 1)));   // only the opening day
            Assert.True(BooksLockRules.OpeningsLocked(D(2026, 4, 1), D(2026, 4, 1)));
            Assert.True(BooksLockRules.OpeningsLocked(D(2026, 6, 30), null));
            Assert.Null(BooksLockRules.OpeningsProblem(null));
            Assert.Contains("Books are locked up to 30-06-2026", BooksLockRules.OpeningsProblem(new BooksLockDto { LockedUpTo = D(2026, 6, 30), BooksStart = D(2026, 4, 1) }));

            var a = new List<LedgerOpeningDto> { new() { LocationId = 1, Amount = 500, DrCr = "D" }, new() { LocationId = 2, Amount = 0 } };
            var same = new List<LedgerOpeningDto> { new() { LocationId = 1, Amount = 500.00m, DrCr = "D", LocationName = "Koratty" } };
            Assert.False(BooksLockRules.OpeningsChanged(a, same));
            Assert.True(BooksLockRules.OpeningsChanged(a, new List<LedgerOpeningDto> { new() { LocationId = 1, Amount = 500, DrCr = "C" } }));
            Assert.True(BooksLockRules.OpeningsChanged(null, a));
            Assert.False(BooksLockRules.OpeningsChanged(null, new List<LedgerOpeningDto>()));
        }

        [Fact]
        public void The_message_and_the_history_say_what_happened()
        {
            Assert.Equal("Books are locked up to 31-03-2026. Choose a later date, or reopen the books for correction.", BooksLockRules.Message(D(2026, 3, 31)));
            var c = BooksLockRules.Changes(D(2026, 3, 31), D(2025, 12, 31), " Correct the March GST entry ");
            Assert.Contains("\"old\":\"31-03-2026\",\"new\":\"31-12-2025\"", c);
            Assert.Contains("\"new\":\"Correct the March GST entry\"", c);
            Assert.Contains("\"old\":\"No lock\"", BooksLockRules.Changes(null, D(2026, 3, 31), null));
            Assert.Contains("BooksLock", AuditTrailRules.Entities);
        }

        // ── scripts, API ──

        [Fact]
        public void The_scripts_only_add_and_the_trigger_uses_the_same_words()
        {
            var sql = Project("91_Finance_Books_Lock.sql");
            Assert.DoesNotMatch(@"(?im)^\s*(DROP\s+TABLE|TRUNCATE|ALTER\s+TABLE)", sql);
            Assert.Contains("CREATE OR ALTER TRIGGER fin.trg_Voucher_BooksLock ON fin.Voucher", sql);
            Assert.Contains("THROW 51000", sql);
            Assert.Contains("SESSION_CONTEXT(N'fin.LockBypass')", sql);
            Assert.Contains("Choose a later date, or reopen the books for correction.", sql);

            var menu = Main("114_Finance_Books_Lock_Menu.sql");
            Assert.Contains("/finance/settings/books-lock", menu);
            Assert.DoesNotMatch(@"(?im)^\s*(DROP\s+TABLE|TRUNCATE|DELETE\s+FROM)", menu);
            Assert.Contains("91_Finance_Books_Lock.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }

        [Fact]
        public void Locking_and_reopening_need_edit_on_books_lock()
        {
            var t = typeof(FinanceBooksLockController);
            Assert.Equal("/finance/settings/books-lock", FinanceBooksLockController.Menu);
            var r = t.GetMethod(nameof(FinanceBooksLockController.Save))!.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal(FinanceBooksLockController.Menu, r.MenuPath);
            Assert.Equal(MenuRightKind.Edit, r.Right);
            Assert.Null(t.GetMethod(nameof(FinanceBooksLockController.Get))!.GetCustomAttribute<MenuRightAttribute>());
            Assert.Equal("ACCOUNTS", t.GetCustomAttribute<AppModuleAttribute>()!.ModuleKey);
            Assert.NotNull(typeof(FinanceMeDto).GetProperty(nameof(FinanceMeDto.LockedUpTo)));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        private static async Task Exec(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            foreach (var batch in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline).Where(b => b.Trim().Length > 0))
            {
                await using var cmd = new SqlCommand(batch, c) { CommandTimeout = 300 };
                await cmd.ExecuteNonQueryAsync();
            }
        }

        private static async Task<object?> Scalar(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new SqlCommand(sql, c) { CommandTimeout = 120 };
            return await cmd.ExecuteScalarAsync();
        }

        private static async Task WithDatabase(Func<string, Task> work)
        {
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZIT_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try { await work($"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true"); }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }

        private static async Task<string?> Refusal(string cs, string sql)
        {
            try { await Exec(cs, sql); return null; }
            catch (SqlException ex) when (ex.Number == 51000) { return ex.Message; }
        }

        [Fact]
        public async Task On_a_real_database_no_voucher_in_the_locked_period_is_added_changed_or_cancelled()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            await WithDatabase(async cs =>
            {
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL,
                            LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), Email NVARCHAR(200) NULL, CompanyId INT NOT NULL, IsActive BIT NULL, UserType NVARCHAR(50) NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Head Office');
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive) VALUES (11, N'Anitha Mathew', 7, 1);");
                await Exec(cs, Project("62_Finance_Foundation.sql"));
                // a voucher table as small as the trigger needs (the real one is ProjectDB 72)
                await Exec(cs, @"IF OBJECT_ID('fin.Voucher') IS NULL
CREATE TABLE fin.Voucher (VoucherId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, VoucherDate DATE NOT NULL, Status TINYINT NOT NULL DEFAULT 1, Amount DECIMAL(18,2) NOT NULL DEFAULT 0);");
                await Exec(cs, Project("91_Finance_Books_Lock.sql"));
                await Exec(cs, Project("91_Finance_Books_Lock.sql"));   // twice: safe to re-run
                await Exec(cs, @"INSERT INTO fin.Voucher (CompanyId, VoucherDate, Amount) VALUES (7, '2026-03-14', 25000), (7, '2026-05-02', 1000), (8, '2026-03-01', 50);");

                // no lock: anything goes
                Assert.Null(await Refusal(cs, "UPDATE fin.Voucher SET Amount = 25001 WHERE VoucherId = 1"));

                await Exec(cs, "EXEC fin.sp_BooksLock_Set @CompanyId = 7, @LockedUpTo = '2026-03-31', @UserId = 11");
                Assert.Equal(new DateTime(2026, 3, 31), Convert.ToDateTime(await Scalar(cs, "SELECT fin.fn_BooksLockedUpTo(7)")));
                Assert.Equal(1, Convert.ToInt32(await Scalar(cs, "CREATE TABLE #c (Vouchers INT); INSERT INTO #c EXEC fin.sp_BooksLock_Count @CompanyId = 7, @After = NULL, @UpTo = '2026-03-31'; SELECT Vouchers FROM #c")));

                var m = await Refusal(cs, "UPDATE fin.Voucher SET Amount = 1 WHERE VoucherId = 1");
                Assert.Equal("Books are locked up to 31-03-2026. Choose a later date, or reopen the books for correction.", m);
                Assert.NotNull(await Refusal(cs, "UPDATE fin.Voucher SET Status = 3 WHERE VoucherId = 1"));                      // cancel
                Assert.NotNull(await Refusal(cs, "INSERT INTO fin.Voucher (CompanyId, VoucherDate) VALUES (7, '2026-03-31')"));   // add
                Assert.NotNull(await Refusal(cs, "UPDATE fin.Voucher SET VoucherDate = '2026-03-20' WHERE VoucherId = 2"));      // moved into it
                Assert.NotNull(await Refusal(cs, "DELETE FROM fin.Voucher WHERE VoucherId = 1"));
                Assert.Equal(25001m, Convert.ToDecimal(await Scalar(cs, "SELECT Amount FROM fin.Voucher WHERE VoucherId = 1")));
                // after the lock, and another tenant: free
                Assert.Null(await Refusal(cs, "UPDATE fin.Voucher SET Amount = 1001 WHERE VoucherId = 2"));
                Assert.Null(await Refusal(cs, "UPDATE fin.Voucher SET Amount = 51 WHERE VoucherId = 3"));
                // the system's own bypass
                Assert.Null(await Refusal(cs, "EXEC sp_set_session_context N'fin.LockBypass', 1; UPDATE fin.Voucher SET Amount = 25002 WHERE VoucherId = 1"));

                // reopen: back to the end of December 2025
                await Exec(cs, "EXEC fin.sp_BooksLock_Set @CompanyId = 7, @LockedUpTo = '2025-12-31', @UserId = 11");
                Assert.Null(await Refusal(cs, "UPDATE fin.Voucher SET Amount = 25000 WHERE VoucherId = 1"));
                Assert.Equal("Anitha Mathew", (await Scalar(cs, "CREATE TABLE #g (LockedUpTo DATE, LockedBy INT, LockedByName NVARCHAR(200), LockedAt DATETIME2, BooksStart DATE); INSERT INTO #g EXEC fin.sp_BooksLock_Get @CompanyId = 7; SELECT LockedByName FROM #g"))?.ToString());

                // no lock at all
                await Exec(cs, "EXEC fin.sp_BooksLock_Set @CompanyId = 7, @LockedUpTo = NULL, @UserId = 11");
                Assert.Equal(DBNull.Value, await Scalar(cs, "SELECT fin.fn_BooksLockedUpTo(7)"));
                Assert.Null(await Refusal(cs, "INSERT INTO fin.Voucher (CompanyId, VoucherDate) VALUES (7, '2026-03-31')"));
            });
        }
    }
}
