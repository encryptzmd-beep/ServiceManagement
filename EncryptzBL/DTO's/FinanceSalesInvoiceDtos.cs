namespace EncryptzBL.DTO_s
{
    // Finance › Vouchers › Sales Invoice (page 33): ProjectDB/98_Finance_Sales_Invoice.sql, MainDB/119_Finance_Sales_Invoice_Menu.sql

    /// <summary>One item line of a sales invoice (fin.VoucherItem). Quantity and rate in the line's unit; no free quantity.</summary>
    public class SalesItemDto : PurchaseItemDto
    {
        /// <summary>The rate includes GST (null = the item's own setting).</summary>
        public bool? RateIncludesGst { get; set; }
        /// <summary>Read: the line was picked from a DC that took the stock out (the invoice moves no stock for it).</summary>
        public bool SourceStockOut { get; set; }
    }

    /// <summary>A sales invoice (voucher type 1, ProjectDB 98).</summary>
    public class SalesInvoiceDto
    {
        public int VoucherId { get; set; }
        public int LocationId { get; set; }
        public string? LocationName { get; set; }
        public int VoucherTypeId { get; set; } = 1;
        public int? SeriesId { get; set; }
        public string? SeriesName { get; set; }
        public string? VoucherNo { get; set; }
        public string? ManualNo { get; set; }
        public DateTime? VoucherDate { get; set; }
        public string? Reference { get; set; }
        public string? Narration { get; set; }
        /// <summary>The invoice amount: what the customer owes.</summary>
        public decimal Amount { get; set; }
        /// <summary>1 saved, 3 cancelled.</summary>
        public byte Status { get; set; }
        public long? Version { get; set; }
        public string? CancelReason { get; set; }
        public int? PartyLedgerId { get; set; }
        public string? PartyName { get; set; }
        public string? PartyGstin { get; set; }
        public string? PartyStateCode { get; set; }
        /// <summary>The bill-to address (the customer ledger's).</summary>
        public string? PartyAddress { get; set; }
        public string? PartyPin { get; set; }
        /// <summary>The customer's order number and date (optional).</summary>
        public string? PartyRefNo { get; set; }
        public DateTime? PartyRefDate { get; set; }
        /// <summary>Null = the invoice date + the customer's credit days.</summary>
        public DateTime? DueDate { get; set; }
        public int? GodownId { get; set; }
        public string? GodownName { get; set; }
        /// <summary>The sales ledger the items are credited to; null = Sales.</summary>
        public int? ItemLedgerId { get; set; }
        public string? ItemLedgerName { get; set; }
        public int? SalesmanId { get; set; }
        public string? SalesmanName { get; set; }
        /// <summary>The project the sale belongs to (fin.Project, ProjectDB 116); empty = none.</summary>
        public int? FinProjectId { get; set; }
        public string? ProjectName { get; set; }
        /// <summary>A ship-to address of the customer (fin.PartyAddress); null = the bill-to address.</summary>
        public int? ShipToAddressId { get; set; }
        /// <summary>The ship-to address as saved on the invoice.</summary>
        public string? ShipTo { get; set; }
        /// <summary>Empty = the ship-to state, else the customer's.</summary>
        public string? PlaceOfSupply { get; set; }
        /// <summary>1 tax invoice, 2 bill of supply.</summary>
        public byte? GstDocKind { get; set; }
        public string? CreatedByName { get; set; }
        /// <summary>The customer's bill (bill-wise reference) and what other vouchers settled of it (not the receipt saved with it).</summary>
        public string? BillRef { get; set; }
        public decimal Settled { get; set; }
        /// <summary>Money received with the invoice: a linked Receipt (type 3) saved, changed and cancelled with it.</summary>
        public int? ReceiptId { get; set; }
        public string? ReceiptNo { get; set; }
        public decimal ReceivedAmount { get; set; }
        /// <summary>A cash or bank ledger of the branch.</summary>
        public int? ReceivedLedgerId { get; set; }
        public string? ReceivedLedgerName { get; set; }
        /// <summary>Bank only: 1 Cheque, 2 NEFT, 3 RTGS, 4 IMPS, 5 UPI, 9 Other.</summary>
        public byte? ReceivedInstrument { get; set; }
        /// <summary>The UTR, cheque or reference number.</summary>
        public string? ReceivedRef { get; set; }
        /// <summary>Read: Finance Settings › Print UPI ID and name, for the "scan to pay" line of the print.</summary>
        public string? UpiId { get; set; }
        public string? UpiName { get; set; }
        public int? PreviousId { get; set; }
        public int? NextId { get; set; }
        /// <summary>Save: "save anyway" after the credit limit question (Warn).</summary>
        public bool ConfirmCredit { get; set; }
        public List<SalesItemDto> Items { get; set; } = new();
        public List<PurchaseChargeDto> Charges { get; set; } = new();
        public List<PurchasePostingDto> Postings { get; set; } = new();
        public List<GstHsnRow> Hsn { get; set; } = new();
        /// <summary>Read: the sales returns of the invoice, not cancelled (ProjectDB 100); while there are any it is not changed or cancelled.</summary>
        public List<GrvBillDto> Returns { get; set; } = new();
    }

    /// <summary>The invoice worked out (POST api/finance/sales-invoice/compute and before every save); nothing saved.</summary>
    public class SalesInvoiceComputedDto
    {
        public List<SalesItemDto> Items { get; set; } = new();
        public decimal Gross { get; set; }
        public decimal Discount { get; set; }
        public decimal Charges { get; set; }
        public decimal Taxable { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Igst { get; set; }
        public decimal Cess { get; set; }
        public decimal RoundOff { get; set; }
        /// <summary>The invoice amount.</summary>
        public decimal Total { get; set; }
        public string TaxMode { get; set; } = "No GST";
        public string? PlaceOfSupply { get; set; }
        public bool InterState { get; set; }
        /// <summary>1 tax invoice, 2 bill of supply.</summary>
        public byte? DocKind { get; set; }
        /// <summary>B2B, B2C, 6A WOPAY …</summary>
        public string? Gstr1Table { get; set; }
        public string? InvoiceNote { get; set; }
        public DateTime? DueDate { get; set; }
        /// <summary>The customer's balance at all branches without this invoice and its receipt; after = with this invoice less received now.</summary>
        public decimal Balance { get; set; }
        public decimal BalanceAfter { get; set; }
        public decimal? CreditLimit { get; set; }
        /// <summary>1 Warn, 2 Block.</summary>
        public byte CreditMode { get; set; } = 1;
        public List<GstHsnRow> Hsn { get; set; } = new();
        /// <summary>What saving posts (names, D / C, amounts), the customer first.</summary>
        public List<PurchasePostingDto> Postings { get; set; } = new();
        public List<string> Warnings { get; set; } = new();
        public List<string> Problems { get; set; } = new();
    }

    public class SalesInvoiceRowDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public decimal Amount { get; set; }
        public byte Status { get; set; }
        public int? PartyLedgerId { get; set; }
        public string? PartyName { get; set; }
        public string? PartyGstin { get; set; }
        public int? SeriesId { get; set; }
        public string? SeriesName { get; set; }
        public string? SalesmanName { get; set; }
        public string? Narration { get; set; }
        public decimal Taxable { get; set; }
        public decimal Gst { get; set; }
        /// <summary>What is left of the bill (bill-wise customers only).</summary>
        public decimal? ToReceive { get; set; }
        public decimal ReceivedNow { get; set; }
    }

    public class SalesInvoicePageDto
    {
        public int AllCount { get; set; }
        public decimal Total { get; set; }
        public List<SalesInvoiceRowDto> Rows { get; set; } = new();
        public bool HasMore { get; set; }
    }

    public class SalesInvoiceListQueryDto
    {
        public bool ShowCancelled { get; set; }
        public int? SeriesId { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    public class SalesInvoiceSavedDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public string? ReceiptNo { get; set; }
        /// <summary>The customer goes over the credit limit (Warn): ask, then save again with ConfirmCredit.</summary>
        public bool NeedsConfirm { get; set; }
        /// <summary>Not refusals: over the credit limit saved anyway, negative stock, a GST rate not verified.</summary>
        public List<string> Warnings { get; set; } = new();
    }

    /// <summary>What an invoice line shows of an item: the rate it takes, batches and serial numbers in stock, the customer's last rate.</summary>
    public class SalesItemInfoDto
    {
        public decimal? Rate { get; set; }
        /// <summary>Party (the customer's price list), Default (the default list) or Item (the item's sale rate).</summary>
        public string Source { get; set; } = "Item";
        public decimal? DiscountPct { get; set; }
        public bool RateIncludesGst { get; set; }
        public decimal? LastRate { get; set; }
        public bool? LastInclGst { get; set; }
        public DateTime? LastDate { get; set; }
        public string? LastNo { get; set; }
        public List<SalesBatchDto> Batches { get; set; } = new();
        public List<SalesSerialDto> Serials { get; set; } = new();
    }

    public class SalesBatchDto
    {
        public int GodownId { get; set; }
        public string? GodownName { get; set; }
        public string? BatchNo { get; set; }
        public DateTime? ExpiryDate { get; set; }
        /// <summary>Base units.</summary>
        public decimal Qty { get; set; }
    }

    public class SalesSerialDto
    {
        public string? SerialNo { get; set; }
        public int GodownId { get; set; }
        public string? GodownName { get; set; }
    }

    /// <summary>The customer of an invoice: credit, balance and ship-to addresses.</summary>
    public class SalesPartyDto
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public bool IsBillWise { get; set; }
        public short CreditDays { get; set; }
        public string? Gstin { get; set; }
        public string? StateCode { get; set; }
        public decimal? CreditLimit { get; set; }
        public byte? CreditLimitMode { get; set; }
        public string? Address { get; set; }
        public string? Pin { get; set; }
        /// <summary>At all branches, without the invoice asked about and its receipt.</summary>
        public decimal Balance { get; set; }
        public List<SalesShipToDto> ShipTo { get; set; } = new();
    }

    public class SalesShipToDto
    {
        public int AddressId { get; set; }
        public string? Label { get; set; }
        public string? Address { get; set; }
        public string? Pin { get; set; }
        public string? StateCode { get; set; }
        public string? Gstin { get; set; }
        public bool IsDefault { get; set; }
    }

    /// <summary>An active salesman of the branch, for the invoice header.</summary>
    public class SalesmanPickDto
    {
        public int SalesmanId { get; set; }
        public string? Name { get; set; }
        public string? Code { get; set; }
    }

    internal sealed class SalesLastRow
    {
        public decimal? LastRate { get; set; }
        public bool? LastInclGst { get; set; }
        public DateTime? LastDate { get; set; }
        public string? LastNo { get; set; }
    }

    internal sealed class SalesModeRow
    {
        public string? CreditLimitMode { get; set; }
    }
}
