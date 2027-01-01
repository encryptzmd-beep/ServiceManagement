using System.Reflection;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    /// <summary>The fixes of the Finance deep test (docs/finance/TESTING-2026-12-28.md).</summary>
    public class FinanceDeepTestFixesTests
    {
        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Project(string file) => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "ProjectDB", file)).Replace("\r\n", "\n");

        /// <summary>T-shirt HSN 6109: 5% and 18% as described; 18% above a value on HSN 6403; AC one rate.</summary>
        private static GstResultDto TwoRates(IEnumerable<GstLineInput> lines, decimal? itemChoice = null) => GstEngine.Compute(new GstContext
        {
            Date = new DateTime(2026, 12, 29), Side = GstEngine.Outward, Lines = lines.ToList(),
            Branch = new GstBranchInfo { LocationId = 1, Name = "Koratty", Gstin = "32AAACZ1234F1Z5", RegType = 1, StateCode = "32" },
            Items = new()
            {
                [1] = new() { ItemId = 1, Name = "Cassette AC", HsnCode = "8415" },
                [2] = new() { ItemId = 2, Name = "Knitted jacket", HsnCode = "6109", GstRateChoice = itemChoice },
                [3] = new() { ItemId = 3, Name = "Shoes", HsnCode = "6403" },
            },
            Rates = new(StringComparer.OrdinalIgnoreCase)
            {
                ["8415"] = new() { Hsn(18) }, ["6109"] = new() { Hsn(18, 3), Hsn(5, 3) },
                ["6403"] = new() { Hsn(5, 1, 2500), Hsn(18, 2, 2500) },
            },
        });
        private static HsnRateDto Hsn(decimal rate, byte cond = 0, decimal? value = null)
            => new() { GstRate = rate, CondType = cond, CondValue = value, FromDate = new DateTime(2025, 9, 22), IsVerified = rate == 5 };

        [Fact]
        public void Issue_6_a_sales_line_with_more_than_one_gst_rate_offers_them_and_is_refused_until_one_is_chosen()
        {
            var dto = new SalesInvoiceDto { Items = { new() { ItemId = 1, Qty = 2, Rate = 50000 }, new() { ItemId = 2, Qty = 1, Rate = 3200 } } };
            var share = new decimal[2];
            var first = TwoRates(SalesInvoiceRules.GstLines(dto.Items));
            var bill = SalesInvoiceRules.Apply(dto, first, first, share).Bill;
            Assert.Equal(new[] { "Line 2: choose the GST rate of Knitted jacket (5% or 18%)." }, bill.Problems);
            Assert.Empty(dto.Items[0].GstRates);
            Assert.Equal(18m, dto.Items[0].GstRate);
            Assert.Null(dto.Items[1].GstRate);
            Assert.Equal(new[] { (5m, true), (18m, false) }, dto.Items[1].GstRates.Select(x => (x.Rate, x.IsVerified)));
            Assert.Null(dto.Items[1].GstRateAuto);

            dto.Items[1].GstRateChoice = 5;
            first = TwoRates(SalesInvoiceRules.GstLines(dto.Items));
            bill = SalesInvoiceRules.Apply(dto, first, first, share).Bill;
            Assert.Empty(bill.Problems);
            Assert.Equal((5m, 3360m), (dto.Items[1].GstRate!.Value, dto.Items[1].Amount));

            // with charges the second pass keeps the chosen rate
            var values = SalesInvoiceRules.Values(2, first);
            var second = TwoRates(SalesInvoiceRules.ChargeLines(dto.Items, first, values, new[] { 90m, 10m }));
            Assert.Empty(second.Problems);
            Assert.Equal(5m, second.Lines[1].GstRate);
        }

        [Fact]
        public void Issue_6_the_rate_of_the_item_or_of_the_value_is_told_apart_and_the_line_wins()
        {
            GstLineResult One(int item, decimal rate, decimal? choice, decimal? itemChoice = null)
                => TwoRates(new[] { new GstLineInput { Key = "0", ItemId = item, Qty = 1, Rate = rate, GstRateChoice = choice } }, itemChoice).Lines[0];
            var byItem = One(2, 3200, null, 5);
            Assert.Equal((5m, 5m, "item"), (byItem.GstRate, byItem.GstRateAuto!.Value, byItem.GstRateAutoBy));
            var line = One(2, 3200, 18, 5);
            Assert.Equal((18m, 5m, "item"), (line.GstRate, line.GstRateAuto!.Value, line.GstRateAutoBy));
            var dear = One(3, 3000, null);
            Assert.Equal((18m, 18m, "value"), (dear.GstRate, dear.GstRateAuto!.Value, dear.GstRateAutoBy));
            // a rate that is not one of the HSN any more is asked again
            Assert.True(One(2, 3200, 12, 5).NeedsRate);
        }

        [Fact]
        public void Issue_6_purchase_and_order_lines_carry_the_choice()
        {
            var items = new List<PurchaseItemDto> { new() { ItemId = 2, Qty = 2, Rate = 100, GstRateChoice = 18 } };
            var lines = PurchaseRules.GstLines(items, new[] { 200m }, new[] { 0m }, false);
            Assert.Equal(18m, lines[0].GstRateChoice);
            PurchaseRules.TakeRate(items[0], TwoRates(lines).Lines[0], TwoRates(lines).Lines[0]);
            Assert.Equal((18m, 2), (items[0].GstRate!.Value, items[0].GstRates.Count));
            Assert.Equal(5m, OrderRules.GstLines(new OrderDto { Items = { new() { ItemId = 2, Qty = 1, Rate = 1, GstRateChoice = 5 } } })[0].GstRateChoice);
        }

        [Fact]
        public void Issue_2_a_print_names_the_branch_with_its_own_address_and_gstin()
        {
            Assert.Empty(PrintBranchRules.Keys(null));
            var k = PrintBranchRules.Keys(new PrintBranchDto { LocationName = "Aluva", GSTIN = "32AABCZ1234F1ZT", GstRegType = 1, Address = "Market Road, Aluva", City = "Aluva", InvoicePin = "683101" });
            Assert.Equal(("Aluva", "Market Road, Aluva - 683101", "32AABCZ1234F1ZT", "0"), (k["Branch.Name"], k["Branch.Address"], k["Branch.GSTIN"], k["Branch.HeadOffice"]));
            Assert.Equal("1st Floor, Infopark, Koratty", PrintBranchRules.Address(new PrintBranchDto { InvoiceAddress = "1st Floor,\r\nInfopark, Koratty", Address = "Other", City = "Thrissur" }));
            Assert.Equal("MC Road, Kottayam", PrintBranchRules.Address(new PrintBranchDto { Address = "MC Road", City = "Kottayam" }));
            Assert.Equal("", PrintBranchRules.Keys(new PrintBranchDto { LocationName = "X", GSTIN = "32AABCZ1234F1ZT", GstRegType = 3 })["Branch.GSTIN"]);
        }

        [Fact]
        public void Issue_3_view_is_enough_to_open_every_voucher_page_and_a_save_still_asks_for_create()
        {
            var pages = typeof(FinanceController).Assembly.GetTypes().Where(t => t.Name.StartsWith("Finance") && t.Name.EndsWith("Controller") && t != typeof(FinanceRecurringController));
            var opens = pages.SelectMany(t => t.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
                .Where(m => m.GetCustomAttribute<Microsoft.AspNetCore.Mvc.HttpGetAttribute>()?.Template is { } p && (p == "new" || p.EndsWith("/new"))).ToList();
            Assert.True(opens.Count >= 16, "found " + opens.Count);
            Assert.All(opens, m => Assert.Equal(MenuRightKind.View, m.GetCustomAttribute<MenuRightAttribute>()!.Right));
        }

        [Fact]
        public void Issue_5_every_save_and_cancel_takes_the_same_lock_first()
        {
            var sql = Project("110_Finance_One_Lock_Order.sql");
            Assert.Contains("N'fin.Stock.' + CONVERT(NVARCHAR(12), @CompanyId)", sql);
            Assert.DoesNotMatch(new Regex(@"\bDROP\s|\bTRUNCATE\b|\bDELETE\b|\bUSE\s+\[", RegexOptions.IgnoreCase), sql);
            foreach (var p in new[] { "SalesInvoice", "SalesReturn", "Purchase", "PurchaseReturn", "Grv", "DeliveryNote", "Voucher", "StockCount" })
                foreach (var a in new[] { "Save", "Cancel" }) Assert.Contains($"(N'sp_{p}_{a}')", sql);
            // the ones that take the lock themselves
            foreach (var (file, proc) in new[] { ("108_Finance_Branch_Transfer.sql", "BranchTransfer_Save"), ("105_Finance_Godown_Transfer.sql", "GodownTransfer_Save"), ("106_Finance_Stock_Journal.sql", "StockJournal_Save") })
            {
                var text = Project(file);
                var body = text[text.IndexOf("CREATE OR ALTER PROCEDURE fin.sp_" + proc)..];
                Assert.InRange(body.IndexOf("N'fin.Stock.'") - body.IndexOf("BEGIN TRANSACTION;"), 1, 400);
            }
        }

        private static InUseRow Held(string name, decimal amount, string? unit = null) => new() { Name = name, Amount = amount, Unit = unit };

        [Fact]
        public void Issue_10_what_a_master_still_holds_is_said_before_it_is_deactivated()
        {
            Assert.Equal("", InUseRules.Text(InUseRules.Item, new List<InUseRow>()));
            Assert.Equal("It still has stock: 5 NOS in Aluva, 2.5 NOS in Koratty.", InUseRules.Text(InUseRules.Item, new[] { Held("Aluva", 5.0000m, "NOS"), Held("Koratty", 2.5m, "NOS") }));
            Assert.Equal("It still has a balance: 1,25,000.00 Dr in Aluva, 40.50 Cr in Koratty.", InUseRules.Text(InUseRules.Ledger, new[] { Held("Aluva", 125000m), Held("Koratty", -40.5m) }));
            Assert.Null(InUseRules.GodownProblem("Shop", new List<InUseRow>()));
            Assert.Equal("Shop still has stock: 1 NOS of A, 1 NOS of B, 1 NOS of C and 1 more. Move it with a Godown Transfer first.",
                InUseRules.GodownProblem("Shop", new[] { Held("A", 1, "NOS"), Held("B", 1, "NOS"), Held("C", 1, "NOS"), Held("D", 1, "NOS") }));
            // the API refuses it, whoever asks
            Assert.Contains("InUseRules.GodownProblem(", File.ReadAllText(Path.Combine(Root(), "EncryptzBL", "Infrastructure", "Finance", "FinanceGodownService.cs")));
        }

        [Fact]
        public void Issue_24_the_rate_not_verified_note_is_not_repeated_after_every_save()
            => Assert.Equal(new[] { "Compressor relay: the stock is below zero.", "The merchant export rate of 0.1% is not verified yet: confirm it with your CA." }, GstEngine.AfterSave(new[]
            {
                "HSN 8415: the rate 18% is not verified yet.", "Compressor relay: the stock is below zero.", "The merchant export rate of 0.1% is not verified yet: confirm it with your CA.",
            }));

        [Fact]
        public void Script_111_only_changes_procedures()
        {
            var sql = Project("111_Finance_Returns_Bills_In_Use.sql");
            Assert.DoesNotMatch(new Regex(@"\bDROP\s|\bTRUNCATE\b|\bUSE\s+\[|\bALTER\s+TABLE\b|\b(INSERT INTO|UPDATE|DELETE FROM)\s+(fin|dbo)\.", RegexOptions.IgnoreCase), sql);
            Assert.Contains("ISNULL(s.RateIncludesGst, x.RateIncludesGst)", sql);   // issue 28
        }
    }
}
