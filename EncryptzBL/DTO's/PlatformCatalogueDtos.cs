namespace EncryptzBL.DTO_s
{
    // ── Plans and prices (MainDB 46_Plans_And_Partners.sql) ──────────────

    /// <summary>Everything the Plans and prices screen shows, in one call (sp_Catalogue_Get).</summary>
    public class CataloguePage
    {
        public List<CatalogueProduct> Products { get; set; } = new();
        public List<CataloguePlan> Plans { get; set; } = new();
        public List<CataloguePrice> Prices { get; set; } = new();
        public List<CatalogueFeature> Features { get; set; } = new();
        public List<CataloguePlanFeature> PlanFeatures { get; set; } = new();
        public List<PlanTierRow> Tiers { get; set; } = new();
        public List<BranchLicensePriceRow> BranchPrices { get; set; } = new();
    }

    /// <summary>The four plan tiers: 1 Basic, 2 Standard, 3 Professional, 4 Enterprise.</summary>
    public class PlanTierRow
    {
        public int TierId { get; set; }
        public string TierKey { get; set; } = "";
        public string TierName { get; set; } = "";
        public int SortOrder { get; set; }
    }

    /// <summary>How many companies a give-to-existing action reaches (preview) or reached (grant).</summary>
    public class GrantCount
    {
        public int Companies { get; set; }
    }

    /// <summary>A commercial application (dbo.Modules).</summary>
    public class CatalogueProduct
    {
        public int ModuleId { get; set; }
        public string ModuleKey { get; set; } = "";
        public string ModuleName { get; set; } = "";
        public string Icon { get; set; } = "";
        public bool IsReleased { get; set; }
        public bool IsActive { get; set; }
        public int SortOrder { get; set; }
    }

    public class CataloguePlan
    {
        public int PlanId { get; set; }
        public int ModuleId { get; set; }
        public string PlanCode { get; set; } = "";
        public string PlanName { get; set; } = "";
        public int SortOrder { get; set; }
        public string Description { get; set; } = "";
        public bool IsFree { get; set; }
        public bool IsDefaultTrial { get; set; }
        public int TrialDays { get; set; }
        public int GraceDays { get; set; }
        public int IncludedUsers { get; set; }
        public bool ShowAds { get; set; }
        public bool IsPublic { get; set; }
        public bool IsActive { get; set; }
        /// <summary>The row version as text (0x…); sent back on save so two people cannot overwrite each other.</summary>
        public string RowVer { get; set; } = "";
        /// <summary>1 Basic, 2 Standard, 3 Professional, 4 Enterprise.</summary>
        public int TierId { get; set; } = 4;
        /// <summary>A company has used this plan: removing it only switches it off.</summary>
        public bool InUse { get; set; }
    }

    public class CataloguePrice
    {
        public int PlanPriceId { get; set; }
        public int PlanId { get; set; }
        public string BillingCycle { get; set; } = "";
        public decimal Price { get; set; }
        public decimal GstPercent { get; set; }
        public DateTime EffectiveFrom { get; set; }
        public DateTime? EffectiveTo { get; set; }
        public bool IsCurrent { get; set; }
    }

    public class CatalogueFeature
    {
        public int ModuleId { get; set; }
        public string FeatureKey { get; set; } = "";
        public string Name { get; set; } = "";
        /// <summary>Flag (on / off) or Limit (a number, -1 = no limit).</summary>
        public string ValueType { get; set; } = "";
        public string Description { get; set; } = "";
        public int SortOrder { get; set; }
        public bool IsActive { get; set; }
    }

    public class CataloguePlanFeature
    {
        public int PlanId { get; set; }
        public string FeatureKey { get; set; } = "";
        public int Value { get; set; }
    }

    public class SavePlanRequest
    {
        public int PlanId { get; set; }
        public int ModuleId { get; set; }
        public string PlanCode { get; set; } = "";
        public string PlanName { get; set; } = "";
        public int SortOrder { get; set; }
        public string? Description { get; set; }
        public bool IsFree { get; set; }
        public bool IsDefaultTrial { get; set; }
        public int TrialDays { get; set; }
        public int GraceDays { get; set; } = 7;
        /// <summary>Ignored by the server: users are licensed per company.</summary>
        public int IncludedUsers { get; set; } = 1;
        public bool ShowAds { get; set; }
        public bool IsPublic { get; set; } = true;
        public bool IsActive { get; set; } = true;
        public string? RowVer { get; set; }
        /// <summary>1 Basic to 4 Enterprise. Null keeps the plan's tier (a new plan is Enterprise).</summary>
        public int? TierId { get; set; }
        /// <summary>The feature values of the plan; a feature left out is off / 0.</summary>
        public List<CataloguePlanFeatureValue> Features { get; set; } = new();
    }

    public class CataloguePlanFeatureValue
    {
        public string FeatureKey { get; set; } = "";
        public int Value { get; set; }
    }

    /// <summary>A price from a date. Price null ends the cycle's price from that date.</summary>
    public class SetPriceRequest
    {
        /// <summary>The plan (0 for the user license price).</summary>
        public int PlanId { get; set; }
        public string BillingCycle { get; set; } = "";
        public decimal? Price { get; set; }
        public decimal GstPercent { get; set; } = 18;
        public DateTime EffectiveFrom { get; set; }
    }

    public class SaveFeatureRequest
    {
        public int ModuleId { get; set; }
        public string FeatureKey { get; set; } = "";
        public string Name { get; set; } = "";
        public string ValueType { get; set; } = "Flag";
        public string? Description { get; set; }
        public int SortOrder { get; set; }
        public bool IsActive { get; set; } = true;
    }

    // ── Features ticked against the tiers (MainDB 67_Feature_Tiers.sql) ──

    /// <summary>The Features screen in one call (sp_FeatureTier_List).</summary>
    public class FeatureTiersPage
    {
        public List<FeatureTierApp> Applications { get; set; } = new();
        public List<CatalogueFeature> Features { get; set; } = new();
        public List<FeatureTierValue> Values { get; set; } = new();
        public List<PlanTierRow> Tiers { get; set; } = new();
    }

    public class FeatureTierApp
    {
        public int ModuleId { get; set; }
        public string ModuleKey { get; set; } = "";
        public string ModuleName { get; set; } = "";
        public bool IsReleased { get; set; }
        public bool IsActive { get; set; }
        public int SortOrder { get; set; }
        public int FeatureCount { get; set; }
    }

    /// <summary>Flag: 1 = on; Limit: a number, -1 = no limit. No row = off / 0.</summary>
    public class FeatureTierValue
    {
        public int ModuleId { get; set; }
        public string FeatureKey { get; set; } = "";
        public int TierId { get; set; }
        public int? Value { get; set; }
    }

    /// <summary>
    /// A feature with the applications it is in (MainDB 68_Shared_Features.sql). No application = a platform feature.
    /// Tiers: the value in each tier (null keeps what the feature has).
    /// </summary>
    public class SaveSharedFeatureRequest
    {
        public string FeatureKey { get; set; } = "";
        public string Name { get; set; } = "";
        public string ValueType { get; set; } = "Flag";
        public string? Description { get; set; }
        public int SortOrder { get; set; }
        public bool IsActive { get; set; } = true;
        public List<int> ModuleIds { get; set; } = new();
        public List<FeatureTierValue>? Tiers { get; set; }
    }

    /// <summary>Tier values of one application (0 = platform features) to save; a null value turns the feature off in that tier.</summary>
    public class SaveFeatureTiersRequest
    {
        public int ModuleId { get; set; }
        public List<FeatureTierValue> Values { get; set; } = new();
    }

    public class UserLicensePriceRow
    {
        public int UserLicensePriceId { get; set; }
        public string BillingCycle { get; set; } = "";
        public decimal Price { get; set; }
        public decimal GstPercent { get; set; }
        public DateTime EffectiveFrom { get; set; }
        public DateTime? EffectiveTo { get; set; }
        public bool IsCurrent { get; set; }
    }

    public class BranchLicensePriceRow
    {
        public int BranchLicensePriceId { get; set; }
        public string BillingCycle { get; set; } = "";
        public decimal Price { get; set; }
        public decimal GstPercent { get; set; }
        public DateTime EffectiveFrom { get; set; }
        public DateTime? EffectiveTo { get; set; }
        public bool IsCurrent { get; set; }
    }

    // ── Sales partners ───────────────────────────────────────────────────

    public class SalesPartnerDto
    {
        public int PartnerId { get; set; }
        public string PartnerCode { get; set; } = "";
        public string PartnerName { get; set; } = "";
        public string ContactPerson { get; set; } = "";
        public string Mobile { get; set; } = "";
        public string Email { get; set; } = "";
        public string GSTIN { get; set; } = "";
        public string Address { get; set; } = "";
        public string City { get; set; } = "";
        public string State { get; set; } = "";
        /// <summary>Random code of the partner's sign-up link (/register?partner=CODE).</summary>
        public string ReferralCode { get; set; } = "";
        /// <summary>Direct: the partner of self sign-ups; always active, code fixed.</summary>
        public bool IsSystem { get; set; }
        public bool IsActive { get; set; }
        public int CompanyCount { get; set; }
        public string RowVer { get; set; } = "";
    }

    public class SaveSalesPartnerRequest
    {
        public int PartnerId { get; set; }
        public string PartnerCode { get; set; } = "";
        public string PartnerName { get; set; } = "";
        public string? ContactPerson { get; set; }
        public string? Mobile { get; set; }
        public string? Email { get; set; }
        public string? GSTIN { get; set; }
        public string? Address { get; set; }
        public string? City { get; set; }
        public string? State { get; set; }
        public bool IsActive { get; set; } = true;
        public string? RowVer { get; set; }
    }
}
