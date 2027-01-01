namespace EncryptzBL.DTO_s
{
    // Finance › Inventory › Branch Transfer (page 43): ProjectDB/108_Finance_Branch_Transfer.sql

    /// <summary>One item (and batch) sent, in the item's base unit, and what became of it.</summary>
    public class BranchTransferLineDto
    {
        public int? LineNum { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public string? Barcode { get; set; }
        public string? UnitSymbol { get; set; }
        public int Decimals { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        public bool TrackExpiry { get; set; }
        public string? BatchNo { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public decimal Qty { get; set; }
        /// <summary>The value of one, without GST. Sent empty = the cost of the day. Null without View on Finance Stock Value.</summary>
        public decimal? Rate { get; set; }
        public decimal? Value { get; set; }
        /// <summary>The rate chosen on the line when the HSN has more than one.</summary>
        public decimal? GstRateChoice { get; set; }
        public string? HsnCode { get; set; }
        public decimal? GstRate { get; set; }
        public decimal? Cgst { get; set; }
        public decimal? Sgst { get; set; }
        public decimal? Igst { get; set; }
        public decimal? Cess { get; set; }
        public List<string> Serials { get; set; } = new();
        public decimal Received { get; set; }
        public decimal NotSent { get; set; }
        public decimal Lost { get; set; }
        public decimal TakenBack { get; set; }
        public decimal OnTheWay { get; set; }
        /// <summary>The serial numbers still on the way.</summary>
        public List<string> OpenSerials { get; set; } = new();
    }

    public class BranchTransferDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public int? SeriesId { get; set; }
        public string? ManualNo { get; set; }
        public DateTime? VoucherDate { get; set; }
        public int FromLocationId { get; set; }
        public string? FromBranch { get; set; }
        public int ToLocationId { get; set; }
        public string? ToBranch { get; set; }
        public string? ToAddress { get; set; }
        public int FromGodownId { get; set; }
        public string? FromGodown { get; set; }
        /// <summary>1 Delivery challan (same GSTIN), 2 Tax invoice (another GSTIN).</summary>
        public int Document { get; set; }
        /// <summary>1 Tax invoice, 2 Bill of supply (the sending branch charges no tax).</summary>
        public int? GstDocKind { get; set; }
        public string? FromGstin { get; set; }
        public string? ToGstin { get; set; }
        public string? FromState { get; set; }
        public string? ToState { get; set; }
        public string? PlaceOfSupply { get; set; }
        public string? VehicleNo { get; set; }
        public string? Transporter { get; set; }
        public string? EwayBillNo { get; set; }
        public string? Note { get; set; }
        public decimal? GoodsValue { get; set; }
        public decimal? Cgst { get; set; }
        public decimal? Sgst { get; set; }
        public decimal? Igst { get; set; }
        public decimal? Cess { get; set; }
        public decimal? RoundOff { get; set; }
        public decimal? Total { get; set; }
        public int Status { get; set; } = 1;
        public string? CancelReason { get; set; }
        /// <summary>The copy the person has; a save on an older copy is refused.</summary>
        public int? Version { get; set; }
        public string? UserName { get; set; }
        public DateTime? At { get; set; }
        public int? PreviousId { get; set; }
        public int? NextId { get; set; }
        /// <summary>The caller's branch sent it (else it comes to it).</summary>
        public bool IsSender { get; set; }
        public bool ShowValue { get; set; }
        public List<BranchTransferLineDto> Lines { get; set; } = new();
        public List<BranchReceiptDto> Receipts { get; set; } = new();
        /// <summary>The ledger entries of the caller's branch; empty without View on Finance Stock Value.</summary>
        public List<BranchLedgerEntryDto> Ledger { get; set; } = new();
    }

    /// <summary>Goods received by the other branch (Kind 1), or taken back by the sender (2).</summary>
    public class BranchReceiptDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public int Kind { get; set; }
        public int LocationId { get; set; }
        public string? Branch { get; set; }
        public string? Godown { get; set; }
        public string? HandledBy { get; set; }
        public string? Note { get; set; }
        public decimal? RoundOff { get; set; }
        public decimal? Total { get; set; }
        public int Status { get; set; }
        public string? CancelReason { get; set; }
        public int Version { get; set; }
        public string? UserName { get; set; }
        public DateTime? At { get; set; }
        public List<BranchReceiptLineDto> Lines { get; set; } = new();
    }

    public class BranchReceiptLineDto
    {
        public int VoucherId { get; set; }
        public int LineNum { get; set; }
        /// <summary>1 Received, 2 Not sent, 3 Lost or damaged on the way, 4 Taken back.</summary>
        public int Outcome { get; set; }
        public decimal Qty { get; set; }
        public decimal? Value { get; set; }
        public decimal? Cgst { get; set; }
        public decimal? Sgst { get; set; }
        public decimal? Igst { get; set; }
        public decimal? Cess { get; set; }
        public string? Serials { get; set; }
    }

    public class BranchLedgerEntryDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public int LedgerId { get; set; }
        public string? Ledger { get; set; }
        public string? GroupName { get; set; }
        public string? DrCr { get; set; }
        public decimal Amount { get; set; }
    }

    /// <summary>A branch goods can be sent to, and the document it takes.</summary>
    public class BranchChoiceDto
    {
        public int LocationId { get; set; }
        public string? Name { get; set; }
        public string? Gstin { get; set; }
        public string? StateCode { get; set; }
        /// <summary>1 Delivery challan, 2 Tax invoice, 0 = goods cannot be sent there (Problem says why).</summary>
        public int Document { get; set; }
        public string? Problem { get; set; }
    }

    public class BranchTransferNewDto
    {
        public VoucherNewDto Voucher { get; set; } = new();
        public BranchChoiceDto Branch { get; set; } = new();
        public List<BranchChoiceDto> Others { get; set; } = new();
    }

    /// <summary>The value and the GST of what is typed, nothing saved.</summary>
    public class BranchTransferPreviewDto
    {
        public int Document { get; set; }
        /// <summary>"CGST + SGST", "IGST" or "No GST".</summary>
        public string TaxMode { get; set; } = "No GST";
        public int GstDocKind { get; set; }
        public string? PlaceOfSupply { get; set; }
        public decimal? GoodsValue { get; set; }
        public decimal? Cgst { get; set; }
        public decimal? Sgst { get; set; }
        public decimal? Igst { get; set; }
        public decimal? Cess { get; set; }
        public decimal? RoundOff { get; set; }
        public decimal? Total { get; set; }
        public List<BranchPreviewLineDto> Lines { get; set; } = new();
        public List<string> Problems { get; set; } = new();
        public List<string> Warnings { get; set; } = new();
        public bool ShowValue { get; set; }
    }

    /// <summary>In the order the lines were sent.</summary>
    public class BranchPreviewLineDto
    {
        public int ItemId { get; set; }
        public string? HsnCode { get; set; }
        /// <summary>The rates of the HSN on the date when there is more than one: the line chooses.</summary>
        public List<decimal> Rates { get; set; } = new();
        public decimal GstRate { get; set; }
        public string? Note { get; set; }
        public decimal? Rate { get; set; }
        public decimal? Value { get; set; }
        public decimal? Tax { get; set; }
    }

    /// <summary>POST api/finance/branch-transfers/{id}/receive, or /take-back (without lines).</summary>
    public class BranchReceiveDto
    {
        /// <summary>The copy of the transfer the person has.</summary>
        public int? Version { get; set; }
        public DateTime? VoucherDate { get; set; }
        public int GodownId { get; set; }
        public string? HandledBy { get; set; }
        public string? Note { get; set; }
        public int? SeriesId { get; set; }
        public string? ManualNo { get; set; }
        public List<BranchReceiveLineDto> Lines { get; set; } = new();
    }

    /// <summary>What came of a line; what is not named stays on the way.</summary>
    public class BranchReceiveLineDto
    {
        public int LineNum { get; set; }
        public decimal Received { get; set; }
        public decimal NotSent { get; set; }
        public decimal Lost { get; set; }
        public List<string> ReceivedSerials { get; set; } = new();
        public List<string> NotSentSerials { get; set; } = new();
        public List<string> LostSerials { get; set; } = new();
    }

    public class BranchTransferListQueryDto
    {
        /// <summary>1 sent by the branch, 2 coming to it.</summary>
        public int Side { get; set; } = 1;
        public int? OtherId { get; set; }
        /// <summary>1 on the way, 2 to take back, 3 received; empty = all.</summary>
        public int? State { get; set; }
        public bool ShowCancelled { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    public class BranchTransferRowDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public string? OtherBranch { get; set; }
        public int Document { get; set; }
        public int? GstDocKind { get; set; }
        public string? VehicleNo { get; set; }
        public string? EwayBillNo { get; set; }
        public string? Note { get; set; }
        public int Status { get; set; }
        public string? UserName { get; set; }
        public int Lines { get; set; }
        public string? FirstItem { get; set; }
        public decimal Qty { get; set; }
        public decimal OnTheWay { get; set; }
        public decimal ToTakeBack { get; set; }
        /// <summary>Null without View on Finance Stock Value.</summary>
        public decimal? Value { get; set; }
        public decimal? Gst { get; set; }
    }

    public class BranchTransferPageDto
    {
        public bool ShowValue { get; set; }
        public bool HasMore { get; set; }
        /// <summary>How many transfers wait to be received by the branch.</summary>
        public int Coming { get; set; }
        public List<BranchTransferRowDto> Rows { get; set; } = new();
    }

    /// <summary>What is on the way to a branch at the end of a day (Stock Summary).</summary>
    public class BranchOnTheWayDto
    {
        public int Transfers { get; set; }
        public decimal Qty { get; set; }
        /// <summary>Null without View on Finance Stock Value.</summary>
        public decimal? Value { get; set; }
    }
}
