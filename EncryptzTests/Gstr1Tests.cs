using System.Reflection;
using System.Text.Json;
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

namespace EncryptzTests
{
    /// <summary>Finance › GST &amp; TDS › GSTR-1 (page 51; ProjectDB 119, MainDB 138).</summary>
    public class Gstr1Tests
    {
        private const string Script = "119_Finance_Gstr1.sql";
        private static string G(string first14) => first14 + FinanceRules.GstinCheckChar(first14);
        private static readonly string Own = G("32AABCZ1234F1Z"), Kerala = G("32AAKCJ4821M1Z"), Tamil = G("33AAACJ4521K1Z");

        private static Gstr1DocRow Doc(int id, int kind = 1, string? gstin = null, int? reg = null, int? supply = null, string pos = "32", decimal amount = 1180, decimal? original = null, string? no = null)
            => new() { VoucherId = id, VoucherTypeId = kind == 2 ? 7 : 1, Kind = kind, VoucherNo = no ?? $"SI/{id}", VoucherDate = new(2026, 12, 5), Gstin = gstin, RegType = reg, SupplyType = supply, PlaceOfSupply = pos, Amount = amount, OriginalAmount = original, GstDocKind = 1, LocationId = 1, BranchName = "Koratty" };
        private static Gstr1LineRow Line(int id, decimal taxable = 1000, decimal rate = 18, bool inter = false, int taxability = 1, string? hsn = "84151010", decimal qty = 1)
        {
            var tax = taxability == 1 ? taxable * rate / 100 : 0;
            return new() { VoucherId = id, HsnCode = hsn, ItemName = "Split AC", ItemKind = 1, Taxability = taxability, GstRate = taxability == 1 ? rate : 0, Uqc = "NOS", Qty = qty, Taxable = taxable, Igst = inter ? tax : 0, Cgst = inter ? 0 : tax / 2, Sgst = inter ? 0 : tax / 2 };
        }

        [Fact]
        public void Each_document_goes_to_its_table()
        {
            string S(Gstr1DocRow d, int taxability = 1) => Gstr1Rules.SectionOf(d, Line(d.VoucherId, taxability: taxability), "32");
            Assert.Equal("b2b", S(Doc(1, gstin: Kerala)));
            Assert.Equal("b2b", S(Doc(1, gstin: Kerala, reg: 2)));                                   // a composition dealer is registered
            Assert.Equal(("sez", "sez", "de"), (S(Doc(1, gstin: Tamil, reg: 5)), S(Doc(1, gstin: Tamil, reg: 5, supply: 4)), S(Doc(1, gstin: Kerala, supply: 6))));
            Assert.Equal(("exp", "exp"), (S(Doc(1, reg: 7, pos: "96")), S(Doc(1, reg: 7, supply: 3, pos: "96"))));
            Assert.Equal(("b2cs", "b2cs", "b2cl"), (S(Doc(1, amount: 500000)), S(Doc(1, pos: "33", amount: 100000)), S(Doc(1, pos: "33", amount: 100000.01m))));
            Assert.Equal(("nil", "nil", "sez"), (S(Doc(1, gstin: Kerala), 2), S(Doc(1), 4), S(Doc(1, gstin: Tamil, reg: 5), 2)));
            // credit notes: by the invoice they are against
            Assert.Equal(("cdnr", "cdnur", "cdnur", "b2cs", "nil"), (S(Doc(2, 2, Kerala)), S(Doc(2, 2, reg: 7, pos: "96")), S(Doc(2, 2, pos: "33", amount: 500, original: 118000)), S(Doc(2, 2, pos: "33", amount: 500, original: 5000)), S(Doc(2, 2), 3)));
            var old = Doc(1, pos: "33", amount: 200000);
            old.VoucherDate = new(2024, 7, 31);
            Assert.Equal("b2cs", S(old));
        }

        [Fact]
        public void The_period_is_a_month_or_its_quarter()
        {
            Assert.Equal((new DateTime(2026, 12, 1), new DateTime(2026, 12, 31)), Gstr1Rules.Period(202612, false));
            Assert.Equal((new DateTime(2027, 1, 1), new DateTime(2027, 3, 31)), Gstr1Rules.Period(202702, true));
            Assert.Null(Gstr1Rules.Period(202613, false));
        }

        private static readonly Gstr1DocRow[] Docs =
        {
            Doc(1, gstin: Kerala), Doc(2, gstin: Tamil, pos: "33"), Doc(3, reg: 7, pos: "96", amount: 5000), Doc(4), Doc(5, pos: "33", amount: 118000),
            Doc(6, 2, Kerala, amount: 118, no: "CN/1"), Doc(7, 2, pos: "33", amount: 1180, original: 118000, no: "CN/2"), Doc(8, 2, amount: 236, no: "CN/3"),
        };
        private static readonly Gstr1LineRow[] Lines =
        {
            Line(1, 600), Line(1, 400, 5), Line(1, 50, taxability: 2, hsn: "0713"), Line(2, inter: true), Line(3, 5000, 0), Line(4), Line(5, 100000, inter: true),
            Line(6, 100), Line(7, 1000, inter: true), Line(8, 200, qty: 3),
        };

        [Fact]
        public void The_tables_add_up_and_a_credit_note_is_minus()
        {
            var rows = Gstr1Rules.Place(Docs, Lines, "32");
            var s = Gstr1Rules.Sections(rows).ToDictionary(x => x.Id);
            Assert.False(s.ContainsKey("sez"));
            Assert.Equal((2, 2000m, 180m), (s["b2b"].Documents, s["b2b"].Taxable, s["b2b"].Igst));
            Assert.Equal((2, 800m, 72m), (s["b2cs"].Documents, s["b2cs"].Taxable, s["b2cs"].Cgst));      // a small credit note comes off the total
            Assert.Equal((-100m, -9m), (s["cdnr"].Taxable, s["cdnr"].Cgst));
            Assert.Equal((-1000m, -180m), (s["cdnur"].Taxable, s["cdnur"].Igst));
            Assert.Equal(50m, s["nil"].Taxable);
            var t = Gstr1Rules.Total(rows);
            Assert.Equal((8, s.Values.Sum(x => x.Taxable), s.Values.Sum(x => x.Igst)), (t.Documents, t.Taxable, t.Igst));   // document 1 is in two tables, counted once
            var hsn = Gstr1Rules.Hsn(rows);
            Assert.Equal(t.Taxable, hsn.Sum(h => h.Taxable));
            Assert.Equal(new[] { ("0713", 0m), ("84151010", 5m), ("84151010", 18m) }, hsn.Where(h => h.Registered).Select(h => (h.HsnCode, h.Rate)));
            Assert.Equal(2, Gstr1Rules.Documents(rows, "b2b", "si/1").Count);   // one row for each rate
            Assert.Empty(Gstr1Rules.Documents(rows, "b2b", "nobody"));
        }

        [Fact]
        public void The_file_has_the_form_of_the_offline_tool()
        {
            Docs[2].PortCode = "INCOK1"; Docs[2].BillNo = "4471902"; Docs[2].BillDate = new(2026, 12, 18);
            var rows = Gstr1Rules.Place(Docs, Lines, "32");
            var json = Gstr1Rules.Json(Own, new(2026, 12, 31), rows, Gstr1Rules.Hsn(rows), new() { new() { DocNum = 1, FromNo = "SI/1", ToNo = "SI/5", Total = 6, Cancelled = 1 }, new() { DocNum = 5, FromNo = "CN/1", ToNo = "CN/3", Total = 3 } });
            var r = JsonDocument.Parse(json).RootElement;
            Assert.Equal((Own, "122026"), (r.GetProperty("gstin").GetString(), r.GetProperty("fp").GetString()));
            var inv = r.GetProperty("b2b").EnumerateArray().Single(c => c.GetProperty("ctin").GetString() == Kerala).GetProperty("inv")[0];
            Assert.Equal(("SI/1", "05-12-2026", 1180m, "32", "N", "R"), (inv.GetProperty("inum").GetString(), inv.GetProperty("idt").GetString(), inv.GetProperty("val").GetDecimal(), inv.GetProperty("pos").GetString(), inv.GetProperty("rchrg").GetString(), inv.GetProperty("inv_typ").GetString()));
            Assert.Equal(new[] { (501, 5m, 400m, 10m), (1801, 18m, 600m, 54m) }, inv.GetProperty("itms").EnumerateArray().Select(i => (i.GetProperty("num").GetInt32(), i.GetProperty("itm_det").GetProperty("rt").GetDecimal(), i.GetProperty("itm_det").GetProperty("txval").GetDecimal(), i.GetProperty("itm_det").GetProperty("camt").GetDecimal())));
            Assert.Equal(18000m, r.GetProperty("b2cl")[0].GetProperty("inv")[0].GetProperty("itms")[0].GetProperty("itm_det").GetProperty("iamt").GetDecimal());
            var small = Assert.Single(r.GetProperty("b2cs").EnumerateArray());
            Assert.Equal(("INTRA", "OE", 800m, 72m), (small.GetProperty("sply_ty").GetString(), small.GetProperty("typ").GetString(), small.GetProperty("txval").GetDecimal(), small.GetProperty("samt").GetDecimal()));
            var exp = r.GetProperty("exp")[0];
            Assert.Equal(("WOPAY", 4471902, "18-12-2026"), (exp.GetProperty("exp_typ").GetString(), exp.GetProperty("inv")[0].GetProperty("sbnum").GetInt32(), exp.GetProperty("inv")[0].GetProperty("sbdt").GetString()));
            var note = r.GetProperty("cdnr")[0].GetProperty("nt")[0];                                  // a note is not minus: it says C
            Assert.Equal(("C", 100m), (note.GetProperty("ntty").GetString(), note.GetProperty("itms")[0].GetProperty("itm_det").GetProperty("txval").GetDecimal()));
            Assert.Equal("B2CL", r.GetProperty("cdnur")[0].GetProperty("typ").GetString());
            Assert.Equal(("INTRAB2B", 50m, 0m), (r.GetProperty("nil").GetProperty("inv")[0].GetProperty("sply_ty").GetString(), r.GetProperty("nil").GetProperty("inv")[0].GetProperty("expt_amt").GetDecimal(), r.GetProperty("nil").GetProperty("inv")[0].GetProperty("nil_amt").GetDecimal()));
            Assert.All(r.GetProperty("hsn").GetProperty("hsn_b2c").EnumerateArray(), h => Assert.True(h.GetProperty("qty").GetDecimal() >= 0));
            Assert.Equal(("hsn_sc", 3), (r.GetProperty("hsn").GetProperty("hsn_b2b")[0].EnumerateObject().First().Name, r.GetProperty("hsn").GetProperty("hsn_b2b").GetArrayLength()));
            var issued = r.GetProperty("doc_issue").GetProperty("doc_det");
            Assert.Equal((1, 6, 1, 5), (issued[0].GetProperty("doc_num").GetInt32(), issued[0].GetProperty("docs")[0].GetProperty("totnum").GetInt32(), issued[0].GetProperty("docs")[0].GetProperty("cancel").GetInt32(), issued[0].GetProperty("docs")[0].GetProperty("net_issue").GetInt32()));
            foreach (var refused in new[] { "chksum", "\"flag\"", "\"cfs\"" }) Assert.DoesNotContain(refused, json);
            Assert.False(JsonDocument.Parse(Gstr1Rules.Json(Own, new(2026, 12, 31), new(), new(), new())).RootElement.TryGetProperty("b2b", out _));   // empty tables are left out
        }

        [Fact]
        public void What_the_portal_refuses_is_to_be_corrected()
        {
            List<Gstr1CheckDto> C(Gstr1DocRow d, Gstr1LineRow? l = null) { var rows = Gstr1Rules.Place(new[] { d }, new[] { l ?? Line(d.VoucherId) }, "32"); return Gstr1Rules.Checks(Own, new() { d }, rows, Gstr1Rules.Hsn(rows), 0); }
            Assert.Empty(C(Doc(1, gstin: Kerala)));
            foreach (var (d, text, fix) in new[]
            {
                (Doc(1, reg: 1), "without a GSTIN", "ledger"), (Doc(1, gstin: "32AAKCJ4821M1ZX"), "is wrong", "ledger"), (Doc(1, gstin: Own), "oneself", "ledger"),
                (Doc(1, no: "INV 2026/27/00000012"), "at most 16", "voucher"), (Doc(1, pos: ""), "place of supply is missing", "voucher"),
            }) { var c = C(d); Assert.True(c[0].MustCorrect); Assert.Contains(text, c[0].Text); Assert.Equal(fix, c[0].Fix); }
            foreach (var hsn in new[] { null, "84", "OWN1" }) { var c = C(Doc(1), Line(1, hsn: hsn)); Assert.True(c[0].MustCorrect); Assert.Equal("item", c[0].Fix); }
            foreach (var (d, text) in new[] { (Doc(1, gstin: Tamil, pos: "32"), "Place of supply is Kerala, but the GSTIN is of Tamil Nadu"), (Doc(1, reg: 7, pos: "96"), "without a shipping bill") })
            { var c = Assert.Single(C(d)); Assert.False(c.MustCorrect); Assert.Contains(text, c.Text); }
            Assert.Contains("4 digits (8415)", Assert.Single(C(Doc(1), Line(1, hsn: "8415"))).Text);
            Assert.Contains("minus quantity", Assert.Single(C(Doc(1, 2, original: 500))).Text);
            var bill = Doc(1); bill.GstDocKind = 2;
            Assert.Contains("1 bill of supply left out", Assert.Single(C(bill)).Text);
        }

        [Fact]
        public void A_shipping_bill_is_whole_or_taken_away()
        {
            var today = new DateTime(2026, 12, 30);
            string? P(string? port, string? no, DateTime? on) => Gstr1Rules.ShippingBillProblem(new() { PortCode = port, BillNo = no, BillDate = on }, today);
            Assert.Null(P(" incok1 ", "4471902", today));
            Assert.Null(P(null, " ", null));
            foreach (var bad in new[] { P("COK", "4471902", today), P("INCOK1", "12", today), P("INCOK1", "12A4", today), P("INCOK1", "4471902", null), P("INCOK1", "4471902", today.AddDays(1)) }) Assert.NotNull(bad);
        }

        [Fact]
        public void The_scripts_only_add_and_the_page_needs_its_right()
        {
            var sql = Regex.Replace(Project(Script), @"DROP TABLE #v;|ALTER TABLE fin\.VoucherItem ADD (HsnCode|Taxability) \w+(\(\d\))? NULL;", "");
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bUSE\s+\[|\bALTER\s+(COLUMN|TABLE)\b", RegexOptions.IgnoreCase), sql);
            Assert.Contains($"(N'{FinanceGstr1Controller.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "138_Finance_Gstr1_Menu.sql"));
            var rights = typeof(FinanceGstr1Controller).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly).ToDictionary(m => m.Name, m => m.GetCustomAttribute<MenuRightAttribute>()!);
            Assert.Equal(4, rights.Count);
            Assert.All(rights, r => Assert.Equal((FinanceGstr1Controller.Menu, r.Key == "ShippingBill" ? MenuRightKind.Edit : MenuRightKind.View), (r.Value.MenuPath, r.Value.Right)));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        /// <summary>The HSN list: only the names of the codes are asked for.</summary>
        public class HsnNames : DispatchProxy
        {
            protected override object? Invoke(MethodInfo? m, object?[]? a) => m!.Name == "RatesFor"
                ? Task.FromResult(((IEnumerable<string>)a![1]!).ToDictionary(c => c, c => new HsnListRowDto { Code = c, Description = "Name of " + c })) : throw new NotSupportedException(m.Name);
        }

        internal const string Tables = @"
CREATE SCHEMA fin;
GO
CREATE TABLE dbo.Locations (LocationId INT PRIMARY KEY, CompanyId INT, LocationName NVARCHAR(100), GSTIN CHAR(15), GstRegType TINYINT, IsActive BIT);
CREATE TABLE dbo.UserLocationAccess (MainUserId INT, LocationId INT);
CREATE TABLE fin.Unit (UnitId INT PRIMARY KEY, UqcCode CHAR(3), UqcFactor DECIMAL(18,6));
CREATE TABLE fin.Item (ItemId INT PRIMARY KEY, CompanyId INT, Kind TINYINT, Name NVARCHAR(200), BaseUnitId INT, ReportUnitId INT, HsnCode VARCHAR(8), Taxability TINYINT);
CREATE TABLE fin.ItemUnit (ItemUnitId INT IDENTITY PRIMARY KEY, ItemId INT, UnitId INT, Factor DECIMAL(18,6));
CREATE TABLE fin.Ledger (LedgerId INT PRIMARY KEY, CompanyId INT, Name NVARCHAR(150), GSTIN CHAR(15), GstRegType TINYINT, GstSupplyType TINYINT);
CREATE TABLE fin.VoucherSeries (SeriesId INT PRIMARY KEY, Name NVARCHAR(60));
CREATE TABLE fin.Voucher (VoucherId INT PRIMARY KEY, CompanyId INT, LocationId INT, VoucherTypeId SMALLINT, SeriesId INT, PeriodKey VARCHAR(7) DEFAULT 'ALL', SeqNo INT, VoucherNo NVARCHAR(30), VoucherDate DATE, Status TINYINT DEFAULT 1, PartyLedgerId INT, Amount DECIMAL(18,2), PlaceOfSupply CHAR(2), IsReverseCharge BIT, GstDocKind TINYINT);
CREATE TABLE fin.VoucherItem (VoucherItemId INT PRIMARY KEY, VoucherId INT, ItemId INT, Qty DECIMAL(18,4), Factor DECIMAL(18,6), Taxable DECIMAL(18,2), GstRate DECIMAL(5,2), Cgst DECIMAL(18,2), Sgst DECIMAL(18,2), Igst DECIMAL(18,2), Cess DECIMAL(18,2), SourceItemId INT);
CREATE TABLE fin.VoucherGst (VoucherGstId INT IDENTITY PRIMARY KEY, VoucherId INT, CompanyId INT, LocationId INT, HsnCode VARCHAR(8), GstRate DECIMAL(5,3), CessPercent DECIMAL(7,3), IsReverseCharge BIT, Qty DECIMAL(18,4), Taxable DECIMAL(18,2), Cgst DECIMAL(18,2), Sgst DECIMAL(18,2), Igst DECIMAL(18,2), Cess DECIMAL(18,2));
CREATE TABLE fin.BranchTransfer (VoucherId INT PRIMARY KEY, ToLocationId INT, Document TINYINT, FromGstin VARCHAR(15), ToGstin VARCHAR(15));
CREATE TABLE fin.BranchTransferLine (BranchTransferLineId INT PRIMARY KEY, VoucherId INT, ItemId INT, Qty DECIMAL(18,4), Value DECIMAL(18,2), HsnCode VARCHAR(8), GstRate DECIMAL(5,3), Cgst DECIMAL(18,2), Sgst DECIMAL(18,2), Igst DECIMAL(18,2), Cess DECIMAL(18,2));
CREATE TABLE fin.BranchTransferReceipt (VoucherId INT PRIMARY KEY, TransferId INT, Kind TINYINT);
CREATE TABLE fin.BranchTransferReceiptLine (VoucherId INT, BranchTransferLineId INT, Outcome TINYINT, Qty DECIMAL(18,4), Value DECIMAL(18,2), Cgst DECIMAL(18,2), Sgst DECIMAL(18,2), Igst DECIMAL(18,2), Cess DECIMAL(18,2));
GO
CREATE PROCEDURE fin.sp_VoucherGst_Write AS RETURN;
GO
CREATE PROCEDURE fin.sp_ProjectStatement AS RETURN;";

        [Fact]
        public async Task On_a_real_database_the_branches_of_a_GSTIN_come_together()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZG1_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                var second = G("33AABCZ1234F1Z");
                await Exec(cs, Tables);
                // an invoice from before the script: nothing kept with it
                await Exec(cs, $@"
INSERT INTO dbo.Locations VALUES (1, 7, N'Koratty', '{Own}', 1, 1), (2, 7, N'Aluva', '{Own}', 1, 1), (3, 7, N'Coimbatore', '{second}', 1, 1), (4, 7, N'Kiosk', '{G("32AABCZ1234F2Z")}', 2, 1), (9, 8, N'Other tenant', '{Kerala}', 1, 1);
INSERT INTO dbo.UserLocationAccess VALUES (50, 1), (50, 2), (51, 1);
INSERT INTO fin.Unit VALUES (1, 'NOS', 1), (2, 'BOX', 1), (3, 'KGS', 50);
INSERT INTO fin.Item VALUES (5, 7, 1, N'Relay', 1, NULL, '85364900', 1), (6, 7, 1, N'Cement', 1, 3, '25232930', 1), (7, 7, 2, N'Repair', 1, NULL, '998719', 1), (8, 7, 1, N'Pulses', 1, NULL, '071310', 2);
INSERT INTO fin.ItemUnit (ItemId, UnitId, Factor) VALUES (6, 3, 2);
INSERT INTO fin.Ledger VALUES (40, 7, N'Joseph Textiles', '{Kerala}', 1, NULL), (41, 7, N'Mary Thomas', NULL, 3, NULL), (42, 7, N'Al Noor Trading', NULL, 7, 2), (60, 7, N'Coimbatore branch', NULL, NULL, NULL);
INSERT INTO fin.VoucherSeries VALUES (11, N'Main'), (21, N'Counter');
INSERT INTO fin.Voucher (VoucherId, CompanyId, LocationId, VoucherTypeId, SeriesId, SeqNo, VoucherNo, VoucherDate, Status, PartyLedgerId, Amount, PlaceOfSupply, GstDocKind) VALUES
 (1, 7, 1, 1, 11, 1, N'SI/1', '2026-12-02', 1, 40, 1180, '32', 1), (2, 7, 2, 1, 21, 1, N'AL/1', '2026-12-03', 1, 41, 1230, '32', 1), (3, 7, 1, 1, 11, 2, N'SI/2', '2026-12-04', 3, 41, 99, '32', 1),
 (4, 7, 1, 1, 11, 3, N'SI/3', '2026-12-05', 1, 42, 5000, '96', 1), (5, 7, 1, 7, 12, 1, N'CN/1', '2026-12-06', 1, 40, 236, '32', NULL), (6, 7, 1, 7, 12, 2, N'CN/2', '2026-12-07', 1, 40, 500, NULL, NULL),
 (7, 7, 1, 15, 13, 1, N'BTO/1', '2026-12-08', 1, 60, 1180, '33', 1), (8, 7, 1, 15, 13, 2, N'BTO/2', '2026-12-08', 1, NULL, 0, NULL, NULL), (9, 7, 1, 16, 14, 1, N'BTI/1', '2026-12-09', 1, 60, 118, '33', NULL),
 (10, 7, 3, 1, 31, 1, N'CB/1', '2026-12-02', 1, 41, 77, '33', 1), (11, 7, 1, 1, 11, 4, N'SI/4', '2027-01-02', 1, 41, 55, '32', 1), (12, 7, 1, 17, 15, 1, N'JWO/1', '2026-12-10', 1, NULL, 0, NULL, NULL), (13, 8, 9, 1, 91, 1, N'X/1', '2026-12-02', 1, 41, 66, '32', 1);
INSERT INTO fin.VoucherItem (VoucherItemId, VoucherId, ItemId, Qty, Factor, Taxable, GstRate, Cgst, Sgst, Igst, Cess, SourceItemId) VALUES
 (1, 1, 5, 10, 1, 1000, 18, 90, 90, 0, 0, NULL), (2, 2, 6, 8, 1, 1000, 18, 90, 90, 0, 0, NULL), (3, 2, 8, 2, 1, 50, 0, 0, 0, 0, 0, NULL), (4, 3, 5, 1, 1, 84, 18, 7, 8, 0, 0, NULL), (5, 4, 7, 1, 1, 5000, 18, 0, 0, 0, 0, NULL),
 (6, 5, 5, 2, 1, 200, 18, 18, 18, 0, 0, 1), (10, 10, 5, 1, 1, 65, 18, 6, 6, 0, 0, NULL), (11, 11, 5, 1, 1, 47, 18, 4, 4, 0, 0, NULL), (13, 13, 5, 1, 1, 56, 18, 5, 5, 0, 0, NULL);
INSERT INTO fin.BranchTransfer VALUES (7, 3, 2, '{Own}', '{second}'), (8, 2, 1, '{Own}', '{Own}');
INSERT INTO fin.BranchTransferLine VALUES (1, 7, 5, 10, 1000, '85364900', 18, 0, 0, 180, 0), (2, 8, 5, 3, 300, NULL, NULL, 0, 0, 0, 0);
INSERT INTO fin.BranchTransferReceipt VALUES (9, 7, 2);
INSERT INTO fin.BranchTransferReceiptLine VALUES (9, 1, 4, 1, 100, 0, 0, 18, 0);");
                await Exec(cs, Project(Script));
                await Exec(cs, Project(Script));

                var svc = new FinanceGstr1Service(new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs }), DispatchProxy.Create<IFinanceHsnService, HsnNames>());
                Gstr1Caller all = new(7, 1, 50, false), owner = new(7, 1, 99, true), one = new(7, 1, 51, false);
                Gstr1QueryDto Q(string? section = null, string? gstin = null, bool quarter = false) => new() { Ym = 202612, Section = section, Gstin = gstin, Quarter = quarter };

                var r = (await svc.Return(all, Q())).Data!;
                Assert.Equal((Own, "Koratty,Aluva"), (r.Gstin, string.Join(",", Assert.Single(r.Gstins).Branches)));
                decimal T(string id) => r.Sections.Single(s => s.Id == id).Taxable;
                Assert.Equal((2000m, 1000m, 5000m, 50m, -300m), (T("b2b"), T("b2cs"), T("exp"), T("nil"), T("cdnr")));
                Assert.Equal((6, 7750m, 6850m, 900m, 2), (r.Total.Documents, r.Total.Taxable, r.SalesTaxable, r.BranchTaxable, r.BranchDocuments));
                var cement = r.Hsn.Single(h => h.HsnCode == "25232930");
                Assert.Equal((200m, "KGS", "Name of 25232930"), (cement.Qty, cement.Uqc, cement.Description));       // 8 = 4 of the unit of the returns, 50 KGS each
                Assert.Equal(("NA", 0m, 0m), r.Hsn.Where(h => h.HsnCode == "998719").Select(h => (h.Uqc, h.Qty, h.Rate)).Single());
                Assert.Equal(new[] { (1, "SI/1", "SI/3", 3, 1), (1, "BTO/1", "BTO/1", 1, 0), (1, "AL/1", "AL/1", 1, 0), (5, "CN/1", "CN/2", 2, 0), (5, "BTI/1", "BTI/1", 1, 0), (9, "JWO/1", "JWO/1", 1, 0), (12, "BTO/2", "BTO/2", 1, 0) },
                    r.Issued.Select(i => (i.DocNum, i.FromNo, i.ToNo, i.Total, i.Cancelled)));
                Assert.Equal(new[] { "Export without", "1 credit note without items" }, r.Checks.Select(c => c.Text[..Math.Min(c.Text.Length, c.VoucherId == null ? 27 : 14)]));
                Assert.Contains("\"ctin\":\"" + second, (await svc.File(all, Q())).Data!.Json);

                // ── the documents of a table, with the find box ─────
                var docs = (await svc.Documents(all, Q("b2b"))).Data!;
                Assert.Equal(new[] { ("SI/1", 1, "Joseph Textiles", null), ("BTO/1", 3, "Coimbatore", (int?)7) }, docs.Rows.Select(d => (d.VoucherNo, d.Kind, d.PartyName!, d.TransferId)));
                Assert.Equal((2, 2000m), (docs.Count, docs.Total.Taxable));
                Assert.Equal("BTO/1", (await svc.Documents(all, new() { Ym = 202612, Section = "b2b", Search = "coimb" })).Data!.Rows.Single().VoucherNo);
                Assert.False((await svc.Documents(all, Q("x"))).Success);

                // ── who may see it ─────
                Assert.Contains("Aluva, a branch you cannot open", (await svc.Return(one, Q())).Message);
                Assert.False((await svc.File(one, Q())).Success);
                Assert.False((await svc.Return(all, Q(gstin: second))).Success);
                Assert.False((await svc.Return(owner, Q(gstin: Kerala))).Success);                                    // another tenant's
                Assert.False((await svc.Return(owner, Q(gstin: G("32AABCZ1234F2Z")))).Success);                      // a composition branch does not file it
                Assert.Equal((2, 65m), ((await svc.Return(owner, Q(gstin: second))).Data!.Gstins.Count, (await svc.Return(owner, Q(gstin: second))).Data!.Total.Taxable));
                Assert.Equal(7750m, (await svc.Return(all, Q(quarter: true))).Data!.Total.Taxable);

                // ── what a voucher was sold as is kept with it ─────
                await Exec(cs, "EXEC fin.sp_VoucherGst_Write 7, 1, '32', 0, 1, N'[{\"hsnCode\":\"85364900\",\"gstRate\":18,\"taxable\":1000}]'; EXEC fin.sp_VoucherGst_Write 7, 2, '32', 0, 1, N'[]'; EXEC fin.sp_VoucherGst_Write @CompanyId = 7, @VoucherId = 4, @PlaceOfSupply = '96', @GstDocKind = 1;");
                await Exec(cs, $"UPDATE fin.Ledger SET GSTIN = NULL, GstRegType = 3 WHERE LedgerId = 40; UPDATE fin.Ledger SET GSTIN = '{Tamil}', GstRegType = 1 WHERE LedgerId = 41; UPDATE fin.Item SET HsnCode = '99', Taxability = 1 WHERE ItemId IN (5, 8); UPDATE dbo.Locations SET GSTIN = '{second}' WHERE LocationId = 2;");
                await Exec(cs, "EXEC fin.sp_VoucherGst_Write 7, 5, '32', 0, NULL, N'[]';");                              // the return takes it from its invoice
                r = (await svc.Return(all, Q())).Data!;
                Assert.Equal((2000m, 1000m, 5000m, 50m, -300m), (T("b2b"), T("b2cs"), T("exp"), T("nil"), T("cdnr")));
                Assert.DoesNotContain(r.Checks, c => c.MustCorrect);

                // ── a registered customer without a GSTIN: the file waits until the ledger has it ─────
                await Exec(cs, "UPDATE fin.VoucherGstInfo SET PartyGstin = NULL WHERE VoucherId IN (1, 5)");
                Assert.Contains("2 things to correct", (await svc.File(all, Q())).Message);
                await Exec(cs, $"UPDATE fin.Ledger SET GSTIN = '{Kerala}' WHERE LedgerId = 40");
                Assert.True((await svc.File(all, Q())).Success);

                // ── the shipping bill ─────
                GstShippingBillDto B(int id, string? port = "INCOK1", string? no = "4471902", string? on = "2026-12-18") => new() { VoucherId = id, PortCode = port, BillNo = no, BillDate = on == null ? null : DateTime.Parse(on) };
                Assert.True((await svc.SaveShippingBill(all, 5, B(4))).Success);
                Assert.True((await svc.SaveShippingBill(all, 5, B(4, no: "4471903"))).Success);
                Assert.Equal("4471903", (await svc.Return(all, Q())).Data!.ShippingBills.Single().BillNo);
                Assert.Contains("\"sbnum\":4471903", (await svc.File(all, Q())).Data!.Json);
                Assert.Contains("before the invoice date", (await svc.SaveShippingBill(all, 5, B(4, on: "2026-12-01"))).Message);
                Assert.False((await svc.SaveShippingBill(all, 5, B(1))).Success);                                     // not an export
                Assert.False((await svc.SaveShippingBill(new(7, 2, 52, false), 5, B(4))).Success);                    // a branch the person cannot open
                Assert.False((await svc.SaveShippingBill(new(8, 9, 1, true), 5, B(4))).Success);                      // another tenant
                Assert.True((await svc.SaveShippingBill(all, 5, B(4, null, null, null))).Success);
                Assert.Contains((await svc.Return(all, Q())).Data!.Checks, c => c.Fix == "shipping");
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
