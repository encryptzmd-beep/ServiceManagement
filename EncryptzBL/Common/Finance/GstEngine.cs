using System.Globalization;
using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>Everything the GST engine needs, read by the service (no database in the engine).</summary>
    public class GstContext
    {
        public DateTime Date { get; set; }
        /// <summary>1 outward (sales side), 2 inward (purchase side).</summary>
        public byte Side { get; set; } = GstEngine.Outward;
        public GstBranchInfo Branch { get; set; } = new();
        public GstPartyInfo? Party { get; set; }
        public string? PlaceOfSupply { get; set; }
        public bool ReverseCharge { get; set; }
        /// <summary>Setting Invoice.Rounding: 0 none, 0.5 or 1.</summary>
        public decimal Rounding { get; set; }
        public List<GstLineInput> Lines { get; set; } = new();
        public Dictionary<int, GstItemInfo> Items { get; set; } = new();
        /// <summary>The rate rows of each HSN / SAC code (by code; rows of other dates are ignored).</summary>
        public Dictionary<string, List<HsnRateDto>> Rates { get; set; } = new(StringComparer.OrdinalIgnoreCase);
    }

    /// <summary>
    /// The GST of the item lines of a voucher (F3.5), as the law and Tally do it:
    /// <list type="bullet">
    /// <item>Supplier state = the branch (outward) or the party (inward). Place of supply = as typed, else the party's state
    /// (outward; the branch's for a walk-in customer) or the branch's (inward). Same state: CGST + SGST (half each); another
    /// state, a SEZ party or abroad (96): IGST.</item>
    /// <item>The rate comes from the HSN / SAC list by the voucher date; a rate that depends on the value per unit
    /// (up to / above) is picked by the line's value; when it still has more than one rate, the line must choose.</item>
    /// <item>No tax is charged by a composition or unregistered supplier (a composition or unregistered branch issues a bill
    /// of supply), on exempt, nil-rated or non-GST items. Reverse charge: the tax is worked out but payable by the receiver
    /// and not in the invoice total.</item>
    /// <item>Tax-inclusive rates are split back so that taxable + tax = the amount typed. Tax is rounded per line to paise;
    /// the invoice total follows Invoice.Rounding (the difference goes to Round Off).</item>
    /// </list>
    /// </summary>
    public static class GstEngine
    {
        public const byte Outward = 1;
        public const byte Inward = 2;

        public const byte RegRegular = 1, RegComposition = 2, RegUnregistered = 3, RegConsumer = 4, RegSez = 5;
        public const byte Taxable = 1, Exempt = 2, NilRated = 3, NonGst = 4;
        public const byte ItcIneligible = 3;
        public const byte DocTaxInvoice = 1, DocBillOfSupply = 2;
        public const string Abroad = "96";
        public const int MaxLines = 1000;

        private static readonly Regex StateRx = new(@"^\d{2}$", RegexOptions.Compiled);

        /// <summary>01–38 (states and union territories), 97 other territory, 96 outside India.</summary>
        public static bool IsStateCode(string? code)
            => code != null && StateRx.IsMatch(code) && int.Parse(code, CultureInfo.InvariantCulture) is (>= 1 and <= 38) or 96 or 97;

        /// <summary>The state of a GSTIN (its first two digits), else the state typed.</summary>
        public static string? StateOf(string? gstin, string? stateCode)
        {
            var g = gstin?.Trim();
            if (g is { Length: >= 2 } && IsStateCode(g[..2])) return g[..2];
            var s = stateCode?.Trim();
            return IsStateCode(s) ? s : null;
        }

        /// <summary>The registration: as set, else Regular with a GSTIN and Unregistered without.</summary>
        public static byte RegOf(byte? regType, string? gstin)
            => regType is >= 1 and <= 5 ? regType.Value : string.IsNullOrWhiteSpace(gstin) ? RegUnregistered : RegRegular;

        public static decimal Paise(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);

        /// <summary>The invoice total rounded to the step (0 = no rounding).</summary>
        public static decimal RoundTotal(decimal gross, decimal step)
            => step <= 0 ? gross : Math.Round(gross / step, 0, MidpointRounding.AwayFromZero) * step;

        public static GstResultDto Compute(GstContext c)
        {
            var r = new GstResultDto();
            var date = c.Date.Date;
            var outward = c.Side != Inward;
            var branchReg = RegOf(c.Branch.RegType, c.Branch.Gstin);
            var branchState = StateOf(c.Branch.Gstin, c.Branch.StateCode);
            var partyReg = c.Party == null ? RegConsumer : RegOf(c.Party.RegType, c.Party.Gstin);
            var partyState = c.Party == null ? null : StateOf(c.Party.Gstin, c.Party.StateCode);
            var branchName = string.IsNullOrWhiteSpace(c.Branch.Name) ? "the branch" : c.Branch.Name;

            if (c.Lines.Count > MaxLines) { r.Problems.Add($"At most {MaxLines} lines in one voucher."); return r; }

            // Who charges tax on this document
            var supplierReg = outward ? branchReg : partyReg;
            var supplierCharges = supplierReg is RegRegular or RegSez;
            if (outward && branchReg is RegComposition or RegUnregistered) r.DocKind = DocBillOfSupply;
            else if (outward) r.DocKind = DocTaxInvoice;

            // States
            if (branchState == null && (branchReg != RegUnregistered || !outward))
                r.Problems.Add($"Set the state of {branchName} in Finance Settings › Branches & GST.");
            r.SupplierState = outward ? branchState : partyState ?? branchState;
            var typed = c.PlaceOfSupply?.Trim();
            if (!string.IsNullOrEmpty(typed) && !IsStateCode(typed)) r.Problems.Add($"Place of supply {typed} is not a state code.");
            r.PlaceOfSupply = !string.IsNullOrEmpty(typed) && IsStateCode(typed) ? typed
                : outward ? partyState ?? branchState : branchState;
            var sez = partyReg == RegSez;
            r.InterState = sez || r.PlaceOfSupply == Abroad || (r.SupplierState != null && r.PlaceOfSupply != null && r.SupplierState != r.PlaceOfSupply);

            // a refused line (no rate, no code …) has no tax yet: it stays out of the HSN summary
            var refused = new HashSet<GstLineResult>();
            foreach (var line in c.Lines)
            {
                var res = new GstLineResult { Key = line.Key, ItemId = line.ItemId, Qty = line.Qty };
                r.Lines.Add(res);
                var before = r.Problems.Count;
                OneLine(line, res);
                if (r.Problems.Count > before) refused.Add(res);
            }

            void OneLine(GstLineInput line, GstLineResult res)
            {
                if (!c.Items.TryGetValue(line.ItemId, out var item)) { r.Problems.Add($"Item {line.ItemId} was not found."); return; }
                res.Name = item.Name;
                res.HsnCode = item.HsnCode;
                if (line.Qty < 0 || line.Rate < 0) { r.Problems.Add($"{item.Name}: the quantity and rate cannot be below 0."); return; }

                res.Gross = Paise(line.Qty * line.Rate);
                res.Discount = line.Discount is { } d ? Paise(d) : Paise(res.Gross * (line.DiscountPercent ?? 0) / 100m);
                if (line.DiscountPercent is < 0 or > 100 || res.Discount < 0 || res.Discount > res.Gross)
                { r.Problems.Add($"{item.Name}: the discount must be between 0 and the line amount."); return; }
                var value = res.Gross - res.Discount;

                var rcm = c.ReverseCharge || line.ReverseCharge;
                res.ItcEligible = !outward && item.ItcType != ItcIneligible && branchReg == RegRegular;

                // No tax at all on these
                if (item.Taxability != Taxable)
                {
                    res.Note = item.Taxability switch { Exempt => "Exempt", NilRated => "Nil rated", _ => "Non-GST" };
                    Finish(res, value, 0, 0, false);
                    return;
                }
                if (outward && branchReg is RegComposition or RegUnregistered)
                {
                    res.Note = branchReg == RegComposition ? "No tax: composition dealer" : "No tax: the branch is not registered";
                    Finish(res, value, 0, 0, false);
                    return;
                }
                if (!outward && !supplierCharges && !rcm)
                {
                    res.Note = partyReg == RegComposition ? "No tax: composition supplier" : "No tax: unregistered supplier";
                    Finish(res, value, 0, 0, false);
                    return;
                }

                // The rate
                if (string.IsNullOrWhiteSpace(item.HsnCode)) { r.Problems.Add($"{item.Name}: give the item an HSN / SAC code (Finance › Masters › Items)."); return; }
                var rows = (c.Rates.TryGetValue(item.HsnCode, out var all) ? all : new List<HsnRateDto>())
                    .Where(x => x.FromDate.Date <= date && (x.ToDate == null || x.ToDate.Value.Date >= date)).ToList();
                var inclusive = line.RatesIncludeGst ?? item.RatesIncludeGst;
                var pick = PickRate(rows, line, value, inclusive, out var problem, item.GstRateChoice);
                if (pick == null)
                {
                    r.Problems.Add($"{item.Name}: " + (problem ?? $"HSN {item.HsnCode} has no GST rate on {date:dd-MM-yyyy}."));
                    return;
                }
                res.GstRate = pick.GstRate;
                res.CessPercent = pick.CessType is 1 or 3 ? pick.CessPercent ?? 0 : 0;
                res.CessPerUnit = pick.CessType is 2 or 3 ? pick.CessPerUnit ?? 0 : 0;
                if (!pick.IsVerified)
                {
                    res.RateNotVerified = true;
                    var w = $"HSN {item.HsnCode}: the rate {Pct(pick.GstRate)} is not verified yet.";
                    if (!r.Warnings.Contains(w)) r.Warnings.Add(w);
                }

                res.ReverseCharge = rcm;
                var charged = !rcm;   // under reverse charge the supplier does not charge it
                // An inclusive amount holds the tax only when the supplier charges it
                Split(res, value, inclusive && charged, r.InterState);
                if (rcm) res.Note = outward ? "Reverse charge: tax payable by the receiver" : "Reverse charge: tax payable by us";
                Finish(res, res.Taxable, res.Cgst + res.Sgst + res.Igst, res.Cess, charged);
            }

            // Totals
            foreach (var l in r.Lines)
            {
                r.Taxable += l.Taxable;
                if (l.Charged) { r.Cgst += l.Cgst; r.Sgst += l.Sgst; r.Igst += l.Igst; r.Cess += l.Cess; }
                else if (l.ReverseCharge) r.ReverseChargeTax += l.Cgst + l.Sgst + l.Igst + l.Cess;
            }
            r.ReverseCharge = r.Lines.Any(l => l.ReverseCharge);
            r.Tax = r.Cgst + r.Sgst + r.Igst + r.Cess;
            r.Gross = r.Taxable + r.Tax;
            r.Total = RoundTotal(r.Gross, c.Rounding);
            r.RoundOff = r.Total - r.Gross;
            r.TaxMode = r.Tax == 0 && r.ReverseChargeTax == 0 ? "No GST" : r.InterState ? "IGST" : "CGST + SGST";

            r.Hsn = r.Lines.Where(l => !string.IsNullOrEmpty(l.HsnCode) && !refused.Contains(l))
                .GroupBy(l => (l.HsnCode!, l.GstRate, l.CessPercent, l.ReverseCharge))
                .OrderBy(g => g.Key.Item1, StringComparer.Ordinal).ThenBy(g => g.Key.GstRate)
                .Select(g => new GstHsnRow
                {
                    HsnCode = g.Key.Item1, GstRate = g.Key.GstRate, CessPercent = g.Key.CessPercent, ReverseCharge = g.Key.ReverseCharge,
                    Qty = g.Sum(x => x.Qty), Taxable = g.Sum(x => x.Taxable),
                    Cgst = g.Sum(x => x.Cgst), Sgst = g.Sum(x => x.Sgst), Igst = g.Sum(x => x.Igst), Cess = g.Sum(x => x.Cess),
                }).ToList();
            return r;
        }

        /// <summary>
        /// The rate row for a line: the only rate; the one the line chose; the one whose value-per-unit condition fits;
        /// otherwise none (with the reason).
        /// </summary>
        public static HsnRateDto? PickRate(List<HsnRateDto> rows, GstLineInput line, decimal value, bool inclusive, out string? problem, decimal? itemChoice = null)
        {
            problem = null;
            if (rows.Count == 0) return null;
            if (rows.Select(x => (x.GstRate, x.CessType, x.CessPercent, x.CessPerUnit)).Distinct().Count() == 1) return rows[0];
            if ((line.GstRateChoice ?? itemChoice) is { } choice)
            {
                var chosen = rows.FirstOrDefault(x => x.GstRate == choice);
                if (chosen == null) problem = $"{Pct(choice)} is not a GST rate of this HSN on the date. Choose the rate again.";
                return chosen;
            }

            // Value per unit (without tax) against "up to" / "above"
            var conditional = rows.Where(x => x.CondType is 1 or 2 && x.CondValue != null).ToList();
            if (conditional.Count > 0 && line.Qty > 0)
            {
                foreach (var row in conditional.OrderBy(x => x.GstRate))
                {
                    var taxable = inclusive ? value / (1 + row.GstRate / 100m + (row.CessType is 1 or 3 ? row.CessPercent ?? 0 : 0) / 100m) : value;
                    var perUnit = taxable / line.Qty;
                    if (row.CondType == 1 ? perUnit <= row.CondValue : perUnit > row.CondValue) return row;
                }
            }
            var always = rows.Where(x => x.CondType == 0).ToList();
            if (always.Count == 1) return always[0];
            problem = $"HSN has more than one GST rate on the date ({string.Join(", ", rows.Select(x => Pct(x.GstRate)).Distinct())}). Choose the rate of the line.";
            return null;
        }

        /// <summary>Taxable value and tax of a line; an inclusive amount is split so that taxable + tax = the amount.</summary>
        private static void Split(GstLineResult res, decimal value, bool inclusive, bool inter)
        {
            var taxable = value;
            if (inclusive)
            {
                var cessUnits = res.Qty * res.CessPerUnit;
                taxable = Paise((value - cessUnits) / (1 + res.GstRate / 100m + res.CessPercent / 100m));
                if (taxable < 0) taxable = 0;
            }
            Tax(res, taxable, inter);
            if (inclusive)
            {
                // the paise left over go to the taxable value, so the line adds up to what was typed
                var diff = value - (res.Taxable + res.Cgst + res.Sgst + res.Igst + res.Cess);
                res.Taxable += diff;
            }
        }

        private static void Tax(GstLineResult res, decimal taxable, bool inter)
        {
            res.Taxable = taxable;
            if (inter) res.Igst = Paise(taxable * res.GstRate / 100m);
            else { res.Cgst = Paise(taxable * res.GstRate / 200m); res.Sgst = res.Cgst; }
            res.Cess = Paise(taxable * res.CessPercent / 100m + res.Qty * res.CessPerUnit);
        }

        private static void Finish(GstLineResult res, decimal taxable, decimal gst, decimal cess, bool charged)
        {
            res.Taxable = taxable;
            res.Charged = charged && gst + cess > 0;
            if (gst + cess == 0) res.ItcEligible = false;   // nothing to claim
            res.Total = taxable + (res.Charged ? gst + cess : 0);
        }

        public static string Pct(decimal rate) => rate.ToString("0.###", CultureInfo.InvariantCulture) + "%";
    }
}
