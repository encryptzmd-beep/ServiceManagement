/* =============================================================================
   MainDB · 76 · Support ticket history and hand-over
   -----------------------------------------------------------------------------
   The platform console's ticket page shows a history timeline of each ticket and lets the
   team hand a ticket to another person with a note.

   ADDS
     SupportTicketEvents             what happened to a ticket besides its messages: status,
                                     priority and assignment changes, re-opened by the
                                     customer's reply, closed by the customer, closed after 7
                                     days resolved. The messages and the raising of the ticket
                                     are read from their own tables.
     sp_SupportTicket_History        the timeline of a ticket, newest first: raised, messages,
                                     events, with who did it
     sp_SupportTicket_Assign         hand the ticket to a person (or Nobody), with an optional
                                     note kept as an internal note
   CHANGES (same results, plus the events)
     sp_SupportTicket_Update, sp_SupportTicket_PlatformReply, sp_SupportTicket_CustomerReply,
     sp_SupportTicket_CustomerClose, sp_SupportTickets_AutoClose write the events;
     sp_SupportTicket_Assignees also returns the role and the open tickets of each person.
   BACKFILL
     The status, priority and assignment changes already in the audit log (support.update)
     become events once (AuditId keeps them from being copied twice).

   LIVE CLIENTS: nothing changes for the companies; the customer's pages and bell are the same.

   Run in the SaaS main database AFTER 75_Branch_Subscriptions.sql. SAFE TO RE-RUN.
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
   1. Table
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.SupportTicketEvents') IS NULL
CREATE TABLE dbo.SupportTicketEvents
(
    EventId         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SupportTicketEvents PRIMARY KEY,
    TicketId        INT            NOT NULL CONSTRAINT FK_SupportTicketEvents_Ticket REFERENCES dbo.SupportTickets(TicketId),
    At              DATETIME2(0)   NOT NULL CONSTRAINT DF_SupportTicketEvents_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    Kind            NVARCHAR(20)   NOT NULL,          -- Status, Priority, Assigned, Reopened, CustomerClosed, AutoClosed
    PlatformUserId  INT            NULL CONSTRAINT FK_SupportTicketEvents_PUser REFERENCES dbo.PlatformUsers(PlatformUserId),
    UserId          INT            NULL CONSTRAINT FK_SupportTicketEvents_User REFERENCES dbo.Users(UserId),
    FromValue       NVARCHAR(60)   NULL,              -- status / priority, or the PlatformUserId it had
    ToValue         NVARCHAR(60)   NULL,
    Note            NVARCHAR(500)  NULL,
    AuditId         BIGINT         NULL,              -- the audit row it was copied from (backfill)
    CONSTRAINT CK_SupportTicketEvents_Kind CHECK (Kind IN (N'Status', N'Priority', N'Assigned', N'Reopened', N'CustomerClosed', N'AutoClosed'))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SupportTicketEvents_Ticket' AND object_id = OBJECT_ID('dbo.SupportTicketEvents'))
    CREATE INDEX IX_SupportTicketEvents_Ticket ON dbo.SupportTicketEvents (TicketId, At);
GO

/* -----------------------------------------------------------------------------
   2. Backfill from the audit log (once per audit row)
   ----------------------------------------------------------------------------- */
;WITH a AS (
    SELECT l.AuditId, TRY_CAST(l.EntityId AS INT) AS TicketId, l.At, l.PlatformUserId,
           JSON_VALUE(l.BeforeJson, '$.Status') AS S0, JSON_VALUE(l.AfterJson, '$.Status') AS S1,
           JSON_VALUE(l.BeforeJson, '$.Priority') AS P0, JSON_VALUE(l.AfterJson, '$.Priority') AS P1,
           JSON_VALUE(l.BeforeJson, '$.AssignedTo') AS A0, JSON_VALUE(l.AfterJson, '$.AssignedTo') AS A1
    FROM dbo.PlatformAuditLog l
    WHERE l.Action = N'support.update' AND l.EntityType = N'SupportTicket' AND ISJSON(l.BeforeJson) = 1 AND ISJSON(l.AfterJson) = 1
      AND NOT EXISTS (SELECT 1 FROM dbo.SupportTicketEvents e WHERE e.AuditId = l.AuditId)
)
INSERT INTO dbo.SupportTicketEvents (TicketId, At, Kind, PlatformUserId, FromValue, ToValue, AuditId)
SELECT a.TicketId, a.At, v.Kind, pu.PlatformUserId, v.F, v.T, a.AuditId
FROM a
JOIN dbo.SupportTickets t ON t.TicketId = a.TicketId
LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = a.PlatformUserId
CROSS APPLY (VALUES (N'Status', a.S0, a.S1), (N'Priority', a.P0, a.P1), (N'Assigned', a.A0, a.A1)) v(Kind, F, T)
WHERE ISNULL(v.F, N'') <> ISNULL(v.T, N'');
GO

/* -----------------------------------------------------------------------------
   3. Writers
   ----------------------------------------------------------------------------- */
/* Resolved for 7 days becomes Closed (called by the lists). */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTickets_AutoClose
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Closed TABLE (TicketId INT NOT NULL);   -- OUTPUT INTO cannot target a table with foreign keys
    UPDATE dbo.SupportTickets
    SET Status = N'Closed', ClosedAt = DATEADD(MINUTE, 330, GETUTCDATE()), PlatformUnread = 0
    OUTPUT inserted.TicketId INTO @Closed (TicketId)
    WHERE Status = N'Resolved' AND ResolvedAt < DATEADD(DAY, -7, DATEADD(MINUTE, 330, GETUTCDATE()));
    INSERT INTO dbo.SupportTicketEvents (TicketId, Kind, FromValue, ToValue)
    SELECT TicketId, N'AutoClosed', N'Resolved', N'Closed' FROM @Closed;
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
    DECLARE @Old NVARCHAR(20) = (SELECT Status FROM dbo.SupportTickets WHERE TicketId = @TicketId);

    BEGIN TRANSACTION;
    INSERT INTO dbo.SupportTicketMessages (TicketId, AuthorKind, UserId, Body) VALUES (@TicketId, N'Customer', @UserId, @Body);
    DECLARE @MessageId INT = CAST(SCOPE_IDENTITY() AS INT);
    UPDATE dbo.SupportTickets
    SET Status = N'Open', ResolvedAt = NULL, PlatformUnread = 1, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE TicketId = @TicketId;
    IF @Old <> N'Open'
        INSERT INTO dbo.SupportTicketEvents (TicketId, Kind, UserId, FromValue, ToValue) VALUES (@TicketId, N'Reopened', @UserId, @Old, N'Open');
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
    DECLARE @Was NVARCHAR(20) = (SELECT Status FROM dbo.SupportTickets WHERE TicketId = @TicketId);
    UPDATE dbo.SupportTickets
    SET Status = N'Closed', ClosedAt = DATEADD(MINUTE, 330, GETUTCDATE()), UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE()), PlatformUnread = 0
    WHERE TicketId = @TicketId AND Status <> N'Closed';
    IF @@ROWCOUNT = 1
        INSERT INTO dbo.SupportTicketEvents (TicketId, Kind, UserId, FromValue, ToValue) VALUES (@TicketId, N'CustomerClosed', @UserId, @Was, N'Closed');
    SELECT CAST(1 AS INT) AS Success, N'Closed. Thank you.' AS Message;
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
    DECLARE @Current NVARCHAR(20), @RaisedBy INT, @CompanyId INT, @Subject NVARCHAR(200), @No NVARCHAR(20), @Assigned INT;
    SELECT @Current = Status, @RaisedBy = RaisedBy, @CompanyId = CompanyId, @Subject = Subject, @No = TicketNo, @Assigned = AssignedTo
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

        IF @Current <> @Status
            INSERT INTO dbo.SupportTicketEvents (TicketId, Kind, PlatformUserId, FromValue, ToValue, Note)
            VALUES (@TicketId, N'Status', @PlatformUserId, @Current, @Status, N'reply sent');
        IF @Assigned IS NULL
            INSERT INTO dbo.SupportTicketEvents (TicketId, Kind, PlatformUserId, FromValue, ToValue, Note)
            VALUES (@TicketId, N'Assigned', @PlatformUserId, NULL, CAST(@PlatformUserId AS NVARCHAR(60)), N'took it by replying');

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
    DECLARE @Old NVARCHAR(20) = JSON_VALUE(@Before, '$.Status'), @RaisedBy INT, @CompanyId INT, @Subject NVARCHAR(200), @No NVARCHAR(20),
            @OldPriority NVARCHAR(10), @OldAssigned INT;
    SELECT @RaisedBy = RaisedBy, @CompanyId = CompanyId, @Subject = Subject, @No = TicketNo, @OldPriority = Priority, @OldAssigned = AssignedTo
    FROM dbo.SupportTickets WHERE TicketId = @TicketId;

    BEGIN TRANSACTION;
    UPDATE dbo.SupportTickets
    SET Status = @Status, Priority = @Priority, AssignedTo = @AssignedTo, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE()),
        ResolvedAt = CASE WHEN @Status = N'Resolved' THEN ISNULL(ResolvedAt, DATEADD(MINUTE, 330, GETUTCDATE())) WHEN @Status = N'Closed' THEN ResolvedAt END,
        ClosedAt = CASE WHEN @Status = N'Closed' THEN ISNULL(ClosedAt, DATEADD(MINUTE, 330, GETUTCDATE())) END,
        -- a ticket given to someone else is new to them
        PlatformUnread = CASE WHEN @AssignedTo IS NOT NULL AND @AssignedTo <> @PlatformUserId AND ISNULL(AssignedTo, 0) <> @AssignedTo
                              AND @Status IN (N'Open', N'WaitingOnCustomer') THEN 1 ELSE PlatformUnread END
    WHERE TicketId = @TicketId;

    IF @Old <> @Status
        INSERT INTO dbo.SupportTicketEvents (TicketId, Kind, PlatformUserId, FromValue, ToValue) VALUES (@TicketId, N'Status', @PlatformUserId, @Old, @Status);
    IF @OldPriority <> @Priority
        INSERT INTO dbo.SupportTicketEvents (TicketId, Kind, PlatformUserId, FromValue, ToValue) VALUES (@TicketId, N'Priority', @PlatformUserId, @OldPriority, @Priority);
    IF ISNULL(@OldAssigned, 0) <> ISNULL(@AssignedTo, 0)
        INSERT INTO dbo.SupportTicketEvents (TicketId, Kind, PlatformUserId, FromValue, ToValue)
        VALUES (@TicketId, N'Assigned', @PlatformUserId, CAST(@OldAssigned AS NVARCHAR(60)), CAST(@AssignedTo AS NVARCHAR(60)));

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

/* Hand the ticket to a person who answers tickets, or to Nobody (back to the queue). A note is
   kept as an internal note and in the history. The new person sees it as new (headset count). */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_Assign
    @TicketId       INT,
    @AssignedTo     INT = NULL,
    @Note           NVARCHAR(500) = NULL,
    @PlatformUserId INT,
    @Ip             NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Note = NULLIF(LTRIM(RTRIM(ISNULL(@Note, N''))), N'');
    IF @AssignedTo IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM dbo.PlatformUsers u WHERE u.PlatformUserId = @AssignedTo AND u.IsActive = 1
          AND (u.IsAdmin = 1 OR EXISTS (SELECT 1 FROM dbo.PlatformUserPermissions p WHERE p.PlatformUserId = u.PlatformUserId AND p.PermissionKey = N'support.tickets')))
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Assign it to a platform user who answers tickets.' AS Message; RETURN; END

    DECLARE @Old INT, @Status NVARCHAR(20), @CompanyId INT;
    SELECT @Old = AssignedTo, @Status = Status, @CompanyId = CompanyId FROM dbo.SupportTickets WHERE TicketId = @TicketId;
    IF @Status IS NULL BEGIN SELECT CAST(0 AS INT) AS Success, N'Ticket not found.' AS Message; RETURN; END
    IF ISNULL(@Old, 0) = ISNULL(@AssignedTo, 0)
    BEGIN SELECT CAST(0 AS INT) AS Success, CASE WHEN @AssignedTo IS NULL THEN N'Nobody has it already.' ELSE N'It is already assigned to them.' END AS Message; RETURN; END

    DECLARE @Before NVARCHAR(MAX) = (SELECT @Old AS AssignedTo FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @After NVARCHAR(MAX) = (SELECT @AssignedTo AS AssignedTo, @Note AS Note FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            @EntityId NVARCHAR(60) = CAST(@TicketId AS NVARCHAR(60));

    BEGIN TRANSACTION;
    UPDATE dbo.SupportTickets
    SET AssignedTo = @AssignedTo, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE()),
        PlatformUnread = CASE WHEN @AssignedTo IS NOT NULL AND @AssignedTo <> @PlatformUserId AND Status IN (N'Open', N'WaitingOnCustomer') THEN 1 ELSE PlatformUnread END
    WHERE TicketId = @TicketId;
    INSERT INTO dbo.SupportTicketEvents (TicketId, Kind, PlatformUserId, FromValue, ToValue, Note)
    VALUES (@TicketId, N'Assigned', @PlatformUserId, CAST(@Old AS NVARCHAR(60)), CAST(@AssignedTo AS NVARCHAR(60)), @Note);
    IF @Note IS NOT NULL
        INSERT INTO dbo.SupportTicketMessages (TicketId, AuthorKind, PlatformUserId, Body, IsInternal)
        VALUES (@TicketId, N'Platform', @PlatformUserId, @Note, 1);
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @PlatformUserId, @Action = N'support.assign', @EntityType = N'SupportTicket',
         @EntityId = @EntityId, @CompanyId = @CompanyId, @BeforeJson = @Before, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, CASE WHEN @AssignedTo IS NULL THEN N'Back in the queue.' ELSE N'Assigned.' END AS Message;
END
GO

/* -----------------------------------------------------------------------------
   4. Readers
   ----------------------------------------------------------------------------- */
/* The people a ticket can go to, with their e-mail (for the search), role and how many active tickets they have. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_Assignees
AS
BEGIN
    SET NOCOUNT ON;
    SELECT u.PlatformUserId, u.FullName, u.Email,
           CASE WHEN u.IsAdmin = 1 THEN N'Administrator' ELSE N'Support' END AS Role,
           (SELECT COUNT(*) FROM dbo.SupportTickets t WHERE t.AssignedTo = u.PlatformUserId AND t.Status IN (N'Open', N'WaitingOnCustomer')) AS OpenTickets
    FROM dbo.PlatformUsers u
    WHERE u.IsActive = 1
      AND (u.IsAdmin = 1 OR EXISTS (SELECT 1 FROM dbo.PlatformUserPermissions p WHERE p.PlatformUserId = u.PlatformUserId AND p.PermissionKey = N'support.tickets'))
    ORDER BY u.FullName;
END
GO

/* The timeline of a ticket, newest first. Kind: Raised, Reply, Note, CustomerReply, or an event
   kind. ActorName is who did it (empty for the automatic close); FromName / ToName are the
   people of an assignment; Files is the screenshots of a message. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_History
    @TicketId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT h.Kind, h.At, h.ActorName, h.FromValue, h.ToValue, h.FromName, h.ToName, h.Note, h.Files
    FROM (
        SELECT N'Raised' AS Kind, t.CreatedAt AS At, u.FullName AS ActorName, CAST(NULL AS NVARCHAR(60)) AS FromValue, m.ModuleName AS ToValue,
               CAST(NULL AS NVARCHAR(200)) AS FromName, CAST(NULL AS NVARCHAR(200)) AS ToName, CAST(NULL AS NVARCHAR(500)) AS Note,
               (SELECT COUNT(*) FROM dbo.SupportTicketFiles f
                 WHERE f.TicketId = t.TicketId AND f.MessageId = (SELECT MIN(x.MessageId) FROM dbo.SupportTicketMessages x WHERE x.TicketId = t.TicketId)) AS Files,
               0 AS Seq
        FROM dbo.SupportTickets t
        LEFT JOIN dbo.Users u ON u.UserId = t.RaisedBy
        LEFT JOIN dbo.Modules m ON m.ModuleId = t.ModuleId
        WHERE t.TicketId = @TicketId

        UNION ALL
        -- every message except the first one of the customer (that one is the raising)
        SELECT CASE WHEN x.AuthorKind = N'Customer' THEN N'CustomerReply' WHEN x.IsInternal = 1 THEN N'Note' ELSE N'Reply' END,
               x.CreatedAt, CASE WHEN x.AuthorKind = N'Customer' THEN cu.FullName ELSE pu.FullName END, NULL, NULL, NULL, NULL, NULL,
               (SELECT COUNT(*) FROM dbo.SupportTicketFiles f WHERE f.MessageId = x.MessageId), x.MessageId
        FROM dbo.SupportTicketMessages x
        LEFT JOIN dbo.Users cu ON cu.UserId = x.UserId
        LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = x.PlatformUserId
        WHERE x.TicketId = @TicketId
          AND x.MessageId <> ISNULL((SELECT MIN(y.MessageId) FROM dbo.SupportTicketMessages y WHERE y.TicketId = @TicketId AND y.AuthorKind = N'Customer'), 0)
          -- the note given with a hand-over is shown on the assignment line, not twice
          AND NOT (x.IsInternal = 1 AND EXISTS (SELECT 1 FROM dbo.SupportTicketEvents e
                   WHERE e.TicketId = x.TicketId AND e.Kind = N'Assigned' AND e.Note = x.Body AND e.At = x.CreatedAt AND e.PlatformUserId = x.PlatformUserId))

        UNION ALL
        SELECT e.Kind, e.At, COALESCE(pu.FullName, cu.FullName), e.FromValue, e.ToValue,
               CASE WHEN e.Kind = N'Assigned' THEN fp.FullName END, CASE WHEN e.Kind = N'Assigned' THEN tp.FullName END, e.Note, 0, 1000000000 + e.EventId
        FROM dbo.SupportTicketEvents e
        LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = e.PlatformUserId
        LEFT JOIN dbo.Users cu ON cu.UserId = e.UserId
        LEFT JOIN dbo.PlatformUsers fp ON e.Kind = N'Assigned' AND fp.PlatformUserId = TRY_CAST(e.FromValue AS INT)
        LEFT JOIN dbo.PlatformUsers tp ON e.Kind = N'Assigned' AND tp.PlatformUserId = TRY_CAST(e.ToValue AS INT)
        WHERE e.TicketId = @TicketId
    ) h
    ORDER BY h.At DESC, h.Seq DESC;
END
GO

PRINT N'76_Support_Ticket_History.sql applied.';
GO
