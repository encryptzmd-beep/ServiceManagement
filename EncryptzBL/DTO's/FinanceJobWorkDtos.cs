namespace EncryptzBL.DTO_s
{
    // Finance › Inventory › Job Work (page 44): ProjectDB/112_Finance_Job_Work.sql

    /// <summary>Material on a challan, and what became of it, in the item's base unit.</summary>
    public class JobWorkLineDto
    {
        public int? LineNum { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public string? Barcode { get; set; }
        public string? HsnCode { get; set; }
        public string? UnitSymbol { get; set; }
        public int Decimals { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        public bool TrackExpiry { get; set; }
        public string? BatchNo { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public decimal Qty { get; set; }
        /// <summary>The value on the challan: the cost of the day it was sent. Null without View on Finance Stock Value, except on the print.</summary>
        public decimal? Rate { get; set; }
        public decimal? Value { get; set; }
        public decimal Used { get; set; }
        public decimal Back { get; set; }
        public decimal Lost { get; set; }
        /// <summary>Still with the job worker.</summary>
        public decimal Pending { get; set; }
        public List<string> Serials { get; set; } = new();
        /// <summary>The serial numbers still with the job worker.</summary>
        public List<string> OpenSerials { get; set; } = new();
    }

    /// <summary>A line of a receipt. Side: 2 made, 3 used, 4 back unused, 5 lost.</summary>
    public class JobWorkReceiptLineDto
    {
        public int VoucherId { get; set; }
        public int LineNum { get; set; }
        public int Side { get; set; }
        /// <summary>The line of the challan it comes off; null for made goods.</summary>
        public int? OutLine { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public string? UnitSymbol { get; set; }
        public int Decimals { get; set; }
        public string? BatchNo { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public decimal Qty { get; set; }
        public decimal? TypedRate { get; set; }
        public decimal? UnitCost { get; set; }
        public decimal? Value { get; set; }
        public string? Serials { get; set; }
    }

    /// <summary>A cost that goes into the made goods. Kind: 1 job work charge, 2 other. It is not posted.</summary>
    public class JobWorkCostDto
    {
        public int VoucherId { get; set; }
        public int Kind { get; set; } = 2;
        public string? Name { get; set; }
        public decimal Amount { get; set; }
    }

    /// <summary>Goods received against a challan. Status: 1 Received, 3 Cancelled.</summary>
    public class JobWorkReceiptDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public int GodownId { get; set; }
        public string? Godown { get; set; }
        public string? WorkerDocNo { get; set; }
        public string? HandledBy { get; set; }
        public string? Note { get; set; }
        public int Status { get; set; } = 1;
        public string? CancelReason { get; set; }
        public int Version { get; set; }
        public string? UserName { get; set; }
        public DateTime? At { get; set; }
        public List<JobWorkReceiptLineDto> Lines { get; set; } = new();
        public List<JobWorkCostDto> Costs { get; set; } = new();
    }

    /// <summary>Material sent to a job worker, with the receipts against it. Status: 1 Sent, 3 Cancelled.</summary>
    public class JobWorkDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public int? SeriesId { get; set; }
        /// <summary>The number typed for a series numbered by hand, on the first save.</summary>
        public string? ManualNo { get; set; }
        public DateTime? VoucherDate { get; set; }
        /// <summary>The receipt that was asked for, when the id of a receipt was given.</summary>
        public int? OpenReceiptId { get; set; }
        public int WorkerLedgerId { get; set; }
        public string? Worker { get; set; }
        /// <summary>The godown that holds the goods at the job worker; made on the first save.</summary>
        public int WorkerGodownId { get; set; }
        public string? WorkerAddress { get; set; }
        public string? WorkerPin { get; set; }
        public string? WorkerGstin { get; set; }
        public string? WorkerState { get; set; }
        /// <summary>The own godown the material leaves.</summary>
        public int GodownId { get; set; }
        public string? Godown { get; set; }
        public int? MakeItemId { get; set; }
        public string? MakeItem { get; set; }
        public string? MakeCode { get; set; }
        public decimal? MakeQty { get; set; }
        public string? MakeUnit { get; set; }
        /// <summary>Received so far of the item to be made.</summary>
        public decimal MadeQty { get; set; }
        /// <summary>1 one year (material), 2 three years (machines), 3 no limit (moulds, dies).</summary>
        public int ReturnKind { get; set; } = 1;
        public DateTime? ReturnBy { get; set; }
        public string? WorkText { get; set; }
        public string? VehicleNo { get; set; }
        public string? Transporter { get; set; }
        public string? EwayBillNo { get; set; }
        public string? Note { get; set; }
        public int Status { get; set; } = 1;
        public string? CancelReason { get; set; }
        /// <summary>The copy the person has; a save on an older copy is refused.</summary>
        public int? Version { get; set; }
        public string? UserName { get; set; }
        public DateTime? At { get; set; }
        public string? BranchName { get; set; }
        /// <summary>Items of the branch still waiting for their cost.</summary>
        public int Updating { get; set; }
        public int? PreviousId { get; set; }
        public int? NextId { get; set; }
        public bool ShowValue { get; set; }
        public List<JobWorkLineDto> Lines { get; set; } = new();
        public List<JobWorkReceiptDto> Receipts { get; set; } = new();
    }

    /// <summary>What became of one line of the challan.</summary>
    public class JobWorkMaterialDto
    {
        public int LineNum { get; set; }
        public decimal Used { get; set; }
        public decimal Back { get; set; }
        public decimal Lost { get; set; }
        public List<string> UsedSerials { get; set; } = new();
        public List<string> BackSerials { get; set; } = new();
        public List<string> LostSerials { get; set; } = new();
    }

    public class JobWorkReceiveDto
    {
        /// <summary>The version of the challan the person has open.</summary>
        public int? Version { get; set; }
        public int? SeriesId { get; set; }
        public string? ManualNo { get; set; }
        public DateTime? VoucherDate { get; set; }
        public int GodownId { get; set; }
        public string? WorkerDocNo { get; set; }
        public string? HandledBy { get; set; }
        public string? Note { get; set; }
        /// <summary>Filled from the BOM of this item: a by-product without a typed cost takes the one of the BOM.</summary>
        public int? BomItemId { get; set; }
        /// <summary>TypedRate null = worked out from the used material and the costs.</summary>
        public List<StockJournalLineDto> Made { get; set; } = new();
        public List<JobWorkMaterialDto> Material { get; set; } = new();
        public List<JobWorkCostDto> Costs { get; set; } = new();
    }

    public class JobWorkListQueryDto
    {
        /// <summary>1 the challans, 2 the receipts.</summary>
        public int Side { get; set; } = 1;
        public int? WorkerId { get; set; }
        /// <summary>Challans: 1 open, 2 closed; null = all.</summary>
        public int? State { get; set; }
        public bool ShowCancelled { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    public class JobWorkRowDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public int WorkerLedgerId { get; set; }
        public string? Worker { get; set; }
        /// <summary>Lines sent, or items received.</summary>
        public int Lines { get; set; }
        public string? FirstItem { get; set; }
        public string? MakeItem { get; set; }
        public decimal? MakeQty { get; set; }
        public string? MakeUnit { get; set; }
        /// <summary>The value of the challan, or what the received goods cost. Null without View on Finance Stock Value.</summary>
        public decimal? Value { get; set; }
        public DateTime? ReturnBy { get; set; }
        public int? ReturnKind { get; set; }
        public int Status { get; set; }
        /// <summary>A challan: 1 with the job worker, 2 partly back, 3 closed.</summary>
        public int State { get; set; }
        public int OpenLines { get; set; }
        public decimal OpenQty { get; set; }
        /// <summary>Only when one line is open: OpenQty is of this unit.</summary>
        public string? OpenUnit { get; set; }
        public string? ChallanNo { get; set; }
        public string? WorkerDocNo { get; set; }
        /// <summary>A receipt: how much of the first item was received.</summary>
        public decimal? Qty { get; set; }
        public string? Unit { get; set; }
        public string? Note { get; set; }
        public string? UserName { get; set; }
    }

    public class JobWorkPageDto
    {
        public bool ShowValue { get; set; }
        public bool HasMore { get; set; }
        public int OpenChallans { get; set; }
        public List<JobWorkRowDto> Rows { get; set; } = new();
    }

    /// <summary>Material that was with a job worker at the end of a day.</summary>
    public class JobWorkPendingRowDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public int WorkerLedgerId { get; set; }
        public string? Worker { get; set; }
        public int LineNum { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public string? UnitSymbol { get; set; }
        public int Decimals { get; set; }
        public string? BatchNo { get; set; }
        public decimal Sent { get; set; }
        public decimal Used { get; set; }
        public decimal Back { get; set; }
        public decimal Lost { get; set; }
        public decimal Pending { get; set; }
        public decimal? Value { get; set; }
        public int Days { get; set; }
        public DateTime? ReturnBy { get; set; }
        public int ReturnKind { get; set; }
    }

    public class JobWorkPendingDto
    {
        public bool ShowValue { get; set; }
        public DateTime AsOn { get; set; }
        public List<JobWorkPendingRowDto> Rows { get; set; } = new();
    }
}
