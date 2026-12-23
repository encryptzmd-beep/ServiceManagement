namespace EncryptzBL.DTO_s
{
    /// <summary>The figures on top of the platform list (dbo.sp_Hsn_Stats).</summary>
    public class HsnStatsDto
    {
        public int Codes { get; set; }
        public int Goods { get; set; }
        public int Services { get; set; }
        public int Verified { get; set; }
        public int NotVerified { get; set; }
        public int NoRate { get; set; }
        public int Coming { get; set; }
    }

    public class HsnListQuery
    {
        public string? Search { get; set; }
        public string? Kind { get; set; }
        /// <summary>notverified | verified | norate | coming (own list: own too).</summary>
        public string? Status { get; set; }
        public DateTime? AsOn { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 50;
    }

    /// <summary>A list row; the rates are those valid on the date asked.</summary>
    public class HsnListRowDto
    {
        public int HsnSacId { get; set; }
        public string Code { get; set; } = "";
        public string Kind { get; set; } = "G";
        public string Description { get; set; } = "";
        public string? Uqc { get; set; }
        public bool IsActive { get; set; }
        /// <summary>Own list: the tenant added this code (not from the standard list).</summary>
        public bool IsOwn { get; set; }
        public decimal? MinRate { get; set; }
        public decimal? MaxRate { get; set; }
        public int RateCount { get; set; }
        public bool HasCess { get; set; }
        /// <summary>Null when the code has no rate on the date.</summary>
        public bool? AllVerified { get; set; }
        public DateTime? SinceDate { get; set; }
        public DateTime? ComingFrom { get; set; }
        public int Total { get; set; }
        public string RateText { get; set; } = "";
        /// <summary>Own list: the rates differ from the standard list's on the date.</summary>
        public bool DiffersFromStandard { get; set; }
    }

    public class HsnListDto
    {
        public List<HsnListRowDto> Rows { get; set; } = new();
        public int Total { get; set; }
    }

    public class HsnHeadDto
    {
        public int HsnSacId { get; set; }
        public string Code { get; set; } = "";
        public string Kind { get; set; } = "G";
        public string Description { get; set; } = "";
        public string? Uqc { get; set; }
        public bool IsActive { get; set; }
        public bool IsOwn { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? ModifiedAt { get; set; }
        public long Version { get; set; }
    }

    public class HsnRateDto
    {
        public int HsnSacRateId { get; set; }
        public int HsnSacId { get; set; }
        public DateTime FromDate { get; set; }
        public DateTime? ToDate { get; set; }
        /// <summary>0 always, 1 sale value up to CondValue, 2 above CondValue, 3 description contains CondText.</summary>
        public byte CondType { get; set; }
        public decimal? CondValue { get; set; }
        public string? CondText { get; set; }
        public decimal GstRate { get; set; }
        /// <summary>0 none, 1 %, 2 per unit, 3 % + per unit.</summary>
        public byte CessType { get; set; }
        public decimal? CessPercent { get; set; }
        public decimal? CessPerUnit { get; set; }
        public string? Source { get; set; }
        public string? Note { get; set; }
        public bool IsVerified { get; set; }
        public DateTime? VerifiedAt { get; set; }
        public string? VerifiedByName { get; set; }
        public int? StdRateId { get; set; }
        public DateTime CreatedAt { get; set; }
        public string? CreatedByName { get; set; }
    }

    public class HsnChangeDto
    {
        public long HsnSacChangeId { get; set; }
        public int? HsnSacRateId { get; set; }
        public string Action { get; set; } = "";
        public string? Detail { get; set; }
        public DateTime ChangedAt { get; set; }
        public string? ChangedByName { get; set; }
    }

    public class HsnDetailDto
    {
        public HsnHeadDto Head { get; set; } = new();
        public List<HsnRateDto> Rates { get; set; } = new();
        public List<HsnChangeDto> Changes { get; set; } = new();
        /// <summary>Own list: the same code in the standard list, to compare (null when it is not there).</summary>
        public List<HsnRateDto>? StandardRates { get; set; }
    }

    public class HsnSaveDto
    {
        public int HsnSacId { get; set; }
        public string? Code { get; set; }
        public string? Kind { get; set; }
        public string? Description { get; set; }
        public string? Uqc { get; set; }
        public bool IsActive { get; set; } = true;
        public long? Version { get; set; }
    }

    /// <summary>A rate row with its code (dbo / fin.sp_Hsn_RatesOn), for the GST engine.</summary>
    public class HsnRateOnDto : HsnRateDto
    {
        public string Code { get; set; } = "";
    }

    public class HsnRateAddDto
    {
        public int HsnSacId { get; set; }
        public DateTime FromDate { get; set; }
        public byte CondType { get; set; }
        public decimal? CondValue { get; set; }
        public string? CondText { get; set; }
        public decimal GstRate { get; set; }
        public byte CessType { get; set; }
        public decimal? CessPercent { get; set; }
        public decimal? CessPerUnit { get; set; }
        public string? Source { get; set; }
        public string? Note { get; set; }
        public bool IsVerified { get; set; }
    }

    public class HsnVerifyDto
    {
        public int HsnSacId { get; set; }
        public DateTime? AsOn { get; set; }
    }

    /// <summary>One row of an imported sheet (the browser reads the Excel file).</summary>
    public class HsnImportRowDto
    {
        public int RowNumber { get; set; }
        public string? Code { get; set; }
        public string? Kind { get; set; }
        public string? Description { get; set; }
        public string? Uqc { get; set; }
        public DateTime? FromDate { get; set; }
        public decimal? GstRate { get; set; }
        public decimal? CessPercent { get; set; }
        public decimal? CessPerUnit { get; set; }
        public string? Source { get; set; }
        public bool Verified { get; set; }
        /// <summary>Filled by the check: New code / Changed / Rate from … / the refusal.</summary>
        public string? Result { get; set; }
        public bool Ready { get; set; }
    }

    public class HsnImportDto
    {
        public List<HsnImportRowDto> Rows { get; set; } = new();
        /// <summary>False: only check. True: apply the ready rows.</summary>
        public bool Apply { get; set; }
    }

    public class HsnImportResultDto
    {
        public List<HsnImportRowDto> Rows { get; set; } = new();
        public int Ready { get; set; }
        public int Refused { get; set; }
        public int Applied { get; set; }
    }

    // ── Finance ─────────────────────────────────────────────────────────────

    /// <summary>Which list the tenant uses (fin.sp_Hsn_Mode).</summary>
    public class HsnModeDto
    {
        /// <summary>Standard | Own.</summary>
        public string Mode { get; set; } = "Standard";
        public long? CopyChangeId { get; set; }
        public int OwnCount { get; set; }
        public int OwnCodes { get; set; }
        /// <summary>Own list: standard changes not yet taken or ignored.</summary>
        public int PendingChanges { get; set; }
    }

    public class HsnModeSaveDto
    {
        public string Mode { get; set; } = "Standard";
    }

    /// <summary>A change in the standard list after the tenant's copy (dbo.sp_Hsn_Changes).</summary>
    public class HsnStdChangeDto
    {
        public long HsnSacChangeId { get; set; }
        /// <summary>Created (a new code) or RateAdded.</summary>
        public string Action { get; set; } = "";
        public DateTime ChangedAt { get; set; }
        public string Code { get; set; } = "";
        public string Kind { get; set; } = "G";
        public string Description { get; set; } = "";
        public string? Uqc { get; set; }
        public int? HsnSacRateId { get; set; }
        public DateTime? FromDate { get; set; }
        public DateTime? ToDate { get; set; }
        public byte? CondType { get; set; }
        public decimal? CondValue { get; set; }
        public string? CondText { get; set; }
        public decimal? GstRate { get; set; }
        public byte? CessType { get; set; }
        public decimal? CessPercent { get; set; }
        public decimal? CessPerUnit { get; set; }
        public string? Source { get; set; }
        public bool? IsVerified { get; set; }
        public int Total { get; set; }
        /// <summary>The rate the own list has for this code on the change's date ("5%", "—" when not in the list).</summary>
        public string? YourRate { get; set; }
        public bool InYourList { get; set; }
    }

    public class HsnDecideDto
    {
        public List<long> ChangeIds { get; set; } = new();
        /// <summary>take | ignore</summary>
        public string Decision { get; set; } = "";
    }
}
