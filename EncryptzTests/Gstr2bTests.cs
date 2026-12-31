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
using R = EncryptzBL.Common.Finance.Gstr2bRules;

namespace EncryptzTests
{
    /// <summary>Finance › GST &amp; TDS › GSTR-2B Reconciliation (page 55; ProjectDB 130, MainDB 142).</summary>
    public class Gstr2bTests
    {
        private const string Script = "130_Finance_Gstr2b.sql";
        private static string G(string first14) => first14 + FinanceRules.GstinCheckChar(first14);
        private static readonly string Own = G("32AABCZ1234F1Z"), Kerala = G("32AAKCJ4821M1Z"), Tamil = G("33AAACJ4521K1Z");

        private static Gstr2bDocRow Doc(int id, string no, decimal taxable = 1000, int day = 5, int kind = 1, string? gstin = null, int ym = 202612, bool igst = false, int month = 12)
            => new() { Gstr2bDocId = id, Ym = ym, Kind = kind, SupplierGstin = gstin ?? Kerala, SupplierName = "JOSEPH TEXTILES", DocNo = no, DocDate = new(2026, month, day), Taxable = taxable, Igst = igst ? taxable * .18m : 0, Cgst = igst ? 0 : taxable * .09m, Sgst = igst ? 0 : taxable * .09m, Amount = taxable * 1.18m };
        private static Gstr2bBillRow Bill(int id, string? no, decimal taxable = 1000, int day = 5, int kind = 1, string? gstin = "", int month = 12)
            => new() { VoucherId = id, VoucherTypeId = kind == 2 ? 8 : 2, Kind = kind, LocationId = 1, BranchName = "Koratty", VoucherNo = $"PI/{id}", VoucherDate = new(2026, month, day), RefNo = no, RefDate = new(2026, month, day), PartyName = "Joseph Textiles", PartyLedgerId = 40,
                Gstin = gstin == "" ? Kerala : gstin, Taxable = taxable, Cgst = taxable * .09m, Sgst = taxable * .09m, Taken = taxable * .18m, Amount = taxable * 1.18m };
        private static Gstr2bDto Show(IEnumerable<R.Pair> pairs, int ym = 202612) { var r = new Gstr2bDto(); R.Show(r, pairs, new Dictionary<string, int> { [Kerala] = 40 }, ym, ym); return r; }
        private static Gstr2bRowDto One(Gstr2bDocRow d, Gstr2bBillRow b, params Gstr2bDecisionRow[] said) => Assert.Single(Show(R.Match(new[] { d }, new[] { b }, said)).Rows);

        // ── the file ─────

        internal static string File(string gstin, string period, string sections, string made = "14-01-2027")
            => $@"{{""chksum"":""x"",""data"":{{""gstin"":""{gstin}"",""rtnprd"":""{period}"",""version"":""1.0"",""gendt"":""{made}"",""itcsumm"":{{}},""cpsumm"":{{}},""docdata"":{{{sections}}}}}}}";
        private static string B2b(string ctin, string name, params string[] docs) => $@"{{""ctin"":""{ctin}"",""trdnm"":""{name}"",""supfildt"":""11-01-2027"",""supprd"":""122026"",""inv"":[{string.Join(",", docs)}]}}";
        private static string Inv(string no, string day, decimal taxable, string more = "", bool igst = false)
            => FormattableString.Invariant($@"{{""inum"":""{no}"",""typ"":""R"",""dt"":""{day}"",""val"":{taxable * 1.18m},""pos"":""32"",""rev"":""N"",""itcavl"":""Y"",""rsn"":"""",""txval"":{taxable},""igst"":{(igst ? taxable * .18m : 0)},""cgst"":{(igst ? 0 : taxable * .09m)},""sgst"":{(igst ? 0 : taxable * .09m)},""cess"":0{more}}}");
        private static (R.ParsedFile? File, string? Problem) Parse(params string[] text) => R.Parse(text.Select((t, i) => new Gstr2bPartDto { Name = $"f{i + 1}.json", Content = t }).ToList());

        [Fact]
        public void The_file_of_the_portal_is_read()
        {
            var text = File(Own, "122026", $@"""b2b"":[{B2b(Kerala, "JOSEPH TEXTILES", Inv("JT-1", "05-12-2026", 1000), Inv("JT-2", "06-12-2026", 200).Replace(@"""itcavl"":""Y"",""rsn"":""""", @"""itcavl"":""N"",""rsn"":""P""").Replace(@"""rev"":""N""", @"""rev"":""Y"""))}],
""b2ba"":[{B2b(Kerala, "JOSEPH TEXTILES", Inv("JT-0", "02-11-2026", 300, @",""oinum"":""JT-00"",""oidt"":""02-11-2026"""))}],
""cdnr"":[{{""ctin"":""{Tamil}"",""trdnm"":""TAMIL"",""nt"":[{{""ntnum"":""C1"",""typ"":""C"",""suptyp"":""R"",""dt"":""09-12-2026"",""val"":118,""txval"":100,""igst"":18,""cgst"":0,""sgst"":0,""cess"":0}},{{""ntnum"":""D1"",""typ"":""D"",""dt"":""09-12-2026"",""val"":59,""items"":[{{""num"":1,""rt"":18,""txval"":50,""igst"":9}}]}}]}}],
""impg"":[{{""refdt"":""10-12-2026"",""portcode"":""INCOK1"",""boenum"":4521,""boedt"":""08-12-2026"",""isamd"":""N"",""txval"":5000,""igst"":900,""cess"":0}}], ""newthing"":[{{}}], ""isd"":[]");
            var (f, problem) = Parse("\uFEFF" + text);
            Assert.Null(problem);
            Assert.Equal((Own, 202612, new DateTime(2027, 1, 14)), (f!.Gstin, f.Ym, f.GeneratedOn));
            Assert.Equal("JT-1:1 JT-2:1 JT-0:1 C1:2 D1:3 4521:4", string.Join(" ", f.Docs.Select(d => $"{d.DocNo}:{d.Kind}")));
            var jt2 = f.Docs[1];
            Assert.Equal((false, "P", true, "32", 236m), (jt2.ItcAvailable, jt2.ItcReason, jt2.IsReverseCharge, jt2.PlaceOfSupply, jt2.Amount));
            Assert.Equal((true, "JT-00", new DateTime(2026, 11, 2)), (f.Docs[2].IsAmendment, f.Docs[2].OriginalNo, f.Docs[2].OriginalDate));
            Assert.Equal((50m, 9m), (f.Docs[4].Taxable, f.Docs[4].Igst));                                     // from the lines when the head has no figures
            Assert.Equal((1450m, 261m), (f.Taxable, f.Tax));                                                 // the credit note taken off, the import not counted
            Assert.Equal(new[] { "newthing" }, f.NotRead);
            var p = R.Preview(f, "a.json", null);
            Assert.Equal((3, 1, 1, 1, "Kerala"), (p.Invoices, p.CreditNotes, p.DebitNotes, p.Imports, p.State));
            Assert.Equal(6, Parse(text, text).File!.Docs.Count);                                             // the same part twice
        }

        [Fact]
        public void Another_file_is_refused()
        {
            Assert.Contains("Choose", Parse().Problem);
            Assert.Contains("ZIP", Parse("PK\u0003\u0004").Problem);
            foreach (var bad in new[] { "hello", "[]", "{}", @"{""data"":{""gstin"":""x""}}", $@"{{""gstin"":""{Own}"",""fp"":""122026"",""b2b"":[]}}", File(Own, "132026", ""), File(Own, "1226", "") }) Assert.Contains("not a GSTR-2B", Parse(bad).Problem);
            Assert.Contains("same GSTIN and month", Parse(File(Own, "122026", ""), File(Own, "112026", "")).Problem);
            Assert.Contains("no number or date", Parse(File(Own, "122026", $@"""b2b"":[{B2b(Kerala, "J", @"{""txval"":5}")}]")).Problem);
        }

        // ── matching ─────

        [Theory]
        [InlineData("KES/2026/0912", "kes-2026-912", true)]
        [InlineData("001", "1", true)]
        [InlineData("A10", "A1", false)]
        [InlineData("000", "0", true)]
        public void Numbers(string a, string b, bool same) => Assert.Equal(same, R.NumberKey(a) == R.NumberKey(b));

        [Fact]
        public void The_four_kinds_to_look_at_and_what_agrees()
        {
            var docs = new[] { Doc(1, "JT/1"), Doc(2, "JT/02", 500), Doc(3, "JT/3", 700), Doc(4, "123465", 900), Doc(5, "JT/9", 50), Doc(6, "JT/6", 200.6m), Doc(7, "BE/1", kind: 4) };
            var bills = new[] { Bill(1, "JT/1"), Bill(2, "JT-2", 500), Bill(3, "JT/3", 800), Bill(4, "123455", 900), Bill(5, "JT/77", 60), Bill(6, "JT/6", 200), Bill(7, null, 40, gstin: null), Bill(8, "JT/8", 0) };
            var r = Show(R.Match(docs, bills, Array.Empty<Gstr2bDecisionRow>()));
            Assert.Equal(new[] { "1 JT/3 PI/3 Taxable +100.00, GST +18.00", "2 123465 PI/4 Number 123465, in the books 123455", "3 JT/9  No purchase entered", "4  PI/5 The supplier has not filed it yet", "4  PI/7 The supplier has no GSTIN in Ledgers",
                "5 JT/02 PI/2 Number written differently", "5 JT/1 PI/1 Same", "5 JT/6 PI/6 Same", "8 BE/1  Import of goods: only listed" }, r.Rows.Select(x => $"{x.State} {x.Doc?.Number} {x.Bill?.VoucherNo} {x.Text}").OrderBy(x => x, StringComparer.Ordinal));
            Assert.Equal((6, 3, 5, 1, 7), (r.InFile.Documents, r.Agreed.Documents, r.ToLookAt, r.OnlyListed, r.InBooks.Documents));
            Assert.Equal((3350.6m, 3500m), (r.InFile.Taxable, r.InBooks.Taxable));
            Assert.Equal(40, r.Rows.Single(x => x.State == 3).PartyLedgerId);                                 // the ledger to enter the purchase with
        }

        [Fact]
        public void Credit_notes_reverse_charge_no_credit_and_another_tax()
        {
            var cn = One(Doc(1, "CN1", 100, kind: 2), Bill(1, null, 120, kind: 2), new Gstr2bDecisionRow { DecisionId = 1, Kind = 1, DocKey = R.Key(Doc(1, "CN1", 100, kind: 2)), VoucherId = 1 });
            Assert.Equal((1, -100m, -120m, "Taxable −20.00, GST −3.60"), (cn.State, cn.Doc!.Taxable, cn.Bill!.Taxable, cn.Text));
            Assert.Equal(2, Show(R.Match(new[] { Doc(1, "X1", kind: 2) }, new[] { Bill(1, "X1") }, Array.Empty<Gstr2bDecisionRow>())).Rows.Count);      // a credit note is never a purchase
            Assert.Equal((1, "IGST −180.00, CGST +90.00, SGST +90.00"), (One(Doc(1, "A", igst: true), Bill(1, "A")).State, One(Doc(1, "A", igst: true), Bill(1, "A")).Text));
            var d = Doc(1, "A"); d.IsReverseCharge = true;
            Assert.Equal((1, "Reverse charge in GSTR-2B, not in the books"), (One(d, Bill(1, "A")).State, One(d, Bill(1, "A")).Text));
            d = Doc(1, "A"); d.ItcAvailable = false; d.ItcReason = "P";
            Assert.Contains("place of supply is the supplier's state", One(d, Bill(1, "A")).Text);
            var b = Bill(1, "A"); b.Taken = 0;
            Assert.Equal((5, 0), (One(d, b).State, One(d, b).Bill!.Credit));                                    // the credit was not taken: nothing to look at
            b = Bill(1, "A"); b.Gstin = null; b.IsReverseCharge = true;
            Assert.Empty(Show(R.Match(Array.Empty<Gstr2bDocRow>(), new[] { b }, Array.Empty<Gstr2bDecisionRow>())).Rows);     // our own reverse charge: never in GSTR-2B
            b.Gstin = null; b.IsReverseCharge = false; b.RefNo = "A";
            Assert.Equal((2, $"GSTIN {Kerala}, in the books none"), (One(Doc(1, "A"), b).State, One(Doc(1, "A"), b).Text));
        }

        [Fact]
        public void Other_months_other_years_and_the_same_amount_every_month()
        {
            var pairs = R.Match(new[] { Doc(1, "A", ym: 202701) }, new[] { Bill(1, "A") }, Array.Empty<Gstr2bDecisionRow>());
            var dec = Show(pairs); var jan = Show(pairs, 202701);
            Assert.Equal((0, 1, 5, "Same. In GSTR-2B of January 2027."), (dec.InFile.Documents, dec.InBooks.Documents, dec.Rows[0].State, dec.Rows[0].Text));
            Assert.Equal((1, 0, 1, "Same. Bill entered in December 2026."), (jan.InFile.Documents, jan.InBooks.Documents, jan.Agreed.Documents, jan.Rows[0].Text));
            Assert.Equal((true, false), (jan.Rows[0].Doc!.InMonth, jan.Rows[0].Bill!.InMonth));
            Assert.Empty(Show(pairs, 202610).Rows);
            var old = Bill(1, "A"); old.RefDate = new(2026, 3, 5);
            Assert.Equal(2, One(Doc(1, "A", month: 4, day: 6), old) is var x ? x.State : 0);                       // the number of last year: the amount alone says perhaps
            Assert.Equal(3, R.Match(new[] { Doc(1, "R/12") }, new[] { Bill(1, "R/9", month: 9) }, Array.Empty<Gstr2bDecisionRow>())[0].State);    // the rent of September is not that of December
        }

        [Fact]
        public void A_corrected_document_takes_the_place_of_the_first()
        {
            var fix = Doc(2, "A", 900, ym: 202701); fix.IsAmendment = true; fix.OriginalNo = "A"; fix.OriginalDate = new(2026, 12, 5);
            var pairs = R.Match(new[] { Doc(1, "A"), fix }, new[] { Bill(1, "A", 900) }, Array.Empty<Gstr2bDecisionRow>());
            Assert.Equal(new[] { "The supplier corrected it in GSTR-2B of January 2027", "Same. In GSTR-2B of January 2027." }, Show(pairs).Rows.Select(r => r.Text).OrderByDescending(t => t));
            fix.Ym = 202612;
            Assert.Equal((1, 1, 0), (Show(R.Match(new[] { Doc(1, "A"), fix }, new[] { Bill(1, "A", 900) }, Array.Empty<Gstr2bDecisionRow>())) is var r ? (r.InFile.Documents, r.OnlyListed, r.ToLookAt) : default));
        }

        [Fact]
        public void Decisions_hold_while_the_figures_stay()
        {
            var (d, b) = (Doc(1, "A", 700), Bill(1, "A", 800));
            var yes = new Gstr2bDecisionRow { DecisionId = 7, Kind = R.Accept, DocKey = R.Key(d), VoucherId = 1, Mark = R.Mark(d, b), Reason = "Corrected in January", ByName = "Nisha" };
            Assert.Equal((6, 7, "Corrected in January"), (One(d, b, yes).State, One(d, b, yes).DecisionId, One(d, b, yes).Reason));
            Assert.Equal((1, "Taxable +200.00, GST +36.00. It was accepted before and has changed since."), (One(d, Bill(1, "A", 900), yes).State, One(d, Bill(1, "A", 900), yes).Text));
            Assert.Equal(6, One(Doc(99, "a", 700), b, yes).State);                                               // imported again: another row, the same document

            // not the same bill parts a match, and by hand it is matched again
            var no = new Gstr2bDecisionRow { DecisionId = 8, Kind = R.NotSameBill, DocKey = R.Key(d), VoucherId = 1 };
            var apart = R.Match(new[] { d }, new[] { b }, new[] { no });
            Assert.Equal(new[] { 3, 4 }, apart.Select(p => p.State));
            Assert.All(Show(apart).Rows, r => Assert.Equal((8, 2), (r.DecisionId, r.DecisionKind)));
            Assert.Equal("PI/1", Assert.Single(R.Choices(apart, R.Key(d))).VoucherNo);
            Gstr2bDecideDto Q(int kind, string? doc, int? bill, string? why = null) => new() { Kind = kind, DocKey = doc, VoucherId = bill, Reason = why };
            string key = R.Key(d);
            Assert.Null(R.Decide(apart, Q(R.SameBill, key, 1)).Problem);
            Assert.Equal((R.Mark(d, null), null), R.Decide(apart, Q(R.RefuseDoc, key, null)));
            Assert.Contains("reason", R.Decide(apart, Q(R.Accept, null, 1)).Problem);
            Assert.Null(R.Decide(apart, Q(R.Accept, null, 1, "Paid in cash")).Problem);
            var pair = R.Match(new[] { d }, new[] { b }, Array.Empty<Gstr2bDecisionRow>());
            Assert.Null(R.Decide(pair, Q(R.NotSameBill, key, 1)).Problem);
            foreach (var bad in new[] { Q(R.SameBill, key, 1), Q(R.RefuseDoc, key, null), Q(R.Accept, key, null, "x"), Q(R.Accept, key, 5, "x"), Q(9, key, 1), Q(R.Accept, null, null, "x"), Q(R.Accept, "gone", 1, "x") }) Assert.NotNull(R.Decide(pair, bad).Problem);
            Assert.NotNull(R.Decide(pair, Q(R.Accept, key, 1, new string('x', 301))).Problem);
        }

        [Fact]
        public void The_line_in_the_checks_of_GSTR_3B()
        {
            string? Line(Gstr2bDocRow[] d, Gstr2bBillRow[] b, params Gstr2bDecisionRow[] s) => R.Check(R.Match(d, b, s), 202612, 202612);
            Assert.Null(Line(new[] { Doc(1, "A"), Doc(2, "B") }, new[] { Bill(1, "A") }));
            Assert.Equal("The books take 180.00 GST that is not in GSTR-2B, and 18.00 more than GSTR-2B on 1 bill.", Line(new[] { Doc(1, "A", 900) }, new[] { Bill(1, "A"), Bill(2, "B", 1000, 6) }));
            Assert.Equal("The books take 18.00 GST more than GSTR-2B on 1 bill.", Line(new[] { Doc(1, "A", 900) }, new[] { Bill(1, "A") }));
            Assert.Null(Line(Array.Empty<Gstr2bDocRow>(), new[] { Bill(2, "B") }, new Gstr2bDecisionRow { Kind = R.Accept, VoucherId = 2, Mark = R.Mark(null, Bill(2, "B")) }));
            var d = Doc(1, "A"); d.ItcAvailable = false;
            Assert.Contains("180.00 on 1 bill where GSTR-2B gives no credit", Line(new[] { d }, new[] { Bill(1, "A") }));
        }

        [Fact]
        public void A_year_of_a_big_buyer_is_matched_quickly()
        {
            var docs = Enumerable.Range(1, 40000).Select(i => Doc(i, $"N/{i}", 100 + i, i % 28 + 1)).ToList();
            var bills = Enumerable.Range(1, 40000).Select(i => Bill(i, i % 10 == 0 ? $"Q{i}" : $"N-{i}", 100 + i, i % 28 + 1)).ToList();
            foreach (var i in Enumerable.Range(0, 40000)) { var g = Kerala[..10] + (i % 900 + 100); docs[i].SupplierGstin = g; bills[i].Gstin = g; }
            var t = System.Diagnostics.Stopwatch.StartNew();
            var r = R.Match(docs, bills, Array.Empty<Gstr2bDecisionRow>());
            Assert.True(t.ElapsedMilliseconds < 5000, $"{t.ElapsedMilliseconds} ms");
            Assert.Equal((36000, 4000), (r.Count(p => p.State == R.Agreed), r.Count(p => p.State == R.Perhaps)));
        }

        [Fact]
        public void The_script_only_adds_and_the_page_needs_its_right()
        {
            var sql = Regex.Replace(Project(Script), @"DROP TABLE #v|UPDATE d SET UndoneBy|UPDATE fin\.Gstr2b\w+|UPDLOCK", "");
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bDELETE\b|\bUPDATE\b|\bUSE\s+\[|\bALTER\s+(COLUMN|TABLE)\b", RegexOptions.IgnoreCase), sql);
            Assert.Contains($"(N'{FinanceGstr2bController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "142_Finance_Gstr2b_Menu.sql"));
            Assert.Contains(R.AuditEntity, AuditTrailRules.Entities);
            var m = typeof(FinanceGstr2bController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly).ToDictionary(x => x.Name, x => x.GetCustomAttribute<MenuRightAttribute>()!);
            Assert.Equal("Choices:View Decide:Edit Import:Create Month:View Preview:Create Undo:Edit", string.Join(" ", m.OrderBy(x => x.Key).Select(x => $"{x.Key}:{x.Value.Right}")));
            Assert.All(m.Values, r => Assert.Equal(FinanceGstr2bController.Menu, r.MenuPath));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_a_file_is_imported_matched_and_imported_again()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZ2B_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                var second = G("33AABCZ1234F1Z");
                await Exec(cs, Gstr1Tests.Tables);
                await Exec(cs, Gstr3bTests.More);
                await Exec(cs, GstFiledTests.Audit);
                await Exec(cs, $@"
ALTER TABLE fin.Voucher ADD PartyRefDate DATE; ALTER TABLE fin.Ledger ADD GroupId INT DEFAULT 1, IsActive BIT DEFAULT 1; CREATE TABLE fin.AccountGroup (GroupId INT PRIMARY KEY, CompanyId INT, LedgerKind TINYINT);");
                await Exec(cs, $@"
INSERT INTO fin.AccountGroup VALUES (1, 7, 1);
INSERT INTO dbo.Users VALUES (5, N'Nisha Varghese');
INSERT INTO dbo.Locations VALUES (1, 7, N'Koratty', '{Own}', 1, 1), (2, 7, N'Aluva', '{Own}', 1, 1), (3, 7, N'Coimbatore', '{second}', 1, 1), (9, 8, N'Other tenant', '{Own}', 1, 1);
INSERT INTO dbo.UserLocationAccess VALUES (50, 1), (50, 2), (50, 3), (51, 1);
INSERT INTO fin.Unit VALUES (1, 'NOS', 1);
INSERT INTO fin.Item (ItemId, CompanyId, Kind, Name, BaseUnitId, HsnCode, Taxability, ItcType) VALUES (5, 7, 1, N'Relay', 1, '85364900', 1, 1), (6, 7, 1, N'Car', 1, '870322', 1, 3), (7, 7, 2, N'Freight', 1, '996511', 1, 1);
INSERT INTO fin.Ledger (LedgerId, CompanyId, Name, GSTIN, GstRegType, StateCode) VALUES (40, 7, N'Joseph Textiles', '{Kerala}', 1, '32'), (43, 7, N'Tamil Traders', '{Tamil}', 1, '33');
INSERT INTO fin.VoucherSeries VALUES (11, N'Main');
INSERT INTO fin.Voucher (VoucherId, CompanyId, LocationId, VoucherTypeId, SeriesId, SeqNo, VoucherNo, VoucherDate, Status, PartyLedgerId, Amount, PlaceOfSupply, GstDocKind, IsReverseCharge, PartyRefNo, PartyRefDate) VALUES
 (2, 7, 1, 2, 12, 1, N'PI/1', '2026-11-03', 1, 40, 1180, '32', NULL, 0, N'JT-1', '2026-11-02'), (3, 7, 2, 2, 12, 2, N'PI/2', '2026-11-04', 1, 43, 590, '32', NULL, 0, N'TT/09', '2026-11-04'), (4, 7, 1, 2, 12, 3, N'PI/3', '2026-11-05', 1, 40, 354, '32', NULL, 0, N'JT-2', '2026-11-05'),
 (5, 7, 1, 2, 12, 4, N'PI/4', '2026-11-06', 1, 43, 300.05, '32', NULL, 1, N'TR/1', '2026-11-06'), (6, 7, 1, 8, 13, 1, N'DN/1', '2026-11-07', 1, 40, 118, '32', NULL, 0, N'CN/5', NULL), (8, 7, 1, 2, 12, 5, N'PI/5', '2026-11-09', 3, 40, 999, '32', NULL, 0, N'JT-9', NULL),
 (9, 7, 3, 15, 15, 1, N'BTO/1', '2026-11-10', 1, NULL, 118, '32', 1, NULL, NULL, NULL), (10, 7, 1, 16, 16, 1, N'BTI/1', '2026-11-11', 1, NULL, 118, NULL, NULL, NULL, NULL, NULL), (12, 7, 1, 2, 12, 7, N'PI/7', '2026-10-12', 1, 40, 1180, '32', NULL, 0, N'JT-0', '2026-10-12'),
 (13, 8, 9, 2, 12, 1, N'X/1', '2026-11-03', 1, 40, 1180, '32', NULL, 0, N'JT-7', NULL), (14, 7, 3, 2, 12, 1, N'CB/1', '2026-11-03', 1, 40, 1180, '32', NULL, 0, N'JT-8', NULL);
INSERT INTO fin.VoucherItem (VoucherItemId, VoucherId, ItemId, Qty, Factor, Taxable, GstRate, Cgst, Sgst, Igst, Cess, SourceItemId) VALUES
 (2, 2, 5, 10, 1, 1000, 18, 90, 90, 0, 0, NULL), (3, 3, 5, 5, 1, 500, 18, 0, 0, 90, 0, NULL), (4, 4, 6, 1, 1, 300, 18, 27, 27, 0, 0, NULL), (5, 5, 7, 1, 1, 300.05, 5, 0, 0, 0, 0, NULL), (7, 6, 5, 1, 1, 100, 18, 9, 9, 0, 0, 2),
 (8, 8, 5, 1, 1, 847, 18, 76, 76, 0, 0, NULL), (12, 12, 5, 1, 1, 1000, 18, 90, 90, 0, 0, NULL), (13, 13, 5, 1, 1, 1000, 18, 90, 90, 0, 0, NULL), (14, 14, 5, 1, 1, 1000, 18, 90, 90, 0, 0, NULL);
INSERT INTO fin.VoucherGst (VoucherId, CompanyId, LocationId, HsnCode, GstRate, CessPercent, IsReverseCharge, Qty, Taxable, Cgst, Sgst, Igst, Cess) VALUES (5, 7, 1, '996511', 5, 0, 1, 1, 300.05, 0, 0, 15, 0);
INSERT INTO fin.BranchTransfer (VoucherId, ToLocationId, Document, FromGstin, ToGstin, CompanyId) VALUES (9, 1, 2, '{second}', '{Own}', 7);
INSERT INTO fin.BranchTransferLine VALUES (1, 9, 5, 1, 100, '85364900', 18, 0, 0, 18, 0);
INSERT INTO fin.BranchTransferReceipt VALUES (10, 9, 1);
INSERT INTO fin.BranchTransferReceiptLine VALUES (10, 1, 1, 1, 100, 0, 0, 18, 0, 0);");
                foreach (var s in new[] { "119_Finance_Gstr1.sql", "120_Finance_Gstr3b.sql", "121_Finance_Gst_Filed.sql" }) await Exec(cs, Project(s));

                var help = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var g1 = new FinanceGstr1Service(help, DispatchProxy.Create<IFinanceHsnService, Gstr1Tests.HsnNames>());
                var svc = new FinanceGstr2bService(help, g1);
                var g3 = new FinanceGstr3bService(help, g1, svc);
                Gstr1Caller all = new(7, 1, 50, false), one = new(7, 1, 51, false);
                async Task<string?> Line() => (await g3.Return(all, new() { Ym = 202611 })).Data!.Checks.SingleOrDefault(c => c.Fix == "gstr2b")?.Text;

                // ── before the script and before a file ─────
                Assert.Null(await Line());
                Assert.Equal(FinanceService.NotSetUp, (await svc.Month(all, null, 202611)).Message);
                await Exec(cs, Project(Script)); await Exec(cs, Project(Script));
                Assert.Null(await Line());
                var m = (await svc.Month(all, null, 202611)).Data!;
                Assert.Equal((0, null, false, Own), (m.Rows.Count, m.File, m.Later, m.Gstin));

                // ── import ─────
                string Nov(decimal jt1 = 1000) => File(Own, "112026", $@"""b2b"":[{B2b(Kerala, "JOSEPH TEXTILES", Inv("JT-1", "02-11-2026", jt1), Inv("JT-2", "05-11-2026", 250), Inv("JT-0", "12-10-2026", 1000), Inv("NEW/1", "20-11-2026", 60))},{B2b(second, "OWN TN", Inv("BTO/1", "10-11-2026", 100, igst: true))},
{B2b(Tamil, "TAMIL TRADERS", Inv("TT/9", "04-11-2026", 500, igst: true))}],""cdnr"":[{{""ctin"":""{Kerala}"",""trdnm"":""J"",""nt"":[{{""ntnum"":""CN5"",""typ"":""C"",""dt"":""08-11-2026"",""val"":118,""txval"":100,""igst"":0,""cgst"":9,""sgst"":9,""cess"":0}}]}}]", "14-12-2026");
                Gstr2bImportDto F(string text, string? gstin = null) => new() { Gstin = gstin ?? Own, Files = { new() { Name = "returns_R2B.json", Content = text } } };
                Assert.Contains("branch you cannot open", (await svc.Preview(one, F(Nov()))).Message);
                Assert.Contains("Choose that GSTIN", (await svc.Preview(all, F(File(second, "112026", "")))).Message);
                Assert.Contains("not one of your branches", (await svc.Preview(all, F(File(Kerala, "112026", "")))).Message);
                Assert.Contains("not come yet", (await svc.Preview(all, F(File(Own, "012099", "")))).Message);
                var p = (await svc.Preview(all, F(Nov()))).Data!;
                Assert.Equal((6, 1, 2810m, 505.8m, null), (p.Invoices, p.CreditNotes, p.Taxable, p.Tax, p.ImportedBefore));
                Assert.Equal(202611, (await svc.Import(all, 5, null, F(Nov()))).Data);
                m = (await svc.Month(all, Own, 0)).Data!;                                                       // the last imported month
                Assert.Equal((202611, "Nisha Varghese", 7, 505.8m), (m.Ym, m.File!.ImportedByName, m.File.Documents, m.File.Tax));
                string S() => string.Join(" ", m.Rows.Select(r => $"{r.State}:{r.Doc?.Number}={r.Bill?.VoucherNo}").OrderBy(x => x, StringComparer.Ordinal));
                Assert.Equal("1:JT-2=PI/3 3:NEW/1= 4:=PI/4 5:BTO/1=BTI/1 5:CN5=DN/1 5:JT-0=PI/7 5:JT-1=PI/1 5:TT/9=PI/2", S());
                var rows = m.Rows.ToDictionary(r => r.Bill?.VoucherNo ?? "");
                Assert.Equal((0, 2, 15m, true), (rows["PI/3"].Bill!.Credit, rows["PI/4"].Bill!.Credit, rows["PI/4"].Bill!.Igst, rows["PI/4"].Bill!.ReverseCharge));
                Assert.Equal("Number written differently. Bill entered in October 2026.".Replace("Number written differently", "Same"), rows["PI/7"].Text);
                Assert.Equal((6, 5, 3), (m.InBooks.Documents, m.Agreed.Documents, m.ToLookAt));                       // October's bill is not of November
                Assert.Equal(40, rows[""].PartyLedgerId);
                Assert.False((await svc.Month(one, Own, 202611)).Success);
                Assert.Equal((true, false, 1), ((await svc.Month(all, Own, 202610)).Data! is var oct ? (oct.Later, oct.File != null, oct.Rows.Count) : default));
                Assert.Equal("The books take 15.00 GST that is not in GSTR-2B.", await Line());                     // the car takes no credit

                // GSTR-3B has the same credit
                var books = (await g3.Placed(all, new() { Gstin = Own, Ym = 202611 })).Data!.Purchases;
                Assert.Equal(books.Sum(x => (x.Kind == 2 ? -1 : 1) * (x.Igst + x.Cgst + x.Sgst + x.Cess)), R.Tax(m.InBooks));

                // ── decide ─────
                async Task<ApiResponse<int>> Do(int kind, string? doc, int? bill, string? why = null) => await svc.Decide(all, 5, null, new() { Gstin = Own, Ym = 202611, Kind = kind, DocKey = doc, VoucherId = bill, Reason = why });
                Assert.True((await Do(3, null, 5, "Files in January")).Success);
                Assert.True((await Do(3, rows["PI/3"].Doc!.Key, 4, "He will correct it")).Success);
                Assert.True((await Do(4, rows[""].Doc!.Key, null)).Success);
                Assert.False((await Do(4, rows[""].Doc!.Key, null)).Success);
                Assert.False((await svc.Decide(one, 5, null, new() { Gstin = Own, Ym = 202611, Kind = 3, VoucherId = 5, Reason = "x" })).Success);
                m = (await svc.Month(all, Own, 202611)).Data!;
                Assert.Equal((0, "Files in January", "Nisha Varghese"), (m.ToLookAt, m.Rows.Single(r => r.Bill?.VoucherId == 5).Reason, m.Rows.Single(r => r.Bill?.VoucherId == 5).ByName));
                Assert.Null(await Line());

                // ── the file again: what was decided stays, a changed document is looked at ─────
                Assert.NotNull((await svc.Preview(all, F(Nov(1100)))).Data!.ImportedBefore);
                Assert.True((await svc.Import(all, 5, null, F(Nov(1100).Replace(@"""txval"":250", @"""txval"":240")))).Success);
                m = (await svc.Month(all, Own, 202611)).Data!;
                Assert.Equal("1:JT-1=PI/1 1:JT-2=PI/3 5:BTO/1=BTI/1 5:CN5=DN/1 5:JT-0=PI/7 5:TT/9=PI/2 6:=PI/4 7:NEW/1=", S());
                Assert.Contains("changed since", m.Rows.Single(r => r.Bill?.VoucherId == 4).Text);

                // ── not the same bill, matched again by hand, undone ─────
                var jt1 = m.Rows.Single(r => r.Bill?.VoucherId == 2).Doc!.Key;
                Assert.True((await Do(2, jt1, 2)).Success);
                Assert.Equal(new[] { 2 }, (await svc.Choices(all, Own, 202611, jt1)).Data!.Select(c => c.VoucherId));
                Assert.True((await Do(1, jt1, 2)).Success);
                m = (await svc.Month(all, Own, 202611)).Data!;
                var again = m.Rows.Single(r => r.Bill?.VoucherId == 2);
                Assert.Equal((1, 1), (again.State, again.DecisionKind));
                Assert.True((await svc.Undo(all, 5, null, new() { Gstin = Own, DecisionId = again.DecisionId!.Value })).Success);
                Assert.False((await svc.Undo(all, 5, null, new() { Gstin = Own, DecisionId = again.DecisionId!.Value })).Success);
                Assert.Equal((1, null), ((await svc.Month(all, Own, 202611)).Data!.Rows.Single(r => r.Bill?.VoucherId == 2) is var last ? (last.State, last.DecisionId) : default));

                await Exec(cs, @"IF (SELECT COUNT(*) FROM fin.Gstr2bFile) <> 2 OR (SELECT COUNT(*) FROM fin.Gstr2bFile WHERE ReplacedAt IS NULL) <> 1 THROW 50000, 'the old file is kept', 1;
CREATE TABLE #a (Id INT, Name NVARCHAR(100)); INSERT INTO #a EXEC fin.sp_MasterAudit_Search 7; IF NOT EXISTS (SELECT 1 FROM #a WHERE Name LIKE 'GSTR-2B 2026-11 32%') THROW 50000, 'no audit name', 1;");
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}]"); }
        }
    }
}
