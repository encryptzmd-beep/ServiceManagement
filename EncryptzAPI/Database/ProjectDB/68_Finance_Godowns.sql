/* =============================================================================
   ProjectDB (company database) · 68 · Finance: godowns (page 5)
   -----------------------------------------------------------------------------
   Stock is held per branch, in godowns. Every branch has exactly one default godown
   ("Main godown", seeded) and its own "In transit" godown, where stock sent from another
   branch waits until this branch receives it (used only by branch transfers; locked).

     fin.Godown   the godowns of every branch: Main, Store, Shop, Production, Job worker
                  (with the job worker's party ledger), In transit (system)

     fin.sp_EnsureGodownDefaults   Main godown + In transit for every branch of a company, and
                                   the setting Stock.MultipleGodowns = 0 (run at the end of this
                                   script for every company and by the API when the page opens)
     fin.sp_Godown_List, fin.sp_Godown_Save

   The Finance setting Stock.MultipleGodowns (off by default) lets a tenant add godowns; while
   it is off, all stock of a branch is in its default godown and vouchers show no godown.

   Runs AFTER 63_Finance_Ledgers.sql. Run in EACH company database (select it in SSMS first;
   no USE on purpose). SAFE TO RE-RUN: only adds; a godown already there (renamed by the
   tenant) is never changed.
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
ELSE IF OBJECT_ID('fin.MasterAudit') IS NULL OR OBJECT_ID('fin.Ledger') IS NULL OR OBJECT_ID('dbo.Locations') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no Finance ledgers yet. Run 62_Finance_Foundation.sql and 63_Finance_Ledgers.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Table
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.Godown') IS NULL
CREATE TABLE fin.Godown
(
    GodownId   INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_Godown PRIMARY KEY,
    CompanyId  INT           NOT NULL,
    LocationId INT           NOT NULL,                -- the branch (dbo.Locations)
    Name       NVARCHAR(60)  NOT NULL,
    Kind       TINYINT       NOT NULL CONSTRAINT DF_fin_Godown_Kind DEFAULT (2),   -- 1 Main, 2 Store, 3 Shop, 4 Production, 5 Job worker, 9 In transit
    LedgerId   INT           NULL CONSTRAINT FK_fin_Godown_Ledger REFERENCES fin.Ledger (LedgerId),   -- job worker's party ledger
    Address    NVARCHAR(250) NULL,                    -- empty = the branch address
    IsDefault  BIT           NOT NULL CONSTRAINT DF_fin_Godown_Default DEFAULT (0),
    IsSystem   BIT           NOT NULL CONSTRAINT DF_fin_Godown_System DEFAULT (0),
    IsActive   BIT           NOT NULL CONSTRAINT DF_fin_Godown_Active DEFAULT (1),
    CreatedBy  INT           NULL,
    CreatedAt  DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_Godown_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy INT           NULL,
    ModifiedAt DATETIME2(0)  NULL,
    RowVer     ROWVERSION    NOT NULL,
    CONSTRAINT UX_fin_Godown_Name UNIQUE (CompanyId, LocationId, Name),
    CONSTRAINT CK_fin_Godown_Kind CHECK (Kind IN (1, 2, 3, 4, 5, 9)),
    CONSTRAINT CK_fin_Godown_Ledger CHECK ((Kind = 5 AND LedgerId IS NOT NULL) OR (Kind <> 5 AND LedgerId IS NULL)),
    CONSTRAINT CK_fin_Godown_DefaultActive CHECK (IsDefault = 0 OR (IsActive = 1 AND Kind <> 9))
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_Godown_Default' AND object_id = OBJECT_ID('fin.Godown'))
    CREATE UNIQUE INDEX UX_fin_Godown_Default ON fin.Godown (CompanyId, LocationId) WHERE IsDefault = 1;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_Godown_Transit' AND object_id = OBJECT_ID('fin.Godown'))
    CREATE UNIQUE INDEX UX_fin_Godown_Transit ON fin.Godown (CompanyId, LocationId) WHERE Kind = 9;
GO

/* -----------------------------------------------------------------------------
   2. Defaults: Main godown + In transit for every branch, the setting off
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_EnsureGodownDefaults
    @CompanyId INT,
    @UserId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF NOT EXISTS (SELECT 1 FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Stock.MultipleGodowns')
        INSERT INTO fin.Setting (CompanyId, LocationId, SettingKey, SettingValue, ModifiedBy)
        VALUES (@CompanyId, 0, 'Stock.MultipleGodowns', N'0', @UserId);

    /* nothing to do: the common case, one cheap read */
    IF NOT EXISTS (SELECT 1 FROM dbo.Locations l WHERE l.CompanyId = @CompanyId
                   AND (   NOT EXISTS (SELECT 1 FROM fin.Godown g WHERE g.CompanyId = @CompanyId AND g.LocationId = l.LocationId AND g.IsDefault = 1)
                        OR NOT EXISTS (SELECT 1 FROM fin.Godown g WHERE g.CompanyId = @CompanyId AND g.LocationId = l.LocationId AND g.Kind = 9)))
        RETURN;

    BEGIN TRANSACTION;

    /* a branch with no default godown: "Main godown" (an own godown of that name becomes the default) */
    UPDATE g SET IsDefault = 1, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    FROM fin.Godown g
    WHERE g.CompanyId = @CompanyId AND g.Name = N'Main godown' AND g.IsActive = 1 AND g.Kind <> 9
      AND NOT EXISTS (SELECT 1 FROM fin.Godown d WHERE d.CompanyId = @CompanyId AND d.LocationId = g.LocationId AND d.IsDefault = 1);

    INSERT INTO fin.Godown (CompanyId, LocationId, Name, Kind, IsDefault, IsSystem, CreatedBy)
    SELECT @CompanyId, l.LocationId, N'Main godown', 1, 1, 1, @UserId
    FROM dbo.Locations l
    WHERE l.CompanyId = @CompanyId
      AND NOT EXISTS (SELECT 1 FROM fin.Godown g WHERE g.CompanyId = @CompanyId AND g.LocationId = l.LocationId AND g.IsDefault = 1)
      AND NOT EXISTS (SELECT 1 FROM fin.Godown g WHERE g.CompanyId = @CompanyId AND g.LocationId = l.LocationId AND g.Name = N'Main godown');

    /* every branch: its own In transit */
    INSERT INTO fin.Godown (CompanyId, LocationId, Name, Kind, IsDefault, IsSystem, CreatedBy)
    SELECT @CompanyId, l.LocationId,
           CASE WHEN EXISTS (SELECT 1 FROM fin.Godown g WHERE g.CompanyId = @CompanyId AND g.LocationId = l.LocationId AND g.Name = N'In transit')
                THEN N'In transit (system)' ELSE N'In transit' END,
           9, 0, 1, @UserId
    FROM dbo.Locations l
    WHERE l.CompanyId = @CompanyId
      AND NOT EXISTS (SELECT 1 FROM fin.Godown g WHERE g.CompanyId = @CompanyId AND g.LocationId = l.LocationId AND g.Kind = 9);

    COMMIT TRANSACTION;
END
GO

/* -----------------------------------------------------------------------------
   3. List and save
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Godown_List
    @CompanyId  INT,
    @LocationId INT = NULL        -- NULL = every branch
AS
BEGIN
    SET NOCOUNT ON;
    SELECT g.GodownId, g.LocationId, l.LocationName, g.Name, g.Kind, g.LedgerId, ld.Name AS LedgerName, g.Address,
           g.IsDefault, g.IsSystem, g.IsActive, CONVERT(BIGINT, g.RowVer) AS Version
    FROM fin.Godown g
    JOIN dbo.Locations l ON l.LocationId = g.LocationId AND l.CompanyId = g.CompanyId
    LEFT JOIN fin.Ledger ld ON ld.LedgerId = g.LedgerId AND ld.CompanyId = g.CompanyId
    WHERE g.CompanyId = @CompanyId AND (@LocationId IS NULL OR g.LocationId = @LocationId)
    ORDER BY l.LocationName, CASE g.Kind WHEN 9 THEN 1 ELSE 0 END, g.IsDefault DESC, g.Name;
END
GO

/* create (@GodownId = 0) or alter. In transit is never created or changed by hand; the default
   godown stays active and stays the default until another godown takes the ★.
   @Version: the copy the user edited; a save on an older copy is refused. */
CREATE OR ALTER PROCEDURE fin.sp_Godown_Save
    @CompanyId  INT,
    @GodownId   INT = 0,
    @Version    BIGINT = NULL,
    @LocationId INT,
    @Name       NVARCHAR(60),
    @Kind       TINYINT,
    @LedgerId   INT = NULL,
    @Address    NVARCHAR(250) = NULL,
    @IsDefault  BIT = 0,
    @IsActive   BIT = 1,
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Name = LTRIM(RTRIM(@Name));
    SET @Address = NULLIF(LTRIM(RTRIM(@Address)), N'');
    DECLARE @Branch NVARCHAR(150) = (SELECT LocationName FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId);

    IF @Branch IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Branch not found.' AS Message, 0 AS Id; RETURN; END
    IF @Kind NOT IN (1, 2, 3, 4, 5)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose the type of godown.' AS Message, 0 AS Id; RETURN; END
    IF @Kind = 5 AND NOT EXISTS (SELECT 1 FROM fin.Ledger ld JOIN fin.AccountGroup ag ON ag.GroupId = ld.GroupId
                                 WHERE ld.LedgerId = @LedgerId AND ld.CompanyId = @CompanyId AND ag.LedgerKind = 1)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Pick the job worker''s ledger.' AS Message, 0 AS Id; RETURN; END
    IF @Kind <> 5 SET @LedgerId = NULL;
    IF @IsDefault = 1 AND @IsActive = 0
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Make another godown the default first.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM fin.Godown WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND Name = @Name AND GodownId <> @GodownId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'"' + @Name + N'" is already a godown in ' + @Branch + N'.' AS Message, 0 AS Id; RETURN; END

    IF @GodownId = 0
    BEGIN
        IF ISNULL((SELECT SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Stock.MultipleGodowns'), N'0') <> N'1'
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'Turn on Multiple godowns in Finance Settings.' AS Message, 0 AS Id; RETURN; END

        BEGIN TRANSACTION;
        IF @IsDefault = 1
            UPDATE fin.Godown SET IsDefault = 0, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND IsDefault = 1;
        INSERT INTO fin.Godown (CompanyId, LocationId, Name, Kind, LedgerId, Address, IsDefault, IsSystem, IsActive, CreatedBy)
        VALUES (@CompanyId, @LocationId, @Name, @Kind, @LedgerId, @Address, @IsDefault, 0, 1, @UserId);
        DECLARE @NewId INT = CAST(SCOPE_IDENTITY() AS INT);
        COMMIT TRANSACTION;
        SELECT CAST(1 AS BIT) AS Success, N'Godown added.' AS Message, @NewId AS Id;
        RETURN;
    END

    DECLARE @OldKind TINYINT, @OldVersion BIGINT, @OldLocation INT, @OldDefault BIT;
    SELECT @OldKind = Kind, @OldVersion = CONVERT(BIGINT, RowVer), @OldLocation = LocationId, @OldDefault = IsDefault
    FROM fin.Godown WHERE GodownId = @GodownId AND CompanyId = @CompanyId;
    IF @OldKind IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Godown not found.' AS Message, 0 AS Id; RETURN; END
    IF @Version IS NULL OR @Version <> @OldVersion
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'This godown was changed by someone else. Open it again.' AS Message, 0 AS Id; RETURN; END
    IF @OldKind = 9
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'In transit is used by branch transfers and cannot be changed.' AS Message, 0 AS Id; RETURN; END
    IF @OldLocation <> @LocationId
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'A godown stays in its branch.' AS Message, 0 AS Id; RETURN; END
    IF @OldDefault = 1 AND @IsDefault = 0
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Make another godown the default first.' AS Message, 0 AS Id; RETURN; END

    BEGIN TRANSACTION;
    IF @IsDefault = 1 AND @OldDefault = 0
        UPDATE fin.Godown SET IsDefault = 0, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND IsDefault = 1;
    UPDATE fin.Godown
    SET Name = @Name, Kind = @Kind, LedgerId = @LedgerId, Address = @Address, IsDefault = @IsDefault, IsActive = @IsActive,
        ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE GodownId = @GodownId AND CompanyId = @CompanyId;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'Godown saved.' AS Message, @GodownId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   4. Defaults for every company already in this database
   ----------------------------------------------------------------------------- */
DECLARE @c INT;
DECLARE companies CURSOR LOCAL FAST_FORWARD FOR SELECT DISTINCT CompanyId FROM dbo.Locations WHERE CompanyId > 0;
OPEN companies;
FETCH NEXT FROM companies INTO @c;
WHILE @@FETCH_STATUS = 0
BEGIN
    EXEC fin.sp_EnsureGodownDefaults @CompanyId = @c;
    FETCH NEXT FROM companies INTO @c;
END
CLOSE companies;
DEALLOCATE companies;
GO

PRINT 'Finance godowns (page 5) are in place.';
GO
