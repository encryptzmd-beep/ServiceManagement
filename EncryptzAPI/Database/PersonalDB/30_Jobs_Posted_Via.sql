/* =============================================================================
   PersonalDB · 30 · Job Portal: who posted a job (direct employer or recruiter)
   -----------------------------------------------------------------------------
   Run AFTER 29_Jobs_Search_Indexing.sql, in the Personal DB. SAFE TO RE-RUN.
   Run it AGAIN every time script 12, 16, 20 or 26 is run again: they re-create the
   procedures below in an earlier form.

   A company publishes jobs from two applications: HR & Payroll (its own staff: a
   direct employer) and Job Consultancy (a recruitment agency hiring for a client).
   Job Portal shows which one with a badge on the job. Every job that exists today
   came from Job Consultancy, so it stays "Recruiter". Nothing else changes for it.

     jobs.Postings                    PostedVia 'Employer' | 'Recruiter' (default)
     jobs.sp_Company_Posting_Save     as in script 12; @PostedVia: a new job keeps it,
                                      an application changes only its own jobs
     jobs.sp_Company_Posting_List     as in script 16; @PostedVia filter, PostedVia out
     jobs.sp_Company_Dashboard        as in script 26; @PostedVia filter
     jobs.sp_Company_Posting_Source   which application a job of the company belongs to
     jobs.sp_Posting_Source_List      PostedVia of the jobs people can see (a list of ids)
     jobs.sp_Application_Apply        as in script 12; a job of HR & Payroll tells
     jobs.sp_Application_Withdraw     HR & Payroll (/hr/postings), the others Job
     jobs.sp_Admin_Posting_Decide     Consultancy as before (16)
     jobs.sp_Message_Person_Send      as in script 20; the same for a conversation about a job
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.SchemaInfo') IS NULL
   OR OBJECT_ID('jobs.Postings') IS NULL OR OBJECT_ID('jobs.Conversations') IS NULL
   OR COL_LENGTH('jobs.Applications', 'InterviewAt') IS NULL
BEGIN
    RAISERROR('Select the Personal DB and run 20_Jobs_Messages.sql and 26_Jobs_Interviews_Rejections.sql in it before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SchemaInfo WHERE SchemaKey = 'PERSONAL_DB')
BEGIN
    RAISERROR('This database is not marked as the Personal DB. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

/* the application a job was posted from; every job of today is a recruiter's */
IF COL_LENGTH('jobs.Postings', 'PostedVia') IS NULL
    ALTER TABLE jobs.Postings ADD PostedVia NVARCHAR(10) NOT NULL
        CONSTRAINT DF_jobs_Postings_PostedVia DEFAULT ('Recruiter')
        CONSTRAINT CK_jobs_Postings_PostedVia CHECK (PostedVia IN ('Employer', 'Recruiter'));
GO

CREATE OR ALTER PROCEDURE jobs.sp_Company_Posting_Save
    @CompanyId          INT,
    @UserId             INT,
    @CompanyName        NVARCHAR(200),
    @PostingId          INT,
    @Title              NVARCHAR(200),
    @City               NVARCHAR(100),
    @EmploymentType     NVARCHAR(20),
    @WorkMode           NVARCHAR(20),
    @ExperienceMinYears TINYINT        = NULL,
    @ExperienceMaxYears TINYINT        = NULL,
    @SalaryMin          INT            = NULL,
    @SalaryMax          INT            = NULL,
    @Skills             NVARCHAR(400)  = NULL,
    @Description        NVARCHAR(4000) = NULL,
    @ClosesOn           DATE           = NULL,
    @PostedVia          NVARCHAR(10)   = NULL     -- 'Employer' (HR & Payroll) or 'Recruiter' (Job Consultancy); NULL = Recruiter
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @CompanyName = LTRIM(RTRIM(ISNULL(@CompanyName, '')));
    SET @Title       = LTRIM(RTRIM(ISNULL(@Title, '')));
    SET @City        = LTRIM(RTRIM(ISNULL(@City, '')));
    SET @Skills      = LTRIM(RTRIM(ISNULL(@Skills, '')));
    SET @Description = LTRIM(RTRIM(ISNULL(@Description, '')));
    IF @PostedVia NOT IN ('Employer', 'Recruiter') SET @PostedVia = NULL;

    IF ISNULL(@CompanyId, 0) = 0 OR ISNULL(@UserId, 0) = 0 OR @CompanyName = ''
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Not found' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF @Title = '' OR @City = '' OR @Description = ''
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Enter the title, the city and the description of the job' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF ISNULL(@PostingId, 0) = 0
    BEGIN
        BEGIN TRANSACTION;

        IF (SELECT COUNT(*) FROM jobs.Postings WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId AND Status <> 'Closed') >= 100
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'The company has 100 jobs that are not closed. Close one first' AS Message, CAST(0 AS INT) AS Id; RETURN;
        END

        INSERT INTO jobs.Postings (CompanyId, CompanyName, Title, City, EmploymentType, WorkMode, ExperienceMinYears, ExperienceMaxYears,
                                   SalaryMin, SalaryMax, Skills, Description, ClosesOn, PostedBy, PostedVia)
        VALUES (@CompanyId, @CompanyName, @Title, @City, @EmploymentType, @WorkMode, @ExperienceMinYears, @ExperienceMaxYears,
                @SalaryMin, @SalaryMax, @Skills, @Description, @ClosesOn, @UserId, ISNULL(@PostedVia, 'Recruiter'));

        DECLARE @NewId INT = SCOPE_IDENTITY();

        COMMIT TRANSACTION;

        SELECT CAST(1 AS INT) AS Success, 'Job saved as a draft' AS Message, @NewId AS Id;
        SELECT TOP (0) 'User' AS Audience, CAST(NULL AS INT) AS UserId, CAST(NULL AS INT) AS CompanyId, '' AS App, '' AS Kind, '' AS Title, '' AS Body, '' AS Link;
        RETURN;
    END

    DECLARE @Was NVARCHAR(10);
    SELECT @Was = Status FROM jobs.Postings WHERE PostingId = @PostingId AND CompanyId = @CompanyId
                                         AND (@PostedVia IS NULL OR PostedVia = @PostedVia);

    UPDATE jobs.Postings
    SET CompanyName = @CompanyName, Title = @Title, City = @City, EmploymentType = @EmploymentType, WorkMode = @WorkMode,
        ExperienceMinYears = @ExperienceMinYears, ExperienceMaxYears = @ExperienceMaxYears,
        SalaryMin = @SalaryMin, SalaryMax = @SalaryMax, Skills = @Skills, Description = @Description,
        ClosesOn = @ClosesOn,
        Status = CASE WHEN Status IN ('Open', 'InReview') THEN 'InReview' ELSE Status END,
        ReviewNote = CASE WHEN Status IN ('Open', 'InReview') THEN NULL ELSE ReviewNote END,
        UpdatedAt = GETDATE()
    WHERE PostingId = @PostingId AND CompanyId = @CompanyId AND (@PostedVia IS NULL OR PostedVia = @PostedVia);

    IF @@ROWCOUNT = 0
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Not found' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF @Was IN ('Open', 'InReview')
        SELECT CAST(1 AS INT) AS Success, 'Job saved. It is checked again before people see the change' AS Message, @PostingId AS Id;
    ELSE
        SELECT CAST(1 AS INT) AS Success, 'Job saved' AS Message, @PostingId AS Id;

    SELECT 'PlatformAdmins' AS Audience, CAST(NULL AS INT) AS UserId, @CompanyId AS CompanyId, 'PLATFORM' AS App, 'ReviewWaiting' AS Kind,
           @CompanyName + ' changed the job ' + @Title + ': it waits for review' AS Title,
           '' AS Body, '/settings/platform' AS Link
    WHERE @Was IN ('Open', 'InReview');
END
GO

CREATE OR ALTER PROCEDURE jobs.sp_Company_Posting_List
    @CompanyId INT,
    @PostedVia NVARCHAR(10) = NULL   -- only the jobs of HR & Payroll (Employer) or of Job Consultancy (Recruiter); NULL = all
AS
BEGIN
    SET NOCOUNT ON;

    SELECT p.PostingId, p.Title, p.City, p.EmploymentType, p.WorkMode,
           p.ExperienceMinYears, p.ExperienceMaxYears, p.SalaryMin, p.SalaryMax, p.Skills,
           p.Status, p.ClosesOn, p.PublishedAt, p.CreatedAt, ISNULL(p.ReviewNote, '') AS ReviewNote, p.PostedVia,
           CAST(CASE WHEN p.VerifiedAt IS NOT NULL AND p.Status IN ('Open', 'Closed') THEN 1 ELSE 0 END AS BIT) AS IsVerified,
           ISNULL(c.Applied, 0) AS Applied, ISNULL(c.Shortlisted, 0) AS Shortlisted,
           ISNULL(c.Rejected, 0) AS Rejected, ISNULL(c.Hired, 0) AS Hired
    FROM jobs.Postings p
    OUTER APPLY (SELECT SUM(CASE WHEN a.Status = 'Applied'     THEN 1 ELSE 0 END) AS Applied,
                        SUM(CASE WHEN a.Status = 'Shortlisted' THEN 1 ELSE 0 END) AS Shortlisted,
                        SUM(CASE WHEN a.Status = 'Rejected'    THEN 1 ELSE 0 END) AS Rejected,
                        SUM(CASE WHEN a.Status = 'Hired'       THEN 1 ELSE 0 END) AS Hired
                 FROM jobs.Applications a
                 WHERE a.PostingId = p.PostingId AND p.CompanyId = @CompanyId) c
    WHERE p.CompanyId = @CompanyId AND (@PostedVia IS NULL OR p.PostedVia = @PostedVia)
    ORDER BY CASE p.Status WHEN 'Open' THEN 0 WHEN 'InReview' THEN 1 WHEN 'Draft' THEN 2 ELSE 3 END, p.CreatedAt DESC, p.PostingId DESC;
END
GO

CREATE OR ALTER PROCEDURE jobs.sp_Company_Dashboard
    @CompanyId INT,
    @PostedVia NVARCHAR(10) = NULL   -- as in sp_Company_Posting_List
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @Now DATETIME = GETDATE();
    DECLARE @WeekAgo DATETIME = DATEADD(DAY, -7, @Now);
    DECLARE @MonthStart DATETIME = DATEFROMPARTS(YEAR(@Now), MONTH(@Now), 1);

    SELECT TOP (10) a.ApplicationId, a.PostingId, p.Title AS PostingTitle, ISNULL(pr.FullName, '') AS FullName,
           a.InterviewAt, a.InterviewMode, a.InterviewPlace
    FROM jobs.Applications a
    INNER JOIN jobs.Postings p ON p.PostingId = a.PostingId AND p.CompanyId = @CompanyId AND (@PostedVia IS NULL OR p.PostedVia = @PostedVia)
    LEFT JOIN jobs.Profiles pr ON pr.UserId = a.UserId
    WHERE a.InterviewAt >= DATEADD(HOUR, -2, @Now) AND a.InterviewAt < DATEADD(DAY, 30, @Now)
      AND a.Status IN ('Applied', 'Shortlisted')
      AND ISNULL(@CompanyId, 0) <> 0
    ORDER BY a.InterviewAt;

    SELECT TOP (8) a.ApplicationId, a.PostingId, p.Title AS PostingTitle, ISNULL(pr.FullName, '') AS FullName,
           ISNULL(pr.Headline, '') AS Headline, a.Status, a.AppliedAt,
           CAST(CASE WHEN pr.VerifiedAt IS NULL THEN 0 ELSE 1 END AS BIT) AS IsVerified
    FROM jobs.Applications a
    INNER JOIN jobs.Postings p ON p.PostingId = a.PostingId AND p.CompanyId = @CompanyId AND (@PostedVia IS NULL OR p.PostedVia = @PostedVia)
    LEFT JOIN jobs.Profiles pr ON pr.UserId = a.UserId
    WHERE a.Status <> 'Withdrawn' AND ISNULL(@CompanyId, 0) <> 0
    ORDER BY a.AppliedAt DESC, a.ApplicationId DESC;

    SELECT SUM(CASE WHEN a.AppliedAt >= @WeekAgo THEN 1 ELSE 0 END) AS NewThisWeek,
           SUM(CASE WHEN a.Status IN ('Applied', 'Shortlisted') AND a.InterviewAt >= @Now AND a.InterviewAt < DATEADD(DAY, 7, @Now) THEN 1 ELSE 0 END) AS InterviewsThisWeek,
           SUM(CASE WHEN a.Status = 'Hired' AND a.StatusAt >= @MonthStart THEN 1 ELSE 0 END) AS HiredThisMonth,
           SUM(CASE WHEN a.Status = 'Rejected' AND a.StatusAt >= @MonthStart THEN 1 ELSE 0 END) AS RejectedThisMonth
    FROM jobs.Applications a
    INNER JOIN jobs.Postings p ON p.PostingId = a.PostingId AND p.CompanyId = @CompanyId AND (@PostedVia IS NULL OR p.PostedVia = @PostedVia)
    WHERE a.Status <> 'Withdrawn' AND ISNULL(@CompanyId, 0) <> 0;
END
GO

CREATE OR ALTER PROCEDURE jobs.sp_Company_Posting_Source
    @CompanyId INT,
    @PostingId INT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT p.PostedVia
    FROM jobs.Postings p
    WHERE p.PostingId = @PostingId AND p.CompanyId = @CompanyId;
END
GO

CREATE OR ALTER PROCEDURE jobs.sp_Posting_Source_List
    @PostingIds NVARCHAR(MAX)    -- ids separated by commas, as the page has them
AS
BEGIN
    SET NOCOUNT ON;

    SELECT p.PostingId, p.PostedVia
    FROM jobs.Postings p
    WHERE p.Status IN ('Open', 'Closed')
      AND p.PostingId IN (SELECT TRY_CAST(LTRIM(RTRIM(value)) AS INT) FROM STRING_SPLIT(ISNULL(@PostingIds, ''), ','));
END
GO

CREATE OR ALTER PROCEDURE jobs.sp_Application_Apply
    @UserId    INT,
    @PostingId INT,
    @Note      NVARCHAR(1000) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Note = LTRIM(RTRIM(ISNULL(@Note, '')));

    IF @UserId IS NULL OR @UserId = 0
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Not found' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF NOT EXISTS (SELECT 1 FROM jobs.Profiles WHERE UserId = @UserId AND FullName <> '' AND Headline <> '' AND DateOfBirth IS NOT NULL)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Add your name, a headline and your date of birth to your profile before you apply' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    BEGIN TRANSACTION;

    IF NOT EXISTS (SELECT 1 FROM jobs.Postings WITH (UPDLOCK, HOLDLOCK)
                   WHERE PostingId = @PostingId AND Status = 'Open'
                     AND (ClosesOn IS NULL OR ClosesOn >= CAST(GETDATE() AS DATE)))
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, 'This job no longer takes applications' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    DECLARE @ApplicationId INT, @Current NVARCHAR(12);

    SELECT @ApplicationId = ApplicationId, @Current = Status
    FROM jobs.Applications WITH (UPDLOCK, HOLDLOCK)
    WHERE PostingId = @PostingId AND UserId = @UserId;

    IF @ApplicationId IS NOT NULL AND @Current <> 'Withdrawn'
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, 'You have already applied' AS Message, @ApplicationId AS Id; RETURN;
    END

    IF (SELECT COUNT(*) FROM jobs.Applications WHERE UserId = @UserId AND Status <> 'Withdrawn') >= 200
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS INT) AS Success, 'You have 200 applications. Withdraw one you no longer need first' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF @ApplicationId IS NOT NULL
        UPDATE jobs.Applications
        SET Status = 'Applied', Note = @Note, AppliedAt = GETDATE(), StatusAt = GETDATE()
        WHERE ApplicationId = @ApplicationId AND UserId = @UserId;
    ELSE
    BEGIN
        INSERT INTO jobs.Applications (PostingId, UserId, Note) VALUES (@PostingId, @UserId, @Note);
        SET @ApplicationId = SCOPE_IDENTITY();
    END

    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success, 'Application sent' AS Message, @ApplicationId AS Id;

    SELECT 'Company' AS Audience, CAST(NULL AS INT) AS UserId, p.CompanyId, CASE WHEN p.PostedVia = 'Employer' THEN 'PAYROLL' ELSE 'JOBCONSULTANCY' END AS App, 'NewApplicant' AS Kind,
           pr.FullName + ' applied for ' + p.Title AS Title,
           ISNULL(NULLIF(pr.Headline, ''), '') AS Body,
           CASE WHEN p.PostedVia = 'Employer' THEN '/hr/postings' ELSE '/consultancy/postings' END AS Link
    FROM jobs.Postings p
    INNER JOIN jobs.Profiles pr ON pr.UserId = @UserId
    WHERE p.PostingId = @PostingId;
END
GO

CREATE OR ALTER PROCEDURE jobs.sp_Application_Withdraw
    @UserId        INT,
    @ApplicationId INT
AS
BEGIN
    SET NOCOUNT ON;

    UPDATE jobs.Applications
    SET Status = 'Withdrawn', StatusAt = GETDATE()
    WHERE ApplicationId = @ApplicationId AND UserId = @UserId AND Status <> 'Withdrawn';

    IF @@ROWCOUNT = 0
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Not found' AS Message; RETURN;
    END

    SELECT CAST(1 AS INT) AS Success, 'Application withdrawn' AS Message;

    SELECT 'Company' AS Audience, CAST(NULL AS INT) AS UserId, p.CompanyId, CASE WHEN p.PostedVia = 'Employer' THEN 'PAYROLL' ELSE 'JOBCONSULTANCY' END AS App, 'Withdrawn' AS Kind,
           pr.FullName + ' withdrew the application for ' + p.Title AS Title,
           '' AS Body, CASE WHEN p.PostedVia = 'Employer' THEN '/hr/postings' ELSE '/consultancy/postings' END AS Link
    FROM jobs.Applications a
    INNER JOIN jobs.Postings p  ON p.PostingId = a.PostingId
    INNER JOIN jobs.Profiles pr ON pr.UserId = a.UserId
    WHERE a.ApplicationId = @ApplicationId AND a.UserId = @UserId;
END
GO

CREATE OR ALTER PROCEDURE jobs.sp_Admin_Posting_Decide
    @PostingId INT,
    @Approved  BIT,
    @Note      NVARCHAR(500) = NULL,
    @AdminName NVARCHAR(200)
AS
BEGIN
    SET NOCOUNT ON;

    SET @Note = NULLIF(LTRIM(RTRIM(ISNULL(@Note, ''))), '');

    IF ISNULL(@Approved, 0) = 0 AND @Note IS NULL
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Say why the job is returned, so that the company can correct it' AS Message; RETURN;
    END

    UPDATE jobs.Postings
    SET Status      = CASE WHEN @Approved = 1 THEN 'Open' ELSE 'Draft' END,
        PublishedAt = CASE WHEN @Approved = 1 AND PublishedAt IS NULL THEN GETDATE() ELSE PublishedAt END,
        ReviewNote  = CASE WHEN @Approved = 1 THEN NULL ELSE @Note END,
        VerifiedAt  = CASE WHEN @Approved = 1 THEN GETDATE() ELSE VerifiedAt END,
        VerifiedBy  = CASE WHEN @Approved = 1 THEN @AdminName ELSE VerifiedBy END,
        ReviewedBy  = @AdminName, ReviewedAt = GETDATE(), UpdatedAt = GETDATE()
    WHERE PostingId = @PostingId AND Status = 'InReview';

    IF @@ROWCOUNT = 0
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'This job no longer waits for review' AS Message; RETURN;
    END

    SELECT CAST(1 AS INT) AS Success, CASE WHEN @Approved = 1 THEN 'Job approved. People can find it now' ELSE 'Job returned to the company' END AS Message;

    SELECT 'Company' AS Audience, CAST(NULL AS INT) AS UserId, p.CompanyId, CASE WHEN p.PostedVia = 'Employer' THEN 'PAYROLL' ELSE 'JOBCONSULTANCY' END AS App,
           CASE WHEN @Approved = 1 THEN 'JobApproved' ELSE 'JobReturned' END AS Kind,
           CASE WHEN @Approved = 1 THEN 'Your job ' + p.Title + ' is approved and people can find it'
                ELSE 'Your job ' + p.Title + ' was returned for a change' END AS Title,
           ISNULL(@Note, '') AS Body,
           CASE WHEN p.PostedVia = 'Employer' THEN '/hr/postings' ELSE '/consultancy/postings' END AS Link
    FROM jobs.Postings p
    WHERE p.PostingId = @PostingId;
END
GO

CREATE OR ALTER PROCEDURE jobs.sp_Message_Person_Send
    @UserId         INT,
    @ConversationId INT,
    @Body           NVARCHAR(2000),
    @SharePostingId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Body = LTRIM(RTRIM(ISNULL(@Body, '')));
    IF ISNULL(@SharePostingId, 0) = 0 SET @SharePostingId = NULL;

    DECLARE @Name NVARCHAR(200) = (SELECT FullName FROM jobs.Profiles WHERE UserId = @UserId AND FullName <> '');

    IF NOT EXISTS (SELECT 1 FROM jobs.Conversations WHERE ConversationId = @ConversationId AND UserId = @UserId)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Not found' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END
    IF @Name IS NULL
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Add your name to your profile before you write to a company' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END
    IF @Body = '' AND @SharePostingId IS NULL
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Write a message' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END
    IF @SharePostingId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jobs.Postings WHERE PostingId = @SharePostingId AND Status = 'Open'
                                                     AND (ClosesOn IS NULL OR ClosesOn >= CAST(GETDATE() AS DATE)))
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Only an open job can be shared' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END
    IF (SELECT COUNT(*) FROM jobs.Messages m INNER JOIN jobs.Conversations c ON c.ConversationId = m.ConversationId
        WHERE c.UserId = @UserId AND m.FromSide = 'Person' AND m.CreatedAt > DATEADD(HOUR, -1, GETDATE())) >= 60
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'You sent 60 messages in the last hour. Please wait a little' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    BEGIN TRANSACTION;

    INSERT INTO jobs.Messages (ConversationId, FromSide, SenderName, Body, PostingId)
    VALUES (@ConversationId, 'Person', @Name, @Body, @SharePostingId);

    DECLARE @MessageId BIGINT = SCOPE_IDENTITY();

    /* writing again ends a block: the company may answer */
    UPDATE jobs.Conversations
    SET LastMessageAt = GETDATE(), PersonReadAt = GETDATE(), BlockedByPerson = 0
    WHERE ConversationId = @ConversationId AND UserId = @UserId;

    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success, 'Sent' AS Message, CAST(@MessageId AS INT) AS Id;

    SELECT 'Company' AS Audience, CAST(NULL AS INT) AS UserId, c.CompanyId, CASE WHEN p.PostedVia = 'Employer' THEN 'PAYROLL' ELSE 'JOBCONSULTANCY' END AS App, 'Message' AS Kind,
           'New message from ' + @Name AS Title,
           CASE WHEN @Body = '' THEN 'Shared a job' ELSE LEFT(@Body, 200) END AS Body,
           CASE WHEN p.PostedVia = 'Employer' THEN '/hr/messages?c=' ELSE '/consultancy/messages?c=' END + CAST(c.ConversationId AS NVARCHAR(12)) AS Link
    FROM jobs.Conversations c
    LEFT JOIN jobs.Postings p ON p.PostingId = c.PostingId
    WHERE c.ConversationId = @ConversationId AND c.UserId = @UserId;
END
GO

PRINT 'Job Portal knows who posted each job: a direct employer or a recruiter.';
GO
SET NOEXEC OFF;
GO
