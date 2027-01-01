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
    /// <summary>
    /// HSN / SAC (page 22): the standard list in the platform console (MainDB 109, seed 110) and a tenant's
    /// choice between it and its own list (ProjectDB 85).
    /// </summary>
    public class HsnTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Main(string file) => Source("EncryptzAPI", "Database", "MainDB", file);
        private static string Project(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);

        private static HsnRateAddDto Rate(decimal gst = 18m) => new() { HsnSacId = 1, FromDate = new DateTime(2027, 4, 1), GstRate = gst, Source = " 12/2027-CT(Rate) " };

        // ── rules ──

        [Fact]
        public void A_standard_code_is_2_4_6_or_8_digits_and_an_own_code_may_have_letters()
        {
            var std = new HsnSaveDto { Code = " 8415 10.10 ", Description = " Split air conditioners ", Uqc = " nos " };
            Assert.Null(HsnRules.CodeProblem(std, own: false));
            Assert.Equal(("84151010", "G", "Split air conditioners", "NOS"), (std.Code, std.Kind, std.Description, std.Uqc));

            var sac = new HsnSaveDto { Code = "998719", Description = "Repair services" };
            Assert.Null(HsnRules.CodeProblem(sac, own: false));
            Assert.Equal("S", sac.Kind);   // chapter 99 is a service

            Assert.Equal("The code is 2, 4, 6 or 8 digits.", HsnRules.CodeProblem(new HsnSaveDto { Code = "84151", Description = "x" }, own: false));
            Assert.Equal("The code is 2, 4, 6 or 8 digits.", HsnRules.CodeProblem(new HsnSaveDto { Code = "ZELAMC", Description = "x" }, own: false));
            Assert.Null(HsnRules.CodeProblem(new HsnSaveDto { Code = "zelamc", Kind = "S", Description = "AMC" }, own: true));
            Assert.Equal("The code is 2 to 20 letters or digits.", HsnRules.CodeProblem(new HsnSaveDto { Code = "ZEL-AMC", Description = "x" }, own: true));
            Assert.Equal("Enter the description.", HsnRules.CodeProblem(new HsnSaveDto { Code = "8415", Description = "  " }, own: false));
            Assert.Contains("3 capital letters", HsnRules.CodeProblem(new HsnSaveDto { Code = "8415", Description = "x", Uqc = "NUMBERS" }, own: false));
        }

        [Fact]
        public void A_rate_change_needs_a_gst_rate_in_use_its_condition_and_on_the_platform_the_source()
        {
            var ok = Rate();
            Assert.Null(HsnRules.RateProblem(ok, sourceRequired: true));
            Assert.Equal("12/2027-CT(Rate)", ok.Source);

            Assert.Contains("must be one of", HsnRules.RateProblem(Rate(35m), true));
            Assert.Null(HsnRules.RateProblem(Rate(40m), true));
            Assert.Null(HsnRules.RateProblem(Rate(0.25m), true));
            var noSource = Rate(); noSource.Source = " ";
            Assert.Contains("Enter the source", HsnRules.RateProblem(noSource, true));
            var ownRate = Rate(); ownRate.Source = null;
            Assert.Null(HsnRules.RateProblem(ownRate, false));   // a tenant's own list needs no source
            var early = Rate(); early.FromDate = new DateTime(2017, 6, 30);
            Assert.Contains("01-07-2017", HsnRules.RateProblem(early, true));

            var upTo = Rate(5m); upTo.CondType = 1;
            Assert.Equal("Enter the sale value the condition compares with.", HsnRules.RateProblem(upTo, true));
            upTo.CondValue = 2500; upTo.CondText = "ignored";
            Assert.Null(HsnRules.RateProblem(upTo, true));
            Assert.Null(upTo.CondText);
            var words = Rate(); words.CondType = 3;
            Assert.Equal("Enter the words the description contains.", HsnRules.RateProblem(words, true));

            var cess = Rate(28m); cess.CessType = 3; cess.CessPercent = 12;
            Assert.Equal("Enter both the cess % and the cess per unit.", HsnRules.RateProblem(cess, true));
            cess.CessPerUnit = 4170;
            Assert.Null(HsnRules.RateProblem(cess, true));
            var none = Rate(); none.CessPercent = 5;
            Assert.Null(HsnRules.RateProblem(none, true));
            Assert.Null(none.CessPercent);   // no cess type: the values are dropped
        }

        [Fact]
        public void The_rate_text_list_mode_and_differs_read_as_people_expect()
        {
            Assert.Equal("18%", HsnRules.RateText(18m, 18m));
            Assert.Equal("5% / 18%", HsnRules.RateText(5m, 18m));
            Assert.Equal("0.25%", HsnRules.RateText(0.25m, 0.25m));
            Assert.Equal("—", HsnRules.RateText(null, null));
            Assert.Equal("Own", HsnRules.Mode("own"));
            Assert.Equal("Standard", HsnRules.Mode(null));
            Assert.Equal("Standard", HsnRules.Mode("anything"));

            var mine = new HsnListRowDto { MinRate = 18, MaxRate = 18 };
            Assert.False(HsnRules.Differs(mine, new HsnListRowDto { MinRate = 18, MaxRate = 18 }));
            Assert.True(HsnRules.Differs(mine, new HsnListRowDto { MinRate = 12, MaxRate = 12 }));
            Assert.True(HsnRules.Differs(mine, null));
        }

        [Fact]
        public void An_import_row_is_a_code_a_rate_or_both_and_is_refused_with_a_reason()
        {
            var both = new HsnImportRowDto { Code = "8507 60", Description = "Lithium-ion accumulators", FromDate = new DateTime(2027, 4, 1), GstRate = 12, Source = "12/2027-CT(Rate)" };
            Assert.Null(HsnRules.ImportRowProblem(both, own: false));
            Assert.Equal(("850760", "G"), (both.Code, both.Kind));

            var rateOnly = new HsnImportRowDto { Code = "8507", FromDate = new DateTime(2027, 4, 1), GstRate = 12, Source = "x" };
            Assert.Null(HsnRules.ImportRowProblem(rateOnly, own: false));
            Assert.Equal("Give a description, or a GST % with a date.", HsnRules.ImportRowProblem(new HsnImportRowDto { Code = "8507" }, own: false));
            Assert.Contains("Enter the source", HsnRules.ImportRowProblem(new HsnImportRowDto { Code = "8507", FromDate = new DateTime(2027, 4, 1), GstRate = 12 }, own: false));
            Assert.Null(HsnRules.ImportRowProblem(new HsnImportRowDto { Code = "8507", FromDate = new DateTime(2027, 4, 1), GstRate = 12 }, own: true));
            Assert.Contains("must be one of", HsnRules.ImportRowProblem(new HsnImportRowDto { Code = "2202", FromDate = new DateTime(2027, 4, 1), GstRate = -1, Source = "x" }, own: false));

            var cess = new HsnImportRowDto { Code = "2402", FromDate = new DateTime(2027, 4, 1), GstRate = 40, CessPercent = 5, CessPerUnit = 2, Source = "x" };
            Assert.Null(HsnRules.ImportRowProblem(cess, own: false));
            Assert.Equal(3, HsnRules.RateOf(cess).CessType);
        }

        // ── API and scripts ──

        [Fact]
        public void The_platform_api_needs_hsn_manage_and_the_finance_api_the_menu_rights_and_the_owner_to_switch()
        {
            var p = typeof(PlatformHsnController);
            Assert.Equal("api/sa/hsn", p.GetCustomAttribute<Microsoft.AspNetCore.Mvc.RouteAttribute>()!.Template);
            Assert.NotNull(p.GetCustomAttribute<PlatformConsoleAttribute>());
            Assert.Contains("hsn.manage", Source("EncryptzAPI", "Controllers", "PlatformHsnController.cs"));

            var f = typeof(FinanceHsnController);
            Assert.True(f.GetCustomAttribute<AppModuleAttribute>()!.Accepts("ACCOUNTS"));
            MenuRightAttribute Right(string name) => f.GetMethod(name)!.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal((FinanceHsnController.Menu, MenuRightKind.Save), (Right(nameof(FinanceHsnController.Save)).MenuPath, Right(nameof(FinanceHsnController.Save)).Right));
            Assert.Equal(MenuRightKind.Edit, Right(nameof(FinanceHsnController.AddRate)).Right);
            Assert.Equal(MenuRightKind.Edit, Right(nameof(FinanceHsnController.Decide)).Right);
            Assert.Equal(MenuRightKind.Edit, Right(nameof(FinanceHsnController.Import)).Right);
            Assert.Equal("ACCOUNTS", MenuRightRules.ModuleOf(FinanceHsnController.Menu));
            Assert.Contains("if (!IsOwner()) return StatusCode(StatusCodes.Status403Forbidden", Source("EncryptzAPI", "Controllers", "FinanceHsnController.cs"));
            foreach (var m in f.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
                foreach (var prm in m.GetParameters())
                    Assert.False(Regex.IsMatch(prm.Name!, "user|company", RegexOptions.IgnoreCase), $"{m.Name} takes '{prm.Name}'");
            Assert.Contains("Hsn = FinanceMenuRightsDto.Of(rights, FinanceHsnController.Menu)", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
        }

        [Fact]
        public void The_scripts_only_add_and_the_seed_never_overwrites_a_code_or_a_rate_made_by_hand()
        {
            foreach (var sql in new[] { Main("109_Hsn_Sac_Master.sql"), Project("85_Finance_Hsn_Own_List.sql") })
            {
                Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
                Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b|\bDELETE\b", sql);
            }
            Assert.Contains("IF OBJECT_ID('dbo.HsnSac') IS NULL", Main("109_Hsn_Sac_Master.sql"));
            Assert.Contains("IF OBJECT_ID('fin.HsnSac') IS NULL", Project("85_Finance_Hsn_Own_List.sql"));
            Assert.Contains("85_Finance_Hsn_Own_List.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));

            var seed = Main("110_Hsn_Sac_Seed.sql");
            Assert.DoesNotMatch(@"(?im)^\s*(DELETE|DROP|TRUNCATE|UPDATE)\b", seed);   // statements only: a description may say "DROP RODS"
            Assert.Contains("WHERE NOT EXISTS (SELECT 1 FROM dbo.HsnSac h WHERE h.Code = v.Code)", seed);
            Assert.Contains("CreatedBy IS NOT NULL", seed);   // a code with a hand-made rate keeps its rates
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        private static async Task Exec(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            foreach (var batch in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline).Where(b => b.Trim().Length > 0))
            {
                await using var cmd = new SqlCommand(batch, c) { CommandTimeout = 300 };
                await cmd.ExecuteNonQueryAsync();
            }
        }

        private static async Task<object?> Scalar(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new SqlCommand(sql, c) { CommandTimeout = 120 };
            return await cmd.ExecuteScalarAsync();
        }

        private static async Task WithDatabase(string prefix, Func<string, Task> work)
        {
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = prefix + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await Exec(master, $"CREATE DATABASE [{db}]");
            try { await work($"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true"); }
            finally { await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }

        [Fact]
        public async Task On_a_real_database_a_rate_change_closes_the_old_rate_and_is_listed_as_a_standard_change()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            await WithDatabase("EZHS_", async cs =>
            {
                await Exec(cs, @"
CREATE TABLE dbo.PlatformUsers (PlatformUserId INT PRIMARY KEY, FullName NVARCHAR(200));
CREATE TABLE dbo.PlatformPermissions (PermissionKey NVARCHAR(60) PRIMARY KEY, Name NVARCHAR(200), GroupName NVARCHAR(60), IsSensitive BIT, SortOrder INT);
CREATE TABLE dbo.PlatformUserPermissions (PlatformUserId INT, PermissionKey NVARCHAR(60));
CREATE TABLE dbo.Modules (ModuleId INT PRIMARY KEY, ModuleKey NVARCHAR(50));
CREATE TABLE dbo.MenuItems (MenuId INT IDENTITY PRIMARY KEY, MenuName NVARCHAR(100), MenuPath NVARCHAR(200), Icon NVARCHAR(50), ParentMenuId INT, SortOrder INT, IsActive BIT, AppModuleId INT);
GO
INSERT INTO dbo.PlatformUsers VALUES (1, N'Lijo Joseph'), (2, N'Asha Thomas');
INSERT INTO dbo.PlatformUserPermissions VALUES (1, N'plans.manage');");
                await Exec(cs, Main("109_Hsn_Sac_Master.sql"));
                await Exec(cs, Main("109_Hsn_Sac_Master.sql"));   // twice: safe to re-run
                Assert.Equal(1, await Scalar(cs, "SELECT COUNT(*) FROM dbo.PlatformUserPermissions WHERE PermissionKey = N'hsn.manage' AND PlatformUserId = 1"));

                // a small seed as 110 writes it: CreatedBy NULL
                await Exec(cs, @"
INSERT INTO dbo.HsnSac (Code, Kind, Description, Uqc) VALUES ('8507', 'G', N'Electric accumulators', 'NOS'), ('6403', 'G', N'Footwear, uppers of leather', 'PRS');
INSERT INTO dbo.HsnSacRate (HsnSacId, FromDate, CondType, GstRate, Source) SELECT HsnSacId, '2025-09-22', 0, 18, N'9/2025-CT(R)' FROM dbo.HsnSac WHERE Code = '8507';");
                var id = Convert.ToInt32(await Scalar(cs, "SELECT HsnSacId FROM dbo.HsnSac WHERE Code = '8507'"));
                var lastBefore = Convert.ToInt64(await Scalar(cs, "SELECT ISNULL(MAX(HsnSacChangeId), 0) FROM dbo.HsnSacChange"));

                Assert.Equal(1, await Scalar(cs, "CREATE TABLE #s (Codes INT, Goods INT, Services INT, Verified INT, NotVerified INT, NoRate INT, Coming INT); INSERT INTO #s EXEC dbo.sp_Hsn_Stats @AsOn = '2026-12-22'; SELECT NoRate FROM #s"));

                // a rate change from 01-04-2027 closes the 18% the day before
                await Exec(cs, $"EXEC dbo.sp_Hsn_RateAdd @HsnSacId = {id}, @FromDate = '2027-04-01', @CondType = 0, @GstRate = 12, @Source = N'12/2027-CT(Rate)', @UserId = 2");
                Assert.Equal(new DateTime(2027, 3, 31), await Scalar(cs, $"SELECT ToDate FROM dbo.HsnSacRate WHERE HsnSacId = {id} AND GstRate = 18"));
                var dup = await Assert.ThrowsAsync<SqlException>(() => Exec(cs, $"EXEC dbo.sp_Hsn_RateAdd @HsnSacId = {id}, @FromDate = '2027-04-01', @CondType = 0, @GstRate = 5, @UserId = 2"));
                Assert.Equal(50013, dup.Number);
                Assert.Contains("\"previousRate\":18", (string)(await Scalar(cs, "SELECT TOP (1) Detail FROM dbo.HsnSacChange WHERE Action = 'RateAdded' ORDER BY HsnSacChangeId DESC"))!);

                // a back-dated rate between two is capped by the later one
                await Exec(cs, $"EXEC dbo.sp_Hsn_RateAdd @HsnSacId = {id}, @FromDate = '2026-01-01', @CondType = 0, @GstRate = 28, @Source = N'test', @UserId = 2");
                Assert.Equal(new DateTime(2027, 3, 31), await Scalar(cs, $"SELECT ToDate FROM dbo.HsnSacRate WHERE HsnSacId = {id} AND GstRate = 28"));
                Assert.Equal(new DateTime(2025, 12, 31), await Scalar(cs, $"SELECT ToDate FROM dbo.HsnSacRate WHERE HsnSacId = {id} AND GstRate = 18"));

                // verify marks only rates still valid
                Assert.Equal(2, await Scalar(cs, $"EXEC dbo.sp_Hsn_Verify @HsnSacId = {id}, @AsOn = '2026-12-22', @UserId = 1"));
                Assert.Equal(false, await Scalar(cs, $"SELECT IsVerified FROM dbo.HsnSacRate WHERE HsnSacId = {id} AND GstRate = 18"));

                // a new code; the same code again is refused; a stale edit is refused
                var newId = Convert.ToInt32(await Scalar(cs, "EXEC dbo.sp_Hsn_Save @HsnSacId = 0, @Code = '850760', @Kind = 'G', @Description = N'Lithium-ion', @UserId = 2"));
                Assert.Equal(50010, (await Assert.ThrowsAsync<SqlException>(() => Exec(cs, "EXEC dbo.sp_Hsn_Save @HsnSacId = 0, @Code = '850760', @Kind = 'G', @Description = N'x', @UserId = 2"))).Number);
                Assert.Equal(50012, (await Assert.ThrowsAsync<SqlException>(() => Exec(cs, $"EXEC dbo.sp_Hsn_Save @HsnSacId = {newId}, @Code = '850760', @Kind = 'G', @Description = N'x', @Version = 1, @UserId = 2"))).Number);
                await Assert.ThrowsAsync<SqlException>(() => Exec(cs, "INSERT INTO dbo.HsnSac (Code, Kind, Description) VALUES ('84151', 'G', N'bad code')"));

                // what a tenant on its own list is told: codes created and rates added after its copy, oldest first
                await using (var c = new SqlConnection(cs))
                {
                    await c.OpenAsync();
                    await using var cmd = new SqlCommand($"EXEC dbo.sp_Hsn_Changes @SinceId = {lastBefore}", c);
                    await using var r = await cmd.ExecuteReaderAsync();
                    var seen = new List<string>();
                    while (await r.ReadAsync()) seen.Add($"{r["Action"]} {r["Code"]}");
                    Assert.Equal(new[] { "RateAdded 8507", "RateAdded 8507", "Created 850760" }, seen);
                }

                // search by code start or by words
                Assert.Equal(2, await Scalar(cs, "CREATE TABLE #l (HsnSacId INT, Code VARCHAR(8), Kind CHAR(1), Description NVARCHAR(2000), Uqc VARCHAR(10), IsActive BIT, MinRate DECIMAL(5,3), MaxRate DECIMAL(5,3), RateCount INT, HasCess INT, AllVerified INT, SinceDate DATE, ComingFrom DATE, Total INT); INSERT INTO #l EXEC dbo.sp_Hsn_List @Search = N'8507', @AsOn = '2026-12-22'; SELECT COUNT(*) FROM #l"));
                Assert.Equal("6403", await Scalar(cs, "CREATE TABLE #l (HsnSacId INT, Code VARCHAR(8), Kind CHAR(1), Description NVARCHAR(2000), Uqc VARCHAR(10), IsActive BIT, MinRate DECIMAL(5,3), MaxRate DECIMAL(5,3), RateCount INT, HasCess INT, AllVerified INT, SinceDate DATE, ComingFrom DATE, Total INT); INSERT INTO #l EXEC dbo.sp_Hsn_List @Search = N'uppers leather', @AsOn = '2026-12-22'; SELECT TOP (1) Code FROM #l"));
            });
        }

        [Fact]
        public async Task On_a_real_database_a_tenant_copies_the_list_once_edits_it_and_decides_standard_changes_per_tenant()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            await WithDatabase("EZHP_", async cs =>
            {
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL,
                            LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), Email NVARCHAR(200) NULL, CompanyId INT NOT NULL, IsActive BIT NULL, UserType NVARCHAR(50) NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
GO
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive) VALUES (11, N'Anil Varghese', 7, 1);");
                await Exec(cs, Project("62_Finance_Foundation.sql"));
                await Exec(cs, Project("85_Finance_Hsn_Own_List.sql"));
                await Exec(cs, Project("85_Finance_Hsn_Own_List.sql"));   // twice: safe to re-run

                Assert.Equal("Standard", await Scalar(cs, "CREATE TABLE #m (Mode NVARCHAR(20), CopyChangeId BIGINT, OwnCount INT, OwnCodes INT); INSERT INTO #m EXEC fin.sp_Hsn_Mode @CompanyId = 7; SELECT Mode FROM #m"));

                const string codes = "[{\"code\":\"8507\",\"kind\":\"G\",\"description\":\"Electric accumulators\",\"uqc\":\"NOS\",\"isActive\":true},{\"code\":\"8415\",\"kind\":\"G\",\"description\":\"Air conditioners\",\"isActive\":true}]";
                const string rates = "[{\"code\":\"8507\",\"fromDate\":\"2025-09-22\",\"condType\":0,\"gstRate\":18,\"cessType\":0,\"isVerified\":false,\"stdRateId\":41},{\"code\":\"8415\",\"fromDate\":\"2025-09-22\",\"condType\":0,\"gstRate\":18,\"cessType\":0,\"isVerified\":true,\"stdRateId\":42}]";
                await Exec(cs, $"EXEC fin.sp_Hsn_Copy @CompanyId = 7, @Codes = N'{codes}', @Rates = N'{rates}', @LastChangeId = 120, @UserId = 11");
                Assert.Equal(2, await Scalar(cs, "SELECT COUNT(*) FROM fin.HsnSacRate WHERE CompanyId = 7"));
                Assert.Equal("120", await Scalar(cs, "SELECT SettingValue FROM fin.Setting WHERE CompanyId = 7 AND SettingKey = 'Gst.HsnCopyChangeId'"));
                // a second copy never doubles the list
                await Exec(cs, $"EXEC fin.sp_Hsn_Copy @CompanyId = 7, @Codes = N'{codes}', @Rates = N'{rates}', @LastChangeId = 130, @UserId = 11");
                Assert.Equal(2, await Scalar(cs, "SELECT COUNT(*) FROM fin.HsnSac WHERE CompanyId = 7"));
                Assert.Equal("120", await Scalar(cs, "SELECT SettingValue FROM fin.Setting WHERE CompanyId = 7 AND SettingKey = 'Gst.HsnCopyChangeId'"));

                // an own code (letters allowed) is marked own; a code taken from the standard list is not
                await Exec(cs, "EXEC fin.sp_Hsn_Save @CompanyId = 7, @HsnSacId = 0, @Code = 'ZELAMC', @Kind = 'S', @Description = N'AMC', @UserId = 11");
                await Exec(cs, "EXEC fin.sp_Hsn_Save @CompanyId = 7, @HsnSacId = 0, @Code = '850760', @Kind = 'G', @Description = N'Lithium-ion', @UserId = 11, @IsOwn = 0");
                Assert.Equal(1, await Scalar(cs, "SELECT COUNT(*) FROM fin.HsnSac WHERE CompanyId = 7 AND IsOwn = 1"));
                Assert.Equal(50010, (await Assert.ThrowsAsync<SqlException>(() => Exec(cs, "EXEC fin.sp_Hsn_Save @CompanyId = 7, @HsnSacId = 0, @Code = 'zelamc', @Kind = 'S', @Description = N'x', @UserId = 11"))).Number);

                // a rate change in the own list closes the old one; the standard rate id is kept
                var id = Convert.ToInt32(await Scalar(cs, "SELECT HsnSacId FROM fin.HsnSac WHERE CompanyId = 7 AND Code = '8507'"));
                await Exec(cs, $"EXEC fin.sp_Hsn_RateAdd @CompanyId = 7, @HsnSacId = {id}, @FromDate = '2027-04-01', @CondType = 0, @GstRate = 12, @StdRateId = 99, @UserId = 11");
                Assert.Equal(new DateTime(2027, 3, 31), await Scalar(cs, $"SELECT ToDate FROM fin.HsnSacRate WHERE HsnSacId = {id} AND GstRate = 18"));
                Assert.Equal(99, await Scalar(cs, $"SELECT StdRateId FROM fin.HsnSacRate WHERE HsnSacId = {id} AND GstRate = 12"));
                // another tenant cannot add to this code
                Assert.Equal(50011, (await Assert.ThrowsAsync<SqlException>(() => Exec(cs, $"EXEC fin.sp_Hsn_RateAdd @CompanyId = 8, @HsnSacId = {id}, @FromDate = '2027-05-01', @CondType = 0, @GstRate = 5, @UserId = 11"))).Number);

                // decisions are per tenant and can change
                await Exec(cs, "EXEC fin.sp_Hsn_Decide @CompanyId = 7, @StdChangeId = 125, @Decision = 2, @UserId = 11");
                await Exec(cs, "EXEC fin.sp_Hsn_Decide @CompanyId = 7, @StdChangeId = 125, @Decision = 1, @UserId = 11");
                Assert.Equal((byte)1, await Scalar(cs, "SELECT Decision FROM fin.HsnStdDecision WHERE CompanyId = 7 AND StdChangeId = 125"));
                Assert.Equal(0, await Scalar(cs, "SELECT COUNT(*) FROM fin.HsnStdDecision WHERE CompanyId = 8"));

                // the own list: own codes filter, a list of codes, another tenant sees nothing
                Assert.Equal("ZELAMC", await Scalar(cs, "CREATE TABLE #l (HsnSacId INT, Code VARCHAR(20), Kind CHAR(1), Description NVARCHAR(2000), Uqc VARCHAR(10), IsActive BIT, IsOwn BIT, MinRate DECIMAL(5,3), MaxRate DECIMAL(5,3), RateCount INT, HasCess INT, AllVerified INT, SinceDate DATE, ComingFrom DATE, Total INT); INSERT INTO #l EXEC fin.sp_Hsn_List @CompanyId = 7, @Status = 'own', @AsOn = '2026-12-22'; SELECT TOP (1) Code FROM #l"));
                Assert.Equal(2, await Scalar(cs, "CREATE TABLE #l (HsnSacId INT, Code VARCHAR(20), Kind CHAR(1), Description NVARCHAR(2000), Uqc VARCHAR(10), IsActive BIT, IsOwn BIT, MinRate DECIMAL(5,3), MaxRate DECIMAL(5,3), RateCount INT, HasCess INT, AllVerified INT, SinceDate DATE, ComingFrom DATE, Total INT); INSERT INTO #l EXEC fin.sp_Hsn_List @CompanyId = 7, @AsOn = '2026-12-22', @Codes = N'[\"8507\",\"8415\",\"9999\"]'; SELECT COUNT(*) FROM #l"));
                Assert.Equal(0, await Scalar(cs, "CREATE TABLE #l (HsnSacId INT, Code VARCHAR(20), Kind CHAR(1), Description NVARCHAR(2000), Uqc VARCHAR(10), IsActive BIT, IsOwn BIT, MinRate DECIMAL(5,3), MaxRate DECIMAL(5,3), RateCount INT, HasCess INT, AllVerified INT, SinceDate DATE, ComingFrom DATE, Total INT); INSERT INTO #l EXEC fin.sp_Hsn_List @CompanyId = 8, @AsOn = '2026-12-22'; SELECT COUNT(*) FROM #l"));
                Assert.Equal(4, await Scalar(cs, "CREATE TABLE #m (Mode NVARCHAR(20), CopyChangeId BIGINT, OwnCount INT, OwnCodes INT); INSERT INTO #m EXEC fin.sp_Hsn_Mode @CompanyId = 7; SELECT OwnCount FROM #m"));
            });
        }
    }
}
