/* =============================================================================
   MainDB · 44 · Pending Invoices in the Sales menu
   -----------------------------------------------------------------------------
   ADDS in the Sales module, after Sales Orders:
     Pending Invoices (/sales/pending-invoices): every sales order that has no invoice PDF
     attached yet; the invoice is attached on the same screen, and the order leaves the list.

   ACCESS: every role (platform and company roles) gets the View and Edit it has on
   Sales Orders, so whoever can attach an invoice on a sales order sees the list. Nobody
   gets more than before. Log in again to see the entry.

   Run in the SaaS main database AFTER 38_Module_Rearrange.sql. Needs ProjectDB script
   49_Pending_Invoices.sql in the company databases. SAFE TO RE-RUN: the entry is made once,
   rights are only added where missing.

   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.MenuItems') IS NULL OR OBJECT_ID('dbo.RoleMenuAccess') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

DECLARE @OrdersId INT;
SELECT TOP 1 @OrdersId = MenuId FROM dbo.MenuItems
WHERE LOWER(LTRIM(RTRIM(MenuPath))) IN (N'sales/orders', N'/sales/orders')
ORDER BY IsActive DESC, MenuId;

IF @OrdersId IS NULL
BEGIN
    RAISERROR('Run MainDB/12_Sales_Menus.sql first. Nothing was changed.', 16, 1);
    RETURN;
END

BEGIN TRANSACTION;

IF NOT EXISTS (SELECT 1 FROM dbo.MenuItems WHERE LOWER(LTRIM(RTRIM(MenuPath))) IN (N'/sales/pending-invoices', N'sales/pending-invoices'))
    INSERT INTO dbo.MenuItems (MenuName, MenuPath, Icon, ParentMenuId, SortOrder, IsActive)
    SELECT N'Pending Invoices', N'/sales/pending-invoices', N'pending_actions', o.ParentMenuId, o.SortOrder + 5, 1
    FROM dbo.MenuItems o WHERE o.MenuId = @OrdersId;

DECLARE @MenuId INT = (SELECT TOP 1 MenuId FROM dbo.MenuItems
                       WHERE LOWER(LTRIM(RTRIM(MenuPath))) IN (N'/sales/pending-invoices', N'sales/pending-invoices') ORDER BY MenuId);

/* the screen belongs to the module of Sales Orders */
IF COL_LENGTH('dbo.MenuItems', 'AppModuleId') IS NOT NULL
    EXEC sp_executesql N'
        UPDATE m SET AppModuleId = o.AppModuleId
        FROM dbo.MenuItems m
        CROSS JOIN (SELECT AppModuleId FROM dbo.MenuItems WHERE MenuId = @OrdersId) o
        WHERE m.MenuId = @MenuId AND ISNULL(m.AppModuleId, -1) <> ISNULL(o.AppModuleId, -1);',
        N'@OrdersId INT, @MenuId INT', @OrdersId = @OrdersId, @MenuId = @MenuId;

IF COL_LENGTH('dbo.MenuItems', 'Module') IS NOT NULL
    EXEC sp_executesql N'
        UPDATE m SET Module = o.Module
        FROM dbo.MenuItems m
        CROSS JOIN (SELECT Module FROM dbo.MenuItems WHERE MenuId = @OrdersId) o
        WHERE m.MenuId = @MenuId AND ISNULL(m.Module, N'''') <> ISNULL(o.Module, N'''');',
        N'@OrdersId INT, @MenuId INT', @OrdersId = @OrdersId, @MenuId = @MenuId;

/* the View and Edit of Sales Orders, where the role has none on the new entry yet */
INSERT INTO dbo.RoleMenuAccess (RoleId, MenuId, CanView, CanCreate, CanEdit, CanDelete)
SELECT a.RoleId, @MenuId, a.CanView, 0, a.CanEdit, 0
FROM dbo.RoleMenuAccess a
WHERE a.MenuId = @OrdersId
  AND NOT EXISTS (SELECT 1 FROM dbo.RoleMenuAccess x WHERE x.RoleId = a.RoleId AND x.MenuId = @MenuId);

IF OBJECT_ID('dbo.CompanyRoleMenuAccess') IS NOT NULL
    EXEC sp_executesql N'
        INSERT INTO dbo.CompanyRoleMenuAccess (CompanyRoleId, MenuId, CanView, CanCreate, CanEdit, CanDelete)
        SELECT a.CompanyRoleId, @MenuId, a.CanView, 0, a.CanEdit, 0
        FROM dbo.CompanyRoleMenuAccess a
        WHERE a.MenuId = @OrdersId
          AND NOT EXISTS (SELECT 1 FROM dbo.CompanyRoleMenuAccess x WHERE x.CompanyRoleId = a.CompanyRoleId AND x.MenuId = @MenuId);',
        N'@OrdersId INT, @MenuId INT', @OrdersId = @OrdersId, @MenuId = @MenuId;

COMMIT TRANSACTION;
PRINT 'Pending Invoices menu is in place. Log in again to see it.';
GO
