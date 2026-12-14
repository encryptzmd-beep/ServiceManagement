namespace EncryptzBL.DTO_s
{
    // ── Subscriptions, licenses and tenant creation (MainDB 47_Subscriptions.sql) ──────────────

    /// <summary>One line of the platform's tenant list (sp_PlatformTenants_List).</summary>
    public class PlatformTenantRow
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        public string City { get; set; } = "";
        public bool IsActive { get; set; }
        public string ProvisionStatus { get; set; } = "";
        public string Status { get; set; } = "";
        /// <summary>Unassigned (nothing is limited) or Managed (its plans are enforced).</summary>
        public string BillingState { get; set; } = "";
        public DateTime CreatedAt { get; set; }
        public int PartnerId { get; set; }
        public string PartnerName { get; set; } = "";
        public int UsedUsers { get; set; }
        /// <summary>Null: no limit (Unassigned).</summary>
        public int? LicensedUsers { get; set; }
        /// <summary>"Operations: Professional (Trial) · Sales: Free (Free)".</summary>
        public string Plans { get; set; } = "";
        public DateTime? NextEndsOn { get; set; }
    }

    /// <summary>How many tenants each billing tab of Subscriptions holds (sp_PlatformTenants_Counts, MainDB 79).</summary>
    public class PlatformTenantCounts
    {
        public int AllTenants { get; set; }
        public int Managed { get; set; }
        public int Unassigned { get; set; }
    }

    public class PlatformTenantQuery
    {
        public string? Search { get; set; }
        public string? BillingState { get; set; }
        public int? PartnerId { get; set; }
        /// <summary>The smallest CompanyId of the page before (keyset paging, newest first).</summary>
        public int? AfterId { get; set; }
        public int Take { get; set; } = 50;
    }

    /// <summary>Everything the tenant detail shows (sp_PlatformTenant_Get).</summary>
    public class PlatformTenantDetail
    {
        public PlatformTenantSummary Company { get; set; } = new();
        public List<TenantSubscriptionRow> Subscriptions { get; set; } = new();
        public List<TenantPartnerChange> PartnerHistory { get; set; } = new();
        public List<TenantTimelineRow> Timeline { get; set; } = new();
        public List<TenantFlagRow> Flags { get; set; } = new();
        public List<TenantOwnerInviteRow> Invites { get; set; } = new();
    }

    /// <summary>The full details of the tenant page (sp_PlatformTenant_Profile, MainDB 71).</summary>
    public class PlatformTenantProfile
    {
        public TenantProfileCompany Company { get; set; } = new();
        public List<TenantProfileMember> Members { get; set; } = new();
        /// <summary>The server, login and options were sent (the caller has tenants.database).</summary>
        public bool DatabaseDetail { get; set; }

        /// <summary>Where the database is and how to log in to it: tenants.database only. The password is never read.</summary>
        public void HideDatabaseDetail(bool canSee)
        {
            DatabaseDetail = canSee;
            if (canSee) return;
            Company.ServerName = "";
            Company.DbUser = "";
            Company.ExtraOptions = "";
            Company.DbServerName = "";
        }
    }

    public class TenantProfileCompany
    {
        public int CompanyId { get; set; }
        public string Address { get; set; } = "";
        public string City { get; set; } = "";
        public string PhoneNumber { get; set; } = "";
        public string FirstBranchName { get; set; } = "";
        public string BillingName { get; set; } = "";
        public string BillingGstin { get; set; } = "";
        public string BillingStateCode { get; set; } = "";
        public string BillingAddress { get; set; } = "";
        public DateTime CreatedAt { get; set; }
        public string CreatedByName { get; set; } = "";
        public string CreatedByEmail { get; set; } = "";
        public DateTime? LastActivityAt { get; set; }
        public string ServerName { get; set; } = "";
        public string DatabaseName { get; set; } = "";
        public string DbUser { get; set; } = "";
        public bool HasPassword { get; set; }
        public string ExtraOptions { get; set; } = "";
        public bool IsTestDatabase { get; set; }
        public string ProvisionStatus { get; set; } = "None";
        public DateTime? ProvisionStartedAt { get; set; }
        public bool MaintenanceReadOnly { get; set; }
        public int DbServerId { get; set; }
        public string DbServerName { get; set; } = "";
        public bool DbServerIsDefault { get; set; }
        public bool DbServerIsActive { get; set; }
        public int TenantsOnServer { get; set; }
    }

    public class TenantProfileMember
    {
        public int UserId { get; set; }
        public string FullName { get; set; } = "";
        public string Email { get; set; } = "";
        public string MobileNumber { get; set; } = "";
        public string IndividualId { get; set; } = "";
        public string RoleInCompany { get; set; } = "";
        public bool IsCreator { get; set; }
        public bool IsActive { get; set; }
        public DateTime? AssignedAt { get; set; }
        public DateTime? LastActiveAt { get; set; }
        /// <summary>The applications the member can open, comma separated.</summary>
        public string Applications { get; set; } = "";
    }

    public class PlatformTenantSummary
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        public string TenantKey { get; set; } = "";
        public string City { get; set; } = "";
        public string PhoneNumber { get; set; } = "";
        public bool IsActive { get; set; }
        public string ProvisionStatus { get; set; } = "";
        public string ProvisionError { get; set; } = "";
        public string Status { get; set; } = "";
        public string BillingState { get; set; } = "";
        public int EntitlementVersion { get; set; }
        public DateTime CreatedAt { get; set; }
        public int PartnerId { get; set; }
        public string PartnerName { get; set; } = "";
        public string PartnerCode { get; set; } = "";
        public int UsedUsers { get; set; }
        public int? LicensedUsers { get; set; }
        public int PurchasedUsers { get; set; }
        public int PurchasedBranches { get; set; }
        public DateTime? LicensesValidUntil { get; set; }
        public string LicenseRowVer { get; set; } = "";
        /// <summary>PlatformSettings.SubscriptionEnforcement is on.</summary>
        public bool Enforced { get; set; }
        /// <summary>The first branch (MainDB 75); null until the branches were read once.</summary>
        public int? HeadOfficeLocationId { get; set; }
        /// <summary>Active branches when last read (MainDB 75).</summary>
        public int? ActiveBranches { get; set; }
        /// <summary>User licenses given free: one for each active branch after the first (MainDB 75).</summary>
        public int FreeBranchUsers { get; set; }
    }

    public class TenantSubscriptionRow
    {
        public int SubscriptionId { get; set; }
        public int ModuleId { get; set; }
        public string ModuleName { get; set; } = "";
        public int PlanId { get; set; }
        public string PlanName { get; set; } = "";
        public string PlanCode { get; set; } = "";
        public bool IsFree { get; set; }
        public int IncludedUsers { get; set; }
        /// <summary>Trial, Active, Grace, Free or Cancelled.</summary>
        public string State { get; set; } = "";
        public string BillingCycle { get; set; } = "";
        public DateTime StartDate { get; set; }
        public DateTime? TrialEndsOn { get; set; }
        public DateTime? PeriodEndsOn { get; set; }
        public DateTime? GraceEndsOn { get; set; }
        public string RowVer { get; set; } = "";
        /// <summary>The branch of the plan; null = the Head Office (MainDB 75).</summary>
        public int? LocationId { get; set; }
    }

    public class TenantPartnerChange
    {
        public DateTime ChangedAt { get; set; }
        public int? OldPartnerId { get; set; }
        public string OldPartnerName { get; set; } = "";
        public int NewPartnerId { get; set; }
        public string NewPartnerName { get; set; } = "";
        public string Reason { get; set; } = "";
        public string ChangedByName { get; set; } = "";
    }

    public class TenantTimelineRow
    {
        public DateTime At { get; set; }
        /// <summary>Subscription or License.</summary>
        public string Kind { get; set; } = "";
        public string ModuleName { get; set; } = "";
        public string EventType { get; set; } = "";
        public string OldPlanName { get; set; } = "";
        public string NewPlanName { get; set; } = "";
        public string OldState { get; set; } = "";
        public string NewState { get; set; } = "";
        public DateTime? OldEndsOn { get; set; }
        public DateTime? NewEndsOn { get; set; }
        public int? OldUsers { get; set; }
        public int? NewUsers { get; set; }
        public string Reason { get; set; } = "";
        public string ByName { get; set; } = "";
    }

    public class TenantFlagRow
    {
        public string FlagKey { get; set; } = "";
        public string Name { get; set; } = "";
        public bool IsOn { get; set; }
        public bool DefaultOn { get; set; }
        public DateTime SetAt { get; set; }
    }

    public class TenantOwnerInviteRow
    {
        public int InviteId { get; set; }
        public string Email { get; set; } = "";
        public string FullName { get; set; } = "";
        public DateTime CreatedAt { get; set; }
        public DateTime ExpiresAt { get; set; }
        public DateTime? UsedAt { get; set; }
        /// <summary>Waiting, Accepted, Expired or Replaced.</summary>
        public string InviteState { get; set; } = "";
    }

    /// <summary>The plan of one application of a tenant.</summary>
    public class SetSubscriptionRequest
    {
        public int CompanyId { get; set; }
        public int ModuleId { get; set; }
        public int PlanId { get; set; }
        /// <summary>Trial, Paid or Free.</summary>
        public string Mode { get; set; } = "";
        public string? BillingCycle { get; set; }
        public DateTime? StartDate { get; set; }
        /// <summary>End of the trial or of the paid period; none for Free.</summary>
        public DateTime? EndsOn { get; set; }
        public string? Reason { get; set; }
        /// <summary>Of the open subscription being changed; empty for a new one.</summary>
        public string? RowVer { get; set; }
        /// <summary>The branch the plan is for; null or the head office = the Head Office plan (MainDB 75).</summary>
        public int? LocationId { get; set; }
    }

    /// <summary>Put a tenant without plans on plans in one save (MainDB 74): a plan for each application
    /// it uses, or Switch off. All plans or nothing.</summary>
    public class PutOnPlansRequest
    {
        public int CompanyId { get; set; }
        /// <summary>One per application: module, plan, mode, cycle and end date (CompanyId, Reason and RowVer are not read).</summary>
        public List<SetSubscriptionRequest> Plans { get; set; } = new();
        /// <summary>Applications it uses that get no plan.</summary>
        public List<int> SwitchOff { get; set; } = new();
        public string Reason { get; set; } = "";
    }

    public class CancelSubscriptionRequest
    {
        public int SubscriptionId { get; set; }
        public string Reason { get; set; } = "";
        public string RowVer { get; set; } = "";
    }

    public class SetLicensesRequest
    {
        public int CompanyId { get; set; }
        public int PurchasedUsers { get; set; }
        /// <summary>Extra branches bought; null leaves the number unchanged.</summary>
        public int? PurchasedBranches { get; set; }
        public DateTime? ValidUntil { get; set; }
        public string? Reason { get; set; }
        public string? RowVer { get; set; }
    }

    public class SetBillingStateRequest
    {
        public int CompanyId { get; set; }
        /// <summary>Managed or Unassigned.</summary>
        public string BillingState { get; set; } = "";
        public string Reason { get; set; } = "";
    }

    public class SetTenantPartnerRequest
    {
        public int CompanyId { get; set; }
        public int PartnerId { get; set; }
        public string Reason { get; set; } = "";
    }

    /// <summary>The Create Tenant wizard.</summary>
    public class CreateTenantRequest
    {
        /// <summary>Made by the screen when the wizard opens: the same key twice creates one tenant.</summary>
        public Guid RequestKey { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        public string? Address { get; set; }
        public string? City { get; set; }
        public string? PhoneNumber { get; set; }
        public string? FirstBranchName { get; set; }
        public int PartnerId { get; set; }
        public string OwnerEmail { get; set; } = "";
        public string? OwnerMobile { get; set; }
        public string? OwnerName { get; set; }
        public List<CreateTenantProduct> Products { get; set; } = new();
        public int PurchasedUsers { get; set; }
        public DateTime? LicenseValidUntil { get; set; }
        /// <summary>Null: the default database server.</summary>
        public int? DbServerId { get; set; }
        /// <summary>How the paid plans are paid (MainDB 85); null = nothing about a payment.</summary>
        public CreateTenantPayment? Payment { get; set; }
    }

    public class CreateTenantProduct
    {
        public int ModuleId { get; set; }
        public int PlanId { get; set; }
        /// <summary>Trial, Paid or Free.</summary>
        public string Mode { get; set; } = "";
        public string? BillingCycle { get; set; }
        public DateTime? EndsOn { get; set; }
    }

    public class CreateTenantResult
    {
        public int CompanyId { get; set; }
        /// <summary>The same request had already created this tenant.</summary>
        public bool Repeated { get; set; }
        /// <summary>The owner already had an account and is the administrator.</summary>
        public bool OwnerIsAdmin { get; set; }
        public bool InviteSent { get; set; }
        /// <summary>Set when the invitation could not be e-mailed.</summary>
        public string InviteProblem { get; set; } = "";
        /// <summary>The link of the invitation, to send another way; given once, with the new tenant.</summary>
        public string InviteLink { get; set; } = "";
        /// <summary>The invoice of a payment recorded with the tenant (MainDB 85).</summary>
        public int? InvoiceId { get; set; }
        public string InvoiceNo { get; set; } = "";
        public string PaymentLink { get; set; } = "";
        public bool PaymentLinkSent { get; set; }
        /// <summary>What went wrong with the payment; the tenant itself is created.</summary>
        public string PaymentProblem { get; set; } = "";
    }

    /// <summary>What the tenant screens choose from: applications and their plans, partners, database servers.</summary>
    public class TenantOptions
    {
        public List<CatalogueProduct> Products { get; set; } = new();
        public List<CataloguePlan> Plans { get; set; } = new();
        public List<SalesPartnerDto> Partners { get; set; } = new();
        public List<TenantDbServerOption> Servers { get; set; } = new();
        /// <summary>Plan prices with their dates (the payment form fills its amounts from them).</summary>
        public List<CataloguePrice> Prices { get; set; } = new();
        public List<UserLicensePriceRow> LicensePrices { get; set; } = new();
    }

    public class TenantDbServerOption
    {
        public int DbServerId { get; set; }
        public string ServerName { get; set; } = "";
        public bool IsDefault { get; set; }
        public bool IsActive { get; set; }
    }

    // ── Feature flags ──────────────

    public class FeatureFlagRow
    {
        public string FlagKey { get; set; } = "";
        public string Name { get; set; } = "";
        public string Description { get; set; } = "";
        public bool DefaultOn { get; set; }
        public bool IsActive { get; set; }
        public DateTime CreatedAt { get; set; }
        public int CompaniesOn { get; set; }
        public int CompaniesOff { get; set; }
        public string RowVer { get; set; } = "";
    }

    public class FeatureFlagCompanyRow
    {
        public string FlagKey { get; set; } = "";
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public bool IsOn { get; set; }
        public DateTime SetAt { get; set; }
    }

    public class FeatureFlagsPage
    {
        public List<FeatureFlagRow> Flags { get; set; } = new();
        public List<FeatureFlagCompanyRow> Companies { get; set; } = new();
    }

    public class SaveFeatureFlagRequest
    {
        public string FlagKey { get; set; } = "";
        public string Name { get; set; } = "";
        public string? Description { get; set; }
        public bool DefaultOn { get; set; }
        public bool IsActive { get; set; } = true;
        public bool IsNew { get; set; }
        public string? RowVer { get; set; }
    }

    public class SetCompanyFlagRequest
    {
        public int CompanyId { get; set; }
        public string FlagKey { get; set; } = "";
        /// <summary>Null: follow the flag's default again.</summary>
        public bool? IsOn { get; set; }
    }

    // ── Tenant side ──────────────

    /// <summary>What a company may use (sp_Company_GetEntitlement), as the tenant's screens see it.</summary>
    public class CompanyEntitlementDto
    {
        public string BillingState { get; set; } = "";
        public bool Enforced { get; set; }
        public int? LicensedUsers { get; set; }
        /// <summary>Branches the company is licensed for (MainDB 66); null = no limit.</summary>
        public int? LicensedBranches { get; set; }
        /// <summary>Highest plan tier of the company's subscriptions; empty when none.</summary>
        public string? TierName { get; set; }
        public int UsedUsers { get; set; }
        public bool ShowAds { get; set; }
        public int PurchasedUsers { get; set; }
        public DateTime? LicensesValidUntil { get; set; }
        public List<CompanyPlanDto> Plans { get; set; } = new();
        /// <summary>The feature flags that are on for the company.</summary>
        public List<string> Flags { get; set; } = new();
        /// <summary>The caller is an administrator of the company (only they see plans and users).</summary>
        public bool IsAdmin { get; set; }
        /// <summary>The applications whose plan shows ads (MainDB 50); empty = no ads.</summary>
        public List<string> AdModules { get; set; } = new();
        /// <summary>The page the ad slot loads in its frame; empty = no ads.</summary>
        public string AdsFrameUrl { get; set; } = "";
        /// <summary>Maintenance: saving is refused, reading works.</summary>
        public bool ReadOnly { get; set; }
        public string MaintenanceMessage { get; set; } = "";
    }

    public class CompanyPlanDto
    {
        public string ModuleKey { get; set; } = "";
        public string ModuleName { get; set; } = "";
        public string PlanName { get; set; } = "";
        public string State { get; set; } = "";
        public string BillingCycle { get; set; } = "";
        public DateTime? EndsOn { get; set; }
        public int IncludedUsers { get; set; }
        public bool ShowAds { get; set; }
        /// <summary>The branch of the plan; null = the Head Office (MainDB 75).</summary>
        public int? LocationId { get; set; }
    }

    public class OwnerInviteInfo
    {
        public string CompanyName { get; set; } = "";
        public string FullName { get; set; } = "";
        public string EmailMasked { get; set; } = "";
        /// <summary>The invited address, only while the invitation waits (MainDB 84): Create account starts with it.</summary>
        public string? Email { get; set; }
        public DateTime ExpiresAt { get; set; }
        /// <summary>Waiting, Accepted, Expired or Replaced.</summary>
        public string InviteState { get; set; } = "";
    }

    public class OwnerInviteAcceptRequest
    {
        public string Token { get; set; } = "";
    }
}
