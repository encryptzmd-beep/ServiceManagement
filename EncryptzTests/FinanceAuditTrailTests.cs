using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Audit Trail (F1.16): every change to a Finance master, newest first, read only (ProjectDB 70, MainDB 94).</summary>
    public class FinanceAuditTrailTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);

        private static readonly DateTime Today = new(2026, 12, 20);

        // ── rules ──

        [Fact]
        public void The_list_defaults_to_the_last_30_days_and_100_rows()
        {
            var q = new AuditTrailQueryDto { Search = "  ", Entity = " ", Action = "", UserId = 0, BeforeId = 0 };
            Assert.Null(AuditTrailRules.Prepare(q, Today));
            Assert.Equal((new DateTime(2026, 11, 21), Today), (q.From!.Value, q.To!.Value));
            Assert.Equal(100, q.Take);
            Assert.Null(q.Search);
            Assert.Null(q.Entity);
            Assert.Null(q.Action);
            Assert.Null(q.UserId);
            Assert.Null(q.BeforeId);

            var big = new AuditTrailQueryDto { Take = 10_000, Action = "d", Search = new string('x', 150) };
            Assert.Null(AuditTrailRules.Prepare(big, Today));
            Assert.Equal((500, "D", 100), (big.Take!.Value, big.Action, big.Search!.Length));
        }

        [Fact]
        public void Wrong_filters_are_refused()
        {
            Assert.Equal("The From date is after the To date.",
                AuditTrailRules.Prepare(new AuditTrailQueryDto { From = Today, To = Today.AddDays(-1) }, Today));
            Assert.Equal("Choose one of the masters.", AuditTrailRules.Prepare(new AuditTrailQueryDto { Entity = "Users" }, Today));
            Assert.Equal("Choose one of the masters.", AuditTrailRules.Prepare(new AuditTrailQueryDto { Entity = "ledger" }, Today));
            Assert.Equal("Choose Created, Changed or Deactivated.", AuditTrailRules.Prepare(new AuditTrailQueryDto { Action = "X" }, Today));
            Assert.Null(AuditTrailRules.Prepare(new AuditTrailQueryDto { Entity = "Salesman", Action = "C" }, Today));
        }

        [Fact]
        public void The_extra_row_says_there_is_more()
        {
            var rows = Enumerable.Range(1, 4).Select(i => new AuditTrailRowDto { AuditId = 10 - i }).ToList();
            var page = AuditTrailRules.Page(rows, 3);
            Assert.True(page.HasMore);
            Assert.Equal(new long[] { 9, 8, 7 }, page.Rows.Select(r => r.AuditId));
            Assert.False(AuditTrailRules.Page(new List<AuditTrailRowDto> { new() }, 3).HasMore);
        }

        [Fact]
        public void Every_master_with_a_history_is_in_the_trail()
        {
            foreach (var e in new[] { "Setting", "Branch", "CostCentre", "Project", "VoucherSeries", "ApprovalRule", "FinancialYear", "Group", "Ledger", "Unit", "Godown", "Salesman", "CustomField" })
            {
                Assert.Contains(e, AuditTrailRules.Entities);
                Assert.Contains($"WHEN '{e}'", Script(e == "CustomField" ? "71_Finance_Custom_Fields.sql" : "70_Finance_Audit_Trail.sql"));
            }
            Assert.Contains("new(AuditTrailRules.Entities, StringComparer.Ordinal)", Source("EncryptzBL", "Infrastructure", "Finance", "FinanceService.cs"));
        }

        // ── API and scripts ──

        [Fact]
        public void Both_reads_need_view_on_finance_audit_trail_and_never_take_the_tenant_from_the_request()
        {
            var type = typeof(FinanceAuditTrailController);
            Assert.True(type.GetCustomAttribute<AppModuleAttribute>()!.Accepts("ACCOUNTS"));
            foreach (var name in new[] { nameof(FinanceAuditTrailController.Search), nameof(FinanceAuditTrailController.Users) })
            {
                var right = type.GetMethod(name)!.GetCustomAttribute<MenuRightAttribute>()!;
                Assert.Equal(("/finance/audit/trail", MenuRightKind.View), (right.MenuPath, right.Right));
            }
            Assert.Equal("ACCOUNTS", MenuRightRules.ModuleOf(FinanceAuditTrailController.Menu));
            // read only: no POST, PUT or DELETE
            foreach (var m in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
            {
                Assert.NotNull(m.GetCustomAttribute<Microsoft.AspNetCore.Mvc.HttpGetAttribute>());
                foreach (var p in m.GetParameters()) Assert.False(Regex.IsMatch(p.Name!, "company", RegexOptions.IgnoreCase), $"{m.Name} takes '{p.Name}'");
            }
            Assert.DoesNotContain(typeof(AuditTrailQueryDto).GetProperties(), p => p.Name.Contains("Company"));
            Assert.Contains("AuditTrail = FinanceMenuRightsDto.Of(rights, FinanceAuditTrailController.Menu)", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
        }

        [Fact]
        public void The_view_right_follows_the_ticks_and_the_tenant_admin_always_may()
        {
            var rows = new Dictionary<string, MenuRightRow> { ["finance/audit/trail"] = new("finance/audit/trail", true, false, false, false) };
            var ticked = new EncryptzBL.Infrastructure.User.Modules.UserMenuRights(false, rows, new HashSet<string>());
            Assert.True(FinanceMenuRightsDto.Of(ticked, "/finance/audit/trail").View);
            Assert.False(FinanceMenuRightsDto.Of(ticked, "/finance/audit/trail").Edit);
            var none = new EncryptzBL.Infrastructure.User.Modules.UserMenuRights(false, new Dictionary<string, MenuRightRow>(), new HashSet<string>());
            Assert.False(FinanceMenuRightsDto.Of(none, "/finance/audit/trail").View);
            var admin = new EncryptzBL.Infrastructure.User.Modules.UserMenuRights(true, new Dictionary<string, MenuRightRow>(), new HashSet<string>());
            Assert.True(FinanceMenuRightsDto.Of(admin, "/finance/audit/trail").View);
            var outside = new EncryptzBL.Infrastructure.User.Modules.UserMenuRights(true, rows, new HashSet<string> { "finance/audit/trail" });
            Assert.False(FinanceMenuRightsDto.Of(outside, "/finance/audit/trail").View);
        }

        [Fact]
        public void Script_70_only_adds_and_reads_one_company()
        {
            var sql = Script("70_Finance_Audit_Trail.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\b|\bTRUNCATE\b|\bDELETE\b|\bUPDATE\s+fin\.|\bINSERT\b", sql);
            Assert.Contains("CREATE INDEX IX_fin_MasterAudit_At ON fin.MasterAudit (CompanyId, AuditId DESC)", sql);
            Assert.Contains("WHERE m.CompanyId = @CompanyId", sql);
            Assert.Contains("70_Finance_Audit_Trail.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }

        [Fact]
        public void MainDB_94_adds_the_audit_trail_menu_for_the_tenant_administrators_only()
        {
            var sql = Source("EncryptzAPI", "Database", "MainDB", "94_Finance_Audit_Trail_Menu.sql");
            Assert.Contains("(N'/finance/audit/trail', N'Finance Audit Trail',", sql);
            Assert.Contains("WHERE r.RoleName IN ('Admin', 'CompanyAdmin')", sql);
            Assert.Contains("WHERE NOT EXISTS (SELECT 1 FROM dbo.MenuItems m WHERE m.MenuPath = i.ItemPath)", sql);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b", sql);
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_the_trail_filters_pages_and_names_each_record()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZFA_" + Guid.NewGuid().ToString("N")[..8];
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
            async Task<List<(long Id, string Entity, string Name, string? User)>> Search(string args, int company = 7, string year = "2026")
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand($"EXEC fin.sp_MasterAudit_Search @CompanyId = {company}, @From = '{year}-01-01', @To = '{year}-12-31' " + args, c);
                await using var r = await cmd.ExecuteReaderAsync();
                var list = new List<(long, string, string, string?)>();
                while (await r.ReadAsync())
                    list.Add((Convert.ToInt64(r["AuditId"]), r["EntityName"].ToString()!, r["RecordName"].ToString()!, r["UserName"] as string));
                return list;
            }

            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL,
                            LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), Email NVARCHAR(200) NULL, CompanyId INT NOT NULL, IsActive BIT NULL, UserType NVARCHAR(50) NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Koratty'), (8, 1, N'Other tenant');
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive, UserType) VALUES (1, N'Leo Joseph', 7, 1, NULL), (2, N'Nisha Varghese', 7, 1, NULL), (3, N'Other owner', 8, 1, NULL);");
                foreach (var s in new[] { "62_Finance_Foundation.sql", "63_Finance_Ledgers.sql", "67_Finance_Units.sql", "68_Finance_Godowns.sql", "69_Finance_Salesman.sql" })
                    await Exec(cs, Script(s));
                await Exec(cs, Script("70_Finance_Audit_Trail.sql"));
                await Exec(cs, Script("70_Finance_Audit_Trail.sql"));   // twice: safe to re-run

                await Exec(cs, @"
INSERT INTO fin.Salesman (CompanyId, LocationId, Name) VALUES (7, 1, N'Deepa Menon');
DECLARE @s INT = SCOPE_IDENTITY();
DECLARE @g INT = (SELECT TOP (1) GodownId FROM fin.Godown WHERE CompanyId = 7 AND IsDefault = 1);
INSERT INTO fin.MasterAudit (CompanyId, EntityName, EntityId, Action, Changes, UserId, At) VALUES
 (7, 'Salesman', @s, 'C', N'[{""field"":""Name"",""old"":"""",""new"":""Deepa Menon""}]', 1, '2026-12-01 10:00'),
 (7, 'Setting',  5,  'U', N'[{""field"":""Stock.MultipleGodowns"",""old"":""0"",""new"":""1""}]', 2, '2026-12-02 10:00'),
 (7, 'Godown',   @g, 'U', N'[{""field"":""Address"",""old"":"""",""new"":""Bank Junction""}]', 1, '2026-12-03 10:00'),
 (7, 'Ledger',   999,'D', N'[{""field"":""Active"",""old"":""1"",""new"":""0""}]', 1, '2026-12-04 10:00'),
 (7, 'Ledger',   998,'C', N'[{""field"":""Name"",""old"":"""",""new"":""Old Cash""}]', 2, '2026-11-20 10:00'),
 (7, 'Branch',   1,  'U', N'[{""field"":""Code"",""old"":"""",""new"":""KRT""}]', 2, '2025-03-01 10:00'),
 (8, 'Salesman', @s, 'U', N'[{""field"":""Name"",""old"":""x"",""new"":""y""}]', 3, '2026-12-05 10:00');");

                // newest first, the year's rows only, never the other tenant's
                var all = await Search("");
                Assert.Equal(new[] { "Ledger", "Ledger", "Godown", "Setting", "Salesman" }, all.Select(r => r.Entity));
                Assert.Equal(new[] { "Old Cash (removed)", "#999", "Main godown", "Stock.MultipleGodowns", "Deepa Menon" }, all.Select(r => r.Name));
                Assert.Equal("Nisha Varghese", all[3].User);

                // paging: take 2, then the rest from the last id, no gaps or repeats
                var first = await Search(", @Take = 2");
                Assert.Equal(3, first.Count);   // one more than asked: there is more
                var rest = await Search($", @Take = 2, @BeforeId = {first[1].Id}");
                Assert.Equal(all.Select(r => r.Id), first.Take(2).Concat(rest).Select(r => r.Id));

                // filters
                Assert.Single(await Search(", @EntityName = 'Godown'"));
                Assert.Equal(new[] { "Ledger", "Godown", "Salesman" }, (await Search(", @UserId = 1")).Select(r => r.Entity));
                Assert.Equal("#999", (await Search(", @Action = 'D'")).Single().Name);
                Assert.Equal("Deepa Menon", (await Search(", @Search = N'deepa'")).Single().Name);       // the record's name
                Assert.Equal("Godown", (await Search(", @Search = N'Bank Junction'")).Single().Entity);  // the text of a change
                Assert.Empty(await Search(", @Search = N'100%'"));                                        // % is a letter, not a wildcard
                Assert.Equal("Koratty", (await Search("", year: "2025")).Single().Name);                  // the date range; a branch by its name

                // the users filter lists those who changed something in this company only
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand("EXEC fin.sp_MasterAudit_Users @CompanyId = 7", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    var names = new List<string>();
                    while (await r.ReadAsync()) names.Add(r["UserName"].ToString()!);
                    Assert.Equal(new[] { "Leo Joseph", "Nisha Varghese" }, names);
                }
            }
            finally
            {
                await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];");
            }
        }
    }
}
