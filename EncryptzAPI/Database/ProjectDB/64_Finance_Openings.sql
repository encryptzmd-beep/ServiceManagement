/* =============================================================================
   ProjectDB (company database) · 64 · Finance: opening balances (page 3)
   -----------------------------------------------------------------------------
   What every account had on the books start date, per branch; where the ledger asks
   for it (fin.Ledger.TrackBy, script 63) per cost centre or project; and for a
   bill-wise party, bill by bill.

     fin.OpeningSplit   the cost centre / project rows of a ledger tracked by cost centre or project
     fin.OpeningBill    the open bills (and advances) of a bill-wise party on the books start

   fin.LedgerOpening (script 63) stays the branch total of a ledger. For a bill-wise party
   it is the sum of its bills, for a split ledger the sum of its split rows: written here
   (fin.sp_Opening_Recompute), never typed.

     fin.sp_Opening_List       the grid of one branch (or all), with the books start
     fin.sp_Opening_Save       typed branch totals of plain ledgers (JSON)
     fin.sp_OpeningSplit_List / fin.sp_OpeningSplit_Save
     fin.sp_OpeningBill_List  / fin.sp_OpeningBill_Save
     fin.sp_Opening_Recompute  branch total from the bills or the split rows
     fin.sp_Opening_DetailCount  bills and split rows of a ledger (the ledger form)

   Runs AFTER 63_Finance_Ledgers.sql. Run in EACH company database (select it in SSMS
   first; no USE on purpose). SAFE TO RE-RUN: only adds. Nothing is visible to users
   until Finance is switched on; live tenants have no Finance data yet.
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
ELSE IF OBJECT_ID('fin.LedgerOpening') IS NULL OR COL_LENGTH('fin.Ledger', 'TrackBy') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no Finance ledgers yet. Run 63_Finance_Ledgers.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.OpeningSplit') IS NULL
CREATE TABLE fin.OpeningSplit
(
    OpeningSplitId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_OpeningSplit PRIMARY KEY,
    CompanyId      INT           NOT NULL,
    ProjectId      INT           NOT NULL CONSTRAINT DF_fin_OpeningSplit_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId     INT           NOT NULL,                  -- the branch
    LedgerId       INT           NOT NULL CONSTRAINT FK_fin_OpeningSplit_Ledger REFERENCES fin.Ledger (LedgerId),
    CostCentreId   INT           NOT NULL CONSTRAINT FK_fin_OpeningSplit_CostCentre REFERENCES fin.CostCentre (CostCentreId),
    FinProjectId   INT           NULL CONSTRAINT FK_fin_OpeningSplit_Project REFERENCES fin.Project (FinProjectId),
    Amount         DECIMAL(18,2) NOT NULL,
    DrCr           CHAR(1)       NOT NULL,                  -- D or C
    CreatedBy      INT           NULL,
    CreatedAt      DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_OpeningSplit_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy     INT           NULL,
    ModifiedAt     DATETIME2(0)  NULL,
    RowVer         ROWVERSION,
    CONSTRAINT CK_fin_OpeningSplit_Amount CHECK (Amount > 0),
    CONSTRAINT CK_fin_OpeningSplit_DrCr CHECK (DrCr IN ('D', 'C'))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_OpeningSplit_Row' AND object_id = OBJECT_ID('fin.OpeningSplit'))
    CREATE UNIQUE INDEX UX_fin_OpeningSplit_Row ON fin.OpeningSplit (CompanyId, LedgerId, LocationId, CostCentreId, FinProjectId);
GO

IF OBJECT_ID('fin.OpeningBill') IS NULL
CREATE TABLE fin.OpeningBill
(
    OpeningBillId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_OpeningBill PRIMARY KEY,
    CompanyId     INT           NOT NULL,
    ProjectId     INT           NOT NULL CONSTRAINT DF_fin_OpeningBill_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId    INT           NOT NULL,                   -- the branch
    LedgerId      INT           NOT NULL CONSTRAINT FK_fin_OpeningBill_Ledger REFERENCES fin.Ledger (LedgerId),
    RefType       TINYINT       NOT NULL,                   -- 1 Bill, 2 Advance / on account
    BillNo        NVARCHAR(40)  NOT NULL,
    BillDate      DATE          NOT NULL,                   -- on or before the books start
    DueDate       DATE          NULL,
    CostCentreId  INT           NULL CONSTRAINT FK_fin_OpeningBill_CostCentre REFERENCES fin.CostCentre (CostCentreId),
    FinProjectId  INT           NULL CONSTRAINT FK_fin_OpeningBill_Project REFERENCES fin.Project (FinProjectId),
    Amount        DECIMAL(18,2) NOT NULL,
    DrCr          CHAR(1)       NOT NULL,                   -- D or C
    Notes         NVARCHAR(200) NULL,
    CreatedBy     INT           NULL,
    CreatedAt     DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_OpeningBill_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy    INT           NULL,
    ModifiedAt    DATETIME2(0)  NULL,
    RowVer        ROWVERSION,
    CONSTRAINT CK_fin_OpeningBill_RefType CHECK (RefType IN (1, 2)),
    CONSTRAINT CK_fin_OpeningBill_Amount CHECK (Amount > 0),
    CONSTRAINT CK_fin_OpeningBill_DrCr CHECK (DrCr IN ('D', 'C')),
    CONSTRAINT CK_fin_OpeningBill_Due CHECK (DueDate IS NULL OR DueDate >= BillDate)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_OpeningBill_No' AND object_id = OBJECT_ID('fin.OpeningBill'))
    CREATE UNIQUE INDEX UX_fin_OpeningBill_No ON fin.OpeningBill (CompanyId, LedgerId, LocationId, BillNo) WHERE RefType = 1;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_OpeningBill_Ledger' AND object_id = OBJECT_ID('fin.OpeningBill'))
    CREATE INDEX IX_fin_OpeningBill_Ledger ON fin.OpeningBill (CompanyId, LedgerId, LocationId) INCLUDE (Amount, DrCr);
GO

/* -----------------------------------------------------------------------------
   2. Procedures
   ----------------------------------------------------------------------------- */

/* the branch total of a ledger from its bills (bill-wise party) or its split rows */
CREATE OR ALTER PROCEDURE fin.sp_Opening_Recompute
    @CompanyId  INT,
    @LedgerId   INT,
    @LocationId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @BillWise BIT, @Net DECIMAL(18,2);
    SELECT @BillWise = IsBillWise FROM fin.Ledger WHERE LedgerId = @LedgerId AND CompanyId = @CompanyId;

    IF @BillWise = 1
        SELECT @Net = SUM(CASE DrCr WHEN 'D' THEN Amount ELSE -Amount END)
        FROM fin.OpeningBill WHERE CompanyId = @CompanyId AND LedgerId = @LedgerId AND LocationId = @LocationId;
    ELSE
        SELECT @Net = SUM(CASE DrCr WHEN 'D' THEN Amount ELSE -Amount END)
        FROM fin.OpeningSplit WHERE CompanyId = @CompanyId AND LedgerId = @LedgerId AND LocationId = @LocationId;

    SET @Net = ISNULL(@Net, 0);
    IF @Net = 0
        DELETE FROM fin.LedgerOpening WHERE LedgerId = @LedgerId AND LocationId = @LocationId;
    ELSE IF EXISTS (SELECT 1 FROM fin.LedgerOpening WHERE LedgerId = @LedgerId AND LocationId = @LocationId)
        UPDATE fin.LedgerOpening SET Amount = ABS(@Net), DrCr = CASE WHEN @Net > 0 THEN 'D' ELSE 'C' END
        WHERE LedgerId = @LedgerId AND LocationId = @LocationId;
    ELSE
        INSERT INTO fin.LedgerOpening (LedgerId, LocationId, CompanyId, Amount, DrCr)
        VALUES (@LedgerId, @LocationId, @CompanyId, ABS(@Net), CASE WHEN @Net > 0 THEN 'D' ELSE 'C' END);
END
GO

/* the grid: every active ledger (and an inactive one that has an opening) with its opening in
   the branch; @LocationId NULL = all branches added up. Balance Sheet order: liabilities,
   assets, then income and expenses. */
CREATE OR ALTER PROCEDURE fin.sp_Opening_List
    @CompanyId  INT,
    @LocationId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT TRY_CONVERT(DATE, (SELECT NULLIF(SettingValue, N'') FROM fin.Setting
                              WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate')) AS BooksStart;

    ;WITH o AS (
        SELECT LedgerId, SUM(CASE DrCr WHEN 'D' THEN Amount ELSE -Amount END) AS Net
        FROM fin.LedgerOpening
        WHERE CompanyId = @CompanyId AND (@LocationId IS NULL OR LocationId = @LocationId)
        GROUP BY LedgerId),
    b AS (
        SELECT LedgerId, COUNT(*) AS Bills FROM fin.OpeningBill
        WHERE CompanyId = @CompanyId AND (@LocationId IS NULL OR LocationId = @LocationId) GROUP BY LedgerId),
    s AS (
        SELECT LedgerId, COUNT(*) AS Splits FROM fin.OpeningSplit
        WHERE CompanyId = @CompanyId AND (@LocationId IS NULL OR LocationId = @LocationId) GROUP BY LedgerId)
    SELECT l.LedgerId, l.Name, l.GroupId, g.Name AS GroupName, g.Nature, g.LedgerKind, l.IsBillWise, l.TrackBy, l.CreditDays,
           l.SystemKey, l.IsActive, ABS(ISNULL(o.Net, 0)) AS Amount, CASE WHEN ISNULL(o.Net, 0) < 0 THEN 'C' ELSE 'D' END AS DrCr,
           ISNULL(b.Bills, 0) AS BillCount, ISNULL(s.Splits, 0) AS SplitCount
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    LEFT JOIN o ON o.LedgerId = l.LedgerId
    LEFT JOIN b ON b.LedgerId = l.LedgerId
    LEFT JOIN s ON s.LedgerId = l.LedgerId
    WHERE l.CompanyId = @CompanyId AND (l.IsActive = 1 OR ISNULL(o.Net, 0) <> 0)
    ORDER BY CASE g.Nature WHEN 2 THEN 1 WHEN 1 THEN 2 WHEN 3 THEN 3 ELSE 4 END, g.SortOrder, g.Name, l.Name;
END
GO

/* typed branch totals of plain ledgers: JSON [{LedgerId, Amount, DrCr}], amount 0 removes it.
   A bill-wise party, a split ledger or a stock ledger is refused: its total is computed. */
CREATE OR ALTER PROCEDURE fin.sp_Opening_Save
    @CompanyId  INT,
    @LocationId INT,
    @Rows       NVARCHAR(MAX),
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @r TABLE (LedgerId INT PRIMARY KEY, Amount DECIMAL(18,2), DrCr CHAR(1));
    INSERT INTO @r (LedgerId, Amount, DrCr)
    SELECT j.LedgerId, ISNULL(j.Amount, 0), CASE WHEN j.DrCr = 'C' THEN 'C' ELSE 'D' END
    FROM OPENJSON(@Rows) WITH (LedgerId INT, Amount DECIMAL(18,2), DrCr CHAR(1)) j;

    IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose the branch.' AS Message, 0 AS Id; RETURN; END

    IF EXISTS (SELECT 1 FROM @r r WHERE NOT EXISTS (SELECT 1 FROM fin.Ledger l WHERE l.LedgerId = r.LedgerId AND l.CompanyId = @CompanyId))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Ledger not found.' AS Message, 0 AS Id; RETURN; END

    DECLARE @locked NVARCHAR(150) = (
        SELECT TOP (1) l.Name FROM @r r JOIN fin.Ledger l ON l.LedgerId = r.LedgerId JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
        WHERE l.IsBillWise = 1 OR l.TrackBy > 0 OR g.LedgerKind = 7);
    IF @locked IS NOT NULL
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'The opening of ' + @locked + N' comes from its bills or split rows.' AS Message, 0 AS Id;
        RETURN;
    END

    BEGIN TRANSACTION;
    DELETE o FROM fin.LedgerOpening o JOIN @r r ON r.LedgerId = o.LedgerId
    WHERE o.LocationId = @LocationId AND r.Amount <= 0;

    UPDATE o SET Amount = r.Amount, DrCr = r.DrCr
    FROM fin.LedgerOpening o JOIN @r r ON r.LedgerId = o.LedgerId
    WHERE o.LocationId = @LocationId AND r.Amount > 0;

    INSERT INTO fin.LedgerOpening (LedgerId, LocationId, CompanyId, Amount, DrCr)
    SELECT r.LedgerId, @LocationId, @CompanyId, r.Amount, r.DrCr FROM @r r
    WHERE r.Amount > 0 AND NOT EXISTS (SELECT 1 FROM fin.LedgerOpening o WHERE o.LedgerId = r.LedgerId AND o.LocationId = @LocationId);
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, N'Openings saved.' AS Message, (SELECT COUNT(*) FROM @r) AS Id;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_OpeningSplit_List
    @CompanyId  INT,
    @LedgerId   INT,
    @LocationId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT s.OpeningSplitId, s.CostCentreId, c.Name AS CostCentreName, s.FinProjectId, p.Name AS ProjectName, s.Amount, s.DrCr
    FROM fin.OpeningSplit s
    JOIN fin.CostCentre c ON c.CostCentreId = s.CostCentreId
    LEFT JOIN fin.Project p ON p.FinProjectId = s.FinProjectId
    WHERE s.CompanyId = @CompanyId AND s.LedgerId = @LedgerId AND s.LocationId = @LocationId
    ORDER BY c.IsDefault DESC, c.Name, p.IsDefault DESC, p.Name;
END
GO

/* replaces the split rows of a ledger in a branch: JSON [{CostCentreId, FinProjectId, Amount, DrCr}]
   (already checked by the API); then rewrites the branch total */
CREATE OR ALTER PROCEDURE fin.sp_OpeningSplit_Save
    @CompanyId  INT,
    @LedgerId   INT,
    @LocationId INT,
    @Rows       NVARCHAR(MAX),
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @TrackBy TINYINT, @BillWise BIT;
    SELECT @TrackBy = TrackBy, @BillWise = IsBillWise FROM fin.Ledger WHERE LedgerId = @LedgerId AND CompanyId = @CompanyId;
    IF @TrackBy IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Ledger not found.' AS Message, 0 AS Id; RETURN; END
    IF @TrackBy = 0 OR @BillWise = 1
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'This ledger is not split by cost centre or project.' AS Message, 0 AS Id; RETURN; END

    DECLARE @r TABLE (CostCentreId INT, FinProjectId INT NULL, Amount DECIMAL(18,2), DrCr CHAR(1));
    INSERT INTO @r SELECT j.CostCentreId, NULLIF(j.FinProjectId, 0), j.Amount, CASE WHEN j.DrCr = 'C' THEN 'C' ELSE 'D' END
    FROM OPENJSON(@Rows) WITH (CostCentreId INT, FinProjectId INT, Amount DECIMAL(18,2), DrCr CHAR(1)) j
    WHERE j.Amount > 0;

    IF EXISTS (SELECT 1 FROM @r r WHERE NOT EXISTS (SELECT 1 FROM fin.CostCentre c WHERE c.CostCentreId = r.CostCentreId
                    AND c.CompanyId = @CompanyId AND c.LocationId = @LocationId AND c.IsActive = 1))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose an active cost centre of this branch.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM @r r WHERE r.FinProjectId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.Project p
                    WHERE p.FinProjectId = r.FinProjectId AND p.CostCentreId = r.CostCentreId AND p.CompanyId = @CompanyId AND p.IsActive = 1))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose an active project of that cost centre.' AS Message, 0 AS Id; RETURN; END
    IF @TrackBy = 2 AND EXISTS (SELECT 1 FROM @r WHERE FinProjectId IS NULL)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose the project of every row.' AS Message, 0 AS Id; RETURN; END
    IF @TrackBy = 1 UPDATE @r SET FinProjectId = NULL;
    IF EXISTS (SELECT 1 FROM @r GROUP BY CostCentreId, FinProjectId HAVING COUNT(*) > 1)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'A cost centre or project is in two rows. Put its amount in one row.' AS Message, 0 AS Id; RETURN; END

    BEGIN TRANSACTION;
    DELETE FROM fin.OpeningSplit WHERE CompanyId = @CompanyId AND LedgerId = @LedgerId AND LocationId = @LocationId;
    INSERT INTO fin.OpeningSplit (CompanyId, LocationId, LedgerId, CostCentreId, FinProjectId, Amount, DrCr, CreatedBy)
    SELECT @CompanyId, @LocationId, @LedgerId, CostCentreId, FinProjectId, Amount, DrCr, @UserId FROM @r;
    EXEC fin.sp_Opening_Recompute @CompanyId = @CompanyId, @LedgerId = @LedgerId, @LocationId = @LocationId;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, N'Split saved.' AS Message, @LedgerId AS Id;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_OpeningBill_List
    @CompanyId  INT,
    @LedgerId   INT,
    @LocationId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT b.OpeningBillId, b.RefType, b.BillNo, b.BillDate, b.DueDate, b.CostCentreId, c.Name AS CostCentreName,
           b.FinProjectId, p.Name AS ProjectName, b.Amount, b.DrCr, b.Notes
    FROM fin.OpeningBill b
    LEFT JOIN fin.CostCentre c ON c.CostCentreId = b.CostCentreId
    LEFT JOIN fin.Project p ON p.FinProjectId = b.FinProjectId
    WHERE b.CompanyId = @CompanyId AND b.LedgerId = @LedgerId AND b.LocationId = @LocationId
    ORDER BY b.BillDate, b.OpeningBillId;
END
GO

/* replaces the open bills of a bill-wise party in a branch: JSON [{RefType, BillNo, BillDate, DueDate,
   CostCentreId, FinProjectId, Amount, DrCr, Notes}] (already checked by the API); then rewrites the total */
CREATE OR ALTER PROCEDURE fin.sp_OpeningBill_Save
    @CompanyId  INT,
    @LedgerId   INT,
    @LocationId INT,
    @Rows       NVARCHAR(MAX),
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @TrackBy TINYINT, @BillWise BIT;
    SELECT @TrackBy = TrackBy, @BillWise = IsBillWise FROM fin.Ledger WHERE LedgerId = @LedgerId AND CompanyId = @CompanyId;
    IF @TrackBy IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Ledger not found.' AS Message, 0 AS Id; RETURN; END
    IF @BillWise = 0
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'This party is not bill-wise.' AS Message, 0 AS Id; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose the branch.' AS Message, 0 AS Id; RETURN; END

    DECLARE @r TABLE (RefType TINYINT, BillNo NVARCHAR(40), BillDate DATE, DueDate DATE NULL, CostCentreId INT NULL,
                      FinProjectId INT NULL, Amount DECIMAL(18,2), DrCr CHAR(1), Notes NVARCHAR(200) NULL);
    INSERT INTO @r
    SELECT CASE WHEN j.RefType = 2 THEN 2 ELSE 1 END, LTRIM(RTRIM(j.BillNo)), j.BillDate, j.DueDate, NULLIF(j.CostCentreId, 0),
           NULLIF(j.FinProjectId, 0), j.Amount, CASE WHEN j.DrCr = 'C' THEN 'C' ELSE 'D' END, NULLIF(LTRIM(RTRIM(j.Notes)), N'')
    FROM OPENJSON(@Rows) WITH (RefType TINYINT, BillNo NVARCHAR(40), BillDate DATE, DueDate DATE, CostCentreId INT,
                               FinProjectId INT, Amount DECIMAL(18,2), DrCr CHAR(1), Notes NVARCHAR(200)) j
    WHERE j.Amount > 0;

    IF @TrackBy = 0 UPDATE @r SET CostCentreId = NULL, FinProjectId = NULL;
    IF @TrackBy = 1 UPDATE @r SET FinProjectId = NULL;
    IF @TrackBy > 0 AND EXISTS (SELECT 1 FROM @r WHERE CostCentreId IS NULL)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose the cost centre of every bill.' AS Message, 0 AS Id; RETURN; END
    IF @TrackBy = 2 AND EXISTS (SELECT 1 FROM @r WHERE FinProjectId IS NULL)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose the project of every bill.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM @r r WHERE r.CostCentreId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.CostCentre c
                    WHERE c.CostCentreId = r.CostCentreId AND c.CompanyId = @CompanyId AND c.LocationId = @LocationId AND c.IsActive = 1))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose an active cost centre of this branch.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM @r r WHERE r.FinProjectId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.Project p
                    WHERE p.FinProjectId = r.FinProjectId AND p.CostCentreId = r.CostCentreId AND p.CompanyId = @CompanyId AND p.IsActive = 1))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose an active project of that cost centre.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM @r WHERE RefType = 1 GROUP BY BillNo HAVING COUNT(*) > 1)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'A bill number is used twice.' AS Message, 0 AS Id; RETURN; END

    BEGIN TRANSACTION;
    DELETE FROM fin.OpeningBill WHERE CompanyId = @CompanyId AND LedgerId = @LedgerId AND LocationId = @LocationId;
    INSERT INTO fin.OpeningBill (CompanyId, LocationId, LedgerId, RefType, BillNo, BillDate, DueDate, CostCentreId, FinProjectId,
                                 Amount, DrCr, Notes, CreatedBy)
    SELECT @CompanyId, @LocationId, @LedgerId, RefType, BillNo, BillDate, DueDate, CostCentreId, FinProjectId, Amount, DrCr, Notes, @UserId
    FROM @r;
    EXEC fin.sp_Opening_Recompute @CompanyId = @CompanyId, @LedgerId = @LedgerId, @LocationId = @LocationId;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, N'Bills saved.' AS Message, @LedgerId AS Id;
END
GO

/* how many bills and split rows a ledger has (all branches): the ledger form keeps bill-wise and
   track-by fixed while they exist */
CREATE OR ALTER PROCEDURE fin.sp_Opening_DetailCount
    @CompanyId INT,
    @LedgerId  INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT (SELECT COUNT(*) FROM fin.OpeningBill  WHERE CompanyId = @CompanyId AND LedgerId = @LedgerId) AS Bills,
           (SELECT COUNT(*) FROM fin.OpeningSplit WHERE CompanyId = @CompanyId AND LedgerId = @LedgerId) AS Splits;
END
GO

SET NOEXEC OFF;
GO
