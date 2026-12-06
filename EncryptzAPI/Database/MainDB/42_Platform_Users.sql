/* =============================================================================
   MainDB · 42 · Platform users: a login of their own for the SaaS platform
   -----------------------------------------------------------------------------
   Platform staff sign in with their own account, kept apart from the users of the
   companies (dbo.Users). A tenant token can never open the platform and a platform
   token can never open a company (separate signing key and audience, in the API).

     1. dbo.PlatformUsers            the platform staff; IsAdmin = every permission
     2. dbo.PlatformPermissions      what a normal platform user can be given (seeded)
        dbo.PlatformUserPermissions  the permissions of each normal platform user
     3. dbo.PlatformOtps             e-mailed codes: Login (after the password), StepUp
                                     (again, before a sensitive action)
     4. dbo.PlatformSessions         refresh tokens (hash only), rotated on every use
     5. dbo.PlatformPasswordTokens   invite and reset links (hash only, single use)
     6. dbo.PlatformAuditLog         append-only: a trigger refuses UPDATE and DELETE
     7. Procedures                   sp_PlatformUser_* / sp_PlatformOtp_* /
                                     sp_PlatformSession_* / sp_PlatformPassword_* /
                                     sp_PlatformAudit_*

   FIRST ADMINISTRATOR: the script creates no account. After running it:
       EXEC dbo.sp_PlatformUser_Bootstrap @Email = N'you@example.com', @FullName = N'Your Name';
   then open /platform/login, choose "Set or reset password" and use the e-mailed link.
   The bootstrap works only while dbo.PlatformUsers is empty.

   Nothing that exists is changed: the current Platform Admin (Users.RoleId = 'Admin'
   and the access code) keeps working until it is switched off later.

   Run in MainDBEncryptz AFTER 41_Public_Link_Code.sql. SAFE TO RE-RUN.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.Users') IS NULL OR OBJECT_ID('dbo.Companies') IS NULL
BEGIN
    RAISERROR('Select MainDBEncryptz before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Platform users
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.PlatformUsers') IS NULL
CREATE TABLE dbo.PlatformUsers
(
    PlatformUserId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlatformUsers PRIMARY KEY,
    FullName          NVARCHAR(200)    NOT NULL,
    Email             NVARCHAR(256)    NOT NULL,
    MobileNumber      NVARCHAR(20)     NULL,
    PasswordHash      NVARCHAR(200)    NULL,          -- BCrypt; NULL until the invite link is used
    IsAdmin           BIT              NOT NULL CONSTRAINT DF_PlatformUsers_IsAdmin  DEFAULT (0),
    IsActive          BIT              NOT NULL CONSTRAINT DF_PlatformUsers_IsActive DEFAULT (1),
    FailedLoginCount  INT              NOT NULL CONSTRAINT DF_PlatformUsers_Failed   DEFAULT (0),
    LockedUntil       DATETIME2(0)     NULL,
    LastLoginAt       DATETIME2(0)     NULL,
    PasswordChangedAt DATETIME2(0)     NULL,
    -- changes when the password, the permissions or the active flag change: every token
    -- issued before carries the old stamp and is refused from then on
    SecurityStamp     UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_PlatformUsers_Stamp DEFAULT (NEWID()),
    CreatedBy         INT              NULL,
    CreatedAt         DATETIME2(0)     NOT NULL CONSTRAINT DF_PlatformUsers_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    UpdatedAt         DATETIME2(0)     NULL,
    RowVer            ROWVERSION       NOT NULL,
    CONSTRAINT UQ_PlatformUsers_Email UNIQUE (Email)
);
GO

/* -----------------------------------------------------------------------------
   2. Permissions
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.PlatformPermissions') IS NULL
CREATE TABLE dbo.PlatformPermissions
(
    PermissionKey NVARCHAR(60)  NOT NULL CONSTRAINT PK_PlatformPermissions PRIMARY KEY,
    Name          NVARCHAR(150) NOT NULL,
    GroupName     NVARCHAR(60)  NOT NULL,
    IsSensitive   BIT           NOT NULL CONSTRAINT DF_PlatformPermissions_Sensitive DEFAULT (0),  -- asks for the code again
    SortOrder     INT           NOT NULL CONSTRAINT DF_PlatformPermissions_Sort DEFAULT (0)
);
GO

MERGE dbo.PlatformPermissions AS t
USING (VALUES
    (N'tenants.view',          N'View tenants',                         N'Tenants',       0, 10),
    (N'tenants.create',        N'Create tenants',                       N'Tenants',       0, 20),
    (N'tenants.edit',          N'Edit tenants, branches and users',     N'Tenants',       0, 30),
    (N'tenants.suspend',       N'Suspend and reactivate tenants',       N'Tenants',       1, 40),
    (N'tenants.delete',        N'Delete tenants and their database',    N'Tenants',       1, 50),
    (N'tenants.support',       N'Open a tenant with support access',    N'Tenants',       1, 55),
    (N'tenants.database',      N'Connect a tenant to its database',     N'Tenants',       1, 56),
    (N'support.tickets',       N'Answer support tickets',               N'Tenants',       0, 57),
    (N'subscriptions.extend',  N'Extend trials and subscriptions',      N'Subscriptions', 0, 60),
    (N'subscriptions.change',  N'Change plans and user licenses',       N'Subscriptions', 0, 70),
    (N'payments.record',       N'Record payments',                      N'Billing',       0, 80),
    (N'invoices.view',         N'View invoices',                        N'Billing',       0, 90),
    (N'plans.manage',          N'Manage products, plans and prices',    N'Catalogue',     1, 100),
    (N'partners.manage',       N'Manage sales partners',                N'Catalogue',     0, 110),
    (N'scripts.edit',          N'Write database scripts',               N'Databases',     0, 120),
    (N'scripts.publish',       N'Publish database scripts',             N'Databases',     1, 130),
    (N'scripts.run',           N'Run database scripts',                 N'Databases',     1, 140),
    (N'dbservers.manage',      N'Manage database servers',              N'Databases',     1, 145),
    (N'broadcasts.send',       N'Send notifications',                   N'Notifications', 0, 150),
    (N'ads.manage',            N'Manage advertisements',                N'Notifications', 0, 160),
    (N'verification.review',   N'Verify people, certificates and jobs', N'Verification',  0, 165),
    (N'menus.manage',          N'Manage the menu tree',                 N'Platform',      0, 168),
    (N'platformusers.manage',  N'Manage platform users',                N'Platform',      1, 170),
    (N'audit.view',            N'View the audit log',                   N'Platform',      0, 180),
    (N'settings.manage',       N'Manage platform settings',             N'Platform',      1, 190)
) AS s (PermissionKey, Name, GroupName, IsSensitive, SortOrder)
ON t.PermissionKey = s.PermissionKey
WHEN MATCHED THEN UPDATE SET Name = s.Name, GroupName = s.GroupName, IsSensitive = s.IsSensitive, SortOrder = s.SortOrder
WHEN NOT MATCHED THEN INSERT (PermissionKey, Name, GroupName, IsSensitive, SortOrder)
                      VALUES (s.PermissionKey, s.Name, s.GroupName, s.IsSensitive, s.SortOrder);
GO

IF OBJECT_ID('dbo.PlatformUserPermissions') IS NULL
CREATE TABLE dbo.PlatformUserPermissions
(
    PlatformUserId INT          NOT NULL CONSTRAINT FK_PUP_User REFERENCES dbo.PlatformUsers(PlatformUserId),
    PermissionKey  NVARCHAR(60) NOT NULL CONSTRAINT FK_PUP_Permission REFERENCES dbo.PlatformPermissions(PermissionKey),
    GrantedBy      INT          NULL,
    GrantedAt      DATETIME2(0) NOT NULL CONSTRAINT DF_PUP_GrantedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT PK_PlatformUserPermissions PRIMARY KEY (PlatformUserId, PermissionKey)
);
GO

/* -----------------------------------------------------------------------------
   3. Codes
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.PlatformOtps') IS NULL
CREATE TABLE dbo.PlatformOtps
(
    PlatformOtpId  BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlatformOtps PRIMARY KEY,
    PlatformUserId INT           NOT NULL CONSTRAINT FK_PlatformOtps_User REFERENCES dbo.PlatformUsers(PlatformUserId),
    Purpose        NVARCHAR(20)  NOT NULL,          -- Login | StepUp
    ChallengeHash  CHAR(64)      NULL,              -- Login: ties the code to the password step (SHA-256 hex)
    CodeHash       NVARCHAR(200) NOT NULL,          -- BCrypt
    Attempts       INT           NOT NULL CONSTRAINT DF_PlatformOtps_Attempts DEFAULT (0),
    ExpiresAt      DATETIME2(0)  NOT NULL,
    UsedAt         DATETIME2(0)  NULL,
    Ip             NVARCHAR(45)  NULL,
    CreatedAt      DATETIME2(0)  NOT NULL CONSTRAINT DF_PlatformOtps_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE()))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformOtps_User' AND object_id = OBJECT_ID('dbo.PlatformOtps'))
    CREATE INDEX IX_PlatformOtps_User ON dbo.PlatformOtps (PlatformUserId, Purpose, PlatformOtpId DESC) INCLUDE (UsedAt, ExpiresAt, CreatedAt);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformOtps_Challenge' AND object_id = OBJECT_ID('dbo.PlatformOtps'))
    CREATE INDEX IX_PlatformOtps_Challenge ON dbo.PlatformOtps (ChallengeHash) WHERE ChallengeHash IS NOT NULL;
GO

/* -----------------------------------------------------------------------------
   4. Sessions (refresh tokens)
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.PlatformSessions') IS NULL
CREATE TABLE dbo.PlatformSessions
(
    PlatformSessionId  BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlatformSessions PRIMARY KEY,
    PlatformUserId     INT           NOT NULL CONSTRAINT FK_PlatformSessions_User REFERENCES dbo.PlatformUsers(PlatformUserId),
    TokenHash          CHAR(64)      NOT NULL,      -- SHA-256 hex of the refresh token
    CreatedAt          DATETIME2(0)  NOT NULL CONSTRAINT DF_PlatformSessions_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ExpiresAt          DATETIME2(0)  NOT NULL,      -- idle limit, moved on by each refresh
    AbsoluteExpiresAt  DATETIME2(0)  NOT NULL,      -- carried along the chain: sign in again after it
    RevokedAt          DATETIME2(0)  NULL,
    RevokeReason       NVARCHAR(40)  NULL,
    ReplacedBySessionId BIGINT       NULL,
    Ip                 NVARCHAR(45)  NULL,
    UserAgent          NVARCHAR(300) NULL,
    CONSTRAINT UQ_PlatformSessions_Token UNIQUE (TokenHash)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformSessions_User' AND object_id = OBJECT_ID('dbo.PlatformSessions'))
    CREATE INDEX IX_PlatformSessions_User ON dbo.PlatformSessions (PlatformUserId) INCLUDE (RevokedAt, ExpiresAt);
GO

/* -----------------------------------------------------------------------------
   5. Invite and reset links
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.PlatformPasswordTokens') IS NULL
CREATE TABLE dbo.PlatformPasswordTokens
(
    PlatformPasswordTokenId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlatformPasswordTokens PRIMARY KEY,
    PlatformUserId INT          NOT NULL CONSTRAINT FK_PlatformPasswordTokens_User REFERENCES dbo.PlatformUsers(PlatformUserId),
    TokenHash      CHAR(64)     NOT NULL,
    Purpose        NVARCHAR(20) NOT NULL,           -- Invite | Reset
    ExpiresAt      DATETIME2(0) NOT NULL,
    UsedAt         DATETIME2(0) NULL,
    CreatedBy      INT          NULL,
    CreatedAt      DATETIME2(0) NOT NULL CONSTRAINT DF_PlatformPasswordTokens_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT UQ_PlatformPasswordTokens_Token UNIQUE (TokenHash)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformPasswordTokens_User' AND object_id = OBJECT_ID('dbo.PlatformPasswordTokens'))
    CREATE INDEX IX_PlatformPasswordTokens_User ON dbo.PlatformPasswordTokens (PlatformUserId, CreatedAt DESC);
GO

/* -----------------------------------------------------------------------------
   6. Audit log (append-only)
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.PlatformAuditLog') IS NULL
CREATE TABLE dbo.PlatformAuditLog
(
    AuditId        BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlatformAuditLog PRIMARY KEY,
    At             DATETIME2(0)  NOT NULL CONSTRAINT DF_PlatformAuditLog_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    PlatformUserId INT           NULL,              -- NULL: the system (a background job)
    Action         NVARCHAR(80)  NOT NULL,          -- e.g. platformuser.save, auth.login
    EntityType     NVARCHAR(60)  NULL,
    EntityId       NVARCHAR(60)  NULL,
    CompanyId      INT           NULL,
    BeforeJson     NVARCHAR(MAX) NULL,
    AfterJson      NVARCHAR(MAX) NULL,
    Ip             NVARCHAR(45)  NULL,
    CorrelationId  NVARCHAR(64)  NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformAuditLog_User' AND object_id = OBJECT_ID('dbo.PlatformAuditLog'))
    CREATE INDEX IX_PlatformAuditLog_User ON dbo.PlatformAuditLog (PlatformUserId, AuditId DESC);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformAuditLog_Company' AND object_id = OBJECT_ID('dbo.PlatformAuditLog'))
    CREATE INDEX IX_PlatformAuditLog_Company ON dbo.PlatformAuditLog (CompanyId, AuditId DESC) WHERE CompanyId IS NOT NULL;
GO

CREATE OR ALTER TRIGGER dbo.TR_PlatformAuditLog_AppendOnly
ON dbo.PlatformAuditLog
INSTEAD OF UPDATE, DELETE
AS
BEGIN
    SET NOCOUNT ON;
    THROW 50042, 'The platform audit log is append-only: rows cannot be changed or deleted.', 1;
END
GO

/* One audit row. Called by the other procedures inside their transaction, and by the API. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformAudit_Write
    @PlatformUserId INT           = NULL,
    @Action         NVARCHAR(80),
    @EntityType     NVARCHAR(60)  = NULL,
    @EntityId       NVARCHAR(60)  = NULL,
    @CompanyId      INT           = NULL,
    @BeforeJson     NVARCHAR(MAX) = NULL,
    @AfterJson      NVARCHAR(MAX) = NULL,
    @Ip             NVARCHAR(45)  = NULL,
    @CorrelationId  NVARCHAR(64)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    INSERT INTO dbo.PlatformAuditLog (PlatformUserId, Action, EntityType, EntityId, CompanyId, BeforeJson, AfterJson, Ip, CorrelationId)
    VALUES (@PlatformUserId, LEFT(@Action, 80), @EntityType, @EntityId, @CompanyId, @BeforeJson, @AfterJson, @Ip, @CorrelationId);
END
GO

/* Newest first, keyset paging: pass the last AuditId seen as @BeforeId. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformAudit_List
    @BeforeId       BIGINT        = NULL,
    @Take           INT           = 50,
    @PlatformUserId INT           = NULL,
    @CompanyId      INT           = NULL,
    @Action         NVARCHAR(80)  = NULL,
    @From           DATE          = NULL,
    @To             DATE          = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @Take = CASE WHEN ISNULL(@Take, 0) < 1 THEN 50 WHEN @Take > 200 THEN 200 ELSE @Take END;

    SELECT TOP (@Take)
           a.AuditId, a.At, a.PlatformUserId, ISNULL(u.FullName, N'System') AS UserName,
           a.Action, a.EntityType, a.EntityId, a.CompanyId, c.CompanyName,
           a.BeforeJson, a.AfterJson, a.Ip
    FROM dbo.PlatformAuditLog a
    LEFT JOIN dbo.PlatformUsers u ON u.PlatformUserId = a.PlatformUserId
    LEFT JOIN dbo.Companies c     ON c.CompanyId = a.CompanyId
    WHERE (@BeforeId IS NULL OR a.AuditId < @BeforeId)
      AND (@PlatformUserId IS NULL OR a.PlatformUserId = @PlatformUserId)
      AND (@CompanyId IS NULL OR a.CompanyId = @CompanyId)
      AND (@Action IS NULL OR a.Action LIKE @Action + N'%')
      AND (@From IS NULL OR a.At >= @From)
      AND (@To IS NULL OR a.At < DATEADD(DAY, 1, CAST(@To AS DATETIME2(0))))
    ORDER BY a.AuditId DESC
    OPTION (RECOMPILE);
END
GO

/* -----------------------------------------------------------------------------
   7a. Bootstrap: the first administrator, only while there is no platform user
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformUser_Bootstrap
    @Email    NVARCHAR(256),
    @FullName NVARCHAR(200)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Email    = LOWER(LTRIM(RTRIM(ISNULL(@Email, N''))));
    SET @FullName = LTRIM(RTRIM(ISNULL(@FullName, N'')));

    IF @Email = N'' OR @Email NOT LIKE N'_%@_%._%' OR @FullName = N''
    BEGIN RAISERROR('Give a valid e-mail and a name.', 16, 1); RETURN; END

    BEGIN TRANSACTION;
    IF EXISTS (SELECT 1 FROM dbo.PlatformUsers WITH (UPDLOCK, HOLDLOCK))
    BEGIN
        ROLLBACK TRANSACTION;
        RAISERROR('Platform users exist already. Add more from Platform > Platform Users.', 16, 1);
        RETURN;
    END

    INSERT INTO dbo.PlatformUsers (FullName, Email, IsAdmin, IsActive)
    VALUES (@FullName, @Email, 1, 1);

    DECLARE @Id INT = SCOPE_IDENTITY();
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = NULL, @Action = N'platformuser.bootstrap',
         @EntityType = N'PlatformUser', @EntityId = @Id;
    COMMIT TRANSACTION;

    PRINT 'Platform administrator created. Open /platform/login and use "Set or reset password".';
END
GO

/* -----------------------------------------------------------------------------
   7b. Sign in
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformUser_GetForLogin
    @Email NVARCHAR(256)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    SELECT PlatformUserId, FullName, Email, PasswordHash, IsAdmin, IsActive, SecurityStamp,
           CASE WHEN LockedUntil > @Now THEN DATEDIFF(SECOND, @Now, LockedUntil) ELSE 0 END AS LockedSeconds
    FROM dbo.PlatformUsers
    WHERE Email = LOWER(LTRIM(RTRIM(@Email)));
END
GO

/* 5 wrong passwords in a row lock the account for @LockMinutes. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformUser_LoginFailed
    @PlatformUserId INT,
    @MaxFailures    INT = 5,
    @LockMinutes    INT = 15,
    @Ip             NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    BEGIN TRANSACTION;
    UPDATE dbo.PlatformUsers
    SET FailedLoginCount = CASE WHEN FailedLoginCount + 1 >= @MaxFailures THEN 0 ELSE FailedLoginCount + 1 END,
        LockedUntil      = CASE WHEN FailedLoginCount + 1 >= @MaxFailures THEN DATEADD(MINUTE, @LockMinutes, @Now) ELSE LockedUntil END
    WHERE PlatformUserId = @PlatformUserId;

    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @PlatformUserId, @Action = N'auth.login.failed',
         @EntityType = N'PlatformUser', @EntityId = @PlatformUserId, @Ip = @Ip;
    COMMIT TRANSACTION;
END
GO

/* A code, after the password (Login) or before a sensitive action (StepUp).
   One live code per user and purpose, at most one request a minute. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformOtp_Create
    @PlatformUserId INT,
    @Purpose        NVARCHAR(20),
    @ChallengeHash  CHAR(64)      = NULL,
    @CodeHash       NVARCHAR(200),
    @ValidMinutes   INT           = 5,
    @Ip             NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    IF @Purpose NOT IN (N'Login', N'StepUp')
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Unknown code purpose.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    IF EXISTS (SELECT 1 FROM dbo.PlatformOtps WITH (UPDLOCK, HOLDLOCK)
               WHERE PlatformUserId = @PlatformUserId AND Purpose = @Purpose
                 AND CreatedAt > DATEADD(SECOND, -60, @Now))
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, N'A code was just sent. Wait a minute before asking for a new one.' AS Message;
        RETURN;
    END

    UPDATE dbo.PlatformOtps SET UsedAt = @Now
    WHERE PlatformUserId = @PlatformUserId AND Purpose = @Purpose AND UsedAt IS NULL;

    INSERT INTO dbo.PlatformOtps (PlatformUserId, Purpose, ChallengeHash, CodeHash, ExpiresAt, Ip)
    VALUES (@PlatformUserId, @Purpose, @ChallengeHash, @CodeHash, DATEADD(MINUTE, @ValidMinutes, @Now), @Ip);
    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success, N'Code sent.' AS Message;
END
GO

/* The live code: by challenge (Login) or by user (StepUp). Empty = none. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformOtp_GetLive
    @Purpose        NVARCHAR(20),
    @ChallengeHash  CHAR(64) = NULL,
    @PlatformUserId INT      = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    SELECT TOP (1) o.PlatformOtpId, o.PlatformUserId, o.CodeHash, o.Attempts
    FROM dbo.PlatformOtps o
    WHERE o.Purpose = @Purpose
      AND o.UsedAt IS NULL AND o.ExpiresAt > @Now
      AND ((@Purpose = N'Login'  AND o.ChallengeHash = @ChallengeHash)
        OR (@Purpose = N'StepUp' AND o.PlatformUserId = @PlatformUserId))
    ORDER BY o.PlatformOtpId DESC;
END
GO

/* Reports the comparison the API made. 5 wrong attempts burn the code. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformOtp_Verify
    @PlatformOtpId BIGINT,
    @Matched       BIT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    IF @Matched = 1
    BEGIN
        UPDATE dbo.PlatformOtps SET UsedAt = @Now
        WHERE PlatformOtpId = @PlatformOtpId AND UsedAt IS NULL AND ExpiresAt > @Now;

        SELECT CAST(CASE WHEN @@ROWCOUNT = 1 THEN 1 ELSE 0 END AS INT) AS Success, CAST(0 AS INT) AS AttemptsLeft;
        RETURN;
    END

    UPDATE dbo.PlatformOtps
    SET Attempts = Attempts + 1,
        UsedAt   = CASE WHEN Attempts + 1 >= 5 THEN @Now ELSE UsedAt END
    WHERE PlatformOtpId = @PlatformOtpId AND UsedAt IS NULL;

    SELECT CAST(0 AS INT) AS Success,
           ISNULL((SELECT CASE WHEN UsedAt IS NOT NULL THEN 0 ELSE 5 - Attempts END
                   FROM dbo.PlatformOtps WHERE PlatformOtpId = @PlatformOtpId), 0) AS AttemptsLeft;
END
GO

/* Password and code were right: clear the failures and open a session. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformSession_Create
    @PlatformUserId      INT,
    @TokenHash           CHAR(64),
    @IdleMinutes         INT,
    @AbsoluteHours       INT,
    @Ip                  NVARCHAR(45)  = NULL,
    @UserAgent           NVARCHAR(300) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    BEGIN TRANSACTION;
    IF NOT EXISTS (SELECT 1 FROM dbo.PlatformUsers WITH (UPDLOCK) WHERE PlatformUserId = @PlatformUserId AND IsActive = 1)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, N'This account is not active.' AS Message;
        RETURN;
    END

    UPDATE dbo.PlatformUsers
    SET FailedLoginCount = 0, LockedUntil = NULL, LastLoginAt = @Now
    WHERE PlatformUserId = @PlatformUserId;

    INSERT INTO dbo.PlatformSessions (PlatformUserId, TokenHash, ExpiresAt, AbsoluteExpiresAt, Ip, UserAgent)
    VALUES (@PlatformUserId, @TokenHash, DATEADD(MINUTE, @IdleMinutes, @Now), DATEADD(HOUR, @AbsoluteHours, @Now), @Ip, LEFT(@UserAgent, 300));

    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @PlatformUserId, @Action = N'auth.login',
         @EntityType = N'PlatformUser', @EntityId = @PlatformUserId, @Ip = @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success, N'Signed in.' AS Message;
END
GO

/* Swaps a refresh token for a new one. A token that was already swapped or revoked
   being used again means it was copied: every session of the user is revoked. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformSession_Rotate
    @OldTokenHash CHAR(64),
    @NewTokenHash CHAR(64),
    @IdleMinutes  INT,
    @Ip           NVARCHAR(45)  = NULL,
    @UserAgent    NVARCHAR(300) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @SessionId BIGINT, @UserId INT, @Expires DATETIME2(0), @Absolute DATETIME2(0), @Revoked DATETIME2(0), @Active BIT;

    BEGIN TRANSACTION;
    SELECT @SessionId = s.PlatformSessionId, @UserId = s.PlatformUserId, @Expires = s.ExpiresAt,
           @Absolute = s.AbsoluteExpiresAt, @Revoked = s.RevokedAt, @Active = u.IsActive
    FROM dbo.PlatformSessions s WITH (UPDLOCK, HOLDLOCK)
    INNER JOIN dbo.PlatformUsers u ON u.PlatformUserId = s.PlatformUserId
    WHERE s.TokenHash = @OldTokenHash;

    IF @SessionId IS NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, N'Sign in again.' AS Message, CAST(NULL AS INT) AS PlatformUserId;
        RETURN;
    END

    IF @Revoked IS NOT NULL
    BEGIN
        UPDATE dbo.PlatformSessions SET RevokedAt = @Now, RevokeReason = N'TokenReuse'
        WHERE PlatformUserId = @UserId AND RevokedAt IS NULL;
        EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @UserId, @Action = N'auth.refresh.reuse',
             @EntityType = N'PlatformUser', @EntityId = @UserId, @Ip = @Ip;
        COMMIT TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, N'Sign in again.' AS Message, CAST(NULL AS INT) AS PlatformUserId;
        RETURN;
    END

    IF @Active = 0 OR @Expires <= @Now OR @Absolute <= @Now
    BEGIN
        UPDATE dbo.PlatformSessions SET RevokedAt = @Now, RevokeReason = N'Expired' WHERE PlatformSessionId = @SessionId;
        COMMIT TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, N'Your session has ended. Sign in again.' AS Message, CAST(NULL AS INT) AS PlatformUserId;
        RETURN;
    END

    DECLARE @NextExpires DATETIME2(0) = DATEADD(MINUTE, @IdleMinutes, @Now);
    IF @NextExpires > @Absolute SET @NextExpires = @Absolute;

    INSERT INTO dbo.PlatformSessions (PlatformUserId, TokenHash, ExpiresAt, AbsoluteExpiresAt, Ip, UserAgent)
    VALUES (@UserId, @NewTokenHash, @NextExpires, @Absolute, @Ip, LEFT(@UserAgent, 300));
    DECLARE @NewId BIGINT = SCOPE_IDENTITY();

    UPDATE dbo.PlatformSessions SET RevokedAt = @Now, RevokeReason = N'Rotated', ReplacedBySessionId = @NewId
    WHERE PlatformSessionId = @SessionId;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success, N'Refreshed.' AS Message, @UserId AS PlatformUserId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_PlatformSession_Revoke
    @TokenHash CHAR(64),
    @Ip        NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @UserId INT = (SELECT PlatformUserId FROM dbo.PlatformSessions WHERE TokenHash = @TokenHash AND RevokedAt IS NULL);

    IF @UserId IS NULL RETURN;

    BEGIN TRANSACTION;
    UPDATE dbo.PlatformSessions SET RevokedAt = @Now, RevokeReason = N'Logout'
    WHERE TokenHash = @TokenHash AND RevokedAt IS NULL;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @UserId, @Action = N'auth.logout',
         @EntityType = N'PlatformUser', @EntityId = @UserId, @Ip = @Ip;
    COMMIT TRANSACTION;
END
GO

/* What a request needs to check a platform token: active, stamp, admin, permissions. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformUser_GetPrincipal
    @PlatformUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT PlatformUserId, FullName, Email, MobileNumber, IsAdmin, IsActive, SecurityStamp
    FROM dbo.PlatformUsers
    WHERE PlatformUserId = @PlatformUserId;

    SELECT p.PermissionKey
    FROM dbo.PlatformPermissions p
    WHERE EXISTS (SELECT 1 FROM dbo.PlatformUsers u WHERE u.PlatformUserId = @PlatformUserId AND u.IsAdmin = 1)
       OR EXISTS (SELECT 1 FROM dbo.PlatformUserPermissions up
                  WHERE up.PlatformUserId = @PlatformUserId AND up.PermissionKey = p.PermissionKey)
    ORDER BY p.SortOrder;
END
GO

/* -----------------------------------------------------------------------------
   7c. Invite and reset links, passwords
   ----------------------------------------------------------------------------- */

/* Invite (a new user) or Reset (forgot password). Only the newest link of a user is valid;
   at most one link a minute. Success 0 with no message = say nothing (unknown or inactive). */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformPassword_CreateToken
    @Email        NVARCHAR(256) = NULL,
    @PlatformUserId INT         = NULL,
    @TokenHash    CHAR(64),
    @Purpose      NVARCHAR(20),
    @ValidMinutes INT,
    @CreatedBy    INT           = NULL,
    @Ip           NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    IF @Purpose NOT IN (N'Invite', N'Reset')
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Unknown link purpose.' AS Message, CAST(NULL AS NVARCHAR(256)) AS Email, CAST(NULL AS NVARCHAR(200)) AS FullName; RETURN; END

    DECLARE @UserId INT, @UserEmail NVARCHAR(256), @Name NVARCHAR(200);
    SELECT @UserId = PlatformUserId, @UserEmail = Email, @Name = FullName
    FROM dbo.PlatformUsers
    WHERE IsActive = 1
      AND ((@PlatformUserId IS NOT NULL AND PlatformUserId = @PlatformUserId)
        OR (@PlatformUserId IS NULL AND Email = LOWER(LTRIM(RTRIM(@Email)))));

    IF @UserId IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, CAST(NULL AS NVARCHAR(200)) AS Message, CAST(NULL AS NVARCHAR(256)) AS Email, CAST(NULL AS NVARCHAR(200)) AS FullName; RETURN; END

    BEGIN TRANSACTION;
    IF EXISTS (SELECT 1 FROM dbo.PlatformPasswordTokens WITH (UPDLOCK, HOLDLOCK)
               WHERE PlatformUserId = @UserId AND CreatedAt > DATEADD(SECOND, -60, @Now))
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, N'A link was just sent. Wait a minute before asking for a new one.' AS Message,
               CAST(NULL AS NVARCHAR(256)) AS Email, CAST(NULL AS NVARCHAR(200)) AS FullName;
        RETURN;
    END

    UPDATE dbo.PlatformPasswordTokens SET UsedAt = @Now WHERE PlatformUserId = @UserId AND UsedAt IS NULL;

    INSERT INTO dbo.PlatformPasswordTokens (PlatformUserId, TokenHash, Purpose, ExpiresAt, CreatedBy)
    VALUES (@UserId, @TokenHash, @Purpose, DATEADD(MINUTE, @ValidMinutes, @Now), @CreatedBy);

    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @CreatedBy, @Action = N'auth.password.link',
         @EntityType = N'PlatformUser', @EntityId = @UserId, @AfterJson = @Purpose, @Ip = @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success, N'Link created.' AS Message, @UserEmail AS Email, @Name AS FullName;
END
GO

/* Uses a link: sets the password, unlocks, changes the stamp, ends every session. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformPassword_UseToken
    @TokenHash    CHAR(64),
    @PasswordHash NVARCHAR(200),
    @Ip           NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @TokenId BIGINT, @UserId INT;

    BEGIN TRANSACTION;
    SELECT @TokenId = t.PlatformPasswordTokenId, @UserId = t.PlatformUserId
    FROM dbo.PlatformPasswordTokens t WITH (UPDLOCK, HOLDLOCK)
    INNER JOIN dbo.PlatformUsers u ON u.PlatformUserId = t.PlatformUserId AND u.IsActive = 1
    WHERE t.TokenHash = @TokenHash AND t.UsedAt IS NULL AND t.ExpiresAt > @Now;

    IF @TokenId IS NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, N'This link has expired or was used already. Ask for a new one.' AS Message;
        RETURN;
    END

    UPDATE dbo.PlatformPasswordTokens SET UsedAt = @Now WHERE PlatformPasswordTokenId = @TokenId;
    UPDATE dbo.PlatformUsers
    SET PasswordHash = @PasswordHash, PasswordChangedAt = @Now, FailedLoginCount = 0, LockedUntil = NULL,
        SecurityStamp = NEWID(), UpdatedAt = @Now
    WHERE PlatformUserId = @UserId;
    UPDATE dbo.PlatformSessions SET RevokedAt = @Now, RevokeReason = N'PasswordSet'
    WHERE PlatformUserId = @UserId AND RevokedAt IS NULL;

    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @UserId, @Action = N'auth.password.set',
         @EntityType = N'PlatformUser', @EntityId = @UserId, @Ip = @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success, N'Your password is set. Sign in with it now.' AS Message;
END
GO

/* Signed-in change: the API has checked the current password. Other sessions end. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformPassword_Change
    @PlatformUserId INT,
    @PasswordHash   NVARCHAR(200),
    @Ip             NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    BEGIN TRANSACTION;
    UPDATE dbo.PlatformUsers
    SET PasswordHash = @PasswordHash, PasswordChangedAt = @Now, SecurityStamp = NEWID(), UpdatedAt = @Now
    WHERE PlatformUserId = @PlatformUserId AND IsActive = 1;

    IF @@ROWCOUNT = 0
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'This account is not active.' AS Message; RETURN; END

    UPDATE dbo.PlatformSessions SET RevokedAt = @Now, RevokeReason = N'PasswordChanged'
    WHERE PlatformUserId = @PlatformUserId AND RevokedAt IS NULL;

    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @PlatformUserId, @Action = N'auth.password.change',
         @EntityType = N'PlatformUser', @EntityId = @PlatformUserId, @Ip = @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success, N'Password changed. Sign in again.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_PlatformPassword_GetHash
    @PlatformUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT PasswordHash FROM dbo.PlatformUsers WHERE PlatformUserId = @PlatformUserId AND IsActive = 1;
END
GO

/* -----------------------------------------------------------------------------
   7d. Platform users screen
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformUser_List
AS
BEGIN
    SET NOCOUNT ON;

    SELECT u.PlatformUserId, u.FullName, u.Email, ISNULL(u.MobileNumber, N'') AS MobileNumber,
           u.IsAdmin, u.IsActive, u.LastLoginAt, u.CreatedAt,
           CAST(CASE WHEN u.PasswordHash IS NULL THEN 0 ELSE 1 END AS BIT) AS HasPassword,
           (SELECT STRING_AGG(up.PermissionKey, N',') FROM dbo.PlatformUserPermissions up
            WHERE up.PlatformUserId = u.PlatformUserId) AS Permissions
    FROM dbo.PlatformUsers u
    ORDER BY u.IsActive DESC, u.FullName;

    SELECT PermissionKey, Name, GroupName, IsSensitive, SortOrder
    FROM dbo.PlatformPermissions
    ORDER BY SortOrder;
END
GO

/* Add (@PlatformUserId = 0) or edit a platform user. @PermissionsJson: ["tenants.view", ...].
   Refuses: an e-mail in use, taking away the caller's own admin or active flag, and
   leaving no active administrator. Any change to admin / active / permissions changes
   the stamp, so the user's open tokens stop working at once. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformUser_Save
    @PlatformUserId  INT,
    @FullName        NVARCHAR(200),
    @Email           NVARCHAR(256),
    @MobileNumber    NVARCHAR(20)  = NULL,
    @IsAdmin         BIT,
    @IsActive        BIT,
    @PermissionsJson NVARCHAR(MAX) = NULL,
    @SavedBy         INT,
    @Ip              NVARCHAR(45)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    SET @PlatformUserId = ISNULL(@PlatformUserId, 0);
    SET @FullName = LTRIM(RTRIM(ISNULL(@FullName, N'')));
    SET @Email    = LOWER(LTRIM(RTRIM(ISNULL(@Email, N''))));
    SET @MobileNumber = NULLIF(LTRIM(RTRIM(ISNULL(@MobileNumber, N''))), N'');
    SET @IsAdmin  = ISNULL(@IsAdmin, 0);
    SET @IsActive = ISNULL(@IsActive, 1);

    IF @FullName = N'' OR @Email = N'' OR @Email NOT LIKE N'_%@_%._%'
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Give a name and a valid e-mail.' AS Message, 0 AS PlatformUserId, CAST(0 AS BIT) AS IsNew; RETURN; END

    IF @PermissionsJson IS NOT NULL AND ISJSON(@PermissionsJson) = 0
    BEGIN SELECT CAST(0 AS INT) AS Success, N'The permissions are not valid.' AS Message, 0 AS PlatformUserId, CAST(0 AS BIT) AS IsNew; RETURN; END

    DECLARE @Wanted TABLE (PermissionKey NVARCHAR(60) PRIMARY KEY);
    INSERT INTO @Wanted (PermissionKey)
    SELECT DISTINCT p.PermissionKey
    FROM OPENJSON(ISNULL(@PermissionsJson, N'[]')) j
    INNER JOIN dbo.PlatformPermissions p ON p.PermissionKey = j.[value];
    IF @IsAdmin = 1 DELETE FROM @Wanted;   -- an administrator has every permission without rows

    IF @PlatformUserId = @SavedBy AND (@IsAdmin = 0 OR @IsActive = 0)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'You cannot take away your own administrator or active status.' AS Message, 0 AS PlatformUserId, CAST(0 AS BIT) AS IsNew; RETURN; END

    BEGIN TRANSACTION;

    IF EXISTS (SELECT 1 FROM dbo.PlatformUsers WITH (UPDLOCK, HOLDLOCK) WHERE Email = @Email AND PlatformUserId <> @PlatformUserId)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'This e-mail belongs to another platform user.' AS Message, 0 AS PlatformUserId, CAST(0 AS BIT) AS IsNew; RETURN; END

    DECLARE @Before NVARCHAR(MAX), @IsNew BIT = CASE WHEN @PlatformUserId = 0 THEN 1 ELSE 0 END;

    IF @IsNew = 1
    BEGIN
        INSERT INTO dbo.PlatformUsers (FullName, Email, MobileNumber, IsAdmin, IsActive, CreatedBy)
        VALUES (@FullName, @Email, @MobileNumber, @IsAdmin, @IsActive, @SavedBy);
        SET @PlatformUserId = SCOPE_IDENTITY();
    END
    ELSE
    BEGIN
        SELECT @Before = (SELECT u.FullName, u.Email, u.MobileNumber, u.IsAdmin, u.IsActive,
                                 (SELECT STRING_AGG(up.PermissionKey, N',') FROM dbo.PlatformUserPermissions up WHERE up.PlatformUserId = u.PlatformUserId) AS Permissions
                          FROM dbo.PlatformUsers u WHERE u.PlatformUserId = @PlatformUserId
                          FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
        IF @Before IS NULL
        BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'Platform user not found.' AS Message, 0 AS PlatformUserId, CAST(0 AS BIT) AS IsNew; RETURN; END

        DECLARE @StampChange BIT = 0;
        IF EXISTS (SELECT 1 FROM dbo.PlatformUsers WHERE PlatformUserId = @PlatformUserId AND (IsAdmin <> @IsAdmin OR IsActive <> @IsActive))
            SET @StampChange = 1;
        IF EXISTS (SELECT PermissionKey FROM dbo.PlatformUserPermissions WHERE PlatformUserId = @PlatformUserId
                   EXCEPT SELECT PermissionKey FROM @Wanted)
           OR EXISTS (SELECT PermissionKey FROM @Wanted
                      EXCEPT SELECT PermissionKey FROM dbo.PlatformUserPermissions WHERE PlatformUserId = @PlatformUserId)
            SET @StampChange = 1;

        UPDATE dbo.PlatformUsers
        SET FullName = @FullName, Email = @Email, MobileNumber = @MobileNumber, IsAdmin = @IsAdmin, IsActive = @IsActive,
            SecurityStamp = CASE WHEN @StampChange = 1 THEN NEWID() ELSE SecurityStamp END,
            UpdatedAt = @Now
        WHERE PlatformUserId = @PlatformUserId;

        IF @IsActive = 0
            UPDATE dbo.PlatformSessions SET RevokedAt = @Now, RevokeReason = N'Deactivated'
            WHERE PlatformUserId = @PlatformUserId AND RevokedAt IS NULL;
    END

    IF NOT EXISTS (SELECT 1 FROM dbo.PlatformUsers WHERE IsAdmin = 1 AND IsActive = 1)
    BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS INT) AS Success, N'At least one active administrator must remain.' AS Message, 0 AS PlatformUserId, CAST(0 AS BIT) AS IsNew; RETURN; END

    DELETE FROM dbo.PlatformUserPermissions
    WHERE PlatformUserId = @PlatformUserId AND PermissionKey NOT IN (SELECT PermissionKey FROM @Wanted);
    INSERT INTO dbo.PlatformUserPermissions (PlatformUserId, PermissionKey, GrantedBy)
    SELECT @PlatformUserId, w.PermissionKey, @SavedBy FROM @Wanted w
    WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformUserPermissions up WHERE up.PlatformUserId = @PlatformUserId AND up.PermissionKey = w.PermissionKey);

    DECLARE @After NVARCHAR(MAX) = (SELECT u.FullName, u.Email, u.MobileNumber, u.IsAdmin, u.IsActive,
                                           (SELECT STRING_AGG(up.PermissionKey, N',') FROM dbo.PlatformUserPermissions up WHERE up.PlatformUserId = u.PlatformUserId) AS Permissions
                                    FROM dbo.PlatformUsers u WHERE u.PlatformUserId = @PlatformUserId
                                    FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    DECLARE @AuditAction NVARCHAR(80) = CASE WHEN @IsNew = 1 THEN N'platformuser.create' ELSE N'platformuser.update' END;
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @SavedBy,
         @Action = @AuditAction,
         @EntityType = N'PlatformUser', @EntityId = @PlatformUserId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success, N'Platform user saved.' AS Message, @PlatformUserId AS PlatformUserId, @IsNew AS IsNew;
END
GO

PRINT '42_Platform_Users.sql applied.';
GO
SET NOEXEC OFF;
GO
