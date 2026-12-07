using EncryptzBL.Common.Crm;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    // ── Change a quotation or sales order before despatch (48_Change_Before_Despatch.sql) ──
    public class ChangeBeforeDespatchTests
    {
        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Script48() => Read("EncryptzAPI", "Database", "ProjectDB", "48_Change_Before_Despatch.sql");

        [Fact]
        public void A_revision_put_on_the_order_keeps_the_order_and_takes_the_lines()
        {
            var order = new SalesOrderHeaderDto
            {
                SalesOrderId = 19, OrderNo = "SO-20261207-0018", CustomerId = 7, OrderDate = new DateTime(2026, 12, 5),
                PaymentMode = "UPI", ContactNumber = "9000001207", GSTIN = "32ABCDE1234F1Z5", BillingAddress = "MG Road",
                City = "Kochi", State = "Kerala", PinCode = "682016", Notes = "From lead LD-0024", ReferenceNo = "QT-0020/R1",
                DeliveryAddress = "Old site", IsInterState = false, PricesIncludeGst = false, Terms = "old", WarrantyText = "old"
            };
            var q = new QuotationDto
            {
                QuotationNo = "QT-0020", RevisionNo = 2, CustomerGstin = null, DeliveryAddress = "New site, Edappally",
                IsInterState = true, PricesIncludeGst = true, Terms = "Valid 7 days", WarrantyText = "1 year",
                Items = new()
                {
                    new QuotationItemDto { ProductMasterId = 3, ProductName = "Split AC 1.5T", HsnSac = "8415", Qty = 2, Rate = 30000, GstPercent = 18, WarrantyMonths = 12 },
                    new QuotationItemDto { ProductMasterId = null, ProductName = "Compressor Relay", HsnSac = "8536", Qty = 1, Rate = 400, GstPercent = 18, WarrantyMonths = 0 }
                }
            };

            var dto = CrmRules.BuildOrderChange(order, q);

            // the same order, customer, date, payment, contact, billing address and notes
            Assert.Equal(19, dto.SalesOrderId);
            Assert.Equal(7, dto.CustomerId);
            Assert.Equal(new DateTime(2026, 12, 5), dto.OrderDate);
            Assert.Equal("UPI", dto.PaymentMode);
            Assert.Equal("9000001207", dto.ContactNumber);
            Assert.Equal("MG Road", dto.BillingAddress);
            Assert.Equal("From lead LD-0024", dto.Notes);
            Assert.Equal("32ABCDE1234F1Z5", dto.GSTIN);   // the revision has none: the order's stays
            // the revision's lines, GST mode, delivery address, terms and warranty
            Assert.Equal("QT-0020/R2", dto.ReferenceNo);
            Assert.Equal("New site, Edappally", dto.DeliveryAddress);
            Assert.True(dto.IsInterState);
            Assert.True(dto.PricesIncludeGst);
            Assert.Equal("Valid 7 days", dto.Terms);
            Assert.Equal(2, dto.Items.Count);
            Assert.Equal(2, dto.Items[0].Qty);
            Assert.Null(dto.Items[1].ProductMasterId);
            Assert.Equal(0, dto.Items[1].WarrantyMonths);
        }

        [Fact]
        public void A_billed_order_without_a_despatch_is_reopened_and_needs_a_new_invoice()
        {
            var s = Script48();
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_SalesOrder_Reopen", s);
            Assert.Contains("OR EXISTS (SELECT 1 FROM dbo.Despatches WITH (UPDLOCK, HOLDLOCK) WHERE SalesOrderId = @SalesOrderId AND [Status] <> 'Cancelled')", s);
            Assert.Contains("SET [Status] = 'Sales Confirmed', ReopenedAt = DATEADD(MINUTE, 330, GETUTCDATE()), ReopenedBy = @UserId,", s);
            // the old invoice stays, under another name, so Mark billed asks for a new one
            Assert.Contains("SET DocumentType = N'Invoice (replaced)'", s);
            Assert.Contains("IF COL_LENGTH('dbo.SalesOrders', 'ReopenedAt') IS NULL", s);
        }

        [Fact]
        public void An_accepted_quotation_is_revised_only_while_its_order_is_open()
        {
            var s = Script48();
            Assert.Contains("CREATE OR ALTER FUNCTION crm.fn_OrderChangeBlock", s);
            Assert.Contains("N' is billed. Reopen it for changes first'", s);
            Assert.Contains("N' is despatched and cannot be changed'", s);
            // the accepted revision stays Accepted until the new one is on the order
            Assert.Contains("IF @Status <> 'Accepted'\n        UPDATE crm.Quotations\n        SET Status = 'Superseded'", s);
            // after a cancelled revision the number goes on from the highest
            Assert.Contains("DECLARE @NewRevision INT = 1 + (SELECT MAX(RevisionNo)", s);
            // a quotation of an open lead is revised as before
            Assert.Contains("N'Only the latest sent or rejected revision can be revised'", s);
            Assert.Contains("SET Status = 'Accepted', UpdatedAt", s);
        }

        [Fact]
        public void Update_sales_order_checks_saves_the_order_then_marks_the_revision()
        {
            var service = Read("EncryptzBL", "Infrastructure", "Crm", "CrmService.Convert.cs");
            var check = service.IndexOf("\"crm.sp_Quotation_ChangeCheck\"", StringComparison.Ordinal);
            var save = service.IndexOf("_sales.SaveOrder(CrmRules.BuildOrderChange(", StringComparison.Ordinal);
            var finish = service.IndexOf("\"crm.sp_Quotation_ChangeFinish\"", StringComparison.Ordinal);
            Assert.True(check > 0 && check < save && save < finish);

            var controller = Read("EncryptzAPI", "Controllers", "CrmController.cs");
            Assert.Contains("[HttpPost(\"quotations/{id:int}/update-order\")]", controller);
            Assert.Contains("[HttpPost(\"orders/{id:int}/reopen\")]", Read("EncryptzAPI", "Controllers", "SalesController.cs"));
        }

        [Fact]
        public void The_script_is_shipped_and_loads()
        {
            Assert.Contains(@"Database\ProjectDB\48_Change_Before_Despatch.sql", Read("EncryptzAPI", "EncryptzAPI.csproj"));
            Assert.NotEmpty(EncryptzBL.Common.Provisioning.TenantScript.ParseFollowUp("48_Change_Before_Despatch.sql", Script48()).Batches);
        }
    }
}
