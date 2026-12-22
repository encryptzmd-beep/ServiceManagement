using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Duplicate to dates and recurring schedules (page 21): the rules that need no database.
    /// A copy is a new voucher with the same lines, without bill-wise allocations (a bill-wise party
    /// line goes On account), dated on one of the chosen dates.
    /// </summary>
    public static class RecurringRules
    {
        public const int Day = 1, Week = 2, Month = 3, Quarter = 4, Year = 5;
        public const int SourceDuplicate = 1, SourcePosted = 2, SourceNightRun = 3;
        /// <summary>At most this many copies in one Duplicate run, and dates posted at once for one schedule.</summary>
        public const int MaxCopies = 60;
        public const int MaxNameLength = 80;
        public const string NoDates = "Choose the dates to copy to.";
        public const string TooMany = "At most 60 copies at a time.";

        public static bool CanRecur(int type) => type is VoucherRules.Receipt or VoucherRules.Payment or VoucherRules.Journal
            or VoucherRules.Contra or VoucherRules.CreditNote or VoucherRules.DebitNote;

        public static string FrequencyName(int f) => f switch { Day => "Day", Week => "Week", Month => "Month", Quarter => "Quarter", Year => "Year", _ => "" };

        /// <summary>The day in the month: 31 (or a day the month does not have) is its last day.</summary>
        public static DateTime OnDay(int year, int month, int day)
            => new(year, month, Math.Min(Math.Max(1, day), DateTime.DaysInMonth(year, month)));

        /// <summary>The k-th date of a schedule (k = 0 is the first, on or after its start).</summary>
        public static DateTime Occurrence(int frequency, int? dayOfMonth, DateTime start, int k)
        {
            start = start.Date;
            switch (frequency)
            {
                case Day: return start.AddDays(k);
                case Week: return start.AddDays(7 * k);
                default:
                    var months = frequency == Quarter ? 3 : frequency == Year ? 12 : 1;
                    var day = dayOfMonth ?? start.Day;
                    // the first date is the day in the start month, or in the next period when that day is before the start
                    var first = OnDay(start.Year, start.Month, day);
                    var shift = first < start ? months : 0;
                    var m = new DateTime(start.Year, start.Month, 1).AddMonths(shift + months * k);
                    return OnDay(m.Year, m.Month, day);
            }
        }

        /// <summary>
        /// The next date of a schedule after its last run (null before the first), or null when it has ended
        /// (past its end date, or it ran MaxRuns times).
        /// </summary>
        public static DateTime? NextDate(int frequency, int? dayOfMonth, DateTime start, DateTime? end, int? maxRuns, int runsDone, DateTime? lastRun)
        {
            if (maxRuns.HasValue && runsDone >= maxRuns.Value) return null;
            for (var k = 0; k < 40000; k++)
            {
                var d = Occurrence(frequency, dayOfMonth, start, k);
                if (end.HasValue && d > end.Value.Date) return null;
                if (lastRun == null || d > lastRun.Value.Date) return d;
            }
            return null;
        }

        /// <summary>The next few dates from a date (the schedule form shows three).</summary>
        public static List<DateTime> Upcoming(int frequency, int? dayOfMonth, DateTime start, DateTime? end, int? maxRuns, int runsDone, DateTime? from, int count)
        {
            var list = new List<DateTime>();
            DateTime? last = from?.AddDays(-1);
            var runs = runsDone;
            while (list.Count < count)
            {
                var d = NextDate(frequency, dayOfMonth, start, end, maxRuns, runs, last);
                if (d == null) break;
                list.Add(d.Value);
                last = d; runs++;
            }
            return list;
        }

        /// <summary>The dates a schedule is due on, up to and including a day (at most MaxCopies).</summary>
        public static List<DateTime> DueDates(int frequency, int? dayOfMonth, DateTime start, DateTime? end, int? maxRuns, int runsDone, DateTime? nextDate, DateTime upTo)
        {
            var list = new List<DateTime>();
            if (nextDate == null) return list;
            var d = nextDate;
            var runs = runsDone;
            while (d != null && d.Value.Date <= upTo.Date && list.Count < MaxCopies)
            {
                list.Add(d.Value.Date);
                runs++;
                d = NextDate(frequency, dayOfMonth, start, end, maxRuns, runs, d);
            }
            return list;
        }

        /// <summary>Why a schedule cannot be saved, or null.</summary>
        public static string? ScheduleProblem(RecurringScheduleDto s)
        {
            s.Name = s.Name?.Trim() ?? "";
            s.NarrationTemplate = string.IsNullOrWhiteSpace(s.NarrationTemplate) ? null : s.NarrationTemplate.Trim();
            if (s.Name.Length == 0) return "Type a name for the schedule.";
            if (s.Name.Length > MaxNameLength) return "The name is at most 80 characters.";
            if (s.VoucherId <= 0) return "Choose a saved voucher of this branch to copy.";
            if (s.Frequency is < Day or > Year) return "Choose how often: Day, Week, Month, Quarter or Year.";
            if (s.Frequency is Day or Week) s.DayOfMonth = null;
            else if (s.DayOfMonth is < 1 or > 31) return "Choose the day of the month (31 = the last day).";
            if (s.StartDate == null) return "Enter the start date.";
            s.StartDate = s.StartDate.Value.Date;
            if (s.EndDate.HasValue) { s.EndDate = s.EndDate.Value.Date; s.MaxRuns = null; }
            if (s.EndDate.HasValue && s.EndDate.Value < s.StartDate.Value) return "The end date is before the start.";
            if (s.MaxRuns is < 1 or > 1000) return "The number of times is 1 to 1000.";
            if (s.NarrationTemplate?.Length > 500) return "The narration is at most 500 characters.";
            return null;
        }

        /// <summary>"Rent for {month}" on 05-01-2027 → "Rent for January 2027".</summary>
        public static string? Narration(string? template, DateTime date)
            => template?.Replace("{month}", MonthName(date), StringComparison.OrdinalIgnoreCase);

        public static string MonthName(DateTime d) => d.ToString("MMMM yyyy", CultureInfo.InvariantCulture);

        /// <summary>The dates of a Duplicate run: every month from From to To on a day, or the dates picked (no repeats, in order).</summary>
        public static (List<DateTime> dates, string? problem) DuplicateDates(DuplicateRequestDto r)
        {
            var list = new List<DateTime>();
            if (r.Mode == "dates")
            {
                foreach (var d in r.Dates ?? new()) if (!list.Contains(d.Date)) list.Add(d.Date);
            }
            else
            {
                if (r.From == null || r.To == null) return (list, NoDates);
                if (r.To.Value.Date < r.From.Value.Date) return (list, "The To date is before the From date.");
                var day = r.Day is >= 1 and <= 31 ? r.Day.Value : r.From.Value.Day;
                var m = new DateTime(r.From.Value.Year, r.From.Value.Month, 1);
                while (list.Count <= MaxCopies)
                {
                    var d = OnDay(m.Year, m.Month, day);
                    if (d > r.To.Value.Date) break;
                    if (d >= r.From.Value.Date) list.Add(d);
                    m = m.AddMonths(1);
                }
            }
            list.Sort();
            if (list.Count == 0) return (list, NoDates);
            if (list.Count > MaxCopies) return (new(), TooMany);
            return (list, null);
        }

        /// <summary>Why a copy cannot be on a date (it is skipped), or null.</summary>
        public static string? DateProblem(DateTime date, DateTime? booksStart, DateTime today)
        {
            if (booksStart.HasValue && date.Date < booksStart.Value.Date) return $"before the books start ({booksStart.Value:dd-MM-yyyy}): skipped";
            if (date.Date > today.Date.AddYears(1)) return "more than a year ahead: skipped";
            return null;
        }

        /// <summary>
        /// The copy of a voucher for a date: same lines, no allocations, no instrument numbers (a cheque is not used twice),
        /// the narration given; the amount scaled to a new total when one is asked (each side rounded; the last line on a side takes the difference).
        /// </summary>
        public static VoucherDto Copy(VoucherDto source, DateTime date, int seriesId, string? narration, decimal? newTotal = null)
        {
            var lines = source.Lines.OrderBy(l => l.LineNum).Select(l => new VoucherLineDto
            {
                LineNum = l.LineNum, LedgerId = l.LedgerId, LedgerName = l.LedgerName, DrCr = l.DrCr, Amount = l.Amount,
                CostCentreId = l.CostCentreId, FinProjectId = l.FinProjectId, LineNarration = l.LineNarration,
                InstrumentType = l.InstrumentType, Allocations = new(),
            }).ToList();
            if (newTotal is > 0 && source.Amount > 0 && newTotal.Value != source.Amount)
                foreach (var side in new[] { "D", "C" }) Scale(lines.Where(l => l.DrCr == side).ToList(), source.Amount, newTotal.Value);
            return new VoucherDto
            {
                VoucherId = 0, VoucherTypeId = source.VoucherTypeId, SeriesId = seriesId, LocationId = source.LocationId,
                VoucherDate = date.Date, Reference = source.Reference, Narration = narration, NoteReason = source.NoteReason, Lines = lines,
            };
        }

        private static void Scale(List<VoucherLineDto> side, decimal oldTotal, decimal newTotal)
        {
            if (side.Count == 0) return;
            decimal used = 0;
            for (var i = 0; i < side.Count; i++)
            {
                if (i == side.Count - 1) { side[i].Amount = newTotal - used; break; }
                side[i].Amount = decimal.Round(side[i].Amount * newTotal / oldTotal, 2, MidpointRounding.AwayFromZero);
                used += side[i].Amount;
            }
        }

        /// <summary>"Dr Rent Koratty · Cr Joseph Properties" (the first of each side; "+ 2 more" when there are more).</summary>
        public static string LinesText(VoucherDto v)
        {
            var dr = v.Lines.Where(l => l.DrCr == "D").ToList();
            var cr = v.Lines.Where(l => l.DrCr == "C").ToList();
            string Side(string s, List<VoucherLineDto> ls) => ls.Count == 0 ? "" : $"{s} {ls[0].LedgerName}{(ls.Count > 1 ? $" + {ls.Count - 1} more" : "")}";
            return string.Join(" · ", new[] { Side("Dr", dr), Side("Cr", cr) }.Where(x => x.Length > 0));
        }

        public static string BatchNo(int batchId) => "B-" + batchId.ToString("0000", CultureInfo.InvariantCulture);
    }
}
