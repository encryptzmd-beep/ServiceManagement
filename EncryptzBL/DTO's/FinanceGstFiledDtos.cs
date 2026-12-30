namespace EncryptzBL.DTO_s
{
    /// <summary>A document of a return, as filed, as reported since, or as it is now (ProjectDB 121). A credit note is minus.</summary>
    public class GstFiledDocRow : Gstr1FiguresDto
    {
        public int VoucherId { get; set; }
        public int LocationId { get; set; }
        public int VoucherTypeId { get; set; }
        public string VoucherNo { get; set; } = "";
        public DateTime VoucherDate { get; set; }
        public string? PartyName { get; set; }
        public string? PartyGstin { get; set; }
        /// <summary>Tables with rates, place of supply, HSN codes and shipping bill, to compare (GstFiledRules).</summary>
        public string Detail { get; set; } = "";
        /// <summary>Reported as no longer in the return.</summary>
        public bool IsGone { get; set; }
    }

    /// <summary>A return marked as filed.</summary>
    public class GstFiledDto
    {
        public int FiledId { get; set; }
        /// <summary>1 GSTR-1, 3 GSTR-3B.</summary>
        public int ReturnType { get; set; }
        public DateTime FromDate { get; set; }
        public DateTime ToDate { get; set; }
        public bool IsQuarter { get; set; }
        public DateTime FiledOn { get; set; }
        public string? Arn { get; set; }
        public string? Note { get; set; }
        public int Documents { get; set; }
        public decimal Taxable { get; set; }
        public decimal Tax { get; set; }
        public decimal? Credit { get; set; }
        public decimal? Cash { get; set; }
        public DateTime MarkedAt { get; set; }
        public string? MarkedByName { get; set; }
        /// <summary>Something was saved since that can change the return.</summary>
        public bool Touched { get; set; }
        /// <summary>The documents that differ from what was filed and are not reported yet.</summary>
        public int Changes { get; set; }
    }

    /// <summary>What a return holds now: shown before it is marked, and beside what was filed.</summary>
    public class GstFiledFiguresDto
    {
        public int Documents { get; set; }
        public decimal Taxable { get; set; }
        public decimal Tax { get; set; }
        public decimal? Credit { get; set; }
        public decimal? Cash { get; set; }
        /// <summary>Things its Checks say must be corrected.</summary>
        public int Musts { get; set; }
    }

    /// <summary>One return of a period, for the strip on GSTR-1 and GSTR-3B and for the box that marks it.</summary>
    public class GstFiledStatusDto
    {
        public string Gstin { get; set; } = "";
        public int Ym { get; set; }
        public bool Quarter { get; set; }
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public DateTime Due { get; set; }
        public bool Over { get; set; }
        /// <summary>The mark that covers the period; its own dates tell when it is of the quarter around a month, or of a month in a quarter.</summary>
        public GstFiledDto? Filed { get; set; }
        public GstFiledFiguresDto? Now { get; set; }
    }

    /// <summary>A period of the year with its two returns.</summary>
    public class GstFiledPeriodDto
    {
        public int Ym { get; set; }
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public bool Over { get; set; }
        public DateTime Due1 { get; set; }
        public DateTime Due3 { get; set; }
        public GstFiledDto? Gstr1 { get; set; }
        public GstFiledDto? Gstr3b { get; set; }
    }

    /// <summary>A document added, changed or gone after filing; reported when ReportedYm has a month.</summary>
    public class GstFiledChangeDto
    {
        /// <summary>To report: filed ids and voucher, "12,13:884". Reported: the change ids.</summary>
        public string Key { get; set; } = "";
        public List<int> Returns { get; set; } = new();
        public DateTime FromDate { get; set; }
        public DateTime ToDate { get; set; }
        public bool IsQuarter { get; set; }
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public int? TransferId { get; set; }
        public int LocationId { get; set; }
        public string? BranchName { get; set; }
        public string VoucherNo { get; set; } = "";
        public DateTime VoucherDate { get; set; }
        public string? PartyName { get; set; }
        /// <summary>1 added later, 2 changed, 3 no longer in the return.</summary>
        public int What { get; set; }
        /// <summary>For 3: the voucher is cancelled (else it moved to another period).</summary>
        public bool Cancelled { get; set; }
        public string Text { get; set; } = "";
        public decimal Taxable { get; set; }
        public decimal Tax { get; set; }
        public bool Purchase { get; set; }
        public string Goes { get; set; } = "";
        public string? ByName { get; set; }
        public DateTime? At { get; set; }
        public int? ReportedYm { get; set; }
        public string? Note { get; set; }
        /// <summary>A reported one that may be taken away: nothing was reported on it later.</summary>
        public bool CanUndo { get; set; }
    }

    /// <summary>A reported change as read.</summary>
    public class GstFiledReportedRow
    {
        public int ChangeId { get; set; }
        public int FiledId { get; set; }
        public int ReturnType { get; set; }
        public DateTime FromDate { get; set; }
        public DateTime ToDate { get; set; }
        public bool IsQuarter { get; set; }
        public int VoucherId { get; set; }
        public int LocationId { get; set; }
        public string? BranchName { get; set; }
        public int What { get; set; }
        public bool Purchase { get; set; }
        public bool IsGone { get; set; }
        public int VoucherTypeId { get; set; }
        public int? TransferId { get; set; }
        public string VoucherNo { get; set; } = "";
        public DateTime VoucherDate { get; set; }
        public string? PartyName { get; set; }
        public decimal DiffTaxable { get; set; }
        public decimal DiffTax { get; set; }
        public string Text { get; set; } = "";
        public int ReportedYm { get; set; }
        public string? Note { get; set; }
        public DateTime ReportedAt { get; set; }
        public string? ReportedByName { get; set; }
        public bool IsLast { get; set; }
    }

    public class GstFiledWhoRow
    {
        public int VoucherId { get; set; }
        public DateTime VoucherDate { get; set; }
        public int Status { get; set; }
        public string? BranchName { get; set; }
        public string? ByName { get; set; }
        public DateTime? At { get; set; }
        public int? TransferId { get; set; }
    }

    /// <summary>A save (What save), a cancel or a shipping bill (bill) that is about to be made.</summary>
    public class GstFiledAskQueryDto
    {
        public int? VoucherId { get; set; }
        public DateTime? Date { get; set; }
        /// <summary>A purchase, its return, goods received from a branch: only in GSTR-3B.</summary>
        public bool Inward { get; set; }
        /// <summary>The branch transfer whose goods are received or taken back.</summary>
        public int? TransferId { get; set; }
        public int? ToLocationId { get; set; }
        public string? What { get; set; }
    }

    public class GstFiledAskRow
    {
        public int ReturnType { get; set; }
        public DateTime FromDate { get; set; }
        public DateTime ToDate { get; set; }
        public bool IsQuarter { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime? VoucherDate { get; set; }
    }

    /// <summary>The returns of a GSTIN in a financial year, and what changed after filing.</summary>
    public class GstFiledYearDto
    {
        public List<Gstr1GstinDto> Gstins { get; set; } = new();
        public string Gstin { get; set; } = "";
        /// <summary>The branch the person is in: a document of another one opens there only.</summary>
        public int LocationId { get; set; }
        /// <summary>The year the financial year starts in: 2026 = FY 2026-27.</summary>
        public int Fy { get; set; }
        public bool Quarter { get; set; }
        public List<GstFiledPeriodDto> Periods { get; set; } = new();
        public List<GstFiledChangeDto> Changes { get; set; } = new();
        public List<GstFiledChangeDto> Reported { get; set; } = new();
        public DateTime LastDay { get; set; }
    }

    public class GstFiledMarkDto
    {
        public string? Gstin { get; set; }
        public int ReturnType { get; set; }
        public int Ym { get; set; }
        public bool Quarter { get; set; }
        public DateTime? FiledOn { get; set; }
        public string? Arn { get; set; }
        public string? Note { get; set; }
    }

    public class GstFiledUndoDto
    {
        public string? Gstin { get; set; }
        public int FiledId { get; set; }
        public string? Reason { get; set; }
    }

    public class GstFiledReportDto
    {
        public string? Gstin { get; set; }
        /// <summary>The Key of the change.</summary>
        public string? Key { get; set; }
        public int ReportedYm { get; set; }
        public string? Note { get; set; }
    }
}
