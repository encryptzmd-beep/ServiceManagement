/* =============================================================================
   MainDB · 54 · Support tickets
   -----------------------------------------------------------------------------
   SaaS plan, Phase 7 (docs/SaaS-Platform-Plan.md): support tickets.

   ADDS
     SupportTickets          a request of a company user to the platform team: number, subject,
                             product, status (Open, WaitingOnCustomer, Resolved, Closed),
                             priority, the platform user it is assigned to, and who has not read
                             the last message yet (the platform team or the customer)
     SupportTicketMessages   the conversation: the customer's messages, the team's replies and
                             the team's internal notes (never shown to the customer)
     SupportTicketFiles      screenshots of a message (PNG or JPEG, up to 2 MB, 3 per message)
     procedures              the company side (raise, list, open, reply, close, a file) and the
                             platform side (queue, open, reply or note, status / priority /
                             assignment, a file, the unread count, the people to assign)

   Statuses: a reply of the team sets Waiting on customer (or Resolved); a reply of the customer
   opens it again; Resolved for 7 days becomes Closed; a closed ticket takes no reply.

   LIVE CLIENTS: nothing changes until a user presses Help. A user sees the tickets they raised;
   the company's administrators see all of the company's.

   Run in the SaaS main database AFTER 53_Scheduled_Backups.sql. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.TenantRestores') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 53_Scheduled_Backups.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.SupportTickets') IS NULL
CREATE TABLE dbo.SupportTickets
(
    TicketId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SupportTickets PRIMARY KEY,
    TicketNo        AS (N'SUP-' + RIGHT(N'00000' + CAST(TicketId AS NVARCHAR(10)), 6)) PERSISTED,
    CompanyId       INT            NOT NULL CONSTRAINT FK_SupportTickets_Company REFERENCES dbo.Companies(CompanyId),
    RaisedBy        INT            NOT NULL CONSTRAINT FK_SupportTickets_User REFERENCES dbo.Users(UserId),
    ModuleId        INT            NULL CONSTRAINT FK_SupportTickets_Module REFERENCES dbo.Modules(ModuleId),
    Subject         NVARCHAR(200)  NOT NULL,
    Status          NVARCHAR(20)   NOT NULL CONSTRAINT DF_SupportTickets_Status DEFAULT (N'Open'),
    Priority        NVARCHAR(10)   NOT NULL CONSTRAINT DF_SupportTickets_Priority DEFAULT (N'Normal'),
    AssignedTo      INT            NULL CONSTRAINT FK_SupportTickets_Assigned REFERENCES dbo.PlatformUsers(PlatformUserId),
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_SupportTickets_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    UpdatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_SupportTickets_Upd DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ResolvedAt      DATETIME2(0)   NULL,
    ClosedAt        DATETIME2(0)   NULL,
    PlatformUnread  BIT            NOT NULL CONSTRAINT DF_SupportTickets_PU DEFAULT (1),
    CustomerUnread  BIT            NOT NULL CONSTRAINT DF_SupportTickets_CU DEFAULT (0),
    CONSTRAINT CK_SupportTickets_Status CHECK (Status IN (N'Open', N'WaitingOnCustomer', N'Resolved', N'Closed')),
    CONSTRAINT CK_SupportTickets_Priority CHECK (Priority IN (N'Normal', N'High', N'Urgent'))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SupportTickets_Company' AND object_id = OBJECT_ID('dbo.SupportTickets'))
    CREATE INDEX IX_SupportTickets_Company ON dbo.SupportTickets (CompanyId, TicketId DESC) INCLUDE (RaisedBy, Status);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SupportTickets_Queue' AND object_id = OBJECT_ID('dbo.SupportTickets'))
    CREATE INDEX IX_SupportTickets_Queue ON dbo.SupportTickets (Status, UpdatedAt DESC) INCLUDE (AssignedTo, PlatformUnread, CompanyId);
GO

IF OBJECT_ID('dbo.SupportTicketMessages') IS NULL
CREATE TABLE dbo.SupportTicketMessages
(
    MessageId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SupportTicketMessages PRIMARY KEY,
    TicketId        INT            NOT NULL CONSTRAINT FK_SupportTicketMessages_Ticket REFERENCES dbo.SupportTickets(TicketId),
    AuthorKind      NVARCHAR(10)   NOT NULL,          -- Customer, Platform
    UserId          INT            NULL CONSTRAINT FK_SupportTicketMessages_User REFERENCES dbo.Users(UserId),
    PlatformUserId  INT            NULL CONSTRAINT FK_SupportTicketMessages_PUser REFERENCES dbo.PlatformUsers(PlatformUserId),
    Body            NVARCHAR(4000) NOT NULL,
    IsInternal      BIT            NOT NULL CONSTRAINT DF_SupportTicketMessages_Internal DEFAULT (0),
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_SupportTicketMessages_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT CK_SupportTicketMessages_Kind CHECK (AuthorKind IN (N'Customer', N'Platform'))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SupportTicketMessages_Ticket' AND object_id = OBJECT_ID('dbo.SupportTicketMessages'))
    CREATE INDEX IX_SupportTicketMessages_Ticket ON dbo.SupportTicketMessages (TicketId, MessageId);
GO

IF OBJECT_ID('dbo.SupportTicketFiles') IS NULL
CREATE TABLE dbo.SupportTicketFiles
(
    FileId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SupportTicketFiles PRIMARY KEY,
    TicketId        INT            NOT NULL CONSTRAINT FK_SupportTicketFiles_Ticket REFERENCES dbo.SupportTickets(TicketId),
    MessageId       INT            NOT NULL CONSTRAINT FK_SupportTicketFiles_Message REFERENCES dbo.SupportTicketMessages(MessageId),
    FileName        NVARCHAR(200)  NOT NULL,
    ContentType     NVARCHAR(50)   NOT NULL,
    SizeBytes       INT            NOT NULL,
    Content         VARBINARY(MAX) NOT NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_SupportTicketFiles_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE()))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SupportTicketFiles_Message' AND object_id = OBJECT_ID('dbo.SupportTicketFiles'))
    CREATE INDEX IX_SupportTicketFiles_Message ON dbo.SupportTicketFiles (TicketId, MessageId);
GO

/* -----------------------------------------------------------------------------
   2. Shared
   ----------------------------------------------------------------------------- */
/* The ticket when the caller of the company may see it: the one who raised it, or an administrator. */
CREATE OR ALTER FUNCTION dbo.fn_SupportTicket_Visible(@TicketId INT, @CompanyId INT, @UserId INT, @IsAdmin BIT)
RETURNS TABLE
AS
RETURN
    SELECT t.TicketId
    FROM dbo.SupportTickets t
    WHERE t.TicketId = @TicketId AND t.CompanyId = @CompanyId AND (@IsAdmin = 1 OR t.RaisedBy = @UserId);
GO

/* Resolved for 7 days becomes Closed (called by the lists). */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTickets_AutoClose
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.SupportTickets
    SET Status = N'Closed', ClosedAt = DATEADD(MINUTE, 330, GETUTCDATE()), PlatformUnread = 0
    WHERE Status = N'Resolved' AND ResolvedAt < DATEADD(DAY, -7, DATEADD(MINUTE, 330, GETUTCDATE()));
END
GO

/* The products a ticket can be about: the released commercial applications. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_Options
AS
BEGIN
    SET NOCOUNT ON;
    SELECT m.ModuleId, m.ModuleKey, m.ModuleName
    FROM dbo.Modules m
    WHERE m.IsActive = 1 AND ISNULL(m.IsReleased, 0) = 1 AND m.AppType = N'Commercial'
    ORDER BY m.SortOrder, m.ModuleName;
END
GO

/* -----------------------------------------------------------------------------
   3. Company side
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_Create
    @CompanyId INT,
    @UserId    INT,
    @ModuleId  INT = NULL,
    @Subject   NVARCHAR(200),
    @Body      NVARCHAR(4000)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Subject = LTRIM(RTRIM(ISNULL(@Subject, N'')));
    SET @Body = LTRIM(RTRIM(ISNULL(@Body, N'')));
    IF LEN(@Subject) < 3 OR LEN(@Body) < 3
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Write a subject and what happened.' AS Message, CAST(0 AS INT) AS TicketId, CAST(0 AS INT) AS MessageId; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.CompanyUsers cu WHERE cu.CompanyId = @CompanyId AND cu.UserId = @UserId AND cu.IsActive = 1)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Only a member of the company can ask for help.' AS Message, CAST(0 AS INT) AS TicketId, CAST(0 AS INT) AS MessageId; RETURN; END
    IF (SELECT COUNT(*) FROM dbo.SupportTickets WHERE CompanyId = @CompanyId AND CreatedAt > DATEADD(DAY, -1, DATEADD(MINUTE, 330, GETUTCDATE()))) >= 20
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Your company raised 20 requests today. Add to an open one, or try again tomorrow.' AS Message, CAST(0 AS INT) AS TicketId, CAST(0 AS INT) AS MessageId; RETURN; END
    IF @ModuleId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.Modules WHERE ModuleId = @ModuleId) SET @ModuleId = NULL;

    BEGIN TRANSACTION;
    INSERT INTO dbo.SupportTickets (CompanyId, RaisedBy, ModuleId, Subject) VALUES (@CompanyId, @UserId, @ModuleId, LEFT(@Subject, 200));
    DECLARE @TicketId INT = CAST(SCOPE_IDENTITY() AS INT);
    INSERT INTO dbo.SupportTicketMessages (TicketId, AuthorKind, UserId, Body) VALUES (@TicketId, N'Customer', @UserId, @Body);
    DECLARE @MessageId INT = CAST(SCOPE_IDENTITY() AS INT);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Sent. Our team answers here and in your bell.' AS Message, @TicketId AS TicketId, @MessageId AS MessageId;
END
GO

/* A screenshot of a message of the caller's own ticket (checked by the API: type, size, count). */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_AddFile
    @TicketId    INT,
    @MessageId   INT,
    @FileName    NVARCHAR(200),
    @ContentType NVARCHAR(50),
    @Content     VARBINARY(MAX)
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.SupportTicketMessages WHERE MessageId = @MessageId AND TicketId = @TicketId)
       OR (SELECT COUNT(*) FROM dbo.SupportTicketFiles WHERE MessageId = @MessageId) >= 3
    BEGIN SELECT CAST(0 AS INT) AS FileId; RETURN; END
    INSERT INTO dbo.SupportTicketFiles (TicketId, MessageId, FileName, ContentType, SizeBytes, Content)
    VALUES (@TicketId, @MessageId, LEFT(@FileName, 200), @ContentType, DATALENGTH(@Content), @Content);
    SELECT CAST(SCOPE_IDENTITY() AS INT) AS FileId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SupportTickets_Mine
    @CompanyId INT,
    @UserId    INT,
    @IsAdmin   BIT
AS
BEGIN
    SET NOCOUNT ON;
    EXEC dbo.sp_SupportTickets_AutoClose;
    SELECT TOP (200) t.TicketId, t.TicketNo, t.Subject, t.Status, m.ModuleName, t.CreatedAt, t.UpdatedAt, t.CustomerUnread,
           u.FullName AS RaisedByName, CAST(CASE WHEN t.RaisedBy = @UserId THEN 1 ELSE 0 END AS BIT) AS IsMine
    FROM dbo.SupportTickets t
    LEFT JOIN dbo.Modules m ON m.ModuleId = t.ModuleId
    LEFT JOIN dbo.Users u ON u.UserId = t.RaisedBy
    WHERE t.CompanyId = @CompanyId AND (@IsAdmin = 1 OR t.RaisedBy = @UserId)
    ORDER BY CASE WHEN t.Status IN (N'Open', N'WaitingOnCustomer') THEN 0 ELSE 1 END, t.UpdatedAt DESC;
END
GO

/* One ticket for the company: the ticket, its messages without internal notes, their files. Opening it
   marks the team's last reply as read. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_GetForCompany
    @TicketId  INT,
    @CompanyId INT,
    @UserId    INT,
    @IsAdmin   BIT
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.fn_SupportTicket_Visible(@TicketId, @CompanyId, @UserId, @IsAdmin)) RETURN;
    UPDATE dbo.SupportTickets SET CustomerUnread = 0 WHERE TicketId = @TicketId AND CustomerUnread = 1;

    SELECT t.TicketId, t.TicketNo, t.Subject, t.Status, m.ModuleName, t.CreatedAt, t.UpdatedAt, t.ResolvedAt, t.ClosedAt,
           u.FullName AS RaisedByName
    FROM dbo.SupportTickets t
    LEFT JOIN dbo.Modules m ON m.ModuleId = t.ModuleId
    LEFT JOIN dbo.Users u ON u.UserId = t.RaisedBy
    WHERE t.TicketId = @TicketId;

    -- the team signs as "Encryptz support" with the first name of the person
    SELECT x.MessageId, x.AuthorKind, x.CreatedAt, x.Body,
           CASE WHEN x.AuthorKind = N'Customer' THEN cu.FullName
                ELSE N'Encryptz support' + ISNULL(N' (' + LEFT(pu.FullName, CHARINDEX(N' ', pu.FullName + N' ') - 1) + N')', N'') END AS AuthorName
    FROM dbo.SupportTicketMessages x
    LEFT JOIN dbo.Users cu ON cu.UserId = x.UserId
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = x.PlatformUserId
    WHERE x.TicketId = @TicketId AND x.IsInternal = 0
    ORDER BY x.MessageId;

    SELECT f.FileId, f.MessageId, f.FileName, f.ContentType, f.SizeBytes
    FROM dbo.SupportTicketFiles f
    JOIN dbo.SupportTicketMessages x ON x.MessageId = f.MessageId AND x.IsInternal = 0
    WHERE f.TicketId = @TicketId
    ORDER BY f.FileId;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_CustomerReply
    @TicketId  INT,
    @CompanyId INT,
    @UserId    INT,
    @IsAdmin   BIT,
    @Body      NVARCHAR(4000)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Body = LTRIM(RTRIM(ISNULL(@Body, N'')));
    IF LEN(@Body) < 1
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Write your message.' AS Message, CAST(0 AS INT) AS MessageId; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.fn_SupportTicket_Visible(@TicketId, @CompanyId, @UserId, @IsAdmin))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Request not found.' AS Message, CAST(0 AS INT) AS MessageId; RETURN; END
    IF EXISTS (SELECT 1 FROM dbo.SupportTickets WHERE TicketId = @TicketId AND Status = N'Closed')
    BEGIN SELECT CAST(0 AS INT) AS Success, N'This request is closed. Raise a new one.' AS Message, CAST(0 AS INT) AS MessageId; RETURN; END

    BEGIN TRANSACTION;
    INSERT INTO dbo.SupportTicketMessages (TicketId, AuthorKind, UserId, Body) VALUES (@TicketId, N'Customer', @UserId, @Body);
    DECLARE @MessageId INT = CAST(SCOPE_IDENTITY() AS INT);
    UPDATE dbo.SupportTickets
    SET Status = N'Open', ResolvedAt = NULL, PlatformUnread = 1, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE TicketId = @TicketId;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Sent.' AS Message, @MessageId AS MessageId;
END
GO

/* The customer says it is solved: Closed. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_CustomerClose
    @TicketId  INT,
    @CompanyId INT,
    @UserId    INT,
    @IsAdmin   BIT
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.fn_SupportTicket_Visible(@TicketId, @CompanyId, @UserId, @IsAdmin))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Request not found.' AS Message; RETURN; END
    UPDATE dbo.SupportTickets
    SET Status = N'Closed', ClosedAt = DATEADD(MINUTE, 330, GETUTCDATE()), UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE()), PlatformUnread = 0
    WHERE TicketId = @TicketId AND Status <> N'Closed';
    SELECT CAST(1 AS INT) AS Success, N'Closed. Thank you.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SupportFile_GetForCompany
    @FileId    INT,
    @CompanyId INT,
    @UserId    INT,
    @IsAdmin   BIT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT f.FileName, f.ContentType, f.Content
    FROM dbo.SupportTicketFiles f
    JOIN dbo.SupportTicketMessages x ON x.MessageId = f.MessageId AND x.IsInternal = 0
    JOIN dbo.fn_SupportTicket_Visible((SELECT TicketId FROM dbo.SupportTicketFiles WHERE FileId = @FileId), @CompanyId, @UserId, @IsAdmin) v
         ON v.TicketId = f.TicketId
    WHERE f.FileId = @FileId;
END
GO

/* -----------------------------------------------------------------------------
   4. Platform side (support.tickets)
   ----------------------------------------------------------------------------- */
/* The queue: @Status Active (Open and Waiting), Open, WaitingOnCustomer, Resolved, Closed or All;
   @Assigned All, Me or None; the counts of each status on the second result. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTickets_Queue
    @PlatformUserId INT,
    @Status         NVARCHAR(20) = N'Active',
    @Assigned       NVARCHAR(10) = N'All',
    @Search         NVARCHAR(100) = NULL,
    @CompanyId      INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    EXEC dbo.sp_SupportTickets_AutoClose;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');

    SELECT TOP (300) t.TicketId, t.TicketNo, t.Subject, t.Status, t.Priority, m.ModuleName, t.CompanyId, c.CompanyName, c.CompanyCode,
           u.FullName AS RaisedByName, t.AssignedTo, pu.FullName AS AssignedToName, t.CreatedAt, t.UpdatedAt, t.PlatformUnread,
           (SELECT MAX(x.CreatedAt) FROM dbo.SupportTicketMessages x WHERE x.TicketId = t.TicketId AND x.AuthorKind = N'Customer') AS LastCustomerAt
    FROM dbo.SupportTickets t
    JOIN dbo.Companies c ON c.CompanyId = t.CompanyId
    LEFT JOIN dbo.Modules m ON m.ModuleId = t.ModuleId
    LEFT JOIN dbo.Users u ON u.UserId = t.RaisedBy
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = t.AssignedTo
    WHERE (@Status = N'All' OR (@Status = N'Active' AND t.Status IN (N'Open', N'WaitingOnCustomer')) OR t.Status = @Status)
      AND (@Assigned = N'All' OR (@Assigned = N'Me' AND t.AssignedTo = @PlatformUserId) OR (@Assigned = N'None' AND t.AssignedTo IS NULL))
      AND (@CompanyId IS NULL OR t.CompanyId = @CompanyId)
      AND (@Search IS NULL OR t.Subject LIKE N'%' + @Search + N'%' OR c.CompanyName LIKE N'%' + @Search + N'%'
           OR c.CompanyCode LIKE N'%' + @Search + N'%' OR t.TicketNo = @Search)
    ORDER BY CASE t.Priority WHEN N'Urgent' THEN 0 WHEN N'High' THEN 1 ELSE 2 END,
             CASE WHEN t.Status = N'Open' THEN 0 ELSE 1 END, t.UpdatedAt DESC;

    SELECT SUM(CASE WHEN Status = N'Open' THEN 1 ELSE 0 END) AS [Open],
           SUM(CASE WHEN Status = N'WaitingOnCustomer' THEN 1 ELSE 0 END) AS WaitingOnCustomer,
           SUM(CASE WHEN Status = N'Resolved' THEN 1 ELSE 0 END) AS Resolved,
           SUM(CASE WHEN Status IN (N'Open', N'WaitingOnCustomer') AND AssignedTo IS NULL THEN 1 ELSE 0 END) AS Unassigned,
           SUM(CASE WHEN Status IN (N'Open', N'WaitingOnCustomer') AND AssignedTo = @PlatformUserId THEN 1 ELSE 0 END) AS Mine
    FROM dbo.SupportTickets;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_GetForPlatform
    @TicketId       INT,
    @PlatformUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.SupportTickets WHERE TicketId = @TicketId) RETURN;
    -- the one it is assigned to (or anyone while nobody has it) has read it
    UPDATE dbo.SupportTickets SET PlatformUnread = 0
    WHERE TicketId = @TicketId AND PlatformUnread = 1 AND (AssignedTo IS NULL OR AssignedTo = @PlatformUserId);

    SELECT t.TicketId, t.TicketNo, t.Subject, t.Status, t.Priority, t.ModuleId, m.ModuleName, t.CompanyId, c.CompanyName, c.CompanyCode,
           t.RaisedBy, u.FullName AS RaisedByName, u.Email AS RaisedByEmail, t.AssignedTo, pu.FullName AS AssignedToName,
           t.CreatedAt, t.UpdatedAt, t.ResolvedAt, t.ClosedAt
    FROM dbo.SupportTickets t
    JOIN dbo.Companies c ON c.CompanyId = t.CompanyId
    LEFT JOIN dbo.Modules m ON m.ModuleId = t.ModuleId
    LEFT JOIN dbo.Users u ON u.UserId = t.RaisedBy
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = t.AssignedTo
    WHERE t.TicketId = @TicketId;

    SELECT x.MessageId, x.AuthorKind, x.IsInternal, x.CreatedAt, x.Body,
           CASE WHEN x.AuthorKind = N'Customer' THEN cu.FullName ELSE pu.FullName END AS AuthorName
    FROM dbo.SupportTicketMessages x
    LEFT JOIN dbo.Users cu ON cu.UserId = x.UserId
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = x.PlatformUserId
    WHERE x.TicketId = @TicketId
    ORDER BY x.MessageId;

    SELECT f.FileId, f.MessageId, f.FileName, f.ContentType, f.SizeBytes
    FROM dbo.SupportTicketFiles f WHERE f.TicketId = @TicketId ORDER BY f.FileId;
END
GO

/* A reply to the customer (sets the status: WaitingOnCustomer or Resolved, and tells the one who
   raised it in their bell) or an internal note (changes nothing for the customer). */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_PlatformReply
    @TicketId       INT,
    @PlatformUserId INT,
    @Body           NVARCHAR(4000),
    @IsInternal     BIT,
    @Status         NVARCHAR(20) = N'WaitingOnCustomer',
    @Ip             NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Body = LTRIM(RTRIM(ISNULL(@Body, N'')));
    IF LEN(@Body) < 1
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Write the reply.' AS Message, CAST(0 AS INT) AS MessageId; RETURN; END
    DECLARE @Current NVARCHAR(20), @RaisedBy INT, @CompanyId INT, @Subject NVARCHAR(200), @No NVARCHAR(20);
    SELECT @Current = Status, @RaisedBy = RaisedBy, @CompanyId = CompanyId, @Subject = Subject, @No = TicketNo
    FROM dbo.SupportTickets WHERE TicketId = @TicketId;
    IF @Current IS NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Ticket not found.' AS Message, CAST(0 AS INT) AS MessageId; RETURN; END
    IF @Current = N'Closed' AND @IsInternal = 0
    BEGIN SELECT CAST(0 AS INT) AS Success, N'The ticket is closed: the customer raises a new one. A note can still be added.' AS Message, CAST(0 AS INT) AS MessageId; RETURN; END
    IF @Status NOT IN (N'WaitingOnCustomer', N'Resolved', N'Open') SET @Status = N'WaitingOnCustomer';

    BEGIN TRANSACTION;
    INSERT INTO dbo.SupportTicketMessages (TicketId, AuthorKind, PlatformUserId, Body, IsInternal)
    VALUES (@TicketId, N'Platform', @PlatformUserId, @Body, @IsInternal);
    DECLARE @MessageId INT = CAST(SCOPE_IDENTITY() AS INT);

    IF @IsInternal = 0
    BEGIN
        UPDATE dbo.SupportTickets
        SET Status = @Status, CustomerUnread = 1, PlatformUnread = 0, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE()),
            ResolvedAt = CASE WHEN @Status = N'Resolved' THEN DATEADD(MINUTE, 330, GETUTCDATE()) ELSE NULL END,
            AssignedTo = ISNULL(AssignedTo, @PlatformUserId)
        WHERE TicketId = @TicketId;

        INSERT INTO dbo.Notifications (UserId, App, Kind, Title, Body, Link, CompanyId)
        VALUES (@RaisedBy, N'PLATFORM', N'SupportReply',
                LEFT(CASE WHEN @Status = N'Resolved' THEN N'Your request is resolved: ' ELSE N'Support replied: ' END + @Subject, 300),
                LEFT(@No + N'. ' + @Body, 500), N'/company/support?ticket=' + CAST(@TicketId AS NVARCHAR(10)), @CompanyId);
    END
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, CASE WHEN @IsInternal = 1 THEN N'Note added.' ELSE N'Reply sent.' END AS Message, @MessageId AS MessageId;
END
GO

/* Status, priority and the platform user it is assigned to (a user with support.tickets). */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_Update
    @TicketId       INT,
    @Status         NVARCHAR(20),
    @Priority       NVARCHAR(10),
    @AssignedTo     INT = NULL,
    @PlatformUserId INT,
    @Ip             NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF @Status NOT IN (N'Open', N'WaitingOnCustomer', N'Resolved', N'Closed') OR @Priority NOT IN (N'Normal', N'High', N'Urgent')
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Choose a status and a priority.' AS Message; RETURN; END
    IF @AssignedTo IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM dbo.PlatformUsers u WHERE u.PlatformUserId = @AssignedTo AND u.IsActive = 1
          AND (u.IsAdmin = 1 OR EXISTS (SELECT 1 FROM dbo.PlatformUserPermissions p WHERE p.PlatformUserId = u.PlatformUserId AND p.PermissionKey = N'support.tickets')))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Assign it to a platform user who answers tickets.' AS Message; RETURN; END

    DECLARE @Before NVARCHAR(MAX) = (SELECT Status, Priority, AssignedTo FROM dbo.SupportTickets WHERE TicketId = @TicketId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    IF @Before IS NULL BEGIN SELECT CAST(0 AS INT) AS Success, N'Ticket not found.' AS Message; RETURN; END
    DECLARE @Old NVARCHAR(20) = JSON_VALUE(@Before, '$.Status'), @RaisedBy INT, @CompanyId INT, @Subject NVARCHAR(200), @No NVARCHAR(20);
    SELECT @RaisedBy = RaisedBy, @CompanyId = CompanyId, @Subject = Subject, @No = TicketNo FROM dbo.SupportTickets WHERE TicketId = @TicketId;

    BEGIN TRANSACTION;
    UPDATE dbo.SupportTickets
    SET Status = @Status, Priority = @Priority, AssignedTo = @AssignedTo, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE()),
        ResolvedAt = CASE WHEN @Status = N'Resolved' THEN ISNULL(ResolvedAt, DATEADD(MINUTE, 330, GETUTCDATE())) WHEN @Status = N'Closed' THEN ResolvedAt END,
        ClosedAt = CASE WHEN @Status = N'Closed' THEN ISNULL(ClosedAt, DATEADD(MINUTE, 330, GETUTCDATE())) END,
        -- a ticket given to someone else is new to them
        PlatformUnread = CASE WHEN @AssignedTo IS NOT NULL AND @AssignedTo <> @PlatformUserId AND ISNULL(AssignedTo, 0) <> @AssignedTo
                              AND @Status IN (N'Open', N'WaitingOnCustomer') THEN 1 ELSE PlatformUnread END
    WHERE TicketId = @TicketId;

    IF @Status IN (N'Resolved', N'Closed') AND @Old <> @Status
        INSERT INTO dbo.Notifications (UserId, App, Kind, Title, Body, Link, CompanyId)
        VALUES (@RaisedBy, N'PLATFORM', N'SupportStatus',
                LEFT(CASE WHEN @Status = N'Resolved' THEN N'Your request is resolved: ' ELSE N'Your request is closed: ' END + @Subject, 300),
                @No + CASE WHEN @Status = N'Resolved' THEN N'. Reply within 7 days if it is not solved.' ELSE N'.' END,
                N'/company/support?ticket=' + CAST(@TicketId AS NVARCHAR(10)), @CompanyId);

    DECLARE @EntityId NVARCHAR(60) = CAST(@TicketId AS NVARCHAR(60)),
            @After NVARCHAR(MAX) = (SELECT @Status AS Status, @Priority AS Priority, @AssignedTo AS AssignedTo FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @PlatformUserId, @Action = N'support.update', @EntityType = N'SupportTicket',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Saved.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SupportFile_GetForPlatform
    @FileId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT f.FileName, f.ContentType, f.Content FROM dbo.SupportTicketFiles f WHERE f.FileId = @FileId;
END
GO

/* The console badge: new customer messages on tickets that are the caller's or nobody's. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTickets_Unread
    @PlatformUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT COUNT(*) AS Unread
    FROM dbo.SupportTickets
    WHERE PlatformUnread = 1 AND Status <> N'Closed' AND (AssignedTo IS NULL OR AssignedTo = @PlatformUserId);
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_Assignees
AS
BEGIN
    SET NOCOUNT ON;
    SELECT u.PlatformUserId, u.FullName
    FROM dbo.PlatformUsers u
    WHERE u.IsActive = 1
      AND (u.IsAdmin = 1 OR EXISTS (SELECT 1 FROM dbo.PlatformUserPermissions p WHERE p.PlatformUserId = u.PlatformUserId AND p.PermissionKey = N'support.tickets'))
    ORDER BY u.FullName;
END
GO
