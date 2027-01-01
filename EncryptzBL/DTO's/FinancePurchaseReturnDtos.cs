namespace EncryptzBL.DTO_s
{
    /// <summary>
    /// A purchase return (Debit Note with items, voucher type 8, ProjectDB 97). Lines are <see cref="PurchaseItemDto"/>:
    /// SourceItemId = the bill line it goes back on (OpenQty = what that line still has to return besides this return).
    /// PartyRefNo / PartyRefDate = the supplier's credit note (optional). No charges and no due date.
    /// </summary>
    public class PurchaseReturnDto : PurchaseDto
    {
        public PurchaseReturnDto() { VoucherTypeId = PurchaseReturnTypes.DebitNote; }

        /// <summary>1 Goods returned, 4 Damaged / short, 6 Wrong item, 5 Other.</summary>
        public byte? NoteReason { get; set; }
        /// <summary>Read: the voucher has item lines (a Debit Note without is on the Debit Note page).</summary>
        public bool HasItems { get; set; }
        /// <summary>
        /// Save: null = taken off the bills the lines came from, up to their pending, the rest On account; else the bills chosen
        /// (Alt+B). Read: what it is taken off (AllocType 1) and On account (4).
        /// </summary>
        public List<ReturnAllocationDto>? Allocations { get; set; }
    }

    public static class PurchaseReturnTypes
    {
        public const int DebitNote = 8;
    }

    /// <summary>A bill the return is taken off (Against ref of its New ref, or an opening bill), or On account.</summary>
    public class ReturnAllocationDto
    {
        /// <summary>1 Against ref, 4 On account.</summary>
        public byte AllocType { get; set; } = 1;
        public int? AgainstAllocationId { get; set; }
        public int? OpeningBillId { get; set; }
        public string? RefNo { get; set; }
        public string? BillVoucherNo { get; set; }
        public decimal Amount { get; set; }
    }

    /// <summary>A bill line of the supplier that can still go back (fin.sp_PurchaseReturn_Returnable).</summary>
    public class ReturnableLineDto
    {
        public int BillId { get; set; }
        public string? BillNo { get; set; }
        public DateTime BillDate { get; set; }
        public string? PartyRefNo { get; set; }
        public DateTime? PartyRefDate { get; set; }
        public string? PlaceOfSupply { get; set; }
        public bool IsReverseCharge { get; set; }
        public int? ItemLedgerId { get; set; }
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
        public decimal Taxable { get; set; }
        public decimal GstRate { get; set; }
        public int? GodownId { get; set; }
        public string? GodownName { get; set; }
        public string? BatchNo { get; set; }
        public DateTime? ExpiryDate { get; set; }
        public decimal Billed { get; set; }
        public decimal Returned { get; set; }
        public decimal Returnable { get; set; }
        /// <summary>What one base unit came into stock at (bill rate + charges added to the cost).</summary>
        public decimal? CostPerBase { get; set; }
    }

    /// <summary>A serial number that came in on a bill line and is in stock now.</summary>
    public class ReturnableSerialDto
    {
        public int VoucherItemId { get; set; }
        public string? SerialNo { get; set; }
        public int GodownId { get; set; }
        public string? GodownName { get; set; }
    }

    public class PurchaseReturnableDto
    {
        public List<ReturnableLineDto> Lines { get; set; } = new();
        public List<ReturnableSerialDto> Serials { get; set; } = new();
    }

    public class PurchaseReturnRowDto : PurchaseRowDto
    {
        public byte? NoteReason { get; set; }
        /// <summary>A line was typed (not from a bill).</summary>
        public bool HasTyped { get; set; }
    }

    public class PurchaseReturnPageDto
    {
        public int AllCount { get; set; }
        public decimal Total { get; set; }
        public List<PurchaseReturnRowDto> Rows { get; set; } = new();
        public bool HasMore { get; set; }
    }

}
