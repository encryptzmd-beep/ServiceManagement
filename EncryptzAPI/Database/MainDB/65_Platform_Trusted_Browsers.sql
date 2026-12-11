/* =============================================================================
   MainDB · 65 · platform console: trust this browser
   -----------------------------------------------------------------------------
   Run in MainDBEncryptz AFTER 42_Platform_Users.sql.
   SAFE TO RE-RUN. Adds one table, one setting and four procedures; no existing
   row is changed.
   Off until Platform console › Settings › PlatformTrustBrowserDays is 1–90.
   After the e-mailed sign-in code, the platform user may tick "Trust this
   browser": the next sign-ins on that browser ask the password (or Google) only.
   The e-mailed code is still asked for sensitive actions (step-up).
     PlatformTrustedBrowsers         one row per trusted browser: the SHA-256 of a
                                     random token kept in an httpOnly cookie
     PlatformTrustBrowserDays        0 = always ask the code (default); 1–90 days
     sp_PlatformTrustedBrowser_Create  trusts a browser (audited)
     sp_PlatformTrustedBrowser_Check   1 when the token is live for this user and
                                       the password has not changed since
     sp_PlatformTrustedBrowser_List    a user's live trusted browsers
     sp_PlatformTrustedBrowser_Forget  forgets one, or all (audited)
   A password change or reset gives the user a new SecurityStamp, which ends every
   trusted browser of that user.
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
   OR OBJECT_ID('dbo.sp_PlatformAudit_Write') IS NULL
BEGIN
    RAISERROR('Select MainDBEncryptz and run 42_Platform_Users.sql before this script. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO
IF OBJECT_ID('dbo.PlatformTrustedBrowsers') IS NULL
CREATE TABLE dbo.PlatformTrustedBrowsers
(
    PlatformTrustedBrowserId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlatformTrustedBrowsers PRIMARY KEY,
    PlatformUserId  INT              NOT NULL CONSTRAINT FK_PlatformTrustedBrowsers_User REFERENCES dbo.PlatformUsers(PlatformUserId),
    TokenHash       CHAR(64)         NOT NULL,      -- SHA-256 hex of the cookie token
    SecurityStamp   UNIQUEIDENTIFIER NOT NULL,      -- the user's stamp when trusted; a password change ends it
    CreatedAt       DATETIME2(0)     NOT NULL CONSTRAINT DF_PlatformTrustedBrowsers_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ExpiresAt       DATETIME2(0)     NOT NULL,
    LastUsedAt      DATETIME2(0)     NULL,
    RevokedAt       DATETIME2(0)     NULL,
    Ip              NVARCHAR(45)     NULL,
    UserAgent       NVARCHAR(300)    NULL,
    CONSTRAINT UQ_PlatformTrustedBrowsers_Token UNIQUE (TokenHash)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformTrustedBrowsers_User' AND object_id = OBJECT_ID('dbo.PlatformTrustedBrowsers'))
    CREATE INDEX IX_PlatformTrustedBrowsers_User ON dbo.PlatformTrustedBrowsers (PlatformUserId) INCLUDE (RevokedAt, ExpiresAt);
GO
INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
SELECT 'PlatformTrustBrowserDays', '0'
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = 'PlatformTrustBrowserDays');
GO
/* Trusts a browser for @Days days (1–90) after a right sign-in code. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformTrustedBrowser_Create
    @PlatformUserId INT,
    @TokenHash      CHAR(64),
    @Days           INT,
    @Ip             NVARCHAR(45)  = NULL,
    @UserAgent      NVARCHAR(300) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    IF @Days NOT BETWEEN 1 AND 90
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Trusting a browser is switched off.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    INSERT INTO dbo.PlatformTrustedBrowsers (PlatformUserId, TokenHash, SecurityStamp, CreatedAt, ExpiresAt, Ip, UserAgent)
    SELECT u.PlatformUserId, @TokenHash, u.SecurityStamp, @Now, DATEADD(DAY, @Days, @Now), @Ip, @UserAgent
    FROM dbo.PlatformUsers u
    WHERE u.PlatformUserId = @PlatformUserId AND u.IsActive = 1;

    IF @@ROWCOUNT = 0
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'This account is not active.' AS Message; RETURN; END

    DECLARE @Id BIGINT = SCOPE_IDENTITY();
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @PlatformUserId, @Action = N'auth.browser.trust',
         @EntityType = N'PlatformTrustedBrowser', @EntityId = @Id, @Ip = @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success, N'Browser trusted.' AS Message, DATEADD(DAY, @Days, @Now) AS ExpiresAt;
END
GO
/* 1 when the token is a live trusted browser of this active user whose password has not changed since. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformTrustedBrowser_Check
    @PlatformUserId INT,
    @TokenHash      CHAR(64)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    UPDATE b SET LastUsedAt = @Now
    FROM dbo.PlatformTrustedBrowsers b
    JOIN dbo.PlatformUsers u ON u.PlatformUserId = b.PlatformUserId
    WHERE b.TokenHash = @TokenHash
      AND b.PlatformUserId = @PlatformUserId
      AND b.RevokedAt IS NULL
      AND b.ExpiresAt > @Now
      AND u.IsActive = 1
      AND u.SecurityStamp = b.SecurityStamp;

    SELECT CAST(CASE WHEN @@ROWCOUNT > 0 THEN 1 ELSE 0 END AS INT) AS Trusted;
END
GO
/* A user's live trusted browsers, newest first. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformTrustedBrowser_List
    @PlatformUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    SELECT b.PlatformTrustedBrowserId, b.TokenHash, b.CreatedAt, b.ExpiresAt, b.LastUsedAt, b.UserAgent
    FROM dbo.PlatformTrustedBrowsers b
    JOIN dbo.PlatformUsers u ON u.PlatformUserId = b.PlatformUserId
    WHERE b.PlatformUserId = @PlatformUserId
      AND b.RevokedAt IS NULL
      AND b.ExpiresAt > @Now
      AND u.SecurityStamp = b.SecurityStamp
    ORDER BY b.CreatedAt DESC, b.PlatformTrustedBrowserId DESC;
END
GO
/* Forgets one trusted browser of the user (@PlatformTrustedBrowserId), or all of them (NULL). */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformTrustedBrowser_Forget
    @PlatformUserId           INT,
    @PlatformTrustedBrowserId BIGINT       = NULL,
    @Ip                       NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    BEGIN TRANSACTION;
    UPDATE dbo.PlatformTrustedBrowsers SET RevokedAt = @Now
    WHERE PlatformUserId = @PlatformUserId
      AND RevokedAt IS NULL
      AND (@PlatformTrustedBrowserId IS NULL OR PlatformTrustedBrowserId = @PlatformTrustedBrowserId);
    DECLARE @Count INT = @@ROWCOUNT;

    IF @Count > 0
    BEGIN
        DECLARE @Entity NVARCHAR(50) = CASE WHEN @PlatformTrustedBrowserId IS NULL THEN N'all' ELSE CAST(@PlatformTrustedBrowserId AS NVARCHAR(50)) END;
        EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @PlatformUserId, @Action = N'auth.browser.forget',
             @EntityType = N'PlatformTrustedBrowser', @EntityId = @Entity, @Ip = @Ip;
    END
    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success, @Count AS Forgotten,
           CASE WHEN @Count = 0 THEN N'Nothing to forget.' ELSE N'Forgotten.' END AS Message;
END
GO
PRINT 'MainDB platform trusted browsers applied (off until PlatformTrustBrowserDays is 1-90).';
GO
