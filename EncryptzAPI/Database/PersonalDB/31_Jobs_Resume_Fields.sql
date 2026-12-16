/* =============================================================================
   PersonalDB · 31 · Job Portal: the profile fields a resume needs
   -----------------------------------------------------------------------------
   Run AFTER 15_Jobs_Interests_And_Social_Links.sql, in the Personal DB. SAFE TO RE-RUN.
   Only adds: new tables, one new column, new procedures. No procedure that exists is changed.

     jobs.Languages              the languages a person knows, with a level
     jobs.Projects               projects: title, role, months, what it was, a link
     jobs.Achievements           achievements and awards: title, year, a line
     jobs.PersonalDetails        gender, marital status, nationality, address: one row a person.
                                 Shown ONLY to the person (and on their resume when they ask);
                                 no procedure for employers, consultancies or the public link reads it.
     jobs.Education.Grade        the percentage or CGPA of a course ("78%", "8.4 CGPA")

     jobs.sp_ResumeExtras_Get    all of the above for one person, for their own profile page
     jobs.sp_Language_Save       replaces the languages (a JSON array of { name, level })
     jobs.sp_Project_Save / _Delete
     jobs.sp_Achievement_Save / _Delete
     jobs.sp_PersonalDetails_Save
     jobs.sp_Education_SetGrade  the grade of one education row (jobs.sp_Education_Save is left as it is)

   Like everywhere in schema jobs: every procedure takes @UserId first and every
   statement on a jobs table names it. The API checks the values (JobsRules); the
   procedures keep the limits.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.SchemaInfo') IS NULL OR OBJECT_ID('jobs.Profiles') IS NULL
BEGIN
    RAISERROR('Select the Personal DB and run 02_Jobs_Profile.sql in it before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SchemaInfo WHERE SchemaKey = 'PERSONAL_DB')
BEGIN
    RAISERROR('This database is not marked as the Personal DB. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

/* ── tables ────────────────────────────────────────────────────────────────── */

IF OBJECT_ID('jobs.Languages') IS NULL
CREATE TABLE jobs.Languages
(
    LanguageId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_jobs_Languages PRIMARY KEY,
    UserId     INT          NOT NULL,
    Name       NVARCHAR(50) NOT NULL,
    Level      NVARCHAR(15) NOT NULL CONSTRAINT CK_jobs_Languages_Level CHECK (Level IN ('Native', 'Fluent', 'Intermediate', 'Basic')),
    SortOrder  INT          NOT NULL,
    CreatedAt  DATETIME     NOT NULL CONSTRAINT DF_jobs_Languages_CreatedAt DEFAULT (GETDATE())
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_jobs_Languages_User_Name' AND object_id = OBJECT_ID('jobs.Languages'))
    CREATE UNIQUE INDEX UQ_jobs_Languages_User_Name ON jobs.Languages(UserId, Name);
GO

IF OBJECT_ID('jobs.Projects') IS NULL
CREATE TABLE jobs.Projects
(
    ProjectId   INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_jobs_Projects PRIMARY KEY,
    UserId      INT            NOT NULL,
    Title       NVARCHAR(200)  NOT NULL,
    Role        NVARCHAR(200)  NOT NULL CONSTRAINT DF_jobs_Projects_Role DEFAULT (''),
    StartMonth  DATE           NULL,
    EndMonth    DATE           NULL,
    Description NVARCHAR(2000) NOT NULL CONSTRAINT DF_jobs_Projects_Description DEFAULT (''),
    Url         NVARCHAR(400)  NOT NULL CONSTRAINT DF_jobs_Projects_Url DEFAULT ('')
                CONSTRAINT CK_jobs_Projects_Url CHECK (Url = '' OR Url LIKE 'https://%'),
    CreatedAt   DATETIME       NOT NULL CONSTRAINT DF_jobs_Projects_CreatedAt DEFAULT (GETDATE())
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_jobs_Projects_User' AND object_id = OBJECT_ID('jobs.Projects'))
    CREATE INDEX IX_jobs_Projects_User ON jobs.Projects(UserId);
GO

IF OBJECT_ID('jobs.Achievements') IS NULL
CREATE TABLE jobs.Achievements
(
    AchievementId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_jobs_Achievements PRIMARY KEY,
    UserId        INT           NOT NULL,
    Title         NVARCHAR(200) NOT NULL,
    [Year]        SMALLINT      NULL,
    Description   NVARCHAR(500) NOT NULL CONSTRAINT DF_jobs_Achievements_Description DEFAULT (''),
    CreatedAt     DATETIME      NOT NULL CONSTRAINT DF_jobs_Achievements_CreatedAt DEFAULT (GETDATE())
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_jobs_Achievements_User' AND object_id = OBJECT_ID('jobs.Achievements'))
    CREATE INDEX IX_jobs_Achievements_User ON jobs.Achievements(UserId);
GO

IF OBJECT_ID('jobs.PersonalDetails') IS NULL
CREATE TABLE jobs.PersonalDetails
(
    UserId        INT           NOT NULL CONSTRAINT PK_jobs_PersonalDetails PRIMARY KEY,
    Gender        NVARCHAR(20)  NOT NULL CONSTRAINT DF_jobs_PersonalDetails_Gender DEFAULT ('')
                  CONSTRAINT CK_jobs_PersonalDetails_Gender CHECK (Gender IN ('', 'Male', 'Female', 'Other', 'Prefer not to say')),
    MaritalStatus NVARCHAR(20)  NOT NULL CONSTRAINT DF_jobs_PersonalDetails_Marital DEFAULT ('')
                  CONSTRAINT CK_jobs_PersonalDetails_Marital CHECK (MaritalStatus IN ('', 'Single', 'Married', 'Other', 'Prefer not to say')),
    Nationality   NVARCHAR(60)  NOT NULL CONSTRAINT DF_jobs_PersonalDetails_Nationality DEFAULT (''),
    Address       NVARCHAR(300) NOT NULL CONSTRAINT DF_jobs_PersonalDetails_Address DEFAULT (''),
    UpdatedAt     DATETIME      NOT NULL CONSTRAINT DF_jobs_PersonalDetails_UpdatedAt DEFAULT (GETDATE())
);
GO

IF COL_LENGTH('jobs.Education', 'Grade') IS NULL
    ALTER TABLE jobs.Education ADD Grade NVARCHAR(20) NULL;
GO

/* ── reading ───────────────────────────────────────────────────────────────── */

/* Five result sets for the person's own page: languages, projects, achievements,
   personal details (0 or 1 row), the grades of the education rows. */
CREATE OR ALTER PROCEDURE jobs.sp_ResumeExtras_Get
    @UserId INT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT l.Name, l.Level
    FROM jobs.Languages l
    WHERE l.UserId = @UserId
    ORDER BY l.SortOrder, l.LanguageId;

    -- newest first, as experience: a running project before the ended ones
    SELECT p.ProjectId, p.Title, p.Role, p.StartMonth, p.EndMonth, p.Description, p.Url
    FROM jobs.Projects p
    WHERE p.UserId = @UserId
    ORDER BY CASE WHEN p.StartMonth IS NOT NULL AND p.EndMonth IS NULL THEN 0 ELSE 1 END,
             ISNULL(p.EndMonth, p.StartMonth) DESC, p.StartMonth DESC, p.ProjectId DESC;

    SELECT a.AchievementId, a.Title, a.[Year], a.Description
    FROM jobs.Achievements a
    WHERE a.UserId = @UserId
    ORDER BY ISNULL(a.[Year], 0) DESC, a.AchievementId DESC;

    SELECT d.Gender, d.MaritalStatus, d.Nationality, d.Address
    FROM jobs.PersonalDetails d
    WHERE d.UserId = @UserId;

    SELECT e.EducationId, e.Grade
    FROM jobs.Education e
    WHERE e.UserId = @UserId AND ISNULL(e.Grade, '') <> '';
END
GO

/* ── languages ─────────────────────────────────────────────────────────────── */

/* Replaces the languages. @Languages is a JSON array of { "name": ..., "level": ... };
   a blank or repeated name is left out, an unknown level is refused, at most 10 are kept. */
CREATE OR ALTER PROCEDURE jobs.sp_Language_Save
    @UserId    INT,
    @Languages NVARCHAR(MAX) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Languages = ISNULL(NULLIF(LTRIM(RTRIM(@Languages)), ''), '[]');

    IF @UserId IS NULL OR @UserId = 0
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Not found' AS Message; RETURN;
    END

    IF ISJSON(@Languages) = 0
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Could not save. Please try again' AS Message; RETURN;
    END

    DECLARE @Rows TABLE (Name NVARCHAR(50) NOT NULL, Level NVARCHAR(15) NOT NULL, Ord INT NOT NULL);
    INSERT INTO @Rows (Name, Level, Ord)
    SELECT LEFT(LTRIM(RTRIM(ISNULL(j.name, ''))), 50), LTRIM(RTRIM(ISNULL(j.level, ''))), CAST(j.ord AS INT)
    FROM (SELECT o.[key] AS ord, JSON_VALUE(o.value, '$.name') AS name, JSON_VALUE(o.value, '$.level') AS level
          FROM OPENJSON(@Languages) o WHERE o.type = 5) j;

    DELETE FROM @Rows WHERE Name = '';

    IF EXISTS (SELECT 1 FROM @Rows WHERE Level NOT IN ('Native', 'Fluent', 'Intermediate', 'Basic'))
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Choose a level for every language' AS Message; RETURN;
    END

    BEGIN TRANSACTION;

    DELETE FROM jobs.Languages WHERE UserId = @UserId;

    INSERT INTO jobs.Languages (UserId, Name, Level, SortOrder)
    SELECT TOP (10) @UserId, r.Name, MIN(r.Level), MIN(r.Ord)
    FROM @Rows r
    GROUP BY r.Name
    ORDER BY MIN(r.Ord);

    COMMIT TRANSACTION;

    SELECT CAST(1 AS INT) AS Success, 'Languages saved' AS Message;
END
GO

/* ── projects ──────────────────────────────────────────────────────────────── */

CREATE OR ALTER PROCEDURE jobs.sp_Project_Save
    @UserId      INT,
    @ProjectId   INT,
    @Title       NVARCHAR(200),
    @Role        NVARCHAR(200) = NULL,
    @StartMonth  DATE = NULL,
    @EndMonth    DATE = NULL,
    @Description NVARCHAR(2000) = NULL,
    @Url         NVARCHAR(400) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    SET @ProjectId   = ISNULL(@ProjectId, 0);
    SET @Title       = LTRIM(RTRIM(ISNULL(@Title, '')));
    SET @Role        = LTRIM(RTRIM(ISNULL(@Role, '')));
    SET @Description = LTRIM(RTRIM(ISNULL(@Description, '')));
    SET @Url         = LTRIM(RTRIM(ISNULL(@Url, '')));

    IF @UserId IS NULL OR @UserId = 0 OR @Title = ''
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Enter the title of the project' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END
    IF @Url <> '' AND @Url NOT LIKE 'https://%'
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'The link must start with https://' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF @ProjectId = 0
    BEGIN
        IF (SELECT COUNT(*) FROM jobs.Projects WHERE UserId = @UserId) >= 20
        BEGIN
            SELECT CAST(0 AS INT) AS Success, 'You can keep up to 20 projects. Remove one first' AS Message, CAST(0 AS INT) AS Id; RETURN;
        END

        INSERT INTO jobs.Projects (UserId, Title, Role, StartMonth, EndMonth, Description, Url)
        VALUES (@UserId, @Title, @Role, @StartMonth, @EndMonth, @Description, @Url);

        SELECT CAST(1 AS INT) AS Success, 'Project added' AS Message, CAST(SCOPE_IDENTITY() AS INT) AS Id; RETURN;
    END

    UPDATE jobs.Projects
    SET Title = @Title, Role = @Role, StartMonth = @StartMonth, EndMonth = @EndMonth, Description = @Description, Url = @Url
    WHERE ProjectId = @ProjectId AND UserId = @UserId;

    IF @@ROWCOUNT = 0
        SELECT CAST(0 AS INT) AS Success, 'Not found' AS Message, CAST(0 AS INT) AS Id;
    ELSE
        SELECT CAST(1 AS INT) AS Success, 'Project saved' AS Message, @ProjectId AS Id;
END
GO

CREATE OR ALTER PROCEDURE jobs.sp_Project_Delete
    @UserId    INT,
    @ProjectId INT
AS
BEGIN
    SET NOCOUNT ON;

    DELETE FROM jobs.Projects WHERE ProjectId = @ProjectId AND UserId = @UserId;

    IF @@ROWCOUNT = 0
        SELECT CAST(0 AS INT) AS Success, 'Not found' AS Message;
    ELSE
        SELECT CAST(1 AS INT) AS Success, 'Project removed' AS Message;
END
GO

/* ── achievements ──────────────────────────────────────────────────────────── */

CREATE OR ALTER PROCEDURE jobs.sp_Achievement_Save
    @UserId        INT,
    @AchievementId INT,
    @Title         NVARCHAR(200),
    @Year          SMALLINT = NULL,
    @Description   NVARCHAR(500) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    SET @AchievementId = ISNULL(@AchievementId, 0);
    SET @Title         = LTRIM(RTRIM(ISNULL(@Title, '')));
    SET @Description   = LTRIM(RTRIM(ISNULL(@Description, '')));

    IF @UserId IS NULL OR @UserId = 0 OR @Title = ''
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Enter the achievement or award' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF @AchievementId = 0
    BEGIN
        IF (SELECT COUNT(*) FROM jobs.Achievements WHERE UserId = @UserId) >= 20
        BEGIN
            SELECT CAST(0 AS INT) AS Success, 'You can keep up to 20 achievements. Remove one first' AS Message, CAST(0 AS INT) AS Id; RETURN;
        END

        INSERT INTO jobs.Achievements (UserId, Title, [Year], Description)
        VALUES (@UserId, @Title, @Year, @Description);

        SELECT CAST(1 AS INT) AS Success, 'Achievement added' AS Message, CAST(SCOPE_IDENTITY() AS INT) AS Id; RETURN;
    END

    UPDATE jobs.Achievements
    SET Title = @Title, [Year] = @Year, Description = @Description
    WHERE AchievementId = @AchievementId AND UserId = @UserId;

    IF @@ROWCOUNT = 0
        SELECT CAST(0 AS INT) AS Success, 'Not found' AS Message, CAST(0 AS INT) AS Id;
    ELSE
        SELECT CAST(1 AS INT) AS Success, 'Achievement saved' AS Message, @AchievementId AS Id;
END
GO

CREATE OR ALTER PROCEDURE jobs.sp_Achievement_Delete
    @UserId        INT,
    @AchievementId INT
AS
BEGIN
    SET NOCOUNT ON;

    DELETE FROM jobs.Achievements WHERE AchievementId = @AchievementId AND UserId = @UserId;

    IF @@ROWCOUNT = 0
        SELECT CAST(0 AS INT) AS Success, 'Not found' AS Message;
    ELSE
        SELECT CAST(1 AS INT) AS Success, 'Achievement removed' AS Message;
END
GO

/* ── personal details ──────────────────────────────────────────────────────── */

CREATE OR ALTER PROCEDURE jobs.sp_PersonalDetails_Save
    @UserId        INT,
    @Gender        NVARCHAR(20) = NULL,
    @MaritalStatus NVARCHAR(20) = NULL,
    @Nationality   NVARCHAR(60) = NULL,
    @Address       NVARCHAR(300) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    SET @Gender        = LTRIM(RTRIM(ISNULL(@Gender, '')));
    SET @MaritalStatus = LTRIM(RTRIM(ISNULL(@MaritalStatus, '')));
    SET @Nationality   = LTRIM(RTRIM(ISNULL(@Nationality, '')));
    SET @Address       = LTRIM(RTRIM(ISNULL(@Address, '')));

    IF @UserId IS NULL OR @UserId = 0
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Not found' AS Message; RETURN;
    END
    IF @Gender NOT IN ('', 'Male', 'Female', 'Other', 'Prefer not to say')
       OR @MaritalStatus NOT IN ('', 'Single', 'Married', 'Other', 'Prefer not to say')
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Choose a value from the list' AS Message; RETURN;
    END

    UPDATE jobs.PersonalDetails
    SET Gender = @Gender, MaritalStatus = @MaritalStatus, Nationality = @Nationality, Address = @Address, UpdatedAt = GETDATE()
    WHERE UserId = @UserId;

    IF @@ROWCOUNT = 0
        INSERT INTO jobs.PersonalDetails (UserId, Gender, MaritalStatus, Nationality, Address)
        VALUES (@UserId, @Gender, @MaritalStatus, @Nationality, @Address);

    SELECT CAST(1 AS INT) AS Success, 'Personal details saved' AS Message;
END
GO

/* ── the grade of an education row ─────────────────────────────────────────── */

CREATE OR ALTER PROCEDURE jobs.sp_Education_SetGrade
    @UserId      INT,
    @EducationId INT,
    @Grade       NVARCHAR(20) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    UPDATE jobs.Education
    SET Grade = NULLIF(LTRIM(RTRIM(ISNULL(@Grade, ''))), '')
    WHERE EducationId = @EducationId AND UserId = @UserId;

    IF @@ROWCOUNT = 0
        SELECT CAST(0 AS INT) AS Success, 'Not found' AS Message;
    ELSE
        SELECT CAST(1 AS INT) AS Success, 'Grade saved' AS Message;
END
GO
