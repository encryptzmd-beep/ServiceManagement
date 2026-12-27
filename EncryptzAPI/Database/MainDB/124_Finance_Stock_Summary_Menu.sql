/* =============================================================================
   MainDB · 124 · Menu entries of Finance › Reports › Stock Summary, for user rights
   The stock report (ProjectDB 102). As script 123 did, this adds rights an administrator ticks in Users & Roles:

     Finance (group)   Stock Summary   (/finance/reports/stock-summary)         View opens the page
                       Stock Value     (/finance/reports/stock-summary/value)   View shows the cost and value columns;
                                                                                 without it only quantities are sent

   ADDS
     dbo.MenuItems          the two entries (under the Finance group of script 88)
     dbo.RoleMenuAccess     Admin and CompanyAdmin: full rights on them
     dbo.SubscriptionMenus  an open Finance subscription that already lists its screens gets them too
     dbo.PlatformSettings   FinanceStockCosting = 0 (the background run that works out stock costs is off; the
                            report works out what it needs itself when it is opened)

   ACCESS: nobody else has the right until an administrator ticks it in Users & Roles.
   The tenant admin always may. No existing row is changed or removed.

   Run in the SaaS main database AFTER 123. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.MenuItems') IS NULL
   OR OBJECT_ID('dbo.RoleMenuAccess') IS NULL OR OBJECT_ID('dbo.Modules') IS NULL
   OR COL_LENGTH('dbo.MenuItems', 'AppModuleId') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (scripts 21 and 32 run) before running this script. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

DECLARE @Fin INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = 'ACCOUNTS');

IF @Fin IS NULL
BEGIN
    RAISERROR('The ACCOUNTS (Finance) application was not found. Nothing was changed.', 16, 1);
    RETURN;
END

DECLARE @Items TABLE (ItemPath NVARCHAR(300) PRIMARY KEY, ItemName NVARCHAR(150), Icon NVARCHAR(100), SortOrder INT);
INSERT INTO @Items VALUES
    (N'/finance/reports/stock-summary', N'Finance Stock Summary', N'inventory_2', 62),
    (N'/finance/reports/stock-summary/value', N'Finance Stock Value', N'payments', 63);

BEGIN TRANSACTION;

/* the group (no page of its own) */
INSERT INTO dbo.MenuItems (MenuName, MenuPath, Icon, ParentMenuId, SortOrder, IsActive, AppModuleId)
SELECT N'Finance', NULL, N'account_balance', NULL, 90, 1, @Fin
WHERE NOT EXISTS (SELECT 1 FROM dbo.MenuItems m WHERE m.ParentMenuId IS NULL AND m.AppModuleId = @Fin AND m.MenuPath IS NULL);

DECLARE @Group INT = (SELECT TOP (1) MenuId FROM dbo.MenuItems WHERE ParentMenuId IS NULL AND AppModuleId = @Fin AND MenuPath IS NULL ORDER BY MenuId);

/* the pages */
INSERT INTO dbo.MenuItems (MenuName, MenuPath, Icon, ParentMenuId, SortOrder, IsActive, AppModuleId)
SELECT i.ItemName, i.ItemPath, i.Icon, @Group, i.SortOrder, 1, @Fin
FROM @Items i
WHERE NOT EXISTS (SELECT 1 FROM dbo.MenuItems m WHERE m.MenuPath = i.ItemPath);

/* the tenant administrators: everything */
INSERT INTO dbo.RoleMenuAccess (RoleId, MenuId, CanView, CanCreate, CanEdit, CanDelete)
SELECT r.RoleId, m.MenuId, 1,
       CASE WHEN m.MenuPath IS NULL THEN 0 ELSE 1 END,
       CASE WHEN m.MenuPath IS NULL THEN 0 ELSE 1 END,
       CASE WHEN m.MenuPath IS NULL THEN 0 ELSE 1 END
FROM dbo.Roles r
INNER JOIN dbo.MenuItems m ON m.AppModuleId = @Fin AND m.IsActive = 1
WHERE r.RoleName IN ('Admin', 'CompanyAdmin')
  AND (m.MenuPath IN (SELECT ItemPath FROM @Items) OR m.MenuId = @Group)
  AND NOT EXISTS (SELECT 1 FROM dbo.RoleMenuAccess x WHERE x.RoleId = r.RoleId AND x.MenuId = m.MenuId);

/* a Finance subscription that lists its screens keeps the pages it could already open */
IF OBJECT_ID('dbo.SubscriptionMenus') IS NOT NULL AND OBJECT_ID('dbo.CompanySubscriptions') IS NOT NULL
BEGIN
    INSERT INTO dbo.SubscriptionMenus (SubscriptionId, MenuId, Source)
    SELECT s.SubscriptionId, m.MenuId, N'Plan'
    FROM dbo.CompanySubscriptions s
    INNER JOIN dbo.MenuItems m ON m.AppModuleId = @Fin AND (m.MenuPath IN (SELECT ItemPath FROM @Items) OR m.MenuId = @Group)
    WHERE s.ModuleId = @Fin AND s.State <> N'Cancelled'
      AND EXISTS (SELECT 1 FROM dbo.SubscriptionMenus y WHERE y.SubscriptionId = s.SubscriptionId)
      AND NOT EXISTS (SELECT 1 FROM dbo.SubscriptionMenus x WHERE x.SubscriptionId = s.SubscriptionId AND x.MenuId = m.MenuId);
END

IF OBJECT_ID('dbo.PlatformSettings') IS NOT NULL
    INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
    SELECT N'FinanceStockCosting', N'0'
    WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings WHERE SettingKey = N'FinanceStockCosting');

COMMIT TRANSACTION;

PRINT 'Finance has menu entries for the Stock Summary and the Stock Value: tick them in Users & Roles.';
GO

SET NOEXEC OFF;
GO
