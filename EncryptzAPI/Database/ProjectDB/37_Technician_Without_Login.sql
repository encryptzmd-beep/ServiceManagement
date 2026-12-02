/* =============================================================================
   ProjectDB (company database) · A technician without a login (no email)
   -----------------------------------------------------------------------------
   A technician is normally a MainDB user (signs in with an email) mirrored here by
   sp_Tenant_SyncUsers. One added WITHOUT an email has no MainDB user and cannot sign
   in: the back office assigns jobs to them, updates the job status and uploads the
   photos for them. They live only in this database:

     dbo.Users          MainUserId NULL, Email NULL, the mobile number (unique here)
     dbo.Technicians    + WithoutLogin = 1 (tells them from the legacy unlinked rows,
                          which the Technicians page keeps hiding)
     dbo.TechnicianProfiles  an EMP- code like the synced ones

   The sync never switches them off: it only touches rows linked to MainDB. If the
   person is later invited from MainDB with the SAME mobile number, the sync links
   this row to that user (history kept) and they can sign in from then on.

   CHANGES
     dbo.Technicians                     + WithoutLogin BIT NOT NULL DEFAULT 0
     dbo.sp_Technician_CreateWithoutLogin  new
     dbo.sp_Technician_GetAll            copied from 04_MainDb_User_Sync.sql: also lists the
                                         technicians without a login, + HasLogin, search by mobile

   Runs AFTER 36_Despatch_Driver_Phone.sql. Run in EACH company database (select it in
   SSMS first; no USE on purpose). New company databases created by the API get it
   automatically. No data is changed. SAFE TO RE-RUN.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

DECLARE @problem NVARCHAR(400);
IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
    SET @problem = 'You are connected to [' + DB_NAME() + ']. Select the company database first.';
ELSE IF OBJECT_ID('dbo.Locations') IS NULL OR OBJECT_ID('dbo.Technicians') IS NULL OR OBJECT_ID('dbo.TechnicianProfiles') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with technicians.';
ELSE IF COL_LENGTH('dbo.Users', 'MainUserId') IS NULL
    SET @problem = 'Run 04_MainDb_User_Sync.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF COL_LENGTH('dbo.Technicians', 'WithoutLogin') IS NULL
    ALTER TABLE dbo.Technicians ADD WithoutLogin BIT NOT NULL CONSTRAINT DF_Technicians_WithoutLogin DEFAULT (0);
GO

/* ---- CREATE a technician who has no login --------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Technician_CreateWithoutLogin
    @CompanyId            INT,
    @ProjectId            INT,
    @LocationId           INT,
    @FullName             NVARCHAR(150),
    @MobileNumber         NVARCHAR(15),
    @Specialization       NVARCHAR(100),
    @ExperienceYears      INT = 0,
    @CertificationDetails NVARCHAR(500) = NULL,
    @MaxDailyAssignments  INT = 5,
    @JoinDate             DATE = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Now DATETIME = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @FullName     = LTRIM(RTRIM(ISNULL(@FullName, '')));
    SET @MobileNumber = LTRIM(RTRIM(ISNULL(@MobileNumber, '')));

    IF @FullName = '' OR @MobileNumber = ''
    BEGIN
        SELECT -1 AS ProfileId, CAST(NULL AS VARCHAR(20)) AS EmployeeCode, 0 AS UserId,
               'Enter the name and the mobile number of the technician' AS [Message];
        RETURN;
    END

    BEGIN TRANSACTION;

    /* MobileNumber is NOT NULL + UNIQUE in dbo.Users */
    DECLARE @Taken NVARCHAR(150) =
        (SELECT TOP 1 FullName FROM dbo.Users WITH (UPDLOCK, HOLDLOCK) WHERE MobileNumber = @MobileNumber);
    IF @Taken IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT -1 AS ProfileId, CAST(NULL AS VARCHAR(20)) AS EmployeeCode, 0 AS UserId,
               'Mobile number ' + @MobileNumber + ' is already used by ' + @Taken AS [Message];
        RETURN;
    END

    DECLARE @RoleId INT = (SELECT TOP 1 RoleId FROM dbo.Roles WHERE RoleName = 'Technician' ORDER BY RoleId);
    IF @RoleId IS NULL
    BEGIN
        INSERT INTO dbo.Roles (RoleName, Description, IsActive, CompanyId, ProjectId, LocationId)
        VALUES ('Technician', 'Field technician', 1, @CompanyId, @ProjectId, @LocationId);
        SET @RoleId = SCOPE_IDENTITY();
    END

    INSERT INTO dbo.Users (MainUserId, FullName, Email, MobileNumber, PasswordHash, RoleId, IsActive,
                           CreatedAt, CompanyId, ProjectId, LocationId)
    VALUES (NULL, LEFT(@FullName, 150), NULL, @MobileNumber, NULL, @RoleId, 1,
            @Now, @CompanyId, @ProjectId, @LocationId);
    DECLARE @UserId INT = SCOPE_IDENTITY();

    INSERT INTO dbo.Technicians (UserId, Specialization, IsAvailable, IsActive, CompanyId, ProjectId, LocationId, WithoutLogin)
    VALUES (@UserId, @Specialization, 1, 1, @CompanyId, @ProjectId, @LocationId, 1);

    /* the same EMP- series as the synced technicians */
    DECLARE @LastCode INT = ISNULL((SELECT MAX(TRY_CAST(REPLACE(EmployeeCode, 'EMP-', '') AS INT))
                                    FROM dbo.TechnicianProfiles WITH (UPDLOCK, HOLDLOCK)
                                    WHERE EmployeeCode LIKE 'EMP-%'), 0);
    DECLARE @Code VARCHAR(20) = 'EMP-' + RIGHT('000' + CAST(@LastCode + 1 AS VARCHAR(10)),
                                                CASE WHEN @LastCode + 1 > 999 THEN LEN(CAST(@LastCode + 1 AS VARCHAR(10))) ELSE 3 END);

    INSERT INTO dbo.TechnicianProfiles (UserId, EmployeeCode, Specialization, ExperienceYears, CertificationDetails,
                                        MaxDailyAssignments, JoinDate, IsActive, AvailabilityStatus,
                                        CompanyId, ProjectId, LocationId)
    VALUES (@UserId, @Code, @Specialization, ISNULL(@ExperienceYears, 0), @CertificationDetails,
            ISNULL(@MaxDailyAssignments, 5), ISNULL(@JoinDate, CAST(@Now AS DATE)), 1, 1,
            @CompanyId, @ProjectId, @LocationId);
    DECLARE @ProfileId INT = SCOPE_IDENTITY();

    COMMIT TRANSACTION;

    SELECT @ProfileId AS ProfileId, @Code AS EmployeeCode, @UserId AS UserId,
           'Technician created without a login. Assign jobs to them; update the job status and upload the photos from the ticket.' AS [Message];
END
GO

/* ---- LIST: technicians of the current company + project: the MainDB users and the
        ones without a login. Legacy unlinked rows stay hidden. --------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_Technician_GetAll
    @CompanyId     INT,
    @ProjectId     INT,
    @LocationId    INT,
    @SearchTerm    NVARCHAR(100) = NULL,
    @StatusFilter  INT = NULL,
    @PageNumber    INT = 1,
    @PageSize      INT = 10,
    @SortBy        NVARCHAR(50) = 'FullName',
    @SortDir       NVARCHAR(4) = 'ASC'
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @Offset INT = (@PageNumber - 1) * @PageSize;

    SELECT
        t.TechnicianId,
        u.FullName,
        u.Email,
        u.MobileNumber,
        tp.Specialization,
        tp.AvailabilityStatus,
        tp.IsActive,
        tp.ProfileId,
        tp.EmployeeCode,
        tp.ExperienceYears,
        tp.Rating,
        tp.TotalCompletedJobs,
        tp.MaxDailyAssignments,
        tp.JoinDate,
        tp.CurrentLatitude,
        tp.CurrentLongitude,
        tp.LastLocationUpdate,
        0 AS TodayAssignments,
        0 AS ActiveComplaints,
        CAST(CASE WHEN u.MainUserId IS NULL THEN 0 ELSE 1 END AS BIT) AS HasLogin,
        COUNT(*) OVER() AS TotalCount

    FROM TechnicianProfiles tp
    INNER JOIN Users u ON tp.UserId = u.UserId
    INNER JOIN Technicians t ON t.UserId = u.UserId

    WHERE
        (u.MainUserId IS NOT NULL OR t.WithoutLogin = 1)
        AND tp.CompanyId = @CompanyId
        AND tp.ProjectId = @ProjectId
        AND (
            @SearchTerm IS NULL
            OR u.FullName LIKE '%' + @SearchTerm + '%'
            OR tp.EmployeeCode LIKE '%' + @SearchTerm + '%'
            OR tp.Specialization LIKE '%' + @SearchTerm + '%'
            OR u.MobileNumber LIKE '%' + @SearchTerm + '%'
        )
        AND (
            @StatusFilter IS NULL

            OR (@StatusFilter = 1 AND tp.IsActive = 1 AND tp.AvailabilityStatus = 1) -- Available
            OR (@StatusFilter = 2 AND tp.IsActive = 1 AND tp.AvailabilityStatus = 2) -- On Job
            OR (@StatusFilter = 3 AND tp.IsActive = 1 AND tp.AvailabilityStatus = 3) -- On Leave
            OR (@StatusFilter = 4 AND tp.IsActive = 0)                               -- Inactive
        )

    ORDER BY
        CASE WHEN @SortBy='FullName' AND @SortDir='ASC' THEN u.FullName END ASC,
        CASE WHEN @SortBy='FullName' AND @SortDir='DESC' THEN u.FullName END DESC,
        u.FullName ASC

    OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY;
END
GO

PRINT 'Technicians without a login applied.';
GO
SET NOEXEC OFF;
GO
