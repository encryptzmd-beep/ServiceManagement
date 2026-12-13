/* =============================================================================
   80_Db_Script_Numbers.sql   (SaaS main database)

   Company scripts (platform console), 2026-12-13: a script written in the console
   gets its number when it is PUBLISHED, not when the draft is made. The number is
   the next free one (after every published script and every shipped file), so a
   draft published late still runs after everything the companies already have, on
   old and new company databases alike.

   - A draft written in the console has no number: its RunOrder is a place-holder
     below zero and its key is Draft_<ScriptId> until it is published.
   - sp_DbScript_Publish gives the number and the key (57_Customer_Notes), keeps the
     draft key in the new column DraftKey, and moves what the test databases
     recorded under the draft key to the new key (they are not run there again).
   - sp_DbScript_Delete: a draft can be deleted after test runs too (with its test
     runs), not while a run is going on.
   - sp_DbScriptRun_Claim also returns DraftKey (the runner takes a database that
     ran the draft with the same text as having the script).
   - sp_DbScripts_List: drafts first, then the newest number.
   Shipped files keep the number of their file name.

   Adds: column DbScripts.DraftKey; new versions of sp_DbScript_Save,
   sp_DbScript_Publish, sp_DbScript_Delete, sp_DbScriptRun_Claim, sp_DbScripts_List.
   Changes data: drafts written in the console (not published yet) lose their number.

   LIVE CLIENTS: no company database is touched; published scripts keep their number
   and key. Nothing is dropped.

   Run in the SaaS main database AFTER 79_Platform_Tenant_Counts.sql.
   SAFE TO RE-RUN. Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.DbScripts') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (with dbo.DbScripts) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

IF COL_LENGTH('dbo.DbScripts', 'DraftKey') IS NULL
    ALTER TABLE dbo.DbScripts ADD DraftKey NVARCHAR(100) NULL;
GO

/* Drafts written in the console before this script: their number goes (it is given at publish). */
DECLARE @Below INT = (SELECT CASE WHEN MIN(RunOrder) < 0 THEN MIN(RunOrder) ELSE 0 END FROM dbo.DbScripts);
;WITH d AS (
    SELECT RunOrder, ROW_NUMBER() OVER (ORDER BY ScriptId) AS n
    FROM dbo.DbScripts
    WHERE Status = 'Draft' AND Source = 'Console' AND RunOrder > 0)
UPDATE d SET RunOrder = @Below - n;
GO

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
           (SELECT TOP 1 r.Status FROM dbo.DbScriptRuns r WHERE r.ScriptId = s.ScriptId ORDER BY r.RunId DESC) AS LastRunStatus,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.DbScriptRuns r WHERE r.ScriptId = s.ScriptId AND r.Status IN ('Queued', 'Running'))
                THEN 1 ELSE 0 END AS BIT) AS Running
    FROM dbo.DbScripts s
    CROSS APPLY (SELECT COUNT(*) AS Applied FROM dbo.CompanyDbScripts a
                 JOIN dbo.fn_DbScript_TargetCompanies() tc ON tc.CompanyId = a.CompanyId
                 WHERE a.ScriptKey = s.ScriptKey) applied
    ORDER BY CASE WHEN s.Status = 'Draft' THEN 0 ELSE 1 END, s.RunOrder DESC, s.ScriptId DESC;
END
GO

/* A new draft (@ScriptId 0) or a change of a draft: title, description and text. A new draft written
   in the console has no number yet (place-holder below zero) and the key Draft_<ScriptId>. The key and
   number of a shipped file never change. @ScriptKey and @RunOrder are no longer read. */
CREATE OR ALTER PROCEDURE dbo.sp_DbScript_Save
    @ScriptId    INT,
    @ScriptKey   NVARCHAR(100) = NULL,
    @Title       NVARCHAR(200),
    @Description NVARCHAR(2000) = NULL,
    @Body        NVARCHAR(MAX),
    @Checksum    CHAR(64),
    @RunOrder    INT          = NULL,
    @RowVer      VARCHAR(18)  = NULL,
    @SavedBy     INT,
    @Ip          NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @ScriptId = ISNULL(@ScriptId, 0);

    IF LEN(ISNULL(@Title, N'')) = 0 OR LEN(ISNULL(@Body, N'')) = 0
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give the title and the script.' AS Message, 0 AS ScriptId; RETURN; END

    BEGIN TRANSACTION;

    DECLARE @Before NVARCHAR(MAX), @Action NVARCHAR(80), @Key NVARCHAR(100);
    IF @ScriptId = 0
    BEGIN
        DECLARE @Place INT = (SELECT CASE WHEN MIN(RunOrder) < 0 THEN MIN(RunOrder) ELSE 0 END - 1
                              FROM dbo.DbScripts WITH (UPDLOCK, HOLDLOCK));
        SET @Key = N'Draft_' + CONVERT(NVARCHAR(36), NEWID());
        INSERT dbo.DbScripts (ScriptKey, Title, Description, Body, Checksum, Status, Source, RunOrder, CreatedBy)
        VALUES (@Key, @Title, NULLIF(@Description, N''), @Body, @Checksum, 'Draft', 'Console', @Place, @SavedBy);
        SET @ScriptId = SCOPE_IDENTITY();
        SET @Key = N'Draft_' + CAST(@ScriptId AS NVARCHAR(12));
        UPDATE dbo.DbScripts SET ScriptKey = @Key WHERE ScriptId = @ScriptId;
        SET @Action = N'script.create';
    END
    ELSE
    BEGIN
        DECLARE @Status VARCHAR(12), @Current VARCHAR(18), @OldSum CHAR(64);
        SELECT @Status = Status, @Current = CONVERT(VARCHAR(18), CAST(RowVer AS BINARY(8)), 1), @OldSum = Checksum, @Key = ScriptKey
        FROM dbo.DbScripts WITH (UPDLOCK, HOLDLOCK) WHERE ScriptId = @ScriptId;

        IF @Status IS NULL
        BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'The script was not found.' AS Message, 0 AS ScriptId; RETURN; END
        IF @Status <> 'Draft'
        BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Only a draft can be changed. A fix of a published script is a new script.' AS Message, @ScriptId AS ScriptId; RETURN; END
        IF @RowVer IS NULL OR @RowVer <> @Current
        BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Someone else changed this script. Open it again.' AS Message, @ScriptId AS ScriptId; RETURN; END

        SET @Before = (SELECT @OldSum AS Checksum FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
        UPDATE dbo.DbScripts
        SET Title = @Title, Description = NULLIF(@Description, N''), Body = @Body,
            Checksum = @Checksum, UpdatedBy = @SavedBy, UpdatedAt = SYSUTCDATETIME()
        WHERE ScriptId = @ScriptId;
        SET @Action = N'script.edit';
    END

    DECLARE @EntityId NVARCHAR(60) = CAST(@ScriptId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @Key AS ScriptKey, @Title AS Title, @Checksum AS Checksum FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @Action, @EntityType = N'DbScript',
         @EntityId = @EntityId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Saved.' AS Message, @ScriptId AS ScriptId;
END
GO

/* Publish a tested draft. A draft written in the console gets its number now: one more than every
   published or shipped number (@MinNumber, from the API: one more than the highest shipped file),
   and the key <number>_<@Slug>. What the test databases recorded under the draft key moves to the
   new key. A shipped file keeps its number and key. */
CREATE OR ALTER PROCEDURE dbo.sp_DbScript_Publish
    @ScriptId  INT,
    @RowVer    VARCHAR(18),
    @SavedBy   INT,
    @Ip        NVARCHAR(45)  = NULL,
    @Slug      NVARCHAR(90)  = NULL,
    @MinNumber INT           = 10
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;

    DECLARE @Status VARCHAR(12), @Current VARCHAR(18), @Sum CHAR(64), @Key NVARCHAR(100), @Source VARCHAR(10), @No INT;
    SELECT @Status = Status, @Current = CONVERT(VARCHAR(18), CAST(RowVer AS BINARY(8)), 1), @Sum = Checksum, @Key = ScriptKey,
           @Source = Source, @No = RunOrder
    FROM dbo.DbScripts WITH (UPDLOCK, HOLDLOCK) WHERE ScriptId = @ScriptId;

    IF @Status IS NULL
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'The script was not found.' AS Message, 0 AS ScriptId; RETURN; END
    IF @Status <> 'Draft'
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Only a draft can be published.' AS Message, 0 AS ScriptId; RETURN; END
    IF @RowVer IS NULL OR @RowVer <> @Current
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Someone else changed this script. Open it again.' AS Message, 0 AS ScriptId; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.DbScriptRuns WHERE ScriptId = @ScriptId AND Status IN ('Queued', 'Running'))
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'A test run of this script is not finished yet.' AS Message, 0 AS ScriptId; RETURN; END
    IF NOT EXISTS (
        SELECT 1 FROM dbo.DbScriptRuns r
        JOIN dbo.DbScriptRunTargets t ON t.RunId = r.RunId AND t.Status = 'Succeeded'
        JOIN dbo.Companies c ON c.CompanyId = t.CompanyId AND c.IsTestDatabase = 1
        WHERE r.ScriptId = @ScriptId AND r.Mode = 'Test' AND r.Checksum = @Sum)
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Run this version of the script on a test database first (Test run). It must succeed there.' AS Message, 0 AS ScriptId; RETURN; END

    DECLARE @NewKey NVARCHAR(100) = @Key;
    IF @Source = 'Console'
    BEGIN
        -- every number is read under the table lock: two publishes at once cannot take the same number
        DECLARE @Highest INT = (SELECT ISNULL(MAX(RunOrder), 0) FROM dbo.DbScripts WITH (TABLOCKX, HOLDLOCK) WHERE RunOrder > 0);
        SET @No = CASE WHEN @Highest + 1 > ISNULL(@MinNumber, 10) THEN @Highest + 1 ELSE ISNULL(@MinNumber, 10) END;
        IF @No < 10 SET @No = 10;
        SET @NewKey = CAST(@No AS NVARCHAR(12)) + N'_' + ISNULL(NULLIF(LTRIM(RTRIM(@Slug)), N''), N'Script');
        IF EXISTS (SELECT 1 FROM dbo.DbScripts WHERE ScriptKey = @NewKey AND ScriptId <> @ScriptId)
        BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Another script has the key ' + @NewKey + N'. Change the title and try again.' AS Message, 0 AS ScriptId; RETURN; END

        UPDATE dbo.DbScripts SET RunOrder = @No, ScriptKey = @NewKey, DraftKey = @Key WHERE ScriptId = @ScriptId;
        -- the test databases ran it under the draft key: they have it under the new key
        UPDATE a SET ScriptKey = @NewKey
        FROM dbo.CompanyDbScripts a
        WHERE a.ScriptKey = @Key
          AND NOT EXISTS (SELECT 1 FROM dbo.CompanyDbScripts b WHERE b.CompanyId = a.CompanyId AND b.ScriptKey = @NewKey);
    END

    UPDATE dbo.DbScripts SET Status = 'Published', PublishedBy = @SavedBy, PublishedAt = SYSUTCDATETIME() WHERE ScriptId = @ScriptId;

    DECLARE @EntityId NVARCHAR(60) = CAST(@ScriptId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @NewKey AS ScriptKey, @No AS RunOrder, @Key AS DraftKey, @Sum AS Checksum FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'script.publish', @EntityType = N'DbScript',
         @EntityId = @EntityId, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success,
           N'Published as ' + CAST(@No AS NVARCHAR(12)) + N' (' + @NewKey + N'). Run it on the company databases next.' AS Message,
           @ScriptId AS ScriptId, @No AS RunOrder, @NewKey AS ScriptKey;
END
GO

/* Delete a draft, with its test runs. Not a published script (retire it), not while a run goes on. */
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

    DECLARE @Status VARCHAR(12), @Current VARCHAR(18), @Key NVARCHAR(100), @Title NVARCHAR(200);
    SELECT @Status = Status, @Current = CONVERT(VARCHAR(18), CAST(RowVer AS BINARY(8)), 1), @Key = ScriptKey, @Title = Title
    FROM dbo.DbScripts WITH (UPDLOCK, HOLDLOCK) WHERE ScriptId = @ScriptId;

    IF @Status IS NULL
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'The script was not found.' AS Message; RETURN; END
    IF @Status <> 'Draft'
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Only a draft can be deleted. Retire a published script instead.' AS Message; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.DbScriptRuns WHERE ScriptId = @ScriptId AND (Mode <> 'Test' OR Status IN ('Queued', 'Running')))
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'A test run of this draft is not finished yet. Delete it when the run is done.' AS Message; RETURN; END
    IF @RowVer IS NULL OR @RowVer <> @Current
    BEGIN ROLLBACK; SELECT CAST(0 AS INT) AS Success, N'Someone else changed this script. Open it again.' AS Message; RETURN; END

    DECLARE @Runs INT = (SELECT COUNT(*) FROM dbo.DbScriptRuns WHERE ScriptId = @ScriptId);
    DELETE t FROM dbo.DbScriptRunTargets t JOIN dbo.DbScriptRuns r ON r.RunId = t.RunId WHERE r.ScriptId = @ScriptId;
    DELETE dbo.DbScriptRuns WHERE ScriptId = @ScriptId;
    -- only test databases ran a draft
    DELETE a FROM dbo.CompanyDbScripts a JOIN dbo.Companies c ON c.CompanyId = a.CompanyId AND c.IsTestDatabase = 1
    WHERE a.ScriptKey = @Key;
    DELETE dbo.DbScripts WHERE ScriptId = @ScriptId;

    DECLARE @EntityId NVARCHAR(60) = CAST(@ScriptId AS NVARCHAR(60)),
            @Before NVARCHAR(MAX) = (SELECT @Key AS ScriptKey, @Title AS Title, @Runs AS TestRuns FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'script.delete', @EntityType = N'DbScript',
         @EntityId = @EntityId, @BeforeJson = @Before, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Draft deleted.' AS Message;
END
GO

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

PRINT '80_Db_Script_Numbers.sql applied.';
GO
SET NOEXEC OFF;
GO
