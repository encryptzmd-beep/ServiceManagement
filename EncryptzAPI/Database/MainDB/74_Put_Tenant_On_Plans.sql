/* =============================================================================
   MainDB 74: put a tenant without plans (Unassigned) on plans, in one save.

   sp_PlatformTenant_PutOnPlans   Platform console › Tenants › Applications… › Put on plans.
       @Plans      JSON array, one item per application:
                   [{"moduleId":1,"planId":5,"mode":"Free","billingCycle":null,"endsOn":null}, ...]
       @SwitchOff  module ids, comma separated: applications it uses that get no plan.
       Every application the tenant uses must be in one of the two lists (or already have an open
       plan, which stays), so no user loses an application by surprise. Each plan is saved with sp_Subscription_Set (its checks, snapshot,
       timeline and audit); everything is one transaction: all plans or nothing.
       The first plan makes the tenant Managed (as sp_Subscription_Set always did); nothing is
       limited while subscriptions are not enforced.

   Additive (CREATE OR ALTER only); safe to run again. Existing tenants change only when someone
   presses Put on plans and saves.
   ============================================================================= */
SET NOCOUNT ON;
GO

CREATE OR ALTER PROCEDURE dbo.sp_PlatformTenant_PutOnPlans
    @CompanyId  INT,
    @Plans      NVARCHAR(MAX),
    @SwitchOff  NVARCHAR(MAX) = NULL,
    @Reason     NVARCHAR(400),
    @SavedBy    INT,
    @Ip         NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Reason = NULLIF(LTRIM(RTRIM(ISNULL(@Reason, N''))), N'');

    IF @Reason IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give the reason.' AS Message; RETURN; END
    IF ISJSON(ISNULL(@Plans, N'')) = 0
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Choose a plan for each application.' AS Message; RETURN; END

    DECLARE @P TABLE (Seq INT IDENTITY(1, 1) PRIMARY KEY, ModuleId INT, PlanId INT, Mode NVARCHAR(10), BillingCycle NVARCHAR(12), EndsOn DATE);
    INSERT INTO @P (ModuleId, PlanId, Mode, BillingCycle, EndsOn)
    SELECT ModuleId, PlanId, Mode, NULLIF(BillingCycle, N''), TRY_CONVERT(DATE, NULLIF(EndsOn, N''))
    FROM OPENJSON(@Plans) WITH (ModuleId INT '$.moduleId', PlanId INT '$.planId', Mode NVARCHAR(10) '$.mode',
                                BillingCycle NVARCHAR(12) '$.billingCycle', EndsOn NVARCHAR(30) '$.endsOn');

    DECLARE @Off TABLE (ModuleId INT PRIMARY KEY);
    INSERT INTO @Off (ModuleId)
    SELECT DISTINCT TRY_CONVERT(INT, LTRIM(RTRIM(value))) FROM STRING_SPLIT(ISNULL(@SwitchOff, N''), N',')
    WHERE TRY_CONVERT(INT, LTRIM(RTRIM(value))) > 0;   /* '' converts to 0: an empty list is no switch-off */

    IF NOT EXISTS (SELECT 1 FROM @P)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Choose a plan for at least one application.' AS Message; RETURN; END
    IF EXISTS (SELECT 1 FROM @P WHERE ModuleId IS NULL OR PlanId IS NULL)
       OR EXISTS (SELECT ModuleId FROM @P GROUP BY ModuleId HAVING COUNT(*) > 1)
       OR EXISTS (SELECT 1 FROM @P p JOIN @Off o ON o.ModuleId = p.ModuleId)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Each application gets one plan or is switched off.' AS Message; RETURN; END

    /* inside a caller's transaction (tests) a refusal undoes only this procedure's work */
    DECLARE @Outer INT = @@TRANCOUNT;
    IF @Outer = 0 BEGIN TRANSACTION; ELSE SAVE TRANSACTION PutOnPlans;

    DECLARE @Billing NVARCHAR(20), @Status NVARCHAR(20);
    SELECT @Billing = BillingState, @Status = Status FROM dbo.Companies WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId;
    IF @Billing IS NULL
    BEGIN IF @Outer = 0 ROLLBACK TRANSACTION; ELSE ROLLBACK TRANSACTION PutOnPlans; SELECT CAST(0 AS INT) AS Success, N'Tenant not found.' AS Message; RETURN; END
    IF @Status IN (N'Deleting', N'Deleted')
    BEGIN IF @Outer = 0 ROLLBACK TRANSACTION; ELSE ROLLBACK TRANSACTION PutOnPlans; SELECT CAST(0 AS INT) AS Success, N'This tenant is being deleted or was deleted: it cannot be changed.' AS Message; RETURN; END
    IF @Billing = N'Managed'
    BEGIN IF @Outer = 0 ROLLBACK TRANSACTION; ELSE ROLLBACK TRANSACTION PutOnPlans; SELECT CAST(0 AS INT) AS Success, N'This tenant is already on plans. Open it again.' AS Message; RETURN; END

    /* every application it uses needs a plan or Switch off */
    DECLARE @Missing NVARCHAR(400) = (
        SELECT STRING_AGG(m.ModuleName, N', ')
        FROM dbo.CompanyModules cm
        JOIN dbo.Modules m ON m.ModuleId = cm.ModuleId AND m.IsActive = 1 AND m.AppType = 'Commercial'
        WHERE cm.CompanyId = @CompanyId AND cm.IsEnabled = 1
          AND NOT EXISTS (SELECT 1 FROM @P p WHERE p.ModuleId = cm.ModuleId)
          AND NOT EXISTS (SELECT 1 FROM @Off o WHERE o.ModuleId = cm.ModuleId)
          /* a plan it already has (given before it was set back to no plans) stays as it is */
          AND NOT EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s WHERE s.CompanyId = @CompanyId AND s.ModuleId = cm.ModuleId AND s.State <> N'Cancelled'));
    IF @Missing IS NOT NULL
    BEGIN IF @Outer = 0 ROLLBACK TRANSACTION; ELSE ROLLBACK TRANSACTION PutOnPlans; SELECT CAST(0 AS INT) AS Success, N'Choose a plan or Switch off for: ' + @Missing + N'.' AS Message; RETURN; END

    /* a new application must be released */
    DECLARE @NotReady NVARCHAR(400) = (
        SELECT STRING_AGG(m.ModuleName, N', ')
        FROM @P p JOIN dbo.Modules m ON m.ModuleId = p.ModuleId
        WHERE (m.IsReleased = 0 OR m.IsActive = 0)
          AND NOT EXISTS (SELECT 1 FROM dbo.CompanyModules cm WHERE cm.CompanyId = @CompanyId AND cm.ModuleId = p.ModuleId AND cm.IsEnabled = 1));
    IF @NotReady IS NOT NULL
    BEGIN IF @Outer = 0 ROLLBACK TRANSACTION; ELSE ROLLBACK TRANSACTION PutOnPlans; SELECT CAST(0 AS INT) AS Success, @NotReady + N': not available yet.' AS Message; RETURN; END

    /* the plans, one by one, with the checks of sp_Subscription_Set; the first refusal undoes everything */
    DECLARE @R TABLE (Success INT, Message NVARCHAR(400), SubscriptionId INT);
    DECLARE @Seq INT = 1, @Max INT = (SELECT MAX(Seq) FROM @P),
            @ModuleId INT, @PlanId INT, @Mode NVARCHAR(10), @Cycle NVARCHAR(12), @EndsOn DATE, @Name NVARCHAR(150), @Count INT = 0;
    WHILE @Seq <= @Max
    BEGIN
        SELECT @ModuleId = ModuleId, @PlanId = PlanId, @Mode = Mode, @Cycle = BillingCycle, @EndsOn = EndsOn FROM @P WHERE Seq = @Seq;
        DELETE FROM @R;
        INSERT INTO @R (Success, Message, SubscriptionId)
        EXEC dbo.sp_Subscription_Set @CompanyId = @CompanyId, @ModuleId = @ModuleId, @PlanId = @PlanId, @Mode = @Mode,
             @BillingCycle = @Cycle, @EndsOn = @EndsOn, @Reason = @Reason, @SavedBy = @SavedBy, @Ip = @Ip;
        IF NOT EXISTS (SELECT 1 FROM @R WHERE Success = 1)
        BEGIN
            SET @Name = (SELECT ModuleName FROM dbo.Modules WHERE ModuleId = @ModuleId);
            DECLARE @Why NVARCHAR(400) = ISNULL((SELECT TOP (1) Message FROM @R), N'Could not save.');
            IF @Outer = 0 ROLLBACK TRANSACTION; ELSE ROLLBACK TRANSACTION PutOnPlans;
            SELECT CAST(0 AS INT) AS Success, ISNULL(@Name, N'Application') + N': ' + @Why AS Message; RETURN;
        END
        SET @Count += 1;
        SET @Seq += 1;
    END

    /* the applications that get no plan */
    UPDATE cm SET IsEnabled = 0, UpdatedAt = GETDATE()
    FROM dbo.CompanyModules cm JOIN @Off o ON o.ModuleId = cm.ModuleId
    WHERE cm.CompanyId = @CompanyId AND cm.IsEnabled = 1;

    UPDATE dbo.Companies SET BillingState = N'Managed', EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;

    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @Before NVARCHAR(MAX) = (SELECT @Billing AS BillingState FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @After NVARCHAR(MAX) = (SELECT N'Managed' AS BillingState, @Count AS Plans,
                                           (SELECT ModuleId FROM @Off FOR JSON PATH) AS SwitchedOff, @Reason AS Reason
                                    FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'tenant.putonplans', @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    IF @Outer = 0 COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'The tenant is on plans now.' AS Message;
END
GO
