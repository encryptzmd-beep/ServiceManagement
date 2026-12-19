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
    /// <summary>Godowns (F1.10): godowns per branch, one default, a per-branch In transit (ProjectDB 68, MainDB 92).</summary>
    public class FinanceGodownTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);

        private static GodownDto Godown(string name = " Back store ", int kind = GodownRules.Store) => new()
        {
            LocationId = 1, Name = name, Kind = kind, Address = "  ",
        };

        // ── rules ──

        [Fact]
        public void A_godown_is_trimmed_and_needs_a_branch_a_name_and_a_type()
        {
            var g = Godown();
            Assert.Null(GodownRules.Prepare(g));
            Assert.Equal("Back store", g.Name);
            Assert.Null(g.Address);

            Assert.Equal("Enter the godown name.", GodownRules.Prepare(Godown(" ")));
            Assert.Contains("at most 60", GodownRules.Prepare(Godown(new string('A', 61))));
            Assert.Equal("Choose the type of godown.", GodownRules.Prepare(Godown(kind: 0)));
            Assert.Equal("Choose the type of godown.", GodownRules.Prepare(Godown(kind: GodownRules.InTransit)));   // never by hand
            var noBranch = Godown(); noBranch.LocationId = 0;
            Assert.Equal("Choose the branch.", GodownRules.Prepare(noBranch));
            var longAddress = Godown(); longAddress.Address = new string('x', 251);
            Assert.Contains("at most 250", GodownRules.Prepare(longAddress));
            var inactiveDefault = Godown(); inactiveDefault.IsDefault = true; inactiveDefault.IsActive = false;
            Assert.Equal("Make another godown the default first.", GodownRules.Prepare(inactiveDefault));
        }

        [Fact]
        public void A_job_worker_godown_needs_the_party_ledger_and_other_types_drop_it()
        {
            var jw = Godown("Joseph Coatings", GodownRules.JobWorker);
            Assert.Equal("Pick the job worker's ledger.", GodownRules.Prepare(jw));
            jw.LedgerId = 12;
            Assert.Null(GodownRules.Prepare(jw));
            var shop = Godown("Showroom", GodownRules.Shop); shop.LedgerId = 12;
            Assert.Null(GodownRules.Prepare(shop));
            Assert.Null(shop.LedgerId);
        }

        [Fact]
        public void In_transit_never_changes_a_godown_stays_in_its_branch_and_the_default_stays_until_another_takes_it()
        {
            var transit = new GodownDto { GodownId = 2, LocationId = 1, Name = "In transit", Kind = GodownRules.InTransit, IsSystem = true };
            Assert.NotNull(GodownRules.ChangeProblem(transit, new GodownDto { GodownId = 2, LocationId = 1, Name = "Transit", Kind = 2 }));

            var main = new GodownDto { GodownId = 1, LocationId = 1, Name = "Main godown", Kind = 1, IsDefault = true, IsSystem = true };
            Assert.Null(GodownRules.ChangeProblem(main, new GodownDto { GodownId = 1, LocationId = 1, Name = "Koratty store", Kind = 2, IsDefault = true }));
            Assert.Equal("Make another godown the default first.", GodownRules.ChangeProblem(main, new GodownDto { GodownId = 1, LocationId = 1, Name = "Main godown", Kind = 1 }));
            Assert.Equal("A godown stays in its branch.", GodownRules.ChangeProblem(main, new GodownDto { GodownId = 1, LocationId = 2, Name = "Main godown", Kind = 1, IsDefault = true }));
        }

        [Fact]
        public void The_audit_lists_only_what_changed_with_the_type_by_name()
        {
            var old = new GodownDto { Name = "Main godown", Kind = 1, IsDefault = true, IsActive = true };
            var now = new GodownDto { Name = "Koratty store", Kind = 2, IsDefault = true, IsActive = true };
            var changes = GodownRules.Changes(old, now);
            Assert.Contains("\"field\":\"Name\"", changes);
            Assert.Contains("\"old\":\"Main\",\"new\":\"Store\"", changes);
            Assert.DoesNotContain("Default", changes);
            Assert.Equal("[]", GodownRules.Changes(now, now));
        }

        // ── API and scripts ──

        [Fact]
        public void A_save_needs_rights_on_finance_godowns_and_never_takes_the_tenant_or_the_person_from_the_body()
        {
            var type = typeof(FinanceGodownsController);
            Assert.True(type.GetCustomAttribute<AppModuleAttribute>()!.Accepts("ACCOUNTS"));
            Assert.False(type.GetCustomAttribute<AppModuleAttribute>()!.Accepts("SALES"));
            var save = type.GetMethod(nameof(FinanceGodownsController.SaveGodown))!.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal(("/finance/masters/godowns", MenuRightKind.Save), (save.MenuPath, save.Right));
            Assert.Equal("ACCOUNTS", MenuRightRules.ModuleOf(save.MenuPath));
            foreach (var m in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
                foreach (var p in m.GetParameters())
                    Assert.False(Regex.IsMatch(p.Name!, "user|company", RegexOptions.IgnoreCase), $"{m.Name} takes '{p.Name}'");
            Assert.Contains("\"Godown\"", Source("EncryptzBL", "Infrastructure", "Finance", "FinanceService.cs"));
            Assert.Contains("Godowns = FinanceMenuRightsDto.Of(rights, \"/finance/masters/godowns\")", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
            Assert.Null(FinanceRules.SettingProblem("Stock.MultipleGodowns", "1"));
            Assert.NotNull(FinanceRules.SettingProblem("Stock.MultipleGodowns", "2"));
        }

        [Fact]
        public void Script_68_only_adds_and_keeps_one_default_and_one_in_transit_per_branch()
        {
            var sql = Script("68_Finance_Godowns.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b|\bDELETE\b", sql);
            Assert.Contains("IF OBJECT_ID('fin.Godown') IS NULL\nCREATE TABLE fin.Godown", sql);
            Assert.Contains("CONSTRAINT UX_fin_Godown_Name UNIQUE (CompanyId, LocationId, Name)", sql);
            Assert.Contains("CREATE UNIQUE INDEX UX_fin_Godown_Default ON fin.Godown (CompanyId, LocationId) WHERE IsDefault = 1", sql);
            Assert.Contains("CREATE UNIQUE INDEX UX_fin_Godown_Transit ON fin.Godown (CompanyId, LocationId) WHERE Kind = 9", sql);
            Assert.Contains("'Stock.MultipleGodowns', N'0'", sql);
            Assert.Contains("68_Finance_Godowns.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }

        [Fact]
        public void MainDB_92_adds_the_godowns_menu_and_gives_it_to_the_tenant_administrators()
        {
            var sql = Source("EncryptzAPI", "Database", "MainDB", "92_Finance_Godowns_Menu.sql");
            Assert.Contains("(N'/finance/masters/godowns', N'Finance Godowns',", sql);
            Assert.Contains("WHERE r.RoleName IN ('Admin', 'CompanyAdmin')", sql);
            Assert.Contains("WHERE NOT EXISTS (SELECT 1 FROM dbo.MenuItems m WHERE m.MenuPath = i.ItemPath)", sql);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b", sql);
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_godowns_are_seeded_per_branch_and_saved_with_their_rules()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZFG_" + Guid.NewGuid().ToString("N")[..8];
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
            async Task<(bool Ok, string Message, int Id)> Save(string args, int company = 7)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand($"EXEC fin.sp_Godown_Save @CompanyId = {company}, @UserId = 1, " + args, c);
                await using var r = await cmd.ExecuteReaderAsync();
                Assert.True(await r.ReadAsync());
                return (Convert.ToBoolean(r["Success"]), r["Message"].ToString()!, Convert.ToInt32(r["Id"]));
            }
            async Task<long> Version(int id) => Convert.ToInt64(await Scalar($"SELECT CONVERT(BIGINT, RowVer) FROM fin.Godown WHERE GodownId = {id}"));
            async Task<int> Id(string where) => Convert.ToInt32(await Scalar("SELECT GodownId FROM fin.Godown WHERE " + where));
            async Task<int> Count(string where) => Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Godown WHERE " + where));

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
                await Exec(cs, "EXEC fin.sp_EnsureDefaults @CompanyId = 7; EXEC fin.sp_EnsureDefaults @CompanyId = 8;");
                await Exec(cs, Script("68_Finance_Godowns.sql"));

                // every branch: 1 Main godown (default) + 1 In transit; the setting is off
                foreach (var loc in new[] { 1, 2, 3 })
                {
                    Assert.Equal(1, await Count($"LocationId = {loc} AND IsDefault = 1 AND Kind = 1 AND Name = N'Main godown'"));
                    Assert.Equal(1, await Count($"LocationId = {loc} AND Kind = 9 AND IsSystem = 1"));
                }
                Assert.Equal("0", await Scalar("SELECT SettingValue FROM fin.Setting WHERE CompanyId = 7 AND SettingKey = 'Stock.MultipleGodowns'"));

                // switch off: no new godown
                var off = await Save("@LocationId = 1, @Name = N'Back store', @Kind = 2");
                Assert.False(off.Ok);
                Assert.Equal("Turn on Multiple godowns in Finance Settings.", off.Message);
                await Exec(cs, "UPDATE fin.Setting SET SettingValue = N'1' WHERE CompanyId = 7 AND SettingKey = 'Stock.MultipleGodowns'");

                // the tenant renames Main godown; the script run again keeps it and adds nothing
                var main1 = await Id("LocationId = 1 AND IsDefault = 1");
                Assert.True((await Save($"@GodownId = {main1}, @Version = {await Version(main1)}, @LocationId = 1, @Name = N'Koratty store', @Kind = 1, @IsDefault = 1")).Ok);
                await Exec(cs, Script("68_Finance_Godowns.sql"));
                Assert.Equal(2, await Count("LocationId = 1"));
                Assert.Equal("Koratty store", await Scalar($"SELECT Name FROM fin.Godown WHERE GodownId = {main1}"));

                // names unique per branch; the same name in another branch is fine
                var shop = await Save("@LocationId = 1, @Name = N'Showroom', @Kind = 3, @Address = N'NH 544'");
                Assert.True(shop.Ok, shop.Message);
                var dup = await Save("@LocationId = 1, @Name = N'Showroom', @Kind = 2");
                Assert.False(dup.Ok);
                Assert.Equal("\"Showroom\" is already a godown in Koratty.", dup.Message);
                Assert.True((await Save("@LocationId = 2, @Name = N'Showroom', @Kind = 3")).Ok);

                // job worker: a party ledger of this tenant
                var creditors = Convert.ToInt32(await Scalar("SELECT TOP 1 g.GroupId FROM fin.AccountGroup g WHERE g.CompanyId = 7 AND g.LedgerKind = 1"));
                var cash = Convert.ToInt32(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE CompanyId = 7 AND SystemKey = 'CASH'"));
                await Exec(cs, $"INSERT INTO fin.Ledger (CompanyId, GroupId, Name, PartyRole, IsBillWise) VALUES (7, {creditors}, N'JOSEPH COATINGS', 2, 0)");
                var party = Convert.ToInt32(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE CompanyId = 7 AND Name = N'JOSEPH COATINGS'"));
                Assert.False((await Save("@LocationId = 1, @Name = N'Joseph Coatings', @Kind = 5")).Ok);
                Assert.False((await Save($"@LocationId = 1, @Name = N'Joseph Coatings', @Kind = 5, @LedgerId = {cash}")).Ok);   // not a party
                var jw = await Save($"@LocationId = 1, @Name = N'Joseph Coatings', @Kind = 5, @LedgerId = {party}");
                Assert.True(jw.Ok, jw.Message);

                // a new default takes the ★ from the old one; the default cannot be dropped or deactivated
                Assert.True((await Save($"@GodownId = {shop.Id}, @Version = {await Version(shop.Id)}, @LocationId = 1, @Name = N'Showroom', @Kind = 3, @IsDefault = 1")).Ok);
                Assert.Equal(1, await Count("LocationId = 1 AND IsDefault = 1"));
                Assert.Equal(shop.Id, await Id("LocationId = 1 AND IsDefault = 1"));
                var drop = await Save($"@GodownId = {shop.Id}, @Version = {await Version(shop.Id)}, @LocationId = 1, @Name = N'Showroom', @Kind = 3, @IsDefault = 0");
                Assert.Equal("Make another godown the default first.", drop.Message);
                Assert.False((await Save($"@GodownId = {shop.Id}, @Version = {await Version(shop.Id)}, @LocationId = 1, @Name = N'Showroom', @Kind = 3, @IsDefault = 1, @IsActive = 0")).Ok);
                Assert.True((await Save($"@GodownId = {main1}, @Version = {await Version(main1)}, @LocationId = 1, @Name = N'Koratty store', @Kind = 1, @IsActive = 0")).Ok);   // no longer default: may go

                // In transit is never changed; a godown stays in its branch; an older copy is refused
                var transit = await Id("LocationId = 1 AND Kind = 9");
                Assert.False((await Save($"@GodownId = {transit}, @Version = {await Version(transit)}, @LocationId = 1, @Name = N'Transit', @Kind = 2")).Ok);
                Assert.False((await Save($"@GodownId = {jw.Id}, @Version = {await Version(jw.Id)}, @LocationId = 2, @Name = N'Joseph Coatings', @Kind = 5, @LedgerId = {party}")).Ok);
                var v = await Version(jw.Id);
                Assert.True((await Save($"@GodownId = {jw.Id}, @Version = {v}, @LocationId = 1, @Name = N'Joseph Coatings Angamaly', @Kind = 5, @LedgerId = {party}")).Ok);
                var stale = await Save($"@GodownId = {jw.Id}, @Version = {v}, @LocationId = 1, @Name = N'Old copy', @Kind = 5, @LedgerId = {party}");
                Assert.False(stale.Ok);
                Assert.Contains("changed by someone else", stale.Message);

                // another tenant: its branch and its godowns are out of reach
                Assert.False((await Save("@LocationId = 3, @Name = N'Sneaky', @Kind = 2")).Ok);
                var other = await Id("LocationId = 3 AND IsDefault = 1");
                Assert.False((await Save($"@GodownId = {other}, @Version = {await Version(other)}, @LocationId = 3, @Name = N'Taken', @Kind = 1, @IsDefault = 1")).Ok);
                Assert.Equal("Main godown", await Scalar($"SELECT Name FROM fin.Godown WHERE GodownId = {other}"));

                // the indexes hold even without the procedure
                await Assert.ThrowsAsync<SqlException>(() => Exec(cs, "INSERT INTO fin.Godown (CompanyId, LocationId, Name, Kind, IsDefault) VALUES (7, 2, N'Second default', 2, 1)"));
                await Assert.ThrowsAsync<SqlException>(() => Exec(cs, "INSERT INTO fin.Godown (CompanyId, LocationId, Name, Kind) VALUES (7, 2, N'Second transit', 9)"));
            }
            finally
            {
                await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];");
            }
        }
    }
}
