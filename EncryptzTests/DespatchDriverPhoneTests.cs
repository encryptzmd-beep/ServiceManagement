using System.Text.RegularExpressions;
using Xunit;

namespace EncryptzTests
{
    // ── Despatch by own vehicle: the driver's phone is saved with the despatch (36_Despatch_Driver_Phone.sql) ──
    public class DespatchDriverPhoneTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script36() => Read("EncryptzAPI", "Database", "ProjectDB", "36_Despatch_Driver_Phone.sql");
        private static string Proc(string s, string name)
            => Regex.Match(s, @"CREATE OR ALTER PROCEDURE " + Regex.Escape(name) + @"(?=\s)(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        [Fact]
        public void Both_despatch_tables_get_the_column()
        {
            var s = Script36();
            Assert.Contains("ALTER TABLE dbo.Despatches ADD DriverPhone NVARCHAR(20) NULL", s);
            Assert.Contains("ALTER TABLE dbo.ServiceDespatches ADD DriverPhone NVARCHAR(20) NULL", s);
        }

        [Theory]
        [InlineData("dbo.sp_Despatch_Create")]
        [InlineData("dbo.sp_ServiceDespatch_Create")]
        [InlineData("dbo.sp_ServiceDespatch_AddDetails")]
        public void Every_save_stores_the_phone_next_to_the_driver(string name)
        {
            var body = Proc(Script36(), name);
            Assert.Contains("@DriverPhone", body);
            Assert.Contains("VehicleNo, DriverName, DriverPhone,", body);
            Assert.Contains("@VehicleNo, @DriverName, @DriverPhone,", body);
        }

        [Fact]
        public void Details_added_later_keep_a_phone_already_saved()
        {
            foreach (var name in new[] { "dbo.sp_Despatch_AddDetails", "dbo.sp_ServiceDespatch_AddDetails" })
                Assert.Contains("DriverPhone = ISNULL(DriverPhone, @DriverPhone),", Regex.Replace(Proc(Script36(), name), @"\s+", " "));
        }

        [Theory]
        [InlineData("dbo.sp_Despatch_GetById")]
        [InlineData("dbo.sp_SalesOrder_GetById")]
        [InlineData("dbo.sp_ServiceDespatch_List")]
        public void Every_read_returns_the_phone(string name)
            => Assert.Contains("d.DriverName, d.DriverPhone,", Proc(Script36(), name));

        [Fact]
        public void The_api_checks_the_phone_and_sends_it_only_when_given()
        {
            var service = Read("EncryptzBL", "Infrastructure", "Sales", "Modules", "SalesService.cs");
            Assert.Contains("SalesInputRules.NormalizeMobile(value)", service);
            // four saves: sales despatch, service despatch, and the details of each added later
            Assert.Equal(4, Regex.Matches(service, @"var \(driverPhone, phoneProblem\) = DriverPhone\(dto\.DriverPhone\);").Count);
            Assert.Contains("phone == null ? parameters : parameters.Append(SqlParameterHelper.Input(\"@DriverPhone\", phone))", service);

            Assert.Equal("9846012345", EncryptzBL.Common.Sales.SalesInputRules.NormalizeMobile("+91 98460-12345"));
            Assert.Null(EncryptzBL.Common.Sales.SalesInputRules.NormalizeMobile("12345"));
        }

        [Fact]
        public void A_unit_may_carry_several_serials_and_each_is_checked_on_its_own()
        {
            var create = Proc(Script36(), "dbo.sp_Despatch_Create");
            // the serials of a unit are joined with " / ": the checks split them
            Assert.Contains("CROSS APPLY STRING_SPLIT(u.SerialNumber, '/') s", create);
            Assert.Contains("SELECT SerialNumber FROM @Each GROUP BY SerialNumber HAVING COUNT(*) > 1", create);
            Assert.Contains("STRING_SPLIT(p.SerialNumber, '/') ps", create);
            Assert.DoesNotContain("INNER JOIN dbo.Products p ON p.SerialNumber = u.SerialNumber", create);
        }

        [Fact]
        public void The_script_is_shipped_and_loads()
        {
            Assert.Contains(@"Database\ProjectDB\36_Despatch_Driver_Phone.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("36_Despatch_Driver_Phone.sql", Script36()).Batches);
        }
    }
}
