using System.Text.RegularExpressions;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Purchase Return: Debit Note with items (ProjectDB 97, MainDB 118): the rules and the scripts.</summary>
    public class PurchaseReturnTests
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
        private static PurchaseReturnDto Ret(params PurchaseItemDto[] items) => new()
        {
            VoucherDate = Today, PartyLedgerId = 5, NoteReason = PurchaseReturnRules.GoodsReturned, Items = items.ToList(),
        };
        private static PurchaseItemDto Line(int item, decimal qty, decimal rate, int? source = null) => new() { ItemId = item, Qty = qty, Rate = rate, UnitId = 1, SourceItemId = source };

        [Fact]
        public void Is_a_debit_note()
        {
            Assert.Equal(8, new PurchaseReturnDto().VoucherTypeId);
            Assert.Equal(8, PurchaseReturnRules.DebitNote);
        }

        [Fact]
        public void Prepare_refuses_what_needs_no_database()
        {
            var r = Ret(Line(1, 1, 10)); r.VoucherDate = Today.AddDays(1);
            Assert.Equal("A purchase return cannot be on a future date.", PurchaseReturnRules.Prepare(r, Today));
            r = Ret(Line(1, 1, 10)); r.NoteReason = null;
            Assert.Equal("Choose the reason for the return.", PurchaseReturnRules.Prepare(r, Today));
            r = Ret(Line(1, 1, 10)); r.NoteReason = 2;   // 2 / 3 are sales reasons
            Assert.Equal("Choose the reason for the return.", PurchaseReturnRules.Prepare(r, Today));
            r = Ret(Line(1, 1, 10)); r.PartyRefDate = Today;
            Assert.Equal("Type the supplier's credit note number with its date.", PurchaseReturnRules.Prepare(r, Today));
            r = Ret(Line(1, 1, 0));
            Assert.Equal("Line 1: type the rate (above 0).", PurchaseReturnRules.Prepare(r, Today));
            r = Ret(Line(1, 1, 0, source: 9));   // a bill line takes the bill's rate
            Assert.Null(PurchaseReturnRules.Prepare(r, Today));
            r = Ret(Line(1, 0, 10));
            Assert.Equal("Line 1: type the quantity.", PurchaseReturnRules.Prepare(r, Today));
            r = Ret(); Assert.Equal("Add at least one item.", PurchaseReturnRules.Prepare(r, Today));
            var a = Line(1, 1, 10); a.Serials = new() { "S1" };
            var b = Line(2, 1, 10); b.Serials = new() { "s1" };
            Assert.Equal("Serial number S1 is picked twice.", PurchaseReturnRules.Prepare(Ret(a, b), Today));
        }

        [Fact]
        public void Prepare_drops_charges_free_qty_and_due_date()
        {
            var l = Line(1, 2, 10); l.FreeQty = 1;
            var r = Ret(l); r.Charges.Add(new PurchaseChargeDto { LedgerId = 4, Amount = 100 }); r.DueDate = Today;
            Assert.Null(PurchaseReturnRules.Prepare(r, Today));
            Assert.Empty(r.Charges);
            Assert.Null(r.DueDate);
            Assert.Equal(0m, r.Items[0].FreeQty);
        }

        [Fact]
        public void Prepare_checks_the_bills_chosen()
        {
            var r = Ret(Line(1, 1, 10)); r.Allocations = new() { new ReturnAllocationDto { Amount = 10 } };
            Assert.Equal("Choose each bill to take it off.", PurchaseReturnRules.Prepare(r, Today));
            r = Ret(Line(1, 1, 10)); r.Allocations = new() { new ReturnAllocationDto { AgainstAllocationId = 3, Amount = -1 } };
            Assert.Equal("The amount taken off a bill cannot be below 0.", PurchaseReturnRules.Prepare(r, Today));
            r = Ret(Line(1, 1, 10)); r.Allocations = new() { new ReturnAllocationDto { AgainstAllocationId = 3, Amount = 10.005m }, new ReturnAllocationDto { AllocType = 4, Amount = 5 } };
            Assert.Null(PurchaseReturnRules.Prepare(r, Today));
            Assert.Single(r.Allocations);   // On account is worked out by the procedure
            Assert.Equal(10.01m, r.Allocations[0].Amount);
            Assert.Null(PurchaseReturnRules.AllocationsJson(null));   // auto: taken off the bills the lines came from
            Assert.Contains("\"againstAllocationId\":3", PurchaseReturnRules.AllocationsJson(r.Allocations));
        }

        [Fact]
        public void A_bill_line_keeps_the_bills_unit_rate_and_discount()
        {
            var l = Line(7, 2, 999, source: 41); l.UnitId = 3; l.DiscountPct = 0;
            var src = new ReturnSourceLine { VoucherItemId = 41, ItemId = 7, UnitId = 1, Factor = 1, Rate = 36900, DiscountPct = 5, GstRate = 28 };
            Assert.Null(PurchaseReturnRules.TakeFromBill(l, 1, src));
            Assert.Equal(36900m, l.Rate);
            Assert.Equal(5m, l.DiscountPct);
            Assert.Equal(1, l.UnitId);
            Assert.Equal("Line 2: the bill line was not found.", PurchaseReturnRules.TakeFromBill(Line(7, 1, 1, source: 41), 2, null));
            Assert.Equal("Line 1: the item is not the one on the bill.", PurchaseReturnRules.TakeFromBill(Line(8, 1, 1, source: 41), 1, src));
            Assert.Null(PurchaseReturnRules.TakeFromBill(Line(8, 1, 1), 1, null));   // a typed line
        }

        [Fact]
        public void Keep_bill_rates_works_the_tax_again_at_the_bills_rate()
        {
            // the HSN rate went from 28% to 18% since the bill: the return still takes back 28%
            var gst = new GstResultDto { TaxMode = "CGST + SGST", RoundingStep = 1 };
            gst.Lines.Add(new GstLineResult { Key = "0", HsnCode = "8415", Qty = 1, Taxable = 36900, GstRate = 18, Cgst = 3321, Sgst = 3321, Charged = true, ItcEligible = true });
            gst.Lines.Add(new GstLineResult { Key = "1", HsnCode = "8536", Qty = 2, Taxable = 342.5m, GstRate = 18, Cgst = 30.83m, Sgst = 30.83m, Charged = true, ItcEligible = true });
            PurchaseReturnRules.KeepBillRates(gst, new Dictionary<string, decimal> { ["0"] = 28, ["1"] = 18 });
            Assert.Equal(28m, gst.Lines[0].GstRate);
            Assert.Equal(5166m, gst.Lines[0].Cgst);
            Assert.Equal(5166m, gst.Lines[0].Sgst);
            Assert.Equal(30.83m, gst.Lines[1].Cgst);
            Assert.Equal(37242.5m, gst.Taxable);
            Assert.Equal(10393.66m, gst.Tax);
            Assert.Equal(47636m, gst.Total);
            Assert.Equal(-0.16m, gst.RoundOff);
            Assert.Equal(2, gst.Hsn.Count);
            Assert.Equal(28m, gst.Hsn.Single(h => h.HsnCode == "8415").GstRate);
        }

        [Fact]
        public void Keep_bill_rates_inter_state_goes_to_igst_and_leaves_same_rates_alone()
        {
            var gst = new GstResultDto { InterState = true, RoundingStep = 0, Total = 1180, Gross = 1180 };
            gst.Lines.Add(new GstLineResult { Key = "0", Taxable = 1000, GstRate = 18, Igst = 180, Charged = true });
            PurchaseReturnRules.KeepBillRates(gst, new Dictionary<string, decimal> { ["0"] = 18 });
            Assert.Equal(1180m, gst.Total);
            Assert.Empty(gst.Hsn);   // nothing worked out again
            PurchaseReturnRules.KeepBillRates(gst, new Dictionary<string, decimal> { ["0"] = 12 });
            Assert.Equal(120m, gst.Lines[0].Igst);
            Assert.Equal(1120m, gst.Total);
        }

        [Fact]
        public void The_return_posts_the_purchase_the_other_way_round_and_balances()
        {
            var r = Ret(Line(1, 1, 5000), Line(2, 1, 1000));
            Assert.Null(PurchaseReturnRules.Prepare(r, Today));
            var values = new List<decimal> { 5000m, 1000m };
            var none = new decimal[2];
            var gst = new GstResultDto { TaxMode = "CGST + SGST" };
            gst.Lines.Add(new GstLineResult { Key = "0", Taxable = 5000, GstRate = 5, Igst = 250, ReverseCharge = true, ItcEligible = true });
            gst.Lines.Add(new GstLineResult { Key = "1", Taxable = 1000, GstRate = 18, Cgst = 90, Sgst = 90, Charged = true, ItcEligible = true });
            gst.Taxable = 6000; gst.Cgst = 90; gst.Sgst = 90; gst.Tax = 180; gst.ReverseChargeTax = 250; gst.Gross = 6180; gst.Total = 6180;
            var (bill, posted) = PurchaseRules.Apply(r, gst, values, none, none, new[] { false, false });
            var ledger = PurchaseReturnRules.Reverse(posted);
            Assert.Equal(0m, PurchaseReturnRules.Difference(ledger, bill.Total));
            Assert.Equal("C", ledger.Single(l => l.LedgerKey == PurchaseRules.ItemsKey).DrCr);
            Assert.Equal("C", ledger.Single(l => l.LedgerKey == PurchaseRules.Cgst).DrCr);
            Assert.Equal("C", ledger.Single(l => l.LedgerKey == PurchaseRules.Igst).DrCr);                 // the RCM credit taken back
            Assert.Equal("D", ledger.Single(l => l.LedgerKey == PurchaseRules.RcmPayable).DrCr);           // and the payable
            Assert.Equal(6180m, bill.Total);
        }

        [Fact]
        public void A_bill_with_returns_is_not_changed()
        {
            Assert.Null(PurchaseReturnRules.HasReturns("PI/0009", new List<GrvBillDto>()));
            Assert.Equal("PI/0009 has returns (DN/0007, DN/0008): cancel the return first.",
                PurchaseReturnRules.HasReturns("PI/0009", new List<GrvBillDto> { new() { VoucherNo = "DN/0007" }, new() { VoucherNo = "DN/0008" } }));
            Assert.Equal("DN/0007 is a purchase return: open it on Finance › Vouchers › Purchase Return.", FinanceVoucherService.PurchaseReturnElsewhere("DN/0007"));
            Assert.Equal(new[] { "Goods returned", "Damaged / short", "Wrong item", "Other" }, PurchaseReturnRules.Reasons.Select(x => PurchaseReturnRules.ReasonName(x)));
        }

        [Fact]
        public void Json_has_the_names_the_procedure_reads()
        {
            var json = PurchaseReturnRules.ItemsJson(new[] { new PurchaseItemDto { ItemId = 3, Qty = 2, UnitId = 1, Rate = 5, SourceItemId = 9, ExpiryDate = new DateTime(2027, 6, 30), Serials = { "S1" } } });
            foreach (var k in new[] { "sourceItemId", "itemId", "godownId", "qty", "unitId", "factor", "rate", "discountPct", "taxable", "gstRate",
                                      "cgst", "sgst", "igst", "cess", "amount", "batchNo", "expiryDate", "lineNote", "serials" })
                Assert.Contains($"\"{k}\"", json);
            var sql = Project("97_Finance_Purchase_Return.sql");
            Assert.Contains("WITH (sourceItemId INT, itemId INT, godownId INT, qty DECIMAL(18,4), unitId INT", sql);
            Assert.Contains("againstAllocationId", sql);
        }

        [Fact]
        public void Scripts_only_add_and_are_safe_to_re_run()
        {
            var sql = Project("97_Finance_Purchase_Return.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s+(TABLE\s+(?!#)|COLUMN\b)", RegexOptions.IgnoreCase), sql);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            Assert.Contains("CREATE OR ALTER PROCEDURE fin.sp_PurchaseReturn_Save", sql);
            Assert.Contains("EXEC fin.sp_Stock_Write", sql);
            var menu = Main("118_Finance_Purchase_Return_Menu.sql");
            Assert.Contains("/finance/vouchers/purchase-return", menu);
            Assert.DoesNotMatch(new Regex(@"\bUSE\s+\[", RegexOptions.IgnoreCase), menu);
            Assert.Contains(@"Database\ProjectDB\97_Finance_Purchase_Return.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }
    }
}
