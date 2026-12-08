/* =============================================================================
   MainDB · 47 · Subscriptions, user licenses, limits, feature flags, tenant creation
   -----------------------------------------------------------------------------
   SaaS plan, Phase 3 (docs/SaaS-Platform-Plan.md).

   ADDS
     Companies.Status              Active, Suspended, Deleting, Deleted, DeleteFailed (default Active)
     Companies.BillingState        Unassigned (nothing is limited, the default for every
                                   existing company) or Managed (its plans are enforced)
     Companies.EntitlementVersion  raised by every change of plans, licenses or flags
     CompanySubscriptions          the plan of each product of a company, with its state and dates
     SubscriptionEvents            append-only history of every subscription change
     CompanyLicenses               users bought on top of the plans' included users
     LicenseEvents                 append-only history of license changes
     SubscriptionReminders         the reminders already sent (7, 3, 1 days before an end date)
     FeatureFlags                  features that are switched on tenant by tenant
     CompanyFeatureFlags           a company's own setting of a flag
     TenantOwnerInvites            the owner's one-time link of a tenant made on the platform
     TenantCreateRequests          idempotency keys of the Create Tenant wizard
     PlatformSettings              SubscriptionEnforcement = 0 (OFF: nothing below limits anybody)
     functions                     fn_Subscriptions_Enforced, fn_Company_LicensedUsers,
                                   fn_Company_UsedUsers, fn_Company_FeatureValue
     trigger                       TR_CompanyUsers_LicenseLimit: a member cannot be added or
                                   made active over the licensed users (Managed companies,
                                   enforcement on). Covers every procedure that adds members.
     procedures                    entitlement, tenant list / detail, set plan, cancel, licenses,
                                   billing state, partner change, daily sweep, create tenant,
                                   owner invite, self sign-up plans, feature flags

   LIVE CLIENTS: every existing company becomes Unassigned with Status Active: nothing is
   limited, nothing expires, nobody is signed out. Enforcement stays off until
   PlatformSettings.SubscriptionEnforcement is set to 1, and even then only companies a platform
   user has put on plans (Managed) are limited.

   Run in the SaaS main database AFTER 46_Plans_And_Partners.sql. SAFE TO RE-RUN. The old API
   ignores everything here.

   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.Plans') IS NULL OR OBJECT_ID('dbo.SalesPartners') IS NULL
   OR OBJECT_ID('dbo.PlatformAuditLog') IS NULL OR COL_LENGTH('dbo.Companies', 'PartnerId') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 46_Plans_And_Partners.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Companies: status, billing state, entitlement version
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('dbo.Companies', 'Status') IS NULL
    ALTER TABLE dbo.Companies ADD Status NVARCHAR(20) NOT NULL CONSTRAINT DF_Companies_Status DEFAULT (N'Active') WITH VALUES;
GO
IF COL_LENGTH('dbo.Companies', 'BillingState') IS NULL
    ALTER TABLE dbo.Companies ADD BillingState NVARCHAR(20) NOT NULL CONSTRAINT DF_Companies_BillingState DEFAULT (N'Unassigned') WITH VALUES;
GO
IF COL_LENGTH('dbo.Companies', 'EntitlementVersion') IS NULL
    ALTER TABLE dbo.Companies ADD EntitlementVersion INT NOT NULL CONSTRAINT DF_Companies_EntitlementVersion DEFAULT (1) WITH VALUES;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_Companies_Status')
    ALTER TABLE dbo.Companies ADD CONSTRAINT CK_Companies_Status
        CHECK (Status IN (N'Active', N'Suspended', N'Deleting', N'Deleted', N'DeleteFailed'));
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_Companies_BillingState')
    ALTER TABLE dbo.Companies ADD CONSTRAINT CK_Companies_BillingState CHECK (BillingState IN (N'Unassigned', N'Managed'));
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Companies_BillingState' AND object_id = OBJECT_ID('dbo.Companies'))
    CREATE INDEX IX_Companies_BillingState ON dbo.Companies(BillingState, CompanyId);
GO

/* -----------------------------------------------------------------------------
   2. Subscriptions and their history
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.CompanySubscriptions') IS NULL
CREATE TABLE dbo.CompanySubscriptions
(
    SubscriptionId  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_CompanySubscriptions PRIMARY KEY,
    CompanyId       INT           NOT NULL CONSTRAINT FK_CompanySubscriptions_Company REFERENCES dbo.Companies(CompanyId),
    ModuleId        INT           NOT NULL CONSTRAINT FK_CompanySubscriptions_Module REFERENCES dbo.Modules(ModuleId),
    PlanId          INT           NOT NULL CONSTRAINT FK_CompanySubscriptions_Plan REFERENCES dbo.Plans(PlanId),
    State           NVARCHAR(12)  NOT NULL,
    BillingCycle    NVARCHAR(12)  NULL,
    StartDate       DATE          NOT NULL,
    TrialEndsOn     DATE          NULL,
    PeriodEndsOn    DATE          NULL,
    GraceEndsOn     DATE          NULL,
    CreatedAt       DATETIME2(0)  NOT NULL CONSTRAINT DF_CompanySubscriptions_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    UpdatedAt       DATETIME2(0)  NULL,
    RowVer          ROWVERSION,
    CONSTRAINT CK_CompanySubscriptions_State CHECK (State IN (N'Trial', N'Active', N'Grace', N'Free', N'Cancelled')),
    CONSTRAINT CK_CompanySubscriptions_Cycle CHECK (BillingCycle IS NULL OR BillingCycle IN (N'Monthly', N'Quarterly', N'HalfYearly', N'Yearly')),
    CONSTRAINT CK_CompanySubscriptions_Dates CHECK (
           (State <> N'Trial'  OR TrialEndsOn  IS NOT NULL)
       AND (State <> N'Active' OR PeriodEndsOn IS NOT NULL)
       AND (State <> N'Grace'  OR GraceEndsOn  IS NOT NULL))
);
GO
/* one open subscription per company and product */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_CompanySubscriptions_Open' AND object_id = OBJECT_ID('dbo.CompanySubscriptions'))
    CREATE UNIQUE INDEX UX_CompanySubscriptions_Open ON dbo.CompanySubscriptions(CompanyId, ModuleId) WHERE State <> N'Cancelled';
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CompanySubscriptions_Trial' AND object_id = OBJECT_ID('dbo.CompanySubscriptions'))
    CREATE INDEX IX_CompanySubscriptions_Trial ON dbo.CompanySubscriptions(State, TrialEndsOn) INCLUDE (CompanyId, PlanId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CompanySubscriptions_Period' AND object_id = OBJECT_ID('dbo.CompanySubscriptions'))
    CREATE INDEX IX_CompanySubscriptions_Period ON dbo.CompanySubscriptions(State, PeriodEndsOn) INCLUDE (CompanyId, PlanId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CompanySubscriptions_Grace' AND object_id = OBJECT_ID('dbo.CompanySubscriptions'))
    CREATE INDEX IX_CompanySubscriptions_Grace ON dbo.CompanySubscriptions(State, GraceEndsOn) INCLUDE (CompanyId, ModuleId);
GO

IF OBJECT_ID('dbo.SubscriptionEvents') IS NULL
CREATE TABLE dbo.SubscriptionEvents
(
    SubscriptionEventId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SubscriptionEvents PRIMARY KEY,
    SubscriptionId  INT           NOT NULL CONSTRAINT FK_SubscriptionEvents_Subscription REFERENCES dbo.CompanySubscriptions(SubscriptionId),
    CompanyId       INT           NOT NULL,
    EventType       NVARCHAR(20)  NOT NULL,
    OldPlanId       INT           NULL,
    NewPlanId       INT           NULL,
    OldState        NVARCHAR(12)  NULL,
    NewState        NVARCHAR(12)  NULL,
    OldEndsOn       DATE          NULL,
    NewEndsOn       DATE          NULL,
    Reason          NVARCHAR(400) NULL,
    PlatformUserId  INT           NULL,
    UserId          INT           NULL,
    CreatedAt       DATETIME2(0)  NOT NULL CONSTRAINT DF_SubscriptionEvents_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT CK_SubscriptionEvents_Type CHECK (EventType IN (N'Created', N'TrialStarted', N'Activated', N'Renewed', N'Extended',
                                                               N'PlanChanged', N'EnteredGrace', N'DroppedToFree', N'Cancelled'))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SubscriptionEvents_Company' AND object_id = OBJECT_ID('dbo.SubscriptionEvents'))
    CREATE INDEX IX_SubscriptionEvents_Company ON dbo.SubscriptionEvents(CompanyId, SubscriptionEventId DESC);
GO

/* -----------------------------------------------------------------------------
   3. User licenses
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.CompanyLicenses') IS NULL
CREATE TABLE dbo.CompanyLicenses
(
    CompanyId       INT          NOT NULL CONSTRAINT PK_CompanyLicenses PRIMARY KEY
                                 CONSTRAINT FK_CompanyLicenses_Company REFERENCES dbo.Companies(CompanyId),
    PurchasedUsers  INT          NOT NULL CONSTRAINT DF_CompanyLicenses_Users DEFAULT (0),
    ValidUntil      DATE         NULL,
    UpdatedBy       INT          NULL,
    UpdatedAt       DATETIME2(0) NOT NULL CONSTRAINT DF_CompanyLicenses_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    RowVer          ROWVERSION,
    CONSTRAINT CK_CompanyLicenses_Users CHECK (PurchasedUsers BETWEEN 0 AND 100000)
);
GO

IF OBJECT_ID('dbo.LicenseEvents') IS NULL
CREATE TABLE dbo.LicenseEvents
(
    LicenseEventId  BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_LicenseEvents PRIMARY KEY,
    CompanyId       INT           NOT NULL CONSTRAINT FK_LicenseEvents_Company REFERENCES dbo.Companies(CompanyId),
    OldUsers        INT           NULL,
    NewUsers        INT           NOT NULL,
    OldValidUntil   DATE          NULL,
    NewValidUntil   DATE          NULL,
    Reason          NVARCHAR(400) NULL,
    PlatformUserId  INT           NULL,
    CreatedAt       DATETIME2(0)  NOT NULL CONSTRAINT DF_LicenseEvents_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE()))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LicenseEvents_Company' AND object_id = OBJECT_ID('dbo.LicenseEvents'))
    CREATE INDEX IX_LicenseEvents_Company ON dbo.LicenseEvents(CompanyId, LicenseEventId DESC);
GO

IF OBJECT_ID('dbo.SubscriptionReminders') IS NULL
CREATE TABLE dbo.SubscriptionReminders
(
    SubscriptionId  INT          NOT NULL CONSTRAINT FK_SubscriptionReminders_Subscription REFERENCES dbo.CompanySubscriptions(SubscriptionId),
    EndsOn          DATE         NOT NULL,
    DaysBefore      INT          NOT NULL,
    SentAt          DATETIME2(0) NOT NULL CONSTRAINT DF_SubscriptionReminders_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT PK_SubscriptionReminders PRIMARY KEY (SubscriptionId, EndsOn, DaysBefore)
);
GO

/* -----------------------------------------------------------------------------
   4. Feature flags (rollout tenant by tenant)
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.FeatureFlags') IS NULL
CREATE TABLE dbo.FeatureFlags
(
    FlagKey      NVARCHAR(60)  NOT NULL CONSTRAINT PK_FeatureFlags PRIMARY KEY,
    Name         NVARCHAR(100) NOT NULL,
    Description  NVARCHAR(400) NULL,
    DefaultOn    BIT           NOT NULL CONSTRAINT DF_FeatureFlags_DefaultOn DEFAULT (0),
    IsActive     BIT           NOT NULL CONSTRAINT DF_FeatureFlags_IsActive DEFAULT (1),
    CreatedBy    INT           NULL,
    CreatedAt    DATETIME2(0)  NOT NULL CONSTRAINT DF_FeatureFlags_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    UpdatedBy    INT           NULL,
    UpdatedAt    DATETIME2(0)  NULL,
    RowVer       ROWVERSION
);
GO

IF OBJECT_ID('dbo.CompanyFeatureFlags') IS NULL
CREATE TABLE dbo.CompanyFeatureFlags
(
    CompanyId  INT          NOT NULL CONSTRAINT FK_CompanyFeatureFlags_Company REFERENCES dbo.Companies(CompanyId),
    FlagKey    NVARCHAR(60) NOT NULL CONSTRAINT FK_CompanyFeatureFlags_Flag REFERENCES dbo.FeatureFlags(FlagKey),
    IsOn       BIT          NOT NULL,
    SetBy      INT          NULL,
    SetAt      DATETIME2(0) NOT NULL CONSTRAINT DF_CompanyFeatureFlags_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT PK_CompanyFeatureFlags PRIMARY KEY (CompanyId, FlagKey)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CompanyFeatureFlags_Flag' AND object_id = OBJECT_ID('dbo.CompanyFeatureFlags'))
    CREATE INDEX IX_CompanyFeatureFlags_Flag ON dbo.CompanyFeatureFlags(FlagKey, IsOn);
GO

/* -----------------------------------------------------------------------------
   5. Tenant creation on the platform: owner invites, idempotency keys
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.TenantOwnerInvites') IS NULL
CREATE TABLE dbo.TenantOwnerInvites
(
    InviteId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_TenantOwnerInvites PRIMARY KEY,
    CompanyId     INT           NOT NULL CONSTRAINT FK_TenantOwnerInvites_Company REFERENCES dbo.Companies(CompanyId),
    Email         NVARCHAR(256) NOT NULL,
    Mobile        NVARCHAR(20)  NULL,
    FullName      NVARCHAR(200) NULL,
    TokenHash     CHAR(64)      NOT NULL,
    ExpiresAt     DATETIME2(0)  NOT NULL,
    UsedAt        DATETIME2(0)  NULL,
    UsedByUserId  INT           NULL,
    RevokedAt     DATETIME2(0)  NULL,
    CreatedBy     INT           NULL,
    CreatedAt     DATETIME2(0)  NOT NULL CONSTRAINT DF_TenantOwnerInvites_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT UQ_TenantOwnerInvites_Token UNIQUE (TokenHash)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_TenantOwnerInvites_Company' AND object_id = OBJECT_ID('dbo.TenantOwnerInvites'))
    CREATE INDEX IX_TenantOwnerInvites_Company ON dbo.TenantOwnerInvites(CompanyId, InviteId DESC);
GO

IF OBJECT_ID('dbo.TenantCreateRequests') IS NULL
CREATE TABLE dbo.TenantCreateRequests
(
    RequestKey  UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_TenantCreateRequests PRIMARY KEY,
    CompanyId   INT              NOT NULL CONSTRAINT FK_TenantCreateRequests_Company REFERENCES dbo.Companies(CompanyId),
    CreatedBy   INT              NULL,
    CreatedAt   DATETIME2(0)     NOT NULL CONSTRAINT DF_TenantCreateRequests_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE()))
);
GO

/* the switch: off until a platform user turns it on (after a check on a copy of NNV) */
IF NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings WHERE SettingKey = N'SubscriptionEnforcement')
    INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue) VALUES (N'SubscriptionEnforcement', N'0');
GO

/* -----------------------------------------------------------------------------
   6. Functions
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION dbo.fn_Subscriptions_Enforced()
RETURNS BIT
AS
BEGIN
    RETURN CASE WHEN EXISTS (SELECT 1 FROM dbo.PlatformSettings
                             WHERE SettingKey = N'SubscriptionEnforcement'
                               AND LOWER(LTRIM(RTRIM(SettingValue))) IN (N'1', N'true', N'on', N'yes'))
                THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END;
END
GO

/* Members who take a license: every active member of the company. */
CREATE OR ALTER FUNCTION dbo.fn_Company_UsedUsers(@CompanyId INT)
RETURNS INT
AS
BEGIN
    RETURN (SELECT COUNT(*) FROM dbo.CompanyUsers WHERE CompanyId = @CompanyId AND IsActive = 1);
END
GO

/* NULL = no limit (Unassigned company). Otherwise the largest IncludedUsers among the open
   subscriptions (at least 1) + the users bought while their ValidUntil is not past. */
CREATE OR ALTER FUNCTION dbo.fn_Company_LicensedUsers(@CompanyId INT)
RETURNS INT
AS
BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND BillingState = N'Managed')
        RETURN NULL;

    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    DECLARE @Included INT = (SELECT MAX(p.IncludedUsers)
                             FROM dbo.CompanySubscriptions s
                             JOIN dbo.Plans p ON p.PlanId = s.PlanId
                             WHERE s.CompanyId = @CompanyId AND s.State <> N'Cancelled');
    DECLARE @Bought INT = ISNULL((SELECT CASE WHEN l.ValidUntil IS NULL OR l.ValidUntil >= @Today THEN l.PurchasedUsers ELSE 0 END
                                  FROM dbo.CompanyLicenses l WHERE l.CompanyId = @CompanyId), 0);
    RETURN ISNULL(@Included, 1) + @Bought;
END
GO

/* The value of a plan feature for a company: NULL = not limited (enforcement off or company
   Unassigned), -1 = no limit, otherwise the largest value among its open subscriptions
   (0 when no plan has it). */
CREATE OR ALTER FUNCTION dbo.fn_Company_FeatureValue(@CompanyId INT, @FeatureKey NVARCHAR(50))
RETURNS INT
AS
BEGIN
    IF dbo.fn_Subscriptions_Enforced() = 0
       OR NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND BillingState = N'Managed')
        RETURN NULL;

    IF EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s
               JOIN dbo.PlanFeatures f ON f.PlanId = s.PlanId AND f.FeatureKey = @FeatureKey
               WHERE s.CompanyId = @CompanyId AND s.State <> N'Cancelled' AND f.Value = -1)
        RETURN -1;

    RETURN ISNULL((SELECT MAX(f.Value) FROM dbo.CompanySubscriptions s
                   JOIN dbo.PlanFeatures f ON f.PlanId = s.PlanId AND f.FeatureKey = @FeatureKey
                   WHERE s.CompanyId = @CompanyId AND s.State <> N'Cancelled'), 0);
END
GO

/* -----------------------------------------------------------------------------
   7. The license limit, for every way a member is added or made active
   ----------------------------------------------------------------------------- */
CREATE OR ALTER TRIGGER dbo.TR_CompanyUsers_LicenseLimit ON dbo.CompanyUsers
AFTER INSERT, UPDATE
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM inserted WHERE IsActive = 1) RETURN;
    IF dbo.fn_Subscriptions_Enforced() = 0 RETURN;

    /* companies where a member became active (a role change of an active member does not count) */
    DECLARE @Companies TABLE (CompanyId INT PRIMARY KEY);
    INSERT INTO @Companies (CompanyId)
    SELECT DISTINCT i.CompanyId
    FROM inserted i
    JOIN dbo.Companies c ON c.CompanyId = i.CompanyId AND c.BillingState = N'Managed'
    LEFT JOIN deleted d ON d.CompanyUserId = i.CompanyUserId
    WHERE i.IsActive = 1 AND (d.CompanyUserId IS NULL OR d.IsActive = 0 OR d.CompanyId <> i.CompanyId);

    DECLARE @CompanyId INT, @Licensed INT, @Used INT, @Res INT, @Lock NVARCHAR(60), @Msg NVARCHAR(400);
    WHILE EXISTS (SELECT 1 FROM @Companies)
    BEGIN
        SELECT TOP (1) @CompanyId = CompanyId FROM @Companies ORDER BY CompanyId;
        DELETE FROM @Companies WHERE CompanyId = @CompanyId;

        /* two admins adding at the same moment: the second waits here and then counts the first */
        SET @Lock = N'CompanyLicense:' + CAST(@CompanyId AS NVARCHAR(20));
        EXEC @Res = sp_getapplock @Resource = @Lock, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 15000;
        IF @Res < 0
            THROW 51011, N'The user could not be added right now. Please try again.', 1;

        SET @Licensed = dbo.fn_Company_LicensedUsers(@CompanyId);
        IF @Licensed IS NULL CONTINUE;

        /* READPAST: rows of a transaction still waiting for the lock above are not counted
           (it counts them itself once it has the lock); no deadlock between the two */
        SELECT @Used = COUNT(*) FROM dbo.CompanyUsers WITH (READPAST) WHERE CompanyId = @CompanyId AND IsActive = 1;
        IF @Used > @Licensed
        BEGIN
            SET @Msg = N'Your company has ' + CAST(@Licensed AS NVARCHAR(10))
                     + N' user license(s) and all are in use. Deactivate a user or ask for more user licenses.';
            THROW 51010, @Msg, 1;
        END
    END
END
GO

/* -----------------------------------------------------------------------------
   8. Entitlement: what a company may use (read by the API, cached by EntitlementVersion)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Company_GetEntitlement
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;

    /* 1: the company */
    SELECT c.CompanyId, c.CompanyName, c.Status, c.BillingState, c.EntitlementVersion,
           dbo.fn_Subscriptions_Enforced()        AS Enforced,
           dbo.fn_Company_LicensedUsers(c.CompanyId) AS LicensedUsers,
           dbo.fn_Company_UsedUsers(c.CompanyId)  AS UsedUsers,
           CAST(CASE WHEN c.BillingState = N'Managed' AND EXISTS (
                    SELECT 1 FROM dbo.CompanySubscriptions s JOIN dbo.Plans p ON p.PlanId = s.PlanId
                    WHERE s.CompanyId = c.CompanyId AND s.State <> N'Cancelled' AND p.ShowAds = 1)
                THEN 1 ELSE 0 END AS BIT)          AS ShowAds,
           l.PurchasedUsers, l.ValidUntil         AS LicensesValidUntil
    FROM dbo.Companies c
    LEFT JOIN dbo.CompanyLicenses l ON l.CompanyId = c.CompanyId
    WHERE c.CompanyId = @CompanyId;

    /* 2: each product's plan */
    SELECT m.ModuleKey, m.ModuleName, p.PlanCode, p.PlanName, s.State, s.BillingCycle, s.StartDate,
           s.TrialEndsOn, s.PeriodEndsOn, s.GraceEndsOn, p.ShowAds, p.IncludedUsers
    FROM dbo.CompanySubscriptions s
    JOIN dbo.Modules m ON m.ModuleId = s.ModuleId
    JOIN dbo.Plans p   ON p.PlanId = s.PlanId
    WHERE s.CompanyId = @CompanyId AND s.State <> N'Cancelled'
    ORDER BY m.SortOrder, m.ModuleName;

    /* 3: the features of those plans */
    SELECT m.ModuleKey, f.FeatureKey, f.Value
    FROM dbo.CompanySubscriptions s
    JOIN dbo.Modules m      ON m.ModuleId = s.ModuleId
    JOIN dbo.PlanFeatures f ON f.PlanId = s.PlanId
    WHERE s.CompanyId = @CompanyId AND s.State <> N'Cancelled';

    /* 4: feature flags, the company's own setting or the default */
    SELECT ff.FlagKey, CAST(ISNULL(cf.IsOn, ff.DefaultOn) AS BIT) AS IsOn
    FROM dbo.FeatureFlags ff
    LEFT JOIN dbo.CompanyFeatureFlags cf ON cf.FlagKey = ff.FlagKey AND cf.CompanyId = @CompanyId
    WHERE ff.IsActive = 1;

    /* 5: the company administrators (they may still sign in when the users are over the limit) */
    SELECT cu.UserId
    FROM dbo.CompanyUsers cu
    WHERE cu.CompanyId = @CompanyId AND cu.IsActive = 1 AND LTRIM(RTRIM(cu.RoleInCompany)) IN (N'Admin', N'CompanyAdmin');
END
GO

/* -----------------------------------------------------------------------------
   9. Platform: tenants with their plans (keyset paging by CompanyId)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformTenants_List
    @Search        NVARCHAR(100) = NULL,
    @BillingState  NVARCHAR(20)  = NULL,
    @PartnerId     INT           = NULL,
    @AfterId       INT           = NULL,
    @Take          INT           = 50
AS
BEGIN
    SET NOCOUNT ON;
    SET @Take = CASE WHEN ISNULL(@Take, 0) < 1 THEN 50 WHEN @Take > 200 THEN 200 ELSE @Take END;
    SET @Search = NULLIF(LTRIM(RTRIM(ISNULL(@Search, N''))), N'');
    DECLARE @Like NVARCHAR(210) = CASE WHEN @Search IS NULL THEN NULL
        ELSE N'%' + REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[') + N'%' END;

    SELECT TOP (@Take)
           c.CompanyId, c.CompanyName, c.CompanyCode, c.City, c.IsActive, c.ProvisionStatus, c.Status, c.BillingState,
           c.CreatedAt, c.PartnerId, sp.PartnerName,
           dbo.fn_Company_UsedUsers(c.CompanyId)     AS UsedUsers,
           dbo.fn_Company_LicensedUsers(c.CompanyId) AS LicensedUsers,
           (SELECT STRING_AGG(CONCAT(m.ModuleName, N': ', p.PlanName, N' (', s.State, N')'), N' · ') WITHIN GROUP (ORDER BY m.SortOrder)
            FROM dbo.CompanySubscriptions s
            JOIN dbo.Modules m ON m.ModuleId = s.ModuleId
            JOIN dbo.Plans p   ON p.PlanId = s.PlanId
            WHERE s.CompanyId = c.CompanyId AND s.State <> N'Cancelled') AS Plans,
           (SELECT MIN(COALESCE(s.GraceEndsOn, s.TrialEndsOn, s.PeriodEndsOn))
            FROM dbo.CompanySubscriptions s
            WHERE s.CompanyId = c.CompanyId AND s.State IN (N'Trial', N'Active', N'Grace')) AS NextEndsOn
    FROM dbo.Companies c
    JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    WHERE (@AfterId IS NULL OR c.CompanyId < @AfterId)
      AND (@BillingState IS NULL OR c.BillingState = @BillingState)
      AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
      AND (@Like IS NULL OR c.CompanyName LIKE @Like ESCAPE N'\' OR c.CompanyCode LIKE @Like ESCAPE N'\'
                         OR c.City LIKE @Like ESCAPE N'\' OR c.TenantKey LIKE @Like ESCAPE N'\')
    ORDER BY c.CompanyId DESC;
END
GO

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
           ISNULL(l.PurchasedUsers, 0) AS PurchasedUsers, l.ValidUntil AS LicensesValidUntil,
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

/* -----------------------------------------------------------------------------
   10. Setting a company's plan for one product (platform)
       Mode Trial: TrialEndsOn = @EndsOn. Mode Paid: Active until @EndsOn, with a cycle.
       Mode Free: the product's Free plan, no end date.
       Puts the company under Managed and keeps CompanyModules (the access switch) in step.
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

/* A product is taken away: the subscription is cancelled and the product switched off. */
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

/* -----------------------------------------------------------------------------
   11. User licenses (platform)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_CompanyLicense_Set
    @CompanyId       INT,
    @PurchasedUsers  INT,
    @ValidUntil      DATE          = NULL,
    @Reason          NVARCHAR(400) = NULL,
    @RowVer          VARCHAR(20)   = NULL,
    @SavedBy         INT           = NULL,
    @Ip              NVARCHAR(45)  = NULL,
    @Audit           BIT           = 1
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    SET @Reason = NULLIF(LTRIM(RTRIM(ISNULL(@Reason, N''))), N'');

    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Tenant not found.' AS Message; RETURN; END
    IF @PurchasedUsers IS NULL OR @PurchasedUsers < 0 OR @PurchasedUsers > 100000
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give the number of extra users (0 or more).' AS Message; RETURN; END
    IF @PurchasedUsers > 0 AND (@ValidUntil IS NULL OR @ValidUntil < @Today)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Extra users need a valid-until date, today or later.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @OldUsers INT, @OldUntil DATE, @OldVer VARCHAR(20);
    SELECT @OldUsers = PurchasedUsers, @OldUntil = ValidUntil, @OldVer = CONVERT(VARCHAR(20), CAST(RowVer AS BINARY(8)), 1)
    FROM dbo.CompanyLicenses WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId;

    IF @OldVer IS NOT NULL AND @RowVer IS NOT NULL AND @RowVer <> @OldVer
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Someone else changed the user licenses meanwhile. Open the tenant again and repeat your change.' AS Message; RETURN; END

    IF @OldVer IS NULL
        INSERT INTO dbo.CompanyLicenses (CompanyId, PurchasedUsers, ValidUntil, UpdatedBy) VALUES (@CompanyId, @PurchasedUsers, @ValidUntil, @SavedBy);
    ELSE
        UPDATE dbo.CompanyLicenses SET PurchasedUsers = @PurchasedUsers, ValidUntil = @ValidUntil, UpdatedBy = @SavedBy,
               UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE CompanyId = @CompanyId;

    INSERT INTO dbo.LicenseEvents (CompanyId, OldUsers, NewUsers, OldValidUntil, NewValidUntil, Reason, PlatformUserId)
    VALUES (@CompanyId, @OldUsers, @PurchasedUsers, @OldUntil, @ValidUntil, @Reason, @SavedBy);
    UPDATE dbo.Companies SET EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;

    IF @Audit = 1
    BEGIN
        DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
                @Before NVARCHAR(MAX) = CASE WHEN @OldVer IS NULL THEN NULL
                        ELSE (SELECT @OldUsers AS PurchasedUsers, @OldUntil AS ValidUntil FOR JSON PATH, WITHOUT_ARRAY_WRAPPER) END,
                @After NVARCHAR(MAX) = (SELECT @PurchasedUsers AS PurchasedUsers, @ValidUntil AS ValidUntil, @Reason AS Reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
        EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'licenses.set', @EntityType = N'CompanyLicense',
             @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    END

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'User licenses saved.' AS Message;
END
GO

/* Managed: the company's plans are enforced. Unassigned: nothing is limited (the plans stay). */
CREATE OR ALTER PROCEDURE dbo.sp_Company_SetBillingState
    @CompanyId     INT,
    @BillingState  NVARCHAR(20),
    @Reason        NVARCHAR(400),
    @SavedBy       INT,
    @Ip            NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Reason = NULLIF(LTRIM(RTRIM(ISNULL(@Reason, N''))), N'');
    IF @BillingState NOT IN (N'Unassigned', N'Managed')
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Choose Managed or Unassigned.' AS Message; RETURN; END
    IF @Reason IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give the reason.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @Old NVARCHAR(20);
    SELECT @Old = BillingState FROM dbo.Companies WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId;
    IF @Old IS NULL
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Tenant not found.' AS Message; RETURN; END
    IF @BillingState = N'Managed' AND NOT EXISTS (SELECT 1 FROM dbo.CompanySubscriptions WHERE CompanyId = @CompanyId AND State <> N'Cancelled')
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Give the tenant a plan first.' AS Message; RETURN; END

    UPDATE dbo.Companies SET BillingState = @BillingState, EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;

    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @Before NVARCHAR(MAX) = (SELECT @Old AS BillingState FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @After NVARCHAR(MAX) = (SELECT @BillingState AS BillingState, @Reason AS Reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'tenant.billingstate', @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, CASE WHEN @BillingState = N'Managed' THEN N'The plans of this tenant are now enforced.'
                                           ELSE N'Nothing is limited for this tenant now.' END AS Message;
END
GO

/* -----------------------------------------------------------------------------
   12. A company's partner (history kept)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Company_SetPartner
    @CompanyId  INT,
    @PartnerId  INT,
    @Reason     NVARCHAR(400),
    @SavedBy    INT,
    @Ip         NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Reason = NULLIF(LTRIM(RTRIM(ISNULL(@Reason, N''))), N'');
    IF @Reason IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give the reason for the change.' AS Message; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.SalesPartners WHERE PartnerId = @PartnerId AND IsActive = 1)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Choose an active partner.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @Old INT;
    SELECT @Old = PartnerId FROM dbo.Companies WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId;
    IF @Old IS NULL
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Tenant not found.' AS Message; RETURN; END
    IF @Old = @PartnerId
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'This is already the tenant''s partner.' AS Message; RETURN; END

    UPDATE dbo.Companies SET PartnerId = @PartnerId WHERE CompanyId = @CompanyId;
    INSERT INTO dbo.CompanyPartnerHistory (CompanyId, OldPartnerId, NewPartnerId, ChangedBy, Reason)
    VALUES (@CompanyId, @Old, @PartnerId, @SavedBy, @Reason);

    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @Before NVARCHAR(MAX) = (SELECT @Old AS PartnerId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @After NVARCHAR(MAX) = (SELECT @PartnerId AS PartnerId, @Reason AS Reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'tenant.partner', @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Partner changed.' AS Message;
END
GO

/* -----------------------------------------------------------------------------
   13. The daily sweep: Trial / Active past the end date → Grace; Grace past its end → Free.
       Reminders 7, 3 and 1 days before an end date. Only Managed companies, only while
       enforcement is on. Running it twice on the same day changes nothing.
   ----------------------------------------------------------------------------- */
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

/* -----------------------------------------------------------------------------
   14. Self sign-up: the partner of the referral link (otherwise Direct stays) and, while
       enforcement is on, each product of the new company on its default trial plan,
       otherwise its Free plan. Called once, right after sp_Company_Create.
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

        SET @Count = (SELECT COUNT(*) FROM @Subs);
        IF @Count > 0
            UPDATE dbo.Companies SET BillingState = N'Managed', EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;
    END

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Done.' AS Message, @Count AS Subscriptions;
END
GO

/* -----------------------------------------------------------------------------
   15. Create Tenant (platform): everything in one transaction, once per request key.
       @ProductsJson: [{ "moduleId": 1, "planId": 3, "mode": "Trial|Paid|Free",
                         "billingCycle": "Monthly", "endsOn": "2026-12-31" }]
   ----------------------------------------------------------------------------- */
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

/* -----------------------------------------------------------------------------
   16. The owner's invitation
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_OwnerInvite_Get
    @TokenHash CHAR(64)
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.CompanyName, i.FullName, i.ExpiresAt,
           CASE WHEN i.UsedAt IS NOT NULL THEN N'Accepted'
                WHEN i.RevokedAt IS NOT NULL THEN N'Replaced'
                WHEN i.ExpiresAt < DATEADD(MINUTE, 330, GETUTCDATE()) THEN N'Expired'
                ELSE N'Waiting' END AS InviteState,
           /* shown masked: j***@example.com */
           LEFT(i.Email, 1) + N'***' + SUBSTRING(i.Email, CHARINDEX(N'@', i.Email), 256) AS EmailMasked
    FROM dbo.TenantOwnerInvites i
    JOIN dbo.Companies c ON c.CompanyId = i.CompanyId
    WHERE i.TokenHash = @TokenHash;
END
GO

/* The signed-in user takes the invitation: the e-mail of the account must be the invited one. */
CREATE OR ALTER PROCEDURE dbo.sp_OwnerInvite_Accept
    @TokenHash CHAR(64),
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    BEGIN TRANSACTION;
    DECLARE @InviteId INT, @CompanyId INT, @Email NVARCHAR(256), @Used DATETIME2(0), @Revoked DATETIME2(0), @Expires DATETIME2(0);
    SELECT @InviteId = InviteId, @CompanyId = CompanyId, @Email = Email, @Used = UsedAt, @Revoked = RevokedAt, @Expires = ExpiresAt
    FROM dbo.TenantOwnerInvites WITH (UPDLOCK, HOLDLOCK) WHERE TokenHash = @TokenHash;

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF @InviteId IS NULL SET @Fail = N'This invitation link is not valid.';
    ELSE IF @Used IS NOT NULL SET @Fail = N'This invitation was already used.';
    ELSE IF @Revoked IS NOT NULL SET @Fail = N'A newer invitation was sent. Use the link of the latest e-mail.';
    ELSE IF @Expires < @Now SET @Fail = N'This invitation has expired. Ask for a new one.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE UserId = @UserId AND IsActive = 1 AND LOWER(Email) = LOWER(@Email))
        SET @Fail = N'Sign in with the e-mail address the invitation was sent to.';

    IF @Fail IS NOT NULL
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, @Fail AS Message, 0 AS CompanyId; RETURN; END

    IF EXISTS (SELECT 1 FROM dbo.CompanyUsers WHERE CompanyId = @CompanyId AND UserId = @UserId)
        UPDATE dbo.CompanyUsers SET RoleInCompany = 'Admin', IsActive = 1 WHERE CompanyId = @CompanyId AND UserId = @UserId;
    ELSE
        INSERT INTO dbo.CompanyUsers (CompanyId, UserId, RoleInCompany, AssignedBy, IsActive) VALUES (@CompanyId, @UserId, 'Admin', @UserId, 1);

    INSERT INTO dbo.UserModuleAccess (CompanyId, UserId, ModuleId, GrantedBy)
    SELECT @CompanyId, @UserId, cm.ModuleId, @UserId
    FROM dbo.CompanyModules cm
    WHERE cm.CompanyId = @CompanyId AND cm.IsEnabled = 1
      AND NOT EXISTS (SELECT 1 FROM dbo.UserModuleAccess a WHERE a.CompanyId = @CompanyId AND a.UserId = @UserId AND a.ModuleId = cm.ModuleId);

    UPDATE dbo.Companies SET CreatedBy = @UserId WHERE CompanyId = @CompanyId AND CreatedBy IS NULL;
    UPDATE dbo.TenantOwnerInvites SET UsedAt = @Now, UsedByUserId = @UserId WHERE InviteId = @InviteId;

    DECLARE @EntityId NVARCHAR(60) = CAST(@InviteId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @UserId AS UserId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = NULL, @Action = N'tenant.owner.accept', @EntityType = N'TenantOwnerInvite',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @AfterJson = @After;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'You are now the administrator of ' + (SELECT CompanyName FROM dbo.Companies WHERE CompanyId = @CompanyId) + N'.' AS Message,
           @CompanyId AS CompanyId;
END
GO

/* A new link for the owner (the old one stops working). */
CREATE OR ALTER PROCEDURE dbo.sp_OwnerInvite_Renew
    @CompanyId    INT,
    @TokenHash    CHAR(64),
    @InviteHours  INT          = 72,
    @SavedBy      INT,
    @Ip           NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    BEGIN TRANSACTION;
    DECLARE @Email NVARCHAR(256), @Mobile NVARCHAR(20), @Name NVARCHAR(200);
    SELECT TOP (1) @Email = Email, @Mobile = Mobile, @Name = FullName
    FROM dbo.TenantOwnerInvites WITH (UPDLOCK, HOLDLOCK)
    WHERE CompanyId = @CompanyId ORDER BY InviteId DESC;

    IF @Email IS NULL
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'This tenant has no owner invitation.' AS Message, CAST(NULL AS NVARCHAR(256)) AS Email, CAST(NULL AS NVARCHAR(200)) AS FullName, CAST(NULL AS NVARCHAR(200)) AS CompanyName; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.TenantOwnerInvites WHERE CompanyId = @CompanyId AND UsedAt IS NOT NULL)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'The owner already accepted the invitation.' AS Message, CAST(NULL AS NVARCHAR(256)) AS Email, CAST(NULL AS NVARCHAR(200)) AS FullName, CAST(NULL AS NVARCHAR(200)) AS CompanyName; RETURN; END

    UPDATE dbo.TenantOwnerInvites SET RevokedAt = @Now WHERE CompanyId = @CompanyId AND UsedAt IS NULL AND RevokedAt IS NULL;
    INSERT INTO dbo.TenantOwnerInvites (CompanyId, Email, Mobile, FullName, TokenHash, ExpiresAt, CreatedBy)
    VALUES (@CompanyId, @Email, @Mobile, @Name, @TokenHash,
            DATEADD(HOUR, CASE WHEN ISNULL(@InviteHours, 0) BETWEEN 1 AND 720 THEN @InviteHours ELSE 72 END, @Now), @SavedBy);

    DECLARE @EntityId NVARCHAR(60) = CAST(SCOPE_IDENTITY() AS NVARCHAR(60));
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'tenant.owner.invite', @EntityType = N'TenantOwnerInvite',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @Ip = @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success, N'A new invitation was sent.' AS Message, @Email AS Email, @Name AS FullName,
           (SELECT CompanyName FROM dbo.Companies WHERE CompanyId = @CompanyId) AS CompanyName;
END
GO

/* -----------------------------------------------------------------------------
   17. Feature flags
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_FeatureFlags_List
AS
BEGIN
    SET NOCOUNT ON;
    SELECT f.FlagKey, f.Name, f.Description, f.DefaultOn, f.IsActive, f.CreatedAt,
           (SELECT COUNT(*) FROM dbo.CompanyFeatureFlags cf WHERE cf.FlagKey = f.FlagKey AND cf.IsOn = 1) AS CompaniesOn,
           (SELECT COUNT(*) FROM dbo.CompanyFeatureFlags cf WHERE cf.FlagKey = f.FlagKey AND cf.IsOn = 0) AS CompaniesOff,
           CONVERT(VARCHAR(20), CAST(f.RowVer AS BINARY(8)), 1) AS RowVer
    FROM dbo.FeatureFlags f
    ORDER BY f.IsActive DESC, f.Name;

    /* the companies with their own setting */
    SELECT cf.FlagKey, cf.CompanyId, c.CompanyName, cf.IsOn, cf.SetAt
    FROM dbo.CompanyFeatureFlags cf
    JOIN dbo.Companies c ON c.CompanyId = cf.CompanyId
    ORDER BY cf.FlagKey, c.CompanyName;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_FeatureFlag_Save
    @FlagKey      NVARCHAR(60),
    @Name         NVARCHAR(100),
    @Description  NVARCHAR(400) = NULL,
    @DefaultOn    BIT           = 0,
    @IsActive     BIT           = 1,
    @RowVer       VARCHAR(20)   = NULL,
    @IsNew        BIT           = 0,
    @SavedBy      INT,
    @Ip           NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @FlagKey = LTRIM(RTRIM(ISNULL(@FlagKey, N'')));
    SET @Name = LTRIM(RTRIM(ISNULL(@Name, N'')));
    SET @Description = NULLIF(LTRIM(RTRIM(ISNULL(@Description, N''))), N'');

    IF LEN(@FlagKey) < 2 OR @FlagKey LIKE N'%[^A-Za-z0-9_.]%'
    BEGIN SELECT CAST(0 AS INT) AS Success, N'The key needs 2 to 60 letters, digits, . or _.' AS Message; RETURN; END
    IF @Name = N''
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give the name.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @OldVer VARCHAR(20), @Before NVARCHAR(MAX);
    SELECT @OldVer = CONVERT(VARCHAR(20), CAST(RowVer AS BINARY(8)), 1),
           @Before = (SELECT f2.Name, f2.Description, f2.DefaultOn, f2.IsActive FROM dbo.FeatureFlags f2 WHERE f2.FlagKey = @FlagKey FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM dbo.FeatureFlags WITH (UPDLOCK, HOLDLOCK) WHERE FlagKey = @FlagKey;

    IF @IsNew = 1 AND @OldVer IS NOT NULL
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'A flag with this key exists.' AS Message; RETURN; END
    IF @IsNew = 0 AND (@OldVer IS NULL OR @RowVer IS NULL OR @RowVer <> @OldVer)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Someone else changed this flag meanwhile. Open it again and repeat your change.' AS Message; RETURN; END

    IF @IsNew = 1
        INSERT INTO dbo.FeatureFlags (FlagKey, Name, Description, DefaultOn, IsActive, CreatedBy)
        VALUES (@FlagKey, @Name, @Description, ISNULL(@DefaultOn, 0), ISNULL(@IsActive, 1), @SavedBy);
    ELSE
        UPDATE dbo.FeatureFlags SET Name = @Name, Description = @Description, DefaultOn = ISNULL(@DefaultOn, 0), IsActive = ISNULL(@IsActive, 1),
               UpdatedBy = @SavedBy, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE FlagKey = @FlagKey;

    /* every company reads its flags again */
    UPDATE dbo.Companies SET EntitlementVersion = EntitlementVersion + 1;

    DECLARE @After NVARCHAR(MAX) = (SELECT f2.Name, f2.Description, f2.DefaultOn, f2.IsActive FROM dbo.FeatureFlags f2 WHERE f2.FlagKey = @FlagKey FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @AuditAction NVARCHAR(80) = CASE WHEN @IsNew = 1 THEN N'flag.create' ELSE N'flag.update' END;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @AuditAction, @EntityType = N'FeatureFlag',
         @EntityId = @FlagKey, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Flag saved.' AS Message;
END
GO

/* @IsOn NULL: the company follows the flag's default again. */
CREATE OR ALTER PROCEDURE dbo.sp_CompanyFeatureFlag_Set
    @CompanyId  INT,
    @FlagKey    NVARCHAR(60),
    @IsOn       BIT          = NULL,
    @SavedBy    INT,
    @Ip         NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.FeatureFlags WHERE FlagKey = @FlagKey)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Flag not found.' AS Message; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Tenant not found.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @Old BIT = (SELECT IsOn FROM dbo.CompanyFeatureFlags WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId AND FlagKey = @FlagKey);

    IF @IsOn IS NULL
        DELETE FROM dbo.CompanyFeatureFlags WHERE CompanyId = @CompanyId AND FlagKey = @FlagKey;
    ELSE IF EXISTS (SELECT 1 FROM dbo.CompanyFeatureFlags WHERE CompanyId = @CompanyId AND FlagKey = @FlagKey)
        UPDATE dbo.CompanyFeatureFlags SET IsOn = @IsOn, SetBy = @SavedBy, SetAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE CompanyId = @CompanyId AND FlagKey = @FlagKey;
    ELSE
        INSERT INTO dbo.CompanyFeatureFlags (CompanyId, FlagKey, IsOn, SetBy) VALUES (@CompanyId, @FlagKey, @IsOn, @SavedBy);

    UPDATE dbo.Companies SET EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;

    DECLARE @Before NVARCHAR(MAX) = (SELECT @Old AS IsOn FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @After NVARCHAR(MAX) = (SELECT @FlagKey AS FlagKey, @IsOn AS IsOn FOR JSON PATH, INCLUDE_NULL_VALUES, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'flag.company', @EntityType = N'FeatureFlag',
         @EntityId = @FlagKey, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Saved.' AS Message;
END
GO

PRINT '47_Subscriptions.sql: subscriptions, user licenses, limits, feature flags and tenant creation are ready (enforcement is OFF).';
GO
