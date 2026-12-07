using System.Text.RegularExpressions;
using Xunit;

namespace EncryptzTests
{
    // ── Spare part master: HSN/SAC code, GST rate, MRP and sales rate (44_Spare_Part_Hsn_Mrp.sql) ──
    public class SparePartHsnMrpTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script44() => Read("EncryptzAPI", "Database", "ProjectDB", "44_Spare_Part_Hsn_Mrp.sql");
        private static string Proc(string s)
            => Regex.Match(s, @"CREATE OR ALTER PROCEDURE \[dbo\]\.\[sp_ManageSpareParts\](.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        [Fact]
        public void The_spare_parts_table_gets_the_four_columns_and_every_read_returns_them()
        {
            var s = Script44();
            Assert.Contains("ALTER TABLE dbo.SpareParts ADD HsnSac NVARCHAR(20) NULL", s);
            Assert.Contains("ALTER TABLE dbo.SpareParts ADD GstPercent DECIMAL(5,2) NULL", s);
            Assert.Contains("ALTER TABLE dbo.SpareParts ADD MRP DECIMAL(18,2) NULL", s);
            Assert.Contains("ALTER TABLE dbo.SpareParts ADD SalesRate DECIMAL(18,2) NULL", s);

            var proc = Proc(s);
            // GET, GETBYID and GETDROPDOWN return them; CREATE stores them
            Assert.Equal(3, Regex.Matches(proc, @"HsnSac, GstPercent, MRP, SalesRate\b(?!\))").Count);
            Assert.Contains("@HsnSac, @GstPercent, @MRP, @SalesRate);", proc);
        }

        [Fact]
        public void An_update_without_the_prices_keeps_them()
        {
            var proc = Proc(Script44());
            Assert.Contains("@SetPrices BIT = 0", proc);
            Assert.Contains("HsnSac = CASE WHEN @SetPrices = 1 THEN @HsnSac ELSE HsnSac END", proc);
            Assert.Contains("GstPercent = CASE WHEN @SetPrices = 1 THEN @GstPercent ELSE GstPercent END", proc);
            Assert.Contains("MRP = CASE WHEN @SetPrices = 1 THEN @MRP ELSE MRP END", proc);
            Assert.Contains("SalesRate = CASE WHEN @SetPrices = 1 THEN @SalesRate ELSE SalesRate END", proc);

            var service = Read("EncryptzBL", "Infrastructure", "Spareparts", "Modules", "SparePartService.cs");
            Assert.Contains("if (update) withPrices.Add(SqlParameterHelper.Input(\"@SetPrices\", true));", service);
            // a company database without script 44 still saves a part without the new fields
            Assert.Contains("catch (SqlException e) when (e.Number == 8144)", service);
        }

        [Fact]
        public void The_script_is_shipped_and_loads()
        {
            Assert.Contains(@"Database\ProjectDB\44_Spare_Part_Hsn_Mrp.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("44_Spare_Part_Hsn_Mrp.sql", Script44()).Batches);
        }
    }
}
