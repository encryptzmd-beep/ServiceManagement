using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>GSTR-2B Reconciliation (page 55): reads the file of the GST portal, and puts its documents beside the bills of the books. No database here.</summary>
    public static class Gstr2bRules
    {
        public const string AuditEntity = "Gstr2b";
        public const int Invoice = 1, CreditNote = 2, DebitNote = 3, Import = 4, Distributed = 5;
        public const int Different = 1, Perhaps = 2, OnlyInFile = 3, OnlyInBooks = 4, Agreed = 5, Accepted = 6, NotOurs = 7, Listed = 8;
        public const int SameBill = 1, NotSameBill = 2, Accept = 3, RefuseDoc = 4;
        /// <summary>A difference up to one rupee is agreed: suppliers round.</summary>
        public const decimal Tolerance = 1m;
        /// <summary>Another number is only suggested when the days are near: a rent is the same amount every month.</summary>
        public const int NearDays = 45;

        private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
        private static readonly NumberFormatInfo Rupees = new() { NumberGroupSizes = new[] { 3, 2 } };
        private static string Show(DateTime d) => d.ToString("dd-MM-yyyy", Inv);
        private static string Signed(decimal v) => (v > 0 ? "+" : "−") + Math.Abs(v).ToString("N2", Rupees);
        private static string Money(decimal v) => v.ToString("N2", Rupees);
        public static decimal Tax(Gstr1FiguresDto f) => f.Igst + f.Cgst + f.Sgst + f.Cess;
        private static int YmOf(DateTime d) => d.Year * 100 + d.Month;

        // ── the file ──

        public sealed class ParsedFile
        {
            public string Gstin = "";
            public int Ym;
            public DateTime? GeneratedOn;
            public List<Gstr2bDocRow> Docs = new();
            public List<string> NotRead = new();
            public decimal Taxable => Docs.Where(Counts).Sum(d => Sign(d.Kind) * d.Taxable);
            public decimal Tax => Docs.Where(Counts).Sum(d => Sign(d.Kind) * Gstr2bRules.Tax(d));
        }
        private static bool Counts(Gstr2bDocRow d) => d.Kind <= DebitNote;
        private static int Sign(int docKind) => docKind == CreditNote ? -1 : 1;

        private const string NotThisFile = "This is not a GSTR-2B file of the GST portal. Download it there: Returns › GSTR-2B › the month › Download › JSON.";
        // sections with a list of suppliers and their documents, in either spelling
        private static readonly Dictionary<string, (string List, int Kind)> Sections = new(StringComparer.OrdinalIgnoreCase)
        {
            ["b2b"] = ("inv", Invoice), ["b2ba"] = ("inv", Invoice), ["ecom"] = ("inv", Invoice), ["ecoma"] = ("inv", Invoice), ["cdnr"] = ("nt", CreditNote), ["cdnra"] = ("nt", CreditNote),
            ["isd"] = ("doclist", Distributed), ["isda"] = ("doclist", Distributed), ["impgsez"] = ("boe", Import), ["impgseza"] = ("boe", Import),
        };

        private static JsonElement? At(JsonElement e, string name)
        {
            if (e.ValueKind != JsonValueKind.Object) return null;
            foreach (var p in e.EnumerateObject()) if (string.Equals(p.Name, name, StringComparison.OrdinalIgnoreCase)) return p.Value;
            return null;
        }
        private static string? Str(JsonElement e, params string[] names)
        {
            foreach (var n in names)
                if (At(e, n) is { } v)
                {
                    var s = v.ValueKind switch { JsonValueKind.String => v.GetString(), JsonValueKind.Number => v.GetRawText(), _ => null };
                    if (!string.IsNullOrWhiteSpace(s)) return s.Trim();
                }
            return null;
        }
        private static decimal? Num(JsonElement e, params string[] names) => Str(e, names) is { } s && decimal.TryParse(s, NumberStyles.Float, Inv, out var v) ? Math.Round(v, 2, MidpointRounding.AwayFromZero) : null;
        private static DateTime? Day(string? s) => DateTime.TryParseExact(s, new[] { "dd-MM-yyyy", "dd/MM/yyyy", "d-M-yyyy", "yyyy-MM-dd" }, Inv, DateTimeStyles.None, out var d) ? d : null;
        private static string? Cut(string? s, int n) => s == null || s.Length <= n ? s : s[..n];
        private static IEnumerable<JsonElement> Many(JsonElement? e) => e is { ValueKind: JsonValueKind.Array } a ? a.EnumerateArray() : Enumerable.Empty<JsonElement>();

        /// <summary>Reads the file, or the parts of it; Problem says why it is refused.</summary>
        public static (ParsedFile? File, string? Problem) Parse(IReadOnlyList<Gstr2bPartDto>? parts)
        {
            if (parts == null || parts.Count == 0 || parts.Any(p => string.IsNullOrWhiteSpace(p?.Content))) return (null, "Choose the JSON file.");
            var r = new ParsedFile();
            var seen = new HashSet<string>();
            foreach (var part in parts)
            {
                var text = part.Content.TrimStart('\uFEFF', ' ', '\r', '\n', '\t');
                if (text.StartsWith("PK")) return (null, "This is a ZIP or an Excel file. Choose the JSON file; take it out of the ZIP first.");
                try
                {
                    using var json = JsonDocument.Parse(text);
                    if (Read(json.RootElement, r, seen) is { } wrong) return (null, parts.Count > 1 ? $"{part.Name}: {wrong}" : wrong);
                }
                catch (JsonException) { return (null, NotThisFile); }
            }
            r.NotRead = r.NotRead.Distinct().ToList();
            return (r, null);
        }

        private static string? Read(JsonElement root, ParsedFile r, HashSet<string> seen)
        {
            var data = At(root, "data") ?? root;
            if (At(data, "data") is { ValueKind: JsonValueKind.Object } inner) data = inner;
            var gstin = Str(data, "gstin")?.ToUpperInvariant();
            var period = Str(data, "rtnprd", "ret_period", "fp");
            // a GSTR-1 or GSTR-2A file has no day it was made, and no docdata
            var docs = At(data, "docdata") ?? (Str(data, "gendt") != null ? data : null);
            if (gstin == null || period == null || docs is not { ValueKind: JsonValueKind.Object } sections) return NotThisFile;
            if (period.Length == 5) period = "0" + period;
            if (period.Length != 6 || !int.TryParse(period, NumberStyles.None, Inv, out var p) || Gstr1Rules.Period(p % 10000 * 100 + p / 10000, false) == null) return NotThisFile;
            var ym = p % 10000 * 100 + p / 10000;
            if (r.Gstin == "") { r.Gstin = gstin; r.Ym = ym; }
            else if (r.Gstin != gstin || r.Ym != ym) return "The files are not of the same GSTIN and month.";
            r.GeneratedOn ??= Day(Str(data, "gendt"));

            foreach (var s in sections.EnumerateObject())
            {
                if (s.Value.ValueKind != JsonValueKind.Array) continue;
                var name = s.Name.ToLowerInvariant();
                if (name == "impg" || name == "impga") { foreach (var b in s.Value.EnumerateArray()) if (Add(b, null, Import, false) is { } bad) return bad; continue; }
                if (!Sections.TryGetValue(name, out var how)) { if (s.Value.GetArrayLength() > 0) r.NotRead.Add(s.Name); continue; }
                foreach (var supplier in s.Value.EnumerateArray())
                    foreach (var d in Many(At(supplier, how.List) ?? At(supplier, "inv")))
                        if (Add(d, supplier, how.Kind, name.EndsWith('a')) is { } bad) return bad;
            }
            return null;

            string? Add(JsonElement d, JsonElement? supplier, int kind, bool amended)
            {
                if (kind == CreditNote && string.Equals(Str(d, "typ", "ntty"), "D", StringComparison.OrdinalIgnoreCase)) kind = DebitNote;
                var number = kind switch { Import => Str(d, "boenum"), CreditNote or DebitNote => Str(d, "ntnum", "nt_num"), Distributed => Str(d, "docnum"), _ => Str(d, "inum") };
                var day = Day(Str(d, "dt", "idt", "nt_dt", "boedt", "docdt"));
                if (number == null || day == null) return "A document in the file has no number or date. Download the file again.";
                decimal V(string name) => Num(d, name) ?? Many(At(d, "items")).Sum(i => Num(i, name) ?? 0);
                var row = new Gstr2bDocRow
                {
                    Ym = ym, Kind = kind, SupplierGstin = supplier is { } a ? Cut(Str(a, "ctin")?.ToUpperInvariant(), 15) : null, SupplierName = supplier is { } b ? Cut(Str(b, "trdnm"), 200) : null,
                    DocNo = Cut(number, 50)!, DocDate = day.Value, Taxable = V("txval"), Igst = V("igst"), Cgst = V("cgst"), Sgst = V("sgst"), Cess = V("cess"),
                    PlaceOfSupply = Str(d, "pos")?.PadLeft(2, '0') is { Length: 2 } pos ? pos : null, IsReverseCharge = string.Equals(Str(d, "rev"), "Y", StringComparison.OrdinalIgnoreCase),
                    ItcAvailable = !string.Equals(Str(d, "itcavl", "itcelg"), "N", StringComparison.OrdinalIgnoreCase), ItcReason = Cut(Str(d, "rsn"), 5),
                    IsAmendment = amended || Str(d, "oinum", "ontnum") != null, OriginalNo = Cut(Str(d, "oinum", "ontnum"), 50), OriginalDate = Day(Str(d, "oidt", "ontdt")),
                };
                row.Amount = Num(d, "val") ?? row.Taxable + Tax(row);
                // the same document in two parts of the file is taken once
                if (seen.Add($"{Key(row)}|{amended}")) r.Docs.Add(row);
                return null;
            }
        }

        public static Gstr2bPreviewDto Preview(ParsedFile f, string fileName, DateTime? before) => new()
        {
            FileName = fileName, Gstin = f.Gstin, State = Gstr1Rules.StateName(f.Gstin[..2]), Ym = f.Ym, GeneratedOn = f.GeneratedOn, Taxable = f.Taxable, Tax = f.Tax, ImportedBefore = before, NotRead = f.NotRead,
            Invoices = f.Docs.Count(d => d.Kind == Invoice), CreditNotes = f.Docs.Count(d => d.Kind == CreditNote), DebitNotes = f.Docs.Count(d => d.Kind == DebitNote),
            Imports = f.Docs.Count(d => d.Kind == Import), Distributed = f.Docs.Count(d => d.Kind == Distributed),
        };

        // ── matching ──

        /// <summary>The same document again in a file imported later.</summary>
        public static string Key(Gstr2bDocRow d) => $"{d.SupplierGstin}|{d.Kind}|{d.DocNo.ToUpperInvariant()}|{d.DocDate:yyyyMMdd}";

        /// <summary>KES/2026/0912, kes-2026-912 and KES 2026 912 are one number.</summary>
        public static string NumberKey(string? number)
            => Regex.Replace(Regex.Replace((number ?? "").ToUpperInvariant(), @"\d+", m => m.Value.TrimStart('0') is { Length: > 0 } v ? v : "0"), @"[^\p{L}\p{Nd}]", "");

        private static string Figures(Gstr1FiguresDto f) => string.Create(Inv, $"{f.Taxable:0.00} {f.Igst:0.00} {f.Cgst:0.00} {f.Sgst:0.00} {f.Cess:0.00}");
        /// <summary>The figures when something was accepted: when they change, it has to be looked at again.</summary>
        public static string Mark(Gstr2bDocRow? d, Gstr2bBillRow? b) => $"{(d == null ? "" : $"{Figures(d)} {(d.ItcAvailable ? "Y" : "N")}")}|{(b == null ? "" : $"{Figures(b)} {b.Taken.ToString("0.00", Inv)}")}";

        private static bool Near(Gstr1FiguresDto a, Gstr1FiguresDto b) => Math.Abs(a.Taxable - b.Taxable) <= Tolerance && Math.Abs(a.Igst - b.Igst) <= Tolerance && Math.Abs(a.Cgst - b.Cgst) <= Tolerance
            && Math.Abs(a.Sgst - b.Sgst) <= Tolerance && Math.Abs(a.Cess - b.Cess) <= Tolerance;
        private static bool CreditTakenAgainstIt(Gstr2bDocRow d, Gstr2bBillRow b) => !d.ItcAvailable && d.Kind != CreditNote && b.Taken > Tolerance;
        /// <summary>Nothing to look at.</summary>
        private static bool Fits(Gstr2bDocRow d, Gstr2bBillRow b) => Near(d, b) && d.IsReverseCharge == b.IsReverseCharge && !CreditTakenAgainstIt(d, b);

        private static bool SameSide(Gstr2bDocRow d, Gstr2bBillRow b) => (d.Kind == CreditNote) == (b.Kind == 2);
        private static int Fy(DateTime d) => GstFiledRules.FyOf(d);
        /// <summary>A supplier starts his numbers again every year.</summary>
        private static bool SameYear(Gstr2bDocRow d, Gstr2bBillRow b) => b.RefDate is { } r ? Fy(r) == Fy(d.DocDate) : b.VoucherDate >= d.DocDate.AddDays(-31) && b.VoucherDate <= d.DocDate.AddMonths(18);
        private static int Days(Gstr2bDocRow d, Gstr2bBillRow b) => Math.Abs(((b.RefDate ?? b.VoucherDate) - d.DocDate).Days);

        public sealed class Pair
        {
            public Gstr2bDocRow? Doc;
            public Gstr2bBillRow? Bill;
            public int State;
            /// <summary>Matched only on the GSTIN or the amount, not on the number.</summary>
            public bool Guess;
            public Gstr2bDecisionRow? Decision;
            /// <summary>The month whose file has the corrected document.</summary>
            public int AmendedIn;
            public bool AcceptedBefore;
        }

        /// <summary>A bill GSTR-2B cannot have: no GSTIN of the supplier, and no tax taken or payable by us.</summary>
        private static bool Outside(Gstr2bBillRow b) => b.Gstin == null && (Tax(b) == 0 || b.IsReverseCharge);

        /// <summary>Every document and every bill of the period read, once: matched, perhaps matched, or alone.</summary>
        public static List<Pair> Match(IReadOnlyList<Gstr2bDocRow> docs, IReadOnlyList<Gstr2bBillRow> bills, IReadOnlyList<Gstr2bDecisionRow> decisions)
        {
            var r = new List<Pair>();
            var open = new HashSet<Gstr2bDocRow>();
            // a document the supplier corrected later counts no more: the correction does
            var fixes = docs.Where(d => d.IsAmendment && d.OriginalNo != null).GroupBy(d => (d.SupplierGstin, d.Kind == CreditNote, NumberKey(d.OriginalNo))).ToDictionary(g => g.Key, g => g.ToList());
            foreach (var d in docs)
            {
                if (d.Kind >= Import) { r.Add(new Pair { Doc = d, State = Listed }); continue; }
                var later = fixes.TryGetValue((d.SupplierGstin, d.Kind == CreditNote, NumberKey(d.DocNo)), out var l)
                    ? l.Where(x => x != d && x.Ym >= d.Ym && (x.OriginalDate == null || x.OriginalDate == d.DocDate) && !(x.Ym == d.Ym && d.IsAmendment)).OrderBy(x => x.Ym).FirstOrDefault() : null;
                if (later != null) r.Add(new Pair { Doc = d, State = Listed, AmendedIn = later.Ym }); else open.Add(d);
            }
            var free = bills.Where(b => !Outside(b)).ToDictionary(b => b.VoucherId);
            var said = decisions.OrderBy(x => x.DecisionId).ToList();
            var parted = said.Where(x => x.Kind == NotSameBill && x.DocKey != null && x.VoucherId != null).GroupBy(x => (x.DocKey!, x.VoucherId!.Value)).ToDictionary(g => g.Key, g => g.Last());

            void Take(Gstr2bDocRow d, Gstr2bBillRow b, bool guess, Gstr2bDecisionRow? by)
            {
                open.Remove(d); free.Remove(b.VoucherId);
                r.Add(new Pair { Doc = d, Bill = b, Guess = guess, Decision = by, State = guess ? Perhaps : Fits(d, b) ? Agreed : Different });
            }
            var byKey = open.GroupBy(Key).ToDictionary(g => g.Key, g => g.First());
            foreach (var x in said.Where(x => x.Kind == SameBill && x.DocKey != null && x.VoucherId != null))
                if (byKey.TryGetValue(x.DocKey!, out var d) && open.Contains(d) && free.TryGetValue(x.VoucherId!.Value, out var b)) Take(d, b, false, x);

            void Pass<K>(Func<Gstr2bDocRow, K?> ofDoc, Func<Gstr2bBillRow, K?> ofBill, Func<Gstr2bDocRow, Gstr2bBillRow, bool> fits, bool guess)
            {
                var by = free.Values.Where(b => ofBill(b) != null).GroupBy(b => ofBill(b)!).ToDictionary(g => (object)g.Key!, g => g.ToList());
                foreach (var d in docs.Where(open.Contains))
                {
                    if (ofDoc(d) is not { } k || !by.TryGetValue(k, out var list)) continue;
                    var b = list.Where(b => free.ContainsKey(b.VoucherId) && SameSide(d, b) && fits(d, b) && !parted.ContainsKey((Key(d), b.VoucherId)))
                        .OrderBy(b => Near(d, b) ? 0 : 1).ThenBy(b => Days(d, b)).ThenBy(b => b.VoucherId).FirstOrDefault();
                    if (b != null) Take(d, b, guess, null);
                }
            }
            string? Num(string? n) => NumberKey(n) is { Length: > 0 } k ? k : null;
            Pass(d => d.SupplierGstin + "|" + d.DocNo.ToUpperInvariant(), b => b.Gstin == null || b.RefNo == null ? null : b.Gstin + "|" + b.RefNo.Trim().ToUpperInvariant(), SameYear, false);
            Pass(d => Num(d.DocNo) is { } n ? d.SupplierGstin + "|" + n : null, b => b.Gstin == null || Num(b.RefNo) is not { } n ? null : b.Gstin + "|" + n, SameYear, false);
            // perhaps: the supplier and the amount are right, or the number and the amount
            Pass(d => d.SupplierGstin, b => b.Gstin, (d, b) => Near(d, b) && Days(d, b) <= NearDays, true);
            Pass(d => Num(d.DocNo), b => Num(b.RefNo), (d, b) => Near(d, b) && SameYear(d, b), true);

            r.AddRange(docs.Where(open.Contains).Select(d => new Pair { Doc = d, State = OnlyInFile }));
            // a bill without tax need not be in GSTR-2B: the supplier files an exempt sale without its number
            r.AddRange(free.Values.Where(b => Tax(b) != 0).Select(b => new Pair { Bill = b, State = OnlyInBooks }));

            var settled = said.Where(x => x.Kind is Accept or RefuseDoc).GroupBy(x => (x.DocKey ?? "", x.VoucherId ?? 0)).ToDictionary(g => g.Key, g => g.Last());
            foreach (var p in r.Where(p => p.State <= OnlyInBooks))
            {
                var key = p.Doc == null ? "" : Key(p.Doc);
                if (p.State != Perhaps && settled.TryGetValue((key, p.Bill?.VoucherId ?? 0), out var s))
                {
                    if (s.Mark == Mark(p.Doc, p.Bill)) { p.State = s.Kind == Accept ? Accepted : NotOurs; p.Decision = s; continue; }
                    p.AcceptedBefore = true;
                }
                if (p.Decision == null && (p.Doc == null || p.Bill == null))
                    p.Decision = parted.Values.LastOrDefault(x => p.Doc != null ? x.DocKey == key : x.VoucherId == p.Bill!.VoucherId);
            }
            return r;
        }

        // ── what is shown ──

        private static string Month(int ym) => GstFiledRules.PeriodName(ym);

        /// <summary>Why GSTR-2B gives no credit.</summary>
        private static string NoCredit(Gstr2bDocRow d) => "no credit in GSTR-2B" + (d.ItcReason?.ToUpperInvariant() switch
        {
            "P" => ": the place of supply is the supplier's state, not yours", "C" => ": the last day to take it is over", _ => "",
        });

        public static string Differences(Gstr2bDocRow d, Gstr2bBillRow b)
        {
            var sign = Sign(d.Kind);
            var parts = new List<string>();
            decimal Of(Func<Gstr1FiguresDto, decimal> f) { var v = f(b) - f(d); return Math.Abs(v) > Tolerance ? sign * v : 0; }
            if (Of(f => f.Taxable) is var t and not 0) parts.Add($"Taxable {Signed(t)}");
            var whole = Of(Tax);
            var taxes = new[] { ("IGST", Of(f => f.Igst)), ("CGST", Of(f => f.Cgst)), ("SGST", Of(f => f.Sgst)), ("Cess", Of(f => f.Cess)) }.Where(x => x.Item2 != 0).ToList();
            // another kind of tax with the same total: name each
            if (taxes.Count > 0 && (whole == 0 || taxes.Any(x => Math.Sign(x.Item2) != Math.Sign(whole)))) parts.AddRange(taxes.Select(x => $"{x.Item1} {Signed(x.Item2)}"));
            else if (whole != 0) parts.Add($"GST {Signed(whole)}");
            if (d.IsReverseCharge != b.IsReverseCharge) parts.Add(d.IsReverseCharge ? "reverse charge in GSTR-2B, not in the books" : "reverse charge in the books, not in GSTR-2B");
            if (CreditTakenAgainstIt(d, b)) parts.Add(NoCredit(d) + ", taken in the books");
            var s = string.Join(", ", parts);
            return s == "" ? "" : char.ToUpperInvariant(s[0]) + s[1..];
        }

        private static string Text(Pair p, int from, int to)
        {
            var (d, b) = (p.Doc, p.Bill);
            var note = p.AcceptedBefore ? " It was accepted before and has changed since." : "";
            var other = "";
            if (d != null && b != null)
            {
                if (d.Ym < from || d.Ym > to) other = $" In GSTR-2B of {Month(d.Ym)}.";
                else if (YmOf(b.VoucherDate) < from || YmOf(b.VoucherDate) > to) other = $" Bill entered in {Month(YmOf(b.VoucherDate))}.";
            }
            string End(string s) => (note + other) == "" ? s : s + "." + note + other;
            if (d != null && p.State == Listed)
                return p.AmendedIn > 0 ? $"The supplier corrected it in GSTR-2B of {Month(p.AmendedIn)}" : d.Kind == Import ? "Import of goods: only listed" : "Credit from an input service distributor: only listed";
            if (d != null && b != null)
            {
                if (p.State == Perhaps)
                    return End(b.Gstin != d.SupplierGstin ? $"GSTIN {d.SupplierGstin}, in the books {b.Gstin ?? "none"}" : string.IsNullOrWhiteSpace(b.RefNo) ? $"Number {d.DocNo}, in the books none" : $"Number {d.DocNo}, in the books {b.RefNo}");
                if (Differences(d, b) is { Length: > 0 } diff) return End(diff);
                if (!string.Equals(d.DocNo.Trim(), b.RefNo?.Trim(), StringComparison.OrdinalIgnoreCase)) return End(NumberKey(d.DocNo) == NumberKey(b.RefNo) ? "Number written differently" : "Another number");
                return End(b.RefDate is { } day && day != d.DocDate ? $"Date {Show(d.DocDate)}, in the books {Show(day)}" : "Same");
            }
            if (d != null)
            {
                var s = d.Kind == CreditNote ? "No purchase return entered" : "No purchase entered";
                if (d.IsAmendment && d.OriginalNo != null) s += $", corrects {d.OriginalNo}";
                return End(d.ItcAvailable ? s : $"{s}, {NoCredit(d)}");
            }
            return End(b!.Gstin == null ? "The supplier has no GSTIN in Ledgers" : FinanceRules.GstinProblem(b.Gstin) != null ? $"The GSTIN {b.Gstin} of the supplier is wrong"
                : b.Kind == 2 ? "The supplier has not filed a credit note for it yet" : string.IsNullOrWhiteSpace(b.RefNo) ? "The bill has no supplier number in the books" : "The supplier has not filed it yet");
        }

        private static T Fill<T>(T to, Gstr1FiguresDto f, int sign) where T : Gstr1FiguresDto
        { to.Taxable = sign * f.Taxable; to.Igst = sign * f.Igst; to.Cgst = sign * f.Cgst; to.Sgst = sign * f.Sgst; to.Cess = sign * f.Cess; return to; }
        private static void Add(Gstr2bTotalDto t, Gstr1FiguresDto f) { t.Documents++; t.Taxable += f.Taxable; t.Igst += f.Igst; t.Cgst += f.Cgst; t.Sgst += f.Sgst; t.Cess += f.Cess; }

        /// <summary>The rows of a month (or a quarter): its documents, and the bills entered in it, with the other side of another month.</summary>
        public static void Show(Gstr2bDto r, IEnumerable<Pair> pairs, IReadOnlyDictionary<string, int> suppliers, int from, int to)
        {
            foreach (var p in pairs)
            {
                var docIn = p.Doc != null && p.Doc.Ym >= from && p.Doc.Ym <= to;
                var billIn = p.Bill != null && YmOf(p.Bill.VoucherDate) is var ym && ym >= from && ym <= to;
                if (!docIn && !billIn) continue;
                var row = new Gstr2bRowDto
                {
                    Key = $"{(p.Doc == null ? "" : p.Doc.Gstr2bDocId)}-{p.Bill?.VoucherId}", State = p.State, Supplier = p.Bill?.PartyName ?? p.Doc?.SupplierName ?? "", Gstin = p.Doc?.SupplierGstin ?? p.Bill?.Gstin, Text = Text(p, from, to),
                    DecisionId = p.Decision?.DecisionId, DecisionKind = p.Decision?.Kind ?? 0, Reason = p.Decision?.Reason, ByName = p.Decision?.ByName, DecidedAt = p.Decision?.DecidedAt,
                };
                row.PartyLedgerId = p.Bill?.PartyLedgerId ?? (row.Gstin != null && suppliers.TryGetValue(row.Gstin, out var ledger) ? ledger : null);
                if (p.Doc is { } d)
                    row.Doc = Fill(new Gstr2bDocDto { Key = Key(d), Ym = d.Ym, Kind = d.Kind, Number = d.DocNo, Date = d.DocDate, Amount = Sign(d.Kind) * d.Amount, ReverseCharge = d.IsReverseCharge, CreditAvailable = d.ItcAvailable, InMonth = docIn }, d, Sign(d.Kind));
                if (p.Bill is { } b)
                {
                    var sign = b.Kind == 2 ? -1 : 1;
                    row.Bill = Fill(new Gstr2bBillDto
                    {
                        VoucherId = b.VoucherId, VoucherTypeId = b.VoucherTypeId, TransferId = b.TransferId, LocationId = b.LocationId, BranchName = b.BranchName, VoucherNo = b.VoucherNo, VoucherDate = b.VoucherDate, Number = b.RefNo, Date = b.RefDate,
                        Amount = sign * b.Amount, ReverseCharge = b.IsReverseCharge, Credit = b.Taken <= Tolerance ? 0 : b.Taken >= Tax(b) - Tolerance ? 2 : 1, InMonth = billIn,
                    }, b, sign);
                }
                r.Rows.Add(row);
                if (docIn && p.State != Listed) { Add(r.InFile, row.Doc!); if (p.State == Agreed) Add(r.Agreed, row.Doc!); }
                if (docIn && p.State == Listed) r.OnlyListed++;
                if (billIn) Add(r.InBooks, row.Bill!);
                if (p.State <= OnlyInBooks) r.ToLookAt++;
            }
            r.Rows = r.Rows.OrderBy(x => x.State).ThenBy(x => x.Supplier, StringComparer.OrdinalIgnoreCase).ThenBy(x => x.Doc?.Date ?? x.Bill!.Date ?? x.Bill!.VoucherDate).ThenBy(x => x.Doc?.Number ?? x.Bill?.Number, StringComparer.Ordinal).ToList();
        }

        /// <summary>For the Checks of GSTR-3B: credit taken in the period that GSTR-2B does not have; null when all of it is there. What was accepted is not told again.</summary>
        public static string? Check(IEnumerable<Pair> pairs, int from, int to)
        {
            decimal missing = 0, more = 0, none = 0;
            int bills = 0, closed = 0;
            foreach (var p in pairs)
            {
                if (p.Bill is not { } b || b.Kind == 2 || b.Taken <= 0 || YmOf(b.VoucherDate) < from || YmOf(b.VoucherDate) > to) continue;
                if (p.State == OnlyInBooks) missing += b.Taken;
                else if (p.State == Different && CreditTakenAgainstIt(p.Doc!, b)) { none += b.Taken; closed++; }
                else if (p.State == Different && b.Taken - Tax(p.Doc!) > Tolerance) { more += b.Taken - Tax(p.Doc!); bills++; }
            }
            var parts = new List<string>();
            if (missing > 0) parts.Add($"{Money(missing)} GST that is not in GSTR-2B");
            if (more > 0) parts.Add($"{Money(more)} {(missing > 0 ? "" : "GST ")}more than GSTR-2B on {bills} bill{(bills == 1 ? "" : "s")}");
            if (none > 0) parts.Add($"{Money(none)} on {closed} bill{(closed == 1 ? "" : "s")} where GSTR-2B gives no credit");
            return parts.Count == 0 ? null : $"The books take {(parts.Count == 1 ? parts[0] : string.Join(", ", parts.Take(parts.Count - 1)) + ", and " + parts[^1])}.";
        }

        // ── decisions ──

        /// <summary>The bills a document may be matched with by hand: of the same supplier, not in GSTR-2B so far.</summary>
        public static List<Gstr2bChoiceDto> Choices(IEnumerable<Pair> pairs, string docKey)
        {
            var all = pairs.ToList();
            if (all.FirstOrDefault(p => p.Doc != null && p.State == OnlyInFile && Key(p.Doc) == docKey)?.Doc is not { } d) return new();
            return all.Where(p => p.State == OnlyInBooks && SameSide(d, p.Bill!) && (p.Bill!.Gstin == d.SupplierGstin || p.Bill.Gstin == null)).Select(p => p.Bill!)
                .OrderBy(b => b.Gstin == null ? 1 : 0).ThenBy(b => Days(d, b)).Take(100)
                .Select(b => new Gstr2bChoiceDto { VoucherId = b.VoucherId, VoucherNo = b.VoucherNo, VoucherDate = b.VoucherDate, Number = b.RefNo, PartyName = b.PartyName, Taxable = b.Taxable, Tax = Tax(b) }).ToList();
        }

        /// <summary>The figures a decision is about; Problem says why it is refused.</summary>
        public static (string? Mark, string? Problem) Decide(IEnumerable<Pair> pairs, Gstr2bDecideDto q)
        {
            const string gone = "The page is not up to date. Load it again.";
            var all = pairs.ToList();
            var doc = string.IsNullOrEmpty(q.DocKey) ? null : all.FirstOrDefault(p => p.Doc != null && p.State != Listed && Key(p.Doc) == q.DocKey);
            var bill = q.VoucherId is > 0 ? all.FirstOrDefault(p => p.Bill?.VoucherId == q.VoucherId) : null;
            if ((!string.IsNullOrEmpty(q.DocKey) && doc == null) || (q.VoucherId is > 0 && bill == null) || (doc == null && bill == null)) return (null, gone);
            switch (q.Kind)
            {
                case SameBill:
                    if (doc == null || bill == null || !SameSide(doc.Doc!, bill.Bill!)) return (null, gone);
                    if ((doc != bill && (doc.State != OnlyInFile || bill.State != OnlyInBooks)) || (doc == bill && doc.State != Perhaps)) return (null, "One of the two is matched already. Load the page again.");
                    return (null, null);
                case NotSameBill:
                    return doc != null && doc == bill ? (null, null) : (null, gone);
                case Accept:
                    if ((doc != null && bill != null && doc != bill) || (doc ?? bill)!.State is not (Different or OnlyInFile or OnlyInBooks) || ((doc ?? bill)!.Doc == null) != (doc == null) || ((doc ?? bill)!.Bill == null) != (bill == null)) return (null, gone);
                    if (string.IsNullOrWhiteSpace(q.Reason)) return (null, "Type the reason.");
                    return q.Reason.Trim().Length > 300 ? (null, "The reason has more than 300 letters.") : (Mark(doc?.Doc, bill?.Bill), null);
                case RefuseDoc:
                    return doc?.State == OnlyInFile && bill == null ? (Mark(doc.Doc, null), null) : (null, gone);
                default: return (null, gone);
            }
        }
    }
}
