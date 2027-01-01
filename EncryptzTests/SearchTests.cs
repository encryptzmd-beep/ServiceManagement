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
using R = EncryptzBL.Common.Finance.SearchRules;

namespace EncryptzTests
{
    /// <summary>Finance › Search everything (Ctrl+K, page 61).</summary>
    public class SearchTests
    {
        private const string Script = "138_Finance_Search.sql";

        private static string Source(string name)
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database", "ProjectDB"))) dir = dir.Parent;
            return File.ReadAllText(Path.Combine(dir!.FullName, "EncryptzAPI", "Database", "ProjectDB", name));
        }

        [Theory]
        [InlineData("15000", "15000")]
        [InlineData("15,000.00", "15000")]
        [InlineData("1,18,000.5", "118000.5")]
        [InlineData("₹ 15,000", "15000")]
        [InlineData("Rs. 250", "250")]
        [InlineData("0", null)]
        [InlineData("15000.123", null)]
        [InlineData("SI/15000", null)]
        [InlineData("15 000", null)]
        [InlineData("98470001239999", null)]      // longer than any amount
        public void An_amount_is_read_with_and_without_commas(string words, string? amount)
            => Assert.Equal(amount == null ? null : decimal.Parse(amount, System.Globalization.CultureInfo.InvariantCulture), R.Amount(words));

        [Fact]
        public void The_words_are_cleaned_and_cut()
        {
            Assert.Equal("mary clinic", R.Clean("  mary \t clinic "));
            Assert.Equal("", R.Clean(null));
            Assert.Equal(R.MaxLength, R.Clean(new string('x', 500)).Length);
        }

        [Fact]
        public void Everyone_finds_only_what_their_pages_show()
        {
            static UserMenuRights View(params string[] menus) => new(false, menus.ToDictionary(MenuRightRules.NormalizePath, _ => new MenuRightRow("", true, false, false, false)));
            var none = FinanceSearchController.ScopeOf(View());
            Assert.Equal((false, false, false, false, false, 0, 0), (none.Ledgers, none.Balance, none.Items, none.Stock, none.Serials, none.Types.Count, none.Returns.Count));
            // the list of ledgers without the report: no balance; the report without the list: both
            var list = FinanceSearchController.ScopeOf(View(FinanceSearchController.LedgersMenu, FinanceItemsController.Menu));
            Assert.Equal((true, false, true, false), (list.Ledgers, list.Balance, list.Items, list.Stock));
            var reports = FinanceSearchController.ScopeOf(View(FinanceReportsController.LedgerMenu, FinanceStockReportController.Menu, FinanceVouchersController.ReceiptMenu, FinanceSalesReturnController.Menu));
            Assert.Equal((true, true, true, true, false), (reports.Ledgers, reports.Balance, reports.Items, reports.Stock, reports.Serials));
            Assert.Equal(new[] { 3 }, reports.Types); Assert.Equal(new[] { 7 }, reports.Returns);
            Assert.NotEmpty(typeof(FinanceSearchController).GetCustomAttributes(typeof(AppModuleAttribute), true));

            var all = FinanceSearchController.ScopeOf(new UserMenuRights(true, new Dictionary<string, MenuRightRow>()));
            var more = R.Only(all, "ledgers");
            Assert.Equal((true, true, false, false, 0), (more.Ledgers, more.Balance, more.Items, more.Serials, more.Types.Count));
            Assert.NotEmpty(R.Only(all, "amount").Types); Assert.False(R.Only(none, "ledgers").Ledgers);
            Assert.Same(all, R.Only(all, null));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_each_kind_is_found_in_its_branch_and_never_of_another_tenant()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"Server=(localdb)\MSSQLLocalDB;Integrated Security=true;TrustServerCertificate=true;Database=";
            var db = "EZSR_" + Guid.NewGuid().ToString("N")[..8];
            async Task Run(string cs, string sql)
            {
                await using var c = new SqlConnection(cs); await c.OpenAsync();
                foreach (var part in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline).Where(p => p.Trim().Length > 0)) { await using var cmd = new SqlCommand(part, c); await cmd.ExecuteNonQueryAsync(); }
            }
            static string Function(string file, string name) => Regex.Match(Source(file), $@"CREATE OR ALTER FUNCTION {Regex.Escape(name)} .*?^GO", RegexOptions.Singleline | RegexOptions.Multiline).Value;
            await Run(server + "master", $"CREATE DATABASE [{db}]");
            try
            {
                await Run(server + db, @"CREATE SCHEMA fin
GO
CREATE TABLE fin.ApprovalRequest (RequestId INT);
CREATE TABLE fin.VoucherType (VoucherTypeId SMALLINT PRIMARY KEY, Name NVARCHAR(50));
CREATE TABLE fin.AccountGroup (GroupId INT PRIMARY KEY, Name NVARCHAR(100), LedgerKind TINYINT NULL);
CREATE TABLE fin.Ledger (LedgerId INT PRIMARY KEY, CompanyId INT, GroupId INT, Name NVARCHAR(150), Alias NVARCHAR(100), GSTIN CHAR(15), Mobile VARCHAR(15), IsActive BIT);
CREATE TABLE fin.LedgerOpening (LedgerId INT, LocationId INT, CompanyId INT, Amount DECIMAL(18,2), DrCr CHAR(1));
CREATE TABLE fin.LedgerMonthBalance (CompanyId INT, LocationId INT, LedgerId INT, Ym INT, Debit DECIMAL(18,2), Credit DECIMAL(18,2));
CREATE TABLE fin.Posting (CompanyId INT, LocationId INT, LedgerId INT, PostDate DATE, Debit DECIMAL(18,2), Credit DECIMAL(18,2));
CREATE TABLE fin.Unit (UnitId INT PRIMARY KEY, Symbol NVARCHAR(20));
CREATE TABLE fin.ItemGroup (ItemGroupId INT PRIMARY KEY, Name NVARCHAR(100));
CREATE TABLE fin.Item (ItemId INT PRIMARY KEY, CompanyId INT, Name NVARCHAR(200), Code NVARCHAR(100), Barcode NVARCHAR(40), ItemGroupId INT, BaseUnitId INT, MaintainStock BIT, IsActive BIT);
CREATE TABLE fin.Godown (GodownId INT PRIMARY KEY, Name NVARCHAR(100), Kind TINYINT);
CREATE TABLE fin.StockMonthBalance (CompanyId INT, LocationId INT, ItemId INT, Ym INT, QtyIn DECIMAL(18,4), QtyOut DECIMAL(18,4), ValueIn DECIMAL(18,2), ValueOut DECIMAL(18,2));
CREATE TABLE fin.StockMove (StockMoveId BIGINT PRIMARY KEY, CompanyId INT, LocationId INT, ItemId INT, MoveDate DATE, QtyIn DECIMAL(18,4), QtyOut DECIMAL(18,4), Value DECIMAL(18,2), SourceKind TINYINT, SourceId INT, SourceLine INT);
CREATE TABLE fin.StockMoveSerial (StockMoveSerialId BIGINT IDENTITY PRIMARY KEY, StockMoveId BIGINT, CompanyId INT, ItemId INT, GodownId INT, SerialNo NVARCHAR(60), Direction SMALLINT, WarrantyMonths SMALLINT);
CREATE TABLE fin.Voucher (VoucherId INT PRIMARY KEY, CompanyId INT, LocationId INT, VoucherTypeId SMALLINT, VoucherNo NVARCHAR(30), VoucherDate DATE, Reference NVARCHAR(50), Amount DECIMAL(18,2), Status TINYINT, PartyLedgerId INT, PartyRefNo NVARCHAR(40));
CREATE TABLE fin.VoucherItem (VoucherId INT);
CREATE TABLE fin.VoucherLedgerEntry (EntryId INT IDENTITY, CompanyId INT, VoucherId INT, LineNum INT, LedgerId INT, Amount DECIMAL(18,2), InstrumentNo NVARCHAR(30));
INSERT INTO fin.VoucherType VALUES (1, N'Sales Invoice'), (2, N'Purchase'), (3, N'Receipt'), (4, N'Payment'), (7, N'Credit Note');
INSERT INTO fin.AccountGroup VALUES (1, N'Sundry Debtors', 1), (2, N'Cash-in-hand', 3), (3, N'Bank Accounts', 2), (4, N'Indirect Expenses', NULL);
INSERT INTO fin.Ledger VALUES (10, 7, 1, N'Mary Thomas Clinic', NULL, '32AAACM1234A1Z5', '98470 00123', 1), (11, 7, 1, N'Old Mary Stores', NULL, NULL, NULL, 0), (12, 7, 1, N'St. Mary''s Hospital', NULL, NULL, NULL, 1),
  (13, 7, 2, N'Cash', NULL, NULL, NULL, 1), (14, 7, 4, N'Shop Rent', NULL, NULL, NULL, 1), (20, 8, 1, N'Mary of another tenant', NULL, NULL, '9847000123', 1), (21, 7, 1, N'100% Cotton_Mills', NULL, NULL, NULL, 1);
INSERT INTO fin.LedgerOpening VALUES (10, 1, 7, 1000, 'D'), (10, 2, 7, 77, 'D');
INSERT INTO fin.LedgerMonthBalance VALUES (7, 1, 10, 202601, 500, 200);
INSERT INTO fin.Posting SELECT 7, 1, 10, CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE), 50, 0 UNION ALL SELECT 7, 1, 10, CAST(DATEADD(DAY, 400, GETUTCDATE()) AS DATE), 9999, 0;
INSERT INTO fin.Unit VALUES (1, N'NOS'); INSERT INTO fin.ItemGroup VALUES (1, N'Mobile Phones'); INSERT INTO fin.Godown VALUES (1, N'Main godown', 1), (2, N'Ravi works', 5);
INSERT INTO fin.Item VALUES (1, 7, N'Samsung S26', N'SM-S26', N'8901234567890', 1, 1, 1, 1), (2, 7, N'Fitting charge', N'S26', NULL, NULL, 1, 0, 1), (3, 8, N'S26 of another tenant', NULL, NULL, NULL, 1, 1, 1);
INSERT INTO fin.StockMonthBalance VALUES (7, 1, 1, 202601, 6, 1, 0, 0), (7, 2, 1, 202601, 40, 0, 0, 0);
INSERT INTO fin.Voucher VALUES (1, 7, 1, 1, N'SI/0001', '2026-12-01', NULL, 15000, 1, 10, NULL), (2, 7, 1, 3, N'RV/0001', '2026-12-05', NULL, 15000, 3, NULL, NULL), (3, 7, 1, 2, N'PI/0007', '2026-12-09', NULL, 46500, 1, 21, N'KES/15000'),
  (4, 7, 1, 7, N'CN/0001', '2026-12-10', NULL, 90, 1, 10, NULL), (5, 7, 2, 1, N'SI/0009', '2026-12-11', NULL, 15000, 1, 10, NULL), (6, 8, 1, 1, N'SI/0001', '2026-12-11', NULL, 15000, 1, 20, NULL), (7, 7, 1, 4, N'PV/0001', '2026-12-12', N'rent dec', 25000, 1, NULL, NULL);
INSERT INTO fin.VoucherItem VALUES (4);
INSERT INTO fin.VoucherLedgerEntry (CompanyId, VoucherId, LineNum, LedgerId, Amount, InstrumentNo) VALUES (7, 2, 1, 13, 15000, NULL), (7, 2, 2, 10, 15000, N'004512'), (7, 7, 1, 14, 25000, NULL), (7, 7, 2, 13, 25000, NULL);
INSERT INTO fin.StockMove VALUES (1, 7, 1, 1, '2026-01-02', 2, 0, 0, 1, 3, 1), (2, 7, 1, 1, '2026-01-09', 0, 1, 0, 1, 1, 1), (3, 7, 2, 1, '2026-01-02', 1, 0, 0, 1, 5, 1);
INSERT INTO fin.StockMoveSerial (StockMoveId, CompanyId, ItemId, GodownId, SerialNo, Direction) VALUES (1, 7, 1, 1, N'S26-A1', 1), (1, 7, 1, 1, N'S26-A2', 1), (2, 7, 1, 1, N'S26-A1', -1), (3, 7, 1, 1, N'S26-B9', 1);
GO
" + Function("115_Finance_Stock_Analysis.sql", "fin.fn_StockOn") + "\n" + Function("114_Finance_Serial_Tracking.sql", "fin.fn_SerialMoves"));
                await Run(server + db, Source(Script)); await Run(server + db, Source(Script));      // safe to run again

                var svc = new FinanceSearchService(new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = server + db }));
                SearchScope All() => new() { Ledgers = true, Balance = true, Items = true, Stock = true, Serials = true, Types = new() { 1, 2, 3, 4, 7 }, Returns = new() { 7 } };
                async Task<SearchDto> Find(string words, int branch = 1, SearchScope? scope = null, string? only = null, int skip = 0)
                { var r = await svc.Find(7, branch, scope ?? All(), words, only, skip); Assert.True(r.Success, r.Message); return r.Data!; }
                static string Nos(SearchDto d, bool byAmount = false) => string.Join(",", d.Vouchers.Where(v => v.ByAmount == byAmount).Select(v => v.VoucherNo));

                // a name: the ones that begin with it first, inactive last; the vouchers of the party, newest first
                var d = await Find("mary");
                Assert.Equal(new[] { 10, 12, 11 }, d.Ledgers.Select(l => l.LedgerId)); Assert.Equal(3, d.Ledgers[0].Total);
                Assert.Equal(1350m, d.Ledgers[0].Balance);          // opening, earlier months and this month up to today, of the branch
                Assert.Equal("CN/0001,RV/0001,SI/0001", Nos(d)); Assert.Equal(("Mary Thomas Clinic", true), (d.Vouchers[0].Name, d.Vouchers[0].WithItems));
                Assert.Equal(new[] { 10 }, (await Find("mary  clinic")).Ledgers.Select(l => l.LedgerId));
                Assert.Equal((77m, "SI/0009"), ((await Find("mary thomas", 2)).Ledgers[0].Balance, Nos(await Find("mary thomas", 2))));
                // mobile with or without the space, GSTIN; two digits do not list every mobile number
                Assert.Equal(10, Assert.Single((await Find("9847000123")).Ledgers).LedgerId); Assert.Equal(10, Assert.Single((await Find("98470 00123")).Ledgers).LedgerId);
                Assert.Equal(10, Assert.Single((await Find("32aaacm")).Ledgers).LedgerId); Assert.Empty((await Find("98")).Ledgers);
                // % _ [ are ordinary letters
                Assert.Equal(21, Assert.Single((await Find("0% cotton_")).Ledgers).LedgerId); Assert.Empty((await Find("%%")).Ledgers); Assert.Empty((await Find("[a-z]")).Ledgers);

                // an amount, and a bill number with the same digits
                d = await Find("15,000.00"); Assert.Equal((15000m, "RV/0001,SI/0001", ""), (d.Amount, Nos(d, true), Nos(d)));
                d = await Find("15000"); Assert.Equal(("RV/0001,SI/0001", "PI/0007"), (Nos(d, true), Nos(d)));
                // cheque number, reference, number in small letters, a ledger of a voucher without a party; cash is in too many
                Assert.Equal(("RV/0001", "004512"), (Nos(await Find("4512")), (await Find("4512")).Vouchers[0].ChequeNo));
                Assert.Equal("PV/0001", Nos(await Find("rent dec"))); Assert.Equal("PV/0001", Nos(await Find("pv/00"))); Assert.Equal("PV/0001", Nos(await Find("shop rent"))); Assert.Equal("", Nos(await Find("cash")));

                // items and pieces
                d = await Find("s26");
                Assert.Equal(new[] { 2, 1 }, d.Items.Select(i => i.ItemId));       // the code itself first
                Assert.Equal(((decimal?)null, (decimal?)5m), (d.Items[0].Stock, d.Items[1].Stock));
                Assert.Equal(new[] { ("S26-A1", 2, "Mary Thomas Clinic"), ("S26-A2", 1, "Main godown") }, d.Serials.Select(s => (s.SerialNo!, s.State, s.WhereName!)));
                Assert.Equal(1, Assert.Single((await Find("8901234567890")).Items).ItemId);
                Assert.Equal("S26-B9", Assert.Single((await Find("s26", 2)).Serials).SerialNo);

                // rights: nothing that was not asked for; a credit note with items is a return
                d = await Find("mary", scope: new() { Ledgers = true, Types = new() { 7, 3 } }); Assert.Null(d.Ledgers[0].Balance); Assert.Equal("RV/0001", Nos(d));
                Assert.Equal("CN/0001", Nos(await Find("mary", scope: new() { Returns = new() { 7 } })));
                d = await Find("s26", scope: new()); Assert.Empty(d.Items); Assert.Empty(d.Serials); Assert.Empty(d.Vouchers);

                // Show more: one kind, behind the ones shown
                d = await Find("mary", only: "vouchers", skip: 1); Assert.Equal("RV/0001,SI/0001", Nos(d)); Assert.Empty(d.Ledgers); Assert.Equal(3, d.Vouchers[0].Total);
                d = await Find("15000", only: "amount"); Assert.Equal("", Nos(d)); Assert.Equal(2, d.Vouchers.Count);
                Assert.False((await svc.Find(7, 1, All(), "m", null, 0)).Success); Assert.False((await svc.Find(7, 0, All(), "mary", null, 0)).Success); Assert.False((await svc.Find(7, 1, All(), "mary", "users", 0)).Success);

                // far too many: cut, and told
                await Run(server + db, "INSERT INTO fin.Voucher SELECT TOP (1500) 1000 + ROW_NUMBER() OVER (ORDER BY (SELECT 1)), 7, 1, 1, CONCAT(N'LT/', ROW_NUMBER() OVER (ORDER BY (SELECT 1))), '2026-05-05', NULL, 1, 1, 21, NULL FROM sys.all_columns");
                d = await Find("lt/"); Assert.Equal((5, "LT/1500"), (d.Vouchers.Count, d.Vouchers[0].VoucherNo)); Assert.True(d.Vouchers[0].Total > 1000);
            }
            finally { await Run(server + "master", $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
