using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    /// <summary>
    /// GST overrides (ProjectDB 92): export and SEZ under LUT or with IGST, deemed export, merchant export, GST TDS, ship-to
    /// place of supply; the party ledger's "Sales to this party", overseas and UIN parties; the LUT of a branch.
    /// </summary>
    public class GstOverrideTests
    {
        private static readonly DateTime Day = new(2026, 12, 22);

        private static string Root()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "EncryptzAPI", "Database"))) dir = dir.Parent;
            return dir!.FullName;
        }
        private static string Source(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray())).Replace("\r\n", "\n");
        private static string ValidGstin(string first14) => first14 + FinanceRules.GstinCheckChar(first14);

        /// <summary>Branch in Kerala (32), regular, with or without a LUT; items: AC 18% (goods), service 18%.</summary>
        private static GstContext Ctx(GstPartyInfo? party, byte? supply = null, bool lut = true, byte side = GstEngine.Outward, decimal qty = 1, decimal rate = 100000, int item = 1)
            => new()
            {
                Date = Day, Side = side, SupplyType = supply,
                Branch = new GstBranchInfo { LocationId = 1, Name = "Koratty", Gstin = "32AAACZ1234F1Z5", RegType = 1, StateCode = "32",
                                             LutArn = lut ? "AD320426000123X" : null },
                Party = party,
                Lines = new() { new GstLineInput { ItemId = item, Qty = qty, Rate = rate, Key = "1" } },
                Items = new()
                {
                    [1] = new() { ItemId = 1, Name = "Split AC 1.5 T", Kind = 1, HsnCode = "8415" },
                    [2] = new() { ItemId = 2, Name = "AMC service", Kind = 2, HsnCode = "998719" },
                },
                Rates = new(StringComparer.OrdinalIgnoreCase)
                {
                    ["8415"] = new() { new HsnRateDto { FromDate = new DateTime(2025, 9, 22), GstRate = 18, IsVerified = true } },
                    ["998719"] = new() { new HsnRateDto { FromDate = new DateTime(2017, 7, 1), GstRate = 18, IsVerified = true } },
                },
            };

        private static GstPartyInfo Overseas() => new() { LedgerId = 5, Name = "Al Noor Trading LLC", RegType = GstEngine.RegOverseas, Country = "UAE" };
        private static GstPartyInfo Sez() => new() { LedgerId = 6, Name = "Cochin SEZ unit", Gstin = "32AABCS1234F1Z1", RegType = GstEngine.RegSez };
        private static GstPartyInfo Regular(string state = "32", bool tds = false)
            => new() { LedgerId = 7, Name = "Kerala Water Authority", Gstin = state + "AAAGK0123L1ZD", RegType = GstEngine.RegRegular, GstTds = tds };

        // ── engine ──

        [Fact]
        public void An_export_under_LUT_charges_no_IGST_and_prints_the_LUT()
        {
            var r = GstEngine.Compute(Ctx(Overseas()));
            Assert.Empty(r.Problems);
            Assert.Equal(GstEngine.SupplyExportLut, r.SupplyType);          // the default of an overseas party
            Assert.Equal("96", r.PlaceOfSupply);
            Assert.True(r.InterState);
            Assert.Equal(0m, r.Tax);
            Assert.Equal(18m, r.Lines[0].GstRate);                            // the rate is shown
            Assert.Equal(100000m, r.Total);
            Assert.Equal("6A WOPAY", r.Gstr1Table);
            Assert.Equal("Supply meant for export under LUT without payment of IGST (LUT AD320426000123X)", r.InvoiceNote);

            var none = GstEngine.Compute(Ctx(Overseas(), lut: false));
            Assert.Contains(none.Problems, p => p.StartsWith("Koratty has no LUT valid on 22-12-2026"));
        }

        [Fact]
        public void An_export_or_a_SEZ_supply_with_IGST_is_always_IGST()
        {
            var e = GstEngine.Compute(Ctx(Overseas(), GstEngine.SupplyExportIgst, lut: false));
            Assert.Empty(e.Problems);
            Assert.Equal(18000m, e.Igst);
            Assert.Equal("6A WPAY", e.Gstr1Table);

            var s = GstEngine.Compute(Ctx(Sez()));                           // a SEZ party pays IGST unless set otherwise, as before
            Assert.Equal(GstEngine.SupplySezIgst, s.SupplyType);
            Assert.Equal(18000m, s.Igst);
            Assert.Equal(0m, s.Cgst);
            Assert.Equal("6B SEZWP", s.Gstr1Table);

            var l = GstEngine.Compute(Ctx(Sez(), GstEngine.SupplySezLut));
            Assert.Equal(0m, l.Tax);
            Assert.Equal("6B SEZWOP", l.Gstr1Table);
        }

        [Fact]
        public void Deemed_and_merchant_exports_follow_their_rules()
        {
            var d = GstEngine.Compute(Ctx(Regular(), GstEngine.SupplyDeemedExport));
            Assert.Empty(d.Problems);
            Assert.Equal(9000m, d.Cgst);
            Assert.Equal("6C DE", d.Gstr1Table);
            Assert.Equal("Deemed export", d.InvoiceNote);

            var m = GstEngine.Compute(Ctx(Regular(), GstEngine.SupplyMerchantExport));
            Assert.Empty(m.Problems);
            Assert.Equal(0.1m, m.Lines[0].GstRate);
            Assert.Equal(50m, m.Cgst);
            Assert.Equal(50m, m.Sgst);
            Assert.Contains(m.Warnings, w => w.Contains("not verified"));
            Assert.Contains(GstEngine.Compute(Ctx(Regular(), GstEngine.SupplyMerchantExport, item: 2)).Problems, p => p.Contains("goods only"));
        }

        [Fact]
        public void A_TDS_party_sees_two_percent_above_the_limit()
        {
            var big = GstEngine.Compute(Ctx(Regular(tds: true), qty: 3));
            Assert.Equal(6000m, big.GstTds);                                  // 2% of 3,00,000
            Assert.Equal(354000m, big.Total);                                 // not taken off the invoice
            Assert.Contains(big.Warnings, w => w.Contains("GST TDS"));
            Assert.Equal(0m, GstEngine.Compute(Ctx(Regular(tds: true), qty: 2)).GstTds);   // 2,00,000: under the limit
            Assert.Equal(0m, GstEngine.Compute(Ctx(Regular(tds: false), qty: 3)).GstTds);
        }

        [Fact]
        public void Ship_to_decides_the_place_of_supply()
        {
            // a Tamil Nadu buyer takes delivery in Kerala: where the goods are delivered
            var c = Ctx(Regular("33"));
            c.ShipToState = "32";
            var own = GstEngine.Compute(c);
            Assert.Equal("32", own.PlaceOfSupply);
            Assert.Equal("CGST + SGST", own.TaxMode);

            // sent to the buyer's customer in Kerala on the buyer's direction: the buyer's state
            c.ShipToThirdParty = true;
            var third = GstEngine.Compute(c);
            Assert.Equal("33", third.PlaceOfSupply);
            Assert.Equal("IGST", third.TaxMode);

            // typed place of supply wins
            c.PlaceOfSupply = "29";
            Assert.Equal("29", GstEngine.Compute(c).PlaceOfSupply);
        }

        [Fact]
        public void A_supply_type_that_does_not_fit_is_refused()
        {
            Assert.Contains(GstEngine.Compute(Ctx(Overseas(), GstEngine.SupplyNormal)).Problems, p => p.Contains("outside India is an export"));
            Assert.Contains(GstEngine.Compute(Ctx(Regular(), GstEngine.SupplyExportLut)).Problems, p => p.Contains("An export is to a party outside India"));
            Assert.Contains(GstEngine.Compute(Ctx(Sez(), GstEngine.SupplyNormal)).Problems, p => p.Contains("SEZ party"));
            Assert.Contains(GstEngine.Compute(Ctx(Regular(), GstEngine.SupplySezLut)).Problems, p => p.Contains("registered as SEZ"));
            var comp = Ctx(Overseas());
            comp.Branch.RegType = GstEngine.RegComposition;
            Assert.Contains(GstEngine.Compute(comp).Problems, p => p.Contains("regular GST registration of the branch"));
            // a normal sale is as before
            var n = GstEngine.Compute(Ctx(Regular()));
            Assert.Equal(GstEngine.SupplyNormal, n.SupplyType);
            Assert.Null(n.InvoiceNote);
            Assert.Equal("B2B", n.Gstr1Table);
            Assert.Equal("B2C", GstEngine.Compute(Ctx(null)).Gstr1Table);
        }

        [Fact]
        public void A_purchase_ignores_the_supply_type()
        {
            var r = GstEngine.Compute(Ctx(Regular("33"), GstEngine.SupplyExportLut, side: GstEngine.Inward));
            Assert.Empty(r.Problems);
            Assert.Equal(GstEngine.SupplyNormal, r.SupplyType);
            Assert.Equal(18000m, r.Igst);
            Assert.Equal("", r.Gstr1Table);
        }

        // ── ledger ──

        private static LedgerDto Party() => new() { Name = "Al Noor Trading LLC", PartyRole = 1 };

        [Fact]
        public void An_unregistered_party_outside_India_is_overseas_with_a_country_and_an_export_type()
        {
            var l = Party();
            l.StateCode = "96"; l.PAN = "AAAAA1111A";
            Assert.Equal("Enter the country of a party outside India.", LedgerRules.Prepare(l, LedgerKind.Party));
            l.Country = " United Arab Emirates ";
            Assert.Contains("outside India is an export", LedgerRules.Prepare(l, LedgerKind.Party));
            l.GstSupplyType = GstEngine.SupplyExportLut;
            Assert.Null(LedgerRules.Prepare(l, LedgerKind.Party));
            Assert.Equal(7, l.GstRegType);
            Assert.Equal("96", l.StateCode);
            Assert.Equal("United Arab Emirates", l.Country);
            Assert.Null(l.PAN);
        }

        [Fact]
        public void The_supply_type_and_TDS_must_fit_the_registration()
        {
            var l = Party();
            l.GSTIN = ValidGstin("32AAAGK0123L1Z");
            l.GstSupplyType = GstEngine.SupplyDeemedExport; l.GstTds = true;
            Assert.Null(LedgerRules.Prepare(l, LedgerKind.Party));
            Assert.Null(l.Country);

            var n = Party(); n.GSTIN = ValidGstin("32AAAGK0123L1Z"); n.GstSupplyType = 1;
            Assert.Null(LedgerRules.Prepare(n, LedgerKind.Party));
            Assert.Null(n.GstSupplyType);                                     // Normal is kept as null

            var s = Party(); s.GSTIN = ValidGstin("32AABCS1234F1Z"); s.GstRegType = 5; s.GstSupplyType = GstEngine.SupplyDeemedExport;
            Assert.Contains("SEZ party", LedgerRules.Prepare(s, LedgerKind.Party));

            var u = Party(); u.StateCode = "32"; u.GstTds = true;
            Assert.Contains("deducts GST TDS", LedgerRules.Prepare(u, LedgerKind.Party));

            var uin = Party(); uin.GstRegType = 6; uin.GSTIN = "0717UNO00157UNZ";
            Assert.Null(LedgerRules.Prepare(uin, LedgerKind.Party));
            Assert.Null(uin.PAN);
            var bad = Party(); bad.GstRegType = 6; bad.GSTIN = "0717-UNO";
            Assert.Equal("A UIN has 15 letters and digits.", LedgerRules.Prepare(bad, LedgerKind.Party));
        }

        // ── branch LUT ──

        [Fact]
        public void The_branch_shows_the_LUT_valid_today_and_checks_a_new_one()
        {
            var luts = new[]
            {
                new BranchLutDto { Arn = "AD320425000999X", ValidFrom = new(2025, 4, 1), ValidTo = new(2026, 3, 31) },
                new BranchLutDto { Arn = "AD320426000123X", ValidFrom = new(2026, 4, 1), ValidTo = new(2027, 3, 31) },
            };
            Assert.Equal("AD320426000123X", BranchLutRules.Current(luts, Day)!.Arn);
            Assert.Equal("AD320425000999X", BranchLutRules.Current(luts, new DateTime(2026, 1, 10))!.Arn);
            Assert.Equal("AD320426000123X", BranchLutRules.Current(luts, new DateTime(2028, 1, 1))!.Arn);   // none valid: the latest
            Assert.Null(BranchLutRules.Current(Array.Empty<BranchLutDto>(), Day));

            Assert.Null(BranchLutRules.Problem(null, null, null, false));                                      // nothing typed
            Assert.Null(BranchLutRules.Problem("ad320427000001x", new(2027, 4, 1), new(2028, 3, 31), true));
            Assert.Contains("regular", BranchLutRules.Problem("AD320427000001X", new(2027, 4, 1), new(2028, 3, 31), false));
            Assert.Contains("dates", BranchLutRules.Problem("AD320427000001X", null, null, true));
            Assert.Contains("end before", BranchLutRules.Problem("AD320427000001X", new(2027, 4, 1), new(2027, 3, 1), true));
            Assert.Contains("one financial year", BranchLutRules.Problem("AD320427000001X", new(2027, 4, 1), new(2029, 3, 31), true));
            Assert.Contains("10 to 20", BranchLutRules.Problem("AD-1", new(2027, 4, 1), new(2028, 3, 31), true));
        }

        [Fact]
        public void The_script_only_adds()
        {
            var sql = Source("EncryptzAPI", "Database", "ProjectDB", "92_Finance_Gst_Overrides.sql");
            Assert.DoesNotMatch(@"(?im)^\s*(DROP\s+TABLE|TRUNCATE|DELETE\s+FROM)", sql);
            Assert.Contains("IF COL_LENGTH('fin.Ledger', 'GstSupplyType') IS NULL", sql);
            Assert.Contains("IF OBJECT_ID('fin.BranchLut') IS NULL", sql);
            Assert.Contains("@AsOn       DATE = NULL", sql);                  // the old callers of sp_Gst_Context still work
            Assert.Contains("92_Finance_Gst_Overrides.sql", Source("EncryptzAPI", "EncryptzAPI.csproj"));
        }
    }
}
