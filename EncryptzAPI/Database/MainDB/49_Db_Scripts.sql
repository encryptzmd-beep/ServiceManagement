/* =============================================================================
   MainDB · 49 · Company database scripts: registry, test, publish, run
   -----------------------------------------------------------------------------
   SaaS plan, Phase 5 (docs/SaaS-Platform-Plan.md).

   Company database scripts are still written as files in git (EncryptzAPI/Database/
   ProjectDB/NN_Name.sql: reviewed, and listed in the schema workbook). The platform console
   imports them into this registry, tests one on a test company database, publishes it and
   runs it on the company databases. A script can also be written in the console as a draft.

   ADDS
     Companies.IsTestDatabase   1 = this company's database may be used to test scripts
     DbScripts                  every company script: key (file name without .sql), title, body,
                                SHA-256 checksum, Draft / Published / Retired, run order
     DbScriptRuns               a run of a script: Test (one test database), Selected companies,
                                or AllPending, with its progress
     DbScriptRunTargets         one row per company database of a run: Queued, Running,
                                Succeeded, Failed, Skipped, with the time it took and the error
     CompanyDbScripts           the scripts each company database is known to have (from runs,
                                from the build of a new database and from the baseline 10-53)
     fn_DbScript_TargetCompanies  the companies that have a database to run scripts on
     PlatformPermissions        + scripts.view (see the company scripts and their runs)
     procedures                 list, get, save, import, delete, publish, retire, targets,
                                create / stop / get a run, and the runner's claim, begin,
                                heartbeat, finish; the scripts a new company database gets

   RULES (checked here and in the API)
     A draft can be changed or deleted. A published script cannot be changed: a fix is a new
     script. A script that has run anywhere is retired, never deleted.
     Publish needs a successful Test run of the same checksum on a test database.
     Selected and AllPending runs need a published script; one active run per script.

   LIVE CLIENTS: nothing runs on a company database until a platform user starts a run. No
   company is a test database until one is marked.

   Run in the SaaS main database AFTER 48_Platform_Billing.sql. SAFE TO RE-RUN. The old API
   ignores everything here.

   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.PlatformBillingProfile') IS NULL OR OBJECT_ID('dbo.sp_PlatformAudit_Write') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 48_Platform_Billing.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('dbo.Companies', 'IsTestDatabase') IS NULL
    ALTER TABLE dbo.Companies ADD IsTestDatabase BIT NOT NULL CONSTRAINT DF_Companies_IsTestDatabase DEFAULT (0);
GO

IF OBJECT_ID('dbo.DbScripts') IS NULL
CREATE TABLE dbo.DbScripts
(
    ScriptId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_DbScripts PRIMARY KEY,
    ScriptKey    NVARCHAR(100) NOT NULL,
    Title        NVARCHAR(200) NOT NULL,
    Description  NVARCHAR(2000) NULL,
    Body         NVARCHAR(MAX) NOT NULL,
    Checksum     CHAR(64)      NOT NULL,
    Status       VARCHAR(12)   NOT NULL CONSTRAINT DF_DbScripts_Status DEFAULT ('Draft')
        CONSTRAINT CK_DbScripts_Status CHECK (Status IN ('Draft', 'Published', 'Retired')),
    Source       VARCHAR(10)   NOT NULL CONSTRAINT DF_DbScripts_Source DEFAULT ('Console')
        CONSTRAINT CK_DbScripts_Source CHECK (Source IN ('File', 'Console')),
    RunOrder     INT           NOT NULL,
    CreatedBy    INT           NULL,
    CreatedAt    DATETIME2(0)  NOT NULL CONSTRAINT DF_DbScripts_CreatedAt DEFAULT (SYSUTCDATETIME()),
    UpdatedBy    INT           NULL,
    UpdatedAt    DATETIME2(0)  NULL,
    PublishedBy  INT           NULL,
    PublishedAt  DATETIME2(0)  NULL,
    RetiredBy    INT           NULL,
    RetiredAt    DATETIME2(0)  NULL,
    RetireReason NVARCHAR(400) NULL,
    RowVer       ROWVERSION    NOT NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_DbScripts_Key' AND object_id = OBJECT_ID('dbo.DbScripts'))
    CREATE UNIQUE INDEX UX_DbScripts_Key ON dbo.DbScripts (ScriptKey);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_DbScripts_RunOrder' AND object_id = OBJECT_ID('dbo.DbScripts'))
    CREATE UNIQUE INDEX UX_DbScripts_RunOrder ON dbo.DbScripts (RunOrder);
GO

IF OBJECT_ID('dbo.DbScriptRuns') IS NULL
CREATE TABLE dbo.DbScriptRuns
(
    RunId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_DbScriptRuns PRIMARY KEY,
    ScriptId       INT          NOT NULL CONSTRAINT FK_DbScriptRuns_Script REFERENCES dbo.DbScripts (ScriptId),
    Checksum       CHAR(64)     NOT NULL,      -- the version of the script this run runs
    Mode           VARCHAR(12)  NOT NULL CONSTRAINT CK_DbScriptRuns_Mode CHECK (Mode IN ('Test', 'Selected', 'AllPending')),
    StopOnFailure  BIT          NOT NULL CONSTRAINT DF_DbScriptRuns_Stop DEFAULT (1),
    Status         VARCHAR(10)  NOT NULL CONSTRAINT DF_DbScriptRuns_Status DEFAULT ('Queued')
        CONSTRAINT CK_DbScriptRuns_Status CHECK (Status IN ('Queued', 'Running', 'Done', 'Stopped')),
    StopRequested  BIT          NOT NULL CONSTRAINT DF_DbScriptRuns_StopReq DEFAULT (0),
    RequestedBy    INT          NULL,
    RequestedAt    DATETIME2(0) NOT NULL CONSTRAINT DF_DbScriptRuns_RequestedAt DEFAULT (SYSUTCDATETIME()),
    StartedAt      DATETIME2(0) NULL,
    FinishedAt     DATETIME2(0) NULL,
    WorkerId       UNIQUEIDENTIFIER NULL,      -- the API process running it
    HeartbeatAt    DATETIME2(0) NULL           -- a run whose worker went quiet for 2 minutes is taken over
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_DbScriptRuns_Script' AND object_id = OBJECT_ID('dbo.DbScriptRuns'))
    CREATE INDEX IX_DbScriptRuns_Script ON dbo.DbScriptRuns (ScriptId, RunId DESC);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_DbScriptRuns_Status' AND object_id = OBJECT_ID('dbo.DbScriptRuns'))
    CREATE INDEX IX_DbScriptRuns_Status ON dbo.DbScriptRuns (Status, RunId);
GO

IF OBJECT_ID('dbo.DbScriptRunTargets') IS NULL
CREATE TABLE dbo.DbScriptRunTargets
(
    RunTargetId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_DbScriptRunTargets PRIMARY KEY,
    RunId       INT           NOT NULL CONSTRAINT FK_DbScriptRunTargets_Run REFERENCES dbo.DbScriptRuns (RunId),
    CompanyId   INT           NOT NULL,
    Status      VARCHAR(10)   NOT NULL CONSTRAINT DF_DbScriptRunTargets_Status DEFAULT ('Queued')
        CONSTRAINT CK_DbScriptRunTargets_Status CHECK (Status IN ('Queued', 'Running', 'Succeeded', 'Failed', 'Skipped')),
    StartedAt   DATETIME2(0)  NULL,
    FinishedAt  DATETIME2(0)  NULL,
    DurationMs  INT           NULL,
    Message     NVARCHAR(2000) NULL      -- the error, or why it was skipped
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_DbScriptRunTargets_Run' AND object_id = OBJECT_ID('dbo.DbScriptRunTargets'))
    CREATE UNIQUE INDEX UX_DbScriptRunTargets_Run ON dbo.DbScriptRunTargets (RunId, CompanyId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_DbScriptRunTargets_Company' AND object_id = OBJECT_ID('dbo.DbScriptRunTargets'))
    CREATE INDEX IX_DbScriptRunTargets_Company ON dbo.DbScriptRunTargets (CompanyId, RunId DESC) INCLUDE (Status);
GO

IF OBJECT_ID('dbo.CompanyDbScripts') IS NULL
CREATE TABLE dbo.CompanyDbScripts
(
    CompanyId INT           NOT NULL,
    ScriptKey NVARCHAR(100) NOT NULL,
    Checksum  CHAR(64)      NULL,        -- NULL: applied before checksums were kept (baseline)
    AppliedAt DATETIME2(0)  NOT NULL CONSTRAINT DF_CompanyDbScripts_At DEFAULT (SYSUTCDATETIME()),
    Via       VARCHAR(10)   NOT NULL CONSTRAINT CK_CompanyDbScripts_Via CHECK (Via IN ('Baseline', 'Provision', 'Runner')),
    CONSTRAINT PK_CompanyDbScripts PRIMARY KEY (CompanyId, ScriptKey)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CompanyDbScripts_Key' AND object_id = OBJECT_ID('dbo.CompanyDbScripts'))
    CREATE INDEX IX_CompanyDbScripts_Key ON dbo.CompanyDbScripts (ScriptKey, CompanyId);
GO

MERGE dbo.PlatformPermissions AS t
USING (VALUES (N'scripts.view', N'View database scripts and their runs', N'Databases', 0, 115)) AS s (PermissionKey, Name, GroupName, IsSensitive, SortOrder)
ON t.PermissionKey = s.PermissionKey
WHEN NOT MATCHED THEN INSERT (PermissionKey, Name, GroupName, IsSensitive, SortOrder)
                      VALUES (s.PermissionKey, s.Name, s.GroupName, s.IsSensitive, s.SortOrder);
GO

/* -----------------------------------------------------------------------------
   2. The companies scripts run on: a built database, not being deleted
      (suspended companies too: their database must stay current)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION dbo.fn_DbScript_TargetCompanies()
RETURNS TABLE
AS
RETURN
    SELECT c.CompanyId
    FROM dbo.Companies c
    WHERE c.ProvisionStatus = 'Ready'
      AND NULLIF(LTRIM(RTRIM(c.DatabaseName)), '') IS NOT NULL
      AND ISNULL(c.Status, 'Active') NOT IN ('Deleting', 'Deleted');
GO

/* -----------------------------------------------------------------------------
   3. Registry
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_DbScripts_List
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @targets INT = (SELECT COUNT(*) FROM dbo.fn_DbScript_TargetCompanies());

    SELECT s.ScriptId, s.ScriptKey, s.Title, s.Status, s.Source, s.RunOrder, s.Checksum,
           s.CreatedAt, s.UpdatedAt, s.PublishedAt, s.RetiredAt,
           applied.Applied AS AppliedCount,
           CASE WHEN s.Status = 'Retired' THEN 0 ELSE @targets - applied.Applied END AS PendingCount,
           CAST(CASE WHEN EXISTS (
                SELECT 1 FROM dbo.DbScriptRuns r
                JOIN dbo.DbScriptRunTargets t ON t.RunId = r.RunId AND t.Status = 'Succeeded'
                JOIN dbo.Companies c ON c.CompanyId = t.CompanyId AND c.IsTestDatabase = 1
                WHERE r.ScriptId = s.ScriptId AND r.Mode = 'Test' AND r.Checksum = s.Checksum)
                THEN 1 ELSE 0 END AS BIT) AS Tested,
           (SELECT MAX(r.RequestedAt) FROM dbo.DbScriptRuns r WHERE r.ScriptId = s.ScriptId) AS LastRunAt,
           (SELECT TOP 1 r.Status FROM dbo.DbScriptRuns r WHERE r.ScriptId = s.ScriptId ORDER BY r.RunId DESC) AS LastRunStatus
    FROM dbo.DbScripts s
    CROSS APPLY (SELECT COUNT(*) AS Applied FROM dbo.CompanyDbScripts a
                 JOIN dbo.fn_DbScript_TargetCompanies() tc ON tc.CompanyId = a.CompanyId
                 WHERE a.ScriptKey = s.ScriptKey) applied
    ORDER BY s.RunOrder DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_DbScript_Get
    @ScriptId INT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT s.ScriptId, s.ScriptKey, s.Title, s.Description, s.Body, s.Checksum, s.Status, s.Source, s.RunOrder,
           s.CreatedAt, cb.FullName AS CreatedByName, s.UpdatedAt, ub.FullName AS UpdatedByName,
           s.PublishedAt, pb.FullName AS PublishedByName, s.RetiredAt, rb.FullName AS RetiredByName, s.RetireReason,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.DbScriptRuns r WHERE r.ScriptId = s.ScriptId) THEN 1 ELSE 0 END AS BIT) AS HasRun,
           CAST(CASE WHEN EXISTS (
                SELECT 1 FROM dbo.DbScriptRuns r
                JOIN dbo.DbScriptRunTargets t ON t.RunId = r.RunId AND t.Status = 'Succeeded'
                JOIN dbo.Companies c ON c.CompanyId = t.CompanyId AND c.IsTestDatabase = 1
                WHERE r.ScriptId = s.ScriptId AND r.Mode = 'Test' AND r.Checksum = s.Checksum)
                THEN 1 ELSE 0 END AS BIT) AS Tested,
           CONVERT(VARCHAR(18), CAST(s.RowVer AS BINARY(8)), 1) AS RowVer
    FROM dbo.DbScripts s
    LEFT JOIN dbo.PlatformUsers cb ON cb.PlatformUserId = s.CreatedBy
    LEFT JOIN dbo.PlatformUsers ub ON ub.PlatformUserId = s.UpdatedBy
    LEFT JOIN dbo.PlatformUsers pb ON pb.PlatformUserId = s.PublishedBy
    LEFT JOIN dbo.PlatformUsers rb ON rb.PlatformUserId = s.RetiredBy
    WHERE s.ScriptId = @ScriptId;

    SELECT TOP (30) r.RunId, r.Mode, r.Status, r.Checksum, r.StopOnFailure, r.RequestedAt, pu.FullName AS RequestedByName,
           r.StartedAt, r.FinishedAt,
           SUM(CASE WHEN t.Status = 'Succeeded' THEN 1 ELSE 0 END) AS Succeeded,
           SUM(CASE WHEN t.Status = 'Failed' THEN 1 ELSE 0 END) AS Failed,
           SUM(CASE WHEN t.Status = 'Skipped' THEN 1 ELSE 0 END) AS Skipped,
           COUNT(t.RunTargetId) AS Total
    FROM dbo.DbScriptRuns r
    LEFT JOIN dbo.DbScriptRunTargets t ON t.RunId = r.RunId
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = r.RequestedBy
    WHERE r.ScriptId = @ScriptId
    GROUP BY r.RunId, r.Mode, r.Status, r.Checksum, r.StopOnFailure, r.RequestedAt, pu.FullName, r.StartedAt, r.FinishedAt
    ORDER BY r.RunId DESC;
END
GO

/* A new draft (@ScriptId 0) or a change of a draft. The API checks the text and computes the checksum. */
CREATE OR ALTER PROCEDURE dbo.sp_DbScript_Save
    @ScriptId    INT,
    @ScriptKey   NVARCHAR(100),
    @Title       NVARCHAR(200),
    @Description NVARCHAR(2000) = NULL,
    @Body        NVARCHAR(MAX),
    @Checksum    CHAR(64),
    @RunOrder    INT,
    @RowVer      VARCHAR(18)  = NULL,
    @SavedBy     INT,
    @Ip          NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @ScriptId = ISNULL(@ScriptId, 0);

    IF @RunOrder < 1 OR LEN(@ScriptKey) = 0 OR LEN(@Title) = 0 OR LEN(@Body) = 0
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give the key, the title and the script.' AS Message, 0 AS ScriptId; RETURN; END

    BEGIN TRANSACTION;

    IF EXISTS (SELECT 1 FROM dbo.DbScripts WITH (UPDLOCK, HOLDLOCK) WHERE ScriptKey = @ScriptKey AND ScriptId <> @ScriptId)
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Another script has this key.' AS Message, 0 AS ScriptId; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.DbScripts WITH (UPDLOCK, HOLDLOCK) WHERE RunOrder = @RunOrder AND ScriptId <> @ScriptId)
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Another script has this number.' AS Message, 0 AS ScriptId; RETURN; END

    DECLARE @Before NVARCHAR(MAX), @Action NVARCHAR(80);
    IF @ScriptId = 0
    BEGIN
        INSERT dbo.DbScripts (ScriptKey, Title, Description, Body, Checksum, Status, Source, RunOrder, CreatedBy)
        VALUES (@ScriptKey, @Title, NULLIF(@Description, N''), @Body, @Checksum, 'Draft', 'Console', @RunOrder, @SavedBy);
        SET @ScriptId = SCOPE_IDENTITY();
        SET @Action = N'script.create';
    END
    ELSE
    BEGIN
        DECLARE @Status VARCHAR(12), @Current VARCHAR(18), @OldSum CHAR(64);
        SELECT @Status = Status, @Current = CONVERT(VARCHAR(18), CAST(RowVer AS BINARY(8)), 1), @OldSum = Checksum
        FROM dbo.DbScripts WITH (UPDLOCK, HOLDLOCK) WHERE ScriptId = @ScriptId;

        IF @Status IS NULL
        BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'The script was not found.' AS Message, 0 AS ScriptId; RETURN; END
        IF @Status <> 'Draft'
        BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Only a draft can be changed. A fix of a published script is a new script.' AS Message, @ScriptId AS ScriptId; RETURN; END
        IF @RowVer IS NULL OR @RowVer <> @Current
        BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Someone else changed this script. Open it again.' AS Message, @ScriptId AS ScriptId; RETURN; END

        SET @Before = (SELECT @OldSum AS Checksum FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
        UPDATE dbo.DbScripts
        SET ScriptKey = @ScriptKey, Title = @Title, Description = NULLIF(@Description, N''), Body = @Body,
            Checksum = @Checksum, RunOrder = @RunOrder, UpdatedBy = @SavedBy, UpdatedAt = SYSUTCDATETIME()
        WHERE ScriptId = @ScriptId;
        SET @Action = N'script.edit';
    END

    DECLARE @EntityId NVARCHAR(60) = CAST(@ScriptId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @ScriptKey AS ScriptKey, @Title AS Title, @RunOrder AS RunOrder, @Checksum AS Checksum FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @Action, @EntityType = N'DbScript',
         @EntityId = @EntityId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Saved.' AS Message, @ScriptId AS ScriptId;
END
GO

/* A script file shipped with the API. @Baseline 1 (files up to 53): it is on every company database
   already, so it comes in Published and every company with a database is recorded as having it. */
CREATE OR ALTER PROCEDURE dbo.sp_DbScript_Import
    @ScriptKey   NVARCHAR(100),
    @Title       NVARCHAR(200),
    @Description NVARCHAR(2000) = NULL,
    @Body        NVARCHAR(MAX),
    @Checksum    CHAR(64),
    @RunOrder    INT,
    @Baseline    BIT,
    @SavedBy     INT,
    @Ip          NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRANSACTION;

    DECLARE @Existing CHAR(64), @ExistingId INT;
    SELECT @ExistingId = ScriptId, @Existing = Checksum FROM dbo.DbScripts WITH (UPDLOCK, HOLDLOCK) WHERE ScriptKey = @ScriptKey;
    IF @ExistingId IS NOT NULL
    BEGIN
        ROLLBACK;
        SELECT CAST(0 AS INT) AS Success,
               CASE WHEN @Existing = @Checksum THEN N'Already imported.'
                    ELSE N'Already imported, and the file has changed since. A published script is never changed: write the fix as a new script.' END AS Message,
               @ExistingId AS ScriptId;
        RETURN;
    END
    IF EXISTS (SELECT 1 FROM dbo.DbScripts WITH (UPDLOCK, HOLDLOCK) WHERE RunOrder = @RunOrder)
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Another script has this number.' AS Message, 0 AS ScriptId; RETURN; END

    INSERT dbo.DbScripts (ScriptKey, Title, Description, Body, Checksum, Status, Source, RunOrder, CreatedBy, PublishedBy, PublishedAt)
    VALUES (@ScriptKey, @Title, NULLIF(@Description, N''), @Body, @Checksum,
            CASE WHEN @Baseline = 1 THEN 'Published' ELSE 'Draft' END, 'File', @RunOrder, @SavedBy,
            CASE WHEN @Baseline = 1 THEN @SavedBy END, CASE WHEN @Baseline = 1 THEN SYSUTCDATETIME() END);
    DECLARE @ScriptId INT = SCOPE_IDENTITY();

    IF @Baseline = 1
        INSERT dbo.CompanyDbScripts (CompanyId, ScriptKey, Checksum, Via)
        SELECT tc.CompanyId, @ScriptKey, NULL, 'Baseline'
        FROM dbo.fn_DbScript_TargetCompanies() tc
        WHERE NOT EXISTS (SELECT 1 FROM dbo.CompanyDbScripts a WHERE a.CompanyId = tc.CompanyId AND a.ScriptKey = @ScriptKey);

    DECLARE @EntityId NVARCHAR(60) = CAST(@ScriptId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @ScriptKey AS ScriptKey, @Checksum AS Checksum, @Baseline AS Baseline FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'script.import', @EntityType = N'DbScript',
         @EntityId = @EntityId, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, CASE WHEN @Baseline = 1 THEN N'Imported as published (already on every database).' ELSE N'Imported as a draft.' END AS Message,
           @ScriptId AS ScriptId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_DbScript_Delete
    @ScriptId INT,
    @RowVer   VARCHAR(18),
    @SavedBy  INT,
    @Ip       NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;

    DECLARE @Status VARCHAR(12), @Current VARCHAR(18), @Key NVARCHAR(100);
    SELECT @Status = Status, @Current = CONVERT(VARCHAR(18), CAST(RowVer AS BINARY(8)), 1), @Key = ScriptKey
    FROM dbo.DbScripts WITH (UPDLOCK, HOLDLOCK) WHERE ScriptId = @ScriptId;

    IF @Status IS NULL
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'The script was not found.' AS Message; RETURN; END
    IF @Status <> 'Draft' OR EXISTS (SELECT 1 FROM dbo.DbScriptRuns WHERE ScriptId = @ScriptId)
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Only a draft that never ran can be deleted. Retire it instead.' AS Message; RETURN; END
    IF @RowVer IS NULL OR @RowVer <> @Current
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Someone else changed this script. Open it again.' AS Message; RETURN; END

    DELETE dbo.DbScripts WHERE ScriptId = @ScriptId;

    DECLARE @EntityId NVARCHAR(60) = CAST(@ScriptId AS NVARCHAR(60)),
            @Before NVARCHAR(MAX) = (SELECT @Key AS ScriptKey FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'script.delete', @EntityType = N'DbScript',
         @EntityId = @EntityId, @BeforeJson = @Before, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Deleted.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_DbScript_Publish
    @ScriptId INT,
    @RowVer   VARCHAR(18),
    @SavedBy  INT,
    @Ip       NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;

    DECLARE @Status VARCHAR(12), @Current VARCHAR(18), @Sum CHAR(64), @Key NVARCHAR(100);
    SELECT @Status = Status, @Current = CONVERT(VARCHAR(18), CAST(RowVer AS BINARY(8)), 1), @Sum = Checksum, @Key = ScriptKey
    FROM dbo.DbScripts WITH (UPDLOCK, HOLDLOCK) WHERE ScriptId = @ScriptId;

    IF @Status IS NULL
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'The script was not found.' AS Message; RETURN; END
    IF @Status <> 'Draft'
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Only a draft can be published.' AS Message; RETURN; END
    IF @RowVer IS NULL OR @RowVer <> @Current
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Someone else changed this script. Open it again.' AS Message; RETURN; END
    IF NOT EXISTS (
        SELECT 1 FROM dbo.DbScriptRuns r
        JOIN dbo.DbScriptRunTargets t ON t.RunId = r.RunId AND t.Status = 'Succeeded'
        JOIN dbo.Companies c ON c.CompanyId = t.CompanyId AND c.IsTestDatabase = 1
        WHERE r.ScriptId = @ScriptId AND r.Mode = 'Test' AND r.Checksum = @Sum)
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Run this version of the script on a test database first (Test run). It must succeed there.' AS Message; RETURN; END

    UPDATE dbo.DbScripts SET Status = 'Published', PublishedBy = @SavedBy, PublishedAt = SYSUTCDATETIME() WHERE ScriptId = @ScriptId;

    DECLARE @EntityId NVARCHAR(60) = CAST(@ScriptId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @Key AS ScriptKey, @Sum AS Checksum FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'script.publish', @EntityType = N'DbScript',
         @EntityId = @EntityId, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Published. Run it on the company databases next.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_DbScript_Retire
    @ScriptId INT,
    @Reason   NVARCHAR(400),
    @SavedBy  INT,
    @Ip       NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF LEN(LTRIM(RTRIM(ISNULL(@Reason, N'')))) = 0
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give the reason.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @Status VARCHAR(12), @Key NVARCHAR(100);
    SELECT @Status = Status, @Key = ScriptKey FROM dbo.DbScripts WITH (UPDLOCK, HOLDLOCK) WHERE ScriptId = @ScriptId;

    IF @Status IS NULL
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'The script was not found.' AS Message; RETURN; END
    IF @Status = 'Retired'
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Already retired.' AS Message; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.DbScriptRuns WHERE ScriptId = @ScriptId AND Status IN ('Queued', 'Running'))
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'A run of this script is not finished. Wait for it or stop it.' AS Message; RETURN; END

    UPDATE dbo.DbScripts SET Status = 'Retired', RetiredBy = @SavedBy, RetiredAt = SYSUTCDATETIME(), RetireReason = @Reason
    WHERE ScriptId = @ScriptId;

    DECLARE @EntityId NVARCHAR(60) = CAST(@ScriptId AS NVARCHAR(60)),
            @Before NVARCHAR(MAX) = (SELECT @Status AS Status FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @After NVARCHAR(MAX) = (SELECT @Key AS ScriptKey, @Reason AS Reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'script.retire', @EntityType = N'DbScript',
         @EntityId = @EntityId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Retired. It will not run again, also not on new databases.' AS Message;
END
GO

/* The companies a script can run on, with whether each has it, for the company picker. */
CREATE OR ALTER PROCEDURE dbo.sp_DbScript_Targets
    @ScriptId    INT,
    @PartnerId   INT           = NULL,
    @ModuleId    INT           = NULL,
    @PlanId      INT           = NULL,
    @Search      NVARCHAR(100) = NULL,
    @OnlyPending BIT           = 0,
    @OnlyTest    BIT           = 0
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Key NVARCHAR(100), @Sum CHAR(64);
    SELECT @Key = ScriptKey, @Sum = Checksum FROM dbo.DbScripts WHERE ScriptId = @ScriptId;
    DECLARE @Like NVARCHAR(102) = N'%' + NULLIF(LTRIM(RTRIM(@Search)), N'') + N'%';

    SELECT TOP (2000)
           c.CompanyId, c.CompanyName, c.CompanyCode, sp.PartnerName, c.IsTestDatabase, c.Status,
           CAST(CASE WHEN a.CompanyId IS NULL THEN 0 ELSE 1 END AS BIT) AS Applied,
           a.AppliedAt, a.Via,
           CAST(CASE WHEN a.Checksum IS NOT NULL AND a.Checksum <> @Sum THEN 1 ELSE 0 END AS BIT) AS OtherVersion,
           last.Status AS LastStatus, last.Message AS LastMessage, last.FinishedAt AS LastAt
    FROM dbo.fn_DbScript_TargetCompanies() tc
    JOIN dbo.Companies c ON c.CompanyId = tc.CompanyId
    LEFT JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    LEFT JOIN dbo.CompanyDbScripts a ON a.CompanyId = c.CompanyId AND a.ScriptKey = @Key
    OUTER APPLY (SELECT TOP 1 t.Status, t.Message, t.FinishedAt
                 FROM dbo.DbScriptRunTargets t JOIN dbo.DbScriptRuns r ON r.RunId = t.RunId AND r.ScriptId = @ScriptId
                 WHERE t.CompanyId = c.CompanyId ORDER BY t.RunId DESC) last
    WHERE (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
      AND (@ModuleId IS NULL OR EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s WHERE s.CompanyId = c.CompanyId AND s.ModuleId = @ModuleId AND s.State <> 'Cancelled'))
      AND (@PlanId IS NULL OR EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s WHERE s.CompanyId = c.CompanyId AND s.PlanId = @PlanId AND s.State <> 'Cancelled'))
      AND (@Like IS NULL OR c.CompanyName LIKE @Like OR c.CompanyCode LIKE @Like)
      AND (@OnlyPending = 0 OR a.CompanyId IS NULL)
      AND (@OnlyTest = 0 OR c.IsTestDatabase = 1)
    ORDER BY c.IsTestDatabase DESC, c.CompanyName;
END
GO

/* -----------------------------------------------------------------------------
   4. Runs
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_DbScriptRun_Create
    @ScriptId       INT,
    @Mode           VARCHAR(12),
    @CompanyIdsJson NVARCHAR(MAX) = NULL,     -- [1,2,3] for Test (one) and Selected
    @StopOnFailure  BIT = 1,
    @RequestedBy    INT,
    @Ip             NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @Mode NOT IN ('Test', 'Selected', 'AllPending')
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Choose how to run it.' AS Message, 0 AS RunId, 0 AS Targets; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @Status VARCHAR(12), @Sum CHAR(64), @Key NVARCHAR(100);
    SELECT @Status = Status, @Sum = Checksum, @Key = ScriptKey FROM dbo.DbScripts WITH (UPDLOCK, HOLDLOCK) WHERE ScriptId = @ScriptId;

    IF @Status IS NULL
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'The script was not found.' AS Message, 0 AS RunId, 0 AS Targets; RETURN; END
    IF @Status = 'Retired'
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'A retired script does not run.' AS Message, 0 AS RunId, 0 AS Targets; RETURN; END
    IF @Mode <> 'Test' AND @Status <> 'Published'
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Publish the script before running it on company databases.' AS Message, 0 AS RunId, 0 AS Targets; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.DbScriptRuns WITH (UPDLOCK, HOLDLOCK) WHERE ScriptId = @ScriptId AND Status IN ('Queued', 'Running'))
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'A run of this script is not finished yet.' AS Message, 0 AS RunId, 0 AS Targets; RETURN; END

    DECLARE @Chosen TABLE (CompanyId INT PRIMARY KEY);
    IF @Mode = 'AllPending'
        INSERT @Chosen (CompanyId)
        SELECT tc.CompanyId FROM dbo.fn_DbScript_TargetCompanies() tc
        WHERE NOT EXISTS (SELECT 1 FROM dbo.CompanyDbScripts a WHERE a.CompanyId = tc.CompanyId AND a.ScriptKey = @Key);
    ELSE
        INSERT @Chosen (CompanyId)
        SELECT DISTINCT tc.CompanyId
        FROM OPENJSON(ISNULL(@CompanyIdsJson, N'[]')) j
        JOIN dbo.fn_DbScript_TargetCompanies() tc ON tc.CompanyId = TRY_CAST(j.value AS INT);

    DECLARE @Count INT = (SELECT COUNT(*) FROM @Chosen);
    IF @Mode = 'Test' AND (@Count <> 1 OR NOT EXISTS (SELECT 1 FROM @Chosen ch JOIN dbo.Companies c ON c.CompanyId = ch.CompanyId AND c.IsTestDatabase = 1))
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Choose one company whose database is marked as a test database.' AS Message, 0 AS RunId, 0 AS Targets; RETURN; END
    IF @Count = 0
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, CASE WHEN @Mode = 'AllPending' THEN N'Every company database has this script already.' ELSE N'Choose at least one company with a database.' END AS Message, 0 AS RunId, 0 AS Targets; RETURN; END

    INSERT dbo.DbScriptRuns (ScriptId, Checksum, Mode, StopOnFailure, RequestedBy)
    VALUES (@ScriptId, @Sum, @Mode, @StopOnFailure, @RequestedBy);
    DECLARE @RunId INT = SCOPE_IDENTITY();

    INSERT dbo.DbScriptRunTargets (RunId, CompanyId) SELECT @RunId, CompanyId FROM @Chosen;

    DECLARE @EntityId NVARCHAR(60) = CAST(@ScriptId AS NVARCHAR(60)),
            @Action NVARCHAR(80) = CASE WHEN @Mode = 'Test' THEN N'script.test' ELSE N'script.run' END,
            @After NVARCHAR(MAX) = (SELECT @RunId AS RunId, @Key AS ScriptKey, @Mode AS Mode, @Count AS Databases, @StopOnFailure AS StopOnFailure,
                                           (SELECT CompanyId FROM @Chosen FOR JSON PATH) AS Companies FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    DECLARE @One INT = CASE WHEN @Count = 1 THEN (SELECT TOP 1 CompanyId FROM @Chosen) END;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @RequestedBy, @Action = @Action, @EntityType = N'DbScript',
         @EntityId = @EntityId, @CompanyId = @One, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Started.' AS Message, @RunId AS RunId, @Count AS Targets;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_DbScriptRun_Stop
    @RunId   INT,
    @SavedBy INT,
    @Ip      NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    DECLARE @Status VARCHAR(10), @ScriptId INT;
    SELECT @Status = Status, @ScriptId = ScriptId FROM dbo.DbScriptRuns WITH (UPDLOCK, HOLDLOCK) WHERE RunId = @RunId;
    IF @Status IS NULL OR @Status NOT IN ('Queued', 'Running')
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'This run is not running.' AS Message; RETURN; END

    UPDATE dbo.DbScriptRuns SET StopRequested = 1 WHERE RunId = @RunId;
    IF @Status = 'Queued'
    BEGIN
        UPDATE dbo.DbScriptRunTargets SET Status = 'Skipped', Message = N'Stopped before it ran.', FinishedAt = SYSUTCDATETIME()
        WHERE RunId = @RunId AND Status = 'Queued';
        UPDATE dbo.DbScriptRuns SET Status = 'Stopped', FinishedAt = SYSUTCDATETIME() WHERE RunId = @RunId;
    END

    DECLARE @EntityId NVARCHAR(60) = CAST(@ScriptId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @RunId AS RunId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'script.stop', @EntityType = N'DbScript',
         @EntityId = @EntityId, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Stopping: the databases already started finish, no new one starts.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_DbScriptRun_Get
    @RunId INT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT r.RunId, r.ScriptId, s.ScriptKey, s.Title, s.Status AS ScriptStatus, r.Checksum,
           CAST(CASE WHEN r.Checksum = s.Checksum THEN 1 ELSE 0 END AS BIT) AS CurrentVersion,
           r.Mode, r.Status, r.StopOnFailure, r.StopRequested, r.RequestedAt, pu.FullName AS RequestedByName,
           r.StartedAt, r.FinishedAt,
           (SELECT COUNT(*) FROM dbo.DbScriptRunTargets t WHERE t.RunId = r.RunId) AS Total,
           (SELECT COUNT(*) FROM dbo.DbScriptRunTargets t WHERE t.RunId = r.RunId AND t.Status = 'Succeeded') AS Succeeded,
           (SELECT COUNT(*) FROM dbo.DbScriptRunTargets t WHERE t.RunId = r.RunId AND t.Status = 'Failed') AS Failed,
           (SELECT COUNT(*) FROM dbo.DbScriptRunTargets t WHERE t.RunId = r.RunId AND t.Status = 'Skipped') AS Skipped,
           (SELECT COUNT(*) FROM dbo.DbScriptRunTargets t WHERE t.RunId = r.RunId AND t.Status IN ('Queued', 'Running')) AS Waiting
    FROM dbo.DbScriptRuns r
    JOIN dbo.DbScripts s ON s.ScriptId = r.ScriptId
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = r.RequestedBy
    WHERE r.RunId = @RunId;

    SELECT t.RunTargetId, t.CompanyId, c.CompanyName, c.CompanyCode, c.IsTestDatabase, t.Status, t.StartedAt, t.FinishedAt,
           t.DurationMs, t.Message
    FROM dbo.DbScriptRunTargets t
    JOIN dbo.Companies c ON c.CompanyId = t.CompanyId
    WHERE t.RunId = @RunId
    ORDER BY CASE t.Status WHEN 'Failed' THEN 0 WHEN 'Running' THEN 1 WHEN 'Queued' THEN 2 WHEN 'Skipped' THEN 3 ELSE 4 END, c.CompanyName;
END
GO

/* -----------------------------------------------------------------------------
   5. The runner (EncryptzAPI DbScriptRunWorker)
   ----------------------------------------------------------------------------- */
/* The next run to work on: the oldest queued run, or a running one whose worker went quiet
   for 2 minutes (its unfinished databases are run again: scripts are safe to re-run). */
CREATE OR ALTER PROCEDURE dbo.sp_DbScriptRun_Claim
    @WorkerId UNIQUEIDENTIFIER
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;

    DECLARE @RunId INT;
    SELECT TOP 1 @RunId = RunId
    FROM dbo.DbScriptRuns WITH (UPDLOCK, READPAST)
    WHERE Status = 'Queued'
       OR (Status = 'Running' AND (HeartbeatAt IS NULL OR HeartbeatAt < DATEADD(MINUTE, -2, SYSUTCDATETIME())))
    ORDER BY RunId;

    IF @RunId IS NULL BEGIN COMMIT; RETURN; END

    UPDATE dbo.DbScriptRuns
    SET Status = 'Running', WorkerId = @WorkerId, HeartbeatAt = SYSUTCDATETIME(), StartedAt = ISNULL(StartedAt, SYSUTCDATETIME())
    WHERE RunId = @RunId;
    UPDATE dbo.DbScriptRunTargets SET Status = 'Queued', StartedAt = NULL WHERE RunId = @RunId AND Status = 'Running';
    COMMIT TRANSACTION;

    SELECT r.RunId, r.Mode, r.StopOnFailure, s.ScriptId, s.ScriptKey, r.Checksum, s.Body,
           CAST(CASE WHEN r.Checksum = s.Checksum THEN 1 ELSE 0 END AS BIT) AS SameVersion
    FROM dbo.DbScriptRuns r JOIN dbo.DbScripts s ON s.ScriptId = r.ScriptId
    WHERE r.RunId = @RunId;

    SELECT t.RunTargetId, t.CompanyId
    FROM dbo.DbScriptRunTargets t
    WHERE t.RunId = @RunId AND t.Status = 'Queued'
    ORDER BY t.RunTargetId;
END
GO

/* Before one database: still this worker's run and not stopped? Then the target is Running, and the
   company's database connection is returned (the password still encrypted). */
CREATE OR ALTER PROCEDURE dbo.sp_DbScriptRunTarget_Begin
    @RunTargetId INT,
    @WorkerId    UNIQUEIDENTIFIER
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;

    DECLARE @RunId INT, @CompanyId INT;
    SELECT @RunId = t.RunId, @CompanyId = t.CompanyId
    FROM dbo.DbScriptRunTargets t WITH (UPDLOCK, HOLDLOCK)
    JOIN dbo.DbScriptRuns r WITH (UPDLOCK, HOLDLOCK) ON r.RunId = t.RunId
    WHERE t.RunTargetId = @RunTargetId AND t.Status = 'Queued'
      AND r.Status = 'Running' AND r.WorkerId = @WorkerId AND r.StopRequested = 0;

    IF @RunId IS NULL BEGIN COMMIT; SELECT CAST(0 AS BIT) AS Go; RETURN; END

    UPDATE dbo.DbScriptRunTargets SET Status = 'Running', StartedAt = SYSUTCDATETIME() WHERE RunTargetId = @RunTargetId;
    UPDATE dbo.DbScriptRuns SET HeartbeatAt = SYSUTCDATETIME() WHERE RunId = @RunId;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Go, c.CompanyId, c.CompanyCode, c.ServerName, c.DatabaseName, c.DbUser, c.DbPasswordEnc, c.ExtraOptions
    FROM dbo.Companies c
    WHERE c.CompanyId = @CompanyId
      AND EXISTS (SELECT 1 FROM dbo.fn_DbScript_TargetCompanies() tc WHERE tc.CompanyId = c.CompanyId);
END
GO

/* After one database: its result. Succeeded, or Skipped because it had the script already,
   records that the company has the script. */
CREATE OR ALTER PROCEDURE dbo.sp_DbScriptRunTarget_Finish
    @RunTargetId   INT,
    @WorkerId      UNIQUEIDENTIFIER,
    @Status        VARCHAR(10),
    @Message       NVARCHAR(2000) = NULL,
    @DurationMs    INT            = NULL,
    @Applied       BIT            = 0,      -- the database has the script now (ran, or had it)
    @AppliedSum    CHAR(64)       = NULL    -- the checksum it has (NULL = baseline)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF @Status NOT IN ('Succeeded', 'Failed', 'Skipped') RETURN;
    BEGIN TRANSACTION;

    DECLARE @RunId INT, @CompanyId INT, @Key NVARCHAR(100);
    SELECT @RunId = t.RunId, @CompanyId = t.CompanyId, @Key = s.ScriptKey
    FROM dbo.DbScriptRunTargets t
    JOIN dbo.DbScriptRuns r ON r.RunId = t.RunId AND r.WorkerId = @WorkerId
    JOIN dbo.DbScripts s ON s.ScriptId = r.ScriptId
    WHERE t.RunTargetId = @RunTargetId AND t.Status = 'Running';

    IF @RunId IS NULL BEGIN COMMIT; RETURN; END

    UPDATE dbo.DbScriptRunTargets
    SET Status = @Status, Message = LEFT(@Message, 2000), DurationMs = @DurationMs, FinishedAt = SYSUTCDATETIME()
    WHERE RunTargetId = @RunTargetId;
    UPDATE dbo.DbScriptRuns SET HeartbeatAt = SYSUTCDATETIME() WHERE RunId = @RunId;

    IF @Applied = 1
        MERGE dbo.CompanyDbScripts AS a
        USING (SELECT @CompanyId AS CompanyId, @Key AS ScriptKey) AS s ON a.CompanyId = s.CompanyId AND a.ScriptKey = s.ScriptKey
        WHEN MATCHED THEN UPDATE SET Checksum = ISNULL(@AppliedSum, a.Checksum), AppliedAt = CASE WHEN @Status = 'Succeeded' THEN SYSUTCDATETIME() ELSE a.AppliedAt END
        WHEN NOT MATCHED THEN INSERT (CompanyId, ScriptKey, Checksum, Via) VALUES (@CompanyId, @Key, @AppliedSum, 'Runner');

    COMMIT TRANSACTION;
END
GO

/* The worker is still at it (every 30 seconds while a long script runs). */
CREATE OR ALTER PROCEDURE dbo.sp_DbScriptRun_Heartbeat
    @RunId    INT,
    @WorkerId UNIQUEIDENTIFIER
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.DbScriptRuns SET HeartbeatAt = SYSUTCDATETIME() WHERE RunId = @RunId AND WorkerId = @WorkerId AND Status = 'Running';
END
GO

/* The run is over (all done, stopped, or stopped after a failure): what did not start is Skipped. */
CREATE OR ALTER PROCEDURE dbo.sp_DbScriptRun_Finish
    @RunId    INT,
    @WorkerId UNIQUEIDENTIFIER,
    @Reason   NVARCHAR(200) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    DECLARE @Stop BIT;
    SELECT @Stop = StopRequested FROM dbo.DbScriptRuns WITH (UPDLOCK, HOLDLOCK) WHERE RunId = @RunId AND WorkerId = @WorkerId AND Status = 'Running';
    IF @Stop IS NULL BEGIN COMMIT; RETURN; END

    UPDATE dbo.DbScriptRunTargets
    SET Status = 'Skipped', FinishedAt = SYSUTCDATETIME(),
        Message = ISNULL(@Reason, CASE WHEN @Stop = 1 THEN N'Stopped before it ran.' ELSE N'Not run.' END)
    WHERE RunId = @RunId AND Status IN ('Queued', 'Running');

    UPDATE dbo.DbScriptRuns
    SET Status = CASE WHEN @Stop = 1 OR @Reason IS NOT NULL THEN 'Stopped' ELSE 'Done' END, FinishedAt = SYSUTCDATETIME(), HeartbeatAt = SYSUTCDATETIME()
    WHERE RunId = @RunId;
    COMMIT TRANSACTION;
END
GO

/* -----------------------------------------------------------------------------
   6. New company databases and test databases
   ----------------------------------------------------------------------------- */
/* What a new company database gets after the shipped files: every published script, in order. */
CREATE OR ALTER PROCEDURE dbo.sp_DbScripts_ForProvision
AS
BEGIN
    SET NOCOUNT ON;
    SELECT ScriptKey, Checksum, Body FROM dbo.DbScripts WHERE Status = 'Published' ORDER BY RunOrder;
END
GO

/* The scripts a new company database was built with: [{ "key": "...", "checksum": "..." }]. */
CREATE OR ALTER PROCEDURE dbo.sp_CompanyDbScripts_Record
    @CompanyId   INT,
    @ScriptsJson NVARCHAR(MAX)
AS
BEGIN
    SET NOCOUNT ON;
    MERGE dbo.CompanyDbScripts AS a
    USING (SELECT DISTINCT LEFT(j.[key], 100) AS ScriptKey, NULLIF(j.checksum, '') AS Checksum
           FROM OPENJSON(@ScriptsJson) WITH ([key] NVARCHAR(200), checksum CHAR(64)) j
           WHERE j.[key] IS NOT NULL) AS s
    ON a.CompanyId = @CompanyId AND a.ScriptKey = s.ScriptKey
    WHEN MATCHED AND a.Checksum IS NULL THEN UPDATE SET Checksum = s.Checksum
    WHEN NOT MATCHED THEN INSERT (CompanyId, ScriptKey, Checksum, Via) VALUES (@CompanyId, s.ScriptKey, s.Checksum, 'Provision');
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Company_SetTestDatabase
    @CompanyId INT,
    @IsTest    BIT,
    @SavedBy   INT,
    @Ip        NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    DECLARE @Old BIT;
    SELECT @Old = IsTestDatabase FROM dbo.Companies WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId;
    IF @Old IS NULL BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'The company was not found.' AS Message; RETURN; END

    UPDATE dbo.Companies SET IsTestDatabase = @IsTest WHERE CompanyId = @CompanyId;

    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @Before NVARCHAR(MAX) = (SELECT @Old AS IsTestDatabase FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @After NVARCHAR(MAX) = (SELECT @IsTest AS IsTestDatabase FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'tenant.testdatabase', @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success,
           CASE WHEN @IsTest = 1 THEN N'Marked as a test database: scripts can be tested on it.' ELSE N'No longer a test database.' END AS Message;
END
GO

SET NOEXEC OFF;
GO
PRINT '49_Db_Scripts.sql done.';
GO
