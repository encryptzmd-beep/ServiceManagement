namespace EncryptzBL.Common.Platform
{
    /// <summary>What was read of a company for its getting-started steps (MainDB 56).</summary>
    public sealed record OnboardingFacts(bool HasLogo, bool HasBranch, bool HasCatalogue, bool HasFirstWork);

    /// <summary>One step of the checklist, as the company and the platform see it.</summary>
    public sealed record OnboardingStep(string Key, string Title, string Hint, string Link, bool Done);

    /// <summary>The onboarding checklist (SaaS plan, Phase 7): five steps, all worked out from the company's data.</summary>
    public static class OnboardingRules
    {
        public const int Steps = 5;
        /// <summary>The worker reads up to this many companies an hour, this many at a time.</summary>
        public const int TakeEachRun = 50, AtATime = 4, ReadTimeoutSeconds = 20;
        public static readonly TimeSpan RunEvery = TimeSpan.FromHours(1);

        /// <summary>The five steps in the order a new company does them; each links to where it is done.</summary>
        public static IReadOnlyList<OnboardingStep> Checklist(bool hasLogo, bool hasDetails, bool hasBranch, bool hasUser, bool hasCatalogue, bool hasFirstWork) => new[]
        {
            new OnboardingStep("details", "Add your logo and company details", "The logo printed on your documents (Print Settings), and the address, city and phone of the company.", "/company/users-roles?tab=print", hasLogo && hasDetails),
            new OnboardingStep("branch", "Set up your first branch", "The branch your work belongs to (Administration › Branches).", "/company/users-roles", hasBranch),
            new OnboardingStep("user", "Invite a colleague", "Add a user or send an invitation (Users & Roles).", "/company/users-roles", hasUser),
            new OnboardingStep("catalogue", "Add a product or a technician", "A product in the product list, or a technician who does the jobs.", "/technicians/list", hasCatalogue),
            new OnboardingStep("work", "Register your first job or sales order", "A complaint or job in Operations, or a sales order in Sales.", "/complaints/register", hasFirstWork),
        };

        public static int Done(IEnumerable<OnboardingStep> steps) => steps.Count(s => s.Done);

        /// <summary>
        /// Reads the company database's steps; every table and column is checked first, so an older
        /// database answers "not yet" instead of failing. Only the company's own rows (CompanyId).
        /// </summary>
        public const string FactsSql = @"
SET NOCOUNT ON;
DECLARE @Logo BIT = 0, @Branch BIT = 0, @Catalogue BIT = 0, @Work BIT = 0;
DECLARE @P NVARCHAR(100) = N'@C INT, @x BIT OUTPUT';
IF COL_LENGTH('dbo.SystemSettings', 'SettingValue') IS NOT NULL AND COL_LENGTH('dbo.SystemSettings', 'SettingKey') IS NOT NULL
    EXEC sys.sp_executesql N'IF EXISTS (SELECT 1 FROM dbo.SystemSettings WITH (NOLOCK) WHERE SettingKey = N''Print.CompanyLogo'' AND DATALENGTH(SettingValue) > 0) SET @x = 1', @P, @C = @C, @x = @Logo OUTPUT;
IF COL_LENGTH('dbo.Locations', 'CompanyId') IS NOT NULL AND COL_LENGTH('dbo.Locations', 'IsActive') IS NOT NULL
    EXEC sys.sp_executesql N'IF EXISTS (SELECT 1 FROM dbo.Locations WITH (NOLOCK) WHERE CompanyId = @C AND IsActive = 1) SET @x = 1', @P, @C = @C, @x = @Branch OUTPUT;
IF COL_LENGTH('dbo.ProductMaster', 'CompanyId') IS NOT NULL
    EXEC sys.sp_executesql N'IF EXISTS (SELECT 1 FROM dbo.ProductMaster WITH (NOLOCK) WHERE CompanyId = @C) SET @x = 1', @P, @C = @C, @x = @Catalogue OUTPUT;
IF @Catalogue = 0 AND COL_LENGTH('dbo.Technicians', 'CompanyId') IS NOT NULL AND COL_LENGTH('dbo.Technicians', 'IsActive') IS NOT NULL
    EXEC sys.sp_executesql N'IF EXISTS (SELECT 1 FROM dbo.Technicians WITH (NOLOCK) WHERE CompanyId = @C AND IsActive = 1) SET @x = 1', @P, @C = @C, @x = @Catalogue OUTPUT;
IF COL_LENGTH('dbo.Complaints', 'CompanyId') IS NOT NULL
    EXEC sys.sp_executesql N'IF EXISTS (SELECT 1 FROM dbo.Complaints WITH (NOLOCK) WHERE CompanyId = @C) SET @x = 1', @P, @C = @C, @x = @Work OUTPUT;
IF @Work = 0 AND COL_LENGTH('dbo.SalesOrders', 'CompanyId') IS NOT NULL
    EXEC sys.sp_executesql N'IF EXISTS (SELECT 1 FROM dbo.SalesOrders WITH (NOLOCK) WHERE CompanyId = @C) SET @x = 1', @P, @C = @C, @x = @Work OUTPUT;
SELECT @Logo AS HasLogo, @Branch AS HasBranch, @Catalogue AS HasCatalogue, @Work AS HasFirstWork;";
    }
}
