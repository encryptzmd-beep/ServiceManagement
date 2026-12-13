/* =============================================================================
   MainDB 73: every new tenant starts on plans.

   1. sp_Company_ApplySignupPlans   a company made by self sign-up gets, for each
                                     application it uses, the default trial plan
                                     (else the Free plan) and becomes Managed,
                                     whether or not subscriptions are enforced.
                                     While enforcement is off nothing is limited
                                     (Managed AND enforced = limited), so users see
                                     no change; the platform sees its plans.
   2. sp_Platform_SaveCompany       no longer creates a company (CompanyId 0):
                                     new tenants are made with + New tenant, which
                                     asks for a plan for each application. Editing a
                                     company is unchanged.

   Existing companies are not touched. Safe to run again (CREATE OR ALTER only).
   ============================================================================= */
SET NOCOUNT ON;
GO

/* -----------------------------------------------------------------------------
   1. Sign-up plans, without the enforcement condition of MainDB 66.
   ----------------------------------------------------------------------------- */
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

    /* each application the company uses: its default trial plan, else its Free plan (MainDB 73: always) */
    DECLARE @Subs TABLE (SubscriptionId INT, PlanId INT, State NVARCHAR(12), EndsOn DATE);
    INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, StartDate, TrialEndsOn)
    OUTPUT inserted.SubscriptionId, inserted.PlanId, inserted.State, inserted.TrialEndsOn INTO @Subs (SubscriptionId, PlanId, State, EndsOn)
    SELECT @CompanyId, cm.ModuleId, COALESCE(t.PlanId, f.PlanId),
           CASE WHEN t.PlanId IS NOT NULL THEN N'Trial' ELSE N'Free' END, @Today,
           CASE WHEN t.PlanId IS NOT NULL THEN DATEADD(DAY, t.TrialDays, @Today) END
    FROM dbo.CompanyModules cm
    OUTER APPLY (SELECT TOP (1) p.PlanId, p.TrialDays FROM dbo.Plans p
                 WHERE p.ModuleId = cm.ModuleId AND p.IsDefaultTrial = 1 AND p.IsActive = 1 ORDER BY p.PlanId) t
    OUTER APPLY (SELECT TOP (1) p.PlanId FROM dbo.Plans p
                 WHERE p.ModuleId = cm.ModuleId AND p.IsFree = 1 AND p.IsActive = 1 ORDER BY p.PlanId) f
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

    DECLARE @Count INT = (SELECT COUNT(*) FROM @Subs);
    IF @Count > 0
        UPDATE dbo.Companies SET BillingState = N'Managed', EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Done.' AS Message, @Count AS Subscriptions;
END
GO

/* -----------------------------------------------------------------------------
   2. Editing a company; a new one is made with + New tenant (with its plans).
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

    IF @CompanyId = 0
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Create new tenants with + New tenant: every tenant starts on plans' AS Message, CAST(0 AS INT) AS CompanyId; RETURN;
    END
    IF @CompanyName = '' OR @CompanyCode = ''
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Company name and code are required' AS Message, CAST(0 AS INT) AS CompanyId; RETURN;
    END
    IF EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyCode = @CompanyCode AND CompanyId <> @CompanyId)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Company code is already used' AS Message, CAST(0 AS INT) AS CompanyId; RETURN;
    END
    IF EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND Status IN (N'Deleting', N'Deleted'))
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'This tenant is being deleted or was deleted: it cannot be changed' AS Message, CAST(0 AS INT) AS CompanyId; RETURN;
    END

    UPDATE dbo.Companies
    SET CompanyName = @CompanyName, CompanyCode = @CompanyCode, Address = @Address,
        City = @City, PhoneNumber = @PhoneNumber, IsActive = ISNULL(@IsActive, 1)
    WHERE CompanyId = @CompanyId;

    IF @@ROWCOUNT = 0
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Company not found' AS Message, CAST(0 AS INT) AS CompanyId; RETURN;
    END

    SELECT CAST(1 AS INT) AS Success, 'Company updated' AS Message, @CompanyId AS CompanyId;
END
GO
