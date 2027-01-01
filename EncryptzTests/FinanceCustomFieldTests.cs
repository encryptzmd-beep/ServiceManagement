using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Custom fields (F1.14): a tenant's own fields on ledgers (ProjectDB 71).</summary>
    public class FinanceCustomFieldTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);

        private static CustomFieldDto Field(int id, string label, int kind, int? groupId = null, bool required = false, string? options = null, int sort = 0, bool active = true)
            => new() { CustomFieldId = id, Label = label, Kind = kind, GroupId = groupId, IsRequired = required, Options = options, SortOrder = sort == 0 ? id : sort, IsActive = active };

        // Sundry Debtors (26) › Hospitals (40); Bank Accounts (16)
        private static readonly List<AccountGroupDto> Groups = new()
        {
            new() { GroupId = 26, Name = "Sundry Debtors" }, new() { GroupId = 40, ParentGroupId = 26, Name = "Hospitals" },
            new() { GroupId = 41, ParentGroupId = 40, Name = "Government hospitals" }, new() { GroupId = 16, Name = "Bank Accounts" },
        };

        // ── rules ──

        [Fact]
        public void A_field_is_trimmed_and_a_list_keeps_its_options_once_each()
        {
            var f = new CustomFieldDto { Label = "  Route ", Kind = 4, Options = " Koratty town \r\n\nChalakudy\nkoratty TOWN\n Aluva ", GroupId = 0 };
            Assert.Null(CustomFieldRules.Prepare(f));
            Assert.Equal(("Route", "Koratty town\nChalakudy\nAluva", (int?)null, "Ledger"), (f.Label, f.Options, f.GroupId, f.Entity));

            var text = new CustomFieldDto { Label = "Drug licence no", Kind = 1, Options = "left over" };
            Assert.Null(CustomFieldRules.Prepare(text));
            Assert.Null(text.Options);

            Assert.Equal("Enter the label.", CustomFieldRules.Prepare(new CustomFieldDto { Label = " ", Kind = 1 }));
            Assert.Contains("at most 40", CustomFieldRules.Prepare(new CustomFieldDto { Label = new string('A', 41), Kind = 1 }));
            Assert.Equal("Choose the type.", CustomFieldRules.Prepare(new CustomFieldDto { Label = "X", Kind = 9 }));
            Assert.Equal("Type the options of the list, one per line.", CustomFieldRules.Prepare(new CustomFieldDto { Label = "X", Kind = 4, Options = " \n " }));
        }

        [Fact]
        public void A_field_for_a_group_shows_on_its_sub_groups_and_not_elsewhere()
        {
            var fields = new List<CustomFieldDto>
            {
                Field(1, "Drug licence no", 1, groupId: 26, sort: 2), Field(2, "Route", 4, options: "A", sort: 1),
                Field(3, "Old one", 1, active: false),
            };
            Assert.Equal(new[] { "Route", "Drug licence no" }, CustomFieldRules.FieldsFor(41, fields, Groups).Select(f => f.Label));
            Assert.Equal(new[] { "Route" }, CustomFieldRules.FieldsFor(16, fields, Groups).Select(f => f.Label));
            Assert.Equal(new[] { 26, 40, 41 }, CustomFieldRules.GroupAndBelow(26, Groups).OrderBy(x => x));
        }

        [Fact]
        public void Values_are_checked_and_kept_in_one_form()
        {
            string? Kept(CustomFieldDto f, string? v) { Assert.Null(CustomFieldRules.Normalize(f, v, out var k)); return k; }
            Assert.Equal("1250.5", Kept(Field(1, "Turnover", 2), " 1,250.50 "));
            Assert.Equal("2028-03-31", Kept(Field(1, "Licence expiry", 3), "2028-03-31T00:00:00"));
            Assert.Equal("Koratty town", Kept(Field(1, "Route", 4, options: "Koratty town\nAluva"), "koratty TOWN"));
            Assert.Equal("1", Kept(Field(1, "KYC verified", 5), "true"));
            Assert.Equal("0", Kept(Field(1, "KYC verified", 5, required: true), "0"));
            Assert.Null(Kept(Field(1, "Notes", 1), "   "));

            string? Problem(CustomFieldDto f, string? v) => CustomFieldRules.Normalize(f, v, out _);
            Assert.Equal("Turnover must be a number.", Problem(Field(1, "Turnover", 2), "12a"));
            Assert.Equal("Licence expiry must be a date.", Problem(Field(1, "Licence expiry", 3), "31-03-2028"));
            Assert.Equal("Choose Route from its list.", Problem(Field(1, "Route", 4, options: "Aluva"), "Angamaly"));
            Assert.Equal("KYC verified is Yes or No.", Problem(Field(1, "KYC verified", 5), "maybe"));
            Assert.Equal("Enter Drug licence no.", Problem(Field(1, "Drug licence no", 1, required: true), ""));
            Assert.Contains("at most 200", Problem(Field(1, "Notes", 1), new string('x', 201)));
        }

        [Fact]
        public void A_ledger_saves_only_its_groups_fields_and_the_history_shows_label_old_to_new()
        {
            var forDebtor = CustomFieldRules.FieldsFor(26, new List<CustomFieldDto>
            {
                Field(1, "Drug licence no", 1, groupId: 26, required: true), Field(2, "Licence expiry", 3, groupId: 26), Field(9, "Bank only", 1, groupId: 16),
            }, Groups);

            Assert.Equal("Enter Drug licence no.", CustomFieldRules.PrepareValues(new List<CustomValueDto>(), forDebtor, out _));
            Assert.Null(CustomFieldRules.PrepareValues(new List<CustomValueDto>
            {
                new() { CustomFieldId = 1, Value = "KL-TSR-20B-11872" }, new() { CustomFieldId = 2, Value = "2028-03-31" }, new() { CustomFieldId = 9, Value = "ignored" },
            }, forDebtor, out var kept));
            Assert.Equal(new[] { 1, 2 }, kept.Select(v => v.CustomFieldId));

            var history = FinanceRules.Changes(CustomFieldRules.ValueChanges(forDebtor,
                new List<CustomValueDto> { new() { CustomFieldId = 1, Value = "OLD-1" } }, kept));
            Assert.Contains("{\"field\":\"Drug licence no\",\"old\":\"OLD-1\",\"new\":\"KL-TSR-20B-11872\"}", history);
            Assert.Contains("{\"field\":\"Licence expiry\",\"old\":\"\",\"new\":\"31-03-2028\"}", history);
            Assert.Equal("[{\"a\":1},{\"b\":2}]", CustomFieldRules.Merge("[{\"a\":1}]", "[{\"b\":2}]"));
            Assert.Equal("[{\"b\":2}]", CustomFieldRules.Merge("[]", "[{\"b\":2}]"));
        }

        [Fact]
        public void A_fields_own_history_lists_what_changed()
        {
            var old = Field(1, "Drug licence no", 1, groupId: 26);
            var now = Field(1, "Drug licence no", 1, groupId: 26, required: true);
            var changes = CustomFieldRules.Changes(old, now, "Sundry Debtors", "Sundry Debtors");
            Assert.Equal("[{\"field\":\"Required\",\"old\":\"0\",\"new\":\"1\"}]", changes);
            Assert.Contains("\"For\",\"old\":\"\",\"new\":\"All ledgers\"", CustomFieldRules.Changes(null, Field(2, "Route", 4, options: "A"), null, null));
        }

        // ── API and scripts ──

        [Fact]
        public void Only_the_owner_changes_a_field_and_the_tenant_never_comes_from_the_request()
        {
            var type = typeof(FinanceCustomFieldsController);
            Assert.True(type.GetCustomAttribute<AppModuleAttribute>()!.Accepts("ACCOUNTS"));
            var src = Source("EncryptzAPI", "Controllers", "FinanceCustomFieldsController.cs");
            Assert.Equal(2, Regex.Matches(src, @"if \(!IsOwner\(\)\) return Refused\(\);").Count);   // save and move
            foreach (var m in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
                foreach (var p in m.GetParameters())
                    Assert.False(Regex.IsMatch(p.Name!, "user|company", RegexOptions.IgnoreCase), $"{m.Name} takes '{p.Name}'");
            Assert.Contains("CustomField", AuditTrailRules.Entities);
            Assert.Contains("CustomFieldRules.PrepareValues(dto.CustomValues", Source("EncryptzBL", "Infrastructure", "Finance", "FinanceLedgerService.cs"));
        }

        [Fact]
        public void Script_71_only_adds_and_keeps_labels_once()
        {
            var sql = Script("71_Finance_Custom_Fields.sql");
            Assert.DoesNotMatch(@"(?im)^\s*USE\s", sql);
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|INDEX)\b|\bTRUNCATE\b|\bDELETE\b", sql);
            Assert.Contains("IF OBJECT_ID('fin.CustomField') IS NULL\nCREATE TABLE fin.CustomField", sql);
            Assert.Contains("CONSTRAINT UX_fin_CustomField_Label UNIQUE (CompanyId, Entity, Label)", sql);
            Assert.Contains("CONSTRAINT PK_fin_CustomFieldValue PRIMARY KEY (CustomFieldId, RecordId)", sql);
            Assert.Contains("CREATE OR ALTER PROCEDURE fin.sp_Ledger_List", sql);
            Assert.Contains("CREATE OR ALTER PROCEDURE fin.sp_MasterAudit_Search", sql);
            Assert.Contains("WHEN 'CustomField'", sql);
            Assert.Contains("71_Finance_Custom_Fields.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
            // the copies keep everything the earlier scripts' procedures had
            Assert.Contains("OR l.GSTIN LIKE @Search + N'%' OR l.Mobile LIKE N'%' + @Search + N'%'", sql);
            Assert.Contains("COALESCE(a.RecordName, a.GoneName + N' (removed)'", sql);
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────

        [Fact]
        public async Task On_a_real_database_fields_and_values_keep_their_rules()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZFC_" + Guid.NewGuid().ToString("N")[..8];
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
            async Task<(bool Ok, string Message, int Id)> Answer(string sql)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand(sql, c);
                await using var r = await cmd.ExecuteReaderAsync();
                Assert.True(await r.ReadAsync());
                return (Convert.ToBoolean(r["Success"]), r["Message"].ToString()!, Convert.ToInt32(r["Id"]));
            }
            Task<(bool Ok, string Message, int Id)> Save(string args, int company = 7)
                => Answer($"EXEC fin.sp_CustomField_Save @CompanyId = {company}, @Entity = 'Ledger', @UserId = 1, " + args);
            async Task<long> Version(int id) => Convert.ToInt64(await Scalar($"SELECT CONVERT(BIGINT, RowVer) FROM fin.CustomField WHERE CustomFieldId = {id}"));
            async Task<List<string>> Find(string text, int company = 7)
            {
                await using var c = new SqlConnection(cs);
                await c.OpenAsync();
                await using var cmd = new SqlCommand($"EXEC fin.sp_Ledger_List @CompanyId = {company}, @Search = N'{text}'", c);
                await using var r = await cmd.ExecuteReaderAsync();
                var names = new List<string>();
                while (await r.ReadAsync()) names.Add(r["Name"].ToString()!);
                return names;
            }

            await Exec(master, $"CREATE DATABASE [{db}]");
            try
            {
                await Exec(cs, @"
CREATE TABLE dbo.Locations (LocationId INT IDENTITY PRIMARY KEY, CompanyId INT NOT NULL, ProjectId INT NOT NULL, LocationName NVARCHAR(200) NOT NULL,
                            LocationCode NVARCHAR(50) NULL, IsActive BIT NOT NULL DEFAULT 1);
CREATE TABLE dbo.Users (UserId INT PRIMARY KEY, FullName NVARCHAR(200), Email NVARCHAR(200) NULL, CompanyId INT NOT NULL, IsActive BIT NULL, UserType NVARCHAR(50) NULL);
CREATE TABLE dbo.Roles (RoleId INT PRIMARY KEY, RoleName NVARCHAR(50) NOT NULL, CompanyId INT NOT NULL, IsActive BIT NULL);
GO
INSERT INTO dbo.Locations (CompanyId, ProjectId, LocationName) VALUES (7, 1, N'Koratty'), (8, 1, N'Other tenant');
INSERT INTO dbo.Users (UserId, FullName, CompanyId, IsActive) VALUES (1, N'Leo Joseph', 7, 1);");
                foreach (var s in new[] { "62_Finance_Foundation.sql", "63_Finance_Ledgers.sql", "67_Finance_Units.sql", "68_Finance_Godowns.sql", "69_Finance_Salesman.sql", "70_Finance_Audit_Trail.sql" })
                    await Exec(cs, Script(s));
                await Exec(cs, Script("71_Finance_Custom_Fields.sql"));
                await Exec(cs, Script("71_Finance_Custom_Fields.sql"));   // twice: safe to re-run
                await Exec(cs, "EXEC fin.sp_EnsureLedgerDefaults @CompanyId = 7, @UserId = 1; EXEC fin.sp_EnsureLedgerDefaults @CompanyId = 8, @UserId = 1;");
                var debtors = Convert.ToInt32(await Scalar("SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = 7 AND Name = N'Sundry Debtors'"));
                await Exec(cs, $@"INSERT INTO fin.Ledger (CompanyId, GroupId, Name) VALUES (7, {debtors}, N'Joseph Medicals'), (7, {debtors}, N'Anand Hardware Stores');");
                var joseph = Convert.ToInt32(await Scalar("SELECT LedgerId FROM fin.Ledger WHERE Name = N'Joseph Medicals'"));
                var theirs = Convert.ToInt32(await Scalar("SELECT TOP (1) LedgerId FROM fin.Ledger WHERE CompanyId = 8"));

                var licence = await Save($"@Label = N'Drug licence no', @Kind = 1, @GroupId = {debtors}, @IsRequired = 1");
                Assert.True(licence.Ok, licence.Message);
                var route = await Save("@Label = N'Route', @Kind = 4, @Options = N'Koratty town\nAluva'");
                Assert.True(route.Ok, route.Message);
                Assert.Equal("\"Route\" is already a custom field.", (await Save("@Label = N'Route', @Kind = 1")).Message);
                Assert.Equal("Type the options of the list, one per line.", (await Save("@Label = N'Empty list', @Kind = 4")).Message);
                Assert.True((await Save("@Label = N'Route', @Kind = 1", company: 8)).Ok);   // another tenant has its own labels

                // values: saved, cleared, never on another tenant's ledger or with another tenant's field
                var ok = await Answer($"EXEC fin.sp_CustomFieldValue_Save @CompanyId = 7, @Entity = 'Ledger', @RecordId = {joseph}, @UserId = 1, @Values = N'[{{\"customFieldId\":{licence.Id},\"value\":\"KL-TSR-20B-11872\"}},{{\"customFieldId\":{route.Id},\"value\":\"Aluva\"}}]'");
                Assert.True(ok.Ok, ok.Message);
                Assert.Equal(new[] { "Joseph Medicals" }, await Find("20B-118"));   // Find searches the custom values
                Assert.Equal(new[] { "Joseph Medicals" }, await Find("Joseph"));
                Assert.False((await Answer($"EXEC fin.sp_CustomFieldValue_Save @CompanyId = 7, @Entity = 'Ledger', @RecordId = {theirs}, @UserId = 1, @Values = N'[]'")).Ok);
                var otherField = Convert.ToInt32(await Scalar("SELECT CustomFieldId FROM fin.CustomField WHERE CompanyId = 8"));
                Assert.False((await Answer($"EXEC fin.sp_CustomFieldValue_Save @CompanyId = 7, @Entity = 'Ledger', @RecordId = {joseph}, @UserId = 1, @Values = N'[{{\"customFieldId\":{otherField},\"value\":\"x\"}}]'")).Ok);

                // locks: the type of a used field; a used option
                var typeChange = await Save($"@CustomFieldId = {licence.Id}, @Version = {await Version(licence.Id)}, @Label = N'Drug licence no', @Kind = 2, @GroupId = {debtors}");
                Assert.Equal("The type cannot change: 1 ledger has a value.", typeChange.Message);
                var dropAluva = await Save($"@CustomFieldId = {route.Id}, @Version = {await Version(route.Id)}, @Label = N'Route', @Kind = 4, @Options = N'Koratty town\nChalakudy'");
                Assert.Equal("\"Aluva\" is used by 1 ledger and cannot be removed.", dropAluva.Message);
                Assert.True((await Save($"@CustomFieldId = {route.Id}, @Version = {await Version(route.Id)}, @Label = N'Route', @Kind = 4, @Options = N'Koratty town\nAluva\nChalakudy'")).Ok);
                var stale = await Save($"@CustomFieldId = {route.Id}, @Version = 1, @Label = N'Route', @Kind = 4, @Options = N'Aluva'");
                Assert.Contains("changed by someone else", stale.Message);

                // clearing a value frees the type
                Assert.True((await Answer($"EXEC fin.sp_CustomFieldValue_Save @CompanyId = 7, @Entity = 'Ledger', @RecordId = {joseph}, @UserId = 1, @Values = N'[{{\"customFieldId\":{licence.Id},\"value\":\"\"}}]'")).Ok);
                Assert.True(await Scalar($"SELECT Value FROM fin.CustomFieldValue WHERE CustomFieldId = {licence.Id} AND RecordId = {joseph}") is DBNull);

                // the order: Route moves above the licence
                Assert.True((await Answer($"EXEC fin.sp_CustomField_Move @CompanyId = 7, @CustomFieldId = {route.Id}, @Direction = -1, @UserId = 1")).Ok);
                Assert.Equal(route.Id, Convert.ToInt32(await Scalar("SELECT TOP (1) CustomFieldId FROM fin.CustomField WHERE CompanyId = 7 ORDER BY SortOrder")));

                // at most 20 active
                for (var i = 3; i <= 20; i++) Assert.True((await Save($"@Label = N'Field {i}', @Kind = 1")).Ok);
                Assert.Equal("Up to 20 custom fields can be active. Deactivate one first.", (await Save("@Label = N'Field 21', @Kind = 1")).Message);

                // the Audit Trail names a custom field
                await Exec(cs, $"EXEC fin.sp_MasterAudit_Write @CompanyId = 7, @EntityName = 'CustomField', @EntityId = {route.Id}, @Action = 'C', @Changes = N'[]', @UserId = 1");
                Assert.Equal("Route", await Scalar("DECLARE @t TABLE (AuditId BIGINT, EntityName VARCHAR(40), EntityId INT, Action CHAR(1), Changes NVARCHAR(MAX), UserId INT, UserName NVARCHAR(200), At DATETIME2, Ip VARCHAR(45), RecordName NVARCHAR(200));"
                    + " INSERT INTO @t EXEC fin.sp_MasterAudit_Search @CompanyId = 7, @From = '2000-01-01', @To = '2100-01-01', @EntityName = 'CustomField'; SELECT TOP (1) RecordName FROM @t;"));
            }
            finally
            {
                await Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];");
            }
        }
    }
}
