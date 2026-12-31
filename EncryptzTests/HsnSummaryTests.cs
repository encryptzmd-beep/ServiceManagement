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
    /// <summary>Finance › GST &amp; TDS › HSN Summary (page 54; ProjectDB 129, MainDB 141).</summary>
    public class HsnSummaryTests
    {
        private const string Script = "129_Finance_Hsn_Summary.sql";
        private static string G(string first14) => first14 + FinanceRules.GstinCheckChar(first14);
        private static readonly string Own = G("32AABCZ1234F1Z"), Kerala = G("32AAKCJ4821M1Z"), Tamil = G("33AAACJ4521K1Z");

        private static Gstr1DocRow Doc(int id, string? gstin = null, int kind = 1) => new() { VoucherId = id, VoucherTypeId = kind == 2 ? 7 : 1, Kind = kind, VoucherNo = $"SI/{id}", VoucherDate = new(2026, 12, 5), Gstin = gstin, PlaceOfSupply = "32", GstDocKind = 1, LocationId = 1, BranchName = "Koratty" };
        private static Gstr1LineRow Line(int id, string? hsn = "85364900", decimal taxable = 1000, decimal qty = 2, decimal rate = 18, string item = "Relay")
            => new() { VoucherId = id, ItemId = item.Length, HsnCode = hsn, ItemName = item, ItemKind = 1, Taxability = 1, GstRate = rate, Uqc = "NOS", Qty = qty, Taxable = taxable, Cgst = taxable * rate / 200, Sgst = taxable * rate / 200 };
        private static HsnInwardRow Buy(int id, decimal taxable = 1000, decimal half = 90, string? hsn = "85364900", int kind = 1, bool rcm = false, int taxability = 1, decimal rate = 18)
            => new() { VoucherId = id, VoucherTypeId = kind == 2 ? 8 : 2, Kind = kind, VoucherNo = $"PI/{id}", VoucherDate = new(2026, 12, 6), LocationId = 1, BranchName = "Koratty", PartyName = "Joseph Textiles", PartyRefNo = $"JT-{id}", ItemId = 5, ItemName = "Relay", HsnCode = hsn, Taxability = taxability, GstRate = rate, IsReverseCharge = rcm, Uqc = "NOS", Qty = 1, Taxable = taxable, Cgst = half, Sgst = half };

        [Fact]
        public void Sales_are_the_figures_of_table_12_of_GSTR_1()
        {
            var placed = Gstr1Rules.Place(new[] { Doc(1, Kerala), Doc(2), Doc(3, Kerala, 2), Doc(4) },
                new[] { Line(1), Line(1, "998719", 500), Line(2, taxable: 300), Line(3, taxable: 200, qty: 1), Line(4, "84151010", 700, rate: 28, item: "Split AC") }, "32");
            var rows = HsnSummaryRules.Rows(HsnSummaryRules.Sales(placed), 0, true);
            Assert.Equal(Gstr1Rules.Hsn(placed, new Dictionary<string, string>()).Select(h => (h.Registered, h.HsnCode, h.Rate, h.Uqc, h.Qty, h.Taxable, h.Cgst)).OrderBy(x => x.ToString()),
                rows.Select(h => (h.Registered == true, h.HsnCode, h.Rate, h.Uqc, h.Qty, h.Taxable, h.Cgst)).OrderBy(x => x.ToString()));
            var relay = HsnSummaryRules.Rows(HsnSummaryRules.Sales(placed), 0, false).Single(r => r.HsnCode == "85364900");
            Assert.Equal((null, 1100m, 3m, 3), ((bool?)relay.Registered, relay.Taxable, relay.Qty, relay.Documents));          // the credit note is taken off
        }

        [Fact]
        public void Codes_are_shortened_and_items_without_a_code_come_first()
        {
            var lines = HsnSummaryRules.Purchases(new[] { Buy(1), Buy(2, hsn: "85365090"), Buy(3, hsn: null), Buy(4, 100, 9, kind: 2), Buy(5, 50, 4.5m, "998719", rcm: true) }).ToList();
            string S(int digits) => string.Join(" ", HsnSummaryRules.Rows(lines, digits, false).Select(r => $"{r.HsnCode}:{r.Taxable:0}{(r.ReverseCharge ? "rc" : "")}"));
            Assert.Equal(":1000 85364900:900 85365090:1000 998719:50rc", S(0));
            Assert.Equal(":1000 8536:1900 9987:50rc", S(4));
            Assert.Equal(":1000 853649:900 853650:1000 998719:50rc", S(6));
            Assert.Equal((2950m, 5), (HsnSummaryRules.Total(lines).Taxable, HsnSummaryRules.Total(lines).Documents));
            Assert.Equal("Relay", HsnSummaryRules.Rows(lines, 4, false)[0].Description);
            Assert.False(HsnSummaryRules.DigitsRight(2));
        }

        [Fact]
        public void A_code_bought_with_and_without_GST_is_told()
        {
            var lines = HsnSummaryRules.Purchases(new[] { Buy(1), Buy(2, 32500, 0), Buy(3, 50, 0, taxability: 2), Buy(4, 10, 0, "071310") }).ToList();
            var w = Assert.Single(HsnSummaryRules.WithoutTax(lines, 0));
            Assert.Equal(("85364900", 18m, 1, 32500m), (w.HsnCode, w.Rate, w.Documents, w.Taxable));                          // not the exempt line, not a code never taxed
            var q = new HsnSummaryQueryDto { Purchases = true, Code = "85364900", Rate = 0, Uqc = "NOS" };
            Assert.Equal(new[] { "JT-2", "JT-3" }, HsnSummaryRules.Documents(lines, q).Select(d => d.RefNo));
            q.Search = "jt-3";
            Assert.Equal("PI/3", Assert.Single(HsnSummaryRules.Documents(lines, q)).VoucherNo);
        }

        [Fact]
        public void The_period()
        {
            var today = new DateTime(2026, 12, 31);
            Assert.Equal((new DateTime(2026, 11, 1), new DateTime(2026, 11, 30), null), HsnSummaryRules.Period(null, null, today));
            Assert.Null(HsnSummaryRules.Period(new(2026, 4, 1), new(2027, 3, 31), today).Problem);
            Assert.NotNull(HsnSummaryRules.Period(new(2026, 4, 2), new(2026, 4, 1), today).Problem);
            Assert.NotNull(HsnSummaryRules.Period(new(2026, 4, 2), null, today).Problem);
            Assert.NotNull(HsnSummaryRules.Period(new(2020, 4, 1), new(2026, 4, 1), today).Problem);
        }

        [Fact]
        public void The_script_only_adds_and_the_page_needs_its_right()
        {
            var sql = Regex.Replace(Project(Script), @"DROP TABLE #v", "");
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bDELETE\b|\bUPDATE\b|\bUSE\s+\[|\bALTER\s+(COLUMN|TABLE)\b", RegexOptions.IgnoreCase), sql);
            Assert.Contains($"(N'{FinanceHsnSummaryController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "141_Finance_Hsn_Summary_Menu.sql"));
            var m = typeof(FinanceHsnSummaryController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly).Select(x => x.GetCustomAttribute<MenuRightAttribute>()).ToList();
            Assert.Equal(2, m.Count);
            Assert.All(m, r => Assert.Equal((FinanceHsnSummaryController.Menu, MenuRightKind.View), (r!.MenuPath, r.Right)));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_it_agrees_with_GSTR_1_and_GSTR_3B()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZHS_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                var second = G("33AABCZ1234F1Z");
                await Exec(cs, Gstr1Tests.Tables);
                await Exec(cs, Gstr3bTests.More);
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
                await Exec(cs, "UPDATE fin.VoucherItem SET Qty = 10 WHERE VoucherItemId = 1; INSERT INTO fin.Unit VALUES (2, 'KGS', 50); INSERT INTO fin.ItemUnit (ItemId, UnitId, Factor) VALUES (5, 2, 2); UPDATE fin.Item SET ReportUnitId = 2 WHERE ItemId = 5;");
                foreach (var s in new[] { "119_Finance_Gstr1.sql", "120_Finance_Gstr3b.sql", Script, Script }) await Exec(cs, Project(s));

                var help = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var hsn = DispatchProxy.Create<IFinanceHsnService, Gstr1Tests.HsnNames>();
                var gstr1 = new FinanceGstr1Service(help, hsn);
                var svc = new FinanceHsnSummaryService(help, gstr1, hsn);
                Gstr1Caller all = new(7, 1, 50, false), one = new(7, 1, 51, false);
                HsnSummaryQueryDto Q(bool purchases = false, int branch = 0, int digits = 0, string? gstin = null) => new() { From = new(2026, 12, 1), To = new(2026, 12, 31), Purchases = purchases, LocationId = branch, Digits = digits, Gstin = gstin };

                // ── sales: table 12 of GSTR-1 ─────
                var sales = (await svc.Summary(all, Q())).Data!;
                var ret = (await gstr1.Return(all, new() { Ym = 202612 })).Data!;
                Assert.Equal(ret.Hsn.Select(h => (h.HsnCode, h.Qty, h.Uqc, h.Taxable, h.Cgst)), sales.Rows.Select(h => (h.HsnCode, h.Qty, h.Uqc, h.Taxable, h.Cgst)));
                Assert.Equal(("KGS", 250m, "Name of 85364900"), (sales.Rows[0].Uqc, sales.Rows[0].Qty, sales.Rows[0].Description));   // 10 = 5 of the unit of the returns, 50 each

                // ── purchases: GSTR-3B, input tax credit and the purchases outside it ─────
                var buy = (await svc.Summary(all, Q(true))).Data!;
                var g3 = (await new FinanceGstr3bService(help, gstr1).Return(all, new() { Ym = 202612 })).Data!;
                Gstr3bLineDto L(string id) => g3.Lines.Single(l => l.Id == id);
                Assert.Equal((L("oth").Igst + L("isrc").Igst, L("oth").Cgst + L("isrc").Cgst, L("oth").Sgst + L("isrc").Sgst), (buy.Total.Igst, buy.Total.Cgst, buy.Total.Sgst));
                Assert.Equal((2180.05m, 80m), (buy.Total.Taxable, g3.OutsidePurchases));                                      // GSTR-3B gives no taxable value of the credit
                Assert.Equal(new[] { ("85364900", 0m, 80m, false), ("85364900", 18m, 1500m, false), ("870322", 18m, 300m, false), ("996511", 5m, 300.05m, true) }, buy.Rows.Select(r => (r.HsnCode, r.Rate, r.Taxable, r.ReverseCharge)));
                Assert.Equal((7.51m, "NA", 0m), (buy.Rows[3].Cgst, buy.Rows[3].Uqc, buy.Rows[3].Qty));
                Assert.Equal(15 * 25m, buy.Rows[1].Qty);                                                                      // 10 + 5 - 1 + 1 pieces
                Assert.Equal(("85364900", 1, 80m), (buy.WithoutTax.Single().HsnCode, buy.WithoutTax.Single().Documents, buy.WithoutTax.Single().Taxable));
                Assert.Equal(new[] { "8536", "8536", "8703", "9965" }, (await svc.Summary(all, Q(true, digits: 4))).Data!.Rows.Select(r => r.HsnCode));

                // ── the documents of a row ─────
                var q = Q(true); (q.Code, q.Rate, q.Uqc) = ("85364900", 18, "KGS");
                var docs = (await svc.Documents(all, q)).Data!;
                Assert.Equal(new[] { ("PI/1", 1000m, "JT-1", null), ("PI/2", 500m, "TT-9", null), ("DN/1", -100m, null, null), ("BTI/1", 100m, (string?)null, (int?)9) }, docs.Rows.Select(d => (d.VoucherNo, d.Taxable, d.RefNo, d.TransferId)));
                Assert.Equal((buy.Rows[1].Taxable, buy.Rows[1].Qty, "Coimbatore"), (docs.Total.Taxable, docs.Total.Qty, docs.Rows[3].PartyName));
                Assert.False((await svc.Documents(all, Q(true))).Success);

                // ── branches ─────
                Assert.Equal(500m, (await svc.Summary(all, Q(true, 2))).Data!.Total.Taxable);
                var mine = (await svc.Summary(one, Q(true))).Data!;                                                          // all asked: the own branch only
                Assert.Equal((false, 1, buy.Total.Taxable - 500m, "Koratty"), (mine.MayAll, mine.ShownLocationId, mine.Total.Taxable, mine.Branches.Single().Name));
                Assert.False((await svc.Summary(one, Q(true, 2))).Success);
                Assert.DoesNotContain((await svc.Documents(one, q)).Data!.Rows, d => d.LocationId != 1);
                Assert.False((await svc.Summary(all, Q(gstin: Kerala))).Success);                                            // another tenant's
                Assert.False((await svc.Summary(one, Q(gstin: second))).Success);

                // ── any dates ─────
                Assert.Equal(1000m, (await svc.Summary(all, new() { From = new(2026, 11, 12), To = new(2026, 11, 12), Purchases = true })).Data!.Total.Taxable);
                Assert.False((await svc.Summary(all, new() { From = new(2026, 12, 2), To = new(2026, 12, 1) })).Success);
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
