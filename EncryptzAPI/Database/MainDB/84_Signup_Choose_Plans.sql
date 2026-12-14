/* =============================================================================
   84. SIGN-UP: THE CUSTOMER CHOOSES THE APPLICATIONS AND THEIR PLANS
   -----------------------------------------------------------------------------
   Run in the SaaS main database AFTER 83_Platform_Reports.sql. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   Adds columns, one setting, functions and procedures; no existing tenant is changed.
   Off until Platform console > Settings > SignupChoosePlans = true. While it is false a new
   tenant is made exactly as before (Operations, Sales and Supply Chain).
     SignupChoosePlans            true = Create asks for the applications and a plan for each
     Companies.FreePlanTierId     the tier the Free plans give this tenant. Set to 1 (Basic) only for a
                                  tenant made through the new steps; NULL = the tier of the plan, as before
     UpgradeRequests              billing cycle, the price shown to the customer, and where it came from
     fn_Signup_Prices             the plans on sale with the price that applies when their trial ends
     sp_Signup_Catalogue          what the Applications and Plans steps show
     sp_Company_Create            @ProductsJson and @ReferralCode: tenant, applications, plans, partner and
                                  the sales follow-up in one transaction
     sp_Company_GetCreationState  also says whether the customer chooses (ChoosePlans)
     sp_Company_SetupHelp         may this person ask for help with a set-up that failed
     sp_Subscription_Snapshot, fn_Menu_GrantTargets   follow FreePlanTierId
     sp_UpgradeRequests_List      cycle, price, trial end, source and mobile
     sp_Onboarding_*              the tenant's applications; print settings count as details
     sp_OwnerInvite_Get           the invited e-mail, while the invitation waits
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.SmsLog') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 83_Platform_Reports.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Columns and the switch
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('dbo.Companies', 'FreePlanTierId') IS NULL
    ALTER TABLE dbo.Companies ADD FreePlanTierId INT NULL CONSTRAINT FK_Companies_FreePlanTier REFERENCES dbo.PlanTiers(TierId);
GO
IF COL_LENGTH('dbo.UpgradeRequests', 'BillingCycle') IS NULL
    ALTER TABLE dbo.UpgradeRequests ADD BillingCycle NVARCHAR(12) NULL
        CONSTRAINT CK_UpgradeRequests_Cycle CHECK (BillingCycle IS NULL OR BillingCycle IN (N'Monthly', N'Quarterly', N'HalfYearly', N'Yearly'));
IF COL_LENGTH('dbo.UpgradeRequests', 'Price') IS NULL
    ALTER TABLE dbo.UpgradeRequests ADD Price DECIMAL(12,2) NULL;
IF COL_LENGTH('dbo.UpgradeRequests', 'GstPercent') IS NULL
    ALTER TABLE dbo.UpgradeRequests ADD GstPercent DECIMAL(5,2) NULL;
IF COL_LENGTH('dbo.UpgradeRequests', 'Source') IS NULL
    ALTER TABLE dbo.UpgradeRequests ADD Source NVARCHAR(10) NOT NULL
        CONSTRAINT DF_UpgradeRequests_Source DEFAULT (N'Tenant')
        CONSTRAINT CK_UpgradeRequests_Source CHECK (Source IN (N'Tenant', N'SignUp'));
IF COL_LENGTH('dbo.CompanyOnboarding', 'HasPrintDetails') IS NULL
    ALTER TABLE dbo.CompanyOnboarding ADD HasPrintDetails BIT NOT NULL CONSTRAINT DF_CompanyOnboarding_PrintDetails DEFAULT (0);
GO
INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
SELECT 'SignupChoosePlans', 'false'
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = 'SignupChoosePlans');
GO

/* -----------------------------------------------------------------------------
   2. What is on sale
   ----------------------------------------------------------------------------- */
/* Each paid plan a customer may choose, per billing cycle, with the price of the first day after its
   trial. A plan without its own trial days gets 14. A plan without a price for that day is not on sale. */
CREATE OR ALTER FUNCTION dbo.fn_Signup_Prices()
RETURNS TABLE
AS
RETURN
    SELECT p.PlanId, p.ModuleId, d.TrialDays, DATEADD(DAY, d.TrialDays, t.Today) AS TrialEndsOn,
           c.BillingCycle, x.Price, x.GstPercent
    FROM dbo.Plans p
    JOIN dbo.Modules m ON m.ModuleId = p.ModuleId AND m.IsActive = 1 AND m.IsReleased = 1 AND m.AppType = N'Commercial'
    CROSS JOIN (SELECT CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE) AS Today) t
    CROSS APPLY (SELECT CASE WHEN p.TrialDays > 0 THEN p.TrialDays ELSE 14 END AS TrialDays) d
    CROSS JOIN (VALUES (N'Monthly'), (N'Quarterly'), (N'HalfYearly'), (N'Yearly')) c (BillingCycle)
    CROSS APPLY (SELECT TOP (1) pr.Price, pr.GstPercent FROM dbo.PlanPrices pr
                 WHERE pr.PlanId = p.PlanId AND pr.BillingCycle = c.BillingCycle
                   AND pr.EffectiveFrom <= DATEADD(DAY, d.TrialDays + 1, t.Today)
                   AND (pr.EffectiveTo IS NULL OR pr.EffectiveTo >= DATEADD(DAY, d.TrialDays + 1, t.Today))
                 ORDER BY pr.EffectiveFrom DESC, pr.PlanPriceId DESC) x
    WHERE p.IsActive = 1 AND p.IsPublic = 1 AND p.IsFree = 0;
GO

/* The plans a customer may choose: the Free plan, and the paid ones with a price. */
CREATE OR ALTER FUNCTION dbo.fn_Signup_Plans()
RETURNS TABLE
AS
RETURN
    SELECT p.PlanId, p.ModuleId, p.IsFree
    FROM dbo.Plans p
    JOIN dbo.Modules m ON m.ModuleId = p.ModuleId AND m.IsActive = 1 AND m.IsReleased = 1 AND m.AppType = N'Commercial'
    WHERE p.IsActive = 1 AND p.IsPublic = 1
      AND (p.IsFree = 1 OR EXISTS (SELECT 1 FROM dbo.fn_Signup_Prices() x WHERE x.PlanId = p.PlanId));
GO

/* Applications, plans, prices, the screens and the features of each plan. */
CREATE OR ALTER PROCEDURE dbo.sp_Signup_Catalogue
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @P TABLE (PlanId INT PRIMARY KEY, ModuleId INT, IsFree BIT, TierId INT);
    INSERT INTO @P (PlanId, ModuleId, IsFree, TierId)
    SELECT s.PlanId, s.ModuleId, s.IsFree, CASE WHEN s.IsFree = 1 THEN 1 ELSE p.TierId END
    FROM dbo.fn_Signup_Plans() s JOIN dbo.Plans p ON p.PlanId = s.PlanId;

    SELECT m.ModuleId, m.ModuleKey, m.ModuleName, m.Description, m.Icon
    FROM dbo.Modules m
    WHERE EXISTS (SELECT 1 FROM @P x WHERE x.ModuleId = m.ModuleId)
    ORDER BY m.SortOrder, m.ModuleName;

    SELECT p.PlanId, p.ModuleId, p.PlanName, p.IsFree, p.ShowAds, p.IncludedUsers, p.GraceDays,
           CASE WHEN p.IsFree = 1 THEN 0 WHEN p.TrialDays > 0 THEN p.TrialDays ELSE 14 END AS TrialDays
    FROM @P x JOIN dbo.Plans p ON p.PlanId = x.PlanId
    ORDER BY p.ModuleId, p.IsFree DESC, p.SortOrder, p.PlanId;

    SELECT pr.PlanId, pr.BillingCycle, pr.Price, pr.GstPercent, pr.TrialEndsOn
    FROM dbo.fn_Signup_Prices() pr JOIN @P x ON x.PlanId = pr.PlanId;

    /* the screens of each plan: the top menus of the application, or the pages under its only top menu */
    SELECT x.PlanId, mi.MenuId, mi.MenuName
    FROM @P x
    JOIN dbo.MenuItems mi ON mi.AppModuleId = x.ModuleId AND mi.IsActive = 1
    CROSS APPLY (SELECT COUNT(*) AS Roots, MIN(r.MenuId) AS OnlyRoot FROM dbo.MenuItems r
                 WHERE r.AppModuleId = x.ModuleId AND r.IsActive = 1 AND r.ParentMenuId IS NULL) r
    WHERE dbo.fn_Menu_EffectiveTier(mi.MenuId) <= x.TierId
      AND ((r.Roots > 1 AND mi.ParentMenuId IS NULL) OR (r.Roots = 1 AND mi.ParentMenuId = r.OnlyRoot))
      AND mi.MenuName NOT LIKE N'%Settings'
    ORDER BY x.PlanId, mi.SortOrder, mi.MenuId;

    SELECT x.PlanId, f.FeatureKey, mf.Name, mf.ValueType, f.Value
    FROM @P x
    JOIN dbo.PlanFeatures f ON f.PlanId = x.PlanId
    JOIN dbo.ModuleFeatures mf ON mf.ModuleId = x.ModuleId AND mf.FeatureKey = f.FeatureKey AND mf.IsActive = 1
    ORDER BY x.PlanId, mf.SortOrder, mf.Name;
END
GO

/* -----------------------------------------------------------------------------
   3. The Free plan of a tenant made through the new steps gives the Basic screens
   ----------------------------------------------------------------------------- */
/* As in 75, and a Free plan gives no more than the tenant's FreePlanTierId (NULL = the tier of the plan). */
CREATE OR ALTER PROCEDURE dbo.sp_Subscription_Snapshot
    @SubscriptionId INT,
    @SavedBy        INT = NULL,
    @Retake         BIT = 0   /* 1: the plan of an open subscription changed in place: take from the plan, never copy an older subscription */
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @CompanyId INT, @ModuleId INT, @PlanId INT, @Tier INT, @LocationId INT;
    SELECT @CompanyId = s.CompanyId, @ModuleId = s.ModuleId, @PlanId = s.PlanId, @LocationId = s.LocationId,
           @Tier = CASE WHEN p.IsFree = 1 AND c.FreePlanTierId < p.TierId THEN c.FreePlanTierId ELSE p.TierId END
    FROM dbo.CompanySubscriptions s
    JOIN dbo.Plans p ON p.PlanId = s.PlanId
    JOIN dbo.Companies c ON c.CompanyId = s.CompanyId
    WHERE s.SubscriptionId = @SubscriptionId;
    IF @CompanyId IS NULL RETURN;

    /* only the immediately previous subscription of the same branch counts: A, then B, then A again starts from the plan */
    DECLARE @Prev INT = (SELECT TOP (1) o.SubscriptionId
                         FROM dbo.CompanySubscriptions o
                         WHERE o.CompanyId = @CompanyId AND o.ModuleId = @ModuleId AND o.SubscriptionId < @SubscriptionId
                           AND ((o.LocationId IS NULL AND @LocationId IS NULL) OR o.LocationId = @LocationId)
                         ORDER BY o.SubscriptionId DESC);
    IF @Retake = 1 SET @Prev = NULL;
    ELSE IF @Prev IS NOT NULL AND NOT (
           EXISTS (SELECT 1 FROM dbo.CompanySubscriptions o WHERE o.SubscriptionId = @Prev AND o.PlanId = @PlanId)
       AND (EXISTS (SELECT 1 FROM dbo.SubscriptionMenus m WHERE m.SubscriptionId = @Prev)
         OR EXISTS (SELECT 1 FROM dbo.SubscriptionFeatures f WHERE f.SubscriptionId = @Prev)))
        SET @Prev = NULL;

    DELETE FROM dbo.SubscriptionMenus    WHERE SubscriptionId = @SubscriptionId;
    DELETE FROM dbo.SubscriptionFeatures WHERE SubscriptionId = @SubscriptionId;

    IF @Prev IS NOT NULL
    BEGIN
        INSERT INTO dbo.SubscriptionMenus (SubscriptionId, MenuId, Source, GrantedAt, GrantedBy)
        SELECT @SubscriptionId, MenuId, Source, GrantedAt, GrantedBy FROM dbo.SubscriptionMenus WHERE SubscriptionId = @Prev;
        INSERT INTO dbo.SubscriptionFeatures (SubscriptionId, FeatureKey, Value, Source, GrantedAt, GrantedBy)
        SELECT @SubscriptionId, FeatureKey, Value, Source, GrantedAt, GrantedBy FROM dbo.SubscriptionFeatures WHERE SubscriptionId = @Prev;
    END
    ELSE
    BEGIN
        INSERT INTO dbo.SubscriptionMenus (SubscriptionId, MenuId, Source)
        SELECT @SubscriptionId, mi.MenuId, N'Plan'
        FROM dbo.MenuItems mi
        WHERE mi.AppModuleId = @ModuleId AND mi.IsActive = 1 AND dbo.fn_Menu_EffectiveTier(mi.MenuId) <= @Tier;
        INSERT INTO dbo.SubscriptionFeatures (SubscriptionId, FeatureKey, Value, Source)
        SELECT @SubscriptionId, f.FeatureKey, f.Value, N'Plan' FROM dbo.PlanFeatures f WHERE f.PlanId = @PlanId;
    END

    UPDATE dbo.Companies SET EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;
END
GO

/* As in 66: who a menu is missing for, now with the tenant's own tier of its Free plans. */
CREATE OR ALTER FUNCTION dbo.fn_Menu_GrantTargets(@MenuId INT)
RETURNS TABLE
AS
RETURN
(
    SELECT s.SubscriptionId, s.CompanyId
    FROM dbo.MenuItems m
    INNER JOIN dbo.CompanySubscriptions s ON s.ModuleId = m.AppModuleId AND s.State <> N'Cancelled'
    INNER JOIN dbo.Plans p ON p.PlanId = s.PlanId
    INNER JOIN dbo.Companies c ON c.CompanyId = s.CompanyId
    WHERE m.MenuId = @MenuId AND m.IsActive = 1
      AND CASE WHEN p.IsFree = 1 AND c.FreePlanTierId < p.TierId THEN c.FreePlanTierId ELSE p.TierId END
          >= dbo.fn_Menu_EffectiveTier(m.MenuId)
      AND NOT EXISTS (SELECT 1 FROM dbo.SubscriptionMenus x WHERE x.SubscriptionId = s.SubscriptionId AND x.MenuId = m.MenuId)
);
GO

/* -----------------------------------------------------------------------------
   4. Creating a tenant
   ----------------------------------------------------------------------------- */
/* As in 20, and whether the customer chooses the applications and plans. */
CREATE OR ALTER PROCEDURE dbo.sp_Company_GetCreationState
    @UserId INT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT
        (SELECT COUNT(*) FROM dbo.Companies c
         WHERE c.CreatedBy = @UserId
           AND (c.ProvisionStatus <> 'Failed'
                OR NULLIF(LTRIM(RTRIM(ISNULL(c.DatabaseName, ''))), '') IS NOT NULL))               AS Created,
        ISNULL((SELECT TRY_CAST(s.SettingValue AS INT) FROM dbo.PlatformSettings s
                WHERE s.SettingKey = 'MaxCompaniesPerUser'), 1)                                     AS Limit,
        CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.DbServers WHERE IsDefault = 1 AND IsActive = 1)
                  THEN 1 ELSE 0 END AS BIT)                                                         AS ServerAvailable,
        CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.Companies c
                               WHERE c.CreatedBy = @UserId AND c.IsActive = 1
                                 AND c.ProvisionStatus = 'Failed'
                                 AND c.DbServerId IS NOT NULL
                                 AND NULLIF(LTRIM(RTRIM(ISNULL(c.DatabaseName, ''))), '') IS NULL
                                 AND EXISTS (SELECT 1 FROM dbo.CompanyUsers cu
                                             WHERE cu.CompanyId = c.CompanyId AND cu.UserId = @UserId AND cu.IsActive = 1))
                  THEN 1 ELSE 0 END AS BIT)                                                         AS PendingRetry,
        CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.PlatformSettings s
                               WHERE s.SettingKey = 'SignupChoosePlans' AND LOWER(LTRIM(RTRIM(s.SettingValue))) = 'true')
                  THEN 1 ELSE 0 END AS BIT)                                                         AS ChoosePlans;
END
GO

/* As in 38. While SignupChoosePlans is true the applications and plans come from @ProductsJson
   ([{"moduleId":3,"planId":625,"billingCycle":"Monthly","price":499}]), checked here again, and the tenant, its
   applications, plans, partner and the sales follow-up of each paid plan are written together or not at all.
   Nothing is added that was not chosen. While it is false @ProductsJson is ignored.
   ErrorNumber / ErrorDetail are for the API's log only, never for the caller. */
CREATE OR ALTER PROCEDURE dbo.sp_Company_Create
    @CompanyName     NVARCHAR(200),
    @CompanyCode     NVARCHAR(50),
    @Address         NVARCHAR(400) = NULL,
    @City            NVARCHAR(100) = NULL,
    @PhoneNumber     NVARCHAR(30)  = NULL,
    @FirstBranchName NVARCHAR(200),
    @CreatedBy       INT,
    @IsPlatformAdmin BIT = 0,
    @ProductsJson    NVARCHAR(MAX) = NULL,
    @ReferralCode    VARCHAR(16)   = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @CompanyId INT, @ServerId INT, @ModuleId INT, @Limit INT, @Created INT, @LockResult INT,
            @Lock NVARCHAR(100) = N'CompanyCreate:' + CAST(@CreatedBy AS NVARCHAR(20)),
            @Message NVARCHAR(200),
            @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE),
            @Choose BIT = CASE WHEN EXISTS (SELECT 1 FROM dbo.PlatformSettings
                                            WHERE SettingKey = 'SignupChoosePlans' AND LOWER(LTRIM(RTRIM(SettingValue))) = 'true')
                               THEN 1 ELSE 0 END;

    IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE UserId = @CreatedBy AND IsActive = 1)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'User not found' AS Message, CAST(0 AS INT) AS CompanyId,
               CAST(0 AS INT) AS ErrorNumber, CAST('' AS NVARCHAR(4000)) AS ErrorDetail;
        RETURN;
    END

    /* the chosen applications, with the plan and price as they are on sale now */
    DECLARE @Asked TABLE (ModuleId INT, PlanId INT, BillingCycle NVARCHAR(12), Price DECIMAL(12,2));
    DECLARE @P TABLE (ModuleId INT PRIMARY KEY, PlanId INT, IsFree BIT, BillingCycle NVARCHAR(12), Price DECIMAL(12,2), GstPercent DECIMAL(5,2), TrialEndsOn DATE);

    BEGIN TRY
        IF @Choose = 1
        BEGIN
            IF ISJSON(ISNULL(@ProductsJson, N'')) = 1
                INSERT INTO @Asked (ModuleId, PlanId, BillingCycle, Price)
                SELECT j.moduleId, j.planId, NULLIF(LTRIM(RTRIM(j.billingCycle)), N''), j.price
                FROM OPENJSON(@ProductsJson) WITH (moduleId INT '$.moduleId', planId INT '$.planId',
                                                   billingCycle NVARCHAR(12) '$.billingCycle', price DECIMAL(12,2) '$.price') j;

            IF NOT EXISTS (SELECT 1 FROM @Asked)
                SET @Message = 'Choose at least one application';
            ELSE IF EXISTS (SELECT 1 FROM @Asked GROUP BY ModuleId HAVING COUNT(*) > 1)
                 OR EXISTS (SELECT 1 FROM @Asked a LEFT JOIN dbo.fn_Signup_Plans() s ON s.PlanId = a.PlanId AND s.ModuleId = a.ModuleId
                            WHERE s.PlanId IS NULL)
                SET @Message = 'One of the plans is no longer available. Choose the plans again.';
            ELSE
            BEGIN
                INSERT INTO @P (ModuleId, PlanId, IsFree, BillingCycle, Price, GstPercent, TrialEndsOn)
                SELECT a.ModuleId, a.PlanId, s.IsFree, pr.BillingCycle, pr.Price, pr.GstPercent, pr.TrialEndsOn
                FROM @Asked a
                JOIN dbo.fn_Signup_Plans() s ON s.PlanId = a.PlanId
                LEFT JOIN dbo.fn_Signup_Prices() pr ON pr.PlanId = a.PlanId AND pr.BillingCycle = a.BillingCycle AND s.IsFree = 0;

                IF EXISTS (SELECT 1 FROM @P WHERE IsFree = 0 AND BillingCycle IS NULL)
                    SET @Message = 'Choose how often each paid plan is billed';
                ELSE IF EXISTS (SELECT 1 FROM @P p JOIN @Asked a ON a.ModuleId = p.ModuleId
                                WHERE p.IsFree = 0 AND a.Price IS NOT NULL AND a.Price <> p.Price)
                    SET @Message = 'The price of a plan has changed. Check the plans again.';
            END

            IF @Message IS NOT NULL
            BEGIN
                SELECT CAST(0 AS INT) AS Success, @Message AS Message, CAST(0 AS INT) AS CompanyId,
                       CAST(0 AS INT) AS ErrorNumber, CAST('' AS NVARCHAR(4000)) AS ErrorDetail;
                RETURN;
            END
        END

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

        IF @ServerId IS NULL OR (@Choose = 0 AND @ModuleId IS NULL) OR (ISNULL(@IsPlatformAdmin, 0) = 0 AND @Limit <= 0)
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
            SET @Message = CASE WHEN @Choose = 1 THEN 'This business code is already in use' ELSE 'This company code is already in use' END;

        IF @Message IS NOT NULL
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, @Message AS Message, CAST(0 AS INT) AS CompanyId,
                   CAST(0 AS INT) AS ErrorNumber, CAST('' AS NVARCHAR(4000)) AS ErrorDetail;
            RETURN;
        END

        INSERT INTO dbo.Companies
               (CompanyName, CompanyCode, Address, City, PhoneNumber, IsActive,
                TenantScopeId, ProvisionStatus, ProvisionStartedAt, CreatedBy, FirstBranchName, DbServerId, FreePlanTierId)
        VALUES (@CompanyName, @CompanyCode, @Address, @City, @PhoneNumber, 1,
                1, 'Provisioning', GETDATE(), @CreatedBy, @FirstBranchName, @ServerId, CASE WHEN @Choose = 1 THEN 1 END);

        SET @CompanyId = SCOPE_IDENTITY();

        /* the routing key carried in tokens: made from the id, never from typed text */
        UPDATE dbo.Companies
        SET TenantKey = 'T' + CASE WHEN @CompanyId < 1000000
                                   THEN RIGHT('000000' + CAST(@CompanyId AS VARCHAR(10)), 6)
                                   ELSE CAST(@CompanyId AS VARCHAR(10)) END
        WHERE CompanyId = @CompanyId;

        INSERT INTO dbo.CompanyUsers (CompanyId, UserId, RoleInCompany, AssignedBy, IsActive)
        VALUES (@CompanyId, @CreatedBy, 'Admin', @CreatedBy, 1);

        IF @Choose = 1
            /* only what was chosen */
            INSERT INTO dbo.CompanyModules (CompanyId, ModuleId, IsEnabled)
            SELECT @CompanyId, ModuleId, 1 FROM @P;
        ELSE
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

        IF @Choose = 1
        BEGIN
            /* the partner of the sign-up link; an unknown code is ignored */
            DECLARE @PartnerId INT = (SELECT TOP (1) PartnerId FROM dbo.SalesPartners
                                      WHERE ReferralCode = NULLIF(UPPER(LTRIM(RTRIM(ISNULL(@ReferralCode, '')))), '') AND IsActive = 1 AND IsSystem = 0);
            IF @PartnerId IS NOT NULL
            BEGIN
                DECLARE @OldPartner INT = (SELECT PartnerId FROM dbo.Companies WHERE CompanyId = @CompanyId);
                UPDATE dbo.Companies SET PartnerId = @PartnerId WHERE CompanyId = @CompanyId;
                INSERT INTO dbo.CompanyPartnerHistory (CompanyId, OldPartnerId, NewPartnerId, ChangedBy, Reason)
                VALUES (@CompanyId, @OldPartner, @PartnerId, NULL, N'Signed up through the partner''s link.');
            END

            /* a paid plan starts with its trial; the cycle is kept for when the customer goes on */
            DECLARE @Subs TABLE (SubscriptionId INT, PlanId INT, State NVARCHAR(12), EndsOn DATE);
            INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, BillingCycle, StartDate, TrialEndsOn)
            OUTPUT inserted.SubscriptionId, inserted.PlanId, inserted.State, inserted.TrialEndsOn INTO @Subs (SubscriptionId, PlanId, State, EndsOn)
            SELECT @CompanyId, ModuleId, PlanId, CASE WHEN IsFree = 1 THEN N'Free' ELSE N'Trial' END, BillingCycle, @Today, TrialEndsOn
            FROM @P;

            INSERT INTO dbo.SubscriptionEvents (SubscriptionId, CompanyId, EventType, NewPlanId, NewState, NewEndsOn, Reason, UserId)
            SELECT SubscriptionId, @CompanyId, CASE WHEN State = N'Trial' THEN N'TrialStarted' ELSE N'Created' END, PlanId, State, EndsOn,
                   N'Chosen at sign-up.', @CreatedBy
            FROM @Subs;

            DECLARE @SnapId INT = (SELECT MIN(SubscriptionId) FROM @Subs);
            WHILE @SnapId IS NOT NULL
            BEGIN
                EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @SnapId;
                SET @SnapId = (SELECT MIN(SubscriptionId) FROM @Subs WHERE SubscriptionId > @SnapId);
            END

            /* the team contacts the customer before the trial ends */
            INSERT INTO dbo.UpgradeRequests (CompanyId, Kind, ModuleId, WantedPlanId, BillingCycle, Price, GstPercent, Source, RequestedBy)
            SELECT @CompanyId, N'Plan', ModuleId, PlanId, BillingCycle, Price, GstPercent, N'SignUp', @CreatedBy
            FROM @P WHERE IsFree = 0;

            UPDATE dbo.Companies SET BillingState = N'Managed', EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;
        END

        COMMIT TRANSACTION;

        SELECT CAST(1 AS INT) AS Success,
               CASE WHEN @Choose = 1 THEN 'Created. Your business is being set up.' ELSE 'Company created. Its database is being set up.' END AS Message,
               @CompanyId AS CompanyId,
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
                    THEN CASE WHEN @Choose = 1 THEN 'This business code is already in use' ELSE 'This company code is already in use' END
                    WHEN @Choose = 1 THEN 'Your business could not be created. Please try again.'
                    ELSE 'The company could not be created. Please try again.' END AS Message,
               CAST(0 AS INT) AS CompanyId,
               ISNULL(@ErrorNumber, 0) AS ErrorNumber, ISNULL(@ErrorDetail, '') AS ErrorDetail;
    END CATCH
END
GO

/* Ask for help on a set-up that did not finish: only its creator, only while it failed. Answers the
   application to raise the support ticket on, and the ticket already open for this ('' = none). */
CREATE OR ALTER PROCEDURE dbo.sp_Company_SetupHelp
    @CompanyId INT,
    @UserId    INT,
    @Subject   NVARCHAR(200)
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.CompanyId,
           (SELECT TOP (1) cm.ModuleId FROM dbo.CompanyModules cm JOIN dbo.Modules m ON m.ModuleId = cm.ModuleId
            WHERE cm.CompanyId = c.CompanyId AND cm.IsEnabled = 1 ORDER BY m.SortOrder) AS ModuleId,
           ISNULL((SELECT TOP (1) t.TicketNo FROM dbo.SupportTickets t
                   WHERE t.CompanyId = c.CompanyId AND t.Subject = @Subject AND t.Status <> N'Closed' ORDER BY t.TicketId DESC), N'') AS OpenTicketNo
    FROM dbo.Companies c
    WHERE c.CompanyId = @CompanyId AND c.IsActive = 1 AND c.CreatedBy = @UserId AND c.ProvisionStatus = 'Failed'
      AND EXISTS (SELECT 1 FROM dbo.CompanyUsers cu WHERE cu.CompanyId = c.CompanyId AND cu.UserId = @UserId AND cu.IsActive = 1);
END
GO

/* -----------------------------------------------------------------------------
   5. Upgrade requests: what a sign-up asked for
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_UpgradeRequests_List
    @Status  NVARCHAR(10) = N'Open',
    @AfterId INT = NULL,
    @Take    INT = 100
AS
BEGIN
    SET NOCOUNT ON;
    SET @Take = CASE WHEN ISNULL(@Take, 0) < 1 THEN 100 WHEN @Take > 200 THEN 200 ELSE @Take END;
    SELECT TOP (@Take) u.UpgradeRequestId, u.CompanyId, c.CompanyName, c.CompanyCode, sp.PartnerName, u.Kind, u.ModuleId, m.ModuleName,
           u.WantedPlanId, p.PlanName AS WantedPlanName, u.WantedUsers, u.Note, u.RequestedAt, us.FullName AS RequestedByName,
           us.Email AS RequestedByEmail, u.Status, u.ClosedAt, u.CloseNote,
           u.BillingCycle, u.Price, u.GstPercent, u.Source, us.MobileNumber AS RequestedByMobile, t.TrialEndsOn
    FROM dbo.UpgradeRequests u
    JOIN dbo.Companies c      ON c.CompanyId = u.CompanyId
    JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    LEFT JOIN dbo.Modules m   ON m.ModuleId = u.ModuleId
    LEFT JOIN dbo.Plans p     ON p.PlanId = u.WantedPlanId
    LEFT JOIN dbo.Users us    ON us.UserId = u.RequestedBy
    OUTER APPLY (SELECT MIN(s.TrialEndsOn) AS TrialEndsOn FROM dbo.CompanySubscriptions s
                 WHERE s.CompanyId = u.CompanyId AND s.ModuleId = u.ModuleId AND s.State = N'Trial' AND u.Status = N'Open') t
    WHERE (NULLIF(@Status, N'') IS NULL OR u.Status = @Status)
      AND (@AfterId IS NULL OR u.UpgradeRequestId < @AfterId)
    ORDER BY u.UpgradeRequestId DESC;
END
GO

/* -----------------------------------------------------------------------------
   6. Getting started follows the applications of the tenant
   ----------------------------------------------------------------------------- */
/* As in 56, with the applications of the tenant ("CRM,SALES"). */
CREATE OR ALTER PROCEDURE dbo.sp_Onboarding_Due
    @Take      INT = 50,
    @CompanyId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SELECT TOP (@Take) c.CompanyId, c.CompanyCode, c.ServerName, c.DatabaseName, c.DbUser, c.DbPasswordEnc, c.ExtraOptions,
           (SELECT STRING_AGG(m.ModuleKey, ',') FROM dbo.CompanyModules cm JOIN dbo.Modules m ON m.ModuleId = cm.ModuleId
            WHERE cm.CompanyId = c.CompanyId AND cm.IsEnabled = 1) AS Modules
    FROM dbo.Companies c
    JOIN dbo.fn_DbScript_TargetCompanies() tc ON tc.CompanyId = c.CompanyId
    LEFT JOIN dbo.CompanyOnboarding o ON o.CompanyId = c.CompanyId
    WHERE (@CompanyId IS NOT NULL AND c.CompanyId = @CompanyId)
       OR (@CompanyId IS NULL
           AND o.CompletedAt IS NULL
           AND (o.CheckedAt IS NULL OR o.CheckedAt < DATEADD(HOUR, -6, @Now))
           AND (c.CreatedAt > DATEADD(DAY, -120, @Now)
                OR EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s WHERE s.CompanyId = c.CompanyId AND s.State = N'Trial')))
    ORDER BY o.CheckedAt, c.CompanyId;
END
GO

/* As in 56; the address and phone typed in Print Settings count as the details too. */
CREATE OR ALTER PROCEDURE dbo.sp_Onboarding_Save
    @CompanyId       INT,
    @HasLogo         BIT = NULL,
    @HasBranch       BIT = NULL,
    @HasCatalogue    BIT = NULL,
    @HasFirstWork    BIT = NULL,
    @Error           NVARCHAR(300) = NULL,
    @HasPrintDetails BIT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId) RETURN;
    IF NOT EXISTS (SELECT 1 FROM dbo.CompanyOnboarding WHERE CompanyId = @CompanyId)
        INSERT INTO dbo.CompanyOnboarding (CompanyId) VALUES (@CompanyId);

    UPDATE o
    SET HasLogo         = ISNULL(@HasLogo, o.HasLogo),
        HasBranch       = ISNULL(@HasBranch, o.HasBranch),
        HasCatalogue    = ISNULL(@HasCatalogue, o.HasCatalogue),
        HasFirstWork    = ISNULL(@HasFirstWork, o.HasFirstWork),
        HasPrintDetails = ISNULL(@HasPrintDetails, o.HasPrintDetails),
        HasDetails      = CASE WHEN m.HasDetails = 1 OR ISNULL(@HasPrintDetails, o.HasPrintDetails) = 1 THEN 1 ELSE 0 END,
        HasUser         = m.HasUser,
        CheckedAt       = @Now,
        ReadError       = LEFT(@Error, 300)
    FROM dbo.CompanyOnboarding o
    CROSS APPLY dbo.fn_Onboarding_MainSteps(o.CompanyId) m
    WHERE o.CompanyId = @CompanyId;

    -- five steps: logo and details count as one
    UPDATE dbo.CompanyOnboarding
    SET StepsDone = CAST(CASE WHEN HasLogo = 1 AND HasDetails = 1 THEN 1 ELSE 0 END + HasBranch + HasUser + HasCatalogue + HasFirstWork AS TINYINT)
    WHERE CompanyId = @CompanyId;
    UPDATE dbo.CompanyOnboarding SET CompletedAt = @Now
    WHERE CompanyId = @CompanyId AND StepsDone = 5 AND CompletedAt IS NULL;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Onboarding_Get
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.CompanyId, ISNULL(o.HasLogo, 0) AS HasLogo,
           CAST(CASE WHEN m.HasDetails = 1 OR ISNULL(o.HasPrintDetails, 0) = 1 THEN 1 ELSE 0 END AS BIT) AS HasDetails,
           ISNULL(o.HasBranch, 0) AS HasBranch, m.HasUser,
           ISNULL(o.HasCatalogue, 0) AS HasCatalogue, ISNULL(o.HasFirstWork, 0) AS HasFirstWork,
           o.CheckedAt, o.ReadError, o.CompletedAt, o.DismissedAt,
           (SELECT STRING_AGG(x.ModuleKey, ',') FROM dbo.CompanyModules cm JOIN dbo.Modules x ON x.ModuleId = cm.ModuleId
            WHERE cm.CompanyId = c.CompanyId AND cm.IsEnabled = 1) AS Modules
    FROM dbo.Companies c
    CROSS APPLY dbo.fn_Onboarding_MainSteps(c.CompanyId) m
    LEFT JOIN dbo.CompanyOnboarding o ON o.CompanyId = c.CompanyId
    WHERE c.CompanyId = @CompanyId;
END
GO

/* -----------------------------------------------------------------------------
   7. The owner's invitation: Create account starts with the invited e-mail
   ----------------------------------------------------------------------------- */
/* As in 47. The e-mail in full only while the invitation waits: the link was sent to that address, and
   only an account with it can accept. */
CREATE OR ALTER PROCEDURE dbo.sp_OwnerInvite_Get
    @TokenHash CHAR(64)
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.CompanyName, i.FullName, i.ExpiresAt, s.InviteState,
           /* shown masked: j***@example.com */
           LEFT(i.Email, 1) + N'***' + SUBSTRING(i.Email, CHARINDEX(N'@', i.Email), 256) AS EmailMasked,
           CASE WHEN s.InviteState = N'Waiting' THEN i.Email END AS Email
    FROM dbo.TenantOwnerInvites i
    JOIN dbo.Companies c ON c.CompanyId = i.CompanyId
    CROSS APPLY (SELECT CASE WHEN i.UsedAt IS NOT NULL THEN N'Accepted'
                             WHEN i.RevokedAt IS NOT NULL THEN N'Replaced'
                             WHEN i.ExpiresAt < DATEADD(MINUTE, 330, GETUTCDATE()) THEN N'Expired'
                             ELSE N'Waiting' END AS InviteState) s
    WHERE i.TokenHash = @TokenHash;
END
GO

PRINT 'MainDB 84: sign-up chooses applications and plans (off until SignupChoosePlans = true).';
GO
