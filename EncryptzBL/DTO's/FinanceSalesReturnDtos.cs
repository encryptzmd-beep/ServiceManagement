namespace EncryptzBL.DTO_s
{
    // Finance › Vouchers › Sales Return (page 35): ProjectDB/100_Finance_Sales_Return.sql, MainDB/122_Finance_Sales_Return_Menu.sql

    /// <summary>
    /// A sales return (Credit Note with items, voucher type 7, ProjectDB 100). Lines are <see cref="SalesItemDto"/>:
    /// SourceItemId = the invoice line it comes back on (OpenQty = what that line still has to return besides this return).
    /// PartyRefNo / PartyRefDate = the customer's debit note (optional). No charges, no due date, nothing received.
    /// </summary>
    public class SalesReturnDto : SalesInvoiceDto
    {
        public SalesReturnDto() { VoucherTypeId = SalesReturnTypes.CreditNote; }

        /// <summary>1 Goods returned, 4 Damaged / short, 6 Wrong item, 5 Other.</summary>
        public byte? NoteReason { get; set; }
        /// <summary>Read: the voucher has item lines (a Credit Note without is on the Credit Note page).</summary>
        public bool HasItems { get; set; }
        /// <summary>
        /// Save: null = taken off the invoices the lines came from, up to what is still to be received, the rest On account; else the
        /// bills chosen (Alt+B). Read: what it is taken off (AllocType 1) and On account (4).
        /// </summary>
        public List<ReturnAllocationDto>? Allocations { get; set; }
    }

    public static class SalesReturnTypes
    {
        public const int CreditNote = 7;
    }

    /// <summary>An invoice line of the customer that can still come back (fin.sp_SalesReturn_Returnable).</summary>
    public class SalesReturnableLineDto : ReturnableLineDto
    {
        public bool? RateIncludesGst { get; set; }
    }

    /// <summary>A serial number sold on an invoice line and not in stock now.</summary>
    public class SalesReturnableSerialDto
    {
        public int VoucherItemId { get; set; }
        public string? SerialNo { get; set; }
    }

    public class SalesReturnableDto
    {
        public List<SalesReturnableLineDto> Lines { get; set; } = new();
        public List<SalesReturnableSerialDto> Serials { get; set; } = new();
    }

    public class SalesReturnRowDto : PurchaseRowDto
    {
        public byte? NoteReason { get; set; }
        /// <summary>A line was typed (not from an invoice).</summary>
        public bool HasTyped { get; set; }
    }

    public class SalesReturnPageDto
    {
        public int AllCount { get; set; }
        public decimal Total { get; set; }
        public List<SalesReturnRowDto> Rows { get; set; } = new();
        public bool HasMore { get; set; }
    }

    /// <summary>The invoice line a return line comes back on: what the return keeps from it.</summary>
    public sealed class SalesReturnSourceLine
    {
        public int VoucherItemId { get; set; }
        public int ItemId { get; set; }
        public int UnitId { get; set; }
        public decimal Factor { get; set; }
        public decimal Rate { get; set; }
        public bool? RateIncludesGst { get; set; }
        public decimal DiscountPct { get; set; }
        public decimal? GstRate { get; set; }
        public string? BatchNo { get; set; }
    }
}
