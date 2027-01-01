using EncryptzBL.Common.Finance;

namespace EncryptzBL.DTO_s
{
    /// <summary>Voucher Number Gaps (page 58): the numbers of every series in a financial year.</summary>
    public class NumberGapsDto
    {
        /// <summary>The year the financial year begins in: 2026 = 2026-27.</summary>
        public int Year { get; set; }
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        /// <summary>The branch worked in: a voucher opens in its own branch only.</summary>
        public int LocationId { get; set; }
        public List<int> Years { get; set; } = new();
        public List<GapBranchDto> Branches { get; set; } = new();
        public List<GapSeriesDto> Rows { get; set; } = new();
        /// <summary>More cancelled numbers than the page holds: only the newest are here (the counts are right).</summary>
        public bool Cut { get; set; }
    }
    public class GapBranchDto { public int LocationId { get; set; } public string Name { get; set; } = string.Empty; }

    /// <summary>A series in one period (a year, a month, or always). A series typed by hand has a row per text before the number.</summary>
    public class GapSeriesDto
    {
        public int SeriesId { get; set; }
        public string PeriodKey { get; set; } = string.Empty;
        public string Stem { get; set; } = string.Empty;
        public int VoucherTypeId { get; set; }
        public string TypeName { get; set; } = string.Empty;
        public string SeriesName { get; set; } = string.Empty;
        public int LocationId { get; set; }
        public string? BranchName { get; set; }
        public string? FirstNo { get; set; }
        public string? LastNo { get; set; }
        /// <summary>Vouchers, the cancelled ones too.</summary>
        public int Used { get; set; }
        public int Cancelled { get; set; }
        public long Missing { get; set; }
        public long ToCome { get; set; }
        public List<GapDto> Gaps { get; set; } = new();
        public List<GapCancelledDto> CancelledNos { get; set; } = new();
        /// <summary>Numbers typed by hand that do not follow the series: used, but not in its order.</summary>
        public List<string> Others { get; set; } = new();
        public int OtherCount { get; set; }
    }

    public class GapDto
    {
        public int From { get; set; }
        public int To { get; set; }
        public string FromNo { get; set; } = string.Empty;
        public string ToNo { get; set; } = string.Empty;
        public long Count { get; set; }
        /// <summary>missing, or later: the automatic number has not come so far.</summary>
        public string Kind { get; set; } = "missing";
        public GapVoucherDto? Before { get; set; }
        public GapVoucherDto? After { get; set; }
        public string? Reason { get; set; }
        public string? WrittenBy { get; set; }
        public DateTime? WrittenAt { get; set; }
    }
    public class GapVoucherDto { public int VoucherId { get; set; } public string VoucherNo { get; set; } = string.Empty; public DateTime Date { get; set; } public bool WithItems { get; set; } }

    public class GapCancelledDto
    {
        public int VoucherId { get; set; }
        public string VoucherNo { get; set; } = string.Empty;
        public DateTime VoucherDate { get; set; }
        public string? CancelReason { get; set; }
        public DateTime? CancelledAt { get; set; }
        public string? CancelledBy { get; set; }
        public bool WithItems { get; set; }
    }

    public class GapReasonSaveDto
    {
        public int Year { get; set; }
        public int SeriesId { get; set; }
        public string? PeriodKey { get; set; }
        public string? Stem { get; set; }
        public int From { get; set; }
        public int To { get; set; }
        public string? Reason { get; set; }
    }

    // ── rows of fin.sp_NumberGaps ──
    public class GapSeriesRow : VoucherSeriesRow
    {
        public int VoucherTypeId { get; set; }
        public string TypeName { get; set; } = string.Empty;
        public int LocationId { get; set; }
        public string? BranchName { get; set; }
        public bool IsActive { get; set; }
    }
    /// <summary>Numbers without a hole. Typed: above the counter of the series, or the series has none.</summary>
    public class GapRunRow
    {
        public int SeriesId { get; set; }
        public string PeriodKey { get; set; } = string.Empty;
        public int Typed { get; set; }
        public string Stem { get; set; } = string.Empty;
        public int Yr { get; set; } = 1;
        public int FromNo { get; set; }
        public int ToNo { get; set; }
        public int Used { get; set; }
        public int Cancelled { get; set; }
        public int FirstId { get; set; }
        public string FirstNo { get; set; } = string.Empty;
        public DateTime FirstDate { get; set; }
        public bool FirstItems { get; set; }
        public int LastId { get; set; }
        public string LastNo { get; set; } = string.Empty;
        public DateTime LastDate { get; set; }
        public bool LastItems { get; set; }
    }
    public class GapCancelledRow : GapCancelledDto
    {
        public int SeqNo { get; set; }
        public int SeriesId { get; set; }
        public string PeriodKey { get; set; } = string.Empty;
        public int Typed { get; set; }
        public string Stem { get; set; } = string.Empty;
    }
    public class GapReasonRow
    {
        public int SeriesId { get; set; }
        public string PeriodKey { get; set; } = string.Empty;
        public string Stem { get; set; } = string.Empty;
        public int FromNo { get; set; }
        public int ToNo { get; set; }
        public string Reason { get; set; } = string.Empty;
        public DateTime WrittenAt { get; set; }
        public string? WrittenBy { get; set; }
    }
}
