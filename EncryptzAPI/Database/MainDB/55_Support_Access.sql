/* =============================================================================
   MainDB · 55 · Support access
   -----------------------------------------------------------------------------
   SaaS plan, Phase 7 (docs/SaaS-Platform-Plan.md): support access (sign in as a tenant).

   ADDS
     SupportAccessGrants   an administrator of a company lets Encryptz support open the company
                           for 1 to 24 hours, read-only or full; one at a time (a new one replaces
                           the old one); the administrators can end it at any time
     SupportAccessCodes    a one-time code (kept as its SHA-256) that opens one support tab, valid
                           2 minutes; the token itself never travels in an address
     SupportAccessLog      every request made in a support session: who, when, method, path
                           (no query, no body) and the answer's status
     procedures            grant, end, read (company and platform), open (audited), redeem the
                           code, check a session, log a request

   A support session works as the administrator who gave the access (the company's own rights),
   with the platform user named in every log row and in the platform audit.

   LIVE CLIENTS: nothing changes until a company administrator gives access.

   Run in the SaaS main database AFTER 54_Support_Tickets.sql. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.SupportTickets') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 54_Support_Tickets.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.SupportAccessGrants') IS NULL
CREATE TABLE dbo.SupportAccessGrants
(
    GrantId         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SupportAccessGrants PRIMARY KEY,
    CompanyId       INT            NOT NULL CONSTRAINT FK_SupportAccessGrants_Company REFERENCES dbo.Companies(CompanyId),
    GrantedBy       INT            NOT NULL CONSTRAINT FK_SupportAccessGrants_User REFERENCES dbo.Users(UserId),
    Mode            NVARCHAR(10)   NOT NULL,
    Hours           TINYINT        NOT NULL,
    TicketId        INT            NULL CONSTRAINT FK_SupportAccessGrants_Ticket REFERENCES dbo.SupportTickets(TicketId),
    Note            NVARCHAR(300)  NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_SupportAccessGrants_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    EndsAt          DATETIME2(0)   NOT NULL,
    EndedAt         DATETIME2(0)   NULL,
    EndedBy         INT            NULL CONSTRAINT FK_SupportAccessGrants_EndedBy REFERENCES dbo.Users(UserId),
    EndReason       NVARCHAR(20)   NULL,
    OpenCount       INT            NOT NULL CONSTRAINT DF_SupportAccessGrants_Opens DEFAULT (0),
    LastOpenedAt    DATETIME2(0)   NULL,
    LastOpenedBy    INT            NULL CONSTRAINT FK_SupportAccessGrants_Opener REFERENCES dbo.PlatformUsers(PlatformUserId),
    CONSTRAINT CK_SupportAccessGrants_Mode CHECK (Mode IN (N'ReadOnly', N'Full')),
    CONSTRAINT CK_SupportAccessGrants_Hours CHECK (Hours BETWEEN 1 AND 24),
    CONSTRAINT CK_SupportAccessGrants_Reason CHECK (EndReason IS NULL OR EndReason IN (N'Ended', N'Replaced'))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SupportAccessGrants_Company' AND object_id = OBJECT_ID('dbo.SupportAccessGrants'))
    CREATE INDEX IX_SupportAccessGrants_Company ON dbo.SupportAccessGrants (CompanyId, GrantId DESC) INCLUDE (EndsAt, EndedAt, Mode);
GO

IF OBJECT_ID('dbo.SupportAccessCodes') IS NULL
CREATE TABLE dbo.SupportAccessCodes
(
    CodeHash        BINARY(32)     NOT NULL CONSTRAINT PK_SupportAccessCodes PRIMARY KEY,
    GrantId         INT            NOT NULL CONSTRAINT FK_SupportAccessCodes_Grant REFERENCES dbo.SupportAccessGrants(GrantId),
    PlatformUserId  INT            NOT NULL CONSTRAINT FK_SupportAccessCodes_PUser REFERENCES dbo.PlatformUsers(PlatformUserId),
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_SupportAccessCodes_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ExpiresAt       DATETIME2(0)   NOT NULL,
    UsedAt          DATETIME2(0)   NULL
);
GO

IF OBJECT_ID('dbo.SupportAccessLog') IS NULL
CREATE TABLE dbo.SupportAccessLog
(
    LogId           BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SupportAccessLog PRIMARY KEY,
    GrantId         INT            NOT NULL CONSTRAINT FK_SupportAccessLog_Grant REFERENCES dbo.SupportAccessGrants(GrantId),
    CompanyId       INT            NOT NULL,
    PlatformUserId  INT            NOT NULL,
    At              DATETIME2(0)   NOT NULL CONSTRAINT DF_SupportAccessLog_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    Method          NVARCHAR(10)   NOT NULL,
    Path            NVARCHAR(300)  NOT NULL,
    StatusCode      SMALLINT       NOT NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SupportAccessLog_Company' AND object_id = OBJECT_ID('dbo.SupportAccessLog'))
    CREATE INDEX IX_SupportAccessLog_Company ON dbo.SupportAccessLog (CompanyId, LogId DESC);
GO

/* -----------------------------------------------------------------------------
   2. Company side (the API checks that the caller is an administrator of the company)
   ----------------------------------------------------------------------------- */

/* Gives access for 1 to 24 hours; ends the access given before. From a ticket, the ticket says so. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportAccess_Grant
    @CompanyId INT,
    @UserId    INT,
    @Mode      NVARCHAR(10),
    @Hours     INT,
    @TicketId  INT = NULL,
    @Note      NVARCHAR(300) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    IF @Mode NOT IN (N'ReadOnly', N'Full') OR @Hours IS NULL OR @Hours NOT BETWEEN 1 AND 24
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Choose read-only or full, for 1 to 24 hours.' AS Message, CAST(0 AS INT) AS GrantId; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.CompanyUsers cu WHERE cu.CompanyId = @CompanyId AND cu.UserId = @UserId AND cu.IsActive = 1)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Only an administrator of the company can give access.' AS Message, CAST(0 AS INT) AS GrantId; RETURN; END
    IF @TicketId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.SupportTickets WHERE TicketId = @TicketId AND CompanyId = @CompanyId AND Status <> N'Closed')
        SET @TicketId = NULL;
    SET @Note = NULLIF(LTRIM(RTRIM(@Note)), N'');

    BEGIN TRANSACTION;
    UPDATE dbo.SupportAccessGrants SET EndedAt = @Now, EndedBy = @UserId, EndReason = N'Replaced'
    WHERE CompanyId = @CompanyId AND EndedAt IS NULL AND EndsAt > @Now;

    INSERT INTO dbo.SupportAccessGrants (CompanyId, GrantedBy, Mode, Hours, TicketId, Note, EndsAt)
    VALUES (@CompanyId, @UserId, @Mode, @Hours, @TicketId, @Note, DATEADD(HOUR, @Hours, @Now));
    DECLARE @GrantId INT = CAST(SCOPE_IDENTITY() AS INT);

    IF @TicketId IS NOT NULL
    BEGIN
        INSERT INTO dbo.SupportTicketMessages (TicketId, AuthorKind, UserId, Body)
        VALUES (@TicketId, N'Customer', @UserId,
                N'I gave Encryptz support ' + CASE WHEN @Mode = N'Full' THEN N'full' ELSE N'read-only' END
                + N' access to our company for ' + CAST(@Hours AS NVARCHAR(3)) + CASE WHEN @Hours = 1 THEN N' hour.' ELSE N' hours.' END);
        UPDATE dbo.SupportTickets SET PlatformUnread = 1, UpdatedAt = @Now,
               Status = CASE WHEN Status = N'WaitingOnCustomer' THEN N'Open' ELSE Status END
        WHERE TicketId = @TicketId;
    END
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Encryptz support can open your company until '
           + FORMAT(DATEADD(HOUR, @Hours, @Now), 'd MMM, h:mm tt') + N'.' AS Message, @GrantId AS GrantId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SupportAccess_End
    @CompanyId INT,
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    UPDATE dbo.SupportAccessGrants SET EndedAt = @Now, EndedBy = @UserId, EndReason = N'Ended'
    WHERE CompanyId = @CompanyId AND EndedAt IS NULL AND EndsAt > @Now;
    IF @@ROWCOUNT = 0
        SELECT CAST(0 AS INT) AS Success, N'Encryptz support has no access now.' AS Message;
    ELSE
        SELECT CAST(1 AS INT) AS Success, N'Access ended. An open support session stops at its next step.' AS Message;
END
GO

/* The access of a company: the current one, the last 20 and the requests of the last 30 days (up to 200). */
CREATE OR ALTER PROCEDURE dbo.sp_SupportAccess_ForCompany
    @CompanyId INT,
    @WithLog   BIT = 1
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());

    SELECT TOP (20) g.GrantId, g.Mode, g.Hours, g.TicketId, t.TicketNo, g.Note, g.CreatedAt, g.EndsAt, g.EndedAt, g.EndReason,
           u.FullName AS GrantedByName, eu.FullName AS EndedByName, g.OpenCount, g.LastOpenedAt,
           pu.FullName AS LastOpenedByName,
           CAST(CASE WHEN g.EndedAt IS NULL AND g.EndsAt > @Now THEN 1 ELSE 0 END AS BIT) AS IsActive
    FROM dbo.SupportAccessGrants g
    LEFT JOIN dbo.Users u ON u.UserId = g.GrantedBy
    LEFT JOIN dbo.Users eu ON eu.UserId = g.EndedBy
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = g.LastOpenedBy
    LEFT JOIN dbo.SupportTickets t ON t.TicketId = g.TicketId
    WHERE g.CompanyId = @CompanyId
    ORDER BY g.GrantId DESC;

    IF @WithLog = 1
        SELECT TOP (200) l.LogId, l.GrantId, l.At, l.Method, l.Path, l.StatusCode, pu.FullName AS PlatformUserName
        FROM dbo.SupportAccessLog l
        LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = l.PlatformUserId
        WHERE l.CompanyId = @CompanyId AND l.At > DATEADD(DAY, -30, @Now)
        ORDER BY l.LogId DESC;
END
GO

/* -----------------------------------------------------------------------------
   3. Platform side (tenants.support)
   ----------------------------------------------------------------------------- */

/* Opens the company's current access: a one-time code for one tab (2 minutes), audited, the
   administrator who gave the access is told in the bell. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportAccess_Open
    @CompanyId      INT,
    @PlatformUserId INT,
    @CodeHash       BINARY(32),
    @Ip             NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @GrantId INT, @GrantedBy INT, @Mode NVARCHAR(10), @EndsAt DATETIME2(0);
    SELECT TOP (1) @GrantId = GrantId, @GrantedBy = GrantedBy, @Mode = Mode, @EndsAt = EndsAt
    FROM dbo.SupportAccessGrants
    WHERE CompanyId = @CompanyId AND EndedAt IS NULL AND EndsAt > @Now
    ORDER BY GrantId DESC;
    IF @GrantId IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'The company has not given support access, or it has ended.' AS Message, CAST(0 AS INT) AS GrantId; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND ISNULL(IsActive, 0) = 0)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'The company is not active.' AS Message, CAST(0 AS INT) AS GrantId; RETURN; END

    DECLARE @Name NVARCHAR(200) = (SELECT FullName FROM dbo.PlatformUsers WHERE PlatformUserId = @PlatformUserId);
    BEGIN TRANSACTION;
    DELETE FROM dbo.SupportAccessCodes WHERE ExpiresAt < DATEADD(DAY, -1, @Now);
    INSERT INTO dbo.SupportAccessCodes (CodeHash, GrantId, PlatformUserId, ExpiresAt)
    VALUES (@CodeHash, @GrantId, @PlatformUserId, DATEADD(MINUTE, 2, @Now));
    UPDATE dbo.SupportAccessGrants SET OpenCount = OpenCount + 1, LastOpenedAt = @Now, LastOpenedBy = @PlatformUserId
    WHERE GrantId = @GrantId;

    INSERT INTO dbo.Notifications (UserId, App, Kind, Title, Body, Link, CompanyId)
    VALUES (@GrantedBy, N'PLATFORM', N'SupportAccess',
            LEFT(N'Encryptz support opened your company', 300),
            LEFT(N'Encryptz support (' + LEFT(ISNULL(@Name, N''), CHARINDEX(N' ', ISNULL(@Name, N'') + N' ') - 1) + N') opened your company with '
                 + CASE WHEN @Mode = N'Full' THEN N'full' ELSE N'read-only' END + N' access. You can end the access at any time.', 500),
            N'/company/support', @CompanyId);

    DECLARE @EntityId NVARCHAR(60) = CAST(@GrantId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @Mode AS Mode, @EndsAt AS EndsAt, @GrantedBy AS GrantedBy FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @PlatformUserId, @Action = N'tenant.support.open', @EntityType = N'SupportAccess',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Opening the company in a new tab.' AS Message, @GrantId AS GrantId;
END
GO

/* The one-time code of a support tab: used once, within 2 minutes, while the access is on. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportAccess_Redeem
    @CodeHash BINARY(32)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Used TABLE (GrantId INT, PlatformUserId INT);
    UPDATE dbo.SupportAccessCodes SET UsedAt = @Now
    OUTPUT inserted.GrantId, inserted.PlatformUserId INTO @Used
    WHERE CodeHash = @CodeHash AND UsedAt IS NULL AND ExpiresAt > @Now;

    SELECT g.GrantId, g.CompanyId, g.GrantedBy, g.Mode, g.EndsAt, x.PlatformUserId, pu.FullName AS PlatformUserName
    FROM @Used x
    JOIN dbo.SupportAccessGrants g ON g.GrantId = x.GrantId AND g.EndedAt IS NULL AND g.EndsAt > @Now
    JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = x.PlatformUserId AND pu.IsActive = 1;
END
GO

/* Whether a support session may go on (read by the API, kept a few seconds). */
CREATE OR ALTER PROCEDURE dbo.sp_SupportAccess_Check
    @GrantId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT g.GrantId, g.CompanyId, g.Mode, g.EndsAt,
           CAST(CASE WHEN g.EndedAt IS NULL AND g.EndsAt > DATEADD(MINUTE, 330, GETUTCDATE()) THEN 1 ELSE 0 END AS BIT) AS IsActive
    FROM dbo.SupportAccessGrants g
    WHERE g.GrantId = @GrantId;
END
GO

/* One request of a support session (path without its query). */
CREATE OR ALTER PROCEDURE dbo.sp_SupportAccess_LogRequest
    @GrantId        INT,
    @CompanyId      INT,
    @PlatformUserId INT,
    @Method         NVARCHAR(10),
    @Path           NVARCHAR(300),
    @StatusCode     INT
AS
BEGIN
    SET NOCOUNT ON;
    INSERT INTO dbo.SupportAccessLog (GrantId, CompanyId, PlatformUserId, Method, Path, StatusCode)
    VALUES (@GrantId, @CompanyId, @PlatformUserId, LEFT(@Method, 10), LEFT(@Path, 300), @StatusCode);
END
GO

PRINT 'MainDB 55: support access ready.';
GO
