/* =============================================================================
   MainDB · 66 · Plan tiers, per-subscription menu and feature snapshots, branch licenses
   -----------------------------------------------------------------------------
   Design: docs/superpowers/specs/2026-12-11-plan-tiers-and-licenses-design.md

   ADDS
     PlanTiers                  Basic, Standard, Professional, Enterprise
     MenuItems.TierId           the lowest tier that has the screen (every existing menu: Basic)
     Plans.TierId               the tier of a plan (every existing plan: Enterprise)
     SubscriptionMenus          the screens a subscription has: from the plan, or given by platform staff
     SubscriptionFeatures       the feature values a subscription has (same two sources)
     BranchLicensePrices        one platform-wide price of an extra branch, with history
     CompanyLicenses.PurchasedBranches   extra branches bought
     CompanyLicenses.ConvertedFromPlanAt run-once marker of the conversion below
     fn_Menu_EffectiveTier      a menu's tier = the highest of its own and its parents'
     sp_Subscription_Snapshot   writes a subscription's menus and features
     LicenseEvents.Old/NewPurchasedBranches   branch count in the license history
     backfill + conversion      (section 3b, before the readers of section 4 switch over) every open
                                subscription gets its snapshot; the users and branches a Managed
                                company's plans included become purchased licenses, once (PlatformSettings
                                PlanTiersConvertedAt)

   LIVE CLIENTS: day one is identical to today. Menus are Basic, plans are Enterprise, so every
   snapshot holds every screen. Companies that are not Managed are not touched and not limited.

   Run in the SaaS main database AFTER 65. SAFE TO RE-RUN. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.CompanySubscriptions') IS NULL OR OBJECT_ID('dbo.CompanyLicenses') IS NULL
   OR OBJECT_ID('dbo.PlanFeatures') IS NULL OR OBJECT_ID('dbo.UserLicensePrices') IS NULL
   OR COL_LENGTH('dbo.MenuItems', 'AppModuleId') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 47_Subscriptions.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables, columns, seeds
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.PlanTiers') IS NULL
CREATE TABLE dbo.PlanTiers
(
    TierId     INT          NOT NULL CONSTRAINT PK_PlanTiers PRIMARY KEY,
    TierKey    NVARCHAR(20) NOT NULL CONSTRAINT UQ_PlanTiers_Key UNIQUE,
    TierName   NVARCHAR(40) NOT NULL,
    SortOrder  INT          NOT NULL
);
GO
INSERT INTO dbo.PlanTiers (TierId, TierKey, TierName, SortOrder)
SELECT v.TierId, v.TierKey, v.TierName, v.TierId
FROM (VALUES (1, N'BASIC', N'Basic'), (2, N'STANDARD', N'Standard'),
             (3, N'PROFESSIONAL', N'Professional'), (4, N'ENTERPRISE', N'Enterprise')) v (TierId, TierKey, TierName)
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlanTiers t WHERE t.TierId = v.TierId);
GO

IF COL_LENGTH('dbo.MenuItems', 'TierId') IS NULL
    ALTER TABLE dbo.MenuItems ADD TierId INT NOT NULL CONSTRAINT DF_MenuItems_TierId DEFAULT (1)
        CONSTRAINT FK_MenuItems_Tier REFERENCES dbo.PlanTiers(TierId);
GO
IF COL_LENGTH('dbo.Plans', 'TierId') IS NULL
    ALTER TABLE dbo.Plans ADD TierId INT NOT NULL CONSTRAINT DF_Plans_TierId DEFAULT (4)
        CONSTRAINT FK_Plans_Tier REFERENCES dbo.PlanTiers(TierId);
GO

IF OBJECT_ID('dbo.SubscriptionMenus') IS NULL
CREATE TABLE dbo.SubscriptionMenus
(
    SubscriptionId INT          NOT NULL CONSTRAINT FK_SubscriptionMenus_Subscription REFERENCES dbo.CompanySubscriptions(SubscriptionId),
    MenuId         INT          NOT NULL CONSTRAINT FK_SubscriptionMenus_Menu REFERENCES dbo.MenuItems(MenuId),
    Source         NVARCHAR(10) NOT NULL,
    GrantedAt      DATETIME2(0) NOT NULL CONSTRAINT DF_SubscriptionMenus_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    GrantedBy      INT          NULL,
    CONSTRAINT PK_SubscriptionMenus PRIMARY KEY (SubscriptionId, MenuId),
    CONSTRAINT CK_SubscriptionMenus_Source CHECK (Source IN (N'Plan', N'Granted'))
);
GO

IF OBJECT_ID('dbo.SubscriptionFeatures') IS NULL
CREATE TABLE dbo.SubscriptionFeatures
(
    SubscriptionId INT          NOT NULL CONSTRAINT FK_SubscriptionFeatures_Subscription REFERENCES dbo.CompanySubscriptions(SubscriptionId),
    FeatureKey     NVARCHAR(50) NOT NULL,
    Value          INT          NOT NULL,
    Source         NVARCHAR(10) NOT NULL,
    GrantedAt      DATETIME2(0) NOT NULL CONSTRAINT DF_SubscriptionFeatures_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    GrantedBy      INT          NULL,
    CONSTRAINT PK_SubscriptionFeatures PRIMARY KEY (SubscriptionId, FeatureKey),
    CONSTRAINT CK_SubscriptionFeatures_Value CHECK (Value >= -1),
    CONSTRAINT CK_SubscriptionFeatures_Source CHECK (Source IN (N'Plan', N'Granted'))
);
GO

IF OBJECT_ID('dbo.BranchLicensePrices') IS NULL
CREATE TABLE dbo.BranchLicensePrices
(
    BranchLicensePriceId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_BranchLicensePrices PRIMARY KEY,
    BillingCycle   NVARCHAR(12)  NOT NULL,
    Price          DECIMAL(12,2) NOT NULL,
    GstPercent     DECIMAL(5,2)  NOT NULL,
    EffectiveFrom  DATE          NOT NULL,
    EffectiveTo    DATE          NULL,
    CreatedBy      INT           NULL,
    CreatedAt      DATETIME2(0)  NOT NULL CONSTRAINT DF_BranchLicensePrices_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT CK_BranchLicensePrices_Cycle  CHECK (BillingCycle IN (N'Monthly', N'Quarterly', N'HalfYearly', N'Yearly')),
    CONSTRAINT CK_BranchLicensePrices_Amount CHECK (Price >= 0 AND GstPercent BETWEEN 0 AND 28),
    CONSTRAINT CK_BranchLicensePrices_Dates  CHECK (EffectiveTo IS NULL OR EffectiveTo >= EffectiveFrom)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_BranchLicensePrices_Cycle' AND object_id = OBJECT_ID('dbo.BranchLicensePrices'))
    CREATE INDEX IX_BranchLicensePrices_Cycle ON dbo.BranchLicensePrices(BillingCycle, EffectiveFrom);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_BranchLicensePrices_Open' AND object_id = OBJECT_ID('dbo.BranchLicensePrices'))
    CREATE UNIQUE INDEX UX_BranchLicensePrices_Open ON dbo.BranchLicensePrices(BillingCycle) WHERE EffectiveTo IS NULL;
GO

IF COL_LENGTH('dbo.CompanyLicenses', 'PurchasedBranches') IS NULL
    ALTER TABLE dbo.CompanyLicenses ADD PurchasedBranches INT NOT NULL CONSTRAINT DF_CompanyLicenses_Branches DEFAULT (0);
GO
IF COL_LENGTH('dbo.CompanyLicenses', 'ConvertedFromPlanAt') IS NULL
    ALTER TABLE dbo.CompanyLicenses ADD ConvertedFromPlanAt DATETIME2(0) NULL;
GO
IF COL_LENGTH('dbo.LicenseEvents', 'OldPurchasedBranches') IS NULL
    ALTER TABLE dbo.LicenseEvents ADD OldPurchasedBranches INT NULL;
GO
IF COL_LENGTH('dbo.LicenseEvents', 'NewPurchasedBranches') IS NULL
    ALTER TABLE dbo.LicenseEvents ADD NewPurchasedBranches INT NULL;
GO

/* -----------------------------------------------------------------------------
   2. Helpers: a menu's effective tier, and the snapshot of a subscription
   ----------------------------------------------------------------------------- */
/* The highest tier on the way up: a screen is never lower than the group it sits in. */
CREATE OR ALTER FUNCTION dbo.fn_Menu_EffectiveTier(@MenuId INT)
RETURNS INT
AS
BEGIN
    DECLARE @Tier INT = 1, @Own INT, @Parent INT, @Depth INT = 0;
    WHILE @MenuId IS NOT NULL AND @Depth < 20
    BEGIN
        SET @Own = NULL; SET @Parent = NULL;
        SELECT @Own = TierId, @Parent = ParentMenuId FROM dbo.MenuItems WHERE MenuId = @MenuId;
        IF @Own IS NULL BREAK;
        IF @Own > @Tier SET @Tier = @Own;
        SET @MenuId = @Parent;
        SET @Depth += 1;
    END
    RETURN @Tier;
END
GO

/* Writes the screens and feature values a subscription has. Same plan as the company's previous
   subscription of the product (and it has rows): copy them, so what staff granted is kept.
   Otherwise: the product's active screens up to the plan's tier, and the plan's features.
   Called inside the caller's transaction. */
CREATE OR ALTER PROCEDURE dbo.sp_Subscription_Snapshot
    @SubscriptionId INT,
    @SavedBy        INT = NULL,
    @Retake         BIT = 0   /* 1: the plan of an open subscription changed in place: take from the plan, never copy an older subscription */
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @CompanyId INT, @ModuleId INT, @PlanId INT, @Tier INT;
    SELECT @CompanyId = s.CompanyId, @ModuleId = s.ModuleId, @PlanId = s.PlanId, @Tier = p.TierId
    FROM dbo.CompanySubscriptions s JOIN dbo.Plans p ON p.PlanId = s.PlanId
    WHERE s.SubscriptionId = @SubscriptionId;
    IF @CompanyId IS NULL RETURN;

    /* only the immediately previous subscription counts: A, then B, then A again starts from the plan */
    DECLARE @Prev INT = (SELECT TOP (1) o.SubscriptionId
                         FROM dbo.CompanySubscriptions o
                         WHERE o.CompanyId = @CompanyId AND o.ModuleId = @ModuleId AND o.SubscriptionId < @SubscriptionId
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

/* -----------------------------------------------------------------------------
   3. Every path that sets a plan takes the snapshot (copies of the MainDB 47 procedures with
      one addition each: sp_Subscription_Snapshot after the subscription row is written).
      sp_Subscription_Extend is not changed: it keeps the plan.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Subscription_Set
    @CompanyId     INT,
    @ModuleId      INT,
    @PlanId        INT,
    @Mode          NVARCHAR(10),
    @BillingCycle  NVARCHAR(12)  = NULL,
    @StartDate     DATE          = NULL,
    @EndsOn        DATE          = NULL,
    @Reason        NVARCHAR(400) = NULL,
    @RowVer        VARCHAR(20)   = NULL,
    @SavedBy       INT           = NULL,
    @UserId        INT           = NULL,
    @Ip            NVARCHAR(45)  = NULL,
    @Audit         BIT           = 1
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE),
            @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @StartDate = ISNULL(@StartDate, @Today);
    SET @Reason = NULLIF(LTRIM(RTRIM(ISNULL(@Reason, N''))), N'');
    SET @Mode = LTRIM(RTRIM(ISNULL(@Mode, N'')));

    DECLARE @PlanModule INT, @IsFree BIT, @PlanActive BIT, @Fail NVARCHAR(400) = NULL;
    SELECT @PlanModule = ModuleId, @IsFree = IsFree, @PlanActive = IsActive FROM dbo.Plans WHERE PlanId = @PlanId;

    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId)
        SET @Fail = N'Tenant not found.';
    ELSE IF @PlanModule IS NULL OR @PlanModule <> @ModuleId
        SET @Fail = N'Choose a plan of this application.';
    ELSE IF @PlanActive = 0
        SET @Fail = N'This plan is inactive.';
    ELSE IF @Mode NOT IN (N'Trial', N'Paid', N'Free')
        SET @Fail = N'Choose trial, paid or free.';
    ELSE IF @Mode = N'Free' AND @IsFree = 0
        SET @Fail = N'Only the Free plan can be given free.';
    ELSE IF @Mode <> N'Free' AND @IsFree = 1
        SET @Fail = N'The Free plan has no trial and no paid period.';
    ELSE IF @Mode <> N'Free' AND (@EndsOn IS NULL OR @EndsOn < @Today OR @EndsOn <= @StartDate)
        SET @Fail = N'The end date must be after the start date and not in the past.';
    ELSE IF @Mode = N'Paid' AND (@BillingCycle IS NULL OR @BillingCycle NOT IN (N'Monthly', N'Quarterly', N'HalfYearly', N'Yearly'))
        SET @Fail = N'Choose the billing cycle.';
    ELSE IF @Mode = N'Trial' AND DATEDIFF(DAY, @StartDate, @EndsOn) > 365
        SET @Fail = N'A trial cannot be longer than a year.';

    IF @Fail IS NOT NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, @Fail AS Message, 0 AS SubscriptionId; RETURN; END

    DECLARE @NewState NVARCHAR(12) = CASE @Mode WHEN N'Trial' THEN N'Trial' WHEN N'Paid' THEN N'Active' ELSE N'Free' END;

    BEGIN TRANSACTION;

    DECLARE @SubId INT, @OldVer VARCHAR(20), @OldPlan INT, @OldState NVARCHAR(12), @OldEnds DATE;
    SELECT @SubId = SubscriptionId, @OldVer = CONVERT(VARCHAR(20), CAST(RowVer AS BINARY(8)), 1), @OldPlan = PlanId, @OldState = State,
           @OldEnds = COALESCE(GraceEndsOn, TrialEndsOn, PeriodEndsOn)
    FROM dbo.CompanySubscriptions WITH (UPDLOCK, HOLDLOCK)
    WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId AND State <> N'Cancelled';

    IF @SubId IS NOT NULL AND @RowVer IS NOT NULL AND @RowVer <> @OldVer
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, N'Someone else changed this subscription meanwhile. Open the tenant again and repeat your change.' AS Message, 0 AS SubscriptionId;
        RETURN;
    END

    DECLARE @NewEnds DATE = CASE WHEN @Mode = N'Free' THEN NULL ELSE @EndsOn END;
    DECLARE @Event NVARCHAR(20);

    IF @SubId IS NULL
    BEGIN
        INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, BillingCycle, StartDate, TrialEndsOn, PeriodEndsOn)
        VALUES (@CompanyId, @ModuleId, @PlanId, @NewState, CASE WHEN @Mode = N'Paid' THEN @BillingCycle END, @StartDate,
                CASE WHEN @Mode = N'Trial' THEN @EndsOn END, CASE WHEN @Mode = N'Paid' THEN @EndsOn END);
        SET @SubId = SCOPE_IDENTITY();
        SET @Event = CASE @NewState WHEN N'Trial' THEN N'TrialStarted' WHEN N'Active' THEN N'Activated' ELSE N'Created' END;
    END
    ELSE
    BEGIN
        UPDATE dbo.CompanySubscriptions
        SET PlanId = @PlanId, State = @NewState,
            BillingCycle = CASE WHEN @Mode = N'Paid' THEN @BillingCycle END,
            StartDate = CASE WHEN @OldPlan = @PlanId AND @OldState = @NewState THEN StartDate ELSE @StartDate END,
            TrialEndsOn = CASE WHEN @Mode = N'Trial' THEN @EndsOn END,
            PeriodEndsOn = CASE WHEN @Mode = N'Paid' THEN @EndsOn END,
            GraceEndsOn = NULL, UpdatedAt = @Now
        WHERE SubscriptionId = @SubId;
        SET @Event = CASE WHEN @OldPlan <> @PlanId THEN N'PlanChanged'
                          WHEN @OldState = @NewState AND @NewState = N'Active' AND @NewEnds > ISNULL(@OldEnds, @NewEnds) THEN N'Renewed'
                          WHEN @OldState = @NewState THEN N'Extended'
                          WHEN @NewState = N'Trial' THEN N'TrialStarted'
                          WHEN @NewState = N'Active' THEN N'Activated'
                          ELSE N'DroppedToFree' END;
    END

    /* the screens and features of the plan: for a new subscription, or when the plan changed. The same plan
       (a renewal, a trial turned paid) keeps what is there, including what staff granted. */
    IF @OldPlan IS NULL
        EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @SubId, @SavedBy = @SavedBy;
    ELSE IF @OldPlan <> @PlanId
        EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @SubId, @SavedBy = @SavedBy, @Retake = 1;

    INSERT INTO dbo.SubscriptionEvents (SubscriptionId, CompanyId, EventType, OldPlanId, NewPlanId, OldState, NewState, OldEndsOn, NewEndsOn, Reason, PlatformUserId, UserId)
    VALUES (@SubId, @CompanyId, @Event, @OldPlan, @PlanId, @OldState, @NewState, @OldEnds, @NewEnds, @Reason, @SavedBy, @UserId);

    /* the access switch the existing code reads */
    IF EXISTS (SELECT 1 FROM dbo.CompanyModules WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId)
        UPDATE dbo.CompanyModules SET IsEnabled = 1, UpdatedAt = GETDATE() WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId AND IsEnabled = 0;
    ELSE
        INSERT INTO dbo.CompanyModules (CompanyId, ModuleId, IsEnabled) VALUES (@CompanyId, @ModuleId, 1);

    UPDATE dbo.Companies SET BillingState = N'Managed', EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;

    IF @Audit = 1
    BEGIN
        DECLARE @After NVARCHAR(MAX) = (SELECT s.SubscriptionId, s.ModuleId, s.PlanId, s.State, s.BillingCycle, s.StartDate, s.TrialEndsOn, s.PeriodEndsOn, @Reason AS Reason
                                        FROM dbo.CompanySubscriptions s WHERE s.SubscriptionId = @SubId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
        DECLARE @Before NVARCHAR(MAX) = CASE WHEN @OldPlan IS NULL THEN NULL
                ELSE (SELECT @OldPlan AS PlanId, @OldState AS State, @OldEnds AS EndsOn FOR JSON PATH, WITHOUT_ARRAY_WRAPPER) END;
        DECLARE @EntityId NVARCHAR(60) = CAST(@SubId AS NVARCHAR(60));
        EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'subscription.set', @EntityType = N'Subscription',
             @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    END

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Plan saved.' AS Message, @SubId AS SubscriptionId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Subscription_Sweep
    @Today DATE = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Today = ISNULL(@Today, CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE));

    IF dbo.fn_Subscriptions_Enforced() = 0
    BEGIN
        SELECT CAST(0 AS BIT) AS Enforced, 0 AS EnteredGrace, 0 AS DroppedToFree, 0 AS Reminders;
        RETURN;
    END

    DECLARE @Grace TABLE (SubscriptionId INT PRIMARY KEY, CompanyId INT, PlanId INT, OldState NVARCHAR(12), OldEnds DATE, GraceEnds DATE);
    DECLARE @Free  TABLE (SubscriptionId INT PRIMARY KEY, CompanyId INT, OldPlanId INT, FreePlanId INT, OldEnds DATE);
    DECLARE @Touched TABLE (CompanyId INT PRIMARY KEY);
    DECLARE @Reminded INT = 0;

    BEGIN TRANSACTION;

    /* 1. ended trials and periods enter grace */
    UPDATE s
    SET State = N'Grace',
        GraceEndsOn = DATEADD(DAY, p.GraceDays, CASE WHEN s.State = N'Trial' THEN s.TrialEndsOn ELSE s.PeriodEndsOn END),
        UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    OUTPUT inserted.SubscriptionId, inserted.CompanyId, inserted.PlanId, deleted.State,
           CASE WHEN deleted.State = N'Trial' THEN deleted.TrialEndsOn ELSE deleted.PeriodEndsOn END, inserted.GraceEndsOn
    INTO @Grace (SubscriptionId, CompanyId, PlanId, OldState, OldEnds, GraceEnds)
    FROM dbo.CompanySubscriptions s WITH (UPDLOCK)
    JOIN dbo.Plans p ON p.PlanId = s.PlanId
    JOIN dbo.Companies c ON c.CompanyId = s.CompanyId AND c.BillingState = N'Managed'
    WHERE (s.State = N'Trial' AND s.TrialEndsOn < @Today)
       OR (s.State = N'Active' AND s.PeriodEndsOn < @Today);

    INSERT INTO dbo.SubscriptionEvents (SubscriptionId, CompanyId, EventType, OldPlanId, NewPlanId, OldState, NewState, OldEndsOn, NewEndsOn, Reason)
    SELECT g.SubscriptionId, g.CompanyId, N'EnteredGrace', g.PlanId, g.PlanId, g.OldState, N'Grace', g.OldEnds, g.GraceEnds,
           CASE WHEN g.OldState = N'Trial' THEN N'The trial ended.' ELSE N'The paid period ended.' END
    FROM @Grace g;

    /* 2. ended grace drops to the product's Free plan (a product without one stays in grace) */
    UPDATE s
    SET State = N'Free', PlanId = fp.PlanId, BillingCycle = NULL, TrialEndsOn = NULL, PeriodEndsOn = NULL, GraceEndsOn = NULL,
        UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    OUTPUT inserted.SubscriptionId, inserted.CompanyId, deleted.PlanId, inserted.PlanId, deleted.GraceEndsOn
    INTO @Free (SubscriptionId, CompanyId, OldPlanId, FreePlanId, OldEnds)
    FROM dbo.CompanySubscriptions s WITH (UPDLOCK)
    JOIN dbo.Companies c ON c.CompanyId = s.CompanyId AND c.BillingState = N'Managed'
    JOIN dbo.Plans fp ON fp.ModuleId = s.ModuleId AND fp.IsFree = 1 AND fp.IsActive = 1
    WHERE s.State = N'Grace' AND s.GraceEndsOn < @Today;

    INSERT INTO dbo.SubscriptionEvents (SubscriptionId, CompanyId, EventType, OldPlanId, NewPlanId, OldState, NewState, OldEndsOn, Reason)
    SELECT f.SubscriptionId, f.CompanyId, N'DroppedToFree', f.OldPlanId, f.FreePlanId, N'Grace', N'Free', f.OldEnds, N'The grace days ended.'
    FROM @Free f;

    /* each subscription dropped to Free gets the screens and features of its plan */
    DECLARE @SnapId INT = (SELECT MIN(SubscriptionId) FROM @Free);
    WHILE @SnapId IS NOT NULL
    BEGIN
        EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @SnapId, @Retake = 1;
        SET @SnapId = (SELECT MIN(SubscriptionId) FROM @Free WHERE SubscriptionId > @SnapId);
    END

    INSERT INTO @Touched (CompanyId)
    SELECT CompanyId FROM @Grace UNION SELECT CompanyId FROM @Free;
    UPDATE c SET EntitlementVersion = c.EntitlementVersion + 1
    FROM dbo.Companies c JOIN @Touched t ON t.CompanyId = c.CompanyId;

    /* 3. reminders to the company administrators, once per end date and step */
    DECLARE @Due TABLE (SubscriptionId INT, CompanyId INT, EndsOn DATE, DaysBefore INT, Title NVARCHAR(300), Body NVARCHAR(500));
    INSERT INTO @Due (SubscriptionId, CompanyId, EndsOn, DaysBefore, Title, Body)
    SELECT s.SubscriptionId, s.CompanyId, x.EndsOn, d.N,
           CONCAT(m.ModuleName, N': ', CASE s.State WHEN N'Trial' THEN N'the trial' WHEN N'Active' THEN N'the subscription' ELSE N'the grace period' END,
                  N' ends in ', d.N, CASE WHEN d.N = 1 THEN N' day' ELSE N' days' END),
           CONCAT(N'It ends on ', FORMAT(x.EndsOn, 'dd MMM yyyy'), N'. ',
                  CASE WHEN s.State = N'Grace' THEN N'After that the application continues on the Free plan.'
                       ELSE N'Contact us to continue without interruption.' END)
    FROM dbo.CompanySubscriptions s
    JOIN dbo.Companies c ON c.CompanyId = s.CompanyId AND c.BillingState = N'Managed' AND c.IsActive = 1
    JOIN dbo.Modules m ON m.ModuleId = s.ModuleId
    CROSS APPLY (SELECT CASE s.State WHEN N'Trial' THEN s.TrialEndsOn WHEN N'Active' THEN s.PeriodEndsOn WHEN N'Grace' THEN s.GraceEndsOn END AS EndsOn) x
    JOIN (VALUES (7), (3), (1)) d (N) ON x.EndsOn = DATEADD(DAY, d.N, @Today)
    WHERE s.State IN (N'Trial', N'Active', N'Grace')
      AND NOT EXISTS (SELECT 1 FROM dbo.SubscriptionReminders r
                      WHERE r.SubscriptionId = s.SubscriptionId AND r.EndsOn = x.EndsOn AND r.DaysBefore = d.N);

    INSERT INTO dbo.SubscriptionReminders (SubscriptionId, EndsOn, DaysBefore)
    SELECT SubscriptionId, EndsOn, DaysBefore FROM @Due;

    INSERT INTO dbo.Notifications (UserId, App, Kind, Title, Body, Link, CompanyId)
    SELECT cu.UserId, N'PLATFORM', N'SubscriptionEnding', d.Title, d.Body, N'/company/subscription', d.CompanyId
    FROM @Due d
    JOIN dbo.CompanyUsers cu ON cu.CompanyId = d.CompanyId AND cu.IsActive = 1 AND LTRIM(RTRIM(cu.RoleInCompany)) IN (N'Admin', N'CompanyAdmin');
    SET @Reminded = @@ROWCOUNT;

    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Enforced, (SELECT COUNT(*) FROM @Grace) AS EnteredGrace, (SELECT COUNT(*) FROM @Free) AS DroppedToFree,
           @Reminded AS Reminders;
    /* companies whose entitlement changed, so the API can drop its cached copy */
    SELECT CompanyId FROM @Touched;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Company_ApplySignupPlans
    @CompanyId     INT,
    @ReferralCode  VARCHAR(16) = NULL,
    @UserId        INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    /* only the company's creator, only once (a company that has a subscription or a partner change is left alone) */
    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND CreatedBy = @UserId)
       OR EXISTS (SELECT 1 FROM dbo.CompanySubscriptions WHERE CompanyId = @CompanyId)
       OR EXISTS (SELECT 1 FROM dbo.CompanyPartnerHistory WHERE CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Nothing to do.' AS Message, 0 AS Subscriptions; RETURN; END

    BEGIN TRANSACTION;

    DECLARE @PartnerId INT = NULL;
    SET @ReferralCode = NULLIF(UPPER(LTRIM(RTRIM(ISNULL(@ReferralCode, '')))), '');
    IF @ReferralCode IS NOT NULL
        SELECT @PartnerId = PartnerId FROM dbo.SalesPartners WHERE ReferralCode = @ReferralCode AND IsActive = 1 AND IsSystem = 0;

    IF @PartnerId IS NOT NULL
    BEGIN
        DECLARE @OldPartner INT = (SELECT PartnerId FROM dbo.Companies WHERE CompanyId = @CompanyId);
        UPDATE dbo.Companies SET PartnerId = @PartnerId WHERE CompanyId = @CompanyId;
        INSERT INTO dbo.CompanyPartnerHistory (CompanyId, OldPartnerId, NewPartnerId, ChangedBy, Reason)
        VALUES (@CompanyId, @OldPartner, @PartnerId, NULL, N'Signed up through the partner''s link.');
    END

    DECLARE @Count INT = 0;
    IF dbo.fn_Subscriptions_Enforced() = 1
    BEGIN
        DECLARE @Subs TABLE (SubscriptionId INT, PlanId INT, State NVARCHAR(12), EndsOn DATE);
        INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, StartDate, TrialEndsOn)
        OUTPUT inserted.SubscriptionId, inserted.PlanId, inserted.State, inserted.TrialEndsOn INTO @Subs (SubscriptionId, PlanId, State, EndsOn)
        SELECT @CompanyId, cm.ModuleId, COALESCE(t.PlanId, f.PlanId),
               CASE WHEN t.PlanId IS NOT NULL THEN N'Trial' ELSE N'Free' END, @Today,
               CASE WHEN t.PlanId IS NOT NULL THEN DATEADD(DAY, t.TrialDays, @Today) END
        FROM dbo.CompanyModules cm
        OUTER APPLY (SELECT TOP (1) p.PlanId, p.TrialDays FROM dbo.Plans p
                     WHERE p.ModuleId = cm.ModuleId AND p.IsDefaultTrial = 1 AND p.IsActive = 1) t
        OUTER APPLY (SELECT TOP (1) p.PlanId FROM dbo.Plans p
                     WHERE p.ModuleId = cm.ModuleId AND p.IsFree = 1 AND p.IsActive = 1) f
        WHERE cm.CompanyId = @CompanyId AND cm.IsEnabled = 1 AND COALESCE(t.PlanId, f.PlanId) IS NOT NULL;

        INSERT INTO dbo.SubscriptionEvents (SubscriptionId, CompanyId, EventType, NewPlanId, NewState, NewEndsOn, Reason, UserId)
        SELECT SubscriptionId, @CompanyId, CASE WHEN State = N'Trial' THEN N'TrialStarted' ELSE N'Created' END, PlanId, State, EndsOn,
               N'Self sign-up.', @UserId
        FROM @Subs;

        /* each subscription gets the screens and features of its plan */
        DECLARE @SnapId INT = (SELECT MIN(SubscriptionId) FROM @Subs);
        WHILE @SnapId IS NOT NULL
        BEGIN
            EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @SnapId;
            SET @SnapId = (SELECT MIN(SubscriptionId) FROM @Subs WHERE SubscriptionId > @SnapId);
        END

        SET @Count = (SELECT COUNT(*) FROM @Subs);
        IF @Count > 0
            UPDATE dbo.Companies SET BillingState = N'Managed', EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;
    END

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Done.' AS Message, @Count AS Subscriptions;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Platform_CreateTenant
    @RequestKey        UNIQUEIDENTIFIER,
    @CompanyName       NVARCHAR(200),
    @CompanyCode       NVARCHAR(50),
    @Address           NVARCHAR(400) = NULL,
    @City              NVARCHAR(100) = NULL,
    @PhoneNumber       NVARCHAR(30)  = NULL,
    @FirstBranchName   NVARCHAR(200) = NULL,
    @PartnerId         INT,
    @OwnerEmail        NVARCHAR(256),
    @OwnerMobile       NVARCHAR(20)  = NULL,
    @OwnerName         NVARCHAR(200) = NULL,
    @ProductsJson      NVARCHAR(MAX),
    @PurchasedUsers    INT           = 0,
    @LicenseValidUntil DATE          = NULL,
    @DbServerId        INT           = NULL,
    @InviteTokenHash   CHAR(64)      = NULL,
    @InviteHours       INT           = 72,
    @SavedBy           INT,
    @Ip                NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE),
            @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    /* the same request again (a double click, a retry after a time-out): the tenant it made */
    DECLARE @Existing INT = (SELECT CompanyId FROM dbo.TenantCreateRequests WHERE RequestKey = @RequestKey);
    IF @Existing IS NOT NULL
    BEGIN
        SELECT CAST(1 AS INT) AS Success, N'This tenant was already created.' AS Message, @Existing AS CompanyId,
               CAST(1 AS BIT) AS Repeated, CAST(NULL AS INT) AS OwnerUserId, CAST(0 AS BIT) AS InviteCreated, CAST(NULL AS NVARCHAR(256)) AS InviteEmail;
        RETURN;
    END

    SET @CompanyName = UPPER(LTRIM(RTRIM(ISNULL(@CompanyName, N''))));
    SET @CompanyCode = UPPER(LTRIM(RTRIM(ISNULL(@CompanyCode, N''))));
    SET @FirstBranchName = ISNULL(NULLIF(LTRIM(RTRIM(ISNULL(@FirstBranchName, N''))), N''), N'Head Office');
    SET @OwnerEmail = LOWER(LTRIM(RTRIM(ISNULL(@OwnerEmail, N''))));
    SET @OwnerMobile = NULLIF(LTRIM(RTRIM(ISNULL(@OwnerMobile, N''))), N'');
    SET @OwnerName = NULLIF(LTRIM(RTRIM(ISNULL(@OwnerName, N''))), N'');
    SET @PurchasedUsers = ISNULL(@PurchasedUsers, 0);
    SET @DbServerId = ISNULL(@DbServerId, (SELECT TOP (1) DbServerId FROM dbo.DbServers WHERE IsDefault = 1 AND IsActive = 1));

    DECLARE @P TABLE (ModuleId INT PRIMARY KEY, PlanId INT, Mode NVARCHAR(10), BillingCycle NVARCHAR(12), EndsOn DATE);
    IF ISJSON(ISNULL(@ProductsJson, N'')) = 1
        INSERT INTO @P (ModuleId, PlanId, Mode, BillingCycle, EndsOn)
        SELECT j.moduleId, j.planId, j.mode, NULLIF(j.billingCycle, N''), TRY_CONVERT(DATE, j.endsOn)
        FROM OPENJSON(@ProductsJson) WITH (moduleId INT '$.moduleId', planId INT '$.planId', mode NVARCHAR(10) '$.mode',
                                           billingCycle NVARCHAR(12) '$.billingCycle', endsOn NVARCHAR(30) '$.endsOn') j
        WHERE j.moduleId IS NOT NULL;

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF @RequestKey IS NULL SET @Fail = N'The request has no key. Open the form again.';
    ELSE IF @CompanyName = N'' SET @Fail = N'Give the company name.';
    ELSE IF LEN(@CompanyCode) < 2 OR @CompanyCode LIKE N'%[^A-Z0-9_-]%' SET @Fail = N'The company code needs 2 to 50 letters, digits, - or _.';
    ELSE IF EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyCode = @CompanyCode) SET @Fail = N'This company code is already in use.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.SalesPartners WHERE PartnerId = @PartnerId AND IsActive = 1) SET @Fail = N'Choose an active partner.';
    ELSE IF @OwnerEmail NOT LIKE N'_%@_%._%' SET @Fail = N'Give the owner''s e-mail.';
    ELSE IF @DbServerId IS NULL OR NOT EXISTS (SELECT 1 FROM dbo.DbServers WHERE DbServerId = @DbServerId AND IsActive = 1) SET @Fail = N'Choose an active database server.';
    ELSE IF NOT EXISTS (SELECT 1 FROM @P) SET @Fail = N'Choose at least one application.';
    ELSE IF EXISTS (SELECT 1 FROM @P x LEFT JOIN dbo.Plans p ON p.PlanId = x.PlanId AND p.ModuleId = x.ModuleId AND p.IsActive = 1
                    LEFT JOIN dbo.Modules m ON m.ModuleId = x.ModuleId AND m.IsActive = 1 AND m.AppType = N'Commercial'
                    WHERE p.PlanId IS NULL OR m.ModuleId IS NULL)
        SET @Fail = N'Choose an active plan for each application.';
    ELSE IF EXISTS (SELECT 1 FROM @P x JOIN dbo.Plans p ON p.PlanId = x.PlanId
                    WHERE x.Mode NOT IN (N'Trial', N'Paid', N'Free')
                       OR (x.Mode = N'Free' AND p.IsFree = 0) OR (x.Mode <> N'Free' AND p.IsFree = 1)
                       OR (x.Mode <> N'Free' AND (x.EndsOn IS NULL OR x.EndsOn <= @Today))
                       OR (x.Mode = N'Paid' AND ISNULL(x.BillingCycle, N'') NOT IN (N'Monthly', N'Quarterly', N'HalfYearly', N'Yearly')))
        SET @Fail = N'Check each application: Free plan only as free, a trial or paid period needs an end date after today, a paid one its billing cycle.';
    ELSE IF @PurchasedUsers < 0 OR (@PurchasedUsers > 0 AND (@LicenseValidUntil IS NULL OR @LicenseValidUntil < @Today))
        SET @Fail = N'Extra users need a valid-until date, today or later.';

    IF @Fail IS NOT NULL
    BEGIN
        SELECT CAST(0 AS INT) AS Success, @Fail AS Message, 0 AS CompanyId, CAST(0 AS BIT) AS Repeated,
               CAST(NULL AS INT) AS OwnerUserId, CAST(0 AS BIT) AS InviteCreated, CAST(NULL AS NVARCHAR(256)) AS InviteEmail;
        RETURN;
    END

    BEGIN TRANSACTION;

    /* the owner: an existing active user with this e-mail becomes the administrator at once */
    DECLARE @OwnerId INT = (SELECT TOP (1) UserId FROM dbo.Users WHERE LOWER(Email) = @OwnerEmail AND IsActive = 1 ORDER BY UserId);

    INSERT INTO dbo.Companies (CompanyName, CompanyCode, Address, City, PhoneNumber, IsActive, TenantScopeId, ProvisionStatus,
                               ProvisionStartedAt, CreatedBy, FirstBranchName, DbServerId, PartnerId, BillingState)
    VALUES (@CompanyName, @CompanyCode, NULLIF(LTRIM(RTRIM(ISNULL(@Address, N''))), N''), NULLIF(LTRIM(RTRIM(ISNULL(@City, N''))), N''),
            NULLIF(LTRIM(RTRIM(ISNULL(@PhoneNumber, N''))), N''), 1, 1, 'Provisioning', GETDATE(), @OwnerId, @FirstBranchName,
            @DbServerId, @PartnerId, N'Managed');
    DECLARE @CompanyId INT = SCOPE_IDENTITY();

    UPDATE dbo.Companies
    SET TenantKey = 'T' + CASE WHEN @CompanyId < 1000000 THEN RIGHT('000000' + CAST(@CompanyId AS VARCHAR(10)), 6)
                               ELSE CAST(@CompanyId AS VARCHAR(10)) END
    WHERE CompanyId = @CompanyId;

    INSERT INTO dbo.TenantCreateRequests (RequestKey, CompanyId, CreatedBy) VALUES (@RequestKey, @CompanyId, @SavedBy);

    IF @PartnerId <> dbo.fn_SalesPartner_DirectId()
        INSERT INTO dbo.CompanyPartnerHistory (CompanyId, OldPartnerId, NewPartnerId, ChangedBy, Reason)
        VALUES (@CompanyId, NULL, @PartnerId, @SavedBy, N'Tenant created on the platform.');

    INSERT INTO dbo.CompanyModules (CompanyId, ModuleId, IsEnabled)
    SELECT @CompanyId, ModuleId, 1 FROM @P;

    DECLARE @Subs TABLE (SubscriptionId INT, PlanId INT, State NVARCHAR(12), EndsOn DATE);
    INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, BillingCycle, StartDate, TrialEndsOn, PeriodEndsOn)
    OUTPUT inserted.SubscriptionId, inserted.PlanId, inserted.State, COALESCE(inserted.TrialEndsOn, inserted.PeriodEndsOn)
    INTO @Subs (SubscriptionId, PlanId, State, EndsOn)
    SELECT @CompanyId, x.ModuleId, x.PlanId,
           CASE x.Mode WHEN N'Trial' THEN N'Trial' WHEN N'Paid' THEN N'Active' ELSE N'Free' END,
           CASE WHEN x.Mode = N'Paid' THEN x.BillingCycle END, @Today,
           CASE WHEN x.Mode = N'Trial' THEN x.EndsOn END, CASE WHEN x.Mode = N'Paid' THEN x.EndsOn END
    FROM @P x;

    INSERT INTO dbo.SubscriptionEvents (SubscriptionId, CompanyId, EventType, NewPlanId, NewState, NewEndsOn, Reason, PlatformUserId)
    SELECT SubscriptionId, @CompanyId, CASE State WHEN N'Trial' THEN N'TrialStarted' WHEN N'Active' THEN N'Activated' ELSE N'Created' END,
           PlanId, State, EndsOn, N'Tenant created on the platform.', @SavedBy
    FROM @Subs;

    /* each subscription gets the screens and features of its plan */
    DECLARE @SnapId INT = (SELECT MIN(SubscriptionId) FROM @Subs);
    WHILE @SnapId IS NOT NULL
    BEGIN
        EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @SnapId, @SavedBy = @SavedBy;
        SET @SnapId = (SELECT MIN(SubscriptionId) FROM @Subs WHERE SubscriptionId > @SnapId);
    END

    IF @PurchasedUsers > 0
    BEGIN
        INSERT INTO dbo.CompanyLicenses (CompanyId, PurchasedUsers, ValidUntil, UpdatedBy) VALUES (@CompanyId, @PurchasedUsers, @LicenseValidUntil, @SavedBy);
        INSERT INTO dbo.LicenseEvents (CompanyId, OldUsers, NewUsers, NewValidUntil, Reason, PlatformUserId)
        VALUES (@CompanyId, NULL, @PurchasedUsers, @LicenseValidUntil, N'Tenant created on the platform.', @SavedBy);
    END

    DECLARE @InviteCreated BIT = 0;
    IF @OwnerId IS NOT NULL
    BEGIN
        INSERT INTO dbo.CompanyUsers (CompanyId, UserId, RoleInCompany, AssignedBy, IsActive) VALUES (@CompanyId, @OwnerId, 'Admin', @OwnerId, 1);
        INSERT INTO dbo.UserModuleAccess (CompanyId, UserId, ModuleId, GrantedBy) SELECT @CompanyId, @OwnerId, ModuleId, @OwnerId FROM @P;
    END
    ELSE IF @InviteTokenHash IS NOT NULL
    BEGIN
        INSERT INTO dbo.TenantOwnerInvites (CompanyId, Email, Mobile, FullName, TokenHash, ExpiresAt, CreatedBy)
        VALUES (@CompanyId, @OwnerEmail, @OwnerMobile, @OwnerName, @InviteTokenHash,
                DATEADD(HOUR, CASE WHEN ISNULL(@InviteHours, 0) BETWEEN 1 AND 720 THEN @InviteHours ELSE 72 END, @Now), @SavedBy);
        SET @InviteCreated = 1;
    END

    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @CompanyName AS CompanyName, @CompanyCode AS CompanyCode, @PartnerId AS PartnerId,
                                           @OwnerEmail AS OwnerEmail, @OwnerId AS OwnerUserId, @PurchasedUsers AS PurchasedUsers,
                                           @LicenseValidUntil AS LicenseValidUntil, @DbServerId AS DbServerId,
                                           JSON_QUERY(@ProductsJson) AS Products FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'tenant.create', @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success,
           CASE WHEN @OwnerId IS NOT NULL THEN N'Tenant created. The owner is its administrator; its database is being set up.'
                ELSE N'Tenant created. The owner gets an invitation; its database is being set up.' END AS Message,
           @CompanyId AS CompanyId, CAST(0 AS BIT) AS Repeated, @OwnerId AS OwnerUserId, @InviteCreated AS InviteCreated,
           CASE WHEN @InviteCreated = 1 THEN @OwnerEmail END AS InviteEmail;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_PlatformPayment_Record
    @RequestKey       UNIQUEIDENTIFIER,
    @CompanyId        INT,
    @Mode             NVARCHAR(20),
    @Provider         NVARCHAR(20)  = N'Manual',
    @Reference        NVARCHAR(100) = NULL,
    @PaidOn           DATE,
    @Notes            NVARCHAR(400) = NULL,
    @LinesJson        NVARCHAR(MAX),
    @BuyerName        NVARCHAR(200),
    @BuyerGstin       VARCHAR(15)   = NULL,
    @BuyerStateCode   CHAR(2),
    @BuyerAddress     NVARCHAR(400) = NULL,
    @UpgradeRequestId INT           = NULL,
    @SavedBy          INT,
    @Ip               NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    SET @Reference = NULLIF(LTRIM(RTRIM(ISNULL(@Reference, N''))), N'');
    SET @Notes = NULLIF(LTRIM(RTRIM(ISNULL(@Notes, N''))), N'');
    SET @BuyerName = LTRIM(RTRIM(ISNULL(@BuyerName, N'')));
    SET @BuyerGstin = NULLIF(UPPER(LTRIM(RTRIM(ISNULL(@BuyerGstin, '')))), '');

    /* the same request again: the payment already recorded */
    DECLARE @Existing INT = (SELECT PaymentId FROM dbo.PlatformPayments WHERE RequestKey = @RequestKey);
    IF @Existing IS NOT NULL
    BEGIN
        SELECT CAST(1 AS INT) AS Success, N'This payment was already recorded.' AS Message, p.PaymentId, i.InvoiceId, i.InvoiceNo, CAST(1 AS BIT) AS Repeated
        FROM dbo.PlatformPayments p JOIN dbo.PlatformInvoices i ON i.PaymentId = p.PaymentId WHERE p.PaymentId = @Existing;
        RETURN;
    END

    DECLARE @Lines TABLE (LineNum INT IDENTITY(1,1), Kind NVARCHAR(10), ModuleId INT, PlanId INT, Users INT, BillingCycle NVARCHAR(12),
                          Periods INT, FromDate DATE, ToDate DATE, Description NVARCHAR(300), Taxable DECIMAL(12,2), GstPercent DECIMAL(5,2));
    IF ISJSON(@LinesJson) = 1
        INSERT INTO @Lines (Kind, ModuleId, PlanId, Users, BillingCycle, Periods, FromDate, ToDate, Description, Taxable, GstPercent)
        SELECT j.kind, j.moduleId, j.planId, j.users, j.billingCycle, j.periods, j.fromDate, j.toDate, LTRIM(RTRIM(j.description)), j.taxable, j.gstPercent
        FROM OPENJSON(@LinesJson) WITH (kind NVARCHAR(10), moduleId INT, planId INT, users INT, billingCycle NVARCHAR(12), periods INT,
                                        fromDate DATE, toDate DATE, description NVARCHAR(300), taxable DECIMAL(12,2), gstPercent DECIMAL(5,2)) j;

    DECLARE @Fail NVARCHAR(400) = NULL;
    DECLARE @SellerName NVARCHAR(200), @SellerGstin VARCHAR(15), @SellerState CHAR(2), @SellerAddress NVARCHAR(400),
            @SellerEmail NVARCHAR(256), @SellerPhone NVARCHAR(20), @Sac VARCHAR(8), @Prefix VARCHAR(4);
    SELECT @SellerName = SellerName, @SellerGstin = SellerGstin, @SellerState = SellerStateCode, @SellerAddress = SellerAddress,
           @SellerEmail = SellerEmail, @SellerPhone = SellerPhone, @Sac = SacCode, @Prefix = InvoicePrefix
    FROM dbo.PlatformBillingProfile WHERE ProfileId = 1;

    IF @RequestKey IS NULL SET @Fail = N'Open the form again.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId) SET @Fail = N'Tenant not found.';
    ELSE IF LEN(ISNULL(@SellerName, N'')) = 0 OR LEN(ISNULL(@SellerGstin, '')) <> 15 OR LEN(ISNULL(@SellerAddress, N'')) = 0
        SET @Fail = N'Fill in the seller details under Payments and invoices first.';
    ELSE IF @Mode NOT IN (N'Cash', N'BankTransfer', N'UPI', N'Cheque', N'Card', N'Other') SET @Fail = N'Choose how it was paid.';
    ELSE IF @PaidOn IS NULL OR @PaidOn > @Today SET @Fail = N'The payment date cannot be in the future.';
    ELSE IF LEN(@BuyerName) = 0 SET @Fail = N'Give the name to bill.';
    ELSE IF @BuyerStateCode IS NULL OR @BuyerStateCode NOT LIKE '[0-9][0-9]' SET @Fail = N'Choose the state of the buyer.';
    ELSE IF @BuyerGstin IS NOT NULL AND LEFT(@BuyerGstin, 2) <> @BuyerStateCode SET @Fail = N'The GSTIN does not belong to the chosen state.';
    ELSE IF NOT EXISTS (SELECT 1 FROM @Lines) SET @Fail = N'Add at least one line.';
    ELSE IF (SELECT COUNT(*) FROM @Lines) > 20 SET @Fail = N'Up to 20 lines.';
    ELSE IF EXISTS (SELECT 1 FROM @Lines WHERE Kind NOT IN (N'Plan', N'Users') OR Kind IS NULL
                     OR BillingCycle NOT IN (N'Monthly', N'Quarterly', N'HalfYearly', N'Yearly') OR BillingCycle IS NULL
                     OR Periods IS NULL OR Periods NOT BETWEEN 1 AND 36 OR FromDate IS NULL OR ToDate IS NULL OR ToDate < FromDate OR ToDate < @Today
                     OR Taxable IS NULL OR Taxable < 0 OR GstPercent IS NULL OR GstPercent NOT BETWEEN 0 AND 28
                     OR LEN(ISNULL(Description, N'')) = 0)
        SET @Fail = N'Each line needs a cycle, periods, dates up to today or later, a description and an amount.';
    ELSE IF EXISTS (SELECT 1 FROM @Lines l LEFT JOIN dbo.Plans p ON p.PlanId = l.PlanId
                     WHERE l.Kind = N'Plan' AND (p.PlanId IS NULL OR p.ModuleId <> l.ModuleId OR p.IsFree = 1 OR p.IsActive = 0))
        SET @Fail = N'Each plan line needs an active paid plan of its application.';
    ELSE IF EXISTS (SELECT 1 FROM @Lines WHERE Kind = N'Plan' GROUP BY ModuleId HAVING COUNT(*) > 1)
        SET @Fail = N'Each application once.';
    ELSE IF EXISTS (SELECT 1 FROM @Lines WHERE Kind = N'Users' AND (Users IS NULL OR Users NOT BETWEEN 1 AND 100000))
        SET @Fail = N'Give the number of extra users.';
    ELSE IF (SELECT COUNT(*) FROM @Lines WHERE Kind = N'Users') > 1
        SET @Fail = N'One line of extra users.';
    ELSE IF @UpgradeRequestId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.UpgradeRequests WHERE UpgradeRequestId = @UpgradeRequestId AND CompanyId = @CompanyId)
        SET @Fail = N'That upgrade request is not of this tenant.';

    IF @Fail IS NOT NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, @Fail AS Message, 0 AS PaymentId, 0 AS InvoiceId, CAST(NULL AS VARCHAR(16)) AS InvoiceNo, CAST(0 AS BIT) AS Repeated; RETURN; END

    DECLARE @Inter BIT = CASE WHEN @BuyerStateCode <> @SellerState THEN 1 ELSE 0 END;

    BEGIN TRANSACTION;

    /* the payment */
    DECLARE @Total DECIMAL(12,2) = (SELECT SUM(Taxable
        + CASE WHEN @Inter = 1 THEN ROUND(Taxable * GstPercent / 100, 2) ELSE 2 * ROUND(Taxable * GstPercent / 200, 2) END) FROM @Lines);
    DECLARE @PartnerId INT = (SELECT PartnerId FROM dbo.Companies WHERE CompanyId = @CompanyId);

    INSERT INTO dbo.PlatformPayments (RequestKey, CompanyId, PartnerId, Amount, Mode, Provider, Reference, PaidOn, Notes, UpgradeRequestId, RecordedBy)
    VALUES (@RequestKey, @CompanyId, @PartnerId, @Total, @Mode, ISNULL(NULLIF(@Provider, N''), N'Manual'), @Reference, @PaidOn, @Notes, @UpgradeRequestId, @SavedBy);
    DECLARE @PaymentId INT = SCOPE_IDENTITY();

    INSERT INTO dbo.PlatformPaymentLines (PaymentId, LineNum, Kind, ModuleId, PlanId, Users, BillingCycle, Periods, FromDate, ToDate, Description, Taxable, GstPercent)
    SELECT @PaymentId, LineNum, Kind, CASE WHEN Kind = N'Plan' THEN ModuleId END, CASE WHEN Kind = N'Plan' THEN PlanId END,
           CASE WHEN Kind = N'Users' THEN Users END, BillingCycle, Periods, FromDate, ToDate, Description, Taxable, GstPercent
    FROM @Lines;

    /* the invoice number: prefix/financial year/serial, e.g. EZ/2627/00001 (16 characters at most) */
    DECLARE @FyStart INT = CASE WHEN MONTH(@Today) >= 4 THEN YEAR(@Today) ELSE YEAR(@Today) - 1 END;
    DECLARE @Fy CHAR(4) = RIGHT(CAST(@FyStart AS VARCHAR(4)), 2) + RIGHT(CAST(@FyStart + 1 AS VARCHAR(4)), 2);
    DECLARE @No INT;
    UPDATE dbo.PlatformInvoiceSeries WITH (UPDLOCK, HOLDLOCK) SET @No = LastNo = LastNo + 1 WHERE FinYear = @Fy;
    IF @No IS NULL
    BEGIN
        INSERT INTO dbo.PlatformInvoiceSeries (FinYear, LastNo) VALUES (@Fy, 1);
        SET @No = 1;
    END
    DECLARE @InvoiceNo VARCHAR(16) = CONCAT(@Prefix, '/', @Fy, '/', RIGHT('00000' + CAST(@No AS VARCHAR(10)), CASE WHEN @No > 99999 THEN LEN(@No) ELSE 5 END));

    DECLARE @Cgst DECIMAL(12,2) = CASE WHEN @Inter = 1 THEN 0 ELSE (SELECT SUM(ROUND(Taxable * GstPercent / 200, 2)) FROM @Lines) END;
    DECLARE @Igst DECIMAL(12,2) = CASE WHEN @Inter = 1 THEN (SELECT SUM(ROUND(Taxable * GstPercent / 100, 2)) FROM @Lines) ELSE 0 END;

    INSERT INTO dbo.PlatformInvoices (InvoiceNo, InvoiceDate, PaymentId, CompanyId, SellerName, SellerGstin, SellerStateCode, SellerAddress, SellerEmail, SellerPhone,
                                      BuyerName, BuyerGstin, BuyerStateCode, BuyerAddress, IsInterState, Taxable, Cgst, Sgst, Igst, Total, CreatedBy)
    VALUES (@InvoiceNo, @Today, @PaymentId, @CompanyId, @SellerName, @SellerGstin, @SellerState, @SellerAddress, @SellerEmail, @SellerPhone,
            @BuyerName, @BuyerGstin, @BuyerStateCode, NULLIF(LTRIM(RTRIM(ISNULL(@BuyerAddress, N''))), N''), @Inter,
            (SELECT SUM(Taxable) FROM @Lines), @Cgst, @Cgst, @Igst, @Total, @SavedBy);
    DECLARE @InvoiceId INT = SCOPE_IDENTITY();

    INSERT INTO dbo.PlatformInvoiceLines (InvoiceId, LineNum, Description, SacCode, Quantity, Taxable, GstPercent, Cgst, Sgst, Igst, Total)
    SELECT @InvoiceId, LineNum, Description, @Sac, CASE WHEN Kind = N'Users' THEN Users * Periods ELSE Periods END, Taxable, GstPercent,
           CASE WHEN @Inter = 1 THEN 0 ELSE ROUND(Taxable * GstPercent / 200, 2) END,
           CASE WHEN @Inter = 1 THEN 0 ELSE ROUND(Taxable * GstPercent / 200, 2) END,
           CASE WHEN @Inter = 1 THEN ROUND(Taxable * GstPercent / 100, 2) ELSE 0 END,
           Taxable + CASE WHEN @Inter = 1 THEN ROUND(Taxable * GstPercent / 100, 2) ELSE 2 * ROUND(Taxable * GstPercent / 200, 2) END
    FROM @Lines;

    /* what was bought: each plan becomes paid until its line's end date, the extra users until theirs */
    DECLARE @Reason NVARCHAR(400) = CONCAT(N'Payment ', @InvoiceNo, CASE WHEN @Reference IS NULL THEN N'' ELSE N' (' + @Reference + N')' END);
    DECLARE @LineNum INT = 0, @Kind NVARCHAR(10), @ModuleId INT, @PlanId INT, @Users INT, @Cycle NVARCHAR(12), @From DATE, @To DATE;
    WHILE 1 = 1
    BEGIN
        SELECT TOP (1) @LineNum = LineNum, @Kind = Kind, @ModuleId = ModuleId, @PlanId = PlanId, @Users = Users, @Cycle = BillingCycle,
               @From = FromDate, @To = ToDate
        FROM @Lines WHERE LineNum > @LineNum ORDER BY LineNum;
        IF @@ROWCOUNT = 0 BREAK;

        IF @Kind = N'Plan'
        BEGIN
            DECLARE @SubId INT = NULL, @OldPlan INT = NULL, @OldState NVARCHAR(12) = NULL, @OldEnds DATE = NULL;
            SELECT @SubId = SubscriptionId, @OldPlan = PlanId, @OldState = State, @OldEnds = COALESCE(GraceEndsOn, PeriodEndsOn, TrialEndsOn)
            FROM dbo.CompanySubscriptions WITH (UPDLOCK, HOLDLOCK)
            WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId AND State <> N'Cancelled';

            IF @SubId IS NULL
            BEGIN
                INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, BillingCycle, StartDate, PeriodEndsOn)
                VALUES (@CompanyId, @ModuleId, @PlanId, N'Active', @Cycle, @From, @To);
                SET @SubId = SCOPE_IDENTITY();
            END
            ELSE
                UPDATE dbo.CompanySubscriptions
                SET PlanId = @PlanId, State = N'Active', BillingCycle = @Cycle,
                    StartDate = CASE WHEN @OldPlan = @PlanId AND @OldState = N'Active' THEN StartDate ELSE @From END,
                    TrialEndsOn = NULL, PeriodEndsOn = @To, GraceEndsOn = NULL, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
                WHERE SubscriptionId = @SubId;

            /* the screens and features of the plan: a new subscription, or the plan changed in place */
            IF @OldPlan IS NULL
                EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @SubId, @SavedBy = @SavedBy;
            ELSE IF @OldPlan <> @PlanId
                EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @SubId, @SavedBy = @SavedBy, @Retake = 1;

            INSERT INTO dbo.SubscriptionEvents (SubscriptionId, CompanyId, EventType, OldPlanId, NewPlanId, OldState, NewState, OldEndsOn, NewEndsOn, Reason, PlatformUserId)
            VALUES (@SubId, @CompanyId,
                    CASE WHEN @OldPlan IS NULL OR @OldState <> N'Active' THEN N'Activated' WHEN @OldPlan <> @PlanId THEN N'PlanChanged' ELSE N'Renewed' END,
                    @OldPlan, @PlanId, @OldState, N'Active', @OldEnds, @To, @Reason, @SavedBy);

            IF EXISTS (SELECT 1 FROM dbo.CompanyModules WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId)
                UPDATE dbo.CompanyModules SET IsEnabled = 1, UpdatedAt = GETDATE() WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId AND IsEnabled = 0;
            ELSE
                INSERT INTO dbo.CompanyModules (CompanyId, ModuleId, IsEnabled) VALUES (@CompanyId, @ModuleId, 1);
        END
        ELSE
        BEGIN
            DECLARE @OldUsers INT = NULL, @OldUntil DATE = NULL, @KeepBranches INT = 0, @NewUntil DATE = NULL;
            SELECT @OldUsers = PurchasedUsers, @OldUntil = ValidUntil, @KeepBranches = PurchasedBranches FROM dbo.CompanyLicenses WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId;
            IF @@ROWCOUNT = 0
                INSERT INTO dbo.CompanyLicenses (CompanyId, PurchasedUsers, ValidUntil, UpdatedBy) VALUES (@CompanyId, @Users, @To, @SavedBy);
            ELSE
                /* a Users line must not move the date the bought branches run to: with branches the later date stays */
                UPDATE dbo.CompanyLicenses
                SET PurchasedUsers = @Users,
                    ValidUntil = CASE WHEN @KeepBranches > 0 AND ValidUntil IS NULL THEN NULL
                                      WHEN @KeepBranches > 0 AND ValidUntil > @To THEN ValidUntil
                                      ELSE @To END,
                    UpdatedBy = @SavedBy, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
                WHERE CompanyId = @CompanyId;
            SELECT @NewUntil = ValidUntil FROM dbo.CompanyLicenses WHERE CompanyId = @CompanyId;
            INSERT INTO dbo.LicenseEvents (CompanyId, OldUsers, NewUsers, OldValidUntil, NewValidUntil, Reason, PlatformUserId, OldPurchasedBranches, NewPurchasedBranches)
            VALUES (@CompanyId, @OldUsers, @Users, @OldUntil, @NewUntil, @Reason, @SavedBy, @KeepBranches, @KeepBranches);
        END
    END

    UPDATE dbo.Companies
    SET BillingState = N'Managed', EntitlementVersion = EntitlementVersion + 1,
        BillingName = @BuyerName, BillingGstin = @BuyerGstin, BillingStateCode = @BuyerStateCode,
        BillingAddress = NULLIF(LTRIM(RTRIM(ISNULL(@BuyerAddress, N''))), N'')
    WHERE CompanyId = @CompanyId;

    IF @UpgradeRequestId IS NOT NULL
        UPDATE dbo.UpgradeRequests SET Status = N'Done', ClosedBy = @SavedBy, ClosedAt = DATEADD(MINUTE, 330, GETUTCDATE()),
               CloseNote = CONCAT(N'Paid: ', @InvoiceNo), PaymentId = @PaymentId
        WHERE UpgradeRequestId = @UpgradeRequestId AND Status = N'Open';

    DECLARE @EntityId NVARCHAR(60) = CAST(@PaymentId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @InvoiceNo AS InvoiceNo, @Total AS Amount, @Mode AS Mode, @Reference AS Reference, @PaidOn AS PaidOn,
                                           JSON_QUERY(@LinesJson) AS Lines FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'payment.record', @EntityType = N'Payment',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, CONCAT(N'Payment recorded. Invoice ', @InvoiceNo, N'.') AS Message,
           @PaymentId AS PaymentId, @InvoiceId AS InvoiceId, @InvoiceNo AS InvoiceNo, CAST(0 AS BIT) AS Repeated;
END
GO

/* -----------------------------------------------------------------------------
   Section 3b . Backfill and conversion. They run BEFORE section 4 switches the readers over,
   so no screen, feature or license is read from an empty snapshot or from licenses not yet converted.
   3b-1. every open subscription without a snapshot gets one
   ----------------------------------------------------------------------------- */
DECLARE @SubId INT = 0;
WHILE 1 = 1
BEGIN
    SELECT TOP (1) @SubId = s.SubscriptionId
    FROM dbo.CompanySubscriptions s
    WHERE s.State <> N'Cancelled' AND s.SubscriptionId > @SubId
      AND NOT EXISTS (SELECT 1 FROM dbo.SubscriptionMenus m WHERE m.SubscriptionId = s.SubscriptionId)
      AND NOT EXISTS (SELECT 1 FROM dbo.SubscriptionFeatures f WHERE f.SubscriptionId = s.SubscriptionId)
    ORDER BY s.SubscriptionId;
    IF @@ROWCOUNT = 0 BREAK;
    BEGIN TRANSACTION;
    EXEC dbo.sp_Subscription_Snapshot @SubscriptionId = @SubId;
    COMMIT TRANSACTION;
END
GO

/* 3b-2. Managed companies: the users and branches the plans included become purchased licenses.
   Extra users = the largest IncludedUsers - 1. Extra branches = the largest MaxBranches - 1
   (-1 = no limit: the active locations today - 1, counted in the company database when it is on
   this server; otherwise 0 and a PRINT, so staff set it on the Tenants page).
   Valid until = the latest end of the open subscriptions (none when one of them has no end).
   Runs once for the whole script: the PlatformSettings row PlanTiersConvertedAt is the marker, written in
   the same transaction as the conversion, so a company that becomes Managed later is never given free
   licenses by a re-run. ConvertedFromPlanAt stays as the per-company mark. */
-- BEGIN-CONVERSION
DECLARE @Conv TABLE (CompanyId INT PRIMARY KEY);
INSERT INTO @Conv (CompanyId)
SELECT c.CompanyId FROM dbo.Companies c
WHERE c.BillingState = N'Managed'
  AND NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = 'PlanTiersConvertedAt')
  AND NOT EXISTS (SELECT 1 FROM dbo.CompanyLicenses l WHERE l.CompanyId = c.CompanyId AND l.ConvertedFromPlanAt IS NOT NULL);

DECLARE @Co INT = 0, @Name NVARCHAR(200), @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
DECLARE @ExtraUsers INT, @ExtraBranches INT, @MaxBranches INT, @Until DATE, @OpenCount INT, @WithEnd INT;
DECLARE @OldUsers INT, @OldBranches INT, @OldUntil DATE, @Active INT, @Total INT, @Db NVARCHAR(200), @Sql NVARCHAR(MAX), @Reach BIT;
/* Unlimited-branch plans: the active locations are counted in the company databases BEFORE the transaction
   opens. A failing cross-database count is caught here and falls back to 0 extra + a PRINT; inside the
   transaction (XACT_ABORT ON) it would doom it and the script could never finish. */
DECLARE @Counts TABLE (CompanyId INT PRIMARY KEY, ActiveBranches INT NULL);
DECLARE @Dbs TABLE (DatabaseName NVARCHAR(200) PRIMARY KEY);
WHILE 1 = 1
BEGIN
    SELECT TOP (1) @Co = CompanyId FROM @Conv WHERE CompanyId > @Co ORDER BY CompanyId;
    IF @@ROWCOUNT = 0 BREAK;
    IF NOT EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s JOIN dbo.PlanFeatures f ON f.PlanId = s.PlanId AND f.FeatureKey = N'MaxBranches'
                   WHERE s.CompanyId = @Co AND s.State <> N'Cancelled' AND f.Value = -1)
        CONTINUE;
    SELECT @Name = CompanyName FROM dbo.Companies WHERE CompanyId = @Co;
    SET @Total = 0; SET @Reach = 0;
    DELETE FROM @Dbs;
    INSERT INTO @Dbs (DatabaseName)
    SELECT DISTINCT pc.DatabaseName FROM dbo.Projects p JOIN dbo.ProjectConnections pc ON pc.ProjectId = p.ProjectId
    WHERE p.CompanyId = @Co AND pc.IsActive = 1;
    SET @Db = N'';
    WHILE 1 = 1
    BEGIN
        SELECT TOP (1) @Db = DatabaseName FROM @Dbs WHERE DatabaseName > @Db ORDER BY DatabaseName;
        IF @@ROWCOUNT = 0 BREAK;
        IF DB_ID(@Db) IS NULL CONTINUE;
        SET @Active = 0;
        SET @Sql = N'SELECT @n = COUNT(*) FROM ' + QUOTENAME(@Db) + N'.dbo.Locations WHERE CompanyId = @c AND IsActive = 1';
        BEGIN TRY
            EXEC sp_executesql @Sql, N'@n INT OUTPUT, @c INT', @n = @Active OUTPUT, @c = @Co;
            SET @Total += @Active; SET @Reach = 1;
        END TRY
        BEGIN CATCH
            PRINT 'Branches of ' + @Name + ' (company ' + CAST(@Co AS NVARCHAR(20)) + ') could not be counted in ' + @Db + '.';
        END CATCH
    END
    INSERT INTO @Counts (CompanyId, ActiveBranches) VALUES (@Co, CASE WHEN @Reach = 1 THEN @Total END);
END
SET @Co = 0;
BEGIN TRANSACTION;
WHILE 1 = 1
BEGIN
    SELECT TOP (1) @Co = CompanyId FROM @Conv WHERE CompanyId > @Co ORDER BY CompanyId;
    IF @@ROWCOUNT = 0 BREAK;
    SELECT @Name = CompanyName FROM dbo.Companies WHERE CompanyId = @Co;

    SELECT @ExtraUsers = ISNULL(MAX(p.IncludedUsers), 1) - 1,
           @OpenCount = COUNT(*),
           @WithEnd = COUNT(COALESCE(s.GraceEndsOn, s.TrialEndsOn, s.PeriodEndsOn)),
           @Until = MAX(COALESCE(s.GraceEndsOn, s.TrialEndsOn, s.PeriodEndsOn))
    FROM dbo.CompanySubscriptions s JOIN dbo.Plans p ON p.PlanId = s.PlanId
    WHERE s.CompanyId = @Co AND s.State <> N'Cancelled';
    IF @ExtraUsers < 0 SET @ExtraUsers = 0;
    IF @OpenCount > @WithEnd SET @Until = NULL;

    SET @MaxBranches = 1;
    IF EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s JOIN dbo.PlanFeatures f ON f.PlanId = s.PlanId AND f.FeatureKey = N'MaxBranches'
               WHERE s.CompanyId = @Co AND s.State <> N'Cancelled' AND f.Value = -1)
        SET @MaxBranches = -1;
    ELSE
        SELECT @MaxBranches = ISNULL(MAX(f.Value), 1)
        FROM dbo.CompanySubscriptions s JOIN dbo.PlanFeatures f ON f.PlanId = s.PlanId AND f.FeatureKey = N'MaxBranches'
        WHERE s.CompanyId = @Co AND s.State <> N'Cancelled';

    IF @MaxBranches = -1
    BEGIN
        SET @Total = NULL;
        SELECT @Total = ActiveBranches FROM @Counts WHERE CompanyId = @Co;
        IF @Total IS NOT NULL SET @ExtraBranches = CASE WHEN @Total > 1 THEN @Total - 1 ELSE 0 END;
        ELSE
        BEGIN
            SET @ExtraBranches = 0;
            PRINT 'Company ' + CAST(@Co AS NVARCHAR(20)) + ' (' + @Name + ') has no branch limit in its plan and its database is not on this server: set its extra branches on the Tenants page.';
        END
    END
    ELSE SET @ExtraBranches = CASE WHEN @MaxBranches > 1 THEN @MaxBranches - 1 ELSE 0 END;

    SELECT @OldUsers = PurchasedUsers, @OldBranches = PurchasedBranches, @OldUntil = ValidUntil FROM dbo.CompanyLicenses WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @Co;
    IF @@ROWCOUNT = 0
        INSERT INTO dbo.CompanyLicenses (CompanyId, PurchasedUsers, PurchasedBranches, ValidUntil, ConvertedFromPlanAt, UpdatedAt)
        VALUES (@Co, @ExtraUsers, @ExtraBranches, @Until, @Now, @Now);
    ELSE
        UPDATE dbo.CompanyLicenses
        SET PurchasedUsers = PurchasedUsers + @ExtraUsers, PurchasedBranches = PurchasedBranches + @ExtraBranches,
            ValidUntil = CASE WHEN @ExtraUsers + @ExtraBranches = 0 THEN ValidUntil
                              WHEN PurchasedUsers = 0 AND PurchasedBranches = 0 THEN @Until
                              WHEN ValidUntil IS NULL THEN NULL
                              WHEN @Until IS NOT NULL AND @Until > ValidUntil THEN @Until
                              ELSE ValidUntil END,
            ConvertedFromPlanAt = @Now, UpdatedAt = @Now
        WHERE CompanyId = @Co;
    INSERT INTO dbo.LicenseEvents (CompanyId, OldUsers, NewUsers, OldValidUntil, NewValidUntil, Reason, OldPurchasedBranches, NewPurchasedBranches)
    SELECT @Co, @OldUsers, l.PurchasedUsers, @OldUntil, l.ValidUntil, N'Converted from plan (MainDB 66)', @OldBranches, l.PurchasedBranches
    FROM dbo.CompanyLicenses l WHERE l.CompanyId = @Co;
    UPDATE dbo.Companies SET EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @Co;
    SET @OldUsers = NULL; SET @OldBranches = NULL; SET @OldUntil = NULL;
END
INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
SELECT 'PlanTiersConvertedAt', CONVERT(VARCHAR(19), @Now, 120)
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = 'PlanTiersConvertedAt');
COMMIT TRANSACTION;
-- END-CONVERSION
GO

/* -----------------------------------------------------------------------------
   Section 4 . Menus, features and licenses read the subscription snapshot
   (copies of the latest definitions, each with the changes named here)
   ----------------------------------------------------------------------------- */
/* 1 = the company's plans are enforced right now: it is Managed and enforcement is on.
   The same two conditions the user and feature limits have always used. */
CREATE OR ALTER FUNCTION dbo.fn_Company_PlanFiltered(@CompanyId INT)
RETURNS BIT
AS
BEGIN
    RETURN CASE WHEN dbo.fn_Subscriptions_Enforced() = 1
                 AND EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND BillingState = N'Managed')
                THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END;
END
GO

/* 1 = the company may use the screen. Always 1 when its plans are not enforced, for a screen of no
   application or of a personal application. Otherwise the screen, or (for a group) one of the screens
   below it, is in a snapshot of an open subscription. */
CREATE OR ALTER FUNCTION dbo.fn_Company_MenuInPlan(@CompanyId INT, @MenuId INT)
RETURNS BIT
AS
BEGIN
    IF dbo.fn_Company_PlanFiltered(@CompanyId) = 0 RETURN 1;

    DECLARE @App INT = (SELECT AppModuleId FROM dbo.MenuItems WHERE MenuId = @MenuId);
    IF @App IS NULL OR EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleId = @App AND AppType = N'Personal') RETURN 1;

    /* an application the company has no open subscription for is not limited by tiers: the plan filter only works inside subscribed applications */
    IF NOT EXISTS (SELECT 1 FROM dbo.CompanySubscriptions WHERE CompanyId = @CompanyId AND ModuleId = @App AND State <> N'Cancelled') RETURN 1;

    DECLARE @In BIT = 0;
    ;WITH t AS
    (
        SELECT MenuId, 0 AS Depth FROM dbo.MenuItems WHERE MenuId = @MenuId
        UNION ALL
        SELECT m.MenuId, t.Depth + 1 FROM dbo.MenuItems m JOIN t ON m.ParentMenuId = t.MenuId WHERE t.Depth < 10
    )
    SELECT @In = CASE WHEN EXISTS (SELECT 1 FROM t
                                   JOIN dbo.SubscriptionMenus sm ON sm.MenuId = t.MenuId
                                   JOIN dbo.CompanySubscriptions s ON s.SubscriptionId = sm.SubscriptionId
                                   WHERE s.CompanyId = @CompanyId AND s.State <> N'Cancelled')
                      THEN 1 ELSE 0 END;
    RETURN @In;
END
GO

/* NULL = no limit (company not Managed; the callers apply it only while enforcement is on).
   Managed: 1 (the company itself) + the users bought while their ValidUntil is not past. */
CREATE OR ALTER FUNCTION dbo.fn_Company_LicensedUsers(@CompanyId INT)
RETURNS INT
AS
BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND BillingState = N'Managed') RETURN NULL;

    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    RETURN 1 + ISNULL((SELECT CASE WHEN l.ValidUntil IS NULL OR l.ValidUntil >= @Today THEN l.PurchasedUsers ELSE 0 END
                       FROM dbo.CompanyLicenses l WHERE l.CompanyId = @CompanyId), 0);
END
GO

/* NULL = no limit (company not Managed; the callers apply it only while enforcement is on).
   Managed: 1 + the branches bought while their ValidUntil is not past. */
CREATE OR ALTER FUNCTION dbo.fn_Company_LicensedBranches(@CompanyId INT)
RETURNS INT
AS
BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND BillingState = N'Managed') RETURN NULL;

    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    RETURN 1 + ISNULL((SELECT CASE WHEN l.ValidUntil IS NULL OR l.ValidUntil >= @Today THEN l.PurchasedBranches ELSE 0 END
                       FROM dbo.CompanyLicenses l WHERE l.CompanyId = @CompanyId), 0);
END
GO

/* The value of a feature for a company, from the snapshots of its open subscriptions: NULL = not
   limited, -1 = no limit, otherwise the largest value (0 when none has it). */
CREATE OR ALTER FUNCTION dbo.fn_Company_FeatureValue(@CompanyId INT, @FeatureKey NVARCHAR(50))
RETURNS INT
AS
BEGIN
    IF dbo.fn_Company_PlanFiltered(@CompanyId) = 0 RETURN NULL;

    IF EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s
               JOIN dbo.SubscriptionFeatures f ON f.SubscriptionId = s.SubscriptionId AND f.FeatureKey = @FeatureKey
               WHERE s.CompanyId = @CompanyId AND s.State <> N'Cancelled' AND f.Value = -1)
        RETURN -1;

    RETURN ISNULL((SELECT MAX(f.Value) FROM dbo.CompanySubscriptions s
                   JOIN dbo.SubscriptionFeatures f ON f.SubscriptionId = s.SubscriptionId AND f.FeatureKey = @FeatureKey
                   WHERE s.CompanyId = @CompanyId AND s.State <> N'Cancelled'), 0);
END
GO

/* Copy of MainDB 47 with @PurchasedBranches (NULL = unchanged). Users or branches may be left out:
   what is left out keeps its value (and the valid-until date when no users are given).
   One LicenseEvents row per call records both. */
CREATE OR ALTER PROCEDURE dbo.sp_CompanyLicense_Set
    @CompanyId          INT,
    @PurchasedUsers     INT           = NULL,
    @ValidUntil         DATE          = NULL,
    @Reason             NVARCHAR(400) = NULL,
    @RowVer             VARCHAR(20)   = NULL,
    @SavedBy            INT           = NULL,
    @Ip                 NVARCHAR(45)  = NULL,
    @Audit              BIT           = 1,
    @PurchasedBranches  INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    SET @Reason = NULLIF(LTRIM(RTRIM(ISNULL(@Reason, N''))), N'');

    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Tenant not found.' AS Message; RETURN; END
    IF @PurchasedUsers IS NULL AND @PurchasedBranches IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give the number of extra users or branches (0 or more).' AS Message; RETURN; END
    IF @PurchasedUsers < 0 OR @PurchasedUsers > 100000
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give the number of extra users (0 or more).' AS Message; RETURN; END
    IF @PurchasedBranches < 0 OR @PurchasedBranches > 100000
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give the number of extra branches (0 or more).' AS Message; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @OldUsers INT, @OldBranches INT, @OldUntil DATE, @OldVer VARCHAR(20);
    SELECT @OldUsers = PurchasedUsers, @OldBranches = PurchasedBranches, @OldUntil = ValidUntil,
           @OldVer = CONVERT(VARCHAR(20), CAST(RowVer AS BINARY(8)), 1)
    FROM dbo.CompanyLicenses WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId;

    IF @OldVer IS NOT NULL AND @RowVer IS NOT NULL AND @RowVer <> @OldVer
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Someone else changed the licenses meanwhile. Open the tenant again and repeat your change.' AS Message; RETURN; END

    DECLARE @NewUsers INT = ISNULL(@PurchasedUsers, ISNULL(@OldUsers, 0)),
            @NewBranches INT = ISNULL(@PurchasedBranches, ISNULL(@OldBranches, 0)),
            @NewUntil DATE = @ValidUntil;
    IF @NewUntil IS NULL AND (@PurchasedUsers IS NULL OR @NewUsers > 0 OR @NewBranches > 0)
        SET @NewUntil = @OldUntil;   /* what is left out or still bought keeps its date */
    IF (@NewUsers > 0 OR @NewBranches > 0) AND (@NewUntil IS NULL OR @NewUntil < @Today)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Extra users and branches need a valid-until date, today or later.' AS Message; RETURN; END

    IF @OldVer IS NULL
        INSERT INTO dbo.CompanyLicenses (CompanyId, PurchasedUsers, PurchasedBranches, ValidUntil, UpdatedBy)
        VALUES (@CompanyId, @NewUsers, @NewBranches, @NewUntil, @SavedBy);
    ELSE
        UPDATE dbo.CompanyLicenses SET PurchasedUsers = @NewUsers, PurchasedBranches = @NewBranches, ValidUntil = @NewUntil, UpdatedBy = @SavedBy,
               UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE CompanyId = @CompanyId;

    INSERT INTO dbo.LicenseEvents (CompanyId, OldUsers, NewUsers, OldValidUntil, NewValidUntil, Reason, PlatformUserId, OldPurchasedBranches, NewPurchasedBranches)
    VALUES (@CompanyId, @OldUsers, @NewUsers, @OldUntil, @NewUntil, @Reason, @SavedBy, @OldBranches, @NewBranches);
    UPDATE dbo.Companies SET EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;

    IF @Audit = 1
    BEGIN
        DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
                @Before NVARCHAR(MAX) = CASE WHEN @OldVer IS NULL THEN NULL
                        ELSE (SELECT @OldUsers AS PurchasedUsers, @OldBranches AS PurchasedBranches, @OldUntil AS ValidUntil FOR JSON PATH, WITHOUT_ARRAY_WRAPPER) END,
                @After NVARCHAR(MAX) = (SELECT @NewUsers AS PurchasedUsers, @NewBranches AS PurchasedBranches, @NewUntil AS ValidUntil, @Reason AS Reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
        EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'licenses.set', @EntityType = N'CompanyLicense',
             @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    END

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Licenses saved.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_User_GetMenusForCompany
    @UserId    INT,
    @CompanyId INT,
    @ModuleKey NVARCHAR(50) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @RoleId INT, @ModuleId INT, @UseCompanyRoles BIT = 0;

    SELECT @RoleId = r.RoleId,
           @UseCompanyRoles = CASE
               WHEN LTRIM(RTRIM(cu.RoleInCompany)) IN ('Admin', 'CompanyAdmin') THEN 0
               WHEN EXISTS (SELECT 1 FROM dbo.CompanyUserRoles cur
                            INNER JOIN dbo.CompanyRoles cr ON cr.CompanyRoleId = cur.CompanyRoleId
                                                          AND cr.CompanyId = cu.CompanyId AND cr.IsActive = 1
                            WHERE cur.CompanyId = cu.CompanyId AND cur.UserId = cu.UserId) THEN 1
               ELSE 0 END
    FROM dbo.CompanyUsers cu
    INNER JOIN dbo.Roles r ON r.RoleName = cu.RoleInCompany
    WHERE cu.UserId = @UserId
      AND cu.CompanyId = @CompanyId
      AND cu.IsActive = 1;

    IF NULLIF(@ModuleKey, '') IS NOT NULL
        SELECT @ModuleId = ModuleId FROM dbo.Modules WHERE ModuleKey = @ModuleKey;

    ;WITH Access AS
    (
        SELECT rma.MenuId, rma.CanView, rma.CanCreate, rma.CanEdit, rma.CanDelete
        FROM dbo.RoleMenuAccess rma
        WHERE @UseCompanyRoles = 0 AND rma.RoleId = @RoleId AND rma.CanView = 1

        UNION ALL

        SELECT a.MenuId,
               CAST(MAX(CAST(a.CanView   AS INT)) AS BIT),
               CAST(MAX(CAST(a.CanCreate AS INT)) AS BIT),
               CAST(MAX(CAST(a.CanEdit   AS INT)) AS BIT),
               CAST(MAX(CAST(a.CanDelete AS INT)) AS BIT)
        FROM dbo.CompanyUserRoles cur
        INNER JOIN dbo.CompanyRoles cr ON cr.CompanyRoleId = cur.CompanyRoleId AND cr.CompanyId = @CompanyId AND cr.IsActive = 1
        INNER JOIN dbo.CompanyRoleMenuAccess a ON a.CompanyRoleId = cr.CompanyRoleId AND a.CanView = 1
        WHERE @UseCompanyRoles = 1 AND cur.CompanyId = @CompanyId AND cur.UserId = @UserId
        GROUP BY a.MenuId
    ),
    Granted AS
    (
        SELECT m.MenuId, m.MenuName, m.MenuPath, m.Icon, m.ParentMenuId, m.SortOrder,
               a.CanView, a.CanCreate, a.CanEdit, a.CanDelete
        FROM dbo.MenuItems m
        INNER JOIN Access a ON a.MenuId = m.MenuId
        WHERE m.IsActive = 1
          AND (@ModuleId IS NULL OR m.AppModuleId IS NULL OR m.AppModuleId = @ModuleId)
          AND dbo.fn_Company_MenuInPlan(@CompanyId, m.MenuId) = 1
    )
    SELECT MenuId, MenuName, MenuPath, Icon, ParentMenuId, SortOrder,
           CanView, CanCreate, CanEdit, CanDelete
    FROM Granted

    UNION ALL

    SELECT p.MenuId, p.MenuName, p.MenuPath, p.Icon, p.ParentMenuId, p.SortOrder,
           CAST(1 AS BIT), CAST(0 AS BIT), CAST(0 AS BIT), CAST(0 AS BIT)
    FROM dbo.MenuItems p
    WHERE p.IsActive = 1
      AND p.MenuId IN (SELECT g.ParentMenuId FROM Granted g WHERE g.ParentMenuId IS NOT NULL)
      AND p.MenuId NOT IN (SELECT g.MenuId FROM Granted g)

    ORDER BY SortOrder, MenuId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Mgmt_GetMenuAccess
    @RoleId    INT,
    @CompanyId INT = NULL   /* with a company: InPlan tells whether the screen is in its plan */
AS
BEGIN
    SET NOCOUNT ON;
    SELECT
        m.MenuId, m.MenuName, m.MenuPath, m.ParentMenuId, m.SortOrder,
        ISNULL(rma.CanView, 0)   AS CanView,
        ISNULL(rma.CanCreate, 0) AS CanCreate,
        ISNULL(rma.CanEdit, 0)   AS CanEdit,
        ISNULL(rma.CanDelete, 0) AS CanDelete,
        CAST(CASE WHEN rma.RoleMenuAccessId IS NULL THEN 0 ELSE 1 END AS BIT) AS HasAccess,
        CASE WHEN @CompanyId IS NULL THEN CAST(1 AS BIT) ELSE dbo.fn_Company_MenuInPlan(@CompanyId, m.MenuId) END AS InPlan
    FROM dbo.MenuItems m
    LEFT JOIN dbo.RoleMenuAccess rma ON rma.MenuId = m.MenuId AND rma.RoleId = @RoleId
    WHERE m.IsActive = 1
    ORDER BY m.SortOrder, m.MenuId;
END
GO

/* adds LicensedBranches and TierName at the end of set 1; set 3 (features) reads the snapshot */
CREATE OR ALTER PROCEDURE dbo.sp_Company_GetEntitlement
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT c.CompanyId, c.CompanyName, c.Status, c.BillingState, c.EntitlementVersion,
           dbo.fn_Subscriptions_Enforced()        AS Enforced,
           dbo.fn_Company_LicensedUsers(c.CompanyId) AS LicensedUsers,
           dbo.fn_Company_UsedUsers(c.CompanyId)  AS UsedUsers,
           CAST(CASE WHEN c.BillingState = N'Managed' AND EXISTS (
                    SELECT 1 FROM dbo.CompanySubscriptions s JOIN dbo.Plans p ON p.PlanId = s.PlanId
                    WHERE s.CompanyId = c.CompanyId AND s.State <> N'Cancelled' AND p.ShowAds = 1)
                THEN 1 ELSE 0 END AS BIT)          AS ShowAds,
           l.PurchasedUsers, l.ValidUntil         AS LicensesValidUntil,
           c.SuspendReason,
           dbo.fn_Company_ReadOnly(c.CompanyId)   AS ReadOnly,
           ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'MaintenanceMessage'), N'') AS MaintenanceMessage,
           ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'AdsFrameUrl'), N'') AS AdsFrameUrl,
           dbo.fn_Company_LicensedBranches(c.CompanyId) AS LicensedBranches,
           ISNULL((SELECT TOP (1) t.TierName FROM dbo.CompanySubscriptions s2 JOIN dbo.Plans p2 ON p2.PlanId = s2.PlanId
                   JOIN dbo.PlanTiers t ON t.TierId = p2.TierId
                   WHERE s2.CompanyId = c.CompanyId AND s2.State <> N'Cancelled' ORDER BY t.TierId DESC), N'') AS TierName
    FROM dbo.Companies c
    LEFT JOIN dbo.CompanyLicenses l ON l.CompanyId = c.CompanyId
    WHERE c.CompanyId = @CompanyId;

    SELECT m.ModuleKey, m.ModuleName, p.PlanCode, p.PlanName, s.State, s.BillingCycle, s.StartDate,
           s.TrialEndsOn, s.PeriodEndsOn, s.GraceEndsOn, p.ShowAds, p.IncludedUsers
    FROM dbo.CompanySubscriptions s
    JOIN dbo.Modules m ON m.ModuleId = s.ModuleId
    JOIN dbo.Plans p   ON p.PlanId = s.PlanId
    WHERE s.CompanyId = @CompanyId AND s.State <> N'Cancelled'
    ORDER BY m.SortOrder, m.ModuleName;

    SELECT m.ModuleKey, f.FeatureKey, f.Value
    FROM dbo.CompanySubscriptions s
    JOIN dbo.Modules m      ON m.ModuleId = s.ModuleId
    JOIN dbo.SubscriptionFeatures f ON f.SubscriptionId = s.SubscriptionId
    WHERE s.CompanyId = @CompanyId AND s.State <> N'Cancelled';

    SELECT ff.FlagKey, CAST(ISNULL(cf.IsOn, ff.DefaultOn) AS BIT) AS IsOn
    FROM dbo.FeatureFlags ff
    LEFT JOIN dbo.CompanyFeatureFlags cf ON cf.FlagKey = ff.FlagKey AND cf.CompanyId = @CompanyId
    WHERE ff.IsActive = 1;

    SELECT cu.UserId
    FROM dbo.CompanyUsers cu
    WHERE cu.CompanyId = @CompanyId AND cu.IsActive = 1 AND LTRIM(RTRIM(cu.RoleInCompany)) IN (N'Admin', N'CompanyAdmin');
END
GO

/* -----------------------------------------------------------------------------
   Section 5 . Screens of a module outside the company's plan (the API refuses their actions)
   Nothing is returned for a company whose plans are not enforced.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Company_MenusOutsidePlan
    @CompanyId INT,
    @ModuleKey NVARCHAR(50)
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_Company_PlanFiltered(@CompanyId) = 0
    BEGIN
        SELECT CAST(NULL AS NVARCHAR(200)) AS MenuPath WHERE 1 = 0;
        RETURN;
    END

    DECLARE @ModuleId INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = @ModuleKey);

    SELECT m.MenuPath
    FROM dbo.MenuItems m
    WHERE m.IsActive = 1 AND NULLIF(m.MenuPath, N'') IS NOT NULL
      AND (@ModuleId IS NULL OR m.AppModuleId IS NULL OR m.AppModuleId = @ModuleId)
      AND dbo.fn_Company_MenuInPlan(@CompanyId, m.MenuId) = 0;
END
GO

/* -----------------------------------------------------------------------------
   Section 5b . The tenant's role editor: menus outside the plan (InPlan, last column of set 1)
   Same as MainDB 33 plus InPlan = dbo.fn_Company_MenuInPlan. Nothing is hidden: the editor greys the row.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_CompanyAccess_GetOverview
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;

    -- 0: the modules the company has
    SELECT m.ModuleId, m.ModuleKey, m.ModuleName, ISNULL(m.Icon, '') AS Icon, m.SortOrder
    FROM dbo.Modules m
    INNER JOIN dbo.CompanyModules cm ON cm.ModuleId = m.ModuleId AND cm.CompanyId = @CompanyId AND cm.IsEnabled = 1
    WHERE m.IsActive = 1 AND m.IsReleased = 1 AND m.AppType = 'Commercial'
    ORDER BY m.SortOrder, m.ModuleName;

    -- 1: the pages of those modules
    SELECT mi.MenuId, mi.MenuName, ISNULL(p.MenuName, '') AS GroupName, m.ModuleKey, mi.SortOrder,
           dbo.fn_Company_MenuInPlan(@CompanyId, mi.MenuId) AS InPlan
    FROM dbo.MenuItems mi
    INNER JOIN dbo.Modules m ON m.ModuleId = mi.AppModuleId AND m.IsActive = 1 AND m.IsReleased = 1 AND m.AppType = 'Commercial'
    INNER JOIN dbo.CompanyModules cm ON cm.ModuleId = m.ModuleId AND cm.CompanyId = @CompanyId AND cm.IsEnabled = 1
    LEFT  JOIN dbo.MenuItems p ON p.MenuId = mi.ParentMenuId
    WHERE mi.IsActive = 1 AND NULLIF(LTRIM(RTRIM(mi.MenuPath)), '') IS NOT NULL
    ORDER BY ISNULL(p.SortOrder, mi.SortOrder), mi.SortOrder, mi.MenuId;

    -- 2: the company's roles
    SELECT r.CompanyRoleId, r.RoleName, ISNULL(r.Description, '') AS Description, r.AccessLevel,
           (SELECT COUNT(*) FROM dbo.CompanyUserRoles x WHERE x.CompanyRoleId = r.CompanyRoleId) AS UserCount
    FROM dbo.CompanyRoles r
    WHERE r.CompanyId = @CompanyId AND r.IsActive = 1
    ORDER BY r.RoleName;

    -- 3: the modules of each role
    SELECT rm.CompanyRoleId, m.ModuleKey
    FROM dbo.CompanyRoleModules rm
    INNER JOIN dbo.CompanyRoles r ON r.CompanyRoleId = rm.CompanyRoleId AND r.CompanyId = @CompanyId AND r.IsActive = 1
    INNER JOIN dbo.Modules m ON m.ModuleId = rm.ModuleId;

    -- 4: the permissions of each role
    SELECT a.CompanyRoleId, a.MenuId, a.CanView, a.CanCreate, a.CanEdit, a.CanDelete
    FROM dbo.CompanyRoleMenuAccess a
    INNER JOIN dbo.CompanyRoles r ON r.CompanyRoleId = a.CompanyRoleId AND r.CompanyId = @CompanyId AND r.IsActive = 1;

    -- 5: the members
    SELECT u.UserId, u.FullName, u.Email, ISNULL(u.MobileNumber, '') AS MobileNumber, cu.RoleInCompany,
           CAST(CASE WHEN u.IsActive = 1 AND cu.IsActive = 1 THEN 1 ELSE 0 END AS BIT) AS IsActive,
           CAST(CASE WHEN LTRIM(RTRIM(cu.RoleInCompany)) IN ('Admin', 'CompanyAdmin') THEN 1 ELSE 0 END AS BIT) AS IsTenantAdmin,
           CAST(CASE WHEN cam.UserId IS NULL THEN 0 ELSE 1 END AS BIT) AS CanManage
    FROM dbo.CompanyUsers cu
    INNER JOIN dbo.Users u ON u.UserId = cu.UserId
    LEFT  JOIN dbo.CompanyAccessManagers cam ON cam.CompanyId = cu.CompanyId AND cam.UserId = cu.UserId
    WHERE cu.CompanyId = @CompanyId
    ORDER BY CASE WHEN LTRIM(RTRIM(cu.RoleInCompany)) IN ('Admin', 'CompanyAdmin') THEN 0 ELSE 1 END, u.FullName;

    -- 6: who has which role
    SELECT cur.UserId, cur.CompanyRoleId
    FROM dbo.CompanyUserRoles cur
    INNER JOIN dbo.CompanyRoles r ON r.CompanyRoleId = cur.CompanyRoleId AND r.CompanyId = @CompanyId AND r.IsActive = 1
    WHERE cur.CompanyId = @CompanyId;

    -- 7: which modules each member can open
    SELECT uma.UserId, m.ModuleKey
    FROM dbo.UserModuleAccess uma
    INNER JOIN dbo.Modules m ON m.ModuleId = uma.ModuleId AND m.IsActive = 1 AND m.IsReleased = 1 AND m.AppType = 'Commercial'
    INNER JOIN dbo.CompanyModules cm ON cm.ModuleId = m.ModuleId AND cm.CompanyId = uma.CompanyId AND cm.IsEnabled = 1
    WHERE uma.CompanyId = @CompanyId;
END
GO

/* -----------------------------------------------------------------------------
   Section 6 . Plans: tier, remove (switch off when used), release rule, catalogue read
   ----------------------------------------------------------------------------- */
GO
/* 1 when the plan was ever used: a subscription has it, left it by a plan change, a payment line
   or an upgrade request names it. Such a plan is switched off, never deleted. */
CREATE OR ALTER FUNCTION dbo.fn_Plan_EverUsed(@PlanId INT)
RETURNS BIT
AS
BEGIN
    RETURN CASE WHEN EXISTS (SELECT 1 FROM dbo.CompanySubscriptions WHERE PlanId = @PlanId)
                  OR EXISTS (SELECT 1 FROM dbo.SubscriptionEvents WHERE OldPlanId = @PlanId OR NewPlanId = @PlanId)
                  OR EXISTS (SELECT 1 FROM dbo.PlatformPaymentLines WHERE PlanId = @PlanId)
                  OR EXISTS (SELECT 1 FROM dbo.UpgradeRequests WHERE WantedPlanId = @PlanId)
                THEN 1 ELSE 0 END;
END
GO
CREATE OR ALTER PROCEDURE dbo.sp_Plan_Save
    @PlanId          INT,
    @ModuleId        INT,
    @PlanCode        NVARCHAR(40),
    @PlanName        NVARCHAR(100),
    @SortOrder       INT           = 0,
    @Description     NVARCHAR(400) = NULL,
    @IsFree          BIT           = 0,
    @IsDefaultTrial  BIT           = 0,
    @TrialDays       INT           = 0,
    @GraceDays       INT           = 7,
    @IncludedUsers   INT           = 1,   /* ignored: users are licensed per company (MainDB 66) */
    @ShowAds         BIT           = 0,
    @IsPublic        BIT           = 1,
    @IsActive        BIT           = 1,
    @RowVer          VARCHAR(20)   = NULL,
    @TierId          INT           = NULL,   /* NULL keeps the plan's tier (a new plan is Enterprise) */
    @FeaturesJson    NVARCHAR(MAX) = NULL,
    @SavedBy         INT,
    @Ip              NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    SET @PlanId    = ISNULL(@PlanId, 0);
    SET @PlanCode  = UPPER(LTRIM(RTRIM(ISNULL(@PlanCode, N''))));
    SET @PlanName  = LTRIM(RTRIM(ISNULL(@PlanName, N'')));
    SET @Description = NULLIF(LTRIM(RTRIM(ISNULL(@Description, N''))), N'');
    SET @IsFree = ISNULL(@IsFree, 0);
    SET @IsDefaultTrial = CASE WHEN @IsFree = 1 THEN 0 ELSE ISNULL(@IsDefaultTrial, 0) END;
    SET @TrialDays = CASE WHEN @IsFree = 1 THEN 0 ELSE ISNULL(@TrialDays, 0) END;
    SET @IsActive = ISNULL(@IsActive, 1);

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF @PlanCode = N'' OR @PlanCode LIKE N'%[^A-Z0-9_-]%' OR LEN(@PlanCode) < 2
        SET @Fail = N'The plan code needs 2 to 40 letters, digits, - or _.';
    ELSE IF @PlanName = N''
        SET @Fail = N'Give the plan a name.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleId = @ModuleId AND AppType = N'Commercial')
        SET @Fail = N'Plans belong to a commercial application.';
    ELSE IF ISNULL(@TrialDays, -1) NOT BETWEEN 0 AND 365 OR ISNULL(@GraceDays, -1) NOT BETWEEN 0 AND 90
        SET @Fail = N'Trial days are 0 to 365 and grace days 0 to 90.';
    ELSE IF @TierId IS NOT NULL AND @TierId NOT BETWEEN 1 AND 4
        SET @Fail = N'Choose a tier from Basic to Enterprise.';
    ELSE IF @IsDefaultTrial = 1 AND @TrialDays < 1
        SET @Fail = N'The default trial plan needs at least 1 trial day.';
    ELSE IF @IsDefaultTrial = 1 AND @IsActive = 0
        SET @Fail = N'An inactive plan cannot be the default trial.';
    ELSE IF @FeaturesJson IS NOT NULL AND ISJSON(@FeaturesJson) = 0
        SET @Fail = N'The feature values are not valid.';

    IF @Fail IS NOT NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, @Fail AS Message, 0 AS PlanId; RETURN; END

    /* a released commercial application keeps at least one active plan */
    IF @PlanId > 0 AND @IsActive = 0
       AND EXISTS (SELECT 1 FROM dbo.Plans p INNER JOIN dbo.Modules m ON m.ModuleId = p.ModuleId
                   WHERE p.PlanId = @PlanId AND p.IsActive = 1 AND m.AppType = N'Commercial' AND m.IsReleased = 1)
       AND NOT EXISTS (SELECT 1 FROM dbo.Plans o WHERE o.ModuleId = @ModuleId AND o.IsActive = 1 AND o.PlanId <> @PlanId)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'This is the last active plan of a released application. Add another plan or stop the release first.' AS Message, 0 AS PlanId; RETURN; END

    DECLARE @Features TABLE (FeatureKey NVARCHAR(50) PRIMARY KEY, Value INT NOT NULL);
    INSERT INTO @Features (FeatureKey, Value)
    SELECT f.FeatureKey, MAX(TRY_CAST(j.[value] AS INT))
    FROM OPENJSON(ISNULL(@FeaturesJson, N'[]')) WITH (featureKey NVARCHAR(50) '$.featureKey', [value] NVARCHAR(20) '$.value') j
    INNER JOIN dbo.ModuleFeatures f ON f.ModuleId = @ModuleId AND f.FeatureKey = j.featureKey
    GROUP BY f.FeatureKey;

    IF EXISTS (SELECT 1 FROM @Features w
               INNER JOIN dbo.ModuleFeatures f ON f.ModuleId = @ModuleId AND f.FeatureKey = w.FeatureKey
               WHERE w.Value IS NULL OR w.Value < -1 OR (f.ValueType = N'Flag' AND w.Value NOT IN (0, 1)))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'A switch is on or off; a limit is a number (-1 = no limit).' AS Message, 0 AS PlanId; RETURN; END

    BEGIN TRANSACTION;

    IF @PlanId > 0 AND @IsActive = 0
       AND EXISTS (SELECT 1 FROM dbo.Plans WHERE PlanId = @PlanId AND IsActive = 1)
       AND EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleId = @ModuleId AND AppType = N'Commercial' AND IsReleased = 1)
       AND NOT EXISTS (SELECT 1 FROM dbo.Plans WITH (UPDLOCK, HOLDLOCK) WHERE ModuleId = @ModuleId AND IsActive = 1 AND PlanId <> @PlanId)
    BEGIN COMMIT TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'This is the last active plan of a released application. Add another plan or stop the release first.' AS Message, 0 AS PlanId; RETURN; END

    DECLARE @Before NVARCHAR(MAX) = NULL, @IsNew BIT = CASE WHEN @PlanId = 0 THEN 1 ELSE 0 END;

    IF @IsNew = 0
    BEGIN
        DECLARE @OldModule INT, @OldVer VARCHAR(20), @OldFree BIT, @OldActive BIT;
        SELECT @OldModule = ModuleId, @OldVer = CONVERT(VARCHAR(20), CAST(RowVer AS BINARY(8)), 1), @OldFree = IsFree, @OldActive = IsActive
        FROM dbo.Plans WITH (UPDLOCK, HOLDLOCK) WHERE PlanId = @PlanId;

        IF @OldModule IS NULL
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Plan not found.' AS Message, 0 AS PlanId; RETURN; END
        IF @OldModule <> @ModuleId
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'A plan cannot move to another application.' AS Message, 0 AS PlanId; RETURN; END
        IF @RowVer IS NULL OR @RowVer <> @OldVer
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Someone else changed this plan meanwhile. Open it again and repeat your change.' AS Message, 0 AS PlanId; RETURN; END

        -- the product's Free plan stays: a company drops to it when a period ends
        IF @OldFree = 1 AND @OldActive = 1 AND (@IsFree = 0 OR @IsActive = 0)
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'This is the Free plan of the application; it stays free and active. Make another plan Free first.' AS Message, 0 AS PlanId; RETURN; END

        SET @Before = (SELECT p.PlanCode, p.PlanName, p.SortOrder, p.Description, p.IsFree, p.IsDefaultTrial, p.TrialDays, p.GraceDays,
                              p.TierId, p.ShowAds, p.IsPublic, p.IsActive,
                              (SELECT pf.FeatureKey, pf.Value FROM dbo.PlanFeatures pf WHERE pf.PlanId = p.PlanId ORDER BY pf.FeatureKey FOR JSON PATH) AS Features
                       FROM dbo.Plans p WHERE p.PlanId = @PlanId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    END

    IF EXISTS (SELECT 1 FROM dbo.Plans WITH (UPDLOCK, HOLDLOCK) WHERE ModuleId = @ModuleId AND PlanCode = @PlanCode AND PlanId <> @PlanId)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Another plan of this application has this code.' AS Message, 0 AS PlanId; RETURN; END
    IF @IsFree = 1 AND @IsActive = 1 AND EXISTS (SELECT 1 FROM dbo.Plans WHERE ModuleId = @ModuleId AND IsFree = 1 AND IsActive = 1 AND PlanId <> @PlanId)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'This application already has a Free plan.' AS Message, 0 AS PlanId; RETURN; END
    IF @IsDefaultTrial = 1 AND EXISTS (SELECT 1 FROM dbo.Plans WHERE ModuleId = @ModuleId AND IsDefaultTrial = 1 AND IsActive = 1 AND PlanId <> @PlanId)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Another plan of this application is already the default trial.' AS Message, 0 AS PlanId; RETURN; END
    IF @IsFree = 1 AND EXISTS (SELECT 1 FROM dbo.PlanPrices WHERE PlanId = @PlanId AND (EffectiveTo IS NULL OR EffectiveTo >= CAST(@Now AS DATE)))
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'A Free plan has no price: end its prices first.' AS Message, 0 AS PlanId; RETURN; END

    IF @IsNew = 1
    BEGIN
        INSERT INTO dbo.Plans (ModuleId, PlanCode, PlanName, SortOrder, Description, IsFree, IsDefaultTrial, TrialDays, GraceDays,
                               IncludedUsers, TierId, ShowAds, IsPublic, IsActive, CreatedBy)
        VALUES (@ModuleId, @PlanCode, @PlanName, ISNULL(@SortOrder, 0), @Description, @IsFree, @IsDefaultTrial, @TrialDays, @GraceDays,
                1, ISNULL(@TierId, 4), ISNULL(@ShowAds, 0), ISNULL(@IsPublic, 1), @IsActive, @SavedBy);
        SET @PlanId = SCOPE_IDENTITY();
    END
    ELSE
        UPDATE dbo.Plans
        SET PlanCode = @PlanCode, PlanName = @PlanName, SortOrder = ISNULL(@SortOrder, 0), Description = @Description,
            IsFree = @IsFree, IsDefaultTrial = @IsDefaultTrial, TrialDays = @TrialDays, GraceDays = @GraceDays,
            TierId = ISNULL(@TierId, TierId), ShowAds = ISNULL(@ShowAds, 0), IsPublic = ISNULL(@IsPublic, 1), IsActive = @IsActive,
            UpdatedBy = @SavedBy, UpdatedAt = @Now
        WHERE PlanId = @PlanId;

    IF @FeaturesJson IS NOT NULL
    BEGIN
        DELETE FROM dbo.PlanFeatures WHERE PlanId = @PlanId AND FeatureKey NOT IN (SELECT FeatureKey FROM @Features);
        UPDATE pf SET Value = w.Value FROM dbo.PlanFeatures pf INNER JOIN @Features w ON w.FeatureKey = pf.FeatureKey WHERE pf.PlanId = @PlanId;
        INSERT INTO dbo.PlanFeatures (PlanId, FeatureKey, Value)
        SELECT @PlanId, w.FeatureKey, w.Value FROM @Features w
        WHERE NOT EXISTS (SELECT 1 FROM dbo.PlanFeatures pf WHERE pf.PlanId = @PlanId AND pf.FeatureKey = w.FeatureKey);
    END

    DECLARE @After NVARCHAR(MAX) = (SELECT p.PlanCode, p.PlanName, p.SortOrder, p.Description, p.IsFree, p.IsDefaultTrial, p.TrialDays, p.GraceDays,
                                           p.TierId, p.ShowAds, p.IsPublic, p.IsActive,
                                           (SELECT pf.FeatureKey, pf.Value FROM dbo.PlanFeatures pf WHERE pf.PlanId = p.PlanId ORDER BY pf.FeatureKey FOR JSON PATH) AS Features
                                    FROM dbo.Plans p WHERE p.PlanId = @PlanId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    DECLARE @EntityId NVARCHAR(60) = CAST(@PlanId AS NVARCHAR(60)),
            @AuditAction NVARCHAR(80) = CASE WHEN @IsNew = 1 THEN N'plan.create' ELSE N'plan.update' END;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @AuditAction, @EntityType = N'Plan',
         @EntityId = @EntityId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Plan saved.' AS Message, @PlanId AS PlanId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Catalogue_Get
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    -- 1. products: the commercial applications
    SELECT m.ModuleId, m.ModuleKey, m.ModuleName, m.Icon, m.IsReleased, m.IsActive, m.SortOrder
    FROM dbo.Modules m
    WHERE m.AppType = N'Commercial'
    ORDER BY m.SortOrder, m.ModuleName;

    -- 2. plans
    SELECT p.PlanId, p.ModuleId, p.PlanCode, p.PlanName, p.SortOrder, ISNULL(p.Description, N'') AS Description,
           p.IsFree, p.IsDefaultTrial, p.TrialDays, p.GraceDays, p.IncludedUsers, p.ShowAds, p.IsPublic, p.IsActive,
           CONVERT(VARCHAR(20), CAST(p.RowVer AS BINARY(8)), 1) AS RowVer,
           p.TierId,
           dbo.fn_Plan_EverUsed(p.PlanId) AS InUse
    FROM dbo.Plans p
    INNER JOIN dbo.Modules m ON m.ModuleId = p.ModuleId AND m.AppType = N'Commercial'
    ORDER BY p.ModuleId, p.SortOrder, p.PlanName;

    -- 3. prices: every row (history included), newest first per cycle
    SELECT pp.PlanPriceId, pp.PlanId, pp.BillingCycle, pp.Price, pp.GstPercent, pp.EffectiveFrom, pp.EffectiveTo,
           CAST(CASE WHEN pp.EffectiveFrom <= @Today AND (pp.EffectiveTo IS NULL OR pp.EffectiveTo >= @Today) THEN 1 ELSE 0 END AS BIT) AS IsCurrent
    FROM dbo.PlanPrices pp
    ORDER BY pp.PlanId, pp.BillingCycle, pp.EffectiveFrom DESC;

    -- 4. features of each product
    SELECT f.ModuleId, f.FeatureKey, f.Name, f.ValueType, ISNULL(f.Description, N'') AS Description, f.SortOrder, f.IsActive
    FROM dbo.ModuleFeatures f
    ORDER BY f.ModuleId, f.SortOrder, f.Name;

    -- 5. feature values of each plan
    SELECT pf.PlanId, pf.FeatureKey, pf.Value
    FROM dbo.PlanFeatures pf;

    -- 6. tiers
    SELECT t.TierId, t.TierKey, t.TierName, t.SortOrder FROM dbo.PlanTiers t ORDER BY t.SortOrder;

    -- 7. branch license prices (history included, newest first per cycle)
    SELECT bp.BranchLicensePriceId, bp.BillingCycle, bp.Price, bp.GstPercent, bp.EffectiveFrom, bp.EffectiveTo,
           CAST(CASE WHEN bp.EffectiveFrom <= @Today AND (bp.EffectiveTo IS NULL OR bp.EffectiveTo >= @Today) THEN 1 ELSE 0 END AS BIT) AS IsCurrent
    FROM dbo.BranchLicensePrices bp
    ORDER BY bp.BillingCycle, bp.EffectiveFrom DESC;
END
GO

/* A plan no subscription ever used is deleted with its prices and feature values; one that was
   used is only switched off (the history of the subscriptions keeps pointing at it).
   Returns Success, Message, Result ('deleted' | 'deactivated'). */
CREATE OR ALTER PROCEDURE dbo.sp_Plan_Remove
    @PlanId  INT,
    @SavedBy INT          = NULL,
    @Ip      NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ModuleId INT, @IsActive BIT, @IsFree BIT, @Code NVARCHAR(40);
    SELECT @ModuleId = ModuleId, @IsActive = IsActive, @IsFree = IsFree, @Code = PlanCode FROM dbo.Plans WHERE PlanId = @PlanId;
    IF @ModuleId IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Plan not found.' AS Message, CAST(NULL AS NVARCHAR(20)) AS Result; RETURN; END
    IF @IsActive = 1 AND @IsFree = 1
    BEGIN SELECT CAST(0 AS INT) AS Success, N'This is the Free plan of the application; it stays free and active. Make another plan Free first.' AS Message, CAST(NULL AS NVARCHAR(20)) AS Result; RETURN; END
    IF @IsActive = 1
       AND EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleId = @ModuleId AND AppType = N'Commercial' AND IsReleased = 1)
       AND NOT EXISTS (SELECT 1 FROM dbo.Plans WHERE ModuleId = @ModuleId AND IsActive = 1 AND PlanId <> @PlanId)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'This is the last active plan of a released application. Add another plan or stop the release first.' AS Message, CAST(NULL AS NVARCHAR(20)) AS Result; RETURN; END

    BEGIN TRANSACTION;
    /* the rule again under a lock on the application's plans (nothing is changed yet, so COMMIT only closes the transaction) */
    IF @IsActive = 1
       AND EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleId = @ModuleId AND AppType = N'Commercial' AND IsReleased = 1)
       AND NOT EXISTS (SELECT 1 FROM dbo.Plans WITH (UPDLOCK, HOLDLOCK) WHERE ModuleId = @ModuleId AND IsActive = 1 AND PlanId <> @PlanId)
    BEGIN COMMIT TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'This is the last active plan of a released application. Add another plan or stop the release first.' AS Message, CAST(NULL AS NVARCHAR(20)) AS Result; RETURN; END
    DECLARE @Before NVARCHAR(MAX) = (SELECT p.PlanCode, p.PlanName, p.TierId, p.IsActive, p.IsDefaultTrial FROM dbo.Plans p WHERE p.PlanId = @PlanId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    DECLARE @Result NVARCHAR(20), @EntityId NVARCHAR(60) = CAST(@PlanId AS NVARCHAR(60));

    IF dbo.fn_Plan_EverUsed(@PlanId) = 1
    BEGIN
        UPDATE dbo.Plans SET IsActive = 0, IsDefaultTrial = 0, UpdatedBy = @SavedBy, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE PlanId = @PlanId;
        SET @Result = N'deactivated';
    END
    ELSE
    BEGIN
        DELETE FROM dbo.PlanPrices WHERE PlanId = @PlanId;
        DELETE FROM dbo.PlanFeatures WHERE PlanId = @PlanId;
        DELETE FROM dbo.Plans WHERE PlanId = @PlanId;
        SET @Result = N'deleted';
    END

    DECLARE @After NVARCHAR(MAX) = (SELECT @Result AS Result FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'plan.remove', @EntityType = N'Plan',
         @EntityId = @EntityId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, CASE WHEN @Result = N'deleted' THEN N'Plan deleted.' ELSE N'Plan switched off: companies already used it.' END AS Message, @Result AS Result;
END
GO
CREATE OR ALTER PROCEDURE dbo.sp_Platform_SaveModule
    @ModuleId    INT,
    @ModuleKey   NVARCHAR(50),
    @ModuleName  NVARCHAR(150),
    @Description NVARCHAR(400) = NULL,
    @Icon        NVARCHAR(100) = NULL,
    @Family      NVARCHAR(100) = NULL,
    @AppType     NVARCHAR(20),
    @RoutePath   NVARCHAR(200) = NULL,
    @SortOrder   INT = 0,
    @IsReleased  BIT = 0,
    @IsActive    BIT = 1
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @CurrentKey NVARCHAR(50), @CurrentType NVARCHAR(20), @CurrentReleased BIT;

    SET @ModuleId    = ISNULL(@ModuleId, 0);
    SET @ModuleKey   = UPPER(LTRIM(RTRIM(ISNULL(@ModuleKey, ''))));
    SET @ModuleName  = LTRIM(RTRIM(ISNULL(@ModuleName, '')));
    SET @Description = NULLIF(LTRIM(RTRIM(ISNULL(@Description, ''))), '');
    SET @Icon        = NULLIF(LTRIM(RTRIM(ISNULL(@Icon, ''))), '');
    SET @Family      = NULLIF(LTRIM(RTRIM(ISNULL(@Family, ''))), '');
    SET @RoutePath   = NULLIF(LTRIM(RTRIM(ISNULL(@RoutePath, ''))), '');
    SET @IsReleased  = ISNULL(@IsReleased, 0);
    SET @IsActive    = ISNULL(@IsActive, 1);

    IF @ModuleKey = '' OR @ModuleName = ''
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Key and name are required' AS Message, CAST(0 AS INT) AS ModuleId; RETURN;
    END
    IF ISNULL(@AppType, '') NOT IN ('Personal', 'Commercial')
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Choose Personal or Commercial' AS Message, CAST(0 AS INT) AS ModuleId; RETURN;
    END
    /* every new company is subscribed to SERVICE (sp_Company_Create): it must stay subscribable */
    IF @ModuleKey = 'SERVICE' AND @AppType <> 'Commercial'
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'The Service application is commercial' AS Message, CAST(0 AS INT) AS ModuleId; RETURN;
    END
    IF @AppType = 'Personal' AND @IsReleased = 1 AND @RoutePath IS NULL
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'A personal application needs a route before it is released' AS Message, CAST(0 AS INT) AS ModuleId; RETURN;
    END

    BEGIN TRANSACTION;

    IF @ModuleId = 0
    BEGIN
        IF EXISTS (SELECT 1 FROM dbo.Modules WITH (UPDLOCK, HOLDLOCK) WHERE ModuleKey = @ModuleKey)
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'The key is already used' AS Message, CAST(0 AS INT) AS ModuleId; RETURN;
        END

        /* the release rule applies to the change to Released only (nothing is written yet: COMMIT just closes the transaction) */
        IF @AppType = 'Commercial' AND @IsReleased = 1
        BEGIN
            COMMIT TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'A commercial application needs at least one active plan before it is released.' AS Message, CAST(0 AS INT) AS ModuleId; RETURN;
        END

        INSERT INTO dbo.Modules (ModuleKey, ModuleName, Description, Icon, Family, AppType, RoutePath, SortOrder, IsReleased, IsActive)
        VALUES (@ModuleKey, @ModuleName, @Description, @Icon, @Family, @AppType, @RoutePath, ISNULL(@SortOrder, 0), @IsReleased, @IsActive);

        SET @ModuleId = SCOPE_IDENTITY();

        COMMIT TRANSACTION;
        SELECT CAST(1 AS INT) AS Success, 'Application added' AS Message, @ModuleId AS ModuleId; RETURN;
    END

    SELECT @CurrentKey = ModuleKey, @CurrentType = AppType, @CurrentReleased = IsReleased
    FROM dbo.Modules WITH (UPDLOCK, HOLDLOCK)
    WHERE ModuleId = @ModuleId;

    IF @CurrentKey IS NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, 'Application not found' AS Message, CAST(0 AS INT) AS ModuleId; RETURN;
    END
    IF @CurrentKey <> @ModuleKey
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, 'The key of an application cannot be changed' AS Message, CAST(0 AS INT) AS ModuleId; RETURN;
    END
    IF @CurrentType <> @AppType
       AND EXISTS (SELECT 1 FROM dbo.CompanyModules WHERE ModuleId = @ModuleId)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, 'The type cannot be changed while a company is subscribed' AS Message, CAST(0 AS INT) AS ModuleId; RETURN;
    END

    IF @AppType = 'Commercial' AND @IsReleased = 1 AND (@CurrentReleased = 0 OR @CurrentType <> 'Commercial')
       AND NOT EXISTS (SELECT 1 FROM dbo.Plans WITH (UPDLOCK, HOLDLOCK) WHERE ModuleId = @ModuleId AND IsActive = 1)
    BEGIN
        COMMIT TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, 'A commercial application needs at least one active plan before it is released.' AS Message, CAST(0 AS INT) AS ModuleId; RETURN;
    END

    UPDATE dbo.Modules
    SET ModuleName = @ModuleName, Description = @Description, Icon = @Icon, Family = @Family,
        AppType = @AppType, RoutePath = @RoutePath, SortOrder = ISNULL(@SortOrder, 0),
        IsReleased = @IsReleased, IsActive = @IsActive
    WHERE ModuleId = @ModuleId;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, 'Application saved' AS Message, @ModuleId AS ModuleId;
END
GO

GO

/* -----------------------------------------------------------------------------
   Section 7 . Menus: tier on save and list, give a screen to the companies already subscribed
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Platform_SaveMenu
    @MenuId       INT,
    @MenuName     NVARCHAR(150),
    @MenuPath     NVARCHAR(300) = NULL,
    @Icon         NVARCHAR(100) = NULL,
    @ParentMenuId INT = NULL,
    @SortOrder    INT = 0,
    @IsActive     BIT = 1,
    @Module       NVARCHAR(50) = NULL,
    @TierId       INT = NULL,       /* NULL: a new menu is Basic, an existing one keeps its tier */
    @AppModuleId  INT = NULL        /* the application of a new menu; NULL on an existing menu keeps it */
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @MenuId       = ISNULL(@MenuId, 0);
    SET @MenuName     = LTRIM(RTRIM(ISNULL(@MenuName, '')));
    SET @MenuPath     = NULLIF(LTRIM(RTRIM(ISNULL(@MenuPath, ''))), '');
    SET @ParentMenuId = NULLIF(@ParentMenuId, 0);
    SET @Module       = ISNULL(NULLIF(LTRIM(RTRIM(ISNULL(@Module, ''))), ''), 'Services');

    IF @TierId IS NOT NULL AND @TierId NOT BETWEEN 1 AND 4
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Choose a tier from Basic to Enterprise' AS Message, CAST(0 AS INT) AS MenuId; RETURN;
    END
    IF @AppModuleId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleId = @AppModuleId)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Choose an application that exists' AS Message, CAST(0 AS INT) AS MenuId; RETURN;
    END
    IF @MenuName = ''
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Menu name is required' AS Message, CAST(0 AS INT) AS MenuId; RETURN;
    END
    IF @ParentMenuId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.MenuItems WHERE MenuId = @ParentMenuId)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Parent menu not found' AS Message, CAST(0 AS INT) AS MenuId; RETURN;
    END
    IF @ParentMenuId IS NOT NULL AND @ParentMenuId = @MenuId
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'A menu cannot be its own parent' AS Message, CAST(0 AS INT) AS MenuId; RETURN;
    END
    /* the sidebar has two levels: a parent cannot itself be a child */
    IF @ParentMenuId IS NOT NULL
       AND EXISTS (SELECT 1 FROM dbo.MenuItems WHERE MenuId = @ParentMenuId AND ParentMenuId IS NOT NULL)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Choose a top-level menu as parent' AS Message, CAST(0 AS INT) AS MenuId; RETURN;
    END
    IF @ParentMenuId IS NOT NULL AND @MenuId > 0
       AND EXISTS (SELECT 1 FROM dbo.MenuItems WHERE ParentMenuId = @MenuId)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'This menu has sub-menus and must stay top-level' AS Message, CAST(0 AS INT) AS MenuId; RETURN;
    END
    IF @MenuPath IS NOT NULL
       AND EXISTS (SELECT 1 FROM dbo.MenuItems WHERE MenuPath = @MenuPath AND MenuId <> @MenuId)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Another menu already uses this path' AS Message, CAST(0 AS INT) AS MenuId; RETURN;
    END

    BEGIN TRANSACTION;

    IF @MenuId = 0
    BEGIN
        INSERT INTO dbo.MenuItems (MenuName, MenuPath, Icon, ParentMenuId, SortOrder, IsActive, Module, TierId, AppModuleId)
        VALUES (@MenuName, @MenuPath, @Icon, @ParentMenuId, ISNULL(@SortOrder, 0), ISNULL(@IsActive, 1), @Module, ISNULL(@TierId, 1), @AppModuleId);
        SET @MenuId = SCOPE_IDENTITY();

        INSERT INTO dbo.RoleMenuAccess (RoleId, MenuId, CanView, CanCreate, CanEdit, CanDelete)
        SELECT r.RoleId, @MenuId, 1, 1, 1, 1 FROM dbo.Roles r WHERE r.RoleName = 'Admin';

        COMMIT TRANSACTION;
        SELECT CAST(1 AS INT) AS Success, 'Menu created' AS Message, @MenuId AS MenuId;
        RETURN;
    END

    UPDATE dbo.MenuItems
    SET MenuName = @MenuName, MenuPath = @MenuPath, Icon = @Icon, ParentMenuId = @ParentMenuId,
        SortOrder = ISNULL(@SortOrder, 0), IsActive = ISNULL(@IsActive, 1), Module = @Module,
        TierId = ISNULL(@TierId, TierId), AppModuleId = ISNULL(@AppModuleId, AppModuleId)
    WHERE MenuId = @MenuId;

    IF @@ROWCOUNT = 0
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, 'Menu not found' AS Message, CAST(0 AS INT) AS MenuId; RETURN;
    END

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, 'Menu updated' AS Message, @MenuId AS MenuId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Platform_GetMenus
AS
BEGIN
    SET NOCOUNT ON;

    SELECT
        m.MenuId, m.MenuName,
        ISNULL(m.MenuPath, '') AS MenuPath,
        ISNULL(m.Icon, '')     AS Icon,
        m.ParentMenuId,
        ISNULL(p.MenuName, '') AS ParentMenuName,
        m.SortOrder, m.IsActive,
        ISNULL(m.Module, '')   AS Module,
        m.AppModuleId,
        m.TierId,
        dbo.fn_Menu_EffectiveTier(m.MenuId) AS EffectiveTier,
        (SELECT COUNT(*) FROM dbo.RoleMenuAccess rma WHERE rma.MenuId = m.MenuId AND rma.CanView = 1) AS RoleCount
    FROM dbo.MenuItems m
    LEFT JOIN dbo.MenuItems p ON p.MenuId = m.ParentMenuId
    ORDER BY ISNULL(p.SortOrder, m.SortOrder), ISNULL(m.ParentMenuId, m.MenuId),
             CASE WHEN m.ParentMenuId IS NULL THEN 0 ELSE 1 END, m.SortOrder, m.MenuId;
END
GO

/* The open subscriptions of the menu's application whose plan tier reaches the menu's effective
   tier and that do not have it yet (the menu's missing parents count too). */
CREATE OR ALTER FUNCTION dbo.fn_Menu_GrantTargets(@MenuId INT)
RETURNS TABLE
AS
RETURN
(
    SELECT s.SubscriptionId, s.CompanyId
    FROM dbo.MenuItems m
    INNER JOIN dbo.CompanySubscriptions s ON s.ModuleId = m.AppModuleId AND s.State <> N'Cancelled'
    INNER JOIN dbo.Plans p ON p.PlanId = s.PlanId
    WHERE m.MenuId = @MenuId AND m.IsActive = 1
      AND p.TierId >= dbo.fn_Menu_EffectiveTier(m.MenuId)
      AND NOT EXISTS (SELECT 1 FROM dbo.SubscriptionMenus x WHERE x.SubscriptionId = s.SubscriptionId AND x.MenuId = m.MenuId)
);
GO
CREATE OR ALTER PROCEDURE dbo.sp_Menu_GrantPreview
    @MenuId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT COUNT(DISTINCT CompanyId) AS Companies FROM dbo.fn_Menu_GrantTargets(@MenuId);
END
GO
CREATE OR ALTER PROCEDURE dbo.sp_Menu_Grant
    @MenuId  INT,
    @SavedBy INT          = NULL,
    @Ip      NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.MenuItems WHERE MenuId = @MenuId AND IsActive = 1 AND AppModuleId IS NOT NULL)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'This screen does not belong to an application.' AS Message, 0 AS Companies; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @T TABLE (SubscriptionId INT PRIMARY KEY, CompanyId INT NOT NULL);
    INSERT INTO @T (SubscriptionId, CompanyId) SELECT SubscriptionId, CompanyId FROM dbo.fn_Menu_GrantTargets(@MenuId);

    /* the menu and every parent above it that the subscription lacks, so the tree stays whole */
    DECLARE @Chain TABLE (MenuId INT PRIMARY KEY);
    DECLARE @Cur INT = @MenuId, @Depth INT = 0;
    WHILE @Cur IS NOT NULL AND @Depth < 20
    BEGIN
        INSERT INTO @Chain (MenuId) VALUES (@Cur);
        SET @Cur = (SELECT ParentMenuId FROM dbo.MenuItems WHERE MenuId = @Cur);
        SET @Depth += 1;
    END

    INSERT INTO dbo.SubscriptionMenus (SubscriptionId, MenuId, Source, GrantedAt, GrantedBy)
    SELECT t.SubscriptionId, c.MenuId, N'Granted', @Now, @SavedBy
    FROM @T t CROSS JOIN @Chain c
    WHERE NOT EXISTS (SELECT 1 FROM dbo.SubscriptionMenus x WHERE x.SubscriptionId = t.SubscriptionId AND x.MenuId = c.MenuId);

    DECLARE @Companies INT = (SELECT COUNT(DISTINCT CompanyId) FROM @T);
    UPDATE co SET EntitlementVersion = EntitlementVersion + 1
    FROM dbo.Companies co WHERE co.CompanyId IN (SELECT CompanyId FROM @T);

    DECLARE @EntityId NVARCHAR(60) = CAST(@MenuId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @MenuId AS MenuId, @Companies AS Companies FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'menu.grant', @EntityType = N'Menu',
         @EntityId = @EntityId, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Screen given to the companies already subscribed.' AS Message, @Companies AS Companies;
END
GO

/* -----------------------------------------------------------------------------
   Section 8 . Features given to existing subscribers; branch license price
   ----------------------------------------------------------------------------- */
/* Open subscriptions on the plan whose value of the feature is lower than the plan's (or missing).
   -1 (no limit) is the highest value. */
CREATE OR ALTER FUNCTION dbo.fn_Feature_GrantTargets(@PlanId INT, @FeatureKey NVARCHAR(50))
RETURNS TABLE
AS
RETURN
(
    SELECT s.SubscriptionId, s.CompanyId, pf.Value AS NewValue
    FROM dbo.PlanFeatures pf
    INNER JOIN dbo.CompanySubscriptions s ON s.PlanId = pf.PlanId AND s.State <> N'Cancelled'
    LEFT JOIN dbo.SubscriptionFeatures sf ON sf.SubscriptionId = s.SubscriptionId AND sf.FeatureKey = pf.FeatureKey
    WHERE pf.PlanId = @PlanId AND pf.FeatureKey = @FeatureKey AND pf.Value <> 0
      AND (sf.SubscriptionId IS NULL
           OR (sf.Value <> -1 AND (pf.Value = -1 OR pf.Value > sf.Value)))
);
GO
CREATE OR ALTER PROCEDURE dbo.sp_Feature_GrantPreview
    @PlanId     INT,
    @FeatureKey NVARCHAR(50)
AS
BEGIN
    SET NOCOUNT ON;
    SELECT COUNT(DISTINCT CompanyId) AS Companies FROM dbo.fn_Feature_GrantTargets(@PlanId, @FeatureKey);
END
GO
CREATE OR ALTER PROCEDURE dbo.sp_Feature_Grant
    @PlanId     INT,
    @FeatureKey NVARCHAR(50),
    @SavedBy    INT          = NULL,
    @Ip         NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.PlanFeatures WHERE PlanId = @PlanId AND FeatureKey = @FeatureKey)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'The plan has no value for this feature.' AS Message, 0 AS Companies; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @T TABLE (SubscriptionId INT PRIMARY KEY, CompanyId INT NOT NULL, NewValue INT NOT NULL);
    INSERT INTO @T (SubscriptionId, CompanyId, NewValue) SELECT SubscriptionId, CompanyId, NewValue FROM dbo.fn_Feature_GrantTargets(@PlanId, @FeatureKey);

    UPDATE sf SET Value = t.NewValue, Source = N'Granted', GrantedAt = @Now, GrantedBy = @SavedBy
    FROM dbo.SubscriptionFeatures sf INNER JOIN @T t ON t.SubscriptionId = sf.SubscriptionId AND sf.FeatureKey = @FeatureKey;
    INSERT INTO dbo.SubscriptionFeatures (SubscriptionId, FeatureKey, Value, Source, GrantedAt, GrantedBy)
    SELECT t.SubscriptionId, @FeatureKey, t.NewValue, N'Granted', @Now, @SavedBy
    FROM @T t
    WHERE NOT EXISTS (SELECT 1 FROM dbo.SubscriptionFeatures x WHERE x.SubscriptionId = t.SubscriptionId AND x.FeatureKey = @FeatureKey);

    DECLARE @Companies INT = (SELECT COUNT(DISTINCT CompanyId) FROM @T);
    UPDATE co SET EntitlementVersion = EntitlementVersion + 1
    FROM dbo.Companies co WHERE co.CompanyId IN (SELECT CompanyId FROM @T);

    DECLARE @EntityId NVARCHAR(60) = CAST(@PlanId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @PlanId AS PlanId, @FeatureKey AS FeatureKey, @Companies AS Companies FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'feature.grant', @EntityType = N'Plan',
         @EntityId = @EntityId, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Feature given to the companies already on this plan.' AS Message, @Companies AS Companies;
END
GO
CREATE OR ALTER PROCEDURE dbo.sp_BranchLicensePrice_Set
    @BillingCycle   NVARCHAR(12),
    @Price          DECIMAL(12,2) = NULL,
    @GstPercent     DECIMAL(5,2)  = 18,
    @EffectiveFrom  DATE,
    @SavedBy        INT,
    @Ip             NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF ISNULL(@BillingCycle, N'') NOT IN (N'Monthly', N'Quarterly', N'HalfYearly', N'Yearly')
        SET @Fail = N'Choose the billing cycle.';
    ELSE IF @EffectiveFrom IS NULL OR @EffectiveFrom < @Today
        SET @Fail = N'A price starts today or later.';
    ELSE IF @Price IS NOT NULL AND (@Price < 0 OR ISNULL(@GstPercent, -1) NOT BETWEEN 0 AND 28)
        SET @Fail = N'The price cannot be negative and GST is 0 to 28 %.';

    IF @Fail IS NOT NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, @Fail AS Message; RETURN; END

    BEGIN TRANSACTION;

    DECLARE @Before NVARCHAR(MAX) = (SELECT lp.Price, lp.GstPercent, lp.EffectiveFrom, lp.EffectiveTo
                                     FROM dbo.BranchLicensePrices lp WITH (UPDLOCK, HOLDLOCK)
                                     WHERE lp.BillingCycle = @BillingCycle AND (lp.EffectiveTo IS NULL OR lp.EffectiveTo >= @Today)
                                     ORDER BY lp.EffectiveFrom FOR JSON PATH);

    IF EXISTS (SELECT 1 FROM dbo.BranchLicensePrices WHERE BillingCycle = @BillingCycle AND EffectiveFrom >= @EffectiveFrom AND EffectiveFrom <= @Today)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'A price already started on that date. Choose a later date.' AS Message; RETURN; END

    DELETE FROM dbo.BranchLicensePrices WHERE BillingCycle = @BillingCycle AND EffectiveFrom >= @EffectiveFrom;

    DECLARE @Ended INT;
    UPDATE dbo.BranchLicensePrices SET EffectiveTo = DATEADD(DAY, -1, @EffectiveFrom)
    WHERE BillingCycle = @BillingCycle AND EffectiveFrom < @EffectiveFrom AND (EffectiveTo IS NULL OR EffectiveTo >= @EffectiveFrom);
    SET @Ended = @@ROWCOUNT;

    IF @Price IS NULL AND @Ended = 0 AND @Before IS NULL
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'There is no price to end.' AS Message; RETURN; END

    IF @Price IS NOT NULL
        INSERT INTO dbo.BranchLicensePrices (BillingCycle, Price, GstPercent, EffectiveFrom, CreatedBy)
        VALUES (@BillingCycle, @Price, @GstPercent, @EffectiveFrom, @SavedBy);

    DECLARE @After NVARCHAR(MAX) = (SELECT @BillingCycle AS BillingCycle, @Price AS Price, @GstPercent AS GstPercent, @EffectiveFrom AS EffectiveFrom
                                    FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES);
    DECLARE @AuditAction NVARCHAR(80) = CASE WHEN @Price IS NULL THEN N'branchlicenseprice.end' ELSE N'branchlicenseprice.set' END;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @AuditAction, @EntityType = N'BranchLicensePrice',
         @EntityId = @BillingCycle, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, CASE WHEN @Price IS NULL THEN N'Price ended.' ELSE N'Price saved.' END AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_BranchLicensePrice_List
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    SELECT lp.BranchLicensePriceId, lp.BillingCycle, lp.Price, lp.GstPercent, lp.EffectiveFrom, lp.EffectiveTo,
           CAST(CASE WHEN lp.EffectiveFrom <= @Today AND (lp.EffectiveTo IS NULL OR lp.EffectiveTo >= @Today) THEN 1 ELSE 0 END AS BIT) AS IsCurrent
    FROM dbo.BranchLicensePrices lp
    ORDER BY lp.BillingCycle, lp.EffectiveFrom DESC;
END
GO

/* -----------------------------------------------------------------------------
   8b. Tenant detail: copy of MainDB 47 sp_PlatformTenant_Get with PurchasedBranches in set 1
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformTenant_Get
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;

    /* 1: the company, partner and licenses */
    SELECT c.CompanyId, c.CompanyName, c.CompanyCode, c.TenantKey, c.City, c.PhoneNumber, c.IsActive, c.ProvisionStatus,
           c.ProvisionError, c.Status, c.BillingState, c.EntitlementVersion, c.CreatedAt,
           c.PartnerId, sp.PartnerName, sp.PartnerCode,
           dbo.fn_Company_UsedUsers(c.CompanyId)     AS UsedUsers,
           dbo.fn_Company_LicensedUsers(c.CompanyId) AS LicensedUsers,
           ISNULL(l.PurchasedUsers, 0) AS PurchasedUsers, ISNULL(l.PurchasedBranches, 0) AS PurchasedBranches, l.ValidUntil AS LicensesValidUntil,
           CONVERT(VARCHAR(20), CAST(l.RowVer AS BINARY(8)), 1) AS LicenseRowVer,
           dbo.fn_Subscriptions_Enforced() AS Enforced
    FROM dbo.Companies c
    JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    LEFT JOIN dbo.CompanyLicenses l ON l.CompanyId = c.CompanyId
    WHERE c.CompanyId = @CompanyId;

    /* 2: subscriptions (open ones first) */
    SELECT s.SubscriptionId, s.ModuleId, m.ModuleName, s.PlanId, p.PlanName, p.PlanCode, p.IsFree, p.IncludedUsers,
           s.State, s.BillingCycle, s.StartDate, s.TrialEndsOn, s.PeriodEndsOn, s.GraceEndsOn,
           CONVERT(VARCHAR(20), CAST(s.RowVer AS BINARY(8)), 1) AS RowVer
    FROM dbo.CompanySubscriptions s
    JOIN dbo.Modules m ON m.ModuleId = s.ModuleId
    JOIN dbo.Plans p   ON p.PlanId = s.PlanId
    WHERE s.CompanyId = @CompanyId
    ORDER BY CASE WHEN s.State = N'Cancelled' THEN 1 ELSE 0 END, m.SortOrder, s.SubscriptionId DESC;

    /* 3: partner history */
    SELECT TOP (50) h.ChangedAt, h.OldPartnerId, o.PartnerName AS OldPartnerName, h.NewPartnerId, n.PartnerName AS NewPartnerName,
           h.Reason, pu.FullName AS ChangedByName
    FROM dbo.CompanyPartnerHistory h
    LEFT JOIN dbo.SalesPartners o ON o.PartnerId = h.OldPartnerId
    JOIN dbo.SalesPartners n      ON n.PartnerId = h.NewPartnerId
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = h.ChangedBy
    WHERE h.CompanyId = @CompanyId
    ORDER BY h.CompanyPartnerHistoryId DESC;

    /* 4: timeline: subscription and license events, newest first */
    SELECT TOP (100) x.At, x.Kind, x.ModuleName, x.EventType, x.OldPlanName, x.NewPlanName, x.OldState, x.NewState,
           x.OldEndsOn, x.NewEndsOn, x.OldUsers, x.NewUsers, x.Reason, x.ByName
    FROM (
        SELECT e.CreatedAt AS At, N'Subscription' AS Kind, m.ModuleName, e.EventType, op.PlanName AS OldPlanName, np.PlanName AS NewPlanName,
               e.OldState, e.NewState, e.OldEndsOn, e.NewEndsOn, CAST(NULL AS INT) AS OldUsers, CAST(NULL AS INT) AS NewUsers, e.Reason,
               COALESCE(pu.FullName, u.FullName, N'System') AS ByName, e.SubscriptionEventId AS Seq
        FROM dbo.SubscriptionEvents e
        JOIN dbo.CompanySubscriptions s ON s.SubscriptionId = e.SubscriptionId
        JOIN dbo.Modules m ON m.ModuleId = s.ModuleId
        LEFT JOIN dbo.Plans op ON op.PlanId = e.OldPlanId
        LEFT JOIN dbo.Plans np ON np.PlanId = e.NewPlanId
        LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = e.PlatformUserId
        LEFT JOIN dbo.Users u ON u.UserId = e.UserId
        WHERE e.CompanyId = @CompanyId
        UNION ALL
        SELECT le.CreatedAt, N'License', NULL, N'Licenses', NULL, NULL, NULL, NULL, le.OldValidUntil, le.NewValidUntil,
               le.OldUsers, le.NewUsers, le.Reason, ISNULL(pu.FullName, N'System'), le.LicenseEventId
        FROM dbo.LicenseEvents le
        LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = le.PlatformUserId
        WHERE le.CompanyId = @CompanyId
    ) x
    ORDER BY x.At DESC, x.Seq DESC;

    /* 5: the company's own feature flag settings */
    SELECT cf.FlagKey, ff.Name, cf.IsOn, ff.DefaultOn, cf.SetAt
    FROM dbo.CompanyFeatureFlags cf
    JOIN dbo.FeatureFlags ff ON ff.FlagKey = cf.FlagKey
    WHERE cf.CompanyId = @CompanyId
    ORDER BY ff.Name;

    /* 6: owner invites */
    SELECT TOP (10) i.InviteId, i.Email, i.FullName, i.CreatedAt, i.ExpiresAt, i.UsedAt, i.RevokedAt,
           CASE WHEN i.UsedAt IS NOT NULL THEN N'Accepted'
                WHEN i.RevokedAt IS NOT NULL THEN N'Replaced'
                WHEN i.ExpiresAt < DATEADD(MINUTE, 330, GETUTCDATE()) THEN N'Expired'
                ELSE N'Waiting' END AS InviteState
    FROM dbo.TenantOwnerInvites i
    WHERE i.CompanyId = @CompanyId
    ORDER BY i.InviteId DESC;
END
GO

PRINT 'MainDB plan tiers and licenses applied (sections 1 to 8).';
GO
