namespace EncryptzBL.DTO_s
{
    /// <summary>One line of a goods-received note (fin.VoucherItem). Quantity and rate in the line's unit; no tax on a GRV.</summary>
    public class GrvItemDto
    {
        public int VoucherItemId { get; set; }
        public int LineNum { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public bool TrackBatch { get; set; }
        public bool TrackSerial { get; set; }
        public bool TrackExpiry { get; set; }
        public bool MaintainStock { get; set; }
        /// <summary>Null = the GRV's receive-into godown.</summary>
        public int? GodownId { get; set; }
        public string? GodownName { get; set; }
        public decimal Qty { get; set; }
        public int UnitId { get; set; }
        public string? UnitSymbol { get; set; }
        public byte Decimals { get; set; }
        public decimal Factor { get; set; } = 1;
        public decimal Rate { get; set; }
        public decimal DiscountPct { get; set; }
        /// <summary>Qty × rate less the discount: the value the stock comes in at.</summary>
        public decimal Taxable { get; set; }
        public decimal Amount { get; set; }
        public string? LineNote { get; set; }
        public string? BatchNo { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public List<string> Serials { get; set; } = new();
        /// <summary>The order line it was picked from (null = a line without an order).</summary>
        public int? SourceItemId { get; set; }
        public int? OrderId { get; set; }
        public string? OrderNo { get; set; }
        /// <summary>What the order line still waits for besides this GRV (in the order line's unit).</summary>
        public decimal? Pending { get; set; }
        /// <summary>Taken by bills made from this line.</summary>
        public decimal Billed { get; set; }
    }

    /// <summary>A goods-received note (voucher type 12, ProjectDB 95).</summary>
    public class GrvDto
    {
        public int VoucherId { get; set; }
        public int LocationId { get; set; }
        public string? LocationName { get; set; }
        public int VoucherTypeId { get; set; } = 12;
        public int? SeriesId { get; set; }
        public string? SeriesName { get; set; }
        public string? VoucherNo { get; set; }
        public string? ManualNo { get; set; }
        public DateTime? VoucherDate { get; set; }
        /// <summary>The vehicle / LR number.</summary>
        public string? Reference { get; set; }
        public string? Narration { get; set; }
        public decimal Amount { get; set; }
        /// <summary>1 saved, 3 cancelled.</summary>
        public byte Status { get; set; }
        public long? Version { get; set; }
        public string? CancelReason { get; set; }
        public int? PartyLedgerId { get; set; }
        public string? PartyName { get; set; }
        public string? PartyGstin { get; set; }
        /// <summary>The supplier's challan / DC number and date.</summary>
        public string? PartyRefNo { get; set; }
        public DateTime? PartyRefDate { get; set; }
        /// <summary>Receive into.</summary>
        public int? GodownId { get; set; }
        public string? GodownName { get; set; }
        public string? CreatedByName { get; set; }
        /// <summary>1 Not billed, 3 Cancelled, 5 Billed, 6 Partly billed.</summary>
        public byte State { get; set; }
        public int? PreviousId { get; set; }
        public int? NextId { get; set; }
        public List<GrvItemDto> Items { get; set; } = new();
        /// <summary>The purchases made from it (ProjectDB 96).</summary>
        public List<GrvBillDto> Bills { get; set; } = new();
    }

    public class GrvRowDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public decimal Amount { get; set; }
        public byte Status { get; set; }
        public int? PartyLedgerId { get; set; }
        public string? PartyName { get; set; }
        public string? PartyRefNo { get; set; }
        public string? Narration { get; set; }
        public byte State { get; set; }
        public decimal Qty { get; set; }
        public string? Orders { get; set; }
    }

    public class GrvCountsDto
    {
        public int NotBilledCount { get; set; }
        public int BilledCount { get; set; }
        public int AllCount { get; set; }
    }

    public class GrvPageDto
    {
        public GrvCountsDto Counts { get; set; } = new();
        public List<GrvRowDto> Rows { get; set; } = new();
        public bool HasMore { get; set; }
    }

    /// <summary>The list: Chip 0 Not billed, 1 Billed, 2 All.</summary>
    public class GrvListQueryDto
    {
        public byte Chip { get; set; }
        public bool ShowCancelled { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    public class GrvSavedDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        /// <summary>Not refusals: negative stock, a challan already on another GRV.</summary>
        public List<string> Warnings { get; set; } = new();
    }

    internal sealed class GrvSerialRow
    {
        public int LineNum { get; set; }
        public string? SerialNo { get; set; }
    }
}
