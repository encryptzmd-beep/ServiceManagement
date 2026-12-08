/* =============================================================================
   MainDB · 48 · Platform operations: dashboard, extend, suspend, payments, GST invoices,
                 upgrade requests
   -----------------------------------------------------------------------------
   SaaS plan, Phase 4 (docs/SaaS-Platform-Plan.md).

   ADDS
     Companies.SuspendReason, SuspendedAt   why and when a tenant was suspended (shown to its users)
     Companies.BillingName, BillingGstin,   the buyer details of the tenant's invoices, kept from
       BillingStateCode, BillingAddress     the last payment
     CompanyStatusEvents        append-only history of suspensions and reactivations
     PlatformBillingProfile     one row: the seller printed on every invoice (name, GSTIN, state,
                                address, SAC code, invoice prefix)
     PlatformInvoiceSeries      the last invoice number of each financial year
     PlatformPayments           payments recorded by platform users (one GST invoice each)
     PlatformPaymentLines       what a payment bought: a plan period, or extra users
     PlatformInvoices           GST invoices (never changed once made)
     PlatformInvoiceLines       their lines with CGST + SGST or IGST
     UpgradeRequests            "Upgrade" / "Add users" asked by a tenant administrator
     procedures                 dashboard, dashboard lists, extend, suspend / reactivate,
                                billing profile, record payment, invoices, tenant billing,
                                upgrade requests; sp_Company_GetEntitlement re-created with
                                SuspendReason at the end of its first result set

   LIVE CLIENTS: nothing here changes a tenant until a platform user extends, suspends or records
   a payment for it. Existing tenants stay Unassigned and Active. The tenant side shows payments
   and the Upgrade buttons only to administrators of Managed tenants.

   Run in the SaaS main database AFTER 47_Subscriptions.sql. SAFE TO RE-RUN. The old API
   ignores everything here.

   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.CompanySubscriptions') IS NULL OR COL_LENGTH('dbo.Companies', 'BillingState') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 47_Subscriptions.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Companies: suspension and buyer details
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('dbo.Companies', 'SuspendReason') IS NULL
    ALTER TABLE dbo.Companies ADD SuspendReason NVARCHAR(400) NULL;
IF COL_LENGTH('dbo.Companies', 'SuspendedAt') IS NULL
    ALTER TABLE dbo.Companies ADD SuspendedAt DATETIME2(0) NULL;
IF COL_LENGTH('dbo.Companies', 'BillingName') IS NULL
    ALTER TABLE dbo.Companies ADD BillingName NVARCHAR(200) NULL;
IF COL_LENGTH('dbo.Companies', 'BillingGstin') IS NULL
    ALTER TABLE dbo.Companies ADD BillingGstin VARCHAR(15) NULL;
IF COL_LENGTH('dbo.Companies', 'BillingStateCode') IS NULL
    ALTER TABLE dbo.Companies ADD BillingStateCode CHAR(2) NULL;
IF COL_LENGTH('dbo.Companies', 'BillingAddress') IS NULL
    ALTER TABLE dbo.Companies ADD BillingAddress NVARCHAR(400) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Companies_Status' AND object_id = OBJECT_ID('dbo.Companies'))
    CREATE INDEX IX_Companies_Status ON dbo.Companies(Status, CompanyId) INCLUDE (PartnerId, BillingState, IsActive);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Companies_ProvisionStatus' AND object_id = OBJECT_ID('dbo.Companies'))
    CREATE INDEX IX_Companies_ProvisionStatus ON dbo.Companies(ProvisionStatus, CompanyId) INCLUDE (PartnerId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SubscriptionEvents_Type' AND object_id = OBJECT_ID('dbo.SubscriptionEvents'))
    CREATE INDEX IX_SubscriptionEvents_Type ON dbo.SubscriptionEvents(EventType, CreatedAt) INCLUDE (SubscriptionId, CompanyId);
GO

IF OBJECT_ID('dbo.CompanyStatusEvents') IS NULL
CREATE TABLE dbo.CompanyStatusEvents
(
    CompanyStatusEventId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_CompanyStatusEvents PRIMARY KEY,
    CompanyId       INT           NOT NULL CONSTRAINT FK_CompanyStatusEvents_Company REFERENCES dbo.Companies(CompanyId),
    OldStatus       NVARCHAR(20)  NOT NULL,
    NewStatus       NVARCHAR(20)  NOT NULL,
    Reason          NVARCHAR(400) NOT NULL,
    PlatformUserId  INT           NULL,
    CreatedAt       DATETIME2(0)  NOT NULL CONSTRAINT DF_CompanyStatusEvents_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE()))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CompanyStatusEvents_Company' AND object_id = OBJECT_ID('dbo.CompanyStatusEvents'))
    CREATE INDEX IX_CompanyStatusEvents_Company ON dbo.CompanyStatusEvents(CompanyId, CompanyStatusEventId DESC);
GO

/* -----------------------------------------------------------------------------
   2. The seller of the invoices, and the invoice numbers
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.PlatformBillingProfile') IS NULL
CREATE TABLE dbo.PlatformBillingProfile
(
    ProfileId       INT           NOT NULL CONSTRAINT PK_PlatformBillingProfile PRIMARY KEY CONSTRAINT CK_PlatformBillingProfile_One CHECK (ProfileId = 1),
    SellerName      NVARCHAR(200) NOT NULL CONSTRAINT DF_PlatformBillingProfile_Name DEFAULT (N''),
    SellerGstin     VARCHAR(15)   NOT NULL CONSTRAINT DF_PlatformBillingProfile_Gstin DEFAULT (''),
    SellerStateCode CHAR(2)       NOT NULL CONSTRAINT DF_PlatformBillingProfile_State DEFAULT ('32'),
    SellerAddress   NVARCHAR(400) NOT NULL CONSTRAINT DF_PlatformBillingProfile_Address DEFAULT (N''),
    SellerEmail     NVARCHAR(256) NULL,
    SellerPhone     NVARCHAR(20)  NULL,
    SacCode         VARCHAR(8)    NOT NULL CONSTRAINT DF_PlatformBillingProfile_Sac DEFAULT ('997331'),
    InvoicePrefix   VARCHAR(4)    NOT NULL CONSTRAINT DF_PlatformBillingProfile_Prefix DEFAULT ('EZ'),
    UpdatedBy       INT           NULL,
    UpdatedAt       DATETIME2(0)  NULL,
    RowVer          ROWVERSION
);
GO
IF NOT EXISTS (SELECT 1 FROM dbo.PlatformBillingProfile)
    INSERT INTO dbo.PlatformBillingProfile (ProfileId) VALUES (1);
GO

IF OBJECT_ID('dbo.PlatformInvoiceSeries') IS NULL
CREATE TABLE dbo.PlatformInvoiceSeries
(
    FinYear  CHAR(4) NOT NULL CONSTRAINT PK_PlatformInvoiceSeries PRIMARY KEY,   -- 2627 = April 2026 to March 2027
    LastNo   INT     NOT NULL
);
GO

/* -----------------------------------------------------------------------------
   3. Payments and GST invoices
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.PlatformPayments') IS NULL
CREATE TABLE dbo.PlatformPayments
(
    PaymentId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlatformPayments PRIMARY KEY,
    RequestKey      UNIQUEIDENTIFIER NOT NULL,
    CompanyId       INT           NOT NULL CONSTRAINT FK_PlatformPayments_Company REFERENCES dbo.Companies(CompanyId),
    PartnerId       INT           NOT NULL,              -- the tenant's partner when paid (snapshot)
    Amount          DECIMAL(12,2) NOT NULL,              -- with GST, equal to the invoice total
    Mode            NVARCHAR(20)  NOT NULL,
    Provider        NVARCHAR(20)  NOT NULL CONSTRAINT DF_PlatformPayments_Provider DEFAULT (N'Manual'),
    Reference       NVARCHAR(100) NULL,
    PaidOn          DATE          NOT NULL,
    Notes           NVARCHAR(400) NULL,
    UpgradeRequestId INT          NULL,
    RecordedBy      INT           NOT NULL,
    RecordedAt      DATETIME2(0)  NOT NULL CONSTRAINT DF_PlatformPayments_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT CK_PlatformPayments_Mode   CHECK (Mode IN (N'Cash', N'BankTransfer', N'UPI', N'Cheque', N'Card', N'Other')),
    CONSTRAINT CK_PlatformPayments_Amount CHECK (Amount >= 0)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_PlatformPayments_RequestKey' AND object_id = OBJECT_ID('dbo.PlatformPayments'))
    CREATE UNIQUE INDEX UX_PlatformPayments_RequestKey ON dbo.PlatformPayments(RequestKey);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformPayments_Company' AND object_id = OBJECT_ID('dbo.PlatformPayments'))
    CREATE INDEX IX_PlatformPayments_Company ON dbo.PlatformPayments(CompanyId, PaymentId DESC);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformPayments_PaidOn' AND object_id = OBJECT_ID('dbo.PlatformPayments'))
    CREATE INDEX IX_PlatformPayments_PaidOn ON dbo.PlatformPayments(PaidOn) INCLUDE (Amount, PartnerId, CompanyId);
GO

IF OBJECT_ID('dbo.PlatformPaymentLines') IS NULL
CREATE TABLE dbo.PlatformPaymentLines
(
    PaymentLineId   INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlatformPaymentLines PRIMARY KEY,
    PaymentId       INT           NOT NULL CONSTRAINT FK_PlatformPaymentLines_Payment REFERENCES dbo.PlatformPayments(PaymentId),
    LineNum          INT           NOT NULL,
    Kind            NVARCHAR(10)  NOT NULL,              -- Plan: a period of a plan; Users: extra users
    ModuleId        INT           NULL,
    PlanId          INT           NULL,
    Users           INT           NULL,
    BillingCycle    NVARCHAR(12)  NOT NULL,
    Periods         INT           NOT NULL,
    FromDate        DATE          NOT NULL,
    ToDate          DATE          NOT NULL,
    Description     NVARCHAR(300) NOT NULL,
    Taxable         DECIMAL(12,2) NOT NULL,
    GstPercent      DECIMAL(5,2)  NOT NULL,
    CONSTRAINT CK_PlatformPaymentLines_Kind CHECK (Kind IN (N'Plan', N'Users')),
    CONSTRAINT CK_PlatformPaymentLines_What CHECK ((Kind = N'Plan' AND ModuleId IS NOT NULL AND PlanId IS NOT NULL)
                                                 OR (Kind = N'Users' AND Users IS NOT NULL AND Users > 0)),
    CONSTRAINT CK_PlatformPaymentLines_Dates CHECK (ToDate >= FromDate AND Periods BETWEEN 1 AND 36),
    CONSTRAINT CK_PlatformPaymentLines_Amount CHECK (Taxable >= 0 AND GstPercent BETWEEN 0 AND 28)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformPaymentLines_Payment' AND object_id = OBJECT_ID('dbo.PlatformPaymentLines'))
    CREATE INDEX IX_PlatformPaymentLines_Payment ON dbo.PlatformPaymentLines(PaymentId, LineNum);
GO

IF OBJECT_ID('dbo.PlatformInvoices') IS NULL
CREATE TABLE dbo.PlatformInvoices
(
    InvoiceId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlatformInvoices PRIMARY KEY,
    InvoiceNo        VARCHAR(16)   NOT NULL,
    InvoiceDate      DATE          NOT NULL,
    PaymentId        INT           NOT NULL CONSTRAINT FK_PlatformInvoices_Payment REFERENCES dbo.PlatformPayments(PaymentId),
    CompanyId        INT           NOT NULL CONSTRAINT FK_PlatformInvoices_Company REFERENCES dbo.Companies(CompanyId),
    SellerName       NVARCHAR(200) NOT NULL,
    SellerGstin      VARCHAR(15)   NOT NULL,
    SellerStateCode  CHAR(2)       NOT NULL,
    SellerAddress    NVARCHAR(400) NOT NULL,
    SellerEmail      NVARCHAR(256) NULL,
    SellerPhone      NVARCHAR(20)  NULL,
    BuyerName        NVARCHAR(200) NOT NULL,
    BuyerGstin       VARCHAR(15)   NULL,
    BuyerStateCode   CHAR(2)       NOT NULL,              -- the place of supply
    BuyerAddress     NVARCHAR(400) NULL,
    IsInterState     BIT           NOT NULL,
    Taxable          DECIMAL(12,2) NOT NULL,
    Cgst             DECIMAL(12,2) NOT NULL,
    Sgst             DECIMAL(12,2) NOT NULL,
    Igst             DECIMAL(12,2) NOT NULL,
    Total            DECIMAL(12,2) NOT NULL,
    CreatedBy        INT           NOT NULL,
    CreatedAt        DATETIME2(0)  NOT NULL CONSTRAINT DF_PlatformInvoices_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE()))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_PlatformInvoices_No' AND object_id = OBJECT_ID('dbo.PlatformInvoices'))
    CREATE UNIQUE INDEX UX_PlatformInvoices_No ON dbo.PlatformInvoices(InvoiceNo);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_PlatformInvoices_Payment' AND object_id = OBJECT_ID('dbo.PlatformInvoices'))
    CREATE UNIQUE INDEX UX_PlatformInvoices_Payment ON dbo.PlatformInvoices(PaymentId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformInvoices_Company' AND object_id = OBJECT_ID('dbo.PlatformInvoices'))
    CREATE INDEX IX_PlatformInvoices_Company ON dbo.PlatformInvoices(CompanyId, InvoiceId DESC);
GO

IF OBJECT_ID('dbo.PlatformInvoiceLines') IS NULL
CREATE TABLE dbo.PlatformInvoiceLines
(
    InvoiceLineId   INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlatformInvoiceLines PRIMARY KEY,
    InvoiceId       INT           NOT NULL CONSTRAINT FK_PlatformInvoiceLines_Invoice REFERENCES dbo.PlatformInvoices(InvoiceId),
    LineNum          INT           NOT NULL,
    Description     NVARCHAR(300) NOT NULL,
    SacCode         VARCHAR(8)    NOT NULL,
    Quantity        INT           NOT NULL,
    Taxable         DECIMAL(12,2) NOT NULL,
    GstPercent      DECIMAL(5,2)  NOT NULL,
    Cgst            DECIMAL(12,2) NOT NULL,
    Sgst            DECIMAL(12,2) NOT NULL,
    Igst            DECIMAL(12,2) NOT NULL,
    Total           DECIMAL(12,2) NOT NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformInvoiceLines_Invoice' AND object_id = OBJECT_ID('dbo.PlatformInvoiceLines'))
    CREATE INDEX IX_PlatformInvoiceLines_Invoice ON dbo.PlatformInvoiceLines(InvoiceId, LineNum);
GO

/* -----------------------------------------------------------------------------
   4. Upgrade requests from tenant administrators
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.UpgradeRequests') IS NULL
CREATE TABLE dbo.UpgradeRequests
(
    UpgradeRequestId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_UpgradeRequests PRIMARY KEY,
    CompanyId       INT           NOT NULL CONSTRAINT FK_UpgradeRequests_Company REFERENCES dbo.Companies(CompanyId),
    Kind            NVARCHAR(10)  NOT NULL,              -- Plan or Users
    ModuleId        INT           NULL,
    WantedPlanId    INT           NULL,
    WantedUsers     INT           NULL,
    Note            NVARCHAR(400) NULL,
    RequestedBy     INT           NOT NULL,              -- MainDB UserId of the tenant administrator
    RequestedAt     DATETIME2(0)  NOT NULL CONSTRAINT DF_UpgradeRequests_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    Status          NVARCHAR(10)  NOT NULL CONSTRAINT DF_UpgradeRequests_Status DEFAULT (N'Open'),
    ClosedBy        INT           NULL,
    ClosedAt        DATETIME2(0)  NULL,
    CloseNote       NVARCHAR(400) NULL,
    PaymentId       INT           NULL,
    CONSTRAINT CK_UpgradeRequests_Kind   CHECK (Kind IN (N'Plan', N'Users')),
    CONSTRAINT CK_UpgradeRequests_Status CHECK (Status IN (N'Open', N'Done', N'Declined')),
    CONSTRAINT CK_UpgradeRequests_What   CHECK ((Kind = N'Plan' AND ModuleId IS NOT NULL) OR (Kind = N'Users' AND WantedUsers BETWEEN 1 AND 10000))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_UpgradeRequests_Status' AND object_id = OBJECT_ID('dbo.UpgradeRequests'))
    CREATE INDEX IX_UpgradeRequests_Status ON dbo.UpgradeRequests(Status, UpgradeRequestId DESC) INCLUDE (CompanyId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_UpgradeRequests_Company' AND object_id = OBJECT_ID('dbo.UpgradeRequests'))
    CREATE INDEX IX_UpgradeRequests_Company ON dbo.UpgradeRequests(CompanyId, UpgradeRequestId DESC);
GO

/* -----------------------------------------------------------------------------
   5. Entitlement: re-created from script 47 with SuspendReason at the end of set 1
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
           c.SuspendReason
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
    JOIN dbo.PlanFeatures f ON f.PlanId = s.PlanId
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
   6. Dashboard: one call, all tiles. Filters: partner, application, plan.
      The tiles of tenants (active, unassigned, suspended, set-up failed) use the partner, and
      the application / plan when the tenant has an open subscription of them.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformDashboard
    @PartnerId INT = NULL,
    @ModuleId  INT = NULL,
    @PlanId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    DECLARE @MonthStart DATE = DATEFROMPARTS(YEAR(@Today), MONTH(@Today), 1);
    DECLARE @MonthEnd DATE = EOMONTH(@Today);

    ;WITH Subs AS (
        SELECT s.SubscriptionId, s.CompanyId, s.State, s.TrialEndsOn, s.PeriodEndsOn
        FROM dbo.CompanySubscriptions s
        JOIN dbo.Companies c ON c.CompanyId = s.CompanyId
        WHERE s.State <> N'Cancelled'
          AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
          AND (@ModuleId IS NULL OR s.ModuleId = @ModuleId)
          AND (@PlanId IS NULL OR s.PlanId = @PlanId)
    ),
    Tenants AS (
        SELECT c.CompanyId, c.Status, c.IsActive, c.BillingState, c.ProvisionStatus
        FROM dbo.Companies c
        WHERE (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
          AND (@ModuleId IS NULL AND @PlanId IS NULL OR EXISTS (
                SELECT 1 FROM dbo.CompanySubscriptions s
                WHERE s.CompanyId = c.CompanyId AND s.State <> N'Cancelled'
                  AND (@ModuleId IS NULL OR s.ModuleId = @ModuleId) AND (@PlanId IS NULL OR s.PlanId = @PlanId)))
    )
    SELECT
        (SELECT COUNT(*) FROM Tenants WHERE Status = N'Active' AND IsActive = 1)                         AS ActiveTenants,
        (SELECT COUNT(*) FROM Subs WHERE State = N'Trial' AND TrialEndsOn BETWEEN @Today AND DATEADD(DAY, 7, @Today)) AS TrialsEnding,
        (SELECT COUNT(*) FROM Subs WHERE State = N'Grace')                                                AS InGrace,
        (SELECT COUNT(DISTINCT e.SubscriptionId) FROM dbo.SubscriptionEvents e
            JOIN Subs s ON s.SubscriptionId = e.SubscriptionId
            WHERE e.EventType = N'DroppedToFree' AND e.CreatedAt >= @MonthStart)                         AS DroppedToFree,
        (SELECT COUNT(*) FROM Subs WHERE State = N'Active' AND PeriodEndsOn BETWEEN @MonthStart AND @MonthEnd) AS DueThisMonth,
        (SELECT COUNT(*) FROM Tenants WHERE BillingState = N'Unassigned' AND Status = N'Active' AND IsActive = 1) AS Unassigned,
        (SELECT COUNT(*) FROM Tenants WHERE Status = N'Suspended' OR (IsActive = 0 AND Status = N'Active')) AS Suspended,
        (SELECT COUNT(*) FROM Tenants WHERE ProvisionStatus = N'Failed')                                  AS ProvisionFailed,
        (SELECT COUNT(*) FROM dbo.UpgradeRequests u JOIN Tenants t ON t.CompanyId = u.CompanyId
            WHERE u.Status = N'Open')                                                                      AS UpgradeRequests,
        (SELECT ISNULL(SUM(p.Amount), 0) FROM dbo.PlatformPayments p
            WHERE p.PaidOn BETWEEN @MonthStart AND @MonthEnd AND (@PartnerId IS NULL OR p.PartnerId = @PartnerId)) AS ReceivedThisMonth,
        @Today AS Today;
END
GO

/* The rows behind one tile, at most 500, the most urgent first. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformDashboard_List
    @Tile      NVARCHAR(30),
    @PartnerId INT = NULL,
    @ModuleId  INT = NULL,
    @PlanId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    DECLARE @MonthStart DATE = DATEFROMPARTS(YEAR(@Today), MONTH(@Today), 1);
    DECLARE @MonthEnd DATE = EOMONTH(@Today);

    IF @Tile IN (N'TrialsEnding', N'InGrace', N'DroppedToFree', N'DueThisMonth')
    BEGIN
        SELECT TOP (500) c.CompanyId, c.CompanyName, c.CompanyCode, sp.PartnerName, m.ModuleName, p.PlanName, s.State,
               CASE s.State WHEN N'Trial' THEN s.TrialEndsOn WHEN N'Active' THEN s.PeriodEndsOn WHEN N'Grace' THEN s.GraceEndsOn END AS EndsOn,
               CAST(NULL AS NVARCHAR(400)) AS Detail
        FROM dbo.CompanySubscriptions s
        JOIN dbo.Companies c      ON c.CompanyId = s.CompanyId
        JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
        JOIN dbo.Modules m        ON m.ModuleId = s.ModuleId
        JOIN dbo.Plans p          ON p.PlanId = s.PlanId
        WHERE s.State <> N'Cancelled'
          AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
          AND (@ModuleId IS NULL OR s.ModuleId = @ModuleId)
          AND (@PlanId IS NULL OR s.PlanId = @PlanId)
          AND (   (@Tile = N'TrialsEnding' AND s.State = N'Trial' AND s.TrialEndsOn BETWEEN @Today AND DATEADD(DAY, 7, @Today))
               OR (@Tile = N'InGrace' AND s.State = N'Grace')
               OR (@Tile = N'DueThisMonth' AND s.State = N'Active' AND s.PeriodEndsOn BETWEEN @MonthStart AND @MonthEnd)
               OR (@Tile = N'DroppedToFree' AND EXISTS (SELECT 1 FROM dbo.SubscriptionEvents e
                        WHERE e.SubscriptionId = s.SubscriptionId AND e.EventType = N'DroppedToFree' AND e.CreatedAt >= @MonthStart)))
        ORDER BY EndsOn, c.CompanyName;
        RETURN;
    END

    IF @Tile = N'UpgradeRequests'
    BEGIN
        SELECT TOP (500) c.CompanyId, c.CompanyName, c.CompanyCode, sp.PartnerName, m.ModuleName, wp.PlanName, u.Kind AS State,
               CAST(u.RequestedAt AS DATE) AS EndsOn,
               CONCAT(CASE WHEN u.Kind = N'Users' THEN CONCAT(u.WantedUsers, N' more users') ELSE N'Upgrade' END,
                      CASE WHEN u.Note IS NULL THEN N'' ELSE N': ' + u.Note END) AS Detail
        FROM dbo.UpgradeRequests u
        JOIN dbo.Companies c      ON c.CompanyId = u.CompanyId
        JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
        LEFT JOIN dbo.Modules m   ON m.ModuleId = u.ModuleId
        LEFT JOIN dbo.Plans wp    ON wp.PlanId = u.WantedPlanId
        WHERE u.Status = N'Open' AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
          AND (@ModuleId IS NULL OR u.ModuleId = @ModuleId)
        ORDER BY u.UpgradeRequestId;
        RETURN;
    END

    SELECT TOP (500) c.CompanyId, c.CompanyName, c.CompanyCode, sp.PartnerName, CAST(NULL AS NVARCHAR(100)) AS ModuleName,
           CAST(NULL AS NVARCHAR(100)) AS PlanName,
           CASE WHEN c.ProvisionStatus = N'Failed' THEN N'Failed' ELSE c.Status END AS State,
           CAST(COALESCE(c.SuspendedAt, c.CreatedAt) AS DATE) AS EndsOn,
           CASE WHEN @Tile = N'ProvisionFailed' THEN LEFT(c.ProvisionError, 400) WHEN @Tile = N'Suspended' THEN c.SuspendReason END AS Detail
    FROM dbo.Companies c
    JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    WHERE (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
      AND (@ModuleId IS NULL AND @PlanId IS NULL OR EXISTS (
            SELECT 1 FROM dbo.CompanySubscriptions s
            WHERE s.CompanyId = c.CompanyId AND s.State <> N'Cancelled'
              AND (@ModuleId IS NULL OR s.ModuleId = @ModuleId) AND (@PlanId IS NULL OR s.PlanId = @PlanId)))
      AND (   (@Tile = N'ActiveTenants' AND c.Status = N'Active' AND c.IsActive = 1)
           OR (@Tile = N'Unassigned' AND c.BillingState = N'Unassigned' AND c.Status = N'Active' AND c.IsActive = 1)
           OR (@Tile = N'Suspended' AND (c.Status = N'Suspended' OR (c.IsActive = 0 AND c.Status = N'Active')))
           OR (@Tile = N'ProvisionFailed' AND c.ProvisionStatus = N'Failed'))
    ORDER BY c.CompanyId DESC;
END
GO

/* -----------------------------------------------------------------------------
   7. Extend a trial or a paid period (a subscription in grace days goes back to it)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Subscription_Extend
    @SubscriptionId INT,
    @NewEndsOn      DATE,
    @Reason         NVARCHAR(400),
    @RowVer         VARCHAR(20),
    @SavedBy        INT,
    @Ip             NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    SET @Reason = NULLIF(LTRIM(RTRIM(ISNULL(@Reason, N''))), N'');
    IF @Reason IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give the reason.' AS Message; RETURN; END
    IF @NewEndsOn IS NULL OR @NewEndsOn < @Today
    BEGIN SELECT CAST(0 AS INT) AS Success, N'The new end date cannot be in the past.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @CompanyId INT, @PlanId INT, @State NVARCHAR(12), @OldVer VARCHAR(20), @TrialEnds DATE, @PeriodEnds DATE, @GraceEnds DATE;
    SELECT @CompanyId = CompanyId, @PlanId = PlanId, @State = State, @OldVer = CONVERT(VARCHAR(20), CAST(RowVer AS BINARY(8)), 1),
           @TrialEnds = TrialEndsOn, @PeriodEnds = PeriodEndsOn, @GraceEnds = GraceEndsOn
    FROM dbo.CompanySubscriptions WITH (UPDLOCK, HOLDLOCK) WHERE SubscriptionId = @SubscriptionId;

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF @CompanyId IS NULL
        SET @Fail = N'Subscription not found.';
    ELSE IF @State NOT IN (N'Trial', N'Active', N'Grace')
        SET @Fail = N'Only a trial, a paid period or grace days can be extended. Change the plan instead.';
    ELSE IF @RowVer IS NULL OR @RowVer <> @OldVer
        SET @Fail = N'Someone else changed this subscription meanwhile. Open the tenant again and repeat your change.';

    /* the state it returns to: grace goes back to the paid period, or to the trial when it never was paid */
    DECLARE @NewState NVARCHAR(12) = CASE WHEN @State <> N'Grace' THEN @State WHEN @PeriodEnds IS NOT NULL THEN N'Active' ELSE N'Trial' END;
    DECLARE @OldEnds DATE = CASE @State WHEN N'Trial' THEN @TrialEnds WHEN N'Active' THEN @PeriodEnds ELSE @GraceEnds END;
    DECLARE @CurrentEnds DATE = CASE @NewState WHEN N'Trial' THEN @TrialEnds ELSE @PeriodEnds END;

    IF @Fail IS NULL AND @State <> N'Grace' AND @NewEndsOn <= @CurrentEnds
        SET @Fail = N'The new end date must be after the current one.';
    IF @Fail IS NULL AND @NewState = N'Trial' AND DATEDIFF(DAY, @Today, @NewEndsOn) > 365
        SET @Fail = N'A trial cannot be extended by more than a year.';

    IF @Fail IS NOT NULL
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, @Fail AS Message; RETURN; END

    UPDATE dbo.CompanySubscriptions
    SET State = @NewState,
        TrialEndsOn  = CASE WHEN @NewState = N'Trial'  THEN @NewEndsOn ELSE TrialEndsOn END,
        PeriodEndsOn = CASE WHEN @NewState = N'Active' THEN @NewEndsOn ELSE PeriodEndsOn END,
        GraceEndsOn = NULL, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE SubscriptionId = @SubscriptionId;

    INSERT INTO dbo.SubscriptionEvents (SubscriptionId, CompanyId, EventType, OldPlanId, NewPlanId, OldState, NewState, OldEndsOn, NewEndsOn, Reason, PlatformUserId)
    VALUES (@SubscriptionId, @CompanyId, N'Extended', @PlanId, @PlanId, @State, @NewState, @OldEnds, @NewEndsOn, @Reason, @SavedBy);

    UPDATE dbo.Companies SET EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;

    DECLARE @EntityId NVARCHAR(60) = CAST(@SubscriptionId AS NVARCHAR(60)),
            @Before NVARCHAR(MAX) = (SELECT @State AS State, @OldEnds AS EndsOn FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @After NVARCHAR(MAX) = (SELECT @NewState AS State, @NewEndsOn AS EndsOn, @Reason AS Reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'subscription.extend', @EntityType = N'Subscription',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Extended.' AS Message;
END
GO

/* -----------------------------------------------------------------------------
   8. Suspend / reactivate. IsActive is kept in step (the existing code reads it); the users of
      a suspended tenant are refused on their next request with the reason.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Company_SetStatus
    @CompanyId  INT,
    @Suspend    BIT,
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

    BEGIN TRANSACTION;
    DECLARE @Status NVARCHAR(20), @IsActive BIT;
    SELECT @Status = Status, @IsActive = IsActive FROM dbo.Companies WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId;

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF @Status IS NULL SET @Fail = N'Tenant not found.';
    ELSE IF @Status NOT IN (N'Active', N'Suspended') SET @Fail = N'This tenant is being deleted.';
    ELSE IF @Suspend = 1 AND @Status = N'Suspended' SET @Fail = N'This tenant is already suspended.';
    ELSE IF @Suspend = 0 AND @Status = N'Active' AND @IsActive = 1 SET @Fail = N'This tenant is already active.';
    IF @Fail IS NOT NULL
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, @Fail AS Message; RETURN; END

    DECLARE @NewStatus NVARCHAR(20) = CASE WHEN @Suspend = 1 THEN N'Suspended' ELSE N'Active' END;
    UPDATE dbo.Companies
    SET Status = @NewStatus, IsActive = CASE WHEN @Suspend = 1 THEN 0 ELSE 1 END,
        SuspendReason = CASE WHEN @Suspend = 1 THEN @Reason END,
        SuspendedAt = CASE WHEN @Suspend = 1 THEN DATEADD(MINUTE, 330, GETUTCDATE()) END,
        EntitlementVersion = EntitlementVersion + 1
    WHERE CompanyId = @CompanyId;

    INSERT INTO dbo.CompanyStatusEvents (CompanyId, OldStatus, NewStatus, Reason, PlatformUserId)
    VALUES (@CompanyId, CASE WHEN @IsActive = 0 AND @Status = N'Active' THEN N'Inactive' ELSE @Status END, @NewStatus, @Reason, @SavedBy);

    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @Before NVARCHAR(MAX) = (SELECT @Status AS Status, @IsActive AS IsActive FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @After NVARCHAR(MAX) = (SELECT @NewStatus AS Status, @Reason AS Reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    DECLARE @Action NVARCHAR(80) = CASE WHEN @Suspend = 1 THEN N'tenant.suspend' ELSE N'tenant.reactivate' END;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @Action, @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success,
           CASE WHEN @Suspend = 1 THEN N'Suspended. Its users are refused from their next step.' ELSE N'Active again.' END AS Message;
END
GO

/* -----------------------------------------------------------------------------
   9. The seller of the invoices
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformBillingProfile_Get
AS
BEGIN
    SET NOCOUNT ON;
    SELECT SellerName, SellerGstin, SellerStateCode, SellerAddress, SellerEmail, SellerPhone, SacCode, InvoicePrefix, UpdatedAt,
           CONVERT(VARCHAR(20), CAST(RowVer AS BINARY(8)), 1) AS RowVer
    FROM dbo.PlatformBillingProfile WHERE ProfileId = 1;
END
GO

/* The API has checked the GSTIN and the codes. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformBillingProfile_Save
    @SellerName      NVARCHAR(200),
    @SellerGstin     VARCHAR(15),
    @SellerStateCode CHAR(2),
    @SellerAddress   NVARCHAR(400),
    @SellerEmail     NVARCHAR(256) = NULL,
    @SellerPhone     NVARCHAR(20)  = NULL,
    @SacCode         VARCHAR(8),
    @InvoicePrefix   VARCHAR(4),
    @RowVer          VARCHAR(20),
    @SavedBy         INT,
    @Ip              NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    DECLARE @OldVer VARCHAR(20), @Before NVARCHAR(MAX);
    SELECT @OldVer = CONVERT(VARCHAR(20), CAST(RowVer AS BINARY(8)), 1),
           @Before = (SELECT SellerName, SellerGstin, SellerStateCode, SellerAddress, SacCode, InvoicePrefix FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM dbo.PlatformBillingProfile WITH (UPDLOCK, HOLDLOCK) WHERE ProfileId = 1;
    IF @RowVer IS NULL OR @RowVer <> @OldVer
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Someone else changed the seller details meanwhile. Open them again.' AS Message; RETURN; END

    UPDATE dbo.PlatformBillingProfile
    SET SellerName = LTRIM(RTRIM(@SellerName)), SellerGstin = UPPER(LTRIM(RTRIM(@SellerGstin))), SellerStateCode = @SellerStateCode,
        SellerAddress = LTRIM(RTRIM(@SellerAddress)), SellerEmail = NULLIF(LTRIM(RTRIM(ISNULL(@SellerEmail, N''))), N''),
        SellerPhone = NULLIF(LTRIM(RTRIM(ISNULL(@SellerPhone, N''))), N''), SacCode = @SacCode, InvoicePrefix = UPPER(@InvoicePrefix),
        UpdatedBy = @SavedBy, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE ProfileId = 1;

    DECLARE @After NVARCHAR(MAX) = (SELECT SellerName, SellerGstin, SellerStateCode, SellerAddress, SacCode, InvoicePrefix
                                    FROM dbo.PlatformBillingProfile WHERE ProfileId = 1 FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'billing.profile', @EntityType = N'BillingProfile',
         @EntityId = N'1', @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Seller details saved.' AS Message;
END
GO

/* -----------------------------------------------------------------------------
   10. Record a payment: its lines extend the plans and users, and its GST invoice is made,
       all in one transaction. The same RequestKey twice records one payment.
       @LinesJson: [{ "kind": "Plan"|"Users", "moduleId", "planId", "users", "billingCycle",
                      "periods", "fromDate", "toDate", "description", "taxable", "gstPercent" }]
   ----------------------------------------------------------------------------- */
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
            DECLARE @OldUsers INT = NULL, @OldUntil DATE = NULL;
            SELECT @OldUsers = PurchasedUsers, @OldUntil = ValidUntil FROM dbo.CompanyLicenses WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId;
            IF @@ROWCOUNT = 0
                INSERT INTO dbo.CompanyLicenses (CompanyId, PurchasedUsers, ValidUntil, UpdatedBy) VALUES (@CompanyId, @Users, @To, @SavedBy);
            ELSE
                UPDATE dbo.CompanyLicenses SET PurchasedUsers = @Users, ValidUntil = @To, UpdatedBy = @SavedBy, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
                WHERE CompanyId = @CompanyId;
            INSERT INTO dbo.LicenseEvents (CompanyId, OldUsers, NewUsers, OldValidUntil, NewValidUntil, Reason, PlatformUserId)
            VALUES (@CompanyId, @OldUsers, @Users, @OldUntil, @To, @Reason, @SavedBy);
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
   11. Invoices: one (for the console, or a tenant's own), and the list
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformInvoice_Get
    @InvoiceId INT,
    @CompanyId INT = NULL      -- the tenant side passes its company: another company's invoice is not found
AS
BEGIN
    SET NOCOUNT ON;
    SELECT i.InvoiceId, i.InvoiceNo, i.InvoiceDate, i.CompanyId, c.CompanyCode, i.SellerName, i.SellerGstin, i.SellerStateCode, i.SellerAddress,
           i.SellerEmail, i.SellerPhone, i.BuyerName, i.BuyerGstin, i.BuyerStateCode, i.BuyerAddress, i.IsInterState,
           i.Taxable, i.Cgst, i.Sgst, i.Igst, i.Total, p.Mode, p.Reference, p.PaidOn
    FROM dbo.PlatformInvoices i
    JOIN dbo.PlatformPayments p ON p.PaymentId = i.PaymentId
    JOIN dbo.Companies c        ON c.CompanyId = i.CompanyId
    WHERE i.InvoiceId = @InvoiceId AND (@CompanyId IS NULL OR i.CompanyId = @CompanyId);

    SELECT l.LineNum, l.Description, l.SacCode, l.Quantity, l.Taxable, l.GstPercent, l.Cgst, l.Sgst, l.Igst, l.Total
    FROM dbo.PlatformInvoiceLines l
    JOIN dbo.PlatformInvoices i ON i.InvoiceId = l.InvoiceId
    WHERE l.InvoiceId = @InvoiceId AND (@CompanyId IS NULL OR i.CompanyId = @CompanyId)
    ORDER BY l.LineNum;
END
GO

/* Payments with their invoices, newest first (keyset by InvoiceId). */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformInvoices_List
    @CompanyId INT  = NULL,
    @PartnerId INT  = NULL,
    @From      DATE = NULL,
    @To        DATE = NULL,
    @Search    NVARCHAR(100) = NULL,
    @AfterId   INT  = NULL,
    @Take      INT  = 50
AS
BEGIN
    SET NOCOUNT ON;
    SET @Take = CASE WHEN ISNULL(@Take, 0) < 1 THEN 50 WHEN @Take > 200 THEN 200 ELSE @Take END;
    SET @Search = NULLIF(LTRIM(RTRIM(ISNULL(@Search, N''))), N'');
    DECLARE @Like NVARCHAR(210) = CASE WHEN @Search IS NULL THEN NULL
        ELSE N'%' + REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[') + N'%' END;

    SELECT TOP (@Take) i.InvoiceId, i.InvoiceNo, i.InvoiceDate, i.CompanyId, c.CompanyName, c.CompanyCode, sp.PartnerName,
           i.BuyerName, i.Taxable, i.Cgst + i.Sgst + i.Igst AS Gst, i.Total, p.PaymentId, p.Mode, p.Reference, p.PaidOn,
           pu.FullName AS RecordedByName
    FROM dbo.PlatformInvoices i
    JOIN dbo.PlatformPayments p    ON p.PaymentId = i.PaymentId
    JOIN dbo.Companies c           ON c.CompanyId = i.CompanyId
    JOIN dbo.SalesPartners sp      ON sp.PartnerId = p.PartnerId
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = p.RecordedBy
    WHERE (@AfterId IS NULL OR i.InvoiceId < @AfterId)
      AND (@CompanyId IS NULL OR i.CompanyId = @CompanyId)
      AND (@PartnerId IS NULL OR p.PartnerId = @PartnerId)
      AND (@From IS NULL OR i.InvoiceDate >= @From)
      AND (@To IS NULL OR i.InvoiceDate <= @To)
      AND (@Like IS NULL OR i.InvoiceNo LIKE @Like ESCAPE N'\' OR c.CompanyName LIKE @Like ESCAPE N'\'
                         OR c.CompanyCode LIKE @Like ESCAPE N'\' OR p.Reference LIKE @Like ESCAPE N'\')
    ORDER BY i.InvoiceId DESC;
END
GO

/* -----------------------------------------------------------------------------
   12. A tenant's operations for the console: status history, buyer details, upgrade requests
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformTenant_Operations
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.CompanyId, c.Status, c.IsActive, c.SuspendReason, c.SuspendedAt,
           ISNULL(c.BillingName, c.CompanyName) AS BillingName, c.BillingGstin, c.BillingStateCode,
           ISNULL(c.BillingAddress, CONCAT_WS(N', ', NULLIF(c.Address, N''), NULLIF(c.City, N''))) AS BillingAddress
    FROM dbo.Companies c WHERE c.CompanyId = @CompanyId;

    SELECT TOP (50) e.CreatedAt, e.OldStatus, e.NewStatus, e.Reason, pu.FullName AS ByName
    FROM dbo.CompanyStatusEvents e
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = e.PlatformUserId
    WHERE e.CompanyId = @CompanyId
    ORDER BY e.CompanyStatusEventId DESC;

    SELECT TOP (50) u.UpgradeRequestId, u.Kind, u.ModuleId, m.ModuleName, u.WantedPlanId, p.PlanName AS WantedPlanName, u.WantedUsers,
           u.Note, u.RequestedAt, us.FullName AS RequestedByName, u.Status, u.ClosedAt, u.CloseNote
    FROM dbo.UpgradeRequests u
    LEFT JOIN dbo.Modules m ON m.ModuleId = u.ModuleId
    LEFT JOIN dbo.Plans p   ON p.PlanId = u.WantedPlanId
    LEFT JOIN dbo.Users us  ON us.UserId = u.RequestedBy
    WHERE u.CompanyId = @CompanyId
    ORDER BY CASE WHEN u.Status = N'Open' THEN 0 ELSE 1 END, u.UpgradeRequestId DESC;
END
GO

/* -----------------------------------------------------------------------------
   13. Upgrade requests: asked by a tenant administrator, closed on the platform
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_UpgradeRequest_Create
    @CompanyId    INT,
    @UserId       INT,
    @Kind         NVARCHAR(10),
    @ModuleKey    NVARCHAR(50)  = NULL,
    @WantedPlanId INT           = NULL,
    @WantedUsers  INT           = NULL,
    @Note         NVARCHAR(400) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Note = NULLIF(LTRIM(RTRIM(ISNULL(@Note, N''))), N'');
    DECLARE @ModuleId INT = CASE WHEN @Kind = N'Plan' THEN (SELECT ModuleId FROM dbo.Modules WHERE ModuleKey = @ModuleKey) END;
    DECLARE @Fail NVARCHAR(400) = NULL;

    IF NOT EXISTS (SELECT 1 FROM dbo.CompanyUsers WHERE CompanyId = @CompanyId AND UserId = @UserId AND IsActive = 1
                     AND LTRIM(RTRIM(RoleInCompany)) IN (N'Admin', N'CompanyAdmin'))
        SET @Fail = N'Only the company''s administrators can ask for this.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND BillingState = N'Managed')
        SET @Fail = N'Your company is not on a plan yet.';
    ELSE IF @Kind NOT IN (N'Plan', N'Users') OR @Kind IS NULL
        SET @Fail = N'Choose what you want.';
    ELSE IF @Kind = N'Plan' AND @ModuleId IS NULL
        SET @Fail = N'Choose the application.';
    ELSE IF @Kind = N'Plan' AND @WantedPlanId IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM dbo.Plans WHERE PlanId = @WantedPlanId AND ModuleId = @ModuleId AND IsActive = 1 AND IsPublic = 1 AND IsFree = 0)
        SET @Fail = N'Choose a plan of this application.';
    ELSE IF @Kind = N'Users' AND (@WantedUsers IS NULL OR @WantedUsers NOT BETWEEN 1 AND 10000)
        SET @Fail = N'Give the number of users you need (1 or more).';
    ELSE IF EXISTS (SELECT 1 FROM dbo.UpgradeRequests WHERE CompanyId = @CompanyId AND Status = N'Open' AND Kind = @Kind
                     AND (@Kind = N'Users' OR ModuleId = @ModuleId))
        SET @Fail = N'You have already asked for this. Encryptz or your partner will contact you.';

    IF @Fail IS NOT NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, @Fail AS Message, 0 AS UpgradeRequestId; RETURN; END

    INSERT INTO dbo.UpgradeRequests (CompanyId, Kind, ModuleId, WantedPlanId, WantedUsers, Note, RequestedBy)
    VALUES (@CompanyId, @Kind, @ModuleId, CASE WHEN @Kind = N'Plan' THEN @WantedPlanId END, CASE WHEN @Kind = N'Users' THEN @WantedUsers END, @Note, @UserId);
    SELECT CAST(1 AS INT) AS Success, N'Sent. Encryptz or your partner will contact you.' AS Message, CAST(SCOPE_IDENTITY() AS INT) AS UpgradeRequestId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_UpgradeRequest_Close
    @UpgradeRequestId INT,
    @Status           NVARCHAR(10),      -- Done or Declined
    @Note             NVARCHAR(400),
    @SavedBy          INT,
    @Ip               NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Note = NULLIF(LTRIM(RTRIM(ISNULL(@Note, N''))), N'');
    IF @Status NOT IN (N'Done', N'Declined')
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Choose done or declined.' AS Message; RETURN; END
    IF @Note IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give a note (the tenant sees it).' AS Message; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @CompanyId INT;
    UPDATE dbo.UpgradeRequests SET @CompanyId = CompanyId, Status = @Status, ClosedBy = @SavedBy,
           ClosedAt = DATEADD(MINUTE, 330, GETUTCDATE()), CloseNote = @Note
    WHERE UpgradeRequestId = @UpgradeRequestId AND Status = N'Open';
    IF @CompanyId IS NULL
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'This request is already closed.' AS Message; RETURN; END

    DECLARE @EntityId NVARCHAR(60) = CAST(@UpgradeRequestId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @Status AS Status, @Note AS Note FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'upgrade.close', @EntityType = N'UpgradeRequest',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Request closed.' AS Message;
END
GO

/* Open (or all) upgrade requests for the console, oldest open first. */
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
           us.Email AS RequestedByEmail, u.Status, u.ClosedAt, u.CloseNote
    FROM dbo.UpgradeRequests u
    JOIN dbo.Companies c      ON c.CompanyId = u.CompanyId
    JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    LEFT JOIN dbo.Modules m   ON m.ModuleId = u.ModuleId
    LEFT JOIN dbo.Plans p     ON p.PlanId = u.WantedPlanId
    LEFT JOIN dbo.Users us    ON us.UserId = u.RequestedBy
    WHERE (NULLIF(@Status, N'') IS NULL OR u.Status = @Status)
      AND (@AfterId IS NULL OR u.UpgradeRequestId < @AfterId)
    ORDER BY u.UpgradeRequestId DESC;
END
GO

/* -----------------------------------------------------------------------------
   14. The tenant's own billing page: payments with invoices, upgrade requests, plans to ask for
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Company_Billing
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT TOP (50) i.InvoiceId, i.InvoiceNo, i.InvoiceDate, i.Total, p.PaidOn, p.Mode, p.Reference
    FROM dbo.PlatformInvoices i
    JOIN dbo.PlatformPayments p ON p.PaymentId = i.PaymentId
    WHERE i.CompanyId = @CompanyId
    ORDER BY i.InvoiceId DESC;

    SELECT TOP (20) u.UpgradeRequestId, u.Kind, m.ModuleName, p.PlanName AS WantedPlanName, u.WantedUsers, u.Note, u.RequestedAt,
           u.Status, u.ClosedAt, u.CloseNote
    FROM dbo.UpgradeRequests u
    LEFT JOIN dbo.Modules m ON m.ModuleId = u.ModuleId
    LEFT JOIN dbo.Plans p   ON p.PlanId = u.WantedPlanId
    WHERE u.CompanyId = @CompanyId
    ORDER BY u.UpgradeRequestId DESC;

    /* the paid plans offered for the company's applications */
    SELECT m.ModuleKey, m.ModuleName, p.PlanId, p.PlanName, p.IncludedUsers
    FROM dbo.CompanySubscriptions s
    JOIN dbo.Modules m ON m.ModuleId = s.ModuleId
    JOIN dbo.Plans p   ON p.ModuleId = s.ModuleId AND p.IsActive = 1 AND p.IsPublic = 1 AND p.IsFree = 0
    WHERE s.CompanyId = @CompanyId AND s.State <> N'Cancelled'
    ORDER BY m.SortOrder, p.SortOrder, p.PlanName;
END
GO

PRINT 'MainDB 48 done: platform operations, payments, GST invoices and upgrade requests.';
GO
