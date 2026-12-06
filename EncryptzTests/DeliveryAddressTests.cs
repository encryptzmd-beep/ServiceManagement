using System.Text.RegularExpressions;
using EncryptzBL.Common.Crm;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    // ── Delivery address on quotations and sales orders, carried to despatch, job card and warranty (43_Delivery_Address.sql) ──
    public class DeliveryAddressTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script43() => Read("EncryptzAPI", "Database", "ProjectDB", "43_Delivery_Address.sql");
        private static string Proc(string name)
            => Regex.Match(Script43(), @"CREATE OR ALTER PROCEDURE " + Regex.Escape(name) + @"(?=\s)(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        [Fact]
        public void The_columns_are_added_nullable_and_only_once()
        {
            var s = Script43();
            Assert.Contains("IF COL_LENGTH('crm.Quotations', 'DeliveryAddress') IS NULL\n    ALTER TABLE crm.Quotations ADD DeliveryAddress NVARCHAR(500) NULL;", s);
            Assert.Contains("IF COL_LENGTH('dbo.SalesOrders', 'DeliveryAddress') IS NULL\n    ALTER TABLE dbo.SalesOrders ADD DeliveryAddress NVARCHAR(500) NULL;", s);
            Assert.Contains("IF COL_LENGTH('dbo.Products', 'DeliveryAddress') IS NULL\n    ALTER TABLE dbo.Products ADD DeliveryAddress NVARCHAR(500) NULL;", s);
            // additive only: no data is changed and nothing is dropped
            Assert.DoesNotMatch(@"(?im)^\s*(DROP|TRUNCATE|DELETE FROM dbo\.(SalesOrders|Products)|UPDATE dbo\.Products)\b", s);
        }

        [Fact]
        public void A_quotation_saves_reads_and_revises_its_delivery_address()
        {
            var save = Proc("crm.sp_Quotation_Save");
            Assert.Contains("@DeliveryAddress NVARCHAR(500) = NULL", save);
            Assert.Contains("OptionalItems, DeliveryAddress, Status, CreatedBy)", save);
            Assert.Contains("DeliveryAddress = @DeliveryAddress, UpdatedAt", save);
            Assert.Contains("OptionalItems, DeliveryAddress, 'Draft', @UserId", Proc("crm.sp_Quotation_Revise"));
            Assert.Contains("q.DeliveryAddress", Proc("crm.sp_Quotation_Get"));
        }

        [Fact]
        public void A_sales_order_keeps_the_delivery_address_apart_from_the_billing_address_and_the_customer()
        {
            var save = Proc("dbo.sp_SalesOrder_Save");
            Assert.Contains("@DeliveryAddress NVARCHAR(500) = NULL", save);
            Assert.Contains("PinCode, DeliveryAddress, IsInterState", save);
            Assert.Contains("DeliveryAddress = @DeliveryAddress, IsInterState", save);
            // the customer master is updated from the billing details only
            var customer = save[save.IndexOf("UPDATE dbo.Customers", StringComparison.Ordinal)..];
            Assert.DoesNotContain("@DeliveryAddress", customer[..customer.IndexOf("WHERE CustomerId", StringComparison.Ordinal)]);
            Assert.Contains("so.DeliveryAddress", Proc("dbo.sp_SalesOrder_GetById"));
        }

        [Fact]
        public void The_despatch_takes_the_order_delivery_address_and_every_unit_keeps_it()
        {
            var create = Proc("dbo.sp_Despatch_Create");
            Assert.Contains("@OrderDelivery = DeliveryAddress", create);
            Assert.Contains("COALESCE(NULLIF(LTRIM(RTRIM(@DeliveryAddress)), ''), NULLIF(LTRIM(RTRIM(@OrderDelivery)), ''),", create);
            Assert.Contains("PurchaseDate, WarrantyExpiryDate, DeliveryAddress, IsActive", create);
            Assert.Contains("@OrderDate, @WarrantyEnd, @DeliveryAddress, 1, @Now, @Now", create);
            // the installation ticket still goes to the delivery address
            Assert.Contains("@CustLat, @CustLng, @DeliveryAddress, @DeliveryAddress,", create);
            Assert.Contains("AS BillingAddress", Proc("dbo.sp_Despatch_GetById"));
        }

        [Fact]
        public void The_job_card_and_the_warranty_lookup_show_where_the_unit_was_delivered()
        {
            var card = Proc("dbo.sp_JobCard_Get");
            Assert.Contains("COALESCE(NULLIF(dd.DeliveryAddress, ''), NULLIF(p.DeliveryAddress, '')) AS DeliveryAddress", card);
            Assert.Contains("AS BillingAddress", card);
            Assert.Contains("WHERE d.InstallationComplaintId = c.ComplaintId", card);
            var lookup = Proc("dbo.sp_Sales_WarrantyLookup");
            Assert.Contains("COALESCE(NULLIF(p.DeliveryAddress, ''), NULLIF(d.DeliveryAddress, '')) AS DeliveryAddress", lookup);
            Assert.Contains("OR p.DeliveryAddress LIKE '%' + @SearchTerm + '%'", lookup);
        }

        [Fact]
        public void The_quotation_delivery_address_goes_on_to_the_sales_order()
        {
            var q = new QuotationDto { QuotationNo = "QT-0007", RevisionNo = 2, DeliveryAddress = "Site 4, Infopark, Kakkanad" };
            var order = CrmRules.BuildOrder(new LeadDetailDto { Address = "TC 12/345, MG Road" }, q, 5, new ConvertRequestDto());
            Assert.Equal("Site 4, Infopark, Kakkanad", order.DeliveryAddress);
            Assert.Equal("TC 12/345, MG Road", order.BillingAddress);
        }

        [Fact]
        public void A_quotation_delivery_address_is_trimmed_and_kept_to_500_characters()
        {
            QuotationSaveDto Quote(string? address) => new()
            {
                LeadId = 1, DeliveryAddress = address,
                Items = new() { new QuotationItemDto { ProductName = "Hamster 1.5 Ton", Qty = 1, Rate = 1000, GstPercent = 18, WarrantyMonths = 12 } }
            };
            var ok = Quote("  Site 4, Infopark  ");
            Assert.Null(CrmRules.QuotationProblem(ok));
            Assert.Equal("Site 4, Infopark", ok.DeliveryAddress);
            Assert.Equal("The delivery address is too long", CrmRules.QuotationProblem(Quote(new string('a', 501))));
        }

        [Fact]
        public void The_address_is_sent_only_when_there_is_one_so_an_older_database_still_saves()
        {
            var quotes = Read("EncryptzBL", "Infrastructure", "Crm", "CrmService.Quotations.cs");
            Assert.Contains("if (!string.IsNullOrEmpty(dto.DeliveryAddress)) parameters.Add(In(\"@DeliveryAddress\", dto.DeliveryAddress));", quotes);
            Assert.Contains("e.Number == 8144 && !string.IsNullOrEmpty(dto.DeliveryAddress)", quotes);
            var sales = Read("EncryptzBL", "Infrastructure", "Sales", "Modules", "SalesService.cs");
            Assert.Contains("if (delivery != null) args.Add(SqlParameterHelper.Input(\"@DeliveryAddress\", delivery));", sales);
        }

        [Fact]
        public void The_script_is_shipped_and_loads()
        {
            Assert.Contains(@"Database\ProjectDB\43_Delivery_Address.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("43_Delivery_Address.sql", Script43()).Batches);
        }
    }
}
