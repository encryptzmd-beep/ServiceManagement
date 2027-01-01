using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    /// <summary>
    /// The GST engine (F3.5): CGST + SGST or IGST by place of supply, registration of branch and party, reverse charge,
    /// composition, exempt items, cess, tax-inclusive rates, rates by date and by value per unit, rounding, HSN summary.
    /// </summary>
    public class GstEngineTests
    {
        private static readonly DateTime Day = new(2026, 12, 22);

        private static HsnRateDto Rate(decimal gst, DateTime? from = null, DateTime? to = null, byte cond = 0, decimal? condValue = null,
            byte cessType = 0, decimal? cessPct = null, decimal? cessUnit = null, bool verified = true)
            => new() { FromDate = from ?? new DateTime(2017, 7, 1), ToDate = to, GstRate = gst, CondType = cond, CondValue = condValue,
                       CessType = cessType, CessPercent = cessPct, CessPerUnit = cessUnit, IsVerified = verified };

        /// <summary>Branch in Kerala (32), regular; items: AC 18%, fan 18% inclusive, rice exempt, shirt 5% / 18% by value, car with cess, GTA service.</summary>
        private static GstContext Ctx(byte side = GstEngine.Outward, GstPartyInfo? party = null, params GstLineInput[] lines) => new()
        {
            Date = Day, Side = side,
            Branch = new GstBranchInfo { LocationId = 1, Name = "Koratty", Gstin = "32AAACZ1234F1Z5", RegType = 1, StateCode = "32" },
            Party = party,
            Lines = lines.ToList(),
            Items = new()
            {
                [1] = new() { ItemId = 1, Name = "Split AC 1.5 T", HsnCode = "8415" },
                [2] = new() { ItemId = 2, Name = "Ceiling fan", HsnCode = "8414", RatesIncludeGst = true },
                [3] = new() { ItemId = 3, Name = "Rice", HsnCode = "1006", Taxability = GstEngine.Exempt },
                [4] = new() { ItemId = 4, Name = "Shirt", HsnCode = "6205" },
                [5] = new() { ItemId = 5, Name = "Car", HsnCode = "8703" },
                [6] = new() { ItemId = 6, Name = "Goods transport", Kind = 2, HsnCode = "996511" },
                [7] = new() { ItemId = 7, Name = "Staff canteen meals", HsnCode = "996331", ItcType = GstEngine.ItcIneligible },
                [8] = new() { ItemId = 8, Name = "No code item" },
            },
            Rates = new(StringComparer.OrdinalIgnoreCase)
            {
                ["8415"] = new() { Rate(28, to: new DateTime(2025, 9, 21)), Rate(18, from: new DateTime(2025, 9, 22)) },
                ["8414"] = new() { Rate(18) },
                ["1006"] = new() { Rate(0) },
                ["6205"] = new() { Rate(5, cond: 1, condValue: 2500), Rate(18, cond: 2, condValue: 2500) },
                ["8703"] = new() { Rate(28, cessType: 1, cessPct: 22) },
                ["996511"] = new() { Rate(5, verified: false) },
                ["996331"] = new() { Rate(5) },
            },
        };

        private static GstPartyInfo Party(string? gstin, byte? reg = null, string? state = null)
            => new() { LedgerId = 9, Name = "Party", Gstin = gstin, RegType = reg, StateCode = state };

        private static GstLineInput Line(int item, decimal qty, decimal rate, string? key = null)
            => new() { ItemId = item, Qty = qty, Rate = rate, Key = key ?? item.ToString() };

        [Fact]
        public void Same_state_sale_is_cgst_and_sgst_half_each()
        {
            var r = GstEngine.Compute(Ctx(party: Party("32AABCT1111A1Z1"), lines: Line(1, 2, 40000)));
            Assert.Empty(r.Problems);
            Assert.False(r.InterState);
            Assert.Equal("CGST + SGST", r.TaxMode);
            Assert.Equal(GstEngine.DocTaxInvoice, r.DocKind);
            var l = r.Lines[0];
            Assert.Equal(80000m, l.Taxable);
            Assert.Equal(18m, l.GstRate);              // the rate of the date (28% until 21-09-2025)
            Assert.Equal(7200m, l.Cgst);
            Assert.Equal(7200m, l.Sgst);
            Assert.Equal(0m, l.Igst);
            Assert.Equal(94400m, r.Total);
        }

        [Fact]
        public void Other_state_sez_and_abroad_are_igst()
        {
            var other = GstEngine.Compute(Ctx(party: Party("29AABCT1111A1Z1"), lines: Line(1, 1, 10000)));
            Assert.True(other.InterState);
            Assert.Equal("IGST", other.TaxMode);
            Assert.Equal(1800m, other.Igst);
            Assert.Equal(0m, other.Cgst);
            Assert.Equal("29", other.PlaceOfSupply);

            var sez = GstEngine.Compute(Ctx(party: Party("32AABCT1111A1Z1", GstEngine.RegSez), lines: Line(1, 1, 10000)));
            Assert.True(sez.InterState);
            Assert.Equal(1800m, sez.Igst);

            var typed = GstEngine.Compute(Ctx(party: Party("32AABCT1111A1Z1"), lines: Line(1, 1, 10000)).With(c => c.PlaceOfSupply = "96"));
            Assert.True(typed.InterState);

            var bad = GstEngine.Compute(Ctx(lines: Line(1, 1, 100)).With(c => c.PlaceOfSupply = "77"));
            Assert.Contains(bad.Problems, p => p.Contains("not a state code"));
        }

        [Fact]
        public void Walk_in_customer_takes_the_branch_state_and_a_state_from_the_address_counts()
        {
            var walkIn = GstEngine.Compute(Ctx(lines: Line(1, 1, 1000)));
            Assert.Equal("32", walkIn.PlaceOfSupply);
            Assert.False(walkIn.InterState);

            var unregisteredOtherState = GstEngine.Compute(Ctx(party: Party(null, state: "33"), lines: Line(1, 1, 1000)));
            Assert.Equal("33", unregisteredOtherState.PlaceOfSupply);
            Assert.Equal(180m, unregisteredOtherState.Igst);
        }

        [Fact]
        public void Composition_or_unregistered_branch_issues_a_bill_of_supply_without_tax()
        {
            var c = Ctx(party: Party("32AABCT1111A1Z1"), lines: Line(1, 1, 1000));
            c.Branch.RegType = GstEngine.RegComposition;
            var r = GstEngine.Compute(c);
            Assert.Equal(GstEngine.DocBillOfSupply, r.DocKind);
            Assert.Equal(0m, r.Tax);
            Assert.Equal(1000m, r.Total);
            Assert.Equal("No GST", r.TaxMode);
            Assert.Contains("composition", r.Lines[0].Note);

            c.Branch.RegType = null;
            c.Branch.Gstin = null;   // no GSTIN = unregistered
            Assert.Equal(GstEngine.DocBillOfSupply, GstEngine.Compute(c).DocKind);
        }

        [Fact]
        public void Purchase_from_composition_or_unregistered_supplier_has_no_tax()
        {
            var comp = GstEngine.Compute(Ctx(GstEngine.Inward, Party("32AABCT1111A1Z1", GstEngine.RegComposition), Line(1, 1, 1000)));
            Assert.Equal(0m, comp.Tax);
            Assert.Equal(0, comp.DocKind);
            Assert.False(comp.Lines[0].ItcEligible);
            Assert.Contains("composition supplier", comp.Lines[0].Note);

            var unreg = GstEngine.Compute(Ctx(GstEngine.Inward, Party(null, state: "32"), Line(1, 1, 1000)));
            Assert.Equal(0m, unreg.Tax);
            Assert.Contains("unregistered supplier", unreg.Lines[0].Note);
        }

        [Fact]
        public void Purchase_from_another_state_is_igst_with_input_credit_except_ineligible_items()
        {
            var r = GstEngine.Compute(Ctx(GstEngine.Inward, Party("29AABCT1111A1Z1"), Line(1, 1, 1000), Line(7, 10, 100)));
            Assert.True(r.InterState);
            Assert.Equal("29", r.SupplierState);
            Assert.Equal("32", r.PlaceOfSupply);
            Assert.Equal(180m + 50m, r.Igst);
            Assert.True(r.Lines[0].ItcEligible);
            Assert.False(r.Lines[1].ItcEligible);     // ineligible credit: the tax is a cost

            var c = Ctx(GstEngine.Inward, Party("29AABCT1111A1Z1"), Line(1, 1, 1000));
            c.Branch.RegType = GstEngine.RegComposition;
            Assert.False(GstEngine.Compute(c).Lines[0].ItcEligible);   // a composition branch takes no credit
        }

        [Fact]
        public void Reverse_charge_works_out_the_tax_but_keeps_it_out_of_the_invoice_total()
        {
            var line = Line(6, 1, 10000);
            line.ReverseCharge = true;
            var r = GstEngine.Compute(Ctx(GstEngine.Inward, Party(null, state: "32"), line));
            Assert.True(r.ReverseCharge);
            var l = r.Lines[0];
            Assert.True(l.ReverseCharge);
            Assert.False(l.Charged);
            Assert.Equal(250m, l.Cgst);
            Assert.Equal(250m, l.Sgst);
            Assert.True(l.ItcEligible);
            Assert.Equal(0m, r.Tax);
            Assert.Equal(500m, r.ReverseChargeTax);
            Assert.Equal(10000m, r.Total);
            Assert.Contains(r.Warnings, w => w.Contains("not verified"));

            var whole = Ctx(GstEngine.Outward, Party("32AABCT1111A1Z1"), Line(6, 1, 10000));
            whole.ReverseCharge = true;
            var o = GstEngine.Compute(whole);
            Assert.Equal(500m, o.ReverseChargeTax);
            Assert.Equal(10000m, o.Total);
            Assert.Equal("Reverse charge: tax payable by the receiver", o.Lines[0].Note);
            Assert.Single(o.Hsn);
            Assert.True(o.Hsn[0].ReverseCharge);
        }

        [Fact]
        public void Exempt_items_and_missing_codes()
        {
            var r = GstEngine.Compute(Ctx(lines: new[] { Line(3, 10, 50), Line(8, 1, 100) }));
            Assert.Equal("Exempt", r.Lines[0].Note);
            Assert.Equal(500m, r.Lines[0].Total);
            Assert.Contains(r.Problems, p => p.StartsWith("No code item: give the item an HSN / SAC code"));
            Assert.DoesNotContain(r.Hsn, h => h.HsnCode == "" || h.Taxable == 0 && h.GstRate == 0 && h.HsnCode != "1006");
            Assert.Equal(new[] { "1006" }, r.Hsn.Select(h => h.HsnCode).ToArray());   // the refused line is not in the summary

            var unknown = GstEngine.Compute(Ctx(lines: Line(99, 1, 1)));
            Assert.Contains("Item 99 was not found.", unknown.Problems);
        }

        [Fact]
        public void Inclusive_rate_splits_back_to_exactly_the_amount_typed()
        {
            var r = GstEngine.Compute(Ctx(lines: Line(2, 3, 2999)));
            var l = r.Lines[0];
            Assert.Equal(8997m, l.Taxable + l.Cgst + l.Sgst);
            Assert.Equal(7624.58m, l.Taxable);
            Assert.Equal(686.21m, l.Cgst);
            Assert.Equal(8997m, r.Total);

            var asExclusive = Line(2, 3, 2999);
            asExclusive.RatesIncludeGst = false;
            Assert.Equal(8997m, GstEngine.Compute(Ctx(lines: asExclusive)).Lines[0].Taxable);
        }

        [Fact]
        public void Rate_by_value_per_unit_and_a_rate_chosen_on_the_line()
        {
            var cheap = GstEngine.Compute(Ctx(lines: Line(4, 4, 999)));
            Assert.Equal(5m, cheap.Lines[0].GstRate);
            var dear = GstEngine.Compute(Ctx(lines: Line(4, 1, 2600)));
            Assert.Equal(18m, dear.Lines[0].GstRate);

            // inclusive: 2,600 with tax is 2,476 at 5%, so 5% applies
            var incl = Line(4, 1, 2600);
            incl.RatesIncludeGst = true;
            Assert.Equal(5m, GstEngine.Compute(Ctx(lines: incl)).Lines[0].GstRate);

            // a discount lowers the value per unit
            var disc = Line(4, 1, 3000);
            disc.DiscountPercent = 20;
            var d = GstEngine.Compute(Ctx(lines: disc)).Lines[0];
            Assert.Equal(600m, d.Discount);
            Assert.Equal(2400m, d.Taxable);
            Assert.Equal(5m, d.GstRate);

            var c = Ctx(lines: Line(4, 1, 100));
            c.Rates["6205"] = new() { Rate(5, cond: 3), Rate(12, cond: 3) };
            var undecided = GstEngine.Compute(c);
            Assert.Contains(undecided.Problems, p => p == "Line 5: choose the GST rate of Shirt (5% or 12%).");
            Assert.Empty(undecided.Hsn);
            c.Lines[0].GstRateChoice = 12;
            Assert.Equal(12m, GstEngine.Compute(c).Lines[0].GstRate);
            c.Lines[0].GstRateChoice = 40;
            Assert.Contains(GstEngine.Compute(c).Problems, p => p == "Line 5: choose the GST rate of Shirt (5% or 12%).");

            // the rate chosen once on the item; the line still wins
            c.Lines[0].GstRateChoice = null;
            c.Items[4].GstRateChoice = 5;
            Assert.Equal(5m, GstEngine.Compute(c).Lines[0].GstRate);
            c.Lines[0].GstRateChoice = 12;
            Assert.Equal(12m, GstEngine.Compute(c).Lines[0].GstRate);
            // a choice on an item whose HSN has one rate is not needed and not used
            var one = Ctx(lines: Line(1, 1, 100));
            one.Items[1].GstRateChoice = 5;
            Assert.Equal(18m, GstEngine.Compute(one).Lines[0].GstRate);
        }

        [Fact]
        public void No_rate_on_the_date_is_refused()
        {
            var c = Ctx(lines: Line(1, 1, 100));
            c.Date = new DateTime(2017, 6, 30);
            Assert.Contains(GstEngine.Compute(c).Problems, p => p.Contains("has no GST rate on 30-06-2017"));
            c.Date = new DateTime(2025, 9, 21);
            Assert.Equal(28m, GstEngine.Compute(c).Lines[0].GstRate);
        }

        [Fact]
        public void Cess_by_percent_and_per_unit()
        {
            var r = GstEngine.Compute(Ctx(lines: Line(5, 1, 500000)));
            Assert.Equal(70000m, r.Lines[0].Cgst);
            Assert.Equal(110000m, r.Lines[0].Cess);
            Assert.Equal(500000m + 140000m + 110000m, r.Total);

            var c = Ctx(lines: Line(5, 10, 100));
            c.Rates["8703"] = new() { Rate(28, cessType: 3, cessPct: 5, cessUnit: 4.17m) };
            var l = GstEngine.Compute(c).Lines[0];
            Assert.Equal(Math.Round(1000m * 0.05m + 41.7m, 2), l.Cess);
        }

        [Fact]
        public void Invoice_rounding_and_round_off()
        {
            var c = Ctx(lines: Line(1, 1, 99.99m));    // 99.99 + 9.00 + 9.00 = 117.99
            Assert.Equal(117.99m, GstEngine.Compute(c).Total);
            c.Rounding = 1;
            var r = GstEngine.Compute(c);
            Assert.Equal(118m, r.Total);
            Assert.Equal(0.01m, r.RoundOff);
            c.Rounding = 0.5m;
            Assert.Equal(118m, GstEngine.Compute(c).Total);
        }

        [Fact]
        public void Hsn_summary_groups_by_code_and_rate()
        {
            var r = GstEngine.Compute(Ctx(lines: new[] { Line(1, 1, 1000, "a"), Line(1, 2, 500, "b"), Line(4, 1, 100, "c"), Line(4, 1, 3000, "d") }));
            Assert.Equal(3, r.Hsn.Count);
            var ac = r.Hsn.Single(h => h.HsnCode == "8415");
            Assert.Equal(3m, ac.Qty);
            Assert.Equal(2000m, ac.Taxable);
            Assert.Equal(180m, ac.Cgst);
            Assert.Equal(new[] { 5m, 18m }, r.Hsn.Where(h => h.HsnCode == "6205").Select(h => h.GstRate).ToArray());
            Assert.Equal(r.Taxable, r.Hsn.Sum(h => h.Taxable));
        }

        [Fact]
        public void Wrong_lines_and_a_branch_without_a_state_are_refused()
        {
            var bad = Line(1, 1, 100);
            bad.Discount = 150;
            Assert.Contains(GstEngine.Compute(Ctx(lines: bad)).Problems, p => p.Contains("discount"));
            Assert.Contains(GstEngine.Compute(Ctx(lines: Line(1, -1, 100))).Problems, p => p.Contains("below 0"));

            var c = Ctx(lines: Line(1, 1, 100));
            c.Branch.Gstin = null;
            c.Branch.StateCode = null;
            c.Branch.RegType = GstEngine.RegRegular;
            Assert.Contains(GstEngine.Compute(c).Problems, p => p.Contains("Set the state of Koratty"));
        }

        // ── the rate chosen on an item (Items page) ──

        [Fact]
        public void Item_rate_options_only_when_the_code_has_more_than_one_rate()
        {
            Assert.Empty(ItemRules.GstOptions(new[] { Rate(18) }));
            var opts = ItemRules.GstOptions(new[]
            {
                new HsnRateDto { GstRate = 18, CondType = 3, CondText = "As described in 9/2025-CT(R) Sch II S.No 387", IsVerified = false },
                new HsnRateDto { GstRate = 5, CondType = 3, CondText = "As described in 9/2025-CT(R) Sch I S.No 437", IsVerified = true },
                Rate(5, cond: 1, condValue: 2500),
            });
            Assert.Equal(new[] { 5m, 18m }, opts.Select(o => o.Rate).ToArray());
            Assert.Equal("As described in 9/2025-CT(R) Sch I S.No 437; value up to 2500 per unit", opts[0].Text);
            Assert.False(opts[1].IsVerified);
        }

        [Fact]
        public void Item_rate_choice_must_be_a_rate_of_today_and_is_dropped_when_not_needed()
        {
            var opts = new List<ItemGstOptionDto> { new() { Rate = 5 }, new() { Rate = 18 } };
            var dto = new ItemDto { HsnCode = "8536", Taxability = 1, GstRateChoice = 12 };
            Assert.Equal("12% is not a GST rate of HSN 8536 today. Choose one of 5%, 18%.", ItemRules.RateChoiceProblem(dto, opts));
            dto.GstRateChoice = 18;
            Assert.Null(ItemRules.RateChoiceProblem(dto, opts));
            Assert.Equal(18m, dto.GstRateChoice);
            dto.GstRateChoice = null;
            Assert.Null(ItemRules.RateChoiceProblem(dto, opts));   // not chosen is allowed: vouchers ask

            var single = new ItemDto { HsnCode = "8415", Taxability = 1, GstRateChoice = 5 };
            Assert.Null(ItemRules.RateChoiceProblem(single, new()));
            Assert.Null(single.GstRateChoice);
            var exempt = new ItemDto { HsnCode = "8536", Taxability = 2, GstRateChoice = 5 };
            Assert.Null(ItemRules.RateChoiceProblem(exempt, opts));
            Assert.Null(exempt.GstRateChoice);
        }

        [Fact]
        public void Item_history_shows_the_rate_choice()
        {
            var old = new ItemDto { Name = "Compressor relay", HsnCode = "8536", Taxability = 1 };
            var now = new ItemDto { Name = "Compressor relay", HsnCode = "8536", Taxability = 1, GstRateChoice = 18 };
            Assert.Contains("GST rate", ItemRules.Changes(old, now, _ => "NOS"));
            Assert.Contains("18%", ItemRules.Changes(old, now, _ => "NOS"));
        }

        // ── scripts and API ──

        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }

        private static string Sql(string folder, string file) => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", folder, file));

        [Fact]
        public void The_scripts_only_add_and_can_run_again()
        {
            var project = Sql("ProjectDB", "89_Finance_Gst_Engine.sql");
            var main = Sql("MainDB", "113_Hsn_Rates_On.sql");
            foreach (var sql in new[] { project, main })
            {
                Assert.DoesNotMatch(@"(?im)^\s*(DROP\s+TABLE\s+(?!#)|TRUNCATE|DELETE\s+FROM\s+dbo\.|ALTER\s+TABLE\s+\w+\.\w+\s+(DROP|ALTER\s+COLUMN))", sql);
                Assert.DoesNotMatch(@"(?im)^\s*USE\s+", sql);
            }
            Assert.Contains("IF OBJECT_ID('fin.VoucherGst') IS NULL", project);
            Assert.Contains("IF COL_LENGTH('fin.Voucher', 'PlaceOfSupply') IS NULL", project);
            Assert.Contains("IF COL_LENGTH('fin.Item', 'GstRateChoice') IS NULL", project);
            Assert.Contains("CREATE OR ALTER PROCEDURE dbo.sp_Hsn_RatesOn", main);
            Assert.Contains("CREATE OR ALTER PROCEDURE fin.sp_Hsn_RatesOn", project);
        }

        [Fact]
        public void Preview_is_for_finance_users_and_saves_nothing()
        {
            var t = typeof(EncryptzAPI.Controllers.FinanceGstController);
            Assert.Equal("ACCOUNTS", ((EncryptzAPI.Middleware.AppModuleAttribute)Attribute.GetCustomAttribute(t, typeof(EncryptzAPI.Middleware.AppModuleAttribute))!).ModuleKey);
            Assert.NotNull(Attribute.GetCustomAttribute(t, typeof(Microsoft.AspNetCore.Authorization.AuthorizeAttribute)));
            Assert.Single(t.GetMethods().Where(m => m.GetCustomAttributes(typeof(Microsoft.AspNetCore.Mvc.HttpPostAttribute), false).Length > 0));
        }

        [Theory]
        [InlineData("32", true)]
        [InlineData("01", true)]
        [InlineData("38", true)]
        [InlineData("97", true)]
        [InlineData("96", true)]
        [InlineData("39", false)]
        [InlineData("00", false)]
        [InlineData("3", false)]
        [InlineData(null, false)]
        public void State_codes(string? code, bool ok) => Assert.Equal(ok, GstEngine.IsStateCode(code));

        [Fact]
        public void State_and_registration_from_the_gstin()
        {
            Assert.Equal("29", GstEngine.StateOf("29AABCT1111A1Z1", "32"));
            Assert.Equal("32", GstEngine.StateOf(null, "32"));
            Assert.Null(GstEngine.StateOf(null, null));
            Assert.Equal(GstEngine.RegRegular, GstEngine.RegOf(null, "29AABCT1111A1Z1"));
            Assert.Equal(GstEngine.RegUnregistered, GstEngine.RegOf(null, null));
            Assert.Equal(GstEngine.RegSez, GstEngine.RegOf(5, null));
        }
    }

    internal static class GstContextTestExtensions
    {
        public static GstContext With(this GstContext c, Action<GstContext> change) { change(c); return c; }
    }
}
