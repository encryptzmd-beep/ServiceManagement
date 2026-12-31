using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The rules of a voucher (page 9) that do not need the database. fin.sp_Voucher_Save checks the same
    /// again (and what needs the database: books start, financial year, ledgers, projects, the version).
    /// </summary>
    public static class VoucherRules
    {
        public const int Journal = 5;
        public const int Contra = 6;
        /// <summary>Receipt (page 11): line 1 is the cash / bank ledger it is received in (Dr), the others are credits.</summary>
        public const int Receipt = 3;
        /// <summary>Payment (page 12): line 1 is the cash / bank ledger it is paid from (Cr), the others are debits.</summary>
        public const int Payment = 4;
        /// <summary>Credit Note (page 21, accounts only): line 1 is the party credited (Cr), the others are debits.</summary>
        public const int CreditNote = 7;
        /// <summary>Debit Note (page 21, accounts only): line 1 is the party debited (Dr), the others are credits.</summary>
        public const int DebitNote = 8;
        /// <summary>The voucher types that can be saved so far.</summary>
        public static bool IsOpen(int type) => type == Journal || type == Contra || type == Receipt || type == Payment || type == CreditNote || type == DebitNote;
        /// <summary>A Credit or Debit Note: its first line is the party, and it needs a reason.</summary>
        public static bool IsNote(int type) => type == CreditNote || type == DebitNote;
        /// <summary>The reasons of a Credit / Debit Note (fin.Voucher.NoteReason).</summary>
        public static readonly IReadOnlyDictionary<int, string> NoteReasons = new Dictionary<int, string>
        {
            [1] = "Goods returned", [2] = "Rate difference", [3] = "Discount", [4] = "Damaged / short", [5] = "Other",
        };
        /// <summary>Its first line is a header (Received in / Paid from / Party) and its lines are numbered after it.</summary>
        public static bool HasFirstLine(int type) => HasHeaderLine(type) || IsNote(type);
        /// <summary>Allocation types of a bill-wise line.</summary>
        public const int AgainstRef = 1, NewRef = 2, Advance = 3, OnAccount = 4;

        /// <summary>A Receipt or Payment: its first line is the cash / bank header.</summary>
        public static bool HasHeaderLine(int type) => type == Receipt || type == Payment;

        /// <summary>How a line is named in a message: line 1 of a Receipt is "Received in", of a Payment "Paid from"; the next is "Line 1".</summary>
        public static string Label(int type, int lineNum) => HasFirstLine(type)
            ? (lineNum == 1 ? (type == Receipt ? "Received in" : type == Payment ? "Paid from" : "Party") : $"Line {lineNum - 1}")
            : $"Line {lineNum}";
        /// <summary>A bank line's instrument: 1 Cheque, 2 NEFT, 3 RTGS, 4 IMPS, 5 UPI, 9 Other.</summary>
        public static readonly int[] Instruments = { 1, 2, 3, 4, 5, 9 };
        public const int MaxLines = 100;
        public const int StatusSaved = 1;
        public const int StatusCancelled = 3;

        /// <summary>The series counter period of a date: yearly 2026-27, monthly 2026-12, never ALL.</summary>
        public static string PeriodKey(int restartOn, DateTime date)
        {
            if (restartOn == 2) return date.ToString("yyyy-MM", CultureInfo.InvariantCulture);
            if (restartOn == 1)
            {
                var (start, _) = FinanceRules.FinancialYear(date);
                return $"{start:yyyy}-{start.AddYears(1):yy}";
            }
            return "ALL";
        }

        /// <summary>The look of a series' numbers on a date, from the series row of fin.sp_Voucher_NewInfo.</summary>
        public static NumberFormat FormatOf(VoucherSeriesRow s, DateTime date) => InPeriod(new NumberFormat
        {
            PrefixText = s.PrefixText, SuffixText = s.SuffixText, Separator = s.Separator, IncludeBranch = s.IncludeBranch,
            BranchCode = s.BranchCode, FyFormat = s.FyFormat, IncludeMonth = s.IncludeMonth, PartOrder = s.PartOrder, Digits = s.Digits,
        }, s.RestartOn, s.PlainOn, date);

        /// <summary>
        /// A series that restarts without the year (or month) in its number would give the same number twice. It keeps its look in the
        /// period of plainOn, the day it was made; in every other period the missing part is added: SI/0001, then SI/27-28/0001.
        /// The year is written 2728 when the number would be longer than GST allows. plainOn null = never added (ProjectDB 134 not run, or a new series).
        /// </summary>
        public static NumberFormat InPeriod(NumberFormat f, int restartOn, DateTime? plainOn, DateTime date)
        {
            var monthly = restartOn == 2;
            if (restartOn is not (1 or 2) || plainOn == null || (f.FyFormat > 0 && (!monthly || f.IncludeMonth))) return f;
            var span = monthly && !f.IncludeMonth ? 2 : 1;      // with the month in it, a number comes back only after a year
            if (PeriodKey(span, plainOn.Value) == PeriodKey(span, date)) return f;
            var made = new NumberFormat
            {
                PrefixText = f.PrefixText, SuffixText = f.SuffixText, Separator = f.Separator, IncludeBranch = f.IncludeBranch, BranchCode = f.BranchCode,
                FyFormat = f.FyFormat > 0 ? f.FyFormat : 1, IncludeMonth = f.IncludeMonth || monthly, PartOrder = f.PartOrder, Digits = f.Digits,
            };
            if (FinanceRules.LongestNumberLength(made) > FinanceRules.GstNumberMaxLength) made.FyFormat = 3;
            return made;
        }

        /// <summary>The last number the series gave in the period of the date; the one before the start number when it gave none.</summary>
        public static int LastNo(VoucherSeriesRow s, IEnumerable<SeriesCounterRow> counters, DateTime date)
        {
            var key = PeriodKey(s.RestartOn, date);
            return counters.FirstOrDefault(c => c.SeriesId == s.SeriesId && c.PeriodKey == key)?.LastNo ?? s.StartNo - 1;
        }

        /// <summary>The number the next voucher of the series gets on the date, numbers typed by hand not looked at (NextNos does).</summary>
        public static string NextNo(VoucherSeriesRow s, IEnumerable<SeriesCounterRow> counters, DateTime date)
            => FinanceRules.FormatNumber(FormatOf(s, date), LastNo(s, counters, date) + 1, date);

        /// <summary>
        /// The number each series gives next on the date (shown as "next: …"; the save decides): like the save it passes over the numbers
        /// that are used already. taken answers which of the asked numbers are used; asked in growing steps, one call for all series.
        /// </summary>
        public static async Task<Dictionary<int, string>> NextNos(IEnumerable<VoucherSeriesRow> series, IReadOnlyCollection<SeriesCounterRow> counters, DateTime date,
            Func<IReadOnlyCollection<(int SeriesId, string No)>, Task<HashSet<(int, string)>>> taken)
        {
            var made = new Dictionary<int, string>();
            var open = series.Where(s => s.Method != 3).Select(s => (s, last: LastNo(s, counters, date))).ToList();
            for (var (step, round) = (10, 0); open.Count > 0 && round < 4; step *= 10, round++)
            {
                var asked = open.Select(o => (o.s, o.last, nos: Enumerable.Range(1, step).Select(i => FinanceRules.FormatNumber(FormatOf(o.s, date), o.last + i, date)).ToList())).ToList();
                var used = await taken(asked.SelectMany(a => a.nos.Select(n => (a.s.SeriesId, n))).ToList());
                open.Clear();
                foreach (var a in asked)
                    if (a.nos.FirstOrDefault(n => !used.Contains((a.s.SeriesId, n))) is { } free) made[a.s.SeriesId] = free;
                    else open.Add((a.s, a.last + step));
            }
            foreach (var o in open) made[o.s.SeriesId] = FinanceRules.FormatNumber(FormatOf(o.s, date), o.last + 1, date);
            return made;
        }

        /// <summary>The date a new voucher starts with: today, or the last date the user used (Finance Settings › General).</summary>
        public static DateTime DefaultDate(string? setting, DateTime? lastUsed, DateTime today, DateTime? booksStart)
        {
            var d = setting == "LastUsed" && lastUsed.HasValue ? lastUsed.Value.Date : today.Date;
            return booksStart.HasValue && d < booksStart.Value ? booksStart.Value.Date : d;
        }

        /// <summary>Trims the voucher and its lines; null when it may be sent to the save, else why not.</summary>
        public static string? Prepare(VoucherDto v)
        {
            v.Reference = Clean(v.Reference);
            v.Narration = Clean(v.Narration);
            v.ManualNo = Clean(v.ManualNo);
            if (v.VoucherDate == null) return "Enter the date.";
            if (v.Reference?.Length > 50) return "The reference is at most 50 characters.";
            if (v.Narration?.Length > 500) return "The narration is at most 500 characters.";
            if (v.ManualNo?.Length > 30) return "The number is at most 30 characters.";
            if (v.ManualNo != null && !System.Text.RegularExpressions.Regex.IsMatch(v.ManualNo, @"^[A-Za-z0-9/\-]+$"))
                return "The number may use letters, digits, / and - only (GST rule).";

            // an empty line on the screen is not a line
            var receipt = v.VoucherTypeId == Receipt;
            var note = IsNote(v.VoucherTypeId);
            var header = HasFirstLine(v.VoucherTypeId);
            if (!note) v.NoteReason = null;
            // the first line of a Receipt / Payment / note is its header (Received in / Paid from / Party) and is kept even while empty
            v.Lines = (v.Lines ?? new()).Where((l, i) => (header && i == 0) || l.LedgerId > 0 || l.Amount != 0).ToList();
            if (note && (v.Lines.Count == 0 || v.Lines[0].LedgerId <= 0)) return "Choose the party the note is for.";
            if (header && (v.Lines.Count == 0 || v.Lines[0].LedgerId <= 0))
                return $"Choose where the money is {(receipt ? "received" : "paid from")}: a cash or bank ledger.";
            if (note && (v.NoteReason == null || !NoteReasons.ContainsKey(v.NoteReason.Value))) return "Choose the reason.";
            if (v.Lines.Count < 2) return note ? "Enter what the note is for: at least one line."
                : header ? $"Enter who the money is {(receipt ? "received from" : "paid to")}." : "Enter at least two lines.";
            if (v.Lines.Count > MaxLines + (header ? 1 : 0)) return $"A voucher has at most {MaxLines} lines.";
            for (var i = 0; i < v.Lines.Count; i++)
            {
                var l = v.Lines[i];
                l.LineNum = i + 1;
                var at = Label(v.VoucherTypeId, i + 1);
                l.DrCr = (l.DrCr ?? "").Trim().ToUpperInvariant();
                l.LineNarration = Clean(l.LineNarration);
                l.InstrumentNo = Clean(l.InstrumentNo);
                // the bank a cheque is drawn on is kept on a Receipt only
                l.DrawnOn = receipt ? Clean(l.DrawnOn) : null;
                if (l.InstrumentType == 0) l.InstrumentType = null;
                if (l.InstrumentType == null && l.InstrumentNo == null) l.InstrumentDate = null;
                if (l.LedgerId <= 0) return $"{at}: choose a ledger.";
                if (l.DrCr != "D" && l.DrCr != "C") return $"{at}: choose Dr or Cr.";
                if (l.Amount <= 0) return $"{at}: enter an amount above zero.";
                if (decimal.Round(l.Amount, 2) != l.Amount) return $"{at}: at most 2 decimals.";
                if (l.Amount > 999_999_999_999m) return $"{at}: the amount is too large.";
                if (l.LineNarration?.Length > 200) return $"{at}: the line narration is at most 200 characters.";
                if (l.InstrumentType != null && !Instruments.Contains(l.InstrumentType.Value)) return $"{at}: choose the instrument: Cheque, NEFT, RTGS, IMPS, UPI or Other.";
                if (l.InstrumentNo?.Length > 30) return $"{at}: the cheque number or UTR is at most 30 characters.";
                if (l.DrawnOn?.Length > 40) return $"{at}: the bank the cheque is drawn on is at most 40 characters.";
                if (AllocationProblem(l, at) is { } bad) return bad;
                if (note && i > 0 && l.Allocations.Count > 0) return "Only the party line is settled against bills.";
            }
            var diff = Difference(v.Lines);
            if (diff != 0) return $"Debit and credit must be equal: difference {Money(Math.Abs(diff))} {(diff > 0 ? "Dr" : "Cr")}.";
            v.Amount = v.Lines.Where(l => l.DrCr == "D").Sum(l => l.Amount);
            return null;
        }

        /// <summary>Trims a line's allocations; null when they are fine, else why not. Their total is the line amount.</summary>
        public static string? AllocationProblem(VoucherLineDto l, string at)
        {
            l.Allocations = (l.Allocations ?? new()).Where(a => a.Amount != 0 || a.OpeningBillId > 0 || a.AgainstAllocationId > 0 || !string.IsNullOrWhiteSpace(a.RefNo)).ToList();
            if (l.Allocations.Count == 0) return null;
            foreach (var a in l.Allocations)
            {
                a.RefNo = Clean(a.RefNo);
                if (a.OpeningBillId <= 0) a.OpeningBillId = null;
                if (a.AgainstAllocationId <= 0) a.AgainstAllocationId = null;
                if (a.AllocType is < AgainstRef or > OnAccount) return $"{at}: choose Against ref, New ref, Advance or On account.";
                if (a.Amount <= 0 || decimal.Round(a.Amount, 2) != a.Amount) return $"{at}: every bill-wise row needs an amount above zero (2 decimals).";
                if (a.AllocType == AgainstRef && (a.OpeningBillId == null) == (a.AgainstAllocationId == null)) return $"{at}: choose the bill it is against.";
                if (a.AllocType != AgainstRef) { a.OpeningBillId = null; a.AgainstAllocationId = null; }
                if (a.AllocType is AgainstRef or OnAccount) a.RefNo = null;
                if (a.AllocType != NewRef) a.DueDate = null;
                if (a.AllocType == NewRef && a.RefNo == null) return $"{at}: type the number of the new reference.";
                if (a.RefNo?.Length > 40) return $"{at}: a reference number is at most 40 characters.";
            }
            var total = l.Allocations.Sum(a => a.Amount);
            if (total != l.Amount)
                return $"Allocate {Money(l.Amount)} on {char.ToLowerInvariant(at[0])}{at[1..]}: {Money(Math.Abs(l.Amount - total))} {(total < l.Amount ? "is left" : "too much")}.";
            var dup = l.Allocations.Where(a => a.RefNo != null).GroupBy(a => a.RefNo!, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1);
            if (dup != null) return $"Reference {dup.Key} is typed twice.";
            return null;
        }

        /// <summary>Debit minus credit.</summary>
        public static decimal Difference(IEnumerable<VoucherLineDto> lines)
            => lines.Sum(l => l.DrCr == "D" ? l.Amount : l.DrCr == "C" ? -l.Amount : 0);

        /// <summary>1,24,500.00: the Indian grouping the screens use.</summary>
        public static string Money(decimal v) => v.ToString("#,##,##0.00", CultureInfo.GetCultureInfo("en-IN"));

        /// <summary>The lines as fin.sp_Voucher_Save reads them.</summary>
        public static string LinesJson(IEnumerable<VoucherLineDto> lines)
            => System.Text.Json.JsonSerializer.Serialize(lines.Select(l => new
            {
                ledgerId = l.LedgerId, drCr = l.DrCr, amount = l.Amount, costCentreId = l.CostCentreId, finProjectId = l.FinProjectId,
                lineNarration = l.LineNarration, instrumentType = l.InstrumentType, instrumentNo = l.InstrumentNo,
                instrumentDate = l.InstrumentDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), drawnOn = l.DrawnOn,
                allocations = (l.Allocations ?? new()).Select(a => new
                {
                    allocType = a.AllocType, refNo = a.RefNo, dueDate = a.DueDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                    openingBillId = a.OpeningBillId, againstAllocationId = a.AgainstAllocationId, amount = a.Amount,
                }),
            }));

        private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    }

    /// <summary>A series row of fin.sp_Voucher_NewInfo.</summary>
    public class VoucherSeriesRow
    {
        public int SeriesId { get; set; }
        public string Name { get; set; } = string.Empty;
        public string? PrefixText { get; set; }
        public string? SuffixText { get; set; }
        public string? Separator { get; set; }
        public bool IncludeBranch { get; set; }
        public string? BranchCode { get; set; }
        public int FyFormat { get; set; }
        public bool IncludeMonth { get; set; }
        public string? PartOrder { get; set; }
        public int Digits { get; set; } = 4;
        public int StartNo { get; set; } = 1;
        public int RestartOn { get; set; } = 1;
        /// <summary>A day of the period whose numbers carry no year (ProjectDB 134).</summary>
        public DateTime? PlainOn { get; set; }
        public int Method { get; set; } = 1;
        public bool IsDefault { get; set; }
        public bool IsUserDefault { get; set; }
    }

    public class SeriesCounterRow
    {
        public int SeriesId { get; set; }
        public string PeriodKey { get; set; } = "ALL";
        public int LastNo { get; set; }
    }
}
