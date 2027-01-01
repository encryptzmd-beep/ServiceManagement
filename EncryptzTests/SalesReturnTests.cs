using System.Text.RegularExpressions;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Sales Return: Credit Note with items (ProjectDB 100, MainDB 122): the rules and the scripts.</summary>
    public class SalesReturnTests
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
        private static SalesReturnDto Ret(params SalesItemDto[] items) => new()
        {
            VoucherDate = Today, PartyLedgerId = 5, NoteReason = PurchaseReturnRules.DamagedShort, Items = items.ToList(),
        };
        private static SalesItemDto Line(int item, decimal qty, decimal rate, int? source = null) => new() { ItemId = item, Qty = qty, Rate = rate, UnitId = 1, SourceItemId = source };

        [Fact]
        public void Is_a_credit_note()
        {
            Assert.Equal(7, new SalesReturnDto().VoucherTypeId);
            Assert.Equal(7, SalesReturnRules.CreditNote);
        }

        [Fact]
        public void Prepare_refuses_what_needs_no_database()
        {
            var r = Ret(Line(1, 1, 10)); r.VoucherDate = Today.AddDays(1);
            Assert.Equal("A sales return cannot be on a future date.", SalesReturnRules.Prepare(r, Today));
            r = Ret(Line(1, 1, 10)); r.NoteReason = 2;
            Assert.Equal("Choose the reason for the return.", SalesReturnRules.Prepare(r, Today));
            r = Ret(Line(1, 1, 10)); r.PartyRefDate = Today;
            Assert.Equal("Type the customer's debit note number with its date.", SalesReturnRules.Prepare(r, Today));
            r = Ret(Line(1, 1, 10)); r.PartyRefNo = "DN-7"; r.PartyRefDate = Today.AddDays(1);
            Assert.Equal("The customer's debit note date cannot be after the return date.", SalesReturnRules.Prepare(r, Today));
            r = Ret(Line(1, 1, 0));
            Assert.Equal("Line 1: type the rate (above 0).", SalesReturnRules.Prepare(r, Today));
            r = Ret(Line(1, 1, 0, source: 9));   // an invoice line takes the invoice's rate
            Assert.Null(SalesReturnRules.Prepare(r, Today));
            r = Ret(); Assert.Equal("Add at least one item.", SalesReturnRules.Prepare(r, Today));
            var a = Line(1, 1, 10); a.Serials = new() { "PM12-24A0193" };
            var b = Line(2, 1, 10); b.Serials = new() { "pm12-24a0193" };
            Assert.Equal("Serial number PM12-24A0193 is ticked twice.", SalesReturnRules.Prepare(Ret(a, b), Today));
        }

        [Fact]
        public void Prepare_drops_charges_money_received_and_due_date()
        {
            var r = Ret(Line(1, 2, 10));
            r.Charges.Add(new PurchaseChargeDto { LedgerId = 4, Amount = 100 }); r.DueDate = Today; r.ReceivedAmount = 50; r.ReceivedLedgerId = 3; r.SalesmanId = 2;
            Assert.Null(SalesReturnRules.Prepare(r, Today));
            Assert.Empty(r.Charges);
            Assert.Null(r.DueDate);
            Assert.Equal(0m, r.ReceivedAmount);
            Assert.Null(r.ReceivedLedgerId);
            Assert.Null(r.SalesmanId);
        }

        [Fact]
        public void Prepare_checks_the_bills_chosen()
        {
            var r = Ret(Line(1, 1, 10)); r.Allocations = new() { new ReturnAllocationDto { Amount = 10 } };
            Assert.Equal("Choose each bill to take it off.", SalesReturnRules.Prepare(r, Today));
            r = Ret(Line(1, 1, 10)); r.Allocations = new() { new ReturnAllocationDto { AgainstAllocationId = 3, Amount = 10.005m }, new ReturnAllocationDto { AllocType = 4, Amount = 5 } };
            Assert.Null(SalesReturnRules.Prepare(r, Today));
            Assert.Single(r.Allocations);
            Assert.Equal(10.01m, r.Allocations[0].Amount);
        }

        [Fact]
        public void An_invoice_line_keeps_the_invoices_unit_rate_discount_and_batch()
        {
            var l = Line(7, 1, 999, source: 41); l.UnitId = 3; l.BatchNo = "X";
            var src = new SalesReturnSourceLine { VoucherItemId = 41, ItemId = 7, UnitId = 1, Factor = 1, Rate = 9440, RateIncludesGst = true, DiscountPct = 5, GstRate = 18, BatchNo = "EL-2611" };
            Assert.Null(SalesReturnRules.TakeFromInvoice(l, 1, src));
            Assert.Equal(9440m, l.Rate);
            Assert.True(l.RateIncludesGst);
            Assert.Equal(5m, l.DiscountPct);
            Assert.Equal(1, l.UnitId);
            Assert.Equal("EL-2611", l.BatchNo);
            Assert.Equal("Line 2: the invoice line was not found.", SalesReturnRules.TakeFromInvoice(Line(7, 1, 1, source: 41), 2, null));
            Assert.Equal("Line 1: the item is not the one on the invoice.", SalesReturnRules.TakeFromInvoice(Line(8, 1, 1, source: 41), 1, src));
            Assert.Null(SalesReturnRules.TakeFromInvoice(Line(8, 1, 1), 1, null));   // a typed line
            var rates = SalesReturnRules.InvoiceRates(new[] { Line(7, 1, 1, source: 41), Line(8, 1, 1) }, new Dictionary<int, SalesReturnSourceLine> { [41] = src });
            Assert.Equal(new Dictionary<string, decimal> { ["0"] = 18 }, rates);
        }

        [Fact]
        public void The_return_posts_the_sale_the_other_way_round_and_balances()
        {
            var r = Ret(Line(1, 1, 10000), Line(2, 2, 300));
            Assert.Null(SalesReturnRules.Prepare(r, Today));
            var gst = new GstResultDto { TaxMode = "CGST + SGST" };
            gst.Lines.Add(new GstLineResult { Key = "0", Taxable = 10000, GstRate = 12, Cgst = 600, Sgst = 600, Charged = true });
            gst.Lines.Add(new GstLineResult { Key = "1", Taxable = 600, GstRate = 18, Cgst = 54, Sgst = 54, Charged = true });
            gst.Taxable = 10600; gst.Cgst = 654; gst.Sgst = 654; gst.Tax = 1308; gst.Gross = 11908; gst.Total = 11908;
            var (bill, posted) = SalesInvoiceRules.Apply(r, gst, gst, new decimal[2]);
            var ledger = SalesReturnRules.Reverse(posted);
            Assert.Equal(0m, SalesReturnRules.Difference(ledger, bill.Total));
            Assert.Equal("D", ledger.Single(l => l.LedgerKey == PurchaseRules.ItemsKey).DrCr);   // the sale taken back
            Assert.Equal(10600m, ledger.Single(l => l.LedgerKey == PurchaseRules.ItemsKey).Amount);
            Assert.Equal("D", ledger.Single(l => l.LedgerKey == PurchaseRules.Cgst).DrCr);       // the output tax taken back
            Assert.Equal(11908m, bill.Total);
            Assert.Equal(-3092m, SalesReturnRules.BalanceAfter(8816, bill.Total));              // the customer owes less (here, an advance)
        }

        [Fact]
        public void An_invoice_with_returns_is_not_changed_and_the_credit_note_page_sends_returns_here()
        {
            Assert.Null(SalesReturnRules.HasReturns("INV/0004", new List<GrvBillDto>()));
            Assert.Equal("INV/0004 has returns (CN/0005): cancel the return first.",
                SalesReturnRules.HasReturns("INV/0004", new List<GrvBillDto> { new() { VoucherNo = "CN/0005" } }));
            Assert.Equal("CN/0005 is a sales return: open it on Finance › Vouchers › Sales Return.", FinanceVoucherService.SalesReturnElsewhere("CN/0005"));
            Assert.Equal("Damaged / short", SalesReturnRules.ReasonName(PurchaseReturnRules.DamagedShort));
        }

        [Fact]
        public void Json_has_the_names_the_procedure_reads()
        {
            var json = SalesReturnRules.ItemsJson(new[] { new SalesItemDto { ItemId = 3, Qty = 2, UnitId = 1, Rate = 5, SourceItemId = 9, RateIncludesGst = true, Serials = { "S1" } } });
            foreach (var k in new[] { "sourceItemId", "itemId", "godownId", "qty", "unitId", "factor", "rate", "rateIncludesGst", "discountPct", "taxable", "gstRate",
                                      "cgst", "sgst", "igst", "cess", "amount", "batchNo", "lineNote", "serials" })
                Assert.Contains($"\"{k}\"", json);
            var sql = Project("100_Finance_Sales_Return.sql");
            Assert.Contains("WITH (sourceItemId INT, itemId INT, godownId INT, qty DECIMAL(18,4), unitId INT", sql);
            Assert.Contains("rateIncludesGst BIT", sql);
            Assert.Contains("againstAllocationId", sql);
        }

        [Fact]
        public void Stock_comes_back_and_the_customer_is_credited()
        {
            var sql = Project("100_Finance_Sales_Return.sql");
            Assert.Contains("x.Qty * x.Factor AS qtyIn, 0 AS qtyOut, x.CostRate AS rate", sql);   // in at the cost it went out at
            Assert.Contains("VALUES (@PartyLedgerId, NULL, 'C', @Amount)", sql);                    // the customer's credit
            Assert.Contains("r.DrCr = 'D' AND r.AllocType IN (2, 3)", sql);                          // taken off the customer's invoices
            Assert.Contains("CREATE OR ALTER PROCEDURE fin.sp_SalesInvoice_Returns", sql);
        }

        [Fact]
        public void Scripts_only_add_and_are_safe_to_re_run()
        {
            var sql = Project("100_Finance_Sales_Return.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.Contains("CREATE OR ALTER PROCEDURE fin.sp_SalesReturn_Save", sql);
            Assert.Contains("EXEC fin.sp_Stock_Write", sql);
            var menu = Main("122_Finance_Sales_Return_Menu.sql");
            Assert.Contains("/finance/vouchers/sales-return", menu);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), menu);
            Assert.Contains(@"Database\ProjectDB\100_Finance_Sales_Return.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }
    }
}
