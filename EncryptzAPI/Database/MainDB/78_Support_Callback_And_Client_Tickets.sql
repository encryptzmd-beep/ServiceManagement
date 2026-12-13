/* =============================================================================
   MainDB · 78 · Support: call back requests and tickets written down for a client
   -----------------------------------------------------------------------------
   A client asks Encryptz support to call them back (Help > Request a call back), and the
   platform team writes a ticket down for a client who phoned, e-mailed or messaged them
   (Support tickets > + New ticket). A product is required for both.

   ADDS (columns of SupportTickets; existing tickets stay Request, written by the client)
     Kind                     Request or Callback
     Channel                  how the client reached the team when the team wrote it down:
                              Phone, Email, WhatsApp, Other (empty = the client wrote it in Help)
     CreatedByPlatformUserId  the platform user who wrote it down
     CallbackPhone / CallbackWhen   the number to call and when (Asap, Morning, Afternoon, Evening)
     CalledAt / CalledBy      when and by whom the call was logged
   NEW PROCEDURES
     sp_SupportTicket_ProductsFor       the products (applications) of a company
     sp_SupportTicket_ClientSearch      active companies by name or code (console)
     sp_SupportTicket_ClientPeople      the active people of a company (console)
     sp_SupportTicket_CreateForClient   a ticket written down by the team for a client
     sp_SupportTicket_RequestCallback   a call back asked for by a client
     sp_SupportTicket_MarkCalled        the call is logged
     sp_SupportTicket_CallerPhone       the number a call back form starts with (the verified mobile)
   CHANGED PROCEDURES (same results plus the new columns)
     sp_SupportTickets_Mine (also the last message), sp_SupportTicket_GetForCompany, sp_SupportTickets_Queue,
     sp_SupportTicket_GetForPlatform, sp_SupportTicket_History, sp_SupportTicket_MailFacts,
     sp_PlatformNotify_Support ("Call back requested")

   LIVE CLIENTS: nothing is removed; existing tickets read as before. The Help page shows the new
   option once the new UI is deployed.

   Run in the SaaS main database AFTER 77_Support_Notifications.sql. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.PlatformUserNotifications') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 77_Support_Notifications.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Columns
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('dbo.SupportTickets', 'Kind') IS NULL
    ALTER TABLE dbo.SupportTickets ADD Kind NVARCHAR(10) NOT NULL CONSTRAINT DF_SupportTickets_Kind DEFAULT (N'Request');
IF COL_LENGTH('dbo.SupportTickets', 'Channel') IS NULL
    ALTER TABLE dbo.SupportTickets ADD Channel NVARCHAR(10) NULL;
IF COL_LENGTH('dbo.SupportTickets', 'CreatedByPlatformUserId') IS NULL
    ALTER TABLE dbo.SupportTickets ADD CreatedByPlatformUserId INT NULL
        CONSTRAINT FK_SupportTickets_CreatedBy REFERENCES dbo.PlatformUsers(PlatformUserId);
IF COL_LENGTH('dbo.SupportTickets', 'CallbackPhone') IS NULL
    ALTER TABLE dbo.SupportTickets ADD CallbackPhone NVARCHAR(20) NULL;
IF COL_LENGTH('dbo.SupportTickets', 'CallbackWhen') IS NULL
    ALTER TABLE dbo.SupportTickets ADD CallbackWhen NVARCHAR(10) NULL;
IF COL_LENGTH('dbo.SupportTickets', 'CalledAt') IS NULL
    ALTER TABLE dbo.SupportTickets ADD CalledAt DATETIME2(0) NULL;
IF COL_LENGTH('dbo.SupportTickets', 'CalledBy') IS NULL
    ALTER TABLE dbo.SupportTickets ADD CalledBy INT NULL
        CONSTRAINT FK_SupportTickets_CalledBy REFERENCES dbo.PlatformUsers(PlatformUserId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_SupportTickets_Kind')
    ALTER TABLE dbo.SupportTickets ADD CONSTRAINT CK_SupportTickets_Kind CHECK (Kind IN (N'Request', N'Callback'));
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_SupportTickets_Channel')
    ALTER TABLE dbo.SupportTickets ADD CONSTRAINT CK_SupportTickets_Channel CHECK (Channel IS NULL OR Channel IN (N'Phone', N'Email', N'WhatsApp', N'Other'));
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_SupportTickets_CallbackWhen')
    ALTER TABLE dbo.SupportTickets ADD CONSTRAINT CK_SupportTickets_CallbackWhen CHECK (CallbackWhen IS NULL OR CallbackWhen IN (N'Asap', N'Morning', N'Afternoon', N'Evening'));
GO

/* -----------------------------------------------------------------------------
   2. Products and people
   ----------------------------------------------------------------------------- */
/* The products a ticket of the company may be about: the released applications it has switched on,
   or every released application when it has none recorded. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_ProductsFor
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Own TABLE (ModuleId INT PRIMARY KEY);
    INSERT INTO @Own SELECT DISTINCT cm.ModuleId FROM dbo.CompanyModules cm WHERE cm.CompanyId = @CompanyId AND cm.IsEnabled = 1;

    SELECT m.ModuleId, m.ModuleKey, m.ModuleName
    FROM dbo.Modules m
    WHERE m.IsActive = 1 AND ISNULL(m.IsReleased, 0) = 1 AND m.AppType = N'Commercial'
      AND (NOT EXISTS (SELECT 1 FROM @Own) OR m.ModuleId IN (SELECT ModuleId FROM @Own))
    ORDER BY m.SortOrder, m.ModuleName;
END
GO

/* Active companies by name or code, for the console's New ticket. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_ClientSearch
    @Search NVARCHAR(100) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    SELECT TOP (20) c.CompanyId, c.CompanyName, c.CompanyCode, c.City,
           (SELECT COUNT(*) FROM dbo.CompanyUsers cu JOIN dbo.Users u ON u.UserId = cu.UserId
             WHERE cu.CompanyId = c.CompanyId AND cu.IsActive = 1 AND u.IsActive = 1) AS People
    FROM dbo.Companies c
    WHERE c.IsActive = 1 AND c.DeletedAt IS NULL
      AND (@Search IS NULL OR c.CompanyName LIKE N'%' + @Search + N'%' OR c.CompanyCode LIKE N'%' + @Search + N'%')
    ORDER BY CASE WHEN c.CompanyCode = @Search THEN 0 WHEN c.CompanyName LIKE @Search + N'%' THEN 1 ELSE 2 END, c.CompanyName;
END
GO

/* The active people of a company: administrators first. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_ClientPeople
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT u.UserId, u.FullName, u.Email, u.MobileNumber,
           CAST(CASE WHEN cu.RoleInCompany = N'Admin' THEN 1 ELSE 0 END AS BIT) AS IsAdmin
    FROM dbo.CompanyUsers cu
    JOIN dbo.Users u ON u.UserId = cu.UserId
    WHERE cu.CompanyId = @CompanyId AND cu.IsActive = 1 AND u.IsActive = 1
    ORDER BY CASE WHEN cu.RoleInCompany = N'Admin' THEN 0 ELSE 1 END, u.FullName;
END
GO

/* -----------------------------------------------------------------------------
   3. Creating
   ----------------------------------------------------------------------------- */
/* A ticket the team writes down for a client: it belongs to the person chosen (they see it under
   Help and get the replies); the first message holds what the client said, written down by the
   platform user. The client's bell says the team opened it. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_CreateForClient
    @PlatformUserId INT,
    @CompanyId      INT,
    @UserId         INT,
    @ModuleId       INT,
    @Subject        NVARCHAR(200),
    @Body           NVARCHAR(4000),
    @Channel        NVARCHAR(10) = N'Phone',
    @Priority       NVARCHAR(10) = N'Normal',
    @AssignedTo     INT = NULL,
    @Ip             NVARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Subject = LTRIM(RTRIM(ISNULL(@Subject, N'')));
    SET @Body = LTRIM(RTRIM(ISNULL(@Body, N'')));
    IF LEN(@Subject) < 3 OR LEN(@Body) < 3
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Write a subject and what the client said.' AS Message, CAST(0 AS INT) AS TicketId, CAST(0 AS INT) AS MessageId; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId AND IsActive = 1 AND DeletedAt IS NULL)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Pick an active client.' AS Message, CAST(0 AS INT) AS TicketId, CAST(0 AS INT) AS MessageId; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.CompanyUsers cu JOIN dbo.Users u ON u.UserId = cu.UserId
                   WHERE cu.CompanyId = @CompanyId AND cu.UserId = @UserId AND cu.IsActive = 1 AND u.IsActive = 1)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Pick an active person of this client.' AS Message, CAST(0 AS INT) AS TicketId, CAST(0 AS INT) AS MessageId; RETURN; END
    DECLARE @Products TABLE (ModuleId INT, ModuleKey NVARCHAR(100), ModuleName NVARCHAR(200));
    INSERT INTO @Products EXEC dbo.sp_SupportTicket_ProductsFor @CompanyId = @CompanyId;
    IF @ModuleId IS NULL OR NOT EXISTS (SELECT 1 FROM @Products WHERE ModuleId = @ModuleId)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Pick the product the problem is in.' AS Message, CAST(0 AS INT) AS TicketId, CAST(0 AS INT) AS MessageId; RETURN; END
    IF @Channel IS NULL OR @Channel NOT IN (N'Phone', N'Email', N'WhatsApp', N'Other') SET @Channel = N'Phone';
    IF @Priority IS NULL OR @Priority NOT IN (N'Normal', N'High', N'Urgent') SET @Priority = N'Normal';
    IF @AssignedTo IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM dbo.PlatformUsers u WHERE u.PlatformUserId = @AssignedTo AND u.IsActive = 1
          AND (u.IsAdmin = 1 OR EXISTS (SELECT 1 FROM dbo.PlatformUserPermissions p WHERE p.PlatformUserId = u.PlatformUserId AND p.PermissionKey = N'support.tickets')))
        SET @AssignedTo = NULL;

    BEGIN TRANSACTION;
    INSERT INTO dbo.SupportTickets (CompanyId, RaisedBy, ModuleId, Subject, Priority, AssignedTo, PlatformUnread, CustomerUnread,
                                    Kind, Channel, CreatedByPlatformUserId)
    VALUES (@CompanyId, @UserId, @ModuleId, LEFT(@Subject, 200), @Priority, @AssignedTo, 0, 1, N'Request', @Channel, @PlatformUserId);
    DECLARE @TicketId INT = CAST(SCOPE_IDENTITY() AS INT);
    INSERT INTO dbo.SupportTicketMessages (TicketId, AuthorKind, UserId, PlatformUserId, Body) VALUES (@TicketId, N'Customer', @UserId, @PlatformUserId, @Body);
    DECLARE @MessageId INT = CAST(SCOPE_IDENTITY() AS INT);
    IF @AssignedTo IS NOT NULL
        INSERT INTO dbo.SupportTicketEvents (TicketId, Kind, PlatformUserId, FromValue, ToValue, Note)
        VALUES (@TicketId, N'Assigned', @PlatformUserId, NULL, CAST(@AssignedTo AS NVARCHAR(60)), N'when the ticket was written down');
    IF @Priority <> N'Normal'
        INSERT INTO dbo.SupportTicketEvents (TicketId, Kind, PlatformUserId, FromValue, ToValue, Note)
        VALUES (@TicketId, N'Priority', @PlatformUserId, N'Normal', @Priority, N'when the ticket was written down');

    DECLARE @No NVARCHAR(20) = (SELECT TicketNo FROM dbo.SupportTickets WHERE TicketId = @TicketId);
    INSERT INTO dbo.Notifications (UserId, App, Kind, Title, Body, Link, CompanyId)
    VALUES (@UserId, N'PLATFORM', N'SupportReply', LEFT(N'Encryptz support opened a request for you: ' + @Subject, 300),
            LEFT(@No + N'. ' + @Body, 500), N'/company/support?ticket=' + CAST(@TicketId AS NVARCHAR(10)), @CompanyId);

    DECLARE @After NVARCHAR(400) = N'{"companyId":' + CAST(@CompanyId AS NVARCHAR(10)) + N',"userId":' + CAST(@UserId AS NVARCHAR(10))
        + N',"moduleId":' + CAST(@ModuleId AS NVARCHAR(10)) + N',"channel":"' + @Channel + N'","priority":"' + @Priority + N'"}';
    EXEC dbo.sp_PlatformAudit_Write @PlatformUserId = @PlatformUserId, @Action = N'support.create', @EntityType = N'SupportTicket',
         @EntityId = @TicketId, @CompanyId = @CompanyId, @BeforeJson = NULL, @AfterJson = @After, @Ip = @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'Ticket ' + @No + N' created for the client.' AS Message, @TicketId AS TicketId, @MessageId AS MessageId;
END
GO

/* A client asks to be called back: one waiting call back per person at a time, within the company's
   20 requests a day. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_RequestCallback
    @CompanyId INT,
    @UserId    INT,
    @ModuleId  INT,
    @Subject   NVARCHAR(200),
    @Phone     NVARCHAR(20),
    @When      NVARCHAR(10) = N'Asap',
    @Note      NVARCHAR(1000) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Subject = LTRIM(RTRIM(ISNULL(@Subject, N'')));
    SET @Phone = LTRIM(RTRIM(ISNULL(@Phone, N'')));
    SET @Note = NULLIF(LTRIM(RTRIM(ISNULL(@Note, N''))), N'');
    IF @When IS NULL OR @When NOT IN (N'Asap', N'Morning', N'Afternoon', N'Evening') SET @When = N'Asap';
    IF LEN(@Subject) < 3
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Write what the call is about.' AS Message, CAST(0 AS INT) AS TicketId, CAST(0 AS INT) AS MessageId; RETURN; END
    IF LEN(@Phone) < 7
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Enter the number to call.' AS Message, CAST(0 AS INT) AS TicketId, CAST(0 AS INT) AS MessageId; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.CompanyUsers cu WHERE cu.CompanyId = @CompanyId AND cu.UserId = @UserId AND cu.IsActive = 1)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Only a member of the company can ask for help.' AS Message, CAST(0 AS INT) AS TicketId, CAST(0 AS INT) AS MessageId; RETURN; END
    DECLARE @Waiting NVARCHAR(20) = (SELECT TOP 1 TicketNo FROM dbo.SupportTickets
        WHERE CompanyId = @CompanyId AND RaisedBy = @UserId AND Kind = N'Callback' AND CalledAt IS NULL AND Status IN (N'Open', N'WaitingOnCustomer'));
    IF @Waiting IS NOT NULL
    BEGIN SELECT CAST(0 AS INT) AS Success, N'You already asked for a call back (' + @Waiting + N'). We will call you soon.' AS Message, CAST(0 AS INT) AS TicketId, CAST(0 AS INT) AS MessageId; RETURN; END
    IF (SELECT COUNT(*) FROM dbo.SupportTickets WHERE CompanyId = @CompanyId AND CreatedAt > DATEADD(DAY, -1, DATEADD(MINUTE, 330, GETUTCDATE()))) >= 20
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Your company raised 20 requests today. Add to an open one, or try again tomorrow.' AS Message, CAST(0 AS INT) AS TicketId, CAST(0 AS INT) AS MessageId; RETURN; END
    DECLARE @Products TABLE (ModuleId INT, ModuleKey NVARCHAR(100), ModuleName NVARCHAR(200));
    INSERT INTO @Products EXEC dbo.sp_SupportTicket_ProductsFor @CompanyId = @CompanyId;
    IF @ModuleId IS NULL OR NOT EXISTS (SELECT 1 FROM @Products WHERE ModuleId = @ModuleId)
    BEGIN SELECT CAST(0 AS INT) AS Success, N'Pick the product.' AS Message, CAST(0 AS INT) AS TicketId, CAST(0 AS INT) AS MessageId; RETURN; END

    DECLARE @WhenText NVARCHAR(30) = CASE @When WHEN N'Morning' THEN N'in the morning' WHEN N'Afternoon' THEN N'in the afternoon'
                                                WHEN N'Evening' THEN N'in the evening' ELSE N'as soon as possible' END;
    DECLARE @Body NVARCHAR(4000) = N'Please call me back on ' + @Phone + N', ' + @WhenText + N'.' + ISNULL(CHAR(10) + CHAR(10) + LEFT(@Note, 1000), N'');

    BEGIN TRANSACTION;
    INSERT INTO dbo.SupportTickets (CompanyId, RaisedBy, ModuleId, Subject, Kind, CallbackPhone, CallbackWhen)
    VALUES (@CompanyId, @UserId, @ModuleId, LEFT(@Subject, 200), N'Callback', LEFT(@Phone, 20), @When);
    DECLARE @TicketId INT = CAST(SCOPE_IDENTITY() AS INT);
    INSERT INTO dbo.SupportTicketMessages (TicketId, AuthorKind, UserId, Body) VALUES (@TicketId, N'Customer', @UserId, @Body);
    DECLARE @MessageId INT = CAST(SCOPE_IDENTITY() AS INT);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS INT) AS Success, N'We will call you on ' + @Phone + N', ' + @WhenText + N' (working hours 9:30 AM to 6 PM).' AS Message,
           @TicketId AS TicketId, @MessageId AS MessageId;
END
GO

/* The call back was made (after the reply that says what was agreed). */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_MarkCalled
    @TicketId       INT,
    @PlatformUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.SupportTickets SET CalledAt = DATEADD(MINUTE, 330, GETUTCDATE()), CalledBy = @PlatformUserId
    WHERE TicketId = @TicketId AND Kind = N'Callback';
    SELECT @@ROWCOUNT AS Marked;
END
GO

/* The number a call back form starts with: the verified mobile, else the mobile on the account. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_CallerPhone
    @UserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT COALESCE(NULLIF(u.MobileVerifiedE164, N''), NULLIF(u.MobileNumber, N'')) AS Phone FROM dbo.Users u WHERE u.UserId = @UserId;
END
GO

/* -----------------------------------------------------------------------------
   4. Reading (the earlier results, plus the new columns)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTickets_Mine
    @CompanyId INT,
    @UserId    INT,
    @IsAdmin   BIT
AS
BEGIN
    SET NOCOUNT ON;
    EXEC dbo.sp_SupportTickets_AutoClose;
    SELECT TOP (200) t.TicketId, t.TicketNo, t.Subject, t.Status, m.ModuleName, t.CreatedAt, t.UpdatedAt, t.CustomerUnread,
           u.FullName AS RaisedByName, CAST(CASE WHEN t.RaisedBy = @UserId THEN 1 ELSE 0 END AS BIT) AS IsMine,
           t.Kind, t.CallbackPhone, t.CallbackWhen, t.CalledAt,
           -- the last message the client can see, for the list on the Help page
           LEFT(lm.Body, 160) AS LastBody, lm.AuthorKind AS LastAuthorKind,
           CASE WHEN lm.AuthorKind IS NULL THEN NULL WHEN lm.AuthorKind = N'Customer' THEN lu.FullName
                ELSE N'Encryptz support' + ISNULL(N' (' + LEFT(lp.FullName, CHARINDEX(N' ', lp.FullName + N' ') - 1) + N')', N'') END AS LastAuthorName,
           CAST(CASE WHEN lm.AuthorKind = N'Customer' AND lm.UserId = @UserId THEN 1 ELSE 0 END AS BIT) AS LastIsMine
    FROM dbo.SupportTickets t
    LEFT JOIN dbo.Modules m ON m.ModuleId = t.ModuleId
    LEFT JOIN dbo.Users u ON u.UserId = t.RaisedBy
    OUTER APPLY (SELECT TOP (1) x.Body, x.AuthorKind, x.UserId, x.PlatformUserId
                 FROM dbo.SupportTicketMessages x
                 WHERE x.TicketId = t.TicketId AND x.IsInternal = 0
                 ORDER BY x.MessageId DESC) lm
    LEFT JOIN dbo.Users lu ON lu.UserId = lm.UserId
    LEFT JOIN dbo.PlatformUsers lp ON lp.PlatformUserId = lm.PlatformUserId
    WHERE t.CompanyId = @CompanyId AND (@IsAdmin = 1 OR t.RaisedBy = @UserId)
    ORDER BY CASE WHEN t.Status IN (N'Open', N'WaitingOnCustomer') THEN 0 ELSE 1 END, t.UpdatedAt DESC;
END
GO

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
           u.FullName AS RaisedByName, t.Kind, t.Channel, t.CallbackPhone, t.CallbackWhen, t.CalledAt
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

/* The queue: as before, and a call back nobody has made yet comes first within its priority. */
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
           (SELECT MAX(x.CreatedAt) FROM dbo.SupportTicketMessages x WHERE x.TicketId = t.TicketId AND x.AuthorKind = N'Customer') AS LastCustomerAt,
           t.Kind, t.Channel, t.CallbackWhen, t.CalledAt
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
             CASE WHEN t.Kind = N'Callback' AND t.CalledAt IS NULL AND t.Status IN (N'Open', N'WaitingOnCustomer') THEN 0 ELSE 1 END,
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
           t.CreatedAt, t.UpdatedAt, t.ResolvedAt, t.ClosedAt,
           t.Kind, t.Channel, cb.FullName AS CreatedByName, t.CallbackPhone, t.CallbackWhen, t.CalledAt, ca.FullName AS CalledByName,
           u.MobileNumber AS RaisedByMobile
    FROM dbo.SupportTickets t
    JOIN dbo.Companies c ON c.CompanyId = t.CompanyId
    LEFT JOIN dbo.Modules m ON m.ModuleId = t.ModuleId
    LEFT JOIN dbo.Users u ON u.UserId = t.RaisedBy
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = t.AssignedTo
    LEFT JOIN dbo.PlatformUsers cb ON cb.PlatformUserId = t.CreatedByPlatformUserId
    LEFT JOIN dbo.PlatformUsers ca ON ca.PlatformUserId = t.CalledBy
    WHERE t.TicketId = @TicketId;

    SELECT x.MessageId, x.AuthorKind, x.IsInternal, x.CreatedAt, x.Body,
           CASE WHEN x.AuthorKind = N'Customer' THEN cu.FullName ELSE pu.FullName END AS AuthorName,
           CASE WHEN x.AuthorKind = N'Customer' THEN pu.FullName END AS WrittenByName
    FROM dbo.SupportTicketMessages x
    LEFT JOIN dbo.Users cu ON cu.UserId = x.UserId
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = x.PlatformUserId
    WHERE x.TicketId = @TicketId
    ORDER BY x.MessageId;

    SELECT f.FileId, f.MessageId, f.FileName, f.ContentType, f.SizeBytes
    FROM dbo.SupportTicketFiles f WHERE f.TicketId = @TicketId ORDER BY f.FileId;
END
GO

/* The timeline: as before; the raising says who wrote it down and how the client reached the team
   (FromName, FromValue) or that a call back was asked for (Note); a logged call is a Called line. */
CREATE OR ALTER PROCEDURE dbo.sp_SupportTicket_History
    @TicketId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT h.Kind, h.At, h.ActorName, h.FromValue, h.ToValue, h.FromName, h.ToName, h.Note, h.Files
    FROM (
        SELECT N'Raised' AS Kind, t.CreatedAt AS At, u.FullName AS ActorName, CAST(t.Channel AS NVARCHAR(60)) AS FromValue, m.ModuleName AS ToValue,
               CAST(cb.FullName AS NVARCHAR(200)) AS FromName, CAST(NULL AS NVARCHAR(200)) AS ToName,
               CAST(CASE WHEN t.Kind = N'Callback' THEN N'Call back on ' + ISNULL(t.CallbackPhone, N'') + N', '
                         + CASE t.CallbackWhen WHEN N'Morning' THEN N'in the morning' WHEN N'Afternoon' THEN N'in the afternoon'
                                               WHEN N'Evening' THEN N'in the evening' ELSE N'as soon as possible' END END AS NVARCHAR(500)) AS Note,
               (SELECT COUNT(*) FROM dbo.SupportTicketFiles f
                 WHERE f.TicketId = t.TicketId AND f.MessageId = (SELECT MIN(x.MessageId) FROM dbo.SupportTicketMessages x WHERE x.TicketId = t.TicketId)) AS Files,
               0 AS Seq
        FROM dbo.SupportTickets t
        LEFT JOIN dbo.Users u ON u.UserId = t.RaisedBy
        LEFT JOIN dbo.Modules m ON m.ModuleId = t.ModuleId
        LEFT JOIN dbo.PlatformUsers cb ON cb.PlatformUserId = t.CreatedByPlatformUserId
        WHERE t.TicketId = @TicketId

        UNION ALL
        SELECT N'Called', t.CalledAt, ca.FullName, NULL, t.CallbackPhone, NULL, NULL, NULL, 0, 999999999
        FROM dbo.SupportTickets t
        LEFT JOIN dbo.PlatformUsers ca ON ca.PlatformUserId = t.CalledBy
        WHERE t.TicketId = @TicketId AND t.CalledAt IS NOT NULL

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

/* -----------------------------------------------------------------------------
   5. Notifications and e-mails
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
    DECLARE @No NVARCHAR(20), @Subject NVARCHAR(200), @Company NVARCHAR(300), @Assigned INT, @TicketKind NVARCHAR(10),
            @Phone NVARCHAR(20), @When NVARCHAR(10);
    SELECT @No = t.TicketNo, @Subject = t.Subject, @Company = c.CompanyName, @Assigned = t.AssignedTo, @TicketKind = t.Kind,
           @Phone = t.CallbackPhone, @When = t.CallbackWhen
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
    DECLARE @Callback BIT = CASE WHEN @Kind = N'NewTicket' AND @TicketKind = N'Callback' THEN 1 ELSE 0 END;
    DECLARE @Title NVARCHAR(200) = CASE
            WHEN @Callback = 1 THEN N'Call back requested: ' + @No
            WHEN @Kind = N'NewTicket' THEN N'New ticket ' + @No
            WHEN @Kind = N'CustomerReply' THEN N'Client replied on ' + @No
            WHEN @Kind = N'HandedOver' THEN @No + N' was handed to you'
            ELSE @No + N' resolved' END,
        @Body NVARCHAR(500) = LEFT(CASE
            WHEN @Callback = 1 THEN ISNULL(@Company, N'') + @Dot + ISNULL(@Phone, N'') + @Dot
                 + CASE @When WHEN N'Morning' THEN N'Morning' WHEN N'Afternoon' THEN N'Afternoon' WHEN N'Evening' THEN N'Evening' ELSE N'As soon as possible' END
            WHEN @Kind = N'HandedOver' THEN N'by ' + ISNULL(@Actor, N'someone') + ISNULL(N': "' + @Note + N'"', N'')
            WHEN @Kind = N'Resolved' AND @Actor IS NOT NULL THEN ISNULL(@Company, N'') + @Dot + N'by ' + @Actor
            ELSE ISNULL(@Company, N'') + @Dot + @Subject END, 500);

    INSERT INTO dbo.PlatformUserNotifications (PlatformUserId, Kind, TicketId, Title, Body, Link)
    SELECT PlatformUserId, @Kind, @TicketId, @Title, @Body, N'/platform/support/' + CAST(@TicketId AS NVARCHAR(10)) FROM @To;
    SELECT @@ROWCOUNT AS Notified;
END
GO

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
           (SELECT SettingValue FROM dbo.PlatformSettings WHERE SettingKey = N'PublicUrl') AS PublicUrl,
           t.Kind, t.Channel, cb.FullName AS CreatedByName, t.CallbackPhone, t.CallbackWhen
    FROM dbo.SupportTickets t
    JOIN dbo.Companies c ON c.CompanyId = t.CompanyId
    LEFT JOIN dbo.Modules m ON m.ModuleId = t.ModuleId
    LEFT JOIN dbo.Users u ON u.UserId = t.RaisedBy
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = t.AssignedTo
    LEFT JOIN dbo.PlatformUsers cb ON cb.PlatformUserId = t.CreatedByPlatformUserId
    LEFT JOIN dbo.SupportTicketMessages x ON x.TicketId = t.TicketId AND x.MessageId = @Msg
    LEFT JOIN dbo.Users cu ON cu.UserId = x.UserId
    LEFT JOIN dbo.PlatformUsers xp ON xp.PlatformUserId = x.PlatformUserId
    WHERE t.TicketId = @TicketId;
END
GO

PRINT N'78_Support_Callback_And_Client_Tickets.sql applied.';
GO
