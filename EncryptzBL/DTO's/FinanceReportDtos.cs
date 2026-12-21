using System;
using System.Collections.Generic;

namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Finance › Reports › Ledger (page 13): ProjectDB/76_Finance_Ledger_Report.sql
    // =========================================================================

    public class LedgerReportQueryDto
    {
        public int LedgerId { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 500;
    }

    public class LedgerReportDto
    {
        public LedgerReportHeadDto Ledger { get; set; } = new();
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        /// <summary>Balance at From (+ Dr, − Cr), the period's totals, and the balance at To.</summary>
        public decimal Opening { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Closing { get; set; }
        public int Entries { get; set; }
        /// <summary>The branch the report is of (the one chosen at the top).</summary>
        public string? BranchName { get; set; }
        /// <summary>Pending of the party's bills past their due date (a bill-wise party only).</summary>
        public decimal? Overdue { get; set; }
        public bool HasMore { get; set; }
        public List<LedgerReportRowDto> Rows { get; set; } = new();
    }

    public class LedgerReportHeadDto
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public string? GroupName { get; set; }
        public int Nature { get; set; }
        public bool IsBillWise { get; set; }
        public int? CreditDays { get; set; }
        public string? GSTIN { get; set; }
        public string? Address { get; set; }
        public string? Pin { get; set; }
        public string? Mobile { get; set; }
        public bool IsActive { get; set; }
        public int? CustomerId { get; set; }
        /// <summary>0 other, 1 party, 2 bank, 3 cash, 4 tax ...</summary>
        public int LedgerKind { get; set; }
    }

    /// <summary>One voucher of the period: this ledger's debit and credit in it, the balance after it, its lines and bills.</summary>
    public class LedgerReportRowDto
    {
        public int RowNo { get; set; }
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public string? VoucherTypeName { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public string? Reference { get; set; }
        public string? Narration { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Balance { get; set; }
        public List<LedgerReportLineDto> Lines { get; set; } = new();
        public List<LedgerReportAllocDto> Allocations { get; set; } = new();
    }

    public class LedgerReportLineDto
    {
        public int VoucherId { get; set; }
        public int LineNum { get; set; }
        public int LedgerId { get; set; }
        public string? LedgerName { get; set; }
        public int LedgerKind { get; set; }
        public string? DrCr { get; set; }
        public decimal Amount { get; set; }
        public string? LineNarration { get; set; }
        public int? InstrumentType { get; set; }
        public string? InstrumentNo { get; set; }
        public DateTime? InstrumentDate { get; set; }
    }

    public class LedgerReportAllocDto
    {
        public int VoucherId { get; set; }
        public int LineNum { get; set; }
        public int LedgerId { get; set; }
        /// <summary>1 Against, 2 New ref, 3 Advance, 4 On account.</summary>
        public int AllocType { get; set; }
        public decimal Amount { get; set; }
        public string? RefNo { get; set; }
    }

    /// <summary>A reference of a bill-wise party at the branch (Bills tab).</summary>
    public class LedgerBillDto
    {
        /// <summary>O = opening bill, V = made by a voucher (New ref / Advance).</summary>
        public string? Source { get; set; }
        /// <summary>1 bill, 2 new ref, 3 advance.</summary>
        public int RefKind { get; set; }
        public string? RefNo { get; set; }
        public DateTime RefDate { get; set; }
        public DateTime? DueDate { get; set; }
        public string? DrCr { get; set; }
        public int? VoucherId { get; set; }
        public int? VoucherTypeId { get; set; }
        public string? VoucherNo { get; set; }
        public decimal Original { get; set; }
        public decimal Settled { get; set; }
        public decimal Pending { get; set; }
        public int? OverdueDays { get; set; }
        public string? SettledBy { get; set; }
    }
}
