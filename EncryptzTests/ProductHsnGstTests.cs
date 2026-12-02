using System.Text.RegularExpressions;
using Xunit;

namespace EncryptzTests
{
    // ── Item Master: HSN/SAC code and GST rate (35_Product_Hsn_Gst.sql) ─────────────
    public class ProductHsnGstTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script35() => Read("EncryptzAPI", "Database", "ProjectDB", "35_Product_Hsn_Gst.sql");
        private static string Proc(string s, string name)
            => Regex.Match(s, @"CREATE OR ALTER PROCEDURE " + Regex.Escape(name) + @"(?=\s)(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        [Fact]
        public void The_product_master_gets_both_columns_and_every_read_returns_them()
        {
            var s = Script35();
            Assert.Contains("ALTER TABLE dbo.ProductMaster ADD HsnSac NVARCHAR(20) NULL", s);
            Assert.Contains("ALTER TABLE dbo.ProductMaster ADD GstPercent DECIMAL(5,2) NULL", s);
            Assert.Contains("ALTER TABLE dbo.ProductMaster ADD SalesRate DECIMAL(18,2) NULL", s);

            var upsert = Proc(s, "[dbo].[sp_ProductMaster_Upsert]");
            // CREATE, UPDATE, GETBYID and GET all return the three columns
            Assert.Equal(4, Regex.Matches(upsert, @"UpdatedDate, HsnSac, GstPercent, SalesRate,").Count);
            Assert.Contains("UpdatedDate, HsnSac, GstPercent, SalesRate\n", upsert);
            Assert.Contains("@HsnSac, @GstPercent, @SalesRate\n", upsert);

            Assert.Contains("p.HsnSac, p.GstPercent, p.SalesRate", Proc(s, "crm.sp_Product_Search"));
            Assert.Contains("p.HsnSac, p.GstPercent, p.SalesRate", Proc(s, "crm.sp_LeadProducts_List"));
        }

        [Fact]
        public void An_update_without_the_tax_fields_keeps_them()
        {
            // the spare part screens call UPDATE without @SetTax: HSN and GST stay
            var upsert = Proc(Script35(), "[dbo].[sp_ProductMaster_Upsert]");
            Assert.Contains("@SetTax BIT = 0", upsert);
            Assert.Contains("HsnSac = CASE WHEN @SetTax = 1 THEN @HsnSac ELSE HsnSac END", upsert);
            Assert.Contains("GstPercent = CASE WHEN @SetTax = 1 THEN @GstPercent ELSE GstPercent END", upsert);
            Assert.Contains("SalesRate = CASE WHEN @SetTax = 1 THEN @SalesRate ELSE SalesRate END", upsert);

            var service = Read("EncryptzBL", "Infrastructure", "Products", "Modules", "ProductMasterService.cs");
            Assert.Contains("if (update) withTax.Add(SqlParameterHelper.Input(\"@SetTax\", true));", service);
        }

        [Fact]
        public void The_script_is_shipped_and_loads()
        {
            Assert.Contains(@"Database\ProjectDB\35_Product_Hsn_Gst.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("35_Product_Hsn_Gst.sql", Script35()).Batches);
        }
    }
}
