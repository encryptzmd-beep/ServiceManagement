/* =============================================================================
   MainDB · 77 · Support ticket notifications and e-mails
   -----------------------------------------------------------------------------
   Platform users are told about support tickets in the console (the headset list), and the
   support mailbox and the client are e-mailed.

   ADDS
     PlatformUserNotifications       a message to one platform user: a new ticket, a client
                                     reply, a ticket handed to them, a ticket resolved; read
                                     or not
     PlatformSettings                SupportMailbox (encryptz.md@gmail.com) and SupportEmails
                                     (false): no e-mail is sent until SupportEmails is true
     sp_PlatformNotify_Support       writes the notifications of a ticket event:
                                       NewTicket      everyone who handles tickets
                                       CustomerReply  the one who has it, or everyone
                                       HandedOver     the one it was given to
                                       Resolved       the one who has it
                                     never to the platform user who did it
     sp_PlatformNotifications_List / _Unread / _MarkRead   the headset list and its count
     sp_SupportTicket_MailFacts      what the e-mails of a ticket event need

   LIVE CLIENTS: nothing changes for the companies until SupportEmails is switched on; then the
   person who raised a ticket is e-mailed when it is received, answered and resolved.

   Run in the SaaS main database AFTER 76_Support_Ticket_History.sql. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.SupportTicketEvents') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 76_Support_Ticket_History.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Table and settings
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.PlatformUserNotifications') IS NULL
CREATE TABLE dbo.PlatformUserNotifications
(
    NotificationId  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_PlatformUserNotifications PRIMARY KEY,
    PlatformUserId  INT            NOT NULL CONSTRAINT FK_PlatformUserNotifications_User REFERENCES dbo.PlatformUsers(PlatformUserId),
    Kind            NVARCHAR(20)   NOT NULL,          -- NewTicket, CustomerReply, HandedOver, Resolved
    TicketId        INT            NULL CONSTRAINT FK_PlatformUserNotifications_Ticket REFERENCES dbo.SupportTickets(TicketId),
    Title           NVARCHAR(200)  NOT NULL,
    Body            NVARCHAR(500)  NOT NULL CONSTRAINT DF_PlatformUserNotifications_Body DEFAULT (N''),
    Link            NVARCHAR(300)  NOT NULL CONSTRAINT DF_PlatformUserNotifications_Link DEFAULT (N''),
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_PlatformUserNotifications_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ReadAt          DATETIME2(0)   NULL,
    CONSTRAINT CK_PlatformUserNotifications_Kind CHECK (Kind IN (N'NewTicket', N'CustomerReply', N'HandedOver', N'Resolved'))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PlatformUserNotifications_User' AND object_id = OBJECT_ID('dbo.PlatformUserNotifications'))
    CREATE INDEX IX_PlatformUserNotifications_User ON dbo.PlatformUserNotifications (PlatformUserId, NotificationId DESC) INCLUDE (ReadAt);
GO

INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
SELECT v.SettingKey, v.SettingValue
FROM (VALUES (N'SupportMailbox', N'encryptz.md@gmail.com'), (N'SupportEmails', N'false')) v (SettingKey, SettingValue)
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = v.SettingKey);
GO

/* -----------------------------------------------------------------------------
   2. Writing
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformNotify_Support
    @TicketId            INT,
    @Kind                NVARCHAR(20),
    @ActorPlatformUserId INT = NULL,
    @Note                NVARCHAR(400) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF @Kind NOT IN (N'NewTicket', N'CustomerReply', N'HandedOver', N'Resolved') RETURN;
    DECLARE @No NVARCHAR(20), @Subject NVARCHAR(200), @Company NVARCHAR(300), @Assigned INT;
    SELECT @No = t.TicketNo, @Subject = t.Subject, @Company = c.CompanyName, @Assigned = t.AssignedTo
    FROM dbo.SupportTickets t JOIN dbo.Companies c ON c.CompanyId = t.CompanyId
    WHERE t.TicketId = @TicketId;
    IF @No IS NULL RETURN;
    DECLARE @Actor NVARCHAR(200) = (SELECT FullName FROM dbo.PlatformUsers WHERE PlatformUserId = @ActorPlatformUserId);
    SET @Note = NULLIF(LTRIM(RTRIM(ISNULL(@Note, N''))), N'');

    DECLARE @To TABLE (PlatformUserId INT PRIMARY KEY);
    -- the people who handle tickets
    DECLARE @Team TABLE (PlatformUserId INT PRIMARY KEY);
    INSERT INTO @Team (PlatformUserId)
    SELECT u.PlatformUserId FROM dbo.PlatformUsers u
    WHERE u.IsActive = 1
      AND (u.IsAdmin = 1 OR EXISTS (SELECT 1 FROM dbo.PlatformUserPermissions p WHERE p.PlatformUserId = u.PlatformUserId AND p.PermissionKey = N'support.tickets'));

    IF @Kind = N'NewTicket' OR (@Kind = N'CustomerReply' AND @Assigned IS NULL)
        INSERT INTO @To SELECT PlatformUserId FROM @Team;
    ELSE IF @Assigned IS NOT NULL AND EXISTS (SELECT 1 FROM @Team WHERE PlatformUserId = @Assigned)
        INSERT INTO @To VALUES (@Assigned);
    DELETE FROM @To WHERE PlatformUserId = ISNULL(@ActorPlatformUserId, 0);

    DECLARE @Dot NCHAR(3) = N' ' + NCHAR(183) + N' ';   -- a middle dot, written so the script stays ASCII
    DECLARE @Title NVARCHAR(200) = CASE @Kind
            WHEN N'NewTicket' THEN N'New ticket ' + @No
            WHEN N'CustomerReply' THEN N'Client replied on ' + @No
            WHEN N'HandedOver' THEN @No + N' was handed to you'
            ELSE @No + N' resolved' END,
        @Body NVARCHAR(500) = LEFT(CASE
            WHEN @Kind = N'HandedOver' THEN N'by ' + ISNULL(@Actor, N'someone') + ISNULL(N': "' + @Note + N'"', N'')
            WHEN @Kind = N'Resolved' AND @Actor IS NOT NULL THEN ISNULL(@Company, N'') + @Dot + N'by ' + @Actor
            ELSE ISNULL(@Company, N'') + @Dot + @Subject END, 500);

    INSERT INTO dbo.PlatformUserNotifications (PlatformUserId, Kind, TicketId, Title, Body, Link)
    SELECT PlatformUserId, @Kind, @TicketId, @Title, @Body, N'/platform/support/' + CAST(@TicketId AS NVARCHAR(10)) FROM @To;
    SELECT @@ROWCOUNT AS Notified;
END
GO

/* -----------------------------------------------------------------------------
   3. The headset list
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformNotifications_List
    @PlatformUserId INT,
    @Take           INT = 20
AS
BEGIN
    SET NOCOUNT ON;
    IF @Take NOT BETWEEN 1 AND 100 SET @Take = 20;
    SELECT TOP (@Take) n.NotificationId, n.Kind, n.TicketId, n.Title, n.Body, n.Link, n.CreatedAt,
           CAST(CASE WHEN n.ReadAt IS NULL THEN 0 ELSE 1 END AS BIT) AS IsRead
    FROM dbo.PlatformUserNotifications n
    WHERE n.PlatformUserId = @PlatformUserId
    ORDER BY n.NotificationId DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_PlatformNotifications_Unread
    @PlatformUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT COUNT(*) AS Unread FROM dbo.PlatformUserNotifications WHERE PlatformUserId = @PlatformUserId AND ReadAt IS NULL;
END
GO

/* One notification (or all of them with NULL) read by its own platform user. */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformNotifications_MarkRead
    @PlatformUserId INT,
    @NotificationId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.PlatformUserNotifications SET ReadAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE PlatformUserId = @PlatformUserId AND ReadAt IS NULL AND (@NotificationId IS NULL OR NotificationId = @NotificationId);
    EXEC dbo.sp_PlatformNotifications_Unread @PlatformUserId = @PlatformUserId;
END
GO

/* -----------------------------------------------------------------------------
   4. What the e-mails need
   ----------------------------------------------------------------------------- */
/* The ticket, the person who raised it, the message (the one given, else the customer's first), who did
   it, and the settings. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_MailFacts
    @TicketId            INT,
    @MessageId           INT = NULL,
    @ActorPlatformUserId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Msg INT = ISNULL(@MessageId, (SELECT MIN(MessageId) FROM dbo.SupportTicketMessages WHERE TicketId = @TicketId AND AuthorKind = N'Customer'));
    SELECT t.TicketId, t.TicketNo, t.Subject, t.Status, t.Priority, c.CompanyName, c.CompanyCode, m.ModuleName,
           u.FullName AS RaisedByName, u.Email AS RaisedByEmail, t.AssignedTo, pu.FullName AS AssignedToName,
           (SELECT FullName FROM dbo.PlatformUsers WHERE PlatformUserId = @ActorPlatformUserId) AS ActorName,
           x.Body AS MessageBody, x.IsInternal AS MessageInternal,
           CASE WHEN x.AuthorKind = N'Customer' THEN cu.FullName ELSE xp.FullName END AS MessageAuthor,
           (SELECT COUNT(*) FROM dbo.SupportTicketFiles f WHERE f.MessageId = x.MessageId) AS MessageFiles,
           (SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'SupportMailbox') AS SupportMailbox,
           (SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'SupportEmails') AS SupportEmails,
           (SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'PublicUrl') AS PublicUrl
    FROM dbo.SupportTickets t
    JOIN dbo.Companies c ON c.CompanyId = t.CompanyId
    LEFT JOIN dbo.Modules m ON m.ModuleId = t.ModuleId
    LEFT JOIN dbo.Users u ON u.UserId = t.RaisedBy
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = t.AssignedTo
    LEFT JOIN dbo.SupportTicketMessages x ON x.TicketId = t.TicketId AND x.MessageId = @Msg
    LEFT JOIN dbo.Users cu ON cu.UserId = x.UserId
    LEFT JOIN dbo.PlatformUsers xp ON xp.PlatformUserId = x.PlatformUserId
    WHERE t.TicketId = @TicketId;
END
GO

PRINT N'77_Support_Notifications.sql applied.';
GO
