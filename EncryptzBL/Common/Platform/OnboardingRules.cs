namespace EncryptzBL.Common.Platform
{
    /// <summary>What was read of a company for its getting-started steps (MainDB 56).</summary>
    public sealed record OnboardingFacts(bool HasLogo, bool HasBranch, bool HasCatalogue, bool HasFirstWork)
    {
        /// <summary>Address and phone typed in Print Settings (MainDB 84): they count as the details.</summary>
        public bool HasPrintDetails { get; init; }
        /// <summary>What a tenant without Operations or Supply Chain starts with (MainDB 84).</summary>
        public bool HasCustomer { get; init; }
        public bool HasLead { get; init; }
        public bool HasQuotation { get; init; }
        public bool HasDespatch { get; init; }
    }

    /// <summary>One step of the checklist, as the company and the platform see it.</summary>
    public sealed record OnboardingStep(string Key, string Title, string Hint, string Link, bool Done);

    /// <summary>The onboarding checklist (SaaS plan, Phase 7): five steps, all worked out from the company's data.</summary>
    public static class OnboardingRules
    {
        public const int Steps = 5;
        /// <summary>The worker reads up to this many companies an hour, this many at a time.</summary>
        public const int TakeEachRun = 50, AtATime = 4, ReadTimeoutSeconds = 20;
        public static readonly TimeSpan RunEvery = TimeSpan.FromHours(1);

        private static bool Has(string? modules, string key)
            => (modules ?? "").Split(',').Any(m => string.Equals(m.Trim(), key, StringComparison.OrdinalIgnoreCase));

        /// <summary>
        /// The facts as the steps of these applications count them (MainDB 84). With Operations, or while the applications
        /// are not known, as before: a product or a technician, and a job or a sales order.
        /// </summary>
        public static OnboardingFacts For(OnboardingFacts f, string? modules)
        {
            if (string.IsNullOrWhiteSpace(modules)) return f with { HasPrintDetails = false };   // a main database without script 84
            bool service = Has(modules, "SERVICE"), sales = Has(modules, "SALES"), supply = Has(modules, "SUPPLYCHAIN"), crm = Has(modules, "CRM");
            var catalogue = service || supply ? f.HasCatalogue : sales ? f.HasCustomer : crm ? f.HasLead : f.HasCatalogue;
            var work = service || sales ? f.HasFirstWork : crm ? f.HasQuotation : supply ? f.HasDespatch : f.HasFirstWork;
            return f with { HasCatalogue = catalogue, HasFirstWork = work };
        }

        private static OnboardingStep CatalogueStep(string? modules, bool done)
        {
            if (string.IsNullOrWhiteSpace(modules) || (Has(modules, "SERVICE") && Has(modules, "SUPPLYCHAIN")))
                return new("catalogue", "Add a product or a technician", "A product in the product list, or a technician who does the jobs.", "/technicians/list", done);
            if (Has(modules, "SERVICE")) return new("catalogue", "Add a technician", "A technician who does the jobs.", "/technicians/list", done);
            if (Has(modules, "SUPPLYCHAIN")) return new("catalogue", "Add a product", "A product in the product list (Supply Chain › Items).", "/products", done);
            if (Has(modules, "SALES")) return new("catalogue", "Add a customer", "The customer you quote or sell to.", "/sales/customers", done);
            if (Has(modules, "CRM")) return new("catalogue", "Add your first lead", "A person or business that may buy from you.", "/crm/leads", done);
            return new("catalogue", "Add a product or a technician", "A product in the product list, or a technician who does the jobs.", "/technicians/list", done);
        }

        private static OnboardingStep WorkStep(string? modules, bool done)
        {
            if (string.IsNullOrWhiteSpace(modules) || (Has(modules, "SERVICE") && Has(modules, "SALES")))
                return new("work", "Register your first job or sales order", "A complaint or job in Operations, or a sales order in Sales.", "/complaints/register", done);
            if (Has(modules, "SERVICE")) return new("work", "Register your first job", "A complaint or job in Operations.", "/complaints/register", done);
            if (Has(modules, "SALES")) return new("work", "Make your first sales order", "A sales order in Sales.", "/sales/orders", done);
            if (Has(modules, "CRM")) return new("work", "Make your first quotation", "A quotation for one of your leads.", "/crm/quotations", done);
            if (Has(modules, "SUPPLYCHAIN")) return new("work", "Make your first despatch", "Goods sent to a customer.", "/sales/despatch", done);
            return new("work", "Register your first job or sales order", "A complaint or job in Operations, or a sales order in Sales.", "/complaints/register", done);
        }

        /// <summary>The five steps in the order a new tenant does them; each links to where it is done, in an application it has.</summary>
        public static IReadOnlyList<OnboardingStep> Checklist(bool hasLogo, bool hasDetails, bool hasBranch, bool hasUser, bool hasCatalogue, bool hasFirstWork, string? modules = null) => new[]
        {
            new OnboardingStep("details", "Add your logo and business details", "The logo, address and phone printed on your documents (Print Settings).", "/company/users-roles?tab=print", hasLogo && hasDetails),
            new OnboardingStep("branch", "Set up your first branch", "The branch your work belongs to (Administration › Branches).", "/company/users-roles", hasBranch),
            new OnboardingStep("user", "Invite a colleague", "Add a user or send an invitation (Users & Roles).", "/company/users-roles", hasUser),
            CatalogueStep(modules, hasCatalogue),
            WorkStep(modules, hasFirstWork),
        };

        public static int Done(IEnumerable<OnboardingStep> steps) => steps.Count(s => s.Done);

        /// <summary>
        /// Reads the company database's steps; every table and column is checked first, so an older
        /// database answers "not yet" instead of failing. Only the company's own rows (CompanyId).
        /// </summary>
        public const string FactsSql = @"
SET NOCOUNT ON;
DECLARE @Logo BIT = 0, @Branch BIT = 0, @Catalogue BIT = 0, @Work BIT = 0,
        @Print BIT = 0, @Customer BIT = 0, @Lead BIT = 0, @Quotation BIT = 0, @Despatch BIT = 0;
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
IF COL_LENGTH('dbo.SystemSettings', 'SettingValue') IS NOT NULL AND COL_LENGTH('dbo.SystemSettings', 'SettingKey') IS NOT NULL
    EXEC sys.sp_executesql N'IF (SELECT COUNT(DISTINCT SettingKey) FROM dbo.SystemSettings WITH (NOLOCK) WHERE SettingKey IN (N''Print.CompanyAddress'', N''Print.CompanyPhone'') AND LTRIM(RTRIM(CAST(SettingValue AS NVARCHAR(400)))) <> N'''') = 2 SET @x = 1', @P, @C = @C, @x = @Print OUTPUT;
IF COL_LENGTH('dbo.Customers', 'CompanyId') IS NOT NULL
    EXEC sys.sp_executesql N'IF EXISTS (SELECT 1 FROM dbo.Customers WITH (NOLOCK) WHERE CompanyId = @C) SET @x = 1', @P, @C = @C, @x = @Customer OUTPUT;
IF COL_LENGTH('crm.Leads', 'CompanyId') IS NOT NULL
    EXEC sys.sp_executesql N'IF EXISTS (SELECT 1 FROM crm.Leads WITH (NOLOCK) WHERE CompanyId = @C) SET @x = 1', @P, @C = @C, @x = @Lead OUTPUT;
IF COL_LENGTH('crm.Quotations', 'CompanyId') IS NOT NULL
    EXEC sys.sp_executesql N'IF EXISTS (SELECT 1 FROM crm.Quotations WITH (NOLOCK) WHERE CompanyId = @C) SET @x = 1', @P, @C = @C, @x = @Quotation OUTPUT;
IF COL_LENGTH('dbo.Despatches', 'CompanyId') IS NOT NULL
    EXEC sys.sp_executesql N'IF EXISTS (SELECT 1 FROM dbo.Despatches WITH (NOLOCK) WHERE CompanyId = @C) SET @x = 1', @P, @C = @C, @x = @Despatch OUTPUT;
SELECT @Logo AS HasLogo, @Branch AS HasBranch, @Catalogue AS HasCatalogue, @Work AS HasFirstWork,
       @Print AS HasPrintDetails, @Customer AS HasCustomer, @Lead AS HasLead, @Quotation AS HasQuotation, @Despatch AS HasDespatch;";
    }
}
