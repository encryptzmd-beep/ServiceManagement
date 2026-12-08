/* =============================================================================
   MainDB · 57 · Modules follow the plans; the tenant's status in the tenant list
   -----------------------------------------------------------------------------
   SaaS plan, Phase 7 follow-up (docs/SaaS-Platform-Plan.md).

   CHANGES (procedures only, no table changes)
     sp_Platform_GetCompanyModules   also returns the company's BillingState and, per
                                     application, the plan it is on (PlanName, PlanState)
     sp_Platform_SetCompanyModule    a tenant that is on plans (BillingState Managed):
                                     an application is switched on by giving it a plan and
                                     off by taking the plan away (tenant page), never by the
                                     plain switch; refused with a message that says so
     sp_Platform_GetCompanies        also returns Status (Active, Suspended, Deleting,
                                     Deleted, DeleteFailed)
     sp_Platform_SaveCompany         refuses to change a tenant that is being deleted or
                                     was deleted (its Active tick would let users in again)

   LIVE CLIENTS: companies that are not on plans (Unassigned, every existing company until a
   platform user gives it a plan) switch modules exactly as before. Nobody is signed out,
   nothing is switched off. The old API ignores the new columns.

   Run in the SaaS main database AFTER 56_Onboarding_Checklist.sql. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.CompanyOnboarding') IS NULL
   OR OBJECT_ID('dbo.CompanySubscriptions') IS NULL OR COL_LENGTH('dbo.Companies', 'BillingState') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 56_Onboarding_Checklist.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The applications of a company, with the plan of each
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Platform_GetCompanyModules
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @Billing NVARCHAR(20) = ISNULL((SELECT BillingState FROM dbo.Companies WHERE CompanyId = @CompanyId), N'Unassigned');

    SELECT
        m.ModuleId, m.ModuleKey, m.ModuleName,
        ISNULL(m.Description, '') AS Description,
        ISNULL(m.Icon, '')        AS Icon,
        m.SortOrder,
        CAST(ISNULL(cm.IsEnabled, 0) AS BIT) AS IsEnabled,
        (SELECT COUNT(*) FROM dbo.fn_ModuleUsers(@CompanyId, m.ModuleKey)) AS UserCount,
        m.IsReleased,
        ISNULL(m.Family, '')      AS Family,
        @Billing                  AS BillingState,
        ISNULL(sp.PlanName, N'')  AS PlanName,
        ISNULL(sp.State, N'')     AS PlanState
    FROM dbo.Modules m
    LEFT JOIN dbo.CompanyModules cm ON cm.ModuleId = m.ModuleId AND cm.CompanyId = @CompanyId
    OUTER APPLY (SELECT TOP (1) p.PlanName, s.State
                 FROM dbo.CompanySubscriptions s
                 INNER JOIN dbo.Plans p ON p.PlanId = s.PlanId
                 WHERE s.CompanyId = @CompanyId AND s.ModuleId = m.ModuleId AND s.State <> N'Cancelled'
                 ORDER BY s.SubscriptionId DESC) sp
    WHERE m.IsActive = 1
      AND m.AppType = 'Commercial'
    ORDER BY m.SortOrder, m.ModuleName;
END
GO

/* -----------------------------------------------------------------------------
   2. The plain switch. Switching off keeps every member's grant. An application
      that is not released can be switched off, never on. A tenant on plans: the
      plan decides (sp_Subscription_Set switches on, sp_Subscription_Cancel off).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Platform_SetCompanyModule
    @CompanyId INT,
    @ModuleKey NVARCHAR(50),
    @IsEnabled BIT,
    @SavedBy   INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ModuleId INT, @ModuleName NVARCHAR(150), @IsReleased BIT, @Billing NVARCHAR(20);

    SELECT @Billing = BillingState FROM dbo.Companies WHERE CompanyId = @CompanyId;
    IF @Billing IS NULL
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Company not found' AS Message; RETURN;
    END

    SELECT @ModuleId = ModuleId, @ModuleName = ModuleName, @IsReleased = IsReleased
    FROM dbo.Modules
    WHERE ModuleKey = @ModuleKey AND IsActive = 1 AND AppType = 'Commercial';

    IF @ModuleId IS NULL
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Module not found' AS Message; RETURN;
    END

    SET @IsEnabled = ISNULL(@IsEnabled, 0);

    IF @IsEnabled = 1 AND @IsReleased = 0
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'This application is not available yet' AS Message; RETURN;
    END

    IF @Billing = N'Managed'
    BEGIN
        DECLARE @HasPlan BIT = CASE WHEN EXISTS (SELECT 1 FROM dbo.CompanySubscriptions
                                                 WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId AND State <> N'Cancelled')
                                    THEN 1 ELSE 0 END;
        IF @IsEnabled = 1 AND @HasPlan = 0
        BEGIN
            SELECT CAST(0 AS INT) AS Success,
                   @ModuleName + N' needs a plan: open the tenant and use Add application.' AS Message; RETURN;
        END
        IF @IsEnabled = 0 AND @HasPlan = 1
        BEGIN
            SELECT CAST(0 AS INT) AS Success,
                   @ModuleName + N' is on a plan: open the tenant and use Take away.' AS Message; RETURN;
        END
    END

    BEGIN TRANSACTION;

    IF EXISTS (SELECT 1 FROM dbo.CompanyModules WITH (UPDLOCK, HOLDLOCK)
               WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId)
        UPDATE dbo.CompanyModules
        SET IsEnabled = @IsEnabled, UpdatedAt = GETDATE()
        WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId;
    ELSE
        INSERT INTO dbo.CompanyModules (CompanyId, ModuleId, IsEnabled)
        VALUES (@CompanyId, @ModuleId, @IsEnabled);

    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success,
           @ModuleName + CASE WHEN @IsEnabled = 1 THEN ' switched on' ELSE ' switched off' END AS Message;
END
GO

/* -----------------------------------------------------------------------------
   3. The tenant list, with the tenant's status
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
        ISNULL(c.Status, N'Active')  AS Status
    FROM dbo.Companies c
    WHERE ISNULL(@CompanyId, 0) = 0 OR c.CompanyId = @CompanyId
    ORDER BY c.CompanyName;
END
GO

/* -----------------------------------------------------------------------------
   4. Editing a company: a tenant that is being deleted or was deleted is never
      changed (its Active tick would let its users in again).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Platform_SaveCompany
    @CompanyId   INT,
    @CompanyName NVARCHAR(200),
    @CompanyCode NVARCHAR(50),
    @Address     NVARCHAR(400) = NULL,
    @City        NVARCHAR(100) = NULL,
    @PhoneNumber NVARCHAR(30)  = NULL,
    @IsActive    BIT = 1,
    @SavedBy     INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @CompanyId   = ISNULL(@CompanyId, 0);
    SET @CompanyName = LTRIM(RTRIM(ISNULL(@CompanyName, '')));
    SET @CompanyCode = UPPER(LTRIM(RTRIM(ISNULL(@CompanyCode, ''))));

    IF @CompanyName = '' OR @CompanyCode = ''
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Company name and code are required' AS Message, CAST(0 AS INT) AS CompanyId; RETURN;
    END
    IF EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyCode = @CompanyCode AND CompanyId <> @CompanyId)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Company code is already used' AS Message, CAST(0 AS INT) AS CompanyId; RETURN;
    END
    IF @CompanyId <> 0 AND EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND Status IN (N'Deleting', N'Deleted'))
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'This tenant is being deleted or was deleted: it cannot be changed' AS Message, CAST(0 AS INT) AS CompanyId; RETURN;
    END

    BEGIN TRANSACTION;

    IF @CompanyId = 0
    BEGIN
        INSERT INTO dbo.Companies (CompanyName, CompanyCode, Address, City, PhoneNumber, IsActive)
        VALUES (@CompanyName, @CompanyCode, @Address, @City, @PhoneNumber, ISNULL(@IsActive, 1));
        SET @CompanyId = SCOPE_IDENTITY();

        IF @SavedBy IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.Users WHERE UserId = @SavedBy)
            INSERT INTO dbo.CompanyUsers (CompanyId, UserId, RoleInCompany, AssignedBy, IsActive)
            VALUES (@CompanyId, @SavedBy, 'Admin', @SavedBy, 1);

        COMMIT TRANSACTION;
        SELECT CAST(1 AS INT) AS Success, 'Company created' AS Message, @CompanyId AS CompanyId;
        RETURN;
    END

    UPDATE dbo.Companies
    SET CompanyName = @CompanyName, CompanyCode = @CompanyCode, Address = @Address,
        City = @City, PhoneNumber = @PhoneNumber, IsActive = ISNULL(@IsActive, 1)
    WHERE CompanyId = @CompanyId;

    IF @@ROWCOUNT = 0
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, 'Company not found' AS Message, CAST(0 AS INT) AS CompanyId; RETURN;
    END

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, 'Company updated' AS Message, @CompanyId AS CompanyId;
END
GO
