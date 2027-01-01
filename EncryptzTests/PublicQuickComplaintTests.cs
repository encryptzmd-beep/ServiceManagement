using System.Text.RegularExpressions;
using EncryptzBL.Common.Service;
using EncryptzBL.DTO_s.EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;
using Xunit;

namespace EncryptzTests
{
    /// <summary>The Quick Complaint page: a new customer proves the mobile with a code; a known one is found however the mobile was typed (ProjectDB 128).</summary>
    public class PublicQuickComplaintTests
    {
        private const string Script = "128_Customer_Check_By_Mobile.sql";

        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Read(params string[] path) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(path).ToArray())).Replace("\r\n", "\n");
        private static string Sql() => Read("EncryptzAPI", "Database", "ProjectDB", Script);

        private static PublicQuickComplaintRequest_Dto Dto(string mobile = "9847012345", string? name = "Rahul Nair", string? email = null, string? subject = "Mixer grinder not starting", string? code = "482915")
            => new() { MobileNumber = mobile, FullName = name!, Email = email!, Subject = subject!, Code = code };

        [Fact]
        public void A_new_customer_needs_a_name_a_subject_and_the_sms_code_but_no_email()
        {
            Assert.Null(QuickComplaintRules.Problem(Dto(), smsOn: true));
            Assert.Equal(QuickComplaintRules.NeedSmsCode, QuickComplaintRules.Problem(Dto(code: " "), smsOn: true));
            Assert.Equal(QuickComplaintRules.NeedSmsCode, QuickComplaintRules.Problem(Dto(code: null), smsOn: true));
            Assert.Equal(QuickComplaintRules.NoName, QuickComplaintRules.Problem(Dto(name: " "), smsOn: true));
            Assert.Equal(StaffComplaintRules.NoSubject, QuickComplaintRules.Problem(Dto(subject: null), smsOn: true));
            Assert.Equal(StaffComplaintRules.BadMobile, QuickComplaintRules.Problem(Dto(mobile: "98470"), smsOn: true));
            Assert.Equal(StaffComplaintRules.BadEmail, QuickComplaintRules.Problem(Dto(email: "rahul@"), smsOn: true));
        }

        [Fact]
        public void With_sms_codes_off_the_code_goes_to_the_email()
        {
            Assert.Equal(QuickComplaintRules.NeedEmail, QuickComplaintRules.Problem(Dto(), smsOn: false));
            Assert.Equal(QuickComplaintRules.NeedEmail, QuickComplaintRules.Problem(Dto(email: "rahul@"), smsOn: false));
            Assert.Equal(QuickComplaintRules.NeedEmailCode, QuickComplaintRules.Problem(Dto(email: "rahul@example.invalid", code: null), smsOn: false));
            Assert.Null(QuickComplaintRules.Problem(Dto(email: "rahul@example.invalid"), smsOn: false));
        }

        [Fact]
        public void The_public_page_never_skips_the_code_and_never_touches_an_account()
        {
            var service = Read("EncryptzBL", "Infrastructure", "Customer", "Modules", "CustomerService.cs");
            var create = service[service.IndexOf("CreatePublicQuickComplaint(")..];
            create = create[..create.IndexOf("sp_QuickComplaint_Create")];
            Assert.Matches(new Regex(@"if \(!enteredByStaff\)\s*\{\s*var refused = await ProveNewCustomer\(dto\);\s*if \(refused != null\) return"), create);
            Assert.True(create.IndexOf("ProveNewCustomer(") < create.IndexOf("RegisterCustomerOfTicket("));
            Assert.DoesNotContain("Register_Customer(", create);      // that one may save a password on the customer
            var controller = Read("EncryptzAPI", "Controllers", "CustomerController.cs");
            Assert.Contains("_svc.CreatePublicQuickComplaint(dto);", controller);
        }

        [Fact]
        public void The_script_replaces_one_procedure_and_changes_no_data()
        {
            var sql = Sql();
            Assert.All(sql, c => Assert.True(c < 128));
            Assert.DoesNotMatch(new Regex(@"\b(DROP|DELETE|TRUNCATE|ALTER TABLE|UPDATE)\b"), sql);
            Assert.DoesNotMatch(new Regex(@"INSERT INTO (?!@Found)"), sql);
            Assert.Single(Regex.Matches(sql, "CREATE OR ALTER PROCEDURE"));
            Assert.Contains(@"Database\ProjectDB\" + Script, Read("EncryptzAPI", "EncryptzAPI.csproj"));
        }

        // ── on a real server (LocalDB; only when EZ_LOCALDB_TESTS=1) ─────
        private const string Tables = @"
CREATE TABLE dbo.Users (UserId INT, FullName NVARCHAR(150), Email NVARCHAR(200), MobileNumber NVARCHAR(15), IsActive BIT);
CREATE TABLE dbo.Customers (CustomerId INT, UserId INT, CustomerName NVARCHAR(150), MobileNumber NVARCHAR(20), City NVARCHAR(100), Address NVARCHAR(500), IsActive BIT);
CREATE TABLE dbo.Complaints (ComplaintId INT, CustomerId INT);
INSERT INTO dbo.Users (UserId, Email, MobileNumber, IsActive) VALUES
 (1, NULL, NULL, 1), (2, NULL, '9847000002', 1), (3, NULL, NULL, 1), (4, 'anitha@example.invalid', NULL, 1), (5, NULL, '9847000005', 1), (6, NULL, NULL, 1), (7, NULL, '+919847000077', 1);
INSERT INTO dbo.Customers (CustomerId, UserId, MobileNumber, IsActive) VALUES
 (11, 1, '+91 98470-00001', 1), (12, 2, '9847000002', 1),
 (13, 3, '+919847000003', 1), (14, 4, '09847000003', 1),     -- one customer twice: the one with the account
 (15, 5, '9847000055', 1),                                   -- the login's mobile is found as before
 (16, 6, '+919847000006', 0),                                -- switched off
 (17, 7, '9847000088', 1);                                   -- the login has an older mobile";

        private static async Task<string> Find(string cs, string mobile)
        {
            await using var c = new SqlConnection(cs);
            await c.OpenAsync();
            await using var cmd = new SqlCommand("EXEC dbo.sp_Customer_CheckByMobile @m;", c);
            cmd.Parameters.AddWithValue("@m", mobile);
            await using var r = await cmd.ExecuteReaderAsync();
            var ids = new List<string>();
            while (await r.ReadAsync()) ids.Add(r["CustomerId"].ToString()!);
            return string.Join(",", ids);
        }

        [Fact]
        public async Task A_customer_is_found_however_the_mobile_was_typed()
        {
            if (Environment.GetEnvironmentVariable("EZ_LOCALDB_TESTS") != "1") return;
            const string server = @"(localdb)\MSSQLLocalDB";
            var db = "EZQC_" + Guid.NewGuid().ToString("N")[..8];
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

                Assert.Equal("11", await Find(cs, "9847000001"));
                Assert.Equal("12", await Find(cs, "9847000002"));
                Assert.Equal("12", await Find(cs, "+919847000002"));
                Assert.Equal("14,13", await Find(cs, "9847000003"));
                Assert.Equal("15", await Find(cs, "9847000005"));
                Assert.Equal("", await Find(cs, "9847000006"));
                Assert.Equal("", await Find(cs, "9847000077"));
                Assert.Equal("", await Find(cs, "9847111111"));
                Assert.Equal("", await Find(cs, "00001"));
                Assert.Equal("", await Find(cs, ""));
            }
            finally { await StockCountTests.Exec(master, $"ALTER DATABASE [{db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{db}];"); }
        }
    }
}
