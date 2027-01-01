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
    /// <summary>Finance › GST &amp; TDS › Filed Returns (page 53; ProjectDB 121, MainDB 140).</summary>
    public class GstFiledTests
    {
        private const string Script = "121_Finance_Gst_Filed.sql";
        private static string G(string first14) => first14 + FinanceRules.GstinCheckChar(first14);
        private static readonly string Own = G("32AABCZ1234F1Z"), Kerala = G("32AAKCJ4821M1Z"), Tamil = G("33AAACJ4521K1Z");

        private static List<Gstr1Rules.Placed> Sale(int id, decimal taxable = 1000, string? gstin = null, string pos = "32", string hsn = "84151010", int kind = 1, string? bill = null, string? no = null, int day = 5, bool inter = false) => Gstr1Rules.Place(
            new[] { new Gstr1DocRow { VoucherId = id, VoucherTypeId = kind == 2 ? 7 : 1, Kind = kind, VoucherNo = no ?? $"SI/{id}", VoucherDate = new(2026, 11, day), Gstin = gstin, PlaceOfSupply = pos, Amount = taxable * 1.18m, GstDocKind = 1, LocationId = 1, BranchName = "Koratty", PortCode = bill == null ? null : "INCOK1", BillNo = bill } },
            new[] { new Gstr1LineRow { VoucherId = id, HsnCode = hsn, ItemName = "Split AC", ItemKind = 1, Taxability = 1, GstRate = 18, Uqc = "NOS", Qty = 1, Taxable = taxable, Igst = inter ? taxable * .18m : 0, Cgst = inter ? 0 : taxable * .09m, Sgst = inter ? 0 : taxable * .09m } }, "32").ToList();
        private static Gstr3bInwardRow Buy(int id, decimal taxable = 1000, string? gstin = null, int kind = 1, int itc = 1)
            => new() { VoucherId = id, VoucherTypeId = kind == 2 ? 8 : 2, Kind = kind, VoucherNo = $"PI/{id}", VoucherDate = new(2026, 11, 6), LocationId = 1, BranchName = "Koratty", PartyName = "Joseph Textiles", Gstin = gstin ?? Kerala, ItemKind = 1, Taxability = 1, ItcType = itc, Taxable = taxable, Cgst = taxable * .09m, Sgst = taxable * .09m };
        private static List<GstFiledDocRow> D1(params List<Gstr1Rules.Placed>[] s) => GstFiledRules.Docs1(s.SelectMany(x => x).ToList());
        private static List<GstFiledDocRow> D3(List<Gstr1Rules.Placed>? s, params Gstr3bInwardRow[] p) => GstFiledRules.Docs3("32", s ?? new(), p);

        [Fact]
        public void Only_what_the_return_holds_is_a_difference()
        {
            Assert.Empty(GstFiledRules.Compare(D1(Sale(1), Sale(2, gstin: Kerala)), D1(Sale(2, gstin: Kerala), Sale(1))));
            var d = Assert.Single(GstFiledRules.Compare(D1(Sale(1, gstin: Kerala)), D1(Sale(1, 1200, Kerala))));
            Assert.Equal((GstFiledRules.Changed, 200m, 36m, "Taxable 1,000.00, now 1,200.00. GST 180.00, now 216.00."), (d.What, d.Taxable, d.Tax, d.Text));
            Assert.StartsWith("Taxable 1,000.00, now 12,34,567.00.", Assert.Single(GstFiledRules.Compare(D1(Sale(1)), D1(Sale(1, 1234567)))).Text);
            foreach (var (now, text) in new[] { (Sale(1, gstin: Kerala), $"GSTIN none, now {Kerala}"), (Sale(1, hsn: "84181000"), "HSN 84151010, now 84181000"), (Sale(1, no: "SI/9"), "Number SI/1, now SI/9"), (Sale(1, day: 9), "Date 05-11-2026, now 09-11-2026"), (Sale(1, bill: "4471"), "Shipping bill added"), (Sale(1, pos: "33", inter: true), "IGST in place of CGST") })
                Assert.Contains(text, Assert.Single(GstFiledRules.Compare(D1(Sale(1)), D1(now))).Text);
            // the GSTIN and the HSN of a customer are in GSTR-1 only
            Assert.Empty(GstFiledRules.Compare(D3(Sale(1)), D3(Sale(1, gstin: Kerala, hsn: "84181000"))));
            Assert.Equal(-180m, Assert.Single(GstFiledRules.Compare(D3(null, Buy(4), Buy(5, kind: 2)), D3(null, Buy(5, kind: 2)))).Tax);
            Assert.Contains("Another table, line or rate", Assert.Single(GstFiledRules.Compare(D3(null, Buy(4)), D3(null, Buy(4, itc: 3)))).Text);
            var gone = D1(Sale(1)); gone[0].IsGone = true;                                          // reported as cancelled, and there again
            Assert.Equal(GstFiledRules.Added, Assert.Single(GstFiledRules.Compare(gone, D1(Sale(1)))).What);
            Assert.Empty(GstFiledRules.Compare(gone, new List<GstFiledDocRow>()));
        }

        [Fact]
        public void Where_a_change_goes()
        {
            string W(int[] returns, List<GstFiledDocRow> was, List<GstFiledDocRow> now, bool open = false, int year = 2026) => GstFiledRules.Goes(returns, Assert.Single(GstFiledRules.Compare(was, now)), open, new DateTime(year, 11, 30));
            var none = new List<GstFiledDocRow>();
            int[] both = { 1, 3 }, only1 = { 1 }, only3 = { 3 };
            Assert.Equal("GSTR-1 of a later month: with its own date (4A), and its GSTR-3B.", W(both, none, D1(Sale(1, gstin: Kerala))));
            Assert.Equal("GSTR-1 of a later month: amended (9A).", W(only1, D1(Sale(1, gstin: Kerala)), D1(Sale(1, gstin: Tamil))));
            Assert.Equal("GSTR-1 of a later month: amended to 0 (9A), and its GSTR-3B.", W(both, D1(Sale(1, gstin: Kerala)), none));
            Assert.Contains("(10)", W(both, D1(Sale(1)), D1(Sale(1, 900))));
            Assert.Contains("(10)", W(both, none, D1(Sale(1))));
            Assert.Contains("(9C)", W(both, D1(Sale(1, gstin: Kerala, kind: 2)), none));
            Assert.StartsWith("GSTR-1A of the same period, or GSTR-1", W(both, D1(Sale(1)), none, open: true));
            Assert.StartsWith("GSTR-1 of", W(both, D1(Sale(1)), none, open: true, year: 2023));      // before there was a GSTR-1A
            Assert.EndsWith("take the credit there.", W(only3, none, D3(null, Buy(4))));
            Assert.EndsWith("give the credit back.", W(only3, D3(null, Buy(4)), none));
            Assert.EndsWith("the tax on sales.", W(only3, D3(Sale(1)), none));
            Assert.True(GstFiledRules.IsPurchase(new() { VoucherTypeId = 16, Detail = "oth=1.00" }));
            foreach (var sale in new[] { "out=1.00", "zero=1", "out+pos-u-33=5", "cdnr@18=1" }) Assert.False(GstFiledRules.IsPurchase(new() { VoucherTypeId = 16, Detail = sale }));
        }

        [Fact]
        public void The_periods_of_a_year()
        {
            GstFiledDto F(int type, int from, int to, bool quarter = false) => new() { FiledId = from * 10 + type, ReturnType = type, FromDate = new(2026, from, 1), ToDate = new DateTime(2026, to, 1).AddMonths(1).AddDays(-1), IsQuarter = quarter };
            var p = GstFiledRules.Periods(2026, false, new(2026, 12, 30), "32", new[] { F(1, 11, 11), F(3, 7, 9, true) });
            Assert.Equal((9, 202612, false, true), (p.Count, p[0].Ym, p[0].Over, p[1].Over));
            Assert.Equal((111, new DateTime(2026, 12, 11), new DateTime(2026, 12, 20)), (p[1].Gstr1!.FiledId, p[1].Due1, p[1].Due3));
            Assert.True(p.Single(x => x.Ym == 202608).Gstr3b!.IsQuarter);
            p = GstFiledRules.Periods(2026, true, new(2026, 12, 30), "32", new[] { F(1, 11, 11) });
            Assert.Equal((3, 202612, 111, new DateTime(2027, 1, 13), new DateTime(2027, 1, 22)), (p.Count, p[0].Ym, p[0].Gstr1!.FiledId, p[0].Due1, p[0].Due3));
            Assert.Equal(24, GstFiledRules.Due(3, new(2026, 12, 31), true, "07").Day);
            Assert.Equal((12, new DateTime(2026, 11, 30)), (GstFiledRules.Periods(2025, false, new(2026, 12, 30), "32", Array.Empty<GstFiledDto>()).Count, GstFiledRules.LastDay(2025)));
        }

        [Fact]
        public void What_may_be_saved()
        {
            var today = new DateTime(2026, 12, 30);
            string? M(int ym = 202611, string on = "2026-12-11", string? arn = null, int type = 1, bool quarter = false) => GstFiledRules.MarkProblem(new() { ReturnType = type, Ym = ym, Quarter = quarter, FiledOn = DateTime.Parse(on), Arn = arn }, today);
            Assert.Null(M());
            Assert.Null(M(arn: " AA3212260098231 "));
            foreach (var (bad, text) in new[] { (M(202612), "not over"), (M(202611, quarter: true), "not over"), (M(on: "2026-11-30"), "after the period"), (M(on: "2026-12-31"), "after today"), (M(arn: "AA32"), "15 letters"), (M(type: 2), "GSTR-1 or GSTR-3B"), (M(13), "month") }) Assert.Contains(text, bad);
            Assert.NotNull(GstFiledRules.UndoProblem(new() { FiledId = 1, Reason = " " }));
            Assert.Null(GstFiledRules.ReportProblem(202611, null, new(2026, 11, 1), today));         // GSTR-1A: the same period
            Assert.NotNull(GstFiledRules.ReportProblem(202610, null, new(2026, 11, 1), today));
            Assert.NotNull(GstFiledRules.ReportProblem(202701, null, new(2026, 11, 1), today));
            Assert.Equal((2, 884), (GstFiledRules.ReadKey("12,13:884")!.Value.Filed.Count, GstFiledRules.ReadKey("12,13:884")!.Value.Voucher));
            foreach (var k in new[] { null, "", "1", "1,2,3:4", "a:1", "1:2;" }) Assert.Null(GstFiledRules.ReadKey(k));
            Assert.Null(GstFiledRules.Question(Array.Empty<GstFiledAskRow>(), false));
            GstFiledAskRow A(int type) => new() { ReturnType = type, FromDate = new(2026, 11, 1), ToDate = new(2026, 11, 30), VoucherNo = "SI/1", VoucherDate = new(2026, 11, 5) };
            Assert.StartsWith("GSTR-1 and GSTR-3B of November 2026 are filed. SI/1 is of 05-11-2026. Cancel it all the same?", GstFiledRules.Question(new[] { A(1), A(3) }, true));
        }

        [Fact]
        public void The_script_only_adds_and_the_page_needs_its_right()
        {
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bDELETE\b|\bUSE\s+\[|\bALTER\s+(COLUMN|TABLE)\b", RegexOptions.IgnoreCase), Project(Script));
            Assert.Contains($"(N'{FinanceGstFiledController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "140_Finance_Gst_Filed_Menu.sql"));
            var m = typeof(FinanceGstFiledController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly).ToDictionary(x => x.Name, x => x.GetCustomAttribute<MenuRightAttribute>());
            Assert.Null(m["Ask"]);                                                                     // whoever saves a voucher is asked
            m.Remove("Ask");
            Assert.Equal(6, m.Count);
            Assert.All(m, r => Assert.Equal((FinanceGstFiledController.Menu, r.Key is "Year" or "Status" ? MenuRightKind.View : MenuRightKind.Edit), (r.Value!.MenuPath, r.Value.Right)));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        internal const string Audit = @"
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(100));
ALTER TABLE fin.Voucher ADD CreatedAt DATETIME2(0) NOT NULL DEFAULT '2026-11-20', CreatedBy INT DEFAULT 5, ModifiedAt DATETIME2(0), ModifiedBy INT, CancelledAt DATETIME2(0), CancelledBy INT;
ALTER TABLE fin.Ledger ADD ModifiedAt DATETIME2(0);
ALTER TABLE fin.Item ADD ModifiedAt DATETIME2(0);
ALTER TABLE fin.BranchTransfer ADD CompanyId INT;
CREATE TABLE fin.MasterAudit (AuditId INT IDENTITY PRIMARY KEY, CompanyId INT, EntityName VARCHAR(40), EntityId INT, Action CHAR(1), Changes NVARCHAR(MAX));
GO
CREATE PROCEDURE fin.sp_MasterAudit_Write @CompanyId INT, @EntityName VARCHAR(40), @EntityId INT, @Action CHAR(1), @Changes NVARCHAR(MAX), @UserId INT, @Ip VARCHAR(45) = NULL AS
INSERT INTO fin.MasterAudit (CompanyId, EntityName, EntityId, Action, Changes) VALUES (@CompanyId, @EntityName, @EntityId, @Action, @Changes);
GO
CREATE PROCEDURE fin.sp_MasterAudit_Search @CompanyId INT AS
SELECT m.AuditId, CASE m.EntityName WHEN 'Unit' THEN N'u' WHEN 'PriceList' THEN N'p' END AS RecordName FROM fin.MasterAudit m WHERE m.CompanyId = @CompanyId;
GO";

        [Fact]
        public async Task On_a_real_database_what_changes_after_filing_is_found()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZGF_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await Exec(cs, Gstr1Tests.Tables);
                await Exec(cs, Gstr3bTests.More);
                await Exec(cs, Audit);
                await Exec(cs, $@"
INSERT INTO dbo.Users VALUES (5, N'Nisha Varghese'), (6, N'Anil Kumar');
INSERT INTO dbo.Locations VALUES (1, 7, N'Koratty', '{Own}', 1, 1), (2, 7, N'Aluva', '{Own}', 1, 1), (3, 7, N'Coimbatore', '{G("33AABCZ1234F1Z")}', 1, 1), (9, 8, N'Other tenant', '{Kerala}', 1, 1);
INSERT INTO dbo.UserLocationAccess VALUES (50, 1), (50, 2), (51, 1);
INSERT INTO fin.Unit VALUES (1, 'NOS', 1);
INSERT INTO fin.Item (ItemId, CompanyId, Kind, Name, BaseUnitId, HsnCode, Taxability, ItcType) VALUES (5, 7, 1, N'Relay', 1, '85364900', 1, 1);
INSERT INTO fin.Ledger (LedgerId, CompanyId, Name, GSTIN, GstRegType, StateCode) VALUES (40, 7, N'Joseph Textiles', '{Kerala}', 1, '32'), (41, 7, N'Mary Thomas', NULL, 3, '32');
INSERT INTO fin.VoucherSeries VALUES (11, N'Main');
INSERT INTO fin.Voucher (VoucherId, CompanyId, LocationId, VoucherTypeId, SeriesId, SeqNo, VoucherNo, VoucherDate, Status, PartyLedgerId, Amount, PlaceOfSupply, GstDocKind, IsReverseCharge, PartyRefNo) VALUES
 (1, 7, 1, 1, 11, 1, N'SI/1', '2026-11-02', 1, 40, 2360, '32', 1, 0, NULL), (2, 7, 2, 1, 11, 2, N'SI/2', '2026-11-03', 1, 41, 1180, '32', 1, 0, NULL), (3, 7, 1, 2, 12, 1, N'PI/1', '2026-11-04', 1, 40, 1180, '32', NULL, 0, N'JT-1'),
 (4, 7, 1, 1, 11, 3, N'SI/3', '2026-12-04', 1, 40, 590, '32', 1, 0, NULL), (8, 7, 1, 15, 15, 1, N'BTO/1', '2026-11-08', 1, NULL, 0, NULL, NULL, NULL, NULL), (9, 8, 9, 1, 11, 1, N'X/1', '2026-11-02', 1, 40, 1180, '32', 1, 0, NULL);
INSERT INTO fin.VoucherItem (VoucherItemId, VoucherId, ItemId, Qty, Factor, Taxable, GstRate, Cgst, Sgst, Igst, Cess) VALUES
 (1, 1, 5, 1, 1, 2000, 18, 180, 180, 0, 0), (2, 2, 5, 1, 1, 1000, 18, 90, 90, 0, 0), (3, 3, 5, 1, 1, 1000, 18, 90, 90, 0, 0), (4, 4, 5, 1, 1, 500, 18, 45, 45, 0, 0), (9, 9, 5, 1, 1, 1000, 18, 90, 90, 0, 0);
INSERT INTO fin.BranchTransfer (VoucherId, ToLocationId, Document, FromGstin, ToGstin, CompanyId) VALUES (8, 2, 1, '{Own}', '{Own}', 7);");
                await Exec(cs, Project("119_Finance_Gstr1.sql"));
                await Exec(cs, Project("120_Finance_Gstr3b.sql"));
                var help = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var g3 = new FinanceGstr3bService(help, new FinanceGstr1Service(help, DispatchProxy.Create<IFinanceHsnService, Gstr1Tests.HsnNames>()));
                var svc = new FinanceGstFiledService(help, g3);
                Gstr1Caller all = new(7, 1, 50, false), one = new(7, 1, 51, false);

                // ── before the script: nobody is asked, the typed amounts are saved ─────
                Assert.Equal((true, ""), await Ask(new() { VoucherId = 1, What = "cancel" }));
                Assert.True((await g3.SaveAmounts(all, 5, new() { Gstin = Own, Ym = 202611, Amounts = { new() { Kind = 7, Cgst = 4 } } })).Success);
                await Exec(cs, Project(Script));
                await Exec(cs, Project(Script));
                async Task<(bool, string)> Ask(GstFiledAskQueryDto q, int branch = 1) { var a = await svc.Ask(7, branch, q); return (a.Success, a.Data!); }

                // ── mark ─────
                GstFiledMarkDto M(int type, bool quarter = false, int ym = 202611) => new() { Gstin = Own, ReturnType = type, Ym = ym, Quarter = quarter, FiledOn = new(2026, 12, 11), Arn = "aa3212260098231" };
                Assert.Contains("Aluva", (await svc.Mark(one, 5, null, M(1))).Message);                          // not for who cannot open every branch
                Assert.True((await svc.Mark(all, 5, null, M(1))).Success);
                Assert.Contains("already", (await svc.Mark(all, 5, null, M(1))).Message);
                Assert.True((await svc.Mark(all, 5, null, M(3))).Success);
                async Task<GstFiledYearDto> Year() { var r = await svc.Year(all, Own, 2026, null); Assert.True(r.Success, r.Message); return r.Data!; }
                var y = await Year();
                var nov = y.Periods.Single(p => p.Ym == 202611);
                Assert.Equal(("AA3212260098231", "Nisha Varghese", 2, 3000m, 540m), (nov.Gstr1!.Arn, nov.Gstr1.MarkedByName, nov.Gstr1.Documents, nov.Gstr1.Taxable, nov.Gstr1.Tax));
                Assert.Equal((3, 180m, 364m), (nov.Gstr3b!.Documents, nov.Gstr3b.Credit, nov.Gstr3b.Cash));       // 540 - 180 + 4 interest
                Assert.Empty(y.Changes);
                Assert.Contains("Undo the mark", (await g3.SaveAmounts(all, 5, new() { Gstin = Own, Ym = 202611, Amounts = { new() { Kind = 7, Cgst = 5 } } })).Message);
                Assert.True((await g3.SaveAmounts(all, 5, new() { Gstin = Own, Ym = 202612, Amounts = { new() { Kind = 7, Cgst = 5 } } })).Success);
                var s = (await svc.Status(all, Own, 202611, false, 1, false)).Data!;
                Assert.Equal((0, null), (s.Filed!.Changes, s.Now));
                Assert.Equal((500m, null), ((await svc.Status(all, Own, 202612, false, 1, true)).Data!.Now!.Taxable, (await svc.Status(all, Own, 202612, false, 1, false)).Data!.Filed));

                // ── the question ─────
                Assert.StartsWith("GSTR-1 and GSTR-3B of November 2026 are filed. SI/1", (await Ask(new() { VoucherId = 1, What = "cancel" })).Item2);
                Assert.StartsWith("GSTR-3B of November 2026 is filed. PI/1", (await Ask(new() { VoucherId = 3, Date = new(2026, 12, 9) })).Item2);     // moved out of the month
                Assert.StartsWith("GSTR-1 of November 2026 is filed.", (await Ask(new() { VoucherId = 1, What = "bill" })).Item2);
                Assert.Contains("November", (await Ask(new() { Date = new(2026, 11, 9) })).Item2);
                foreach (var no in new GstFiledAskQueryDto[] { new() { VoucherId = 4, Date = new(2026, 12, 5) }, new() { Date = new(2026, 12, 9) }, new() { VoucherId = 8, What = "cancel" }, new() { Date = new(2026, 11, 9), TransferId = 8, Inward = true }, new() { Date = new(2026, 11, 9), ToLocationId = 2 }, new() { VoucherId = 9, What = "cancel" } })
                    Assert.Equal("", (await Ask(no)).Item2);
                Assert.Contains("filed", (await Ask(new() { Date = new(2026, 11, 9), ToLocationId = 3 })).Item2);
                Assert.Equal("", (await Ask(new() { Date = new(2026, 11, 9) }, 3)).Item2);                         // another GSTIN

                // ── changed, moved in, cancelled ─────
                const string late = "DATEADD(MINUTE, 331, GETUTCDATE())";
                await Exec(cs, $@"UPDATE fin.VoucherItem SET Taxable = 2500, Cgst = 225, Sgst = 225 WHERE VoucherId = 1; UPDATE fin.Voucher SET ModifiedAt = {late}, ModifiedBy = 6 WHERE VoucherId = 1;
UPDATE fin.Voucher SET VoucherDate = '2026-11-28', ModifiedAt = {late}, ModifiedBy = 6 WHERE VoucherId = 4; UPDATE fin.Voucher SET Status = 3, CancelledAt = {late}, CancelledBy = 5 WHERE VoucherId = 3;");
                y = await Year();
                Assert.Equal(new[] { ("SI/1", 2, 500m, 90m, 2, "Anil Kumar"), ("SI/3", 1, 500m, 90m, 2, "Anil Kumar"), ("PI/1", 3, -1000m, -180m, 1, "Nisha Varghese") }, y.Changes.Select(c => (c.VoucherNo, c.What, c.Taxable, c.Tax, c.Returns.Count, c.ByName!)));
                Assert.Equal((true, true, "Koratty"), (y.Changes[2].Cancelled, y.Changes[2].Purchase, y.Changes[0].BranchName));
                nov = y.Periods.Single(p => p.Ym == 202611);
                Assert.Equal((2, 3), (nov.Gstr1!.Changes, nov.Gstr3b!.Changes));
                s = (await svc.Status(all, Own, 202611, false, 3, false)).Data!;
                Assert.Equal((3, 540m, 720m, 0m), (s.Filed!.Changes, s.Filed.Tax, s.Now!.Tax, s.Now.Credit));

                // ── reported, changed again, taken away ─────
                GstFiledReportDto R(string key, int ym = 202612) => new() { Gstin = Own, Key = key, ReportedYm = ym, Note = "Table 9A" };
                var key = y.Changes[0].Key;
                Assert.False((await svc.Report(one, 5, null, R(key))).Success);
                Assert.False((await svc.Report(all, 5, null, R(key, 202610))).Success);
                Assert.True((await svc.Report(all, 5, null, R(key))).Success);
                Assert.Contains("as filed again", (await svc.Report(all, 5, null, R(key))).Message);               // twice: nothing left to report
                y = await Year();
                Assert.Equal((2, 1), (y.Changes.Count, y.Reported.Count));
                var done = y.Reported[0];
                Assert.Equal(("SI/1", 202612, 500m, 2, true, "Table 9A"), (done.VoucherNo, done.ReportedYm, done.Taxable, done.Returns.Count, done.CanUndo, done.Note));
                await Exec(cs, "UPDATE fin.VoucherItem SET Taxable = 2400, Cgst = 216, Sgst = 216 WHERE VoucherId = 1;");
                Assert.Equal((-100m, -18m), ((await Year()).Changes[0].Taxable, (await Year()).Changes[0].Tax));   // compared with what was reported
                Assert.True((await svc.Report(all, 5, null, R(key))).Success);
                y = await Year();
                Assert.Equal(new[] { true, false }, y.Reported.Select(c => c.CanUndo));
                Assert.False((await svc.ReportUndo(all, 5, null, new() { Gstin = Own, Key = y.Reported[1].Key })).Success);
                Assert.True((await svc.ReportUndo(all, 5, null, new() { Gstin = Own, Key = y.Reported[0].Key })).Success);
                Assert.True((await svc.ReportUndo(all, 5, null, new() { Gstin = Own, Key = y.Reported[1].Key })).Success);
                y = await Year();
                Assert.Equal((3, 0, 400m), (y.Changes.Count, y.Reported.Count, y.Changes[0].Taxable));

                // ── undo: nothing is listed, and the quarter can be marked in its place ─────
                foreach (var f in new[] { nov.Gstr1.FiledId, nov.Gstr3b.FiledId })
                    Assert.True((await svc.Undo(all, 5, null, new() { Gstin = Own, FiledId = f, Reason = "Wrong month" })).Success);
                Assert.False((await svc.Undo(all, 5, null, new() { Gstin = Own, FiledId = nov.Gstr1.FiledId, Reason = "again" })).Success);
                y = await Year();
                Assert.Equal((0, null), (y.Changes.Count, y.Periods.Single(p => p.Ym == 202611).Gstr1));
                Assert.Equal("", (await Ask(new() { VoucherId = 1, What = "cancel" })).Item2);
                Assert.True((await svc.Mark(all, 5, null, M(3))).Success);
                Assert.True((await svc.Mark(all, 5, null, M(1, true, 202609))).Success);
                Assert.True((await Year()).Periods.Single(p => p.Ym == 202608).Gstr1!.IsQuarter);
                Assert.Contains("already", (await svc.Mark(all, 5, null, M(1, ym: 202608))).Message);
                await Exec(cs, $"IF NOT EXISTS (SELECT 1 FROM fin.MasterAudit WHERE EntityName = 'GstReturn' AND Action = 'D' AND Changes LIKE '%Wrong month%') THROW 50000, 'no audit', 1; CREATE TABLE #a (Id INT, Name NVARCHAR(100)); INSERT INTO #a EXEC fin.sp_MasterAudit_Search 7; IF NOT EXISTS (SELECT 1 FROM #a WHERE Name = N'GSTR-1 2026-07 to 2026-09 {Own}') THROW 50000, 'no name', 1;");
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
