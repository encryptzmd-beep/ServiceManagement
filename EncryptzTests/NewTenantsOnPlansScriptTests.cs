using System.Text.RegularExpressions;
using EncryptzBL.Common.Provisioning;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>MainDB 73: every new tenant starts on plans (sign-up always gets plans; no company is made without them).</summary>
    [Collection("DevDb")]
    public class NewTenantsOnPlansScriptTests
    {
        private const string ScriptName = "73_New_Tenants_On_Plans.sql";
        private const string Conn = @"Server=(localdb)\MSSQLLocalDB;Database=EZDEV_MainDB;Integrated Security=true;TrustServerCertificate=true";

        private static string Script()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Database", "MainDB", ScriptName)))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return File.ReadAllText(Path.Combine(dir!, "EncryptzAPI", "Database", "MainDB", ScriptName)).Replace("\r\n", "\n");
        }

        private static string Proc(string s, string name)
        {
            var start = s.IndexOf("CREATE OR ALTER PROCEDURE dbo." + name + "\n", StringComparison.Ordinal);
            Assert.True(start >= 0, name + " is missing");
            var end = s.IndexOf("\nGO\n", start, StringComparison.Ordinal);
            return s.Substring(start, end - start);
        }

        private static bool Db() => Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") == "1";

        [Fact]
        public void Script_73_is_additive_and_safe_to_run_again()
        {
            var s = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", s);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE)\b", s);
            Assert.DoesNotMatch(@"(?i)\b(ALTER|CREATE)\s+TABLE\b", s);
            Assert.Equal(2, Regex.Matches(s, @"CREATE OR ALTER PROCEDURE").Count);
        }

        [Fact]
        public void Sign_up_plans_no_longer_wait_for_enforcement()
        {
            var p = Proc(Script(), "sp_Company_ApplySignupPlans");
            Assert.DoesNotContain("fn_Subscriptions_Enforced", p);
            Assert.Contains("BillingState = N'Managed'", p);
            Assert.Contains("IsDefaultTrial = 1", p);
            Assert.Contains("IsFree = 1", p);
            // still only once and only for the creator
            Assert.Contains("CreatedBy = @UserId", p);
            Assert.Contains("EXISTS (SELECT 1 FROM dbo.CompanySubscriptions WHERE CompanyId = @CompanyId)", p);
        }

        [Fact]
        public void Save_company_refuses_a_new_company_with_the_api_message()
        {
            var p = Proc(Script(), "sp_Platform_SaveCompany");
            Assert.DoesNotContain("INSERT INTO dbo.Companies", p);
            Assert.Contains("'" + CompanyCreateRules.UseNewTenantMessage + "'", p);
            Assert.True(p.IndexOf("@CompanyId = 0", StringComparison.Ordinal) < p.IndexOf("UPDATE dbo.Companies", StringComparison.Ordinal));
        }

        /// <summary>On the dev database, in a transaction that is rolled back: a signed-up company gets plans and is Managed.</summary>
        [Fact]
        public async Task Signed_up_company_gets_plans_on_the_dev_database()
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

            var userId = Convert.ToInt32(await Scalar("SELECT TOP (1) UserId FROM dbo.Users ORDER BY UserId"));
            var companyId = Convert.ToInt32(await Scalar(
                $"INSERT INTO dbo.Companies (CompanyName, CompanyCode, IsActive, CreatedBy) VALUES (N'Plan Test Traders', 'ZZPLANT73', 1, {userId}); SELECT SCOPE_IDENTITY();"));
            var withPlan = Convert.ToInt32(await Scalar("SELECT TOP (1) ModuleId FROM dbo.Plans WHERE IsActive = 1 ORDER BY ModuleId"));
            await Scalar($"INSERT INTO dbo.CompanyModules (CompanyId, ModuleId, IsEnabled) VALUES ({companyId}, {withPlan}, 1)");

            await Scalar($"EXEC dbo.sp_Company_ApplySignupPlans @CompanyId = {companyId}, @ReferralCode = NULL, @UserId = {userId}");

            Assert.Equal(1, Convert.ToInt32(await Scalar($"SELECT COUNT(*) FROM dbo.CompanySubscriptions WHERE CompanyId = {companyId}")));
            Assert.Equal("Managed", (string?)await Scalar($"SELECT BillingState FROM dbo.Companies WHERE CompanyId = {companyId}"));

            await tx.RollbackAsync();
        }
    }
}
