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
using Microsoft.Extensions.Configuration;
using Xunit;
using static EncryptzTests.StockCountTests;
using R = EncryptzBL.Common.Finance.ApprovalRules;

namespace EncryptzTests
{
    /// <summary>Finance › Audit › Approvals (page 59; ProjectDB 137).</summary>
    public class ApprovalTests
    {
        private const string Script = "137_Finance_Approvals.sql";
        private static ApprovalRuleRow Rule(decimal from, int branch, string role) => new() { MinAmount = from, LocationId = branch, RoleName = role };

        [Fact]
        public void The_highest_amount_reached_decides_and_a_branch_goes_before_all_branches()
        {
            var rules = new[] { Rule(1000, 0, "Manager"), Rule(50000, 0, "Admin"), Rule(1000, 3, "Branch head") };
            Assert.Null(R.RuleFor(rules, 999.99m));
            Assert.Equal("Branch head", R.RuleFor(rules, 1000)!.RoleName);      // at the amount, not only above it
            Assert.Equal("Admin", R.RuleFor(rules, 50000)!.RoleName);
            Assert.Null(R.RuleFor(Array.Empty<ApprovalRuleRow>(), 1m));
        }

        [Fact]
        public void Only_four_types_can_wait_and_an_order_keeps_its_number()
        {
            Assert.Equal(new[] { 2, 4, 5, 10 }, R.Types);
            Assert.Equal(new[] { 2, 4, 5 }, R.Types.Where(R.IsHeld));
            Assert.Equal("The payment is waiting for approval by Manager. It gets its number when it is approved.", R.HeldText(4, "Manager", null));
            Assert.Equal("The change of JV/0012 is waiting for approval. The books keep it as it was until then.", R.HeldText(5, null, "JV/0012"));
            Assert.NotNull(R.Reason("  ")); Assert.NotNull(R.Reason(new string('x', 201))); Assert.Null(R.Reason("Second quote"));
        }

        [Fact]
        public void What_waits_shows_no_number_of_the_trial_save()
        {
            var saved = new VoucherDto { VoucherId = 90, Version = 7, VoucherNo = "PV/0009", Lines = new() { new(), new() { Allocations = new() { new() { AllocType = 3, RefNo = "ADV/PV/0009", AllocationId = 5 }, new() { AllocType = 3, RefNo = "ADV/9", AllocationId = 6 } } } } };
            var v = R.View(saved, new VoucherDto());
            Assert.Equal((0, null, null), (v.VoucherId, v.VoucherNo, v.Lines[1].Allocations[0].RefNo));
            Assert.Equal("ADV/9", v.Lines[1].Allocations[1].RefNo); Assert.All(v.Lines[1].Allocations, a => Assert.Equal(0, a.AllocationId));
            saved.VoucherNo = "JV/0012";
            Assert.Equal((12, "JV/0012"), (R.View(saved, new VoucherDto { VoucherId = 12 }).VoucherId, saved.VoucherNo));      // a change keeps the number of the books
            Assert.DoesNotContain("voucherNo", R.WithoutNumber("{\"voucherNo\":\"PV/0009\",\"amount\":5}"));
        }

        [Fact]
        public void The_script_touches_nothing_but_its_own_table_and_the_approval_of_a_voucher()
        {
            var sql = Project(Script);
            foreach (Match m in Regex.Matches(sql, @"(?:UPDATE|INSERT INTO|DELETE FROM)\s+fin\.(\w+)")) Assert.Contains(m.Groups[1].Value, new[] { "ApprovalRequest", "VoucherAudit" });
            Assert.DoesNotMatch(new Regex(@"\bDROP\b|\bTRUNCATE\b|\bUSE\s+\[|\bALTER\s+(COLUMN|TABLE)\b"), sql);
            Assert.NotEmpty(typeof(FinanceApprovalsController).GetCustomAttributes(typeof(AppModuleAttribute), true));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        /// <summary>A purchase reads the standard HSN rates of the main database while its own transaction is open.</summary>
        [Fact]
        public async Task The_main_database_can_be_read_inside_the_transaction_of_an_approval()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"Server=(localdb)\MSSQLLocalDB;Integrated Security=true;TrustServerCertificate=true;MultipleActiveResultSets=True;Database=";
            var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:MainConnection"] = server + "master" }).Build();
            DbHelper tenant = new(new TenantContext { CompanyId = 7, ServiceDbConnectionString = server + "tempdb" });
            MainDbHelper main = new(config);
            using var scope = ApprovalGate.Scope();
            Assert.Equal("tempdb", (await tenant.ExecuteQueryDataTableAsync("SELECT DB_NAME()")).Rows[0][0]);
            Assert.Equal("master", (await main.ExecuteQueryDataTableAsync("SELECT DB_NAME()")).Rows[0][0]);
            Assert.Equal(1, Convert.ToInt32((await tenant.ExecuteQueryDataTableAsync("SELECT @@TRANCOUNT")).Rows[0][0]));
        }

        [Fact]
        public async Task On_a_real_database_a_payment_waits_is_sent_back_corrected_and_approved_once()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZAP_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true;MultipleActiveResultSets=True";
                async Task<object?> Scalar(string sql) { await using var c = new SqlConnection(cs); await c.OpenAsync(); await using var cmd = new SqlCommand(sql, c); return await cmd.ExecuteScalarAsync(); }
                async Task<int> Int(string sql) => Convert.ToInt32(await Scalar(sql));
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL, LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), Email NVARCHAR(200) NULL, CompanyId INT NOT NULL, IsActive BIT NULL, UserType NVARCHAR(50) NULL, RoleId INT NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
CREATE TABLE dbo.UserLocationAccess (MainUserId INT, LocationId INT);
CREATE TABLE dbo.ProductMaster (ProductMasterId INT IDENTITY PRIMARY KEY, ProductCode VARCHAR(50) NULL, ProductName VARCHAR(200) NULL, Category VARCHAR(100) NULL, SubCategory VARCHAR(100) NULL, MRP DECIMAL(18,2) NULL, IsActive BIT NULL, UpdatedDate DATETIME NULL,
    CompanyId INT NOT NULL, ProjectId INT NOT NULL DEFAULT 1, LocationId INT NOT NULL DEFAULT 1, HsnSac NVARCHAR(20) NULL, GstPercent DECIMAL(5,2) NULL, SalesRate DECIMAL(18,2) NULL);
CREATE TABLE dbo.SpareParts (SparePartId INT IDENTITY PRIMARY KEY, PartName NVARCHAR(200) NOT NULL, PartNumber NVARCHAR(100) NULL, StockQuantity INT NULL, UnitPrice DECIMAL(10,2) NULL, IsActive BIT NULL, CompanyId INT NULL, ProjectId INT NOT NULL DEFAULT 1,
    LocationId INT NOT NULL DEFAULT 1, HsnSac NVARCHAR(20) NULL, GstPercent DECIMAL(5,2) NULL, MRP DECIMAL(18,2) NULL, SalesRate DECIMAL(18,2) NULL);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Koratty'), (8, 1, N'Other tenant'), (7, 1, N'Aluva');
INSERT INTO dbo.UserLocationAccess VALUES (50, 1), (50, 3), (51, 3), (52, 1);
INSERT INTO dbo.Roles (RoleId, RoleName, CompanyId, IsActive) VALUES (1, N'Admin', 7, 1), (2, N'Manager', 7, 1), (3, N'Accountant', 7, 1), (5, N'Storekeeper', 0, 1), (4, N'Customer', 0, 1), (6, N'Of another tenant', 8, 1);
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive, RoleId) VALUES (1, N'Leo Joseph', 7, 1, 1), (2, N'Anitha Mathew', 7, 1, 2), (3, N'Nisha Varghese', 7, 1, 3), (4, N'Arun Mathew', 7, 1, 3);");
                foreach (var s in new[] { "62_Finance_Foundation.sql", "63_Finance_Ledgers.sql", "64_Finance_Openings.sql", "65_Finance_Project_Customer.sql", "67_Finance_Units.sql", "68_Finance_Godowns.sql", "69_Finance_Salesman.sql", "70_Finance_Audit_Trail.sql",
                                          "71_Finance_Custom_Fields.sql", "72_Finance_Vouchers.sql", "73_Finance_Contra.sql", "74_Finance_Receipt.sql", "75_Finance_Payment.sql", "76_Finance_Ledger_Report.sql", "77_Finance_Daybook.sql", "78_Finance_Trial_Balance.sql", "79_Finance_Cash_Bank_Book.sql",
                                          "80_Finance_Profit_Loss.sql", "81_Finance_Balance_Sheet.sql", "82_Finance_Voucher_Register.sql", "83_Finance_Outstanding_Group_Vouchers.sql", "84_Finance_Notes_Batches_Recurring.sql", "86_Finance_Items.sql", "88_Finance_Stock_Openings.sql", "93_Finance_Stock_Engine.sql", "94_Finance_Purchase_Order.sql" })
                    await Exec(cs, Project(s));
                await Exec(cs, @"CREATE PROCEDURE fin.sp_Voucher_NumbersTaken AS RETURN 0;
GO
EXEC fin.sp_EnsureDefaults @CompanyId = 7, @UserId = 1; EXEC fin.sp_EnsureLedgerDefaults @CompanyId = 7, @UserId = 1; EXEC fin.sp_BooksStart_Save @CompanyId = 7, @StartDate = '2026-04-01', @UserId = 1;
DECLARE @g INT = (SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = 7 AND Name = N'Sundry Creditors');
INSERT INTO fin.Ledger (CompanyId, GroupId, Name) VALUES (7, @g, N'Malabar Cooling Spares');");
                var h = new DbHelper(new TenantContext { CompanyId = 7, ServiceDbConnectionString = cs });
                var vouchers = new FinanceVoucherService(h, DispatchProxy.Create<IFinanceService, On>());
                var svc = new FinanceApprovalService(h, vouchers, null!, null!);
                ApprovalCaller admin = new(7, 1, 50, true, 1, true, null), manager = new(7, 1, 50, false, 2, false, null), maker = new(7, 1, 50, false, 3, false, null),
                               other = new(7, 1, 50, false, 4, false, null), aluva = new(7, 3, 51, false, 2, false, null), stranger = new(8, 2, 50, true, 9, true, null);
                int cash = await Int("SELECT LedgerId FROM fin.Ledger WHERE CompanyId = 7 AND SystemKey = 'CASH'"), supplier = await Int("SELECT LedgerId FROM fin.Ledger WHERE Name = N'Malabar Cooling Spares'");
                async Task<int> Series(int t) => await Int($"SELECT SeriesId FROM fin.VoucherSeries WHERE CompanyId = 7 AND LocationId = 1 AND VoucherTypeId = {t} AND IsDefault = 1");
                int pv = await Series(4), jv = await Series(5);
                VoucherDto Pay(decimal amount, int id = 0, long? version = null) => new()
                {
                    VoucherId = id, Version = version, VoucherTypeId = 4, SeriesId = pv, VoucherDate = new DateTime(2026, 12, 20), Narration = "As agreed", Lines = new()
                    {
                        new() { LineNum = 1, LedgerId = cash, DrCr = "C", Amount = amount, Allocations = new() }, new() { LineNum = 2, LedgerId = supplier, DrCr = "D", Amount = amount, Allocations = new() },
                    },
                };
                async Task<ApiResponse<VoucherSavedDto>> Save(VoucherDto v, int user = 3) => await vouchers.Save(7, 1, user, "10.0.0.5", v.VoucherTypeId, v);
                async Task<(int Vouchers, int Lines, int Audit)> Books() => (await Int("SELECT COUNT(*) FROM fin.Voucher"), await Int("SELECT COUNT(*) FROM fin.VoucherLedgerEntry"), await Int("SELECT COUNT(*) FROM fin.VoucherAudit"));
                async Task<ApprovalDetailDto> Open(ApprovalCaller who, int id) { var r = await svc.Get(who, "R", id); Assert.True(r.Success, r.Message); return r.Data!; }

                // without the script every voucher is saved as before, and the page says it is not set up
                var direct = await Save(Pay(900)); Assert.True(direct.Success, direct.Message);
                Assert.Equal(FinanceService.NotSetUp, (await svc.List(admin, new())).Message);
                await Exec(cs, Project(Script)); await Exec(cs, Project(Script));

                // ── switched off: a rule alone holds nothing ─────
                await Exec(cs, "INSERT INTO fin.ApprovalRule (CompanyId, VoucherTypeId, LocationId, MinAmount, ApproverRoleId, IsActive) VALUES (7, 4, 0, 50000, 2, 1), (7, 5, 0, 1000, 2, 1);");
                var big = await Save(Pay(60000)); Assert.Null(big.Data!.ApprovalId); Assert.NotNull(big.Data.VoucherNo);
                await Exec(cs, "MERGE fin.Setting AS t USING (SELECT 7 AS CompanyId) s ON t.CompanyId = 7 AND t.SettingKey = 'Approval.Enabled' WHEN MATCHED THEN UPDATE SET SettingValue = N'1' WHEN NOT MATCHED THEN INSERT (CompanyId, SettingKey, SettingValue) VALUES (7, 'Approval.Enabled', N'1');");

                // ── switched on: below the amount it posts; at the amount it waits and the books do not move ─────
                var small = await Save(Pay(49999.99m)); Assert.True(small.Success, small.Message); Assert.Null(small.Data!.ApprovalId);
                var before = await Books();
                Assert.False((await Save(Bad(Pay(60000)))).Success);      // a wrong one is refused at once, not kept
                Assert.Equal(0, await Int("SELECT COUNT(*) FROM fin.ApprovalRequest"));
                var held = await Save(Pay(50000)); Assert.True(held.Success, held.Message);
                var id = held.Data!.ApprovalId!.Value;
                Assert.Equal((0, null), (held.Data.VoucherId, held.Data.VoucherNo)); Assert.Contains("waiting for approval by Manager", held.Message);
                Assert.Equal(before, await Books());

                // ── who sees it ─────
                Assert.Equal((1, 1, 1), ((await svc.Count(admin)).Data, (await svc.Count(manager)).Data, (await svc.List(maker, new())).Data!.Rows.Count));
                Assert.Equal((0, 0, 0), ((await svc.Count(maker)).Data, (await svc.Count(aluva)).Data, (await svc.Count(stranger)).Data));
                Assert.Empty((await svc.List(other, new() { State = 0 })).Data!.Rows); Assert.Empty((await svc.List(stranger, new() { State = 0 })).Data!.Rows);
                Assert.Equal(FinanceApprovalService.NotFound, (await svc.Get(other, "R", id)).Message); Assert.Equal(FinanceApprovalService.NotFound, (await svc.Get(aluva, "R", id)).Message);
                var d = await Open(manager, id);
                Assert.True(d.Row.CanDecide); Assert.False((await Open(maker, id)).Row.CanDecide); Assert.Null(d.Row.VoucherNo);
                Assert.Equal(49999.99m + 60000 + 900, d.PartyBalance);      // what was paid so far, this one not in it
                Assert.Contains(d.Fields, f => f.Field == "Amount" && f.New == "50,000.00"); Assert.DoesNotContain(d.Fields, f => f.Field == "Number");
                Assert.Single((await svc.Waiting(maker, 4, supplier, 0)).Data!); Assert.Empty((await svc.Waiting(maker, 4, supplier, id)).Data!);

                // ── only the role decides; sent back with a reason; the one who entered it corrects it ─────
                Assert.Contains("Only the Manager role", (await svc.Approve(maker, "R", id, new() { Version = d.Row.Version })).Message);
                Assert.Contains("Type why", (await svc.SendBack(manager, "R", id, new() { Version = d.Row.Version })).Message);
                Assert.True((await svc.SendBack(manager, "R", id, new() { Version = d.Row.Version, Reason = "Pay only 55,000 now" })).Success);
                d = await Open(maker, id); Assert.Equal((R.SentBack, "Pay only 55,000 now", "Anitha Mathew"), (d.Row.State, d.Row.Reason, d.Row.DecidedByName));
                Assert.False((await svc.Approve(manager, "R", id, new() { Version = d.Row.Version })).Success);
                VoucherDto Again(decimal amount, long version) { var v = Pay(amount); v.ApprovalId = id; v.ApprovalVersion = version; return v; }
                Assert.Contains("entered by someone else", (await Save(Again(55000, d.Row.Version), 4)).Message);
                Assert.Contains("changed in the meantime", (await Save(Again(55000, d.Row.Version - 1))).Message);
                var corrected = await Save(Again(55000, d.Row.Version)); Assert.Equal(id, corrected.Data!.ApprovalId);
                Assert.Contains("changed in the meantime", (await svc.Approve(manager, "R", id, new() { Version = d.Row.Version })).Message);      // not the one the approver looked at
                Assert.Equal(before, await Books());

                // ── two people approve at the same time: one voucher ─────
                d = await Open(manager, id); Assert.Equal(55000, d.Row.Amount);
                var both = await Task.WhenAll(svc.Approve(manager, "R", id, new() { Version = d.Row.Version }), svc.Approve(admin, "R", id, new() { Version = d.Row.Version }));
                Assert.Single(both, r => r.Success);
                var posted = both.Single(r => r.Success); var vid = posted.Data;
                Assert.Equal(before.Vouchers + 1, (await Books()).Vouchers);
                Assert.Equal((3, 55000, 3), (await Int($"SELECT CreatedBy FROM fin.Voucher WHERE VoucherId = {vid}"), await Int($"SELECT CONVERT(INT, Amount) FROM fin.Voucher WHERE VoucherId = {vid}"), (await Open(manager, id)).Row.State));
                Assert.NotNull(await Scalar($"SELECT ApprovedBy FROM fin.Voucher WHERE VoucherId = {vid} AND ApprovedBy IS NOT NULL"));
                Assert.Equal(1, await Int($"SELECT COUNT(*) FROM fin.VoucherAudit WHERE VoucherId = {vid} AND Snapshot LIKE N'%\"event\":\"Approved\"%'"));
                // the numbers have no hole
                Assert.Equal(await Int($"SELECT MAX(SeqNo) FROM fin.Voucher WHERE SeriesId = {pv}"), await Int($"SELECT COUNT(*) FROM fin.Voucher WHERE SeriesId = {pv}"));

                // ── a change of a voucher in the books: also when the amount is made smaller ─────
                var v0 = (await vouchers.GetAny(7, 1, big.Data.VoucherId)).Data!;
                var change = await Save(Pay(100, v0.VoucherId, v0.Version)); var cid = change.Data!.ApprovalId!.Value;
                Assert.Contains($"The change of {v0.VoucherNo} is waiting", change.Message);
                Assert.Equal(60000, await Int($"SELECT CONVERT(INT, Amount) FROM fin.Voucher WHERE VoucherId = {v0.VoucherId}"));
                Assert.Contains("already", (await Save(Pay(200, v0.VoucherId, v0.Version), 4)).Message);
                d = await Open(manager, cid); Assert.True(d.Row.IsChange); Assert.Contains(d.Fields, f => f.Field == "Amount" && f.Old == "60,000.00" && f.New == "100.00");
                // cancelled while the change waits: the books refuse, and it keeps waiting
                Assert.True((await vouchers.Cancel(7, 1, 1, null, 4, v0.VoucherId, new() { Version = v0.Version, Reason = "Paid twice" })).Success);
                d = await Open(manager, cid); var refused = await svc.Approve(manager, "R", cid, new() { Version = d.Row.Version });
                Assert.False(refused.Success); Assert.StartsWith("Not approved:", refused.Message); Assert.Equal(R.Waiting, (await Open(manager, cid)).Row.State);
                Assert.Contains("Only the person", (await svc.Withdraw(manager, cid, new() { Version = d.Row.Version })).Message);
                Assert.True((await svc.Withdraw(maker, cid, new() { Version = d.Row.Version })).Success);

                // ── the owner can choose the roles every tenant database has, never Customer or a role of another tenant ─────
                var roles = (await h.ExecuteDataSetAsync("fin.sp_Series_List", new[] { new SqlParameter("@CompanyId", 7) })).Tables[3].Rows.Cast<System.Data.DataRow>().Select(r => r["RoleName"]!.ToString());
                Assert.Equal(new[] { "Accountant", "Admin", "Manager", "Storekeeper" }, roles);

                // ── a run that is undone takes its waiting copies with it ─────
                await Exec(cs, "UPDATE fin.ApprovalRule SET MinAmount = 10 WHERE VoucherTypeId = 4");
                var copy = await Save(Pay(700)); await Exec(cs, $"UPDATE fin.ApprovalRequest SET BatchId = 77 WHERE RequestId = {copy.Data!.ApprovalId}");
                Assert.Equal(1, (await new ApprovalGate(h).WaitingInBatches(7, 1))[77]); Assert.Empty(await new ApprovalGate(h).WaitingInBatches(7, 3));
                Assert.Equal(1, await new ApprovalGate(h).WithdrawBatch(7, 77, "Wrong month", 1)); Assert.Equal(R.Withdrawn, (await Open(maker, copy.Data.ApprovalId!.Value)).Row.State);
                var c0 = (await svc.List(admin, new() { State = 0 })).Data!; Assert.Equal((0, 1), (c0.Counts.Waiting, c0.Counts.Approved)); Assert.Equal(new[] { "Aluva", "Koratty" }, c0.Branches.Select(b => b.Name).OrderBy(x => x));
            }
            finally { SqlConnection.ClearAllPools(); await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}]"); }
        }

        /// <summary>Debit and credit differ.</summary>
        private static VoucherDto Bad(VoucherDto v) { v.Lines[0].Amount -= 1; return v; }
    }
}
