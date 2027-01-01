namespace EncryptzBL.DTO_s
{
    // Finance › Audit › Approvals (page 59, ProjectDB 137)

    public class ApprovalQueryDto
    {
        /// <summary>1 waiting, 2 sent back, 3 approved, 0 all.</summary>
        public int State { get; set; } = 1;
        public int? Type { get; set; }
        public int? Branch { get; set; }
        public int? MadeBy { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 100;
    }

    public class ApprovalRowDto
    {
        /// <summary>R a voucher that waits outside the books, O a purchase order (Id is then its VoucherId).</summary>
        public string Kind { get; set; } = "R";
        public int Id { get; set; }
        public int LocationId { get; set; }
        public string? BranchName { get; set; }
        public int VoucherTypeId { get; set; }
        public string? TypeName { get; set; }
        /// <summary>The voucher in the books: of a change, of an order, and once approved.</summary>
        public int? VoucherId { get; set; }
        public string? VoucherNo { get; set; }
        /// <summary>A change of a voucher that is in the books already.</summary>
        public bool IsChange { get; set; }
        public DateTime VoucherDate { get; set; }
        public decimal Amount { get; set; }
        public decimal? OldAmount { get; set; }
        public string? PartyName { get; set; }
        public string? PartyRefNo { get; set; }
        public string? Narration { get; set; }
        public string? RoleName { get; set; }
        /// <summary>1 waiting, 2 sent back, 3 approved, 4 withdrawn.</summary>
        public int State { get; set; }
        public string? Reason { get; set; }
        public string? MadeByName { get; set; }
        public DateTime MadeAt { get; set; }
        public string? DecidedByName { get; set; }
        public DateTime? DecidedAt { get; set; }
        public long Version { get; set; }
        public bool CanDecide { get; set; }
        public bool IsMine { get; set; }
    }

    public class ApprovalCountsDto
    {
        public int Waiting { get; set; }
        public int SentBack { get; set; }
        public int Approved { get; set; }
        public int Total { get; set; }
        /// <summary>What the caller can approve.</summary>
        public int ForMe { get; set; }
        public decimal ForMeAmount { get; set; }
        public DateTime? Oldest { get; set; }
        /// <summary>Approvals is switched on.</summary>
        public bool Enabled { get; set; }
    }

    public class ApprovalPageDto
    {
        /// <summary>The branch the caller is working in: a voucher opens in its own branch only.</summary>
        public int LocationId { get; set; }
        public ApprovalCountsDto Counts { get; set; } = new();
        public List<ApprovalRowDto> Rows { get; set; } = new();
        public bool HasMore { get; set; }
        public List<VoucherTrailChoiceDto> Branches { get; set; } = new();
        public List<VoucherTrailChoiceDto> People { get; set; } = new();
    }

    public class ApprovalBillDto
    {
        public string? RefNo { get; set; }
        public DateTime? BillDate { get; set; }
        public decimal? Pending { get; set; }
        public decimal Paid { get; set; }
    }

    /// <summary>One voucher that waits: what it says, and for a change what the books say now.</summary>
    public class ApprovalDetailDto
    {
        public ApprovalRowDto Row { get; set; } = new();
        public List<VoucherTrailChangeDto> Fields { get; set; } = new();
        /// <summary>A payment: the bills it settles, with what is pending today.</summary>
        public List<ApprovalBillDto> Bills { get; set; } = new();
        /// <summary>A payment or purchase: the party's balance today, debit plus, credit minus.</summary>
        public decimal? PartyBalance { get; set; }
        /// <summary>The voucher as its own page shows it (VoucherDto or PurchaseDto); null for a purchase order.</summary>
        public System.Text.Json.JsonElement? Voucher { get; set; }
    }

    public class ApprovalActionDto
    {
        public long Version { get; set; }
        public string? Reason { get; set; }
    }

    public class ApprovalWaitingDto
    {
        public int RequestId { get; set; }
        public decimal Amount { get; set; }
        public DateTime VoucherDate { get; set; }
        public string? PartyRefNo { get; set; }
        public int State { get; set; }
        public string? MadeByName { get; set; }
    }

    // ── rows of the database ──

    public class ApprovalRuleRow
    {
        public int LocationId { get; set; }
        public decimal MinAmount { get; set; }
        public int ApproverRoleId { get; set; }
        public string? RoleName { get; set; }
    }

    public class ApprovalOpenRow
    {
        public int? RequestId { get; set; }
        public int? Status { get; set; }
        public string? VoucherNo { get; set; }
        public string? MadeByName { get; set; }
        public decimal Amount { get; set; }
    }

    public class ApprovalDbRow : ApprovalRowDto
    {
        public int MadeBy { get; set; }
        public string? Body { get; set; }
        public string? ViewJson { get; set; }
        public string? Snapshot { get; set; }
        public string? OldSnapshot { get; set; }
        public int? BatchId { get; set; }
        public string? Ip { get; set; }
        public int? PartyLedgerId { get; set; }
        public long? NowVersion { get; set; }
    }
}
