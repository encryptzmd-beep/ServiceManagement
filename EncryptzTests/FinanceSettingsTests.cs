using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Finance › Finance Settings (page 1): rules, script 62, API boundary, and a real run on LocalDB.</summary>
    public class FinanceSettingsTests
    {
        private const string File62 = "62_Finance_Foundation.sql";

        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script() => Source("EncryptzAPI", "Database", "ProjectDB", File62);

        private static string ValidGstin(string first14) => first14 + FinanceRules.GstinCheckChar(first14);

        // ── GSTIN ──

        [Fact]
        public void Finance_pages_belong_to_the_Finance_application()
        {
            Assert.Equal("ACCOUNTS", EncryptzBL.Common.Tenant.MenuRightRules.ModuleOf("finance/settings/numbering"));
            Assert.Equal("ACCOUNTS", EncryptzBL.Common.Tenant.MenuRightRules.ModuleOf("/finance"));
            Assert.Equal("SERVICE", EncryptzBL.Common.Tenant.MenuRightRules.ModuleOf("financed/other"));
        }

        [Fact]
        public void The_series_list_also_gives_the_users_and_roles_to_choose_from()
        {
            var sql = File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "ProjectDB", "62_Finance_Foundation.sql"));
            var proc = sql[sql.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Series_List")..sql.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_Series_Save")];
            Assert.Contains("FROM dbo.Users u", proc);
            Assert.Contains("FROM dbo.Roles r", proc);
            Assert.Contains("u.CompanyId = @CompanyId", proc);
            Assert.Contains("r.CompanyId = @CompanyId", proc);
        }

        [Fact]
        public void A_gstin_with_the_right_check_digit_passes_and_a_wrong_one_is_named()
        {
            var good = ValidGstin("32AABCM1234F1Z");
            Assert.Null(FinanceRules.GstinProblem(good));
            Assert.Equal("32", FinanceRules.StateOfGstin(good));

            var wrong = good[..14] + (good[14] == 'A' ? 'B' : 'A');
            Assert.Equal("GSTIN check digit does not match.", FinanceRules.GstinProblem(wrong));
            Assert.Equal("A GSTIN has 15 characters.", FinanceRules.GstinProblem("32AABCM1234F1Z"));
            Assert.Equal("The first two digits are not a state code.", FinanceRules.GstinProblem(ValidGstin("99AABCM1234F1Z")));
            Assert.NotNull(FinanceRules.GstinProblem("32aabcm1234f1z5x"));
        }

        [Fact]
        public void A_known_gstin_check_character_is_computed_as_the_portal_does()
        {
            // 27AAPFU0939F1Z is the GST portal's own sample; its check character is V
            Assert.Equal('V', FinanceRules.GstinCheckChar("27AAPFU0939F1Z"));
        }

        // ── voucher numbers ──

        private static NumberFormat Inv() => new()
        {
            PrefixText = "INV", Separator = "/", IncludeBranch = true, BranchCode = "HO", FyFormat = 3, Digits = 4,
        };

        [Fact]
        public void A_number_is_built_from_its_parts_in_order()
        {
            var d = new DateTime(2027, 12, 5);
            Assert.Equal("INV/HO/2728/0001", FinanceRules.FormatNumber(Inv(), 1, d));

            var f = Inv(); f.FyFormat = 2; f.IncludeMonth = true; f.Separator = "-";
            Assert.Equal("INV-HO-2027-28-12-0001", FinanceRules.FormatNumber(f, 1, d));

            f = Inv(); f.PartOrder = "B,P,N,Y,M,S"; f.Separator = null; f.FyFormat = 3;
            Assert.Equal("HOINV00012728", FinanceRules.FormatNumber(f, 1, d));

            // January belongs to the year that started the April before
            Assert.Equal("INV/HO/2627/0042", FinanceRules.FormatNumber(Inv(), 42, new DateTime(2027, 1, 10)));
            // switched-off and empty parts leave no double separator
            var bare = new NumberFormat { PrefixText = "", Separator = "/", Digits = 3, SuffixText = "X" };
            Assert.Equal("007/X", FinanceRules.FormatNumber(bare, 7, d));
        }

        [Fact]
        public void A_series_that_can_give_more_than_16_characters_is_refused()
        {
            Assert.Null(FinanceRules.SeriesProblem(Inv()));                           // INV/HO/2728/9999 = 16
            Assert.Equal(16, FinanceRules.LongestNumberLength(Inv()));
            var longer = Inv(); longer.FyFormat = 1;                                  // INV/HO/27-28/9999 = 17
            Assert.Contains("at most 16", FinanceRules.SeriesProblem(longer));
            var badOrder = Inv(); badOrder.PartOrder = "P,P,Y,M,N,S";
            Assert.Equal("The order of the number parts is not valid.", FinanceRules.SeriesProblem(badOrder));
            var badChar = Inv(); badChar.PrefixText = "IN V";
            Assert.Contains("GST rule", FinanceRules.SeriesProblem(badChar));
            var badSep = Inv(); badSep.Separator = "_";
            Assert.NotNull(FinanceRules.SeriesProblem(badSep));
        }

        // ── settings ──

        [Theory]
        [InlineData("Stock.Negative", "Block", true)]
        [InlineData("Stock.Negative", "Maybe", false)]
        [InlineData("Stock.ReduceOn", "Despatch", true)]
        [InlineData("Party.CreditLimitMode", "Warn", true)]
        [InlineData("Party.DefaultCreditDays", "30", true)]
        [InlineData("Party.DefaultCreditDays", "-1", false)]
        [InlineData("Party.DefaultCreditDays", "400", false)]
        [InlineData("Books.StartDate", "2027-04-01", true)]
        [InlineData("Books.StartDate", "01-04-2027", false)]
        [InlineData("Print.UpiId", "malabar.traders@okhdfc", true)]
        [InlineData("Print.UpiId", "not a upi", false)]
        [InlineData("Print.UpiId", "", true)]
        [InlineData("Invoice.Rounding", "0.5", true)]
        [InlineData("No.Such.Key", "1", false)]
        public void Every_setting_takes_only_its_own_values(string key, string value, bool ok)
            => Assert.Equal(ok, FinanceRules.SettingProblem(key, value) == null);

        [Fact]
        public void The_audit_lists_only_fields_that_changed()
        {
            var json = FinanceRules.Changes(new (string, object?, object?)[] { ("Name", "A", "B"), ("Code", "X", "X"), ("Active", true, false) });
            Assert.Equal("[{\"field\":\"Name\",\"old\":\"A\",\"new\":\"B\"},{\"field\":\"Active\",\"old\":\"1\",\"new\":\"0\"}]", json);
            Assert.Equal("[]", FinanceRules.Changes(new (string, object?, object?)[] { ("Name", "A", "A") }));
        }

        // ── the script ──

        [Fact]
        public void The_script_only_adds_is_re_runnable_and_shipped()
        {
            var sql = Script();
            Assert.DoesNotMatch(@"(?im)^\s*(USE|DROP|TRUNCATE)\b", sql);
            Assert.DoesNotMatch(@"(?im)^\s*CREATE\s+PROCEDURE\b", sql);
            Assert.DoesNotMatch(@"(?i)ALTER\s+TABLE\s+\S+\s+(ALTER|DROP)\s+COLUMN", sql);
            // every table and column is created only when missing
            foreach (Match m in Regex.Matches(sql, @"(?m)^CREATE TABLE (fin\.\w+)"))
                Assert.Contains($"IF OBJECT_ID('{m.Groups[1].Value}') IS NULL\nCREATE TABLE {m.Groups[1].Value}", sql);
            foreach (Match m in Regex.Matches(sql, @"ALTER TABLE dbo\.Locations ADD (\w+)"))
                Assert.Contains($"IF COL_LENGTH('dbo.Locations', '{m.Groups[1].Value}') IS NULL", sql);
            Assert.Equal(62, DbScriptRules.NumberOf(TenantScript.ParseFollowUp(File62, sql).Key));
            Assert.Contains(@"Database\ProjectDB\" + File62, Source("EncryptzAPI", "EncryptzAPI.csproj"));
            // Finance stays off on every tenant
            Assert.Contains("('Finance.Enabled', N'0')", sql);
        }

        [Fact]
        public void The_finance_project_column_is_never_the_tenancy_project_id()
        {
            var sql = Script();
            var finTables = Regex.Matches(sql, @"CREATE TABLE fin\.\w+\s*\((?<body>.*?)\n\);", RegexOptions.Singleline);
            Assert.NotEmpty(finTables);
            foreach (Match t in finTables)
                Assert.DoesNotMatch(@"(?m)^\s*ProjectId\b", t.Groups["body"].Value);
            Assert.Contains("FinProjectId     INT IDENTITY(1,1)", sql);
        }

        // ── the API ──

        [Fact]
        public void Controller_is_the_accounts_module_authorized_and_takes_no_user_or_company()
        {
            var type = typeof(FinanceController);
            Assert.Equal("api/finance", type.GetCustomAttribute<RouteAttribute>()!.Template);
            Assert.Equal("ACCOUNTS", type.GetCustomAttribute<AppModuleAttribute>()!.ModuleKey);
            Assert.NotNull(type.GetCustomAttribute<AuthorizeAttribute>());
            foreach (var action in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
            {
                Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
                foreach (var parameter in action.GetParameters())
                    Assert.False(Regex.IsMatch(parameter.Name!, "user|company", RegexOptions.IgnoreCase), $"{action.Name} takes '{parameter.Name}'");
            }
        }

        [Fact]
        public void Every_change_is_for_the_owner_only()
        {
            var api = Source("EncryptzAPI", "Controllers", "FinanceController.cs");
            var changing = new[] { "SaveSettings", "SaveBranch", "SaveCostCentre", "SaveProject", "SaveSeries", "SaveUserSeriesDefault", "SaveApprovalRule" };
            foreach (var name in changing)
            {
                var start = api.IndexOf($"public async Task<IActionResult> {name}(", StringComparison.Ordinal);
                Assert.True(start > 0, name);
                var body = api[start..api.IndexOf("\n\n", start, StringComparison.Ordinal)];
                Assert.Contains("IsOwner()", body);
            }
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_the_defaults_rules_and_audit_hold()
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
                    await using var cmd = new SqlCommand(batch, c);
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
            async Task<(bool Ok, string Message, int Id)> Save(string sql)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand(sql, c);
                await using var r = await cmd.ExecuteReaderAsync();
                Assert.True(await r.ReadAsync());
                return (Convert.ToBoolean(r["Success"]), r["Message"].ToString()!, Convert.ToInt32(r["Id"]));
            }

            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL,
                            LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), CompanyId INT NOT NULL, IsActive BIT NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Kochi'), (7, 1, N'Calicut');
INSERT INTO dbo.Users VALUES (5, N'Anil Kumar', 7, 1), (6, N'Other tenant', 8, 1);
INSERT INTO dbo.Roles VALUES (2, N'Accountant', 7, 1);");

                // twice: nothing doubles
                await Exec(cs, Script());
                await Exec(cs, Script());
                Assert.Equal(17, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Setting WHERE CompanyId = 7")));
                Assert.Equal(2, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.CostCentre WHERE IsDefault = 1")));
                Assert.Equal(2, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Project WHERE IsDefault = 1")));
                Assert.Equal(40, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.VoucherSeries")));
                Assert.Equal(1, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM dbo.Locations WHERE IsHeadOffice = 1")));
                Assert.Equal("0", await Scalar("SELECT SettingValue FROM fin.Setting WHERE SettingKey = 'Finance.Enabled'"));

                // a new branch gets its defaults when the page opens
                await Exec(cs, "INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Coimbatore'); EXEC fin.sp_EnsureDefaults @CompanyId = 7;");
                Assert.Equal(3, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.CostCentre WHERE IsDefault = 1")));

                // the default cost centre and project cannot be switched off
                var cc = Convert.ToInt32(await Scalar("SELECT CostCentreId FROM fin.CostCentre WHERE LocationId = 1 AND IsDefault = 1"));
                Assert.False((await Save($"EXEC fin.sp_CostCentre_Save @CompanyId = 7, @CostCentreId = {cc}, @LocationId = 1, @Name = N'General', @IsActive = 0, @UserId = 5")).Ok);
                var service = await Save("EXEC fin.sp_CostCentre_Save @CompanyId = 7, @LocationId = 1, @Name = N'Service', @UserId = 5");
                Assert.True(service.Ok);
                Assert.Equal(1, Convert.ToInt32(await Scalar($"SELECT COUNT(*) FROM fin.Project WHERE CostCentreId = {service.Id} AND IsDefault = 1")));
                Assert.False((await Save("EXEC fin.sp_CostCentre_Save @CompanyId = 7, @LocationId = 1, @Name = N'Service', @UserId = 5")).Ok);
                var amc = await Save($"EXEC fin.sp_Project_Save @CompanyId = 7, @CostCentreId = {service.Id}, @Name = N'ABC Hospital AMC 2027', @StartDate = '2027-04-01', @EndDate = '2028-03-31', @UserId = 5");
                Assert.True(amc.Ok);
                Assert.Equal(1, Convert.ToInt32(await Scalar($"SELECT LocationId FROM fin.Project WHERE FinProjectId = {amc.Id}")));
                Assert.False((await Save($"EXEC fin.sp_Project_Save @CompanyId = 7, @CostCentreId = {service.Id}, @Name = N'Bad', @StartDate = '2027-04-01', @EndDate = '2027-03-01', @UserId = 5")).Ok);
                // deactivating a cost centre closes its projects
                Assert.True((await Save($"EXEC fin.sp_CostCentre_Save @CompanyId = 7, @CostCentreId = {service.Id}, @LocationId = 1, @Name = N'Service', @IsActive = 0, @UserId = 5")).Ok);
                Assert.Equal(0, Convert.ToInt32(await Scalar($"SELECT COUNT(*) FROM fin.Project WHERE CostCentreId = {service.Id} AND IsActive = 1")));

                // series: a second default takes over; the only default cannot be switched off
                var b2b = await Save("EXEC fin.sp_Series_Save @CompanyId = 7, @VoucherTypeId = 1, @LocationId = 1, @Name = N'B2B', @PrefixText = N'INV', @Separator = N'/', @IsDefault = 1, @UserId = 5");
                Assert.True(b2b.Ok);
                Assert.Equal(1, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.VoucherSeries WHERE VoucherTypeId = 1 AND LocationId = 1 AND IsDefault = 1")));
                Assert.Equal(b2b.Id, Convert.ToInt32(await Scalar("SELECT SeriesId FROM fin.VoucherSeries WHERE VoucherTypeId = 1 AND LocationId = 1 AND IsDefault = 1")));
                Assert.False((await Save($"EXEC fin.sp_Series_Save @CompanyId = 7, @SeriesId = {b2b.Id}, @VoucherTypeId = 1, @LocationId = 1, @Name = N'B2B', @IsDefault = 0, @UserId = 5")).Ok);
                Assert.False((await Save("EXEC fin.sp_Series_Save @CompanyId = 7, @VoucherTypeId = 1, @LocationId = 1, @Name = N'B2B', @UserId = 5")).Ok);
                Assert.True((await Save($"EXEC fin.sp_UserSeriesDefault_Save @CompanyId = 7, @UserId = 5, @VoucherTypeId = 1, @LocationId = 1, @SeriesId = {b2b.Id}")).Ok);
                Assert.False((await Save($"EXEC fin.sp_UserSeriesDefault_Save @CompanyId = 7, @UserId = 5, @VoucherTypeId = 2, @LocationId = 1, @SeriesId = {b2b.Id}")).Ok);

                // a setting change is audited old -> new; the same value writes nothing
                await Save("EXEC fin.sp_Setting_Save @CompanyId = 7, @SettingKey = 'Stock.Negative', @Value = N'Block', @UserId = 5");
                await Save("EXEC fin.sp_Setting_Save @CompanyId = 7, @SettingKey = 'Stock.Negative', @Value = N'Block', @UserId = 5");
                Assert.Equal(1, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.MasterAudit WHERE EntityName = 'Setting'")));
                Assert.Equal("[{\"field\":\"Stock.Negative\",\"old\":\"Warn\",\"new\":\"Block\"}]", await Scalar("SELECT Changes FROM fin.MasterAudit WHERE EntityName = 'Setting'"));

                // the books start date sets the year and drops earlier ones
                await Exec(cs, "EXEC fin.sp_BooksStart_Save @CompanyId = 7, @StartDate = '2030-06-15', @UserId = 5;");
                Assert.Equal("2030-31", await Scalar("SELECT Name FROM fin.FinancialYear WHERE IsBooksStartYear = 1"));
                Assert.Equal(1, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.FinancialYear")));
                Assert.Equal("2030-06-15", await Scalar("SELECT SettingValue FROM fin.Setting WHERE SettingKey = 'Books.StartDate'"));

                // branch: one head office; a duplicate code is refused
                Assert.True((await Save("EXEC fin.sp_Branch_SaveGst @CompanyId = 7, @LocationId = 2, @LocationCode = N'CLT', @GSTIN = NULL, @GstRegType = 3, @LegalName = NULL, @TradeName = NULL, @StateCode = '32', @InvoiceAddress = NULL, @InvoicePin = NULL, @IsHeadOffice = 1")).Ok);
                Assert.Equal(2, Convert.ToInt32(await Scalar("SELECT LocationId FROM dbo.Locations WHERE IsHeadOffice = 1")));
                Assert.Equal(1, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM dbo.Locations WHERE IsHeadOffice = 1")));
                Assert.False((await Save("EXEC fin.sp_Branch_SaveGst @CompanyId = 7, @LocationId = 1, @LocationCode = N'CLT', @GSTIN = NULL, @GstRegType = 3, @LegalName = NULL, @TradeName = NULL, @StateCode = NULL, @InvoiceAddress = NULL, @InvoicePin = NULL, @IsHeadOffice = 0")).Ok);
            }
            finally
            {
                await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];");
            }
        }
    }
}
