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

namespace EncryptzTests
{
    /// <summary>The closing stock entered by the user, in the Profit &amp; Loss and the Balance Sheet (ProjectDB 103, MainDB 125).</summary>
    public class ClosingStockTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");

        // ── the rules ─────

        private static readonly DateTime Today = new(2026, 12, 27);
        private static ClosingStockDto Entry(string? on = "2026-12-31", decimal? amount = 1000, string? note = null) => new() { AsOn = on == null ? null : DateTime.Parse(on), Amount = amount, Note = note };

        [Fact]
        public void An_entry_needs_a_date_in_this_year_or_before_and_an_amount_not_below_zero()
        {
            Assert.Null(ClosingStockRules.Prepare(Entry(), Today));
            Assert.Null(ClosingStockRules.Prepare(Entry("2027-03-31", 0), Today));
            Assert.Contains("date", ClosingStockRules.Prepare(Entry(null), Today));
            Assert.Contains("after this financial year", ClosingStockRules.Prepare(Entry("2027-04-01"), Today));
            Assert.Contains("Enter the closing stock value", ClosingStockRules.Prepare(Entry(amount: null), Today));
            Assert.Contains("negative", ClosingStockRules.Prepare(Entry(amount: -0.01m), Today));
            Assert.Contains("too large", ClosingStockRules.Prepare(Entry(amount: 1e14m), Today));
            Assert.Contains("200", ClosingStockRules.Prepare(Entry(note: new string('x', 201)), Today));
            var e = Entry(amount: 10.005m, note: "  ");
            Assert.Null(ClosingStockRules.Prepare(e, Today));
            Assert.Equal((10.01m, (string?)null), (e.Amount, e.Note));
            Assert.Equal(new DateTime(2027, 3, 31), ClosingStockRules.YearEnd(new DateTime(2027, 3, 31)));
        }

        [Fact]
        public void The_history_names_the_branch_on_a_new_and_a_deleted_entry_and_only_what_changed_on_an_edit()
        {
            var made = ClosingStockRules.Changes(null, Entry(), "Koratty");
            Assert.Contains("Koratty", made);
            Assert.Contains("31-12-2026", made);
            Assert.Contains("1000.00", made);
            var edit = ClosingStockRules.Changes(Entry(), Entry(amount: 1200), "Koratty");
            Assert.DoesNotContain("Koratty", edit);
            Assert.DoesNotContain("As on", edit);
            Assert.Contains("1200.00", edit);
            Assert.Equal("[]", ClosingStockRules.Changes(Entry(), Entry(), "Koratty"));
            Assert.Contains("Koratty", ClosingStockRules.Changes(Entry(), null, "Koratty"));
            Assert.Contains(ClosingStockRules.AuditEntity, AuditTrailRules.Entities);
        }

        // ── the two reports ─────

        private static BalanceSheetGroupRow G(int id, int? parent, string name, int nature, int kind = 0, int? system = null) => new() { GroupId = id, ParentGroupId = parent, Name = name, Nature = nature, SortOrder = id, LedgerKind = kind, SystemNo = system };
        private static readonly BalanceSheetGroupRow[] BsGroups =
        {
            G(2, null, "Capital Account", 2, system: 2), G(3, null, "Current Assets", 1, system: 3), G(16, 3, "Bank Accounts", 1, system: 16), G(25, 3, "Stock-in-Hand", 1, 7, 25), G(41, 25, "Spares", 1, 7),
        };
        private static BalanceSheetLedgerRow B(int id, string name, int group, decimal opening, decimal dr = 0, decimal cr = 0) => new() { LedgerId = id, Name = name, GroupId = group, IsActive = true, Opening = opening, Debit = dr, Credit = cr };

        [Fact]
        public void Without_an_entry_nothing_changes()
        {
            var ledgers = new[] { B(1, "Capital", 2, -1000), B(2, "Bank", 16, 600), B(3, "Stock", 25, 400) };
            foreach (var none in new[] { null, new EnteredStockRow { HasStock = true } })
            {
                var r = FinanceReportService.BuildBalanceSheet(BsGroups, ledgers, 0, 0, 0, none);
                Assert.Equal(1000m, r.TotalAssets);
                Assert.Equal(0m, r.Difference);
                Assert.Contains(r.Assets, a => a.Name == "Stock");
                Assert.Null(r.ClosingStockOn);
            }
        }

        [Fact]
        public void The_entry_replaces_every_stock_ledger_and_the_sheet_still_ties()
        {
            // the year: opening stock 400 in two ledgers, 300 bought, 500 sold, 350 left: profit 500 + 350 − 400 − 300 = 150
            var ledgers = new[] { B(1, "Capital", 2, -1000), B(2, "Bank", 16, 600, 500, 300), B(3, "Stock", 25, 300), B(4, "Spare parts", 41, 100) };
            var on = new DateTime(2026, 12, 31);
            var r = FinanceReportService.BuildBalanceSheet(BsGroups, ledgers, 0, 150, 0, new EnteredStockRow { CloseOn = on, CloseAmount = 350 });
            Assert.Equal(on, r.ClosingStockOn);
            var line = Assert.Single(r.Assets, a => a.Name == "Closing Stock");
            Assert.Equal((ClosingStockRules.LineId, 25, 400m, 350m), (line.Id, line.ParentGroupId!.Value, line.Opening, line.Closing));
            Assert.DoesNotContain(r.Assets, a => a.Name is "Stock" or "Spare parts");
            Assert.Equal((0m, 1150m, 1150m), (r.Difference, r.TotalAssets, r.TotalLiabilities));

            // the next year opens with it: the profit before the period holds the 150, as the books alone do not know it
            var next = new[] { B(1, "Capital", 2, -1000), B(2, "Bank", 16, 800, 90, 0), B(3, "Stock", 25, 300), B(4, "Spare parts", 41, 100) };
            var n = FinanceReportService.BuildBalanceSheet(BsGroups, next, 200, 90 + 330 - 350, 0,
                new EnteredStockRow { OpenOn = on, OpenAmount = 350, CloseOn = new DateTime(2027, 12, 31), CloseAmount = 330 });
            Assert.Equal((150m, 70m), (n.PlOpening, n.PlCurrent));
            Assert.Equal((350m, 330m), (n.Assets.Single(a => a.Name == "Closing Stock").Opening, n.Assets.Single(a => a.Name == "Closing Stock").Closing));
            Assert.Equal((0m, 1220m), (n.Difference, n.TotalAssets));
        }

        [Fact]
        public void The_profit_and_loss_uses_the_entry_for_its_side_only()
        {
            var groups = new List<ProfitLossGroupRow>();
            var stock = new[] { new ProfitLossLedgerRow { LedgerId = 3, Name = "Stock", GroupId = 25, Stock = true, OpenBal = 400, CloseBal = 400 } };
            var on = new DateTime(2026, 12, 31);
            var r = FinanceReportService.BuildProfitLoss(groups, stock, new EnteredStockRow { CloseOn = on, CloseAmount = 350 });
            Assert.Equal((400m, 350m, -50m), (r.OpeningStock, r.ClosingStock, r.GrossProfit));
            Assert.Equal(((DateTime?)null, (DateTime?)on), (r.OpeningStockOn, r.ClosingStockOn));
            var n = FinanceReportService.BuildProfitLoss(groups, stock, new EnteredStockRow { OpenOn = on, OpenAmount = 350, CloseOn = on, CloseAmount = 350 });
            Assert.Equal((350m, 350m, 0m), (n.OpeningStock, n.ClosingStock, n.GrossProfit));
            Assert.Equal(400m, FinanceReportService.BuildProfitLoss(groups, stock).ClosingStock);
        }

        // ── scripts and rights ─────

        [Fact]
        public void The_scripts_only_add_post_nothing_and_every_action_needs_its_right()
        {
            var sql = Source("EncryptzAPI", "Database", "ProjectDB", "103_Finance_Closing_Stock.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)|\bTRUNCATE\b|\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE)\s+fin\.(?!ClosingStock\b)", RegexOptions.IgnoreCase), sql);
            Assert.Contains("WHEN 'PriceList'", sql);                                                              // the Audit Trail keeps naming the others
            Assert.Contains($"(N'{FinanceClosingStockController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "125_Finance_Closing_Stock_Menu.sql"));
            Assert.Contains(@"Database\ProjectDB\103_Finance_Closing_Stock.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            foreach (var m in typeof(FinanceClosingStockController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
                Assert.NotNull(m.GetCustomAttribute<MenuRightAttribute>());
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        private static async Task Exec(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            foreach (var batch in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline).Where(b => b.Trim().Length > 0))
            {
                await using var cmd = new SqlCommand(batch, c) { CommandTimeout = 100 };
                await cmd.ExecuteNonQueryAsync();
            }
        }

        private sealed class NoCosting : IFinanceStockCostingService
        {
            public Task<int> RunPending(int companyId, int? locationId, TimeSpan limit, CancellationToken stop = default) => Task.FromResult(0);
        }

        [Fact]
        public async Task On_a_real_database_entries_are_saved_guarded_and_found_for_a_period()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZCS_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, @"
CREATE SCHEMA fin;
GO
CREATE TABLE dbo.Locations (LocationId INT PRIMARY KEY, CompanyId INT, LocationName NVARCHAR(100));
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(100));
CREATE TABLE fin.StockCostState (CompanyId INT);
CREATE TABLE fin.CostRecalcQueue (CompanyId INT, LocationId INT, ItemId INT);
CREATE TABLE fin.FinancialYear (CompanyId INT, StartDate DATE, IsBooksStartYear BIT);
CREATE TABLE fin.AccountGroup (GroupId INT, CompanyId INT, LedgerKind TINYINT);
CREATE TABLE fin.Ledger (LedgerId INT, CompanyId INT, GroupId INT);
CREATE TABLE fin.LedgerOpening (LedgerId INT, CompanyId INT, LocationId INT, Amount DECIMAL(18,2), DrCr CHAR(1));
CREATE TABLE fin.StockMonthBalance (CompanyId INT, LocationId INT, Ym INT, ValueIn DECIMAL(18,2), ValueOut DECIMAL(18,2));
CREATE TABLE fin.StockMove (CompanyId INT, LocationId INT, MoveDate DATE, QtyIn DECIMAL(18,4), QtyOut DECIMAL(18,4), Value DECIMAL(18,2), SourceKind TINYINT, SourceId INT, SourceLine INT);
CREATE TABLE fin.Voucher (VoucherId INT, CompanyId INT, LocationId INT, VoucherTypeId SMALLINT, Status TINYINT, VoucherDate DATE);
CREATE TABLE fin.VoucherItem (VoucherItemId INT, VoucherId INT, LineNum INT, SourceItemId INT, Qty DECIMAL(18,4), FreeQty DECIMAL(18,4), Factor DECIMAL(18,4));
CREATE TABLE fin.TestLock (D DATE);
CREATE TABLE fin.TestAudit (EntityName VARCHAR(40), EntityId INT, Action CHAR(1), Changes NVARCHAR(MAX));
GO
CREATE FUNCTION fin.fn_BooksLockedUpTo (@CompanyId INT) RETURNS DATE AS BEGIN RETURN (SELECT MAX(D) FROM fin.TestLock); END
GO
CREATE PROCEDURE fin.sp_MasterAudit_Write @CompanyId INT, @EntityName VARCHAR(40), @EntityId INT, @Action CHAR(1), @Changes NVARCHAR(MAX), @UserId INT, @Ip VARCHAR(45) = NULL AS INSERT INTO fin.TestAudit VALUES (@EntityName, @EntityId, @Action, @Changes);
GO
INSERT INTO dbo.Locations VALUES (1, 7, N'Koratty'), (2, 7, N'Chalakudy'), (9, 8, N'Other tenant');
INSERT INTO dbo.Users VALUES (5, N'Nisha Varghese');
INSERT INTO fin.FinancialYear VALUES (7, '2026-04-01', 1);
INSERT INTO fin.AccountGroup VALUES (25, 7, 7), (16, 7, 1);
INSERT INTO fin.Ledger VALUES (3, 7, 25), (4, 7, 16);
INSERT INTO fin.LedgerOpening VALUES (3, 7, 1, 400, 'D'), (4, 7, 1, 900, 'D'), (3, 7, 2, 50, 'D');
INSERT INTO fin.StockMove VALUES (7, 1, '2026-04-01', 5, 0, 400, 0, 1, 1), (7, 1, '2026-12-10', 3, 0, 300, 1, 100, 1), (7, 1, '2026-12-20', 0, 2, 180, 1, 101, 1), (8, 9, '2026-12-20', 1, 0, 999, 1, 102, 1);
INSERT INTO fin.StockMonthBalance VALUES (7, 1, 202604, 400, 0), (7, 1, 202612, 300, 180), (8, 9, 202612, 999, 0);
INSERT INTO fin.Voucher VALUES (100, 7, 1, 12, 1, '2026-12-10'), (110, 7, 1, 2, 1, '2026-12-15');
INSERT INTO fin.VoucherItem VALUES (1, 100, 1, NULL, 3, 0, 1), (2, 110, 1, 1, 2, 0, 1);");
                var script = Source("EncryptzAPI", "Database", "ProjectDB", "103_Finance_Closing_Stock.sql");
                await Exec(cs, script);
                await Exec(cs, script);                                                            // safe to re-run

                FinanceClosingStockService Svc() => new(new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs }), new NoCosting());
                async Task<ApiResponse<int>> Save(int location, string on, decimal amount, int id = 0, long? version = null)
                    => await Svc().Save(7, location, 5, null, new ClosingStockDto { ClosingStockId = id, AsOn = DateTime.Parse(on), Amount = amount, Version = version });

                // the stock's own value: whole months and part of a month; the part whose bill has not come
                var v = (await Svc().Value(7, 1, new DateTime(2026, 12, 31))).Data!;
                Assert.Equal((520m, 100m), (v.StockValue, v.NotBilled));
                var early = (await Svc().Value(7, 1, new DateTime(2026, 12, 12))).Data!;
                Assert.Equal((700m, 300m), (early.StockValue, early.NotBilled));                   // the bill of the 15th had not come

                Assert.True((await Save(1, "2026-12-31", 520)).Success);
                Assert.True((await Save(1, "2026-10-31", 450)).Success);
                Assert.True((await Save(2, "2026-12-31", 70)).Success);                            // the same date in another branch
                Assert.Contains("already entered", (await Save(1, "2026-12-31", 1)).Message);
                Assert.Contains("books start", (await Save(1, "2026-03-31", 1)).Message);
                Assert.Contains("Branch not found", (await Save(9, "2026-12-31", 1)).Message);     // another tenant's branch

                var page = (await Svc().Page(7, 1, true)).Data!;
                Assert.Equal(("Koratty", 400m, (decimal?)400m, true), (page.BranchName, page.OpeningStock, page.OpeningStockValue, page.HasStock));
                Assert.Equal(new decimal?[] { 520, 450 }, page.Entries.Select(e => e.Amount));      // newest first, this branch only
                Assert.Equal(new decimal?[] { 520, 400 }, page.Entries.Select(e => e.StockValue));
                Assert.Equal("Nisha Varghese", page.Entries[0].UserName);
                var hidden = (await Svc().Page(7, 1, false)).Data!;
                Assert.All(hidden.Entries, e => Assert.Null(e.StockValue));
                Assert.Null(hidden.OpeningStockValue);

                // an old copy is refused, the current one saved
                var last = page.Entries[0];
                Assert.True((await Save(1, "2026-12-31", 530, last.ClosingStockId, last.Version)).Success);
                Assert.Contains("someone else", (await Save(1, "2026-12-31", 540, last.ClosingStockId, last.Version)).Message);
                Assert.Contains("not found", (await Save(2, "2026-12-30", 1, last.ClosingStockId, last.Version)).Message);   // not this branch's

                // what a period uses
                async Task<EnteredStockRow> Period(int location, string from, string to)
                {
                    await using var c = new SqlConnection(cs);
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand($"EXEC fin.sp_ClosingStock_ForPeriod 7, {location}, '{from}', '{to}'", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    Assert.True(await r.ReadAsync());
                    return new EnteredStockRow { OpenAmount = r[1] as decimal?, CloseAmount = r[3] as decimal?, HasStock = (bool)r[4] };
                }
                static (decimal?, decimal?, bool) P(EnteredStockRow r) => (r.OpenAmount, r.CloseAmount, r.HasStock);
                Assert.Equal((null, 530m, true), P(await Period(1, "2026-04-01", "2027-03-31")));
                Assert.Equal((null, null, true), P(await Period(1, "2026-04-01", "2026-09-30")));
                Assert.Equal((450m, 530m, true), P(await Period(1, "2026-12-01", "2026-12-31")));
                Assert.Equal((null, 450m, true), P(await Period(1, "2026-10-31", "2026-12-30")));  // an entry on the first day closes, it does not open
                Assert.Equal((530m, 530m, true), P(await Period(1, "2027-04-01", "2028-03-31")));
                Assert.Equal((null, 70m, false), P(await Period(2, "2026-04-01", "2027-03-31")));

                // the books lock
                await Exec(cs, "INSERT INTO fin.TestLock VALUES ('2026-10-31');");
                page = (await Svc().Page(7, 1, true)).Data!;
                var oct = page.Entries.Single(e => e.Amount == 450);
                var dec = page.Entries.Single(e => e.Amount == 530);
                Assert.Contains("locked", (await Save(1, "2026-11-30", 1, oct.ClosingStockId, oct.Version)).Message);
                Assert.Contains("locked", (await Save(1, "2026-09-30", 1)).Message);
                Assert.Contains("locked", (await Svc().Delete(7, 1, 5, null, oct.ClosingStockId, oct.Version!.Value)).Message);
                Assert.False((await Svc().Delete(7, 1, 5, null, dec.ClosingStockId, dec.Version!.Value - 1)).Success);
                Assert.True((await Svc().Delete(7, 1, 5, null, dec.ClosingStockId, dec.Version.Value)).Success);
                Assert.Equal((null, 450m, true), P(await Period(1, "2026-04-01", "2027-03-31")));

                await using var a = new SqlConnection(cs);
                await a.OpenAsync();
                await using var count = new SqlCommand("SELECT STRING_AGG(Action, '') WITHIN GROUP (ORDER BY Action) FROM fin.TestAudit WHERE EntityName = 'ClosingStock'", a);
                Assert.Equal("CCCDU", await count.ExecuteScalarAsync());
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
