namespace EncryptzBL.DTO_s
{
    /// <summary>GSTR-1 of a GSTIN (page 51): a month, or the quarter the month is in.</summary>
    public class Gstr1QueryDto
    {
        /// <summary>Empty = the GSTIN of the branch the person is in.</summary>
        public string? Gstin { get; set; }
        /// <summary>yyyymm; empty = the month before this one.</summary>
        public int Ym { get; set; }
        public bool Quarter { get; set; }
        /// <summary>The documents of a section: its id.</summary>
        public string? Section { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        /// <summary>Every document (print, Excel), not a page of them.</summary>
        public bool All { get; set; }
    }

    public class Gstr1BranchRow
    {
        public int LocationId { get; set; }
        public string Name { get; set; } = "";
        public string? Gstin { get; set; }
        public byte? RegType { get; set; }
        public bool IsActive { get; set; }
        public bool Allowed { get; set; }
    }

    /// <summary>A document as read (ProjectDB 119).</summary>
    public class Gstr1DocRow
    {
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        /// <summary>1 invoice, 2 credit note, 3 tax invoice to another branch, 4 credit note of goods taken back from it.</summary>
        public int Kind { get; set; }
        public int LocationId { get; set; }
        public string BranchName { get; set; } = "";
        public string VoucherNo { get; set; } = "";
        public DateTime VoucherDate { get; set; }
        public int? PartyLedgerId { get; set; }
        public int? TransferId { get; set; }
        public string? PartyName { get; set; }
        public string? Gstin { get; set; }
        public int? RegType { get; set; }
        public int? SupplyType { get; set; }
        public string? PlaceOfSupply { get; set; }
        public int? GstDocKind { get; set; }
        public bool IsReverseCharge { get; set; }
        public decimal Amount { get; set; }
        public decimal? OriginalAmount { get; set; }
        public string? PortCode { get; set; }
        public string? BillNo { get; set; }
        public DateTime? BillDate { get; set; }
    }

    public class Gstr1LineRow
    {
        public int VoucherId { get; set; }
        public int ItemId { get; set; }
        public string? HsnCode { get; set; }
        public string ItemName { get; set; } = "";
        public int ItemKind { get; set; }
        public int Taxability { get; set; } = 1;
        public decimal GstRate { get; set; }
        public string? Uqc { get; set; }
        public decimal Qty { get; set; }
        public decimal Taxable { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Igst { get; set; }
        public decimal Cess { get; set; }
    }

    public class Gstr1IssuedDto
    {
        /// <summary>The number of the kind of document in table 13.</summary>
        public int DocNum { get; set; }
        public string Name { get; set; } = "";
        public int LocationId { get; set; }
        public string BranchName { get; set; } = "";
        public string? SeriesName { get; set; }
        public string FromNo { get; set; } = "";
        public string ToNo { get; set; } = "";
        public int Total { get; set; }
        public int Cancelled { get; set; }
        public int Issued => Total - Cancelled;
    }

    public class Gstr1FiguresDto
    {
        public decimal Taxable { get; set; }
        public decimal Igst { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Cess { get; set; }
    }

    public class Gstr1SectionDto : Gstr1FiguresDto
    {
        public string Id { get; set; } = "";
        public string Table { get; set; } = "";
        public string Name { get; set; } = "";
        public string Hint { get; set; } = "";
        public int Documents { get; set; }
    }

    /// <summary>A document in its section: one row for each GST rate. A credit note is minus.</summary>
    public class Gstr1DocDto : Gstr1FiguresDto
    {
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public int Kind { get; set; }
        /// <summary>The branch transfer of kinds 3 and 4.</summary>
        public int? TransferId { get; set; }
        public int LocationId { get; set; }
        public string BranchName { get; set; } = "";
        public string VoucherNo { get; set; } = "";
        public DateTime VoucherDate { get; set; }
        public string? PartyName { get; set; }
        public string? Gstin { get; set; }
        public string? PlaceOfSupply { get; set; }
        public decimal Rate { get; set; }
        /// <summary>Nil section: Exempt, Nil rated, Non-GST.</summary>
        public string? Note { get; set; }
        public decimal Amount { get; set; }
    }

    public class Gstr1HsnDto : Gstr1FiguresDto
    {
        /// <summary>true = to registered customers (B2B).</summary>
        public bool Registered { get; set; }
        public string HsnCode { get; set; } = "";
        public string Description { get; set; } = "";
        public string Uqc { get; set; } = "";
        public decimal Qty { get; set; }
        public decimal Rate { get; set; }
    }

    public class Gstr1CheckDto
    {
        /// <summary>true = the portal refuses it: the JSON file waits. false = allowed, please look.</summary>
        public bool MustCorrect { get; set; }
        public int? VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public int? TransferId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime? VoucherDate { get; set; }
        public string? PartyName { get; set; }
        public int? PartyLedgerId { get; set; }
        public int? ItemId { get; set; }
        public int LocationId { get; set; }
        public string? BranchName { get; set; }
        public string Text { get; set; } = "";
        /// <summary>Where it is corrected: ledger, voucher, item, shipping; on GSTR-3B also gstr1, gstr2b, journal; empty = nowhere.</summary>
        public string? Fix { get; set; }
    }

    public class Gstr1GstinDto
    {
        public string Gstin { get; set; } = "";
        public string State { get; set; } = "";
        public List<string> Branches { get; set; } = new();
    }

    public class Gstr1Dto
    {
        public List<Gstr1GstinDto> Gstins { get; set; } = new();
        public string Gstin { get; set; } = "";
        /// <summary>The branch the person is in: a document of another one opens there only.</summary>
        public int LocationId { get; set; }
        public int Ym { get; set; }
        public bool Quarter { get; set; }
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public List<Gstr1SectionDto> Sections { get; set; } = new();
        public Gstr1SectionDto Total { get; set; } = new();
        /// <summary>The part of the total that is in the Sales Registers of the branches, and the part that is tax invoices between branches.</summary>
        public decimal SalesTaxable { get; set; }
        public decimal BranchTaxable { get; set; }
        public int BranchDocuments { get; set; }
        public List<Gstr1CheckDto> Checks { get; set; } = new();
        public List<Gstr1HsnDto> Hsn { get; set; } = new();
        public List<Gstr1IssuedDto> Issued { get; set; } = new();
        /// <summary>The shipping bills of the export invoices, by voucher.</summary>
        public List<GstShippingBillDto> ShippingBills { get; set; } = new();
    }

    public class Gstr1DocsDto
    {
        public Gstr1SectionDto Section { get; set; } = new();
        public List<Gstr1DocDto> Rows { get; set; } = new();
        /// <summary>The rows found, on every page.</summary>
        public int Count { get; set; }
        public Gstr1FiguresDto Total { get; set; } = new();
    }

    public class Gstr1FileDto
    {
        public string FileName { get; set; } = "";
        public string Json { get; set; } = "";
    }

    public class GstShippingBillDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public string? PortCode { get; set; }
        public string? BillNo { get; set; }
        public DateTime? BillDate { get; set; }
    }
}
