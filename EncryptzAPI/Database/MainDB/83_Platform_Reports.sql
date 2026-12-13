/* =============================================================================
   83_Platform_Reports.sql   (SaaS main database)

   Reports page of the platform console (2026-12-13): support tickets, tenant
   onboarding and the SMS log, grouped on the page and downloaded as Excel, PDF
   or printed.

   Adds:
     - table SmsLog: one row per SMS code the platform sends (sign-up, customer
       portal, own number), with its tenant when known, the mobile with the
       middle digits hidden, and whether the provider took it. Nothing older
       than this script is recorded.
     - sp_SmsLog_Add (written by the API after each SMS)
     - sp_Report_Choices, sp_Report_Tickets, sp_Report_Onboarding, sp_Report_Sms
       (read only; they return the rows of the period, the page groups them)

   LIVE CLIENTS: one new table and new procedures; no existing table, column or
   procedure changes. Nothing is sent and no data is changed.

   Run in the SaaS main database AFTER 82_Backup_Google_Drive.sql.
   SAFE TO RE-RUN. Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.SupportTickets') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (with dbo.SupportTickets) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

IF OBJECT_ID('dbo.SmsLog') IS NULL
BEGIN
    CREATE TABLE dbo.SmsLog
    (
        SmsLogId     BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SmsLog PRIMARY KEY,
        SentAt       DATETIME2(0)  NOT NULL CONSTRAINT DF_SmsLog_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
        SmsType      NVARCHAR(20)  NOT NULL,
        CompanyId    INT           NULL,
        UserId       INT           NULL,
        MobileMasked NVARCHAR(20)  NOT NULL,
        Sent         BIT           NOT NULL,
        Error        NVARCHAR(200) NULL,
        CONSTRAINT CK_SmsLog_Type CHECK (SmsType IN (N'SignUp', N'CustomerPortal', N'OwnNumber'))
    );
    CREATE INDEX IX_SmsLog_At ON dbo.SmsLog (SentAt) INCLUDE (SmsType, CompanyId, Sent);
END
GO

/* One SMS sent (or refused by the provider). The mobile arrives already masked. */
CREATE OR ALTER PROCEDURE dbo.sp_SmsLog_Add
    @SmsType      NVARCHAR(20),
    @CompanyId    INT           = NULL,
    @UserId       INT           = NULL,
    @MobileMasked NVARCHAR(20),
    @Sent         BIT,
    @Error        NVARCHAR(200) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    -- a company the user no longer belongs to, or one that is gone, is not kept
    IF @CompanyId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId) SET @CompanyId = NULL;
    INSERT INTO dbo.SmsLog (SmsType, CompanyId, UserId, MobileMasked, Sent, Error)
    VALUES (@SmsType, @CompanyId, @UserId, LEFT(@MobileMasked, 20), @Sent, LEFT(@Error, 200));
END
GO

/* The choices of the filters (sales partners, released applications) and the seller details printed at the top of a report. */
CREATE OR ALTER PROCEDURE dbo.sp_Report_Choices
AS
BEGIN
    SET NOCOUNT ON;
    SELECT PartnerId AS Id, PartnerName AS Name FROM dbo.SalesPartners ORDER BY IsActive DESC, PartnerName;
    SELECT ModuleId AS Id, ModuleName AS Name FROM dbo.Modules WHERE IsActive = 1 AND IsReleased = 1 ORDER BY SortOrder, ModuleName;
    IF OBJECT_ID('dbo.PlatformBillingProfile') IS NOT NULL
        EXEC (N'SELECT TOP (1) SellerName AS Name, SellerAddress AS Address, SellerGstin AS Gstin, SellerEmail AS Email, SellerPhone AS Phone FROM dbo.PlatformBillingProfile;');
    ELSE
        SELECT CAST(N'' AS NVARCHAR(200)) AS Name, CAST(N'' AS NVARCHAR(400)) AS Address, CAST('' AS VARCHAR(15)) AS Gstin,
               CAST(NULL AS NVARCHAR(256)) AS Email, CAST(NULL AS NVARCHAR(20)) AS Phone;
END
GO

/* Support tickets opened in the period (From and To included), with what the page groups them by. */
CREATE OR ALTER PROCEDURE dbo.sp_Report_Tickets
    @From      DATE,
    @To        DATE,
    @PartnerId INT = NULL,
    @ModuleId  INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @End DATETIME2(0) = DATEADD(DAY, 1, CAST(@To AS DATETIME2(0)));
    SELECT TOP (20000)
           x.TicketId, x.TicketNo, x.Subject, x.Status, x.Priority, x.CreatedAt, x.ResolvedAt, x.ClosedAt,
           x.CompanyId, c.CompanyName, c.CompanyCode,
           c.PartnerId, sp.PartnerName,
           x.ModuleId, m.ModuleName,
           x.AssignedTo, pu.FullName AS AgentName
    FROM dbo.SupportTickets x
    JOIN dbo.Companies c ON c.CompanyId = x.CompanyId
    LEFT JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    LEFT JOIN dbo.Modules m ON m.ModuleId = x.ModuleId
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = x.AssignedTo
    WHERE x.CreatedAt >= @From AND x.CreatedAt < @End
      AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
      AND (@ModuleId IS NULL OR x.ModuleId = @ModuleId)
    ORDER BY x.CreatedAt DESC, x.TicketId DESC;
END
GO

/* Tenants created in the period, with today's state (the most serious wins, as on the overview). */
CREATE OR ALTER PROCEDURE dbo.sp_Report_Onboarding
    @From      DATE,
    @To        DATE,
    @PartnerId INT = NULL,
    @ModuleId  INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @End DATETIME2(0) = DATEADD(DAY, 1, CAST(@To AS DATETIME2(0)));
    SELECT TOP (20000)
           c.CompanyId, c.CompanyName, c.CompanyCode, c.City, c.CreatedAt,
           c.PartnerId, sp.PartnerName,
           CASE WHEN c.Status IN (N'Deleting', N'Deleted') THEN N'Deleted'
                WHEN c.Status = N'Suspended' OR c.IsActive = 0 THEN N'Suspended'
                WHEN EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s WHERE s.CompanyId = c.CompanyId AND s.State = N'Grace') THEN N'Grace'
                WHEN EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s JOIN dbo.Plans p ON p.PlanId = s.PlanId
                             WHERE s.CompanyId = c.CompanyId AND s.State = N'Active' AND p.IsFree = 0) THEN N'Paid'
                WHEN EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s WHERE s.CompanyId = c.CompanyId AND s.State = N'Trial') THEN N'Trial'
                ELSE N'Free' END AS State,
           ISNULL(STUFF((SELECT N', ' + m.ModuleName
                         FROM dbo.Modules m
                         WHERE EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s
                                       WHERE s.CompanyId = c.CompanyId AND s.ModuleId = m.ModuleId AND s.State <> N'Cancelled')
                         ORDER BY m.ModuleName
                         FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, N''), N'') AS Applications,
           (SELECT COUNT(*) FROM dbo.CompanyUsers cu WHERE cu.CompanyId = c.CompanyId AND cu.IsActive = 1) AS Users
    FROM dbo.Companies c
    LEFT JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    WHERE c.CreatedAt >= @From AND c.CreatedAt < @End
      AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
      AND (@ModuleId IS NULL OR EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s
                                        WHERE s.CompanyId = c.CompanyId AND s.ModuleId = @ModuleId AND s.State <> N'Cancelled'))
    ORDER BY c.CreatedAt, c.CompanyId;
END
GO

/* SMS sent in the period, and the first day anything was logged (the page says nothing before it was recorded). */
CREATE OR ALTER PROCEDURE dbo.sp_Report_Sms
    @From DATE,
    @To   DATE
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @End DATETIME2(0) = DATEADD(DAY, 1, CAST(@To AS DATETIME2(0)));
    SELECT TOP (20000)
           l.SmsLogId, l.SentAt, l.SmsType, l.CompanyId, c.CompanyName, c.CompanyCode,
           l.MobileMasked, l.Sent, l.Error
    FROM dbo.SmsLog l
    LEFT JOIN dbo.Companies c ON c.CompanyId = l.CompanyId
    WHERE l.SentAt >= @From AND l.SentAt < @End
    ORDER BY l.SentAt DESC, l.SmsLogId DESC;

    SELECT MIN(SentAt) AS LoggedSince FROM dbo.SmsLog;
END
GO

PRINT '83_Platform_Reports.sql applied.';
GO
