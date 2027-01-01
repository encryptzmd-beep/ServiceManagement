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
using static EncryptzTests.StockCountTests;
using R = EncryptzBL.Common.Finance.ChequeRules;

namespace EncryptzTests
{
    /// <summary>Finance › Banking › Cheque Register (page 57; ProjectDB 132, MainDB 144).</summary>
    public class ChequeTests
    {
        private const string Script = "132_Finance_Cheque_Register.sql";
        private static readonly DateTime Today = new(2026, 12, 31);
        private static DateTime D(int day, int month = 12, int year = 2026) => new(year, month, day);
        private static ChequeVoucherRow V(int type = 3) => new() { VoucherId = 9, VoucherTypeId = type, VoucherNo = "RV/0003", VoucherDate = D(14), LocationId = 1, Status = 1, MayOpen = true };
        private static ChequeLineRow L(int n, string side, decimal amount, int kind = 0, bool bills = false, int? ins = null)
            => new() { LineNum = n, LedgerId = 100 + n, LedgerName = $"Ledger {n}", LedgerKind = kind, IsBillWise = bills, DrCr = side, Amount = amount, InstrumentType = ins, InstrumentNo = ins == null ? null : "331876", InstrumentDate = ins == null ? null : D(14), DrawnOn = ins == null ? null : "Canara Bank" };
        private static ChequeLineRow[] Receipt(bool bills = true) => new[] { L(1, "D", 28500, 2, ins: 1), L(2, "C", 28500, 1, bills) };

        // ── what became of it ─────

        [Theory]
        [InlineData("2026-12-31", "open")]
        [InlineData("2027-01-01", "later")]
        [InlineData("2026-09-30", "old")]
        [InlineData("2026-10-01", "open")]
        public void A_cheque_waits_for_its_date_and_is_too_old_after_three_months(string date, string status)
        {
            var c = new ChequeDto { ChequeDate = DateTime.Parse(date) };
            Assert.Equal(status, R.StatusOf(c, Today));
            c.ClearDate = D(20); Assert.Equal("cleared", R.StatusOf(c, Today));
            c.BounceId = 4; Assert.Equal("bounced", R.StatusOf(c, Today));
        }

        // ── the opposite voucher ─────

        [Fact]
        public void The_bills_a_cheque_settled_are_owed_again_with_their_due_date()
        {
            var bills = new[]
            {
                new ChequeBillRow { LineNum = 2, AllocType = 1, AllocationId = 1, Amount = 22000, RefNo = "INV/0412", DueDate = D(30, 11), OriginVoucherId = 70 },
                new ChequeBillRow { LineNum = 2, AllocType = 1, AllocationId = 2, Amount = 5000, RefNo = "INV/0420/B1", DueDate = D(10), OriginVoucherId = 71 },
                new ChequeBillRow { LineNum = 2, AllocType = 4, AllocationId = 3, Amount = 1500 },
            };
            var t = R.Turn(V(), Receipt(), bills, new[] { new ChequeRefRow { LedgerId = 102, RefNo = "INV/0412/B1" }, new ChequeRefRow { LedgerId = 5, RefNo = "INV/0420/B2" } }, D(17));
            Assert.Equal((4, "RV/0003", D(17)), (t.Voucher.VoucherTypeId, t.Voucher.Reference, t.Voucher.VoucherDate));
            Assert.Equal("101 C 28500 331876, 102 D 28500 ", string.Join(", ", t.Voucher.Lines.Select(l => $"{l.LedgerId} {l.DrCr} {l.Amount} {l.InstrumentNo}")));
            Assert.Equal("2 INV/0412/B2 30-11 22000, 2 INV/0420/B2 10-12 5000, 4   1500", string.Join(", ", t.Voucher.Lines[1].Allocations.Select(a => $"{a.AllocType} {a.RefNo} {a.DueDate:dd-MM} {a.Amount}")));
            Assert.Equal(new[] { 70, 71 }, t.Origins.Select(o => o.VoucherId));
            Assert.Null(VoucherRules.Prepare(t.Voucher));
            Assert.Null(t.Voucher.Lines[0].DrawnOn);
            // a party that is not kept bill by bill any more has no rows
            Assert.Empty(R.Turn(V(), Receipt(false), bills, Array.Empty<ChequeRefRow>(), D(17)).Voucher.Lines[1].Allocations);
        }

        [Fact]
        public void An_advance_the_cheque_made_is_closed_and_what_was_used_of_it_is_owed()
        {
            var bills = new[] { new ChequeBillRow { LineNum = 2, AllocType = 3, AllocationId = 8, Amount = 28500, RefNo = "ADV/RV/0003", Used = 10000 } };
            var t = R.Turn(V(), Receipt(), bills, Array.Empty<ChequeRefRow>(), D(17));
            Assert.Equal("1 8  18500, 2  ADV/RV/0003/B1 10000", string.Join(", ", t.Voucher.Lines[1].Allocations.Select(a => $"{a.AllocType} {a.AgainstAllocationId} {a.RefNo} {a.Amount}")));
            Assert.Equal(new[] { "closed", "back" }, t.Bills.Select(b => b.Kind));
            // a refund that settled an advance: the advance is there again
            bills = new[] { new ChequeBillRow { LineNum = 2, AllocType = 1, AllocationId = 8, Amount = 28500, RefNo = "ADV/RV/0001", OfAdvance = true, OriginVoucherId = 3 } };
            var refund = R.Turn(V(4), Receipt(), bills, Array.Empty<ChequeRefRow>(), D(17));
            Assert.Equal((3, 3, "ADV/RV/0001/B1", 0), (refund.Voucher.VoucherTypeId, refund.Voucher.Lines[1].Allocations.Single().AllocType, refund.Voucher.Lines[1].Allocations.Single().RefNo, refund.Origins.Count));
        }

        [Fact]
        public void The_number_that_comes_back_fits_and_is_not_taken()
        {
            Assert.Equal("INV/1/B1", R.BackNo("INV/1", Array.Empty<string>()));
            Assert.Equal("INV/1/B3", R.BackNo("INV/1/B1", new[] { "inv/1/b2" }));
            var lng = new string('X', 40);
            Assert.Equal((40, "/B1"), (R.BackNo(lng, Array.Empty<string>()).Length, R.BackNo(lng, Array.Empty<string>())[^3..]));
        }

        [Fact]
        public void Only_a_cheque_that_stands_alone_on_its_side_is_marked()
        {
            Assert.Null(R.Problem(V(), Receipt(), 1));
            Assert.Contains("no cheque", R.Problem(V(), Receipt(), 2));
            Assert.Contains("branch you may open", R.Problem(null, Receipt(), 1));
            var v = V(); v.MayOpen = false; Assert.Contains("branch you may open", R.Problem(v, Receipt(), 1));
            v = V(); v.Status = 3; Assert.Contains("cancelled", R.Problem(v, Receipt(), 1));
            v = V(); v.BounceVoucherId = 4; v.BounceVoucherNo = "PV/0018"; Assert.Contains("already (PV/0018)", R.Problem(v, Receipt(), 1));
            v = V(); v.TakesBack = true; Assert.Contains("takes a bounced cheque back", R.Problem(v, Receipt(), 1));
            Assert.Contains("as a Journal", R.Problem(V(5), new[] { L(1, "D", 100, 2, ins: 1), L(2, "D", 50), L(3, "C", 150) }, 1));
            Assert.Null(R.Problem(V(6), new[] { L(1, "D", 100, 3), L(2, "C", 100, 2, ins: 1) }, 2));
            Assert.Equal(new[] { 4, 3, 5, 6 }, new[] { 3, 4, 5, 6 }.Select(R.OppositeType));
        }

        [Fact]
        public void The_date_and_the_reason_are_checked()
        {
            string? C(Action<ChequeBounceDto> change) { var d = new ChequeBounceDto { Date = D(17), Reason = 1, Note = " memo 8841 " }; change(d); return R.Check(d, D(14), "RV/0003", Today); }
            Assert.Null(C(_ => { }));
            Assert.Contains("came back", C(d => d.Date = null)); Assert.Contains("before 14-12-2026", C(d => d.Date = D(13))); Assert.Contains("after today", C(d => d.Date = D(1, 1, 2027)));
            Assert.Contains("reason", C(d => d.Reason = 7)); Assert.Contains("in the note", C(d => { d.Reason = 9; d.Note = " "; })); Assert.Contains("100 characters", C(d => d.Note = new string('x', 101)));
            Assert.Equal("Cheque 331876 came back: Funds insufficient. memo 8841", R.Narration("331876", 1, "memo 8841"));
        }

        // ── script and rights ─────

        [Fact]
        public void The_script_only_adds_and_the_page_needs_its_right()
        {
            var sql = Project(Script);
            foreach (Match m in Regex.Matches(sql, @"(?:UPDATE|INSERT INTO|DELETE FROM)\s+fin\.(\w+)")) Assert.StartsWith("ChequeBounce", m.Groups[1].Value);
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bUSE\s+\[|\bALTER\s+(COLUMN|TABLE)\b"), sql);
            Assert.Contains($"(N'{FinanceChequeController.Menu}'", Source("EncryptzAPI", "Database", "MainDB", "144_Finance_Cheque_Register_Menu.sql"));
            var rights = typeof(FinanceChequeController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly).ToDictionary(x => x.Name, x => x.GetCustomAttribute<MenuRightAttribute>()!);
            Assert.All(rights.Values, r => Assert.Equal(FinanceChequeController.Menu, r.MenuPath));
            Assert.Equal("Bounce:Create Plan:Create Register:View Undo:Delete", string.Join(" ", rights.OrderBy(x => x.Key).Select(x => $"{x.Key}:{x.Value.Right}")));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_a_cheque_bounces_and_is_undone()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZCQ_" + Guid.NewGuid().ToString("N")[..8];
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
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Koratty'), (8, 1, N'Other tenant'), (7, 1, N'Aluva');
INSERT INTO dbo.UserLocationAccess VALUES (50, 1), (50, 3), (51, 3);
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive) VALUES (1, N'Nisha Varghese', 7, 1);");
                foreach (var s in new[] { "62_Finance_Foundation.sql", "63_Finance_Ledgers.sql", "64_Finance_Openings.sql", "65_Finance_Project_Customer.sql", "67_Finance_Units.sql", "68_Finance_Godowns.sql", "69_Finance_Salesman.sql", "70_Finance_Audit_Trail.sql",
                                          "71_Finance_Custom_Fields.sql", "72_Finance_Vouchers.sql", "73_Finance_Contra.sql", "74_Finance_Receipt.sql", "75_Finance_Payment.sql", "76_Finance_Ledger_Report.sql", "77_Finance_Daybook.sql", "78_Finance_Trial_Balance.sql", "79_Finance_Cash_Bank_Book.sql", "80_Finance_Profit_Loss.sql", "81_Finance_Balance_Sheet.sql", "82_Finance_Voucher_Register.sql", "83_Finance_Outstanding_Group_Vouchers.sql", "84_Finance_Notes_Batches_Recurring.sql" }) await Exec(cs, Project(s));
                await Exec(cs, @"
CREATE OR ALTER PROCEDURE fin.sp_MasterAudit_Search @x INT = 0 AS SELECT CASE m.EntityName WHEN 'PriceList' THEN N'b' END AS Name FROM fin.MasterAudit m;
GO
CREATE PROCEDURE fin.sp_ProjectStatement @CompanyId INT AS
SELECT v.VoucherId, SUM(r.Amount - s.Settled) AS Due FROM fin.Voucher v JOIN fin.BillAllocation r ON 1 = 1
CROSS APPLY (SELECT ISNULL(SUM(a.Amount), 0) AS Settled FROM fin.BillAllocation a WHERE a.AgainstAllocationId = r.AllocationId) s
WHERE r.VoucherId = v.VoucherId AND r.AllocType = 2 AND r.DrCr = 'D' GROUP BY v.VoucherId;
GO
CREATE TABLE fin.VoucherItem (VoucherId INT, CompanyId INT);");
                await Exec(cs, Project("131_Finance_Bank_Reconciliation.sql"));
                await Exec(cs, @"EXEC fin.sp_EnsureDefaults @CompanyId = 7, @UserId = 1; EXEC fin.sp_EnsureLedgerDefaults @CompanyId = 7, @UserId = 1; EXEC fin.sp_BooksStart_Save @CompanyId = 7, @StartDate = '2026-04-01', @UserId = 1;
INSERT INTO fin.Ledger (CompanyId, GroupId, Name) SELECT 7, GroupId, N'Federal Bank' FROM fin.AccountGroup WHERE CompanyId = 7 AND Name = N'Bank Accounts';
INSERT INTO fin.Ledger (CompanyId, GroupId, Name, IsBillWise) SELECT 7, GroupId, N'Periyar Hardware', 1 FROM fin.AccountGroup WHERE CompanyId = 7 AND Name = N'Sundry Debtors';");
                int bank = await Int("SELECT LedgerId FROM fin.Ledger WHERE Name = N'Federal Bank'"), party = await Int("SELECT LedgerId FROM fin.Ledger WHERE Name = N'Periyar Hardware'"), cash = await Int("SELECT LedgerId FROM fin.Ledger WHERE CompanyId = 7 AND SystemKey = 'CASH'"),
                    interest = await Int("SELECT TOP (1) LedgerId FROM fin.Ledger WHERE CompanyId = 7 AND LedgerId NOT IN (SELECT l.LedgerId FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId WHERE g.LedgerKind IN (1, 2, 3)) AND TrackBy = 0");

                var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var vouchers = new FinanceVoucherService(h, DispatchProxy.Create<IFinanceService, On>());
                var svc = new FinanceChequeService(h, vouchers);
                Gstr1Caller all = new(7, 1, 50, false), one = new(7, 3, 51, false), owner = new(7, 1, 99, true);
                int[] every = { 3, 4, 5, 6 };

                async Task<VoucherSavedDto> Save(int type, DateTime date, params VoucherLineDto[] lines)
                {
                    var series = (await vouchers.NewVoucher(7, 1, 1, type, date)).Data!.SeriesId!.Value;
                    var r = await vouchers.Save(7, 1, 1, null, type, new VoucherDto { VoucherTypeId = type, SeriesId = series, VoucherDate = date, Lines = lines.ToList() });
                    Assert.True(r.Success, r.Message);
                    return r.Data!;
                }
                VoucherLineDto Ln(int ledger, string side, decimal amount, params BillAllocationDto[] a) => new() { LedgerId = ledger, DrCr = side, Amount = amount, Allocations = a.ToList() };
                VoucherLineDto Chq(string side, decimal amount, string no, DateTime? date = null) => new() { LedgerId = bank, DrCr = side, Amount = amount, InstrumentType = 1, InstrumentNo = no, InstrumentDate = date, DrawnOn = "Canara Bank", Allocations = new() };
                BillAllocationDto New(string no, decimal amount, DateTime due) => new() { AllocType = 2, RefNo = no, Amount = amount, DueDate = due };
                async Task<List<OpenBillDto>> Bills(string side = "D") => (await vouchers.OpenBills(7, 1, party, side, null)).Data!.Bills;
                async Task<string> Open(string side = "D") => string.Join(", ", (await Bills(side)).Select(b => $"{b.RefNo} {b.Pending:0} {b.DueDate:dd-MM}".Trim()));

                // before the script the page says so, and a voucher is saved as before
                Assert.Equal(FinanceService.NotSetUp, (await svc.Register(all, new())).Message);
                var bill = await Save(5, D(1), Ln(party, "D", 27000, New("INV/0412", 22000, D(5)), New("INV/0420", 5000, D(10))), Ln(interest, "C", 27000));
                await Exec(cs, Project(Script)); await Exec(cs, Project(Script));
                Assert.Equal(3, Regex.Matches((string)(await Scalar("SELECT OBJECT_DEFINITION(OBJECT_ID('fin.sp_Voucher_Save'))"))!, @"@BounceOf (?:NVARCHAR|IS NULL|IS NOT NULL)|@BounceOf      NVARCHAR").Count);

                var due = await Bills();
                BillAllocationDto Against(string no, decimal amount) => new() { AllocType = 1, AgainstAllocationId = due.Single(b => b.RefNo == no).AllocationId, Amount = amount };
                var rv = await Save(3, D(14), Chq("D", 28500, "331876"), Ln(party, "C", 28500, Against("INV/0412", 22000), Against("INV/0420", 5000), new() { AllocType = 4, Amount = 1500 }));
                Assert.Equal("", await Open());

                // ── the register ─────
                async Task<ChequeRegisterDto> Reg(bool issued = false, Gstr1Caller? who = null, int? ledger = null, int? location = null) { var r = await svc.Register(who ?? all, new() { Issued = issued, From = D(1, 4), To = D(31, 3, 2027), LedgerId = ledger, LocationId = location }); Assert.True(r.Success, r.Message); return r.Data!; }
                var row = Assert.Single((await Reg()).Rows);
                Assert.Equal(("331876", "Periyar Hardware", "Canara Bank", 28500m, D(14), "Federal Bank", 0), (row.ChequeNo, row.Party, row.DrawnOn, row.Amount, row.ChequeDate, row.BankName, row.Others));
                Assert.Empty((await Reg(true)).Rows); Assert.Empty((await Reg(ledger: 99999)).Rows); Assert.Empty((await Reg(location: 3)).Rows);
                var other = await Reg(who: one); Assert.Empty(other.Rows); Assert.Equal(new[] { "Aluva" }, other.Branches.Select(b => b.Name));
                Assert.Single((await Reg(who: owner)).Rows);

                // ── what it enters, and who may ─────
                var plan = (await svc.Plan(all, 1, every, rv.VoucherId, 1)).Data!;
                Assert.Equal((4, 28500m, false), (plan.NewTypeId, plan.Amount, plan.NumberByHand));
                Assert.Equal("Periyar Hardware D, Federal Bank C", string.Join(", ", plan.Lines.Select(l => $"{l.Name} {l.DrCr}")));
                Assert.Equal("INV/0412>INV/0412/B1, INV/0420>INV/0420/B1, >", string.Join(", ", plan.Bills.Select(b => $"{b.Bill}>{b.BackAs}")));
                Assert.Contains("Create on Finance › Payment", (await svc.Plan(all, 1, new[] { 3 }, rv.VoucherId, 1)).Message);
                Assert.Contains("branch you may open", (await svc.Plan(one, 1, every, rv.VoucherId, 1)).Message);
                ChequeBounceDto B(int id, long version, DateTime date, int line = 1) => new() { VoucherId = id, LineNum = line, Version = version, Date = date, Reason = 1, Note = "Return memo 8841" };
                Assert.Contains("before 14-12-2026", (await svc.Bounce(all, 1, null, every, B(rv.VoucherId, plan.Version, D(13)))).Message);
                Assert.Contains("changed by someone else", (await svc.Bounce(all, 1, null, every, B(rv.VoucherId, plan.Version - 1, D(17)))).Message);
                Assert.Equal(0, await Int("SELECT COUNT(*) FROM fin.ChequeBounce") + await Int("SELECT COUNT(*) FROM fin.Voucher WHERE VoucherTypeId = 4"));

                // two people at once: one voucher
                var both = await Task.WhenAll(svc.Bounce(all, 1, null, every, B(rv.VoucherId, plan.Version, D(17))),
                    new FinanceChequeService(new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs }), new FinanceVoucherService(new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs }), DispatchProxy.Create<IFinanceService, On>())).Bounce(all, 1, null, every, B(rv.VoucherId, plan.Version, D(17))));
                var pv = Assert.Single(both, x => x.Success).Data!;
                Assert.Contains("already", both.Single(x => !x.Success).Message);
                Assert.Equal(1, await Int("SELECT COUNT(*) FROM fin.Voucher WHERE VoucherTypeId = 4"));

                Assert.Equal("INV/0412/B1 22000 05-12, INV/0420/B1 5000 10-12", await Open());
                Assert.Equal(27000, await Int($"SELECT SUM(Debit - Credit) FROM fin.Posting WHERE LedgerId = {party}"));
                Assert.Equal(0, await Int($"SELECT SUM(Debit - Credit) FROM fin.LedgerMonthBalance WHERE LedgerId = {bank}"));
                Assert.Equal("Cheque 331876 came back: Funds insufficient. Return memo 8841", await Scalar($"SELECT Narration FROM fin.Voucher WHERE VoucherId = {pv.VoucherId}"));
                // what is owed on the invoice counts what came back (the voucher that made it, and the one that brought it back)
                await Exec(cs, $"CREATE TABLE #p (V INT, Due DECIMAL(18,2)); INSERT INTO #p EXEC fin.sp_ProjectStatement 7; IF NOT EXISTS (SELECT 1 FROM #p WHERE V = {bill.VoucherId} AND Due = 27000) THROW 50000, 'due', 1;");
                row = Assert.Single((await Reg()).Rows); Assert.Equal(("bounced", D(17), 1, pv.VoucherNo, "Nisha Varghese"), (row.Status, row.BounceDate, row.Reason, row.BounceVoucherNo, row.BouncedBy));
                Assert.Empty((await Reg(true)).Rows);                                                              // the opposite voucher is no cheque of its own

                // ── neither voucher is changed now ─────
                async Task<string> Cancel(int type, int id) => (await vouchers.Cancel(7, 1, 1, null, type, id, new() { Version = (await vouchers.GetAny(7, 1, id)).Data!.Version, Reason = "test" })).Message;
                Assert.Contains($"has a bounced cheque ({pv.VoucherNo})", await Cancel(3, rv.VoucherId));
                async Task<string> Change(int id) { var v = (await vouchers.GetAny(7, 1, id)).Data!; v.Narration = "x"; return (await vouchers.Save(7, 1, 1, null, v.VoucherTypeId, v)).Message; }
                Assert.Contains("has a bounced cheque", await Change(rv.VoucherId));
                // the opposite voucher: the reason is named (not that its due dates are before its day)
                Assert.Contains("takes back the bounced cheque of " + rv.VoucherNo, await Change(pv.VoucherId)); Assert.Equal(1, await Int($"SELECT Version FROM fin.Voucher WHERE VoucherId = {pv.VoucherId}"));
                Assert.Contains("takes back", (await Assert.ThrowsAsync<SqlException>(() => Exec(cs, $"UPDATE fin.Voucher SET Version = Version + 1 WHERE VoucherId = {pv.VoucherId}"))).Message);

                // ── settled again: the undo waits for that receipt ─────
                due = await Bills();
                var rv2 = await Save(3, D(20), Chq("D", 22000, "900001"), Ln(party, "C", 22000, Against("INV/0412/B1", 22000)));
                Assert.Contains("INV/0412/B1 is settled by " + rv2.VoucherNo, (await svc.Undo(all, 1, null, every, new() { VoucherId = rv.VoucherId, Reason = "wrong" })).Message);
                // it bounces too: B2 stands for the same invoice
                var p2 = (await svc.Plan(all, 1, every, rv2.VoucherId, 1)).Data!;
                Assert.True((await svc.Bounce(all, 1, null, every, B(rv2.VoucherId, p2.Version, D(22)))).Success);
                Assert.Equal("INV/0412/B2 22000 05-12, INV/0420/B1 5000 10-12", await Open());
                Assert.Equal(bill.VoucherId, await Int("SELECT TOP (1) OriginVoucherId FROM fin.ChequeBounceBill ORDER BY BounceBillId DESC"));

                // ── undo ─────
                Assert.Contains("why", (await svc.Undo(all, 1, null, every, new() { VoucherId = rv2.VoucherId })).Message);
                Assert.Contains("Cancel on Finance › Payment", (await svc.Undo(all, 1, null, new[] { 3 }, new() { VoucherId = rv2.VoucherId, Reason = "x" })).Message);
                Assert.Contains("branch you may open", (await svc.Undo(one, 1, null, every, new() { VoucherId = rv2.VoucherId, Reason = "x" })).Message);
                Assert.True((await svc.Undo(all, 1, null, every, new() { VoucherId = rv2.VoucherId, Reason = "Wrong cheque" })).Success);
                Assert.Contains("undone already", (await svc.Undo(all, 1, null, every, new() { VoucherId = rv2.VoucherId, Reason = "x" })).Message);
                Assert.Equal("INV/0420/B1 5000 10-12", await Open());
                Assert.Equal(1, await Int("SELECT COUNT(*) FROM fin.ChequeBounce WHERE UndoneAt IS NOT NULL AND UndoneBy = 1"));
                Assert.Contains("cancelled", await Cancel(3, rv2.VoucherId));
                Assert.Equal("", await Open("C"));
                // cancelled on its own page it is undone just the same, and the cheque may bounce again
                Assert.Contains("cancelled", await Cancel(4, pv.VoucherId));
                Assert.Equal("open", Assert.Single((await Reg()).Rows).Status);
                plan = (await svc.Plan(all, 1, every, rv.VoucherId, 1)).Data!;
                Assert.True((await svc.Bounce(all, 1, null, every, B(rv.VoucherId, plan.Version, D(17)))).Success);

                // ── a cheque given, a contra, a journal with more on the side ─────
                var pay = await Save(4, D(5), Chq("C", 900, "000231"), Ln(party, "D", 900));
                var con = await Save(6, D(6), Ln(cash, "D", 500), Chq("C", 500, "000232", D(10, 1, 2027)));
                var jv = await Save(5, D(7), Ln(party, "D", 70), Ln(cash, "C", 20), Chq("C", 50, "000233"));
                Assert.Equal("000233 000232 000231", string.Join(" ", (await Reg(true)).Rows.Select(r => r.ChequeNo)));
                Assert.Equal((5, 2), (await Bounced(pay, 3, 1), await Bounced(con, 6, 2)) is var t && t == (3, 6) ? (5, 2) : default);
                async Task<int> Bounced(VoucherSavedDto v, int type, int line)
                {
                    var p = await svc.Plan(all, 1, every, v.VoucherId, line); Assert.True(p.Success, p.Message);
                    var b = await svc.Bounce(all, 1, null, every, B(v.VoucherId, p.Data!.Version, D(20), line)); Assert.True(b.Success, b.Message);
                    Assert.Equal(type, p.Data.NewTypeId);
                    return await Int($"SELECT VoucherTypeId FROM fin.Voucher WHERE VoucherId = {b.Data!.VoucherId}");
                }
                Assert.Contains("as a Journal", (await svc.Plan(all, 1, every, jv.VoucherId, 3)).Message);
                Assert.Equal(0, await Int("SELECT CONVERT(INT, SUM(Debit - Credit)) FROM fin.Posting"));

                // ── cleared in Bank Reconciliation; a match whose voucher changed no longer counts ─────
                await Exec(cs, $@"INSERT INTO fin.BankMatch (CompanyId, LedgerId, ClearDate, How, MadeBy, MadeAt) VALUES (7, {bank}, '2026-12-09', 1, 1, '2026-12-31');
INSERT INTO fin.BankMatchEntry (MatchId, CompanyId, VoucherId, OldEntryId, DrCr, Amount, RefNo, Nth) VALUES (1, 7, {jv.VoucherId}, 0, 'C', 50, N'000233', 1);");
                async Task<string> Jv() => (await Reg(true)).Rows.Single(r => r.VoucherId == jv.VoucherId).Status;
                Assert.Equal("cleared", await Jv());
                var gone = await Save(4, D(8), Chq("C", 11, "000299"), Ln(party, "D", 11));
                await Exec(cs, $"INSERT INTO fin.BankMatchEntry (MatchId, CompanyId, VoucherId, OldEntryId, DrCr, Amount, RefNo, Nth) VALUES (1, 7, {gone.VoucherId}, 0, 'C', 11, N'000299', 1)");
                Assert.Equal("cleared", await Jv());
                Assert.Contains("cancelled", await Cancel(4, gone.VoucherId));
                Assert.Equal("open", await Jv());
            }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}]"); }
        }
    }
}
