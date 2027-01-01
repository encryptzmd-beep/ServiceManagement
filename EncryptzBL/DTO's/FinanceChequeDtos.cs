namespace EncryptzBL.DTO_s
{
    /// <summary>Cheque Register (page 57). Received = money in (Dr on our bank), issued = money out.</summary>
    public class ChequeQueryDto
    {
        public bool Issued { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public int? LedgerId { get; set; }
        public int? LocationId { get; set; }
    }

    public class ChequeDto
    {
        public int VoucherId { get; set; }
        public int LineNum { get; set; }
        public int VoucherTypeId { get; set; }
        public string VoucherNo { get; set; } = string.Empty;
        public DateTime VoucherDate { get; set; }
        public int LocationId { get; set; }
        public string? BranchName { get; set; }
        public int LedgerId { get; set; }
        public string? BankName { get; set; }
        public decimal Amount { get; set; }
        public string? ChequeNo { get; set; }
        public DateTime ChequeDate { get; set; }
        public string? DrawnOn { get; set; }
        public string? Party { get; set; }
        /// <summary>How many more names the voucher has on the other side.</summary>
        public int Others { get; set; }
        public DateTime? ClearDate { get; set; }
        public int? BounceId { get; set; }
        public DateTime? BounceDate { get; set; }
        public int? Reason { get; set; }
        public string? Note { get; set; }
        public int? BounceVoucherId { get; set; }
        public string? BounceVoucherNo { get; set; }
        public int? BounceVoucherTypeId { get; set; }
        public string? BouncedBy { get; set; }
        /// <summary>open, later (post-dated), old (3 months over, not cleared), cleared, bounced.</summary>
        public string Status { get; set; } = string.Empty;
    }

    public class ChequeNameDto { public int Id { get; set; } public string Name { get; set; } = string.Empty; }

    public class ChequeRegisterDto
    {
        public DateTime From { get; set; }
        public DateTime To { get; set; }
        public DateTime Today { get; set; }
        /// <summary>The branch worked in: a voucher opens in its own branch only.</summary>
        public int LocationId { get; set; }
        public List<ChequeNameDto> Branches { get; set; } = new();
        public List<ChequeNameDto> Banks { get; set; } = new();
        public List<ChequeDto> Rows { get; set; } = new();
        /// <summary>More than the page holds: only the newest are here.</summary>
        public bool Cut { get; set; }
    }

    /// <summary>What marking a cheque as bounced enters, shown before it is saved.</summary>
    public class ChequePlanDto
    {
        public int VoucherId { get; set; }
        public int LineNum { get; set; }
        public string VoucherNo { get; set; } = string.Empty;
        public DateTime VoucherDate { get; set; }
        public string? ChequeNo { get; set; }
        public decimal Amount { get; set; }
        public long Version { get; set; }
        public int NewTypeId { get; set; }
        /// <summary>The number the new voucher gets; null = its series is numbered by hand.</summary>
        public string? NextNo { get; set; }
        public bool NumberByHand { get; set; }
        public List<ChequePlanLineDto> Lines { get; set; } = new();
        public List<ChequePlanBillDto> Bills { get; set; } = new();
    }
    public class ChequePlanLineDto { public string Name { get; set; } = string.Empty; public string DrCr { get; set; } = "D"; public decimal Amount { get; set; } }
    public class ChequePlanBillDto
    {
        public string? Party { get; set; }
        /// <summary>The bill the cheque settled; null = it was on account.</summary>
        public string? Bill { get; set; }
        /// <summary>What it is called now; null = on account.</summary>
        public string? BackAs { get; set; }
        public DateTime? DueDate { get; set; }
        public decimal Amount { get; set; }
        /// <summary>back = owed again, closed = a reference or advance the cheque made is closed, account = on account.</summary>
        public string Kind { get; set; } = "back";
    }

    public class ChequeBounceDto
    {
        public int VoucherId { get; set; }
        public int LineNum { get; set; }
        public long Version { get; set; }
        public DateTime? Date { get; set; }
        public int Reason { get; set; }
        public string? Note { get; set; }
        public string? ManualNo { get; set; }
    }
    public class ChequeUndoDto { public int VoucherId { get; set; } public string? Reason { get; set; } }

    // ── rows of fin.sp_Cheque_BouncePlan ──
    public class ChequeVoucherRow
    {
        public int VoucherId { get; set; }
        public int VoucherTypeId { get; set; }
        public string VoucherNo { get; set; } = string.Empty;
        public DateTime VoucherDate { get; set; }
        public int LocationId { get; set; }
        public int Status { get; set; }
        public long Version { get; set; }
        public int? BounceVoucherId { get; set; }
        public string? BounceVoucherNo { get; set; }
        public int? BounceVoucherTypeId { get; set; }
        public bool TakesBack { get; set; }
        public bool MayOpen { get; set; }
    }
    public class ChequeLineRow
    {
        public int LineNum { get; set; }
        public int LedgerId { get; set; }
        public string LedgerName { get; set; } = string.Empty;
        public int LedgerKind { get; set; }
        public bool IsBillWise { get; set; }
        public string DrCr { get; set; } = "D";
        public decimal Amount { get; set; }
        public int? CostCentreId { get; set; }
        public int? FinProjectId { get; set; }
        public int? InstrumentType { get; set; }
        public string? InstrumentNo { get; set; }
        public DateTime? InstrumentDate { get; set; }
        public string? DrawnOn { get; set; }
    }
    public class ChequeBillRow
    {
        public int LineNum { get; set; }
        public int AllocType { get; set; }
        public int AllocationId { get; set; }
        public decimal Amount { get; set; }
        public string? RefNo { get; set; }
        public bool OfAdvance { get; set; }
        public DateTime? DueDate { get; set; }
        public decimal Used { get; set; }
        public int? OriginVoucherId { get; set; }
    }
    public class ChequeRefRow { public int LedgerId { get; set; } public string RefNo { get; set; } = string.Empty; }
}
