namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Vouchers (page 9, ProjectDB 72): the shell, first used by Journal
    // =========================================================================

    /// <summary>A voucher with its lines. Status 1 Saved, 3 Cancelled.</summary>
    public class VoucherDto
    {
        public int VoucherId { get; set; }
        /// <summary>The copy that was opened; a save on an older copy is refused (who changed it is named).</summary>
        public long? Version { get; set; }
        public int VoucherTypeId { get; set; }
        public string? VoucherTypeName { get; set; }
        public int SeriesId { get; set; }
        public string? SeriesName { get; set; }
        public int LocationId { get; set; }
        public string? LocationName { get; set; }
        public string? VoucherNo { get; set; }
        /// <summary>A typed number, for a series numbered by hand (or Automatic + override). Only on a new voucher.</summary>
        public string? ManualNo { get; set; }
        public DateTime? VoucherDate { get; set; }
        public string? Reference { get; set; }
        public string? Narration { get; set; }
        public decimal Amount { get; set; }
        public int Status { get; set; } = 1;
        public string? CancelReason { get; set; }
        public DateTime? CancelledAt { get; set; }
        public string? CancelledByName { get; set; }
        public DateTime? CreatedAt { get; set; }
        public string? CreatedByName { get; set; }
        public DateTime? ModifiedAt { get; set; }
        public string? ModifiedByName { get; set; }
        public int? PreviousId { get; set; }
        public int? NextId { get; set; }
        public List<VoucherLineDto> Lines { get; set; } = new();
    }

    public class VoucherLineDto
    {
        public int LineNum { get; set; }
        public int LedgerId { get; set; }
        public string? LedgerName { get; set; }
        public string? GroupName { get; set; }
        public int TrackBy { get; set; }
        /// <summary>D or C.</summary>
        public string DrCr { get; set; } = "D";
        public decimal Amount { get; set; }
        public int? CostCentreId { get; set; }
        public string? CostCentreName { get; set; }
        public int? FinProjectId { get; set; }
        public string? ProjectName { get; set; }
        public string? LineNarration { get; set; }
        /// <summary>The ledger's kind (2 bank, 3 cash), read only: an instrument goes on a bank line.</summary>
        public int? LedgerKind { get; set; }
        /// <summary>A bank line's instrument: 1 Cheque, 2 NEFT, 3 RTGS, 4 IMPS, 5 UPI, 9 Other (ProjectDB 73).</summary>
        public int? InstrumentType { get; set; }
        /// <summary>The cheque number or UTR.</summary>
        public string? InstrumentNo { get; set; }
        public DateTime? InstrumentDate { get; set; }
    }

    /// <summary>What a new voucher of a type starts with at the caller's branch.</summary>
    public class VoucherNewDto
    {
        public int VoucherTypeId { get; set; }
        public int LocationId { get; set; }
        public List<VoucherSeriesPickDto> Series { get; set; } = new();
        /// <summary>The series to start with: the user's default, else the branch default.</summary>
        public int? SeriesId { get; set; }
        public DateTime VoucherDate { get; set; }
        public DateTime? BooksStart { get; set; }
        public List<string> Narrations { get; set; } = new();
    }

    /// <summary>A series that can be chosen, with the number the next voucher would get on the start date.</summary>
    public class VoucherSeriesPickDto
    {
        public int SeriesId { get; set; }
        public string Name { get; set; } = string.Empty;
        /// <summary>1 automatic, 2 automatic + override, 3 manual.</summary>
        public int Method { get; set; } = 1;
        public string? NextNo { get; set; }
    }

    public class VoucherListQueryDto
    {
        public int Type { get; set; } = 5;
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Search { get; set; }
        public bool Cancelled { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    public class VoucherRowDto
    {
        public int VoucherId { get; set; }
        public DateTime VoucherDate { get; set; }
        public string? VoucherNo { get; set; }
        public string? Reference { get; set; }
        public string? Narration { get; set; }
        public decimal Amount { get; set; }
        public int Status { get; set; }
        public string? FirstDebit { get; set; }
        public string? FirstCredit { get; set; }
        public int LineCount { get; set; }
    }

    public class VoucherPageDto
    {
        public List<VoucherRowDto> Rows { get; set; } = new();
        public bool HasMore { get; set; }
    }

    public class VoucherCancelDto
    {
        public long? Version { get; set; }
        public string? Reason { get; set; }
    }

    /// <summary>The answer of a save: the voucher and its number.</summary>
    public class VoucherSavedDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
    }

    /// <summary>One version of a voucher (History): C created, U changed, X cancelled.</summary>
    public class VoucherAuditDto
    {
        public long AuditId { get; set; }
        public int Version { get; set; }
        public string Action { get; set; } = "C";
        public string? Snapshot { get; set; }
        public string? ChangedByName { get; set; }
        public DateTime ChangedAt { get; set; }
        public string? Ip { get; set; }
    }

    /// <summary>A ledger's balance at the caller's branch, for the line panel. Dr is plus.</summary>
    public class LedgerBalanceDto
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public string? GroupName { get; set; }
        public int TrackBy { get; set; }
        public bool IsActive { get; set; }
        public decimal Balance { get; set; }
    }
}
