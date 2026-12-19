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
    /// <summary>Units (F1.9): units of measure with their GST UQC and conversion (ProjectDB 67, MainDB 91).</summary>
    public class FinanceUnitTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);

        private static UnitDto Unit(string symbol = "bag50 ", decimal factor = 50m) => new()
        {
            Symbol = symbol, Name = " Bag of 50 kg ", UqcCode = "kgs", UqcFactor = factor, Decimals = 0,
        };

        // ── rules ──

        [Fact]
        public void A_unit_is_trimmed_upper_cased_and_needs_symbol_name_uqc_and_a_conversion_above_zero()
        {
            var u = Unit();
            Assert.Null(UnitRules.Prepare(u));
            Assert.Equal(("BAG50", "Bag of 50 kg", "KGS"), (u.Symbol, u.Name, u.UqcCode));

            Assert.Equal("Enter the symbol.", UnitRules.Prepare(Unit("  ")));
            Assert.Contains("at most 15", UnitRules.Prepare(Unit(new string('A', 16))));
            Assert.Contains("no spaces", UnitRules.Prepare(Unit("SQ FT")));
            Assert.Null(UnitRules.Prepare(Unit("SQ.FT")));
            Assert.Null(UnitRules.Prepare(Unit("KG/M")));
            Assert.Contains("more than 0", UnitRules.Prepare(Unit(factor: 0)));
            Assert.Contains("more than 0", UnitRules.Prepare(Unit(factor: -1)));
            Assert.Contains("6 decimals", UnitRules.Prepare(Unit(factor: 0.0000001m)));
            Assert.Null(UnitRules.Prepare(Unit(factor: 0.001m)));
            var bad = Unit(); bad.Decimals = 5;
            Assert.Equal("Decimal places are 0 to 4.", UnitRules.Prepare(bad));
            var noUqc = Unit(); noUqc.UqcCode = "";
            Assert.Equal("Choose the GST UQC.", UnitRules.Prepare(noUqc));
            var noName = Unit(); noName.Name = " ";
            Assert.Equal("Enter the formal name.", UnitRules.Prepare(noName));
        }

        [Fact]
        public void A_standard_unit_keeps_symbol_uqc_and_conversion_but_its_name_and_decimals_may_change()
        {
            var old = new UnitDto { UnitId = 3, Symbol = "KG", Name = "Kilogram", UqcCode = "KGS", UqcFactor = 1, Decimals = 3, IsSystem = true };
            var renamed = new UnitDto { UnitId = 3, Symbol = "KG", Name = "Kilogramme", UqcCode = "KGS", UqcFactor = 1, Decimals = 2, IsActive = false };
            Assert.Null(UnitRules.SystemProblem(old, renamed));
            foreach (var change in new Action<UnitDto>[] { d => d.Symbol = "KGM", d => d.UqcCode = "GMS", d => d.UqcFactor = 1000 })
            {
                var d = new UnitDto { Symbol = "KG", Name = "Kilogram", UqcCode = "KGS", UqcFactor = 1, Decimals = 3 };
                change(d);
                Assert.NotNull(UnitRules.SystemProblem(old, d));
            }
            var own = new UnitDto { Symbol = "BAG50", UqcCode = "KGS", UqcFactor = 50 };
            Assert.Null(UnitRules.SystemProblem(own, new UnitDto { Symbol = "BAG25", UqcCode = "KGS", UqcFactor = 25 }));
        }

        [Fact]
        public void Gst_returns_get_the_quantity_in_the_uqc_and_the_audit_lists_only_what_changed()
        {
            Assert.Equal(500m, UnitRules.ToUqc(10, 50));
            Assert.Equal(0.25m, UnitRules.ToUqc(250, 0.001m));
            Assert.Equal("50", UnitRules.Factor(50.000000m));
            Assert.Equal("0.001", UnitRules.Factor(0.001m));

            var old = new UnitDto { Symbol = "BAG50", Name = "Bag", UqcCode = "KGS", UqcFactor = 50.000000m, Decimals = 0, IsActive = true };
            var dto = new UnitDto { Symbol = "BAG50", Name = "Bag of 50 kg", UqcCode = "KGS", UqcFactor = 50m, Decimals = 0, IsActive = true };
            Assert.Equal("[{\"field\":\"Name\",\"old\":\"Bag\",\"new\":\"Bag of 50 kg\"}]", UnitRules.Changes(old, dto));
            Assert.Contains("\"field\":\"Conversion\",\"old\":\"\",\"new\":\"50\"", UnitRules.Changes(null, dto));
        }

        // ── API and scripts ──

        [Fact]
        public void A_save_needs_rights_on_finance_units_and_never_takes_the_tenant_or_the_person_from_the_body()
        {
            var type = typeof(FinanceUnitsController);
            Assert.True(type.GetCustomAttribute<AppModuleAttribute>()!.Accepts("ACCOUNTS"));
            Assert.False(type.GetCustomAttribute<AppModuleAttribute>()!.Accepts("SALES"));
            var save = type.GetMethod(nameof(FinanceUnitsController.SaveUnit))!.GetCustomAttribute<MenuRightAttribute>()!;
            Assert.Equal(("/finance/masters/units", MenuRightKind.Save), (save.MenuPath, save.Right));
            Assert.Equal("ACCOUNTS", MenuRightRules.ModuleOf(save.MenuPath));
            foreach (var m in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
                foreach (var p in m.GetParameters())
                    Assert.False(Regex.IsMatch(p.Name!, "user|company", RegexOptions.IgnoreCase), $"{m.Name} takes '{p.Name}'");
            Assert.Contains("\"Unit\"", Source("EncryptzBL", "Infrastructure", "Finance", "FinanceService.cs"));   // its History can be read
            Assert.Contains("Units = FinanceMenuRightsDto.Of(rights, \"/finance/masters/units\")", Source("EncryptzAPI", "Controllers", "FinanceController.cs"));
        }

        [Fact]
        public void Script_67_only_adds_lists_the_45_uqc_codes_and_seeds_18_units()
        {
            var sql = Script("67_Finance_Units.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN)\b|\bTRUNCATE\b|\bDELETE\b", sql);
            Assert.Contains("IF OBJECT_ID('fin.Uqc') IS NULL\nCREATE TABLE fin.Uqc", sql);
            Assert.Contains("IF OBJECT_ID('fin.Unit') IS NULL\nCREATE TABLE fin.Unit", sql);
            Assert.Contains("CONSTRAINT UX_fin_Unit_Symbol UNIQUE (CompanyId, Symbol)", sql);
            Assert.Contains("CHECK (UqcFactor > 0)", sql);
            Assert.Contains("CHECK (Decimals BETWEEN 0 AND 4)", sql);
            var merge = sql[sql.IndexOf("MERGE fin.Uqc", StringComparison.Ordinal)..sql.IndexOf("ON t.Code = s.Code", StringComparison.Ordinal)];
            Assert.Equal(45, Regex.Matches(merge, @"\('[A-Z]{3}',").Count);
            var seed = sql[sql.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_EnsureUnitDefaults", StringComparison.Ordinal)..];
            seed = seed[..seed.IndexOf("\nGO", StringComparison.Ordinal)];
            Assert.Equal(18, Regex.Matches(seed, @"\(N'[A-Z]+',").Count);
            Assert.Contains("WHERE NOT EXISTS (SELECT 1 FROM fin.Unit x WHERE x.CompanyId = @CompanyId AND x.Symbol = u.Symbol)", seed);
            Assert.Contains("67_Finance_Units.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }

        [Fact]
        public void MainDB_91_adds_the_units_menu_and_gives_it_to_the_tenant_administrators()
        {
            var sql = Source("EncryptzAPI", "Database", "MainDB", "91_Finance_Units_Menu.sql");
            Assert.Contains("(N'/finance/masters/units', N'Finance Units',", sql);
            Assert.Contains("WHERE r.RoleName IN ('Admin', 'CompanyAdmin')", sql);
            Assert.Contains("WHERE NOT EXISTS (SELECT 1 FROM dbo.MenuItems m WHERE m.MenuPath = i.ItemPath)", sql);
            Assert.DoesNotMatch(@"(?i)\bDELETE\b|\bDROP\b", sql);
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_units_are_seeded_once_and_saved_with_their_rules()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZFU_" + Guid.NewGuid().ToString("N")[..8];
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
            async Task<(bool Ok, string Message, int Id)> Save(string args)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand("EXEC fin.sp_Unit_Save @CompanyId = 7, @UserId = 1, " + args, c);
                await using var r = await cmd.ExecuteReaderAsync();
                Assert.True(await r.ReadAsync());
                return (Convert.ToBoolean(r["Success"]), r["Message"].ToString()!, Convert.ToInt32(r["Id"]));
            }
            async Task<long> Version(int id) => Convert.ToInt64(await Scalar($"SELECT CONVERT(BIGINT, RowVer) FROM fin.Unit WHERE UnitId = {id}"));

            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL,
                            LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), CompanyId INT NOT NULL, IsActive BIT NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Koratty'), (8, 1, N'Other tenant');");
                await Exec(cs, Script("62_Finance_Foundation.sql"));
                await Exec(cs, Script("67_Finance_Units.sql"));

                Assert.Equal(45, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Uqc")));
                Assert.Equal(18, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Unit WHERE CompanyId = 7 AND IsSystem = 1")));
                Assert.Equal(18, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Unit WHERE CompanyId = 8")));

                // the tenant renames and deactivates a seeded unit; running the script again keeps that
                var pair = Convert.ToInt32(await Scalar("SELECT UnitId FROM fin.Unit WHERE CompanyId = 7 AND Symbol = N'PAIR'"));
                var a = await Save($"@UnitId = {pair}, @Version = {await Version(pair)}, @Symbol = N'PAIR', @Name = N'Pairs', @UqcCode = 'PRS', @UqcFactor = 1, @Decimals = 0, @IsActive = 0");
                Assert.True(a.Ok, a.Message);
                await Exec(cs, Script("67_Finance_Units.sql"));
                Assert.Equal(18, Convert.ToInt32(await Scalar("SELECT COUNT(*) FROM fin.Unit WHERE CompanyId = 7")));
                Assert.Equal("Pairs", await Scalar($"SELECT Name FROM fin.Unit WHERE UnitId = {pair}"));
                Assert.False(Convert.ToBoolean(await Scalar($"SELECT IsActive FROM fin.Unit WHERE UnitId = {pair}")));

                // an own unit; its symbol is unique per tenant (another tenant may have it)
                var bag = await Save("@Symbol = N' bag50 ', @Name = N'Bag of 50 kg', @UqcCode = 'KGS', @UqcFactor = 50, @Decimals = 0");
                Assert.True(bag.Ok, bag.Message);
                Assert.Equal("BAG50", await Scalar($"SELECT Symbol FROM fin.Unit WHERE UnitId = {bag.Id}"));
                Assert.Equal(50m, await Scalar($"SELECT UqcFactor FROM fin.Unit WHERE UnitId = {bag.Id}"));
                var again = await Save("@Symbol = N'BAG50', @Name = N'Again', @UqcCode = 'KGS', @UqcFactor = 25, @Decimals = 0");
                Assert.False(again.Ok);
                Assert.Equal("\"BAG50\" is already a unit.", again.Message);
                Assert.False((await Save("@Symbol = N'XX', @Name = N'Bad UQC', @UqcCode = 'ZZZ', @UqcFactor = 1, @Decimals = 0")).Ok);

                // a standard unit keeps its UQC and conversion; a save on an older copy is refused
                var kg = Convert.ToInt32(await Scalar("SELECT UnitId FROM fin.Unit WHERE CompanyId = 7 AND Symbol = N'KG'"));
                var v = await Version(kg);
                Assert.False((await Save($"@UnitId = {kg}, @Version = {v}, @Symbol = N'KG', @Name = N'Kilogram', @UqcCode = 'GMS', @UqcFactor = 1000, @Decimals = 3")).Ok);
                Assert.True((await Save($"@UnitId = {kg}, @Version = {v}, @Symbol = N'KG', @Name = N'Kilogramme', @UqcCode = 'KGS', @UqcFactor = 1, @Decimals = 2")).Ok);
                var stale = await Save($"@UnitId = {kg}, @Version = {v}, @Symbol = N'KG', @Name = N'Kilo', @UqcCode = 'KGS', @UqcFactor = 1, @Decimals = 2");
                Assert.False(stale.Ok);
                Assert.Contains("changed by someone else", stale.Message);

                // another tenant's unit is never changed
                var other = Convert.ToInt32(await Scalar("SELECT UnitId FROM fin.Unit WHERE CompanyId = 8 AND Symbol = N'NOS'"));
                var cross = await Save($"@UnitId = {other}, @Version = {await Version(other)}, @Symbol = N'NOS', @Name = N'Taken', @UqcCode = 'NOS', @UqcFactor = 1, @Decimals = 0");
                Assert.False(cross.Ok);
                Assert.Equal("Numbers", await Scalar($"SELECT Name FROM fin.Unit WHERE UnitId = {other}"));

                // the CHECKs hold even without the procedure
                await Assert.ThrowsAsync<SqlException>(() => Exec(cs, "INSERT INTO fin.Unit (CompanyId, Symbol, Name, UqcCode, UqcFactor) VALUES (7, N'Z', N'Z', 'NOS', 0)"));
            }
            finally
            {
                await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];");
            }
        }
    }
}
