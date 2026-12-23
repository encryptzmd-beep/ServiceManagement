using System.Globalization;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// Finance › Settings › Books Lock (page 26, ProjectDB 91). One date for the tenant: no voucher dated on or before it
    /// is added, changed or cancelled (a trigger on fin.Voucher refuses it), and the opening balances are closed while
    /// the books start inside the locked period. Moving the date back or clearing it is a reopen: it needs a reason.
    /// </summary>
    public static class BooksLockRules
    {
        public const string ReasonNeeded = "Give the reason for reopening the books.";
        public const string NotAfterToday = "The books cannot be locked after today.";
        public const string NotBeforeStart = "The lock date cannot be before the books start.";
        public const string NoChange = "The books are already locked up to that date.";
        public const string AuditEntity = "BooksLock";

        public static string Show(DateTime d) => d.ToString("dd-MM-yyyy", CultureInfo.InvariantCulture);

        /// <summary>The refusal the trigger raises, in the same words.</summary>
        public static string Message(DateTime upTo) =>
            $"Books are locked up to {Show(upTo)}. Choose a later date, or reopen the books for correction.";

        /// <summary>Moving the date earlier, or clearing it, opens days that were locked.</summary>
        public static bool IsReopen(DateTime? current, DateTime? wanted) =>
            current.HasValue && (!wanted.HasValue || wanted.Value.Date < current.Value.Date);

        /// <summary>Why a new lock date may not be saved; null when it may.</summary>
        public static string? SaveProblem(DateTime? current, BooksLockSaveDto dto, DateTime? booksStart, DateTime today)
        {
            var wanted = dto.LockedUpTo?.Date;
            if (wanted == current?.Date) return NoChange;
            if (wanted > today.Date) return NotAfterToday;
            if (wanted.HasValue && booksStart.HasValue && wanted.Value < booksStart.Value.Date.AddDays(-1)) return NotBeforeStart;
            if (IsReopen(current, wanted) && string.IsNullOrWhiteSpace(dto.Reason)) return ReasonNeeded;
            if ((dto.Reason?.Trim().Length ?? 0) > 300) return "Keep the reason under 300 letters.";
            return null;
        }

        /// <summary>The opening balances are dated the day before the books start: locked when that day is locked.</summary>
        public static bool OpeningsLocked(DateTime? lockedUpTo, DateTime? booksStart) =>
            lockedUpTo.HasValue && (!booksStart.HasValue || booksStart.Value.Date <= lockedUpTo.Value.Date);

        public static string? OpeningsProblem(BooksLockDto? l) =>
            l != null && OpeningsLocked(l.LockedUpTo, l.BooksStart)
                ? $"Books are locked up to {Show(l.LockedUpTo!.Value)}, so the opening balances cannot change. Reopen the books for correction first."
                : null;

        /// <summary>Whether a ledger save changes its opening balances (a ledger save always rewrites them).</summary>
        public static bool OpeningsChanged(IEnumerable<LedgerOpeningDto>? old, IEnumerable<LedgerOpeningDto>? now)
        {
            static string Key(IEnumerable<LedgerOpeningDto>? l) => string.Join("|", (l ?? Enumerable.Empty<LedgerOpeningDto>())
                .Where(o => o.Amount > 0).OrderBy(o => o.LocationId)
                .Select(o => $"{o.LocationId}:{o.Amount.ToString("0.00", CultureInfo.InvariantCulture)}:{(o.DrCr == "C" ? "C" : "D")}"));
            return Key(old) != Key(now);
        }

        public static string Changes(DateTime? old, DateTime? now, string? reason) => FinanceRules.Changes(new (string, object?, object?)[]
        {
            ("Locked up to", old.HasValue ? Show(old.Value) : "No lock", now.HasValue ? Show(now.Value) : "No lock"),
            ("Reason", null, string.IsNullOrWhiteSpace(reason) ? null : reason.Trim()),
        });
    }
}
