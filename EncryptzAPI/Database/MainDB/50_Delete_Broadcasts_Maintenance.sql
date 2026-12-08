/* =============================================================================
   MainDB · 50 · Tenant delete, broadcasts, maintenance (read-only), ads
   -----------------------------------------------------------------------------
   SaaS plan, Phase 6 (docs/SaaS-Platform-Plan.md).

   ADDS
     Companies.DeleteRequestedAt, DeleteRequestedBy, DeleteReason, DeleteStep, DeleteError,
       DeleteWorkerId, DeleteHeartbeatAt, DeletedAt     a tenant delete and how far it got
     Companies.MaintenanceReadOnly    1 = this tenant is read-only while maintenance is on for
                                      selected tenants
     DbServers.BackupFolder           where the backups of that server's tenant databases go
                                      (a folder of the SQL server); empty = the platform setting
     TenantBackups                    the backup taken of each deleted tenant database
     PlatformBroadcasts               messages to users (all, or the users of chosen companies,
                                      an application, a plan or a partner), stored once
     PlatformBroadcastCompanies       the companies of a broadcast sent to chosen companies
     BroadcastReads                   who read (and who closed the banner of) a broadcast
     PlatformSettings                 TenantBackupFolder, TenantBackupRetentionDays (0 = keep),
                                      MaintenanceMode (Off, ReadOnly), MaintenanceScope (All,
                                      Selected), MaintenanceMessage, AdsFrameUrl (empty = no ads)
     procedures                       tenant delete (check, request, claim, step, backup, finish,
                                      cancel), backups, broadcasts (console, bell, banners),
                                      maintenance, ads; sp_Notification_ListMine / MarkRead and
                                      sp_Company_GetEntitlement re-created (same columns + new
                                      ones at the end)

   LIVE CLIENTS: nothing changes for a tenant until a platform user deletes it, sends a broadcast,
   switches maintenance on or sets the ads address. Maintenance is Off and ads are off. A company
   whose database was not built by the platform (no DbServer, a name not EZ_TEN_…) cannot be
   deleted from the console. The old API ignores everything here.

   Run in the SaaS main database AFTER 49_Db_Scripts.sql. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.DbScripts') IS NULL OR OBJECT_ID('dbo.CompanyStatusEvents') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 49_Db_Scripts.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Columns and settings
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('dbo.Companies', 'DeleteRequestedAt') IS NULL ALTER TABLE dbo.Companies ADD DeleteRequestedAt DATETIME2(0) NULL;
IF COL_LENGTH('dbo.Companies', 'DeleteRequestedBy') IS NULL ALTER TABLE dbo.Companies ADD DeleteRequestedBy INT NULL;
IF COL_LENGTH('dbo.Companies', 'DeleteReason') IS NULL      ALTER TABLE dbo.Companies ADD DeleteReason NVARCHAR(400) NULL;
IF COL_LENGTH('dbo.Companies', 'DeleteStep') IS NULL        ALTER TABLE dbo.Companies ADD DeleteStep NVARCHAR(20) NULL;
IF COL_LENGTH('dbo.Companies', 'DeleteError') IS NULL       ALTER TABLE dbo.Companies ADD DeleteError NVARCHAR(2000) NULL;
IF COL_LENGTH('dbo.Companies', 'DeleteWorkerId') IS NULL    ALTER TABLE dbo.Companies ADD DeleteWorkerId UNIQUEIDENTIFIER NULL;
IF COL_LENGTH('dbo.Companies', 'DeleteHeartbeatAt') IS NULL ALTER TABLE dbo.Companies ADD DeleteHeartbeatAt DATETIME2(0) NULL;
IF COL_LENGTH('dbo.Companies', 'DeletedAt') IS NULL         ALTER TABLE dbo.Companies ADD DeletedAt DATETIME2(0) NULL;
IF COL_LENGTH('dbo.Companies', 'MaintenanceReadOnly') IS NULL
    ALTER TABLE dbo.Companies ADD MaintenanceReadOnly BIT NOT NULL CONSTRAINT DF_Companies_MaintenanceReadOnly DEFAULT (0);
IF COL_LENGTH('dbo.DbServers', 'BackupFolder') IS NULL      ALTER TABLE dbo.DbServers ADD BackupFolder NVARCHAR(400) NULL;
GO

INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
SELECT v.SettingKey, v.SettingValue
FROM (VALUES (N'TenantBackupFolder', N''), (N'TenantBackupRetentionDays', N'0'),
             (N'MaintenanceMode', N'Off'), (N'MaintenanceScope', N'All'), (N'MaintenanceMessage', N''),
             (N'AdsFrameUrl', N'')) v (SettingKey, SettingValue)
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = v.SettingKey);
GO

/* -----------------------------------------------------------------------------
   2. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.TenantBackups') IS NULL
CREATE TABLE dbo.TenantBackups
(
    TenantBackupId  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_TenantBackups PRIMARY KEY,
    CompanyId       INT            NOT NULL CONSTRAINT FK_TenantBackups_Company REFERENCES dbo.Companies(CompanyId),
    ServerName      NVARCHAR(200)  NOT NULL,
    DatabaseName    NVARCHAR(128)  NOT NULL,
    FilePath        NVARCHAR(600)  NOT NULL,
    SizeBytes       BIGINT         NULL,
    Reason          NVARCHAR(20)   NOT NULL CONSTRAINT DF_TenantBackups_Reason DEFAULT (N'Delete'),
    StartedAt       DATETIME2(0)   NOT NULL,
    FinishedAt      DATETIME2(0)   NOT NULL CONSTRAINT DF_TenantBackups_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    Verified        BIT            NOT NULL CONSTRAINT DF_TenantBackups_Verified DEFAULT (0),
    RequestedBy     INT            NULL,
    RemovedAt       DATETIME2(0)   NULL,
    RemoveNote      NVARCHAR(400)  NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_TenantBackups_Company' AND object_id = OBJECT_ID('dbo.TenantBackups'))
    CREATE INDEX IX_TenantBackups_Company ON dbo.TenantBackups(CompanyId, TenantBackupId DESC);
GO

IF OBJECT_ID('dbo.PlatformBroadcasts') IS NULL
CREATE TABLE dbo.PlatformBroadcasts
(
    BroadcastId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlatformBroadcasts PRIMARY KEY,
    Title           NVARCHAR(200)  NOT NULL,
    Body            NVARCHAR(1000) NOT NULL CONSTRAINT DF_PlatformBroadcasts_Body DEFAULT (N''),
    Link            NVARCHAR(300)  NOT NULL CONSTRAINT DF_PlatformBroadcasts_Link DEFAULT (N''),
    Severity        NVARCHAR(10)   NOT NULL CONSTRAINT DF_PlatformBroadcasts_Severity DEFAULT (N'Info'),   -- Info, Warning, Critical
    Target          NVARCHAR(12)   NOT NULL CONSTRAINT DF_PlatformBroadcasts_Target DEFAULT (N'All'),      -- All, Companies, Product, Plan, Partner
    TargetId        INT            NULL,                                                                   -- the ModuleId, PlanId or PartnerId
    AdminsOnly      BIT            NOT NULL CONSTRAINT DF_PlatformBroadcasts_AdminsOnly DEFAULT (0),
    ShowAsBanner    BIT            NOT NULL CONSTRAINT DF_PlatformBroadcasts_Banner DEFAULT (0),
    StartsAt        DATETIME2(0)   NOT NULL,
    ExpiresAt       DATETIME2(0)   NULL,
    Status          NVARCHAR(12)   NOT NULL CONSTRAINT DF_PlatformBroadcasts_Status DEFAULT (N'Draft'),    -- Draft, Published, Withdrawn
    CreatedBy       INT            NOT NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_PlatformBroadcasts_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    UpdatedBy       INT            NULL,
    UpdatedAt       DATETIME2(0)   NULL,
    PublishedBy     INT            NULL,
    PublishedAt     DATETIME2(0)   NULL,
    WithdrawnBy     INT            NULL,
    WithdrawnAt     DATETIME2(0)   NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT CK_PlatformBroadcasts_Severity CHECK (Severity IN (N'Info', N'Warning', N'Critical')),
    CONSTRAINT CK_PlatformBroadcasts_Target CHECK (Target IN (N'All', N'Companies', N'Product', N'Plan', N'Partner')),
    CONSTRAINT CK_PlatformBroadcasts_Status CHECK (Status IN (N'Draft', N'Published', N'Withdrawn'))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformBroadcasts_Live' AND object_id = OBJECT_ID('dbo.PlatformBroadcasts'))
    CREATE INDEX IX_PlatformBroadcasts_Live ON dbo.PlatformBroadcasts(Status, StartsAt) INCLUDE (ExpiresAt, Target, TargetId, AdminsOnly, ShowAsBanner);
GO

IF OBJECT_ID('dbo.PlatformBroadcastCompanies') IS NULL
CREATE TABLE dbo.PlatformBroadcastCompanies
(
    BroadcastId     INT NOT NULL CONSTRAINT FK_PBC_Broadcast REFERENCES dbo.PlatformBroadcasts(BroadcastId),
    CompanyId       INT NOT NULL CONSTRAINT FK_PBC_Company REFERENCES dbo.Companies(CompanyId),
    CONSTRAINT PK_PlatformBroadcastCompanies PRIMARY KEY (BroadcastId, CompanyId)
);
GO

IF OBJECT_ID('dbo.BroadcastReads') IS NULL
CREATE TABLE dbo.BroadcastReads
(
    BroadcastId     INT          NOT NULL CONSTRAINT FK_BroadcastReads_Broadcast REFERENCES dbo.PlatformBroadcasts(BroadcastId),
    UserId          INT          NOT NULL CONSTRAINT FK_BroadcastReads_User REFERENCES dbo.Users(UserId),
    ReadAt          DATETIME     NOT NULL CONSTRAINT DF_BroadcastReads_ReadAt DEFAULT (GETDATE()),
    DismissedAt     DATETIME     NULL,
    CONSTRAINT PK_BroadcastReads PRIMARY KEY (UserId, BroadcastId)
);
GO

/* -----------------------------------------------------------------------------
   3. Permissions: broadcasts.send and ads.manage exist (script 42)
   ----------------------------------------------------------------------------- */

/* -----------------------------------------------------------------------------
   4. Tenant delete
   ----------------------------------------------------------------------------- */
/* Where the backup of a company's database goes: its server's folder, else the platform setting. */
CREATE OR ALTER FUNCTION dbo.fn_Tenant_BackupFolder(@CompanyId INT)
RETURNS NVARCHAR(400)
AS
BEGIN
    RETURN (SELECT COALESCE(NULLIF(LTRIM(RTRIM(s.BackupFolder)), N''),
                            NULLIF(LTRIM(RTRIM((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'TenantBackupFolder'))), N''))
            FROM dbo.Companies c
            LEFT JOIN dbo.DbServers s ON s.DbServerId = c.DbServerId
            WHERE c.CompanyId = @CompanyId);
END
GO

/* What the delete dialog shows: the company, why it can or cannot be deleted, and its backups. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantDelete_Check
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.CompanyId, c.CompanyName, c.CompanyCode, c.Status, c.ProvisionStatus, c.DatabaseName,
           c.DbServerId, s.ServerName, CAST(ISNULL(s.IsActive, 0) AS BIT) AS ServerActive,
           dbo.fn_Tenant_BackupFolder(c.CompanyId) AS BackupFolder,
           (SELECT COUNT(*) FROM dbo.CompanyUsers cu WHERE cu.CompanyId = c.CompanyId AND cu.IsActive = 1) AS ActiveUsers,
           (SELECT COUNT(*) FROM dbo.PlatformInvoices i WHERE i.CompanyId = c.CompanyId) AS Invoices,
           c.DeleteRequestedAt, pu.FullName AS DeleteRequestedByName, c.DeleteReason, c.DeleteStep, c.DeleteError, c.DeletedAt,
           CAST(CASE WHEN c.DeleteWorkerId IS NULL THEN 0 ELSE 1 END AS BIT) AS DeleteStarted
    FROM dbo.Companies c
    LEFT JOIN dbo.DbServers s ON s.DbServerId = c.DbServerId
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = c.DeleteRequestedBy
    WHERE c.CompanyId = @CompanyId;

    SELECT b.TenantBackupId, b.CompanyId, b.ServerName, b.DatabaseName, b.FilePath, b.SizeBytes, b.Reason,
           b.StartedAt, b.FinishedAt, b.Verified, b.RemovedAt, b.RemoveNote
    FROM dbo.TenantBackups b
    WHERE b.CompanyId = @CompanyId
    ORDER BY b.TenantBackupId DESC;
END
GO

/* Queues the delete: the company is Deleting (its users are refused at once), the worker takes it.
   @ConfirmCode must be the company code, as typed in the dialog. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantDelete_Request
    @CompanyId   INT,
    @ConfirmCode NVARCHAR(50),
    @Reason      NVARCHAR(400),
    @SavedBy     INT,
    @Ip          NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Reason = NULLIF(LTRIM(RTRIM(ISNULL(@Reason, N''))), N'');

    BEGIN TRANSACTION;
    DECLARE @Status NVARCHAR(20), @Code NVARCHAR(50), @Prov NVARCHAR(20), @Db NVARCHAR(128), @ServerId INT, @IsActive BIT;
    SELECT @Status = Status, @Code = CompanyCode, @Prov = ProvisionStatus, @Db = DatabaseName, @ServerId = DbServerId, @IsActive = IsActive
    FROM dbo.Companies WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId;

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF @Status IS NULL SET @Fail = N'Tenant not found.';
    ELSE IF @Status NOT IN (N'Active', N'Suspended', N'DeleteFailed') SET @Fail = N'This tenant is already being deleted or was deleted.';
    ELSE IF @Reason IS NULL SET @Fail = N'Give the reason.';
    ELSE IF UPPER(LTRIM(RTRIM(ISNULL(@ConfirmCode, N'')))) <> UPPER(LTRIM(RTRIM(ISNULL(@Code, N'')))) SET @Fail = N'Type the company code exactly to confirm.';
    ELSE IF @Prov <> N'Ready' OR @ServerId IS NULL OR ISNULL(@Db, N'') NOT LIKE N'EZ[_]TEN[_]%'
        SET @Fail = N'This company''s database was not built by the platform. Delete it by hand on its server.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.DbServers WHERE DbServerId = @ServerId AND IsActive = 1)
        SET @Fail = N'The database server of this company is not active.';
    ELSE IF dbo.fn_Tenant_BackupFolder(@CompanyId) IS NULL
        SET @Fail = N'Set the backup folder first (Maintenance and backups, or the database server).';
    ELSE IF EXISTS (SELECT 1 FROM dbo.DbScriptRunTargets t JOIN dbo.DbScriptRuns r ON r.RunId = t.RunId
                    WHERE t.CompanyId = @CompanyId AND t.Status = 'Running')
        SET @Fail = N'A company script is running on this database. Try again when it has finished.';
    IF @Fail IS NOT NULL
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, @Fail AS Message; RETURN; END

    UPDATE dbo.Companies
    SET Status = N'Deleting', IsActive = 0,
        DeleteRequestedAt = DATEADD(MINUTE, 330, GETUTCDATE()), DeleteRequestedBy = @SavedBy, DeleteReason = @Reason,
        DeleteStep = N'Queued', DeleteError = NULL, DeleteWorkerId = NULL, DeleteHeartbeatAt = NULL,
        EntitlementVersion = EntitlementVersion + 1
    WHERE CompanyId = @CompanyId;

    -- runs not started yet skip it
    UPDATE t SET Status = 'Skipped', FinishedAt = SYSUTCDATETIME(), Message = N'The company is being deleted.'
    FROM dbo.DbScriptRunTargets t WHERE t.CompanyId = @CompanyId AND t.Status = 'Queued';

    INSERT INTO dbo.CompanyStatusEvents (CompanyId, OldStatus, NewStatus, Reason, PlatformUserId)
    VALUES (@CompanyId, @Status, N'Deleting', @Reason, @SavedBy);

    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @Before NVARCHAR(MAX) = (SELECT @Status AS Status, @IsActive AS IsActive, @Db AS DatabaseName FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @After NVARCHAR(MAX) = (SELECT N'Deleting' AS Status, @Reason AS Reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'tenant.delete', @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Deleting. Its users are refused now; the database is backed up, checked and then dropped.' AS Message;
END
GO

/* A delete not started yet, or one that failed, is called off: the company is Suspended (its database is still there). */
CREATE OR ALTER PROCEDURE dbo.sp_TenantDelete_Cancel
    @CompanyId INT,
    @Reason    NVARCHAR(400),
    @SavedBy   INT,
    @Ip        NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Reason = NULLIF(LTRIM(RTRIM(ISNULL(@Reason, N''))), N'');
    IF @Reason IS NULL BEGIN SELECT CAST(0 AS INT) AS Success, N'Give the reason.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @Status NVARCHAR(20), @Worker UNIQUEIDENTIFIER;
    SELECT @Status = Status, @Worker = DeleteWorkerId FROM dbo.Companies WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId;

    IF @Status IS NULL OR NOT (@Status = N'DeleteFailed' OR (@Status = N'Deleting' AND @Worker IS NULL))
    BEGIN ROLLBACK TRANSACTION;
          SELECT CAST(0 AS INT) AS Success, N'Only a delete that has not started, or one that failed, can be called off.' AS Message; RETURN; END

    UPDATE dbo.Companies
    SET Status = N'Suspended', IsActive = 0, SuspendReason = @Reason, SuspendedAt = DATEADD(MINUTE, 330, GETUTCDATE()),
        DeleteStep = NULL, DeleteWorkerId = NULL, DeleteHeartbeatAt = NULL, EntitlementVersion = EntitlementVersion + 1
    WHERE CompanyId = @CompanyId;

    INSERT INTO dbo.CompanyStatusEvents (CompanyId, OldStatus, NewStatus, Reason, PlatformUserId)
    VALUES (@CompanyId, @Status, N'Suspended', @Reason, @SavedBy);

    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT N'Suspended' AS Status, @Reason AS Reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'tenant.deletecancel', @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'The delete is called off. The tenant is suspended; reactivate it to let its users in.' AS Message;
END
GO

/* The worker takes one company to delete: queued, or one whose worker was silent for 15 minutes. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantDelete_Claim
    @WorkerId UNIQUEIDENTIFIER
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @CompanyId INT;

    BEGIN TRANSACTION;
    SELECT TOP 1 @CompanyId = c.CompanyId
    FROM dbo.Companies c WITH (UPDLOCK, READPAST)
    WHERE c.Status = N'Deleting'
      AND (c.DeleteWorkerId IS NULL OR c.DeleteHeartbeatAt < DATEADD(MINUTE, -15, @Now))
    ORDER BY c.DeleteRequestedAt, c.CompanyId;

    IF @CompanyId IS NOT NULL
        UPDATE dbo.Companies SET DeleteWorkerId = @WorkerId, DeleteHeartbeatAt = @Now WHERE CompanyId = @CompanyId;
    COMMIT TRANSACTION;

    SELECT c.CompanyId, c.CompanyCode, c.DatabaseName, c.DeleteStep, c.DeleteRequestedBy,
           ISNULL(s.ServerName, N'') AS ServerName, ISNULL(s.AdminUser, N'') AS AdminUser,
           ISNULL(s.AdminPasswordEnc, N'') AS AdminPasswordEnc, ISNULL(s.ExtraOptions, N'') AS ExtraOptions,
           ISNULL(dbo.fn_Tenant_BackupFolder(c.CompanyId), N'') AS BackupFolder,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.TenantBackups b WHERE b.CompanyId = c.CompanyId AND b.Verified = 1
                                  AND b.DatabaseName = c.DatabaseName AND b.StartedAt >= c.DeleteRequestedAt) THEN 1 ELSE 0 END AS BIT) AS HasBackup
    FROM dbo.Companies c
    LEFT JOIN dbo.DbServers s ON s.DbServerId = c.DbServerId
    WHERE c.CompanyId = @CompanyId;
END
GO

/* The worker is at a step (Backup, Verify, Drop). Go = 0: the company is no longer this worker's. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantDelete_Step
    @CompanyId INT,
    @WorkerId  UNIQUEIDENTIFIER,
    @Step      NVARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.Companies
    SET DeleteStep = @Step, DeleteHeartbeatAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE CompanyId = @CompanyId AND DeleteWorkerId = @WorkerId AND Status = N'Deleting';
    SELECT CAST(CASE WHEN @@ROWCOUNT = 1 THEN 1 ELSE 0 END AS BIT) AS Go;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_TenantBackup_Record
    @CompanyId    INT,
    @WorkerId     UNIQUEIDENTIFIER,
    @ServerName   NVARCHAR(200),
    @DatabaseName NVARCHAR(128),
    @FilePath     NVARCHAR(600),
    @SizeBytes    BIGINT = NULL,
    @StartedAt    DATETIME2(0),
    @Verified     BIT
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND DeleteWorkerId = @WorkerId AND Status = N'Deleting')
    BEGIN SELECT CAST(0 AS INT) AS TenantBackupId; RETURN; END

    INSERT INTO dbo.TenantBackups (CompanyId, ServerName, DatabaseName, FilePath, SizeBytes, Reason, StartedAt, Verified, RequestedBy)
    SELECT @CompanyId, @ServerName, @DatabaseName, @FilePath, @SizeBytes, N'Delete', @StartedAt, @Verified, c.DeleteRequestedBy
    FROM dbo.Companies c WHERE c.CompanyId = @CompanyId;
    SELECT CAST(SCOPE_IDENTITY() AS INT) AS TenantBackupId;
END
GO

/* The end of a delete: Deleted, or DeleteFailed with the error (the database is left in place). */
CREATE OR ALTER PROCEDURE dbo.sp_TenantDelete_Finish
    @CompanyId INT,
    @WorkerId  UNIQUEIDENTIFIER,
    @Error     NVARCHAR(2000) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    DECLARE @By INT, @Step NVARCHAR(20);
    SELECT @By = DeleteRequestedBy, @Step = DeleteStep
    FROM dbo.Companies WITH (UPDLOCK, HOLDLOCK)
    WHERE CompanyId = @CompanyId AND DeleteWorkerId = @WorkerId AND Status = N'Deleting';
    IF @@ROWCOUNT = 0 BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success; RETURN; END

    DECLARE @New NVARCHAR(20) = CASE WHEN @Error IS NULL THEN N'Deleted' ELSE N'DeleteFailed' END;
    UPDATE dbo.Companies
    SET Status = @New, IsActive = 0,
        DeleteStep = CASE WHEN @Error IS NULL THEN N'Done' ELSE DeleteStep END,
        DeleteError = LEFT(@Error, 2000),
        DeletedAt = CASE WHEN @Error IS NULL THEN DATEADD(MINUTE, 330, GETUTCDATE()) END,
        DeleteWorkerId = NULL, DeleteHeartbeatAt = NULL,
        EntitlementVersion = EntitlementVersion + 1
    WHERE CompanyId = @CompanyId;

    INSERT INTO dbo.CompanyStatusEvents (CompanyId, OldStatus, NewStatus, Reason, PlatformUserId)
    VALUES (@CompanyId, N'Deleting', @New, ISNULL(LEFT(@Error, 400), N'The database was backed up, checked and dropped.'), @By);

    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @New AS Status, @Step AS Step, LEFT(@Error, 400) AS Error FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @Action NVARCHAR(80) = CASE WHEN @Error IS NULL THEN N'tenant.deleted' ELSE N'tenant.deletefailed' END;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @By, @Action = @Action, @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @AfterJson = @After;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success;
END
GO

/* Every backup, newest first (for the console); @CompanyId NULL = all. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantBackups_List
    @CompanyId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT TOP (500) b.TenantBackupId, b.CompanyId, c.CompanyName, c.CompanyCode, b.ServerName, b.DatabaseName, b.FilePath,
           b.SizeBytes, b.Reason, b.StartedAt, b.FinishedAt, b.Verified, b.RemovedAt, b.RemoveNote
    FROM dbo.TenantBackups b
    JOIN dbo.Companies c ON c.CompanyId = b.CompanyId
    WHERE @CompanyId IS NULL OR b.CompanyId = @CompanyId
    ORDER BY b.TenantBackupId DESC;
END
GO

/* Backup files older than the retention days (0 = keep for ever) that are not removed yet. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantBackups_Expired
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Days INT = ISNULL((SELECT TRY_CAST(SettingValue AS INT) FROM dbo.PlatformSettings WHERE SettingKey = N'TenantBackupRetentionDays'), 0);
    IF @Days <= 0 RETURN;
    SELECT TOP (100) b.TenantBackupId, b.FilePath
    FROM dbo.TenantBackups b
    WHERE b.RemovedAt IS NULL AND b.RemoveNote IS NULL
      AND b.FinishedAt < DATEADD(DAY, -@Days, DATEADD(MINUTE, 330, GETUTCDATE()))
    ORDER BY b.TenantBackupId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_TenantBackup_Removed
    @TenantBackupId INT,
    @Removed        BIT,
    @Note           NVARCHAR(400) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.TenantBackups
    SET RemovedAt = CASE WHEN @Removed = 1 THEN DATEADD(MINUTE, 330, GETUTCDATE()) END, RemoveNote = LEFT(@Note, 400)
    WHERE TenantBackupId = @TenantBackupId AND RemovedAt IS NULL;
END
GO

/* -----------------------------------------------------------------------------
   5. Maintenance
   ----------------------------------------------------------------------------- */
/* 1 = the company is read-only now (maintenance ReadOnly, for all tenants or for this one). */
CREATE OR ALTER FUNCTION dbo.fn_Company_ReadOnly(@CompanyId INT)
RETURNS BIT
AS
BEGIN
    DECLARE @Mode NVARCHAR(400) = (SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'MaintenanceMode');
    IF ISNULL(@Mode, N'Off') <> N'ReadOnly' RETURN 0;
    IF ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'MaintenanceScope'), N'All') = N'All' RETURN 1;
    RETURN (SELECT CAST(ISNULL(MAX(CAST(MaintenanceReadOnly AS INT)), 0) AS BIT) FROM dbo.Companies WHERE CompanyId = @CompanyId);
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Maintenance_Get
AS
BEGIN
    SET NOCOUNT ON;
    SELECT ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'MaintenanceMode'), N'Off')   AS Mode,
           ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'MaintenanceScope'), N'All')  AS Scope,
           ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'MaintenanceMessage'), N'')   AS Message,
           ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'TenantBackupFolder'), N'')   AS BackupFolder,
           ISNULL((SELECT TRY_CAST(SettingValue AS INT) FROM dbo.PlatformSettings WHERE SettingKey = N'TenantBackupRetentionDays'), 0) AS RetentionDays,
           (SELECT MAX(UpdatedAt) FROM dbo.PlatformSettings WHERE SettingKey IN (N'MaintenanceMode', N'MaintenanceScope', N'MaintenanceMessage')) AS UpdatedAt;

    SELECT c.CompanyId, c.CompanyName, c.CompanyCode
    FROM dbo.Companies c
    WHERE c.MaintenanceReadOnly = 1
    ORDER BY c.CompanyName;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Maintenance_Save
    @Mode    NVARCHAR(10),
    @Scope   NVARCHAR(10),
    @Message NVARCHAR(400),
    @SavedBy INT,
    @Ip      NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF @Mode NOT IN (N'Off', N'ReadOnly') OR @Scope NOT IN (N'All', N'Selected')
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Choose the mode and the tenants.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @Before NVARCHAR(MAX) = (SELECT
        (SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'MaintenanceMode') AS Mode,
        (SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'MaintenanceScope') AS Scope,
        (SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'MaintenanceMessage') AS Message
        FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    MERGE dbo.PlatformSettings AS t
    USING (VALUES (N'MaintenanceMode', @Mode), (N'MaintenanceScope', @Scope), (N'MaintenanceMessage', LEFT(ISNULL(@Message, N''), 400))) AS s (SettingKey, SettingValue)
    ON t.SettingKey = s.SettingKey
    WHEN MATCHED THEN UPDATE SET SettingValue = s.SettingValue, UpdatedAt = GETDATE(), UpdatedBy = @SavedBy
    WHEN NOT MATCHED THEN INSERT (SettingKey, SettingValue, UpdatedBy) VALUES (s.SettingKey, s.SettingValue, @SavedBy);

    DECLARE @After NVARCHAR(MAX) = (SELECT @Mode AS Mode, @Scope AS Scope, @Message AS Message FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'maintenance.save', @EntityType = N'Setting',
         @EntityId = N'Maintenance', @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success,
           CASE WHEN @Mode = N'Off' THEN N'Maintenance is off. Tenants can save again within half a minute.'
                ELSE N'Read-only is on. Saving is refused within half a minute; reading keeps working.' END AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Maintenance_SetCompany
    @CompanyId INT,
    @On        BIT,
    @SavedBy   INT,
    @Ip        NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    UPDATE dbo.Companies SET MaintenanceReadOnly = @On, EntitlementVersion = EntitlementVersion + 1 WHERE CompanyId = @CompanyId;
    IF @@ROWCOUNT = 0 BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Tenant not found.' AS Message; RETURN; END
    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @On AS MaintenanceReadOnly FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'maintenance.company', @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, CASE WHEN @On = 1 THEN N'Added to the tenants of maintenance.' ELSE N'Removed.' END AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Backups_SaveSettings
    @Folder        NVARCHAR(400),
    @RetentionDays INT,
    @SavedBy       INT,
    @Ip            NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF @RetentionDays < 0 OR @RetentionDays > 3650
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Keep backups 0 (for ever) to 3650 days.' AS Message; RETURN; END
    BEGIN TRANSACTION;
    MERGE dbo.PlatformSettings AS t
    USING (VALUES (N'TenantBackupFolder', LTRIM(RTRIM(ISNULL(@Folder, N'')))), (N'TenantBackupRetentionDays', CAST(@RetentionDays AS NVARCHAR(10)))) AS s (SettingKey, SettingValue)
    ON t.SettingKey = s.SettingKey
    WHEN MATCHED THEN UPDATE SET SettingValue = s.SettingValue, UpdatedAt = GETDATE(), UpdatedBy = @SavedBy
    WHEN NOT MATCHED THEN INSERT (SettingKey, SettingValue, UpdatedBy) VALUES (s.SettingKey, s.SettingValue, @SavedBy);
    DECLARE @After NVARCHAR(MAX) = (SELECT @Folder AS Folder, @RetentionDays AS RetentionDays FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'backups.settings', @EntityType = N'Setting',
         @EntityId = N'TenantBackups', @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Saved.' AS Message;
END
GO

/* -----------------------------------------------------------------------------
   6. Ads
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Ads_Get
AS
BEGIN
    SET NOCOUNT ON;
    SELECT ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'AdsFrameUrl'), N'') AS FrameUrl;
    SELECT p.PlanId, p.PlanName, m.ModuleName,
           (SELECT COUNT(DISTINCT s.CompanyId) FROM dbo.CompanySubscriptions s JOIN dbo.Companies c ON c.CompanyId = s.CompanyId
            WHERE s.PlanId = p.PlanId AND s.State <> N'Cancelled' AND c.BillingState = N'Managed') AS Tenants
    FROM dbo.Plans p JOIN dbo.Modules m ON m.ModuleId = p.ModuleId
    WHERE p.ShowAds = 1 AND p.IsActive = 1
    ORDER BY m.ModuleName, p.SortOrder;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Ads_Save
    @FrameUrl NVARCHAR(300),
    @SavedBy  INT,
    @Ip       NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    MERGE dbo.PlatformSettings AS t
    USING (VALUES (N'AdsFrameUrl', LTRIM(RTRIM(ISNULL(@FrameUrl, N''))))) AS s (SettingKey, SettingValue)
    ON t.SettingKey = s.SettingKey
    WHEN MATCHED THEN UPDATE SET SettingValue = s.SettingValue, UpdatedAt = GETDATE(), UpdatedBy = @SavedBy
    WHEN NOT MATCHED THEN INSERT (SettingKey, SettingValue, UpdatedBy) VALUES (s.SettingKey, s.SettingValue, @SavedBy);
    DECLARE @After NVARCHAR(MAX) = (SELECT @FrameUrl AS FrameUrl FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'ads.settings', @EntityType = N'Setting',
         @EntityId = N'Ads', @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success,
           CASE WHEN LTRIM(RTRIM(ISNULL(@FrameUrl, N''))) = N'' THEN N'Ads are off.' ELSE N'Saved. Tenants on a plan with ads see them within half a minute.' END AS Message;
END
GO

/* -----------------------------------------------------------------------------
   7. Entitlement: re-created from script 48 with ReadOnly, MaintenanceMessage and AdsFrameUrl
      at the end of set 1 (the API of script 48 reads its columns by name and ignores these)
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
           c.SuspendReason,
           dbo.fn_Company_ReadOnly(c.CompanyId)   AS ReadOnly,
           ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'MaintenanceMessage'), N'') AS MaintenanceMessage,
           ISNULL((SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'AdsFrameUrl'), N'') AS AdsFrameUrl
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
   8. Broadcasts
   ----------------------------------------------------------------------------- */
/* The broadcasts a user gets now: published, started, not expired, and aimed at them. */
CREATE OR ALTER FUNCTION dbo.fn_Broadcasts_ForUser(@UserId INT, @Now DATETIME2(0))
RETURNS TABLE
AS
RETURN
    SELECT b.BroadcastId
    FROM dbo.PlatformBroadcasts b
    WHERE b.Status = N'Published' AND b.StartsAt <= @Now AND (b.ExpiresAt IS NULL OR b.ExpiresAt > @Now)
      AND (   (b.Target = N'All' AND b.AdminsOnly = 0)
           OR EXISTS (
                SELECT 1
                FROM dbo.CompanyUsers cu
                JOIN dbo.Companies c ON c.CompanyId = cu.CompanyId
                WHERE cu.UserId = @UserId AND cu.IsActive = 1 AND c.Status IN (N'Active', N'Suspended')
                  AND (b.AdminsOnly = 0 OR LTRIM(RTRIM(cu.RoleInCompany)) IN (N'Admin', N'CompanyAdmin'))
                  AND (   b.Target = N'All'
                       OR (b.Target = N'Companies' AND EXISTS (SELECT 1 FROM dbo.PlatformBroadcastCompanies bc
                                                              WHERE bc.BroadcastId = b.BroadcastId AND bc.CompanyId = c.CompanyId))
                       OR (b.Target = N'Partner' AND c.PartnerId = b.TargetId)
                       OR (b.Target = N'Product' AND EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s
                                                            WHERE s.CompanyId = c.CompanyId AND s.ModuleId = b.TargetId AND s.State <> N'Cancelled'))
                       OR (b.Target = N'Plan' AND EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s
                                                         WHERE s.CompanyId = c.CompanyId AND s.PlanId = b.TargetId AND s.State <> N'Cancelled')))));
GO

/* The bell: the user's own notifications and the broadcasts for them (a broadcast has the
   negative of its id). Same columns as script 24. */
CREATE OR ALTER PROCEDURE dbo.sp_Notification_ListMine
    @UserId INT,
    @Top    INT = 50
AS
BEGIN
    SET NOCOUNT ON;
    SET @Top = CASE WHEN ISNULL(@Top, 50) < 1 THEN 50 WHEN @Top > 200 THEN 200 ELSE @Top END;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Live TABLE (BroadcastId INT PRIMARY KEY);
    INSERT INTO @Live SELECT BroadcastId FROM dbo.fn_Broadcasts_ForUser(@UserId, @Now);

    SELECT TOP (@Top) x.NotificationId, x.App, x.Kind, x.Title, x.Body, x.Link, x.CompanyId, x.CreatedAt, x.IsRead
    FROM (
        SELECT own.NotificationId, own.App, own.Kind, own.Title, own.Body, own.Link, own.CompanyId, own.CreatedAt, own.IsRead
        FROM (SELECT TOP (@Top) n.NotificationId, n.App, n.Kind, n.Title, n.Body, n.Link, n.CompanyId, n.CreatedAt,
                     CAST(CASE WHEN n.ReadAt IS NULL THEN 0 ELSE 1 END AS BIT) AS IsRead
              FROM dbo.Notifications n
              WHERE n.UserId = @UserId
              ORDER BY n.CreatedAt DESC, n.NotificationId DESC) own
        UNION ALL
        SELECT -CAST(b.BroadcastId AS BIGINT), N'PLATFORM', N'Broadcast' + b.Severity, b.Title, b.Body, b.Link, NULL,
               CAST(b.StartsAt AS DATETIME),
               CAST(CASE WHEN r.UserId IS NULL THEN 0 ELSE 1 END AS BIT)
        FROM @Live l
        JOIN dbo.PlatformBroadcasts b ON b.BroadcastId = l.BroadcastId
        LEFT JOIN dbo.BroadcastReads r ON r.BroadcastId = b.BroadcastId AND r.UserId = @UserId
    ) x
    ORDER BY x.CreatedAt DESC, x.NotificationId DESC;

    SELECT (SELECT COUNT(*) FROM dbo.Notifications n WHERE n.UserId = @UserId AND n.ReadAt IS NULL)
         + (SELECT COUNT(*) FROM @Live l WHERE NOT EXISTS (SELECT 1 FROM dbo.BroadcastReads r WHERE r.BroadcastId = l.BroadcastId AND r.UserId = @UserId))
           AS Unread;
END
GO

/* One notification as read (a negative id is a broadcast), or all of them when @NotificationId is NULL. */
CREATE OR ALTER PROCEDURE dbo.sp_Notification_MarkRead
    @UserId         INT,
    @NotificationId BIGINT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Live TABLE (BroadcastId INT PRIMARY KEY);
    INSERT INTO @Live SELECT BroadcastId FROM dbo.fn_Broadcasts_ForUser(@UserId, @Now);

    IF @NotificationId IS NULL OR @NotificationId > 0
        UPDATE dbo.Notifications
        SET ReadAt = GETDATE()
        WHERE UserId = @UserId AND ReadAt IS NULL
          AND (@NotificationId IS NULL OR NotificationId = @NotificationId);

    IF @NotificationId IS NULL OR @NotificationId < 0
        INSERT INTO dbo.BroadcastReads (BroadcastId, UserId)
        SELECT l.BroadcastId, @UserId
        FROM @Live l
        WHERE (@NotificationId IS NULL OR l.BroadcastId = -@NotificationId)
          AND NOT EXISTS (SELECT 1 FROM dbo.BroadcastReads r WHERE r.BroadcastId = l.BroadcastId AND r.UserId = @UserId);

    SELECT (SELECT COUNT(*) FROM dbo.Notifications WHERE UserId = @UserId AND ReadAt IS NULL)
         + (SELECT COUNT(*) FROM @Live l WHERE NOT EXISTS (SELECT 1 FROM dbo.BroadcastReads r WHERE r.BroadcastId = l.BroadcastId AND r.UserId = @UserId))
           AS Unread;
END
GO

/* The banners a user sees now: live broadcasts shown as a banner that the user did not close
   (a Critical one cannot be closed). */
CREATE OR ALTER PROCEDURE dbo.sp_Broadcast_Banners
    @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SELECT TOP (3) b.BroadcastId, b.Title, b.Body, b.Link, b.Severity, b.StartsAt, b.ExpiresAt
    FROM dbo.fn_Broadcasts_ForUser(@UserId, @Now) f
    JOIN dbo.PlatformBroadcasts b ON b.BroadcastId = f.BroadcastId
    LEFT JOIN dbo.BroadcastReads r ON r.BroadcastId = b.BroadcastId AND r.UserId = @UserId
    WHERE b.ShowAsBanner = 1 AND (r.DismissedAt IS NULL OR b.Severity = N'Critical')
    ORDER BY CASE b.Severity WHEN N'Critical' THEN 0 WHEN N'Warning' THEN 1 ELSE 2 END, b.StartsAt DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Broadcast_Dismiss
    @UserId      INT,
    @BroadcastId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    IF NOT EXISTS (SELECT 1 FROM dbo.fn_Broadcasts_ForUser(@UserId, @Now) WHERE BroadcastId = @BroadcastId) RETURN;
    MERGE dbo.BroadcastReads AS t
    USING (SELECT @BroadcastId AS BroadcastId, @UserId AS UserId) AS s ON t.BroadcastId = s.BroadcastId AND t.UserId = s.UserId
    WHEN MATCHED THEN UPDATE SET DismissedAt = GETDATE()
    WHEN NOT MATCHED THEN INSERT (BroadcastId, UserId, DismissedAt) VALUES (s.BroadcastId, s.UserId, GETDATE());
END
GO

/* How many users a broadcast reaches (shown before and after publishing). */
CREATE OR ALTER FUNCTION dbo.fn_Broadcast_Audience(@BroadcastId INT)
RETURNS INT
AS
BEGIN
    DECLARE @Target NVARCHAR(12), @TargetId INT, @AdminsOnly BIT;
    SELECT @Target = Target, @TargetId = TargetId, @AdminsOnly = AdminsOnly FROM dbo.PlatformBroadcasts WHERE BroadcastId = @BroadcastId;
    IF @Target IS NULL RETURN 0;
    IF @Target = N'All' AND @AdminsOnly = 0 RETURN (SELECT COUNT(*) FROM dbo.Users WHERE IsActive = 1);
    RETURN (
        SELECT COUNT(DISTINCT cu.UserId)
        FROM dbo.CompanyUsers cu
        JOIN dbo.Companies c ON c.CompanyId = cu.CompanyId
        WHERE cu.IsActive = 1 AND c.Status IN (N'Active', N'Suspended')
          AND (@AdminsOnly = 0 OR LTRIM(RTRIM(cu.RoleInCompany)) IN (N'Admin', N'CompanyAdmin'))
          AND (   @Target = N'All'
               OR (@Target = N'Companies' AND EXISTS (SELECT 1 FROM dbo.PlatformBroadcastCompanies bc WHERE bc.BroadcastId = @BroadcastId AND bc.CompanyId = c.CompanyId))
               OR (@Target = N'Partner' AND c.PartnerId = @TargetId)
               OR (@Target = N'Product' AND EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s WHERE s.CompanyId = c.CompanyId AND s.ModuleId = @TargetId AND s.State <> N'Cancelled'))
               OR (@Target = N'Plan' AND EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s WHERE s.CompanyId = c.CompanyId AND s.PlanId = @TargetId AND s.State <> N'Cancelled'))));
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Broadcasts_List
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SELECT TOP (300) b.BroadcastId, b.Title, b.Severity, b.Target, b.TargetId, b.AdminsOnly, b.ShowAsBanner, b.StartsAt, b.ExpiresAt, b.Status,
           CASE WHEN b.Status <> N'Published' THEN b.Status
                WHEN b.StartsAt > @Now THEN N'Scheduled'
                WHEN b.ExpiresAt IS NOT NULL AND b.ExpiresAt <= @Now THEN N'Expired'
                ELSE N'Live' END AS State,
           b.CreatedAt, pu.FullName AS CreatedByName, b.PublishedAt,
           (SELECT COUNT(*) FROM dbo.BroadcastReads r WHERE r.BroadcastId = b.BroadcastId) AS ReadCount
    FROM dbo.PlatformBroadcasts b
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = b.CreatedBy
    ORDER BY CASE WHEN b.Status = N'Draft' THEN 0 ELSE 1 END, b.StartsAt DESC, b.BroadcastId DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Broadcast_Get
    @BroadcastId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT b.BroadcastId, b.Title, b.Body, b.Link, b.Severity, b.Target, b.TargetId, b.AdminsOnly, b.ShowAsBanner,
           b.StartsAt, b.ExpiresAt, b.Status, b.CreatedAt, pc.FullName AS CreatedByName, b.PublishedAt, pp.FullName AS PublishedByName,
           b.WithdrawnAt, pw.FullName AS WithdrawnByName,
           dbo.fn_Broadcast_Audience(b.BroadcastId) AS Audience,
           (SELECT COUNT(*) FROM dbo.BroadcastReads r WHERE r.BroadcastId = b.BroadcastId) AS ReadCount,
           CONVERT(VARCHAR(20), CAST(b.RowVer AS BINARY(8)), 1) AS RowVer
    FROM dbo.PlatformBroadcasts b
    LEFT JOIN dbo.PlatformUsers pc ON pc.PlatformUserId = b.CreatedBy
    LEFT JOIN dbo.PlatformUsers pp ON pp.PlatformUserId = b.PublishedBy
    LEFT JOIN dbo.PlatformUsers pw ON pw.PlatformUserId = b.WithdrawnBy
    WHERE b.BroadcastId = @BroadcastId;

    SELECT bc.CompanyId, c.CompanyName, c.CompanyCode
    FROM dbo.PlatformBroadcastCompanies bc JOIN dbo.Companies c ON c.CompanyId = bc.CompanyId
    WHERE bc.BroadcastId = @BroadcastId
    ORDER BY c.CompanyName;
END
GO

/* A new draft (@BroadcastId = 0) or a change of a draft. @CompanyIdsJson: [1,2] for Target Companies. */
CREATE OR ALTER PROCEDURE dbo.sp_Broadcast_Save
    @BroadcastId    INT,
    @Title          NVARCHAR(200),
    @Body           NVARCHAR(1000),
    @Link           NVARCHAR(300),
    @Severity       NVARCHAR(10),
    @Target         NVARCHAR(12),
    @TargetId       INT = NULL,
    @AdminsOnly     BIT,
    @ShowAsBanner   BIT,
    @StartsAt       DATETIME2(0),
    @ExpiresAt      DATETIME2(0) = NULL,
    @CompanyIdsJson NVARCHAR(MAX) = NULL,
    @RowVer         VARCHAR(18) = NULL,
    @SavedBy        INT,
    @Ip             NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @BroadcastId = ISNULL(@BroadcastId, 0);
    DECLARE @Companies TABLE (CompanyId INT PRIMARY KEY);
    IF @Target = N'Companies' AND ISJSON(ISNULL(@CompanyIdsJson, N'')) = 1
        INSERT INTO @Companies SELECT DISTINCT c.CompanyId FROM OPENJSON(@CompanyIdsJson) j JOIN dbo.Companies c ON c.CompanyId = TRY_CAST(j.value AS INT);

    IF @Target = N'Companies' AND NOT EXISTS (SELECT 1 FROM @Companies)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Choose at least one company.' AS Message, 0 AS BroadcastId; RETURN; END
    IF (@Target = N'Product' AND NOT EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleId = @TargetId))
       OR (@Target = N'Plan' AND NOT EXISTS (SELECT 1 FROM dbo.Plans WHERE PlanId = @TargetId))
       OR (@Target = N'Partner' AND NOT EXISTS (SELECT 1 FROM dbo.SalesPartners WHERE PartnerId = @TargetId))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Choose the application, plan or partner.' AS Message, 0 AS BroadcastId; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @Action NVARCHAR(80);
    IF @BroadcastId = 0
    BEGIN
        INSERT INTO dbo.PlatformBroadcasts (Title, Body, Link, Severity, Target, TargetId, AdminsOnly, ShowAsBanner, StartsAt, ExpiresAt, CreatedBy)
        VALUES (@Title, ISNULL(@Body, N''), ISNULL(@Link, N''), @Severity, @Target,
                CASE WHEN @Target IN (N'Product', N'Plan', N'Partner') THEN @TargetId END, @AdminsOnly, @ShowAsBanner, @StartsAt, @ExpiresAt, @SavedBy);
        SET @BroadcastId = SCOPE_IDENTITY();
        SET @Action = N'broadcast.create';
    END
    ELSE
    BEGIN
        DECLARE @Status NVARCHAR(12), @Current VARCHAR(18);
        SELECT @Status = Status, @Current = CONVERT(VARCHAR(18), CAST(RowVer AS BINARY(8)), 1)
        FROM dbo.PlatformBroadcasts WITH (UPDLOCK, HOLDLOCK) WHERE BroadcastId = @BroadcastId;
        IF @Status IS NULL
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'The broadcast was not found.' AS Message, 0 AS BroadcastId; RETURN; END
        IF @Status <> N'Draft'
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Only a draft can be changed. Withdraw it and send a new one.' AS Message, @BroadcastId AS BroadcastId; RETURN; END
        IF @RowVer IS NULL OR @RowVer <> @Current
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Someone else changed this broadcast. Open it again.' AS Message, @BroadcastId AS BroadcastId; RETURN; END

        UPDATE dbo.PlatformBroadcasts
        SET Title = @Title, Body = ISNULL(@Body, N''), Link = ISNULL(@Link, N''), Severity = @Severity, Target = @Target,
            TargetId = CASE WHEN @Target IN (N'Product', N'Plan', N'Partner') THEN @TargetId END,
            AdminsOnly = @AdminsOnly, ShowAsBanner = @ShowAsBanner, StartsAt = @StartsAt, ExpiresAt = @ExpiresAt,
            UpdatedBy = @SavedBy, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE BroadcastId = @BroadcastId;
        DELETE FROM dbo.PlatformBroadcastCompanies WHERE BroadcastId = @BroadcastId;
        SET @Action = N'broadcast.edit';
    END

    INSERT INTO dbo.PlatformBroadcastCompanies (BroadcastId, CompanyId) SELECT @BroadcastId, CompanyId FROM @Companies;

    DECLARE @EntityId NVARCHAR(60) = CAST(@BroadcastId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @Title AS Title, @Severity AS Severity, @Target AS Target, @TargetId AS TargetId, @AdminsOnly AS AdminsOnly,
                                           @ShowAsBanner AS ShowAsBanner, @StartsAt AS StartsAt, @ExpiresAt AS ExpiresAt FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = @Action, @EntityType = N'Broadcast',
         @EntityId = @EntityId, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Saved.' AS Message, @BroadcastId AS BroadcastId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Broadcast_Publish
    @BroadcastId INT,
    @RowVer      VARCHAR(18),
    @SavedBy     INT,
    @Ip          NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    DECLARE @Status NVARCHAR(12), @Current VARCHAR(18), @Expires DATETIME2(0);
    SELECT @Status = Status, @Current = CONVERT(VARCHAR(18), CAST(RowVer AS BINARY(8)), 1), @Expires = ExpiresAt
    FROM dbo.PlatformBroadcasts WITH (UPDLOCK, HOLDLOCK) WHERE BroadcastId = @BroadcastId;

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF @Status IS NULL SET @Fail = N'The broadcast was not found.';
    ELSE IF @Status <> N'Draft' SET @Fail = N'Only a draft can be sent.';
    ELSE IF @RowVer IS NULL OR @RowVer <> @Current SET @Fail = N'Someone else changed this broadcast. Open it again.';
    ELSE IF @Expires IS NOT NULL AND @Expires <= DATEADD(MINUTE, 330, GETUTCDATE()) SET @Fail = N'It has already expired. Change the end time.';
    IF @Fail IS NOT NULL BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, @Fail AS Message; RETURN; END

    UPDATE dbo.PlatformBroadcasts
    SET Status = N'Published', PublishedBy = @SavedBy, PublishedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE BroadcastId = @BroadcastId;

    DECLARE @EntityId NVARCHAR(60) = CAST(@BroadcastId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT dbo.fn_Broadcast_Audience(@BroadcastId) AS Audience FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'broadcast.publish', @EntityType = N'Broadcast',
         @EntityId = @EntityId, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Sent. Users see it in their notifications from its start time.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Broadcast_Withdraw
    @BroadcastId INT,
    @SavedBy     INT,
    @Ip          NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    UPDATE dbo.PlatformBroadcasts
    SET Status = N'Withdrawn', WithdrawnBy = @SavedBy, WithdrawnAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE BroadcastId = @BroadcastId AND Status = N'Published';
    IF @@ROWCOUNT = 0
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Only a sent broadcast can be withdrawn.' AS Message; RETURN; END
    DECLARE @EntityId NVARCHAR(60) = CAST(@BroadcastId AS NVARCHAR(60));
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'broadcast.withdraw', @EntityType = N'Broadcast',
         @EntityId = @EntityId, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Withdrawn. It is gone from every bell and banner.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Broadcast_Delete
    @BroadcastId INT,
    @SavedBy     INT,
    @Ip          NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    IF NOT EXISTS (SELECT 1 FROM dbo.PlatformBroadcasts WITH (UPDLOCK, HOLDLOCK) WHERE BroadcastId = @BroadcastId AND Status = N'Draft')
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Only a draft can be deleted.' AS Message; RETURN; END
    DELETE FROM dbo.PlatformBroadcastCompanies WHERE BroadcastId = @BroadcastId;
    DELETE FROM dbo.PlatformBroadcasts WHERE BroadcastId = @BroadcastId;
    DECLARE @EntityId NVARCHAR(60) = CAST(@BroadcastId AS NVARCHAR(60));
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'broadcast.delete', @EntityType = N'Broadcast',
         @EntityId = @EntityId, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Deleted.' AS Message;
END
GO

PRINT '50_Delete_Broadcasts_Maintenance.sql done.';
GO
SET NOEXEC OFF;
GO
