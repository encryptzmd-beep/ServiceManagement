namespace EncryptzBL.DTO_s
{
    // ── Reports page of the platform console (MainDB 83_Platform_Reports.sql) ───────────────────
    // The API gives the rows of the period; the page groups them and downloads them.

    public class ReportQuery
    {
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public int? PartnerId { get; set; }
        public int? ModuleId { get; set; }
    }

    /// <summary>The tabs the caller may open and the choices of the filters.</summary>
    public class ReportChoices
    {
        public bool Tickets { get; set; }
        public bool Onboarding { get; set; }
        public bool Sms { get; set; }
        public List<ReportChoice> Partners { get; set; } = new();
        public List<ReportChoice> Applications { get; set; } = new();
        /// <summary>The seller details (Payments › Seller details), printed at the top of a report.</summary>
        public ReportCompany Company { get; set; } = new();
    }

    public class ReportCompany
    {
        public string Name { get; set; } = "";
        public string Address { get; set; } = "";
        public string Gstin { get; set; } = "";
        public string? Email { get; set; }
        public string? Phone { get; set; }
    }

    public class ReportChoice
    {
        public int Id { get; set; }
        public string Name { get; set; } = "";
    }

    public class ReportTicketRow
    {
        public int TicketId { get; set; }
        public string TicketNo { get; set; } = "";
        public string Subject { get; set; } = "";
        public string Status { get; set; } = "";
        public string Priority { get; set; } = "";
        public DateTime CreatedAt { get; set; }
        public DateTime? ResolvedAt { get; set; }
        public DateTime? ClosedAt { get; set; }
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string? CompanyCode { get; set; }
        public int? PartnerId { get; set; }
        public string? PartnerName { get; set; }
        public int? ModuleId { get; set; }
        public string? ModuleName { get; set; }
        public int? AssignedTo { get; set; }
        public string? AgentName { get; set; }
    }

    public class ReportOnboardingRow
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string? CompanyCode { get; set; }
        public string? City { get; set; }
        public DateTime CreatedAt { get; set; }
        public int? PartnerId { get; set; }
        public string? PartnerName { get; set; }
        /// <summary>Today's state: Deleted, Suspended, Grace, Paid, Trial or Free.</summary>
        public string State { get; set; } = "";
        public string Applications { get; set; } = "";
        public int Users { get; set; }
    }

    public class ReportSmsPage
    {
        /// <summary>The first SMS ever logged; null when none is.</summary>
        public DateTime? LoggedSince { get; set; }
        public List<ReportSmsRow> Rows { get; set; } = new();
    }

    public class ReportSmsRow
    {
        public long SmsLogId { get; set; }
        public DateTime SentAt { get; set; }
        public string SmsType { get; set; } = "";
        public int? CompanyId { get; set; }
        public string? CompanyName { get; set; }
        public string? CompanyCode { get; set; }
        public string MobileMasked { get; set; } = "";
        public bool Sent { get; set; }
        public string? Error { get; set; }
    }
}
