using System.Reflection;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzAPI.Provisioning;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Credit / Debit Note and Duplicate / Recurring (Finance page 21): the rules without a database.</summary>
    public class FinanceRecurringTests
    {
        private static VoucherLineDto Line(int ledger, string drCr, decimal amount) => new() { LedgerId = ledger, DrCr = drCr, Amount = amount, LedgerName = "L" + ledger };
        private static VoucherDto Note(int type, int? reason, params VoucherLineDto[] lines)
            => new() { VoucherTypeId = type, VoucherDate = new DateTime(2026, 12, 21), NoteReason = reason, Lines = lines.ToList() };

        [Fact]
        public void Credit_and_debit_notes_are_open_and_their_first_line_is_the_party()
        {
            Assert.True(VoucherRules.IsOpen(VoucherRules.CreditNote));
            Assert.True(VoucherRules.IsOpen(VoucherRules.DebitNote));
            Assert.False(VoucherRules.IsOpen(1));   // the sales invoice is not open yet
            Assert.Equal("Party", VoucherRules.Label(VoucherRules.CreditNote, 1));
            Assert.Equal("Line 1", VoucherRules.Label(VoucherRules.DebitNote, 2));
            Assert.False(VoucherRules.HasHeaderLine(VoucherRules.CreditNote));   // not a cash / bank header
            Assert.Equal(new[] { 1, 2, 3, 4, 5 }, VoucherRules.NoteReasons.Keys.OrderBy(k => k));
        }

        [Fact]
        public void A_note_needs_its_party_its_reason_and_a_line()
        {
            Assert.Equal("Choose the party the note is for.", VoucherRules.Prepare(Note(7, 3, new VoucherLineDto { DrCr = "C" }, Line(5, "D", 10))));
            Assert.Equal("Choose the reason.", VoucherRules.Prepare(Note(7, null, Line(4, "C", 10), Line(5, "D", 10))));
            Assert.Equal("Choose the reason.", VoucherRules.Prepare(Note(8, 9, Line(4, "D", 10), Line(5, "C", 10))));
            Assert.Equal("Enter what the note is for: at least one line.", VoucherRules.Prepare(Note(7, 1, Line(4, "C", 10))));
            var ok = Note(7, 2, Line(4, "C", 590), Line(5, "D", 500), Line(6, "D", 90));
            Assert.Null(VoucherRules.Prepare(ok));
            Assert.Equal(590m, ok.Amount);
            // only the party line is settled against bills
            var other = Note(7, 2, Line(4, "C", 10), Line(5, "D", 10));
            other.Lines[1].Allocations = new() { new BillAllocationDto { AllocType = VoucherRules.OnAccount, Amount = 10 } };
            Assert.Equal("Only the party line is settled against bills.", VoucherRules.Prepare(other));
            // a journal keeps no reason
            var jv = new VoucherDto { VoucherTypeId = 5, VoucherDate = new DateTime(2026, 12, 21), NoteReason = 3, Lines = new() { Line(1, "D", 5), Line(2, "C", 5) } };
            Assert.Null(VoucherRules.Prepare(jv));
            Assert.Null(jv.NoteReason);
        }

        [Fact]
        public void A_month_schedule_on_day_31_is_the_last_day_of_each_month()
        {
            var start = new DateTime(2027, 1, 31);
            Assert.Equal(new[] { "2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30" },
                Enumerable.Range(0, 4).Select(k => RecurringRules.Occurrence(RecurringRules.Month, 31, start, k).ToString("yyyy-MM-dd")));
            // a day before the start goes to the next period
            Assert.Equal(new DateTime(2027, 2, 1), RecurringRules.Occurrence(RecurringRules.Month, 1, new DateTime(2027, 1, 5), 0));
            Assert.Equal(new DateTime(2027, 4, 1), RecurringRules.Occurrence(RecurringRules.Quarter, 1, new DateTime(2027, 1, 1), 1));
            Assert.Equal(new DateTime(2028, 1, 1), RecurringRules.Occurrence(RecurringRules.Year, 1, new DateTime(2027, 1, 1), 1));
            Assert.Equal(new DateTime(2027, 1, 15), RecurringRules.Occurrence(RecurringRules.Week, null, new DateTime(2027, 1, 1), 2));
            Assert.Equal(new DateTime(2027, 1, 3), RecurringRules.Occurrence(RecurringRules.Day, null, new DateTime(2027, 1, 1), 2));
        }

        [Fact]
        public void A_schedule_ends_on_its_end_date_or_after_its_count()
        {
            var start = new DateTime(2027, 1, 1);
            Assert.Equal(start, RecurringRules.NextDate(RecurringRules.Month, 1, start, null, null, 0, null));
            Assert.Equal(new DateTime(2027, 2, 1), RecurringRules.NextDate(RecurringRules.Month, 1, start, null, null, 1, start));
            Assert.Null(RecurringRules.NextDate(RecurringRules.Month, 1, start, new DateTime(2027, 3, 31), null, 3, new DateTime(2027, 3, 1)));
            Assert.Null(RecurringRules.NextDate(RecurringRules.Month, 1, start, null, 12, 12, new DateTime(2027, 12, 1)));
            Assert.Equal(new[] { new DateTime(2027, 1, 1), new DateTime(2027, 2, 1), new DateTime(2027, 3, 1) },
                RecurringRules.Upcoming(RecurringRules.Month, 1, start, null, null, 0, start, 3));
            // due up to a day: every date not posted yet, up to it
            Assert.Equal(new[] { new DateTime(2027, 1, 1), new DateTime(2027, 2, 1) },
                RecurringRules.DueDates(RecurringRules.Month, 1, start, null, null, 0, start, new DateTime(2027, 2, 10)));
            Assert.Single(RecurringRules.DueDates(RecurringRules.Month, 1, start, null, 1, 0, start, new DateTime(2027, 6, 1)));
            Assert.Empty(RecurringRules.DueDates(RecurringRules.Month, 1, start, null, null, 0, null, new DateTime(2027, 6, 1)));
        }

        [Fact]
        public void Duplicate_dates_every_month_or_picked()
        {
            var (dates, problem) = RecurringRules.DuplicateDates(new DuplicateRequestDto { Mode = "month", From = new DateTime(2027, 1, 1), To = new DateTime(2027, 3, 1), Day = 1 });
            Assert.Null(problem);
            Assert.Equal(3, dates.Count);
            Assert.Equal(new DateTime(2027, 2, 28), RecurringRules.DuplicateDates(new DuplicateRequestDto { From = new DateTime(2027, 1, 1), To = new DateTime(2027, 3, 1), Day = 31 }).dates[1]);
            Assert.Equal(RecurringRules.NoDates, RecurringRules.DuplicateDates(new DuplicateRequestDto { Mode = "dates" }).problem);
            Assert.Equal("The To date is before the From date.", RecurringRules.DuplicateDates(new DuplicateRequestDto { From = new DateTime(2027, 3, 1), To = new DateTime(2027, 1, 1) }).problem);
            Assert.Equal(RecurringRules.TooMany, RecurringRules.DuplicateDates(new DuplicateRequestDto { From = new DateTime(2027, 1, 1), To = new DateTime(2033, 1, 1), Day = 1 }).problem);
            var picked = RecurringRules.DuplicateDates(new DuplicateRequestDto { Mode = "dates", Dates = new() { new DateTime(2027, 5, 1), new DateTime(2027, 4, 1), new DateTime(2027, 5, 1) } }).dates;
            Assert.Equal(new[] { new DateTime(2027, 4, 1), new DateTime(2027, 5, 1) }, picked);
            Assert.Equal("before the books start (01-04-2026): skipped", RecurringRules.DateProblem(new DateTime(2026, 3, 1), new DateTime(2026, 4, 1), new DateTime(2026, 12, 21)));
            Assert.Equal("more than a year ahead: skipped", RecurringRules.DateProblem(new DateTime(2028, 1, 1), null, new DateTime(2026, 12, 21)));
            Assert.Null(RecurringRules.DateProblem(new DateTime(2027, 1, 1), new DateTime(2026, 4, 1), new DateTime(2026, 12, 21)));
        }

        [Fact]
        public void A_copy_has_no_bills_and_no_cheque_number_and_can_take_a_new_amount()
        {
            var src = new VoucherDto
            {
                VoucherId = 12, VoucherTypeId = 4, SeriesId = 3, LocationId = 1, Amount = 1180, Narration = "Internet", NoteReason = null,
                Lines = new()
                {
                    new VoucherLineDto { LineNum = 1, LedgerId = 9, DrCr = "C", Amount = 1180, InstrumentType = 1, InstrumentNo = "000245" },
                    new VoucherLineDto { LineNum = 2, LedgerId = 4, DrCr = "D", Amount = 1000, Allocations = new() { new BillAllocationDto { AllocType = 1, OpeningBillId = 5, Amount = 1000 } } },
                    new VoucherLineDto { LineNum = 3, LedgerId = 7, DrCr = "D", Amount = 180 },
                },
            };
            var c = RecurringRules.Copy(src, new DateTime(2027, 1, 5), 3, RecurringRules.Narration("Internet for {month}", new DateTime(2027, 1, 5)));
            Assert.Equal(0, c.VoucherId);
            Assert.Equal("Internet for January 2027", c.Narration);
            Assert.All(c.Lines, l => Assert.Empty(l.Allocations));
            Assert.Null(c.Lines[0].InstrumentNo);
            Assert.Equal(new[] { 1180m, 1000m, 180m }, c.Lines.Select(l => l.Amount));
            var scaled = RecurringRules.Copy(src, new DateTime(2027, 1, 5), 3, null, 1200m);
            Assert.Equal(new[] { 1200m, 1016.95m, 183.05m }, scaled.Lines.Select(l => l.Amount));
            Assert.Equal(0m, VoucherRules.Difference(scaled.Lines));
            Assert.Equal("Dr L4 + 1 more · Cr L9", RecurringRules.LinesText(new VoucherDto { Lines = src.Lines.Select(l => { l.LedgerName = "L" + l.LedgerId; return l; }).ToList() }));
            Assert.Equal("B-0006", RecurringRules.BatchNo(6));
        }

        [Fact]
        public void A_schedule_needs_a_name_a_voucher_and_sane_dates()
        {
            RecurringScheduleDto S() => new() { Name = " Rent Koratty ", VoucherId = 12, Frequency = 3, DayOfMonth = 1, StartDate = new DateTime(2027, 1, 1) };
            var ok = S();
            Assert.Null(RecurringRules.ScheduleProblem(ok));
            Assert.Equal("Rent Koratty", ok.Name);
            var weekly = S(); weekly.Frequency = 2;
            Assert.Null(RecurringRules.ScheduleProblem(weekly));
            Assert.Null(weekly.DayOfMonth);
            var x = S(); x.Name = ""; Assert.Equal("Type a name for the schedule.", RecurringRules.ScheduleProblem(x));
            x = S(); x.VoucherId = 0; Assert.Equal("Choose a saved voucher of this branch to copy.", RecurringRules.ScheduleProblem(x));
            x = S(); x.DayOfMonth = 32; Assert.Equal("Choose the day of the month (31 = the last day).", RecurringRules.ScheduleProblem(x));
            x = S(); x.EndDate = new DateTime(2026, 12, 1); Assert.Equal("The end date is before the start.", RecurringRules.ScheduleProblem(x));
            x = S(); x.MaxRuns = 0; Assert.Equal("The number of times is 1 to 1000.", RecurringRules.ScheduleProblem(x));
            x = S(); x.EndDate = new DateTime(2027, 3, 31); x.MaxRuns = 5; Assert.Null(RecurringRules.ScheduleProblem(x)); Assert.Null(x.MaxRuns);   // one end only
            Assert.False(RecurringRules.CanRecur(1));
            Assert.True(RecurringRules.CanRecur(VoucherRules.DebitNote));
        }

        [Fact]
        public void The_night_run_is_once_a_day_after_six()
        {
            Assert.False(FinanceRecurringWorker.Due(new DateTime(2027, 1, 1, 5, 59, 0), DateTime.MinValue));
            Assert.True(FinanceRecurringWorker.Due(new DateTime(2027, 1, 1, 6, 0, 0), DateTime.MinValue));
            Assert.False(FinanceRecurringWorker.Due(new DateTime(2027, 1, 1, 22, 0, 0), new DateTime(2027, 1, 1)));
            Assert.Equal("FinanceRecurringAutoPost", FinanceRecurringWorker.Setting);
        }

        private static (string path, MenuRightKind kind)? Right(Type t, string method)
        {
            var a = t.GetMethod(method)!.GetCustomAttribute<MenuRightAttribute>();
            return a == null ? null : (a.MenuPath, a.Right);
        }

        [Fact]
        public void Every_endpoint_has_its_right()
        {
            var r = typeof(FinanceRecurringController);
            const string m = FinanceRecurringController.RecurringMenu;
            Assert.Equal((m, MenuRightKind.Create), Right(r, nameof(FinanceRecurringController.Duplicate)));
            Assert.Equal((m, MenuRightKind.Create), Right(r, nameof(FinanceRecurringController.DuplicatePreview)));
            Assert.Equal((m, MenuRightKind.View), Right(r, nameof(FinanceRecurringController.List)));
            Assert.Equal((m, MenuRightKind.View), Right(r, nameof(FinanceRecurringController.Batches)));
            Assert.Equal((m, MenuRightKind.Save), Right(r, nameof(FinanceRecurringController.Save)));
            Assert.Equal((m, MenuRightKind.Edit), Right(r, nameof(FinanceRecurringController.Post)));
            Assert.Equal((m, MenuRightKind.Edit), Right(r, nameof(FinanceRecurringController.SetActive)));
            Assert.Equal((m, MenuRightKind.Delete), Right(r, nameof(FinanceRecurringController.Undo)));
            var v = typeof(FinanceVouchersController);
            Assert.Equal((FinanceVouchersController.CreditNoteMenu, MenuRightKind.Save), Right(v, nameof(FinanceVouchersController.CreditNoteSave)));
            Assert.Equal((FinanceVouchersController.CreditNoteMenu, MenuRightKind.Delete), Right(v, nameof(FinanceVouchersController.CreditNoteCancel)));
            Assert.Equal((FinanceVouchersController.DebitNoteMenu, MenuRightKind.View), Right(v, nameof(FinanceVouchersController.DebitNoteOpenBills)));
            Assert.Equal(FinanceVouchersController.DebitNoteMenu, FinanceRecurringController.MenuOf(VoucherRules.DebitNote));
            Assert.Null(FinanceRecurringController.MenuOf(1));
        }
    }
}
