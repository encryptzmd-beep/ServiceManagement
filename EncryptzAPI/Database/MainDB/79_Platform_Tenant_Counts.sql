/* =============================================================================
   79_Platform_Tenant_Counts.sql   (SaaS main database)

   Subscriptions page (platform console), redesigned 2026-12-13: the billing tabs
   All / Managed / Unassigned show how many tenants each holds, for the same search
   and partner as the list. The list itself is read 50 at a time, so the counts
   come from the database.

   Adds: sp_PlatformTenants_Counts (read only). Nothing else changes.

   LIVE CLIENTS: read-only procedure; no table or data change.

   Run in the SaaS main database AFTER 78_Support_Callback_And_Client_Tickets.sql.
   SAFE TO RE-RUN. Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.sp_PlatformTenants_List') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (with sp_PlatformTenants_List) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* How many tenants each billing tab holds; the same search, partner and deleted rule as sp_PlatformTenants_List. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformTenants_Counts
    @Search    NVARCHAR(100) = NULL,
    @PartnerId INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(ISNULL(@Search, N''))), N'');
    DECLARE @Like NVARCHAR(210) = CASE WHEN @Search IS NULL THEN NULL
        ELSE N'%' + REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[') + N'%' END;

    SELECT COUNT(*) AS AllTenants,
           ISNULL(SUM(CASE WHEN c.BillingState = N'Managed' THEN 1 ELSE 0 END), 0) AS Managed,
           ISNULL(SUM(CASE WHEN c.BillingState = N'Unassigned' THEN 1 ELSE 0 END), 0) AS Unassigned
    FROM dbo.Companies c
    JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    WHERE ISNULL(c.Status, N'Active') <> N'Deleted'
      AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
      AND (@Like IS NULL OR c.CompanyName LIKE @Like ESCAPE N'\' OR c.CompanyCode LIKE @Like ESCAPE N'\'
                         OR c.City LIKE @Like ESCAPE N'\' OR c.TenantKey LIKE @Like ESCAPE N'\');
END
GO

PRINT '79_Platform_Tenant_Counts.sql applied.';
GO
