using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>HSN Summary (page 54): sales as GSTR-1 places them, purchases with the tax of GSTR-3B, by code, rate and unit. No database here.</summary>
    public static class HsnSummaryRules
    {
        public const string Service = "NA", NoUnit = "OTH";
        public const int MostMonths = 24;

        /// <summary>An item line, minus on a return. Taxed: the item is taxable (so a line without tax is worth a look).</summary>
        public sealed record Line(int VoucherId, int VoucherTypeId, int? TransferId, int LocationId, string BranchName, string VoucherNo, DateTime VoucherDate, string? RefNo, string? PartyName, string? Gstin,
            bool Registered, int ItemId, string ItemName, string Code, decimal Rate, string Uqc, bool Rcm, bool Taxed, decimal Qty, decimal Taxable, decimal Igst, decimal Cgst, decimal Sgst, decimal Cess);

        private static string Unit(string code, string? uqc) => code.StartsWith("99") ? Service : string.IsNullOrWhiteSpace(uqc) ? NoUnit : uqc.Trim();

        public static IEnumerable<Line> Sales(IEnumerable<Gstr1Rules.Placed> rows) => rows.Select(r =>
        {
            var (d, l, s, code) = (r.Doc, r.Line, r.Sign, r.Line.HsnCode?.Trim() ?? "");
            var unit = Unit(code, l.Uqc);
            return new Line(d.VoucherId, d.VoucherTypeId, d.TransferId, d.LocationId, d.BranchName, d.VoucherNo, d.VoucherDate, null, d.PartyName, d.Gstin, Gstr1Rules.B2bInHsn(d), l.ItemId, l.ItemName,
                code, r.Rate, unit, false, l.Taxability == GstEngine.Taxable, unit == Service ? 0 : s * l.Qty, s * l.Taxable, s * l.Igst, s * l.Cgst, s * l.Sgst, s * l.Cess);
        });

        /// <summary>A bill without tax (unregistered or composition supplier, exempt goods) is at 0%, whatever the rate of the item.</summary>
        public static IEnumerable<Line> Purchases(IEnumerable<HsnInwardRow> rows) => rows.Select(r =>
        {
            var (s, code) = (r.Kind == 2 ? -1 : 1, r.HsnCode?.Trim() ?? "");
            var unit = Unit(code, r.Uqc);
            var taxed = r.IsReverseCharge || r.Igst != 0 || r.Cgst != 0 || r.Sgst != 0 || r.Cess != 0;
            return new Line(r.VoucherId, r.VoucherTypeId, r.TransferId, r.LocationId, r.BranchName, r.VoucherNo, r.VoucherDate, r.PartyRefNo, r.PartyName, r.Gstin, !string.IsNullOrWhiteSpace(r.Gstin), r.ItemId, r.ItemName,
                code, taxed ? r.GstRate : 0, unit, r.IsReverseCharge, r.Taxability == GstEngine.Taxable, unit == Service ? 0 : s * r.Qty, s * r.Taxable, s * r.Igst, s * r.Cgst, s * r.Sgst, s * r.Cess);
        });

        public static bool DigitsRight(int digits) => digits is 0 or 4 or 6;
        /// <summary>The first 4 or 6 digits; 0 = the whole code.</summary>
        public static string Short(string code, int digits) => digits > 0 && code.Length > digits ? code[..digits] : code;

        private static T Sum<T>(T f, IEnumerable<Line> rows) where T : Gstr1FiguresDto
        {
            foreach (var r in rows) { f.Taxable += r.Taxable; f.Igst += r.Igst; f.Cgst += r.Cgst; f.Sgst += r.Sgst; f.Cess += r.Cess; }
            return f;
        }

        /// <summary>A row for each code, rate and unit; items without a code first.</summary>
        public static List<HsnSummaryRowDto> Rows(IEnumerable<Line> lines, int digits, bool split, IReadOnlyDictionary<string, string>? names = null)
            => lines.GroupBy(l => (Reg: split ? l.Registered : (bool?)null, Code: Short(l.Code, digits), l.Rate, l.Uqc, l.Rcm))
                .OrderByDescending(g => g.Key.Reg).ThenBy(g => g.Key.Code, StringComparer.Ordinal).ThenBy(g => g.Key.Rate).ThenBy(g => g.Key.Uqc, StringComparer.Ordinal).ThenBy(g => g.Key.Rcm)
                .Select(g => Sum(new HsnSummaryRowDto
                {
                    Registered = g.Key.Reg, HsnCode = g.Key.Code, Rate = g.Key.Rate, Uqc = g.Key.Uqc, ReverseCharge = g.Key.Rcm, Qty = g.Sum(x => x.Qty), Documents = g.Select(x => x.VoucherId).Distinct().Count(),
                    Description = names?.GetValueOrDefault(g.Key.Code) is { Length: > 0 } n ? n : Items(g.Select(x => x.ItemName)),
                }, g)).ToList();
        /// <summary>The names of the items, when the code has none of its own.</summary>
        private static string Items(IEnumerable<string> names)
        {
            var all = names.Distinct().Take(4).ToList();
            return string.Join(", ", all.Take(3)) + (all.Count > 3 ? " …" : "");
        }

        public static HsnSummaryRowDto Total(IReadOnlyCollection<Line> lines) => Sum(new HsnSummaryRowDto { Documents = lines.Select(l => l.VoucherId).Distinct().Count() }, lines);

        /// <summary>Taxable goods bought without GST, of codes that were also bought with it.</summary>
        public static List<HsnWithoutTaxDto> WithoutTax(IReadOnlyCollection<Line> purchases, int digits)
            => purchases.Where(l => l.Code != "").GroupBy(l => Short(l.Code, digits)).Where(g => g.Any(l => l.Rate > 0) && g.Any(l => l.Rate == 0 && l.Taxed && l.Taxable > 0))
                .OrderBy(g => g.Key, StringComparer.Ordinal)
                .Select(g => { var bare = g.Where(l => l.Rate == 0 && l.Taxed && l.Taxable > 0).ToList(); return new HsnWithoutTaxDto { HsnCode = g.Key, Rate = g.Where(l => l.Rate > 0).Max(l => l.Rate), Documents = bare.Select(l => l.VoucherId).Distinct().Count(), Taxable = bare.Sum(l => l.Taxable) }; }).ToList();

        /// <summary>The documents of a row, a line for each item.</summary>
        public static List<HsnSummaryDocDto> Documents(IEnumerable<Line> lines, HsnSummaryQueryDto q)
        {
            var f = q.Search?.Trim();
            return lines.Where(l => Short(l.Code, q.Digits) == (q.Code?.Trim() ?? "") && l.Rate == q.Rate && l.Uqc == q.Uqc && l.Rcm == q.ReverseCharge && (q.Registered == null || l.Registered == q.Registered))
                .GroupBy(l => (l.VoucherId, l.ItemId))
                .Select(g => { var l = g.First(); return Sum(new HsnSummaryDocDto
                {
                    VoucherId = l.VoucherId, VoucherTypeId = l.VoucherTypeId, TransferId = l.TransferId, LocationId = l.LocationId, BranchName = l.BranchName, VoucherNo = l.VoucherNo, VoucherDate = l.VoucherDate,
                    RefNo = l.RefNo, PartyName = l.PartyName, Gstin = l.Gstin, ItemId = l.ItemId, ItemName = l.ItemName, Qty = g.Sum(x => x.Qty),
                }, g); })
                .Where(r => string.IsNullOrEmpty(f) || new[] { r.VoucherNo, r.RefNo, r.PartyName, r.Gstin, r.ItemName, r.BranchName }.Any(x => x?.Contains(f, StringComparison.OrdinalIgnoreCase) == true))
                .ToList();
        }

        /// <summary>The period asked, or why not; nothing asked = the month before <paramref name="today"/>.</summary>
        public static (DateTime From, DateTime To, string? Problem) Period(DateTime? from, DateTime? to, DateTime today)
        {
            if (from == null && to == null) { var first = new DateTime(today.Year, today.Month, 1).AddMonths(-1); return (first, first.AddMonths(1).AddDays(-1), null); }
            if (from is not { } f || to is not { } t || f.Year is < 2017 or > 2100 || t.Year is < 2017 or > 2100) return (default, default, "Choose the first and the last date.");
            if (t.Date < f.Date) return (default, default, "The last date is before the first.");
            return t.Date >= f.Date.AddMonths(MostMonths) ? (default, default, $"Choose at most {MostMonths} months.") : (f.Date, t.Date, null);
        }
    }
}
