/* =============================================================================
   MainDB · 56 · Onboarding checklist
   -----------------------------------------------------------------------------
   SaaS plan, Phase 7 (docs/SaaS-Platform-Plan.md): the onboarding checklist.

   ADDS
     CompanyOnboarding   the getting-started steps of a company, worked out from its own data
                         (never ticked by hand): logo and details, first branch, a second user
                         or an invitation, a product or a technician, the first job or sales
                         order; when it was last read, when it was finished or hidden
     procedures          the companies to read now, save what was read, one company's
                         checklist, hide it, and the trials with their progress (dashboard)

   The company database is read by the API (OnboardingWorker every hour, and when an
   administrator opens the app); the main-database steps are read here.

   LIVE CLIENTS: an administrator sees a small "Getting started" strip until the steps are done
   or the strip is hidden. Companies older than 120 days that are not on a trial are not read.

   Run in the SaaS main database AFTER 55_Support_Access.sql. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.SupportAccessGrants') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 55_Support_Access.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Table
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('dbo.CompanyOnboarding') IS NULL
CREATE TABLE dbo.CompanyOnboarding
(
    CompanyId       INT            NOT NULL CONSTRAINT PK_CompanyOnboarding PRIMARY KEY
                                   CONSTRAINT FK_CompanyOnboarding_Company REFERENCES dbo.Companies(CompanyId),
    HasLogo         BIT            NOT NULL CONSTRAINT DF_CompanyOnboarding_Logo DEFAULT (0),
    HasDetails      BIT            NOT NULL CONSTRAINT DF_CompanyOnboarding_Details DEFAULT (0),
    HasBranch       BIT            NOT NULL CONSTRAINT DF_CompanyOnboarding_Branch DEFAULT (0),
    HasUser         BIT            NOT NULL CONSTRAINT DF_CompanyOnboarding_User DEFAULT (0),
    HasCatalogue    BIT            NOT NULL CONSTRAINT DF_CompanyOnboarding_Catalogue DEFAULT (0),
    HasFirstWork    BIT            NOT NULL CONSTRAINT DF_CompanyOnboarding_Work DEFAULT (0),
    StepsDone       TINYINT        NOT NULL CONSTRAINT DF_CompanyOnboarding_Steps DEFAULT (0),
    CheckedAt       DATETIME2(0)   NULL,
    ReadError       NVARCHAR(300)  NULL,
    CompletedAt     DATETIME2(0)   NULL,
    DismissedAt     DATETIME2(0)   NULL,
    DismissedBy     INT            NULL CONSTRAINT FK_CompanyOnboarding_DismissedBy REFERENCES dbo.Users(UserId)
);
GO

/* -----------------------------------------------------------------------------
   2. Procedures
   ----------------------------------------------------------------------------- */

/* The steps read from the main database: details (address, city and phone) and a second
   active member or an invitation waiting. */
CREATE OR ALTER FUNCTION dbo.fn_Onboarding_MainSteps(@CompanyId INT)
RETURNS TABLE
AS
RETURN
    SELECT CAST(CASE WHEN NULLIF(LTRIM(RTRIM(c.Address)), N'') IS NOT NULL AND NULLIF(LTRIM(RTRIM(c.City)), N'') IS NOT NULL
                          AND NULLIF(LTRIM(RTRIM(c.PhoneNumber)), N'') IS NOT NULL THEN 1 ELSE 0 END AS BIT) AS HasDetails,
           CAST(CASE WHEN (SELECT COUNT(*) FROM dbo.CompanyUsers cu WHERE cu.CompanyId = c.CompanyId AND cu.IsActive = 1) >= 2
                       OR EXISTS (SELECT 1 FROM dbo.Invitations i WHERE i.CompanyId = c.CompanyId AND i.Status = 'Pending')
                     THEN 1 ELSE 0 END AS BIT) AS HasUser
    FROM dbo.Companies c
    WHERE c.CompanyId = @CompanyId;
GO

/* The companies whose database should be read now (not read for 6 hours, not finished): a trial,
   or made in the last 120 days. @CompanyId = one company now, whatever its last read. */
CREATE OR ALTER PROCEDURE dbo.sp_Onboarding_Due
    @Take      INT = 50,
    @CompanyId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SELECT TOP (@Take) c.CompanyId, c.CompanyCode, c.ServerName, c.DatabaseName, c.DbUser, c.DbPasswordEnc, c.ExtraOptions
    FROM dbo.Companies c
    JOIN dbo.fn_DbScript_TargetCompanies() tc ON tc.CompanyId = c.CompanyId
    LEFT JOIN dbo.CompanyOnboarding o ON o.CompanyId = c.CompanyId
    WHERE (@CompanyId IS NOT NULL AND c.CompanyId = @CompanyId)
       OR (@CompanyId IS NULL
           AND o.CompletedAt IS NULL
           AND (o.CheckedAt IS NULL OR o.CheckedAt < DATEADD(HOUR, -6, @Now))
           AND (c.CreatedAt > DATEADD(DAY, -120, @Now)
                OR EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s WHERE s.CompanyId = c.CompanyId AND s.State = N'Trial')))
    ORDER BY o.CheckedAt, c.CompanyId;
END
GO

/* Saves what was read from the company database (NULL = could not be read: the steps read before
   stay) and the main-database steps; finished when every step is done. */
CREATE OR ALTER PROCEDURE dbo.sp_Onboarding_Save
    @CompanyId    INT,
    @HasLogo      BIT = NULL,
    @HasBranch    BIT = NULL,
    @HasCatalogue BIT = NULL,
    @HasFirstWork BIT = NULL,
    @Error        NVARCHAR(300) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    IF NOT EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyId = @CompanyId) RETURN;
    IF NOT EXISTS (SELECT 1 FROM dbo.CompanyOnboarding WHERE CompanyId = @CompanyId)
        INSERT INTO dbo.CompanyOnboarding (CompanyId) VALUES (@CompanyId);

    UPDATE o
    SET HasLogo      = ISNULL(@HasLogo, o.HasLogo),
        HasBranch    = ISNULL(@HasBranch, o.HasBranch),
        HasCatalogue = ISNULL(@HasCatalogue, o.HasCatalogue),
        HasFirstWork = ISNULL(@HasFirstWork, o.HasFirstWork),
        HasDetails   = m.HasDetails,
        HasUser      = m.HasUser,
        CheckedAt    = @Now,
        ReadError    = LEFT(@Error, 300)
    FROM dbo.CompanyOnboarding o
    CROSS APPLY dbo.fn_Onboarding_MainSteps(o.CompanyId) m
    WHERE o.CompanyId = @CompanyId;

    -- five steps: logo and details count as one
    UPDATE dbo.CompanyOnboarding
    SET StepsDone = CAST(CASE WHEN HasLogo = 1 AND HasDetails = 1 THEN 1 ELSE 0 END + HasBranch + HasUser + HasCatalogue + HasFirstWork AS TINYINT)
    WHERE CompanyId = @CompanyId;
    UPDATE dbo.CompanyOnboarding SET CompletedAt = @Now
    WHERE CompanyId = @CompanyId AND StepsDone = 5 AND CompletedAt IS NULL;
END
GO

/* One company's checklist (the main-database steps as they are now). */
CREATE OR ALTER PROCEDURE dbo.sp_Onboarding_Get
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.CompanyId, ISNULL(o.HasLogo, 0) AS HasLogo, m.HasDetails, ISNULL(o.HasBranch, 0) AS HasBranch, m.HasUser,
           ISNULL(o.HasCatalogue, 0) AS HasCatalogue, ISNULL(o.HasFirstWork, 0) AS HasFirstWork,
           o.CheckedAt, o.ReadError, o.CompletedAt, o.DismissedAt
    FROM dbo.Companies c
    CROSS APPLY dbo.fn_Onboarding_MainSteps(c.CompanyId) m
    LEFT JOIN dbo.CompanyOnboarding o ON o.CompanyId = c.CompanyId
    WHERE c.CompanyId = @CompanyId;
END
GO

/* An administrator hides the strip (the platform still sees the progress). */
CREATE OR ALTER PROCEDURE dbo.sp_Onboarding_Dismiss
    @CompanyId INT,
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.CompanyOnboarding WHERE CompanyId = @CompanyId)
        INSERT INTO dbo.CompanyOnboarding (CompanyId) VALUES (@CompanyId);
    UPDATE dbo.CompanyOnboarding SET DismissedAt = DATEADD(MINUTE, 330, GETUTCDATE()), DismissedBy = @UserId
    WHERE CompanyId = @CompanyId AND DismissedAt IS NULL;
    SELECT CAST(1 AS INT) AS Success, N'Hidden. It stays under Help.' AS Message;
END
GO

/* The companies on a trial with their getting-started progress (platform dashboard): the least
   advanced and the trials ending first on top. */
CREATE OR ALTER PROCEDURE dbo.sp_Onboarding_Trials
    @PartnerId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.CompanyId, c.CompanyName, c.CompanyCode, c.CreatedAt, p.PartnerName,
           t.TrialEndsOn, ISNULL(o.StepsDone, 0) AS StepsDone,
           CAST(CASE WHEN ISNULL(o.HasLogo, 0) = 1 AND ISNULL(o.HasDetails, 0) = 1 THEN 1 ELSE 0 END AS BIT) AS LogoAndDetails,
           ISNULL(o.HasBranch, 0) AS HasBranch, ISNULL(o.HasUser, 0) AS HasUser,
           ISNULL(o.HasCatalogue, 0) AS HasCatalogue, ISNULL(o.HasFirstWork, 0) AS HasFirstWork,
           o.CheckedAt, o.ReadError, c.LastActivityAt
    FROM dbo.Companies c
    CROSS APPLY (SELECT MIN(s.TrialEndsOn) AS TrialEndsOn FROM dbo.CompanySubscriptions s
                 WHERE s.CompanyId = c.CompanyId AND s.State = N'Trial') t
    LEFT JOIN dbo.CompanyOnboarding o ON o.CompanyId = c.CompanyId
    LEFT JOIN dbo.SalesPartners p ON p.PartnerId = c.PartnerId
    WHERE t.TrialEndsOn IS NOT NULL
      AND ISNULL(c.Status, N'Active') NOT IN (N'Deleting', N'Deleted')
      AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
    ORDER BY ISNULL(o.StepsDone, 0), t.TrialEndsOn, c.CompanyName;
END
GO

PRINT 'MainDB 56: onboarding checklist ready.';
GO
