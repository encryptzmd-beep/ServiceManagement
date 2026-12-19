using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>MainDB 66 (plan tiers and licenses): additive, day one unchanged, snapshots and the one-time license conversion.</summary>
    [Collection("DevDb")]
    public class PlanTiersScriptTests
    {
        private const string ScriptName = "66_Plan_Tiers_And_Licenses.sql";
        private const string Conn = @"Server=(localdb)\MSSQLLocalDB;Database=EZDEV_MainDB;Integrated Security=true;TrustServerCertificate=true";
        private const string Reason = "Converted from plan (MainDB 66)";

        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Database", "MainDB", ScriptName)))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", ScriptName)).Replace("\r\n", "\n");
        private static bool Db() => Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") == "1";

        private static async Task Exec(SqlConnection c, string sql, SqlTransaction? tx = null)
        {
            foreach (var batch in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline).Where(b => b.Trim().Length > 0))
            {
                await using var cmd = new SqlCommand(batch, c, tx) { CommandTimeout = 120 };
                await cmd.ExecuteNonQueryAsync();
            }
        }

        private static async Task<T> Scalar<T>(SqlConnection c, string sql, SqlTransaction? tx = null)
        {
            await using var cmd = new SqlCommand(sql, c, tx);
            var v = await cmd.ExecuteScalarAsync();
            return v is null or DBNull ? default! : (T)Convert.ChangeType(v, typeof(T));
        }

        private static async Task<SqlConnection> Open()
        {
            var c = new SqlConnection(Conn);
            await c.OpenAsync();
            return c;
        }

        [Fact]
        public void Script_66_is_additive()
        {
            var s = Script();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", s);
            Assert.DoesNotContain("DROP TABLE", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("DROP COLUMN", s, StringComparison.OrdinalIgnoreCase);
            foreach (Match m in Regex.Matches(s, @"CREATE TABLE (dbo\.\w+)"))
                Assert.Contains($"IF OBJECT_ID('{m.Groups[1].Value}') IS NULL\nCREATE TABLE {m.Groups[1].Value}", s);
            Assert.Contains("N'" + Reason + "'", s);
            foreach (var n in new[] { 4, 5, 6, 7, 8 }) Assert.Contains($"Section {n} .", s);
        }

        /// <summary>The snapshot backfill and the license conversion run after the tables and helpers and BEFORE the readers (section 4) switch over.</summary>
        [Fact]
        public void Backfill_and_conversion_run_before_the_readers_switch_over()
        {
            var s = Script();
            var backfill = s.IndexOf("Section 3b .", StringComparison.Ordinal);
            var conversion = s.IndexOf("-- BEGIN-CONVERSION", StringComparison.Ordinal);
            var section4 = s.IndexOf("Section 4 .", StringComparison.Ordinal);
            var readers = s.IndexOf("CREATE OR ALTER PROCEDURE dbo.sp_User_GetMenusForCompany", StringComparison.Ordinal);
            var lastSet = s.IndexOf("CREATE OR ALTER PROCEDURE dbo.sp_PlatformPayment_Record", StringComparison.Ordinal);
            var branchColumns = s.IndexOf("ALTER TABLE dbo.LicenseEvents ADD OldPurchasedBranches", StringComparison.Ordinal);
            Assert.True(branchColumns > 0 && branchColumns < lastSet, "the license-event branch columns belong to section 1");
            Assert.True(lastSet < backfill && backfill < conversion && conversion < section4 && section4 < readers);
            Assert.DoesNotContain("-- BEGIN-CONVERSION", s[section4..], StringComparison.Ordinal);
            Assert.Contains("PlanTiersConvertedAt", s[conversion..section4]);
        }

        /// <summary>A failing cross-database count inside the conversion transaction would doom it (XACT_ABORT ON): the counts are taken before it opens.</summary>
        [Fact]
        public void Conversion_counts_branches_before_the_transaction_opens()
        {
            var s = Script();
            var i = s.IndexOf("-- BEGIN-CONVERSION", StringComparison.Ordinal);
            var j = s.IndexOf("-- END-CONVERSION", StringComparison.Ordinal);
            var block = s[i..j];
            var tran = block.IndexOf("BEGIN TRANSACTION;", StringComparison.Ordinal);
            Assert.True(tran > 0);
            Assert.True(block.IndexOf("sp_executesql", StringComparison.Ordinal) is > 0 and var exec && exec < tran, "the count runs before BEGIN TRANSACTION");
            Assert.True(block.IndexOf("BEGIN TRY", StringComparison.Ordinal) < tran);
            Assert.DoesNotContain("sp_executesql", block[tran..]);
            Assert.DoesNotContain("BEGIN TRY", block[tran..]);
            Assert.Contains("@Counts", block[tran..]);
        }

        [Fact]
        public void Script_66_gives_the_tenant_role_editor_InPlan()
        {
            var s = Script();
            Assert.Contains("Section 5b .", s);
            var i = s.IndexOf("CREATE OR ALTER PROCEDURE dbo.sp_CompanyAccess_GetOverview", StringComparison.Ordinal);
            Assert.True(i > 0);
            var body = s.Substring(i, s.IndexOf("\nGO", i, StringComparison.Ordinal) - i);
            Assert.Contains("AS InPlan", body);
            Assert.Contains("dbo.fn_Company_MenuInPlan(@CompanyId, mi.MenuId)", body);
        }

        [Fact]
        public async Task Tiers_are_seeded()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var cmd = new SqlCommand("SELECT TierId, TierKey FROM dbo.PlanTiers ORDER BY TierId", c);
            await using var r = await cmd.ExecuteReaderAsync();
            var got = new List<string>();
            while (await r.ReadAsync()) got.Add($"{r.GetInt32(0)}:{r.GetString(1)}");
            Assert.Equal(new[] { "1:BASIC", "2:STANDARD", "3:PROFESSIONAL", "4:ENTERPRISE" }, got);
        }

        [Fact]
        public async Task New_menus_default_to_Basic_and_new_plans_to_Enterprise()
        {
            if (!Db()) return;
            await using var c = await Open();
            string Def(string table) => $"SELECT d.definition FROM sys.default_constraints d JOIN sys.columns col ON col.object_id = d.parent_object_id AND col.column_id = d.parent_column_id WHERE d.parent_object_id = OBJECT_ID('dbo.{table}') AND col.name = 'TierId'";
            Assert.Equal("((1))", await Scalar<string>(c, Def("MenuItems")));
            Assert.Equal("((4))", await Scalar<string>(c, Def("Plans")));
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, "INSERT INTO dbo.MenuItems (MenuName) VALUES (N'T66 menu'); INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName) SELECT TOP (1) ModuleId, N'T66DEF', N'T66 default' FROM dbo.Modules;", tx);
                Assert.Equal(1, await Scalar<int>(c, "SELECT TierId FROM dbo.MenuItems WHERE MenuName = N'T66 menu'", tx));
                Assert.Equal(4, await Scalar<int>(c, "SELECT TierId FROM dbo.Plans WHERE PlanCode = N'T66DEF'", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Every_open_subscription_has_a_snapshot()
        {
            if (!Db()) return;
            await using var c = await Open();
            Assert.Equal(0, await Scalar<int>(c, @"
SELECT COUNT(*) FROM dbo.CompanySubscriptions s
WHERE s.State <> N'Cancelled'
  AND EXISTS (SELECT 1 FROM dbo.MenuItems m WHERE m.AppModuleId = s.ModuleId AND m.IsActive = 1)
  AND NOT EXISTS (SELECT 1 FROM dbo.SubscriptionMenus x WHERE x.SubscriptionId = s.SubscriptionId)"));
        }

        private static string Script90() =>
            File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "90_Fill_Empty_Snapshots.sql")).Replace("\r\n", "\n");

        [Fact]
        public void Script_90_only_adds_and_leaves_listed_subscriptions_alone()
        {
            var s = Script90();
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", s);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b|\bTRUNCATE\b", s);
            Assert.Contains("NOT EXISTS (SELECT 1 FROM dbo.SubscriptionMenus x WHERE x.SubscriptionId = s.SubscriptionId)", s);
            Assert.Contains("s.State <> N'Cancelled'", s);
            Assert.Contains("dbo.fn_Menu_EffectiveTier(mi.MenuId) <= t.Tier", s);
            Assert.Contains("c.FreePlanTierId < p.TierId", s);
            Assert.DoesNotContain("SubscriptionFeatures", s.Substring(s.IndexOf("BEGIN TRANSACTION", StringComparison.Ordinal)));
        }

        [Fact]
        public async Task Script_90_fills_an_empty_screen_list_from_the_plan_and_runs_twice()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                // an open subscription of an application with screens, its list emptied; and one that keeps a single screen
                var empty = await Scalar<int>(c, @"
SELECT TOP (1) s.SubscriptionId FROM dbo.CompanySubscriptions s
WHERE s.State <> N'Cancelled' AND EXISTS (SELECT 1 FROM dbo.MenuItems m WHERE m.AppModuleId = s.ModuleId AND m.IsActive = 1)
ORDER BY s.SubscriptionId", tx);
                var kept = await Scalar<int>(c, $@"
SELECT TOP (1) s.SubscriptionId FROM dbo.CompanySubscriptions s
WHERE s.State <> N'Cancelled' AND s.SubscriptionId <> {empty}
  AND (SELECT COUNT(*) FROM dbo.SubscriptionMenus x WHERE x.SubscriptionId = s.SubscriptionId) > 1
ORDER BY s.SubscriptionId", tx);
                Assert.NotEqual(0, empty);
                Assert.NotEqual(0, kept);
                var expected = await Scalar<int>(c, $@"
SELECT COUNT(*) FROM dbo.CompanySubscriptions s
JOIN dbo.Plans p ON p.PlanId = s.PlanId JOIN dbo.Companies co ON co.CompanyId = s.CompanyId
JOIN dbo.MenuItems mi ON mi.AppModuleId = s.ModuleId AND mi.IsActive = 1
WHERE s.SubscriptionId = {empty}
  AND dbo.fn_Menu_EffectiveTier(mi.MenuId) <= CASE WHEN p.IsFree = 1 AND co.FreePlanTierId < p.TierId THEN co.FreePlanTierId ELSE p.TierId END", tx);
                Assert.True(expected > 0);
                await Exec(c, $@"
DELETE FROM dbo.SubscriptionMenus WHERE SubscriptionId = {empty};
DELETE FROM dbo.SubscriptionMenus WHERE SubscriptionId = {kept} AND MenuId <> (SELECT MIN(MenuId) FROM dbo.SubscriptionMenus WHERE SubscriptionId = {kept});", tx);

                await Exec(c, Script90(), tx);
                await Exec(c, Script90(), tx);

                Assert.Equal(expected, await Scalar<int>(c, $"SELECT COUNT(*) FROM dbo.SubscriptionMenus WHERE SubscriptionId = {empty} AND Source = N'Plan'", tx));
                Assert.Equal(1, await Scalar<int>(c, $"SELECT COUNT(*) FROM dbo.SubscriptionMenus WHERE SubscriptionId = {kept}", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Script_66_twice_changes_nothing()
        {
            if (!Db()) return;
            await using var c = await Open();
            const string counts = $@"SELECT CONCAT(ISNULL(SUM(PurchasedUsers),0), '/', ISNULL(SUM(PurchasedBranches),0), '/',
  (SELECT COUNT(*) FROM dbo.SubscriptionMenus), '/',
  (SELECT COUNT(*) FROM dbo.LicenseEvents WHERE Reason = N'{Reason}')) FROM dbo.CompanyLicenses";
            var before = await Scalar<string>(c, counts);
            await Exec(c, "SET QUOTED_IDENTIFIER ON;\n" + Script());
            Assert.Equal(before, await Scalar<string>(c, counts));

            // later scripts that create a procedure of 66 again (73: sign-up plans) are put back, so the dev database stays current
            foreach (var later in Directory.GetFiles(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB"), "*.sql")
                         .Where(f => int.TryParse(Path.GetFileName(f).Split('_')[0], out var n) && n > 66)
                         .OrderBy(f => int.Parse(Path.GetFileName(f).Split('_')[0])))
                await Exec(c, "SET QUOTED_IDENTIFIER ON;\n" + File.ReadAllText(later));
        }

        [Fact]
        public async Task Unassigned_companies_are_not_converted()
        {
            if (!Db()) return;
            await using var c = await Open();
            Assert.Equal(0, await Scalar<int>(c, @"SELECT COUNT(*) FROM dbo.CompanyLicenses l JOIN dbo.Companies c ON c.CompanyId = l.CompanyId
WHERE l.ConvertedFromPlanAt IS NOT NULL AND c.BillingState <> N'Managed'"));
        }

        /// <summary>Runs the conversion on a Managed company inside a transaction that is rolled back.</summary>
        [Fact]
        public async Task A_managed_company_gets_its_included_users_and_branches_as_licenses_once()
        {
            if (!Db()) return;
            var s = Script();
            var i = s.IndexOf("-- BEGIN-CONVERSION", StringComparison.Ordinal);
            var j = s.IndexOf("-- END-CONVERSION", StringComparison.Ordinal);
            Assert.True(i > 0 && j > i);
            var conversion = s[i..j];

            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, @"
SET QUOTED_IDENTIFIER ON;
DECLARE @Plan INT = (SELECT TOP (1) PlanId FROM dbo.Plans ORDER BY PlanId), @Module INT;
DELETE FROM dbo.PlatformSettings WHERE SettingKey = N'PlanTiersConvertedAt';
SELECT @Module = ModuleId FROM dbo.Plans WHERE PlanId = @Plan;
UPDATE dbo.Plans SET IncludedUsers = 5 WHERE PlanId = @Plan;
DELETE FROM dbo.PlanFeatures WHERE PlanId = @Plan AND FeatureKey = N'MaxBranches';
INSERT INTO dbo.PlanFeatures (PlanId, FeatureKey, Value) VALUES (@Plan, N'MaxBranches', 3);
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Kerala Cool Air', N'T66TEST', N'Managed');
DECLARE @Co INT = SCOPE_IDENTITY();
INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, StartDate, PeriodEndsOn)
VALUES (@Co, @Module, @Plan, N'Active', '2026-01-01', '2027-03-31');
DECLARE @Sub INT = SCOPE_IDENTITY();
EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @Sub;", tx);
                var co = await Scalar<int>(c, "SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66TEST'", tx);
                var activeMenus = await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.MenuItems m JOIN dbo.CompanySubscriptions s ON s.ModuleId = m.AppModuleId WHERE s.CompanyId = " + co + " AND m.IsActive = 1", tx);
                Assert.Equal(activeMenus, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.SubscriptionMenus x JOIN dbo.CompanySubscriptions s ON s.SubscriptionId = x.SubscriptionId WHERE s.CompanyId = " + co, tx));
                Assert.Equal(1, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.SubscriptionFeatures x JOIN dbo.CompanySubscriptions s ON s.SubscriptionId = x.SubscriptionId WHERE s.CompanyId = " + co + " AND x.FeatureKey = N'MaxBranches' AND x.Value = 3", tx));

                for (var run = 0; run < 2; run++)
                    await Exec(c, "SET QUOTED_IDENTIFIER ON;\n" + conversion, tx);

                Assert.Equal("4/2/2027-03-31/1", await Scalar<string>(c,
                    "SELECT CONCAT(PurchasedUsers, '/', PurchasedBranches, '/', CONVERT(CHAR(10), ValidUntil, 23), '/', (SELECT COUNT(*) FROM dbo.LicenseEvents WHERE CompanyId = " + co + " AND Reason = N'" + Reason + "')) FROM dbo.CompanyLicenses WHERE CompanyId = " + co, tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task A_company_that_becomes_Managed_after_the_conversion_gets_no_free_licenses_on_a_re_run()
        {
            if (!Db()) return;
            var s = Script();
            var conversion = s[s.IndexOf("-- BEGIN-CONVERSION", StringComparison.Ordinal)..s.IndexOf("-- END-CONVERSION", StringComparison.Ordinal)];
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, @"
SET QUOTED_IDENTIFIER ON;
DELETE FROM dbo.PlatformSettings WHERE SettingKey = N'PlanTiersConvertedAt';", tx);
                await Exec(c, "SET QUOTED_IDENTIFIER ON;\n" + conversion, tx);
                Assert.Equal(1, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.PlatformSettings WHERE SettingKey = N'PlanTiersConvertedAt'", tx));
                await Exec(c, @"
SET QUOTED_IDENTIFIER ON;
DECLARE @Plan INT = (SELECT TOP (1) PlanId FROM dbo.Plans ORDER BY PlanId), @Module INT;
SELECT @Module = ModuleId FROM dbo.Plans WHERE PlanId = @Plan;
UPDATE dbo.Plans SET IncludedUsers = 5 WHERE PlanId = @Plan;
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Thrissur Cooling Works', N'T66LATE', N'Managed');
INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, StartDate, PeriodEndsOn) VALUES (SCOPE_IDENTITY(), @Module, @Plan, N'Active', '2026-01-01', '2027-03-31');", tx);
                await Exec(c, "SET QUOTED_IDENTIFIER ON;\n" + conversion, tx);
                Assert.Equal(0, await Scalar<int>(c, "SELECT ISNULL(SUM(l.PurchasedUsers), 0) FROM dbo.CompanyLicenses l JOIN dbo.Companies c ON c.CompanyId = l.CompanyId WHERE c.CompanyCode = N'T66LATE'", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task A_paid_Users_line_does_not_move_the_date_of_the_bought_branches()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, @"
SET QUOTED_IDENTIFIER ON;
UPDATE dbo.PlatformBillingProfile SET SellerName = N'Encryptz Technologies', SellerGstin = '32AAAAA0000A1Z5', SellerStateCode = '32', SellerAddress = N'Kochi', SacCode = '998314', InvoicePrefix = 'EZ' WHERE ProfileId = 1;
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Palakkad Refrigeration', N'T66PAY', N'Managed');
DECLARE @Co INT = SCOPE_IDENTITY();
INSERT INTO dbo.CompanyLicenses (CompanyId, PurchasedUsers, PurchasedBranches, ValidUntil) VALUES (@Co, 2, 3, '2090-12-31');
DECLARE @Lines NVARCHAR(MAX) = N'[{""kind"":""Users"",""users"":4,""billingCycle"":""Yearly"",""periods"":1,""fromDate"":""2026-12-11"",""toDate"":""2027-12-10"",""description"":""4 extra users"",""taxable"":1000,""gstPercent"":18}]';
DECLARE @Key UNIQUEIDENTIFIER = NEWID();
EXEC dbo.sp_PlatformPayment_Record @RequestKey = @Key, @CompanyId = @Co, @Mode = N'Cash', @PaidOn = '2026-12-11', @LinesJson = @Lines,
     @BuyerName = N'Palakkad Refrigeration', @BuyerStateCode = '32', @SavedBy = 1;", tx);
                Assert.Equal("4/3/2090-12-31/3/3", await Scalar<string>(c,
                    @"SELECT CONCAT(l.PurchasedUsers, '/', l.PurchasedBranches, '/', CONVERT(CHAR(10), l.ValidUntil, 23), '/', e.OldPurchasedBranches, '/', e.NewPurchasedBranches)
FROM dbo.CompanyLicenses l JOIN dbo.Companies c ON c.CompanyId = l.CompanyId
JOIN dbo.LicenseEvents e ON e.CompanyId = c.CompanyId WHERE c.CompanyCode = N'T66PAY'", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Plan_save_without_a_tier_keeps_the_tier()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, @"
SET QUOTED_IDENTIFIER ON;
INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName) VALUES (1, N'T66KEEP', N'T66 Keep');
DECLARE @P INT = SCOPE_IDENTITY();
UPDATE dbo.Plans SET TierId = 2 WHERE PlanId = @P;
DECLARE @Ver VARCHAR(20) = (SELECT CONVERT(VARCHAR(20), CAST(RowVer AS BINARY(8)), 1) FROM dbo.Plans WHERE PlanId = @P);
EXEC dbo.sp_Plan_Save @PlanId = @P, @ModuleId = 1, @PlanCode = N'T66KEEP', @PlanName = N'T66 Keep', @RowVer = @Ver, @SavedBy = 1;", tx);
                Assert.Equal(2, await Scalar<int>(c, "SELECT TierId FROM dbo.Plans WHERE PlanCode = N'T66KEEP'", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task A_B_A_retakes_from_the_plan()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, @"
SET QUOTED_IDENTIFIER ON;
DECLARE @A INT = (SELECT TOP (1) PlanId FROM dbo.Plans ORDER BY PlanId), @Module INT;
SELECT @Module = ModuleId FROM dbo.Plans WHERE PlanId = @A;
DECLARE @B INT = (SELECT TOP (1) PlanId FROM dbo.Plans WHERE ModuleId = @Module AND PlanId <> @A);
IF @B IS NULL BEGIN INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName) VALUES (@Module, N'T66B', N'T66 B'); SET @B = SCOPE_IDENTITY(); END
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Malabar Service Centre', N'T66ABA', N'Managed');
DECLARE @Co INT = SCOPE_IDENTITY(), @S1 INT, @S2 INT, @S3 INT;
INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, StartDate, PeriodEndsOn) VALUES (@Co, @Module, @A, N'Cancelled', '2026-01-01', '2026-02-01');
SET @S1 = SCOPE_IDENTITY();
EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @S1;
INSERT INTO dbo.SubscriptionFeatures (SubscriptionId, FeatureKey, Value, Source) VALUES (@S1, N'T66Granted', 9, N'Granted');
INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, StartDate, PeriodEndsOn) VALUES (@Co, @Module, @B, N'Cancelled', '2026-02-01', '2026-03-01');
SET @S2 = SCOPE_IDENTITY();
EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @S2;
INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, StartDate, PeriodEndsOn) VALUES (@Co, @Module, @A, N'Active', '2026-03-01', '2027-03-01');
SET @S3 = SCOPE_IDENTITY();
EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @S3;", tx);
                Assert.Equal(0, await Scalar<int>(c, @"SELECT COUNT(*) FROM dbo.SubscriptionFeatures x JOIN dbo.CompanySubscriptions s ON s.SubscriptionId = x.SubscriptionId
JOIN dbo.Companies c ON c.CompanyId = s.CompanyId WHERE c.CompanyCode = N'T66ABA' AND s.State = N'Active' AND x.FeatureKey = N'T66Granted'", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Conversion_keeps_the_later_valid_until_of_an_existing_license()
        {
            if (!Db()) return;
            var s = Script();
            var conversion = s[s.IndexOf("-- BEGIN-CONVERSION", StringComparison.Ordinal)..s.IndexOf("-- END-CONVERSION", StringComparison.Ordinal)];
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, @"
SET QUOTED_IDENTIFIER ON;
DECLARE @Plan INT = (SELECT TOP (1) PlanId FROM dbo.Plans ORDER BY PlanId), @Module INT;
DELETE FROM dbo.PlatformSettings WHERE SettingKey = N'PlanTiersConvertedAt';
SELECT @Module = ModuleId FROM dbo.Plans WHERE PlanId = @Plan;
UPDATE dbo.Plans SET IncludedUsers = 5 WHERE PlanId = @Plan;
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Anjali Electricals', N'T66LIC', N'Managed');
DECLARE @Co INT = SCOPE_IDENTITY();
INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, StartDate, PeriodEndsOn) VALUES (@Co, @Module, @Plan, N'Active', '2026-01-01', '2027-03-31');
INSERT INTO dbo.CompanyLicenses (CompanyId, PurchasedUsers, ValidUntil) VALUES (@Co, 3, '2028-06-30');", tx);
                await Exec(c, "SET QUOTED_IDENTIFIER ON;\n" + conversion, tx);
                Assert.Equal("7/2028-06-30", await Scalar<string>(c,
                    "SELECT CONCAT(l.PurchasedUsers, '/', CONVERT(CHAR(10), l.ValidUntil, 23)) FROM dbo.CompanyLicenses l JOIN dbo.Companies c ON c.CompanyId = l.CompanyId WHERE c.CompanyCode = N'T66LIC'", tx));
            }
            finally { await tx.RollbackAsync(); }
        }
        private static string ProcBody(string script, string name)
        {
            var m = Regex.Match(script, @"CREATE OR ALTER PROCEDURE dbo\." + name + @"\b(.*?)\nGO\n", RegexOptions.Singleline);
            Assert.True(m.Success, name + " not found");
            return m.Groups[1].Value;
        }

        [Fact]
        public void Set_procs_take_the_snapshot()
        {
            var s = Script();
            foreach (var n in new[] { "sp_Subscription_Set", "sp_Company_ApplySignupPlans", "sp_Platform_CreateTenant", "sp_Subscription_Sweep", "sp_PlatformPayment_Record" })
                Assert.Contains("sp_Subscription_Snapshot", ProcBody(s, n));
            var f48 = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "48_Platform_Billing.sql")).Replace("\r\n", "\n");
            Assert.DoesNotContain("sp_Subscription_Snapshot", ProcBody(f48, "sp_Subscription_Extend"));
        }

        private const string PaidPlanSetup = @"
SET QUOTED_IDENTIFIER ON;
DECLARE @M INT = 1, @P INT;
INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName) VALUES (@M, N'T66P2', N'T66 Standard');
SET @P = SCOPE_IDENTITY();
UPDATE dbo.Plans SET TierId = 2 WHERE PlanId = @P;
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Kochi Appliance Care', N'T66SET', N'Managed');";

        [Fact]
        public async Task New_plan_takes_its_tier()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, PaidPlanSetup + @"
UPDATE dbo.MenuItems SET TierId = 3 WHERE MenuId = (SELECT TOP (1) MenuId FROM dbo.MenuItems WHERE AppModuleId = @M AND IsActive = 1 AND ParentMenuId IS NULL ORDER BY MenuId);
DECLARE @Co INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66SET');
DECLARE @End DATE = DATEADD(DAY, 30, CAST(GETDATE() AS DATE));
EXEC dbo.sp_Subscription_Set @CompanyId = @Co, @ModuleId = @M, @PlanId = @P, @Mode = N'Trial', @EndsOn = @End, @Audit = 0;", tx);
                const string sub = "FROM dbo.SubscriptionMenus x JOIN dbo.CompanySubscriptions s ON s.SubscriptionId = x.SubscriptionId JOIN dbo.Companies c ON c.CompanyId = s.CompanyId JOIN dbo.MenuItems m ON m.MenuId = x.MenuId WHERE c.CompanyCode = N'T66SET'";
                Assert.Equal(0, await Scalar<int>(c, "SELECT COUNT(*) " + sub + " AND dbo.fn_Menu_EffectiveTier(m.MenuId) > 2", tx));
                Assert.True(await Scalar<int>(c, "SELECT COUNT(*) " + sub + " AND dbo.fn_Menu_EffectiveTier(m.MenuId) = 1", tx) > 0);
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Same_plan_keeps_the_snapshot_and_its_grants()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, PaidPlanSetup + @"
DECLARE @Co INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66SET');
DECLARE @End DATE = DATEADD(DAY, 30, CAST(GETDATE() AS DATE));
EXEC dbo.sp_Subscription_Set @CompanyId = @Co, @ModuleId = @M, @PlanId = @P, @Mode = N'Trial', @EndsOn = @End, @Audit = 0;
INSERT INTO dbo.SubscriptionFeatures (SubscriptionId, FeatureKey, Value, Source)
SELECT SubscriptionId, N'T66Granted', 9, N'Granted' FROM dbo.CompanySubscriptions WHERE CompanyId = @Co AND ModuleId = @M AND State <> N'Cancelled';
SET @End = DATEADD(DAY, 365, CAST(GETDATE() AS DATE));
EXEC dbo.sp_Subscription_Set @CompanyId = @Co, @ModuleId = @M, @PlanId = @P, @Mode = N'Paid', @BillingCycle = N'Yearly', @EndsOn = @End, @Audit = 0;", tx);
                Assert.Equal(1, await Scalar<int>(c, @"SELECT COUNT(*) FROM dbo.SubscriptionFeatures x JOIN dbo.CompanySubscriptions s ON s.SubscriptionId = x.SubscriptionId
JOIN dbo.Companies c ON c.CompanyId = s.CompanyId WHERE c.CompanyCode = N'T66SET' AND s.State = N'Active' AND x.FeatureKey = N'T66Granted' AND x.Source = N'Granted'", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Sweep_to_Free_takes_the_Free_plan()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, PaidPlanSetup + @"
UPDATE dbo.Plans SET TierId = 1 WHERE ModuleId = @M AND IsFree = 1;
UPDATE dbo.MenuItems SET TierId = 2 WHERE MenuId = (SELECT TOP (1) MenuId FROM dbo.MenuItems WHERE AppModuleId = @M AND IsActive = 1 AND ParentMenuId IS NULL ORDER BY MenuId);
UPDATE dbo.PlatformSettings SET SettingValue = N'1' WHERE SettingKey = N'SubscriptionEnforcement';
DECLARE @Co INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66SET');
INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, StartDate, PeriodEndsOn, GraceEndsOn)
VALUES (@Co, @M, @P, N'Grace', '2026-01-01', '2026-02-01', DATEADD(DAY, -1, CAST(GETDATE() AS DATE)));
EXEC dbo.sp_Subscription_Sweep;", tx);
                const string sub = "FROM dbo.SubscriptionMenus x JOIN dbo.CompanySubscriptions s ON s.SubscriptionId = x.SubscriptionId JOIN dbo.Companies c ON c.CompanyId = s.CompanyId WHERE c.CompanyCode = N'T66SET' AND s.State = N'Free'";
                Assert.True(await Scalar<int>(c, "SELECT COUNT(*) " + sub, tx) > 0);
                Assert.Equal(0, await Scalar<int>(c, "SELECT COUNT(*) " + sub + " AND dbo.fn_Menu_EffectiveTier(x.MenuId) > 1", tx));
            }
            finally { await tx.RollbackAsync(); }
        }
        [Fact]
        public async Task Plan_changed_in_place_takes_the_plan_not_an_older_subscription()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, PaidPlanSetup + @"
DECLARE @A INT, @Co INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66SET'), @S1 INT, @S2 INT;
INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName) VALUES (@M, N'T66PA', N'T66 A');
SET @A = SCOPE_IDENTITY();
INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, StartDate, PeriodEndsOn) VALUES (@Co, @M, @P, N'Cancelled', '2026-01-01', '2026-02-01');
SET @S1 = SCOPE_IDENTITY();
EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @S1;
INSERT INTO dbo.SubscriptionFeatures (SubscriptionId, FeatureKey, Value, Source) VALUES (@S1, N'T66Granted', 9, N'Granted');
INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, StartDate, PeriodEndsOn) VALUES (@Co, @M, @A, N'Active', '2026-02-01', '2027-02-01');
SET @S2 = SCOPE_IDENTITY();
EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @S2;
DECLARE @End DATE = DATEADD(DAY, 30, CAST(GETDATE() AS DATE));
EXEC dbo.sp_Subscription_Set @CompanyId = @Co, @ModuleId = @M, @PlanId = @P, @Mode = N'Trial', @EndsOn = @End, @Audit = 0;", tx);
                Assert.Equal(0, await Scalar<int>(c, @"SELECT COUNT(*) FROM dbo.SubscriptionFeatures x JOIN dbo.CompanySubscriptions s ON s.SubscriptionId = x.SubscriptionId
JOIN dbo.Companies c ON c.CompanyId = s.CompanyId WHERE c.CompanyCode = N'T66SET' AND s.State <> N'Cancelled' AND x.FeatureKey = N'T66Granted'", tx));
                Assert.True(await Scalar<int>(c, @"SELECT COUNT(*) FROM dbo.SubscriptionMenus x JOIN dbo.CompanySubscriptions s ON s.SubscriptionId = x.SubscriptionId
JOIN dbo.Companies c ON c.CompanyId = s.CompanyId WHERE c.CompanyCode = N'T66SET' AND s.State <> N'Cancelled'", tx) > 0);
            }
            finally { await tx.RollbackAsync(); }
        }

        /* Section 4: menus, features and licenses read the snapshot */
        private const string AccessSetup = @"
SET QUOTED_IDENTIFIER ON;
DECLARE @M INT = 1, @P INT, @Co INT, @U INT, @Par INT, @Ch INT, @Role INT = (SELECT RoleId FROM dbo.Roles WHERE RoleName = N'Admin');
INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName) VALUES (@M, N'T66A1', N'T66 Access');
SET @P = SCOPE_IDENTITY();
UPDATE dbo.Plans SET TierId = {PLANTIER} WHERE PlanId = @P;
INSERT INTO dbo.PlanFeatures (PlanId, FeatureKey, Value) VALUES (@P, N'T66F', 5);
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Kochi Appliance Care', N'T66ACC', N'{STATE}');
SET @Co = SCOPE_IDENTITY();
INSERT INTO dbo.Users (FullName, Email) VALUES (N'Anitha Menon', N'anitha.menon.t66@example.invalid');
SET @U = SCOPE_IDENTITY();
INSERT INTO dbo.CompanyUsers (CompanyId, UserId, RoleInCompany) VALUES (@Co, @U, N'Admin');
INSERT INTO dbo.MenuItems (MenuName, SortOrder, IsActive, AppModuleId, TierId) VALUES (N'T66 Parent', 9990, 1, @M, 3);
SET @Par = SCOPE_IDENTITY();
INSERT INTO dbo.MenuItems (MenuName, SortOrder, IsActive, AppModuleId, ParentMenuId, TierId) VALUES (N'T66 Child', 9991, 1, @M, @Par, 1);
SET @Ch = SCOPE_IDENTITY();
INSERT INTO dbo.RoleMenuAccess (RoleId, MenuId, CanView, CanCreate, CanEdit, CanDelete) VALUES (@Role, @Par, 1, 1, 1, 1), (@Role, @Ch, 1, 1, 1, 1);
UPDATE dbo.PlatformSettings SET SettingValue = N'1' WHERE SettingKey = N'SubscriptionEnforcement';
DECLARE @End DATE = DATEADD(DAY, 30, CAST(GETDATE() AS DATE));
EXEC dbo.sp_Subscription_Set @CompanyId = @Co, @ModuleId = @M, @PlanId = @P, @Mode = N'Trial', @EndsOn = @End, @Audit = 0;
UPDATE dbo.Companies SET BillingState = N'{STATE}' WHERE CompanyId = @Co;   -- assigning a plan makes a company Managed
CREATE TABLE #menus (MenuId INT, MenuName NVARCHAR(200), MenuPath NVARCHAR(500), Icon NVARCHAR(100), ParentMenuId INT, SortOrder INT, CanView BIT, CanCreate BIT, CanEdit BIT, CanDelete BIT);
INSERT INTO #menus EXEC dbo.sp_User_GetMenusForCompany @UserId = @U, @CompanyId = @Co;
CREATE TABLE #access (MenuId INT, MenuName NVARCHAR(200), MenuPath NVARCHAR(500), ParentMenuId INT, SortOrder INT, CanView INT, CanCreate INT, CanEdit INT, CanDelete INT, HasAccess BIT, InPlan BIT);
INSERT INTO #access EXEC dbo.sp_Mgmt_GetMenuAccess @RoleId = @Role, @CompanyId = @Co;";

        private static string Access(string state, int planTier) => AccessSetup.Replace("{STATE}", state).Replace("{PLANTIER}", planTier.ToString());

        [Fact]
        public async Task Child_follows_a_higher_parent_tier()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, Access("Managed", 2), tx);
                Assert.Equal(0, await Scalar<int>(c, "SELECT COUNT(*) FROM #menus WHERE MenuName LIKE N'T66 %'", tx));
                Assert.Equal(0, await Scalar<int>(c, "SELECT COUNT(*) FROM #access WHERE MenuName LIKE N'T66 %' AND InPlan = 1", tx));
                Assert.Equal(2, await Scalar<int>(c, "SELECT COUNT(*) FROM #access WHERE MenuName LIKE N'T66 %'", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Unassigned_sees_every_menu()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, Access("Unassigned", 2), tx);
                Assert.Equal(2, await Scalar<int>(c, "SELECT COUNT(*) FROM #menus WHERE MenuName LIKE N'T66 %'", tx));
                Assert.Equal(2, await Scalar<int>(c, "SELECT COUNT(*) FROM #access WHERE MenuName LIKE N'T66 %' AND InPlan = 1", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Feature_value_comes_from_the_snapshot()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, Access("Managed", 2) + @"
UPDATE dbo.PlanFeatures SET Value = 9 WHERE FeatureKey = N'T66F';", tx);
                Assert.Equal(5, await Scalar<int>(c, "SELECT dbo.fn_Company_FeatureValue((SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66ACC'), N'T66F')", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task New_company_has_one_user_and_one_branch()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, @"SET QUOTED_IDENTIFIER ON;
UPDATE dbo.PlatformSettings SET SettingValue = N'1' WHERE SettingKey = N'SubscriptionEnforcement';
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Kochi Appliance Care', N'T66NEW', N'Managed');", tx);
                const string co = "(SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66NEW')";
                Assert.Equal(1, await Scalar<int>(c, $"SELECT dbo.fn_Company_LicensedUsers({co})", tx));
                Assert.Equal(1, await Scalar<int>(c, $"SELECT dbo.fn_Company_LicensedBranches({co})", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Purchased_branches_are_licensed_and_logged()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, @"SET QUOTED_IDENTIFIER ON;
UPDATE dbo.PlatformSettings SET SettingValue = N'1' WHERE SettingKey = N'SubscriptionEnforcement';
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Kochi Appliance Care', N'T66BRN', N'Managed');
DECLARE @Co INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66BRN');
DECLARE @V DATE = DATEADD(DAY, 30, CAST(GETDATE() AS DATE));
EXEC dbo.sp_CompanyLicense_Set @CompanyId = @Co, @PurchasedUsers = 2, @ValidUntil = @V, @Audit = 0;
EXEC dbo.sp_CompanyLicense_Set @CompanyId = @Co, @PurchasedUsers = 2, @PurchasedBranches = 3, @ValidUntil = @V, @Audit = 0;", tx);
                const string co = "(SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66BRN')";
                Assert.Equal(4, await Scalar<int>(c, $"SELECT dbo.fn_Company_LicensedBranches({co})", tx));
                Assert.Equal(3, await Scalar<int>(c, $"SELECT dbo.fn_Company_LicensedUsers({co})", tx));
                Assert.Equal("0>3", await Scalar<string>(c, $"SELECT TOP (1) CONCAT(ISNULL(OldPurchasedBranches, 0), '>', NewPurchasedBranches) FROM dbo.LicenseEvents WHERE CompanyId = {co} ORDER BY LicenseEventId DESC", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public void Branch_limit_reads_licenses()
        {
            var src = File.ReadAllText(Path.Combine(Root(), "EncryptzBL", "Infrastructure", "User", "Modules", "PlatformService.cs"));
            Assert.Contains("fn_Company_LicensedBranches", src);
            Assert.DoesNotContain("N'MaxBranches'", src);
            Assert.Contains("WHEN dbo.fn_Subscriptions_Enforced() = 1 THEN dbo.fn_Company_LicensedBranches", src);
        }

        [Fact]
        public async Task No_menu_lost_for_any_company()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                // a Managed company subscribed to every commercial product but CRM (enabled, not subscribed) on Enterprise plans is added next to the real ones
                await Exec(c, Access("Managed", 4) + @"
DECLARE @Mod INT = 0, @Pl INT, @Co2 INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66ACC'), @End2 DATE = DATEADD(DAY, 30, CAST(GETDATE() AS DATE));
WHILE 1 = 1
BEGIN
    SELECT TOP (1) @Mod = ModuleId FROM dbo.Modules WHERE ModuleId > @Mod AND AppType = N'Commercial' AND ModuleId <> 1 AND ModuleKey <> N'CRM' ORDER BY ModuleId;
    IF @@ROWCOUNT = 0 BREAK;
    INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName) VALUES (@Mod, CONCAT(N'T66E', @Mod), N'T66 Enterprise');
    SET @Pl = SCOPE_IDENTITY();
    EXEC dbo.sp_Subscription_Set @CompanyId = @Co2, @ModuleId = @Mod, @PlanId = @Pl, @Mode = N'Trial', @EndsOn = @End2, @Audit = 0;
END", tx);
                var members = new List<(int Co, int User)>();
                await using (var cmd = new SqlCommand("SELECT CompanyId, UserId FROM dbo.CompanyUsers WHERE IsActive = 1", c, tx))
                await using (var r = await cmd.ExecuteReaderAsync())
                    while (await r.ReadAsync()) members.Add((r.GetInt32(0), r.GetInt32(1)));
                Assert.NotEmpty(members);

                async Task<Dictionary<(int, int), int>> Counts(string enforcement)
                {
                    await Exec(c, $"UPDATE dbo.PlatformSettings SET SettingValue = N'{enforcement}' WHERE SettingKey = N'SubscriptionEnforcement';", tx);
                    var d = new Dictionary<(int, int), int>();
                    foreach (var (co, u) in members)
                    {
                        await Exec(c, "IF OBJECT_ID('tempdb..#n') IS NOT NULL DROP TABLE #n; CREATE TABLE #n (MenuId INT, MenuName NVARCHAR(200), MenuPath NVARCHAR(500), Icon NVARCHAR(100), ParentMenuId INT, SortOrder INT, CanView BIT, CanCreate BIT, CanEdit BIT, CanDelete BIT);" +
                                         $"INSERT INTO #n EXEC dbo.sp_User_GetMenusForCompany @UserId = {u}, @CompanyId = {co};", tx);
                        // the real menus only: the test's own T66 menus are newer than the plan snapshot of a company already on plans
                        d[(co, u)] = await Scalar<int>(c, "SELECT COUNT(*) FROM #n WHERE MenuName NOT LIKE N'T66 %'", tx);
                    }
                    return d;
                }
                var off = await Counts("0");
                var on = await Counts("1");
                Assert.Equal(off, on);
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Unsubscribed_application_keeps_its_menus()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, Access("Managed", 2) + @"
DECLARE @Crm INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = N'CRM'), @Mn INT, @R INT = (SELECT RoleId FROM dbo.Roles WHERE RoleName = N'Admin'),
        @C2 INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66ACC'), @U2 INT = (SELECT TOP (1) UserId FROM dbo.CompanyUsers WHERE CompanyId = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66ACC'));
INSERT INTO dbo.MenuItems (MenuName, SortOrder, IsActive, AppModuleId, TierId) VALUES (N'T66 Crm', 9992, 1, @Crm, 4);
SET @Mn = SCOPE_IDENTITY();
INSERT INTO dbo.RoleMenuAccess (RoleId, MenuId, CanView, CanCreate, CanEdit, CanDelete) VALUES (@R, @Mn, 1, 1, 1, 1);
DELETE FROM #menus;
INSERT INTO #menus EXEC dbo.sp_User_GetMenusForCompany @UserId = @U2, @CompanyId = @C2;", tx);
                Assert.Equal(1, await Scalar<int>(c, "SELECT COUNT(*) FROM #menus WHERE MenuName = N'T66 Crm'", tx));
                Assert.Equal(0, await Scalar<int>(c, "SELECT COUNT(*) FROM #menus WHERE MenuName LIKE N'T66 P%' OR MenuName = N'T66 Child'", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Users_set_to_zero_keep_the_branches_and_their_date()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, @"SET QUOTED_IDENTIFIER ON;
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Kochi Appliance Care', N'T66ZER', N'Managed');
DECLARE @Co INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66ZER');
DECLARE @V DATE = DATEADD(DAY, 30, CAST(GETDATE() AS DATE));
EXEC dbo.sp_CompanyLicense_Set @CompanyId = @Co, @PurchasedUsers = 2, @PurchasedBranches = 3, @ValidUntil = @V, @Audit = 0;
CREATE TABLE #r (Success INT, Message NVARCHAR(400));
INSERT INTO #r EXEC dbo.sp_CompanyLicense_Set @CompanyId = @Co, @PurchasedUsers = 0, @ValidUntil = NULL, @Audit = 0;", tx);
                Assert.Equal(1, await Scalar<int>(c, "SELECT Success FROM #r", tx));
                Assert.Equal("Licenses saved.", await Scalar<string>(c, "SELECT Message FROM #r", tx));
                const string l = "FROM dbo.CompanyLicenses WHERE CompanyId = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66ZER')";
                Assert.Equal("0/3", await Scalar<string>(c, "SELECT CONCAT(PurchasedUsers, '/', PurchasedBranches) " + l, tx));
                Assert.Equal(1, await Scalar<int>(c, "SELECT CASE WHEN ValidUntil IS NOT NULL THEN 1 ELSE 0 END " + l, tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Licensed_counts_follow_Managed_not_enforcement()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, @"SET QUOTED_IDENTIFIER ON;
UPDATE dbo.PlatformSettings SET SettingValue = N'0' WHERE SettingKey = N'SubscriptionEnforcement';
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Kochi Appliance Care', N'T66MAN', N'Managed'), (N'Thrissur Cooling House', N'T66UNA', N'Unassigned');", tx);
                Assert.Equal(1, await Scalar<int>(c, "SELECT dbo.fn_Company_LicensedUsers((SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66MAN'))", tx));
                Assert.Equal(1, await Scalar<int>(c, "SELECT dbo.fn_Company_LicensedBranches((SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66MAN'))", tx));
                Assert.Equal(1, await Scalar<int>(c, "SELECT CASE WHEN dbo.fn_Company_LicensedUsers((SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T66UNA')) IS NULL THEN 1 ELSE 0 END", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        // ---- Task 5: catalogue procedures -------------------------------------------------

        private const string AppSetup = @"
SET QUOTED_IDENTIFIER ON;
DECLARE @M INT, @P1 INT, @P2 INT;
INSERT INTO dbo.Modules (ModuleKey, ModuleName, AppType, IsReleased, IsActive) VALUES (N'T5APP', N'T5 App', N'Commercial', 0, 1);
SET @M = SCOPE_IDENTITY();
INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName, TierId) VALUES (@M, N'T5BASIC', N'T5 Basic', 1);
SET @P1 = SCOPE_IDENTITY();";

        private static async Task<Dictionary<string, object?>> FirstRow(SqlConnection c, string sql, SqlTransaction tx)
        {
            await using var cmd = new SqlCommand(sql, c, tx) { CommandTimeout = 120 };
            await using var r = await cmd.ExecuteReaderAsync();
            var d = new Dictionary<string, object?>();
            if (await r.ReadAsync())
                for (var i = 0; i < r.FieldCount; i++) d[r.GetName(i)] = r.IsDBNull(i) ? null : r.GetValue(i);
            return d;
        }

        private const string LastPlanMessage = "This is the last active plan of a released application. Add another plan or stop the release first.";
        private const string NeedsPlanMessage = "A commercial application needs at least one active plan before it is released.";

        [Fact]
        public async Task Last_plan_of_a_released_app_cannot_go()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, AppSetup + " UPDATE dbo.Modules SET IsReleased = 1 WHERE ModuleId = @M;", tx);
                var remove = await FirstRow(c, "DECLARE @P INT = (SELECT PlanId FROM dbo.Plans WHERE PlanCode = N'T5BASIC'); EXEC dbo.sp_Plan_Remove @PlanId = @P, @SavedBy = NULL;", tx);
                Assert.Equal(0, Convert.ToInt32(remove["Success"]));
                Assert.Equal(LastPlanMessage, remove["Message"]);
                var off = await FirstRow(c, @"DECLARE @P INT = (SELECT PlanId FROM dbo.Plans WHERE PlanCode = N'T5BASIC');
DECLARE @V VARCHAR(20) = (SELECT CONVERT(VARCHAR(20), CAST(RowVer AS BINARY(8)), 1) FROM dbo.Plans WHERE PlanId = @P);
DECLARE @M INT = (SELECT ModuleId FROM dbo.Plans WHERE PlanId = @P);
EXEC dbo.sp_Plan_Save @PlanId = @P, @ModuleId = @M, @PlanCode = N'T5BASIC', @PlanName = N'T5 Basic', @IsActive = 0, @RowVer = @V, @SavedBy = NULL;", tx);
                Assert.Equal(0, Convert.ToInt32(off["Success"]));
                Assert.Equal(LastPlanMessage, off["Message"]);
                Assert.Equal(1, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.Plans WHERE PlanCode = N'T5BASIC' AND IsActive = 1", tx));
                // a second active plan lets the first one go
                await Exec(c, "INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName) SELECT ModuleId, N'T5SECOND', N'T5 Second' FROM dbo.Plans WHERE PlanCode = N'T5BASIC';", tx);
                var ok = await FirstRow(c, "DECLARE @P INT = (SELECT PlanId FROM dbo.Plans WHERE PlanCode = N'T5BASIC'); EXEC dbo.sp_Plan_Remove @PlanId = @P, @SavedBy = NULL;", tx);
                Assert.Equal(1, Convert.ToInt32(ok["Success"]));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Commercial_app_needs_a_plan_to_release()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, AppSetup + " UPDATE dbo.Plans SET IsActive = 0 WHERE PlanId = @P1;", tx);
                var refused = await FirstRow(c, @"DECLARE @M INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = N'T5APP');
EXEC dbo.sp_Platform_SaveModule @ModuleId = @M, @ModuleKey = N'T5APP', @ModuleName = N'T5 App', @AppType = N'Commercial', @IsReleased = 1, @IsActive = 1;", tx);
                Assert.Equal(0, Convert.ToInt32(refused["Success"]));
                Assert.Equal(NeedsPlanMessage, refused["Message"]);
                Assert.Equal(0, await Scalar<int>(c, "SELECT CAST(IsReleased AS INT) FROM dbo.Modules WHERE ModuleKey = N'T5APP'", tx));
                // with an active plan it releases
                await Exec(c, "UPDATE dbo.Plans SET IsActive = 1 WHERE PlanCode = N'T5BASIC';", tx);
                var ok = await FirstRow(c, @"DECLARE @M INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = N'T5APP');
EXEC dbo.sp_Platform_SaveModule @ModuleId = @M, @ModuleKey = N'T5APP', @ModuleName = N'T5 App', @AppType = N'Commercial', @IsReleased = 1, @IsActive = 1;", tx);
                Assert.Equal(1, Convert.ToInt32(ok["Success"]));
                // a personal application needs no plan
                var personal = await FirstRow(c, @"EXEC dbo.sp_Platform_SaveModule @ModuleId = 0, @ModuleKey = N'T5PERS', @ModuleName = N'T5 Personal', @AppType = N'Personal', @RoutePath = N'/t5', @IsReleased = 1, @IsActive = 1;", tx);
                Assert.Equal(1, Convert.ToInt32(personal["Success"]));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Used_plan_is_switched_off_not_deleted()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, AppSetup + @"
INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName, TierId) VALUES (@M, N'T5USED', N'T5 Used', 2);
SET @P2 = SCOPE_IDENTITY();
INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName) VALUES (@M, N'T5UNUSED', N'T5 Unused');
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Kochi Appliance Care', N'T5USE', N'Managed');
DECLARE @Co INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T5USE'), @End DATE = DATEADD(DAY, 30, CAST(GETDATE() AS DATE));
EXEC dbo.sp_Subscription_Set @CompanyId = @Co, @ModuleId = @M, @PlanId = @P2, @Mode = N'Trial', @EndsOn = @End, @Audit = 0;", tx);
                var used = await FirstRow(c, "DECLARE @P INT = (SELECT PlanId FROM dbo.Plans WHERE PlanCode = N'T5USED'); EXEC dbo.sp_Plan_Remove @PlanId = @P, @SavedBy = NULL;", tx);
                Assert.Equal(1, Convert.ToInt32(used["Success"]));
                Assert.Equal("deactivated", used["Result"]);
                Assert.Equal(0, await Scalar<int>(c, "SELECT CAST(IsActive AS INT) FROM dbo.Plans WHERE PlanCode = N'T5USED'", tx));
                var unused = await FirstRow(c, "DECLARE @P INT = (SELECT PlanId FROM dbo.Plans WHERE PlanCode = N'T5UNUSED'); EXEC dbo.sp_Plan_Remove @PlanId = @P, @SavedBy = NULL;", tx);
                Assert.Equal("deleted", unused["Result"]);
                Assert.Equal(0, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.Plans WHERE PlanCode = N'T5UNUSED'", tx));
                Assert.Equal(2, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.PlatformAuditLog WHERE Action = N'plan.remove' AND BeforeJson LIKE N'%T5U%'", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Grant_preview_matches_grant()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, AppSetup + @"
INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName, TierId) VALUES (@M, N'T5STD', N'T5 Standard', 2);
SET @P2 = SCOPE_IDENTITY();
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState)
VALUES (N'Kochi Appliance Care', N'T5G1', N'Managed'), (N'Thrissur Cooling Works', N'T5G2', N'Managed'), (N'Kollam Service Hub', N'T5G3', N'Managed');
DECLARE @End DATE = DATEADD(DAY, 30, CAST(GETDATE() AS DATE)), @A INT, @B INT, @C INT;
SELECT @A = CompanyId FROM dbo.Companies WHERE CompanyCode = N'T5G1';
SELECT @B = CompanyId FROM dbo.Companies WHERE CompanyCode = N'T5G2';
SELECT @C = CompanyId FROM dbo.Companies WHERE CompanyCode = N'T5G3';
EXEC dbo.sp_Subscription_Set @CompanyId = @A, @ModuleId = @M, @PlanId = @P2, @Mode = N'Trial', @EndsOn = @End, @Audit = 0;
EXEC dbo.sp_Subscription_Set @CompanyId = @B, @ModuleId = @M, @PlanId = @P2, @Mode = N'Trial', @EndsOn = @End, @Audit = 0;
EXEC dbo.sp_Subscription_Set @CompanyId = @C, @ModuleId = @M, @PlanId = @P1, @Mode = N'Trial', @EndsOn = @End, @Audit = 0;
INSERT INTO dbo.MenuItems (MenuName, MenuPath, SortOrder, IsActive, AppModuleId, TierId) VALUES (N'T5 Reports', N'/t5/reports', 1, 1, @M, 2);", tx);
                const string menu = "DECLARE @Menu INT = (SELECT MenuId FROM dbo.MenuItems WHERE MenuPath = N'/t5/reports'); ";
                const string versions = "SELECT SUM(CAST(EntitlementVersion AS BIGINT)) FROM dbo.Companies WHERE CompanyCode IN (N'T5G1', N'T5G2', N'T5G3')";
                var preview = await FirstRow(c, menu + "EXEC dbo.sp_Menu_GrantPreview @MenuId = @Menu;", tx);
                Assert.Equal(2, Convert.ToInt32(preview["Companies"]));
                var before = await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.PlatformAuditLog WHERE Action = N'menu.grant'", tx);
                var versionBefore = await Scalar<long>(c, versions, tx);
                var grant = await FirstRow(c, menu + "EXEC dbo.sp_Menu_Grant @MenuId = @Menu, @SavedBy = NULL;", tx);
                Assert.Equal(1, Convert.ToInt32(grant["Success"]));
                Assert.Equal(2, Convert.ToInt32(grant["Companies"]));
                Assert.Equal(2, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.SubscriptionMenus x JOIN dbo.MenuItems m ON m.MenuId = x.MenuId WHERE m.MenuPath = N'/t5/reports' AND x.Source = N'Granted'", tx));
                Assert.Equal(before + 1, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.PlatformAuditLog WHERE Action = N'menu.grant'", tx));
                Assert.Equal(versionBefore + 2, await Scalar<long>(c, versions, tx));
                var again = await FirstRow(c, menu + "EXEC dbo.sp_Menu_GrantPreview @MenuId = @Menu;", tx);
                Assert.Equal(0, Convert.ToInt32(again["Companies"]));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Feature_grant_raises_the_value_to_the_plans()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, AppSetup + @"
INSERT INTO dbo.ModuleFeatures (ModuleId, FeatureKey, Name, ValueType, SortOrder) VALUES (@M, N'T5LIMIT', N'T5 limit', N'Limit', 1);
INSERT INTO dbo.PlanFeatures (PlanId, FeatureKey, Value) VALUES (@P1, N'T5LIMIT', 10);
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Kochi Appliance Care', N'T5F1', N'Managed'), (N'Thrissur Cooling Works', N'T5F2', N'Managed');
DECLARE @End DATE = DATEADD(DAY, 30, CAST(GETDATE() AS DATE)), @A INT, @B INT;
SELECT @A = CompanyId FROM dbo.Companies WHERE CompanyCode = N'T5F1';
SELECT @B = CompanyId FROM dbo.Companies WHERE CompanyCode = N'T5F2';
EXEC dbo.sp_Subscription_Set @CompanyId = @A, @ModuleId = @M, @PlanId = @P1, @Mode = N'Trial', @EndsOn = @End, @Audit = 0;
EXEC dbo.sp_Subscription_Set @CompanyId = @B, @ModuleId = @M, @PlanId = @P1, @Mode = N'Trial', @EndsOn = @End, @Audit = 0;
UPDATE f SET Value = 5 FROM dbo.SubscriptionFeatures f JOIN dbo.CompanySubscriptions s ON s.SubscriptionId = f.SubscriptionId JOIN dbo.Companies c ON c.CompanyId = s.CompanyId WHERE c.CompanyCode = N'T5F1' AND f.FeatureKey = N'T5LIMIT';
UPDATE dbo.PlanFeatures SET Value = 20 WHERE FeatureKey = N'T5LIMIT';", tx);
                const string ids = "DECLARE @P INT = (SELECT PlanId FROM dbo.Plans WHERE PlanCode = N'T5BASIC'); ";
                var preview = await FirstRow(c, ids + "EXEC dbo.sp_Feature_GrantPreview @PlanId = @P, @FeatureKey = N'T5LIMIT';", tx);
                Assert.Equal(2, Convert.ToInt32(preview["Companies"]));
                var grant = await FirstRow(c, ids + "EXEC dbo.sp_Feature_Grant @PlanId = @P, @FeatureKey = N'T5LIMIT', @SavedBy = NULL;", tx);
                Assert.Equal(2, Convert.ToInt32(grant["Companies"]));
                Assert.Equal(2, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.SubscriptionFeatures WHERE FeatureKey = N'T5LIMIT' AND Value = 20", tx));
                Assert.Equal(2, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.SubscriptionFeatures WHERE FeatureKey = N'T5LIMIT' AND Source = N'Granted'", tx));
                Assert.Equal(1, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.PlatformAuditLog WHERE Action = N'feature.grant' AND AfterJson LIKE N'%T5LIMIT%'", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Plan_tier_and_branch_prices_are_saved()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, AppSetup, tx);
                var saved = await FirstRow(c, @"DECLARE @M INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = N'T5APP');
EXEC dbo.sp_Plan_Save @PlanId = 0, @ModuleId = @M, @PlanCode = N'T5PRO', @PlanName = N'T5 Professional', @TierId = 3, @IncludedUsers = 50, @SavedBy = NULL;", tx);
                Assert.Equal(1, Convert.ToInt32(saved["Success"]));
                Assert.Equal(3, await Scalar<int>(c, "SELECT TierId FROM dbo.Plans WHERE PlanCode = N'T5PRO'", tx));
                Assert.Equal(1, await Scalar<int>(c, "SELECT IncludedUsers FROM dbo.Plans WHERE PlanCode = N'T5PRO'", tx));
                var bad = await FirstRow(c, @"DECLARE @M INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = N'T5APP');
EXEC dbo.sp_Plan_Save @PlanId = 0, @ModuleId = @M, @PlanCode = N'T5BAD', @PlanName = N'T5 Bad', @TierId = 9, @SavedBy = NULL;", tx);
                Assert.Equal(0, Convert.ToInt32(bad["Success"]));
                var price = await FirstRow(c, "DECLARE @D DATE = DATEADD(DAY, 400, CAST(GETDATE() AS DATE)); EXEC dbo.sp_BranchLicensePrice_Set @BillingCycle = N'Yearly', @Price = 1200, @GstPercent = 18, @EffectiveFrom = @D, @SavedBy = NULL;", tx);
                Assert.Equal(1, Convert.ToInt32(price["Success"]));
                Assert.Equal(1, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.BranchLicensePrices WHERE Price = 1200", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

[Fact]
        public async Task Plan_left_by_a_plan_change_is_switched_off_not_deleted()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, AppSetup + @"
INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName, TierId) VALUES (@M, N'T5OLD', N'T5 Old', 2);
SET @P2 = SCOPE_IDENTITY();
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Kochi Appliance Care', N'T5EV', N'Managed');
DECLARE @Co INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T5EV'), @End DATE = DATEADD(DAY, 30, CAST(GETDATE() AS DATE));
EXEC dbo.sp_Subscription_Set @CompanyId = @Co, @ModuleId = @M, @PlanId = @P2, @Mode = N'Trial', @EndsOn = @End, @Audit = 0;
UPDATE dbo.CompanySubscriptions SET PlanId = @P1 WHERE CompanyId = @Co AND ModuleId = @M;
INSERT INTO dbo.SubscriptionEvents (SubscriptionId, CompanyId, EventType, OldPlanId, NewPlanId, Reason)
SELECT SubscriptionId, @Co, N'PlanChanged', @P2, @P1, N'test' FROM dbo.CompanySubscriptions WHERE CompanyId = @Co AND ModuleId = @M;", tx);
                Assert.Equal(0, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.CompanySubscriptions s JOIN dbo.Plans p ON p.PlanId = s.PlanId WHERE p.PlanCode = N'T5OLD'", tx));
                Assert.Equal(1, await Scalar<int>(c, "SELECT CAST(dbo.fn_Plan_EverUsed(PlanId) AS INT) FROM dbo.Plans WHERE PlanCode = N'T5OLD'", tx));
                var r = await FirstRow(c, "DECLARE @P INT = (SELECT PlanId FROM dbo.Plans WHERE PlanCode = N'T5OLD'); EXEC dbo.sp_Plan_Remove @PlanId = @P, @SavedBy = NULL;", tx);
                Assert.Equal("deactivated", r["Result"]);
                Assert.Equal(1, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.Plans WHERE PlanCode = N'T5OLD'", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Release_rule_applies_only_on_the_change_to_released()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                // already released, no active plan (as on a live server today): a description edit still saves
                await Exec(c, AppSetup + " UPDATE dbo.Plans SET IsActive = 0 WHERE PlanId = @P1; UPDATE dbo.Modules SET IsReleased = 1 WHERE ModuleId = @M;", tx);
                var edit = await FirstRow(c, @"DECLARE @M INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = N'T5APP');
EXEC dbo.sp_Platform_SaveModule @ModuleId = @M, @ModuleKey = N'T5APP', @ModuleName = N'T5 App', @Description = N'edited', @AppType = N'Commercial', @IsReleased = 1, @IsActive = 1;", tx);
                Assert.Equal(1, Convert.ToInt32(edit["Success"]));
                // a new commercial app saved as released has no plan yet: refused
                var created = await FirstRow(c, "EXEC dbo.sp_Platform_SaveModule @ModuleId = 0, @ModuleKey = N'T5NEW', @ModuleName = N'T5 New', @AppType = N'Commercial', @IsReleased = 1, @IsActive = 1;", tx);
                Assert.Equal(0, Convert.ToInt32(created["Success"]));
                Assert.Equal(NeedsPlanMessage, created["Message"]);
                Assert.Equal(0, await Scalar<int>(c, "SELECT COUNT(*) FROM dbo.Modules WHERE ModuleKey = N'T5NEW'", tx));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public async Task Feature_grant_skips_a_plan_value_of_zero()
        {
            if (!Db()) return;
            await using var c = await Open();
            await using var tx = (SqlTransaction)await c.BeginTransactionAsync();
            try
            {
                await Exec(c, AppSetup + @"
INSERT INTO dbo.ModuleFeatures (ModuleId, FeatureKey, Name, ValueType, SortOrder) VALUES (@M, N'T5ZERO', N'T5 zero', N'Limit', 1);
INSERT INTO dbo.PlanFeatures (PlanId, FeatureKey, Value) VALUES (@P1, N'T5ZERO', 0);
INSERT INTO dbo.Companies (CompanyName, CompanyCode, BillingState) VALUES (N'Kochi Appliance Care', N'T5Z1', N'Managed');
DECLARE @End DATE = DATEADD(DAY, 30, CAST(GETDATE() AS DATE)), @A INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'T5Z1');
EXEC dbo.sp_Subscription_Set @CompanyId = @A, @ModuleId = @M, @PlanId = @P1, @Mode = N'Trial', @EndsOn = @End, @Audit = 0;
DELETE FROM dbo.SubscriptionFeatures WHERE FeatureKey = N'T5ZERO';", tx);
                var p = await FirstRow(c, "DECLARE @P INT = (SELECT PlanId FROM dbo.Plans WHERE PlanCode = N'T5BASIC'); EXEC dbo.sp_Feature_GrantPreview @PlanId = @P, @FeatureKey = N'T5ZERO';", tx);
                Assert.Equal(0, Convert.ToInt32(p["Companies"]));
            }
            finally { await tx.RollbackAsync(); }
        }

        [Fact]
        public void Catalogue_procs_are_in_script_66()
        {
            var s = Script();
            foreach (var n in new[] { "sp_Plan_Remove", "sp_Menu_GrantPreview", "sp_Menu_Grant", "sp_Feature_GrantPreview", "sp_Feature_Grant", "sp_BranchLicensePrice_Set", "sp_BranchLicensePrice_List", "sp_Platform_SaveModule", "sp_Platform_SaveMenu", "sp_Platform_GetMenus", "sp_Plan_Save", "sp_Catalogue_Get" })
                Assert.Matches($@"CREATE OR ALTER PROCEDURE dbo\.{n}\b", s);
            Assert.Contains(NeedsPlanMessage, s);
            Assert.Contains(LastPlanMessage, s);
        }
    }
}
