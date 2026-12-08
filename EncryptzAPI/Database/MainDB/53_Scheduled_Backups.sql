/* =============================================================================
   MainDB · 53 · Scheduled backups and restore of company databases
   -----------------------------------------------------------------------------
   SaaS plan, Phase 7 (docs/SaaS-Platform-Plan.md): scheduled backups and restore.

   ADDS
     TenantBackups + Tier        Daily, Weekly or Monthly (scheduled backups; kept 7, 4 and 3)
                   + CopyPath    where the copy off the database server went, CopiedAt, CopyError
                   + Error       why a backup failed (Verified = 0)
     Companies + BackupRequestedAt, BackupWorkerId, BackupClaimedAt
                                 "Back up now" and the API worker that is backing it up
     TenantRestores              a backup restored into a NEW database next to the live one; the
                                 company is moved onto it only by a separate, confirmed step
     PlatformSettings            ScheduledBackups (0 = off), BackupHour (2, India time),
                                 BackupCopyFolder (empty = no copy), BackupKeepDaily / Weekly /
                                 Monthly (7 / 4 / 3)
     procedures                  claim and save a backup, its copy, the backups past their tier,
                                 the databases without a good backup in 26 hours, back up now, the
                                 schedule, and request / claim / finish / swap / discard a restore
   CHANGES
     sp_TenantBackups_Expired    leaves scheduled backups to their tiers (only delete and manual
                                 backups follow TenantBackupRetentionDays)

   LIVE CLIENTS: nothing happens until ScheduledBackups is set to 1 in the console. A backup is
   COPY_ONLY (the server's own backup chain is not touched). A restore never touches the live
   database: it creates another one, and the company moves only when a platform user confirms.

   Run in the SaaS main database AFTER 52_Tenant_Usage.sql. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.TenantUsageDaily') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 52_Tenant_Usage.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Columns, tables and settings
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('dbo.TenantBackups', 'Tier') IS NULL      ALTER TABLE dbo.TenantBackups ADD Tier NVARCHAR(10) NULL;
IF COL_LENGTH('dbo.TenantBackups', 'CopyPath') IS NULL  ALTER TABLE dbo.TenantBackups ADD CopyPath NVARCHAR(600) NULL;
IF COL_LENGTH('dbo.TenantBackups', 'CopiedAt') IS NULL  ALTER TABLE dbo.TenantBackups ADD CopiedAt DATETIME2(0) NULL;
IF COL_LENGTH('dbo.TenantBackups', 'CopyError') IS NULL ALTER TABLE dbo.TenantBackups ADD CopyError NVARCHAR(400) NULL;
IF COL_LENGTH('dbo.TenantBackups', 'Error') IS NULL     ALTER TABLE dbo.TenantBackups ADD Error NVARCHAR(1000) NULL;
IF COL_LENGTH('dbo.Companies', 'BackupRequestedAt') IS NULL ALTER TABLE dbo.Companies ADD BackupRequestedAt DATETIME2(0) NULL;
IF COL_LENGTH('dbo.Companies', 'BackupWorkerId') IS NULL    ALTER TABLE dbo.Companies ADD BackupWorkerId UNIQUEIDENTIFIER NULL;
IF COL_LENGTH('dbo.Companies', 'BackupClaimedAt') IS NULL   ALTER TABLE dbo.Companies ADD BackupClaimedAt DATETIME2(0) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_TenantBackups_Reason' AND object_id = OBJECT_ID('dbo.TenantBackups'))
    CREATE INDEX IX_TenantBackups_Reason ON dbo.TenantBackups (CompanyId, Reason, StartedAt) INCLUDE (Verified, Tier, RemovedAt);
GO

IF OBJECT_ID('dbo.TenantRestores') IS NULL
CREATE TABLE dbo.TenantRestores
(
    RestoreId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_TenantRestores PRIMARY KEY,
    CompanyId        INT              NOT NULL CONSTRAINT FK_TenantRestores_Company REFERENCES dbo.Companies(CompanyId),
    TenantBackupId   INT              NOT NULL CONSTRAINT FK_TenantRestores_Backup REFERENCES dbo.TenantBackups(TenantBackupId),
    ServerName       NVARCHAR(200)    NOT NULL,
    NewDatabaseName  NVARCHAR(128)    NOT NULL,
    Status           NVARCHAR(20)     NOT NULL CONSTRAINT DF_TenantRestores_Status DEFAULT (N'Queued'),
    Error            NVARCHAR(1500)   NULL,
    RequestedBy      INT              NOT NULL,
    RequestedAt      DATETIME2(0)     NOT NULL CONSTRAINT DF_TenantRestores_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    WorkerId         UNIQUEIDENTIFIER NULL,
    HeartbeatAt      DATETIME2(0)     NULL,
    FinishedAt       DATETIME2(0)     NULL,
    SwappedAt        DATETIME2(0)     NULL,
    SwappedBy        INT              NULL,
    OldDatabaseName  NVARCHAR(128)    NULL,
    ClosedAt         DATETIME2(0)     NULL,
    ClosedBy         INT              NULL,
    CONSTRAINT CK_TenantRestores_Status CHECK (Status IN (N'Queued', N'Running', N'Restored', N'Failed', N'Swapped', N'Discarding', N'Discarded'))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_TenantRestores_Company' AND object_id = OBJECT_ID('dbo.TenantRestores'))
    CREATE INDEX IX_TenantRestores_Company ON dbo.TenantRestores (CompanyId, RestoreId DESC);
GO

INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
SELECT v.SettingKey, v.SettingValue
FROM (VALUES (N'ScheduledBackups', N'0'), (N'BackupHour', N'2'), (N'BackupCopyFolder', N''),
             (N'BackupKeepDaily', N'7'), (N'BackupKeepWeekly', N'4'), (N'BackupKeepMonthly', N'3')) AS v (SettingKey, SettingValue)
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = v.SettingKey);
GO

/* -----------------------------------------------------------------------------
   2. Backups (the API worker)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION dbo.fn_Setting_Int(@Key NVARCHAR(100), @Default INT)
RETURNS INT
AS
BEGIN
    RETURN ISNULL((SELECT TRY_CAST(SettingValue AS INT) FROM dbo.PlatformSettings WHERE SettingKey = @Key), @Default);
END
GO

/* The companies to back up now: "Back up now", and when ScheduledBackups is on, after BackupHour
   (India time) every company without a good scheduled backup today, at most 3 tries a day an hour
   apart. Takes one (another API worker skips it) with its server's login. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantBackup_Claim
    @WorkerId UNIQUEIDENTIFIER
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Today DATETIME2(0) = CAST(CAST(@Now AS DATE) AS DATETIME2(0));
    DECLARE @Scheduled BIT = CASE WHEN dbo.fn_Setting_Int(N'ScheduledBackups', 0) = 1 AND DATEPART(HOUR, @Now) >= dbo.fn_Setting_Int(N'BackupHour', 2) THEN 1 ELSE 0 END;
    DECLARE @CompanyId INT, @Reason NVARCHAR(20);

    BEGIN TRANSACTION;
    SELECT TOP 1 @CompanyId = c.CompanyId,
           @Reason = CASE WHEN c.BackupRequestedAt IS NOT NULL THEN N'Manual' ELSE N'Scheduled' END
    FROM dbo.Companies c WITH (UPDLOCK, READPAST)
    JOIN dbo.fn_DbScript_TargetCompanies() t ON t.CompanyId = c.CompanyId
    WHERE (c.BackupWorkerId IS NULL OR c.BackupClaimedAt < DATEADD(HOUR, -4, @Now))
      AND (c.BackupRequestedAt IS NOT NULL
           OR (@Scheduled = 1
               AND NOT EXISTS (SELECT 1 FROM dbo.TenantBackups b WHERE b.CompanyId = c.CompanyId AND b.Reason = N'Scheduled'
                               AND b.StartedAt >= @Today AND b.Verified = 1)
               AND (SELECT COUNT(*) FROM dbo.TenantBackups b WHERE b.CompanyId = c.CompanyId AND b.Reason = N'Scheduled'
                    AND b.StartedAt >= @Today AND b.Verified = 0) < 3
               AND NOT EXISTS (SELECT 1 FROM dbo.TenantBackups b WHERE b.CompanyId = c.CompanyId AND b.Reason = N'Scheduled'
                               AND b.Verified = 0 AND b.FinishedAt > DATEADD(HOUR, -1, @Now))))
    ORDER BY CASE WHEN c.BackupRequestedAt IS NOT NULL THEN 0 ELSE 1 END, c.BackupRequestedAt, c.CompanyId;

    IF @CompanyId IS NOT NULL
        UPDATE dbo.Companies SET BackupWorkerId = @WorkerId, BackupClaimedAt = @Now WHERE CompanyId = @CompanyId;
    COMMIT TRANSACTION;

    IF @CompanyId IS NULL RETURN;
    -- the server's own login when the company is on a registered server, else the company's login
    SELECT c.CompanyId, c.CompanyCode, c.DatabaseName, @Reason AS Reason,
           ISNULL(NULLIF(c.ServerName, N''), s.ServerName) AS ServerName,
           CASE WHEN s.DbServerId IS NOT NULL THEN s.AdminUser ELSE c.DbUser END AS LoginName,
           CASE WHEN s.DbServerId IS NOT NULL THEN s.AdminPasswordEnc ELSE c.DbPasswordEnc END AS PasswordEnc,
           CASE WHEN s.DbServerId IS NOT NULL THEN ISNULL(s.ExtraOptions, N'') ELSE ISNULL(c.ExtraOptions, N'') END AS ExtraOptions,
           ISNULL(dbo.fn_Tenant_BackupFolder(c.CompanyId), N'') AS BackupFolder,
           ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'BackupCopyFolder'), N'') AS CopyFolder
    FROM dbo.Companies c
    LEFT JOIN dbo.DbServers s ON s.DbServerId = c.DbServerId
    WHERE c.CompanyId = @CompanyId;
END
GO

/* One backup done (or failed): recorded with its tier, and the company let go. A scheduled backup
   is Monthly when it is the first good one of the month, Weekly the first of the week (Monday),
   else Daily. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantBackup_Save
    @CompanyId    INT,
    @WorkerId     UNIQUEIDENTIFIER,
    @Reason       NVARCHAR(20),
    @ServerName   NVARCHAR(200),
    @DatabaseName NVARCHAR(128),
    @FilePath     NVARCHAR(600),
    @SizeBytes    BIGINT = NULL,
    @StartedAt    DATETIME2(0),
    @Verified     BIT,
    @Error        NVARCHAR(1000) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF @Reason NOT IN (N'Scheduled', N'Manual') SET @Reason = N'Manual';
    DECLARE @Tier NVARCHAR(10) = NULL, @Day DATE = CAST(@StartedAt AS DATE);
    IF @Reason = N'Scheduled' AND @Verified = 1
        SET @Tier = CASE
            WHEN NOT EXISTS (SELECT 1 FROM dbo.TenantBackups b WHERE b.CompanyId = @CompanyId AND b.Tier = N'Monthly' AND b.Verified = 1
                             AND b.StartedAt >= DATEFROMPARTS(YEAR(@Day), MONTH(@Day), 1)) THEN N'Monthly'
            WHEN NOT EXISTS (SELECT 1 FROM dbo.TenantBackups b WHERE b.CompanyId = @CompanyId AND b.Tier IN (N'Weekly', N'Monthly') AND b.Verified = 1
                             AND b.StartedAt >= DATEADD(DAY, -((DATEDIFF(DAY, '19000101', @Day)) % 7), @Day)) THEN N'Weekly'
            ELSE N'Daily' END;

    BEGIN TRANSACTION;
    INSERT INTO dbo.TenantBackups (CompanyId, ServerName, DatabaseName, FilePath, SizeBytes, Reason, StartedAt, Verified, Tier, Error)
    VALUES (@CompanyId, @ServerName, @DatabaseName, @FilePath, @SizeBytes, @Reason, @StartedAt, @Verified, @Tier, LEFT(@Error, 1000));
    DECLARE @Id INT = CAST(SCOPE_IDENTITY() AS INT);

    UPDATE dbo.Companies
    SET BackupWorkerId = NULL, BackupClaimedAt = NULL,
        BackupRequestedAt = CASE WHEN @Reason = N'Manual' THEN NULL ELSE BackupRequestedAt END
    WHERE CompanyId = @CompanyId AND (BackupWorkerId = @WorkerId OR BackupWorkerId IS NULL);
    COMMIT TRANSACTION;
    SELECT @Id AS TenantBackupId, @Tier AS Tier;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_TenantBackup_Copied
    @TenantBackupId INT,
    @CopyPath       NVARCHAR(600) = NULL,
    @Error          NVARCHAR(400) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.TenantBackups
    SET CopyPath = @CopyPath, CopiedAt = CASE WHEN @CopyPath IS NOT NULL THEN DATEADD(MINUTE, 330, GETUTCDATE()) END, CopyError = LEFT(@Error, 400)
    WHERE TenantBackupId = @TenantBackupId;
END
GO

/* Scheduled backups past their tier (the newest BackupKeepDaily daily, BackupKeepWeekly weekly and
   BackupKeepMonthly monthly of each company stay), and failed ones older than 7 days. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantBackups_PastTier
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Daily INT = dbo.fn_Setting_Int(N'BackupKeepDaily', 7), @Weekly INT = dbo.fn_Setting_Int(N'BackupKeepWeekly', 4),
            @Monthly INT = dbo.fn_Setting_Int(N'BackupKeepMonthly', 3);
    IF @Daily < 1 SET @Daily = 1;
    IF @Weekly < 0 SET @Weekly = 0;
    IF @Monthly < 0 SET @Monthly = 0;

    ;WITH r AS (
        SELECT b.TenantBackupId, b.FilePath, b.CopyPath, b.Tier, b.Verified, b.FinishedAt,
               ROW_NUMBER() OVER (PARTITION BY b.CompanyId, b.Tier ORDER BY b.StartedAt DESC, b.TenantBackupId DESC) AS N
        FROM dbo.TenantBackups b
        WHERE b.Reason = N'Scheduled' AND b.RemovedAt IS NULL AND b.RemoveNote IS NULL
    )
    SELECT TOP (200) r.TenantBackupId, r.FilePath, r.CopyPath
    FROM r
    WHERE (r.Verified = 1 AND r.N > CASE r.Tier WHEN N'Monthly' THEN @Monthly WHEN N'Weekly' THEN @Weekly ELSE @Daily END)
       OR (r.Verified = 0 AND r.FinishedAt < DATEADD(DAY, -7, DATEADD(MINUTE, 330, GETUTCDATE())))
    ORDER BY r.TenantBackupId;
END
GO

/* Delete and manual backups only: scheduled ones follow their tiers. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantBackups_Expired
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Days INT = ISNULL((SELECT TRY_CAST(SettingValue AS INT) FROM dbo.PlatformSettings WHERE SettingKey = N'TenantBackupRetentionDays'), 0);
    IF @Days <= 0 RETURN;
    SELECT TOP (100) b.TenantBackupId, b.FilePath
    FROM dbo.TenantBackups b
    WHERE b.RemovedAt IS NULL AND b.RemoveNote IS NULL AND b.Reason <> N'Scheduled'
      AND b.FinishedAt < DATEADD(DAY, -@Days, DATEADD(MINUTE, 330, GETUTCDATE()))
    ORDER BY b.TenantBackupId;
END
GO

/* The company databases without a good backup (any kind) in the last 26 hours. Empty while
   ScheduledBackups is off. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantBackups_Missing
AS
BEGIN
    SET NOCOUNT ON;
    IF dbo.fn_Setting_Int(N'ScheduledBackups', 0) <> 1 RETURN;
    DECLARE @Since DATETIME2(0) = DATEADD(HOUR, -26, DATEADD(MINUTE, 330, GETUTCDATE()));
    SELECT c.CompanyId, c.CompanyName, c.CompanyCode, c.DatabaseName,
           (SELECT MAX(b.FinishedAt) FROM dbo.TenantBackups b WHERE b.CompanyId = c.CompanyId AND b.Verified = 1) AS LastGoodAt,
           (SELECT TOP 1 b.Error FROM dbo.TenantBackups b WHERE b.CompanyId = c.CompanyId AND b.Verified = 0 ORDER BY b.TenantBackupId DESC) AS LastError
    FROM dbo.Companies c
    JOIN dbo.fn_DbScript_TargetCompanies() t ON t.CompanyId = c.CompanyId
    WHERE ISNULL(c.CreatedAt, '19000101') < @Since
      AND NOT EXISTS (SELECT 1 FROM dbo.TenantBackups b WHERE b.CompanyId = c.CompanyId AND b.Verified = 1 AND b.FinishedAt >= @Since)
    ORDER BY c.CompanyName;
END
GO

/* -----------------------------------------------------------------------------
   3. Console
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_TenantBackups_Schedule
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Since DATETIME2(0) = DATEADD(HOUR, -26, DATEADD(MINUTE, 330, GETUTCDATE()));
    SELECT CAST(dbo.fn_Setting_Int(N'ScheduledBackups', 0) AS BIT) AS IsOn,
           dbo.fn_Setting_Int(N'BackupHour', 2) AS Hour,
           ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'BackupCopyFolder'), N'') AS CopyFolder,
           dbo.fn_Setting_Int(N'BackupKeepDaily', 7) AS KeepDaily,
           dbo.fn_Setting_Int(N'BackupKeepWeekly', 4) AS KeepWeekly,
           dbo.fn_Setting_Int(N'BackupKeepMonthly', 3) AS KeepMonthly,
           (SELECT COUNT(*) FROM dbo.fn_DbScript_TargetCompanies()) AS Databases,
           (SELECT COUNT(DISTINCT b.CompanyId) FROM dbo.TenantBackups b JOIN dbo.fn_DbScript_TargetCompanies() t ON t.CompanyId = b.CompanyId
            WHERE b.Verified = 1 AND b.FinishedAt >= @Since) AS BackedUp26h,
           (SELECT MAX(b.FinishedAt) FROM dbo.TenantBackups b WHERE b.Reason = N'Scheduled') AS LastRunAt;
    EXEC dbo.sp_TenantBackups_Missing;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_TenantBackups_SaveSchedule
    @IsOn        BIT,
    @Hour        INT,
    @CopyFolder  NVARCHAR(400),
    @KeepDaily   INT,
    @KeepWeekly  INT,
    @KeepMonthly INT,
    @SavedBy     INT,
    @Ip          NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF @Hour NOT BETWEEN 0 AND 23 OR @KeepDaily NOT BETWEEN 1 AND 60 OR @KeepWeekly NOT BETWEEN 0 AND 52 OR @KeepMonthly NOT BETWEEN 0 AND 36
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give an hour from 0 to 23 and how many to keep: daily 1 to 60, weekly 0 to 52, monthly 0 to 36.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @Before NVARCHAR(MAX) = (SELECT SettingKey, SettingValue FROM dbo.PlatformSettings
        WHERE SettingKey IN (N'ScheduledBackups', N'BackupHour', N'BackupCopyFolder', N'BackupKeepDaily', N'BackupKeepWeekly', N'BackupKeepMonthly') FOR JSON PATH);
    MERGE dbo.PlatformSettings AS t
    USING (VALUES (N'ScheduledBackups', CAST(CAST(@IsOn AS INT) AS NVARCHAR(10))), (N'BackupHour', CAST(@Hour AS NVARCHAR(10))),
                  (N'BackupCopyFolder', LTRIM(RTRIM(ISNULL(@CopyFolder, N'')))), (N'BackupKeepDaily', CAST(@KeepDaily AS NVARCHAR(10))),
                  (N'BackupKeepWeekly', CAST(@KeepWeekly AS NVARCHAR(10))), (N'BackupKeepMonthly', CAST(@KeepMonthly AS NVARCHAR(10)))) AS s (SettingKey, SettingValue)
    ON t.SettingKey = s.SettingKey
    WHEN MATCHED THEN UPDATE SET SettingValue = s.SettingValue, UpdatedAt = GETDATE(), UpdatedBy = @SavedBy
    WHEN NOT MATCHED THEN INSERT (SettingKey, SettingValue, UpdatedBy) VALUES (s.SettingKey, s.SettingValue, @SavedBy);
    DECLARE @After NVARCHAR(MAX) = (SELECT @IsOn AS IsOn, @Hour AS Hour, @CopyFolder AS CopyFolder, @KeepDaily AS KeepDaily,
                                           @KeepWeekly AS KeepWeekly, @KeepMonthly AS KeepMonthly FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'backups.schedule', @EntityType = N'Setting',
         @EntityId = N'ScheduledBackups', @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success,
           CASE WHEN @IsOn = 1 THEN N'Saved. Every company database is backed up each day after ' + RIGHT(N'0' + CAST(@Hour AS NVARCHAR(2)), 2) + N':00.'
                ELSE N'Saved. Scheduled backups are off.' END AS Message;
END
GO

/* "Back up now" for one company (the next free worker takes it, usually within a minute). */
CREATE OR ALTER PROCEDURE dbo.sp_TenantBackup_RequestNow
    @CompanyId INT,
    @SavedBy   INT,
    @Ip        NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.fn_DbScript_TargetCompanies() WHERE CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'This company has no ready database to back up.' AS Message; RETURN; END
    IF dbo.fn_Tenant_BackupFolder(@CompanyId) IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Set the backup folder first (Maintenance and backups, or the database server).' AS Message; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND BackupRequestedAt IS NOT NULL)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'A backup is already asked for; it starts within a minute or two.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    UPDATE dbo.Companies SET BackupRequestedAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE CompanyId = @CompanyId;
    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60));
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'backup.request', @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Backup asked for. It starts within a minute or two and shows here when it is checked.' AS Message;
END
GO

/* One company's backups, newest first, with whether each can be restored, and its restores. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantBackups_ForCompany
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.CompanyId, c.CompanyCode, c.DatabaseName, c.BackupRequestedAt,
           CAST(CASE WHEN c.BackupWorkerId IS NOT NULL THEN 1 ELSE 0 END AS BIT) AS BackingUp,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.fn_DbScript_TargetCompanies() t WHERE t.CompanyId = c.CompanyId) THEN 1 ELSE 0 END AS BIT) AS HasDatabase,
           ISNULL(dbo.fn_Tenant_BackupFolder(c.CompanyId), N'') AS BackupFolder
    FROM dbo.Companies c WHERE c.CompanyId = @CompanyId;

    SELECT TOP (60) b.TenantBackupId, b.Reason, b.Tier, b.DatabaseName, b.FilePath, b.SizeBytes, b.StartedAt, b.FinishedAt, b.Verified,
           b.Error, b.CopyPath, b.CopyError, b.RemovedAt,
           CAST(CASE WHEN b.Verified = 1 AND b.RemovedAt IS NULL AND b.RemoveNote IS NULL THEN 1 ELSE 0 END AS BIT) AS CanRestore
    FROM dbo.TenantBackups b
    WHERE b.CompanyId = @CompanyId
    ORDER BY b.TenantBackupId DESC;

    SELECT TOP (20) r.RestoreId, r.TenantBackupId, b.StartedAt AS BackupAt, r.NewDatabaseName, r.Status, r.Error, r.RequestedAt,
           pu.FullName AS RequestedByName, r.FinishedAt, r.SwappedAt, r.OldDatabaseName, r.ClosedAt
    FROM dbo.TenantRestores r
    JOIN dbo.TenantBackups b ON b.TenantBackupId = r.TenantBackupId
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = r.RequestedBy
    WHERE r.CompanyId = @CompanyId
    ORDER BY r.RestoreId DESC;
END
GO

/* -----------------------------------------------------------------------------
   4. Restore: always into a new database; the company moves only on Swap
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_TenantRestore_Request
    @CompanyId      INT,
    @TenantBackupId INT,
    @SavedBy        INT,
    @Ip             NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Db NVARCHAR(128), @Server NVARCHAR(200);
    SELECT @Db = c.DatabaseName, @Server = ISNULL(NULLIF(c.ServerName, N''), s.ServerName)
    FROM dbo.Companies c
    JOIN dbo.fn_DbScript_TargetCompanies() t ON t.CompanyId = c.CompanyId
    LEFT JOIN dbo.DbServers s ON s.DbServerId = c.DbServerId
    WHERE c.CompanyId = @CompanyId;
    IF @Db IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'This company has no ready database.' AS Message, CAST(0 AS INT) AS RestoreId; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.TenantBackups WHERE TenantBackupId = @TenantBackupId AND CompanyId = @CompanyId
                   AND Verified = 1 AND RemovedAt IS NULL AND RemoveNote IS NULL)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'This backup cannot be restored (not checked, removed, or of another company).' AS Message, CAST(0 AS INT) AS RestoreId; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.TenantRestores WHERE CompanyId = @CompanyId AND Status IN (N'Queued', N'Running', N'Restored', N'Discarding'))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'This company already has a restore open: use it or discard it first.' AS Message, CAST(0 AS INT) AS RestoreId; RETURN; END

    -- the live name without an earlier restore suffix, then _R and the time: EZ_TEN_ACME_R202612081530
    DECLARE @Base NVARCHAR(128) = CASE WHEN PATINDEX(N'%[_]R[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]', @Db) > 0
                                       THEN LEFT(@Db, PATINDEX(N'%[_]R[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]', @Db) - 1) ELSE @Db END;
    DECLARE @New NVARCHAR(128) = LEFT(@Base, 100) + N'_R' + FORMAT(DATEADD(MINUTE, 330, GETUTCDATE()), N'yyyyMMddHHmm');

    BEGIN TRANSACTION;
    INSERT INTO dbo.TenantRestores (CompanyId, TenantBackupId, ServerName, NewDatabaseName, RequestedBy)
    VALUES (@CompanyId, @TenantBackupId, @Server, @New, @SavedBy);
    DECLARE @Id INT = CAST(SCOPE_IDENTITY() AS INT);
    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @Id AS RestoreId, @TenantBackupId AS TenantBackupId, @New AS NewDatabaseName FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'tenant.restore', @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Restore asked for. The backup is restored into ' + @New + N'; the company keeps working on its database meanwhile.' AS Message, @Id AS RestoreId;
END
GO

/* The worker takes a restore to run (Queued) or a restored database to drop (Discarding). */
CREATE OR ALTER PROCEDURE dbo.sp_TenantRestore_Claim
    @WorkerId UNIQUEIDENTIFIER
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @Id INT;
    BEGIN TRANSACTION;
    SELECT TOP 1 @Id = r.RestoreId
    FROM dbo.TenantRestores r WITH (UPDLOCK, READPAST)
    WHERE r.Status = N'Queued'
       OR (r.Status = N'Discarding' AND (r.HeartbeatAt IS NULL OR r.HeartbeatAt < DATEADD(HOUR, -1, @Now)))
       OR (r.Status = N'Running' AND r.HeartbeatAt < DATEADD(HOUR, -4, @Now))
    ORDER BY r.RestoreId;
    IF @Id IS NOT NULL
        UPDATE dbo.TenantRestores
        SET Status = CASE WHEN Status = N'Discarding' THEN Status ELSE N'Running' END, WorkerId = @WorkerId, HeartbeatAt = @Now
        WHERE RestoreId = @Id;
    COMMIT TRANSACTION;
    IF @Id IS NULL RETURN;

    SELECT r.RestoreId, r.CompanyId, c.CompanyCode, r.Status, r.NewDatabaseName, c.DatabaseName AS LiveDatabaseName, b.FilePath,
           r.ServerName,
           CASE WHEN s.DbServerId IS NOT NULL THEN s.AdminUser ELSE c.DbUser END AS LoginName,
           CASE WHEN s.DbServerId IS NOT NULL THEN s.AdminPasswordEnc ELSE c.DbPasswordEnc END AS PasswordEnc,
           CASE WHEN s.DbServerId IS NOT NULL THEN ISNULL(s.ExtraOptions, N'') ELSE ISNULL(c.ExtraOptions, N'') END AS ExtraOptions
    FROM dbo.TenantRestores r
    JOIN dbo.Companies c ON c.CompanyId = r.CompanyId
    JOIN dbo.TenantBackups b ON b.TenantBackupId = r.TenantBackupId
    LEFT JOIN dbo.DbServers s ON s.DbServerId = c.DbServerId
    WHERE r.RestoreId = @Id;
END
GO

/* The end of a worker's step: Restored or Failed (a restore), Discarded (a drop). */
CREATE OR ALTER PROCEDURE dbo.sp_TenantRestore_Finish
    @RestoreId INT,
    @WorkerId  UNIQUEIDENTIFIER,
    @Error     NVARCHAR(1500) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.TenantRestores
    SET Status = CASE WHEN Status = N'Discarding' THEN CASE WHEN @Error IS NULL THEN N'Discarded' ELSE N'Discarding' END
                      WHEN @Error IS NULL THEN N'Restored' ELSE N'Failed' END,
        Error = LEFT(@Error, 1500),
        FinishedAt = CASE WHEN Status = N'Discarding' THEN FinishedAt ELSE DATEADD(MINUTE, 330, GETUTCDATE()) END,
        ClosedAt = CASE WHEN Status = N'Discarding' AND @Error IS NULL THEN DATEADD(MINUTE, 330, GETUTCDATE()) ELSE ClosedAt END,
        -- a drop that failed is tried again an hour later
        WorkerId = NULL, HeartbeatAt = CASE WHEN Status = N'Discarding' AND @Error IS NOT NULL THEN DATEADD(MINUTE, 330, GETUTCDATE()) ELSE HeartbeatAt END
    WHERE RestoreId = @RestoreId AND WorkerId = @WorkerId;
END
GO

/* Moves the company onto the restored database (it must be Restored). The old database is kept
   and named in the restore; nothing is dropped. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantRestore_Swap
    @RestoreId   INT,
    @ConfirmCode NVARCHAR(50),
    @SavedBy     INT,
    @Ip          NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @CompanyId INT, @New NVARCHAR(128), @Old NVARCHAR(128), @Code NVARCHAR(50), @Status NVARCHAR(20), @Key NVARCHAR(100);
    SELECT @CompanyId = r.CompanyId, @New = r.NewDatabaseName, @Old = c.DatabaseName, @Code = c.CompanyCode, @Status = r.Status, @Key = c.TenantKey
    FROM dbo.TenantRestores r JOIN dbo.Companies c ON c.CompanyId = r.CompanyId
    WHERE r.RestoreId = @RestoreId;
    IF @CompanyId IS NULL OR @Status <> N'Restored'
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Only a finished restore can be used.' AS Message, CAST(NULL AS NVARCHAR(100)) AS TenantKey; RETURN; END
    IF UPPER(LTRIM(RTRIM(ISNULL(@ConfirmCode, N'')))) <> UPPER(@Code)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Type the company code to confirm.' AS Message, CAST(NULL AS NVARCHAR(100)) AS TenantKey; RETURN; END

    BEGIN TRANSACTION;
    UPDATE dbo.Companies SET DatabaseName = @New, EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;
    UPDATE dbo.TenantRestores SET Status = N'Swapped', SwappedAt = DATEADD(MINUTE, 330, GETUTCDATE()), SwappedBy = @SavedBy, OldDatabaseName = @Old
    WHERE RestoreId = @RestoreId;
    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @Before NVARCHAR(MAX) = (SELECT @Old AS DatabaseName FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @After NVARCHAR(MAX) = (SELECT @New AS DatabaseName, @RestoreId AS RestoreId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'tenant.restore.swap', @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'The company now works on ' + @New + N'. The old database ' + @Old + N' is kept on the server.' AS Message, @Key AS TenantKey;
END
GO

/* Gives up a restore that was not used: a restored database is dropped by the worker. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantRestore_Discard
    @RestoreId INT,
    @SavedBy   INT,
    @Ip        NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @CompanyId INT, @Status NVARCHAR(20);
    SELECT @CompanyId = CompanyId, @Status = Status FROM dbo.TenantRestores WHERE RestoreId = @RestoreId;
    IF @CompanyId IS NULL OR @Status NOT IN (N'Queued', N'Restored', N'Failed')
    BEGIN SELECT CAST(0 AS INT) AS Success, N'This restore cannot be discarded now.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    UPDATE dbo.TenantRestores
    SET Status = CASE WHEN @Status = N'Queued' THEN N'Discarded' ELSE N'Discarding' END, ClosedBy = @SavedBy,
        ClosedAt = CASE WHEN @Status = N'Queued' THEN DATEADD(MINUTE, 330, GETUTCDATE()) END
    WHERE RestoreId = @RestoreId AND Status = @Status;
    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @RestoreId AS RestoreId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'tenant.restore.discard', @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success,
           CASE WHEN @Status = N'Queued' THEN N'Discarded.' ELSE N'Discarded. The restored database is dropped within a minute.' END AS Message;
END
GO
