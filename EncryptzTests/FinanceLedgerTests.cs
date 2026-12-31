using System.Diagnostics;
using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Finance › Masters (page 2): ledger rules, script 63, API boundary, and a real run on LocalDB.</summary>
    public class FinanceLedgerTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);
        private static string ValidGstin(string first14) => first14 + FinanceRules.GstinCheckChar(first14);

        private static LedgerDto Party(string? gstin = null) => new()
        {
            Name = "  Kerala Electricals Supply ", PartyRole = 3, GSTIN = gstin, Mobile = "+91 94470 55120", Pin = "680001",
            IsBillWise = true, CreditDays = 30, BankName = "should go", TaxType = 1,
        };

        // ── rules ──

        [Fact]
        public void Finance_prints_read_only_the_letterhead_never_bank_or_terms()
        {
            var keys = EncryptzAPI.Controllers.FinanceController.PrintHeaderKeys;
            Assert.Contains("Print.CompanyName", keys);
            Assert.Contains("Print.CompanyGSTIN", keys);
            Assert.Contains("Print.HeaderImage", keys);
            Assert.DoesNotContain(keys, k => k.StartsWith("Print.Bank") || k == "Print.Terms" || k == "Print.Warranty" || k == "Print.SealImage");

            var api = Source("EncryptzAPI", "Controllers", "FinanceController.cs");
            var start = api.IndexOf("[HttpGet(\"print-header\")]");
            Assert.True(start > 0, "GET api/finance/print-header is missing");
            var body = api.Substring(start, Math.Min(600, api.Length - start));
            Assert.DoesNotContain("IsOwner()", body);      // every Finance user prints with the letterhead
            Assert.DoesNotContain("HttpPut", body);         // read only
        }

        [Fact]
        public void A_party_takes_its_state_and_PAN_from_the_GSTIN()
        {
            var l = Party();
            l.GSTIN = ValidGstin("32AAFCK5678M1Z").ToLowerInvariant();
            Assert.Null(LedgerRules.Prepare(l, LedgerKind.Party));
            Assert.Equal("32", l.StateCode);
            Assert.Equal("AAFCK5678M", l.PAN);
            Assert.Equal(1, l.GstRegType);
            Assert.Equal("Kerala Electricals Supply", l.Name);
            Assert.Equal("9447055120", l.Mobile);
            // fields of another kind are emptied
            Assert.Null(l.BankName);
            Assert.Null(l.TaxType);
        }

        [Fact]
        public void A_wrong_GSTIN_PAN_mobile_or_PIN_is_refused()
        {
            var bad = Party("32AAFCK5678M1ZX");
            if (FinanceRules.GstinCheckChar("32AAFCK5678M1Z") == 'X') bad.GSTIN = "32AAFCK5678M1ZY";
            Assert.Equal("GSTIN check digit does not match.", LedgerRules.Prepare(bad, LedgerKind.Party));

            var pan = Party(); pan.PAN = "AAFC5678M";
            Assert.Contains("PAN", LedgerRules.Prepare(pan, LedgerKind.Party));
            var mobile = Party(); mobile.Mobile = "12345";
            Assert.Contains("mobile", LedgerRules.Prepare(mobile, LedgerKind.Party));
            var pin = Party(); pin.Pin = "06800";
            Assert.Contains("PIN", LedgerRules.Prepare(pin, LedgerKind.Party));
            var registered = Party(); registered.GstRegType = 1;
            Assert.Contains("GSTIN", LedgerRules.Prepare(registered, LedgerKind.Party));
        }

        [Fact]
        public void A_party_needs_a_role_and_an_unregistered_one_keeps_no_GSTIN()
        {
            var noRole = Party(); noRole.PartyRole = null;
            Assert.Equal("Choose Customer, Supplier or Both.", LedgerRules.Prepare(noRole, LedgerKind.Party));
            var walkIn = Party(ValidGstin("32AAFCK5678M1Z")); walkIn.GstRegType = 3;
            Assert.Null(LedgerRules.Prepare(walkIn, LedgerKind.Party));
            Assert.Null(walkIn.GSTIN);
        }

        [Fact]
        public void Bank_and_tax_ledgers_are_checked_and_keep_only_their_fields()
        {
            var bank = new LedgerDto { Name = "Federal Bank", BankName = "Federal Bank", AccountNo = "1452 0100 4521", Ifsc = "fdrl0001452", PartyRole = 1, Mobile = "9447055120" };
            Assert.Null(LedgerRules.Prepare(bank, LedgerKind.Bank));
            Assert.Equal("FDRL0001452", bank.Ifsc);
            Assert.Equal("145201004521", bank.AccountNo);
            Assert.Null(bank.PartyRole);
            Assert.Null(bank.Mobile);
            bank.Ifsc = "FDRL1001452";
            Assert.Contains("IFSC", LedgerRules.Prepare(bank, LedgerKind.Bank));

            // one ledger for sales and purchases unless a side is chosen; no rate (the item gives it)
            var tax = new LedgerDto { Name = "CGST", TaxType = 1, TaxRate = 9m };
            Assert.Null(LedgerRules.Prepare(tax, LedgerKind.Tax));
            Assert.Equal(3, tax.TaxSide);
            Assert.Null(tax.TaxRate);
            tax.TaxSide = 2;
            Assert.Null(LedgerRules.Prepare(tax, LedgerKind.Tax));
            tax.TaxSide = 4;
            Assert.Equal("Choose Output, Input or Both.", LedgerRules.Prepare(tax, LedgerKind.Tax));
            tax.TaxSide = 3; tax.TaxType = 7;
            Assert.Equal("Choose the tax type.", LedgerRules.Prepare(tax, LedgerKind.Tax));
        }

        [Fact]
        public void A_system_ledger_keeps_its_group_tax_type_and_side()
        {
            var old = new LedgerDto { LedgerId = 5, Name = "CGST", GroupId = 20, TaxType = 1, TaxSide = 3, IsSystem = true };
            LedgerDto Copy() => new() { LedgerId = 5, Name = "CGST Kerala", GroupId = 20, TaxType = 1, TaxSide = 3 };
            Assert.Null(LedgerRules.SystemProblem(old, Copy()));   // renaming is fine
            var moved = Copy(); moved.GroupId = 8;
            Assert.Equal("A system ledger stays in its group.", LedgerRules.SystemProblem(old, moved));
            var cess = Copy(); cess.TaxType = 4;
            Assert.Equal("The tax type and side of a system ledger cannot be changed.", LedgerRules.SystemProblem(old, cess));
            var side = Copy(); side.TaxSide = 1;
            Assert.Equal("The tax type and side of a system ledger cannot be changed.", LedgerRules.SystemProblem(old, side));
            old.IsSystem = false;
            Assert.Null(LedgerRules.SystemProblem(old, cess));
            Assert.Null(LedgerRules.SystemProblem(null, cess));
        }

        [Fact]
        public void Openings_are_one_per_branch_with_Dr_or_Cr()
        {
            var l = new LedgerDto { Name = "Office Rent", Openings = { new() { LocationId = 1, Amount = 100m, DrCr = "d" } } };
            Assert.Null(LedgerRules.Prepare(l, LedgerKind.Other));
            Assert.Equal("D", l.Openings[0].DrCr);
            l.Openings.Add(new() { LocationId = 1, Amount = 5m, DrCr = "C" });
            Assert.Equal("One opening balance per branch.", LedgerRules.Prepare(l, LedgerKind.Other));
            l.Openings.RemoveAt(1);
            l.Openings[0].Amount = -1m;
            Assert.Contains("negative", LedgerRules.Prepare(l, LedgerKind.Other));
            l.Openings[0].Amount = 1.005m;
            Assert.Contains("2 decimals", LedgerRules.Prepare(l, LedgerKind.Other));
        }

        [Fact]
        public void Ship_to_addresses_need_a_name_and_one_default_at_most()
        {
            var l = Party();
            l.Addresses.Add(new() { Label = "Godown", Address = "Ollur", Pin = "680306", IsDefault = true });
            l.Addresses.Add(new() { Label = "Site 2", Address = "Chalakudy", IsDefault = true });
            Assert.Contains("one ship-to", LedgerRules.Prepare(l, LedgerKind.Party));
            l.Addresses[1].IsDefault = false; l.Addresses[1].Label = " ";
            Assert.Contains("name and the address", LedgerRules.Prepare(l, LedgerKind.Party));
        }

        [Fact]
        public void The_audit_lists_only_what_changed()
        {
            var old = new LedgerDto { Name = "Rent", CreditDays = 15, Openings = { new() { LocationId = 1, Amount = 0m, DrCr = "D" } } };
            var now = new LedgerDto { Name = "Rent", CreditDays = 30, Openings = { new() { LocationId = 1, Amount = 500m, DrCr = "D" } } };
            var json = LedgerRules.Changes(old, now);
            Assert.Contains("\"field\":\"Credit days\",\"old\":\"15\",\"new\":\"30\"", json);
            Assert.Contains("\"field\":\"Opening\",\"old\":\"\",\"new\":\"1: 500.00 Dr\"", json);
            Assert.DoesNotContain("\"Name\"", json);
            Assert.Equal("[]", LedgerRules.Changes(now, now));
        }

        // ── script 63 ──

        [Fact]
        public void Script_63_only_adds_and_runs_after_62()
        {
            var sql = Script("63_Finance_Ledgers.sql");
            Assert.DoesNotMatch(@"(?im)^\s*(DROP\s+TABLE|TRUNCATE|ALTER\s+TABLE\s+\S+\s+DROP)", sql);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s+\[", sql);
            Assert.Contains("Run 62_Finance_Foundation.sql first", sql);
            foreach (Match t in Regex.Matches(sql, @"CREATE TABLE (fin\.\w+)"))
                Assert.Contains($"IF OBJECT_ID('{t.Groups[1].Value}') IS NULL\nCREATE TABLE {t.Groups[1].Value}", sql);
            foreach (Match t in Regex.Matches(sql, @"CREATE TABLE fin\.\w+\s*\((?<body>.*?)\n\);", RegexOptions.Singleline))
                Assert.Matches(@"CompanyId\s+INT\s+NOT NULL", t.Groups["body"].Value);
        }

        // ── the API ──

        [Fact]
        public void Controller_is_the_accounts_module_authorized_and_takes_no_user_or_company()
        {
            var type = typeof(FinanceLedgersController);
            Assert.Equal("api/finance", type.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.Equal("ACCOUNTS", type.GetCustomAttribute<AppModuleAttribute>()!.ModuleKey);
            Assert.NotNull(type.GetCustomAttribute<AuthorizeAttribute>());
            foreach (var action in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
            {
                Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
                foreach (var parameter in action.GetParameters())
                    Assert.False(Regex.IsMatch(parameter.Name!, "user|company", RegexOptions.IgnoreCase), $"{action.Name} takes '{parameter.Name}'");
            }
            Assert.DoesNotContain("CompanyId", string.Join(",", typeof(LedgerDto).GetProperties().Select(p => p.Name)));
        }

        [Fact]
        public void Groups_and_ledgers_are_saved_by_menu_rights_not_by_owner_only()
        {
            var type = typeof(EncryptzAPI.Controllers.FinanceLedgersController);
            foreach (var (name, path, id) in new[] { ("SaveGroup", "/finance/masters/groups", "GroupId"), ("SaveLedger", "/finance/masters/ledgers", "LedgerId") })
            {
                var need = type.GetMethod(name)!.GetCustomAttribute<EncryptzAPI.Middleware.MenuRightAttribute>();
                Assert.NotNull(need);
                Assert.Equal(path, need!.MenuPath);
                Assert.Equal(EncryptzBL.Common.Tenant.MenuRightKind.Save, need.Right);
                Assert.Equal(id, need.IdProperty);
                Assert.Equal("ACCOUNTS", EncryptzBL.Common.Tenant.MenuRightRules.ModuleOf(path));
            }
            var api = Source("EncryptzAPI", "Controllers", "FinanceLedgersController.cs");
            Assert.DoesNotContain("IsOwner()", api);
        }

        [Fact]
        public void The_screens_get_the_same_answer_the_save_gets()
        {
            static EncryptzBL.Infrastructure.User.Modules.UserMenuRights Rights(bool full, bool create, bool edit, params string[] outside) => new(full,
                new Dictionary<string, EncryptzBL.Common.Tenant.MenuRightRow> { ["finance/masters/ledgers"] = new("finance/masters/ledgers", true, create, edit, false) },
                new HashSet<string>(outside));
            var accountant = Rights(false, true, false);
            Assert.Equal(new FinanceMenuRightsDto { Create = true, Edit = false }, FinanceMenuRightsDto.Of(accountant, "/finance/masters/ledgers"), new RightsEq());
            Assert.Equal(new FinanceMenuRightsDto(), FinanceMenuRightsDto.Of(accountant, "/finance/masters/groups"), new RightsEq());   // not ticked
            Assert.Equal(new FinanceMenuRightsDto { Create = true, Edit = true }, FinanceMenuRightsDto.Of(Rights(true, false, false), "/finance/masters/groups"), new RightsEq());
            Assert.Equal(new FinanceMenuRightsDto(), FinanceMenuRightsDto.Of(Rights(true, true, true, "finance/masters/ledgers"), "/finance/masters/ledgers"), new RightsEq());   // outside the plan
        }

        private sealed class RightsEq : IEqualityComparer<FinanceMenuRightsDto>
        {
            public bool Equals(FinanceMenuRightsDto? x, FinanceMenuRightsDto? y) => x!.Create == y!.Create && x.Edit == y.Edit;
            public int GetHashCode(FinanceMenuRightsDto o) => (o.Create ? 1 : 0) + (o.Edit ? 2 : 0);
        }

        [Fact]
        public void Finance_settings_stay_for_the_owner_only()
        {
            var api = Source("EncryptzAPI", "Controllers", "FinanceController.cs");
            foreach (var name in new[] { "SaveSettings", "SaveSeries", "SaveCostCentre", "SaveProject", "SaveApprovalRule" })
                Assert.Contains($"IsOwner() ? Ok(await _finance.{name}(", api);
            Assert.Contains("Groups = FinanceMenuRightsDto.Of(", api);
            Assert.Contains("Ledgers = FinanceMenuRightsDto.Of(", api);
        }

        [Fact]
        public void The_menu_rows_of_groups_and_ledgers_are_added_for_user_rights()
        {
            var sql = Source("EncryptzAPI", "Database", "MainDB", "88_Finance_Menu_Rights.sql");
            Assert.Contains("/finance/masters/groups", sql);
            Assert.Contains("/finance/masters/ledgers", sql);
            Assert.Contains("ModuleKey = 'ACCOUNTS'", sql);
            Assert.Contains("WHERE NOT EXISTS", sql);
            Assert.DoesNotContain("DELETE", sql.ToUpperInvariant().Replace("CANDELETE", ""));
        }

        [Fact]
        public void A_user_with_only_Finance_is_copied_into_the_tenant_database()
        {
            // Finance works in the tenant database: an accountant with no other application must still be mirrored there
            Assert.True(EncryptzBL.Common.Tenant.ModuleAccess.MirrorsMembers("ACCOUNTS"));
            var sql = Source("EncryptzAPI", "Database", "MainDB", "88_Finance_Menu_Rights.sql");
            var proc = sql[sql.IndexOf("CREATE OR ALTER PROCEDURE dbo.sp_Company_GetUsersForSync", StringComparison.Ordinal)..];
            Assert.Equal(2, Regex.Matches(proc, "'SERVICE', 'CRM', 'SALES', 'SUPPLYCHAIN', 'ACCOUNTS'").Count);
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_groups_ledgers_and_their_rules_hold()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZFL_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
            async Task Exec(string connection, string sql)
            {
                await using var c = new SqlConnection(connection);
                await c.OpenAsync();
                foreach (var batch in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline).Where(b => b.Trim().Length > 0))
                {
                    await using var cmd = new SqlCommand(batch, c) { CommandTimeout = 120 };
                    await cmd.ExecuteNonQueryAsync();
                }
            }
            async Task<object?> Scalar(string sql)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand(sql, c);
                return await cmd.ExecuteScalarAsync();
            }
            async Task<(bool Ok, string Message, int Id)> Save(string sql)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand(sql, c);
                await using var r = await cmd.ExecuteReaderAsync();
                Assert.True(await r.ReadAsync());
                return (Convert.ToBoolean(r["Success"]), r["Message"].ToString()!, Convert.ToInt32(r["Id"]));
            }

            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL,
                            LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), CompanyId INT NOT NULL, IsActive BIT NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Kochi'), (7, 1, N'Calicut'), (8, 1, N'Other tenant');");
                await Exec(cs, Script("62_Finance_Foundation.sql"));

                // twice: still 28 groups and 18 system ledgers per tenant
                await Exec(cs, Script("63_Finance_Ledgers.sql"));
                // company 8 as seeded before 2026-12-18: Output and Input per GST tax; Input CGST has an opening
                await Exec(cs, @"
UPDATE fin.Ledger SET SystemKey = 'OUT_' + SystemKey, Name = N'Output ' + Name, TaxSide = 1 WHERE CompanyId = 8 AND SystemKey IN ('CGST', 'SGST', 'IGST', 'CESS');
INSERT INTO fin.Ledger (CompanyId, GroupId, Name, TaxType, TaxSide, IsBillWise, IsSystem, SystemKey)
SELECT 8, GroupId, N'Input ' + SUBSTRING(Name, 8, 10), TaxType, 2, 0, 1, 'IN_' + SUBSTRING(SystemKey, 5, 10) FROM fin.Ledger WHERE CompanyId = 8 AND SystemKey LIKE 'OUT[_]%';
INSERT INTO fin.LedgerOpening (CompanyId, LedgerId, LocationId, Amount, DrCr)
SELECT 8, LedgerId, 3, 500, 'D' FROM fin.Ledger WHERE CompanyId = 8 AND SystemKey = 'IN_CGST';");
                await Exec(cs, Script("63_Finance_Ledgers.sql"));
                Assert.Equal(18, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Ledger WHERE CompanyId = 8 AND IsSystem = 1")));
                Assert.Equal("CGST|SGST|IGST|Cess", await Scalar("SELECT STRING_AGG(Name, '|') WITHIN GROUP (ORDER BY TaxType) FROM fin.Ledger WHERE CompanyId = 8 AND SystemKey IN ('CGST', 'SGST', 'IGST', 'CESS') AND TaxSide = 3"));
                Assert.Equal("Input CGST", await Scalar("SELECT Name FROM fin.Ledger WHERE CompanyId = 8 AND IsSystem = 0 AND Name LIKE N'Input%'"));   // kept: it has an opening
                Assert.Equal(1, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Ledger WHERE CompanyId = 8 AND Name LIKE N'Input%'")));
                Assert.Equal(4, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Ledger WHERE CompanyId = 7 AND TaxSide = 3 AND IsSystem = 1")));
                Assert.Equal(28, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.AccountGroup WHERE CompanyId = 7")));
                Assert.Equal(15, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.AccountGroup WHERE CompanyId = 7 AND ParentGroupId IS NULL")));
                Assert.Equal(18, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Ledger WHERE CompanyId = 7 AND IsSystem = 1")));
                Assert.Equal(28, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.AccountGroup WHERE CompanyId = 8")));

                int G(int systemNo) => Convert.ToInt32(Scalar($"SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = 7 AND SystemNo = {systemNo}").Result);
                var debtors = G(27); var creditors = G(26); var currentLiab = G(4); var indirectExp = G(8);
                Assert.Equal("Current Assets", await Scalar($"SELECT p.Name FROM fin.AccountGroup g JOIN fin.AccountGroup p ON p.GroupId = g.ParentGroupId WHERE g.GroupId = {debtors}"));

                // groups: the 28 are locked; an own sub-group takes the parent's nature and kind and cannot change nature
                Assert.False((await Save($"EXEC fin.sp_Group_Save @CompanyId = 7, @GroupId = {debtors}, @ParentGroupId = {G(3)}, @Name = N'Debtors', @UserId = 5")).Ok);
                var staff = await Save($"EXEC fin.sp_Group_Save @CompanyId = 7, @ParentGroupId = {creditors}, @Name = N'Staff Payables', @UserId = 5");
                Assert.True(staff.Ok);
                Assert.Equal(1, Convert.ToInt32(await Scalar($"SELECT LedgerKind FROM fin.AccountGroup WHERE GroupId = {staff.Id}")));
                Assert.False((await Save($"EXEC fin.sp_Group_Save @CompanyId = 7, @GroupId = {staff.Id}, @ParentGroupId = {indirectExp}, @Name = N'Staff Payables', @UserId = 5")).Ok);
                Assert.True((await Save($"EXEC fin.sp_Group_Save @CompanyId = 7, @GroupId = {staff.Id}, @ParentGroupId = {currentLiab}, @Name = N'Staff Payables', @UserId = 5")).Ok);
                var sub = await Save($"EXEC fin.sp_Group_Save @CompanyId = 7, @ParentGroupId = {staff.Id}, @Name = N'Drivers', @UserId = 5");
                Assert.False((await Save($"EXEC fin.sp_Group_Save @CompanyId = 7, @GroupId = {staff.Id}, @ParentGroupId = {sub.Id}, @Name = N'Staff Payables', @UserId = 5")).Ok);
                Assert.False((await Save($"EXEC fin.sp_Group_Save @CompanyId = 7, @ParentGroupId = {creditors}, @Name = N'Sundry Debtors', @UserId = 5")).Ok);

                // ledgers: name unique per tenant, openings per branch, a stale copy is refused
                var kes = await Save($@"EXEC fin.sp_Ledger_Save @CompanyId = 7, @GroupId = {creditors}, @Name = N'Kerala Electricals Supply', @PartyRole = 3,
                    @Openings = N'[{{""LocationId"":1,""Amount"":45000,""DrCr"":""C""}},{{""LocationId"":2,""Amount"":0,""DrCr"":""D""}}]',
                    @Addresses = N'[{{""Label"":""Godown"",""Address"":""Ollur"",""Pin"":""680306"",""IsDefault"":true}}]', @UserId = 5");
                Assert.True(kes.Ok, kes.Message);
                Assert.Equal(1, Convert.ToInt32(await Scalar($"SELECT COUNT(*) FROM fin.LedgerOpening WHERE LedgerId = {kes.Id}")));
                Assert.Equal(1, Convert.ToInt32(await Scalar($"SELECT COUNT(*) FROM fin.PartyAddress WHERE LedgerId = {kes.Id}")));
                Assert.False((await Save($"EXEC fin.sp_Ledger_Save @CompanyId = 7, @GroupId = {debtors}, @Name = N'Kerala Electricals Supply', @PartyRole = 1, @UserId = 5")).Ok);
                Assert.False((await Save($"EXEC fin.sp_Ledger_Save @CompanyId = 8, @GroupId = {debtors}, @Name = N'x', @UserId = 5")).Ok);   // a group of another tenant
                Assert.False((await Save($"EXEC fin.sp_Ledger_Save @CompanyId = 7, @GroupId = {indirectExp}, @Name = N'Bad branch', @Openings = N'[{{\"LocationId\":3,\"Amount\":5,\"DrCr\":\"D\"}}]', @UserId = 5")).Ok);   // a branch of another tenant

                var version = Convert.ToInt64(await Scalar($"SELECT CONVERT(BIGINT, RowVer) FROM fin.Ledger WHERE LedgerId = {kes.Id}"));
                Assert.True((await Save($"EXEC fin.sp_Ledger_Save @CompanyId = 7, @LedgerId = {kes.Id}, @Version = {version}, @GroupId = {creditors}, @Name = N'Kerala Electricals', @PartyRole = 3, @UserId = 5")).Ok);
                var stale = await Save($"EXEC fin.sp_Ledger_Save @CompanyId = 7, @LedgerId = {kes.Id}, @Version = {version}, @GroupId = {creditors}, @Name = N'Kerala Electricals 2', @PartyRole = 3, @UserId = 5");
                Assert.False(stale.Ok);
                Assert.Contains("Someone else changed", stale.Message);
                // openings and addresses not sent are kept
                Assert.Equal(1, Convert.ToInt32(await Scalar($"SELECT COUNT(*) FROM fin.LedgerOpening WHERE LedgerId = {kes.Id}")));

                // a system ledger stays in its group and stays active, but can be renamed
                var cash = Convert.ToInt32(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE CompanyId = 7 AND SystemKey = 'CASH'"));
                var cashVer = Convert.ToInt64(await Scalar($"SELECT CONVERT(BIGINT, RowVer) FROM fin.Ledger WHERE LedgerId = {cash}"));
                Assert.False((await Save($"EXEC fin.sp_Ledger_Save @CompanyId = 7, @LedgerId = {cash}, @Version = {cashVer}, @GroupId = {G(16)}, @Name = N'Cash', @UserId = 5")).Ok);
                Assert.False((await Save($"EXEC fin.sp_Ledger_Save @CompanyId = 7, @LedgerId = {cash}, @Version = {cashVer}, @GroupId = {G(18)}, @Name = N'Cash', @IsActive = 0, @UserId = 5")).Ok);
                Assert.True((await Save($"EXEC fin.sp_Ledger_Save @CompanyId = 7, @LedgerId = {cash}, @Version = {cashVer}, @GroupId = {G(18)}, @Name = N'Cash in Hand', @UserId = 5")).Ok);
                await Exec(cs, "EXEC fin.sp_EnsureLedgerDefaults @CompanyId = 7");
                Assert.Equal(18, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Ledger WHERE CompanyId = 7 AND IsSystem = 1")));

                // a group with active ledgers cannot be deactivated
                await Save($"EXEC fin.sp_Ledger_Save @CompanyId = 7, @GroupId = {staff.Id}, @Name = N'Rajan (driver)', @PartyRole = 2, @UserId = 5");
                Assert.False((await Save($"EXEC fin.sp_Group_Save @CompanyId = 7, @GroupId = {staff.Id}, @ParentGroupId = {currentLiab}, @Name = N'Staff Payables', @IsActive = 0, @UserId = 5")).Ok);

                // the list: balance from the openings, group with its sub-groups, keyset paging
                Assert.Equal(-45000m, Convert.ToDecimal(await Scalar($"CREATE TABLE #r (LedgerId INT, Name NVARCHAR(150), Alias NVARCHAR(100), GroupId INT, GroupName NVARCHAR(100), LedgerKind TINYINT, Nature TINYINT, PartyRole TINYINT, GSTIN CHAR(15), Mobile VARCHAR(15), TaxType TINYINT, TaxSide TINYINT, TaxRate DECIMAL(6,3), IsSystem BIT, IsActive BIT, Balance DECIMAL(18,2)); INSERT INTO #r EXEC fin.sp_Ledger_List @CompanyId = 7, @Search = N'kerala'; SELECT Balance FROM #r")));
                Assert.Equal(2, Convert.ToInt32(await Scalar($"CREATE TABLE #r (LedgerId INT, Name NVARCHAR(150), Alias NVARCHAR(100), GroupId INT, GroupName NVARCHAR(100), LedgerKind TINYINT, Nature TINYINT, PartyRole TINYINT, GSTIN CHAR(15), Mobile VARCHAR(15), TaxType TINYINT, TaxSide TINYINT, TaxRate DECIMAL(6,3), IsSystem BIT, IsActive BIT, Balance DECIMAL(18,2)); INSERT INTO #r EXEC fin.sp_Ledger_List @CompanyId = 7, @GroupId = {currentLiab}; SELECT COUNT(*) FROM #r WHERE Name IN (N'Kerala Electricals', N'Rajan (driver)')")));

                // 10,000 ledgers: a search page answers fast
                await Exec(cs, $@"INSERT INTO fin.Ledger (CompanyId, GroupId, Name, PartyRole, Mobile)
                    SELECT TOP 10000 7, {debtors}, N'Customer ' + RIGHT('00000' + CAST(ROW_NUMBER() OVER (ORDER BY (SELECT 1)) AS VARCHAR(5)), 5), 1,
                           '98' + RIGHT('00000000' + CAST(ROW_NUMBER() OVER (ORDER BY (SELECT 1)) AS VARCHAR(8)), 8)
                    FROM sys.all_objects a CROSS JOIN sys.all_objects b");
                await Scalar("EXEC fin.sp_Ledger_List @CompanyId = 7, @Take = 201");   // warm
                // the best of five: another program on the computer may slow one of them down
                var best = long.MaxValue;
                for (var i = 0; i < 5 && best >= 600; i++)
                {
                    var watch = Stopwatch.StartNew();
                    await Scalar("EXEC fin.sp_Ledger_List @CompanyId = 7, @Search = N'0999', @Take = 201");
                    await Scalar("EXEC fin.sp_Ledger_List @CompanyId = 7, @AfterName = N'Customer 05000', @Take = 201");
                    best = Math.Min(best, watch.ElapsedMilliseconds);
                }
                Assert.True(best < 600, $"two list pages took {best} ms");
            }
            finally
            {
                await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];");
            }
        }
    }
}
