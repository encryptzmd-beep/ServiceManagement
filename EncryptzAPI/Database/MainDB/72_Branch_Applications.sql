/* =============================================================================
   MainDB · 72 · Applications per branch
   -----------------------------------------------------------------------------
   Mock: docs/mockups/platform-tenant-branches.html

   A branch of a company uses all the company's applications, unless the platform
   console chose "Only these" for it: then the branch is offered, and can be opened,
   only under those applications.

   ADDS
     dbo.CompanyLocationModules          CompanyId + LocationId + ModuleId: the branch uses
                                         this application. No row for a branch = it uses
                                         every application of the company (as before).
     dbo.fn_Company_LocationHasModule    1 when the branch may be opened under the application
     sp_Company_BranchesNotUsing         the branches of a company that do NOT use one
                                         application (the API leaves them out of the branch
                                         list and refuses to open them)
     sp_PlatformTenant_BranchApplications_Get   the company's applications (with plan and
                                         tier) and the rows of every branch
     sp_PlatformTenant_BranchApplications_Set   replaces the applications of one branch
                                         ('' = all the company's applications)

   LocationId is the branch id in the company's own database (dbo.Locations there).

   LIVE CLIENTS: adds a table, a function and procedures; no row is written, so every
   branch keeps every application. Nothing changes until a platform user chooses
   "Only these" for a branch. The API works with or without this script.

   Run in the SaaS main database AFTER 71. SAFE TO RE-RUN. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.Companies') IS NULL
   OR OBJECT_ID('dbo.Modules') IS NULL OR OBJECT_ID('dbo.CompanyModules') IS NULL
   OR OBJECT_ID('dbo.CompanySubscriptions') IS NULL OR OBJECT_ID('dbo.PlanTiers') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after the subscription and plan tier scripts) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

IF OBJECT_ID('dbo.CompanyLocationModules') IS NULL
CREATE TABLE dbo.CompanyLocationModules
(
    CompanyId  INT      NOT NULL CONSTRAINT FK_CompanyLocationModules_Company REFERENCES dbo.Companies(CompanyId),
    LocationId INT      NOT NULL,                       -- dbo.Locations.LocationId in the company's own database
    ModuleId   INT      NOT NULL CONSTRAINT FK_CompanyLocationModules_Module REFERENCES dbo.Modules(ModuleId),
    SetBy      INT      NULL,                           -- PlatformUsers.PlatformUserId
    SetAt      DATETIME NOT NULL CONSTRAINT DF_CompanyLocationModules_SetAt DEFAULT (GETDATE()),
    CONSTRAINT PK_CompanyLocationModules PRIMARY KEY (CompanyId, LocationId, ModuleId)
);
GO

CREATE OR ALTER FUNCTION dbo.fn_Company_LocationHasModule (@CompanyId INT, @LocationId INT, @ModuleId INT)
RETURNS BIT
AS
BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.CompanyLocationModules WHERE CompanyId = @CompanyId AND LocationId = @LocationId)
        RETURN 1;
    IF EXISTS (SELECT 1 FROM dbo.CompanyLocationModules WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND ModuleId = @ModuleId)
        RETURN 1;
    RETURN 0;
END
GO

/* The branches that do not use the application (only branches with "Only these" can be in it). */
CREATE OR ALTER PROCEDURE dbo.sp_Company_BranchesNotUsing
    @CompanyId INT,
    @ModuleKey NVARCHAR(50)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @ModuleId INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = @ModuleKey);

    SELECT DISTINCT r.LocationId
    FROM dbo.CompanyLocationModules r
    WHERE r.CompanyId = @CompanyId
      AND NOT EXISTS (SELECT 1 FROM dbo.CompanyLocationModules x
                      WHERE x.CompanyId = r.CompanyId AND x.LocationId = r.LocationId AND x.ModuleId = @ModuleId);
END
GO

/* 1: the company's applications (as in Tenants: on plans the plans decide, otherwise the switch)
   2: the rows of every branch that has "Only these" */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformTenant_BranchApplications_Get
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT m.ModuleId, m.ModuleKey, m.ModuleName,
           ISNULL(p.PlanName, N'') AS PlanName, ISNULL(t.TierName, N'') AS TierName
    FROM dbo.Companies c
    CROSS JOIN dbo.Modules m
    LEFT JOIN dbo.CompanyModules cm ON cm.ModuleId = m.ModuleId AND cm.CompanyId = c.CompanyId
    OUTER APPLY (SELECT TOP (1) s1.State, s1.PlanId
                 FROM dbo.CompanySubscriptions s1
                 WHERE s1.CompanyId = c.CompanyId AND s1.ModuleId = m.ModuleId AND s1.State <> N'Cancelled'
                 ORDER BY s1.SubscriptionId DESC) s
    LEFT JOIN dbo.Plans p     ON p.PlanId = s.PlanId
    LEFT JOIN dbo.PlanTiers t ON t.TierId = p.TierId
    WHERE c.CompanyId = @CompanyId
      AND m.IsActive = 1 AND m.AppType = 'Commercial'
      AND ((c.BillingState = N'Managed' AND s.State IS NOT NULL)
           OR (ISNULL(c.BillingState, N'Unassigned') <> N'Managed' AND cm.IsEnabled = 1))
    ORDER BY m.SortOrder, m.ModuleName;

    SELECT r.LocationId, r.ModuleId, m.ModuleKey, m.ModuleName
    FROM dbo.CompanyLocationModules r
    INNER JOIN dbo.Modules m ON m.ModuleId = r.ModuleId
    WHERE r.CompanyId = @CompanyId
    ORDER BY r.LocationId, m.SortOrder, m.ModuleName;
END
GO

/* @ModuleIds: '1,3' = only these; '' = all the company's applications (the rows are removed).
   The API checks first that every application keeps an active branch. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformTenant_BranchApplications_Set
    @CompanyId      INT,
    @LocationId     INT,
    @ModuleIds      NVARCHAR(MAX),
    @PlatformUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId)
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'Tenant not found.' AS Message;
        RETURN;
    END

    DECLARE @ids TABLE (ModuleId INT PRIMARY KEY);
    INSERT INTO @ids (ModuleId)
    SELECT DISTINCT TRY_CAST(LTRIM(RTRIM(value)) AS INT)
    FROM STRING_SPLIT(ISNULL(@ModuleIds, N''), N',')
    WHERE TRY_CAST(LTRIM(RTRIM(value)) AS INT) IS NOT NULL;

    IF EXISTS (SELECT 1 FROM @ids i LEFT JOIN dbo.Modules m ON m.ModuleId = i.ModuleId AND m.AppType = 'Commercial' WHERE m.ModuleId IS NULL)
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'An application chosen does not exist.' AS Message;
        RETURN;
    END

    BEGIN TRAN;
        DELETE FROM dbo.CompanyLocationModules WHERE CompanyId = @CompanyId AND LocationId = @LocationId;
        INSERT INTO dbo.CompanyLocationModules (CompanyId, LocationId, ModuleId, SetBy)
        SELECT @CompanyId, @LocationId, ModuleId, @PlatformUserId FROM @ids;
    COMMIT;

    SELECT CAST(1 AS BIT) AS Success,
           CASE WHEN EXISTS (SELECT 1 FROM @ids) THEN N'The branch now uses only the applications chosen.'
                ELSE N'The branch uses all the company''s applications.' END AS Message;
END
GO
