/* =============================================================================
   ProjectDB (company database) · 69 · Finance: salesmen (page 6)
   -----------------------------------------------------------------------------
   Salesmen of each branch, picked on sales vouchers (built with the vouchers) and used in
   salesman-wise reports. A salesman may be linked to an ERP staff user (dbo.Users, not a
   customer login): that user's sales vouchers then fill in the salesman by themselves.
   Targets and commission come later.

     fin.Salesman   name unique per branch, optional code (unique per branch), mobile,
                    e-mail, optional staff user (one salesman per user per branch)

     fin.sp_Salesman_List, fin.sp_Salesman_Save, fin.sp_Salesman_Users

   Runs AFTER 62_Finance_Foundation.sql. Run in EACH company database (select it in SSMS
   first; no USE on purpose). SAFE TO RE-RUN: only adds. No data is seeded.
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
ELSE IF OBJECT_ID('fin.MasterAudit') IS NULL OR OBJECT_ID('dbo.Locations') IS NULL OR OBJECT_ID('dbo.Users') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no Finance foundation yet. Run 62_Finance_Foundation.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Table
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.Salesman') IS NULL
CREATE TABLE fin.Salesman
(
    SalesmanId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_Salesman PRIMARY KEY,
    CompanyId  INT           NOT NULL,
    LocationId INT           NOT NULL,                -- the branch (dbo.Locations)
    Name       NVARCHAR(60)  NOT NULL,
    Code       NVARCHAR(10)  NULL,                    -- short name on reports; unique per branch when given
    Mobile     VARCHAR(10)   NULL,
    Email      NVARCHAR(120) NULL,
    UserId     INT           NULL,                    -- dbo.Users (staff); one salesman per user per branch
    IsActive   BIT           NOT NULL CONSTRAINT DF_fin_Salesman_Active DEFAULT (1),
    CreatedBy  INT           NULL,
    CreatedAt  DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_Salesman_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy INT           NULL,
    ModifiedAt DATETIME2(0)  NULL,
    RowVer     ROWVERSION    NOT NULL,
    CONSTRAINT UX_fin_Salesman_Name UNIQUE (CompanyId, LocationId, Name),
    CONSTRAINT CK_fin_Salesman_Mobile CHECK (Mobile IS NULL OR (LEN(Mobile) = 10 AND Mobile NOT LIKE '%[^0-9]%'))
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_Salesman_Code' AND object_id = OBJECT_ID('fin.Salesman'))
    CREATE UNIQUE INDEX UX_fin_Salesman_Code ON fin.Salesman (CompanyId, LocationId, Code) WHERE Code IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_Salesman_User' AND object_id = OBJECT_ID('fin.Salesman'))
    CREATE UNIQUE INDEX UX_fin_Salesman_User ON fin.Salesman (CompanyId, LocationId, UserId) WHERE UserId IS NOT NULL;
GO

/* -----------------------------------------------------------------------------
   2. List, users for the picker, save
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Salesman_List
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT s.SalesmanId, s.LocationId, l.LocationName, s.Name, s.Code, s.Mobile, s.Email, s.UserId, u.FullName AS UserName,
           s.IsActive, CONVERT(BIGINT, s.RowVer) AS Version
    FROM fin.Salesman s
    JOIN dbo.Locations l ON l.LocationId = s.LocationId AND l.CompanyId = s.CompanyId
    LEFT JOIN dbo.Users u ON u.UserId = s.UserId
    WHERE s.CompanyId = @CompanyId
    ORDER BY l.LocationName, s.Name;
END
GO

/* the tenant's active staff users (never a customer login) */
CREATE OR ALTER PROCEDURE fin.sp_Salesman_Users
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT u.UserId, u.FullName, u.Email
    FROM dbo.Users u
    WHERE u.CompanyId = @CompanyId AND ISNULL(u.IsActive, 1) = 1 AND ISNULL(u.UserType, N'') <> N'Customer'
    ORDER BY u.FullName;
END
GO

/* create (@SalesmanId = 0) or alter. @Version: the copy the user edited; a save on an older copy is refused. */
CREATE OR ALTER PROCEDURE fin.sp_Salesman_Save
    @CompanyId  INT,
    @SalesmanId INT = 0,
    @Version    BIGINT = NULL,
    @LocationId INT,
    @Name       NVARCHAR(60),
    @Code       NVARCHAR(10) = NULL,
    @Mobile     VARCHAR(10) = NULL,
    @Email      NVARCHAR(120) = NULL,
    @LinkUserId INT = NULL,
    @IsActive   BIT = 1,
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Name = LTRIM(RTRIM(@Name));
    SET @Code = NULLIF(UPPER(LTRIM(RTRIM(@Code))), N'');
    SET @Mobile = NULLIF(LTRIM(RTRIM(@Mobile)), '');
    SET @Email = NULLIF(LTRIM(RTRIM(@Email)), N'');
    DECLARE @Branch NVARCHAR(150) = (SELECT LocationName FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId);
    DECLARE @Taken NVARCHAR(60);

    IF @Branch IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Branch not found.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM fin.Salesman WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND Name = @Name AND SalesmanId <> @SalesmanId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'"' + @Name + N'" is already a salesman in ' + @Branch + N'.' AS Message, 0 AS Id; RETURN; END
    IF @Code IS NOT NULL AND EXISTS (SELECT 1 FROM fin.Salesman WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND Code = @Code AND SalesmanId <> @SalesmanId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Code "' + @Code + N'" is already used in ' + @Branch + N'.' AS Message, 0 AS Id; RETURN; END
    IF @Mobile IS NOT NULL AND (LEN(@Mobile) <> 10 OR @Mobile LIKE '%[^0-9]%')
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Enter a 10-digit mobile number.' AS Message, 0 AS Id; RETURN; END
    IF @LinkUserId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.Users WHERE UserId = @LinkUserId AND CompanyId = @CompanyId AND ISNULL(UserType, N'') <> N'Customer')
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose one of the staff users.' AS Message, 0 AS Id; RETURN; END
    SELECT @Taken = Name FROM fin.Salesman
    WHERE @LinkUserId IS NOT NULL AND CompanyId = @CompanyId AND LocationId = @LocationId AND UserId = @LinkUserId AND SalesmanId <> @SalesmanId;
    IF @Taken IS NOT NULL
    BEGIN
        SELECT CAST(0 AS BIT) AS Success,
               (SELECT FullName FROM dbo.Users WHERE UserId = @LinkUserId) + N' is already linked to ' + @Taken + N' in ' + @Branch + N'.' AS Message, 0 AS Id;
        RETURN;
    END

    IF @SalesmanId = 0
    BEGIN
        INSERT INTO fin.Salesman (CompanyId, LocationId, Name, Code, Mobile, Email, UserId, IsActive, CreatedBy)
        VALUES (@CompanyId, @LocationId, @Name, @Code, @Mobile, @Email, @LinkUserId, 1, @UserId);
        SELECT CAST(1 AS BIT) AS Success, N'Salesman added.' AS Message, CAST(SCOPE_IDENTITY() AS INT) AS Id;
        RETURN;
    END

    DECLARE @OldVersion BIGINT, @OldLocation INT;
    SELECT @OldVersion = CONVERT(BIGINT, RowVer), @OldLocation = LocationId
    FROM fin.Salesman WHERE SalesmanId = @SalesmanId AND CompanyId = @CompanyId;
    IF @OldLocation IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Salesman not found.' AS Message, 0 AS Id; RETURN; END
    IF @Version IS NULL OR @Version <> @OldVersion
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'This salesman was changed by someone else. Open it again.' AS Message, 0 AS Id; RETURN; END
    IF @OldLocation <> @LocationId
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'A salesman stays in the branch.' AS Message, 0 AS Id; RETURN; END

    UPDATE fin.Salesman
    SET Name = @Name, Code = @Code, Mobile = @Mobile, Email = @Email, UserId = @LinkUserId, IsActive = @IsActive,
        ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE SalesmanId = @SalesmanId AND CompanyId = @CompanyId;
    SELECT CAST(1 AS BIT) AS Success, N'Salesman saved.' AS Message, @SalesmanId AS Id;
END
GO

PRINT 'Finance salesmen (page 6) are in place.';
GO
