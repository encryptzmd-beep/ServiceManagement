namespace EncryptzBL.DTO_s
{
    // Finance › Inventory › Godown Transfer (page 40): ProjectDB/105_Finance_Godown_Transfer.sql

    /// <summary>One item (and batch) of a transfer, in the item's base unit.</summary>
    public class GodownTransferLineDto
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
        /// <summary>Null without View on Finance Stock Value.</summary>
        public decimal? UnitCost { get; set; }
        public decimal? Value { get; set; }
        public List<string> Serials { get; set; } = new();
    }

    /// <summary>Goods moved from one godown of the branch to another. Status: 1 Moved, 3 Cancelled.</summary>
    public class GodownTransferDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public int? SeriesId { get; set; }
        /// <summary>The number typed for a series numbered by hand, on the first save.</summary>
        public string? ManualNo { get; set; }
        public DateTime? VoucherDate { get; set; }
        public int FromGodownId { get; set; }
        public string? FromGodown { get; set; }
        public int ToGodownId { get; set; }
        public string? ToGodown { get; set; }
        public string? MovedBy { get; set; }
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
        public List<GodownTransferLineDto> Lines { get; set; } = new();
    }

    /// <summary>An item (and batch) that is in the From godown and can be moved.</summary>
    public class GodownStockRowDto
    {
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
        public decimal FromQty { get; set; }
        public decimal ToQty { get; set; }
        /// <summary>Null without View on Finance Stock Value.</summary>
        public decimal? UnitCost { get; set; }
        public List<string> Serials { get; set; } = new();
    }

    public class GodownStockDto
    {
        public bool ShowValue { get; set; }
        public List<GodownStockRowDto> Rows { get; set; } = new();
    }

    public class GodownStockQueryDto
    {
        public DateTime? AsOn { get; set; }
        public int FromGodownId { get; set; }
        public int? ToGodownId { get; set; }
        /// <summary>The transfer being changed: its own movements are left out.</summary>
        public int? VoucherId { get; set; }
    }

    public class GodownTransferListQueryDto
    {
        /// <summary>The transfers that leave this godown or go into it.</summary>
        public int? GodownId { get; set; }
        public bool ShowCancelled { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    public class GodownTransferRowDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public string? FromGodown { get; set; }
        public string? ToGodown { get; set; }
        public string? MovedBy { get; set; }
        public string? Note { get; set; }
        public int Status { get; set; }
        public string? UserName { get; set; }
        public int Lines { get; set; }
        public string? FirstItem { get; set; }
        /// <summary>Null without View on Finance Stock Value.</summary>
        public decimal? Value { get; set; }
    }

    public class GodownTransferPageDto
    {
        public bool ShowValue { get; set; }
        public bool HasMore { get; set; }
        public List<GodownTransferRowDto> Rows { get; set; } = new();
    }

    public class GodownTransferSavedDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public List<string> Warnings { get; set; } = new();
    }
}
