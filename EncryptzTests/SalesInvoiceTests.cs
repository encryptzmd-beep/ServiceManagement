using System.Text.RegularExpressions;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Sales Invoice (ProjectDB 98, MainDB 119): the rules and the scripts.</summary>
    public class SalesInvoiceTests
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
        private static SalesInvoiceDto Inv(params SalesItemDto[] items) => new() { VoucherDate = Today, PartyLedgerId = 38, Items = items.ToList() };
        private static SalesItemDto Line(int item, decimal qty, decimal rate) => new() { ItemId = item, Qty = qty, Rate = rate, UnitId = 1 };

        [Fact]
        public void Is_a_sales_invoice_and_its_receipt_a_receipt()
        {
            Assert.Equal(1, new SalesInvoiceDto().VoucherTypeId);
            Assert.Equal(1, SalesInvoiceRules.SalesInvoice);
            Assert.Equal(3, SalesInvoiceRules.Receipt);
        }

        [Fact]
        public void Prepare_refuses_what_needs_no_database()
        {
            var r = Inv(Line(1, 1, 10)); r.VoucherDate = Today.AddDays(1);
            Assert.Equal("An invoice cannot be on a future date.", SalesInvoiceRules.Prepare(r, Today));
            r = Inv(Line(1, 1, 10)); r.PartyLedgerId = null;
            Assert.StartsWith("Choose the customer", SalesInvoiceRules.Prepare(r, Today));
            r = Inv(Line(1, 1, 0));
            Assert.Equal("Line 1: type the selling rate (above 0).", SalesInvoiceRules.Prepare(r, Today));
            r = Inv(Line(1, 0, 10));
            Assert.Equal("Line 1: type the quantity.", SalesInvoiceRules.Prepare(r, Today));
            r = Inv(Line(1, 1, 10)); r.DueDate = Today.AddDays(-1);
            Assert.Equal("The due date is before the invoice date.", SalesInvoiceRules.Prepare(r, Today));
            r = Inv(Line(1, 1, 10)); r.PlaceOfSupply = "99";
            Assert.Equal("Place of supply 99 is not a state code.", SalesInvoiceRules.Prepare(r, Today));
            Assert.Equal("Add at least one item.", SalesInvoiceRules.Prepare(Inv(), Today));
            var a = Line(1, 1, 10); a.Serials = new() { "LG1" };
            var b = Line(2, 1, 10); b.Serials = new() { "lg1" };
            Assert.Equal("Serial number LG1 is ticked twice.", SalesInvoiceRules.Prepare(Inv(a, b), Today));
            r = Inv(Line(1, 1, 10)); r.Charges = new() { new PurchaseChargeDto { LedgerId = 0, Amount = 5 } };
            Assert.Equal("Charge 1: choose a ledger.", SalesInvoiceRules.Prepare(r, Today));
        }

        [Fact]
        public void Prepare_checks_money_received_now()
        {
            var r = Inv(Line(1, 1, 10)); r.ReceivedAmount = -1;
            Assert.Equal("Received now cannot be below 0.", SalesInvoiceRules.Prepare(r, Today));
            r = Inv(Line(1, 1, 10)); r.ReceivedAmount = 5;
            Assert.Equal("Received now: choose the cash or bank ledger it went into.", SalesInvoiceRules.Prepare(r, Today));
            r = Inv(Line(1, 1, 10)); r.ReceivedAmount = 5; r.ReceivedLedgerId = 28; r.ReceivedInstrument = 7;
            Assert.StartsWith("Choose the instrument", SalesInvoiceRules.Prepare(r, Today));
            // nothing received: the ledger, instrument and reference are dropped
            r = Inv(Line(1, 1, 10)); r.ReceivedAmount = 0; r.ReceivedLedgerId = 28; r.ReceivedInstrument = 5; r.ReceivedRef = "UTR1";
            Assert.Null(SalesInvoiceRules.Prepare(r, Today));
            Assert.Null(r.ReceivedLedgerId); Assert.Null(r.ReceivedInstrument); Assert.Null(r.ReceivedRef);
            r = Inv(Line(1, 1, 10)); r.ReceivedAmount = 5.004m; r.ReceivedLedgerId = 28; r.ReceivedInstrument = 5;
            Assert.Null(SalesInvoiceRules.Prepare(r, Today));
            Assert.Equal(5m, r.ReceivedAmount);
        }

        [Fact]
        public void Prepare_drops_free_qty_and_charge_cost_and_keeps_the_dc_line()
        {
            var l = Line(1, 2, 10); l.FreeQty = 1; l.SourceItemId = 9; l.Factor = 0;
            var r = Inv(l, new SalesItemDto()); r.Charges = new() { new PurchaseChargeDto { LedgerId = 45, Amount = 800.004m, AddToCost = true } };
            Assert.Null(SalesInvoiceRules.Prepare(r, Today));
            Assert.Single(r.Items);
            Assert.Equal(0, r.Items[0].FreeQty);
            Assert.Equal(9, r.Items[0].SourceItemId);   // a delivery note line (ProjectDB 99)
            Assert.Equal(1, r.Items[0].Factor);
            Assert.False(r.Charges[0].AddToCost);
            Assert.Equal(800m, r.Charges[0].Amount);
        }

        private static GstResultDto Gst(params GstLineResult[] lines)
        {
            var r = new GstResultDto { Lines = lines.ToList(), TaxMode = "CGST + SGST" };
            foreach (var l in lines) { r.Taxable += l.Taxable; r.Cgst += l.Cgst; r.Sgst += l.Sgst; r.Igst += l.Igst; r.Cess += l.Cess; }
            r.Tax = r.Cgst + r.Sgst + r.Igst + r.Cess;
            r.Gross = r.Taxable + r.Tax;
            r.Total = Math.Round(r.Gross, 0, MidpointRounding.AwayFromZero);
            r.RoundOff = r.Total - r.Gross;
            return r;
        }

        [Fact]
        public void Apply_credits_sales_charges_and_output_gst_and_balances()
        {
            var inv = Inv(Line(1, 10, 260), Line(2, 2, 45000));
            inv.Items[0].DiscountPct = 5;
            inv.Charges = new() { new PurchaseChargeDto { LedgerId = 45, Amount = 800 } };
            Assert.Null(SalesInvoiceRules.Prepare(inv, Today));
            var first = Gst(
                new GstLineResult { Key = "0", Gross = 2600, Discount = 130, Taxable = 2470, GstRate = 18, Cgst = 222.30m, Sgst = 222.30m, Charged = true },
                new GstLineResult { Key = "1", Gross = 90000, Taxable = 90000, GstRate = 28, Cgst = 12600, Sgst = 12600, Charged = true });
            var share = new[] { 21.32m, 778.68m };
            var gst = Gst(
                new GstLineResult { Key = "0", Taxable = 2491.32m, GstRate = 18, Cgst = 224.22m, Sgst = 224.22m, Charged = true },
                new GstLineResult { Key = "1", Taxable = 90778.68m, GstRate = 28, Cgst = 12709.02m, Sgst = 12709.02m, Charged = true });
            var (bill, ledger) = SalesInvoiceRules.Apply(inv, first, gst, share);
            Assert.Equal(92600m, bill.Gross);
            Assert.Equal(130m, bill.Discount);
            Assert.Equal(800m, bill.Charges);
            Assert.Equal(gst.Total, bill.Total);
            Assert.All(ledger.Where(x => x.LedgerKey != PurchaseRules.RoundOff), x => Assert.Equal("C", x.DrCr));
            Assert.Equal(92470m, ledger.Single(x => x.LedgerKey == PurchaseRules.ItemsKey).Amount);
            Assert.Equal(800m, ledger.Single(x => x.LedgerId == 45).Amount);
            Assert.Equal(0m, SalesInvoiceRules.Difference(ledger, bill.Total));
            Assert.Equal(inv.Items[1].Taxable + inv.Items[1].Cgst + inv.Items[1].Sgst, inv.Items[1].Amount);
        }

        [Fact]
        public void A_negative_round_off_is_a_debit()
        {
            var inv = Inv(Line(1, 1, 100.6m));
            Assert.Null(SalesInvoiceRules.Prepare(inv, Today));
            var g = Gst(new GstLineResult { Key = "0", Gross = 100.6m, Taxable = 100.6m, Charged = true });
            var (bill, ledger) = SalesInvoiceRules.Apply(inv, g, g, new[] { 0m });
            Assert.Equal(101m, bill.Total);
            var ro = ledger.Single(x => x.LedgerKey == PurchaseRules.RoundOff);
            Assert.Equal(("C", 0.4m), (ro.DrCr, ro.Amount));
            g = Gst(new GstLineResult { Key = "0", Gross = 100.4m, Taxable = 100.4m, Charged = true });
            (_, ledger) = SalesInvoiceRules.Apply(Inv(Line(1, 1, 100.4m)), g, g, new[] { 0m });
            ro = ledger.Single(x => x.LedgerKey == PurchaseRules.RoundOff);
            Assert.Equal(("D", 0.4m), (ro.DrCr, ro.Amount));
        }

        [Fact]
        public void Credit_limit_warns_or_blocks()
        {
            Assert.Equal(SalesInvoiceRules.Block, SalesInvoiceRules.CreditMode(null, "Block"));
            Assert.Equal(SalesInvoiceRules.Warn, SalesInvoiceRules.CreditMode(null, null));
            Assert.Equal(SalesInvoiceRules.Warn, SalesInvoiceRules.CreditMode(1, "Block"));
            Assert.Equal(SalesInvoiceRules.Block, SalesInvoiceRules.CreditMode(2, "Warn"));
            Assert.Null(SalesInvoiceRules.OverLimit("Joseph Engineering Works", 150000, 150000, 1));
            Assert.Null(SalesInvoiceRules.OverLimit("Joseph Engineering Works", null, 900000, 2));
            Assert.Equal("Joseph Engineering Works goes over the credit limit of 1,50,000.00 by 8,600.00.",
                SalesInvoiceRules.OverLimit("Joseph Engineering Works", 150000, 158600, SalesInvoiceRules.Warn));
            Assert.EndsWith("(Block).", SalesInvoiceRules.OverLimit("Joseph Engineering Works", 150000, 158600, SalesInvoiceRules.Block));
        }

        [Fact]
        public void The_receipt_takes_an_automatic_series_and_is_changed_on_the_invoice_only()
        {
            var s = new List<VoucherSeriesRow>
            {
                new() { SeriesId = 1, Name = "Hand", Method = 3, IsUserDefault = true },
                new() { SeriesId = 2, Name = "Main", Method = 1, IsDefault = true },
                new() { SeriesId = 3, Name = "Counter", Method = 1 },
            };
            Assert.Equal(2, SalesInvoiceRules.ReceiptSeries(s)!.SeriesId);
            s[2].IsUserDefault = true;
            Assert.Equal(3, SalesInvoiceRules.ReceiptSeries(s)!.SeriesId);
            Assert.Null(SalesInvoiceRules.ReceiptSeries(new[] { new VoucherSeriesRow { Method = 3 } }));
            Assert.Equal("RV/0031 is the money received with invoice INV/0012: change or cancel it on Finance › Vouchers › Sales Invoice.",
                SalesInvoiceRules.ReceiptElsewhere("RV/0031", "INV/0012"));
        }

        [Fact]
        public void Json_has_the_names_the_procedure_reads()
        {
            var json = SalesInvoiceRules.ItemsJson(new[] { new SalesItemDto { ItemId = 3, Qty = 2, UnitId = 1, Rate = 5, RateIncludesGst = true, Serials = { "S1" } } });
            foreach (var k in new[] { "itemId", "godownId", "qty", "unitId", "factor", "rate", "rateIncludesGst", "discountPct", "chargeShare", "taxable", "gstRate",
                                      "cgst", "sgst", "igst", "cess", "amount", "batchNo", "lineNote", "serials" })
                Assert.Contains($"\"{k}\"", json);
            Assert.Contains("\"ledgerId\":45", SalesInvoiceRules.ChargesJson(new[] { new PurchaseChargeDto { LedgerId = 45, Amount = 800 } }));
            var sql = Project("98_Finance_Sales_Invoice.sql");
            Assert.Contains("WITH (itemId INT, godownId INT, qty DECIMAL(18,4), unitId INT, factor DECIMAL(18,6), rate DECIMAL(18,4),", sql);
        }

        [Fact]
        public void Scripts_only_add_and_are_safe_to_re_run()
        {
            var sql = Project("98_Finance_Sales_Invoice.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            foreach (var p in new[] { "sp_SalesInvoice_Context", "sp_SalesInvoice_Save", "sp_SalesInvoice_Get", "sp_SalesInvoice_List", "sp_SalesInvoice_Cancel",
                                      "sp_SalesInvoice_ItemStock", "sp_Voucher_LinkedTo" })
                Assert.Contains("CREATE OR ALTER PROCEDURE fin." + p, sql);
            Assert.Contains("EXEC fin.sp_Stock_Write", sql);
            Assert.Contains("IF COL_LENGTH('fin.Voucher', 'LinkedVoucherId') IS NULL", sql);
            var menu = Main("119_Finance_Sales_Invoice_Menu.sql");
            Assert.Contains("/finance/vouchers/sales-invoice", menu);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), menu);
            Assert.Contains(@"Database\ProjectDB\98_Finance_Sales_Invoice.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }

        [Fact]
        public void The_receipt_page_refuses_a_receipt_saved_with_an_invoice()
        {
            var svc = Source("EncryptzBL", "Infrastructure", "Finance", "FinanceVoucherService.cs");
            Assert.Contains("fin.sp_Voucher_LinkedTo", svc);
            Assert.Contains("SalesInvoiceRules.ReceiptElsewhere", svc);
        }
    }
}
