/* =============================================================================
   MainDB · 64 · platform console: Continue with Google
   -----------------------------------------------------------------------------
   Run in MainDBEncryptz AFTER 42_Platform_Users.sql and 61_Google_Sign_In.sql.
   SAFE TO RE-RUN. Adds one column, one index, one setting and two procedures;
   no existing row is changed.
   Off until Platform console › Settings › PlatformGoogleSignIn = true (and the
   Google client ID of script 61 is set). Google replaces the password only: the
   6-digit code e-mailed to the platform user is still asked.
     PlatformUsers.GoogleSubject   the Google account (sub of its ID token) the
                                   platform user signs in with; linked on first use
     PlatformGoogleSignIn          true = "Continue with Google" on the console login
     sp_PlatformUser_FindForGoogle the platform user of a Google account: linked
                                   before, else the same e-mail not linked yet
     sp_PlatformUser_LinkGoogle    links a Google account once, never taken from
                                   another platform user
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO
IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.PlatformUsers') IS NULL
   OR OBJECT_ID('dbo.PlatformSettings') IS NULL
   OR NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings WHERE SettingKey = 'GoogleClientId')
BEGIN
    RAISERROR('Select MainDBEncryptz and run 42_Platform_Users.sql and 61_Google_Sign_In.sql before this script. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO
IF COL_LENGTH('dbo.PlatformUsers', 'GoogleSubject') IS NULL
    ALTER TABLE dbo.PlatformUsers ADD GoogleSubject NVARCHAR(64) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_PlatformUsers_GoogleSubject' AND object_id = OBJECT_ID('dbo.PlatformUsers'))
    CREATE UNIQUE INDEX UX_PlatformUsers_GoogleSubject ON dbo.PlatformUsers (GoogleSubject) WHERE GoogleSubject IS NOT NULL;
GO
INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
SELECT 'PlatformGoogleSignIn', 'false'
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = 'PlatformGoogleSignIn');
GO
/* The platform user of a Google account, with the same columns as sp_PlatformUser_GetForLogin.
   A Google account linked before wins; else the same e-mail, only when no Google account is linked. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformUser_FindForGoogle
    @GoogleSubject NVARCHAR(64),
    @Email         NVARCHAR(256)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @Email = LOWER(LTRIM(RTRIM(@Email)));

    SELECT TOP 1 PlatformUserId, FullName, Email, IsAdmin, IsActive, GoogleSubject,
           CASE WHEN LockedUntil > @Now THEN DATEDIFF(SECOND, @Now, LockedUntil) ELSE 0 END AS LockedSeconds
    FROM dbo.PlatformUsers
    WHERE GoogleSubject = @GoogleSubject
       OR (Email = @Email AND GoogleSubject IS NULL)
    ORDER BY CASE WHEN GoogleSubject = @GoogleSubject THEN 0 ELSE 1 END;
END
GO
/* Links a Google account to a platform user that has none, if no other platform user has it. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformUser_LinkGoogle
    @PlatformUserId INT,
    @GoogleSubject  NVARCHAR(64)
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.PlatformUsers
    SET GoogleSubject = @GoogleSubject,
        UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE PlatformUserId = @PlatformUserId
      AND GoogleSubject IS NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.PlatformUsers o WHERE o.GoogleSubject = @GoogleSubject);
    SELECT CAST(@@ROWCOUNT AS INT) AS Linked;
END
GO
PRINT 'MainDB platform Google sign-in applied (off until PlatformGoogleSignIn = true).';
GO
