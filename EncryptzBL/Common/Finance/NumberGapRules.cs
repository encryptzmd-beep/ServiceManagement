using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The rules of Voucher Number Gaps (page 58) that need no database: which numbers of a series are missing in a year.
    /// An automatic series runs from its start number to its counter. A number typed ahead of the counter leaves numbers that are
    /// still to come, not missing ones. A series typed by hand (a paper book) runs from its first number to its last.
    /// </summary>
    public static class NumberGapRules
    {
        public const int MaxCancelled = 5000, MaxOthers = 20, MaxReason = 200;

        public static (DateTime From, DateTime To, string Key) Year(int start) => (new(start, 4, 1), new(start + 1, 3, 31), $"{start}-{(start + 1) % 100:00}");
        public static int YearOf(DateTime date) => FinanceRules.FinancialYear(date).Item1.Year;

        /// <summary>The last day a number of the period can have; null = the series never restarts.</summary>
        public static DateTime? PeriodEnd(int restartOn, string key, DateTime yearEnd)
            => key == "ALL" ? null : restartOn == 2 && DateTime.TryParseExact(key + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var m) ? m.AddMonths(1).AddDays(-1) : yearEnd;

        public static List<GapSeriesDto> Rows(IEnumerable<GapSeriesRow> series, IReadOnlyCollection<SeriesCounterRow> counters, IReadOnlyCollection<GapRunRow> runs,
            IReadOnlyCollection<GapCancelledRow> cancelled, IReadOnlyCollection<GapReasonRow> reasons, DateTime from, DateTime to, DateTime today)
        {
            var bySeries = runs.ToLookup(r => (r.SeriesId, r.PeriodKey));
            var gone = cancelled.ToLookup(c => (c.SeriesId, c.PeriodKey));
            var why = reasons.ToLookup(r => (r.SeriesId, r.PeriodKey, r.Stem.ToUpperInvariant()));
            var last = counters.ToDictionary(c => (c.SeriesId, c.PeriodKey), c => c.LastNo);
            var keys = runs.Select(r => (r.SeriesId, r.PeriodKey)).Concat(last.Keys).Distinct().ToLookup(k => k.SeriesId, k => k.PeriodKey);
            var made = new List<GapSeriesDto>();
            foreach (var s in series)
                foreach (var key in keys[s.SeriesId].OrderBy(k => k, StringComparer.Ordinal))
                {
                    var mine = bySeries[(s.SeriesId, key)].ToList();
                    int? counter = last.TryGetValue((s.SeriesId, key), out var n) ? n : null;
                    // the numbers in the look of the series, and those the counter has passed
                    var main = mine.Where(r => r.Typed == 0 || (r.FromNo > 0 && Look(s, r.FromNo, r.FirstDate) == r.FirstNo)).ToList();
                    var rest = mine.Except(main).ToList();
                    var books = s.Method == 3 ? rest.Where(r => r.FromNo > 0).GroupBy(r => r.Stem.ToUpperInvariant()).ToList() : new();
                    var others = rest.Except(books.SelectMany(b => b)).Where(r => r.Yr == 1).ToList();
                    var stems = books.Select(b => b.Key).ToHashSet();
                    GapSeriesDto Row(List<GapRunRow> set, string stem, List<GapDto> gaps, IEnumerable<GapCancelledRow> no, List<GapRunRow> beside)
                    {
                        var year = set.Where(r => r.Yr == 1).OrderBy(r => r.FromNo).ToList();
                        foreach (var g in gaps)
                            if (g.Kind == "missing" && why[(s.SeriesId, key, stem.ToUpperInvariant())].FirstOrDefault(r => r.FromNo <= g.From && r.ToNo >= g.To) is { } r)
                                (g.Reason, g.WrittenBy, g.WrittenAt) = (r.Reason, r.WrittenBy, r.WrittenAt);
                        return new GapSeriesDto
                        {
                            SeriesId = s.SeriesId, PeriodKey = key, Stem = stem, VoucherTypeId = s.VoucherTypeId, TypeName = s.TypeName, SeriesName = s.Name, LocationId = s.LocationId, BranchName = s.BranchName,
                            FirstNo = year.FirstOrDefault()?.FirstNo, LastNo = year.MaxBy(r => r.ToNo)?.LastNo,
                            Used = year.Concat(beside).Sum(r => r.Used), Cancelled = year.Concat(beside).Sum(r => r.Cancelled),
                            Missing = gaps.Where(g => g.Kind == "missing").Sum(g => g.Count), ToCome = gaps.Where(g => g.Kind == "later").Sum(g => g.Count), Gaps = gaps,
                            CancelledNos = no.OrderBy(c => c.SeqNo).ThenBy(c => c.VoucherId).Select(c => new GapCancelledDto { VoucherId = c.VoucherId, VoucherNo = c.VoucherNo, VoucherDate = c.VoucherDate, CancelReason = c.CancelReason, CancelledAt = c.CancelledAt, CancelledBy = c.CancelledBy, WithItems = c.WithItems }).ToList(),
                            Others = beside.Take(MaxOthers).Select(r => r.FirstNo == r.LastNo ? r.FirstNo : $"{r.FirstNo} to {r.LastNo}").ToList(), OtherCount = beside.Sum(r => r.Used),
                        };
                    }

                    var end = PeriodEnd(s.RestartOn, key, to);
                    var comes = s.Method != 3 && s.IsActive && (end == null || end >= today.Date);
                    var reached = counter ?? (s.Method == 3 ? 0 : s.StartNo - 1);
                    int? start = s.Method != 3 || counter != null ? s.StartNo : null;
                    var holes = main.Count > 0 || reached >= s.StartNo ? Holes(s, main, start, reached, comes, from, to, today) : new();
                    if (main.Any(r => r.Yr == 1) || holes.Count > 0 || others.Count > 0)
                        made.Add(Row(main, "", holes, gone[(s.SeriesId, key)].Where(c => c.Typed == 0 || !stems.Contains(c.Stem.ToUpperInvariant())), others));
                    foreach (var b in books.OrderBy(b => b.Key, StringComparer.Ordinal))
                    {
                        var set = b.ToList();
                        var h = Holes(s, set, null, 0, false, from, to, today);
                        if (set.Any(r => r.Yr == 1) || h.Count > 0)
                            made.Add(Row(set, set[0].Stem, h, gone[(s.SeriesId, key)].Where(c => c.Typed == 1 && c.Stem.ToUpperInvariant() == b.Key), new()));
                    }
                }
            return made;
        }

        /// <summary>
        /// What no voucher has between the first number and the last (or the counter). start null = from the first number used. A hole belongs
        /// to the year of the voucher after it, so a series that never restarts shows it once.
        /// </summary>
        private static List<GapDto> Holes(GapSeriesRow s, List<GapRunRow> runs, int? start, int reached, bool comes, DateTime from, DateTime to, DateTime today)
        {
            var found = new List<GapDto>();
            var all = runs.OrderBy(r => r.FromNo).ThenBy(r => r.ToNo).ToList();
            long next = Math.Min(start ?? int.MaxValue, all.Count > 0 ? all[0].FromNo : int.MaxValue);
            if (next == int.MaxValue) return found;
            GapRunRow? before = null;
            void Hole(long a, long b, GapRunRow? after)
            {
                var day = (after?.FirstDate ?? before?.LastDate ?? (today.Date > to ? to : today.Date < from ? from : today.Date)).Date;
                if (day < from || day > to) return;
                void Add(long x, long y, string kind)
                {
                    if (x > y) return;
                    found.Add(new GapDto
                    {
                        From = (int)x, To = (int)y, Count = y - x + 1, Kind = kind, FromNo = NumberOf(s, (int)x, before, after, day), ToNo = NumberOf(s, (int)y, before, after, day),
                        Before = before == null ? null : new() { VoucherId = before.LastId, VoucherNo = before.LastNo, Date = before.LastDate, WithItems = before.LastItems },
                        After = after == null ? null : new() { VoucherId = after.FirstId, VoucherNo = after.FirstNo, Date = after.FirstDate, WithItems = after.FirstItems },
                    });
                }
                if (!comes) Add(a, b, "missing");
                else { Add(a, Math.Min(b, reached), "missing"); Add(Math.Max(a, (long)reached + 1), b, "later"); }
            }
            foreach (var r in all)
            {
                if (r.FromNo > next) Hole(next, r.FromNo - 1L, r);
                if (before == null || r.ToNo > before.ToNo) before = r;
                next = Math.Max(next, r.ToNo + 1L);
            }
            if (reached >= next) Hole(next, reached, null);
            return found;
        }

        private static string Look(VoucherSeriesRow s, int no, DateTime date) => FinanceRules.FormatNumber(VoucherRules.FormatOf(s, date), no, date);

        /// <summary>
        /// The missing number as it would be written: in the look of the series when a voucher beside it has that look, else as the
        /// voucher beside it is written (the prefix was changed since, or the numbers are typed).
        /// </summary>
        public static string NumberOf(GapSeriesRow s, int no, GapRunRow? before, GapRunRow? after, DateTime day)
        {
            if (before != null && Look(s, before.ToNo, before.LastDate) == before.LastNo) return Look(s, no, before.LastDate);
            if (after != null && Look(s, after.FromNo, after.FirstDate) == after.FirstNo) return Look(s, no, after.FirstDate);
            return (before == null ? null : Like(before.LastNo, before.ToNo, no)) ?? (after == null ? null : Like(after.FirstNo, after.FromNo, no)) ?? Look(s, no, day);
        }

        /// <summary>CB-101 with 101 → 114: CB-114; zeros in front are kept (INV/0009/A → INV/0010/A).</summary>
        private static string? Like(string written, int its, int no)
        {
            var digits = its.ToString(CultureInfo.InvariantCulture);
            // the last group of digits that is this number
            foreach (var m in System.Text.RegularExpressions.Regex.Matches(written, "[0-9]+").Reverse())
                if (m.Value.TrimStart('0') == digits)
                    return written[..m.Index] + no.ToString(CultureInfo.InvariantCulture).PadLeft(m.Length, '0') + written[(m.Index + m.Length)..];
            return null;
        }

        public static string? CheckReason(GapReasonSaveDto d)
        {
            d.Reason = d.Reason?.Trim(); d.Stem = d.Stem?.Trim() ?? ""; d.PeriodKey = d.PeriodKey?.Trim() ?? "";
            if (string.IsNullOrEmpty(d.Reason)) return "Type the reason.";
            return d.Reason.Length > MaxReason ? $"The reason is at most {MaxReason} characters." : null;
        }
    }
}
