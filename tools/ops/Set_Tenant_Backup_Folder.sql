/* =============================================================================
   Set the tenant backup folder (TenantBackupFolder)
   -----------------------------------------------------------------------------
   The platform console takes a checked backup of a tenant's database before it deletes it
   (and for Back up now and scheduled backups). The backup is written BY SQL SERVER, so the
   folder is a folder ON THE DATABASE SERVER, not on the API server.

   What this script does, in order (safe to run again):
     1. Creates the folder on the database server (xp_create_subdir; nothing happens if it exists).
     2. Checks that SQL Server can see it.
     3. Stores it as PlatformSettings.TenantBackupFolder (the folder every server uses unless
        that server has its own in Database servers). An existing value is kept unless
        @Replace = 1.
     4. Shows what each tenant will use now.

   It writes no backup and changes no tenant. Scheduled backups stay as they are (off).

   HOW TO RUN
     1. Connect to the database server in SSMS (or sqlcmd) as a sysadmin.
     2. Select the SaaS main database (for example MainDBEncryptz). No USE statement on purpose.
     3. Change @Folder below if you want another place, then run.

   Linux (this platform's server today: SQL Server Express on Ubuntu): use a folder the mssql
   user can write, under /var/opt/mssql, for example /var/opt/mssql/backup/tenants.
   Windows: for example D:\EncryptzBackups\Tenants.
   Keep copies off the server as well (BackupCopyFolder in Maintenance and backups).
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @Folder  NVARCHAR(300) = N'/var/opt/mssql/backup/tenants';
DECLARE @Replace BIT           = 0;     -- 1 = overwrite a folder that is already set

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.PlatformSettings') IS NULL OR OBJECT_ID('dbo.fn_Tenant_BackupFolder') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 50_Delete_Broadcasts_Maintenance.sql) before running this script.', 16, 1);
    RETURN;
END

SET @Folder = LTRIM(RTRIM(@Folder));
IF @Folder = N'' OR @Folder LIKE N'%;%' OR @Folder LIKE N'%''%' OR @Folder LIKE N'%"%' OR @Folder LIKE N'%..%'
   OR NOT (@Folder LIKE N'/%' OR @Folder LIKE N'[A-Za-z]:\%' OR @Folder LIKE N'\\%')
BEGIN
    RAISERROR('Give a full path without quotes, ; or ..: /var/opt/mssql/backup/tenants, D:\Backups or \\server\share.', 16, 1);
    RETURN;
END

/* 1. the folder on the database server */
BEGIN TRY
    EXEC master.dbo.xp_create_subdir @Folder;
END TRY
BEGIN CATCH
    DECLARE @E NVARCHAR(2000) = N'SQL Server could not create the folder ' + @Folder + N': ' + ERROR_MESSAGE()
        + N' On Linux, create it as root: mkdir -p ' + @Folder + N' && chown mssql:mssql ' + @Folder + N', then run this again.';
    RAISERROR(@E, 16, 1);
    RETURN;
END CATCH

/* 2. SQL Server sees it */
IF NOT EXISTS (SELECT 1 FROM sys.dm_os_file_exists(@Folder) WHERE file_is_a_directory = 1)
BEGIN
    RAISERROR('SQL Server does not see the folder after creating it. Check the path and the rights of the SQL Server service account.', 16, 1);
    RETURN;
END

/* 3. the setting */
DECLARE @Old NVARCHAR(400) = (SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'TenantBackupFolder');
IF NULLIF(LTRIM(RTRIM(ISNULL(@Old, N''))), N'') IS NOT NULL AND @Replace = 0
    PRINT N'TenantBackupFolder is already ' + @Old + N': kept (set @Replace = 1 to change it).';
ELSE
BEGIN
    IF EXISTS (SELECT 1 FROM dbo.PlatformSettings WHERE SettingKey = N'TenantBackupFolder')
        UPDATE dbo.PlatformSettings SET SettingValue = @Folder, UpdatedAt = GETDATE() WHERE SettingKey = N'TenantBackupFolder';
    ELSE
        INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue) VALUES (N'TenantBackupFolder', @Folder);
    PRINT N'TenantBackupFolder set to ' + @Folder + N' (was "' + ISNULL(@Old, N'') + N'").';
END

/* 4. what each tenant uses now (a server's own folder wins) */
SELECT c.CompanyCode, c.CompanyName, c.DatabaseName, dbo.fn_Tenant_BackupFolder(c.CompanyId) AS BackupFolder
FROM dbo.Companies c
WHERE ISNULL(c.Status, N'Active') NOT IN (N'Deleted')
ORDER BY c.CompanyName;
