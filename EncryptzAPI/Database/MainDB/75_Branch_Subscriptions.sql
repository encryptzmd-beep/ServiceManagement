/* =============================================================================
   MainDB 75: application subscriptions per branch (phase 1: data, menus, licenses).

   Each branch has its own plan for each application (tier, Trial / Paid / Free, end date).
     CompanySubscriptions.LocationId   NULL = the Head Office (and every plan made before this script);
                                       otherwise the branch (dbo.Locations of the company database).
     Companies.HeadOfficeLocationId    the first branch of the company (lowest LocationId). Pinned by the
                                       API the first time it reads the branches (sp_Company_SetBranchFacts).
                                       Until it is pinned every plan works for the whole company, as before.
     Companies.ActiveBranches          the active branches, written by the API with the head office.
                                       Every active branch after the first gives one user license free
                                       (fn_Company_LicensedUsers).

   One open plan per company, application and branch (UX_CompanySubscriptions_Open now on LocationId too;
   NULLs count as equal, so the Head Office still has one open plan per application).

   Nothing changes for users while subscriptions are not enforced, or for a company not on plans:
     . menus of a branch come from that branch's plan only when the company is plan-filtered;
     . the branch list (AuthService) hides a branch without a plan only when the company is plan-filtered.
   Payments still renew the Head Office plan (branch billing comes in phase 2).

   Additive: new columns (NULL), a wider unique index (the old one was stricter), CREATE OR ALTER. Safe to run again.
   ============================================================================= */
SET NOCOUNT ON;
GO

IF COL_LENGTH('dbo.CompanySubscriptions', 'LocationId') IS NULL
    ALTER TABLE dbo.CompanySubscriptions ADD LocationId INT NULL;
GO
IF COL_LENGTH('dbo.Companies', 'HeadOfficeLocationId') IS NULL
    ALTER TABLE dbo.Companies ADD HeadOfficeLocationId INT NULL;
GO
IF COL_LENGTH('dbo.Companies', 'ActiveBranches') IS NULL
    ALTER TABLE dbo.Companies ADD ActiveBranches INT NULL;
GO

/* one open plan per company, application and branch */
IF EXISTS (SELECT 1 FROM sys.indexes i WHERE i.name = 'UX_CompanySubscriptions_Open' AND i.object_id = OBJECT_ID('dbo.CompanySubscriptions'))
   AND NOT EXISTS (SELECT 1 FROM sys.indexes i
                   JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
                   JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
                   WHERE i.name = 'UX_CompanySubscriptions_Open' AND i.object_id = OBJECT_ID('dbo.CompanySubscriptions') AND c.name = 'LocationId')
    DROP INDEX UX_CompanySubscriptions_Open ON dbo.CompanySubscriptions;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_CompanySubscriptions_Open' AND object_id = OBJECT_ID('dbo.CompanySubscriptions'))
    CREATE UNIQUE INDEX UX_CompanySubscriptions_Open ON dbo.CompanySubscriptions(CompanyId, ModuleId, LocationId) WHERE State <> N'Cancelled';
GO

/* -----------------------------------------------------------------------------
   The open plan that serves a branch: the Head Office plan for the head office, for no branch (NULL)
   and for every branch while the head office is not pinned; otherwise the branch's own plan (or none).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION dbo.fn_Subscription_ForBranch(@CompanyId INT, @ModuleId INT, @LocationId INT)
RETURNS INT
AS
BEGIN
    DECLARE @HeadOffice INT = (SELECT HeadOfficeLocationId FROM dbo.Companies WHERE CompanyId = @CompanyId);
    IF @HeadOffice IS NULL OR @LocationId IS NULL OR @LocationId = @HeadOffice
        RETURN (SELECT TOP (1) SubscriptionId FROM dbo.CompanySubscriptions
                WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId AND LocationId IS NULL AND State <> N'Cancelled');
    RETURN (SELECT TOP (1) SubscriptionId FROM dbo.CompanySubscriptions
            WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId AND LocationId = @LocationId AND State <> N'Cancelled');
END
GO

/* -----------------------------------------------------------------------------
   The API writes what it read from the company database: the head office (only once: the first
   branch stays the head office) and the number of active branches.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Company_SetBranchFacts
    @CompanyId            INT,
    @HeadOfficeLocationId INT,
    @ActiveBranches       INT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.Companies
    SET HeadOfficeLocationId = CASE WHEN HeadOfficeLocationId IS NULL AND @HeadOfficeLocationId > 0 THEN @HeadOfficeLocationId ELSE HeadOfficeLocationId END,
        ActiveBranches       = CASE WHEN @ActiveBranches >= 0 THEN @ActiveBranches ELSE ActiveBranches END,
        EntitlementVersion   = EntitlementVersion + CASE WHEN @ActiveBranches >= 0 AND ISNULL(ActiveBranches, -1) <> @ActiveBranches THEN 1 ELSE 0 END
    WHERE CompanyId = @CompanyId
      AND ((HeadOfficeLocationId IS NULL AND @HeadOfficeLocationId > 0)
           OR (@ActiveBranches >= 0 AND ISNULL(ActiveBranches, -1) <> @ActiveBranches));

    SELECT HeadOfficeLocationId, ActiveBranches FROM dbo.Companies WHERE CompanyId = @CompanyId;
END
GO

/* -----------------------------------------------------------------------------
   Which branches have a plan for an application (AuthService: the branch list of a user).
   1: HeadOfficeLocationId, Limited (plans are enforced for the company), HasPlan (any branch has one)
   2: the branches with an open plan; the Head Office plan is listed under the head office
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Company_BranchPlans
    @CompanyId INT,
    @ModuleKey NVARCHAR(50)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @ModuleId INT = (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = @ModuleKey);
    DECLARE @HeadOffice INT = (SELECT HeadOfficeLocationId FROM dbo.Companies WHERE CompanyId = @CompanyId);

    SELECT @HeadOffice AS HeadOfficeLocationId,
           dbo.fn_Company_PlanFiltered(@CompanyId) AS Limited,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.CompanySubscriptions
                                  WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId AND State <> N'Cancelled')
                     THEN 1 ELSE 0 END AS BIT) AS HasPlan;

    SELECT DISTINCT ISNULL(s.LocationId, @HeadOffice) AS LocationId
    FROM dbo.CompanySubscriptions s
    WHERE s.CompanyId = @CompanyId AND s.ModuleId = @ModuleId AND s.State <> N'Cancelled'
      AND ISNULL(s.LocationId, @HeadOffice) IS NOT NULL;
END
GO

/* the companies on plans whose branches the API reads again before enforcement is switched on */
CREATE OR ALTER PROCEDURE dbo.sp_Platform_ManagedCompanyIds
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.CompanyId FROM dbo.Companies c
    WHERE c.BillingState = N'Managed' AND c.ProvisionStatus = 'Ready'
      AND ISNULL(c.Status, N'Active') NOT IN (N'Deleting', N'Deleted')
    ORDER BY c.CompanyId;
END
GO

/* -----------------------------------------------------------------------------
   Before subscriptions are enforced: the companies on plans that have active branches with no plan
   at all (counted from ActiveBranches, which the API refreshes first).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Platform_BranchesWithoutPlans
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.CompanyId, c.CompanyName, c.CompanyCode, c.ActiveBranches,
           1 + (SELECT COUNT(DISTINCT s.LocationId) FROM dbo.CompanySubscriptions s
                WHERE s.CompanyId = c.CompanyId AND s.State <> N'Cancelled' AND s.LocationId IS NOT NULL
                  AND s.LocationId <> ISNULL(c.HeadOfficeLocationId, -1)) AS BranchesWithPlans
    FROM dbo.Companies c
    WHERE c.BillingState = N'Managed'
      AND ISNULL(c.Status, N'Active') NOT IN (N'Deleting', N'Deleted')
      AND c.ActiveBranches > 1 + (SELECT COUNT(DISTINCT s.LocationId) FROM dbo.CompanySubscriptions s
                                  WHERE s.CompanyId = c.CompanyId AND s.State <> N'Cancelled' AND s.LocationId IS NOT NULL
                                    AND s.LocationId <> ISNULL(c.HeadOfficeLocationId, -1))
    ORDER BY c.CompanyName;
END
GO

/* -----------------------------------------------------------------------------
   Users: 1 + one free for each active branch after the first + the extra users bought.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION dbo.fn_Company_FreeBranchUsers(@CompanyId INT)
RETURNS INT
AS
BEGIN
    RETURN ISNULL((SELECT CASE WHEN ActiveBranches > 1 THEN ActiveBranches - 1 ELSE 0 END
                   FROM dbo.Companies WHERE CompanyId = @CompanyId), 0);
END
GO
CREATE OR ALTER FUNCTION dbo.fn_Company_LicensedUsers(@CompanyId INT)
RETURNS INT
AS
BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND BillingState = N'Managed') RETURN NULL;

    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    RETURN 1 + dbo.fn_Company_FreeBranchUsers(@CompanyId)
             + ISNULL((SELECT CASE WHEN l.ValidUntil IS NULL OR l.ValidUntil >= @Today THEN l.PurchasedUsers ELSE 0 END
                       FROM dbo.CompanyLicenses l WHERE l.CompanyId = @CompanyId), 0);
END
GO

/* -----------------------------------------------------------------------------
   Menus of a branch: from the plan that serves the branch. A branch with no plan for a subscribed
   application gets none of its menus (only when the company is plan-filtered).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION dbo.fn_Company_MenuInBranchPlan(@CompanyId INT, @LocationId INT, @MenuId INT)
RETURNS BIT
AS
BEGIN
    IF @LocationId IS NULL RETURN dbo.fn_Company_MenuInPlan(@CompanyId, @MenuId);
    IF dbo.fn_Company_PlanFiltered(@CompanyId) = 0 RETURN 1;

    DECLARE @App INT = (SELECT AppModuleId FROM dbo.MenuItems WHERE MenuId = @MenuId);
    IF @App IS NULL OR EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleId = @App AND AppType = N'Personal') RETURN 1;

    /* an application with no plan anywhere is not limited by tiers (as fn_Company_MenuInPlan) */
    IF NOT EXISTS (SELECT 1 FROM dbo.CompanySubscriptions WHERE CompanyId = @CompanyId AND ModuleId = @App AND State <> N'Cancelled') RETURN 1;

    DECLARE @Sub INT = dbo.fn_Subscription_ForBranch(@CompanyId, @App, @LocationId);
    IF @Sub IS NULL RETURN 0;

    DECLARE @In BIT = 0;
    ;WITH t AS
    (
        SELECT MenuId, 0 AS Depth FROM dbo.MenuItems WHERE MenuId = @MenuId
        UNION ALL
        SELECT m.MenuId, t.Depth + 1 FROM dbo.MenuItems m JOIN t ON m.ParentMenuId = t.MenuId WHERE t.Depth < 10
    )
    SELECT @In = CASE WHEN EXISTS (SELECT 1 FROM t JOIN dbo.SubscriptionMenus sm ON sm.MenuId = t.MenuId AND sm.SubscriptionId = @Sub)
                      THEN 1 ELSE 0 END;
    RETURN @In;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_User_GetMenusForCompany
    @UserId     INT,
    @CompanyId  INT,
    @ModuleKey  NVARCHAR(50) = NULL,
    @LocationId INT          = NULL   /* MainDB 75: the branch the user works in; NULL = any plan of the company */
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
          AND dbo.fn_Company_MenuInBranchPlan(@CompanyId, @LocationId, m.MenuId) = 1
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

/* the screens the API refuses: those outside the plan of the user's branch (NULL = any plan of the company) */
CREATE OR ALTER PROCEDURE dbo.sp_Company_MenusOutsidePlan
    @CompanyId  INT,
    @ModuleKey  NVARCHAR(50),
    @LocationId INT = NULL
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
      AND dbo.fn_Company_MenuInBranchPlan(@CompanyId, @LocationId, m.MenuId) = 0;
END
GO

/* -----------------------------------------------------------------------------
   The previous subscription a new one copies its screens from must be of the same branch.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Subscription_Snapshot
    @SubscriptionId INT,
    @SavedBy        INT = NULL,
    @Retake         BIT = 0   /* 1: the plan of an open subscription changed in place: take from the plan, never copy an older subscription */
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @CompanyId INT, @ModuleId INT, @PlanId INT, @Tier INT, @LocationId INT;
    SELECT @CompanyId = s.CompanyId, @ModuleId = s.ModuleId, @PlanId = s.PlanId, @Tier = p.TierId, @LocationId = s.LocationId
    FROM dbo.CompanySubscriptions s JOIN dbo.Plans p ON p.PlanId = s.PlanId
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

/* -----------------------------------------------------------------------------
   Set the plan of an application at a branch. @LocationId NULL or the head office = the Head Office plan.
   A branch plan needs the head office pinned (the API reads the branches first).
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
    @Audit         BIT           = 1,
    @LocationId    INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE),
            @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @StartDate = ISNULL(@StartDate, @Today);
    SET @Reason = NULLIF(LTRIM(RTRIM(ISNULL(@Reason, N''))), N'');
    SET @Mode = LTRIM(RTRIM(ISNULL(@Mode, N'')));

    DECLARE @HeadOffice INT = (SELECT HeadOfficeLocationId FROM dbo.Companies WHERE CompanyId = @CompanyId);
    IF @LocationId <= 0 OR @LocationId = @HeadOffice SET @LocationId = NULL;

    DECLARE @PlanModule INT, @IsFree BIT, @PlanActive BIT, @Fail NVARCHAR(400) = NULL;
    SELECT @PlanModule = ModuleId, @IsFree = IsFree, @PlanActive = IsActive FROM dbo.Plans WHERE PlanId = @PlanId;

    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId)
        SET @Fail = N'Tenant not found.';
    ELSE IF @LocationId IS NOT NULL AND @HeadOffice IS NULL
        SET @Fail = N'Open the tenant''s Branches first, then give the branch its plan.';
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
    WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId AND State <> N'Cancelled'
      AND ((LocationId IS NULL AND @LocationId IS NULL) OR LocationId = @LocationId);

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
        INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, BillingCycle, StartDate, TrialEndsOn, PeriodEndsOn, LocationId)
        VALUES (@CompanyId, @ModuleId, @PlanId, @NewState, CASE WHEN @Mode = N'Paid' THEN @BillingCycle END, @StartDate,
                CASE WHEN @Mode = N'Trial' THEN @EndsOn END, CASE WHEN @Mode = N'Paid' THEN @EndsOn END, @LocationId);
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
        DECLARE @After NVARCHAR(MAX) = (SELECT s.SubscriptionId, s.ModuleId, s.LocationId, s.PlanId, s.State, s.BillingCycle, s.StartDate, s.TrialEndsOn, s.PeriodEndsOn, @Reason AS Reason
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

/* -----------------------------------------------------------------------------
   Entitlement: the plans carry their branch (Head Office first); features of the Head Office win.
   ----------------------------------------------------------------------------- */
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
                   WHERE s2.CompanyId = c.CompanyId AND s2.State <> N'Cancelled' ORDER BY t.TierId DESC), N'') AS TierName,
           c.HeadOfficeLocationId,
           dbo.fn_Company_FreeBranchUsers(c.CompanyId) AS FreeBranchUsers
    FROM dbo.Companies c
    LEFT JOIN dbo.CompanyLicenses l ON l.CompanyId = c.CompanyId
    WHERE c.CompanyId = @CompanyId;

    SELECT m.ModuleKey, m.ModuleName, p.PlanCode, p.PlanName, s.State, s.BillingCycle, s.StartDate,
           s.TrialEndsOn, s.PeriodEndsOn, s.GraceEndsOn, p.ShowAds, p.IncludedUsers, s.LocationId
    FROM dbo.CompanySubscriptions s
    JOIN dbo.Modules m ON m.ModuleId = s.ModuleId
    JOIN dbo.Plans p   ON p.PlanId = s.PlanId
    WHERE s.CompanyId = @CompanyId AND s.State <> N'Cancelled'
    ORDER BY m.SortOrder, m.ModuleName, CASE WHEN s.LocationId IS NULL THEN 0 ELSE 1 END, s.LocationId;

    SELECT m.ModuleKey, f.FeatureKey, f.Value
    FROM dbo.CompanySubscriptions s
    JOIN dbo.Modules m      ON m.ModuleId = s.ModuleId
    JOIN dbo.SubscriptionFeatures f ON f.SubscriptionId = s.SubscriptionId
    WHERE s.CompanyId = @CompanyId AND s.State <> N'Cancelled'
    ORDER BY CASE WHEN s.LocationId IS NULL THEN 0 ELSE 1 END, s.SubscriptionId;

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
   Tenant page: the head office, the active branches and the free users (set 1), the branch of each plan (set 2).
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
           dbo.fn_Subscriptions_Enforced() AS Enforced,
           c.HeadOfficeLocationId, c.ActiveBranches,
           dbo.fn_Company_FreeBranchUsers(c.CompanyId) AS FreeBranchUsers
    FROM dbo.Companies c
    JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    LEFT JOIN dbo.CompanyLicenses l ON l.CompanyId = c.CompanyId
    WHERE c.CompanyId = @CompanyId;

    /* 2: subscriptions (open ones first); LocationId NULL = the Head Office */
    SELECT s.SubscriptionId, s.ModuleId, m.ModuleName, s.PlanId, p.PlanName, p.PlanCode, p.IsFree, p.IncludedUsers,
           s.State, s.BillingCycle, s.StartDate, s.TrialEndsOn, s.PeriodEndsOn, s.GraceEndsOn,
           CONVERT(VARCHAR(20), CAST(s.RowVer AS BINARY(8)), 1) AS RowVer,
           s.LocationId
    FROM dbo.CompanySubscriptions s
    JOIN dbo.Modules m ON m.ModuleId = s.ModuleId
    JOIN dbo.Plans p   ON p.PlanId = s.PlanId
    WHERE s.CompanyId = @CompanyId
    ORDER BY CASE WHEN s.State = N'Cancelled' THEN 1 ELSE 0 END, m.SortOrder, CASE WHEN s.LocationId IS NULL THEN 0 ELSE 1 END, s.SubscriptionId DESC;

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

/* the Head Office plan of each application is the one a payment renews (MainDB 75) */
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
            WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId AND LocationId IS NULL AND State <> N'Cancelled';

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

/* Tenants list: one chip per application, the Head Office plan first (MainDB 75) */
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
        ISNULL(c.Status, N'Active')  AS Status,
        ISNULL(sp.PartnerName, N'')  AS PartnerName,
        ISNULL(c.BillingState, N'Unassigned') AS BillingState,
        ISNULL((
            SELECT STRING_AGG(CONCAT(REPLACE(REPLACE(m.ModuleName, N'|', N' '), N'~', N' '), N'~',
                                     ISNULL(t.TierName, N''), N'~', ISNULL(s.State, N'NotBilled')), N'|')
                   WITHIN GROUP (ORDER BY m.SortOrder, m.ModuleName)
            FROM dbo.Modules m
            LEFT JOIN dbo.CompanyModules cm ON cm.ModuleId = m.ModuleId AND cm.CompanyId = c.CompanyId
            OUTER APPLY (SELECT TOP (1) s1.State, s1.PlanId
                         FROM dbo.CompanySubscriptions s1
                         WHERE s1.CompanyId = c.CompanyId AND s1.ModuleId = m.ModuleId AND s1.State <> N'Cancelled'
                         ORDER BY CASE WHEN s1.LocationId IS NULL THEN 0 ELSE 1 END, s1.SubscriptionId DESC) s
            LEFT JOIN dbo.Plans p      ON p.PlanId = s.PlanId
            LEFT JOIN dbo.PlanTiers t  ON t.TierId = p.TierId
            WHERE m.IsActive = 1 AND m.AppType = 'Commercial'
              -- on plans the plans decide; with no plans yet the switch decides (as in the Applications popup)
              AND ((c.BillingState = N'Managed' AND s.State IS NOT NULL)
                   OR (ISNULL(c.BillingState, N'Unassigned') <> N'Managed' AND cm.IsEnabled = 1))
        ), N'') AS Applications
    FROM dbo.Companies c
    LEFT JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    WHERE ISNULL(@CompanyId, 0) = 0 OR c.CompanyId = @CompanyId
    ORDER BY c.CompanyName;
END
GO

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
                 ORDER BY CASE WHEN s1.LocationId IS NULL THEN 0 ELSE 1 END, s1.SubscriptionId DESC) s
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

/* Take away: the application stays switched on while another branch still has a plan for it (MainDB 75) */
CREATE OR ALTER PROCEDURE dbo.sp_Subscription_Cancel
    @SubscriptionId INT,
    @Reason         NVARCHAR(400),
    @RowVer         VARCHAR(20)  = NULL,
    @SavedBy        INT,
    @Ip             NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Reason = NULLIF(LTRIM(RTRIM(ISNULL(@Reason, N''))), N'');
    IF @Reason IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give the reason.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @CompanyId INT, @ModuleId INT, @PlanId INT, @State NVARCHAR(12), @OldVer VARCHAR(20), @OldEnds DATE;
    SELECT @CompanyId = CompanyId, @ModuleId = ModuleId, @PlanId = PlanId, @State = State,
           @OldVer = CONVERT(VARCHAR(20), CAST(RowVer AS BINARY(8)), 1), @OldEnds = COALESCE(GraceEndsOn, TrialEndsOn, PeriodEndsOn)
    FROM dbo.CompanySubscriptions WITH (UPDLOCK, HOLDLOCK) WHERE SubscriptionId = @SubscriptionId;

    IF @CompanyId IS NULL OR @State = N'Cancelled'
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'This subscription is not open.' AS Message; RETURN; END
    IF @RowVer IS NULL OR @RowVer <> @OldVer
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Someone else changed this subscription meanwhile. Open the tenant again and repeat your change.' AS Message; RETURN; END

    UPDATE dbo.CompanySubscriptions SET State = N'Cancelled', UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE SubscriptionId = @SubscriptionId;
    INSERT INTO dbo.SubscriptionEvents (SubscriptionId, CompanyId, EventType, OldPlanId, NewPlanId, OldState, NewState, OldEndsOn, Reason, PlatformUserId)
    VALUES (@SubscriptionId, @CompanyId, N'Cancelled', @PlanId, @PlanId, @State, N'Cancelled', @OldEnds, @Reason, @SavedBy);
    IF NOT EXISTS (SELECT 1 FROM dbo.CompanySubscriptions WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId AND State <> N'Cancelled')
        UPDATE dbo.CompanyModules SET IsEnabled = 0, UpdatedAt = GETDATE() WHERE CompanyId = @CompanyId AND ModuleId = @ModuleId;
    UPDATE dbo.Companies SET EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;

    DECLARE @EntityId NVARCHAR(60) = CAST(@SubscriptionId AS NVARCHAR(60)),
            @Before NVARCHAR(MAX) = (SELECT @ModuleId AS ModuleId, @PlanId AS PlanId, @State AS State FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @After NVARCHAR(MAX) = (SELECT N'Cancelled' AS State, @Reason AS Reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'subscription.cancel', @EntityType = N'Subscription',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'The application was taken away from this tenant.' AS Message;
END
GO
