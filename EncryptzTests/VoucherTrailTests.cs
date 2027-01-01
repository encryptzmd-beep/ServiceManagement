using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.Data.SqlClient;
using Xunit;
using R = EncryptzBL.Common.Finance.VoucherTrailRules;

namespace EncryptzTests
{
    /// <summary>The vouchers on the Audit Trail (page 7, F5.14; ProjectDB 136).</summary>
    public class VoucherTrailTests
    {
        private const string Script = "136_Finance_Voucher_Audit.sql";
        private static readonly DateTime Today = new(2026, 12, 31);

        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Project(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);

        private static VoucherTrailRowDto Row(string now, string? before = null, int type = 1, string action = "U", bool items = true, bool value = true, string? party = null, int later = 0) =>
            R.Row(new VoucherTrailDbRow { AuditId = 9, VoucherId = 4, Version = 2, Action = action, Snapshot = now, PrevSnapshot = before, VoucherTypeId = type, TypeName = "T", WithItems = items, PartyName = party, At = Today.AddHours(9), EnteredAt = Today.AddDays(-later).AddHours(20) }, value);
        private static string Text(VoucherTrailRowDto r) => string.Join(" | ", r.Changes.Select(c => $"{c.Field}{(c.Sub == null ? "" : $" ({c.Sub})")}: {c.Old.Replace("\n", ", ")} > {c.New.Replace("\n", ", ")}"));

        // ── the filters ──

        [Fact]
        public void The_list_starts_with_the_last_30_days_changed_and_cancelled()
        {
            var q = new VoucherTrailQueryDto { Type = 0, Branch = -1, UserId = 0, BeforeId = 0, Search = " " };
            Assert.Null(R.Prepare(q, Today));
            Assert.Equal((new DateTime(2026, 12, 2), Today, "M", 100), (q.From!.Value, q.To!.Value, q.Kind, q.Take!.Value));
            Assert.Null(q.Type); Assert.Null(q.Branch); Assert.Null(q.UserId); Assert.Null(q.BeforeId); Assert.Null(q.Search);
            Assert.Equal("The From date is after the To date.", R.Prepare(new() { From = Today, To = Today.AddDays(-1) }, Today));
            Assert.Equal("Choose one of the actions.", R.Prepare(new() { Kind = "D" }, Today));
            Assert.Equal("Choose one of the actions.", R.Prepare(new() { Kind = "MC" }, Today));
            var big = new VoucherTrailQueryDto { Take = 9999, Kind = "x", Search = new string('a', 150) };
            Assert.Null(R.Prepare(big, Today)); Assert.Equal((500, "X", 100), (big.Take!.Value, big.Kind, big.Search!.Length));
        }

        // ── what changed ──

        private const string Invoice = """{"voucherNo":"INV\/0004","voucherDate":"2026-12-24","customer":"Mary Thomas Clinic","dueDate":"2027-01-23","salesLedger":"Sales","placeOfSupply":"32","amount":3115.00,"items":[{"lineNum":1,"item":"Compressor relay","qty":10.0000,"unit":"NOS","rate":264.0000,"discountPct":0.00,"gstRate":18.00,"amount":3115.20}],"lines":[{"lineNum":1,"ledger":"Mary Thomas Clinic","drCr":"D","amount":3115.00},{"lineNum":2,"ledger":"Sales","drCr":"C","amount":2640.00},{"lineNum":3,"ledger":"CGST","drCr":"C","amount":237.60},{"lineNum":4,"ledger":"SGST","drCr":"C","amount":237.60},{"lineNum":5,"ledger":"Round Off","drCr":"D","amount":0.20}]}""";

        [Fact]
        public void An_invoice_shows_the_amount_the_item_the_round_off_and_the_date_but_not_the_postings_that_follow()
        {
            var now = Invoice.Replace("\"amount\":3115.00,\"items\"", "\"amount\":2549.00,\"items\"").Replace("2027-01-23", "2027-01-30").Replace("\"qty\":10.0000", "\"qty\":8.0000").Replace("264.0000", "270.0000").Replace("3115.20", "2548.80")
                .Replace("2640.00", "2160.00").Replace("237.60", "194.40").Replace("\"drCr\":\"D\",\"amount\":0.20", "\"drCr\":\"C\",\"amount\":0.20");
            var r = Row(now, Invoice, later: 7);
            Assert.Equal("Amount: 3,115.00 > 2,549.00 | Due date: 23-01-2027 > 30-01-2027 | Item 1 (Compressor relay): 10 NOS × 264.00, GST 18%, 3,115.20 > 8 NOS × 270.00, GST 18%, 2,548.80 | Round Off: 0.20 Dr > 0.20 Cr", Text(r));
            Assert.Equal(("U", "Changed", "Amount, Due date + 2 more", 7), (r.Action, r.ActionText, r.Summary, r.DaysLater));
            Assert.Equal((3115m, 2549m, "Mary Thomas Clinic"), (r.OldAmount, r.Amount, r.Party));
        }

        [Fact]
        public void Only_the_sales_ledger_changed_or_nothing_at_all()
        {
            Assert.Equal("Sales ledger: Sales > Sales of Spares", Text(Row(Invoice.Replace("\"Sales\"", "\"Sales of Spares\""), Invoice)));
            var same = Row(Invoice, Invoice);
            Assert.Empty(same.Changes); Assert.Equal("Saved again, nothing changed", same.Summary); Assert.Null(same.OldAmount);
            Assert.Equal("CGST: 237.60 Cr > 237.61 Cr", Text(Row(Invoice.Replace("\"CGST\",\"drCr\":\"C\",\"amount\":237.60", "\"CGST\",\"drCr\":\"C\",\"amount\":237.61"), Invoice)));   // nothing else says it
        }

        [Fact]
        public void An_item_taken_out_does_not_make_the_ones_below_it_look_changed()
        {
            string V(params string[] items) => "{\"voucherNo\":\"GRN/1\",\"items\":[" + string.Join(",", items.Select((i, n) => $"{{\"lineNum\":{n + 1},\"item\":\"{i.Split(':')[0]}\",\"qty\":{i.Split(':')[1]},\"unit\":\"NOS\"}}")) + "]}";
            Assert.Equal("Item 1 (Relay): 2 NOS > —", Text(Row(V("Fan:1", "Motor:4"), V("Relay:2", "Fan:1", "Motor:4"), 12)));
            Assert.Equal("Item 2 (Relay → Motor): 2 NOS > 4 NOS", Text(Row(V("Fan:1", "Motor:4"), V("Fan:1", "Relay:2"), 12)));
            Assert.Equal("Item 3 (Motor): — > 4 NOS", Text(Row(V("Fan:1", "Fan:1", "Motor:4"), V("Fan:1", "Fan:1"), 12)));
            Assert.Equal("Item 2 (Fan): 1 NOS > 3 NOS", Text(Row(V("Fan:1", "Fan:3"), V("Fan:1", "Fan:1"), 12)));          // twice the same item
            Assert.Empty(Row(V("Motor:4", "Fan:1"), V("Fan:1", "Motor:4"), 12).Changes);                                    // only the order
        }

        [Fact]
        public void A_receipt_names_its_lines_as_its_page_does()
        {
            const string a = """{"voucherNo":"RV\/0005","voucherDate":"2026-12-24","narration":"On account","amount":500.00,"lines":[{"lineNum":1,"ledgerId":28,"ledger":"Federal Bank","drCr":"D","amount":500.00,"instrument":"UPI","instrumentNo":"4365","instrumentDate":"2026-12-24"},{"lineNum":2,"ledger":"Mary Thomas Clinic","drCr":"C","amount":500.00,"allocations":[{"type":"Against","refNo":"INV\/1","amount":500.00}]}]}""";
            var r = Row(a.Replace("Federal Bank", "Main Cash").Replace("On account", "Paid by hand"), a, 3, items: false);
            Assert.Equal("Received in: Federal Bank, 500.00 Dr, UPI 4365 24-12-2026 > Main Cash, 500.00 Dr, UPI 4365 24-12-2026 | Narration: On account > Paid by hand", Text(r));
            Assert.Equal("Mary Thomas Clinic", r.Party);
            var entered = Row(a, null, 3, "C", false);
            Assert.Equal(("C", "Entered", "On account"), (entered.Action, entered.ActionText, entered.Summary));
            Assert.Contains("Line 1:  > Mary Thomas Clinic, 500.00 Cr, Against INV/1 500.00", Text(entered)); Assert.DoesNotContain("—", Text(entered));
        }

        [Fact]
        public void A_cancelled_voucher_shows_the_amount_it_had_and_why()
        {
            var r = Row("""{"reason":"Paid twice"}""", """{"voucherNo":"PV\/5","amount":4200.00,"lines":[{"lineNum":1,"ledger":"Bank","drCr":"C","amount":4200},{"lineNum":2,"ledger":"Anand Hardware Stores","drCr":"D","amount":4000},{"lineNum":3,"ledger":"Freight","drCr":"D","amount":200}]}""", 4, "X", false, later: 9);
            Assert.Equal("Amount: 4,200.00 > 0.00 | Reason:  > Paid twice", Text(r));
            Assert.Equal(("X", "Cancelled", "Paid twice", "Anand Hardware Stores + 1 more", 4200m, 0m, 9), (r.Action, r.ActionText, r.Summary, r.Party, r.OldAmount, r.Amount, r.DaysLater));
            var stock = Row("""{"reason":"Wrong godown"}""", """{"voucherNo":"GT\/3","items":[]}""", 20, "X", false);
            Assert.Equal("Reason:  > Wrong godown", Text(stock)); Assert.Null(stock.Amount); Assert.Null(stock.OldAmount);
        }

        [Fact]
        public void An_approval_keeps_the_amount_of_the_order()
        {
            const string po = """{"voucherNo":"PO\/5","supplier":"Joseph Engineering Works","amount":38700.00,"status":"Waiting for approval","items":[]}""";
            var ok = Row("""{"event":"Approved"}""", po, 10);
            Assert.Equal(("E", "Approved", "Approved", 38700m, "Joseph Engineering Works"), (ok.Action, ok.ActionText, ok.Summary, ok.Amount, ok.Party));
            Assert.Equal("Status: Waiting for approval > Approved", Text(ok)); Assert.Null(ok.OldAmount);
            var back = Row("""{"event":"Sent back","reason":"Get a second quote"}""", po, 10);
            Assert.Equal(("Sent back", "Get a second quote"), (back.ActionText, back.Summary));
        }

        [Theory]
        [InlineData(13, """{"voucherNo":"SJ\/1","items":[{"side":1,"item":"Relay","qty":9,"unit":"NOS"},{"side":2,"item":"Fan","qty":4,"unit":"NOS","rate":100}],"extras":[{"name":"Fitting labour","amount":1000}]}""", "Used 1 (Relay):  > 9 NOS", "Made 2 (Fan):  > 4 NOS × 100.00", "Fitting labour:  > 1,000.00")]
        [InlineData(14, """{"voucherNo":"PS\/1","godown":"Back store","countedBy":"Ramesh K","items":[{"lineNum":1,"item":"Relay","book":5,"counted":4,"difference":-1,"reason":"Damaged"}]}""", "Counted by:  > Ramesh K", "Item 1 (Relay):  > Book 5, counted 4, Damaged", "Godown:  > Back store")]
        [InlineData(15, """{"voucherNo":"BT\/1","fromGodown":"Main","toBranch":"Aluva","ewayBill":"12","items":[{"lineNum":1,"item":"Relay","qty":2,"unit":"NOS","serials":"A1, A2"}]}""", "To branch:  > Aluva", "E-way bill:  > 12", "Item 1 (Relay):  > 2 NOS, Serial A1, A2")]
        [InlineData(16, """{"voucherNo":"BI\/1","transfer":"BT\/1","items":[{"lineNum":1,"item":"Relay","outcome":"Not sent","qty":1,"unit":"NOS"}]}""", "Transfer:  > BT/1", "Item 1 (Relay):  > 1 NOS, Not sent", "Number:  > BI/1")]
        [InlineData(17, """{"voucherNo":"JO\/1","worker":"Suresh Works","makeItem":"Panel","makeQty":3.0000,"returnBy":"2027-01-10","items":[{"item":"Sheet","qty":2,"unit":"NOS","rate":50}]}""", "Job worker:  > Suresh Works", "Quantity to make:  > 3", "Return by:  > 10-01-2027")]
        [InlineData(18, """{"voucherNo":"JI\/1","challan":"JO\/1","items":[{"side":2,"item":"Panel","qty":3,"unit":"NOS","rate":20},{"side":4,"item":"Sheet","qty":1,"unit":"NOS"}]}""", "Made 1 (Panel):  > 3 NOS × 20.00", "Back unused 2 (Sheet):  > 1 NOS", "Challan:  > JO/1")]
        [InlineData(21, """{"voucherNo":"PM\/1","project":"Mary Thomas Clinic AC","godown":"Main","items":[{"item":"Relay","batch":"B1","qty":2,"unit":"NOS"}]}""", "Project:  > Mary Thomas Clinic AC", "Item 1 (Relay):  > 2 NOS, Batch B1", "Godown:  > Main")]
        [InlineData(2, """{"voucherNo":"PI\/1","supplier":"Joseph","billDate":"2026-12-22","reverseCharge":false,"placeOfSupply":"32","amount":120300.5,"items":[{"item":"AC","from":"GRN\/3","qty":6,"free":1,"unit":"NOS","rate":32000,"discountPct":5,"gstRate":18}],"charges":[{"ledger":"Courier","amount":1500,"addToCost":true}]}""", "Reverse charge:  > No", "Item 1 (AC):  > 6 NOS × 32,000.00, 1 free, Discount 5%, GST 18%, From GRN/3", "Courier:  > 1,500.00, added to the cost")]
        [InlineData(1, """{"voucherNo":"SI\/1","amount":100536,"placeOfSupply":"32","received":"{\"receipt\":\"RV\/5\",\"amount\":50000.00,\"ledger\":\"Federal Bank\"}"}""", "Received with it:  > RV/5, 50,000.00, Federal Bank", "Place of supply:  > Kerala", "Amount:  > 1,00,536.00")]
        public void Every_voucher_type_reads_in_plain_words(int type, string json, params string[] expected)
        {
            var text = Text(Row(json, null, type, "C"));
            foreach (var e in expected) Assert.Contains(e, text);
            Assert.DoesNotContain("{", text);
        }

        [Fact]
        public void What_stock_costs_is_left_out_without_the_right()
        {
            const string sj = """{"voucherNo":"SJ\/1","items":[{"side":2,"item":"Fan","qty":4,"unit":"NOS","rate":100}],"extras":[{"name":"Fitting labour","amount":1000}]}""";
            foreach (var type in new[] { 13, 17, 18 })
            {
                var hidden = Text(Row(sj.Replace("\"rate\":100", "\"rate\":250").Replace("1000", "3000"), sj, type, value: false));
                Assert.Equal("", hidden);
                Assert.Contains("250.00", Text(Row(sj.Replace("\"rate\":100", "\"rate\":250"), sj, type)));
            }
            Assert.Contains("264.00", Text(Row(Invoice, null, 1, "C", value: false)));   // a selling price is no cost
        }

        [Fact]
        public void A_version_that_cannot_be_read_does_not_stop_the_list()
        {
            var r = Row("not json", "[1]", 5);
            Assert.Empty(r.Changes); Assert.Null(r.Amount);
            Assert.Equal("Reason:  > —", Text(Row("{}", null, 5, "X")));
            var page = R.Page(Enumerable.Range(1, 4).Select(i => new VoucherTrailDbRow { AuditId = 10 - i, Snapshot = "{}" }).ToList(), 3, true);
            Assert.True(page.HasMore); Assert.Equal(new long[] { 9, 8, 7 }, page.Rows.Select(x => x.AuditId));
        }

        [Fact]
        public void Types_are_named_as_their_pages()
        {
            Assert.Equal(new[] { "Sales Return", "Credit Note", "Purchase Return", "Goods Received", "Journal" }, new[] { R.TypeText(7, "Credit Note", true), R.TypeText(7, "Credit Note", false), R.TypeText(8, "Debit Note", true), R.TypeText(12, "Receipt Note", true), R.TypeText(5, "Journal", false) });
            Assert.Equal("Credit Note / Sales Return", R.TypeChoice(7, "Credit Note"));
        }

        // ── API and script ──

        [Fact]
        public void The_script_only_adds_and_every_read_needs_the_right_and_the_branches()
        {
            var sql = Project(Script);
            Assert.DoesNotMatch(new Regex(@"(?i)\bDROP\b|\bTRUNCATE\b|\bDELETE\b|\bUPDATE\b|\bALTER\s+TABLE\b|INSERT INTO (?!#)|^\s*USE\s", RegexOptions.Multiline), Regex.Replace(sql, @"/\*.*?\*/", "", RegexOptions.Singleline));
            Assert.Equal(3, Regex.Matches(sql, @"dbo\.UserLocationAccess a WHERE a\.MainUserId = @MainUserId AND a\.LocationId = l\.LocationId").Count);
            Assert.Contains(Script, Source("EncryptzAPI", "EncryptzAPI.csproj"));
            foreach (var name in new[] { "Vouchers", "VoucherSummary", "VoucherFilters", "Versions" })
            {
                var right = typeof(FinanceAuditTrailController).GetMethod(name)!.GetCustomAttribute<MenuRightAttribute>()!;
                Assert.Equal((FinanceAuditTrailController.Menu, MenuRightKind.View), (right.MenuPath, right.Right));
            }
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        private static async Task Exec(string connection, string sql)
        {
            await using var c = new SqlConnection(connection);
            await c.OpenAsync();
            foreach (var batch in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline).Where(b => b.Trim().Length > 0))
            {
                await using var cmd = new SqlCommand(batch, c) { CommandTimeout = 120 };
                await cmd.ExecuteNonQueryAsync();
            }
        }

        [Fact]
        public async Task On_a_real_database_the_trail_filters_pages_counts_and_keeps_to_the_branches()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZVT_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                var svc = new FinanceAuditTrailService(new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs }));
                Gstr1Caller all = new(7, 1, 50, false), one = new(7, 3, 51, false), owner = new(7, 1, 99, true), stranger = new(8, 2, 50, true);
                Assert.Equal(FinanceService.NotSetUp, (await svc.Vouchers(all, new(), true)).Message);

                // only the tables the script reads
                await Exec(cs, @"CREATE SCHEMA fin;
GO
CREATE TABLE dbo.Locations (LocationId INT PRIMARY KEY, CompanyId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), CompanyId INT NOT NULL);
CREATE TABLE dbo.UserLocationAccess (MainUserId INT, LocationId INT);
CREATE TABLE fin.VoucherType (VoucherTypeId SMALLINT PRIMARY KEY, Name NVARCHAR(50));
CREATE TABLE fin.Ledger (LedgerId INT PRIMARY KEY, Name NVARCHAR(150));
CREATE TABLE fin.Project (FinProjectId INT PRIMARY KEY, Name NVARCHAR(150));
CREATE TABLE fin.Voucher (VoucherId INT PRIMARY KEY, CompanyId INT, LocationId INT, VoucherTypeId SMALLINT, VoucherNo NVARCHAR(30), VoucherDate DATE, CreatedAt DATETIME2(0), PartyLedgerId INT NULL, FinProjectId INT NULL);
CREATE TABLE fin.VoucherItem (VoucherId INT);
CREATE TABLE fin.BranchTransferReceipt (VoucherId INT PRIMARY KEY, TransferId INT);
CREATE TABLE fin.VoucherAudit (AuditId BIGINT IDENTITY PRIMARY KEY, CompanyId INT, VoucherId INT, Version INT, Action CHAR(1), Snapshot NVARCHAR(MAX), ChangedBy INT, ChangedAt DATETIME2(0), Ip VARCHAR(45));
INSERT INTO dbo.Locations VALUES (1, 7, N'Koratty'), (2, 8, N'Other tenant'), (3, 7, N'Aluva');
INSERT INTO dbo.UserLocationAccess VALUES (50, 1), (50, 3), (51, 3), (50, 2);
INSERT INTO dbo.Users VALUES (1, N'Nisha Varghese', 7), (2, N'Leo Joseph', 7), (3, N'Never saved', 7);
INSERT INTO fin.VoucherType VALUES (1, N'Sales Invoice'), (4, N'Payment'), (5, N'Journal'), (10, N'Purchase Order'), (21, N'Project Material Issue');
INSERT INTO fin.Ledger VALUES (11, N'Mary Thomas Clinic'), (12, N'100% Cotton_Mills');
INSERT INTO fin.Project VALUES (5, N'Clinic AC work');
INSERT INTO fin.Voucher VALUES (1, 7, 1, 1, N'INV/0001', '2026-12-01', '2026-12-01 23:50', 11, NULL), (2, 7, 3, 4, N'PV/0001', '2026-12-02', '2026-12-02 10:00', NULL, NULL), (3, 7, 1, 10, N'PO/0001', '2026-12-03', '2026-12-03 10:00', 12, NULL),
 (4, 7, 1, 21, N'PM/0001', '2026-12-04', '2026-12-04 10:00', NULL, 5), (5, 8, 2, 5, N'JV/0001', '2026-12-04', '2026-12-04 10:00', NULL, NULL);
INSERT INTO fin.VoucherItem VALUES (1);
INSERT INTO fin.VoucherAudit VALUES
 (7, 1, 1, 'C', N'{""voucherNo"":""INV\/0001"",""amount"":100.00,""lines"":[{""ledger"":""Mary Thomas Clinic""}]}', 1, '2026-12-01 23:50', NULL),
 (7, 2, 1, 'C', N'{""voucherNo"":""PV\/0001"",""amount"":50.00,""lines"":[{""lineNum"":1,""ledger"":""Main Cash""},{""lineNum"":2,""ledger"":""Anand Stores""}]}', 2, '2026-12-02 10:00', '10.0.0.5'),
 (7, 1, 2, 'U', N'{""voucherNo"":""INV\/0001"",""amount"":120.00}', 2, '2026-12-02 00:10', NULL),
 (7, 1, 3, 'U', N'{""voucherNo"":""INV\/0001"",""amount"":120.00,""narration"":""x""}', 2, '2026-12-02 11:00', NULL),
 (7, 3, 1, 'C', N'{""voucherNo"":""PO\/0001"",""amount"":900.00,""status"":""Waiting for approval""}', 1, '2026-12-03 10:00', NULL),
 (7, 3, 2, 'U', N'{""event"":""Approved""}', 2, '2026-12-04 10:00', NULL),
 (7, 3, 3, 'U', N'{""voucherNo"":""PO\/0001"",""amount"":950.00}', 1, '2026-12-04 12:00', NULL),
 (7, 2, 2, 'X', N'{""reason"":""Paid twice""}', 2, '2026-12-02 12:00', NULL),
 (7, 4, 1, 'C', N'{""voucherNo"":""PM\/0001""}', 1, '2026-12-05 23:59', NULL),
 (8, 5, 1, 'C', N'{""voucherNo"":""JV\/0001"",""amount"":1}', 3, '2026-12-04 10:00', NULL),
 (8, 5, 2, 'X', N'{""reason"":""Other tenant""}', 3, '2026-12-04 10:00', NULL);");
                await Exec(cs, Project(Script)); await Exec(cs, Project(Script));

                VoucherTrailQueryDto Q(string kind = "A", Action<VoucherTrailQueryDto>? with = null) { var q = new VoucherTrailQueryDto { From = new(2026, 12, 1), To = new(2026, 12, 5), Kind = kind }; with?.Invoke(q); return q; }
                async Task<string> Ids(Gstr1Caller who, VoucherTrailQueryDto q) { var r = await svc.Vouchers(who, q, true); Assert.True(r.Success, r.Message); return string.Join(" ", r.Data!.Rows.Select(x => x.AuditId)); }

                Assert.Equal("9 8 7 6 5 4 3 2 1", await Ids(all, Q()));                     // newest first; the last day is included
                Assert.Equal("9 8 7 6 5 4 3 2 1", await Ids(owner, Q()));
                Assert.Equal("8 2", await Ids(one, Q()));                                   // only Aluva
                Assert.Equal("", await Ids(one, Q(with: q => q.Branch = 1)));               // asking for another branch gives nothing
                Assert.Equal("11 10", await Ids(stranger, Q()));
                Assert.Equal("8 7 6 4 3", await Ids(all, Q("M")));
                Assert.Equal("7 4 3", await Ids(all, Q("U"))); Assert.Equal("6", await Ids(all, Q("E"))); Assert.Equal("8", await Ids(all, Q("X"))); Assert.Equal("9 5 2 1", await Ids(all, Q("C")));
                Assert.Equal("4 3 1", await Ids(all, Q(with: q => q.Type = 1))); Assert.Equal("8 2", await Ids(all, Q(with: q => q.Branch = 3))); Assert.Equal("8 6 4 3 2", await Ids(all, Q(with: q => q.UserId = 2)));
                Assert.Equal("7 6 5", await Ids(all, Q(with: q => q.Search = "po/0")));
                Assert.Equal("4 3 1", await Ids(all, Q(with: q => q.Search = "mary")));
                Assert.Equal("8 2", await Ids(all, Q(with: q => q.Search = "anand")));      // a ledger of a voucher without a party, also once it is cancelled
                Assert.Equal("9", await Ids(all, Q(with: q => q.Search = "clinic ac")));
                Assert.Equal("7 6 5", await Ids(all, Q(with: q => q.Search = "100%"))); Assert.Equal("", await Ids(all, Q(with: q => q.Search = "1%0")));
                Assert.Equal("4 3 1", await Ids(all, new() { From = new(2026, 12, 1), To = new(2026, 12, 2), Kind = "A", Type = 1 }));

                // paging without gaps or repeats
                var first = (await svc.Vouchers(all, Q(with: q => q.Take = 4), true)).Data!; Assert.True(first.HasMore);
                Assert.Equal("5 4 3 2 1", await Ids(all, Q(with: q => q.BeforeId = first.Rows[^1].AuditId)));
                Assert.Equal(new long[] { 9, 8, 7, 6 }, first.Rows.Select(x => x.AuditId));

                // the version before: never the approval
                var rows = (await svc.Vouchers(all, Q(), true)).Data!.Rows.ToDictionary(x => x.AuditId);
                Assert.Equal((900m, 950m), (rows[7].OldAmount, rows[7].Amount)); Assert.Equal(("E", 900m), (rows[6].Action, rows[6].Amount));
                Assert.Equal((100m, 120m, 1, "Nisha Varghese"), (rows[3].OldAmount, rows[3].Amount, rows[3].DaysLater, rows[1].UserName)); Assert.Null(rows[4].OldAmount);
                Assert.Equal((50m, 0m, "Anand Stores", "Aluva", "10.0.0.5"), (rows[8].OldAmount, rows[8].Amount, rows[8].Party, rows[8].BranchName, rows[2].Ip));
                Assert.Equal(("Clinic AC work", true, false), (rows[9].Party, rows[1].WithItems, rows[2].WithItems));

                // the counts on top: an approval is no change; the action filter does not touch them
                var s = (await svc.VoucherSummary(all, Q("X"))).Data!;
                Assert.Equal((3, 2, 2, 2, 1, 3), (s.Changed, s.ChangedVouchers, s.AmountChanged, s.AmountVouchers, s.Cancelled, s.LaterDay));
                s = (await svc.VoucherSummary(one, Q())).Data!; Assert.Equal((0, 1, 0), (s.Changed, s.Cancelled, s.LaterDay));
                s = (await svc.VoucherSummary(all, Q(with: q => q.Search = "mary"))).Data!; Assert.Equal((2, 1, 0), (s.Changed, s.AmountChanged, s.Cancelled));

                // all versions of one voucher, only in a branch the person may open
                Assert.Equal(new long[] { 7, 6, 5 }, (await svc.Versions(all, 3, true)).Data!.Rows.Select(x => x.AuditId));
                Assert.Contains("branch you may open", (await svc.Versions(one, 3, true)).Message);
                Assert.False((await svc.Versions(all, 5, true)).Success);

                var f = (await svc.VoucherFilters(one)).Data!;
                Assert.Equal((3, "Aluva", "Payment", "Leo Joseph"), (f.LocationId, string.Join(",", f.Branches.Select(x => x.Name)), string.Join(",", f.Types.Select(x => x.Name)), string.Join(",", f.Users.Select(x => x.Name))));
                Assert.Equal(new[] { "Leo Joseph", "Nisha Varghese" }, (await svc.VoucherFilters(all)).Data!.Users.Select(x => x.Name));

                // 20,000 more changes: the first page stays quick
                await Exec(cs, @"INSERT INTO fin.Voucher SELECT TOP (10000) 100 + ROW_NUMBER() OVER (ORDER BY (SELECT 1)), 7, 1, 1, N'X/' + CAST(ROW_NUMBER() OVER (ORDER BY (SELECT 1)) AS NVARCHAR(9)), '2026-12-04', '2026-12-04', 11, NULL FROM sys.all_columns a CROSS JOIN sys.all_columns b;
INSERT INTO fin.VoucherAudit SELECT 7, VoucherId, n, CASE n WHEN 1 THEN 'C' ELSE 'U' END, N'{""voucherNo"":""X"",""amount"":' + CAST(n * 10 AS NVARCHAR(9)) + N',""narration"":""' + REPLICATE(N'text ', 160) + N'""}', 1, '2026-12-04 12:00', NULL FROM fin.Voucher CROSS JOIN (VALUES (1), (2)) v (n) WHERE VoucherId > 100;
CREATE INDEX IX_t ON fin.VoucherAudit (VoucherId, Version);");
                var best = long.MaxValue;
                for (var i = 0; i < 5; i++) { var w = System.Diagnostics.Stopwatch.StartNew(); Assert.Equal(100, (await svc.Vouchers(all, Q("M"), true)).Data!.Rows.Count); best = Math.Min(best, w.ElapsedMilliseconds); }
                Assert.True(best < 600, $"the first page took {best} ms");
                Assert.Equal(10003, (await svc.VoucherSummary(all, Q())).Data!.Changed);
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}]"); }
        }
    }
}
