namespace EncryptzBL.DTO_s
{
    // Tenant health and usage (SaaS plan, Phase 7, MainDB 52). Names follow the procedures.

    public class TenantHealthQuery
    {
        /// <summary>All, AtRisk.</summary>
        public string? Filter { get; set; }
        public string? Search { get; set; }
        public int? PartnerId { get; set; }
    }

    public class TenantHealthRow
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string? CompanyCode { get; set; }
        public string? City { get; set; }
        public string? Status { get; set; }
        public string? BillingState { get; set; }
        public DateTime? CreatedAt { get; set; }
        public DateTime? LastActivityAt { get; set; }
        public string? PartnerName { get; set; }
        public int ActiveUsers7 { get; set; }
        public int Sessions7 { get; set; }
        public int SessionsBefore7 { get; set; }
        public int NewRecords30 { get; set; }
        public decimal? DbSizeMb { get; set; }
        public DateTime? TrialEndsOn { get; set; }
        /// <summary>NoActivity, Falling or null.</summary>
        public string? Risk { get; set; }
    }

    public class TenantUsageDay
    {
        public DateTime UsageDate { get; set; }
        public int ActiveUsers { get; set; }
        public int Sessions { get; set; }
        public int Requests { get; set; }
        public int? NewComplaints { get; set; }
        public int? NewSalesOrders { get; set; }
        public int? NewLeads { get; set; }
        public decimal? DbSizeMb { get; set; }
        /// <summary>False for today and for a night not collected yet: the activity is live, the counts are not known.</summary>
        public bool Collected { get; set; }
    }

    public class TenantUsageUser
    {
        public int UserId { get; set; }
        public string? FullName { get; set; }
        public int Sessions { get; set; }
        public int Requests { get; set; }
        public DateTime LastAt { get; set; }
    }

    public class TenantUsageDetail
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string? CompanyCode { get; set; }
        public DateTime? LastActivityAt { get; set; }
        public List<TenantUsageDay> Days { get; set; } = new();
        public List<TenantUsageUser> Users { get; set; } = new();
    }
}
