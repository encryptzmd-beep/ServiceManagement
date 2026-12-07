using Xunit;

namespace EncryptzTests
{
    // ── Spare parts on quotations and sales orders (45) and the SO number prefix (46) ──
    public class SparePartsOnSalesTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script(string name) => Read("EncryptzAPI", "Database", "ProjectDB", name);

        [Fact]
        public void A_spare_part_row_looks_like_a_product_row_without_a_product_or_warranty()
        {
            var s = Script("45_Spare_Parts_On_Sales.sql");
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_SparePart_ForSale", s);
            // no product master link and no warranty: a despatch makes no unit of it
            Assert.Contains("0                               AS ProductMasterId", s);
            Assert.Contains("0                               AS WarrantyMonths", s);
            Assert.Contains("N'Spare'                        AS ItemType", s);
            Assert.Contains("WHERE sp.IsActive = 1", s);
        }

        [Fact]
        public void The_search_adds_spare_parts_only_when_asked()
        {
            var service = Read("EncryptzBL", "Infrastructure", "Crm", "CrmService.Quotations.cs");
            Assert.Contains("if (kind != CrmRules.ProductKindSpares)", service);
            // a company without script 45 gets no spare parts, not an error
            Assert.Contains("catch (SqlException e) when (e.Number == 2812)", service);
            Assert.Equal("all", EncryptzBL.Common.Crm.CrmRules.ProductKindAll);
            Assert.Equal("spares", EncryptzBL.Common.Crm.CrmRules.ProductKindSpares);
        }

        [Fact]
        public void Spare_parts_sit_among_the_products_by_name()
        {
            EncryptzBL.DTO_s.CrmProductDto P(string name, int? spare = null)
                => new() { ProductName = name, SparePartId = spare, ItemType = spare == null ? null : "Spare" };
            var list = EncryptzBL.Common.Crm.CrmRules.ByName(
                new[] { P("Ceiling Fan"), P("Split AC 1.5T"), P("Water Purifier") },
                new[] { P("compressor relay", 7), P("Remote Control", 8), P("Split AC 1.5T", 9) });
            Assert.Equal(new[] { "Ceiling Fan", "compressor relay", "Remote Control", "Split AC 1.5T", "Split AC 1.5T", "Water Purifier" },
                list.Select(x => x.ProductName));
            // the product before the spare part of the same name
            Assert.Null(list[3].SparePartId);
            Assert.Equal(9, list[4].SparePartId);

            var service = Read("EncryptzBL", "Infrastructure", "Crm", "CrmService.Quotations.cs");
            Assert.Contains("list = CrmRules.ByName(list, await SparePartsForSale(", service);
        }

        [Fact]
        public void Only_the_untouched_default_prefix_becomes_SO()
        {
            var s = Script("46_Sales_Order_Number_Prefix.sql");
            Assert.Contains("SET SettingValue = N'SO'", s);
            Assert.Contains("AND LTRIM(RTRIM(ISNULL(SettingValue, N''))) IN (N'INV', N'')", s);
            // the first description marks a company the script has not run on yet
            Assert.Contains("AND Description LIKE N'Prefix of the bill (invoice) number%';", s);
        }

        [Fact]
        public void The_scripts_are_shipped_and_load()
        {
            var csproj = Read("EncryptzAPI", "EncryptzAPI.csproj");
            foreach (var name in new[] { "45_Spare_Parts_On_Sales.sql", "46_Sales_Order_Number_Prefix.sql" })
            {
                Assert.Contains(@"Database\ProjectDB\" + name, csproj);
                Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp(name, Script(name)).Batches);
            }
        }
    }
}
