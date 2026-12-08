/* =============================================================================
   MainDB · 52 · Tenant activity, daily usage and health
   -----------------------------------------------------------------------------
   SaaS plan, Phase 7 (docs/SaaS-Platform-Plan.md): tenant health and usage.

   ADDS
     Companies.LastActivityAt   the last request of any of its users (India time)
     CompanyUserActivity        per company, user and day: first and last request, requests and
                                sessions (work after 30 minutes or more of quiet starts a new
                                one). Written by the API every minute. Kept 120 days.
     TenantUsageDaily           per company and day (India time): active users, sessions,
                                requests, new tickets, sales orders and leads, database size.
                                Written each night for the day before by the API.
     procedures                 record activity, the companies still to collect for a day,
                                save a day, the health list (last activity, 7-day use, the
                                trial end, at risk) and one tenant's last 30 days

   LIVE CLIENTS: nothing changes for a tenant. The API only reads its company database (counts
   and size); a database that cannot be read is skipped and tried again the next night.

   Run in the SaaS main database AFTER 51_Errors_And_Alerts.sql. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.ApiErrorLog') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 51_Errors_And_Alerts.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Columns and tables
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('dbo.Companies', 'LastActivityAt') IS NULL ALTER TABLE dbo.Companies ADD LastActivityAt DATETIME2(0) NULL;
GO

IF OBJECT_ID('dbo.CompanyUserActivity') IS NULL
CREATE TABLE dbo.CompanyUserActivity
(
    CompanyId    INT          NOT NULL,
    ActivityDate DATE         NOT NULL,
    UserId       INT          NOT NULL,
    FirstAt      DATETIME2(0) NOT NULL,
    LastAt       DATETIME2(0) NOT NULL,
    Requests     INT          NOT NULL CONSTRAINT DF_CompanyUserActivity_Requests DEFAULT (0),
    Sessions     INT          NOT NULL CONSTRAINT DF_CompanyUserActivity_Sessions DEFAULT (0),
    CONSTRAINT PK_CompanyUserActivity PRIMARY KEY (CompanyId, ActivityDate, UserId)
);
GO

IF OBJECT_ID('dbo.TenantUsageDaily') IS NULL
CREATE TABLE dbo.TenantUsageDaily
(
    CompanyId      INT           NOT NULL,
    UsageDate      DATE          NOT NULL,
    ActiveUsers    INT           NOT NULL CONSTRAINT DF_TenantUsageDaily_Users DEFAULT (0),
    Sessions       INT           NOT NULL CONSTRAINT DF_TenantUsageDaily_Sessions DEFAULT (0),
    Requests       INT           NOT NULL CONSTRAINT DF_TenantUsageDaily_Requests DEFAULT (0),
    NewComplaints  INT           NULL,          -- NULL: the company database could not be read
    NewSalesOrders INT           NULL,
    NewLeads       INT           NULL,
    DbSizeMb       DECIMAL(12,1) NULL,
    CollectedAt    DATETIME2(0)  NOT NULL CONSTRAINT DF_TenantUsageDaily_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CollectError   NVARCHAR(400) NULL,
    CONSTRAINT PK_TenantUsageDaily PRIMARY KEY (CompanyId, UsageDate)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_TenantUsageDaily_Date' AND object_id = OBJECT_ID('dbo.TenantUsageDaily'))
    CREATE INDEX IX_TenantUsageDaily_Date ON dbo.TenantUsageDaily (UsageDate);
GO

/* -----------------------------------------------------------------------------
   2. Activity (from the API, every minute)
   ----------------------------------------------------------------------------- */
-- [{"companyId":3,"userId":9,"day":"2026-12-08","firstAt":"…","lastAt":"…","requests":12,"sessions":1}]
CREATE OR ALTER PROCEDURE dbo.sp_CompanyActivity_Record
    @Rows NVARCHAR(MAX)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @R TABLE (CompanyId INT, UserId INT, ActivityDate DATE, FirstAt DATETIME2(0), LastAt DATETIME2(0), Requests INT, Sessions INT,
                      PRIMARY KEY (CompanyId, ActivityDate, UserId));
    INSERT INTO @R
    SELECT j.CompanyId, j.UserId, j.ActivityDate, MIN(j.FirstAt), MAX(j.LastAt), SUM(j.Requests), SUM(j.Sessions)
    FROM OPENJSON(@Rows) WITH (
        CompanyId    INT          '$.companyId',
        UserId       INT          '$.userId',
        ActivityDate DATE         '$.day',
        FirstAt      DATETIME2(0) '$.firstAt',
        LastAt       DATETIME2(0) '$.lastAt',
        Requests     INT          '$.requests',
        Sessions     INT          '$.sessions'
    ) j
    WHERE j.CompanyId > 0 AND j.UserId > 0 AND j.ActivityDate IS NOT NULL
      AND EXISTS (SELECT 1 FROM dbo.Companies c WHERE c.CompanyId = j.CompanyId)
    GROUP BY j.CompanyId, j.UserId, j.ActivityDate;

    BEGIN TRANSACTION;
    MERGE dbo.CompanyUserActivity WITH (HOLDLOCK) AS t
    USING @R AS s ON t.CompanyId = s.CompanyId AND t.ActivityDate = s.ActivityDate AND t.UserId = s.UserId
    WHEN MATCHED THEN UPDATE SET
        FirstAt = CASE WHEN s.FirstAt < t.FirstAt THEN s.FirstAt ELSE t.FirstAt END,
        LastAt = CASE WHEN s.LastAt > t.LastAt THEN s.LastAt ELSE t.LastAt END,
        Requests = t.Requests + s.Requests,
        Sessions = t.Sessions + s.Sessions
    WHEN NOT MATCHED THEN INSERT (CompanyId, ActivityDate, UserId, FirstAt, LastAt, Requests, Sessions)
        VALUES (s.CompanyId, s.ActivityDate, s.UserId, s.FirstAt, s.LastAt, s.Requests, s.Sessions);

    UPDATE c SET LastActivityAt = x.LastAt
    FROM dbo.Companies c
    JOIN (SELECT CompanyId, MAX(LastAt) AS LastAt FROM @R GROUP BY CompanyId) x ON x.CompanyId = c.CompanyId
    WHERE c.LastActivityAt IS NULL OR c.LastActivityAt < x.LastAt;
    COMMIT TRANSACTION;
END
GO

/* -----------------------------------------------------------------------------
   3. Daily usage (from the API, each night)
   ----------------------------------------------------------------------------- */
-- The companies whose usage of @Day is not collected yet, with where their database is
-- (the password is decrypted by the API only). A company without a database is listed with
-- an empty DatabaseName: its activity is saved without counts.
CREATE OR ALTER PROCEDURE dbo.sp_TenantUsage_Pending
    @Day  DATE,
    @Take INT = 200
AS
BEGIN
    SET NOCOUNT ON;
    SELECT TOP (@Take) c.CompanyId, c.CompanyCode,
           CASE WHEN tc.CompanyId IS NULL THEN N'' ELSE c.ServerName END AS ServerName,
           CASE WHEN tc.CompanyId IS NULL THEN N'' ELSE c.DatabaseName END AS DatabaseName,
           c.DbUser, c.DbPasswordEnc, c.ExtraOptions
    FROM dbo.Companies c
    LEFT JOIN dbo.fn_DbScript_TargetCompanies() tc ON tc.CompanyId = c.CompanyId
    WHERE ISNULL(c.Status, N'Active') NOT IN (N'Deleting', N'Deleted')
      AND CAST(ISNULL(c.CreatedAt, '19000101') AS DATE) <= @Day
      AND NOT EXISTS (SELECT 1 FROM dbo.TenantUsageDaily u WHERE u.CompanyId = c.CompanyId AND u.UsageDate = @Day)
    ORDER BY c.CompanyId;
END
GO

-- Saves one company's day: the counts read from its database (NULL when it could not be read)
-- and the activity of its users from CompanyUserActivity. Safe to call again.
CREATE OR ALTER PROCEDURE dbo.sp_TenantUsage_Save
    @CompanyId      INT,
    @Day            DATE,
    @NewComplaints  INT = NULL,
    @NewSalesOrders INT = NULL,
    @NewLeads       INT = NULL,
    @DbSizeMb       DECIMAL(12,1) = NULL,
    @Error          NVARCHAR(400) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Users INT, @Sessions INT, @Requests INT;
    SELECT @Users = COUNT(*), @Sessions = ISNULL(SUM(Sessions), 0), @Requests = ISNULL(SUM(Requests), 0)
    FROM dbo.CompanyUserActivity WHERE CompanyId = @CompanyId AND ActivityDate = @Day;

    MERGE dbo.TenantUsageDaily WITH (HOLDLOCK) AS t
    USING (SELECT @CompanyId AS CompanyId, @Day AS UsageDate) AS s ON t.CompanyId = s.CompanyId AND t.UsageDate = s.UsageDate
    WHEN MATCHED THEN UPDATE SET ActiveUsers = @Users, Sessions = @Sessions, Requests = @Requests,
        NewComplaints = @NewComplaints, NewSalesOrders = @NewSalesOrders, NewLeads = @NewLeads, DbSizeMb = @DbSizeMb,
        CollectedAt = DATEADD(MINUTE, 330, GETUTCDATE()), CollectError = @Error
    WHEN NOT MATCHED THEN INSERT (CompanyId, UsageDate, ActiveUsers, Sessions, Requests, NewComplaints, NewSalesOrders, NewLeads, DbSizeMb, CollectError)
        VALUES (@CompanyId, @Day, @Users, @Sessions, @Requests, @NewComplaints, @NewSalesOrders, @NewLeads, @DbSizeMb, @Error);
END
GO

-- Old activity rows (the daily totals stay).
CREATE OR ALTER PROCEDURE dbo.sp_CompanyActivity_Purge
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Before DATE = DATEADD(DAY, -120, CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE)), @N INT = 1, @Removed INT = 0;
    WHILE @N > 0
    BEGIN
        DELETE TOP (5000) FROM dbo.CompanyUserActivity WHERE ActivityDate < @Before;
        SET @N = @@ROWCOUNT;
        SET @Removed += @N;
    END
    SELECT @Removed AS Removed;
END
GO

/* -----------------------------------------------------------------------------
   4. Health (console)
   ----------------------------------------------------------------------------- */
-- Every tenant with its last activity, the last 7 days against the 7 before, the nearest trial
-- end and whether it is at risk: NoActivity (nobody for 14 days) or Falling (a trial ends within
-- 7 days and its sessions fell by half or more).
CREATE OR ALTER PROCEDURE dbo.sp_TenantHealth_List
    @Filter    NVARCHAR(12) = N'All',     -- All, AtRisk
    @Search    NVARCHAR(100) = NULL,
    @PartnerId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');

    ;WITH a AS (
        SELECT CompanyId,
               COUNT(DISTINCT CASE WHEN ActivityDate > DATEADD(DAY, -7, @Today) THEN UserId END) AS Users7,
               SUM(CASE WHEN ActivityDate > DATEADD(DAY, -7, @Today) THEN Sessions ELSE 0 END) AS Sessions7,
               SUM(CASE WHEN ActivityDate <= DATEADD(DAY, -7, @Today) THEN Sessions ELSE 0 END) AS SessionsBefore
        FROM dbo.CompanyUserActivity
        WHERE ActivityDate > DATEADD(DAY, -14, @Today)
        GROUP BY CompanyId
    ), u AS (
        SELECT CompanyId,
               SUM(ISNULL(NewComplaints, 0) + ISNULL(NewSalesOrders, 0) + ISNULL(NewLeads, 0)) AS NewRecords30
        FROM dbo.TenantUsageDaily
        WHERE UsageDate > DATEADD(DAY, -30, @Today)
        GROUP BY CompanyId
    ), h AS (
        SELECT c.CompanyId, c.CompanyName, c.CompanyCode, c.City, c.Status, c.BillingState, c.CreatedAt, c.LastActivityAt,
               p.PartnerName,
               ISNULL(a.Users7, 0) AS ActiveUsers7, ISNULL(a.Sessions7, 0) AS Sessions7, ISNULL(a.SessionsBefore, 0) AS SessionsBefore7,
               ISNULL(u.NewRecords30, 0) AS NewRecords30,
               (SELECT TOP 1 d.DbSizeMb FROM dbo.TenantUsageDaily d WHERE d.CompanyId = c.CompanyId AND d.DbSizeMb IS NOT NULL ORDER BY d.UsageDate DESC) AS DbSizeMb,
               (SELECT MIN(s.TrialEndsOn) FROM dbo.CompanySubscriptions s WHERE s.CompanyId = c.CompanyId AND s.State = N'Trial') AS TrialEndsOn
        FROM dbo.Companies c
        LEFT JOIN dbo.SalesPartners p ON p.PartnerId = c.PartnerId
        LEFT JOIN a ON a.CompanyId = c.CompanyId
        LEFT JOIN u ON u.CompanyId = c.CompanyId
        WHERE ISNULL(c.Status, N'Active') NOT IN (N'Deleting', N'Deleted')
          AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
          AND (@Search IS NULL OR c.CompanyName LIKE N'%' + @Search + N'%' OR c.CompanyCode LIKE N'%' + @Search + N'%' OR c.City LIKE N'%' + @Search + N'%')
    ), r AS (
        SELECT h.*,
               CASE WHEN h.Status = N'Suspended' THEN NULL
                    WHEN ISNULL(h.LastActivityAt, h.CreatedAt) < DATEADD(DAY, -14, @Now) THEN N'NoActivity'
                    WHEN h.TrialEndsOn IS NOT NULL AND h.TrialEndsOn <= DATEADD(DAY, 7, @Today)
                         AND h.SessionsBefore7 > 0 AND h.Sessions7 * 2 <= h.SessionsBefore7 THEN N'Falling'
               END AS Risk
        FROM h
    )
    SELECT TOP (500) *
    FROM r
    WHERE @Filter <> N'AtRisk' OR r.Risk IS NOT NULL
    ORDER BY CASE WHEN r.Risk IS NULL THEN 1 ELSE 0 END, r.LastActivityAt, r.CompanyName;
END
GO

-- One tenant's last 30 days (with today from the live activity) and its most active users this week.
CREATE OR ALTER PROCEDURE dbo.sp_TenantHealth_Get
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    SELECT c.CompanyId, c.CompanyName, c.CompanyCode, c.LastActivityAt FROM dbo.Companies c WHERE c.CompanyId = @CompanyId;

    ;WITH days AS (
        SELECT TOP (30) DATEADD(DAY, -(ROW_NUMBER() OVER (ORDER BY (SELECT 1)) - 1), @Today) AS UsageDate
        FROM sys.all_objects
    )
    SELECT d.UsageDate,
           COALESCE(u.ActiveUsers, t.Users, 0) AS ActiveUsers,
           COALESCE(u.Sessions, t.Sessions, 0) AS Sessions,
           COALESCE(u.Requests, t.Requests, 0) AS Requests,
           u.NewComplaints, u.NewSalesOrders, u.NewLeads, u.DbSizeMb,
           CAST(CASE WHEN u.CompanyId IS NULL THEN 0 ELSE 1 END AS BIT) AS Collected
    FROM days d
    LEFT JOIN dbo.TenantUsageDaily u ON u.CompanyId = @CompanyId AND u.UsageDate = d.UsageDate
    OUTER APPLY (SELECT COUNT(*) AS Users, SUM(a.Sessions) AS Sessions, SUM(a.Requests) AS Requests
                 FROM dbo.CompanyUserActivity a WHERE a.CompanyId = @CompanyId AND a.ActivityDate = d.UsageDate) t
    ORDER BY d.UsageDate;

    SELECT TOP (10) a.UserId, us.FullName, SUM(a.Sessions) AS Sessions, SUM(a.Requests) AS Requests, MAX(a.LastAt) AS LastAt
    FROM dbo.CompanyUserActivity a
    LEFT JOIN dbo.Users us ON us.UserId = a.UserId
    WHERE a.CompanyId = @CompanyId AND a.ActivityDate > DATEADD(DAY, -7, @Today)
    GROUP BY a.UserId, us.FullName
    ORDER BY MAX(a.LastAt) DESC;
END
GO
