/* =============================================================================
   85. ONLINE PAYMENTS (RAZORPAY) AND PAYMENT LINKS
   -----------------------------------------------------------------------------
   Run in the SaaS main database AFTER 84_Signup_Choose_Plans.sql. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   Adds tables, settings and procedures; no existing tenant, payment or invoice is changed.
   Off until Platform console > Settings > Online payments is Test or Live. While it is Off nothing
   of this shows to a customer.
     PaymentLinks        a link a platform user sent to a tenant: what is to be paid, until when
     PaymentOrders       one attempt to pay: lines, buyer and amount worked out by the server, with the
                         order of the gateway
     GatewayPayments     each payment the gateway took, once, and what became of it here
     GatewayEvents       the notices (webhooks) of the gateway already handled
     sp_Pay_Facts        what the price of a payment is worked out from
     sp_PaymentOrder_*, sp_GatewayPayment_*, sp_GatewayEvent_*, sp_PaymentLink_*   the steps of a payment
     sp_OnlinePayments_List           the Online payments page of the console
     sp_UpgradeRequest_FromPlatform   the follow-up of a tenant made in the console
     sp_UpgradeRequests_List          also the owner of a tenant made in the console, and its payment link
   ============================================================================= */
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR COL_LENGTH('dbo.UpgradeRequests', 'Source') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 84_Signup_Choose_Plans.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Settings (off) and columns
   ----------------------------------------------------------------------------- */
INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
SELECT v.SettingKey, v.SettingValue
FROM (VALUES ('RazorpayMode', 'Off'), ('RazorpayKeyId', ''), ('RazorpayKeySecret', ''), ('RazorpayWebhookSecret', '')) v (SettingKey, SettingValue)
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = v.SettingKey);
GO

/* a payment taken by the gateway has no platform user; a tenant made in the console may not have its owner yet */
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.PlatformPayments') AND name = 'RecordedBy' AND is_nullable = 0)
    ALTER TABLE dbo.PlatformPayments ALTER COLUMN RecordedBy INT NULL;
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.PlatformInvoices') AND name = 'CreatedBy' AND is_nullable = 0)
    ALTER TABLE dbo.PlatformInvoices ALTER COLUMN CreatedBy INT NULL;
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.UpgradeRequests') AND name = 'RequestedBy' AND is_nullable = 0)
    ALTER TABLE dbo.UpgradeRequests ALTER COLUMN RequestedBy INT NULL;
GO
/* Source also Platform: chosen by a platform user in Create tenant */
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_UpgradeRequests_Source' AND definition NOT LIKE '%Platform%')
BEGIN
    ALTER TABLE dbo.UpgradeRequests DROP CONSTRAINT CK_UpgradeRequests_Source;
    ALTER TABLE dbo.UpgradeRequests ADD CONSTRAINT CK_UpgradeRequests_Source CHECK (Source IN (N'Tenant', N'SignUp', N'Platform'));
END
GO

/* -----------------------------------------------------------------------------
   2. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.PaymentLinks') IS NULL
CREATE TABLE dbo.PaymentLinks
(
    LinkId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PaymentLinks PRIMARY KEY,
    CompanyId   INT            NOT NULL CONSTRAINT FK_PaymentLinks_Company REFERENCES dbo.Companies(CompanyId),
    ItemsJson   NVARCHAR(MAX)  NOT NULL,
    SentTo      NVARCHAR(256)  NOT NULL,
    TokenHash   CHAR(64)       NOT NULL,
    TokenEnc    NVARCHAR(600)  NOT NULL,
    CreatedAt   DATETIME2(0)   NOT NULL CONSTRAINT DF_PaymentLinks_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CreatedBy   INT            NULL,
    ExpiresAt   DATETIME2(0)   NOT NULL,
    OpenedAt    DATETIME2(0)   NULL,
    CancelledAt DATETIME2(0)   NULL,
    CancelledBy INT            NULL,
    PaidAt      DATETIME2(0)   NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_PaymentLinks_Token' AND object_id = OBJECT_ID('dbo.PaymentLinks'))
    CREATE UNIQUE INDEX UX_PaymentLinks_Token ON dbo.PaymentLinks(TokenHash);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PaymentLinks_Company' AND object_id = OBJECT_ID('dbo.PaymentLinks'))
    CREATE INDEX IX_PaymentLinks_Company ON dbo.PaymentLinks(CompanyId, LinkId DESC);
GO

IF OBJECT_ID('dbo.PaymentOrders') IS NULL
CREATE TABLE dbo.PaymentOrders
(
    OrderId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PaymentOrders PRIMARY KEY,
    OrderKey       UNIQUEIDENTIFIER NOT NULL,
    CompanyId      INT            NOT NULL CONSTRAINT FK_PaymentOrders_Company REFERENCES dbo.Companies(CompanyId),
    LinkId         INT            NULL CONSTRAINT FK_PaymentOrders_Link REFERENCES dbo.PaymentLinks(LinkId),
    Source         NVARCHAR(12)   NOT NULL,
    ItemsJson      NVARCHAR(MAX)  NOT NULL,
    Amount         DECIMAL(12,2)  NOT NULL,
    BuyerName      NVARCHAR(200)  NOT NULL,
    BuyerGstin     VARCHAR(15)    NULL,
    BuyerStateCode CHAR(2)        NOT NULL,
    BuyerAddress   NVARCHAR(400)  NULL,
    PayerEmail     NVARCHAR(256)  NULL,
    IsTest         BIT            NOT NULL,
    GatewayOrderId VARCHAR(40)    NOT NULL,
    Status         NVARCHAR(10)   NOT NULL CONSTRAINT DF_PaymentOrders_Status DEFAULT (N'Open'),
    UserId         INT            NULL,
    CreatedAt      DATETIME2(0)   NOT NULL CONSTRAINT DF_PaymentOrders_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CheckedAt      DATETIME2(0)   NULL,
    CONSTRAINT CK_PaymentOrders_Source CHECK (Source IN (N'SignUp', N'Tenant', N'Link')),
    CONSTRAINT CK_PaymentOrders_Status CHECK (Status IN (N'Open', N'Paid')),
    CONSTRAINT CK_PaymentOrders_Amount CHECK (Amount > 0)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_PaymentOrders_Key' AND object_id = OBJECT_ID('dbo.PaymentOrders'))
    CREATE UNIQUE INDEX UX_PaymentOrders_Key ON dbo.PaymentOrders(OrderKey);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_PaymentOrders_Gateway' AND object_id = OBJECT_ID('dbo.PaymentOrders'))
    CREATE UNIQUE INDEX UX_PaymentOrders_Gateway ON dbo.PaymentOrders(GatewayOrderId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PaymentOrders_Company' AND object_id = OBJECT_ID('dbo.PaymentOrders'))
    CREATE INDEX IX_PaymentOrders_Company ON dbo.PaymentOrders(CompanyId, OrderId DESC);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PaymentOrders_Open' AND object_id = OBJECT_ID('dbo.PaymentOrders'))
    CREATE INDEX IX_PaymentOrders_Open ON dbo.PaymentOrders(Status, CreatedAt) INCLUDE (CheckedAt, IsTest, GatewayOrderId);
GO

IF OBJECT_ID('dbo.GatewayPayments') IS NULL
CREATE TABLE dbo.GatewayPayments
(
    GatewayPaymentRowId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_GatewayPayments PRIMARY KEY,
    GatewayPaymentId    VARCHAR(40)    NOT NULL,
    OrderId             INT            NOT NULL CONSTRAINT FK_GatewayPayments_Order REFERENCES dbo.PaymentOrders(OrderId),
    Amount              DECIMAL(12,2)  NOT NULL,
    Method              NVARCHAR(20)   NOT NULL,
    State               NVARCHAR(10)   NOT NULL,
    PaymentId           INT            NULL CONSTRAINT FK_GatewayPayments_Payment REFERENCES dbo.PlatformPayments(PaymentId),
    Problem             NVARCHAR(400)  NULL,
    ReceivedAt          DATETIME2(0)   NOT NULL CONSTRAINT DF_GatewayPayments_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CheckedAt           DATETIME2(0)   NULL,
    RefundedAt          DATETIME2(0)   NULL,
    CONSTRAINT CK_GatewayPayments_State CHECK (State IN (N'Received', N'Paid', N'Twice', N'Refunded', N'Test'))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_GatewayPayments_Id' AND object_id = OBJECT_ID('dbo.GatewayPayments'))
    CREATE UNIQUE INDEX UX_GatewayPayments_Id ON dbo.GatewayPayments(GatewayPaymentId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_GatewayPayments_Order' AND object_id = OBJECT_ID('dbo.GatewayPayments'))
    CREATE INDEX IX_GatewayPayments_Order ON dbo.GatewayPayments(OrderId) INCLUDE (State, PaymentId);
GO

IF OBJECT_ID('dbo.GatewayEvents') IS NULL
CREATE TABLE dbo.GatewayEvents
(
    EventId          VARCHAR(60)   NOT NULL CONSTRAINT PK_GatewayEvents PRIMARY KEY,
    EventType        NVARCHAR(60)  NOT NULL,
    GatewayOrderId   VARCHAR(40)   NULL,
    GatewayPaymentId VARCHAR(40)   NULL,
    HandledAt        DATETIME2(0)  NOT NULL CONSTRAINT DF_GatewayEvents_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE()))
);
GO

/* -----------------------------------------------------------------------------
   3. What a payment is worked out from
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Pay_Facts
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT c.CompanyId, c.CompanyName, c.CompanyCode, ISNULL(c.Status, N'Active') AS Status, c.IsActive, c.BillingState,
           c.BillingName, c.BillingGstin, c.BillingStateCode, c.BillingAddress, c.Address, c.City,
           o.Email AS OwnerEmail, o.FullName AS OwnerName, dbo.fn_Subscriptions_Enforced() AS Enforced,
           b.SellerName, b.SellerGstin, b.SellerStateCode, b.SellerAddress
    FROM dbo.Companies c
    LEFT JOIN dbo.PlatformBillingProfile b ON b.ProfileId = 1
    OUTER APPLY (SELECT TOP (1) x.Email, x.FullName
                 FROM (SELECT u.Email, u.FullName, 1 AS Ord, u.UserId AS Id
                       FROM dbo.CompanyUsers cu JOIN dbo.Users u ON u.UserId = cu.UserId AND u.IsActive = 1
                       WHERE cu.CompanyId = c.CompanyId AND cu.IsActive = 1 AND cu.RoleInCompany = 'Admin'
                       UNION ALL
                       SELECT i.Email, i.FullName, 2, -i.InviteId FROM dbo.TenantOwnerInvites i WHERE i.CompanyId = c.CompanyId AND i.RevokedAt IS NULL) x
                 ORDER BY x.Ord, CASE WHEN x.Id = c.CreatedBy THEN 0 ELSE 1 END, x.Id) o
    WHERE c.CompanyId = @CompanyId;

    /* the Head Office plans */
    SELECT s.ModuleId, m.ModuleKey, m.ModuleName, s.PlanId, p.PlanName, p.IsFree, s.State, s.BillingCycle, s.TrialEndsOn, s.PeriodEndsOn, s.GraceEndsOn, p.GraceDays
    FROM dbo.CompanySubscriptions s
    JOIN dbo.Modules m ON m.ModuleId = s.ModuleId
    JOIN dbo.Plans p ON p.PlanId = s.PlanId
    WHERE s.CompanyId = @CompanyId AND s.LocationId IS NULL AND s.State <> N'Cancelled'
    ORDER BY m.SortOrder, m.ModuleName;

    /* the paid plans of its applications, with every price */
    SELECT p.PlanId, p.ModuleId, m.ModuleName, p.PlanName, p.IsPublic, p.IncludedUsers
    FROM dbo.Plans p
    JOIN dbo.Modules m ON m.ModuleId = p.ModuleId AND m.IsActive = 1
    WHERE p.IsActive = 1 AND p.IsFree = 0
      AND EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s WHERE s.CompanyId = @CompanyId AND s.ModuleId = p.ModuleId AND s.LocationId IS NULL AND s.State <> N'Cancelled')
    ORDER BY p.ModuleId, p.SortOrder, p.PlanId;

    SELECT pr.PlanPriceId, pr.PlanId, pr.BillingCycle, pr.Price, pr.GstPercent, pr.EffectiveFrom, pr.EffectiveTo
    FROM dbo.PlanPrices pr
    JOIN dbo.Plans p ON p.PlanId = pr.PlanId AND p.IsActive = 1 AND p.IsFree = 0
    WHERE EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s WHERE s.CompanyId = @CompanyId AND s.ModuleId = p.ModuleId AND s.LocationId IS NULL AND s.State <> N'Cancelled');

    /* the price shown when the plan was chosen is kept until the request is closed */
    SELECT u.UpgradeRequestId, u.ModuleId, u.WantedPlanId, u.BillingCycle, u.Price, u.GstPercent, u.Source
    FROM dbo.UpgradeRequests u
    WHERE u.CompanyId = @CompanyId AND u.Status = N'Open' AND u.Kind = N'Plan'
    ORDER BY u.UpgradeRequestId DESC;
END
GO

/* Is this person an administrator of the tenant, read now (a new tenant is not in the token yet)? */
CREATE OR ALTER PROCEDURE dbo.sp_Pay_IsAdmin
    @CompanyId INT,
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.CompanyUsers cu JOIN dbo.Users u ON u.UserId = cu.UserId AND u.IsActive = 1
                                  WHERE cu.CompanyId = @CompanyId AND cu.UserId = @UserId AND cu.IsActive = 1 AND cu.RoleInCompany = 'Admin')
                     THEN 1 ELSE 0 END AS BIT) AS IsAdmin;
END
GO

/* -----------------------------------------------------------------------------
   4. One attempt to pay
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_PaymentOrder_Create
    @OrderKey       UNIQUEIDENTIFIER,
    @CompanyId      INT,
    @LinkId         INT           = NULL,
    @Source         NVARCHAR(12),
    @ItemsJson      NVARCHAR(MAX),
    @Amount         DECIMAL(12,2),
    @BuyerName      NVARCHAR(200),
    @BuyerGstin     VARCHAR(15)   = NULL,
    @BuyerStateCode CHAR(2),
    @BuyerAddress   NVARCHAR(400) = NULL,
    @PayerEmail     NVARCHAR(256) = NULL,
    @IsTest         BIT,
    @GatewayOrderId VARCHAR(40),
    @UserId         INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    INSERT INTO dbo.PaymentOrders (OrderKey, CompanyId, LinkId, Source, ItemsJson, Amount, BuyerName, BuyerGstin, BuyerStateCode, BuyerAddress,
                                   PayerEmail, IsTest, GatewayOrderId, UserId)
    VALUES (@OrderKey, @CompanyId, @LinkId, @Source, @ItemsJson, @Amount, @BuyerName, NULLIF(@BuyerGstin, ''), @BuyerStateCode, NULLIF(@BuyerAddress, N''),
            NULLIF(@PayerEmail, N''), @IsTest, @GatewayOrderId, @UserId);
    SELECT CAST(SCOPE_IDENTITY() AS INT) AS OrderId;
END
GO

/* One order by its own key or the gateway's id, with the payment that settled it. */
CREATE OR ALTER PROCEDURE dbo.sp_PaymentOrder_Get
    @OrderKey       UNIQUEIDENTIFIER = NULL,
    @GatewayOrderId VARCHAR(40)      = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT o.OrderId, o.OrderKey, o.CompanyId, c.CompanyName, o.LinkId, o.Source, o.ItemsJson, o.Amount, o.BuyerName, o.BuyerGstin, o.BuyerStateCode,
           o.BuyerAddress, o.PayerEmail, o.IsTest, o.GatewayOrderId, o.Status, o.UserId, o.CreatedAt,
           g.State AS PaymentState, g.PaymentId, i.InvoiceId, i.InvoiceNo
    FROM dbo.PaymentOrders o
    JOIN dbo.Companies c ON c.CompanyId = o.CompanyId
    OUTER APPLY (SELECT TOP (1) x.State, x.PaymentId FROM dbo.GatewayPayments x WHERE x.OrderId = o.OrderId
                 ORDER BY CASE x.State WHEN N'Paid' THEN 0 WHEN N'Test' THEN 1 WHEN N'Received' THEN 2 ELSE 3 END, x.GatewayPaymentRowId) g
    LEFT JOIN dbo.PlatformInvoices i ON i.PaymentId = g.PaymentId
    WHERE (@OrderKey IS NOT NULL AND o.OrderKey = @OrderKey) OR (@OrderKey IS NULL AND o.GatewayOrderId = @GatewayOrderId);
END
GO

/* A payment the gateway has taken, kept once. It is "Twice" when this order is already paid, or when something
   of it was paid another way after the order was made (two open windows, a link and a bank transfer). */
CREATE OR ALTER PROCEDURE dbo.sp_GatewayPayment_Save
    @GatewayPaymentId VARCHAR(40),
    @GatewayOrderId   VARCHAR(40),
    @Amount           DECIMAL(12,2),
    @Method           NVARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Alert TABLE (AlertId INT, IsNew BIT);
    BEGIN TRANSACTION;
    DECLARE @OrderId INT, @CompanyId INT, @OrderKey UNIQUEIDENTIFIER, @Items NVARCHAR(MAX), @CreatedAt DATETIME2(0), @CompanyName NVARCHAR(200);
    SELECT @OrderId = o.OrderId, @CompanyId = o.CompanyId, @OrderKey = o.OrderKey, @Items = o.ItemsJson, @CreatedAt = o.CreatedAt, @CompanyName = c.CompanyName
    FROM dbo.PaymentOrders o JOIN dbo.Companies c ON c.CompanyId = o.CompanyId WHERE o.GatewayOrderId = @GatewayOrderId;
    IF @OrderId IS NULL BEGIN COMMIT TRANSACTION; RETURN; END

    /* the payments of one tenant are looked at one after the other */
    DECLARE @Lock NVARCHAR(60) = CONCAT(N'GatewayPayment:', @CompanyId), @LockResult INT;
    EXEC @LockResult = sp_getapplock @Resource = @Lock, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 15000;
    IF @LockResult < 0 BEGIN ROLLBACK TRANSACTION; THROW 51085, 'The payment is being recorded by another request.', 1; END

    DECLARE @Row INT = (SELECT GatewayPaymentRowId FROM dbo.GatewayPayments WHERE GatewayPaymentId = @GatewayPaymentId), @New BIT = 0;
    IF @Row IS NULL
    BEGIN
        DECLARE @State NVARCHAR(10) = N'Received';
        IF EXISTS (SELECT 1 FROM dbo.GatewayPayments g WHERE g.OrderId = @OrderId AND g.State <> N'Refunded')
           OR EXISTS (SELECT 1 FROM dbo.PlatformPayments p JOIN dbo.PlatformPaymentLines l ON l.PaymentId = p.PaymentId AND l.Kind = N'Plan'
                      JOIN OPENJSON(@Items) WITH (moduleId INT '$.moduleId') j ON j.moduleId = l.ModuleId
                      WHERE p.CompanyId = @CompanyId AND p.RequestKey <> @OrderKey AND p.RecordedAt >= @CreatedAt)
           OR EXISTS (SELECT 1 FROM dbo.GatewayPayments g JOIN dbo.PaymentOrders o2 ON o2.OrderId = g.OrderId AND o2.CompanyId = @CompanyId AND o2.OrderId <> @OrderId
                      CROSS APPLY OPENJSON(o2.ItemsJson) WITH (moduleId INT '$.moduleId') a
                      JOIN OPENJSON(@Items) WITH (moduleId INT '$.moduleId') b ON b.moduleId = a.moduleId
                      WHERE g.State = N'Received' AND g.ReceivedAt >= @CreatedAt)
            SET @State = N'Twice';

        INSERT INTO dbo.GatewayPayments (GatewayPaymentId, OrderId, Amount, Method, State)
        VALUES (@GatewayPaymentId, @OrderId, @Amount, @Method, @State);
        SET @Row = SCOPE_IDENTITY();
        SET @New = 1;
        UPDATE dbo.PaymentOrders SET Status = N'Paid' WHERE OrderId = @OrderId;
        UPDATE l SET PaidAt = DATEADD(MINUTE, 330, GETUTCDATE()) FROM dbo.PaymentLinks l JOIN dbo.PaymentOrders o ON o.LinkId = l.LinkId
        WHERE o.OrderId = @OrderId AND l.PaidAt IS NULL;

        IF @State = N'Twice'
        BEGIN
            DECLARE @Key NVARCHAR(120) = CONCAT(N'payment:', @GatewayPaymentId), @Title NVARCHAR(200) = LEFT(CONCAT(N'Paid twice: ', @CompanyName), 200);
            INSERT INTO @Alert EXEC dbo.sp_PlatformAlert_Raise @AlertKey = @Key, @Kind = N'PaymentTwice', @Severity = N'Critical', @Title = @Title,
                 @Body = N'This was already paid. Refund the second payment in the Razorpay dashboard; it then shows as Refunded.',
                 @Link = N'/platform/online-payments', @CompanyId = @CompanyId;
        END
    END
    COMMIT TRANSACTION;

    SELECT g.GatewayPaymentRowId, g.State, g.OrderId, @New AS IsNew FROM dbo.GatewayPayments g WHERE g.GatewayPaymentRowId = @Row;
END
GO

/* What became of a payment: recorded with its invoice (Paid), a test payment (Test), or why it could not be recorded yet. */
CREATE OR ALTER PROCEDURE dbo.sp_GatewayPayment_Result
    @GatewayPaymentRowId INT,
    @State               NVARCHAR(10),
    @PaymentId           INT           = NULL,
    @Problem             NVARCHAR(400) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Alert TABLE (AlertId INT, IsNew BIT);
    DECLARE @Cleared TABLE (Cleared INT);
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @CompanyId INT, @Items NVARCHAR(MAX), @GatewayId VARCHAR(40), @CompanyName NVARCHAR(200);
    SELECT @CompanyId = o.CompanyId, @Items = o.ItemsJson, @GatewayId = g.GatewayPaymentId, @CompanyName = c.CompanyName
    FROM dbo.GatewayPayments g JOIN dbo.PaymentOrders o ON o.OrderId = g.OrderId JOIN dbo.Companies c ON c.CompanyId = o.CompanyId
    WHERE g.GatewayPaymentRowId = @GatewayPaymentRowId;
    IF @CompanyId IS NULL RETURN;
    DECLARE @Key NVARCHAR(120) = CONCAT(N'payment:', @GatewayId);

    IF @State IN (N'Paid', N'Test')
    BEGIN
        BEGIN TRANSACTION;
        UPDATE dbo.GatewayPayments SET State = @State, PaymentId = @PaymentId, Problem = NULL, CheckedAt = @Now
        WHERE GatewayPaymentRowId = @GatewayPaymentRowId AND State = N'Received';
        IF @State = N'Paid'
            /* every open request for what was paid is done */
            UPDATE u SET Status = N'Done', ClosedAt = @Now, CloseNote = CONCAT(N'Paid: ', i.InvoiceNo), PaymentId = @PaymentId
            FROM dbo.UpgradeRequests u
            JOIN OPENJSON(@Items) WITH (moduleId INT '$.moduleId') j ON j.moduleId = u.ModuleId
            JOIN dbo.PlatformInvoices i ON i.PaymentId = @PaymentId
            WHERE u.CompanyId = @CompanyId AND u.Kind = N'Plan' AND u.Status = N'Open';
        COMMIT TRANSACTION;
        INSERT INTO @Cleared EXEC dbo.sp_PlatformAlert_Clear @AlertKey = @Key, @Note = N'The payment is recorded.';
    END
    ELSE
    BEGIN
        UPDATE dbo.GatewayPayments SET Problem = LEFT(@Problem, 400), CheckedAt = @Now WHERE GatewayPaymentRowId = @GatewayPaymentRowId AND State = N'Received';
        DECLARE @Title NVARCHAR(200) = LEFT(CONCAT(N'Payment received but not recorded: ', @CompanyName), 200),
                @Body NVARCHAR(1000) = CONCAT(N'The money is with Razorpay. It is tried again by itself. ', @Problem);
        INSERT INTO @Alert EXEC dbo.sp_PlatformAlert_Raise @AlertKey = @Key, @Kind = N'PaymentProblem', @Severity = N'Critical', @Title = @Title,
             @Body = @Body, @Link = N'/platform/online-payments', @CompanyId = @CompanyId;
    END
END
GO

/* Refunded in the dashboard of the gateway. The invoice and the plan stay as they are. */
CREATE OR ALTER PROCEDURE dbo.sp_GatewayPayment_Refunded
    @GatewayPaymentId VARCHAR(40)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Cleared TABLE (Cleared INT);
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @Key NVARCHAR(120) = CONCAT(N'payment:', @GatewayPaymentId);
    UPDATE dbo.GatewayPayments SET State = N'Refunded', RefundedAt = @Now, CheckedAt = @Now WHERE GatewayPaymentId = @GatewayPaymentId AND State <> N'Refunded';
    IF @@ROWCOUNT > 0
        INSERT INTO @Cleared EXEC dbo.sp_PlatformAlert_Clear @AlertKey = @Key, @Note = N'The payment was refunded.';
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_GatewayEvent_Seen
    @EventId VARCHAR(60)
AS
BEGIN
    SET NOCOUNT ON;
    SELECT CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.GatewayEvents WHERE EventId = @EventId) THEN 1 ELSE 0 END AS BIT) AS Seen;
END
GO
CREATE OR ALTER PROCEDURE dbo.sp_GatewayEvent_Save
    @EventId          VARCHAR(60),
    @EventType        NVARCHAR(60),
    @GatewayOrderId   VARCHAR(40) = NULL,
    @GatewayPaymentId VARCHAR(40) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    INSERT INTO dbo.GatewayEvents (EventId, EventType, GatewayOrderId, GatewayPaymentId)
    SELECT @EventId, @EventType, @GatewayOrderId, @GatewayPaymentId
    WHERE NOT EXISTS (SELECT 1 FROM dbo.GatewayEvents WITH (UPDLOCK, HOLDLOCK) WHERE EventId = @EventId);
END
GO

/* What to ask the gateway about now: open orders (each round in the first two hours, then every 2 hours, for
   8 days), payments not recorded yet (each round), and payments waiting for their refund (every hour, 90 days). */
CREATE OR ALTER PROCEDURE dbo.sp_PaymentOrders_Due
    @IsTest BIT,
    @Take   INT = 50
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SELECT TOP (@Take) o.GatewayOrderId
    FROM dbo.PaymentOrders o
    WHERE o.IsTest = @IsTest
      AND ((o.Status = N'Open' AND o.CreatedAt > DATEADD(DAY, -8, @Now) AND o.CreatedAt < DATEADD(MINUTE, -2, @Now)
            AND (o.CheckedAt IS NULL OR o.CreatedAt > DATEADD(HOUR, -2, @Now) OR o.CheckedAt < DATEADD(HOUR, -2, @Now)))
        OR EXISTS (SELECT 1 FROM dbo.GatewayPayments g WHERE g.OrderId = o.OrderId AND g.State = N'Received')
        OR ((o.CheckedAt IS NULL OR o.CheckedAt < DATEADD(HOUR, -1, @Now))
            AND EXISTS (SELECT 1 FROM dbo.GatewayPayments g WHERE g.OrderId = o.OrderId AND g.State = N'Twice' AND g.ReceivedAt > DATEADD(DAY, -90, @Now))))
    ORDER BY o.CheckedAt, o.OrderId;
END
GO
CREATE OR ALTER PROCEDURE dbo.sp_PaymentOrder_Checked
    @GatewayOrderId VARCHAR(40)
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.PaymentOrders SET CheckedAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE GatewayOrderId = @GatewayOrderId;
END
GO

/* -----------------------------------------------------------------------------
   5. Payment links
   ----------------------------------------------------------------------------- */
/* Waiting, Paid (also when the same application was paid another way since), Cancelled or Expired. */
CREATE OR ALTER FUNCTION dbo.fn_PaymentLink_State(@LinkId INT)
RETURNS TABLE
AS
RETURN
    SELECT CASE WHEN l.PaidAt IS NOT NULL THEN N'Paid'
                WHEN l.CancelledAt IS NOT NULL THEN N'Cancelled'
                WHEN EXISTS (SELECT 1 FROM dbo.PlatformPayments p JOIN dbo.PlatformPaymentLines pl ON pl.PaymentId = p.PaymentId AND pl.Kind = N'Plan'
                             JOIN OPENJSON(l.ItemsJson) WITH (moduleId INT '$.moduleId') j ON j.moduleId = pl.ModuleId
                             WHERE p.CompanyId = l.CompanyId AND p.RecordedAt >= l.CreatedAt) THEN N'Paid'
                WHEN l.ExpiresAt < DATEADD(MINUTE, 330, GETUTCDATE()) THEN N'Expired'
                ELSE N'Waiting' END AS LinkState
    FROM dbo.PaymentLinks l WHERE l.LinkId = @LinkId;
GO

/* A new link takes the place of the tenant's earlier ones that wait. */
CREATE OR ALTER PROCEDURE dbo.sp_PaymentLink_Create
    @CompanyId INT,
    @ItemsJson NVARCHAR(MAX),
    @SentTo    NVARCHAR(256),
    @TokenHash CHAR(64),
    @TokenEnc  NVARCHAR(600),
    @Days      INT = 7,
    @SavedBy   INT,
    @Ip        NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    BEGIN TRANSACTION;
    UPDATE dbo.PaymentLinks SET CancelledAt = @Now, CancelledBy = @SavedBy
    WHERE CompanyId = @CompanyId AND PaidAt IS NULL AND CancelledAt IS NULL;
    INSERT INTO dbo.PaymentLinks (CompanyId, ItemsJson, SentTo, TokenHash, TokenEnc, CreatedBy, ExpiresAt)
    VALUES (@CompanyId, @ItemsJson, @SentTo, @TokenHash, @TokenEnc, @SavedBy, DATEADD(DAY, @Days, @Now));
    DECLARE @LinkId INT = SCOPE_IDENTITY();
    DECLARE @EntityId NVARCHAR(60) = CAST(@LinkId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @SentTo AS SentTo, JSON_QUERY(@ItemsJson) AS Items FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'payment.link', @EntityType = N'PaymentLink',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT LinkId, ExpiresAt FROM dbo.PaymentLinks WHERE LinkId = @LinkId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_PaymentLink_Cancel
    @LinkId  INT,
    @SavedBy INT,
    @Ip      NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @CompanyId INT;
    BEGIN TRANSACTION;
    UPDATE dbo.PaymentLinks SET @CompanyId = CompanyId, CancelledAt = DATEADD(MINUTE, 330, GETUTCDATE()), CancelledBy = @SavedBy
    WHERE LinkId = @LinkId AND PaidAt IS NULL AND CancelledAt IS NULL;
    IF @CompanyId IS NULL
    BEGIN
        COMMIT TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, N'This link is already paid or cancelled.' AS Message;
        RETURN;
    END
    DECLARE @EntityId NVARCHAR(60) = CAST(@LinkId AS NVARCHAR(60));
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'payment.link.cancel', @EntityType = N'PaymentLink',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'The link no longer works.' AS Message;
END
GO

/* A link by its id (console) or by the token it was opened with (@Opened = 1: the first opening is kept). */
CREATE OR ALTER PROCEDURE dbo.sp_PaymentLink_Get
    @LinkId    INT      = NULL,
    @TokenHash CHAR(64) = NULL,
    @Opened    BIT      = 0
AS
BEGIN
    SET NOCOUNT ON;
    IF @LinkId IS NULL SET @LinkId = (SELECT LinkId FROM dbo.PaymentLinks WHERE TokenHash = @TokenHash);
    IF @Opened = 1 UPDATE dbo.PaymentLinks SET OpenedAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE LinkId = @LinkId AND OpenedAt IS NULL;
    SELECT l.LinkId, l.CompanyId, c.CompanyName, l.ItemsJson, l.SentTo, l.TokenEnc, l.CreatedAt, l.ExpiresAt, l.OpenedAt, s.LinkState
    FROM dbo.PaymentLinks l
    JOIN dbo.Companies c ON c.CompanyId = l.CompanyId
    CROSS APPLY dbo.fn_PaymentLink_State(l.LinkId) s
    WHERE l.LinkId = @LinkId;
END
GO

/* -----------------------------------------------------------------------------
   6. The console
   ----------------------------------------------------------------------------- */
/* 1: the rows of a tab (All, NeedsYou, Paid, NotFinished); 2: how many each tab has. */
CREATE OR ALTER PROCEDURE dbo.sp_OnlinePayments_List
    @Tab    NVARCHAR(12)  = N'All',
    @Search NVARCHAR(100) = NULL,
    @Skip   INT = 0,
    @Take   INT = 50
AS
BEGIN
    SET NOCOUNT ON;
    SET @Take = CASE WHEN ISNULL(@Take, 0) NOT BETWEEN 1 AND 200 THEN 50 ELSE @Take END;
    SET @Skip = CASE WHEN ISNULL(@Skip, 0) < 0 THEN 0 ELSE ISNULL(@Skip, 0) END;
    SET @Search = NULLIF(LTRIM(RTRIM(ISNULL(@Search, N''))), N'');
    DECLARE @Like NVARCHAR(220) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    SELECT x.At, x.CompanyId, x.CompanyName, x.CompanyCode, x.Source, x.GatewayPaymentId, x.Method, x.Amount, x.IsTest, x.State, x.Problem,
           x.InvoiceId, x.InvoiceNo, x.Tab
    INTO #Rows
    FROM (
        SELECT g.ReceivedAt AS At, o.CompanyId, c.CompanyName, c.CompanyCode, o.Source, g.GatewayPaymentId, g.Method, g.Amount, o.IsTest, g.State, g.Problem,
               i.InvoiceId, i.InvoiceNo,
               CASE WHEN g.State IN (N'Twice', N'Received') THEN N'NeedsYou' WHEN g.State = N'Paid' THEN N'Paid' ELSE N'' END AS Tab
        FROM dbo.GatewayPayments g
        JOIN dbo.PaymentOrders o ON o.OrderId = g.OrderId
        JOIN dbo.Companies c ON c.CompanyId = o.CompanyId
        LEFT JOIN dbo.PlatformInvoices i ON i.PaymentId = g.PaymentId
        UNION ALL
        SELECT o.CreatedAt, o.CompanyId, c.CompanyName, c.CompanyCode, o.Source, NULL, NULL, o.Amount, o.IsTest, N'Open', NULL, NULL, NULL, N'NotFinished'
        FROM dbo.PaymentOrders o JOIN dbo.Companies c ON c.CompanyId = o.CompanyId
        WHERE o.Status = N'Open'
    ) x
    WHERE @Like IS NULL OR x.CompanyName LIKE @Like OR x.CompanyCode LIKE @Like OR x.GatewayPaymentId LIKE @Like OR x.InvoiceNo LIKE @Like;

    SELECT r.At, r.CompanyId, r.CompanyName, r.CompanyCode, r.Source, r.GatewayPaymentId, r.Method, r.Amount, r.IsTest, r.State, r.Problem, r.InvoiceId, r.InvoiceNo
    FROM #Rows r
    WHERE @Tab = N'All' OR r.Tab = @Tab
    ORDER BY r.At DESC, r.GatewayPaymentId DESC
    OFFSET @Skip ROWS FETCH NEXT @Take ROWS ONLY;

    SELECT COUNT(*) AS [All], ISNULL(SUM(CASE WHEN Tab = N'NeedsYou' THEN 1 ELSE 0 END), 0) AS NeedsYou,
           ISNULL(SUM(CASE WHEN Tab = N'Paid' THEN 1 ELSE 0 END), 0) AS Paid, ISNULL(SUM(CASE WHEN Tab = N'NotFinished' THEN 1 ELSE 0 END), 0) AS NotFinished
    FROM #Rows;
END
GO

/* The paid plans of a tenant made in the console that are not paid yet: followed up like a sign-up. */
CREATE OR ALTER PROCEDURE dbo.sp_UpgradeRequest_FromPlatform
    @CompanyId INT,
    @ItemsJson NVARCHAR(MAX)
AS
BEGIN
    SET NOCOUNT ON;
    INSERT INTO dbo.UpgradeRequests (CompanyId, Kind, ModuleId, WantedPlanId, BillingCycle, Price, GstPercent, Source, RequestedBy)
    SELECT @CompanyId, N'Plan', j.moduleId, j.planId, j.billingCycle, j.price, j.gstPercent, N'Platform',
           (SELECT CreatedBy FROM dbo.Companies WHERE CompanyId = @CompanyId)
    FROM OPENJSON(@ItemsJson) WITH (moduleId INT '$.moduleId', planId INT '$.planId', billingCycle NVARCHAR(12) '$.billingCycle',
                                    price DECIMAL(12,2) '$.price', gstPercent DECIMAL(5,2) '$.gstPercent') j
    WHERE NOT EXISTS (SELECT 1 FROM dbo.UpgradeRequests u WHERE u.CompanyId = @CompanyId AND u.ModuleId = j.moduleId AND u.Status = N'Open' AND u.Kind = N'Plan');
END
GO

/* As in 84, with the invited owner of a tenant made in the console, and the payment link that covers the request. */
CREATE OR ALTER PROCEDURE dbo.sp_UpgradeRequests_List
    @Status  NVARCHAR(10) = N'Open',
    @AfterId INT = NULL,
    @Take    INT = 100
AS
BEGIN
    SET NOCOUNT ON;
    SET @Take = CASE WHEN ISNULL(@Take, 0) < 1 THEN 100 WHEN @Take > 200 THEN 200 ELSE @Take END;
    SELECT TOP (@Take) u.UpgradeRequestId, u.CompanyId, c.CompanyName, c.CompanyCode, sp.PartnerName, u.Kind, u.ModuleId, m.ModuleName,
           u.WantedPlanId, p.PlanName AS WantedPlanName, u.WantedUsers, u.Note, u.RequestedAt, COALESCE(us.FullName, o.FullName, o.Email) AS RequestedByName,
           COALESCE(us.Email, o.Email) AS RequestedByEmail, u.Status, u.ClosedAt, u.CloseNote,
           u.BillingCycle, u.Price, u.GstPercent, u.Source, COALESCE(us.MobileNumber, o.Mobile) AS RequestedByMobile, t.TrialEndsOn,
           k.LinkId, k.LinkState, k.LinkSentAt, k.LinkOpenedAt, k.LinkExpiresAt
    FROM dbo.UpgradeRequests u
    JOIN dbo.Companies c      ON c.CompanyId = u.CompanyId
    JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    LEFT JOIN dbo.Modules m   ON m.ModuleId = u.ModuleId
    LEFT JOIN dbo.Plans p     ON p.PlanId = u.WantedPlanId
    LEFT JOIN dbo.Users us    ON us.UserId = u.RequestedBy
    OUTER APPLY (SELECT MIN(s.TrialEndsOn) AS TrialEndsOn FROM dbo.CompanySubscriptions s
                 WHERE s.CompanyId = u.CompanyId AND s.ModuleId = u.ModuleId AND s.State = N'Trial' AND u.Status = N'Open') t
    OUTER APPLY (SELECT TOP (1) i.FullName, i.Email, i.Mobile FROM dbo.TenantOwnerInvites i
                 WHERE u.RequestedBy IS NULL AND i.CompanyId = u.CompanyId ORDER BY i.InviteId DESC) o
    OUTER APPLY (SELECT TOP (1) l.LinkId, s.LinkState, l.CreatedAt AS LinkSentAt, l.OpenedAt AS LinkOpenedAt, l.ExpiresAt AS LinkExpiresAt
                 FROM dbo.PaymentLinks l CROSS APPLY dbo.fn_PaymentLink_State(l.LinkId) s
                 WHERE u.Status = N'Open' AND u.Kind = N'Plan' AND l.CompanyId = u.CompanyId AND l.CancelledAt IS NULL AND l.CreatedAt >= u.RequestedAt
                   AND EXISTS (SELECT 1 FROM OPENJSON(l.ItemsJson) WITH (moduleId INT '$.moduleId') j WHERE j.moduleId = u.ModuleId)
                 ORDER BY l.LinkId DESC) k
    WHERE (NULLIF(@Status, N'') IS NULL OR u.Status = @Status)
      AND (@AfterId IS NULL OR u.UpgradeRequestId < @AfterId)
    ORDER BY u.UpgradeRequestId DESC;
END
GO

/* The tenant's own payments now say what was paid (48, with PaidFor). */
CREATE OR ALTER PROCEDURE dbo.sp_Company_Billing
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT TOP (50) i.InvoiceId, i.InvoiceNo, i.InvoiceDate, i.Total, p.PaidOn, p.Mode, p.Reference,
           (SELECT STRING_AGG(CONCAT(CASE WHEN l.Kind = N'Plan' THEN CONCAT(m.ModuleName, N' ', pl.PlanName) ELSE CONCAT(N'Extra users: ', l.Users) END,
                                     N', ', CASE l.BillingCycle WHEN N'HalfYearly' THEN N'half-yearly' ELSE LOWER(l.BillingCycle) END), N'; ') WITHIN GROUP (ORDER BY l.LineNum)
            FROM dbo.PlatformPaymentLines l LEFT JOIN dbo.Modules m ON m.ModuleId = l.ModuleId LEFT JOIN dbo.Plans pl ON pl.PlanId = l.PlanId
            WHERE l.PaymentId = p.PaymentId) AS PaidFor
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

PRINT '85_Online_Payments.sql applied: online payments (off until switched on in Settings) and payment links.';
GO
SET NOEXEC OFF;
GO
