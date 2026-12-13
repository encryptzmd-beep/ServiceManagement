/* =============================================================================
   82_Backup_Google_Drive.sql   (SaaS main database)

   Backups copied to Google Drive (platform console, Databases › Backups, 2026-12-13).

   - One Google account is connected from Backups › Settings (OAuth, scope drive.file:
     Encryptz sees only the files it puts there). Its refresh token is kept encrypted
     (ITenantSecretProtector) in BackupDrive, a table of one row.
   - Every checked backup (daily, weekly, monthly, manual and those of deleted tenants)
     finished after the copy was switched on is encrypted on the API server (AES-256-GCM,
     a key of the platform, kept encrypted in BackupDrive) and uploaded to a folder on
     that account. The recovery key is shown once when it is made, and later only with
     the e-mailed code.
   - A failed copy is tried at most 3 times, an hour apart; "Copy to Drive now" asks again.
     The backup itself still counts as good.
   - When a backup's file is removed (past its tier, or a deleted tenant's backup past the
     days kept) its Drive copy is removed too.

   Adds: table BackupDrive; columns TenantBackups.DriveFileId, DriveCopiedAt, DriveError,
   DriveTries, DriveTriedAt, DriveRemovedAt, DriveWorkerId, DriveClaimedAt; setting
   GoogleClientSecret (encrypted, Platform settings › Sign in with Google); procedures
   sp_BackupDrive_*; new versions of sp_TenantBackups_Schedule, sp_TenantBackups_List and
   sp_TenantBackups_ForCompany
   (more columns, nothing taken away).

   LIVE CLIENTS: nothing is copied until a platform user connects a Google account and
   switches the copy on. Nothing is dropped.

   Run in the SaaS main database AFTER 81_Db_Maintenance.sql.
   SAFE TO RE-RUN. Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.TenantBackups') IS NULL OR COL_LENGTH('dbo.TenantBackups', 'CopyPath') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (with dbo.TenantBackups, after script 53) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables, columns, setting
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.BackupDrive') IS NULL
CREATE TABLE dbo.BackupDrive
(
    BackupDriveId     INT             NOT NULL CONSTRAINT PK_BackupDrive PRIMARY KEY CONSTRAINT CK_BackupDrive_One CHECK (BackupDriveId = 1),
    AccountEmail      NVARCHAR(256)   NULL,
    RefreshTokenEnc   NVARCHAR(MAX)   NULL,
    ConnectedAt       DATETIME2(0)    NULL,
    ConnectedBy       INT             NULL,
    IsOn              BIT             NOT NULL CONSTRAINT DF_BackupDrive_IsOn DEFAULT (0),
    OnSince           DATETIME2(0)    NULL,
    FolderName        NVARCHAR(100)   NOT NULL CONSTRAINT DF_BackupDrive_FolderName DEFAULT (N'Encryptz Backups'),
    FolderId          NVARCHAR(200)   NULL,
    KeyEnc            NVARCHAR(MAX)   NULL,
    KeyHint           NVARCHAR(10)    NULL,
    KeyCreatedAt      DATETIME2(0)    NULL,
    KeySavedAt        DATETIME2(0)    NULL,
    KeySavedBy        INT             NULL,
    OAuthState        NVARCHAR(100)   NULL,
    OAuthStateAt      DATETIME2(0)    NULL,
    OAuthStateBy      INT             NULL,
    UsedBytes         BIGINT          NULL,
    LimitBytes        BIGINT          NULL,
    QuotaAt           DATETIME2(0)    NULL,
    LastError         NVARCHAR(400)   NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM dbo.BackupDrive) INSERT INTO dbo.BackupDrive (BackupDriveId) VALUES (1);
GO

IF COL_LENGTH('dbo.TenantBackups', 'DriveFileId') IS NULL    ALTER TABLE dbo.TenantBackups ADD DriveFileId NVARCHAR(200) NULL;
IF COL_LENGTH('dbo.TenantBackups', 'DriveCopiedAt') IS NULL  ALTER TABLE dbo.TenantBackups ADD DriveCopiedAt DATETIME2(0) NULL;
IF COL_LENGTH('dbo.TenantBackups', 'DriveError') IS NULL     ALTER TABLE dbo.TenantBackups ADD DriveError NVARCHAR(400) NULL;
IF COL_LENGTH('dbo.TenantBackups', 'DriveTries') IS NULL     ALTER TABLE dbo.TenantBackups ADD DriveTries INT NOT NULL CONSTRAINT DF_TenantBackups_DriveTries DEFAULT (0);
IF COL_LENGTH('dbo.TenantBackups', 'DriveTriedAt') IS NULL   ALTER TABLE dbo.TenantBackups ADD DriveTriedAt DATETIME2(0) NULL;
IF COL_LENGTH('dbo.TenantBackups', 'DriveRemovedAt') IS NULL ALTER TABLE dbo.TenantBackups ADD DriveRemovedAt DATETIME2(0) NULL;
IF COL_LENGTH('dbo.TenantBackups', 'DriveWorkerId') IS NULL  ALTER TABLE dbo.TenantBackups ADD DriveWorkerId UNIQUEIDENTIFIER NULL;
IF COL_LENGTH('dbo.TenantBackups', 'DriveClaimedAt') IS NULL ALTER TABLE dbo.TenantBackups ADD DriveClaimedAt DATETIME2(0) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_TenantBackups_Drive' AND object_id = OBJECT_ID('dbo.TenantBackups'))
    CREATE INDEX IX_TenantBackups_Drive ON dbo.TenantBackups (FinishedAt) INCLUDE (Verified, RemovedAt, DriveFileId, DriveTries, DriveRemovedAt);
GO

INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
SELECT N'GoogleClientSecret', N''
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings WHERE SettingKey = N'GoogleClientSecret');
GO

/* -----------------------------------------------------------------------------
   2. The account (console)
   ----------------------------------------------------------------------------- */
/* Everything the API needs, secrets encrypted (never sent to the browser as they are). */
CREATE OR ALTER PROCEDURE dbo.sp_BackupDrive_Get
AS
BEGIN
    SET NOCOUNT ON;
    SELECT d.AccountEmail, d.RefreshTokenEnc, d.ConnectedAt, d.IsOn, d.OnSince, d.FolderName, d.FolderId,
           d.KeyEnc, d.KeyHint, d.KeyCreatedAt, d.KeySavedAt, ks.FullName AS KeySavedByName,
           d.OAuthState, d.OAuthStateAt, d.OAuthStateBy, d.UsedBytes, d.LimitBytes, d.QuotaAt, d.LastError,
           ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'GoogleClientId'), N'') AS ClientId,
           ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'GoogleClientSecret'), N'') AS ClientSecretEnc,
           (SELECT COUNT(*) FROM dbo.TenantBackups b WHERE b.DriveFileId IS NOT NULL AND b.DriveRemovedAt IS NULL) AS DriveFiles,
           (SELECT ISNULL(SUM(b.SizeBytes), 0) FROM dbo.TenantBackups b WHERE b.DriveFileId IS NOT NULL AND b.DriveRemovedAt IS NULL) AS DriveBytes
    FROM dbo.BackupDrive d
    LEFT JOIN dbo.PlatformUsers ks ON ks.PlatformUserId = d.KeySavedBy
    WHERE d.BackupDriveId = 1;
END
GO

/* "Connect Google Drive": the state the Google sign-in must come back with (15 minutes, this user). */
CREATE OR ALTER PROCEDURE dbo.sp_BackupDrive_Begin
    @State   NVARCHAR(100),
    @SavedBy INT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.BackupDrive SET OAuthState = @State, OAuthStateAt = DATEADD(MINUTE, 330, GETUTCDATE()), OAuthStateBy = @SavedBy
    WHERE BackupDriveId = 1;
END
GO

/* The account connected. Takes the state once (a second use is refused). The key is set only when
   there is none yet: copies already on Drive stay readable with the same recovery key. */
CREATE OR ALTER PROCEDURE dbo.sp_BackupDrive_Connect
    @State           NVARCHAR(100),
    @AccountEmail    NVARCHAR(256),
    @RefreshTokenEnc NVARCHAR(MAX),
    @KeyEnc          NVARCHAR(MAX),
    @KeyHint         NVARCHAR(10),
    @SavedBy         INT,
    @Ip              NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    BEGIN TRANSACTION;
    DECLARE @NewKey BIT = CASE WHEN EXISTS (SELECT 1 FROM dbo.BackupDrive WHERE BackupDriveId = 1 AND KeyEnc IS NULL) THEN 1 ELSE 0 END;
    UPDATE dbo.BackupDrive
    SET AccountEmail = @AccountEmail, RefreshTokenEnc = @RefreshTokenEnc, ConnectedAt = @Now, ConnectedBy = @SavedBy,
        FolderId = CASE WHEN ISNULL(AccountEmail, N'') = @AccountEmail THEN FolderId END,
        KeyEnc = ISNULL(KeyEnc, @KeyEnc), KeyHint = ISNULL(KeyHint, @KeyHint),
        KeyCreatedAt = CASE WHEN KeyEnc IS NULL THEN @Now ELSE KeyCreatedAt END,
        KeySavedAt = CASE WHEN KeyEnc IS NULL THEN NULL ELSE KeySavedAt END,
        KeySavedBy = CASE WHEN KeyEnc IS NULL THEN NULL ELSE KeySavedBy END,
        OAuthState = NULL, OAuthStateAt = NULL, OAuthStateBy = NULL, LastError = NULL, UsedBytes = NULL, LimitBytes = NULL, QuotaAt = NULL
    WHERE BackupDriveId = 1 AND OAuthState = @State AND OAuthStateBy = @SavedBy AND OAuthStateAt >= DATEADD(MINUTE, -15, @Now);
    IF @@ROWCOUNT = 0
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, N'The Google sign-in was too old or not started here. Press Connect Google Drive again.' AS Message, CAST(0 AS BIT) AS NewKey;
        RETURN;
    END
    DECLARE @After NVARCHAR(MAX) = (SELECT @AccountEmail AS AccountEmail, @NewKey AS NewKey FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'backups.drive.connect', @EntityType = N'Setting',
         @EntityId = N'BackupDrive', @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Google Drive connected: ' + @AccountEmail + N'.' AS Message, @NewKey AS NewKey;
END
GO

/* The account let go: the copy stops; copies already on Drive stay there; the key is kept. */
CREATE OR ALTER PROCEDURE dbo.sp_BackupDrive_Disconnect
    @SavedBy INT,
    @Ip      NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    DECLARE @Before NVARCHAR(MAX) = (SELECT AccountEmail, IsOn FROM dbo.BackupDrive WHERE BackupDriveId = 1 FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    UPDATE dbo.BackupDrive
    SET AccountEmail = NULL, RefreshTokenEnc = NULL, ConnectedAt = NULL, ConnectedBy = NULL, IsOn = 0, OnSince = NULL, FolderId = NULL,
        UsedBytes = NULL, LimitBytes = NULL, QuotaAt = NULL, LastError = NULL
    WHERE BackupDriveId = 1;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'backups.drive.disconnect', @EntityType = N'Setting',
         @EntityId = N'BackupDrive', @BeforeJson = @Before, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Google Drive disconnected. The copies already on Drive stay there.' AS Message;
END
GO

/* Switch the copy on or off, and the folder's name (a new name makes a new folder at the next copy). */
CREATE OR ALTER PROCEDURE dbo.sp_BackupDrive_Save
    @IsOn       BIT,
    @FolderName NVARCHAR(100),
    @SavedBy    INT,
    @Ip         NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @FolderName = LTRIM(RTRIM(ISNULL(@FolderName, N'')));
    IF @IsOn = 1 AND EXISTS (SELECT 1 FROM dbo.BackupDrive WHERE BackupDriveId = 1 AND RefreshTokenEnc IS NULL)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Connect a Google account first.' AS Message; RETURN; END
    IF @IsOn = 1 AND EXISTS (SELECT 1 FROM dbo.BackupDrive WHERE BackupDriveId = 1 AND KeySavedAt IS NULL)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Save the recovery key first (Show key), then switch the copy on.' AS Message; RETURN; END
    IF LEN(@FolderName) = 0 SET @FolderName = N'Encryptz Backups';

    BEGIN TRANSACTION;
    DECLARE @Before NVARCHAR(MAX) = (SELECT IsOn, FolderName FROM dbo.BackupDrive WHERE BackupDriveId = 1 FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    UPDATE dbo.BackupDrive
    SET OnSince = CASE WHEN @IsOn = 1 AND IsOn = 0 THEN DATEADD(MINUTE, 330, GETUTCDATE()) WHEN @IsOn = 0 THEN NULL ELSE OnSince END,
        IsOn = @IsOn,
        FolderId = CASE WHEN FolderName = @FolderName THEN FolderId END,
        FolderName = @FolderName
    WHERE BackupDriveId = 1;
    DECLARE @After NVARCHAR(MAX) = (SELECT @IsOn AS IsOn, @FolderName AS FolderName FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'backups.drive.save', @EntityType = N'Setting',
         @EntityId = N'BackupDrive', @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success,
           CASE WHEN @IsOn = 1 THEN N'Saved. Each checked backup from now on is copied to Google Drive.' ELSE N'Saved. Nothing is copied to Google Drive.' END AS Message;
END
GO

/* The recovery key was shown (audited); @Saved = 1 when the user ticked "I have saved it". */
CREATE OR ALTER PROCEDURE dbo.sp_BackupDrive_KeyShown
    @Saved   BIT,
    @SavedBy INT,
    @Ip      NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    IF @Saved = 1
        UPDATE dbo.BackupDrive SET KeySavedAt = DATEADD(MINUTE, 330, GETUTCDATE()), KeySavedBy = @SavedBy WHERE BackupDriveId = 1 AND KeyEnc IS NOT NULL;
    DECLARE @Action NVARCHAR(60) = CASE WHEN @Saved = 1 THEN N'backups.drive.key.saved' ELSE N'backups.drive.key.shown' END;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @Action, @EntityType = N'Setting', @EntityId = N'BackupDrive', @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'' AS Message;
END
GO

/* "Copy to Drive now" for one backup: its tries start again (the worker takes it within a minute or two). */
CREATE OR ALTER PROCEDURE dbo.sp_BackupDrive_CopyNow
    @TenantBackupId INT,
    @SavedBy        INT,
    @Ip             NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.BackupDrive WHERE BackupDriveId = 1 AND IsOn = 1 AND RefreshTokenEnc IS NOT NULL)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'The copy to Google Drive is off: switch it on in Settings.' AS Message; RETURN; END
    DECLARE @CompanyId INT;
    SELECT @CompanyId = CompanyId FROM dbo.TenantBackups
    WHERE TenantBackupId = @TenantBackupId AND Verified = 1 AND RemovedAt IS NULL AND RemoveNote IS NULL AND DriveFileId IS NULL;
    IF @CompanyId IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'This backup is already on Drive, removed, or not checked.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    UPDATE dbo.TenantBackups SET DriveTries = 0, DriveTriedAt = NULL, DriveError = NULL WHERE TenantBackupId = @TenantBackupId;
    DECLARE @EntityId NVARCHAR(60) = CAST(@TenantBackupId AS NVARCHAR(60));
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'backups.drive.copy', @EntityType = N'TenantBackup',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Asked for. The copy starts within a minute or two.' AS Message;
END
GO

/* -----------------------------------------------------------------------------
   3. The copy (the API worker)
   ----------------------------------------------------------------------------- */
/* The next backup to copy: checked, still on disk, finished since the copy was switched on, not on
   Drive yet, fewer than 3 tries an hour apart. Taken by one worker (another skips it). */
CREATE OR ALTER PROCEDURE dbo.sp_BackupDrive_Claim
    @WorkerId UNIQUEIDENTIFIER
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Since DATETIME2(0) = (SELECT OnSince FROM dbo.BackupDrive WHERE BackupDriveId = 1 AND IsOn = 1 AND RefreshTokenEnc IS NOT NULL AND KeyEnc IS NOT NULL);
    IF @Since IS NULL RETURN;
    DECLARE @Id INT;

    BEGIN TRANSACTION;
    SELECT TOP 1 @Id = b.TenantBackupId
    FROM dbo.TenantBackups b WITH (UPDLOCK, READPAST)
    WHERE b.Verified = 1 AND b.RemovedAt IS NULL AND b.RemoveNote IS NULL AND b.DriveFileId IS NULL
      AND b.FinishedAt >= @Since
      AND b.DriveTries < 3 AND (b.DriveTriedAt IS NULL OR b.DriveTriedAt < DATEADD(HOUR, -1, @Now))
      AND (b.DriveWorkerId IS NULL OR b.DriveClaimedAt < DATEADD(HOUR, -6, @Now))
    ORDER BY b.TenantBackupId;
    IF @Id IS NOT NULL
        UPDATE dbo.TenantBackups SET DriveWorkerId = @WorkerId, DriveClaimedAt = @Now WHERE TenantBackupId = @Id;
    COMMIT TRANSACTION;

    IF @Id IS NULL RETURN;
    SELECT b.TenantBackupId, b.CompanyId, c.CompanyCode, b.FilePath, b.Reason, b.Tier, b.StartedAt, b.SizeBytes
    FROM dbo.TenantBackups b
    JOIN dbo.Companies c ON c.CompanyId = b.CompanyId
    WHERE b.TenantBackupId = @Id;
END
GO

/* One copy done (@DriveFileId) or failed (@Error); the folder made on Drive is kept for the next. */
CREATE OR ALTER PROCEDURE dbo.sp_BackupDrive_Copied
    @TenantBackupId INT,
    @WorkerId       UNIQUEIDENTIFIER,
    @DriveFileId    NVARCHAR(200) = NULL,
    @Error          NVARCHAR(400) = NULL,
    @FolderId       NVARCHAR(200) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    BEGIN TRANSACTION;
    UPDATE dbo.TenantBackups
    SET DriveFileId = @DriveFileId,
        DriveCopiedAt = CASE WHEN @DriveFileId IS NOT NULL THEN @Now END,
        DriveError = CASE WHEN @DriveFileId IS NULL THEN LEFT(ISNULL(@Error, N'Failed.'), 400) END,
        DriveTries = DriveTries + 1, DriveTriedAt = @Now,
        DriveWorkerId = NULL, DriveClaimedAt = NULL
    WHERE TenantBackupId = @TenantBackupId AND (DriveWorkerId = @WorkerId OR DriveWorkerId IS NULL);
    UPDATE dbo.BackupDrive
    SET FolderId = ISNULL(@FolderId, FolderId),
        LastError = CASE WHEN @DriveFileId IS NULL THEN LEFT(ISNULL(@Error, N'Failed.'), 400) END
    WHERE BackupDriveId = 1;
    COMMIT TRANSACTION;
END
GO

/* Drive copies of backups whose file was removed: removed from Drive too. */
CREATE OR ALTER PROCEDURE dbo.sp_BackupDrive_ToRemove
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.BackupDrive WHERE BackupDriveId = 1 AND RefreshTokenEnc IS NOT NULL) RETURN;
    SELECT TOP (100) b.TenantBackupId, b.DriveFileId
    FROM dbo.TenantBackups b
    WHERE b.DriveFileId IS NOT NULL AND b.DriveRemovedAt IS NULL AND b.RemovedAt IS NOT NULL
    ORDER BY b.TenantBackupId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_BackupDrive_Removed
    @TenantBackupId INT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.TenantBackups SET DriveRemovedAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE TenantBackupId = @TenantBackupId AND DriveRemovedAt IS NULL;
END
GO

/* How full the account is (read each hour). */
CREATE OR ALTER PROCEDURE dbo.sp_BackupDrive_Quota
    @UsedBytes  BIGINT = NULL,
    @LimitBytes BIGINT = NULL,
    @Error      NVARCHAR(400) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.BackupDrive
    SET UsedBytes = CASE WHEN @Error IS NULL THEN @UsedBytes ELSE UsedBytes END,
        LimitBytes = CASE WHEN @Error IS NULL THEN @LimitBytes ELSE LimitBytes END,
        QuotaAt = CASE WHEN @Error IS NULL THEN DATEADD(MINUTE, 330, GETUTCDATE()) ELSE QuotaAt END,
        LastError = CASE WHEN @Error IS NOT NULL THEN LEFT(@Error, 400) ELSE LastError END
    WHERE BackupDriveId = 1;
END
GO

/* -----------------------------------------------------------------------------
   4. New versions of the console lists (columns added, nothing taken away)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_TenantBackups_Schedule
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Since DATETIME2(0) = DATEADD(HOUR, -26, DATEADD(MINUTE, 330, GETUTCDATE()));
    DECLARE @DriveOn BIT = ISNULL((SELECT CAST(CASE WHEN IsOn = 1 AND RefreshTokenEnc IS NOT NULL THEN 1 ELSE 0 END AS BIT) FROM dbo.BackupDrive WHERE BackupDriveId = 1), 0);
    SELECT CAST(dbo.fn_Setting_Int(N'ScheduledBackups', 0) AS BIT) AS IsOn,
           dbo.fn_Setting_Int(N'BackupHour', 2) AS Hour,
           ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'BackupCopyFolder'), N'') AS CopyFolder,
           dbo.fn_Setting_Int(N'BackupKeepDaily', 7) AS KeepDaily,
           dbo.fn_Setting_Int(N'BackupKeepWeekly', 4) AS KeepWeekly,
           dbo.fn_Setting_Int(N'BackupKeepMonthly', 3) AS KeepMonthly,
           (SELECT COUNT(*) FROM dbo.fn_DbScript_TargetCompanies()) AS Databases,
           (SELECT COUNT(DISTINCT b.CompanyId) FROM dbo.TenantBackups b JOIN dbo.fn_DbScript_TargetCompanies() t ON t.CompanyId = b.CompanyId
            WHERE b.Verified = 1 AND b.FinishedAt >= @Since) AS BackedUp26h,
           (SELECT MAX(b.FinishedAt) FROM dbo.TenantBackups b WHERE b.Reason = N'Scheduled') AS LastRunAt,
           @DriveOn AS DriveOn,
           (SELECT COUNT(DISTINCT b.CompanyId) FROM dbo.TenantBackups b JOIN dbo.fn_DbScript_TargetCompanies() t ON t.CompanyId = b.CompanyId
            WHERE b.DriveFileId IS NOT NULL AND b.DriveRemovedAt IS NULL AND b.FinishedAt >= @Since) AS OnDrive26h;
    -- always a second result (sp_TenantBackups_Missing returns none while the daily backups are off)
    IF dbo.fn_Setting_Int(N'ScheduledBackups', 0) = 1
        EXEC dbo.sp_TenantBackups_Missing;
    ELSE
        SELECT TOP (0) CAST(0 AS INT) AS CompanyId, CAST(N'' AS NVARCHAR(200)) AS CompanyName, CAST(N'' AS NVARCHAR(50)) AS CompanyCode,
               CAST(N'' AS NVARCHAR(128)) AS DatabaseName, CAST(NULL AS DATETIME2(0)) AS LastGoodAt, CAST(NULL AS NVARCHAR(1000)) AS LastError;

    -- the newest backup of each tenant whose copy to Drive failed, while the copy is on
    IF @DriveOn = 1
        SELECT x.TenantBackupId, x.CompanyId, x.CompanyName, x.CompanyCode, x.FinishedAt, x.DriveError, x.DriveTries,
               (SELECT MAX(b2.DriveCopiedAt) FROM dbo.TenantBackups b2 WHERE b2.CompanyId = x.CompanyId AND b2.DriveFileId IS NOT NULL) AS LastOnDriveAt
        FROM (
            SELECT b.TenantBackupId, b.CompanyId, c.CompanyName, c.CompanyCode, b.FinishedAt, b.DriveError, b.DriveTries,
                   ROW_NUMBER() OVER (PARTITION BY b.CompanyId ORDER BY b.TenantBackupId DESC) AS N
            FROM dbo.TenantBackups b
            JOIN dbo.Companies c ON c.CompanyId = b.CompanyId
            WHERE b.Verified = 1 AND b.RemovedAt IS NULL AND b.RemoveNote IS NULL AND b.DriveFileId IS NULL AND b.DriveError IS NOT NULL
              AND b.FinishedAt >= (SELECT OnSince FROM dbo.BackupDrive WHERE BackupDriveId = 1)
        ) x
        WHERE x.N = 1
          AND NOT EXISTS (SELECT 1 FROM dbo.TenantBackups b3 WHERE b3.CompanyId = x.CompanyId AND b3.DriveFileId IS NOT NULL AND b3.TenantBackupId > x.TenantBackupId)
        ORDER BY x.CompanyName;
    ELSE
        SELECT TOP (0) CAST(0 AS INT) AS TenantBackupId, CAST(0 AS INT) AS CompanyId, CAST(N'' AS NVARCHAR(200)) AS CompanyName,
               CAST(N'' AS NVARCHAR(50)) AS CompanyCode, CAST(NULL AS DATETIME2(0)) AS FinishedAt, CAST(NULL AS NVARCHAR(400)) AS DriveError,
               CAST(0 AS INT) AS DriveTries, CAST(NULL AS DATETIME2(0)) AS LastOnDriveAt;
END
GO

/* Every backup, newest first (for the console); @CompanyId NULL = all. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantBackups_List
    @CompanyId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT TOP (500) b.TenantBackupId, b.CompanyId, c.CompanyName, c.CompanyCode, b.ServerName, b.DatabaseName, b.FilePath,
           b.SizeBytes, b.Reason, b.StartedAt, b.FinishedAt, b.Verified, b.RemovedAt, b.RemoveNote,
           b.DriveFileId, b.DriveCopiedAt, b.DriveError, b.DriveRemovedAt
    FROM dbo.TenantBackups b
    JOIN dbo.Companies c ON c.CompanyId = b.CompanyId
    WHERE @CompanyId IS NULL OR b.CompanyId = @CompanyId
    ORDER BY b.TenantBackupId DESC;
END
GO

/* One tenant's backups (tenant page), now with their copy on Google Drive. */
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
           b.Error, b.CopyPath, b.CopyError, b.RemovedAt, b.DriveFileId, b.DriveError, b.DriveRemovedAt,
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

PRINT N'82_Backup_Google_Drive.sql done.';
GO
