namespace EncryptzBL.DTO_s
{
    // Finance › GST & TDS › HSN Summary (page 54). ProjectDB 119 (sales) and 129 (purchases).
    public class HsnSummaryQueryDto
    {
        /// <summary>Empty = the GSTIN of the branch the person is in.</summary>
        public string? Gstin { get; set; }
        /// <summary>0 = every branch of the GSTIN (only for who may open them all).</summary>
        public int LocationId { get; set; }
        /// <summary>Both empty = the month before this one.</summary>
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public bool Purchases { get; set; }
        /// <summary>4 or 6 = codes with the same first digits together; 0 = as on the item.</summary>
        public int Digits { get; set; }
        /// <summary>Sales to registered customers apart from the others, as table 12 of GSTR-1.</summary>
        public bool Split { get; set; }

        // the documents of one row
        public string? Code { get; set; }
        public decimal Rate { get; set; }
        public string? Uqc { get; set; }
        public bool ReverseCharge { get; set; }
        public bool? Registered { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        /// <summary>Every document (print, Excel), not a page of them.</summary>
        public bool All { get; set; }
    }

    /// <summary>An inward item line as read (ProjectDB 129). Kind 1 purchase, 2 purchase return, 3 received from another branch.</summary>
    public class HsnInwardRow
    {
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public int Kind { get; set; }
        public int? TransferId { get; set; }
        public int LocationId { get; set; }
        public string BranchName { get; set; } = "";
        public string VoucherNo { get; set; } = "";
        public DateTime VoucherDate { get; set; }
        public string? PartyRefNo { get; set; }
        public string? PartyName { get; set; }
        public string? Gstin { get; set; }
        public int ItemId { get; set; }
        public string ItemName { get; set; } = "";
        public string? HsnCode { get; set; }
        public int Taxability { get; set; } = 1;
        public decimal GstRate { get; set; }
        public bool IsReverseCharge { get; set; }
        public string? Uqc { get; set; }
        public decimal Qty { get; set; }
        public decimal Taxable { get; set; }
        public decimal Igst { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Cess { get; set; }
    }

    public class HsnSummaryRowDto : Gstr1FiguresDto
    {
        /// <summary>null = B2B and B2C are together.</summary>
        public bool? Registered { get; set; }
        /// <summary>Empty = the item has no code.</summary>
        public string HsnCode { get; set; } = "";
        public string Description { get; set; } = "";
        /// <summary>NA = a service, no quantity.</summary>
        public string Uqc { get; set; } = "";
        public decimal Qty { get; set; }
        public decimal Rate { get; set; }
        public bool ReverseCharge { get; set; }
        public int Documents { get; set; }
    }

    /// <summary>A code bought both with GST and without it on taxable items.</summary>
    public class HsnWithoutTaxDto
    {
        public string HsnCode { get; set; } = "";
        public decimal Rate { get; set; }
        public int Documents { get; set; }
        public decimal Taxable { get; set; }
    }

    public class HsnBranchDto
    {
        public int LocationId { get; set; }
        public string Name { get; set; } = "";
    }

    public class HsnSummaryDto
    {
        public List<Gstr1GstinDto> Gstins { get; set; } = new();
        public string Gstin { get; set; } = "";
        public List<HsnBranchDto> Branches { get; set; } = new();
        /// <summary>false = the person may not open every branch of the GSTIN: one branch at a time.</summary>
        public bool MayAll { get; set; }
        /// <summary>The branch shown; 0 = all.</summary>
        public int ShownLocationId { get; set; }
        /// <summary>The branch the person is in: a document of another one opens there only.</summary>
        public int LocationId { get; set; }
        /// <summary>Branches with documents of this GSTIN that the person may not open: not in the figures.</summary>
        public List<string> LeftOut { get; set; } = new();
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public List<HsnSummaryRowDto> Rows { get; set; } = new();
        public HsnSummaryRowDto Total { get; set; } = new();
        public int ItemsWithoutCode { get; set; }
        public List<HsnWithoutTaxDto> WithoutTax { get; set; } = new();
    }

    /// <summary>An item on a document of a row. A return is minus.</summary>
    public class HsnSummaryDocDto : Gstr1FiguresDto
    {
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public int? TransferId { get; set; }
        public int LocationId { get; set; }
        public string BranchName { get; set; } = "";
        public string VoucherNo { get; set; } = "";
        public DateTime VoucherDate { get; set; }
        /// <summary>The supplier's bill number.</summary>
        public string? RefNo { get; set; }
        public string? PartyName { get; set; }
        public string? Gstin { get; set; }
        public int ItemId { get; set; }
        public string ItemName { get; set; } = "";
        public decimal Qty { get; set; }
    }

    public class HsnSummaryDocsDto
    {
        public List<HsnSummaryDocDto> Rows { get; set; } = new();
        public int Count { get; set; }
        public HsnSummaryRowDto Total { get; set; } = new();
    }
}
