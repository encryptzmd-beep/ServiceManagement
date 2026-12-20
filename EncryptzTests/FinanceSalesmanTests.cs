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
    /// <summary>Salesman (F1.13): salesmen per branch with an optional staff-user link (ProjectDB 69, MainDB 93).</summary>
    public class FinanceSalesmanTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);

        private static SalesmanDto Man(string name = " Deepa Menon ") => new()
        {
            LocationId = 1, Name = name, Code = " dm ", Mobile = "90000 00102", Email = "  ", UserId = 0,
        };

        // ── rules ──

        [Fact]
        public void A_salesman_is_trimmed_the_code_upper_cased_and_the_mobile_kept_as_digits()
        {
            var s = Man();
            Assert.Null(SalesmanRules.Prepare(s));
            Assert.Equal(("Deepa Menon", "DM", "9000000102"), (s.Name, s.Code, s.Mobile));
            Assert.Null(s.Email);
            Assert.Null(s.UserId);

            Assert.Equal("Enter the salesman's name.", SalesmanRules.Prepare(Man(" ")));
            Assert.Contains("at most 60", SalesmanRules.Prepare(Man(new string('A', 61))));
            var noBranch = Man(); noBranch.LocationId = 0;
            Assert.Equal("Choose the branch.", SalesmanRules.Prepare(noBranch));
            var longCode = Man(); longCode.Code = "ABCDEFGHIJK";
            Assert.Contains("at most 10", SalesmanRules.Prepare(longCode));
            var spaced = Man(); spaced.Code = "D M";
            Assert.Contains("no spaces", SalesmanRules.Prepare(spaced));
            var mobile = Man(); mobile.Mobile = "12345";
            Assert.Equal("Enter a 10-digit mobile number.", SalesmanRules.Prepare(mobile));
            var mail = Man(); mail.Email = "deepa@";
            Assert.Equal("Enter a valid e-mail address.", SalesmanRules.Prepare(mail));
            var ok = Man(); ok.Email = "deepa@example.invalid"; ok.Code = null; ok.Mobile = null;
            Assert.Null(SalesmanRules.Prepare(ok));
        }

        [Fact]
        public void A_salesman_stays_in_its_branch_and_the_audit_lists_only_what_changed()
        {
            var old = new SalesmanDto { SalesmanId = 1, LocationId = 1, Name = "Deepa Menon", Code = "DM", IsActive = true };
            Assert.Null(SalesmanRules.ChangeProblem(old, new SalesmanDto { SalesmanId = 1, LocationId = 1, Name = "Deepa M" }));
            Assert.Equal("A salesman stays in the branch.", SalesmanRules.ChangeProblem(old, new SalesmanDto { SalesmanId = 1, LocationId = 2, Name = "Deepa Menon" }));

            var now = new SalesmanDto { LocationId = 1, Name = "Deepa Menon", Code = "DM", UserName = "Nisha Varghese", IsActive = true };
            var changes = SalesmanRules.Changes(old, now);
            Assert.Contains("\"field\":\"ERP user\"", changes);
            Assert.DoesNotContain("\"Name\"", changes);
            Assert.Equal("[]", SalesmanRules.Changes(now, now));
        }

        // ── API and scripts ──

        [Fact]
        public void A_save_needs_rights_on_finance_salesman_and_never_takes_the_tenant_or_the_person_from_the_body()
        {
            var type = typeof(FinanceSalesmenController);
            Assert.True(type.GetCustomAttribute<AppModuleAttribute>()!.Accepts("ACCOUNTS"));
            Assert.False(type.GetCustomAttribute<AppModuleAttribute>()!.Accepts("SALES"));
            var save = type.GetMethod(nameof(FinanceSalesmenController.SaveSalesman))!.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal(("/finance/masters/salesman", MenuRightKind.Save), (save.MenuPath, save.Right));
            Assert.Equal("ACCOUNTS", MenuRightRules.ModuleOf(save.MenuPath));
            foreach (var m in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
                foreach (var p in m.GetParameters())
                    Assert.False(Regex.IsMatch(p.Name!, "user|company", RegexOptions.IgnoreCase), $"{m.Name} takes '{p.Name}'");
            Assert.Contains("\"Salesman\"", Source("EncryptzBL", "Infrastructure", "Finance", "FinanceService.cs"));
            Assert.Contains("Salesman = FinanceMenuRightsDto.Of(rights, \"/finance/masters/salesman\")", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
        }

        [Fact]
        public void Script_69_only_adds_and_keeps_names_codes_and_user_links_unique_per_branch()
        {
            var sql = Script("69_Finance_Salesman.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b|\bDELETE\b", sql);
            Assert.Contains("IF OBJECT_ID('fin.Salesman') IS NULL\nCREATE TABLE fin.Salesman", sql);
            Assert.Contains("CONSTRAINT UX_fin_Salesman_Name UNIQUE (CompanyId, LocationId, Name)", sql);
            Assert.Contains("CREATE UNIQUE INDEX UX_fin_Salesman_Code ON fin.Salesman (CompanyId, LocationId, Code) WHERE Code IS NOT NULL", sql);
            Assert.Contains("CREATE UNIQUE INDEX UX_fin_Salesman_User ON fin.Salesman (CompanyId, LocationId, UserId) WHERE UserId IS NOT NULL", sql);
            Assert.Contains("ISNULL(u.UserType, N'') <> N'Customer'", sql);   // never a customer login
            Assert.Contains("69_Finance_Salesman.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }

        [Fact]
        public void MainDB_93_adds_the_salesman_menu_and_gives_it_to_the_tenant_administrators()
        {
            var sql = Source("EncryptzAPI", "Database", "MainDB", "93_Finance_Salesman_Menu.sql");
            Assert.Contains("(N'/finance/masters/salesman', N'Finance Salesman',", sql);
            Assert.Contains("WHERE r.RoleName IN ('Admin', 'CompanyAdmin')", sql);
            Assert.Contains("WHERE NOT EXISTS (SELECT 1 FROM dbo.MenuItems m WHERE m.MenuPath = i.ItemPath)", sql);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b", sql);
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_salesmen_are_saved_per_branch_with_their_rules()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZFS_" + Guid.NewGuid().ToString("N")[..8];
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
                await using var cmd = new SqlCommand($"EXEC fin.sp_Salesman_Save @CompanyId = {company}, @UserId = 1, " + args, c);
                await using var r = await cmd.ExecuteReaderAsync();
                Assert.True(await r.ReadAsync());
                return (Convert.ToBoolean(r["Success"]), r["Message"].ToString()!, Convert.ToInt32(r["Id"]));
            }
            async Task<long> Version(int id) => Convert.ToInt64(await Scalar($"SELECT CONVERT(BIGINT, RowVer) FROM fin.Salesman WHERE SalesmanId = {id}"));

            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL,
                            LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), Email NVARCHAR(200) NULL, CompanyId INT NOT NULL, IsActive BIT NULL, UserType NVARCHAR(50) NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Koratty'), (7, 1, N'Chalakudy'), (8, 1, N'Other tenant');
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive, UserType) VALUES
    (11, N'Anil Varghese', 7, 1, N'SystemUser'), (12, N'Nisha Varghese', 7, 1, NULL), (13, N'ABC Hospital', 7, 1, N'Customer'),
    (14, N'Old Staff', 7, 0, N'SystemUser'), (21, N'Other tenant user', 8, 1, N'SystemUser');");
                await Exec(cs, Script("62_Finance_Foundation.sql"));
                await Exec(cs, Script("69_Finance_Salesman.sql"));
                await Exec(cs, Script("69_Finance_Salesman.sql"));   // twice: safe to re-run

                // the picker offers the tenant's active staff, never a customer login
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand("EXEC fin.sp_Salesman_Users @CompanyId = 7", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    var ids = new List<int>();
                    while (await r.ReadAsync()) ids.Add(Convert.ToInt32(r["UserId"]));
                    Assert.Equal(new[] { 11, 12 }, ids.OrderBy(x => x));
                }

                var anil = await Save("@LocationId = 1, @Name = N'Anil Varghese', @Code = N' av ', @Mobile = '9000000101', @LinkUserId = 11");
                Assert.True(anil.Ok, anil.Message);
                Assert.Equal("AV", await Scalar($"SELECT Code FROM fin.Salesman WHERE SalesmanId = {anil.Id}"));

                // name and code unique per branch; the same in another branch is fine; empty codes never clash
                var dupName = await Save("@LocationId = 1, @Name = N'Anil Varghese'");
                Assert.Equal("\"Anil Varghese\" is already a salesman in Koratty.", dupName.Message);
                var dupCode = await Save("@LocationId = 1, @Name = N'Arun', @Code = N'AV'");
                Assert.Equal("Code \"AV\" is already used in Koratty.", dupCode.Message);
                Assert.True((await Save("@LocationId = 2, @Name = N'Anil Varghese', @Code = N'AV', @LinkUserId = 11")).Ok);   // other branch, same user too
                Assert.True((await Save("@LocationId = 1, @Name = N'Deepa Menon'")).Ok);
                Assert.True((await Save("@LocationId = 1, @Name = N'Rahul Krishnan'")).Ok);

                // a user once per branch; customers, other tenants' users and bad mobiles are refused
                var dupUser = await Save("@LocationId = 1, @Name = N'Second link', @LinkUserId = 11");
                Assert.Equal("Anil Varghese is already linked to Anil Varghese in Koratty.", dupUser.Message);
                Assert.False((await Save("@LocationId = 1, @Name = N'Customer link', @LinkUserId = 13")).Ok);
                Assert.False((await Save("@LocationId = 1, @Name = N'Cross tenant', @LinkUserId = 21")).Ok);
                Assert.Equal("Enter a 10-digit mobile number.", (await Save("@LocationId = 1, @Name = N'Bad mobile', @Mobile = '12345'")).Message);

                // alter, stay in the branch, older copy refused
                var v = await Version(anil.Id);
                Assert.False((await Save($"@SalesmanId = {anil.Id}, @Version = {v}, @LocationId = 2, @Name = N'Anil Varghese'")).Ok);
                Assert.True((await Save($"@SalesmanId = {anil.Id}, @Version = {v}, @LocationId = 1, @Name = N'Anil V', @Code = N'AV', @LinkUserId = 12, @IsActive = 0")).Ok);
                var stale = await Save($"@SalesmanId = {anil.Id}, @Version = {v}, @LocationId = 1, @Name = N'Old copy'");
                Assert.Contains("changed by someone else", stale.Message);

                // another tenant: its branch and its salesmen are out of reach
                Assert.False((await Save("@LocationId = 3, @Name = N'Sneaky'")).Ok);
                Assert.True((await Save("@LocationId = 3, @Name = N'Theirs'", company: 8)).Ok);
                var theirs = Convert.ToInt32(await Scalar("SELECT SalesmanId FROM fin.Salesman WHERE CompanyId = 8"));
                Assert.False((await Save($"@SalesmanId = {theirs}, @Version = {await Version(theirs)}, @LocationId = 3, @Name = N'Taken'")).Ok);
                Assert.Equal("Theirs", await Scalar($"SELECT Name FROM fin.Salesman WHERE SalesmanId = {theirs}"));

                // the indexes and the CHECK hold even without the procedure
                await Assert.ThrowsAsync<SqlException>(() => Exec(cs, "INSERT INTO fin.Salesman (CompanyId, LocationId, Name, UserId) VALUES (7, 1, N'Direct', 12)"));
                await Assert.ThrowsAsync<SqlException>(() => Exec(cs, "INSERT INTO fin.Salesman (CompanyId, LocationId, Name, Mobile) VALUES (7, 1, N'Direct2', '12AB567890')"));
            }
            finally
            {
                await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];");
            }
        }
    }
}
