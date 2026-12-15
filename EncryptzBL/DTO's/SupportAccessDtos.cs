namespace EncryptzBL.DTO_s
{
    // Support access (SaaS plan, Phase 7, MainDB 55). Names follow the procedures.

    public class SupportAccessGrantRow
    {
        public int GrantId { get; set; }
        public string Mode { get; set; } = "";
        public int Hours { get; set; }
        public int? TicketId { get; set; }
        public string? TicketNo { get; set; }
        public string? Note { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime EndsAt { get; set; }
        public DateTime? EndedAt { get; set; }
        public string? EndReason { get; set; }
        public string? GrantedByName { get; set; }
        public string? EndedByName { get; set; }
        public int OpenCount { get; set; }
        public DateTime? LastOpenedAt { get; set; }
        public string? LastOpenedByName { get; set; }
        public bool IsActive { get; set; }
        /// <summary>Given (by the tenant) or Override (opened by support without consent, MainDB 86).</summary>
        public string Kind { get; set; } = "Given";
        /// <summary>Why support opened it without consent.</summary>
        public string? Reason { get; set; }
        public string? OverrideByName { get; set; }
    }

    public class SupportAccessLogRow
    {
        public long LogId { get; set; }
        public int GrantId { get; set; }
        public DateTime At { get; set; }
        public string Method { get; set; } = "";
        public string Path { get; set; } = "";
        public int StatusCode { get; set; }
        public string? PlatformUserName { get; set; }
    }

    /// <summary>The access of a company: the current one (or none), and for its administrators and the platform the history and the log.</summary>
    public class SupportAccessView
    {
        public SupportAccessGrantRow? Current { get; set; }
        public bool CanManage { get; set; }
        public List<SupportAccessGrantRow> Grants { get; set; } = new();
        public List<SupportAccessLogRow> Log { get; set; } = new();
        /// <summary>Platform console: the setting SupportAccessOverride is on (MainDB 86).</summary>
        public bool OverrideOn { get; set; }
    }

    public class SupportAccessGrantRequest
    {
        public string Mode { get; set; } = "ReadOnly";
        public int Hours { get; set; } = 2;
        public int? TicketId { get; set; }
        public string? Note { get; set; }
    }

/// <summary>Platform console: open a tenant without its consent (MainDB 86).</summary>
    public class SupportAccessOverrideRequest
    {
        public string Mode { get; set; } = "ReadOnly";
        public int Hours { get; set; } = 1;
        public int? TicketId { get; set; }
        public string? Reason { get; set; }
    }

    /// <summary>An administrator of the tenant, told by e-mail that support opened the tenant.</summary>
    public class SupportAccessAdmin
    {
        public int UserId { get; set; }
        public string FullName { get; set; } = "";
        public string Email { get; set; } = "";
        public string? CompanyName { get; set; }
        public string? PlatformUserName { get; set; }
        public string Mode { get; set; } = "";
        public DateTime EndsAt { get; set; }
        public string? Reason { get; set; }
    }

        /// <summary>A redeemed one-time code: the access it opens.</summary>
    public class SupportAccessRedeemed
    {
        public int GrantId { get; set; }
        public int CompanyId { get; set; }
        public int GrantedBy { get; set; }
        public string Mode { get; set; } = "";
        public DateTime EndsAt { get; set; }
        public int PlatformUserId { get; set; }
        public string PlatformUserName { get; set; } = "";
    }

    public class SupportAccessCheck
    {
        public int GrantId { get; set; }
        public int CompanyId { get; set; }
        public string Mode { get; set; } = "";
        public DateTime EndsAt { get; set; }
        public bool IsActive { get; set; }
    }

    public class SupportSessionCodeRequest
    {
        public string Code { get; set; } = "";
    }
}
