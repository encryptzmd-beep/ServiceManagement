using System.Text.RegularExpressions;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Delivery Note (ProjectDB 99, MainDB 120): the rules, the invoice lines picked from a DC and the scripts.</summary>
    public class DeliveryNoteTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string Project(string file) => Source("EncryptzAPI", "Database", "ProjectDB", file);
        private static string Main(string file) => Source("EncryptzAPI", "Database", "MainDB", file);

        private static readonly DateTime Today = new(2026, 12, 24);
        private static DeliveryNoteDto Dc(params DeliveryNoteItemDto[] items) => new() { VoucherDate = Today, PartyLedgerId = 38, GodownId = 2, Items = items.ToList() };
        private static DeliveryNoteItemDto Line(int item, decimal qty, decimal rate) => new() { ItemId = item, Qty = qty, Rate = rate, UnitId = 1 };

        [Fact]
        public void Is_voucher_type_11()
        {
            Assert.Equal(11, new DeliveryNoteDto().VoucherTypeId);
            Assert.Equal(11, DeliveryNoteRules.DeliveryNote);
        }

        [Fact]
        public void Takes_the_stock_out_only_when_stock_reduces_on_despatch()
        {
            Assert.True(DeliveryNoteRules.StockOutOnDespatch("Despatch"));
            Assert.True(DeliveryNoteRules.StockOutOnDespatch(" despatch "));
            Assert.False(DeliveryNoteRules.StockOutOnDespatch("Invoice"));
            Assert.False(DeliveryNoteRules.StockOutOnDespatch(null));
            Assert.False(DeliveryNoteRules.StockOutOnDespatch(""));
        }

        [Fact]
        public void Prepare_refuses_what_needs_no_database()
        {
            var r = Dc(Line(1, 1, 10)); r.VoucherDate = Today.AddDays(1);
            Assert.Equal("A delivery note cannot be on a future date.", DeliveryNoteRules.Prepare(r, Today));
            r = Dc(Line(1, 1, 10)); r.PartyLedgerId = null;
            Assert.StartsWith("Choose the customer", DeliveryNoteRules.Prepare(r, Today));
            r = Dc(Line(1, 1, 10)); r.GodownId = null;
            Assert.Equal("Choose the godown the goods go from.", DeliveryNoteRules.Prepare(r, Today));
            Assert.Equal("Line 1: type the quantity.", DeliveryNoteRules.Prepare(Dc(Line(1, 0, 10)), Today));
            Assert.Equal("Add at least one item.", DeliveryNoteRules.Prepare(Dc(), Today));
            r = Dc(Line(1, 1, 10)); r.PartyRefDate = Today.AddDays(1);
            Assert.Equal("The customer's order date cannot be after the delivery note date.", DeliveryNoteRules.Prepare(r, Today));
            r = Dc(Line(1, 1, 10)); r.TransportRef = new string('x', 61);
            Assert.Equal("The transporter / LR number is at most 60 characters.", DeliveryNoteRules.Prepare(r, Today));
            var a = Line(1, 1, 10); a.Serials = new() { "LG1" };
            var b = Line(2, 1, 10); b.Serials = new() { "lg1" };
            Assert.Equal("Serial number LG1 is ticked twice.", DeliveryNoteRules.Prepare(Dc(a, b), Today));
        }

        [Fact]
        public void Prepare_works_out_the_value_without_gst_and_drops_a_source_line()
        {
            var l = Line(1, 4, 250); l.DiscountPct = 10; l.SourceItemId = 99;
            var r = Dc(l, new DeliveryNoteItemDto());
            Assert.Null(DeliveryNoteRules.Prepare(r, Today));
            Assert.Single(r.Items);
            Assert.Equal(900m, r.Items[0].Amount);
            Assert.Equal(900m, r.Amount);
            Assert.Null(r.Items[0].SourceItemId);
        }

        [Fact]
        public void State_names()
        {
            Assert.Equal("Not invoiced", DeliveryNoteRules.StateName(1));
            Assert.Equal("Cancelled", DeliveryNoteRules.StateName(3));
            Assert.Equal("Invoiced", DeliveryNoteRules.StateName(5));
            Assert.Equal("Part invoiced", DeliveryNoteRules.StateName(6));
        }

        [Fact]
        public void Items_json_has_the_names_the_procedure_reads()
        {
            var l = Line(3, 2, 5); l.Serials = new() { "S1" };
            var json = DeliveryNoteRules.ItemsJson(new[] { l });
            foreach (var k in new[] { "itemId", "godownId", "qty", "unitId", "factor", "rate", "discountPct", "taxable", "batchNo", "lineNote", "serials" })
                Assert.Contains($"\"{k}\"", json);
        }

        [Fact]
        public void An_invoice_line_carries_the_dc_line_it_was_picked_from()
        {
            var json = SalesInvoiceRules.ItemsJson(new[] { new SalesItemDto { ItemId = 3, Qty = 1, UnitId = 1, Rate = 5, SourceItemId = 77 } });
            Assert.Contains("\"sourceItemId\":77", json);
            var inv = new SalesInvoiceDto { VoucherDate = Today, PartyLedgerId = 38, Items = { new SalesItemDto { ItemId = 3, Qty = 1, UnitId = 1, Rate = 5, SourceItemId = 0 } } };
            SalesInvoiceRules.Prepare(inv, Today);
            Assert.Null(inv.Items[0].SourceItemId);
            var sql = Project("99_Finance_Delivery_Note.sql");
            Assert.Contains("CREATE OR ALTER PROCEDURE fin.sp_SalesInvoice_Save", sql);
            Assert.Contains("sourceItemId INT", sql);
        }

        [Fact]
        public void A_line_keeps_whether_its_rate_includes_gst()
        {
            var i = Line(1, 2, 25); i.RateIncludesGst = true;
            Assert.Contains("\"rateIncludesGst\":true", DeliveryNoteRules.ItemsJson(new[] { i }));
            Assert.Contains("\"rateIncludesGst\":false", DeliveryNoteRules.ItemsJson(new[] { Line(1, 2, 25) }));
            var sql = Project("109_Finance_Delivery_Note_Rate_Gst.sql");
            foreach (var p in new[] { "Save", "Get", "Open" }) Assert.Contains("CREATE OR ALTER PROCEDURE fin.sp_DeliveryNote_" + p + "\n", sql);
            Assert.DoesNotMatch(new Regex(@"\bDROP\s|\bTRUNCATE\b|\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.Contains(@"Database\ProjectDB\109_Finance_Delivery_Note_Rate_Gst.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }

        [Fact]
        public void Scripts_only_add_and_are_safe_to_re_run()
        {
            var sql = Project("99_Finance_Delivery_Note.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            foreach (var p in new[] { "sp_DeliveryNote_Save", "sp_DeliveryNote_Get", "sp_DeliveryNote_List", "sp_DeliveryNote_Cancel", "sp_DeliveryNote_Open",
                                      "sp_DeliveryNote_Pending", "sp_SalesInvoice_Save", "sp_SalesInvoice_Get" })
                Assert.Contains("CREATE OR ALTER PROCEDURE fin." + p, sql);
            Assert.Contains("IF COL_LENGTH('fin.Voucher', 'DcStockOut') IS NULL", sql);
            Assert.Contains("IF COL_LENGTH('fin.Voucher', 'TransportRef') IS NULL", sql);
            Assert.Contains("CREATE TABLE fin.VoucherItemSerial", sql);
            Assert.Contains("EXEC fin.sp_Stock_Write", sql);
            var menu = Main("120_Finance_Delivery_Note_Menu.sql");
            Assert.Contains("/finance/vouchers/delivery-note", menu);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), menu);
            Assert.Contains(@"Database\ProjectDB\99_Finance_Delivery_Note.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }
    }
}
