using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Finance › Masters › Opening Balances (page 3): rules, script 64, the API boundary, and a real run on LocalDB.</summary>
    public class FinanceOpeningTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);

        // ── rules ──

        [Fact]
        public void Typed_openings_are_one_per_ledger_with_Dr_or_Cr()
        {
            var dto = new OpeningSaveDto { LocationId = 5, Rows = { new() { LedgerId = 1, Amount = 100m, DrCr = "cr" }, new() { LedgerId = 2, Amount = 0m, DrCr = "D" } } };
            Assert.Null(OpeningRules.EntriesProblem(dto));
            Assert.Equal("C", dto.Rows[0].DrCr);
            dto.Rows.Add(new() { LedgerId = 1, Amount = 5m, DrCr = "D" });
            Assert.Equal("A ledger is in the list twice.", OpeningRules.EntriesProblem(dto));
            Assert.Equal("Choose the branch.", OpeningRules.EntriesProblem(new OpeningSaveDto { Rows = { new() { LedgerId = 1, Amount = 1m } } }));
            Assert.NotNull(OpeningRules.EntriesProblem(new OpeningSaveDto { LocationId = 5, Rows = { new() { LedgerId = 1, Amount = -1m } } }));
            Assert.NotNull(OpeningRules.EntriesProblem(new OpeningSaveDto { LocationId = 5, Rows = { new() { LedgerId = 1, Amount = 1.005m } } }));
            Assert.Equal("Nothing to save.", OpeningRules.EntriesProblem(new OpeningSaveDto { LocationId = 5 }));
        }

        [Fact]
        public void Split_rows_need_a_cost_centre_and_by_project_a_project_once_each()
        {
            OpeningSplitSaveDto Dto(params OpeningSplitDto[] rows) => new() { LedgerId = 3, LocationId = 5, Rows = rows.ToList() };
            Assert.Null(OpeningRules.SplitProblem(Dto(new OpeningSplitDto { CostCentreId = 1, FinProjectId = 9, Amount = 8000m }, new OpeningSplitDto { CostCentreId = 2, Amount = 0m }), 1));
            var cc = Dto(new OpeningSplitDto { CostCentreId = 1, FinProjectId = 9, Amount = 8000m });
            OpeningRules.SplitProblem(cc, 1);
            Assert.Null(cc.Rows[0].FinProjectId);                                   // by cost centre: no project kept
            Assert.Equal("Choose the project of every row.", OpeningRules.SplitProblem(Dto(new OpeningSplitDto { CostCentreId = 1, Amount = 5m }), 2));
            Assert.Equal("Choose the cost centre of every row.", OpeningRules.SplitProblem(Dto(new OpeningSplitDto { Amount = 5m }), 1));
            Assert.Contains("two rows", OpeningRules.SplitProblem(Dto(new OpeningSplitDto { CostCentreId = 1, FinProjectId = 9, Amount = 5m }, new OpeningSplitDto { CostCentreId = 1, FinProjectId = 9, Amount = 6m, DrCr = "C" }), 2));
            Assert.Equal("This ledger is not split by cost centre or project.", OpeningRules.SplitProblem(Dto(), 0));
        }

        [Fact]
        public void Bills_are_dated_on_or_before_the_books_start_due_after_the_credit_days_and_numbered_once()
        {
            var start = new DateTime(2026, 4, 1);
            OpeningBillSaveDto Dto(params OpeningBillDto[] rows) => new() { LedgerId = 3, LocationId = 5, Rows = rows.ToList() };
            var ok = Dto(new OpeningBillDto { BillNo = " KES/2025/1184 ", BillDate = new DateTime(2026, 2, 12), Amount = 18500m, DrCr = "C" },
                         new OpeningBillDto { RefType = 2, BillNo = "", BillDate = new DateTime(2026, 3, 20), DueDate = new DateTime(2026, 5, 1), Amount = 5000m, DrCr = "D" },
                         new OpeningBillDto { BillNo = "", Amount = 0m });                     // an empty line is dropped
            Assert.Null(OpeningRules.BillsProblem(ok, 0, start, 30));
            Assert.Equal(2, ok.Rows.Count);
            Assert.Equal("KES/2025/1184", ok.Rows[0].BillNo);
            Assert.Equal(new DateTime(2026, 3, 14), ok.Rows[0].DueDate);
            Assert.Equal("On account", ok.Rows[1].BillNo);
            Assert.Null(ok.Rows[1].DueDate);                                         // an advance has no due date
            Assert.Equal(-13500m, OpeningRules.Net(ok.Rows.Select(r => (r.Amount, r.DrCr))));

            Assert.Contains("after the books start (01-Apr-2026)", OpeningRules.BillsProblem(Dto(new OpeningBillDto { BillNo = "A", BillDate = new DateTime(2026, 4, 2), Amount = 1m }), 0, start, null));
            Assert.Equal("Bill number A is used twice.", OpeningRules.BillsProblem(Dto(new OpeningBillDto { BillNo = "A", BillDate = start, Amount = 1m }, new OpeningBillDto { BillNo = "a", BillDate = start, Amount = 2m }), 0, start, null));
            Assert.Contains("due date is before", OpeningRules.BillsProblem(Dto(new OpeningBillDto { BillNo = "A", BillDate = start, DueDate = start.AddDays(-1), Amount = 1m }), 0, start, null));
            Assert.Contains("cost centre", OpeningRules.BillsProblem(Dto(new OpeningBillDto { BillNo = "A", BillDate = start, Amount = 1m }), 1, start, null));
            Assert.Contains("project", OpeningRules.BillsProblem(Dto(new OpeningBillDto { BillNo = "A", BillDate = start, CostCentreId = 1, Amount = 1m }), 2, start, null));
            Assert.Contains("bill number", OpeningRules.BillsProblem(Dto(new OpeningBillDto { BillDate = start, Amount = 1m }), 0, start, null));
            var noCc = Dto(new OpeningBillDto { BillNo = "A", BillDate = start, CostCentreId = 4, FinProjectId = 5, Amount = 1m });
            OpeningRules.BillsProblem(noCc, 0, start, null);
            Assert.Null(noCc.Rows[0].CostCentreId);                                  // branch only: no cost centre kept
        }

        [Fact]
        public void The_history_shows_amounts_bills_and_split_rows_in_words()
        {
            Assert.Equal("185,000.00 Dr", OpeningRules.Money(185000m, "D"));
            Assert.Null(OpeningRules.MoneyOrNull(0m, "D"));
            Assert.Equal("General › General: 8,000.00 Dr; Projects › Lakeshore Mall wiring: 12,500.00 Dr", OpeningRules.SplitText(new[]
            {
                new OpeningSplitDto { CostCentreName = "Projects", FinProjectId = 2, ProjectName = "Lakeshore Mall wiring", Amount = 12500m, DrCr = "D" },
                new OpeningSplitDto { CostCentreName = "General", FinProjectId = 1, ProjectName = "General", Amount = 8000m, DrCr = "D" },
            }));
            Assert.Equal("KES/1 12-Feb-2026 due 14-Mar-2026: 18,500.00 Cr", OpeningRules.BillsText(new[]
            {
                new OpeningBillDto { BillNo = "KES/1", BillDate = new DateTime(2026, 2, 12), DueDate = new DateTime(2026, 3, 14), Amount = 18500m, DrCr = "C" },
            }));
            Assert.Null(OpeningRules.BillsText(Array.Empty<OpeningBillDto>()));
        }

        [Fact]
        public void The_ledger_form_keeps_bill_wise_and_track_by_while_bills_or_split_rows_depend_on_them()
        {
            var old = new LedgerDto { LedgerId = 7, IsBillWise = true, TrackBy = 0 };
            Assert.True(LedgerRules.OpeningIsComputed(old));
            Assert.True(LedgerRules.OpeningIsComputed(new LedgerDto { TrackBy = 2 }));
            Assert.False(LedgerRules.OpeningIsComputed(new LedgerDto()));
            Assert.Contains("turning bill-wise off", LedgerRules.DetailProblem(old, new LedgerDto { IsBillWise = false }, 2, 0));
            Assert.Contains("changing Track by", LedgerRules.DetailProblem(old, new LedgerDto { IsBillWise = true, TrackBy = 1 }, 2, 0));
            Assert.Null(LedgerRules.DetailProblem(old, new LedgerDto { IsBillWise = false, TrackBy = 1 }, 0, 0));
            var split = new LedgerDto { LedgerId = 8, TrackBy = 2 };
            Assert.Contains("changing Track by", LedgerRules.DetailProblem(split, new LedgerDto { TrackBy = 1 }, 0, 3));
            Assert.Contains("bill-wise", LedgerRules.DetailProblem(split, new LedgerDto { TrackBy = 2, IsBillWise = true }, 0, 3));
            Assert.Null(LedgerRules.DetailProblem(split, new LedgerDto { TrackBy = 2, Name = "Renamed" }, 0, 3));
            Assert.Equal("Choose Branch only, Cost centre or Project.", LedgerRules.Prepare(new LedgerDto { Name = "Rent", TrackBy = 3 }, LedgerKind.Other));
            Assert.Contains("Track by", LedgerRules.Changes(new LedgerDto { Name = "A" }, new LedgerDto { Name = "A", TrackBy = 1 }));
        }

        // ── scripts ──

        [Fact]
        public void Script_64_only_adds_and_runs_after_63()
        {
            var sql = Script("64_Finance_Openings.sql");
            Assert.DoesNotMatch(@"(?im)^\s*(DROP\s+TABLE|TRUNCATE|ALTER\s+TABLE\s+\S+\s+DROP)", sql);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s+\[", sql);
            Assert.Contains("Run 63_Finance_Ledgers.sql first", sql);
            foreach (Match t in Regex.Matches(sql, @"CREATE TABLE (fin\.\w+)"))
                Assert.Contains($"IF OBJECT_ID('{t.Groups[1].Value}') IS NULL\nCREATE TABLE {t.Groups[1].Value}", sql);
            foreach (Match t in Regex.Matches(sql, @"CREATE TABLE fin\.\w+\s*\((?<body>.*?)\n\);", RegexOptions.Singleline))
            {
                Assert.Matches(@"CompanyId\s+INT\s+NOT NULL", t.Groups["body"].Value);
                Assert.Matches(@"ProjectId\s+INT\s+NOT NULL", t.Groups["body"].Value);
                Assert.Matches(@"LocationId\s+INT\s+NOT NULL", t.Groups["body"].Value);
            }
            // the ledger column is added once, guarded, in 63 (its procedures use it)
            Assert.Contains("IF COL_LENGTH('fin.Ledger', 'TrackBy') IS NULL", Script("63_Finance_Ledgers.sql"));
        }

        [Fact]
        public void Script_65_only_adds_and_the_project_customer_is_checked_and_audited()
        {
            var sql = Script("65_Finance_Project_Customer.sql");
            Assert.DoesNotMatch(@"(?im)^\s*(DROP\s+TABLE|TRUNCATE|ALTER\s+TABLE\s+\S+\s+DROP)", sql);
            Assert.DoesNotMatch(@"(?im)^\s*USE\s+\[", sql);
            Assert.Contains("IF OBJECT_ID('fin.FK_fin_Project_CustomerLedger', 'F') IS NULL", sql);
            Assert.Contains("g.LedgerKind = 1", sql);
            Assert.Contains("l.CompanyId = @CompanyId", sql);
            Assert.Contains("l.Name AS CustomerName", sql);
            Assert.Contains("(\"Customer\", old?.CustomerName, customer)", Source("EncryptzBL", "Infrastructure", "Finance", "FinanceService.cs"));
        }

        [Fact]
        public void The_menu_row_of_opening_balances_is_added_for_user_rights()
        {
            var sql = Source("EncryptzAPI", "Database", "MainDB", "89_Finance_Opening_Menu.sql");
            Assert.Contains("/finance/masters/openings", sql);
            Assert.Contains("ModuleKey = 'ACCOUNTS'", sql);
            Assert.Contains("WHERE NOT EXISTS", sql);
            Assert.DoesNotContain("DELETE", sql.ToUpperInvariant().Replace("CANDELETE", ""));
            Assert.Contains("Openings = FinanceMenuRightsDto.Of(rights, \"/finance/masters/openings\")", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
        }

        // ── the API ──

        [Fact]
        public void Controller_is_the_accounts_module_and_every_save_needs_edit_on_opening_balances()
        {
            var type = typeof(FinanceOpeningsController);
            Assert.Equal("api/finance/openings", type.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.Equal("ACCOUNTS", type.GetCustomAttribute<AppModuleAttribute>()!.ModuleKey);
            Assert.NotNull(type.GetCustomAttribute<AuthorizeAttribute>());
            foreach (var action in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
            {
                Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
                foreach (var parameter in action.GetParameters())
                    Assert.False(Regex.IsMatch(parameter.Name!, "user|company", RegexOptions.IgnoreCase), $"{action.Name} takes '{parameter.Name}'");
                var post = action.GetCustomAttribute<HttpPostAttribute>() != null;
                var need = action.GetCustomAttribute<MenuRightAttribute>();
                if (post)
                {
                    Assert.NotNull(need);
                    Assert.Equal("/finance/masters/openings", need!.MenuPath);
                    Assert.Equal(MenuRightKind.Edit, need.Right);
                }
            }
            Assert.Equal("ACCOUNTS", MenuRightRules.ModuleOf("/finance/masters/openings"));
            foreach (var dto in new[] { typeof(OpeningSaveDto), typeof(OpeningSplitSaveDto), typeof(OpeningBillSaveDto), typeof(OpeningRowDto) })
                Assert.DoesNotContain("CompanyId", string.Join(",", dto.GetProperties().Select(p => p.Name)));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_openings_bills_and_split_rows_hold()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZFO_" + Guid.NewGuid().ToString("N")[..8];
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
            async Task<(bool Ok, string Message)> Save(string sql)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand(sql, c);
                await using var r = await cmd.ExecuteReaderAsync();
                Assert.True(await r.ReadAsync());
                return (Convert.ToBoolean(r["Success"]), r["Message"].ToString()!);
            }
            async Task<string?> Opening(int ledger, int location)
                => (await Scalar($"SELECT CONCAT(Amount, ' ', DrCr) FROM fin.LedgerOpening WHERE LedgerId = {ledger} AND LocationId = {location}"))?.ToString();

            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL,
                            LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), CompanyId INT NOT NULL, IsActive BIT NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Koratty'), (7, 1, N'Chalakudy'), (8, 1, N'Other tenant');");
                await Exec(cs, Script("62_Finance_Foundation.sql"));
                await Exec(cs, Script("63_Finance_Ledgers.sql"));
                await Exec(cs, Script("64_Finance_Openings.sql"));
                await Exec(cs, Script("64_Finance_Openings.sql"));   // twice: safe to re-run
                await Exec(cs, Script("65_Finance_Project_Customer.sql"));
                await Exec(cs, Script("65_Finance_Project_Customer.sql"));
                await Exec(cs, "EXEC fin.sp_EnsureDefaults @CompanyId = 7; EXEC fin.sp_EnsureDefaults @CompanyId = 8;");

                int G(int systemNo) => Convert.ToInt32(Scalar($"SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = 7 AND SystemNo = {systemNo}").Result);
                async Task<int> Ledger(string name, int group, string extra = "")
                {
                    await Exec(cs, $"INSERT INTO fin.Ledger (CompanyId, GroupId, Name, PartyRole, IsBillWise, TrackBy, CreditDays) VALUES (7, {group}, N'{name}', {extra})");
                    return Convert.ToInt32(await Scalar($"SELECT LedgerId FROM fin.Ledger WHERE CompanyId = 7 AND Name = N'{name}'"));
                }
                var bank = await Ledger("Federal Bank", G(16), "NULL, 0, 0, NULL");
                var kes = await Ledger("Kerala Electricals Supply", G(26), "2, 1, 0, 30");
                var abc = await Ledger("ABC Hospital, Kochi", G(27), "1, 1, 2, 30");
                var adv = await Ledger("Advance to Contractors", G(3), "NULL, 0, 2, NULL");
                var cash = Convert.ToInt32(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE CompanyId = 7 AND SystemKey = 'CASH'"));
                var cc1 = Convert.ToInt32(await Scalar("SELECT CostCentreId FROM fin.CostCentre WHERE CompanyId = 7 AND LocationId = 1 AND IsDefault = 1"));
                var p1 = Convert.ToInt32(await Scalar($"SELECT FinProjectId FROM fin.Project WHERE CostCentreId = {cc1} AND IsDefault = 1"));
                var ccOther = Convert.ToInt32(await Scalar("SELECT CostCentreId FROM fin.CostCentre WHERE CompanyId = 7 AND LocationId = 2 AND IsDefault = 1"));

                // typed openings: a plain ledger yes; a bill-wise party or a split ledger no
                Assert.True((await Save($@"EXEC fin.sp_Opening_Save @CompanyId = 7, @LocationId = 1, @UserId = 5,
                    @Rows = N'[{{""LedgerId"":{bank},""Amount"":185000,""DrCr"":""D""}},{{""LedgerId"":{cash},""Amount"":12400,""DrCr"":""D""}}]'")).Ok);
                Assert.Equal("185000.00 D", await Opening(bank, 1));
                Assert.False((await Save($@"EXEC fin.sp_Opening_Save @CompanyId = 7, @LocationId = 1, @UserId = 5, @Rows = N'[{{""LedgerId"":{kes},""Amount"":5,""DrCr"":""C""}}]'")).Ok);
                Assert.False((await Save($@"EXEC fin.sp_Opening_Save @CompanyId = 7, @LocationId = 1, @UserId = 5, @Rows = N'[{{""LedgerId"":{adv},""Amount"":5,""DrCr"":""D""}}]'")).Ok);
                Assert.False((await Save($@"EXEC fin.sp_Opening_Save @CompanyId = 7, @LocationId = 3, @UserId = 5, @Rows = N'[{{""LedgerId"":{bank},""Amount"":5,""DrCr"":""D""}}]'")).Ok);   // another tenant's branch
                Assert.False((await Save($@"EXEC fin.sp_Opening_Save @CompanyId = 8, @LocationId = 3, @UserId = 5, @Rows = N'[{{""LedgerId"":{bank},""Amount"":5,""DrCr"":""D""}}]'")).Ok);   // another tenant's ledger
                // amount 0 removes it
                Assert.True((await Save($@"EXEC fin.sp_Opening_Save @CompanyId = 7, @LocationId = 1, @UserId = 5, @Rows = N'[{{""LedgerId"":{cash},""Amount"":0,""DrCr"":""D""}}]'")).Ok);
                Assert.Null(await Opening(cash, 1));

                // split rows by project: the branch total is their sum; a cost centre of another branch or a missing project is refused
                Assert.True((await Save($@"EXEC fin.sp_OpeningSplit_Save @CompanyId = 7, @LedgerId = {adv}, @LocationId = 1, @UserId = 5,
                    @Rows = N'[{{""CostCentreId"":{cc1},""FinProjectId"":{p1},""Amount"":60500,""DrCr"":""D""}}]'")).Ok);
                Assert.Equal("60500.00 D", await Opening(adv, 1));
                Assert.False((await Save($@"EXEC fin.sp_OpeningSplit_Save @CompanyId = 7, @LedgerId = {adv}, @LocationId = 1, @UserId = 5,
                    @Rows = N'[{{""CostCentreId"":{ccOther},""FinProjectId"":null,""Amount"":5,""DrCr"":""D""}}]'")).Ok);
                Assert.False((await Save($@"EXEC fin.sp_OpeningSplit_Save @CompanyId = 7, @LedgerId = {adv}, @LocationId = 1, @UserId = 5,
                    @Rows = N'[{{""CostCentreId"":{cc1},""FinProjectId"":null,""Amount"":5,""DrCr"":""D""}}]'")).Ok);
                Assert.False((await Save($@"EXEC fin.sp_OpeningSplit_Save @CompanyId = 7, @LedgerId = {bank}, @LocationId = 1, @UserId = 5, @Rows = N'[]'")).Ok);   // not split
                Assert.Equal("60500.00 D", await Opening(adv, 1));                // a refused save changes nothing

                // bills: net of bills and an advance; a number once; the projects of a split party
                Assert.True((await Save($@"EXEC fin.sp_OpeningBill_Save @CompanyId = 7, @LedgerId = {kes}, @LocationId = 1, @UserId = 5, @Rows = N'[
                    {{""RefType"":1,""BillNo"":""KES/2025/1184"",""BillDate"":""2026-02-12"",""DueDate"":""2026-03-14"",""Amount"":18500,""DrCr"":""C""}},
                    {{""RefType"":1,""BillNo"":""KES/2025/1302"",""BillDate"":""2026-03-05"",""DueDate"":""2026-04-04"",""Amount"":31500,""DrCr"":""C""}},
                    {{""RefType"":2,""BillNo"":""On account"",""BillDate"":""2026-03-20"",""Amount"":5000,""DrCr"":""D""}}]'")).Ok);
                Assert.Equal("45000.00 C", await Opening(kes, 1));
                Assert.False((await Save($@"EXEC fin.sp_OpeningBill_Save @CompanyId = 7, @LedgerId = {kes}, @LocationId = 1, @UserId = 5, @Rows = N'[
                    {{""RefType"":1,""BillNo"":""A1"",""BillDate"":""2026-02-12"",""Amount"":1,""DrCr"":""C""}},{{""RefType"":1,""BillNo"":""A1"",""BillDate"":""2026-02-12"",""Amount"":2,""DrCr"":""C""}}]'")).Ok);
                Assert.Equal(3, Convert.ToInt32(await Scalar($"SELECT COUNT(*) FROM fin.OpeningBill WHERE LedgerId = {kes}")));
                Assert.False((await Save($@"EXEC fin.sp_OpeningBill_Save @CompanyId = 7, @LedgerId = {abc}, @LocationId = 1, @UserId = 5, @Rows = N'[
                    {{""RefType"":1,""BillNo"":""INV-1"",""BillDate"":""2026-02-12"",""CostCentreId"":{cc1},""Amount"":1,""DrCr"":""D""}}]'")).Ok);   // by project: project needed
                Assert.True((await Save($@"EXEC fin.sp_OpeningBill_Save @CompanyId = 7, @LedgerId = {abc}, @LocationId = 1, @UserId = 5, @Rows = N'[
                    {{""RefType"":1,""BillNo"":""INV-1"",""BillDate"":""2026-02-12"",""CostCentreId"":{cc1},""FinProjectId"":{p1},""Amount"":124500,""DrCr"":""D""}}]'")).Ok);
                Assert.Equal("124500.00 D", await Opening(abc, 1));
                Assert.False((await Save($@"EXEC fin.sp_OpeningBill_Save @CompanyId = 7, @LedgerId = {bank}, @LocationId = 1, @UserId = 5, @Rows = N'[]'")).Ok);   // not bill-wise

                // the grid: books start not set yet, liabilities first, the counts
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand("EXEC fin.sp_Opening_List @CompanyId = 7, @LocationId = 1", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    Assert.True(await r.ReadAsync());
                    Assert.True(r.IsDBNull(0));
                    await r.NextResultAsync();
                    var rows = new List<(int Id, int Nature, decimal Amount, string DrCr, int Bills, int Splits)>();
                    while (await r.ReadAsync())
                        rows.Add((r.GetInt32(r.GetOrdinal("LedgerId")), Convert.ToInt32(r["Nature"]), r.GetDecimal(r.GetOrdinal("Amount")), r.GetString(r.GetOrdinal("DrCr")),
                                  r.GetInt32(r.GetOrdinal("BillCount")), r.GetInt32(r.GetOrdinal("SplitCount"))));
                    Assert.Equal(2, rows[0].Nature);
                    Assert.Contains((kes, 2, 45000m, "C", 3, 0), rows);
                    Assert.Contains((adv, 1, 60500m, "D", 0, 1), rows);
                    Assert.DoesNotContain(rows, x => x.Nature == 2 && rows.IndexOf(x) > rows.FindIndex(y => y.Nature == 1));
                }
                Assert.Equal(45000m - 185000m - 60500m - 124500m, -Convert.ToDecimal(await Scalar(
                    "SELECT SUM(CASE DrCr WHEN 'D' THEN Amount ELSE -Amount END) FROM fin.LedgerOpening WHERE CompanyId = 7 AND LocationId = 1")));

                // the ledger form asks how many bills and split rows there are
                Assert.Equal(3, Convert.ToInt32(await Scalar($"CREATE TABLE #c (Bills INT, Splits INT); INSERT INTO #c EXEC fin.sp_Opening_DetailCount @CompanyId = 7, @LedgerId = {kes}; SELECT Bills FROM #c")));

                // removing every bill removes the opening
                Assert.True((await Save($"EXEC fin.sp_OpeningBill_Save @CompanyId = 7, @LedgerId = {kes}, @LocationId = 1, @UserId = 5, @Rows = N'[]'")).Ok);
                Assert.Null(await Opening(kes, 1));

                // the customer of a project (script 65): a party ledger of the tenant, or none
                async Task<(bool Ok, string Message)> Project(int? customer, int company = 7) => await Save(
                    $"EXEC fin.sp_Project_Save @CompanyId = {company}, @FinProjectId = 0, @CostCentreId = {cc1}, @Name = N'P {Guid.NewGuid():N}', @CustomerLedgerId = {(customer?.ToString() ?? "NULL")}, @UserId = 5");
                Assert.True((await Project(abc)).Ok);
                Assert.True((await Project(kes)).Ok);                                  // a supplier works too
                Assert.True((await Project(null)).Ok);
                Assert.Equal("The customer must be an active party ledger.", (await Project(bank)).Message);
                Assert.False((await Project(abc, company: 8)).Ok);                     // another tenant
                await Exec(cs, $"UPDATE fin.Ledger SET IsActive = 0 WHERE LedgerId = {kes}");
                Assert.False((await Project(kes)).Ok);                                 // inactive
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand("EXEC fin.sp_Structure_List @CompanyId = 7", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    await r.NextResultAsync();
                    var names = new List<string>();
                    while (await r.ReadAsync()) if (!r.IsDBNull(r.GetOrdinal("CustomerName"))) names.Add(r.GetString(r.GetOrdinal("CustomerName")));
                    Assert.Contains("ABC Hospital, Kochi", names);
                }
            }
            finally
            {
                await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];");
            }
        }
    }
}
