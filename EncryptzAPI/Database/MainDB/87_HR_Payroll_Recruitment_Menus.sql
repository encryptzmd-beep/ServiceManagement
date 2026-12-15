/* =============================================================================
   MainDB · 87 · HR & Payroll: its name and the menu entries of recruitment
   -----------------------------------------------------------------------------
   The application Payroll (key PAYROLL) becomes "HR & Payroll". A company hires its
   own staff there: the same job postings, candidates and messages as Job Consultancy,
   but its jobs show on Job Portal as "Direct employer" (PersonalDB 30).

   ADDS
     dbo.Modules          PAYROLL: name "HR & Payroll", a new description, only while
                          it still has the name of script 21 (a name the platform
                          administrator gave it is kept)
     dbo.MenuItems        group "HR & Payroll" with Recruitment dashboard, Job Postings,
                          Candidates and Messages (/hr/...), for user rights
     dbo.RoleMenuAccess   Admin and CompanyAdmin: full rights on them (as script 35)

   The other menus of HR & Payroll (Employees, Attendance, Payroll run, ...) have no
   page yet: they are drawn by the application and get rows when their pages are made.

   LIVE CLIENTS: HR & Payroll is not released (IsReleased = 0): nobody sees any of this
   until the platform administrator releases it and a tenant subscribes.

   Run in the SaaS main database AFTER 21, 32 and 35. SAFE TO RE-RUN.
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

DECLARE @Hr INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = 'PAYROLL');

IF @Hr IS NULL
BEGIN
    RAISERROR('The PAYROLL application was not found. Nothing was changed.', 16, 1);
    RETURN;
END

DECLARE @Items TABLE (ItemPath NVARCHAR(300) PRIMARY KEY, ItemName NVARCHAR(150), Icon NVARCHAR(100), SortOrder INT);
INSERT INTO @Items VALUES
    (N'/hr/dashboard',  N'Recruitment Dashboard', N'dashboard',           1),
    (N'/hr/postings',   N'HR Job Postings',       N'work_outline',        2),
    (N'/hr/candidates', N'HR Candidates',         N'groups',              3),
    (N'/hr/messages',   N'HR Messages',           N'chat_bubble_outline', 4);

BEGIN TRANSACTION;

UPDATE dbo.Modules
SET ModuleName = N'HR & Payroll', Description = N'Hiring, employees, attendance, leave and salaries.'
WHERE ModuleId = @Hr AND ModuleName = N'Payroll';

/* the group (no page of its own) */
INSERT INTO dbo.MenuItems (MenuName, MenuPath, Icon, ParentMenuId, SortOrder, IsActive, AppModuleId)
SELECT N'HR & Payroll', NULL, N'badge', NULL, 86, 1, @Hr
WHERE NOT EXISTS (SELECT 1 FROM dbo.MenuItems m WHERE m.ParentMenuId IS NULL AND m.AppModuleId = @Hr AND m.MenuPath IS NULL);

DECLARE @Group INT = (SELECT TOP (1) MenuId FROM dbo.MenuItems WHERE ParentMenuId IS NULL AND AppModuleId = @Hr AND MenuPath IS NULL ORDER BY MenuId);

/* the pages */
INSERT INTO dbo.MenuItems (MenuName, MenuPath, Icon, ParentMenuId, SortOrder, IsActive, AppModuleId)
SELECT i.ItemName, i.ItemPath, i.Icon, @Group, i.SortOrder, 1, @Hr
FROM @Items i
WHERE NOT EXISTS (SELECT 1 FROM dbo.MenuItems m WHERE m.MenuPath = i.ItemPath);

/* the tenant administrators: everything */
INSERT INTO dbo.RoleMenuAccess (RoleId, MenuId, CanView, CanCreate, CanEdit, CanDelete)
SELECT r.RoleId, m.MenuId, 1,
       CASE WHEN m.MenuPath IS NULL THEN 0 ELSE 1 END,
       CASE WHEN m.MenuPath IS NULL THEN 0 ELSE 1 END,
       CASE WHEN m.MenuPath IS NULL THEN 0 ELSE 1 END
FROM dbo.Roles r
INNER JOIN dbo.MenuItems m ON m.AppModuleId = @Hr AND m.IsActive = 1
WHERE r.RoleName IN ('Admin', 'CompanyAdmin')
  AND (m.MenuPath IN (SELECT ItemPath FROM @Items) OR m.MenuId = @Group)
  AND NOT EXISTS (SELECT 1 FROM dbo.RoleMenuAccess x WHERE x.RoleId = r.RoleId AND x.MenuId = m.MenuId);

COMMIT TRANSACTION;

PRINT 'HR & Payroll has its name and its recruitment menu entries.';
GO
SET NOEXEC OFF;
GO
