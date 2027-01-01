namespace EncryptzBL.DTO_s
{
    /// <summary>One item line of a purchase (fin.VoucherItem). Quantity and rate in the line's unit.</summary>
    public class PurchaseItemDto
    {
        public int VoucherItemId { get; set; }
        public int LineNum { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        /// <summary>1 goods, 2 service.</summary>
        public byte ItemKind { get; set; } = 1;
        public string? HsnCode { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        public bool TrackExpiry { get; set; }
        public bool MaintainStock { get; set; }
        /// <summary>Null = the bill's godown.</summary>
        public int? GodownId { get; set; }
        public string? GodownName { get; set; }
        public decimal Qty { get; set; }
        /// <summary>Goods given free with the billed quantity: they come into stock at no value.</summary>
        public decimal FreeQty { get; set; }
        public int UnitId { get; set; }
        public string? UnitSymbol { get; set; }
        public byte Decimals { get; set; }
        public decimal Factor { get; set; } = 1;
        public decimal Rate { get; set; }
        public decimal DiscountPct { get; set; }
        /// <summary>The part of the charges in the taxable value (worked out on save).</summary>
        public decimal ChargeShare { get; set; }
        /// <summary>Qty × rate less the discount, plus the charge share: the value GST is on.</summary>
        public decimal Taxable { get; set; }
        public decimal? GstRate { get; set; }
        /// <summary>The rate chosen on the line when its HSN has more than one (null = the item's, or by the value per unit). It is saved as the line's GST rate.</summary>
        public decimal? GstRateChoice { get; set; }
        /// <summary>Worked out: the rates to choose from (empty = one rate), and the rate taken when none is chosen with the reason: "item" or "value".</summary>
        public List<ItemGstOptionDto> GstRates { get; set; } = new();
        public decimal? GstRateAuto { get; set; }
        public string? GstRateAutoBy { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Igst { get; set; }
        public decimal Cess { get; set; }
        /// <summary>Taxable + the tax the supplier charges.</summary>
        public decimal Amount { get; set; }
        /// <summary>What the line puts into stock.</summary>
        public decimal? StockValue { get; set; }
        public string? LineNote { get; set; }
        public string? BatchNo { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public List<string> Serials { get; set; } = new();
        /// <summary>The GRV or order line it was picked from (null = a direct line).</summary>
        public int? SourceItemId { get; set; }
        public int? SourceId { get; set; }
        public string? SourceNo { get; set; }
        /// <summary>10 order, 12 goods received.</summary>
        public int? SourceType { get; set; }
        /// <summary>What the source line still has besides this bill (in that line's unit).</summary>
        public decimal? OpenQty { get; set; }
    }

    /// <summary>A charge of a purchase (freight, packing): shared over the item lines by value.</summary>
    public class PurchaseChargeDto
    {
        public int LineNum { get; set; }
        public int LedgerId { get; set; }
        public string? LedgerName { get; set; }
        public decimal Amount { get; set; }
        /// <summary>Added to the cost of the items (their stock value).</summary>
        public bool AddToCost { get; set; } = true;
    }

    /// <summary>A ledger line of a saved purchase.</summary>
    public class PurchasePostingDto
    {
        public int LineNum { get; set; }
        public int LedgerId { get; set; }
        public string? LedgerName { get; set; }
        /// <summary>D or C.</summary>
        public string DrCr { get; set; } = "D";
        public decimal Amount { get; set; }
    }

    /// <summary>A purchase invoice (voucher type 2, ProjectDB 96).</summary>
    public class PurchaseDto
    {
        public int VoucherId { get; set; }
        public int LocationId { get; set; }
        public string? LocationName { get; set; }
        public int VoucherTypeId { get; set; } = 2;
        public int? SeriesId { get; set; }
        public string? SeriesName { get; set; }
        public string? VoucherNo { get; set; }
        public string? ManualNo { get; set; }
        public DateTime? VoucherDate { get; set; }
        public string? Reference { get; set; }
        public string? Narration { get; set; }
        /// <summary>The bill amount: what the supplier is owed.</summary>
        public decimal Amount { get; set; }
        /// <summary>1 saved, 3 cancelled.</summary>
        public byte Status { get; set; }
        public long? Version { get; set; }
        public string? CancelReason { get; set; }
        public int? PartyLedgerId { get; set; }
        public string? PartyName { get; set; }
        public string? PartyGstin { get; set; }
        /// <summary>The supplier's bill number and date.</summary>
        public string? PartyRefNo { get; set; }
        public DateTime? PartyRefDate { get; set; }
        /// <summary>Null = the bill date + the supplier's credit days.</summary>
        public DateTime? DueDate { get; set; }
        /// <summary>The godown of the lines without their own.</summary>
        public int? GodownId { get; set; }
        public string? GodownName { get; set; }
        /// <summary>The purchase ledger the items are debited to; null = Purchase.</summary>
        public int? ItemLedgerId { get; set; }
        public string? ItemLedgerName { get; set; }
        /// <summary>The project the services of the bill are for (fin.Project, ProjectDB 118); empty = none. Its goods go into stock.</summary>
        public int? FinProjectId { get; set; }
        public string? ProjectName { get; set; }
        /// <summary>Empty = the branch's state.</summary>
        public string? PlaceOfSupply { get; set; }
        /// <summary>The branch pays the GST (reverse charge) on the whole bill.</summary>
        public bool IsReverseCharge { get; set; }
        public string? CreatedByName { get; set; }
        /// <summary>The supplier's bill (bill-wise reference) and what payments settled of it.</summary>
        public string? BillRef { get; set; }
        public decimal Settled { get; set; }
        public int? PreviousId { get; set; }
        public int? NextId { get; set; }
        /// <summary>Save: "save anyway" after the duplicate bill number question.</summary>
        public bool ConfirmDuplicate { get; set; }
        /// <summary>Save: the waiting request (fin.ApprovalRequest) this corrects, and its copy that was opened.</summary>
        public int? ApprovalId { get; set; }
        public long? ApprovalVersion { get; set; }
        public List<PurchaseItemDto> Items { get; set; } = new();
        public List<PurchaseChargeDto> Charges { get; set; } = new();
        public List<PurchasePostingDto> Postings { get; set; } = new();
        public List<GstHsnRow> Hsn { get; set; } = new();
        /// <summary>Read: the purchase returns (Debit Notes with items) of this bill that are not cancelled.</summary>
        public List<GrvBillDto> Returns { get; set; } = new();
    }

    /// <summary>The bill worked out (POST api/finance/purchase/compute and before every save); nothing saved.</summary>
    public class PurchaseComputedDto
    {
        public List<PurchaseItemDto> Items { get; set; } = new();
        public decimal Gross { get; set; }
        public decimal Discount { get; set; }
        public decimal Charges { get; set; }
        public decimal Taxable { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Igst { get; set; }
        public decimal Cess { get; set; }
        /// <summary>Tax under reverse charge: the branch pays it, not part of the bill.</summary>
        public decimal ReverseChargeTax { get; set; }
        public decimal RoundOff { get; set; }
        /// <summary>The bill amount.</summary>
        public decimal Total { get; set; }
        /// <summary>"CGST + SGST", "IGST" or "No GST".</summary>
        public string TaxMode { get; set; } = "No GST";
        public string? PlaceOfSupply { get; set; }
        public bool InterState { get; set; }
        public DateTime? DueDate { get; set; }
        public List<GstHsnRow> Hsn { get; set; } = new();
        /// <summary>What saving posts (names, D / C, amounts), the supplier first.</summary>
        public List<PurchasePostingDto> Postings { get; set; } = new();
        public List<string> Warnings { get; set; } = new();
        public List<string> Problems { get; set; } = new();
    }

    public class PurchaseRowDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public decimal Amount { get; set; }
        public byte Status { get; set; }
        public int? PartyLedgerId { get; set; }
        public string? PartyName { get; set; }
        public string? PartyRefNo { get; set; }
        public DateTime? PartyRefDate { get; set; }
        public string? Narration { get; set; }
        public bool IsReverseCharge { get; set; }
        public decimal Taxable { get; set; }
        public decimal Gst { get; set; }
        /// <summary>The GRVs and orders the bill picked from.</summary>
        public string? Sources { get; set; }
    }

    public class PurchasePageDto
    {
        public int AllCount { get; set; }
        public decimal Total { get; set; }
        public List<PurchaseRowDto> Rows { get; set; } = new();
        public bool HasMore { get; set; }
    }

    public class PurchaseListQueryDto
    {
        public bool ShowCancelled { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    /// <summary>A line a supplier's bill can pick: Kind 12 goods received not billed, 10 an order line not received.</summary>
    public class PurchaseOpenLineDto
    {
        public int Kind { get; set; }
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public int VoucherItemId { get; set; }
        public int LineNum { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public byte ItemKind { get; set; }
        public string? HsnCode { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        public bool TrackExpiry { get; set; }
        public bool MaintainStock { get; set; }
        public int UnitId { get; set; }
        public string? UnitSymbol { get; set; }
        public byte Decimals { get; set; }
        public decimal Factor { get; set; }
        public decimal Rate { get; set; }
        public decimal DiscountPct { get; set; }
        public int? GodownId { get; set; }
        public string? GodownName { get; set; }
        public string? BatchNo { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public decimal Qty { get; set; }
        public decimal Used { get; set; }
        public decimal OpenQty { get; set; }
    }

    public class PurchaseSavedDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        /// <summary>The supplier's bill number is on another bill: ask, then save again with ConfirmDuplicate.</summary>
        public bool NeedsConfirm { get; set; }
        /// <summary>It waits for approval and is not in the books: the request in Approvals.</summary>
        public int? ApprovalId { get; set; }
        /// <summary>Not refusals: the same bill number saved anyway, negative stock, a GST rate not verified.</summary>
        public List<string> Warnings { get; set; } = new();
    }

    /// <summary>A bill made from a GRV (shown on the GRV page).</summary>
    public class GrvBillDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
    }

    internal sealed class PurchaseLedgerRow
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public string? SystemKey { get; set; }
        public byte LedgerKind { get; set; }
    }

    internal sealed class PurchasePartyRow
    {
        public int LedgerId { get; set; }
        public string? Name { get; set; }
        public bool IsBillWise { get; set; }
        public short CreditDays { get; set; }
        public string? Gstin { get; set; }
    }
}
