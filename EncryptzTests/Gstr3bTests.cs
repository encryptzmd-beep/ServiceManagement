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

namespace EncryptzTests
{
    /// <summary>Finance › GST &amp; TDS › GSTR-3B (page 52; ProjectDB 120, MainDB 139).</summary>
    public class Gstr3bTests
    {
        private const string Script = "120_Finance_Gstr3b.sql";
        private static string G(string first14) => first14 + FinanceRules.GstinCheckChar(first14);
        private static readonly string Own = G("32AABCZ1234F1Z"), Kerala = G("32AAKCJ4821M1Z"), Tamil = G("33AAACJ4521K1Z");

        private static Gstr1DocRow Doc(int id, string? gstin = null, int? reg = null, string pos = "32", int kind = 1)
            => new() { VoucherId = id, VoucherTypeId = kind == 2 ? 7 : 1, Kind = kind, VoucherNo = $"SI/{id}", VoucherDate = new(2026, 12, 5), Gstin = gstin, RegType = reg, PlaceOfSupply = pos, Amount = 1180, GstDocKind = 1, LocationId = 1, BranchName = "Koratty" };
        private static Gstr1LineRow Line(int id, decimal taxable = 1000, bool inter = false, int taxability = 1, decimal rate = 18)
        {
            var tax = taxability == 1 ? taxable * rate / 100 : 0;
            return new() { VoucherId = id, HsnCode = "84151010", ItemName = "Split AC", ItemKind = 1, Taxability = taxability, GstRate = rate, Uqc = "NOS", Qty = 1, Taxable = taxable, Igst = inter ? tax : 0, Cgst = inter ? 0 : tax / 2, Sgst = inter ? 0 : tax / 2 };
        }
        private static Gstr3bInwardRow Buy(int id, decimal taxable = 1000, decimal igst = 0, decimal half = 0, string? gstin = null, int? reg = null, int itc = 1, bool rcm = false, int kind = 1, int itemKind = 1, int taxability = 1, string? state = null, string? refNo = "B-1")
            => new() { VoucherId = id, VoucherTypeId = kind == 2 ? 8 : 2, Kind = kind, VoucherNo = $"PI/{id}", VoucherDate = new(2026, 12, 6), LocationId = 1, BranchName = "Koratty", PartyLedgerId = 40, PartyName = "Joseph Textiles", PartyRefNo = refNo, Gstin = gstin, RegType = reg, StateCode = state, ItemKind = itemKind, Taxability = taxability, ItcType = itc, IsReverseCharge = rcm, Taxable = taxable, Igst = igst, Cgst = half, Sgst = half };
        private static Gstr3bAmountDto Typed(int kind, decimal igst = 0, decimal cgst = 0, decimal sgst = 0, decimal cess = 0) => new() { Kind = kind, Igst = igst, Cgst = cgst, Sgst = sgst, Cess = cess };
        private static readonly Gstr3bAmountDto[] NoAmounts = Array.Empty<Gstr3bAmountDto>();

        [Fact]
        public void Each_purchase_goes_to_its_line()
        {
            string P(Gstr3bInwardRow r) => string.Join(",", Gstr3bRules.PurchaseLines(r, "32"));
            Assert.Equal("oth", P(Buy(1, half: 90, gstin: Kerala)));
            Assert.Equal("oth,rev1", P(Buy(1, half: 90, gstin: Kerala, itc: 3)));
            Assert.Equal("rcm,isrc", P(Buy(1, half: 25, rcm: true)));
            Assert.Equal("rcm,isrc,rev1", P(Buy(1, half: 25, rcm: true, itc: 3)));
            Assert.Equal(("rcm,imps", "rcm,isrc"), (P(Buy(1, igst: 180, reg: 7, rcm: true, itemKind: 2)), P(Buy(1, igst: 180, reg: 7, rcm: true))));
            Assert.Equal(("ex-intra", "ex-inter"), (P(Buy(1, gstin: Kerala, reg: 2)), P(Buy(1, gstin: Tamil, reg: 2))));   // composition: no tax on the bill
            Assert.Equal(("ex-intra", "ex-inter"), (P(Buy(1, taxability: 2)), P(Buy(1, taxability: 3, state: "33"))));
            Assert.Equal(("ng-intra", "ng-inter"), (P(Buy(1, taxability: 4)), P(Buy(1, taxability: 4, gstin: Tamil))));
            Assert.Equal("", P(Buy(1)));                                                                                    // no tax, no GSTIN: in no table
            Assert.Equal(1000m, Gstr3bRules.OutsidePurchases("32", new[] { Buy(1), Buy(2, 500, half: 45, gstin: Kerala) }));
        }

        [Fact]
        public void The_lines_add_up_and_what_is_typed_is_in_them()
        {
            var sales = Gstr1Rules.Place(
                new[] { Doc(1, Kerala), Doc(2, pos: "33"), Doc(3, reg: 7, pos: "96"), Doc(4), Doc(5, Kerala, kind: 2), Doc(6, Tamil, reg: 2, pos: "33") },
                new[] { Line(1), Line(1, 50, taxability: 2), Line(2, 500, true), Line(3, 3000, true, rate: 0), Line(4, 70, taxability: 4), Line(5, 200), Line(6, 100, true) }, "32");
            var bills = new[] { Buy(11, half: 90, gstin: Kerala), Buy(12, 300, half: 27, gstin: Kerala, itc: 3), Buy(13, 100, half: 9, gstin: Kerala, kind: 2), Buy(14, 400, half: 10, rcm: true) };
            var amounts = new[] { Typed(1, igst: 40), Typed(3, cgst: 5, sgst: 5), Typed(4, cgst: 2, sgst: 2), Typed(5, cgst: 1, sgst: 1) };
            var l = Gstr3bRules.Lines("32", sales, bills, amounts).ToDictionary(x => x.Id);

            Assert.Equal((1400m, 108m, 72m, 4), (l["out"].Taxable, l["out"].Igst, l["out"].Cgst, l["out"].Documents));       // 1000 - 200 + 500 + 100
            Assert.Equal((3000m, 50m, 70m, 400m), (l["zero"].Taxable, l["nil"].Taxable, l["nongst"].Taxable, l["rcm"].Taxable));
            Assert.Equal((500m, 90m, 100m), (l["pos-u-33"].Taxable, l["pos-u-33"].Igst, l["pos-c-33"].Taxable));
            Assert.Equal((90 + 27 - 9 + 1m, 3, true), (l["oth"].Cgst, l["oth"].Documents, l["oth"].Typed));
            Assert.Equal((-27m - 5, -2m, 10m, 40m), (l["rev1"].Cgst, l["rev2"].Cgst, l["isrc"].Cgst, l["impg"].Igst));
            Assert.Equal((40m, 109m + 10 - 32 - 2), (l["net"].Igst, l["net"].Cgst));
            Assert.Equal(1m, l["again"].Cgst);                                                                              // only told, not added again
            Assert.False(l.ContainsKey("isd") || l.ContainsKey("imps") || l.ContainsKey("ng-inter"));
            Assert.False(Gstr3bRules.Lines("32", sales, bills, NoAmounts).Any(x => x.Id == "again"));

            foreach (var id in new[] { "out", "rcm", "rev1", "pos-u-33" })                                                  // a line is the sum of its documents
            {
                var line = Gstr3bRules.Lines("32", sales, bills, NoAmounts).Single(x => x.Id == id);
                var docs = Gstr3bRules.Documents(id, "32", sales, bills, null);
                Assert.Equal((line.Documents, line.Igst, line.Cgst), (docs.Count, docs.Sum(d => d.Igst), docs.Sum(d => d.Cgst)));
            }
            Assert.Equal("PI/13", Gstr3bRules.Documents("oth", "32", sales, bills, "/13").Single().VoucherNo);
        }

        private static List<Gstr3bPayDto> Pay(decimal[] sales, decimal[] credit, params Gstr3bAmountDto[] amounts) => Gstr3bRules.Pay(new List<Gstr3bLineDto>
        {
            new() { Id = "out", Igst = sales[0], Cgst = sales[1], Sgst = sales[2], Cess = sales[3] }, new() { Id = "net", Igst = credit[0], Cgst = credit[1], Sgst = credit[2], Cess = credit[3] },
            new() { Id = "rcm", Cgst = sales.Length > 4 ? sales[4] : 0, Sgst = sales.Length > 4 ? sales[4] : 0 },
        }, amounts);

        [Fact]
        public void The_credit_pays_the_tax_in_the_order_of_the_law()
        {
            string Cash(List<Gstr3bPayDto> p) => string.Join(" ", p.Select(x => x.Cash.ToString("0.##")));
            string Left(List<Gstr3bPayDto> p) => string.Join(" ", p.Select(x => x.Left.ToString("0.##")));

            var p = Pay(new[] { 100m, 90, 90, 0 }, new[] { 200m, 20, 60, 0 });          // IGST first, where the own credit is short
            Assert.Equal(("0 0 0 0", "0 0 0 0"), (Cash(p), Left(p)));
            Assert.Equal((100m, 70m, 30m), (p[0].ByIgst, p[1].ByIgst, p[2].ByIgst));
            p = Pay(new[] { 0m, 100, 100, 0 }, new[] { 150m, 80, 80, 0 });              // the IGST credit is used up before theirs
            Assert.Equal((0m, "0 0 0 0", 110m), (p[0].Left, Cash(p), p[1].Left + p[2].Left));
            Assert.Equal(150m, p[1].ByIgst + p[2].ByIgst);
            p = Pay(new[] { 100m, 50, 50, 0 }, new[] { 0m, 120, 60, 0 });               // CGST and SGST credit then pay IGST, never each other
            Assert.Equal(("20 0 0 0", "0 0 0 0"), (Cash(p), Left(p)));
            p = Pay(new[] { 0m, 0, 100, 0 }, new[] { 0m, 300, 10, 0 });
            Assert.Equal(("0 0 90 0", "0 300 0 0"), (Cash(p), Left(p)));
            p = Pay(new[] { 0m, 10, 10, 5, 7 }, new[] { 500m, 0, 0, 2 }, Typed(7, cgst: 3), Typed(8, cgst: 25, sgst: 25));   // cess only by cess; reverse charge, interest and fee in cash
            Assert.Equal("0 35 32 3", Cash(p));
            p = Pay(new[] { 0m, 0, 0, 0 }, new[] { -40m, 0, 0, 0 }, Typed(6, igst: 15));  // more taken back than there is
            Assert.Equal("25 0 0 0", Cash(p));
            p = Pay(new[] { -30m, 0, 0, 0 }, new[] { 5m, 0, 0, 0 });                    // more returned than sold
            Assert.Equal(("0 0 0 0", "35 0 0 0"), (Cash(p), Left(p)));
        }

        [Fact]
        public void The_credit_and_the_tax_always_balance()
        {
            var rnd = new Random(52);
            for (var n = 0; n < 3000; n++)
            {
                decimal[] N(int low) => Enumerable.Range(0, 4).Select(_ => Math.Round((decimal)rnd.Next(low, 50000) / 100, 2)).ToArray();
                var (s, c) = (N(-2000), N(-3000));
                var p = Pay(s, c, Typed(6, 10, 10, 10));
                Assert.Equal(p.Sum(x => x.OnSales) - p.Sum(x => x.Before + x.OfMonth), p.Sum(x => x.Cash) - p.Sum(x => x.Left));
                Assert.All(p, x => Assert.True(x.Cash >= 0 && x.Left >= 0 && x.Used >= 0));
                Assert.True(p[0].Left == 0 || p.Take(3).All(x => x.Cash == 0));                                              // no cash while IGST credit is left
                Assert.True(p[0].Left == 0 || p[1].ByCgst + p[2].BySgst + p[0].ByCgst + p[0].BySgst == 0);                    // and none of theirs used before it
                Assert.Equal((0m, 0m), (p[2].ByCgst, p[1].BySgst));
            }
        }

        [Fact]
        public void What_to_look_at()
        {
            List<Gstr1CheckDto> C(Gstr3bInwardRow[] b, int musts = 0, Gstr3bJournalRow[]? j = null, Gstr3bTaxDto? posted = null, Gstr3bAmountDto[]? a = null)
            {
                var lines = Gstr3bRules.Lines("32", new List<Gstr1Rules.Placed>(), b, a ?? NoAmounts);
                var t = -b.Where(x => x.ItcType != 3).Sum(x => (x.Kind == 2 ? -1 : 1) * x.Cgst);
                return Gstr3bRules.Checks(Own, musts, b, j ?? Array.Empty<Gstr3bJournalRow>(), lines, a ?? NoAmounts, posted ?? new() { Cgst = t, Sgst = t });
            }
            Assert.Empty(C(new[] { Buy(1, half: 90, gstin: Kerala), Buy(2, half: 9, gstin: Kerala, itc: 3) }));
            Assert.Empty(C(new[] { Buy(1, half: 90, gstin: Kerala) }, a: new[] { Typed(3, cgst: 5), Typed(4, cgst: 6), Typed(5, cgst: 7), Typed(1, igst: 8) }));   // what is typed is in no ledger
            foreach (var (b, text) in new[] { (Buy(1, half: 90), "has no GSTIN"), (Buy(1, half: 90, gstin: "32AAKCJ4821M1ZX"), "is wrong"), (Buy(1, half: 90, gstin: Own), "GSTIN of this return") })
            { var c = Assert.Single(C(new[] { b })); Assert.Contains(text, c.Text); Assert.Equal(("ledger", false), (c.Fix, c.MustCorrect)); }
            Assert.StartsWith("2 bills have", Assert.Single(C(new[] { Buy(1, half: 90, gstin: Kerala, refNo: ""), Buy(2, half: 90, gstin: Kerala, refNo: null) })).Text);
            var must = Assert.Single(C(Array.Empty<Gstr3bInwardRow>(), musts: 2));
            Assert.Equal((true, "gstr1"), (must.MustCorrect, must.Fix));
            var journal = Assert.Single(C(Array.Empty<Gstr3bInwardRow>(), j: new[] { new Gstr3bJournalRow { VoucherId = 5, VoucherTypeId = 5, VoucherNo = "JV/1", LedgerName = "CGST", Amount = -120 } }));
            Assert.Equal(("A journal on a GST ledger, 120.00 Dr: not in the return.", "journal"), (journal.Text, journal.Fix));
            Assert.Contains("differs from the return by 10.00", Assert.Single(C(new[] { Buy(1, half: 90, gstin: Kerala) }, posted: new() { Cgst = -80, Sgst = -90 })).Text);
        }

        [Fact]
        public void Typed_amounts_are_checked()
        {
            string? P(params Gstr3bAmountDto[] a) => Gstr3bRules.AmountsProblem(a);
            Assert.Null(P(Typed(1, igst: 10.55m, cess: 1), Typed(8, cgst: 25, sgst: 25)));
            Assert.Null(P());
            foreach (var bad in new[] { P(Typed(1, cgst: 1)), P(Typed(8, igst: 1)), P(Typed(3, cgst: -1)), P(Typed(3, cgst: 1.005m)), P(Typed(3, cgst: 10000000000m)), P(Typed(9, igst: 1)), P(Typed(2, 1), Typed(2, 1)), Gstr3bRules.AmountsProblem(null) }) Assert.NotNull(bad);
        }

        [Fact]
        public void The_scripts_only_add_and_the_page_needs_its_right()
        {
            var sql = Regex.Replace(Project(Script), @"DROP TABLE #v;|ALTER TABLE fin\.VoucherItem ADD ItcType TINYINT NULL;", "");
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bUSE\s+\[|\bALTER\s+(COLUMN|TABLE)\b", RegexOptions.IgnoreCase), sql);
            Assert.Contains($"(N'{FinanceGstr3bController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "139_Finance_Gstr3b_Menu.sql"));
            var rights = typeof(FinanceGstr3bController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly).ToDictionary(m => m.Name, m => m.GetCustomAttribute<MenuRightAttribute>()!);
            Assert.Equal(4, rights.Count);
            Assert.All(rights, r => Assert.Equal((FinanceGstr3bController.Menu, r.Key == "Amounts" ? MenuRightKind.Edit : MenuRightKind.View), (r.Value.MenuPath, r.Value.Right)));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        internal const string More = @"
ALTER TABLE fin.Item ADD ItcType TINYINT NOT NULL DEFAULT 1;
ALTER TABLE fin.Ledger ADD StateCode CHAR(2), SystemKey VARCHAR(20);
ALTER TABLE fin.Voucher ADD PartyRefNo NVARCHAR(50);
ALTER TABLE fin.BranchTransferReceiptLine ADD TaxIsCost BIT NOT NULL DEFAULT 0;
CREATE TABLE fin.Posting (PostingId INT IDENTITY PRIMARY KEY, VoucherId INT, LedgerId INT, Debit DECIMAL(18,2) DEFAULT 0, Credit DECIMAL(18,2) DEFAULT 0);";

        [Fact]
        public async Task On_a_real_database_the_purchases_of_every_branch_are_the_credit()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZG3_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                var second = G("33AABCZ1234F1Z");
                await Exec(cs, Gstr1Tests.Tables);
                await Exec(cs, More);
                await Exec(cs, $@"
INSERT INTO dbo.Locations VALUES (1, 7, N'Koratty', '{Own}', 1, 1), (2, 7, N'Aluva', '{Own}', 1, 1), (3, 7, N'Coimbatore', '{second}', 1, 1), (9, 8, N'Other tenant', '{Kerala}', 1, 1);
INSERT INTO dbo.UserLocationAccess VALUES (50, 1), (50, 2), (51, 1);
INSERT INTO fin.Unit VALUES (1, 'NOS', 1);
INSERT INTO fin.Item (ItemId, CompanyId, Kind, Name, BaseUnitId, HsnCode, Taxability, ItcType) VALUES (5, 7, 1, N'Relay', 1, '85364900', 1, 1), (6, 7, 1, N'Car', 1, '870322', 1, 3), (7, 7, 2, N'Freight', 1, '996511', 1, 1), (8, 7, 1, N'Pulses', 1, '071310', 2, 1);
INSERT INTO fin.Ledger (LedgerId, CompanyId, Name, GSTIN, GstRegType, StateCode, SystemKey) VALUES (40, 7, N'Joseph Textiles', '{Kerala}', 1, '32', NULL), (41, 7, N'Mary Thomas', NULL, 3, '32', NULL), (43, 7, N'Tamil Traders', '{Tamil}', 1, '33', NULL),
 (91, 7, N'CGST', NULL, NULL, NULL, 'CGST'), (92, 7, N'SGST', NULL, NULL, NULL, 'SGST'), (93, 7, N'IGST', NULL, NULL, NULL, 'IGST'), (94, 7, N'RCM payable', NULL, NULL, NULL, 'RCM_PAYABLE'), (95, 7, N'Purchases', NULL, NULL, NULL, NULL);
INSERT INTO fin.VoucherSeries VALUES (11, N'Main');
INSERT INTO fin.Voucher (VoucherId, CompanyId, LocationId, VoucherTypeId, SeriesId, SeqNo, VoucherNo, VoucherDate, Status, PartyLedgerId, Amount, PlaceOfSupply, GstDocKind, IsReverseCharge, PartyRefNo) VALUES
 (1, 7, 1, 1, 11, 1, N'SI/1', '2026-12-02', 1, 40, 2360, '32', 1, 0, NULL), (2, 7, 1, 2, 12, 1, N'PI/1', '2026-12-03', 1, 40, 1180, '32', NULL, 0, N'JT-1'), (3, 7, 2, 2, 12, 2, N'PI/2', '2026-12-04', 1, 43, 590, '32', NULL, 0, N'TT-9'),
 (4, 7, 1, 2, 12, 3, N'PI/3', '2026-12-05', 1, 40, 354, '32', NULL, 0, N'JT-2'), (5, 7, 1, 2, 12, 4, N'PI/4', '2026-12-06', 1, 41, 300.05, '32', NULL, 1, NULL), (6, 7, 1, 8, 13, 1, N'DN/1', '2026-12-07', 1, 40, 118, '32', NULL, 0, NULL),
 (7, 7, 1, 5, 14, 1, N'JV/1', '2026-12-08', 1, NULL, 50, NULL, NULL, NULL, NULL), (8, 7, 1, 2, 12, 5, N'PI/5', '2026-12-09', 3, 40, 999, '32', NULL, 0, NULL), (9, 7, 3, 15, 15, 1, N'BTO/1', '2026-12-10', 1, NULL, 118, '32', 1, NULL, NULL),
 (10, 7, 1, 16, 16, 1, N'BTI/1', '2026-12-11', 1, NULL, 118, NULL, NULL, NULL, NULL), (11, 7, 1, 2, 12, 6, N'PI/6', '2026-12-12', 1, 41, 80, '32', NULL, 0, NULL), (12, 7, 1, 2, 12, 7, N'PI/7', '2026-11-12', 1, 40, 1180, '32', NULL, 0, N'JT-0'),
 (13, 8, 9, 2, 12, 1, N'X/1', '2026-12-03', 1, 40, 1180, '32', NULL, 0, NULL);
INSERT INTO fin.VoucherItem (VoucherItemId, VoucherId, ItemId, Qty, Factor, Taxable, GstRate, Cgst, Sgst, Igst, Cess, SourceItemId) VALUES
 (1, 1, 5, 1, 1, 2000, 18, 180, 180, 0, 0, NULL), (2, 2, 5, 10, 1, 1000, 18, 90, 90, 0, 0, NULL), (3, 3, 5, 5, 1, 500, 18, 0, 0, 90, 0, NULL), (4, 4, 6, 1, 1, 300, 18, 27, 27, 0, 0, NULL),
 (5, 5, 7, 1, 1, 100, 5, 0, 0, 0, 0, NULL), (6, 5, 7, 1, 1, 200.05, 5, 0, 0, 0, 0, NULL), (7, 6, 5, 1, 1, 100, 18, 9, 9, 0, 0, 2), (8, 8, 5, 1, 1, 847, 18, 76, 76, 0, 0, NULL), (11, 11, 5, 1, 1, 80, 18, 0, 0, 0, 0, NULL),
 (12, 12, 5, 1, 1, 1000, 18, 90, 90, 0, 0, NULL), (13, 13, 5, 1, 1, 1000, 18, 90, 90, 0, 0, NULL);
INSERT INTO fin.VoucherGst (VoucherId, CompanyId, LocationId, HsnCode, GstRate, CessPercent, IsReverseCharge, Qty, Taxable, Cgst, Sgst, Igst, Cess) VALUES (5, 7, 1, '996511', 5, 0, 1, 2, 300.05, 7.51, 7.51, 0, 0);
INSERT INTO fin.BranchTransfer VALUES (9, 1, 2, '{second}', '{Own}');
INSERT INTO fin.BranchTransferLine VALUES (1, 9, 5, 1, 100, '85364900', 18, 0, 0, 18, 0);
INSERT INTO fin.BranchTransferReceipt VALUES (10, 9, 1);
INSERT INTO fin.BranchTransferReceiptLine VALUES (10, 1, 1, 1, 100, 0, 0, 18, 0, 0);
INSERT INTO fin.Posting (VoucherId, LedgerId, Debit, Credit) VALUES (1, 91, 0, 180), (1, 92, 0, 180), (2, 91, 90, 0), (2, 92, 90, 0), (3, 93, 90, 0), (4, 95, 354, 0), (5, 91, 7.51, 0), (5, 92, 7.51, 0), (5, 94, 0, 15.02), (6, 91, 0, 9), (6, 92, 0, 9),
 (7, 91, 50, 0), (10, 93, 18, 0), (12, 91, 90, 0);");
                await Exec(cs, Project("119_Finance_Gstr1.sql"));
                await Exec(cs, Project(Script));
                await Exec(cs, Project(Script));

                var help = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var svc = new FinanceGstr3bService(help, new FinanceGstr1Service(help, DispatchProxy.Create<IFinanceHsnService, Gstr1Tests.HsnNames>()));
                Gstr1Caller all = new(7, 1, 50, false), one = new(7, 1, 51, false);
                Gstr1QueryDto Q(string? section = null, int ym = 202612, bool quarter = false, string? search = null) => new() { Ym = ym, Section = section, Quarter = quarter, Search = search };

                var r = (await svc.Return(all, Q())).Data!;
                Gstr3bLineDto L(string id) => r.Lines.Single(l => l.Id == id);
                Assert.Equal((2000m, 180m), (L("out").Taxable, L("out").Cgst));
                Assert.Equal((300.05m, 7.51m, 7.51m), (L("rcm").Taxable, L("rcm").Cgst, L("isrc").Cgst));                    // the shares of the lines add up to the summary
                Assert.Equal((108m, 90 + 27 - 9m, 5), (L("oth").Igst, L("oth").Cgst, L("oth").Documents));                    // both branches, the transfer, the return
                Assert.Equal((-27m, 108m, 88.51m), (L("rev1").Cgst, L("net").Igst, L("net").Cgst));
                Assert.Equal(80m, r.OutsidePurchases);
                Assert.Equal(new[] { "A journal on a GST ledger, 50.00 Dr: not in the return." }, r.Checks.Select(c => c.Text));  // and the ledgers agree
                Assert.Equal((0m, 0m, 0m), (r.Pay[0].Cash, r.Pay[0].Left, r.Pay[1].ByCgst + r.Pay[2].BySgst - r.Pay[1].Used - r.Pay[2].Used));
                Assert.Equal(90.00m, r.Pay.Sum(p => p.Cash));                                                                // 360 - 108 - 177.02 + 15.02

                var docs = (await svc.Documents(all, Q("oth"))).Data!;
                Assert.Equal(new[] { ("PI/1", "JT-1"), ("PI/2", "TT-9"), ("PI/3", "JT-2"), ("DN/1", null), ("BTI/1", (string?)null) }, docs.Rows.Select(d => (d.VoucherNo, d.PartyRefNo)));
                Assert.Equal((9, 108m, 108m), (docs.Rows[4].TransferId, docs.Total.Igst, docs.Total.Cgst));
                Assert.Equal("PI/2", (await svc.Documents(all, Q("oth", search: "TT-9"))).Data!.Rows.Single().VoucherNo);
                Assert.False((await svc.Documents(all, Q("x"))).Success);

                // ── who may see it ─────
                Assert.Contains("Aluva", (await svc.Return(one, Q())).Message);
                Gstr3bAmountsDto A(string gstin, bool quarter, params Gstr3bAmountDto[] a) => new() { Gstin = gstin, Ym = 202612, Quarter = quarter, Amounts = a.ToList() };
                Assert.False((await svc.SaveAmounts(one, 5, A(Own, false, Typed(1, 5)))).Success);
                Assert.False((await svc.SaveAmounts(all, 5, A(Kerala, false, Typed(1, 5)))).Success);                          // another tenant's
                Assert.False((await svc.SaveAmounts(all, 5, A(second, false, Typed(1, 5)))).Success);

                // ── the typed amounts: kept with the period, all at once ─────
                var left = (await svc.LeftBefore(all, Q())).Data!;
                Assert.Equal((0m, 90m, 90m), (left.Igst, left.Cgst, left.Sgst));                                              // November: one bill, no sale
                Assert.True((await svc.SaveAmounts(all, 5, A(Own, false, Typed(6, 0, left.Cgst, left.Sgst), Typed(7, 0, 4, 4)))).Success);
                r = (await svc.Return(all, Q())).Data!;
                Assert.Equal((90m, 2, 23.02m), (r.Pay[1].Before, r.Amounts.Count, r.Pay.Sum(p => p.Cash)));                    // only reverse charge and interest
                Assert.True((await svc.SaveAmounts(all, 5, A(Own, false, Typed(6, 0, 1, 1)))).Success);
                Assert.Equal(1m, Assert.Single((await svc.Return(all, Q())).Data!.Amounts).Cgst);
                Assert.Empty((await svc.Return(all, Q(quarter: true))).Data!.Amounts);                                        // the quarter has its own
                Assert.True((await svc.SaveAmounts(all, 5, new() { Gstin = Own, Ym = 202610, Quarter = true, Amounts = { Typed(7, 9) } })).Success);
                Assert.Equal(9m, Assert.Single((await svc.Return(all, Q(ym: 202611, quarter: true))).Data!.Amounts).Igst);
                Assert.True((await svc.SaveAmounts(all, 5, A(Own, false))).Success);
                Assert.Empty((await svc.Return(all, Q())).Data!.Amounts);

                // ── the credit type is kept with the bill: changing the item changes no old bill ─────
                await Exec(cs, "EXEC fin.sp_VoucherGst_Write 7, 2, '32', 0, NULL, N'[]'; EXEC fin.sp_VoucherGst_Write 7, 4, '32', 0, NULL, N'[]'; UPDATE fin.Item SET ItcType = 3 WHERE ItemId = 5; UPDATE fin.Item SET ItcType = 1 WHERE ItemId = 6; EXEC fin.sp_VoucherGst_Write 7, 6, '32', 0, NULL, N'[]';");
                r = (await svc.Return(all, Q())).Data!;
                Assert.Equal((-27m, -90m), (L("rev1").Cgst, L("rev1").Igst));                                                 // the return as its bill; the bill that kept nothing takes the item of today
                Assert.Contains(r.Checks, c => c.Text.StartsWith("IGST: the IGST ledger differs from the return by 90.00"));
                // a branch that may not take credit
                await Exec(cs, "UPDATE dbo.Locations SET GstRegType = 2 WHERE LocationId = 9; UPDATE fin.Item SET CompanyId = 8 WHERE ItemId = 7; EXEC fin.sp_VoucherGst_Write 8, 13, '32', 0, NULL, N'[]'; IF (SELECT ItcType FROM fin.VoucherItem WHERE VoucherItemId = 13) <> 3 THROW 50000, 'credit kept', 1;");
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
