/* =============================================================================
   MainDB · 88 · Menu entries of Finance, for user rights
   -----------------------------------------------------------------------------
   Finance draws its menu in the application (like CRM), so it had no rows in
   dbo.MenuItems and an administrator had nothing to tick. This adds the pages that
   are built, so an accountant can be given the right to add and change them:

     Finance (group)   Groups (/finance/masters/groups), Ledgers (/finance/masters/ledgers)

   A save of a group or ledger is then checked against these rights (MenuRightFilter):
   a new one needs Create, a change or a deactivation needs Edit. Reading needs nothing
   more than the Finance application. Finance Settings stays for the owner only.

   ADDS
     dbo.MenuItems          the group and the two pages (lowest tier: Basic, as every menu)
     dbo.RoleMenuAccess     Admin and CompanyAdmin: full rights on them (as scripts 35 and 87)
     dbo.sp_Company_GetUsersForSync  also mirrors the users who have Finance (it works in the
                            company database), so an accountant with Finance only can open it
     dbo.SubscriptionMenus  an open Finance subscription that already lists its screens gets
                            the two pages too, so a tenant on a plan keeps what it had

   ACCESS: nobody else has the rights until an administrator ticks them in Users & Roles.
   The tenant admin always may. No existing row is changed or removed.

   Run in the SaaS main database AFTER 38, 66, 75 and 76. SAFE TO RE-RUN.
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
    (N'/finance/masters/groups',  N'Finance Groups',  N'account_tree', 1),
    (N'/finance/masters/ledgers', N'Finance Ledgers', N'list_alt',     2);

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

COMMIT TRANSACTION;

PRINT 'Finance has menu entries for Groups and Ledgers: tick them in Users & Roles to let an accountant change them.';
GO

/* -----------------------------------------------------------------------------
   The users the company database mirrors (as script 38) now include those who have
   Finance: it works in the company database, so an accountant with Finance only
   must be copied there to open it.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Company_GetUsersForSync
    @CompanyId INT,
    @UserId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @MirrorOn BIT = 0;

    DECLARE @Users TABLE
    (
        UserId        INT           NOT NULL,
        FullName      NVARCHAR(200) NULL,
        Email         NVARCHAR(256) NULL,
        MobileNumber  NVARCHAR(20)  NULL,
        RoleInCompany NVARCHAR(100) NULL
    );

    BEGIN TRANSACTION;

    SELECT @MirrorOn = 1
    FROM dbo.CompanyModules cm WITH (HOLDLOCK)
    INNER JOIN dbo.Modules m WITH (HOLDLOCK) ON m.ModuleId = cm.ModuleId
    WHERE cm.CompanyId = @CompanyId
      AND cm.IsEnabled = 1
      AND m.ModuleKey IN ('SERVICE', 'CRM', 'SALES', 'SUPPLYCHAIN', 'ACCOUNTS')
      AND m.IsActive = 1;

    IF @MirrorOn = 1
        INSERT INTO @Users (UserId, FullName, Email, MobileNumber, RoleInCompany)
        SELECT u.UserId, u.FullName, u.Email, u.MobileNumber, cu.RoleInCompany
        FROM dbo.CompanyUsers cu
        INNER JOIN dbo.Users u ON u.UserId = cu.UserId AND u.IsActive = 1
        WHERE cu.CompanyId = @CompanyId
          AND cu.IsActive = 1
          AND (@UserId IS NULL OR u.UserId = @UserId)
          AND (   LTRIM(RTRIM(cu.RoleInCompany)) IN ('Admin', 'CompanyAdmin')
               OR EXISTS (SELECT 1
                          FROM dbo.UserModuleAccess uma
                          INNER JOIN dbo.Modules m ON m.ModuleId = uma.ModuleId
                          WHERE uma.CompanyId = cu.CompanyId AND uma.UserId = cu.UserId
                            AND m.ModuleKey IN ('SERVICE', 'CRM', 'SALES', 'SUPPLYCHAIN', 'ACCOUNTS') AND m.IsActive = 1));

    COMMIT TRANSACTION;

    SELECT c.CompanyId, c.TenantKey, c.TenantScopeId
    FROM dbo.Companies c
    WHERE c.CompanyId = @CompanyId
      AND c.IsActive = 1
      AND c.ProvisionStatus = 'Ready'
      AND @MirrorOn = 1;

    SELECT UserId, FullName, Email, MobileNumber, RoleInCompany
    FROM @Users
    ORDER BY UserId;
END
GO


SET NOEXEC OFF;
GO
