using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>
    /// MainDB 57: a tenant on plans gets and loses its applications through its plans; the tenant
    /// list shows the tenant's status; a tenant being deleted is never edited back to active.
    /// </summary>
    public class ModulesFollowPlansTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Main(string file) => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", file));
        private static string Script() => Main("57_Modules_Follow_Plans.sql");

        private static string Proc(string sql, string name)
            => Regex.Match(sql, $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        [Fact]
        public void The_script_only_changes_procedures_and_can_run_again()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\b(DROP|ALTER)\s+(TABLE|COLUMN|DATABASE)\b", sql);
            Assert.DoesNotMatch(@"(?i)\bCREATE\s+TABLE\b", sql);
            Assert.Contains("OBJECT_ID('dbo.CompanyOnboarding') IS NULL", sql);
        }

        [Fact]
        public void A_tenant_on_plans_switches_applications_only_through_its_plans()
        {
            var set = Proc(Script(), "sp_Platform_SetCompanyModule");
            Assert.Contains("@Billing = N'Managed'", set);
            Assert.Contains("needs a plan: open the tenant and use Add application", set);
            Assert.Contains("is on a plan: open the tenant and use Take away", set);
            // the earlier rules stay
            Assert.Contains("AppType = 'Commercial'", set);
            Assert.Contains("This application is not available yet", set);
        }

        [Fact]
        public void The_lists_carry_the_plan_and_the_status_and_keep_every_older_column()
        {
            var sql = Script();
            var modules = Proc(sql, "sp_Platform_GetCompanyModules");
            foreach (var col in new[] { "AS BillingState", "AS PlanName", "AS PlanState", "AS Family", "m.IsReleased", "AS UserCount" })
                Assert.Contains(col, modules);
            Assert.Contains("s.State <> N'Cancelled'", modules);

            var companies = Proc(sql, "sp_Platform_GetCompanies");
            foreach (var col in Regex.Matches(Proc(Main("26_Platform_Database_State.sql"), "sp_Platform_GetCompanies"), @"AS (\w+)").Select(m => m.Value))
                Assert.Contains(col, companies);
            Assert.Contains("AS Status", companies);
        }

        [Fact]
        public void A_tenant_being_deleted_is_not_edited()
        {
            var save = Proc(Script(), "sp_Platform_SaveCompany");
            Assert.Contains("Status IN (N'Deleting', N'Deleted')", save);
            Assert.Contains("Company code is already used", save);
        }

        [Fact]
        public void The_dtos_default_to_the_old_behaviour_on_an_older_database()
        {
            Assert.Equal("Unassigned", new CompanyModuleDto().BillingState);
            Assert.Equal("", new CompanyModuleDto().PlanName);
            Assert.Equal("Active", new PlatformCompanyDto().Status);
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_the_plans_decide_for_a_managed_tenant_only()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZMP_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
            async Task Exec(string connection, string sql)
            {
                await using var c = new SqlConnection(connection);
                await c.OpenAsync();
                foreach (var batch in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline).Where(b => b.Trim().Length > 0))
                {
                    await using var cmd = new SqlCommand(batch, c);
                    await cmd.ExecuteNonQueryAsync();
                }
            }
            async Task<(int Ok, string Message)> Switch(int company, string key, bool on)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand("dbo.sp_Platform_SetCompanyModule", c) { CommandType = System.Data.CommandType.StoredProcedure };
                cmd.Parameters.AddWithValue("@CompanyId", company);
                cmd.Parameters.AddWithValue("@ModuleKey", key);
                cmd.Parameters.AddWithValue("@IsEnabled", on);
                await using var r = await cmd.ExecuteReaderAsync();
                await r.ReadAsync();
                return (r.GetInt32(0), r.GetString(1));
            }
            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                // only what the procedures read, then the script (its precheck needs CompanyOnboarding)
                await Exec(cs, @"
CREATE TABLE dbo.Companies (CompanyId INT PRIMARY KEY, CompanyName NVARCHAR(200), CompanyCode NVARCHAR(50), Address NVARCHAR(400), City NVARCHAR(100),
  PhoneNumber NVARCHAR(30), IsActive BIT, CreatedAt DATETIME DEFAULT GETDATE(), ProvisionStatus NVARCHAR(20) DEFAULT 'Ready', ProvisionError NVARCHAR(400),
  DatabaseName NVARCHAR(128), Status NVARCHAR(20) DEFAULT N'Active', BillingState NVARCHAR(20) DEFAULT N'Unassigned');
CREATE TABLE dbo.Modules (ModuleId INT PRIMARY KEY, ModuleKey NVARCHAR(50), ModuleName NVARCHAR(150), Description NVARCHAR(400), Icon NVARCHAR(50),
  SortOrder INT, IsActive BIT, AppType NVARCHAR(20), IsReleased BIT, Family NVARCHAR(100));
CREATE TABLE dbo.CompanyModules (CompanyId INT, ModuleId INT, IsEnabled BIT, UpdatedAt DATETIME);
CREATE TABLE dbo.Plans (PlanId INT PRIMARY KEY, ModuleId INT, PlanName NVARCHAR(100));
CREATE TABLE dbo.CompanySubscriptions (SubscriptionId INT IDENTITY PRIMARY KEY, CompanyId INT, ModuleId INT, PlanId INT, State NVARCHAR(12));
CREATE TABLE dbo.CompanyUsers (CompanyId INT, UserId INT, RoleInCompany NVARCHAR(50), AssignedBy INT, IsActive BIT);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY);
CREATE TABLE dbo.CompanyOnboarding (CompanyId INT PRIMARY KEY);
GO
CREATE FUNCTION dbo.fn_ModuleUsers (@CompanyId INT, @ModuleKey NVARCHAR(50)) RETURNS TABLE AS RETURN (SELECT UserId FROM dbo.CompanyUsers WHERE 1 = 0);
GO
INSERT INTO dbo.Companies (CompanyId, CompanyName, CompanyCode, IsActive, BillingState, Status) VALUES
  (7, N'Kerala Cool Air', N'T001007', 1, N'Unassigned', N'Active'),
  (8, N'Malabar Service Centre', N'T001008', 1, N'Managed', N'Active'),
  (9, N'Anjali Electricals', N'T001009', 0, N'Unassigned', N'Deleting');
INSERT INTO dbo.Modules VALUES (1, N'CRM', N'CRM', N'', N'', 1, 1, N'Commercial', 1, N''), (2, N'SALES', N'Sales', N'', N'', 2, 1, N'Commercial', 1, N'');
INSERT INTO dbo.Plans VALUES (10, 1, N'Standard');
INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State) VALUES (8, 1, 10, N'Active');
INSERT INTO dbo.CompanyModules VALUES (8, 1, 1, GETDATE());");
                await Exec(cs, Script());

                // not on plans: as before
                Assert.Equal(1, (await Switch(7, "SALES", true)).Ok);
                Assert.Equal(1, (await Switch(7, "SALES", false)).Ok);
                // on plans: Sales has no plan, CRM has one
                var on = await Switch(8, "SALES", true);
                Assert.Equal(0, on.Ok);
                Assert.Contains("needs a plan", on.Message);
                var off = await Switch(8, "CRM", false);
                Assert.Equal(0, off.Ok);
                Assert.Contains("Take away", off.Message);

                // the plan and the status reach the lists
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand("EXEC dbo.sp_Platform_GetCompanyModules @CompanyId = 8", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    Assert.True(await r.ReadAsync());
                    Assert.Equal("Managed", r["BillingState"]);
                    Assert.Equal("Standard", r["PlanName"]);
                    Assert.Equal("Active", r["PlanState"]);
                }
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand("EXEC dbo.sp_Platform_GetCompanies; EXEC dbo.sp_Platform_SaveCompany @CompanyId = 9, @CompanyName = N'Anjali Electricals', @CompanyCode = N'T001009', @IsActive = 1;", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    var status = new Dictionary<int, string>();
                    while (await r.ReadAsync()) status[(int)r["CompanyId"]] = (string)r["Status"];
                    Assert.Equal("Deleting", status[9]);
                    Assert.True(await r.NextResultAsync());
                    Assert.True(await r.ReadAsync());
                    Assert.Equal(0, r.GetInt32(0));
                }
            }
            finally
            {
                SqlConnection.ClearAllPools();
                await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}]");
            }
        }
    }
}
