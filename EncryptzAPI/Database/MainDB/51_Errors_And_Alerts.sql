/* =============================================================================
   MainDB · 51 · API errors, slow requests and platform alerts
   -----------------------------------------------------------------------------
   SaaS plan, Phase 7 (docs/SaaS-Platform-Plan.md): error and alert monitoring.

   ADDS
     ApiErrorLog            every unhandled error (HTTP 500) and every request slower than
                            3 seconds: when, method, path, endpoint (ids replaced by {id}),
                            company, user, correlation id, time taken, error type and message
                            (personal data masked). Kept ApiErrorRetentionDays days (30).
     PlatformAlerts         alerts for platform users: an error spike, a failed database
                            build, a script run with failures, a failed tenant delete, a
                            database server that cannot be reached. One open alert per key.
     PlatformAlertReads     which platform user has seen which alert
     PlatformSettings       ApiErrorRetentionDays (30), AlertErrorSpike (20 errors in 15 minutes)
     PlatformPermissions    health.view (errors, alerts and tenant health); every platform user
                            who has settings.manage gets it
     procedures             write / purge / summary / list of errors; raise, resolve, scan,
                            list, count and mark-read of alerts

   LIVE CLIENTS: nothing changes for a tenant. A failure to write the log never fails a request
   (the API writes it in the background and drops it when this script is not run yet).

   Run in the SaaS main database AFTER 50_Delete_Broadcasts_Maintenance.sql. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.TenantBackups') IS NULL OR OBJECT_ID('dbo.PlatformBroadcasts') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 50_Delete_Broadcasts_Maintenance.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables, settings, permission
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.ApiErrorLog') IS NULL
CREATE TABLE dbo.ApiErrorLog
(
    ErrorId        BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ApiErrorLog PRIMARY KEY,
    At             DATETIME2(0)   NOT NULL CONSTRAINT DF_ApiErrorLog_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    Kind           VARCHAR(5)     NOT NULL CONSTRAINT CK_ApiErrorLog_Kind CHECK (Kind IN ('Error', 'Slow')),
    StatusCode     INT            NOT NULL,
    Method         VARCHAR(10)    NOT NULL,
    Path           NVARCHAR(300)  NOT NULL,
    Endpoint       NVARCHAR(300)  NOT NULL,
    CompanyId      INT            NULL,           -- no foreign key: the log never refuses a row
    UserId         INT            NULL,
    PlatformUserId INT            NULL,
    CorrelationId  VARCHAR(64)    NOT NULL,
    DurationMs     INT            NOT NULL,
    ErrorType      NVARCHAR(200)  NULL,
    Message        NVARCHAR(1000) NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ApiErrorLog_At' AND object_id = OBJECT_ID('dbo.ApiErrorLog'))
    CREATE INDEX IX_ApiErrorLog_At ON dbo.ApiErrorLog (At) INCLUDE (Kind, CompanyId, Endpoint, Method, DurationMs);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ApiErrorLog_Company' AND object_id = OBJECT_ID('dbo.ApiErrorLog'))
    CREATE INDEX IX_ApiErrorLog_Company ON dbo.ApiErrorLog (CompanyId, At);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ApiErrorLog_Correlation' AND object_id = OBJECT_ID('dbo.ApiErrorLog'))
    CREATE INDEX IX_ApiErrorLog_Correlation ON dbo.ApiErrorLog (CorrelationId);
GO

IF OBJECT_ID('dbo.PlatformAlerts') IS NULL
CREATE TABLE dbo.PlatformAlerts
(
    AlertId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlatformAlerts PRIMARY KEY,
    AlertKey     NVARCHAR(120)  NOT NULL,         -- what it is about: errors:spike, server:3, provision:7:…
    Kind         NVARCHAR(30)   NOT NULL,         -- ErrorSpike, ProvisionFailed, ScriptRunFailed, DeleteFailed, BackupFailed, ServerDown
    Severity     NVARCHAR(10)   NOT NULL CONSTRAINT DF_PlatformAlerts_Severity DEFAULT (N'Warning'),  -- Warning, Critical
    Title        NVARCHAR(200)  NOT NULL,
    Body         NVARCHAR(1000) NOT NULL CONSTRAINT DF_PlatformAlerts_Body DEFAULT (N''),
    Link         NVARCHAR(300)  NOT NULL CONSTRAINT DF_PlatformAlerts_Link DEFAULT (N''),
    CompanyId    INT            NULL,
    RaisedAt     DATETIME2(0)   NOT NULL CONSTRAINT DF_PlatformAlerts_Raised DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    LastSeenAt   DATETIME2(0)   NOT NULL CONSTRAINT DF_PlatformAlerts_Seen DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    Occurrences  INT            NOT NULL CONSTRAINT DF_PlatformAlerts_Count DEFAULT (1),
    ResolvedAt   DATETIME2(0)   NULL,
    ResolvedBy   INT            NULL,              -- NULL with ResolvedAt: it cleared itself
    ResolveNote  NVARCHAR(400)  NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_PlatformAlerts_OpenKey' AND object_id = OBJECT_ID('dbo.PlatformAlerts'))
    CREATE UNIQUE INDEX UX_PlatformAlerts_OpenKey ON dbo.PlatformAlerts (AlertKey) WHERE ResolvedAt IS NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformAlerts_Key' AND object_id = OBJECT_ID('dbo.PlatformAlerts'))
    CREATE INDEX IX_PlatformAlerts_Key ON dbo.PlatformAlerts (AlertKey, AlertId DESC);
GO

IF OBJECT_ID('dbo.PlatformAlertReads') IS NULL
CREATE TABLE dbo.PlatformAlertReads
(
    AlertId        INT          NOT NULL CONSTRAINT FK_PlatformAlertReads_Alert REFERENCES dbo.PlatformAlerts (AlertId),
    PlatformUserId INT          NOT NULL,
    ReadAt         DATETIME2(0) NOT NULL CONSTRAINT DF_PlatformAlertReads_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT PK_PlatformAlertReads PRIMARY KEY (PlatformUserId, AlertId)
);
GO

INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
SELECT v.SettingKey, v.SettingValue
FROM (VALUES (N'ApiErrorRetentionDays', N'30'), (N'AlertErrorSpike', N'20')) v (SettingKey, SettingValue)
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = v.SettingKey);
GO

IF NOT EXISTS (SELECT 1 FROM dbo.PlatformPermissions WHERE PermissionKey = N'health.view')
BEGIN
    INSERT INTO dbo.PlatformPermissions (PermissionKey, Name, GroupName, IsSensitive, SortOrder)
    VALUES (N'health.view', N'View errors, alerts and tenant health', N'Platform', 0, 185);

    -- whoever manages the settings received the alerts in the plan: they keep seeing them
    INSERT INTO dbo.PlatformUserPermissions (PlatformUserId, PermissionKey)
    SELECT p.PlatformUserId, N'health.view'
    FROM dbo.PlatformUserPermissions p
    WHERE p.PermissionKey = N'settings.manage'
      AND NOT EXISTS (SELECT 1 FROM dbo.PlatformUserPermissions x WHERE x.PlatformUserId = p.PlatformUserId AND x.PermissionKey = N'health.view');
END
GO

/* -----------------------------------------------------------------------------
   2. The error log
   ----------------------------------------------------------------------------- */
-- Rows from the API, in one call: [{"at":"…","kind":"Error","status":500,…}]
CREATE OR ALTER PROCEDURE dbo.sp_ApiErrorLog_Write
    @Rows NVARCHAR(MAX)
AS
BEGIN
    SET NOCOUNT ON;
    INSERT INTO dbo.ApiErrorLog (At, Kind, StatusCode, Method, Path, Endpoint, CompanyId, UserId, PlatformUserId,
                                 CorrelationId, DurationMs, ErrorType, Message)
    SELECT j.At, j.Kind, j.StatusCode, LEFT(j.Method, 10), LEFT(j.Path, 300), LEFT(j.Endpoint, 300),
           NULLIF(j.CompanyId, 0), NULLIF(j.UserId, 0), NULLIF(j.PlatformUserId, 0),
           LEFT(j.CorrelationId, 64), j.DurationMs, LEFT(j.ErrorType, 200), LEFT(j.Message, 1000)
    FROM OPENJSON(@Rows) WITH (
        At             DATETIME2(0)   '$.at',
        Kind           VARCHAR(5)     '$.kind',
        StatusCode     INT            '$.statusCode',
        Method         VARCHAR(20)    '$.method',
        Path           NVARCHAR(400)  '$.path',
        Endpoint       NVARCHAR(400)  '$.endpoint',
        CompanyId      INT            '$.companyId',
        UserId         INT            '$.userId',
        PlatformUserId INT            '$.platformUserId',
        CorrelationId  VARCHAR(100)   '$.correlationId',
        DurationMs     INT            '$.durationMs',
        ErrorType      NVARCHAR(300)  '$.errorType',
        Message        NVARCHAR(2000) '$.message'
    ) j
    WHERE j.Kind IN ('Error', 'Slow') AND j.At IS NOT NULL;
END
GO

-- Removes rows older than ApiErrorRetentionDays, a few thousand at a time.
CREATE OR ALTER PROCEDURE dbo.sp_ApiErrorLog_Purge
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Days INT = ISNULL(TRY_CAST((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'ApiErrorRetentionDays') AS INT), 30);
    IF @Days < 1 SET @Days = 1;
    DECLARE @Before DATETIME2(0) = DATEADD(DAY, -@Days, DATEADD(MINUTE, 330, GETUTCDATE())), @Removed INT = 0, @N INT = 1;
    WHILE @N > 0
    BEGIN
        DELETE TOP (5000) FROM dbo.ApiErrorLog WHERE At < @Before;
        SET @N = @@ROWCOUNT;
        SET @Removed += @N;
    END
    SELECT @Removed AS Removed;
END
GO

-- The errors page: totals, by tenant, by endpoint, and per hour (1 day) or per day (7 days).
CREATE OR ALTER PROCEDURE dbo.sp_ApiErrors_Summary
    @Days INT = 1
AS
BEGIN
    SET NOCOUNT ON;
    IF @Days NOT IN (1, 7) SET @Days = 1;
    DECLARE @From DATETIME2(0) = DATEADD(DAY, -@Days, DATEADD(MINUTE, 330, GETUTCDATE()));

    SELECT SUM(CASE WHEN Kind = 'Error' THEN 1 ELSE 0 END) AS Errors,
           SUM(CASE WHEN Kind = 'Slow' THEN 1 ELSE 0 END) AS Slow,
           COUNT(DISTINCT CASE WHEN Kind = 'Error' THEN CompanyId END) AS Tenants,
           MAX(At) AS LastAt
    FROM dbo.ApiErrorLog WHERE At >= @From;

    SELECT TOP (20) l.CompanyId, ISNULL(c.CompanyName, N'(no company)') AS CompanyName, c.CompanyCode,
           SUM(CASE WHEN l.Kind = 'Error' THEN 1 ELSE 0 END) AS Errors,
           SUM(CASE WHEN l.Kind = 'Slow' THEN 1 ELSE 0 END) AS Slow,
           MAX(l.At) AS LastAt
    FROM dbo.ApiErrorLog l
    LEFT JOIN dbo.Companies c ON c.CompanyId = l.CompanyId
    WHERE l.At >= @From
    GROUP BY l.CompanyId, c.CompanyName, c.CompanyCode
    ORDER BY Errors DESC, Slow DESC;

    SELECT TOP (20) l.Method, l.Endpoint,
           SUM(CASE WHEN l.Kind = 'Error' THEN 1 ELSE 0 END) AS Errors,
           SUM(CASE WHEN l.Kind = 'Slow' THEN 1 ELSE 0 END) AS Slow,
           AVG(CAST(l.DurationMs AS BIGINT)) AS AvgMs,
           MAX(l.DurationMs) AS MaxMs,
           MAX(l.At) AS LastAt
    FROM dbo.ApiErrorLog l
    WHERE l.At >= @From
    GROUP BY l.Method, l.Endpoint
    ORDER BY Errors DESC, Slow DESC;

    SELECT CASE WHEN @Days = 1 THEN DATEADD(HOUR, DATEDIFF(HOUR, 0, l.At), 0)
                ELSE CAST(CAST(l.At AS DATE) AS DATETIME2(0)) END AS Bucket,
           SUM(CASE WHEN l.Kind = 'Error' THEN 1 ELSE 0 END) AS Errors,
           SUM(CASE WHEN l.Kind = 'Slow' THEN 1 ELSE 0 END) AS Slow
    FROM dbo.ApiErrorLog l
    WHERE l.At >= @From
    GROUP BY CASE WHEN @Days = 1 THEN DATEADD(HOUR, DATEDIFF(HOUR, 0, l.At), 0)
                  ELSE CAST(CAST(l.At AS DATE) AS DATETIME2(0)) END
    ORDER BY Bucket;
END
GO

-- The latest rows, newest first, with filters; @BeforeId pages back.
CREATE OR ALTER PROCEDURE dbo.sp_ApiErrors_List
    @Days      INT = 1,
    @Kind      VARCHAR(5) = NULL,
    @CompanyId INT = NULL,
    @Endpoint  NVARCHAR(300) = NULL,
    @Search    NVARCHAR(100) = NULL,
    @BeforeId  BIGINT = NULL,
    @Take      INT = 50
AS
BEGIN
    SET NOCOUNT ON;
    IF @Days NOT IN (1, 7, 30) SET @Days = 1;
    IF @Take NOT BETWEEN 1 AND 200 SET @Take = 50;
    DECLARE @From DATETIME2(0) = DATEADD(DAY, -@Days, DATEADD(MINUTE, 330, GETUTCDATE()));
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');

    SELECT TOP (@Take) l.ErrorId, l.At, l.Kind, l.StatusCode, l.Method, l.Path, l.Endpoint, l.CompanyId,
           c.CompanyName, c.CompanyCode, l.UserId, l.PlatformUserId, l.CorrelationId, l.DurationMs, l.ErrorType, l.Message
    FROM dbo.ApiErrorLog l
    LEFT JOIN dbo.Companies c ON c.CompanyId = l.CompanyId
    WHERE l.At >= @From
      AND (@Kind IS NULL OR l.Kind = @Kind)
      AND (@CompanyId IS NULL OR l.CompanyId = @CompanyId)
      AND (@Endpoint IS NULL OR l.Endpoint = @Endpoint)
      AND (@Search IS NULL OR l.CorrelationId = @Search OR l.Path LIKE N'%' + @Search + N'%' OR l.Message LIKE N'%' + @Search + N'%')
      AND (@BeforeId IS NULL OR l.ErrorId < @BeforeId)
    ORDER BY l.ErrorId DESC;
END
GO

/* -----------------------------------------------------------------------------
   3. Alerts
   ----------------------------------------------------------------------------- */
-- Raises an alert. With @Once = 1 an alert of that key is raised only once ever (an event, such
-- as one failed run); otherwise an open alert of the key is counted again (a state that lasts,
-- such as a server that cannot be reached).
CREATE OR ALTER PROCEDURE dbo.sp_PlatformAlert_Raise
    @AlertKey  NVARCHAR(120),
    @Kind      NVARCHAR(30),
    @Severity  NVARCHAR(10) = N'Warning',
    @Title     NVARCHAR(200),
    @Body      NVARCHAR(1000) = N'',
    @Link      NVARCHAR(300) = N'',
    @CompanyId INT = NULL,
    @Once      BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @Id INT, @New BIT = 0;
    IF @Severity NOT IN (N'Warning', N'Critical') SET @Severity = N'Warning';

    BEGIN TRANSACTION;
    IF @Once = 1 AND EXISTS (SELECT 1 FROM dbo.PlatformAlerts WITH (UPDLOCK, HOLDLOCK) WHERE AlertKey = @AlertKey)
    BEGIN
        COMMIT TRANSACTION;
        SELECT CAST(0 AS INT) AS AlertId, CAST(0 AS BIT) AS IsNew;
        RETURN;
    END

    SELECT @Id = AlertId FROM dbo.PlatformAlerts WITH (UPDLOCK, HOLDLOCK) WHERE AlertKey = @AlertKey AND ResolvedAt IS NULL;
    IF @Id IS NOT NULL
        UPDATE dbo.PlatformAlerts
        SET LastSeenAt = @Now, Occurrences = Occurrences + 1, Title = @Title, Body = ISNULL(@Body, N''), Severity = @Severity
        WHERE AlertId = @Id;
    ELSE
    BEGIN
        INSERT INTO dbo.PlatformAlerts (AlertKey, Kind, Severity, Title, Body, Link, CompanyId, RaisedAt, LastSeenAt)
        VALUES (@AlertKey, @Kind, @Severity, @Title, ISNULL(@Body, N''), ISNULL(@Link, N''), @CompanyId, @Now, @Now);
        SET @Id = SCOPE_IDENTITY();
        SET @New = 1;
    END
    COMMIT TRANSACTION;
    SELECT @Id AS AlertId, @New AS IsNew;
END
GO

-- A state that cleared itself (the server answers again).
CREATE OR ALTER PROCEDURE dbo.sp_PlatformAlert_Clear
    @AlertKey NVARCHAR(120),
    @Note     NVARCHAR(400) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.PlatformAlerts
    SET ResolvedAt = DATEADD(MINUTE, 330, GETUTCDATE()), ResolvedBy = NULL, ResolveNote = ISNULL(@Note, N'Cleared by itself.')
    WHERE AlertKey = @AlertKey AND ResolvedAt IS NULL;
    SELECT @@ROWCOUNT AS Cleared;
END
GO

-- Looks for what needs a platform user's attention in the main database (every 5 minutes).
CREATE OR ALTER PROCEDURE dbo.sp_PlatformAlerts_Scan
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Spike INT = ISNULL(TRY_CAST((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'AlertErrorSpike') AS INT), 20);
    DECLARE @Raised INT = 0, @Key NVARCHAR(120), @Title NVARCHAR(200), @Body NVARCHAR(1000), @Link NVARCHAR(300), @CompanyId INT;
    DECLARE @R TABLE (AlertId INT, IsNew BIT);

    -- 1. error spike: as many errors as the setting in the last 15 minutes (0 = off)
    DECLARE @Errors INT = (SELECT COUNT(*) FROM dbo.ApiErrorLog WHERE Kind = 'Error' AND At >= DATEADD(MINUTE, -15, @Now));
    IF @Spike > 0 AND @Errors >= @Spike
    BEGIN
        SET @Title = CONCAT(@Errors, N' errors in the last 15 minutes');
        INSERT INTO @R EXEC dbo.sp_PlatformAlert_Raise @AlertKey = N'errors:spike', @Kind = N'ErrorSpike', @Severity = N'Critical',
             @Title = @Title, @Body = N'The API is failing more than usual. See Errors and alerts for the endpoints and tenants.',
             @Link = N'/platform/health';
    END

    -- 2. events, each raised once: failed database builds, script runs with failures, failed deletes
    DECLARE @Events TABLE (AlertKey NVARCHAR(120), Kind NVARCHAR(30), Severity NVARCHAR(10), Title NVARCHAR(200), Body NVARCHAR(1000), Link NVARCHAR(300), CompanyId INT);

    INSERT INTO @Events
    SELECT CONCAT(N'provision:', c.CompanyId, N':', CONVERT(VARCHAR(19), ISNULL(c.ProvisionStartedAt, '19000101'), 126)),
           N'ProvisionFailed', N'Critical', CONCAT(N'Database build failed: ', c.CompanyName),
           LEFT(ISNULL(c.ProvisionError, N''), 1000), CONCAT(N'/platform/tenants/', c.CompanyId), c.CompanyId
    FROM dbo.Companies c
    WHERE c.ProvisionStatus = 'Failed';

    INSERT INTO @Events
    SELECT CONCAT(N'scriptrun:', r.RunId), N'ScriptRunFailed', N'Warning',
           CONCAT(N'Script ', s.ScriptKey, N' failed on ', x.Failed, CASE WHEN x.Failed = 1 THEN N' company' ELSE N' companies' END),
           N'Open the run to see the error of each company.', CONCAT(N'/platform/scripts/runs/', r.RunId), NULL
    FROM dbo.DbScriptRuns r
    JOIN dbo.DbScripts s ON s.ScriptId = r.ScriptId
    CROSS APPLY (SELECT COUNT(*) AS Failed FROM dbo.DbScriptRunTargets t WHERE t.RunId = r.RunId AND t.Status = 'Failed') x
    WHERE r.Status IN ('Done', 'Stopped') AND x.Failed > 0 AND r.FinishedAt >= DATEADD(DAY, -7, SYSUTCDATETIME());

    INSERT INTO @Events
    SELECT CONCAT(N'delete:', c.CompanyId, N':', CONVERT(VARCHAR(19), ISNULL(c.DeleteRequestedAt, '19000101'), 126)),
           N'DeleteFailed', N'Critical', CONCAT(N'Tenant delete failed: ', c.CompanyName),
           LEFT(ISNULL(c.DeleteError, N''), 1000), CONCAT(N'/platform/tenants/', c.CompanyId), c.CompanyId
    FROM dbo.Companies c
    WHERE c.Status = N'DeleteFailed';

    DECLARE ev CURSOR LOCAL FAST_FORWARD FOR
        SELECT e.AlertKey, e.Title, e.Body, e.Link, e.CompanyId, e.Kind FROM @Events e
        WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformAlerts a WHERE a.AlertKey = e.AlertKey);
    DECLARE @Kind NVARCHAR(30), @Severity NVARCHAR(10);
    OPEN ev;
    FETCH NEXT FROM ev INTO @Key, @Title, @Body, @Link, @CompanyId, @Kind;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        SET @Severity = (SELECT TOP 1 Severity FROM @Events WHERE AlertKey = @Key);
        INSERT INTO @R EXEC dbo.sp_PlatformAlert_Raise @AlertKey = @Key, @Kind = @Kind, @Severity = @Severity, @Title = @Title,
             @Body = @Body, @Link = @Link, @CompanyId = @CompanyId, @Once = 1;
        FETCH NEXT FROM ev INTO @Key, @Title, @Body, @Link, @CompanyId, @Kind;
    END
    CLOSE ev;
    DEALLOCATE ev;

    -- 3. a failed build or delete that was retried and now succeeded clears its open alert
    UPDATE a SET ResolvedAt = @Now, ResolveNote = N'Cleared by itself: it no longer fails.'
    FROM dbo.PlatformAlerts a
    JOIN dbo.Companies c ON c.CompanyId = a.CompanyId
    WHERE a.ResolvedAt IS NULL
      AND ((a.Kind = N'ProvisionFailed' AND c.ProvisionStatus <> 'Failed')
        OR (a.Kind = N'DeleteFailed' AND c.Status <> N'DeleteFailed'));

    SELECT (SELECT COUNT(*) FROM @R WHERE IsNew = 1) AS Raised;
END
GO

-- The database servers to check, with their login (the password is decrypted by the API only).
CREATE OR ALTER PROCEDURE dbo.sp_PlatformHealth_Servers
AS
BEGIN
    SET NOCOUNT ON;
    SELECT DbServerId, ServerName, AdminUser, AdminPasswordEnc, ExtraOptions
    FROM dbo.DbServers
    WHERE IsActive = 1;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_PlatformAlerts_List
    @PlatformUserId INT,
    @OpenOnly       BIT = 1,
    @Take           INT = 100
AS
BEGIN
    SET NOCOUNT ON;
    IF @Take NOT BETWEEN 1 AND 500 SET @Take = 100;
    SELECT TOP (@Take) a.AlertId, a.AlertKey, a.Kind, a.Severity, a.Title, a.Body, a.Link, a.CompanyId, c.CompanyName,
           a.RaisedAt, a.LastSeenAt, a.Occurrences, a.ResolvedAt, a.ResolveNote, u.FullName AS ResolvedByName,
           CAST(CASE WHEN r.AlertId IS NULL THEN 0 ELSE 1 END AS BIT) AS IsRead
    FROM dbo.PlatformAlerts a
    LEFT JOIN dbo.Companies c ON c.CompanyId = a.CompanyId
    LEFT JOIN dbo.PlatformUsers u ON u.PlatformUserId = a.ResolvedBy
    LEFT JOIN dbo.PlatformAlertReads r ON r.AlertId = a.AlertId AND r.PlatformUserId = @PlatformUserId
    WHERE @OpenOnly = 0 OR a.ResolvedAt IS NULL
    ORDER BY CASE WHEN a.ResolvedAt IS NULL THEN 0 ELSE 1 END, a.LastSeenAt DESC, a.AlertId DESC;
END
GO

-- Open alerts the platform user has not seen (the badge of the console).
CREATE OR ALTER PROCEDURE dbo.sp_PlatformAlerts_Unread
    @PlatformUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT COUNT(*) AS Unread,
           SUM(CASE WHEN a.Severity = N'Critical' THEN 1 ELSE 0 END) AS Critical
    FROM dbo.PlatformAlerts a
    WHERE a.ResolvedAt IS NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.PlatformAlertReads r WHERE r.AlertId = a.AlertId AND r.PlatformUserId = @PlatformUserId);
END
GO

-- One alert (or every open one with NULL) seen by the platform user.
CREATE OR ALTER PROCEDURE dbo.sp_PlatformAlert_MarkRead
    @PlatformUserId INT,
    @AlertId        INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    INSERT INTO dbo.PlatformAlertReads (AlertId, PlatformUserId)
    SELECT a.AlertId, @PlatformUserId
    FROM dbo.PlatformAlerts a
    WHERE (@AlertId IS NULL AND a.ResolvedAt IS NULL OR a.AlertId = @AlertId)
      AND NOT EXISTS (SELECT 1 FROM dbo.PlatformAlertReads r WHERE r.AlertId = a.AlertId AND r.PlatformUserId = @PlatformUserId);
    EXEC dbo.sp_PlatformAlerts_Unread @PlatformUserId = @PlatformUserId;
END
GO

-- A platform user closes an alert (the cause is fixed or known).
CREATE OR ALTER PROCEDURE dbo.sp_PlatformAlert_Resolve
    @AlertId INT,
    @Note    NVARCHAR(400) = NULL,
    @SavedBy INT,
    @Ip      NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    UPDATE dbo.PlatformAlerts
    SET ResolvedAt = DATEADD(MINUTE, 330, GETUTCDATE()), ResolvedBy = @SavedBy, ResolveNote = NULLIF(LTRIM(RTRIM(@Note)), N'')
    WHERE AlertId = @AlertId AND ResolvedAt IS NULL;
    IF @@ROWCOUNT = 0
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, N'The alert is already closed.' AS Message;
        RETURN;
    END
    DECLARE @After NVARCHAR(MAX) = (SELECT AlertKey, Kind, Title, @Note AS Note FROM dbo.PlatformAlerts WHERE AlertId = @AlertId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    DECLARE @Entity NVARCHAR(60) = CAST(@AlertId AS NVARCHAR(60));
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'alert.resolve', @EntityType = N'Alert',
         @EntityId = @Entity, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Alert closed.' AS Message, @AlertId AS AlertId;
END
GO
