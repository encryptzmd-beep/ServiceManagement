/* =============================================================================
   MainDB · 38 · Modules rearranged: CRM, Sales, Supply Chain, Operations
   -----------------------------------------------------------------------------
   Back up the main database first and rehearse on a copy. Run it in the same release
   as the API and UI of the branch module-rearrange: the old API does not know the new
   modules, and the new API does not serve the Sales pages to the old one.

   Run in the SaaS main database AFTER 21, 32, 33, 34, 35 and 37. SAFE TO RE-RUN: the
   data is changed once; a later run only re-creates the two procedures. Run it again
   every time script 14, 19, 20 or 33 is run again.

   TO GO BACK: 39_Module_Rearrange_Rollback.sql, with the old API and UI. The old
   rows and procedures are kept in the dbo.Bak38_* tables.

   CHANGES
     Modules       SALES and SUPPLYCHAIN (new), PROJECTS (coming soon), Service Management
                   is called Operations (its key stays SERVICE)
     MenuItems     the pages move to their module and group; the ids stay, so the rights
                   ticked on them keep working. New: Sales Settings, Quotation Register
     Access        companies with Service get Sales and Supply Chain, companies with CRM
                   get Sales; members and company roles get the module of the pages they had
     Procedures    sp_Company_Create            a new company also gets Sales and Supply Chain
                   sp_Company_GetUsersForSync   also mirrors members of the two new modules

   No USE statement on purpose. Log in again to see the new menus.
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

IF OBJECT_ID('dbo.MenuItems') IS NOT NULL
   AND (   COL_LENGTH('dbo.Modules', 'IsReleased') IS NULL
        OR COL_LENGTH('dbo.MenuItems', 'AppModuleId') IS NULL
        OR OBJECT_ID('dbo.CompanyRoleMenuAccess') IS NULL
        OR NOT EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleKey = 'SERVICE')
        OR NOT EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleKey = 'CRM')
        OR NOT EXISTS (SELECT 1 FROM dbo.MenuItems WHERE LOWER(CASE WHEN LEFT(LTRIM(RTRIM(ISNULL(MenuPath, ''))), 1) = '/' THEN STUFF(LTRIM(RTRIM(MenuPath)), 1, 1, '') ELSE LTRIM(RTRIM(ISNULL(MenuPath, ''))) END) = 'sales/orders')
        OR NOT EXISTS (SELECT 1 FROM dbo.MenuItems WHERE LOWER(CASE WHEN LEFT(LTRIM(RTRIM(ISNULL(MenuPath, ''))), 1) = '/' THEN STUFF(LTRIM(RTRIM(MenuPath)), 1, 1, '') ELSE LTRIM(RTRIM(ISNULL(MenuPath, ''))) END) = 'sales/customers')
        OR (    NOT EXISTS (SELECT 1 FROM dbo.MenuItems WHERE LOWER(CASE WHEN LEFT(LTRIM(RTRIM(ISNULL(MenuPath, ''))), 1) = '/' THEN STUFF(LTRIM(RTRIM(MenuPath)), 1, 1, '') ELSE LTRIM(RTRIM(ISNULL(MenuPath, ''))) END) = 'crm/quotations')
            AND NOT EXISTS (SELECT 1 FROM dbo.MenuItems WHERE LOWER(CASE WHEN LEFT(LTRIM(RTRIM(ISNULL(MenuPath, ''))), 1) = '/' THEN STUFF(LTRIM(RTRIM(MenuPath)), 1, 1, '') ELSE LTRIM(RTRIM(ISNULL(MenuPath, ''))) END) = 'sales/quotations')))
BEGIN
    RAISERROR('Run scripts 12, 21, 32, 33, 34, 35 and 37 first. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

IF OBJECT_ID('dbo.Bak38_State') IS NULL
   AND EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleKey IN ('SALES', 'SUPPLYCHAIN'))
BEGIN
    RAISERROR('A module with the key SALES or SUPPLYCHAIN exists already and was not made by this script. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The old setup is kept (once; again after a rollback)
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.Bak38_State') IS NULL
    CREATE TABLE dbo.Bak38_State (Applied BIT NOT NULL, ChangedAt DATETIME NOT NULL);
GO

IF NOT EXISTS (SELECT 1 FROM dbo.Bak38_State WHERE Applied = 1)
BEGIN
    BEGIN TRANSACTION;

    DROP TABLE IF EXISTS dbo.Bak38_Modules, dbo.Bak38_CompanyModules, dbo.Bak38_UserModuleAccess, dbo.Bak38_MenuItems,
        dbo.Bak38_RoleMenuAccess, dbo.Bak38_CompanyRoleModules, dbo.Bak38_CompanyRoleMenuAccess, dbo.Bak38_Procedures, dbo.Bak38_AddedMenus;

    SELECT * INTO dbo.Bak38_Modules               FROM dbo.Modules;
    SELECT * INTO dbo.Bak38_CompanyModules        FROM dbo.CompanyModules;
    SELECT * INTO dbo.Bak38_UserModuleAccess      FROM dbo.UserModuleAccess;
    SELECT * INTO dbo.Bak38_MenuItems             FROM dbo.MenuItems;
    SELECT * INTO dbo.Bak38_RoleMenuAccess        FROM dbo.RoleMenuAccess;
    SELECT * INTO dbo.Bak38_CompanyRoleModules    FROM dbo.CompanyRoleModules;
    SELECT * INTO dbo.Bak38_CompanyRoleMenuAccess FROM dbo.CompanyRoleMenuAccess;
    CREATE TABLE dbo.Bak38_AddedMenus (MenuId INT NOT NULL PRIMARY KEY);

    SELECT p.name AS ProcedureName, OBJECT_DEFINITION(p.object_id) AS Definition
    INTO dbo.Bak38_Procedures
    FROM sys.procedures p
    WHERE p.schema_id = SCHEMA_ID('dbo') AND p.name IN ('sp_Company_Create', 'sp_Company_GetUsersForSync');

    COMMIT TRANSACTION;
END
GO

/* -----------------------------------------------------------------------------
   2. Modules, menus and access (once)
   ----------------------------------------------------------------------------- */
IF EXISTS (SELECT 1 FROM dbo.Bak38_State WHERE Applied = 1)
    PRINT 'The modules are rearranged already: only the procedures are re-created.';
ELSE
BEGIN
    BEGIN TRANSACTION;

    INSERT INTO dbo.Modules (ModuleKey, ModuleName, Description, Icon, SortOrder, AppType, IsReleased)
    SELECT v.ModuleKey, v.ModuleName, v.Description, v.Icon, 0, N'Commercial', v.IsReleased
    FROM (VALUES
        (N'SALES',       N'Sales',        N'bar_chart',   1, N'Quotations, sales orders and billing.'),
        (N'SUPPLYCHAIN', N'Supply Chain', N'inventory_2', 1, N'Despatch, products and spare parts.'),
        (N'PROJECTS',    N'Projects',     N'engineering', 0, N'Projects, tasks and progress.')
    ) v (ModuleKey, ModuleName, Icon, IsReleased, Description)
    WHERE NOT EXISTS (SELECT 1 FROM dbo.Modules m WHERE m.ModuleKey = v.ModuleKey);

    UPDATE dbo.Modules SET ModuleName = N'Operations', Icon = N'settings', Description = N'Service, complaints, technicians and warranty.' WHERE ModuleKey = N'SERVICE';
    UPDATE dbo.Modules SET Icon = N'groups', Description = N'Leads, customers and relationship management.' WHERE ModuleKey = N'CRM';
    UPDATE dbo.Modules SET Icon = N'layers' WHERE ModuleKey = N'INVENTORY';

    UPDATE m SET SortOrder = v.SortOrder
    FROM dbo.Modules m
    INNER JOIN (VALUES (N'CRM', 1), (N'SALES', 2), (N'SUPPLYCHAIN', 3), (N'SERVICE', 4), (N'JOBCONSULTANCY', 5),
                       (N'ACCOUNTS', 6), (N'INVENTORY', 7), (N'PAYROLL', 8), (N'PROJECTS', 9), (N'SCHOOL', 10)) v (ModuleKey, SortOrder)
            ON v.ModuleKey = m.ModuleKey;

    DECLARE @Crm INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = 'CRM'),
            @Sales INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = 'SALES'),
            @Supply INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = 'SUPPLYCHAIN'),
            @Service INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = 'SERVICE');

    /* ---- menus ---- */
    DECLARE @Groups TABLE (ModuleId INT, GroupName NVARCHAR(150), Icon NVARCHAR(100), SortOrder INT, MenuId INT NULL, PRIMARY KEY (ModuleId, GroupName));
    INSERT INTO @Groups (ModuleId, GroupName, Icon, SortOrder) VALUES
        (@Sales,   N'Reports',    N'assessment',     40),
        (@Supply,  N'Despatch',   N'local_shipping', 10),
        (@Supply,  N'Items',      N'inventory_2',    20),
        (@Supply,  N'Reports',    N'assessment',     30),
        (@Service, N'Complaints', N'report_problem', 10),
        (@Service, N'Jobs',       N'engineering',    20),
        (@Service, N'Schedule',   N'calendar_today', 30),
        (@Service, N'Parts',      N'construction',   40),
        (@Service, N'Warranty',   N'verified_user',  50),
        (@Service, N'Tracking',   N'location_on',    60),
        (@Service, N'Reports',    N'assessment',     70),
        (@Service, N'Settings',   N'settings',       80);

    -- GroupName NULL = a main entry; ItemName / NewPath NULL = as it is
    DECLARE @Layout TABLE (ItemPath NVARCHAR(300) PRIMARY KEY, ModuleId INT, GroupName NVARCHAR(150) NULL, SortOrder INT, ItemName NVARCHAR(150) NULL, NewPath NVARCHAR(300) NULL);
    INSERT INTO @Layout (ItemPath, ModuleId, GroupName, SortOrder, ItemName, NewPath) VALUES
        (N'crm/quotations',             @Sales,   NULL,          10, N'Quotations',   N'/sales/quotations'),
        (N'sales/orders',               @Sales,   NULL,          20, N'Sales Orders', NULL),
        (N'sales/customers',            @Sales,   NULL,          30, N'Customers',    NULL),
        (N'sales/reports/register',     @Sales,   N'Reports',    1,  NULL, NULL),
        (N'sales/reports/customers',    @Sales,   N'Reports',    2,  NULL, NULL),
        (N'sales/reports/gst',          @Sales,   N'Reports',    3,  NULL, NULL),

        (N'sales/despatch',             @Supply,  N'Despatch',   1,  N'All Despatches', NULL),
        (N'sales/reports/pending',      @Supply,  N'Despatch',   2,  NULL, NULL),
        (N'products',                   @Supply,  N'Items',      1,  NULL, NULL),
        (N'spare-parts',                @Supply,  N'Items',      2,  NULL, NULL),
        (N'sales/reports/despatch',     @Supply,  N'Reports',    1,  NULL, NULL),
        (N'sales/reports/modes',        @Supply,  N'Reports',    2,  NULL, NULL),

        (N'complaints/dashboard',       @Service, N'Complaints', 1,  NULL, NULL),
        (N'complaints/list',            @Service, N'Complaints', 2,  NULL, NULL),
        (N'technicians/work-orders',    @Service, N'Jobs',       1,  NULL, NULL),
        (N'complaints/assign',          @Service, N'Jobs',       2,  NULL, NULL),
        (N'technicians/list',           @Service, N'Jobs',       3,  NULL, NULL),
        (N'schedule/daily',             @Service, N'Schedule',   1,  NULL, NULL),
        (N'schedule/conflicts',         @Service, N'Schedule',   2,  NULL, NULL),
        (N'technicians/spare-requests', @Service, N'Parts',      1,  NULL, NULL),
        (N'technicians/repair-parts',   @Service, N'Parts',      2,  NULL, NULL),
        (N'sales/warranty',             @Service, N'Warranty',   1,  NULL, NULL),
        (N'complaints/warranty',        @Service, N'Warranty',   2,  NULL, NULL),
        (N'tracking/attendance',        @Service, N'Tracking',   1,  NULL, NULL),
        (N'tracking/geo',               @Service, N'Tracking',   2,  NULL, NULL),
        (N'tracking/travel',            @Service, N'Tracking',   3,  NULL, NULL),
        (N'reports/complaints',         @Service, N'Reports',    1,  NULL, NULL),
        (N'reports/sla',                @Service, N'Reports',    2,  NULL, NULL),
        (N'reports/productivity',       @Service, N'Reports',    3,  NULL, NULL),
        (N'reports/attendance',         @Service, N'Reports',    4,  NULL, NULL),
        (N'settings/payments',          @Service, N'Reports',    5,  NULL, NULL),
        (N'settings/general',           @Service, N'Settings',   1,  NULL, NULL);

    DECLARE @Menus TABLE (MenuId INT PRIMARY KEY, NormPath NVARCHAR(300), MenuName NVARCHAR(150), ParentMenuId INT NULL, AppModuleId INT NULL, IsActive BIT);
    INSERT INTO @Menus
    SELECT MenuId, LOWER(CASE WHEN LEFT(LTRIM(RTRIM(ISNULL(MenuPath, ''))), 1) = '/' THEN STUFF(LTRIM(RTRIM(MenuPath)), 1, 1, '') ELSE LTRIM(RTRIM(ISNULL(MenuPath, ''))) END), MenuName, ParentMenuId, AppModuleId, IsActive FROM dbo.MenuItems;

    -- a group row: top level, with the name, and not itself one of the screens (Technicians)
    UPDATE g SET MenuId = pick.MenuId
    FROM @Groups g
    CROSS APPLY (SELECT TOP 1 m.MenuId FROM @Menus m
                 WHERE m.MenuName = g.GroupName AND m.ParentMenuId IS NULL AND m.AppModuleId = g.ModuleId
                   AND m.NormPath NOT IN (SELECT ItemPath FROM @Layout)
                 ORDER BY m.IsActive DESC, m.MenuId) pick;

    DECLARE @GModule INT, @GName NVARCHAR(150), @GIcon NVARCHAR(100), @GSort INT, @GId INT;
    DECLARE grp CURSOR LOCAL FAST_FORWARD FOR SELECT ModuleId, GroupName, Icon, SortOrder FROM @Groups WHERE MenuId IS NULL;
    OPEN grp; FETCH NEXT FROM grp INTO @GModule, @GName, @GIcon, @GSort;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        INSERT INTO dbo.MenuItems (MenuName, MenuPath, Icon, ParentMenuId, SortOrder, IsActive, AppModuleId)
        VALUES (@GName, NULL, @GIcon, NULL, @GSort, 1, @GModule);
        SET @GId = SCOPE_IDENTITY();
        INSERT INTO dbo.Bak38_AddedMenus (MenuId) VALUES (@GId);
        UPDATE @Groups SET MenuId = @GId WHERE ModuleId = @GModule AND GroupName = @GName;
        FETCH NEXT FROM grp INTO @GModule, @GName, @GIcon, @GSort;
    END
    CLOSE grp; DEALLOCATE grp;

    UPDATE m SET SortOrder = g.SortOrder, IsActive = 1
    FROM dbo.MenuItems m INNER JOIN @Groups g ON g.MenuId = m.MenuId;

    -- the screens; a screen that is switched off stays off
    UPDATE m
    SET AppModuleId = l.ModuleId, ParentMenuId = g.MenuId, SortOrder = l.SortOrder,
        MenuName = ISNULL(l.ItemName, m.MenuName), MenuPath = ISNULL(l.NewPath, m.MenuPath)
    FROM dbo.MenuItems m
    INNER JOIN @Menus x ON x.MenuId = m.MenuId
    INNER JOIN @Layout l ON l.ItemPath = x.NormPath
    LEFT  JOIN @Groups g ON g.ModuleId = l.ModuleId AND g.GroupName = l.GroupName;

    -- the two new entries, with the rights of the CRM page they come from
    DECLARE @New TABLE (NewPath NVARCHAR(300), OldPath NVARCHAR(300), ItemName NVARCHAR(150), Icon NVARCHAR(100), GroupName NVARCHAR(150) NULL, SortOrder INT);
    INSERT INTO @New VALUES
        (N'/sales/reports/quotations', N'crm/reports',  N'Quotation Register', N'request_quote', N'Reports', 4),
        (N'/sales/settings',           N'crm/settings', N'Settings',           N'settings',      NULL,       50);

    INSERT INTO dbo.MenuItems (MenuName, MenuPath, Icon, ParentMenuId, SortOrder, IsActive, AppModuleId)
    OUTPUT inserted.MenuId INTO dbo.Bak38_AddedMenus (MenuId)
    SELECT n.ItemName, n.NewPath, n.Icon, g.MenuId, n.SortOrder, 1, @Sales
    FROM @New n
    LEFT JOIN @Groups g ON g.ModuleId = @Sales AND g.GroupName = n.GroupName;

    INSERT INTO dbo.RoleMenuAccess (RoleId, MenuId, CanView, CanCreate, CanEdit, CanDelete)
    SELECT a.RoleId, m.MenuId, MAX(CAST(a.CanView AS INT)), MAX(CAST(a.CanCreate AS INT)), MAX(CAST(a.CanEdit AS INT)), MAX(CAST(a.CanDelete AS INT))
    FROM @New n
    INNER JOIN dbo.MenuItems m ON m.MenuPath = n.NewPath AND m.AppModuleId = @Sales
    INNER JOIN @Menus o ON o.NormPath = n.OldPath
    INNER JOIN dbo.RoleMenuAccess a ON a.MenuId = o.MenuId
    GROUP BY a.RoleId, m.MenuId;

    INSERT INTO dbo.CompanyRoleMenuAccess (CompanyRoleId, MenuId, CanView, CanCreate, CanEdit, CanDelete)
    SELECT a.CompanyRoleId, m.MenuId, MAX(CAST(a.CanView AS INT)), MAX(CAST(a.CanCreate AS INT)), MAX(CAST(a.CanEdit AS INT)), MAX(CAST(a.CanDelete AS INT))
    FROM @New n
    INNER JOIN dbo.MenuItems m ON m.MenuPath = n.NewPath AND m.AppModuleId = @Sales
    INNER JOIN @Menus o ON o.NormPath = n.OldPath
    INNER JOIN dbo.CompanyRoleMenuAccess a ON a.MenuId = o.MenuId
    GROUP BY a.CompanyRoleId, m.MenuId;

    -- groups with nothing left in them
    UPDATE m SET IsActive = 0
    FROM dbo.MenuItems m
    WHERE m.ParentMenuId IS NULL AND m.AppModuleId = @Service
      AND m.MenuName IN (N'Sales', N'Products', N'Technicians')
      AND LOWER(CASE WHEN LEFT(LTRIM(RTRIM(ISNULL(m.MenuPath, ''))), 1) = '/' THEN STUFF(LTRIM(RTRIM(m.MenuPath)), 1, 1, '') ELSE LTRIM(RTRIM(ISNULL(m.MenuPath, ''))) END) NOT IN (SELECT ItemPath FROM @Layout)
      AND NOT EXISTS (SELECT 1 FROM dbo.MenuItems c WHERE c.ParentMenuId = m.MenuId AND c.IsActive = 1);

    /* ---- access: everybody keeps the pages they had ---- */
    INSERT INTO dbo.CompanyModules (CompanyId, ModuleId, IsEnabled)
    SELECT DISTINCT cm.CompanyId, n.ModuleId, 1
    FROM dbo.CompanyModules cm
    INNER JOIN (VALUES (@Service, @Sales), (@Crm, @Sales), (@Service, @Supply)) n (OldModuleId, ModuleId) ON n.OldModuleId = cm.ModuleId
    WHERE cm.IsEnabled = 1
      AND NOT EXISTS (SELECT 1 FROM dbo.CompanyModules x WHERE x.CompanyId = cm.CompanyId AND x.ModuleId = n.ModuleId);

    -- company roles: the module of every page ticked on them; a Storekeeper issues parts on the Despatch screen
    INSERT INTO dbo.CompanyRoleModules (CompanyRoleId, ModuleId)
    SELECT DISTINCT r.CompanyRoleId, n.ModuleId
    FROM dbo.CompanyRoles r
    INNER JOIN dbo.CompanyModules cm ON cm.CompanyId = r.CompanyId AND cm.IsEnabled = 1 AND cm.ModuleId IN (@Sales, @Supply)
    CROSS APPLY (SELECT cm.ModuleId) n
    WHERE (   EXISTS (SELECT 1 FROM dbo.CompanyRoleMenuAccess a
                      INNER JOIN dbo.MenuItems m ON m.MenuId = a.MenuId AND m.AppModuleId = n.ModuleId
                      WHERE a.CompanyRoleId = r.CompanyRoleId AND a.CanView = 1)
           OR (n.ModuleId = @Supply AND r.AccessLevel = 'Storekeeper'
               AND EXISTS (SELECT 1 FROM dbo.CompanyRoleModules s WHERE s.CompanyRoleId = r.CompanyRoleId AND s.ModuleId = @Service)))
      AND NOT EXISTS (SELECT 1 FROM dbo.CompanyRoleModules x WHERE x.CompanyRoleId = r.CompanyRoleId AND x.ModuleId = n.ModuleId);

    -- members with company roles follow their roles
    INSERT INTO dbo.UserModuleAccess (CompanyId, UserId, ModuleId, GrantedBy)
    SELECT DISTINCT cur.CompanyId, cur.UserId, rm.ModuleId, NULL
    FROM dbo.CompanyUserRoles cur
    INNER JOIN dbo.CompanyRoles r ON r.CompanyRoleId = cur.CompanyRoleId AND r.CompanyId = cur.CompanyId AND r.IsActive = 1
    INNER JOIN dbo.CompanyRoleModules rm ON rm.CompanyRoleId = r.CompanyRoleId AND rm.ModuleId IN (@Sales, @Supply)
    INNER JOIN dbo.CompanyUsers cu ON cu.CompanyId = cur.CompanyId AND cu.UserId = cur.UserId
                                  AND LTRIM(RTRIM(cu.RoleInCompany)) NOT IN ('Admin', 'CompanyAdmin')
    WHERE NOT EXISTS (SELECT 1 FROM dbo.UserModuleAccess x WHERE x.CompanyId = cur.CompanyId AND x.UserId = cur.UserId AND x.ModuleId = rm.ModuleId);

    -- the other members: the pages of their built-in role, in the modules they could open
    INSERT INTO dbo.UserModuleAccess (CompanyId, UserId, ModuleId, GrantedBy)
    SELECT DISTINCT uma.CompanyId, uma.UserId, n.ModuleId, NULL
    FROM dbo.UserModuleAccess uma
    INNER JOIN dbo.CompanyUsers cu ON cu.CompanyId = uma.CompanyId AND cu.UserId = uma.UserId
    INNER JOIN dbo.CompanyModules cm ON cm.CompanyId = uma.CompanyId AND cm.IsEnabled = 1 AND cm.ModuleId IN (@Sales, @Supply)
    CROSS APPLY (SELECT cm.ModuleId) n
    WHERE uma.ModuleId IN (@Service, @Crm)
      AND NOT EXISTS (SELECT 1 FROM dbo.CompanyUserRoles cur INNER JOIN dbo.CompanyRoles r ON r.CompanyRoleId = cur.CompanyRoleId AND r.IsActive = 1
                      WHERE cur.CompanyId = uma.CompanyId AND cur.UserId = uma.UserId)
      AND (   EXISTS (SELECT 1 FROM dbo.Roles ro
                      INNER JOIN dbo.RoleMenuAccess a ON a.RoleId = ro.RoleId AND a.CanView = 1
                      INNER JOIN dbo.MenuItems m ON m.MenuId = a.MenuId AND m.AppModuleId = n.ModuleId AND m.IsActive = 1 AND NULLIF(m.MenuPath, '') IS NOT NULL
                      LEFT  JOIN dbo.Bak38_MenuItems o ON o.MenuId = m.MenuId
                      WHERE ro.RoleName = cu.RoleInCompany AND ISNULL(o.AppModuleId, @Crm) = uma.ModuleId)   -- an added page comes from CRM
           OR (n.ModuleId = @Supply AND uma.ModuleId = @Service AND LTRIM(RTRIM(cu.RoleInCompany)) IN ('Storekeeper', 'Admin', 'CompanyAdmin'))
           OR (n.ModuleId = @Sales AND LTRIM(RTRIM(cu.RoleInCompany)) IN ('Admin', 'CompanyAdmin')))
      AND NOT EXISTS (SELECT 1 FROM dbo.UserModuleAccess x WHERE x.CompanyId = uma.CompanyId AND x.UserId = uma.UserId AND x.ModuleId = n.ModuleId);

    DELETE FROM dbo.Bak38_State;
    INSERT INTO dbo.Bak38_State (Applied, ChangedAt) VALUES (1, GETDATE());

    COMMIT TRANSACTION;

    /* To look at: CRM members without Service whose built-in role also has Sales pages of the old Service
       module. Sales shows them those pages now. Take the module away, or give them a company role, to change it. */
    SELECT c.CompanyName, u.FullName, u.Email, cu.RoleInCompany
    FROM dbo.UserModuleAccess s
    INNER JOIN dbo.CompanyUsers cu ON cu.CompanyId = s.CompanyId AND cu.UserId = s.UserId AND cu.IsActive = 1
    INNER JOIN dbo.Users u ON u.UserId = s.UserId AND u.IsActive = 1
    INNER JOIN dbo.Companies c ON c.CompanyId = s.CompanyId
    WHERE s.ModuleId = @Sales
      AND LTRIM(RTRIM(cu.RoleInCompany)) NOT IN ('Admin', 'CompanyAdmin')
      AND NOT EXISTS (SELECT 1 FROM dbo.UserModuleAccess x WHERE x.CompanyId = s.CompanyId AND x.UserId = s.UserId AND x.ModuleId = @Service)
      AND NOT EXISTS (SELECT 1 FROM dbo.CompanyUserRoles cur WHERE cur.CompanyId = s.CompanyId AND cur.UserId = s.UserId)
      AND EXISTS (SELECT 1 FROM dbo.Roles ro
                  INNER JOIN dbo.RoleMenuAccess a ON a.RoleId = ro.RoleId AND a.CanView = 1
                  INNER JOIN dbo.MenuItems m ON m.MenuId = a.MenuId AND m.AppModuleId = @Sales
                  INNER JOIN dbo.Bak38_MenuItems o ON o.MenuId = m.MenuId AND o.AppModuleId = @Service
                  WHERE ro.RoleName = cu.RoleInCompany)
    ORDER BY c.CompanyName, u.FullName;

    PRINT 'CRM, Sales, Supply Chain and Operations are in place.';
END
GO

/* -----------------------------------------------------------------------------
   3. A new company also gets Sales and Supply Chain (from script 20)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Company_Create
    @CompanyName     NVARCHAR(200),
    @CompanyCode     NVARCHAR(50),
    @Address         NVARCHAR(400) = NULL,
    @City            NVARCHAR(100) = NULL,
    @PhoneNumber     NVARCHAR(30)  = NULL,
    @FirstBranchName NVARCHAR(200),
    @CreatedBy       INT,
    @IsPlatformAdmin BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @CompanyId INT, @ServerId INT, @ModuleId INT, @Limit INT, @Created INT, @LockResult INT,
            @Lock NVARCHAR(100) = N'CompanyCreate:' + CAST(@CreatedBy AS NVARCHAR(20)),
            @Message NVARCHAR(200);

    IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE UserId = @CreatedBy AND IsActive = 1)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'User not found' AS Message, CAST(0 AS INT) AS CompanyId,
               CAST(0 AS INT) AS ErrorNumber, CAST('' AS NVARCHAR(4000)) AS ErrorDetail;
        RETURN;
    END

    BEGIN TRY
        BEGIN TRANSACTION;

        /* a negative result means the lock was NOT taken (time-out, deadlock): never go on without it */
        EXEC @LockResult = sp_getapplock @Resource = @Lock, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 15000;
        IF @LockResult < 0
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'The company could not be created. Please try again.' AS Message, CAST(0 AS INT) AS CompanyId,
                   CAST(0 AS INT) AS ErrorNumber, CAST('' AS NVARCHAR(4000)) AS ErrorDetail;
            RETURN;
        END

        SELECT @ServerId = DbServerId FROM dbo.DbServers WHERE IsDefault = 1 AND IsActive = 1;
        SELECT @ModuleId = ModuleId FROM dbo.Modules WHERE ModuleKey = 'SERVICE' AND IsActive = 1;

        SET @Limit = ISNULL((SELECT TRY_CAST(SettingValue AS INT) FROM dbo.PlatformSettings
                             WHERE SettingKey = 'MaxCompaniesPerUser'), 1);
        /* same count as sp_Company_GetCreationState */
        SET @Created = (SELECT COUNT(*) FROM dbo.Companies
                        WHERE CreatedBy = @CreatedBy
                          AND (ProvisionStatus <> 'Failed'
                               OR NULLIF(LTRIM(RTRIM(ISNULL(DatabaseName, ''))), '') IS NOT NULL));

        IF @ServerId IS NULL OR @ModuleId IS NULL OR (ISNULL(@IsPlatformAdmin, 0) = 0 AND @Limit <= 0)
            SET @Message = 'Company creation is not available right now';
        ELSE IF ISNULL(@IsPlatformAdmin, 0) = 0 AND @Created >= @Limit
            SET @Message = 'You have reached the number of companies you can create';
        ELSE IF ISNULL(@IsPlatformAdmin, 0) = 0
                AND EXISTS (SELECT 1 FROM dbo.Companies c
                            WHERE c.CreatedBy = @CreatedBy AND c.IsActive = 1
                              AND c.ProvisionStatus = 'Failed'
                              AND c.DbServerId IS NOT NULL
                              AND NULLIF(LTRIM(RTRIM(ISNULL(c.DatabaseName, ''))), '') IS NULL
                              AND EXISTS (SELECT 1 FROM dbo.CompanyUsers cu
                                          WHERE cu.CompanyId = c.CompanyId AND cu.UserId = @CreatedBy AND cu.IsActive = 1))
            SET @Message = 'Your earlier company is waiting for a retry';
        ELSE IF EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyCode = @CompanyCode)
            SET @Message = 'This company code is already in use';

        IF @Message IS NOT NULL
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, @Message AS Message, CAST(0 AS INT) AS CompanyId,
                   CAST(0 AS INT) AS ErrorNumber, CAST('' AS NVARCHAR(4000)) AS ErrorDetail;
            RETURN;
        END

        INSERT INTO dbo.Companies
               (CompanyName, CompanyCode, Address, City, PhoneNumber, IsActive,
                TenantScopeId, ProvisionStatus, ProvisionStartedAt, CreatedBy, FirstBranchName, DbServerId)
        VALUES (@CompanyName, @CompanyCode, @Address, @City, @PhoneNumber, 1,
                1, 'Provisioning', GETDATE(), @CreatedBy, @FirstBranchName, @ServerId);

        SET @CompanyId = SCOPE_IDENTITY();

        /* the routing key carried in tokens: made from the id, never from typed text */
        UPDATE dbo.Companies
        SET TenantKey = 'T' + CASE WHEN @CompanyId < 1000000
                                   THEN RIGHT('000000' + CAST(@CompanyId AS VARCHAR(10)), 6)
                                   ELSE CAST(@CompanyId AS VARCHAR(10)) END
        WHERE CompanyId = @CompanyId;

        INSERT INTO dbo.CompanyUsers (CompanyId, UserId, RoleInCompany, AssignedBy, IsActive)
        VALUES (@CompanyId, @CreatedBy, 'Admin', @CreatedBy, 1);

        /* Operations, with the Sales and Supply Chain pages that used to be part of it */
        INSERT INTO dbo.CompanyModules (CompanyId, ModuleId, IsEnabled)
        SELECT @CompanyId, m.ModuleId, 1
        FROM dbo.Modules m
        WHERE m.ModuleId = @ModuleId
           OR (m.ModuleKey IN ('SALES', 'SUPPLYCHAIN') AND m.IsActive = 1 AND m.IsReleased = 1);

        INSERT INTO dbo.UserModuleAccess (CompanyId, UserId, ModuleId, GrantedBy)
        SELECT @CompanyId, @CreatedBy, cm.ModuleId, @CreatedBy
        FROM dbo.CompanyModules cm
        WHERE cm.CompanyId = @CompanyId;

        COMMIT TRANSACTION;

        SELECT CAST(1 AS INT) AS Success, 'Company created. Its database is being set up.' AS Message, @CompanyId AS CompanyId,
               CAST(0 AS INT) AS ErrorNumber, CAST('' AS NVARCHAR(4000)) AS ErrorDetail;
    END TRY
    BEGIN CATCH
        /* read first: a ROLLBACK does not clear them, but nothing may come in between */
        DECLARE @ErrorNumber INT = ERROR_NUMBER(), @ErrorDetail NVARCHAR(4000) = ERROR_MESSAGE();

        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;

        /* 2627 / 2601 on the company code: it was taken by another request in the same
           moment. Any other unique key (the tenant key, a membership) is not the user's
           doing and gets the general message. */
        SELECT CAST(0 AS INT) AS Success,
               CASE WHEN @ErrorNumber IN (2627, 2601) AND @ErrorDetail LIKE '%UQ_Companies_Code%'
                    THEN 'This company code is already in use'
                    ELSE 'The company could not be created. Please try again.' END AS Message,
               CAST(0 AS INT) AS CompanyId,
               ISNULL(@ErrorNumber, 0) AS ErrorNumber, ISNULL(@ErrorDetail, '') AS ErrorDetail;
    END CATCH
END
GO

/* -----------------------------------------------------------------------------
   4. The users the company database mirrors (from script 33)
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
      AND m.ModuleKey IN ('SERVICE', 'CRM', 'SALES', 'SUPPLYCHAIN')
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
                            AND m.ModuleKey IN ('SERVICE', 'CRM', 'SALES', 'SUPPLYCHAIN') AND m.IsActive = 1));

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
