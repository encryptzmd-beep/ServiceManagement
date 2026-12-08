/* =============================================================================
   MainDB · 45 · Re-encrypting the stored passwords after a key change
   -----------------------------------------------------------------------------
   The main database keeps three kinds of password encrypted with Tenant:SecretKey:
     Companies.DbPasswordEnc        the login of each company database
     DbServers.AdminPasswordEnc     the login that creates company databases
     PlatformSettings 'SmtpPassword' the mail password of the platform
   When Tenant:SecretKey is replaced (the old key moves to Tenant:PreviousSecretKeys),
   the API reads every stored password with these two procedures and writes it back
   encrypted with the new key. The password itself does not change.

   ADDS two procedures only. No table or column is changed.
     sp_TenantSecrets_List     every stored, encrypted password (source, row key, value)
     sp_TenantSecrets_Replace  writes the new value only if the row still holds the old
                               one, so a password saved at the same moment is never lost

   Run in the SaaS main database AFTER 20_Company_Provisioning.sql. SAFE TO RE-RUN.
   The old API ignores these procedures.

   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.Companies') IS NULL OR OBJECT_ID('dbo.DbServers') IS NULL OR OBJECT_ID('dbo.PlatformSettings') IS NULL
   OR COL_LENGTH('dbo.Companies', 'DbPasswordEnc') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 13_Company_Tenancy_Schema.sql and 20_Company_Provisioning.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* Every stored, encrypted password. Blanks and the '<ENCRYPTED_PW>' placeholder are left out. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantSecrets_List
AS
BEGIN
    SET NOCOUNT ON;

    SELECT N'Company' AS Source, CAST(c.CompanyId AS NVARCHAR(100)) AS RowKey, c.DbPasswordEnc AS Value
    FROM dbo.Companies c
    WHERE ISNULL(c.DbPasswordEnc, N'') NOT IN (N'', N'<ENCRYPTED_PW>')

    UNION ALL

    SELECT N'DbServer', CAST(s.DbServerId AS NVARCHAR(100)), s.AdminPasswordEnc
    FROM dbo.DbServers s
    WHERE ISNULL(s.AdminPasswordEnc, N'') NOT IN (N'', N'<ENCRYPTED_PW>')

    UNION ALL

    SELECT N'PlatformSetting', p.SettingKey, p.SettingValue
    FROM dbo.PlatformSettings p
    WHERE p.SettingKey = N'SmtpPassword' AND ISNULL(p.SettingValue, N'') <> N'';
END
GO

/* Writes @NewValue only where the row still holds @OldValue. Returns Replaced = 1 or 0. */
CREATE OR ALTER PROCEDURE dbo.sp_TenantSecrets_Replace
    @Source   NVARCHAR(30),
    @RowKey   NVARCHAR(100),
    @OldValue NVARCHAR(500),
    @NewValue NVARCHAR(500)
AS
BEGIN
    SET NOCOUNT ON;

    IF ISNULL(@NewValue, N'') = N'' OR ISNULL(@OldValue, N'') = N''
    BEGIN
        SELECT CAST(0 AS BIT) AS Replaced;
        RETURN;
    END

    DECLARE @Rows INT = 0;

    IF @Source = N'Company'
    BEGIN
        UPDATE dbo.Companies SET DbPasswordEnc = @NewValue
        WHERE CompanyId = TRY_CAST(@RowKey AS INT) AND DbPasswordEnc = @OldValue;
        SET @Rows = @@ROWCOUNT;
    END
    ELSE IF @Source = N'DbServer'
    BEGIN
        UPDATE dbo.DbServers SET AdminPasswordEnc = @NewValue
        WHERE DbServerId = TRY_CAST(@RowKey AS INT) AND AdminPasswordEnc = @OldValue;
        SET @Rows = @@ROWCOUNT;
    END
    ELSE IF @Source = N'PlatformSetting' AND @RowKey = N'SmtpPassword'
    BEGIN
        UPDATE dbo.PlatformSettings SET SettingValue = @NewValue, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE SettingKey = @RowKey AND SettingValue = @OldValue;
        SET @Rows = @@ROWCOUNT;
    END

    SELECT CAST(CASE WHEN @Rows = 1 THEN 1 ELSE 0 END AS BIT) AS Replaced;
END
GO

PRINT '45_Tenant_Secret_Rotation.sql: sp_TenantSecrets_List and sp_TenantSecrets_Replace are ready.';
GO
