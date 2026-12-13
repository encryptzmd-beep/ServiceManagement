/* =============================================================================
   MainDB · 70 · Tenants list with partner and applications
   -----------------------------------------------------------------------------
   Mock: docs/mockups/platform-tenants-applications.html

   The Tenants page of the platform console shows, on each row, the partner who brought
   the tenant, whether it is on plans, and its applications with the tier of their plan.

   CHANGES (CREATE OR ALTER, same parameters, columns only added at the end)
     sp_Platform_GetCompanies        + PartnerName, BillingState, Applications
                                     Applications = 'Name~Tier~State|Name~Tier~State'
                                     (State: Trial, Active, Grace, Free, or NotBilled for an
                                     application switched on without a plan). On plans
                                     (Managed): the applications with a plan. No plans yet
                                     (Unassigned): the applications switched on.

   LIVE CLIENTS: read only; no table changes, no company affected.

   Run in the SaaS main database AFTER 69. SAFE TO RE-RUN. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.PlanTiers') IS NULL
   OR OBJECT_ID('dbo.SalesPartners') IS NULL OR COL_LENGTH('dbo.Plans', 'TierId') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 66_Plan_Tiers_And_Licenses.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The tenant list, with its partner, billing state and applications
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Platform_GetCompanies
    @CompanyId INT = NULL          -- NULL/0 = all (platform admin)
AS
BEGIN
    SET NOCOUNT ON;

    SELECT
        c.CompanyId, c.CompanyName, c.CompanyCode,
        ISNULL(c.Address, '')     AS Address,
        ISNULL(c.City, '')        AS City,
        ISNULL(c.PhoneNumber, '') AS PhoneNumber,
        c.IsActive, c.CreatedAt,
        CASE WHEN c.ProvisionStatus = 'None' THEN 0 ELSE 1 END AS ProjectCount,
        (SELECT COUNT(*) FROM dbo.CompanyUsers cu WHERE cu.CompanyId = c.CompanyId AND cu.IsActive = 1) AS UserCount,
        c.ProvisionStatus,
        CASE WHEN c.ProvisionStatus = 'Ready' THEN '' ELSE ISNULL(c.ProvisionError, '') END AS ProvisionError,
        ISNULL(c.DatabaseName, '')   AS DatabaseName,
        ISNULL(c.Status, N'Active')  AS Status,
        ISNULL(sp.PartnerName, N'')  AS PartnerName,
        ISNULL(c.BillingState, N'Unassigned') AS BillingState,
        ISNULL((
            SELECT STRING_AGG(CONCAT(REPLACE(REPLACE(m.ModuleName, N'|', N' '), N'~', N' '), N'~',
                                     ISNULL(t.TierName, N''), N'~', ISNULL(s.State, N'NotBilled')), N'|')
                   WITHIN GROUP (ORDER BY m.SortOrder, m.ModuleName)
            FROM dbo.Modules m
            LEFT JOIN dbo.CompanyModules cm ON cm.ModuleId = m.ModuleId AND cm.CompanyId = c.CompanyId
            OUTER APPLY (SELECT TOP (1) s1.State, s1.PlanId
                         FROM dbo.CompanySubscriptions s1
                         WHERE s1.CompanyId = c.CompanyId AND s1.ModuleId = m.ModuleId AND s1.State <> N'Cancelled'
                         ORDER BY s1.SubscriptionId DESC) s
            LEFT JOIN dbo.Plans p      ON p.PlanId = s.PlanId
            LEFT JOIN dbo.PlanTiers t  ON t.TierId = p.TierId
            WHERE m.IsActive = 1 AND m.AppType = 'Commercial'
              -- on plans the plans decide; with no plans yet the switch decides (as in the Applications popup)
              AND ((c.BillingState = N'Managed' AND s.State IS NOT NULL)
                   OR (ISNULL(c.BillingState, N'Unassigned') <> N'Managed' AND cm.IsEnabled = 1))
        ), N'') AS Applications
    FROM dbo.Companies c
    LEFT JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    WHERE ISNULL(@CompanyId, 0) = 0 OR c.CompanyId = @CompanyId
    ORDER BY c.CompanyName;
END
GO
