namespace EncryptzBL.DTO_s
{
    /// <summary>What a user sends to create a company. Who creates it comes from the token.</summary>
    public class CreateCompanyRequest
    {
        public string? CompanyName { get; set; }
        public string? CompanyCode { get; set; }
        public string? Address { get; set; }
        public string? City { get; set; }
        public string? PhoneNumber { get; set; }
        /// <summary>Name of the first branch; "Head Office" when empty.</summary>
        public string? FirstBranchName { get; set; }
        /// <summary>The referral code of a partner's sign-up link (/register?partner=…); none = Direct.</summary>
        public string? ReferralCode { get; set; }
        /// <summary>The chosen applications, each with its plan (MainDB 84). Used only while SignupChoosePlans is true.</summary>
        public List<SignupProduct>? Products { get; set; }
    }

    /// <summary>One chosen application. The price is what the customer saw: another price now is refused, never charged.</summary>
    public class SignupProduct
    {
        public int ModuleId { get; set; }
        public int PlanId { get; set; }
        /// <summary>Monthly, Quarterly, HalfYearly or Yearly, for a paid plan.</summary>
        public string? BillingCycle { get; set; }
        public decimal? Price { get; set; }
    }

    /// <summary>An application on sale, with the plans a new customer may choose (MainDB 84).</summary>
    public class SignupApplication
    {
        public int ModuleId { get; set; }
        public string ModuleKey { get; set; } = "";
        public string ModuleName { get; set; } = "";
        public string? Description { get; set; }
        public string? Icon { get; set; }
        public List<SignupPlan> Plans { get; set; } = new();
    }

    public class SignupPlan
    {
        public int PlanId { get; set; }
        public int ModuleId { get; set; }
        public string PlanName { get; set; } = "";
        public bool IsFree { get; set; }
        public bool ShowAds { get; set; }
        public int IncludedUsers { get; set; }
        public int GraceDays { get; set; }
        /// <summary>Days without payment; 0 for the Free plan.</summary>
        public int TrialDays { get; set; }
        /// <summary>What the plan gives, in short lines.</summary>
        public List<string> Points { get; set; } = new();
        public List<SignupPrice> Prices { get; set; } = new();
    }

    /// <summary>The price of one billing cycle from the day after the trial.</summary>
    public class SignupPrice
    {
        public int PlanId { get; set; }
        public string BillingCycle { get; set; } = "";
        public decimal Price { get; set; }
        public decimal GstPercent { get; set; }
        public DateTime TrialEndsOn { get; set; }
    }

    public class SignupPlanMenu
    {
        public int PlanId { get; set; }
        public string MenuName { get; set; } = "";
    }

    public class SignupPlanFeature
    {
        public int PlanId { get; set; }
        public string FeatureKey { get; set; } = "";
        public string Name { get; set; } = "";
        /// <summary>Flag or Limit.</summary>
        public string ValueType { get; set; } = "";
        public string? Value { get; set; }
    }

    public class CompanyCreatedDto
    {
        public int CompanyId { get; set; }
        /// <summary>Provisioning: the database is being set up in the background.</summary>
        public string ProvisionStatus { get; set; } = "Provisioning";
    }

    /// <summary>Whether the user may create a company now, for the Create Company button.</summary>
    public class CompanyCreationStateDto
    {
        public bool CanCreate { get; set; }
        public int Created { get; set; }
        public int Limit { get; set; }
        /// <summary>Why not, when CanCreate is false. Empty otherwise.</summary>
        public string Message { get; set; } = "";
        /// <summary>true = the customer chooses the applications and plans (SignupChoosePlans, MainDB 84).</summary>
        public bool ChoosePlans { get; set; }
    }
}
