/* =============================================================================
   81_Db_Maintenance.sql   (SaaS main database)

   DB maintenance (platform console, 2026-12-13): bring the company databases up to
   date in one go, see every script run on every company, and maintenance tools.

   - An UPDATE runs every published script a chosen company does not have, in number
     order: one script run per script (the runner and run page already there), tied
     together by DbScriptRuns.UpdateId.
       * a run of an update is taken by the runner only when the update's earlier runs
         are finished, so on every company 54 runs before 55, 55 before 56;
       * a company where an earlier script of the update failed (or was not run) does
         not get the later ones: they are Skipped with "Not run: …". The other companies
         go on.
   - sp_DbMaintenance_Companies: each company with a database, the last script it has,
     how many published scripts it is behind, its last run and its open errors.
   - sp_DbMaintenance_Log: every script run on every company (paged).
   - sp_DbMaintenance_Connection / sp_DbMaintenance_ToolAudit: the tools (file sizes,
     reorganize / rebuild indexes, shrink) on one company database, with an audit row.

   Adds: table DbMaintenanceUpdates; column DbScriptRuns.UpdateId; procedures
   sp_DbMaintenance_Companies, sp_DbMaintenance_Start, sp_DbMaintenance_Updates,
   sp_DbMaintenance_Get, sp_DbMaintenance_Stop, sp_DbMaintenance_Log,
   sp_DbMaintenance_Connection, sp_DbMaintenance_ToolAudit; new versions of
   sp_DbScriptRun_Claim and sp_DbScriptRunTarget_Begin (runs of no update work as before).

   LIVE CLIENTS: nothing runs on a company database until a platform user starts an
   update. Nothing is dropped; existing runs keep working.

   Run in the SaaS main database AFTER 80_Db_Script_Numbers.sql.
   SAFE TO RE-RUN. Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.DbScripts') IS NULL OR COL_LENGTH('dbo.DbScripts', 'DraftKey') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (with dbo.DbScripts, after script 80) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Updates
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.DbMaintenanceUpdates') IS NULL
CREATE TABLE dbo.DbMaintenanceUpdates
(
    UpdateId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_DbMaintenanceUpdates PRIMARY KEY,
    Mode         VARCHAR(12)  NOT NULL CONSTRAINT CK_DbMaintenanceUpdates_Mode CHECK (Mode IN ('UpTo', 'Published', 'WithDrafts')),
    UpToNumber   INT          NULL,      -- Mode UpTo: the last script number run
    Companies    INT          NOT NULL CONSTRAINT DF_DbMaintenanceUpdates_Companies DEFAULT (0),
    RequestedBy  INT          NULL,
    RequestedAt  DATETIME2(0) NOT NULL CONSTRAINT DF_DbMaintenanceUpdates_At DEFAULT (SYSUTCDATETIME())
);
GO
IF COL_LENGTH('dbo.DbScriptRuns', 'UpdateId') IS NULL
    ALTER TABLE dbo.DbScriptRuns ADD UpdateId INT NULL CONSTRAINT FK_DbScriptRuns_Update REFERENCES dbo.DbMaintenanceUpdates (UpdateId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_DbScriptRuns_Update' AND object_id = OBJECT_ID('dbo.DbScriptRuns'))
    CREATE INDEX IX_DbScriptRuns_Update ON dbo.DbScriptRuns (UpdateId, RunId) WHERE UpdateId IS NOT NULL;
GO

/* -----------------------------------------------------------------------------
   2. The companies, and where each one stands
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_DbMaintenance_Companies
    @Search NVARCHAR(100) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Like NVARCHAR(102) = N'%' + NULLIF(LTRIM(RTRIM(@Search)), N'') + N'%';

    SELECT TOP (2000)
           c.CompanyId, c.CompanyName, c.CompanyCode, sp.PartnerName, c.IsTestDatabase, c.DatabaseName,
           lastScript.RunOrder AS LastNumber, lastScript.ScriptKey AS LastScriptKey,
           (SELECT COUNT(*) FROM dbo.DbScripts s
             WHERE s.Status = 'Published'
               AND NOT EXISTS (SELECT 1 FROM dbo.CompanyDbScripts a WHERE a.CompanyId = c.CompanyId AND a.ScriptKey = s.ScriptKey)) AS Behind,
           (SELECT MAX(t.FinishedAt) FROM dbo.DbScriptRunTargets t WHERE t.CompanyId = c.CompanyId) AS LastRunAt,
           (SELECT COUNT(*) FROM dbo.DbScripts s
             CROSS APPLY (SELECT TOP 1 t.Status FROM dbo.DbScriptRunTargets t JOIN dbo.DbScriptRuns r ON r.RunId = t.RunId
                          WHERE r.ScriptId = s.ScriptId AND t.CompanyId = c.CompanyId AND r.Mode <> 'Test' ORDER BY t.RunId DESC) lastRun
             WHERE s.Status = 'Published' AND lastRun.Status = 'Failed'
               AND NOT EXISTS (SELECT 1 FROM dbo.CompanyDbScripts a WHERE a.CompanyId = c.CompanyId AND a.ScriptKey = s.ScriptKey)) AS Errors
    FROM dbo.fn_DbScript_TargetCompanies() tc
    JOIN dbo.Companies c ON c.CompanyId = tc.CompanyId
    LEFT JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    OUTER APPLY (SELECT TOP 1 s.RunOrder, s.ScriptKey FROM dbo.CompanyDbScripts a JOIN dbo.DbScripts s ON s.ScriptKey = a.ScriptKey
                 WHERE a.CompanyId = c.CompanyId AND s.RunOrder > 0 ORDER BY s.RunOrder DESC) lastScript
    WHERE (@Like IS NULL OR c.CompanyName LIKE @Like OR c.CompanyCode LIKE @Like)
    ORDER BY c.IsTestDatabase DESC, c.CompanyName;
END
GO

/* -----------------------------------------------------------------------------
   3. Start, list, read and stop an update
   ----------------------------------------------------------------------------- */
/* Drafts to include are published by the API before this (each with its own checks). */
CREATE OR ALTER PROCEDURE dbo.sp_DbMaintenance_Start
    @Mode           VARCHAR(12),
    @UpToNumber     INT           = NULL,
    @CompanyIdsJson NVARCHAR(MAX),
    @RequestedBy    INT,
    @Ip             NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @Mode NOT IN ('UpTo', 'Published', 'WithDrafts')
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Choose what to run.' AS Message, 0 AS UpdateId, 0 AS Scripts, 0 AS Runs; RETURN; END
    IF @Mode = 'UpTo' AND ISNULL(@UpToNumber, 0) < 1
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Type the number of the last script to run.' AS Message, 0 AS UpdateId, 0 AS Scripts, 0 AS Runs; RETURN; END

    BEGIN TRANSACTION;

    IF EXISTS (SELECT 1 FROM dbo.DbScriptRuns WITH (UPDLOCK, HOLDLOCK) WHERE Status IN ('Queued', 'Running') AND Mode <> 'Test')
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'A run on the companies is not finished yet. Wait for it or stop it first.' AS Message, 0 AS UpdateId, 0 AS Scripts, 0 AS Runs; RETURN; END

    DECLARE @Chosen TABLE (CompanyId INT PRIMARY KEY);
    INSERT @Chosen (CompanyId)
    SELECT DISTINCT tc.CompanyId
    FROM OPENJSON(ISNULL(@CompanyIdsJson, N'[]')) j
    JOIN dbo.fn_DbScript_TargetCompanies() tc ON tc.CompanyId = TRY_CAST(j.value AS INT);
    DECLARE @CompanyCount INT = (SELECT COUNT(*) FROM @Chosen);
    IF @CompanyCount = 0
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Choose at least one company with a database.' AS Message, 0 AS UpdateId, 0 AS Scripts, 0 AS Runs; RETURN; END

    -- the published scripts at least one chosen company does not have, in number order
    DECLARE @Scripts TABLE (Seq INT IDENTITY(1,1) PRIMARY KEY, ScriptId INT, ScriptKey NVARCHAR(100), Checksum CHAR(64));
    INSERT @Scripts (ScriptId, ScriptKey, Checksum)
    SELECT s.ScriptId, s.ScriptKey, s.Checksum
    FROM dbo.DbScripts s WITH (UPDLOCK, HOLDLOCK)
    WHERE s.Status = 'Published' AND s.RunOrder > 0
      AND (@Mode <> 'UpTo' OR s.RunOrder <= @UpToNumber)
      AND EXISTS (SELECT 1 FROM @Chosen ch
                  WHERE NOT EXISTS (SELECT 1 FROM dbo.CompanyDbScripts a WHERE a.CompanyId = ch.CompanyId AND a.ScriptKey = s.ScriptKey))
    ORDER BY s.RunOrder;
    DECLARE @ScriptCount INT = (SELECT COUNT(*) FROM @Scripts);
    IF @ScriptCount = 0
    BEGIN ROLLBACK; SELECT CAST(1 AS INT) AS Success, N'Every chosen company is up to date: nothing to run.' AS Message, 0 AS UpdateId, 0 AS Scripts, 0 AS Runs; RETURN; END

    INSERT dbo.DbMaintenanceUpdates (Mode, UpToNumber, Companies, RequestedBy)
    VALUES (@Mode, CASE WHEN @Mode = 'UpTo' THEN @UpToNumber END, @CompanyCount, @RequestedBy);
    DECLARE @UpdateId INT = SCOPE_IDENTITY();

    DECLARE @Seq INT = 1, @ScriptId INT, @Key NVARCHAR(100), @Sum CHAR(64), @RunId INT, @Runs INT = 0;
    WHILE @Seq <= @ScriptCount
    BEGIN
        SELECT @ScriptId = ScriptId, @Key = ScriptKey, @Sum = Checksum FROM @Scripts WHERE Seq = @Seq;
        -- the company goes on with the next script only if this one works: stop on failure is per company, not per run
        INSERT dbo.DbScriptRuns (ScriptId, Checksum, Mode, StopOnFailure, RequestedBy, UpdateId)
        VALUES (@ScriptId, @Sum, 'Selected', 0, @RequestedBy, @UpdateId);
        SET @RunId = SCOPE_IDENTITY();
        INSERT dbo.DbScriptRunTargets (RunId, CompanyId)
        SELECT @RunId, ch.CompanyId FROM @Chosen ch
        WHERE NOT EXISTS (SELECT 1 FROM dbo.CompanyDbScripts a WHERE a.CompanyId = ch.CompanyId AND a.ScriptKey = @Key);
        SET @Runs += @@ROWCOUNT;
        SET @Seq += 1;
    END

    DECLARE @EntityId NVARCHAR(60) = CAST(@UpdateId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @UpdateId AS UpdateId, @Mode AS Mode, @UpToNumber AS UpToNumber, @CompanyCount AS Companies,
                                           (SELECT ScriptKey FROM @Scripts ORDER BY Seq FOR JSON PATH) AS Scripts,
                                           (SELECT CompanyId FROM @Chosen FOR JSON PATH) AS CompanyIds
                                    FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @RequestedBy, @Action = N'db.update', @EntityType = N'DbMaintenanceUpdate',
         @EntityId = @EntityId, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success,
           CONCAT(N'Started: ', @ScriptCount, CASE WHEN @ScriptCount = 1 THEN N' script' ELSE N' scripts' END, N' on ', @CompanyCount,
                  CASE WHEN @CompanyCount = 1 THEN N' company.' ELSE N' companies.' END) AS Message,
           @UpdateId AS UpdateId, @ScriptCount AS Scripts, @Runs AS Runs;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_DbMaintenance_Updates
AS
BEGIN
    SET NOCOUNT ON;
    SELECT TOP (30) u.UpdateId, u.Mode, u.UpToNumber, u.Companies, u.RequestedAt, pu.FullName AS RequestedByName,
           STUFF((SELECT N', ' + CAST(s.RunOrder AS NVARCHAR(12)) FROM dbo.DbScriptRuns r JOIN dbo.DbScripts s ON s.ScriptId = r.ScriptId
                  WHERE r.UpdateId = u.UpdateId ORDER BY r.RunId FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, N'') AS Numbers,
           (SELECT COUNT(*) FROM dbo.DbScriptRuns r WHERE r.UpdateId = u.UpdateId AND r.Status IN ('Queued', 'Running')) AS Active,
           (SELECT COUNT(*) FROM dbo.DbScriptRunTargets t JOIN dbo.DbScriptRuns r ON r.RunId = t.RunId WHERE r.UpdateId = u.UpdateId AND t.Status = 'Succeeded') AS Succeeded,
           (SELECT COUNT(*) FROM dbo.DbScriptRunTargets t JOIN dbo.DbScriptRuns r ON r.RunId = t.RunId WHERE r.UpdateId = u.UpdateId AND t.Status = 'Failed') AS Failed,
           (SELECT COUNT(*) FROM dbo.DbScriptRunTargets t JOIN dbo.DbScriptRuns r ON r.RunId = t.RunId WHERE r.UpdateId = u.UpdateId AND t.Status IN ('Queued', 'Running')) AS Waiting
    FROM dbo.DbMaintenanceUpdates u
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = u.RequestedBy
    ORDER BY u.UpdateId DESC;
END
GO

/* One update: its head, its scripts (runs) in order, and one cell per company and script. */
CREATE OR ALTER PROCEDURE dbo.sp_DbMaintenance_Get
    @UpdateId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT u.UpdateId, u.Mode, u.UpToNumber, u.Companies, u.RequestedAt, pu.FullName AS RequestedByName,
           (SELECT COUNT(*) FROM dbo.DbScriptRuns r WHERE r.UpdateId = u.UpdateId AND r.Status IN ('Queued', 'Running')) AS Active
    FROM dbo.DbMaintenanceUpdates u
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = u.RequestedBy
    WHERE u.UpdateId = @UpdateId;

    SELECT r.RunId, r.ScriptId, s.ScriptKey, s.RunOrder, s.Title, r.Status
    FROM dbo.DbScriptRuns r JOIN dbo.DbScripts s ON s.ScriptId = r.ScriptId
    WHERE r.UpdateId = @UpdateId
    ORDER BY r.RunId;

    SELECT t.RunId, t.CompanyId, c.CompanyName, c.CompanyCode, c.IsTestDatabase, t.Status, t.Message, t.DurationMs, t.FinishedAt
    FROM dbo.DbScriptRunTargets t
    JOIN dbo.DbScriptRuns r ON r.RunId = t.RunId AND r.UpdateId = @UpdateId
    JOIN dbo.Companies c ON c.CompanyId = t.CompanyId
    ORDER BY c.CompanyName, t.RunId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_DbMaintenance_Stop
    @UpdateId INT,
    @SavedBy  INT,
    @Ip       NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    IF NOT EXISTS (SELECT 1 FROM dbo.DbScriptRuns WITH (UPDLOCK, HOLDLOCK) WHERE UpdateId = @UpdateId AND Status IN ('Queued', 'Running'))
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'This update is not running.' AS Message; RETURN; END

    UPDATE dbo.DbScriptRuns SET StopRequested = 1 WHERE UpdateId = @UpdateId AND Status IN ('Queued', 'Running');
    UPDATE t SET Status = 'Skipped', Message = N'Stopped before it ran.', FinishedAt = SYSUTCDATETIME()
    FROM dbo.DbScriptRunTargets t JOIN dbo.DbScriptRuns r ON r.RunId = t.RunId
    WHERE r.UpdateId = @UpdateId AND r.Status = 'Queued' AND t.Status = 'Queued';
    UPDATE dbo.DbScriptRuns SET Status = 'Stopped', FinishedAt = SYSUTCDATETIME() WHERE UpdateId = @UpdateId AND Status = 'Queued';

    DECLARE @EntityId NVARCHAR(60) = CAST(@UpdateId AS NVARCHAR(60));
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'db.update.stop', @EntityType = N'DbMaintenanceUpdate',
         @EntityId = @EntityId, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Stopping: the databases already started finish, no new one starts.' AS Message;
END
GO

/* -----------------------------------------------------------------------------
   4. Execution log: every script run on every company (newest first, paged)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_DbMaintenance_Log
    @CompanyId INT           = NULL,
    @Status    VARCHAR(10)   = NULL,     -- Succeeded, Failed, Skipped; NULL = all
    @Search    NVARCHAR(100) = NULL,     -- script number or part of the key
    @Page      INT           = 1,
    @PerPage   INT           = 50
AS
BEGIN
    SET NOCOUNT ON;
    IF @Page < 1 SET @Page = 1;
    IF @PerPage NOT BETWEEN 10 AND 200 SET @PerPage = 50;
    DECLARE @Text NVARCHAR(100) = NULLIF(LTRIM(RTRIM(@Search)), N'');
    DECLARE @Like NVARCHAR(102) = N'%' + @Text + N'%', @No INT = TRY_CAST(@Text AS INT);

    ;WITH rows AS
    (
        SELECT t.RunTargetId, t.RunId, r.UpdateId, r.Mode, t.CompanyId, c.CompanyName, c.CompanyCode, s.ScriptId, s.ScriptKey, s.RunOrder,
               t.Status, t.Message, t.DurationMs, ISNULL(t.FinishedAt, t.StartedAt) AS At, pu.FullName AS ByName
        FROM dbo.DbScriptRunTargets t
        JOIN dbo.DbScriptRuns r ON r.RunId = t.RunId
        JOIN dbo.DbScripts s ON s.ScriptId = r.ScriptId
        JOIN dbo.Companies c ON c.CompanyId = t.CompanyId
        LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = r.RequestedBy
        WHERE (@CompanyId IS NULL OR t.CompanyId = @CompanyId)
          AND (@Status IS NULL OR t.Status = @Status)
          AND (@Text IS NULL OR s.ScriptKey LIKE @Like OR (@No IS NOT NULL AND s.RunOrder = @No))
    )
    SELECT *, COUNT(*) OVER () AS Total
    FROM rows
    ORDER BY RunTargetId DESC
    OFFSET (@Page - 1) * @PerPage ROWS FETCH NEXT @PerPage ROWS ONLY;
END
GO

/* -----------------------------------------------------------------------------
   5. Tools on one company database
   ----------------------------------------------------------------------------- */
/* The company's own database connection (the password still encrypted), only for a company scripts run on. */
CREATE OR ALTER PROCEDURE dbo.sp_DbMaintenance_Connection
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.CompanyId, c.CompanyName, c.CompanyCode, c.ServerName, c.DatabaseName, c.DbUser, c.DbPasswordEnc, c.ExtraOptions
    FROM dbo.Companies c
    WHERE c.CompanyId = @CompanyId
      AND EXISTS (SELECT 1 FROM dbo.fn_DbScript_TargetCompanies() tc WHERE tc.CompanyId = c.CompanyId);
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_DbMaintenance_ToolAudit
    @CompanyId INT,
    @Tool      NVARCHAR(40),
    @Success   BIT,
    @Message   NVARCHAR(1000) = NULL,
    @SavedBy   INT,
    @Ip        NVARCHAR(45)   = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Action NVARCHAR(80) = LEFT(N'db.tool.' + @Tool, 80),
            @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @Tool AS Tool, @Success AS Success, LEFT(@Message, 1000) AS Message FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @Action, @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @AfterJson = @After, @Ip = @Ip;
END
GO

/* -----------------------------------------------------------------------------
   6. The runner: an update's runs one after the other; a company stops at its first failure
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_DbScriptRun_Claim
    @WorkerId UNIQUEIDENTIFIER
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;

    DECLARE @RunId INT;
    SELECT TOP 1 @RunId = r.RunId
    FROM dbo.DbScriptRuns r WITH (UPDLOCK, READPAST)
    WHERE (r.Status = 'Queued'
           OR (r.Status = 'Running' AND (r.HeartbeatAt IS NULL OR r.HeartbeatAt < DATEADD(MINUTE, -2, SYSUTCDATETIME()))))
      -- a run of an update waits until the update's earlier runs are finished
      AND (r.UpdateId IS NULL
           OR NOT EXISTS (SELECT 1 FROM dbo.DbScriptRuns e WITH (READCOMMITTEDLOCK)
                          WHERE e.UpdateId = r.UpdateId AND e.RunId < r.RunId AND e.Status IN ('Queued', 'Running')))
    ORDER BY r.RunId;

    IF @RunId IS NULL BEGIN COMMIT; RETURN; END

    UPDATE dbo.DbScriptRuns
    SET Status = 'Running', WorkerId = @WorkerId, HeartbeatAt = SYSUTCDATETIME(), StartedAt = ISNULL(StartedAt, SYSUTCDATETIME())
    WHERE RunId = @RunId;
    UPDATE dbo.DbScriptRunTargets SET Status = 'Queued', StartedAt = NULL WHERE RunId = @RunId AND Status = 'Running';
    COMMIT TRANSACTION;

    SELECT r.RunId, r.Mode, r.StopOnFailure, s.ScriptId, s.ScriptKey, r.Checksum, s.Body,
           CAST(CASE WHEN r.Checksum = s.Checksum THEN 1 ELSE 0 END AS BIT) AS SameVersion,
           s.DraftKey
    FROM dbo.DbScriptRuns r JOIN dbo.DbScripts s ON s.ScriptId = r.ScriptId
    WHERE r.RunId = @RunId;

    SELECT t.RunTargetId, t.CompanyId
    FROM dbo.DbScriptRunTargets t
    WHERE t.RunId = @RunId AND t.Status = 'Queued'
    ORDER BY t.RunTargetId;
END
GO

/* Before one database: still this worker's run and not stopped? In an update, a company whose
   earlier script failed or was not run does not get this one (Skipped, Go = 0). */
CREATE OR ALTER PROCEDURE dbo.sp_DbScriptRunTarget_Begin
    @RunTargetId INT,
    @WorkerId    UNIQUEIDENTIFIER
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;

    DECLARE @RunId INT, @CompanyId INT, @UpdateId INT;
    SELECT @RunId = t.RunId, @CompanyId = t.CompanyId, @UpdateId = r.UpdateId
    FROM dbo.DbScriptRunTargets t WITH (UPDLOCK, HOLDLOCK)
    JOIN dbo.DbScriptRuns r WITH (UPDLOCK, HOLDLOCK) ON r.RunId = t.RunId
    WHERE t.RunTargetId = @RunTargetId AND t.Status = 'Queued'
      AND r.Status = 'Running' AND r.WorkerId = @WorkerId AND r.StopRequested = 0;

    IF @RunId IS NULL BEGIN COMMIT; SELECT CAST(0 AS BIT) AS Go; RETURN; END

    IF @UpdateId IS NOT NULL
    BEGIN
        DECLARE @Blocker NVARCHAR(100);
        SELECT TOP 1 @Blocker = s.ScriptKey
        FROM dbo.DbScriptRunTargets e
        JOIN dbo.DbScriptRuns er ON er.RunId = e.RunId AND er.UpdateId = @UpdateId AND er.RunId < @RunId
        JOIN dbo.DbScripts s ON s.ScriptId = er.ScriptId
        WHERE e.CompanyId = @CompanyId
          AND (e.Status = 'Failed'
               OR (e.Status = 'Skipped' AND NOT EXISTS (SELECT 1 FROM dbo.CompanyDbScripts a WHERE a.CompanyId = @CompanyId AND a.ScriptKey = s.ScriptKey)))
        ORDER BY er.RunId;

        IF @Blocker IS NOT NULL
        BEGIN
            UPDATE dbo.DbScriptRunTargets
            SET Status = 'Skipped', FinishedAt = SYSUTCDATETIME(), Message = LEFT(CONCAT(N'Not run: ', @Blocker, N' did not succeed on this company.'), 2000)
            WHERE RunTargetId = @RunTargetId;
            COMMIT;
            SELECT CAST(0 AS BIT) AS Go;
            RETURN;
        END
    END

    UPDATE dbo.DbScriptRunTargets SET Status = 'Running', StartedAt = SYSUTCDATETIME() WHERE RunTargetId = @RunTargetId;
    UPDATE dbo.DbScriptRuns SET HeartbeatAt = SYSUTCDATETIME() WHERE RunId = @RunId;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Go, c.CompanyId, c.CompanyCode, c.ServerName, c.DatabaseName, c.DbUser, c.DbPasswordEnc, c.ExtraOptions
    FROM dbo.Companies c
    WHERE c.CompanyId = @CompanyId
      AND EXISTS (SELECT 1 FROM dbo.fn_DbScript_TargetCompanies() tc WHERE tc.CompanyId = c.CompanyId);
END
GO

PRINT '81_Db_Maintenance.sql applied.';
GO
SET NOEXEC OFF;
GO
