namespace EncryptzBL.DTO_s
{
    // ── Platform console overview dashboard (MainDB 69_Platform_Overview.sql) ──────────────────

    public class PlatformOverviewQuery
    {
        public int? PartnerId { get; set; }
        public int? ModuleId { get; set; }
    }

    /// <summary>
    /// The overview of /platform. A block the caller has no permission for is null: Tenants
    /// (tenants.view), Money (invoices.view), Support (support.tickets).
    /// </summary>
    public class PlatformOverview
    {
        public DateTime Today { get; set; }
        public OverviewTenants? Tenants { get; set; }
        public OverviewMoney? Money { get; set; }
        public OverviewSupport? Support { get; set; }
    }

    public class OverviewTenants
    {
        public int ActiveTenants { get; set; }
        public int NewThisMonth { get; set; }
        public int TrialsRunning { get; set; }
        public int TrialsEnding { get; set; }
        public int InGrace { get; set; }
        public int Expiring30 { get; set; }
        public int UpgradeRequests { get; set; }
        public int ProvisionFailed { get; set; }
        public int Suspended { get; set; }
        public int AtRisk { get; set; }
        public int ActiveUsers7 { get; set; }
        public int ActiveUsersBefore7 { get; set; }
        public List<OverviewMonthCount> NewByMonth { get; set; } = new();
        public List<OverviewStateCount> ByState { get; set; } = new();
        public List<OverviewModuleCount> ByModule { get; set; } = new();
        public List<OverviewEndingRow> EndingSoon { get; set; } = new();
    }

    public class OverviewMoney
    {
        public decimal ReceivedThisMonth { get; set; }
        public decimal ReceivedLastMonth { get; set; }
        public List<OverviewMonthAmount> ByMonth { get; set; } = new();
    }

    public class OverviewSupport
    {
        public int New { get; set; }
        public int UrgentNew { get; set; }
        public int Unassigned { get; set; }
        public int Open { get; set; }
        public int Opened7 { get; set; }
        public int OpenedBefore7 { get; set; }
        public List<OverviewWeekTickets> ByWeek { get; set; } = new();
        public List<OverviewTicketRow> Latest { get; set; } = new();
    }

    /// <summary>The first result set of sp_PlatformOverview.</summary>
    public class OverviewFigures
    {
        public int NewThisMonth { get; set; }
        public decimal ReceivedLastMonth { get; set; }
        public int TrialsRunning { get; set; }
        public int Expiring30 { get; set; }
        public int TicketsNew { get; set; }
        public int TicketsUrgentNew { get; set; }
        public int TicketsUnassigned { get; set; }
        public int TicketsOpen { get; set; }
        public int TicketsOpened7 { get; set; }
        public int TicketsOpenedBefore7 { get; set; }
        public int ActiveUsers7 { get; set; }
        public int ActiveUsersBefore7 { get; set; }
        public DateTime Today { get; set; }
    }

    public class OverviewMonthAmount { public DateTime Month { get; set; } public decimal Amount { get; set; } }
    public class OverviewMonthCount { public DateTime Month { get; set; } public int Tenants { get; set; } }
    public class OverviewWeekTickets { public DateTime WeekStart { get; set; } public int Opened { get; set; } public int Resolved { get; set; } }
    public class OverviewStateCount { public string State { get; set; } = ""; public int Tenants { get; set; } }
    public class OverviewModuleCount { public string ModuleName { get; set; } = ""; public int Subscriptions { get; set; } }

    public class OverviewEndingRow
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string ModuleName { get; set; } = "";
        public string PlanName { get; set; } = "";
        public string State { get; set; } = "";
        public DateTime? EndsOn { get; set; }
        public DateTime? GraceEndsOn { get; set; }
    }

    public class OverviewTicketRow
    {
        public int TicketId { get; set; }
        public string TicketNo { get; set; } = "";
        public string Subject { get; set; } = "";
        public string Status { get; set; } = "";
        public string Priority { get; set; } = "";
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string? AssignedToName { get; set; }
        public DateTime CreatedAt { get; set; }
        public bool PlatformUnread { get; set; }
    }
}
