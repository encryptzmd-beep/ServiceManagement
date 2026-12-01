/* =============================================================================
   MainDB · 39 · Back to the modules as they were before script 38
   -----------------------------------------------------------------------------
   Run ONLY to go back, in the same release as the old API and UI (git tag
   backup/before-module-rearrange-2026-12-01). Back up the main database first.

   Puts back, from the dbo.Bak38_* tables: the module names and order, every menu row
   38 moved (path, group, module, order) and the two procedures. Removes SALES,
   SUPPLYCHAIN and PROJECTS with their subscriptions and grants, and the menu rows 38
   added. Users, roles, rights and companies made since then stay. A company role or
   member that was given ONLY Sales or Supply Chain since then has no module left:
   the list at the end names them; give them Service again in Users & Roles.

   The Bak38_* tables are kept. Script 38 can be run again afterwards.
   No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.Companies') IS NULL OR OBJECT_ID('dbo.MenuItems') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

IF OBJECT_ID('dbo.Bak38_State') IS NULL
BEGIN
    RAISERROR('Script 38 was not run in this database. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.Bak38_State WHERE Applied = 1)
BEGIN
    RAISERROR('Script 38 is not applied (already rolled back?). Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

BEGIN TRANSACTION;

DECLARE @New TABLE (ModuleId INT PRIMARY KEY);
INSERT INTO @New SELECT ModuleId FROM dbo.Modules WHERE ModuleKey IN ('SALES', 'SUPPLYCHAIN', 'PROJECTS')
    AND ModuleId NOT IN (SELECT ModuleId FROM dbo.Bak38_Modules);

DECLARE @Service INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = 'SERVICE');

/* menus */
UPDATE m
SET MenuName = b.MenuName, MenuPath = b.MenuPath, Icon = b.Icon, ParentMenuId = b.ParentMenuId,
    SortOrder = b.SortOrder, IsActive = b.IsActive, AppModuleId = b.AppModuleId
FROM dbo.MenuItems m
INNER JOIN dbo.Bak38_MenuItems b ON b.MenuId = m.MenuId;

DELETE a FROM dbo.RoleMenuAccess a INNER JOIN dbo.Bak38_AddedMenus x ON x.MenuId = a.MenuId;
DELETE a FROM dbo.CompanyRoleMenuAccess a INNER JOIN dbo.Bak38_AddedMenus x ON x.MenuId = a.MenuId;
-- a menu row somebody added since then under a group of 38 becomes a main entry of Service
UPDATE m SET ParentMenuId = NULL
FROM dbo.MenuItems m INNER JOIN dbo.Bak38_AddedMenus x ON x.MenuId = m.ParentMenuId;
DELETE m FROM dbo.MenuItems m INNER JOIN dbo.Bak38_AddedMenus x ON x.MenuId = m.MenuId;
UPDATE dbo.MenuItems SET AppModuleId = @Service WHERE AppModuleId IN (SELECT ModuleId FROM @New);

/* who is left without a module (read before the grants go) */
DECLARE @Left TABLE (Kind NVARCHAR(20), CompanyId INT, Name NVARCHAR(200));
INSERT INTO @Left
SELECT N'Company role', r.CompanyId, r.RoleName FROM dbo.CompanyRoles r
WHERE r.IsActive = 1
  AND EXISTS (SELECT 1 FROM dbo.CompanyRoleModules x WHERE x.CompanyRoleId = r.CompanyRoleId AND x.ModuleId IN (SELECT ModuleId FROM @New))
  AND NOT EXISTS (SELECT 1 FROM dbo.CompanyRoleModules x WHERE x.CompanyRoleId = r.CompanyRoleId AND x.ModuleId NOT IN (SELECT ModuleId FROM @New));
INSERT INTO @Left
SELECT DISTINCT N'Member', a.CompanyId, u.FullName FROM dbo.UserModuleAccess a INNER JOIN dbo.Users u ON u.UserId = a.UserId
WHERE a.ModuleId IN (SELECT ModuleId FROM @New)
  AND NOT EXISTS (SELECT 1 FROM dbo.UserModuleAccess x WHERE x.CompanyId = a.CompanyId AND x.UserId = a.UserId AND x.ModuleId NOT IN (SELECT ModuleId FROM @New));

/* modules and access */
DELETE FROM dbo.CompanyRoleModules WHERE ModuleId IN (SELECT ModuleId FROM @New);
DELETE FROM dbo.UserModuleAccess   WHERE ModuleId IN (SELECT ModuleId FROM @New);
DELETE FROM dbo.CompanyModules     WHERE ModuleId IN (SELECT ModuleId FROM @New);
DELETE FROM dbo.Modules            WHERE ModuleId IN (SELECT ModuleId FROM @New);

UPDATE m SET ModuleName = b.ModuleName, Description = b.Description, Icon = b.Icon, SortOrder = b.SortOrder
FROM dbo.Modules m INNER JOIN dbo.Bak38_Modules b ON b.ModuleId = m.ModuleId;

/* procedures */
DECLARE @Name SYSNAME, @Sql NVARCHAR(MAX);
DECLARE procs CURSOR LOCAL FAST_FORWARD FOR SELECT ProcedureName, Definition FROM dbo.Bak38_Procedures WHERE Definition IS NOT NULL;
OPEN procs; FETCH NEXT FROM procs INTO @Name, @Sql;
WHILE @@FETCH_STATUS = 0
BEGIN
    IF OBJECT_ID(N'dbo.' + @Name) IS NOT NULL EXEC (N'DROP PROCEDURE dbo.' + @Name);
    EXEC sp_executesql @Sql;
    FETCH NEXT FROM procs INTO @Name, @Sql;
END
CLOSE procs; DEALLOCATE procs;

DELETE FROM dbo.Bak38_State;
INSERT INTO dbo.Bak38_State (Applied, ChangedAt) VALUES (0, GETDATE());

COMMIT TRANSACTION;

SELECT l.Kind, c.CompanyName, l.Name FROM @Left l INNER JOIN dbo.Companies c ON c.CompanyId = l.CompanyId ORDER BY c.CompanyName, l.Kind, l.Name;
PRINT 'The modules are as they were before script 38. Deploy the old API and UI, and log in again.';
GO
SET NOEXEC OFF;
GO
