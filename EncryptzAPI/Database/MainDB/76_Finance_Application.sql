/* =============================================================================
   MainDB · 76 · The Accounts application becomes Finance
   -----------------------------------------------------------------------------
   The application ACCOUNTS (listed as "Coming soon" since 21_Applications.sql) is the
   Finance module: accounts, GST, inventory and banking. This script only gives it its
   name and description. It does NOT release it: platform staff release an application
   in the platform console (Applications) when it is ready, so live tenants see no change.

   The Finance pages have their menu in the application itself (like CRM): no MenuItems rows.

   Run in the SaaS main database AFTER 75_Branch_Subscriptions.sql. Needs ProjectDB script
   62_Finance_Foundation.sql in the company databases before the application is released.
   SAFE TO RE-RUN. Select the SaaS main database in SSMS before running. No USE on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.Modules') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleKey = N'ACCOUNTS')
BEGIN
    RAISERROR('The ACCOUNTS application is missing: run 21_Applications.sql first. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

UPDATE dbo.Modules
SET ModuleName  = N'Finance',
    Description = N'Accounts, GST, inventory and banking: Tally-style vouchers, fully by keyboard.'
WHERE ModuleKey = N'ACCOUNTS'
  AND (ModuleName <> N'Finance' OR ISNULL(Description, N'') <> N'Accounts, GST, inventory and banking: Tally-style vouchers, fully by keyboard.');
GO

PRINT 'ACCOUNTS is now called Finance (not released: release it in the platform console when ready).';
GO
