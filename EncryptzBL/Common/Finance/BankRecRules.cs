using System.Globalization;
using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>Bank Reconciliation (page 56): which line of the statement is which entry, and the balances of a day. No database here.</summary>
    public static class BankRecRules
    {
        public const string AuditEntity = "BankRec", TemplateEntity = "BankTemplate";
        public const int Typed = 1, ByNumber = 2, SaidSame = 3, Chosen = 4, Older = 5;
        /// <summary>The page gets at most so many rows of a list; the counts and totals are of all.</summary>
        public const int MostEntries = 2000, MostImport = 20000;

        // ── the name of an entry ──

        public static string Key(BankEntryKeyRow e) => e.OldEntryId > 0
            ? $"o:{e.OldEntryId}"
            : string.Create(CultureInfo.InvariantCulture, $"v:{e.VoucherId}:{e.DrCr}:{e.Amount:0.00}:{e.Nth}:{e.RefNo}");

        /// <summary>Plus = into the bank.</summary>
        public static decimal Signed(BankEntryKeyRow e) => e.DrCr == "D" ? e.Amount : -e.Amount;
        public static decimal Signed(BankLineRow l) => l.Deposited - l.Withdrawn;

        // ── matching ──

        private static readonly Regex Words = new("[A-Za-z0-9]+", RegexOptions.Compiled);
        private static string Plain(string? s) => string.Concat(Words.Matches(s ?? "").Select(m => m.Value)).ToUpperInvariant();
        private static string NoZeros(string s) => s.TrimStart('0');

        /// <summary>The numbers of an entry that can prove it: its cheque number or UTR, and the reference of the voucher. A short one proves nothing.</summary>
        private static IEnumerable<string> Numbers(BankEntryRow e)
        {
            var no = Plain(e.RefNo);
            if ((no.Length >= 5 || (e.RefType == 1 && no.Length >= 3)) && NoZeros(no).Length > 0) yield return NoZeros(no);
            var other = Plain(e.Reference);
            if (other.Length >= 6 && other.Any(char.IsDigit) && other != no) yield return NoZeros(other);
        }
        private static HashSet<string> NumbersIn(BankLineRow l)
        {
            var r = Words.Matches(l.Text).Select(m => NoZeros(m.Value.ToUpperInvariant())).ToHashSet();
            r.UnionWith(Words.Matches(l.RefNo ?? "").Select(m => NoZeros(m.Value.ToUpperInvariant())));
            r.Add(NoZeros(Plain(l.RefNo)));
            r.Remove("");
            return r;
        }
        private static bool Within(BankLineRow l, BankEntryRow e, int before, int after) => (l.LineDate - e.EntryDate).Days is var d && d >= -before && d <= after;

        public sealed record Pair(BankLineRow Line, BankEntryRow Entry);
        public sealed class Found
        {
            /// <summary>The same number and amount, and no other entry or line like it.</summary>
            public List<Pair> Sure { get; } = new();
            /// <summary>By LineId: the same amount only; a person decides.</summary>
            public Dictionary<int, (BankEntryRow Entry, int Others)> Perhaps { get; } = new();
        }

        private const int MostNear = 200;
        private sealed class Free(BankEntryRow entry, string key)
        {
            public readonly BankEntryRow Entry = entry;
            public readonly string Key = key;
            public readonly decimal Signed = BankRecRules.Signed(entry);
            /// <summary>The first real word of the party.</summary>
            public readonly string? Name = Words.Matches(entry.Party ?? "").Select(m => m.Value.ToUpperInvariant()).FirstOrDefault(w => w.Length >= 4);
        }
        /// <summary>The first of that day or later.</summary>
        private static int From(Free[] all, DateTime day)
        {
            int a = 0, b = all.Length;
            while (a < b) { var m = (a + b) / 2; if (all[m].Entry.EntryDate < day) a = m + 1; else b = m; }
            return a;
        }

        /// <summary>@entries: those without a line (open, or with a typed date). A pair a person took apart is never sure and not offered again.</summary>
        public static Found Match(IEnumerable<BankLineRow> lines, IEnumerable<BankEntryRow> entries, IEnumerable<BankApartRow> apart)
        {
            var r = new Found();
            var no = apart.Select(a => (a.LineId, Key(a))).ToHashSet();
            var free = entries.Where(e => e.LineId == null).Select(e => new Free(e, Key(e))).ToList();
            var amounts = free.Select(f => f.Signed).ToHashSet();
            var open = lines.Where(l => amounts.Contains(Signed(l))).ToList();
            var usedEntries = new HashSet<string>();
            var usedLines = new HashSet<int>();

            var byNumber = free.SelectMany(f => Numbers(f.Entry).Distinct().Select(n => (n, f))).ToLookup(x => (x.f.Signed, x.n), x => x.f);
            var proved = open.SelectMany(l => NumbersIn(l).SelectMany(n => byNumber[(Signed(l), n)]).Distinct().Where(f => Within(l, f.Entry, 15, 200) && !no.Contains((l.LineId, f.Key))).Select(f => (Line: l, Free: f))).ToList();
            var perLine = proved.GroupBy(p => p.Line.LineId).ToDictionary(g => g.Key, g => g.Count());
            var perEntry = proved.GroupBy(p => p.Free.Key).ToDictionary(g => g.Key, g => g.Count());
            foreach (var p in proved.Where(p => perLine[p.Line.LineId] == 1 && perEntry[p.Free.Key] == 1))
            {
                r.Sure.Add(new Pair(p.Line, p.Free.Entry)); usedLines.Add(p.Line.LineId); usedEntries.Add(p.Free.Key);
            }

            // the same amount: the nearest day first, before that one whose party is named in the line
            var byAmount = free.Where(f => !usedEntries.Contains(f.Key)).OrderBy(f => f.Entry.EntryDate).GroupBy(f => f.Signed).ToDictionary(g => g.Key, g => g.ToArray());
            var near = new List<(BankLineRow Line, Free Free, int Rank)>();
            var count = new Dictionary<int, int>();
            foreach (var l in open.Where(l => !usedLines.Contains(l.LineId)))
            {
                if (!byAmount.TryGetValue(Signed(l), out var all)) continue;
                int first = From(all, l.LineDate.AddDays(-95)), end = From(all, l.LineDate.AddDays(8)), low = From(all, l.LineDate), high = low;
                var text = " " + string.Join(' ', Words.Matches(l.Text).Select(m => m.Value.ToUpperInvariant())) + " ";
                var apartHere = 0;
                // thousands may have the same amount: the nearest are enough
                for (low--; high - low <= MostNear && (low >= first || high < end);)
                {
                    var f = high < end && (low < first || (all[high].Entry.EntryDate - l.LineDate).Days <= (l.LineDate - all[low].Entry.EntryDate).Days) ? all[high++] : all[low--];
                    if (no.Contains((l.LineId, f.Key))) { apartHere++; continue; }
                    near.Add((l, f, Math.Abs((l.LineDate - f.Entry.EntryDate).Days) + (f.Name != null && text.Contains(f.Name) ? 0 : 1000)));
                }
                count[l.LineId] = end - first - apartHere;
            }
            foreach (var (l, f, _) in near.OrderBy(x => x.Rank).ThenBy(x => x.Line.LineId))
            {
                if (usedLines.Contains(l.LineId) || !usedEntries.Add(f.Key)) continue;
                usedLines.Add(l.LineId);
                r.Perhaps[l.LineId] = (f.Entry, count[l.LineId] - 1);
            }
            return r;
        }

        // ── the day ──

        public static BankEntryDto Entry(BankEntryRow e) => Fill(new BankEntryDto(), e);
        private static T Fill<T>(T d, BankEntryRow e) where T : BankEntryDto
        {
            d.Key = Key(e); d.VoucherId = e.VoucherId; d.OldEntryId = e.OldEntryId; d.VoucherTypeId = e.VoucherTypeId; d.VoucherNo = e.VoucherNo; d.Date = e.EntryDate; d.LocationId = e.LocationId; d.BranchName = e.BranchName; d.Party = e.Party;
            d.RefType = e.RefType; d.RefNo = e.RefNo.Length == 0 ? null : e.RefNo; d.Paid = e.DrCr == "C" ? e.Amount : 0; d.Received = e.DrCr == "D" ? e.Amount : 0; d.ClearDate = e.ClearDate;
            return d;
        }
        public static BankClearedItemDto Cleared(BankClearedRow e)
        {
            var d = Fill(new BankClearedItemDto(), e);
            d.MatchId = e.MatchId ?? 0; d.How = e.How ?? 0; d.ByName = e.ByName; d.MadeAt = e.MadeAt; d.LineText = e.LineText;
            return d;
        }

        public static void Show(BankRecDto r, BankHeadRow head, IReadOnlyCollection<BankEntryRow> entries, IReadOnlyCollection<BankLineRow> lines, Found found)
        {
            var open = entries.Where(e => e.EntryDate <= r.To && (e.ClearDate == null || e.ClearDate > r.To)).ToList();
            var ahead = entries.Where(e => e.EntryDate > r.To && e.ClearDate <= r.To).ToList();
            var here = lines.Where(l => l.LineDate <= r.To).ToList();
            r.BooksStart = head.BooksStart; r.BookBalance = head.BookBalance;
            r.PaidCount = open.Count(e => e.DrCr == "C"); r.Paid = open.Where(e => e.DrCr == "C").Sum(e => e.Amount);
            r.ReceivedCount = open.Count(e => e.DrCr == "D"); r.Received = open.Where(e => e.DrCr == "D").Sum(e => e.Amount);
            r.Ahead = ahead.Sum(Signed);
            r.ShouldBe = r.BookBalance + r.Paid - r.Received + r.Ahead;
            r.BankBalance = head.BankBalance; r.BankDate = head.BankDate; r.LastLine = head.LastLine;
            r.LinesNet = here.Sum(Signed);
            r.Difference = head.BankBalance - r.ShouldBe;
            r.NotExplained = r.Difference - r.LinesNet;
            r.Sure = found.Sure.Count;
            r.EntryCount = open.Count; r.Entries = open.Take(MostEntries).Select(Entry).ToList();
            r.AheadEntries = ahead.Take(MostEntries).Select(Entry).ToList();
            r.LineCount = here.Count;
            var sure = found.Sure.ToDictionary(p => p.Line.LineId, p => p.Entry);
            r.Lines = here.Take(MostEntries).Select(l => new BankLineDto
            {
                LineId = l.LineId, Date = l.LineDate, Text = l.Text, RefNo = l.RefNo, Withdrawn = l.Withdrawn, Deposited = l.Deposited,
                Perhaps = sure.TryGetValue(l.LineId, out var s) ? Entry(s) : found.Perhaps.TryGetValue(l.LineId, out var p) ? Entry(p.Entry) : null,
                Others = found.Perhaps.TryGetValue(l.LineId, out var q) ? q.Others : 0,
            }).ToList();
        }

        /// <summary>For choosing by hand: the entries that have no line, those of the same amount first, then the nearest day.</summary>
        public static List<BankEntryDto> Choices(BankLineRow line, IEnumerable<BankEntryRow> entries) => entries.Where(e => e.LineId == null && Within(line, e, 60, 200))
            .OrderBy(e => Signed(e) == Signed(line) ? 0 : e.DrCr == (line.Deposited > 0 ? "D" : "C") ? 1 : 2).ThenBy(e => Math.Abs((line.LineDate - e.EntryDate).Days)).ThenBy(e => e.VoucherId).Take(500).Select(Entry).ToList();

        /// <summary>Why the chosen entries are not this line; null = they are.</summary>
        public static string? SameProblem(BankLineRow line, IReadOnlyCollection<BankEntryRow> chosen)
        {
            if (chosen.Count == 0) return "Choose an entry of the books first.";
            var sum = chosen.Sum(Signed);
            return sum == Signed(line) ? null : string.Create(CultureInfo.InvariantCulture, $"The chosen entries come to {Words2(sum)}, the line of the bank is {Words2(Signed(line))}.");
        }
        private static string Words2(decimal n) => string.Create(CultureInfo.InvariantCulture, $"{Math.Abs(n):#,##0.00} {(n < 0 ? "paid" : "received")}");

        /// <summary>Why this day cannot be the clear date; null = it can. A voucher may be entered some days after the bank took the money.</summary>
        public static string? DateProblem(DateTime entry, DateTime? clear, DateTime today)
        {
            if (clear == null || clear.Value.Year < 2000) return "Enter the day the bank cleared it.";
            if (clear.Value.Date > today) return "The clear date is after today.";
            return clear.Value.Date < entry.AddDays(-60) ? $"The clear date is long before the entry ({entry:dd-MM-yyyy})." : null;
        }

        // ── import ──

        private static string Squeeze(string? s) => Regex.Replace(s ?? "", @"\s+", " ").Trim();
        private static string Cut(string s, int most) => s.Length <= most ? s : s[..most];
        private static string SameLine(DateTime d, string text, string? no, decimal o, decimal i, decimal? b) => string.Create(CultureInfo.InvariantCulture, $"{d:yyyyMMdd}|{text.ToUpperInvariant()}|{(no ?? "").ToUpperInvariant()}|{o:0.00}|{i:0.00}|{b:0.00}");

        /// <summary>The lines as they are kept, oldest first; or why the file is refused.</summary>
        public static (List<BankLineRow> Lines, string? Problem) Read(IReadOnlyCollection<BankImportLineDto>? given, DateTime today)
        {
            var none = new List<BankLineRow>();
            if (given == null || given.Count == 0) return (none, "The file has no lines.");
            if (given.Count > MostImport) return (none, $"Import at most {MostImport:#,##0} lines at a time: download the statement for a shorter period.");
            var n = 0;
            foreach (var l in given)
            {
                n++;
                if (l.Date.Year < 2000) return (none, $"Line {n}: the date is not right.");
                if (l.Date.Date > today) return (none, $"Line {n} is dated {l.Date:dd-MM-yyyy}, after today: the order of day and month in the template may be wrong.");
                var o = Math.Round(l.Withdrawn, 2); var i = Math.Round(l.Deposited, 2);
                if (o < 0 || i < 0 || (o == 0) == (i == 0) || o >= 1e13m || i >= 1e13m) return (none, $"Line {n}: a line has an amount withdrawn or an amount deposited.");
                none.Add(new BankLineRow { LineDate = l.Date.Date, Text = Cut(Squeeze(l.Text), 400), RefNo = Squeeze(l.RefNo) is { Length: > 0 } no ? Cut(no, 60) : null, Withdrawn = o, Deposited = i, Balance = l.Balance is { } b ? Math.Round(b, 2) : null });
            }
            if (Broken(none) is var bad && bad > 1 && bad * 4 > none.Count) return (new(), "The balances do not follow from the amounts: Withdrawn and Deposited may be the wrong way round in the template.");
            return (none.OrderBy(l => l.LineDate).ToList(), null);      // keeps the order within a day
        }

        /// <summary>How many balances do not follow from the line before.</summary>
        public static int Broken(IReadOnlyList<BankLineRow> lines)
        {
            var bad = 0;
            for (var i = 1; i < lines.Count; i++) if (lines[i].Balance is { } b && lines[i - 1].Balance is { } a && a + Signed(lines[i]) != b) bad++;
            return bad;
        }

        /// <summary>The lines that were not imported before. Two equal lines of one day are two lines.</summary>
        public static List<BankLineRow> New(IEnumerable<BankLineRow> lines, IEnumerable<BankLineRow> before)
        {
            var known = before.GroupBy(Name).ToDictionary(g => g.Key, g => g.Count());
            return lines.Where(l => { var k = Name(l); if (known.GetValueOrDefault(k) == 0) return true; known[k]--; return false; }).ToList();
            static string Name(BankLineRow l) => SameLine(l.LineDate, l.Text, l.RefNo, l.Withdrawn, l.Deposited, l.Balance);
        }

        // ── templates ──

        /// <summary>Cleans the template; the text is what is missing, null = it can be saved.</summary>
        public static string? Template(BankTemplateDto t)
        {
            string? C(string? s) => Squeeze(s) is { Length: > 0 } x ? Cut(x, 100) : null;
            t.Name = Squeeze(t.Name); t.ColDate = C(t.ColDate); t.ColText = C(t.ColText); t.ColRef = C(t.ColRef); t.ColOut = C(t.ColOut); t.ColIn = C(t.ColIn); t.ColAmount = C(t.ColAmount); t.ColSide = C(t.ColSide); t.ColBalance = C(t.ColBalance);
            if (t.Name.Length == 0) return "Enter a name for the template.";
            if (t.Name.Length > 60) return "The name has at most 60 characters.";
            if (t.DateOrder is < 1 or > 3) return "Choose how dates are written.";
            if (t.AmountKind is < 1 or > 3) return "Choose how amounts are written.";
            if (t.ColDate == null) return "Choose the column of the date.";
            if (t.ColText == null) return "Choose the column of the description.";
            if (t.AmountKind == 1)
            {
                if (t.ColOut == null || t.ColIn == null) return "Choose the columns of Withdrawn and Deposited.";
                if (t.ColOut == t.ColIn) return "Withdrawn and Deposited are the same column: choose one Amount column instead.";
                t.ColAmount = t.ColSide = null;
            }
            else
            {
                if (t.ColAmount == null) return "Choose the column of the amount.";
                t.ColOut = t.ColIn = null;
                if (t.AmountKind == 3) t.ColSide = null;
            }
            return null;
        }
    }
}
