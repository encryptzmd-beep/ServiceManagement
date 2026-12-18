using System;
using System.Collections.Generic;

namespace EncryptzBL.DTO_s
{
    // =========================================================================
    // Finance › Masters › Opening Balances (page 3): ProjectDB/64_Finance_Openings.sql
    // =========================================================================

    /// <summary>One ledger in the openings grid, with its opening in the branch (or all branches added up).</summary>
    public class OpeningRowDto
    {
        public int LedgerId { get; set; }
        public string Name { get; set; } = string.Empty;
        public int GroupId { get; set; }
        public string GroupName { get; set; } = string.Empty;
        /// <summary>1 Asset, 2 Liability, 3 Income, 4 Expense.</summary>
        public int Nature { get; set; }
        public int LedgerKind { get; set; }
        public bool IsBillWise { get; set; }
        /// <summary>0 Branch only, 1 Cost centre, 2 Project.</summary>
        public int TrackBy { get; set; }
        public int? CreditDays { get; set; }
        public string? SystemKey { get; set; }
        public bool IsActive { get; set; }
        public decimal Amount { get; set; }
        /// <summary>D or C.</summary>
        public string DrCr { get; set; } = "D";
        public int BillCount { get; set; }
        public int SplitCount { get; set; }
    }

    public class OpeningGridDto
    {
        /// <summary>Finance Settings › books start; null while it is not set.</summary>
        public DateTime? BooksStart { get; set; }
        public List<OpeningRowDto> Rows { get; set; } = new();
    }

    /// <summary>A typed opening of a plain ledger; amount 0 removes it.</summary>
    public class OpeningEntryDto
    {
        public int LedgerId { get; set; }
        public decimal Amount { get; set; }
        public string DrCr { get; set; } = "D";
    }

    public class OpeningSaveDto
    {
        public int LocationId { get; set; }
        public List<OpeningEntryDto> Rows { get; set; } = new();
    }

    /// <summary>A cost centre (and project) row of a ledger tracked by cost centre or project.</summary>
    public class OpeningSplitDto
    {
        public int OpeningSplitId { get; set; }
        public int CostCentreId { get; set; }
        public string? CostCentreName { get; set; }
        public int? FinProjectId { get; set; }
        public string? ProjectName { get; set; }
        public decimal Amount { get; set; }
        public string DrCr { get; set; } = "D";
    }

    public class OpeningSplitSaveDto
    {
        public int LedgerId { get; set; }
        public int LocationId { get; set; }
        public List<OpeningSplitDto> Rows { get; set; } = new();
    }

    /// <summary>An open bill (or advance) of a bill-wise party on the books start.</summary>
    public class OpeningBillDto
    {
        public int OpeningBillId { get; set; }
        /// <summary>1 Bill, 2 Advance / on account.</summary>
        public int RefType { get; set; } = 1;
        public string BillNo { get; set; } = string.Empty;
        public DateTime? BillDate { get; set; }
        public DateTime? DueDate { get; set; }
        public int? CostCentreId { get; set; }
        public string? CostCentreName { get; set; }
        public int? FinProjectId { get; set; }
        public string? ProjectName { get; set; }
        public decimal Amount { get; set; }
        public string DrCr { get; set; } = "D";
        public string? Notes { get; set; }
    }

    public class OpeningBillSaveDto
    {
        public int LedgerId { get; set; }
        public int LocationId { get; set; }
        public List<OpeningBillDto> Rows { get; set; } = new();
    }
}
