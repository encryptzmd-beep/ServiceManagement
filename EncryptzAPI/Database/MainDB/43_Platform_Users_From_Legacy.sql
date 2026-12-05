/* =============================================================================
   MainDB · 43 · Copy the old Platform Admin administrators into the platform console
   -----------------------------------------------------------------------------
   Every active user with the global Admin role (the old Platform Admin) becomes a
   platform user with administrator rights, with the SAME e-mail and the SAME
   password (both logins use BCrypt, so the hash is copied as it is). No invite and
   no bootstrap are needed: they sign in to /platform with what they use today, and
   the console then e-mails the usual 6-digit code.

   Only adds. It never changes dbo.Users, a role or a company, so the live companies
   (NNV) and the old Platform Admin keep working exactly as before.
   A platform user who exists already (same e-mail) keeps everything; only one with no
   password yet (made by the bootstrap) gets the old password.

   Run in MainDBEncryptz AFTER 42_Platform_Users.sql. SAFE TO RE-RUN.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.Users') IS NULL OR OBJECT_ID('dbo.Roles') IS NULL
BEGIN
    RAISERROR('Select MainDBEncryptz before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

IF OBJECT_ID('dbo.PlatformUsers') IS NULL OR OBJECT_ID('dbo.PlatformAuditLog') IS NULL
BEGIN
    RAISERROR('Run 42_Platform_Users.sql first.', 16, 1);
    SET NOEXEC ON;
END
GO

DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
DECLARE @Added TABLE (PlatformUserId INT, Email NVARCHAR(256), FullName NVARCHAR(200), FromUserId INT, Change NVARCHAR(10));

BEGIN TRANSACTION;

;WITH legacy AS
(
    SELECT u.UserId,
           LTRIM(RTRIM(u.FullName))                    AS FullName,
           LOWER(LTRIM(RTRIM(u.Email)))                AS Email,
           NULLIF(LTRIM(RTRIM(u.MobileNumber)), N'')   AS MobileNumber,
           u.PasswordHash,
           -- one row per e-mail (an e-mail used twice keeps the most recent account)
           ROW_NUMBER() OVER (PARTITION BY LOWER(LTRIM(RTRIM(u.Email))) ORDER BY u.UserId DESC) AS rn
    FROM dbo.Users u
    JOIN dbo.Roles r ON r.RoleId = u.RoleId AND r.RoleName = N'Admin'
    WHERE u.IsActive = 1
      AND LTRIM(RTRIM(ISNULL(u.Email, N''))) LIKE N'_%@_%._%'
)
MERGE dbo.PlatformUsers WITH (HOLDLOCK) AS t
USING (SELECT * FROM legacy WHERE rn = 1) AS s
   ON t.Email = s.Email
-- a platform user made before (bootstrap, invite not used yet) has no password: give it the
-- old one. A platform user who set a password of their own keeps it.
WHEN MATCHED AND t.PasswordHash IS NULL AND s.PasswordHash LIKE N'$2[aby]$%' THEN
    UPDATE SET t.PasswordHash = s.PasswordHash, t.PasswordChangedAt = @Now, t.FailedLoginCount = 0,
               t.LockedUntil = NULL, t.SecurityStamp = NEWID(), t.UpdatedAt = @Now
WHEN NOT MATCHED BY TARGET THEN
    INSERT (FullName, Email, MobileNumber, PasswordHash, IsAdmin, IsActive, PasswordChangedAt, CreatedAt)
    VALUES (CASE WHEN s.FullName = N'' THEN s.Email ELSE LEFT(s.FullName, 200) END,
            s.Email, LEFT(s.MobileNumber, 20),
            -- only a BCrypt hash is copied; anything else means "set a password" (invite)
            CASE WHEN s.PasswordHash LIKE N'$2[aby]$%' THEN s.PasswordHash END,
            1, 1, @Now, @Now)
OUTPUT inserted.PlatformUserId, inserted.Email, inserted.FullName, s.UserId, $action INTO @Added;

INSERT INTO dbo.PlatformAuditLog (PlatformUserId, Action, EntityType, EntityId, AfterJson)
SELECT NULL, CASE WHEN a.Change = N'UPDATE' THEN N'platformuser.copy-legacy-password' ELSE N'platformuser.copy-legacy' END, N'PlatformUser', CAST(a.PlatformUserId AS NVARCHAR(60)),
       N'{"email":"' + STRING_ESCAPE(a.Email, 'json') + N'","fromUserId":' + CAST(a.FromUserId AS NVARCHAR(20)) + N'}'
FROM @Added a;

COMMIT TRANSACTION;

SELECT a.PlatformUserId, a.FullName, a.Email,
       CASE WHEN p.PasswordHash IS NULL THEN N'No password copied: send an invite from Platform users'
            WHEN a.Change = N'UPDATE' THEN N'Had no password: now signs in with the current password'
            ELSE N'Signs in with the current password' END AS Result
FROM @Added a
JOIN dbo.PlatformUsers p ON p.PlatformUserId = a.PlatformUserId
ORDER BY a.FullName;

SELECT COUNT(*) AS PlatformUsersNow FROM dbo.PlatformUsers;
GO
SET NOEXEC OFF;
GO
