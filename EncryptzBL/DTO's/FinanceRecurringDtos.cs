namespace EncryptzBL.DTO_s
{
    /// <summary>Duplicate to dates (page 21): copies of a saved voucher on chosen dates.</summary>
    public class DuplicateRequestDto
    {
        public int VoucherId { get; set; }
        /// <summary>"month" = every month from From to To on Day (31 = last day); "dates" = the dates picked.</summary>
        public string Mode { get; set; } = "month";
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public int? Day { get; set; }
        public List<DateTime>? Dates { get; set; }
        /// <summary>Adds " - January 2027" (the copy's month) to the narration.</summary>
        public bool AddMonth { get; set; }
    }

    public class DuplicatePreviewDto
    {
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public string? VoucherNo { get; set; }
        public string? VoucherTypeName { get; set; }
        public decimal Amount { get; set; }
        public string? LinesText { get; set; }
        /// <summary>The bill-wise parties of the voucher: each copy goes to them On account.</summary>
        public List<string> BillWise { get; set; } = new();
        public List<DuplicateRowDto> Rows { get; set; } = new();
        public int Count { get; set; }
        public decimal Total { get; set; }
    }

    public class DuplicateRowDto
    {
        public DateTime Date { get; set; }
        /// <summary>The number it will likely get (the save decides).</summary>
        public string? Number { get; set; }
        public string? Narration { get; set; }
        public bool Ok { get; set; }
        /// <summary>Why it is skipped.</summary>
        public string? Problem { get; set; }
    }

    public class BatchResultDto
    {
        public int BatchId { get; set; }
        public string? BatchNo { get; set; }
        public int Count { get; set; }
        public decimal Total { get; set; }
        public List<string> VoucherNos { get; set; } = new();
        public int Skipped { get; set; }
        /// <summary>Copies that wait for approval (not in Count).</summary>
        public int Waiting { get; set; }
    }

    /// <summary>A recurring schedule: a saved voucher made again every day / week / month / quarter / year.</summary>
    public class RecurringScheduleDto
    {
        public int ScheduleId { get; set; }
        public long? Version { get; set; }
        public int LocationId { get; set; }
        public string? Name { get; set; }
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public int VoucherTypeId { get; set; }
        public string? VoucherTypeName { get; set; }
        public decimal VoucherAmount { get; set; }
        public int VoucherStatus { get; set; }
        public int SeriesId { get; set; }
        public string? SeriesName { get; set; }
        /// <summary>1 Day, 2 Week, 3 Month, 4 Quarter, 5 Year.</summary>
        public int Frequency { get; set; } = 3;
        /// <summary>Month / quarter / year: 1-31 (31 = the last day).</summary>
        public int? DayOfMonth { get; set; }
        public DateTime? StartDate { get; set; }
        public DateTime? EndDate { get; set; }
        public int? MaxRuns { get; set; }
        public int RunsDone { get; set; }
        /// <summary>Null = finished.</summary>
        public DateTime? NextDate { get; set; }
        /// <summary>False = Ask me first (the default): it shows in Due and nothing posts until Post.</summary>
        public bool AutoPost { get; set; }
        public string? NarrationTemplate { get; set; }
        public bool AskAmount { get; set; }
        public bool IsActive { get; set; } = true;
        public DateTime? LastRunAt { get; set; }
        public int? LastVoucherId { get; set; }
        public string? LastVoucherNo { get; set; }
        public DateTime? LastVoucherDate { get; set; }
        /// <summary>Who made it: the night run posts in their name.</summary>
        public int CreatedBy { get; set; }
        /// <summary>The dates due up to today (Due list).</summary>
        public List<DateTime> DueDates { get; set; } = new();
        /// <summary>The next three dates (the form).</summary>
        public List<DateTime> Upcoming { get; set; } = new();
    }

    public class RecurringPageDto
    {
        public List<RecurringScheduleDto> Schedules { get; set; } = new();
        public int DueCount { get; set; }
        public DateTime Today { get; set; }
    }

    public class RecurringPostDto
    {
        /// <summary>The amount of each copy, for a schedule that asks for it at posting.</summary>
        public decimal? Amount { get; set; }
    }

    public class RecurringActiveDto
    {
        public bool IsActive { get; set; }
    }

    /// <summary>A run of Duplicate to dates or of a schedule; Undo cancels all its vouchers.</summary>
    public class VoucherBatchDto
    {
        public int BatchId { get; set; }
        public string? BatchNo { get; set; }
        /// <summary>1 Duplicate, 2 a schedule posted by a user, 3 the night run.</summary>
        public int Source { get; set; }
        public int? SourceVoucherId { get; set; }
        public string? SourceVoucherNo { get; set; }
        public int? ScheduleId { get; set; }
        public string? ScheduleName { get; set; }
        public DateTime MadeAt { get; set; }
        public string? MadeByName { get; set; }
        /// <summary>1 saved, 2 undone.</summary>
        public int Status { get; set; }
        public string? UndoReason { get; set; }
        public DateTime? UndoneAt { get; set; }
        public string? UndoneByName { get; set; }
        public int VoucherCount { get; set; }
        public decimal Total { get; set; }
        /// <summary>Copies that wait for approval (or were sent back); they are in no total.</summary>
        public int Waiting { get; set; }
        public List<BatchVoucherDto> Vouchers { get; set; } = new();
    }

    public class BatchVoucherDto
    {
        public int BatchId { get; set; }
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public decimal Amount { get; set; }
        public int Status { get; set; }
    }

    public class BatchUndoDto
    {
        public string? Reason { get; set; }
    }
}
