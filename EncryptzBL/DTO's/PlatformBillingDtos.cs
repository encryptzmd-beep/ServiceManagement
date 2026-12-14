namespace EncryptzBL.DTO_s
{
    // ── Platform operations and billing (MainDB 48_Platform_Billing.sql) ──────────────────────

    /// <summary>The tiles of the platform dashboard (sp_PlatformDashboard).</summary>
    public class PlatformDashboardTiles
    {
        public int ActiveTenants { get; set; }
        public int TrialsEnding { get; set; }
        public int InGrace { get; set; }
        public int DroppedToFree { get; set; }
        public int DueThisMonth { get; set; }
        public int Unassigned { get; set; }
        public int Suspended { get; set; }
        public int ProvisionFailed { get; set; }
        public int UpgradeRequests { get; set; }
        public decimal ReceivedThisMonth { get; set; }
        public DateTime Today { get; set; }
    }

    public class PlatformDashboardQuery
    {
        public string? Tile { get; set; }
        public int? PartnerId { get; set; }
        public int? ModuleId { get; set; }
        public int? PlanId { get; set; }
    }

    /// <summary>One row behind a tile: a subscription, a tenant or an upgrade request.</summary>
    public class PlatformDashboardRow
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        public string PartnerName { get; set; } = "";
        public string? ModuleName { get; set; }
        public string? PlanName { get; set; }
        public string State { get; set; } = "";
        public DateTime? EndsOn { get; set; }
        public string? Detail { get; set; }
    }

    public class ExtendSubscriptionRequest
    {
        public int SubscriptionId { get; set; }
        public DateTime? NewEndsOn { get; set; }
        public string Reason { get; set; } = "";
        public string RowVer { get; set; } = "";
    }

    public class SetTenantStatusRequest
    {
        public bool Suspend { get; set; }
        public string Reason { get; set; } = "";
    }

    /// <summary>A tenant's status history, buyer details and upgrade requests (sp_PlatformTenant_Operations).</summary>
    public class TenantOperations
    {
        public TenantBillingInfo Billing { get; set; } = new();
        public List<TenantStatusEvent> StatusHistory { get; set; } = new();
        public List<UpgradeRequestRow> UpgradeRequests { get; set; } = new();
    }

    public class TenantBillingInfo
    {
        public int CompanyId { get; set; }
        public string Status { get; set; } = "";
        public bool IsActive { get; set; }
        public string? SuspendReason { get; set; }
        public DateTime? SuspendedAt { get; set; }
        public string BillingName { get; set; } = "";
        public string? BillingGstin { get; set; }
        public string? BillingStateCode { get; set; }
        public string? BillingAddress { get; set; }
    }

    public class TenantStatusEvent
    {
        public DateTime CreatedAt { get; set; }
        public string OldStatus { get; set; } = "";
        public string NewStatus { get; set; } = "";
        public string Reason { get; set; } = "";
        public string? ByName { get; set; }
    }

    public class UpgradeRequestRow
    {
        public int UpgradeRequestId { get; set; }
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        public string PartnerName { get; set; } = "";
        /// <summary>Plan or Users.</summary>
        public string Kind { get; set; } = "";
        public int? ModuleId { get; set; }
        public string? ModuleName { get; set; }
        public int? WantedPlanId { get; set; }
        public string? WantedPlanName { get; set; }
        public int? WantedUsers { get; set; }
        public string? Note { get; set; }
        public DateTime RequestedAt { get; set; }
        public string? RequestedByName { get; set; }
        public string? RequestedByEmail { get; set; }
        /// <summary>Open, Done or Declined.</summary>
        public string Status { get; set; } = "";
        public DateTime? ClosedAt { get; set; }
        public string? CloseNote { get; set; }
        /// <summary>The billing cycle and the price (before GST) the customer chose at sign-up (MainDB 84).</summary>
        public string? BillingCycle { get; set; }
        public decimal? Price { get; set; }
        public decimal? GstPercent { get; set; }
        /// <summary>Tenant (asked in the app), SignUp (chosen while creating the business) or Platform (chosen in Create tenant).</summary>
        public string Source { get; set; } = "Tenant";
        /// <summary>The payment link that covers the request (MainDB 85): Waiting, Paid or Expired.</summary>
        public int? LinkId { get; set; }
        public string? LinkState { get; set; }
        public DateTime? LinkSentAt { get; set; }
        public DateTime? LinkOpenedAt { get; set; }
        public DateTime? LinkExpiresAt { get; set; }
        public string? RequestedByMobile { get; set; }
        /// <summary>End of the running trial of the application, while the request is open.</summary>
        public DateTime? TrialEndsOn { get; set; }
    }

    public class CloseUpgradeRequest
    {
        /// <summary>Done or Declined.</summary>
        public string Status { get; set; } = "";
        public string Note { get; set; } = "";
    }

    /// <summary>The seller printed on every invoice.</summary>
    public class BillingProfile
    {
        public string SellerName { get; set; } = "";
        public string SellerGstin { get; set; } = "";
        public string SellerStateCode { get; set; } = "";
        public string SellerAddress { get; set; } = "";
        public string? SellerEmail { get; set; }
        public string? SellerPhone { get; set; }
        public string SacCode { get; set; } = "";
        public string InvoicePrefix { get; set; } = "";
        public DateTime? UpdatedAt { get; set; }
        public string RowVer { get; set; } = "";
    }

    public class SaveBillingProfileRequest : BillingProfile { }

    public class RecordPaymentLine
    {
        /// <summary>Plan: a period of a plan; Users: extra users (the total from now on).</summary>
        public string Kind { get; set; } = "";
        public int? ModuleId { get; set; }
        public int? PlanId { get; set; }
        public int? Users { get; set; }
        public string BillingCycle { get; set; } = "";
        public int Periods { get; set; } = 1;
        public DateTime? FromDate { get; set; }
        public DateTime? ToDate { get; set; }
        public string Description { get; set; } = "";
        /// <summary>The amount before GST.</summary>
        public decimal Taxable { get; set; }
        public decimal GstPercent { get; set; }
    }

    public class RecordPlatformPaymentRequest
    {
        /// <summary>The same key twice records one payment.</summary>
        public Guid RequestKey { get; set; }
        public int CompanyId { get; set; }
        public string Mode { get; set; } = "";
        public string? Reference { get; set; }
        public DateTime? PaidOn { get; set; }
        public string? Notes { get; set; }
        public string BuyerName { get; set; } = "";
        public string? BuyerGstin { get; set; }
        public string BuyerStateCode { get; set; } = "";
        public string? BuyerAddress { get; set; }
        public int? UpgradeRequestId { get; set; }
        public List<RecordPaymentLine> Lines { get; set; } = new();
    }

    public class RecordPaymentResult
    {
        public int PaymentId { get; set; }
        public int InvoiceId { get; set; }
        public string InvoiceNo { get; set; } = "";
        public bool Repeated { get; set; }
    }

    public class InvoiceQuery
    {
        public int? CompanyId { get; set; }
        public int? PartnerId { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Search { get; set; }
        public int? AfterId { get; set; }
        public int Take { get; set; } = 50;
    }

    public class InvoiceListRow
    {
        public int InvoiceId { get; set; }
        public string InvoiceNo { get; set; } = "";
        public DateTime InvoiceDate { get; set; }
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        public string PartnerName { get; set; } = "";
        public string BuyerName { get; set; } = "";
        public decimal Taxable { get; set; }
        public decimal Gst { get; set; }
        public decimal Total { get; set; }
        public int PaymentId { get; set; }
        public string Mode { get; set; } = "";
        public string? Reference { get; set; }
        public DateTime PaidOn { get; set; }
        public string? RecordedByName { get; set; }
    }

    /// <summary>A GST invoice as printed.</summary>
    public class PlatformInvoice
    {
        public int InvoiceId { get; set; }
        public string InvoiceNo { get; set; } = "";
        public DateTime InvoiceDate { get; set; }
        public int CompanyId { get; set; }
        public string CompanyCode { get; set; } = "";
        public string SellerName { get; set; } = "";
        public string SellerGstin { get; set; } = "";
        public string SellerStateCode { get; set; } = "";
        public string SellerAddress { get; set; } = "";
        public string? SellerEmail { get; set; }
        public string? SellerPhone { get; set; }
        public string BuyerName { get; set; } = "";
        public string? BuyerGstin { get; set; }
        public string BuyerStateCode { get; set; } = "";
        public string? BuyerAddress { get; set; }
        public bool IsInterState { get; set; }
        public decimal Taxable { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Igst { get; set; }
        public decimal Total { get; set; }
        public string Mode { get; set; } = "";
        public string? Reference { get; set; }
        public DateTime PaidOn { get; set; }
        public List<PlatformInvoiceLine> Lines { get; set; } = new();
    }

    public class PlatformInvoiceLine
    {
        public int LineNum { get; set; }
        public string Description { get; set; } = "";
        public string SacCode { get; set; } = "";
        public int Quantity { get; set; }
        public decimal Taxable { get; set; }
        public decimal GstPercent { get; set; }
        public decimal Cgst { get; set; }
        public decimal Sgst { get; set; }
        public decimal Igst { get; set; }
        public decimal Total { get; set; }
    }

    // ── tenant side ─────────────────────────────────────────────────────────────────────────

    public class CompanyBillingPage
    {
        public List<CompanyInvoiceRow> Invoices { get; set; } = new();
        public List<UpgradeRequestRow> UpgradeRequests { get; set; } = new();
        public List<CompanyPlanOption> PlanOptions { get; set; } = new();
    }

    public class CompanyInvoiceRow
    {
        public int InvoiceId { get; set; }
        public string InvoiceNo { get; set; } = "";
        public DateTime InvoiceDate { get; set; }
        public decimal Total { get; set; }
        public DateTime PaidOn { get; set; }
        public string Mode { get; set; } = "";
        public string? Reference { get; set; }
        /// <summary>"CRM Basic, monthly" (MainDB 85).</summary>
        public string? PaidFor { get; set; }
    }

    public class CompanyPlanOption
    {
        public string ModuleKey { get; set; } = "";
        public string ModuleName { get; set; } = "";
        public int PlanId { get; set; }
        public string PlanName { get; set; } = "";
        public int IncludedUsers { get; set; }
    }

    public class UpgradeRequestCreate
    {
        /// <summary>Plan or Users.</summary>
        public string Kind { get; set; } = "";
        public string? ModuleKey { get; set; }
        public int? WantedPlanId { get; set; }
        public int? WantedUsers { get; set; }
        public string? Note { get; set; }
    }
}
