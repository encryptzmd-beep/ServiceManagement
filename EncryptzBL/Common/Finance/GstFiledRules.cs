using System.Globalization;
using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Filed Returns (page 53): the documents of a return in a form that can be compared, what differs from the filed ones,
    /// and where a difference is reported. No database here.
    /// </summary>
    public static class GstFiledRules
    {
        public const int Gstr1 = 1, Gstr3b = 3;
        public const int Added = 1, Changed = 2, Gone = 3;
        public const string AuditEntity = "GstReturn";
        private const char Part = '¦';
        private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

        public static string ReturnName(int type) => type == Gstr1 ? "GSTR-1" : "GSTR-3B";
        public static string PeriodName(DateTime from, DateTime to, bool quarter) => quarter ? $"{from.ToString("MMMM", Inv)} – {to.ToString("MMMM yyyy", Inv)}" : from.ToString("MMMM yyyy", Inv);
        public static string PeriodName(int ym) => new DateTime(ym / 100, ym % 100, 1).ToString("MMMM yyyy", Inv);
        private static string Show(DateTime d) => d.ToString("dd-MM-yyyy", Inv);
        private static string Money(decimal v) => v.ToString("N2", Rupees);
        /// <summary>9,82,800.00</summary>
        private static readonly NumberFormatInfo Rupees = new() { NumberGroupSizes = new[] { 3, 2 } };
        private static decimal Tax(Gstr1FiguresDto f) => f.Igst + f.Cgst + f.Sgst + f.Cess;
        private static int Ym(DateTime d) => d.Year * 100 + d.Month;

        // ── the periods of a year ──

        public static int FyOf(DateTime day) => day.Month >= 4 ? day.Year : day.Year - 1;

        /// <summary>The usual last day to file: GSTR-1 the 11th (a quarter the 13th), GSTR-3B the 20th (a quarter the 22nd or 24th, by state). The portal may give more time.</summary>
        public static DateTime Due(int type, DateTime to, bool quarter, string state)
        {
            var next = new DateTime(to.Year, to.Month, 1).AddMonths(1);
            var day = type == Gstr1 ? (quarter ? 13 : 11) : !quarter ? 20 : EarlyStates.Contains(state) ? 22 : 24;
            return next.AddDays(day - 1);
        }
        private static readonly HashSet<string> EarlyStates = new() { "22", "23", "24", "25", "26", "27", "29", "30", "31", "32", "33", "34", "35", "36", "37" };

        /// <summary>The usual last day to report a change of a financial year: 30 November after it.</summary>
        public static DateTime LastDay(int fy) => new(fy + 1, 11, 30);

        /// <summary>The months (or quarters) of the year up to today, the newest first.</summary>
        public static List<GstFiledPeriodDto> Periods(int fy, bool quarter, DateTime today, string state, IReadOnlyList<GstFiledDto> filed)
        {
            var r = new List<GstFiledPeriodDto>();
            for (var from = new DateTime(fy, 4, 1); from < new DateTime(fy + 1, 4, 1) && from <= today; from = from.AddMonths(quarter ? 3 : 1))
            {
                var to = from.AddMonths(quarter ? 3 : 1).AddDays(-1);
                r.Add(new GstFiledPeriodDto
                {
                    Ym = Ym(to), From = from, To = to, Over = to < today, Due1 = Due(Gstr1, to, quarter, state), Due3 = Due(Gstr3b, to, quarter, state),
                    Gstr1 = Covering(filed, Gstr1, from, to), Gstr3b = Covering(filed, Gstr3b, from, to),
                });
            }
            r.Reverse();
            return r;
        }

        /// <summary>The mark of the period itself, else one that has a part of it.</summary>
        public static GstFiledDto? Covering(IReadOnlyList<GstFiledDto> filed, int type, DateTime from, DateTime to)
        {
            var some = filed.Where(f => f.ReturnType == type && f.FromDate <= to && f.ToDate >= from).ToList();
            return some.FirstOrDefault(f => f.FromDate == from && f.ToDate == to) ?? some.FirstOrDefault();
        }

        // ── the documents of a return ──

        private static string Detail(IEnumerable<string> tables, string? pos, IEnumerable<string?> hsn, string? bill)
            => string.Join(Part, string.Join(",", tables), pos ?? "", string.Join(",", hsn.Where(h => !string.IsNullOrWhiteSpace(h)).Select(h => h!.Trim()).Distinct().OrderBy(h => h, StringComparer.Ordinal)), bill ?? "");

        private static string Fig(string name, IEnumerable<Gstr1FiguresDto> rows, int sign)
        {
            var l = rows.ToList();
            return name + "=" + string.Join("/", new[] { l.Sum(x => x.Taxable), l.Sum(x => x.Igst), l.Sum(x => x.Cgst), l.Sum(x => x.Sgst), l.Sum(x => x.Cess) }.Select(v => (sign * v).ToString("0.00", Inv)));
        }
        private static Gstr1FiguresDto Of(Gstr1LineRow l) => new() { Taxable = l.Taxable, Igst = l.Igst, Cgst = l.Cgst, Sgst = l.Sgst, Cess = l.Cess };
        private static GstFiledDocRow Add(GstFiledDocRow d, IEnumerable<Gstr1FiguresDto> rows, int sign)
        {
            foreach (var x in rows) { d.Taxable += sign * x.Taxable; d.Igst += sign * x.Igst; d.Cgst += sign * x.Cgst; d.Sgst += sign * x.Sgst; d.Cess += sign * x.Cess; }
            return d;
        }
        private static GstFiledDocRow Head(Gstr1DocRow d) => new()
        { VoucherId = d.VoucherId, LocationId = d.LocationId, VoucherTypeId = d.VoucherTypeId, VoucherNo = d.VoucherNo, VoucherDate = d.VoucherDate.Date, PartyName = d.PartyName, PartyGstin = d.Gstin };

        public static List<GstFiledDocRow> Docs1(IReadOnlyList<Gstr1Rules.Placed> sales) => sales.GroupBy(r => r.Doc.VoucherId).Select(g =>
        {
            var f = g.First();
            var d = Add(Head(f.Doc), g.Select(r => Of(r.Line)), f.Sign);
            d.Detail = Detail(g.GroupBy(r => (r.Section, r.Rate)).OrderBy(x => x.Key.Section, StringComparer.Ordinal).ThenBy(x => x.Key.Rate).Select(x => Fig($"{x.Key.Section}@{x.Key.Rate.ToString("0.###", Inv)}", x.Select(r => Of(r.Line)), f.Sign)),
                f.Pos, g.Select(r => r.Line.HsnCode), string.IsNullOrWhiteSpace(f.Doc.BillNo) ? null : $"{f.Doc.PortCode} {f.Doc.BillNo} {f.Doc.BillDate:yyyy-MM-dd}");
            return d;
        }).ToList();

        /// <summary>The sales by the lines of 3.1 and 3.2, and the purchases that are in a line of the return.</summary>
        public static List<GstFiledDocRow> Docs3(string state, IReadOnlyList<Gstr1Rules.Placed> sales, IReadOnlyList<Gstr3bInwardRow> purchases)
        {
            var all = sales.GroupBy(r => r.Doc.VoucherId).Select(g =>
            {
                var f = g.First();
                var d = Add(Head(f.Doc), g.Select(r => Of(r.Line)), f.Sign);
                d.Detail = Detail(g.GroupBy(r => Gstr3bRules.SaleLine(r) + (Gstr3bRules.StateLine(r, state) is { } s ? "+" + s : "")).OrderBy(x => x.Key, StringComparer.Ordinal).Select(x => Fig(x.Key, x.Select(r => Of(r.Line)), f.Sign)), null, Array.Empty<string>(), null);
                return d;
            }).ToList();
            all.AddRange(purchases.Select(r => (Row: r, Lines: string.Join("+", Gstr3bRules.PurchaseLines(r, state)))).Where(x => x.Lines != "").GroupBy(x => x.Row.VoucherId).Select(g =>
            {
                var r = g.First().Row;
                var sign = r.Kind == 2 ? -1 : 1;
                var d = Add(new GstFiledDocRow { VoucherId = r.VoucherId, LocationId = r.LocationId, VoucherTypeId = r.VoucherTypeId, VoucherNo = r.VoucherNo, VoucherDate = r.VoucherDate.Date, PartyName = r.PartyName, PartyGstin = r.Gstin }, g.Select(x => x.Row), sign);
                d.Detail = Detail(g.GroupBy(x => x.Lines).OrderBy(x => x.Key, StringComparer.Ordinal).Select(x => Fig(x.Key, x.Select(y => y.Row), sign)), null, Array.Empty<string>(), null);
                return d;
            }));
            return all;
        }

        public static GstFiledFiguresDto Figures(int type, IReadOnlyList<GstFiledDocRow> docs, IReadOnlyList<Gstr3bLineDto> lines, IReadOnlyList<Gstr3bPayDto> pay, int musts)
        {
            if (type == Gstr1) return new() { Documents = docs.Count, Taxable = docs.Sum(d => d.Taxable), Tax = docs.Sum(Tax), Musts = musts };
            var sales = lines.Where(l => l.Id is Gstr3bRules.Taxed or Gstr3bRules.Zero or Gstr3bRules.Nil or Gstr3bRules.NonGst).ToList();
            return new() { Documents = docs.Count, Taxable = sales.Sum(l => l.Taxable), Tax = pay.Sum(p => p.OnSales), Credit = lines.Where(l => l.Id == Gstr3bRules.Net).Sum(Tax), Cash = pay.Sum(p => p.Cash), Musts = musts };
        }

        // ── what changed ──

        public sealed record Difference(GstFiledDocRow? Was, GstFiledDocRow? Now, int What, decimal Taxable, decimal Tax, string Text)
        {
            /// <summary>The document as it is now; one that is gone as it was filed.</summary>
            public GstFiledDocRow Doc => Now ?? Was!;
        }

        public static List<Difference> Compare(IReadOnlyList<GstFiledDocRow> filed, IReadOnlyList<GstFiledDocRow> now)
        {
            var was = filed.ToDictionary(d => d.VoucherId);
            var r = new List<Difference>();
            foreach (var n in now)
            {
                if (!was.TryGetValue(n.VoucherId, out var w) || w.IsGone) { r.Add(new(null, n, Added, n.Taxable, Tax(n), "It was not in the return.")); continue; }
                var text = Differs(w, n);
                if (text != null) r.Add(new(w, n, Changed, n.Taxable - w.Taxable, Tax(n) - Tax(w), text));
            }
            var there = now.Select(n => n.VoucherId).ToHashSet();
            foreach (var w in filed.Where(w => !w.IsGone && !there.Contains(w.VoucherId)))
                r.Add(new(w, null, Gone, -w.Taxable, -Tax(w), $"Taxable {Money(w.Taxable)}, GST {Money(Tax(w))} was in the return."));
            return r;
        }

        /// <summary>What is different, in words; null when nothing is. The name of the party alone is no difference.</summary>
        private static string? Differs(GstFiledDocRow w, GstFiledDocRow n)
        {
            var t = new List<string>();
            if (w.VoucherNo != n.VoucherNo) t.Add($"Number {w.VoucherNo}, now {n.VoucherNo}");
            if (w.VoucherDate.Date != n.VoucherDate.Date) t.Add($"Date {Show(w.VoucherDate)}, now {Show(n.VoucherDate)}");
            string[] a = w.Detail.Split(Part), b = n.Detail.Split(Part);
            string P(string[] x, int i) => i < x.Length ? x[i] : "";
            // GSTR-3B has no GSTIN of a customer: only the tables count there
            var one = a.Length > 1 && P(a, 0).Contains('@');
            if (one && (w.PartyGstin ?? "") != (n.PartyGstin ?? "")) t.Add($"GSTIN {w.PartyGstin ?? "none"}, now {n.PartyGstin ?? "none"}");
            if (w.Taxable != n.Taxable) t.Add($"Taxable {Money(w.Taxable)}, now {Money(n.Taxable)}");
            if (Tax(w) != Tax(n)) t.Add($"GST {Money(Tax(w))}, now {Money(Tax(n))}");
            else if (w.Igst != n.Igst) t.Add("IGST in place of CGST and SGST, or the other way");
            if (P(a, 1) != P(b, 1)) t.Add($"Place of supply {Gstr1Rules.StateName(P(a, 1))}, now {Gstr1Rules.StateName(P(b, 1))}");
            if (P(a, 0) != P(b, 0) && t.Count == 0) t.Add("Another table, line or rate of the return");
            if (P(a, 2) != P(b, 2)) t.Add($"HSN {P(a, 2)}, now {P(b, 2)}");
            if (P(a, 3) != P(b, 3)) t.Add(P(a, 3) == "" ? "Shipping bill added" : P(b, 3) == "" ? "Shipping bill taken away" : "Shipping bill changed");
            return t.Count == 0 ? null : string.Join(". ", t) + ".";
        }

        /// <summary>Where the difference is reported. <paramref name="open3b"/>: GSTR-3B of the period is not filed yet, so GSTR-1A can still be used.</summary>
        public static string Goes(IReadOnlyCollection<int> returns, Difference d, bool open3b, DateTime to)
        {
            if (!returns.Contains(Gstr1))
            {
                if (!IsPurchase(d.Doc)) return "GSTR-3B of a later month: the tax on sales.";
                return d.What == Added && d.Tax >= 0 ? "GSTR-3B of a later month: take the credit there." : d.Tax < 0 ? "GSTR-3B of a later month: give the credit back." : "GSTR-3B of a later month: correct the purchase figures.";
            }
            var section = d.Doc.Detail.Split('@')[0];
            var table = d.What == Added
                ? section switch { "b2b" => "4A", "sez" => "6B", "de" => "6C", "b2cl" => "5A", "exp" => "6A", "cdnr" or "cdnur" => "9B", "nil" => "8", _ => "" }
                : section switch { "cdnr" or "cdnur" => "9C", "b2cs" => "10", "nil" => "8", _ => "9A" };
            var where = d.What == Added ? (table == "" ? "in the amended B2C Small (10)" : $"with its own date ({table})")
                : table == "8" ? "the difference in table 8" : (d.What == Gone ? "amended to 0 " : "amended ") + $"({table})";
            return (open3b && to >= new DateTime(2024, 7, 1) ? "GSTR-1A of the same period, or " : "") + $"GSTR-1 of a later month: {where}" + (returns.Contains(Gstr3b) ? ", and its GSTR-3B." : ".");
        }

        /// <summary>Purchase, purchase return, goods received from a branch; a credit note of goods taken back is a sale.</summary>
        public static bool IsPurchase(GstFiledDocRow d) => d.VoucherTypeId is 2 or 8 || (d.VoucherTypeId == 16 && !d.Detail.Contains('@') && !SaleLines.Contains(d.Detail.Split('=', '+')[0]));
        private static readonly string[] SaleLines = { Gstr3bRules.Taxed, Gstr3bRules.Zero, Gstr3bRules.Nil, Gstr3bRules.NonGst };

        // ── what may be saved ──

        public static string? MarkProblem(GstFiledMarkDto? d, DateTime today)
        {
            if (d == null || d.ReturnType is not (Gstr1 or Gstr3b)) return "Choose GSTR-1 or GSTR-3B.";
            if (Gstr1Rules.Period(d.Ym, d.Quarter) is not { } p) return "Choose a month.";
            if (p.To >= today.Date) return $"{PeriodName(p.From, p.To, d.Quarter)} is not over yet.";
            if (d.FiledOn is not { } on) return "Enter the day it was filed.";
            if (on.Date <= p.To) return "It was filed after the period was over: check the date.";
            if (on.Date > today.Date) return "The day it was filed cannot be after today.";
            if (!string.IsNullOrWhiteSpace(d.Arn) && !Regex.IsMatch(d.Arn.Trim(), "^[A-Za-z0-9]{15}$")) return "The ARN has 15 letters and digits. Leave it empty if you do not have it.";
            return (d.Note?.Trim().Length ?? 0) > 200 ? "Keep the note under 200 letters." : null;
        }
        public static string? UndoProblem(GstFiledUndoDto? d)
            => d == null || d.FiledId <= 0 ? "Choose the return." : string.IsNullOrWhiteSpace(d.Reason) ? "Type the reason." : d.Reason.Trim().Length > 300 ? "Keep the reason under 300 letters." : null;
        /// <summary>The return it was reported in is a later one than the filed return, not after this month; the same period for GSTR-1A.</summary>
        public static string? ReportProblem(int ym, string? note, DateTime from, DateTime today)
            => Gstr1Rules.Period(ym, false) == null ? "Choose the month of the return it was reported in." : ym < Ym(from) ? "It is reported in the same or a later return." : ym > Ym(today) ? "That month has not come yet."
                : (note?.Trim().Length ?? 0) > 200 ? "Keep the note under 200 letters." : null;

        /// <summary>"12,13:884": the filed returns and the voucher.</summary>
        public static (List<int> Filed, int Voucher)? ReadKey(string? key)
            => key != null && Regex.IsMatch(key, @"^\d{1,9}(,\d{1,9})?:\d{1,9}$") ? (key.Split(':')[0].Split(',').Select(int.Parse).ToList(), int.Parse(key.Split(':')[1])) : null;

        // ── the question before a save ──

        public static string? Question(IReadOnlyList<GstFiledAskRow> rows, bool cancel)
        {
            if (rows.Count == 0) return null;
            var names = rows.GroupBy(r => (r.FromDate, r.ToDate, r.IsQuarter)).Select(g => $"{string.Join(" and ", g.Select(r => ReturnName(r.ReturnType)).Distinct())} of {PeriodName(g.Key.FromDate, g.Key.ToDate, g.Key.IsQuarter)}").ToList();
            var of = rows[0].VoucherNo is { } no && rows[0].VoucherDate is { } day ? $" {no} is of {Show(day)}." : "";
            return $"{string.Join(", and ", names)} {(rows.Count > 1 ? "are" : "is")} filed.{of} {(cancel ? "Cancel it" : "Save")} all the same? If the return changes, it will be listed in Filed Returns, Changes after filing, to be reported in a later return.";
        }
    }
}
