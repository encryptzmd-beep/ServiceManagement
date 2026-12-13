using System.Text.RegularExpressions;
using EncryptzBL.Common.Platform;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>MainDB 74: Put on plans for a tenant without plans: the API checks, the script, and the
    /// procedure on the dev database (inside a transaction that is rolled back).</summary>
    [Collection("DevDb")]
    public class PutOnPlansTests
    {
        private const string ScriptName = "74_Put_Tenant_On_Plans.sql";
        private const string Conn = @"Server=(localdb)\MSSQLLocalDB;Database=EZDEV_MainDB;Integrated Security=true;TrustServerCertificate=true";
        private static readonly DateTime Today = new(2026, 12, 12);

        private static SetSubscriptionRequest Plan(int moduleId, string mode = "Free", DateTime? ends = null, string? cycle = null)
            => new() { ModuleId = moduleId, PlanId = 100 + moduleId, Mode = mode, EndsOn = ends, BillingCycle = cycle };

        private static PutOnPlansRequest Req(params SetSubscriptionRequest[] plans)
            => new() { CompanyId = 7, Plans = plans.ToList(), Reason = "Moving old tenants onto plans" };

        // ── rules ────────────────────────────────────────────────────────

        [Fact]
        public void A_plan_for_each_application_with_a_reason_is_accepted()
        {
            var r = Req(Plan(1), Plan(11, "Trial", Today.AddDays(14)), Plan(12, "Paid", Today.AddYears(1), "Yearly"));
            r.SwitchOff = new() { 3 };
            Assert.Null(SubscriptionRules.PutOnPlansProblem(r, Today));
        }

        [Fact]
        public void Refuses_what_the_procedure_would_refuse()
        {
            Assert.Equal("Nothing to save.", SubscriptionRules.PutOnPlansProblem(null, Today));
            Assert.Equal("Choose a plan for at least one application.", SubscriptionRules.PutOnPlansProblem(Req(), Today));
            Assert.Equal("Each application gets one plan or is switched off.", SubscriptionRules.PutOnPlansProblem(Req(Plan(1), Plan(1)), Today));

            var both = Req(Plan(1));
            both.SwitchOff = new() { 1 };
            Assert.Equal("Each application gets one plan or is switched off.", SubscriptionRules.PutOnPlansProblem(both, Today));

            Assert.Equal("Choose the billing cycle.", SubscriptionRules.PutOnPlansProblem(Req(Plan(1, "Paid", Today.AddYears(1))), Today));
            Assert.Equal("The end date must be after today.", SubscriptionRules.PutOnPlansProblem(Req(Plan(1, "Trial", Today)), Today));

            var noReason = Req(Plan(1));
            noReason.Reason = "  ";
            Assert.Equal("Give the reason.", SubscriptionRules.PutOnPlansProblem(noReason, Today));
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
        public void Script_74_is_additive_and_all_or_nothing()
        {
            var s = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", s);
            Assert.DoesNotMatch(@"(?i)\b(DROP|ALTER)\s+TABLE\b|\bCREATE\s+TABLE\b", s);
            Assert.Single(Regex.Matches(s, "CREATE OR ALTER PROCEDURE"));
            // each plan goes through sp_Subscription_Set; a refusal undoes only this procedure's work
            Assert.Contains("EXEC dbo.sp_Subscription_Set", s);
            Assert.Contains("SAVE TRANSACTION PutOnPlans", s);
            Assert.DoesNotMatch(@"(?m)^\s*BEGIN ROLLBACK TRANSACTION;", s);
            Assert.Contains("N'tenant.putonplans'", s);
            // an empty Switch off list is no list: '' converts to 0 and must not be kept
            Assert.Contains("TRY_CONVERT(INT, LTRIM(RTRIM(value))) > 0", s);
        }

        // ── the procedure, on the dev database ───────────────────────────

        private static bool Db() => Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") == "1";

        [Fact]
        public async Task Refuses_a_missing_application_then_puts_the_tenant_on_plans_on_the_dev_database()
        {
            if (!Db()) return;
            await using var c = new SqlConnection(Conn);
            await c.OpenAsync();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            var companyId = 0;
            object savedBy = DBNull.Value;

            async Task<object?> Scalar(string sql)
            {
                await using var cmd = new SqlCommand(sql, c, tx);
                return await cmd.ExecuteScalarAsync();
            }
            async Task<(int Ok, string Message)> Put(string plans, string off)
            {
                await using var cmd = new SqlCommand("dbo.sp_PlatformTenant_PutOnPlans", c, tx) { CommandType = System.Data.CommandType.StoredProcedure };
                cmd.Parameters.AddWithValue("@CompanyId", companyId);
                cmd.Parameters.AddWithValue("@Plans", plans);
                cmd.Parameters.AddWithValue("@SwitchOff", off);
                cmd.Parameters.AddWithValue("@Reason", "Test");
                cmd.Parameters.AddWithValue("@SavedBy", savedBy);
                await using var rd = await cmd.ExecuteReaderAsync();
                Assert.True(await rd.ReadAsync());
                return (Convert.ToInt32(rd["Success"]), rd["Message"].ToString()!);
            }

            // two applications with a Free plan each
            var mods = new List<(int Module, int Plan)>();
            await using (var cmd = new SqlCommand(@"SELECT TOP (2) p.ModuleId, MIN(p.PlanId) FROM dbo.Plans p JOIN dbo.Modules m ON m.ModuleId = p.ModuleId
                                                     WHERE p.IsFree = 1 AND p.IsActive = 1 AND m.IsActive = 1 AND m.IsReleased = 1 AND m.AppType = 'Commercial'
                                                     GROUP BY p.ModuleId ORDER BY p.ModuleId", c, tx))
            await using (var rd = await cmd.ExecuteReaderAsync())
                while (await rd.ReadAsync()) mods.Add((rd.GetInt32(0), rd.GetInt32(1)));
            Assert.Equal(2, mods.Count);

            savedBy = await Scalar("SELECT TOP (1) PlatformUserId FROM dbo.PlatformUsers ORDER BY PlatformUserId") ?? DBNull.Value;
            companyId = Convert.ToInt32(await Scalar(
                "INSERT INTO dbo.Companies (CompanyName, CompanyCode, IsActive) VALUES (N'Put Test Traders', 'ZZPUT74', 1); SELECT SCOPE_IDENTITY();"));
            foreach (var m in mods)
                await Scalar($"INSERT INTO dbo.CompanyModules (CompanyId, ModuleId, IsEnabled) VALUES ({companyId}, {m.Module}, 1)");

            string P(int module, int plan) => $"{{\"moduleId\":{module},\"planId\":{plan},\"mode\":\"Free\"}}";

            // the second application has neither a plan nor Switch off: refused, and the caller's transaction lives on
            var refused = await Put($"[{P(mods[0].Module, mods[0].Plan)}]", "");
            Assert.Equal(0, refused.Ok);
            Assert.StartsWith("Choose a plan or Switch off for:", refused.Message);
            Assert.Equal("Unassigned", (string?)await Scalar($"SELECT BillingState FROM dbo.Companies WHERE CompanyId = {companyId}"));

            // a plan for the first, Switch off for the second
            var done = await Put($"[{P(mods[0].Module, mods[0].Plan)}]", mods[1].Module.ToString());
            Assert.Equal(1, done.Ok);
            Assert.Equal("Managed", (string?)await Scalar($"SELECT BillingState FROM dbo.Companies WHERE CompanyId = {companyId}"));
            Assert.Equal(1, Convert.ToInt32(await Scalar($"SELECT COUNT(*) FROM dbo.CompanySubscriptions WHERE CompanyId = {companyId}")));
            Assert.Equal(0, Convert.ToInt32(await Scalar($"SELECT CAST(IsEnabled AS INT) FROM dbo.CompanyModules WHERE CompanyId = {companyId} AND ModuleId = {mods[1].Module}")));

            // once on plans, a second Put on plans is refused
            var again = await Put($"[{P(mods[1].Module, mods[1].Plan)}]", "");
            Assert.Equal(0, again.Ok);

            await tx.RollbackAsync();
        }
    }
}
