namespace EncryptzBL.DTO_s
{
    /// <summary>Finance › Reports › Stock Analysis (page 47, ProjectDB 115): an item of the branch on any of its three reports.</summary>
    public class StockAnalysisItemDto
    {
        public int ItemId { get; set; }
        public string Name { get; set; } = "";
        public string? Code { get; set; }
        public int? ItemGroupId { get; set; }
        public string UnitSymbol { get; set; } = "";
        public int Decimals { get; set; }
        /// <summary>In stock, base unit.</summary>
        public decimal Qty { get; set; }
    }

    /// <summary>How an item moves: what went out in the period against what is in stock.</summary>
    public class StockMovementRowDto : StockAnalysisItemDto
    {
        /// <summary>Null without the Stock Value right.</summary>
        public decimal? Value { get; set; }
        /// <summary>Sold (less returned), used and sent to other branches in the period.</summary>
        public decimal WentOut { get; set; }
        /// <summary>The last day anything went out, also before the period; null = never.</summary>
        public DateTime? LastOut { get; set; }
        /// <summary>Only while nothing ever went out: the day the item first came in.</summary>
        public DateTime? FirstIn { get; set; }
        /// <summary>1 Fast, 2 Normal, 3 Slow, 4 Not moving, 5 Out of stock.</summary>
        public int Moves { get; set; }
        /// <summary>What goes out in 30 days at the pace of the period.</summary>
        public decimal InMonth { get; set; }
        /// <summary>How many days the stock lasts at that pace; null = nothing goes out, or no stock.</summary>
        public int? Lasts { get; set; }
    }

    public class StockMovementSpanRow
    {
        public DateTime From { get; set; }
        public int Days { get; set; }
    }

    public class StockMovementDto
    {
        public DateTime From { get; set; }
        public DateTime On { get; set; }
        /// <summary>The days counted: fewer than asked when the branch has no stock before.</summary>
        public int Days { get; set; }
        public int Asked { get; set; }
        public bool ShowValue { get; set; }
        public List<StockMovementRowDto> Rows { get; set; } = new();
        public List<StockGroupDto> Groups { get; set; } = new();
        public List<string> Updating { get; set; } = new();
    }

    public class StockReorderRowDto : StockAnalysisItemDto
    {
        /// <summary>Open lines of purchase orders, also of those that wait for approval.</summary>
        public decimal OnOrder { get; set; }
        /// <summary>Sent by another branch and not received yet.</summary>
        public decimal OnTheWay { get; set; }
        public decimal WentOut { get; set; }
        public int Days { get; set; }
        public decimal InMonth { get; set; }
        /// <summary>The level on the item, for every branch without its own.</summary>
        public decimal? ItemLevel { get; set; }
        /// <summary>The level of this branch; null = the item's.</summary>
        public decimal? BranchLevel { get; set; }
        public decimal? MinOrderQty { get; set; }
        /// <summary>What to order now; 0 = nothing.</summary>
        public decimal ToOrder { get; set; }
        public int? SupplierId { get; set; }
        public string? SupplierName { get; set; }
        public DateTime? LastDate { get; set; }
        /// <summary>Of one base unit on the last bill; null without View on Purchase Order or Stock Value.</summary>
        public decimal? LastRate { get; set; }
        public decimal? Amount { get; set; }
    }

    public class StockReorderDto
    {
        public DateTime On { get; set; }
        public bool ShowRate { get; set; }
        public List<StockReorderRowDto> Rows { get; set; } = new();
        public List<StockGroupDto> Groups { get; set; } = new();
    }

    /// <summary>The level typed for this branch; null = the level on the item again.</summary>
    public class ReorderLevelDto
    {
        public decimal? Level { get; set; }
    }

    public class StockAgeingRowDto : StockAnalysisItemDto
    {
        public decimal? Value { get; set; }
        /// <summary>The quantity by age: 0-30, 31-60, 61-90, 91-180 and over 180 days.</summary>
        public decimal[] Ages { get; set; } = new decimal[5];
        /// <summary>The value of each, at the cost of the item; null without the Stock Value right.</summary>
        public decimal[]? AgeValues { get; set; }
        public DateTime? Oldest { get; set; }
        /// <summary>The oldest is opening stock: it is at least that old.</summary>
        public bool Opening { get; set; }
    }

    /// <summary>A day the stock that is left came in.</summary>
    public class StockAgeRow
    {
        public int ItemId { get; set; }
        public DateTime InDate { get; set; }
        public decimal Qty { get; set; }
        public bool Opening { get; set; }
    }

    public class StockBelowZeroRow
    {
        public int Items { get; set; }
        public decimal Value { get; set; }
    }

    public class StockAgeingDto
    {
        public DateTime On { get; set; }
        public bool ShowValue { get; set; }
        public List<StockAgeingRowDto> Rows { get; set; } = new();
        public List<StockGroupDto> Groups { get; set; } = new();
        /// <summary>Items below zero have no age and are not in the rows; their value is, in the Stock Summary.</summary>
        public int BelowZero { get; set; }
        public decimal? BelowZeroValue { get; set; }
        public List<string> Updating { get; set; } = new();
    }
}
