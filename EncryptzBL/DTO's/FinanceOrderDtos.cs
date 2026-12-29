namespace EncryptzBL.DTO_s
{
    /// <summary>One item line of an order (fin.VoucherItem). Rate and quantity in the line's unit; the tax is the GST estimate of the save.</summary>
    public class OrderItemDto
    {
        public int VoucherItemId { get; set; }
        public int LineNum { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public string? ItemCode { get; set; }
        public string? HsnCode { get; set; }
        /// <summary>Null = the order's deliver-to godown.</summary>
        public int? GodownId { get; set; }
        public string? GodownName { get; set; }
        public decimal Qty { get; set; }
        public decimal FreeQty { get; set; }
        public int UnitId { get; set; }
        public string? UnitSymbol { get; set; }
        public byte Decimals { get; set; }
        /// <summary>Base units in one of this unit (1 for the base unit).</summary>
        public decimal Factor { get; set; } = 1;
        public decimal Rate { get; set; }
        public decimal DiscountPct { get; set; }
        public decimal Taxable { get; set; }
        public decimal GstRate { get; set; }
        /// <summary>The rate chosen on the line when its HSN has more than one (null = the item's); saved as the line's GST rate.</summary>
        public decimal? GstRateChoice { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Igst { get; set; }
        public decimal Cess { get; set; }
        public decimal Amount { get; set; }
        /// <summary>Null = the order's due date.</summary>
        public DateTime? DueDate { get; set; }
        public string? LineNote { get; set; }
        public decimal ClosedQty { get; set; }
        /// <summary>Received by goods-received notes and bills made from the order (in this line's unit).</summary>
        public decimal Received { get; set; }
        public decimal Pending { get; set; }
    }

    /// <summary>A purchase order (voucher type 10, ProjectDB 94).</summary>
    public class OrderDto
    {
        public int VoucherId { get; set; }
        public int LocationId { get; set; }
        public string? LocationName { get; set; }
        public int VoucherTypeId { get; set; } = 10;
        public int? SeriesId { get; set; }
        public string? SeriesName { get; set; }
        public string? VoucherNo { get; set; }
        /// <summary>A number typed on a manual series (new orders only).</summary>
        public string? ManualNo { get; set; }
        public DateTime? VoucherDate { get; set; }
        /// <summary>The supplier's quotation reference.</summary>
        public string? Reference { get; set; }
        public string? Narration { get; set; }
        public decimal Amount { get; set; }
        /// <summary>1 approved / active, 2 waiting for approval, 3 cancelled.</summary>
        public byte Status { get; set; }
        public long? Version { get; set; }
        public string? CancelReason { get; set; }
        public int? PartyLedgerId { get; set; }
        public string? PartyName { get; set; }
        public string? PartyGstin { get; set; }
        public string? PartyState { get; set; }
        public string? PartyRefNo { get; set; }
        public DateTime? PartyRefDate { get; set; }
        public DateTime? DueDate { get; set; }
        public int? GodownId { get; set; }
        public string? GodownName { get; set; }
        public short? CreditDays { get; set; }
        public int? ApprovalRoleId { get; set; }
        public string? ApprovalRoleName { get; set; }
        public int? ApprovedBy { get; set; }
        public string? ApprovedByName { get; set; }
        public DateTime? ApprovedAt { get; set; }
        public string? SentBackReason { get; set; }
        public int? ClosedBy { get; set; }
        public string? ClosedByName { get; set; }
        public DateTime? ClosedAt { get; set; }
        public string? ClosedReason { get; set; }
        public string? CreatedByName { get; set; }
        /// <summary>1 Open, 2 Waiting for approval, 3 Cancelled, 4 Closed, 5 Received, 6 Partly received.</summary>
        public byte State { get; set; }
        public int? PreviousId { get; set; }
        public int? NextId { get; set; }
        /// <summary>The caller may approve or send it back (the approver role, or the tenant admin).</summary>
        public bool CanApprove { get; set; }
        public List<OrderItemDto> Items { get; set; } = new();
    }

    /// <summary>One row of the order list.</summary>
    public class OrderRowDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public DateTime? DueDate { get; set; }
        public decimal Amount { get; set; }
        public byte Status { get; set; }
        public int? PartyLedgerId { get; set; }
        public string? PartyName { get; set; }
        public string? PartyRefNo { get; set; }
        public string? Narration { get; set; }
        public byte State { get; set; }
        public decimal Ordered { get; set; }
        public decimal Received { get; set; }
        public decimal Pending { get; set; }
        public DateTime? NextDue { get; set; }
        public int DaysLate { get; set; }
    }

    public class OrderCountsDto
    {
        public int OpenCount { get; set; }
        public int ApprovalCount { get; set; }
        public int OverdueCount { get; set; }
        public int ClosedCount { get; set; }
        public int AllCount { get; set; }
    }

    public class OrderPageDto
    {
        public OrderCountsDto Counts { get; set; } = new();
        public List<OrderRowDto> Rows { get; set; } = new();
        public bool HasMore { get; set; }
    }

    /// <summary>The list: Chip 0 Open, 1 Waiting for approval, 2 Overdue, 3 Closed, 4 All.</summary>
    public class OrderListQueryDto
    {
        public byte Chip { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    public class OrderSavedDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        /// <summary>1 approved / active, 2 waiting for approval.</summary>
        public byte Status { get; set; }
    }

    /// <summary>Approve, send back (Reason) or short-close (Reason).</summary>
    public class OrderActionDto
    {
        public long? Version { get; set; }
        public string? Reason { get; set; }
    }

    /// <summary>An open line of an approved order: for the goods-received note and the bill.</summary>
    public class OrderPendingLineDto
    {
        public int VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        public DateTime VoucherDate { get; set; }
        public int? PartyLedgerId { get; set; }
        public string? PartyName { get; set; }
        public int VoucherItemId { get; set; }
        public int LineNum { get; set; }
        public int ItemId { get; set; }
        public string? ItemName { get; set; }
        public int UnitId { get; set; }
        public string? UnitSymbol { get; set; }
        public decimal Factor { get; set; }
        public decimal Rate { get; set; }
        public decimal DiscountPct { get; set; }
        public int? GodownId { get; set; }
        public DateTime? DueDate { get; set; }
        public decimal Qty { get; set; }
        public decimal Received { get; set; }
        public decimal Pending { get; set; }
    }
}
