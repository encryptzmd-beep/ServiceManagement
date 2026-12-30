using System.Text.RegularExpressions;
using EncryptzBL.Common;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>A customer the office added registers on the portal with the same mobile (ProjectDB 127).</summary>
    public class CustomerClaimAccountTests
    {
        private const string Script = "127_Customer_Claim_Account.sql";

        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Read(params string[] path) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(path).ToArray())).Replace("\r\n", "\n");
        private static string Sql() => Read("EncryptzAPI", "Database", "ProjectDB", Script);

        [Fact]
        public void The_script_adds_one_procedure_and_changes_no_data_itself()
        {
            var sql = Sql();
            Assert.All(sql, c => Assert.True(c < 128));
            Assert.DoesNotMatch(new Regex(@"\b(DROP|DELETE|TRUNCATE|INSERT|ALTER TABLE)\b"), sql);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.Single(Regex.Matches(sql, "CREATE OR ALTER PROCEDURE"));
            Assert.Equal(2, Regex.Matches(sql[sql.IndexOf("CREATE OR ALTER PROCEDURE")..], @"\bUPDATE dbo\.").Count);
            Assert.Contains(@"Database\ProjectDB\" + Script, Read("EncryptzAPI", "EncryptzAPI.csproj"));
        }

        [Theory]
        [InlineData("Ready")]
        [InlineData("HasAccount")]
        [InlineData("EmailTaken")]
        [InlineData("Office")]
        public void Before_the_sms_code_was_right_every_customer_gets_the_same_answer(string found)
        {
            Assert.Equal("NeedMobileCode", CustomerClaimRules.StateFor(found, smsOn: true, mobileProved: false));
            Assert.Equal("NoSms", CustomerClaimRules.StateFor(found, smsOn: false, mobileProved: false));
            Assert.Equal(found, CustomerClaimRules.StateFor(found, smsOn: true, mobileProved: true));
        }

        [Fact]
        public void The_email_is_masked_and_the_password_nobody_chose_is_not_the_mobile()
        {
            Assert.Equal("a\u2022\u2022\u2022@example.invalid", CustomerClaimRules.MaskEmail("anitha@example.invalid"));
            Assert.Equal("", CustomerClaimRules.MaskEmail(null));
            Assert.Equal("", CustomerClaimRules.MaskEmail("@example.invalid"));
            Assert.NotEqual(CustomerClaimRules.UnknownPassword(), CustomerClaimRules.UnknownPassword());
            Assert.True(CustomerClaimRules.UnknownPassword().Length > 40);
            var service = Read("EncryptzBL", "Infrastructure", "Customer", "Modules", "CustomerService.cs");
            Assert.DoesNotContain("PasswordHash = dto.MobileNumber", service);
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────
        private const string Tables = @"
CREATE TABLE dbo.Users (UserId INT, FullName NVARCHAR(150), Email NVARCHAR(200), MobileNumber NVARCHAR(15), PasswordHash NVARCHAR(500), IsActive BIT, UserType NVARCHAR(20), MainUserId INT, UpdatedAt DATETIME2);
CREATE TABLE dbo.Customers (CustomerId INT, UserId INT, MobileNumber NVARCHAR(20), Email NVARCHAR(150), IsActive BIT, UpdatedAt DATETIME2);
CREATE TABLE dbo.Complaints (ComplaintId INT, CustomerId INT);
INSERT INTO dbo.Users (UserId, Email, MobileNumber, PasswordHash, IsActive, UserType, MainUserId) VALUES
 (1, NULL, '9847000001', NULL,  1, 'Customer',   NULL),   -- added by the office, no e-mail
 (2, 'anitha@example.invalid', '9847000002', 'old', 1, 'Customer', NULL),
 (3, NULL, '9847000003', 'old', 1, 'SystemUser', 77),     -- staff
 (4, NULL, '9847000004', NULL,  0, 'Customer',   NULL),   -- switched off
 (5, NULL, '9847000005', NULL,  1, 'Customer',   NULL),   -- shared by two mobiles
 (6, NULL, '9847000006', NULL,  1, 'Customer',   NULL),   -- two records of one customer
 (7, NULL, '9847000099', NULL,  1, 'Customer',   NULL),
 (8, NULL, '9847000008', NULL,  1, 'Customer',   NULL);   -- the office changed the mobile since
INSERT INTO dbo.Customers (CustomerId, UserId, MobileNumber, IsActive) VALUES
 (11, 1, '+91 98470-00001', 1), (12, 2, '9847000002', 1), (13, 3, '9847000003', 1), (14, 4, '9847000004', 1),
 (15, 5, '9847000005', 1), (16, 5, '9847000055', 1), (17, 6, '9847000006', 1), (18, 7, '9847000006', 1), (19, 8, '9847000088', 1), (20, 8, '', 0);
INSERT INTO dbo.Complaints VALUES (1, 18), (2, 18), (3, 17);";

        private static async Task<string> Claim(string cs, string mobile, string email, string? hash = null)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new SqlCommand("EXEC dbo.sp_Customer_ClaimAccount @m, @e, @h, @a;", c);
            cmd.Parameters.AddWithValue("@m", mobile);
            cmd.Parameters.AddWithValue("@e", email);
            cmd.Parameters.AddWithValue("@h", (object?)hash ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@a", hash != null);
            await using var r = await cmd.ExecuteReaderAsync();
            await r.ReadAsync();
            return $"{r["State"]} {r["Email"]} {r["CustomerId"]}".Trim();
        }

        private static async Task<string> One(string cs, string sql)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new SqlCommand(sql, c);
            return (await cmd.ExecuteScalarAsync())?.ToString() ?? "";
        }

        [Fact]
        public async Task Only_a_login_without_an_email_is_filled_and_nobody_else_is_touched()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZCL_" + Guid.NewGuid().ToString("N")[..8];
            var master = $"Server={server};Database=master;Integrated Security=true;TrustServerCertificate=true";
            await StockCountTests.Exec(master, $"CREATE DATABASE [{db}] COLLATE SQL_Latin1_General_CP1_CI_AS");
            try
            {
                var cs = $"Server={server};Database={db};Integrated Security=true;TrustServerCertificate=true";
                await StockCountTests.Exec(cs, Tables);
                var master33 = Read("EncryptzAPI", "Database", "ProjectDB", "33_Customer_Master.sql");
                var key = master33[master33.IndexOf("CREATE OR ALTER FUNCTION dbo.fn_MobileKey")..];
                await StockCountTests.Exec(cs, key[..(key.IndexOf("\nGO\n") + 4)]);
                await StockCountTests.Exec(cs, Sql());
                await StockCountTests.Exec(cs, Sql());                       // safe to re-run

                const string everything = "SELECT (SELECT UserId, Email, PasswordHash FROM dbo.Users ORDER BY UserId FOR JSON AUTO) + (SELECT CustomerId, Email FROM dbo.Customers ORDER BY CustomerId FOR JSON AUTO)";
                var before = await One(cs, everything);
                Assert.Equal("None", await Claim(cs, "9847111111", "new@example.invalid", "h"));
                Assert.Equal("None", await Claim(cs, "70001", "new@example.invalid", "h"));             // not a whole mobile
                Assert.Equal("None", await Claim(cs, "9847000003", "new@example.invalid", "h"));        // staff
                Assert.Equal("None", await Claim(cs, "9847000008", "new@example.invalid", "h"));        // the login's older mobile: maybe another person's now
                Assert.Equal("HasAccount anitha@example.invalid 12", await Claim(cs, "9847000002", "new@example.invalid", "h"));
                Assert.Equal("Office  14", await Claim(cs, "9847000004", "new@example.invalid", "h"));
                Assert.Equal("Office  15", await Claim(cs, "9847000005", "new@example.invalid", "h"));
                Assert.Equal("EmailTaken  11", await Claim(cs, "9847000001", "ANITHA@example.invalid", "h"));
                Assert.Equal("Ready  11", await Claim(cs, "9847000001", "rahul@example.invalid"));      // only asked
                Assert.Equal("Ready  18", await Claim(cs, "9847000006", "devika@example.invalid"));     // the record with the most complaints
                Assert.Equal(before, await One(cs, everything));

                Assert.Equal("Ready  11", await Claim(cs, "9847000001", " rahul@example.invalid ", "hash1"));
                Assert.Equal("rahul@example.invalid hash1 rahul@example.invalid", await One(cs, "SELECT CONCAT(u.Email, ' ', u.PasswordHash, ' ', c.Email) FROM dbo.Users u JOIN dbo.Customers c ON c.UserId = u.UserId WHERE u.UserId = 1"));
                Assert.Equal("1", await One(cs, "SELECT COUNT(*) FROM dbo.Users WHERE PasswordHash = 'hash1'"));
                Assert.Equal("HasAccount rahul@example.invalid 11", await Claim(cs, "9847000001", "other@example.invalid", "hash2"));   // a second time: nothing
                Assert.Equal("0", await One(cs, "SELECT COUNT(*) FROM dbo.Users WHERE PasswordHash = 'hash2'"));
            }
            finally { await StockCountTests.Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
