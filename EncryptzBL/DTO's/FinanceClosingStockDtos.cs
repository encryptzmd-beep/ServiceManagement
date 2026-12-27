namespace EncryptzBL.DTO_s
{
    // Finance › Inventory › Closing Stock (page 38): ProjectDB/103_Finance_Closing_Stock.sql

    /// <summary>The value of the stock of a branch at the end of a day, as entered by the user.</summary>
    public class ClosingStockDto
    {
        public int ClosingStockId { get; set; }
        public DateTime? AsOn { get; set; }
        public decimal? Amount { get; set; }
        public string? Note { get; set; }
        /// <summary>What the stock movements are worth at cost on that day; null without View on Finance Stock Value.</summary>
        public decimal? StockValue { get; set; }
        public string? UserName { get; set; }
        public DateTime? At { get; set; }
        /// <summary>The copy the user edited (RowVer); a save on an older copy is refused.</summary>
        public long? Version { get; set; }
    }

    public class ClosingStockPageDto
    {
        public string? BranchName { get; set; }
        public DateTime? BooksStart { get; set; }
        public DateTime? LockedUpTo { get; set; }
        /// <summary>The opening of the Stock-in-Hand ledgers on the books start.</summary>
        public decimal OpeningStock { get; set; }
        public decimal? OpeningStockValue { get; set; }
        /// <summary>The branch has stock movements.</summary>
        public bool HasStock { get; set; }
        /// <summary>Items still waiting for their cost.</summary>
        public int Updating { get; set; }
        public bool ShowValue { get; set; }
        public List<ClosingStockDto> Entries { get; set; } = new();
    }

    /// <summary>The Stock Summary's value on a date, offered beside the box.</summary>
    public class ClosingStockValueDto
    {
        public decimal StockValue { get; set; }
        /// <summary>The part of it from goods received whose bill had not come by then.</summary>
        public decimal NotBilled { get; set; }
        public int Updating { get; set; }
    }

    /// <summary>What the Profit &amp; Loss and the Balance Sheet of a period use (fin.sp_ClosingStock_ForPeriod); null = nothing entered.</summary>
    public class EnteredStockRow
    {
        public DateTime? OpenOn { get; set; }
        public decimal? OpenAmount { get; set; }
        public DateTime? CloseOn { get; set; }
        public decimal? CloseAmount { get; set; }
        public bool HasStock { get; set; }
    }
}
