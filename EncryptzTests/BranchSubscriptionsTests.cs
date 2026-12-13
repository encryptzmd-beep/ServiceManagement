using System.Text.RegularExpressions;
using EncryptzBL.Common.Platform;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>MainDB 75: application subscriptions per branch: the rules, the script, and the procedures on the
    /// dev database (inside a transaction that is rolled back).</summary>
    [Collection("DevDb")]
    public class BranchSubscriptionsTests
    {
        private const string ScriptName = "75_Branch_Subscriptions.sql";
        private const string Conn = @"Server=(localdb)\MSSQLLocalDB;Database=EZDEV_MainDB;Integrated Security=true;TrustServerCertificate=true";

        // ── rules ────────────────────────────────────────────────────────

        [Fact]
        public void The_head_office_is_the_first_branch()
        {
            Assert.Equal(3, BranchSubscriptionRules.HeadOffice(new[] { 7, 3, 5 }));
            Assert.Null(BranchSubscriptionRules.HeadOffice(Array.Empty<int>()));
        }

        [Fact]
        public void Every_branch_after_the_first_gives_one_user_free()
        {
            Assert.Equal(0, BranchSubscriptionRules.FreeBranchUsers(0));
            Assert.Equal(0, BranchSubscriptionRules.FreeBranchUsers(1));
            Assert.Equal(2, BranchSubscriptionRules.FreeBranchUsers(3));
        }

        [Fact]
        public void A_branch_without_a_plan_is_hidden_only_when_plans_are_enforced()
        {
            var withPlan = new HashSet<int> { 3 };
            Assert.Equal(new[] { 4 }, BranchSubscriptionRules.WithoutPlan(new[] { 3, 4 }, 3, limited: true, hasPlan: true, withPlan).ToArray());
            Assert.Empty(BranchSubscriptionRules.WithoutPlan(new[] { 3, 4 }, 3, limited: false, hasPlan: true, withPlan));
            Assert.Empty(BranchSubscriptionRules.WithoutPlan(new[] { 3, 4 }, null, limited: true, hasPlan: true, withPlan));
            Assert.Empty(BranchSubscriptionRules.WithoutPlan(new[] { 3, 4 }, 3, limited: true, hasPlan: false, new HashSet<int>()));
        }

        [Fact]
        public void The_head_office_plan_is_stored_without_a_branch()
        {
            Assert.Null(BranchSubscriptionRules.StoredLocation(3, 3));
            Assert.Null(BranchSubscriptionRules.StoredLocation(null, 3));
            Assert.Null(BranchSubscriptionRules.StoredLocation(0, 3));
            Assert.Equal(4, BranchSubscriptionRules.StoredLocation(4, 3));
        }

        [Fact]
        public void Enforcement_names_the_tenants_with_bare_branches()
        {
            Assert.Null(BranchSubscriptionRules.EnforcementProblem(Array.Empty<string>()));
            var msg = BranchSubscriptionRules.EnforcementProblem(new[] { "A", "B", "C", "D", "E", "F", "G" });
            Assert.Contains("A, B, C, D, E and 2 more", msg);
        }

        // ── script ───────────────────────────────────────────────────────

        private static string Script()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Database", "MainDB", ScriptName)))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return File.ReadAllText(Path.Combine(dir!, "EncryptzAPI", "Database", "MainDB", ScriptName)).Replace("\r\n", "\n");
        }

        [Fact]
        public void Script_75_is_additive()
        {
            var s = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", s);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE|FUNCTION)\b|\bCREATE\s+TABLE\b", s);
            // the only drop is the old unique index, and only when it does not have LocationId yet
            Assert.Single(Regex.Matches(s, @"DROP INDEX"));
            Assert.Contains("CREATE UNIQUE INDEX UX_CompanySubscriptions_Open ON dbo.CompanySubscriptions(CompanyId, ModuleId, LocationId) WHERE State <> N'Cancelled'", s);
            Assert.Contains("IF COL_LENGTH('dbo.CompanySubscriptions', 'LocationId') IS NULL", s);
            Assert.Contains("@LocationId    INT           = NULL", s);
            // payments renew the Head Office plan; Take away keeps an application other branches still pay for
            Assert.Contains("AND LocationId IS NULL AND State <> N'Cancelled';", s);
            Assert.Contains("IF NOT EXISTS (SELECT 1 FROM dbo.CompanySubscriptions WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId AND State <> N'Cancelled')", s);
            Assert.Contains("RETURN 1 + dbo.fn_Company_FreeBranchUsers(@CompanyId)", s);
        }

        // ── the procedures, on the dev database ──────────────────────────

        private static bool Db() => Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") == "1";

        [Fact]
        public async Task Plans_menus_and_licenses_follow_the_branch_on_the_dev_database()
        {
            if (!Db()) return;
            await using var c = new SqlConnection(Conn);
            await c.OpenAsync();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();

            async Task<object?> Scalar(string sql)
            {
                await using var cmd = new SqlCommand(sql, c, tx);
                return await cmd.ExecuteScalarAsync();
            }
            async Task<(int Ok, string Message, int SubId)> Set(int companyId, int module, int plan, int? location)
            {
                await using var cmd = new SqlCommand("dbo.sp_Subscription_Set", c, tx) { CommandType = System.Data.CommandType.StoredProcedure };
                cmd.Parameters.AddWithValue("@CompanyId", companyId);
                cmd.Parameters.AddWithValue("@ModuleId", module);
                cmd.Parameters.AddWithValue("@PlanId", plan);
                cmd.Parameters.AddWithValue("@Mode", "Free");
                cmd.Parameters.AddWithValue("@Audit", false);
                cmd.Parameters.AddWithValue("@LocationId", (object?)location ?? DBNull.Value);
                await using var rd = await cmd.ExecuteReaderAsync();
                Assert.True(await rd.ReadAsync());
                return (Convert.ToInt32(rd["Success"]), rd["Message"].ToString()!, Convert.ToInt32(rd["SubscriptionId"]));
            }

            var row = new List<int>();
            await using (var cmd = new SqlCommand(@"SELECT TOP (1) p.ModuleId, MIN(p.PlanId) FROM dbo.Plans p JOIN dbo.Modules m ON m.ModuleId = p.ModuleId
                                                     WHERE p.IsFree = 1 AND p.IsActive = 1 AND m.IsActive = 1 AND m.AppType = 'Commercial'
                                                       AND EXISTS (SELECT 1 FROM dbo.MenuItems mi WHERE mi.AppModuleId = p.ModuleId AND mi.IsActive = 1)
                                                     GROUP BY p.ModuleId ORDER BY p.ModuleId", c, tx))
            await using (var rd = await cmd.ExecuteReaderAsync())
                if (await rd.ReadAsync()) { row.Add(rd.GetInt32(0)); row.Add(rd.GetInt32(1)); }
            Assert.Equal(2, row.Count);
            var (module, plan) = (row[0], row[1]);

            var companyId = Convert.ToInt32(await Scalar(
                "INSERT INTO dbo.Companies (CompanyName, CompanyCode, IsActive) VALUES (N'Branch Test Traders', 'ZZBRN75', 1); SELECT SCOPE_IDENTITY();"));

            // the Head Office plan, made before the branches were read: works for the whole company
            var ho = await Set(companyId, module, plan, null);
            Assert.Equal(1, ho.Ok);
            // a branch plan needs the head office pinned first
            var early = await Set(companyId, module, plan, 902);
            Assert.Equal(0, early.Ok);
            Assert.Contains("Branches first", early.Message);

            // the API read three branches (901 the first), two of them active: one free user
            await Scalar($"EXEC dbo.sp_Company_SetBranchFacts @CompanyId = {companyId}, @HeadOfficeLocationId = 901, @ActiveBranches = 2");
            Assert.Equal(2, Convert.ToInt32(await Scalar($"SELECT dbo.fn_Company_LicensedUsers({companyId})")));
            // the head office stays the first one pinned
            await Scalar($"EXEC dbo.sp_Company_SetBranchFacts @CompanyId = {companyId}, @HeadOfficeLocationId = 905, @ActiveBranches = 2");
            Assert.Equal(901, Convert.ToInt32(await Scalar($"SELECT HeadOfficeLocationId FROM dbo.Companies WHERE CompanyId = {companyId}")));

            // the head office's own id is the Head Office plan (no second plan); another branch gets its own
            var again = await Set(companyId, module, plan, 901);
            Assert.Equal(ho.SubId, again.SubId);
            var branch = await Set(companyId, module, plan, 902);
            Assert.Equal(1, branch.Ok);
            Assert.NotEqual(ho.SubId, branch.SubId);
            Assert.Equal(2, Convert.ToInt32(await Scalar($"SELECT COUNT(*) FROM dbo.CompanySubscriptions WHERE CompanyId = {companyId} AND State <> N'Cancelled'")));
            Assert.Equal(branch.SubId, Convert.ToInt32(await Scalar($"SELECT dbo.fn_Subscription_ForBranch({companyId}, {module}, 902)")));
            Assert.Equal(ho.SubId, Convert.ToInt32(await Scalar($"SELECT dbo.fn_Subscription_ForBranch({companyId}, {module}, 901)")));
            Assert.Equal(DBNull.Value, await Scalar($"SELECT dbo.fn_Subscription_ForBranch({companyId}, {module}, 903)"));

            // menus: with plans enforced, branch 903 (no plan) gets none of the application's menus; 902 gets its plan's
            var menu = Convert.ToInt32(await Scalar($"SELECT TOP (1) MenuId FROM dbo.SubscriptionMenus WHERE SubscriptionId = {branch.SubId} ORDER BY MenuId"));
            Assert.Equal(1, Convert.ToInt32(await Scalar($"SELECT CAST(dbo.fn_Company_MenuInBranchPlan({companyId}, 903, {menu}) AS INT)")));   // not enforced: nothing limited
            await Scalar("UPDATE dbo.PlatformSettings SET SettingValue = N'1' WHERE SettingKey = N'SubscriptionEnforcement'");
            Assert.Equal(0, Convert.ToInt32(await Scalar($"SELECT CAST(dbo.fn_Company_MenuInBranchPlan({companyId}, 903, {menu}) AS INT)")));
            Assert.Equal(1, Convert.ToInt32(await Scalar($"SELECT CAST(dbo.fn_Company_MenuInBranchPlan({companyId}, 902, {menu}) AS INT)")));
            Assert.Equal(1, Convert.ToInt32(await Scalar($"SELECT CAST(dbo.fn_Company_MenuInBranchPlan({companyId}, 901, {menu}) AS INT)")));

            // enforcement check: two active branches, both with a plan → not listed; a third active branch without one → listed
            async Task<int> Listed()
            {
                await Scalar("IF OBJECT_ID('tempdb..#b') IS NOT NULL DROP TABLE #b; CREATE TABLE #b (CompanyId INT, CompanyName NVARCHAR(400), CompanyCode NVARCHAR(100), ActiveBranches INT, BranchesWithPlans INT); INSERT INTO #b EXEC dbo.sp_Platform_BranchesWithoutPlans;");
                return Convert.ToInt32(await Scalar($"SELECT COUNT(*) FROM #b WHERE CompanyId = {companyId}"));
            }
            Assert.Equal(0, await Listed());
            await Scalar($"EXEC dbo.sp_Company_SetBranchFacts @CompanyId = {companyId}, @HeadOfficeLocationId = 901, @ActiveBranches = 3");
            Assert.Equal(3, Convert.ToInt32(await Scalar($"SELECT dbo.fn_Company_LicensedUsers({companyId})")));
            Assert.Equal(1, await Listed());

            // taking the branch plan away keeps the application on for the head office
            var ver = (string?)await Scalar($"SELECT CONVERT(VARCHAR(20), CAST(RowVer AS BINARY(8)), 1) FROM dbo.CompanySubscriptions WHERE SubscriptionId = {branch.SubId}");
            var savedBy = await Scalar("SELECT TOP (1) PlatformUserId FROM dbo.PlatformUsers ORDER BY PlatformUserId") ?? DBNull.Value;
            await using (var cmd = new SqlCommand("dbo.sp_Subscription_Cancel", c, tx) { CommandType = System.Data.CommandType.StoredProcedure })
            {
                cmd.Parameters.AddWithValue("@SubscriptionId", branch.SubId);
                cmd.Parameters.AddWithValue("@Reason", "Test");
                cmd.Parameters.AddWithValue("@RowVer", ver!);
                cmd.Parameters.AddWithValue("@SavedBy", savedBy);
                await using var rd = await cmd.ExecuteReaderAsync();
                Assert.True(await rd.ReadAsync());
                Assert.Equal(1, Convert.ToInt32(rd["Success"]));
            }
            Assert.Equal(1, Convert.ToInt32(await Scalar($"SELECT CAST(IsEnabled AS INT) FROM dbo.CompanyModules WHERE CompanyId = {companyId} AND ModuleId = {module}")));

            await tx.RollbackAsync();
        }
    }
}
