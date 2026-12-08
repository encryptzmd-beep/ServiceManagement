/* =============================================================================
   MainDB · 58 · Remove a tenant whose database is not on its server
   -----------------------------------------------------------------------------
   SaaS plan, Phase 7 follow-up (docs/SaaS-Platform-Plan.md).

   A tenant can only be deleted from the console when its database can be backed up first
   (MainDB 50). A tenant whose database is already gone (dropped by hand, never built) has
   nothing to back up, so its delete can never finish. Remove closes such a tenant instead.

   ADDS
     sp_TenantRemove_Request   the company code typed and a reason: the tenant becomes Deleted
                               and inactive at once (its users are refused), its queued company
                               scripts are skipped, the change is in the status history and the
                               audit log (tenant.remove). Nothing is dropped and no row is
                               removed. The API calls it only after it has itself found that
                               the database is not on the server.

   LIVE CLIENTS: nothing changes until a platform user removes a tenant. Safe to re-run.

   Run in the SaaS main database AFTER 57_Modules_Follow_Plans.sql.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.CompanyStatusEvents') IS NULL
   OR OBJECT_ID('dbo.sp_TenantDelete_Request') IS NULL OR OBJECT_ID('dbo.CompanyOnboarding') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 57_Modules_Follow_Plans.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_TenantRemove_Request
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
    DECLARE @Status NVARCHAR(20), @Code NVARCHAR(50), @Prov NVARCHAR(20), @Db NVARCHAR(128), @IsActive BIT;
    SELECT @Status = Status, @Code = CompanyCode, @Prov = ProvisionStatus, @Db = DatabaseName, @IsActive = IsActive
    FROM dbo.Companies WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId;

    DECLARE @Fail NVARCHAR(400) = NULL;
    IF @Status IS NULL SET @Fail = N'Tenant not found.';
    ELSE IF @Status NOT IN (N'Active', N'Suspended', N'DeleteFailed') SET @Fail = N'This tenant is already being deleted or was deleted.';
    ELSE IF @Reason IS NULL SET @Fail = N'Give the reason.';
    ELSE IF UPPER(LTRIM(RTRIM(ISNULL(@ConfirmCode, N'')))) <> UPPER(LTRIM(RTRIM(ISNULL(@Code, N'')))) SET @Fail = N'Type the company code exactly to confirm.';
    ELSE IF ISNULL(@Prov, N'') = N'Provisioning' SET @Fail = N'Its database is being built now. Try again when it has finished or failed.';
    ELSE IF EXISTS (SELECT 1 FROM dbo.DbScriptRunTargets t WHERE t.CompanyId = @CompanyId AND t.Status = 'Running')
        SET @Fail = N'A company script is running on this tenant. Try again when it has finished.';
    IF @Fail IS NOT NULL
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, @Fail AS Message; RETURN; END

    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    UPDATE dbo.Companies
    SET Status = N'Deleted', IsActive = 0,
        DeleteRequestedAt = @Now, DeleteRequestedBy = @SavedBy, DeleteReason = @Reason,
        DeleteStep = N'Done', DeleteError = NULL, DeleteWorkerId = NULL, DeleteHeartbeatAt = NULL, DeletedAt = @Now,
        BackupRequestedAt = NULL,
        EntitlementVersion = EntitlementVersion + 1
    WHERE CompanyId = @CompanyId;

    UPDATE t SET Status = 'Skipped', FinishedAt = SYSUTCDATETIME(), Message = N'The company was removed.'
    FROM dbo.DbScriptRunTargets t WHERE t.CompanyId = @CompanyId AND t.Status = 'Queued';

    INSERT INTO dbo.CompanyStatusEvents (CompanyId, OldStatus, NewStatus, Reason, PlatformUserId)
    VALUES (@CompanyId, @Status, N'Deleted', N'Removed (database not on its server): ' + @Reason, @SavedBy);

    DECLARE @EntityId NVARCHAR(60) = CAST(@CompanyId AS NVARCHAR(60)),
            @Before NVARCHAR(MAX) = (SELECT @Status AS Status, @IsActive AS IsActive, @Db AS DatabaseName FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @After NVARCHAR(MAX) = (SELECT N'Deleted' AS Status, N'Database not on its server' AS Note, @Reason AS Reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy, @Action = N'tenant.remove', @EntityType = N'Company',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Removed. Its users are refused from now on; nothing was dropped.' AS Message;
END
GO
