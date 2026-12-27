namespace EncryptzBL.DTO_s
{
    /// <summary>Finance › Reports › Stock Summary (page 37, ProjectDB 102). Read only. Every value (cost) is null without the Stock Value right.</summary>
    public class StockSummaryQueryDto
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public int? GodownId { get; set; }
        /// <summary>Items without stock or movement too.</summary>
        public bool All { get; set; }
    }

    /// <summary>Opening, inward, outward and closing. With one godown only the closing has a value (at the item's branch cost).</summary>
    public class StockFiguresDto
    {
        public decimal OpenQty { get; set; }
        public decimal? OpenValue { get; set; }
        public decimal InQty { get; set; }
        public decimal? InValue { get; set; }
        public decimal OutQty { get; set; }
        public decimal? OutValue { get; set; }
        public decimal CloseQty { get; set; }
        public decimal? CloseValue { get; set; }
    }

    public class StockSummaryItemDto : StockFiguresDto
    {
        public int ItemId { get; set; }
        public string Name { get; set; } = "";
        public string? Code { get; set; }
        public int? ItemGroupId { get; set; }
        public string UnitSymbol { get; set; } = "";
        public int Decimals { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        /// <summary>Cost of one base unit at the branch; null with no stock, or without the right.</summary>
        public decimal? Rate { get; set; }
    }

    /// <summary>A row of fin.sp_StockSummary's first result.</summary>
    public class StockFigureRow
    {
        public int ItemId { get; set; }
        public int GodownId { get; set; }
        public decimal OpenQty { get; set; }
        public decimal OpenValue { get; set; }
        public decimal InQty { get; set; }
        public decimal InValue { get; set; }
        public decimal OutQty { get; set; }
        public decimal OutValue { get; set; }
        /// <summary>Of the In and Out: what only moved between the godowns of the branch (page 40).</summary>
        public decimal MovedInQty { get; set; }
        public decimal MovedInValue { get; set; }
        public decimal MovedOutQty { get; set; }
        public decimal MovedOutValue { get; set; }
        public decimal CloseQty => OpenQty + InQty - OutQty;
        public decimal CloseValue => OpenValue + InValue - OutValue;
    }

    public class StockGroupDto
    {
        public int ItemGroupId { get; set; }
        public int? ParentId { get; set; }
        public string Name { get; set; } = "";
    }

    public class StockSummaryGodownDto
    {
        public int GodownId { get; set; }
        public string Name { get; set; } = "";
    }

    /// <summary>Closing stock of an item in one godown.</summary>
    public class StockGodownItemDto
    {
        public int GodownId { get; set; }
        public int ItemId { get; set; }
        public decimal Qty { get; set; }
        public decimal? Value { get; set; }
    }

    public class StockBatchRow
    {
        public int ItemId { get; set; }
        public int GodownId { get; set; }
        public string BatchNo { get; set; } = "";
        public DateTime? ExpiryDate { get; set; }
        public decimal Qty { get; set; }
    }

    public class StockBatchDto
    {
        public int ItemId { get; set; }
        public string BatchNo { get; set; } = "";
        public DateTime? ExpiryDate { get; set; }
        public decimal Qty { get; set; }
        public decimal? Value { get; set; }
    }

    public class StockPendingRow
    {
        public int ItemId { get; set; }
        public string Name { get; set; } = "";
    }

    public class StockSummaryDto
    {
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public int? GodownId { get; set; }
        /// <summary>The caller may see cost and value.</summary>
        public bool ShowValue { get; set; }
        public List<StockSummaryItemDto> Items { get; set; } = new();
        public List<StockGroupDto> Groups { get; set; } = new();
        public List<StockSummaryGodownDto> Godowns { get; set; } = new();
        public List<StockGodownItemDto> ByGodown { get; set; } = new();
        public List<StockBatchDto> Batches { get; set; } = new();
        /// <summary>Items whose cost is still being worked out (their value may change).</summary>
        public List<string> Updating { get; set; } = new();
        /// <summary>Goods on the way from other branches (page 43): in no branch's stock, not in the totals. Null = nothing.</summary>
        public BranchOnTheWayDto? OnTheWay { get; set; }
    }

    public class StockLedgerQueryDto
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public int? GodownId { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 500;
    }

    public class StockLedgerHeadDto : StockFiguresDto
    {
        public int ItemId { get; set; }
        public string Name { get; set; } = "";
        public string? Code { get; set; }
        public string? GroupName { get; set; }
        public string UnitSymbol { get; set; } = "";
        public int Decimals { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        /// <summary>1 Average, 2 FIFO.</summary>
        public int Costing { get; set; }
        public decimal? Rate { get; set; }
        public int AllCount { get; set; }
        public bool Updating { get; set; }
    }

    public class StockLedgerRowDto
    {
        public long StockMoveId { get; set; }
        public DateTime MoveDate { get; set; }
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public string? VoucherNo { get; set; }
        public string? PartyName { get; set; }
        public string? GodownName { get; set; }
        public string? BatchNo { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public string? Serials { get; set; }
        public decimal QtyIn { get; set; }
        public decimal QtyOut { get; set; }
        /// <summary>In: what it came in at; out: its cost.</summary>
        public decimal? Value { get; set; }
        public decimal BalQty { get; set; }
        /// <summary>Null when one godown is chosen (the cost is the branch's).</summary>
        public decimal? BalValue { get; set; }
    }

    public class StockLedgerDto
    {
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public int? GodownId { get; set; }
        public bool ShowValue { get; set; }
        public StockLedgerHeadDto Item { get; set; } = new();
        public List<StockLedgerRowDto> Rows { get; set; } = new();
        public bool HasMore { get; set; }
    }
}
