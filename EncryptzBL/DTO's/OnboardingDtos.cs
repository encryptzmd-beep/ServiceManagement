using EncryptzBL.Common.Platform;

namespace EncryptzBL.DTO_s
{
    // Onboarding checklist (SaaS plan, Phase 7, MainDB 56).

    /// <summary>The checklist of a company for its administrators.</summary>
    public class OnboardingView
    {
        public IReadOnlyList<OnboardingStep> Steps { get; set; } = Array.Empty<OnboardingStep>();
        public int Done { get; set; }
        public int Total { get; set; } = OnboardingRules.Steps;
        public bool Completed { get; set; }
        public bool Dismissed { get; set; }
        public DateTime? CheckedAt { get; set; }
    }

    public class OnboardingRow
    {
        public int CompanyId { get; set; }
        public bool HasLogo { get; set; }
        public bool HasDetails { get; set; }
        public bool HasBranch { get; set; }
        public bool HasUser { get; set; }
        public bool HasCatalogue { get; set; }
        public bool HasFirstWork { get; set; }
        public DateTime? CheckedAt { get; set; }
        public string? ReadError { get; set; }
        public DateTime? CompletedAt { get; set; }
        public DateTime? DismissedAt { get; set; }
        /// <summary>The applications of the tenant, "CRM,SALES" (MainDB 84); null before that script.</summary>
        public string? Modules { get; set; }
    }

    /// <summary>A company on a trial with its progress (platform dashboard).</summary>
    public class OnboardingTrialRow
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string? CompanyCode { get; set; }
        public DateTime? CreatedAt { get; set; }
        public string? PartnerName { get; set; }
        public DateTime? TrialEndsOn { get; set; }
        public int StepsDone { get; set; }
        public bool LogoAndDetails { get; set; }
        public bool HasBranch { get; set; }
        public bool HasUser { get; set; }
        public bool HasCatalogue { get; set; }
        public bool HasFirstWork { get; set; }
        public DateTime? CheckedAt { get; set; }
        public string? ReadError { get; set; }
        public DateTime? LastActivityAt { get; set; }
    }
}
