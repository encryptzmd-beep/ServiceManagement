namespace EncryptzBL.DTO_s
{
    /// <summary>Finance › Reports › Batch / Expiry (page 45, ProjectDB 113). Read only. A cost or value is null without the Stock Value right.</summary>
    public class BatchItemDto
    {
        public int ItemId { get; set; }
        public string Name { get; set; } = "";
        public string? Code { get; set; }
        public int? ItemGroupId { get; set; }
        public string UnitSymbol { get; set; } = "";
        public int Decimals { get; set; }
        /// <summary>Cost of one base unit at the branch.</summary>
        public decimal? Rate { get; set; }
    }

    /// <summary>An item as the database sends it: its stock and value in the whole branch.</summary>
    public class BatchItemRow : BatchItemDto
    {
        public decimal Qty { get; set; }
        public decimal Value { get; set; }
    }

    /// <summary>A batch in one godown. A used up batch has one row, with quantity 0.</summary>
    public class StockBatchLineDto
    {
        public int ItemId { get; set; }
        public int GodownId { get; set; }
        public string BatchNo { get; set; } = "";
        public DateTime? ExpiryDate { get; set; }
        /// <summary>The first of the dates, when the vouchers of the batch carry more than one; ExpiryDate is the last.</summary>
        public DateTime? OtherExpiry { get; set; }
        public decimal Qty { get; set; }
        public decimal? Value { get; set; }
        public DateTime? InDate { get; set; }
        /// <summary>The supplier, or how else it came in (opening stock, made here, another branch).</summary>
        public string? InFrom { get; set; }
    }

    public class StockBatchListDto
    {
        public DateTime On { get; set; }
        public bool ShowValue { get; set; }
        public List<BatchItemDto> Items { get; set; } = new();
        public List<StockBatchLineDto> Rows { get; set; } = new();
        public List<StockGroupDto> Groups { get; set; } = new();
        public List<StockSummaryGodownDto> Godowns { get; set; } = new();
        public List<string> Updating { get; set; } = new();
    }

    public class StockBatchMoveDto
    {
        public long StockMoveId { get; set; }
        public DateTime MoveDate { get; set; }
        /// <summary>0 = opening stock.</summary>
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public string? VoucherNo { get; set; }
        public string? PartyName { get; set; }
        public string? GodownName { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public decimal QtyIn { get; set; }
        public decimal QtyOut { get; set; }
        public decimal BalQty { get; set; }
    }

    public class StockBatchCustomerDto
    {
        public int LedgerId { get; set; }
        public string Name { get; set; } = "";
        public string? Phone { get; set; }
        public decimal Sold { get; set; }
        public decimal Returned { get; set; }
    }

    public class StockBatchTotalsRow
    {
        public int Moves { get; set; }
        public decimal QtyIn { get; set; }
        public decimal QtyOut { get; set; }
    }

    /// <summary>One batch: where it is, where it came from and where it went.</summary>
    public class StockBatchDetailDto
    {
        public DateTime On { get; set; }
        public bool ShowValue { get; set; }
        public BatchItemDto Item { get; set; } = new();
        public string BatchNo { get; set; } = "";
        public DateTime? ExpiryDate { get; set; }
        public DateTime? OtherExpiry { get; set; }
        public DateTime? InDate { get; set; }
        public string? InFrom { get; set; }
        /// <summary>The godowns with stock of it.</summary>
        public List<StockBatchLineDto> Rows { get; set; } = new();
        public List<StockSummaryGodownDto> Godowns { get; set; } = new();
        /// <summary>Every movement counts here; Lines has the last ones only when there are very many.</summary>
        public int Moves { get; set; }
        public decimal QtyIn { get; set; }
        public decimal QtyOut { get; set; }
        public List<StockBatchMoveDto> Lines { get; set; } = new();
        public List<StockBatchCustomerDto> Customers { get; set; } = new();
        public bool Updating { get; set; }
    }
}
