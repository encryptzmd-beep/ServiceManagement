/* =============================================================================
   ProjectDB (company database) · 63 · Finance: account groups and ledgers (page 2)
   -----------------------------------------------------------------------------
   The chart of accounts. Nothing is visible to users until Finance is switched on.

     fin.AccountGroup   Tally's 28 groups (SystemNo 1-28, locked) + the tenant's own sub-groups
     fin.Ledger         every account a voucher posts to: parties, bank, cash, taxes,
                        sales, purchase, income, expense, assets, liabilities
     fin.LedgerOpening  opening balance of a ledger per branch (as on the books start)
     fin.PartyAddress   ship-to addresses of a party ledger

     fin.sp_EnsureLedgerDefaults  the 28 groups and the system ledgers (Cash, Round Off,
                        GST ledgers ...) for a company; run at the end of this script for
                        every company in the database and by the API when the pages open.

   Runs AFTER 62_Finance_Foundation.sql. Run in EACH company database (select it in SSMS
   first; no USE on purpose). SAFE TO RE-RUN: only adds; a ledger or group already there
   is never changed, except once (4b): a database seeded before 2026-12-18 with an Output
   and an Input ledger per GST tax gets one ledger per tax (side Both); an Input ledger with
   no opening amount is removed. No voucher posts to these yet; live tenants never had them.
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
ELSE IF OBJECT_ID('fin.MasterAudit') IS NULL OR OBJECT_ID('dbo.Locations') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no Finance foundation yet. Run 62_Finance_Foundation.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.AccountGroup') IS NULL
CREATE TABLE fin.AccountGroup
(
    GroupId            INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_AccountGroup PRIMARY KEY,
    CompanyId          INT           NOT NULL,
    SystemNo           TINYINT       NULL,                    -- 1-28: Tally's groups (fixed meaning); NULL = the tenant's own
    ParentGroupId      INT           NULL CONSTRAINT FK_fin_AccountGroup_Parent REFERENCES fin.AccountGroup (GroupId),
    Name               NVARCHAR(100) NOT NULL,
    Nature             TINYINT       NOT NULL,                -- 1 Asset, 2 Liability, 3 Income, 4 Expense
    LedgerKind         TINYINT       NOT NULL CONSTRAINT DF_fin_AccountGroup_Kind DEFAULT (0),  -- 0 Other, 1 Party, 2 Bank, 3 Cash, 4 Tax, 5 Sales, 6 Purchase, 7 Stock
    AffectsGrossProfit BIT           NOT NULL CONSTRAINT DF_fin_AccountGroup_Gp DEFAULT (0),
    IsSystem           BIT           NOT NULL CONSTRAINT DF_fin_AccountGroup_System DEFAULT (0),
    SortOrder          SMALLINT      NOT NULL CONSTRAINT DF_fin_AccountGroup_Sort DEFAULT (0),
    IsActive           BIT           NOT NULL CONSTRAINT DF_fin_AccountGroup_Active DEFAULT (1),
    CreatedBy          INT           NULL,
    CreatedAt          DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_AccountGroup_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy         INT           NULL,
    ModifiedAt         DATETIME2(0)  NULL,
    CONSTRAINT UQ_fin_AccountGroup_Name UNIQUE (CompanyId, Name),
    CONSTRAINT CK_fin_AccountGroup_Nature CHECK (Nature BETWEEN 1 AND 4)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_AccountGroup_SystemNo' AND object_id = OBJECT_ID('fin.AccountGroup'))
    CREATE UNIQUE INDEX UX_fin_AccountGroup_SystemNo ON fin.AccountGroup (CompanyId, SystemNo) WHERE SystemNo IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_AccountGroup_Tree' AND object_id = OBJECT_ID('fin.AccountGroup'))
    CREATE INDEX IX_fin_AccountGroup_Tree ON fin.AccountGroup (CompanyId, ParentGroupId);
GO

IF OBJECT_ID('fin.Ledger') IS NULL
CREATE TABLE fin.Ledger
(
    LedgerId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_Ledger PRIMARY KEY,
    CompanyId       INT           NOT NULL,
    GroupId         INT           NOT NULL CONSTRAINT FK_fin_Ledger_Group REFERENCES fin.AccountGroup (GroupId),
    Name            NVARCHAR(150) NOT NULL,
    Alias           NVARCHAR(100) NULL,
    PartyRole       TINYINT       NULL,                       -- parties: 1 Customer, 2 Supplier, 3 Both
    GSTIN           CHAR(15)      NULL,
    GstRegType      TINYINT       NULL,                       -- 1 Regular, 2 Composition, 3 Unregistered, 4 Consumer, 5 SEZ
    StateCode       CHAR(2)       NULL,                       -- place of supply
    PAN             CHAR(10)      NULL,
    ContactPerson   NVARCHAR(100) NULL,
    Mobile          VARCHAR(15)   NULL,
    Email           NVARCHAR(150) NULL,
    Address         NVARCHAR(500) NULL,                       -- billing address
    Pin             VARCHAR(10)   NULL,
    IsBillWise      BIT           NOT NULL CONSTRAINT DF_fin_Ledger_BillWise DEFAULT (0),
    CreditDays      SMALLINT      NULL,
    CreditLimit     DECIMAL(18,2) NULL,
    CreditLimitMode TINYINT       NULL,                       -- NULL = Finance Settings default, 1 Warn, 2 Block
    BankName        NVARCHAR(100) NULL,
    AccountNo       VARCHAR(30)   NULL,
    Ifsc            CHAR(11)      NULL,
    BankBranch      NVARCHAR(100) NULL,
    TaxType         TINYINT       NULL,                       -- 1 CGST, 2 SGST, 3 IGST, 4 Cess, 5 TDS, 6 TCS, 9 Other
    TaxSide         TINYINT       NULL,                       -- 1 Output (on sales), 2 Input (on purchases), 3 Both
    TaxRate         DECIMAL(6,3)  NULL,                       -- not used: the GST rate comes from the item, TDS / TCS from its section
    CustomerId      INT           NULL,                       -- dbo.Customers, linked when Finance is switched on
    IsSystem        BIT           NOT NULL CONSTRAINT DF_fin_Ledger_System DEFAULT (0),
    SystemKey       VARCHAR(30)   NULL,                       -- CASH, ROUND_OFF, OUT_CGST ...: found after a rename
    Notes           NVARCHAR(500) NULL,
    IsActive        BIT           NOT NULL CONSTRAINT DF_fin_Ledger_Active DEFAULT (1),
    CreatedBy       INT           NULL,
    CreatedAt       DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_Ledger_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy      INT           NULL,
    ModifiedAt      DATETIME2(0)  NULL,
    RowVer          ROWVERSION    NOT NULL,
    CONSTRAINT UQ_fin_Ledger_Name UNIQUE (CompanyId, Name),
    CONSTRAINT CK_fin_Ledger_Role CHECK (PartyRole IS NULL OR PartyRole BETWEEN 1 AND 3),
    CONSTRAINT CK_fin_Ledger_Credit CHECK (CreditLimit IS NULL OR CreditLimit >= 0)
);
GO
/* 2026-12-19: openings (and later voucher lines) of a ledger by branch only, by cost centre, or by project (page 3) */
IF COL_LENGTH('fin.Ledger', 'TrackBy') IS NULL
    ALTER TABLE fin.Ledger ADD TrackBy TINYINT NOT NULL CONSTRAINT DF_fin_Ledger_TrackBy DEFAULT (0)
        CONSTRAINT CK_fin_Ledger_TrackBy CHECK (TrackBy BETWEEN 0 AND 2);   -- 0 Branch only, 1 Cost centre, 2 Project
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_Ledger_SystemKey' AND object_id = OBJECT_ID('fin.Ledger'))
    CREATE UNIQUE INDEX UX_fin_Ledger_SystemKey ON fin.Ledger (CompanyId, SystemKey) WHERE SystemKey IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Ledger_Group' AND object_id = OBJECT_ID('fin.Ledger'))
    CREATE INDEX IX_fin_Ledger_Group ON fin.Ledger (CompanyId, GroupId) INCLUDE (Name, IsActive);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Ledger_Gstin' AND object_id = OBJECT_ID('fin.Ledger'))
    CREATE INDEX IX_fin_Ledger_Gstin ON fin.Ledger (CompanyId, GSTIN) WHERE GSTIN IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Ledger_Mobile' AND object_id = OBJECT_ID('fin.Ledger'))
    CREATE INDEX IX_fin_Ledger_Mobile ON fin.Ledger (CompanyId, Mobile) WHERE Mobile IS NOT NULL;
GO

IF OBJECT_ID('fin.LedgerOpening') IS NULL
CREATE TABLE fin.LedgerOpening
(
    LedgerId   INT           NOT NULL CONSTRAINT FK_fin_LedgerOpening_Ledger REFERENCES fin.Ledger (LedgerId),
    LocationId INT           NOT NULL,
    CompanyId  INT           NOT NULL,
    Amount     DECIMAL(18,2) NOT NULL,
    DrCr       CHAR(1)       NOT NULL,                        -- D or C
    CONSTRAINT PK_fin_LedgerOpening PRIMARY KEY (LedgerId, LocationId),
    CONSTRAINT CK_fin_LedgerOpening_Amount CHECK (Amount > 0),
    CONSTRAINT CK_fin_LedgerOpening_DrCr CHECK (DrCr IN ('D', 'C'))
);
GO

IF OBJECT_ID('fin.PartyAddress') IS NULL
CREATE TABLE fin.PartyAddress
(
    AddressId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_PartyAddress PRIMARY KEY,
    CompanyId INT           NOT NULL,
    LedgerId  INT           NOT NULL CONSTRAINT FK_fin_PartyAddress_Ledger REFERENCES fin.Ledger (LedgerId),
    Label     NVARCHAR(60)  NOT NULL,
    Address   NVARCHAR(500) NOT NULL,
    Pin       VARCHAR(10)   NULL,
    StateCode CHAR(2)       NULL,
    GSTIN     CHAR(15)      NULL,                             -- when the place has its own registration
    IsDefault BIT           NOT NULL CONSTRAINT DF_fin_PartyAddress_Default DEFAULT (0)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_PartyAddress_Ledger' AND object_id = OBJECT_ID('fin.PartyAddress'))
    CREATE INDEX IX_fin_PartyAddress_Ledger ON fin.PartyAddress (LedgerId);
GO

/* -----------------------------------------------------------------------------
   2. Defaults: the 28 groups and the system ledgers
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_EnsureLedgerDefaults
    @CompanyId INT,
    @UserId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    /* nothing to do: the common case, one cheap read */
    IF (SELECT COUNT(*) FROM fin.AccountGroup WHERE CompanyId = @CompanyId AND SystemNo IS NOT NULL) = 28
       AND (SELECT COUNT(*) FROM fin.Ledger WHERE CompanyId = @CompanyId AND SystemKey IS NOT NULL) >= 18
        RETURN;

    DECLARE @g TABLE (No TINYINT PRIMARY KEY, ParentNo TINYINT NULL, Name NVARCHAR(100), Nature TINYINT, Kind TINYINT, Gp BIT, Sort SMALLINT);
    INSERT INTO @g VALUES
        -- primary groups (Balance Sheet, then P&L order)
        (2,  NULL, N'Capital Account',            2, 0, 0, 10),
        (11, NULL, N'Loans (Liability)',          2, 0, 0, 20),
        (4,  NULL, N'Current Liabilities',        2, 0, 0, 30),
        (1,  NULL, N'Branch / Divisions',         2, 0, 0, 40),
        (15, NULL, N'Suspense A/c',               2, 0, 0, 50),
        (7,  NULL, N'Fixed Assets',               1, 0, 0, 60),
        (10, NULL, N'Investments',                1, 0, 0, 70),
        (3,  NULL, N'Current Assets',             1, 0, 0, 80),
        (12, NULL, N'Misc. Expenses (ASSET)',     1, 0, 0, 90),
        (14, NULL, N'Sales Accounts',             3, 5, 1, 100),
        (6,  NULL, N'Direct Incomes',             3, 0, 1, 110),
        (9,  NULL, N'Indirect Incomes',           3, 0, 0, 120),
        (13, NULL, N'Purchase Accounts',          4, 6, 1, 130),
        (5,  NULL, N'Direct Expenses',            4, 0, 1, 140),
        (8,  NULL, N'Indirect Expenses',          4, 0, 0, 150),
        -- sub-groups
        (23, 2,  N'Reserves & Surplus',           2, 0, 0, 11),
        (17, 11, N'Bank OD A/c',                  2, 2, 0, 21),
        (24, 11, N'Secured Loans',                2, 0, 0, 22),
        (28, 11, N'Unsecured Loans',              2, 0, 0, 23),
        (20, 4,  N'Duties & Taxes',               2, 4, 0, 31),
        (22, 4,  N'Provisions',                   2, 0, 0, 32),
        (26, 4,  N'Sundry Creditors',             2, 1, 0, 33),
        (16, 3,  N'Bank Accounts',                1, 2, 0, 81),
        (18, 3,  N'Cash-in-Hand',                 1, 3, 0, 82),
        (19, 3,  N'Deposits (Asset)',             1, 0, 0, 83),
        (21, 3,  N'Loans & Advances (Asset)',     1, 0, 0, 84),
        (25, 3,  N'Stock-in-Hand',                1, 7, 0, 85),
        (27, 3,  N'Sundry Debtors',               1, 1, 0, 86);

    BEGIN TRANSACTION;

    /* a tenant's own group may already carry a seeded name: the seeded one gets " (system)" */
    INSERT INTO fin.AccountGroup (CompanyId, SystemNo, ParentGroupId, Name, Nature, LedgerKind, AffectsGrossProfit, IsSystem, SortOrder, CreatedBy)
    SELECT @CompanyId, g.No, NULL,
           CASE WHEN EXISTS (SELECT 1 FROM fin.AccountGroup x WHERE x.CompanyId = @CompanyId AND x.Name = g.Name) THEN g.Name + N' (system)' ELSE g.Name END,
           g.Nature, g.Kind, g.Gp, 1, g.Sort, @UserId
    FROM @g g
    WHERE NOT EXISTS (SELECT 1 FROM fin.AccountGroup a WHERE a.CompanyId = @CompanyId AND a.SystemNo = g.No);

    UPDATE a SET ParentGroupId = p.GroupId
    FROM fin.AccountGroup a
    JOIN @g g ON g.No = a.SystemNo AND g.ParentNo IS NOT NULL
    JOIN fin.AccountGroup p ON p.CompanyId = @CompanyId AND p.SystemNo = g.ParentNo
    WHERE a.CompanyId = @CompanyId AND a.ParentGroupId IS NULL;

    DECLARE @l TABLE (SystemKey VARCHAR(30) PRIMARY KEY, GroupNo TINYINT, Name NVARCHAR(150), PartyRole TINYINT NULL,
                      TaxType TINYINT NULL, TaxSide TINYINT NULL);
    INSERT INTO @l VALUES
        ('CASH',           18, N'Cash',               NULL, NULL, NULL),
        ('CASH_SALES',     27, N'Cash Sales',         1,    NULL, NULL),
        ('CASH_PURCHASE',  26, N'Cash Purchase',      2,    NULL, NULL),
        ('SALES',          14, N'Sales',              NULL, NULL, NULL),
        ('PURCHASE',       13, N'Purchase',           NULL, NULL, NULL),
        ('ROUND_OFF',      8,  N'Round Off',          NULL, NULL, NULL),
        ('DISC_ALLOWED',   8,  N'Discount Allowed',   NULL, NULL, NULL),
        ('DISC_RECEIVED',  9,  N'Discount Received',  NULL, NULL, NULL),
        -- one GST ledger per tax for sales and purchases (side 3 = Both), as in Tally
        ('CGST',           20, N'CGST',               NULL, 1, 3),
        ('SGST',           20, N'SGST',               NULL, 2, 3),
        ('IGST',           20, N'IGST',               NULL, 3, 3),
        ('CESS',           20, N'Cess',               NULL, 4, 3),
        ('TDS_PAYABLE',    20, N'TDS Payable',        NULL, 5, 1),
        ('TCS_PAYABLE',    20, N'TCS Payable',        NULL, 6, 1),
        ('SUSPENSE',       15, N'Suspense',           NULL, NULL, NULL),
        ('PROFIT_LOSS',    23, N'Profit & Loss A/c',  NULL, NULL, NULL),
        ('OPENING_STOCK',  25, N'Opening Stock',      NULL, NULL, NULL),
        ('CLOSING_STOCK',  25, N'Closing Stock',      NULL, NULL, NULL);

    INSERT INTO fin.Ledger (CompanyId, GroupId, Name, PartyRole, TaxType, TaxSide, IsBillWise, IsSystem, SystemKey, CreatedBy)
    SELECT @CompanyId, g.GroupId,
           CASE WHEN EXISTS (SELECT 1 FROM fin.Ledger x WHERE x.CompanyId = @CompanyId AND x.Name = l.Name) THEN l.Name + N' (system)' ELSE l.Name END,
           l.PartyRole, l.TaxType, l.TaxSide, 0, 1, l.SystemKey, @UserId
    FROM @l l
    JOIN fin.AccountGroup g ON g.CompanyId = @CompanyId AND g.SystemNo = l.GroupNo
    WHERE NOT EXISTS (SELECT 1 FROM fin.Ledger x WHERE x.CompanyId = @CompanyId AND x.SystemKey = l.SystemKey);

    COMMIT TRANSACTION;
END
GO

/* -----------------------------------------------------------------------------
   3. Groups
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Group_List
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT g.GroupId, g.SystemNo, g.ParentGroupId, g.Name, g.Nature, g.LedgerKind, g.AffectsGrossProfit, g.IsSystem,
           g.SortOrder, g.IsActive,
           (SELECT COUNT(*) FROM fin.Ledger l WHERE l.CompanyId = @CompanyId AND l.GroupId = g.GroupId AND l.IsActive = 1) AS LedgerCount
    FROM fin.AccountGroup g
    WHERE g.CompanyId = @CompanyId
    ORDER BY g.SortOrder, g.Name;
END
GO

/* own sub-groups only: the 28 seeded groups are locked */
CREATE OR ALTER PROCEDURE fin.sp_Group_Save
    @CompanyId     INT,
    @GroupId       INT = 0,
    @ParentGroupId INT,
    @Name          NVARCHAR(100),
    @IsActive      BIT = 1,
    @UserId        INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Name = LTRIM(RTRIM(@Name));

    DECLARE @PNature TINYINT, @PKind TINYINT, @PGp BIT, @PSort SMALLINT;
    SELECT @PNature = Nature, @PKind = LedgerKind, @PGp = AffectsGrossProfit, @PSort = SortOrder
    FROM fin.AccountGroup WHERE GroupId = @ParentGroupId AND CompanyId = @CompanyId AND IsActive = 1;
    IF @PNature IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose the group it comes under.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM fin.AccountGroup WHERE CompanyId = @CompanyId AND Name = @Name AND GroupId <> @GroupId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'There is already a group called ' + @Name + N'.' AS Message, 0 AS Id; RETURN; END

    IF @GroupId = 0
    BEGIN
        INSERT INTO fin.AccountGroup (CompanyId, ParentGroupId, Name, Nature, LedgerKind, AffectsGrossProfit, SortOrder, IsActive, CreatedBy)
        VALUES (@CompanyId, @ParentGroupId, @Name, @PNature, @PKind, @PGp, @PSort, 1, @UserId);
        SELECT CAST(1 AS BIT) AS Success, N'Group added.' AS Message, CAST(SCOPE_IDENTITY() AS INT) AS Id;
        RETURN;
    END

    DECLARE @IsSystem BIT, @Nature TINYINT;
    SELECT @IsSystem = IsSystem, @Nature = Nature FROM fin.AccountGroup WHERE GroupId = @GroupId AND CompanyId = @CompanyId;
    IF @IsSystem IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Group not found.' AS Message, 0 AS Id; RETURN; END
    IF @IsSystem = 1
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The 28 standard groups cannot be changed. Add a sub-group instead.' AS Message, 0 AS Id; RETURN; END
    IF @PNature <> @Nature
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'A group can move only under a group of the same nature (asset, liability, income or expense).' AS Message, 0 AS Id; RETURN; END

    /* not under itself or one of its own sub-groups */
    DECLARE @below TABLE (GroupId INT PRIMARY KEY);
    ;WITH d AS (SELECT GroupId FROM fin.AccountGroup WHERE GroupId = @GroupId
                UNION ALL
                SELECT c.GroupId FROM fin.AccountGroup c JOIN d ON c.ParentGroupId = d.GroupId)
    INSERT INTO @below SELECT GroupId FROM d;
    IF EXISTS (SELECT 1 FROM @below WHERE GroupId = @ParentGroupId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'A group cannot come under itself or one of its own sub-groups.' AS Message, 0 AS Id; RETURN; END

    IF @IsActive = 0 AND (EXISTS (SELECT 1 FROM fin.Ledger WHERE GroupId = @GroupId AND IsActive = 1)
                       OR EXISTS (SELECT 1 FROM fin.AccountGroup WHERE ParentGroupId = @GroupId AND IsActive = 1))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Move or deactivate its ledgers and sub-groups first.' AS Message, 0 AS Id; RETURN; END

    UPDATE fin.AccountGroup
    SET ParentGroupId = @ParentGroupId, Name = @Name, LedgerKind = @PKind, AffectsGrossProfit = @PGp, SortOrder = @PSort,
        IsActive = @IsActive, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE GroupId = @GroupId;
    SELECT CAST(1 AS BIT) AS Success, N'Group saved.' AS Message, @GroupId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   4. Ledgers
   ----------------------------------------------------------------------------- */

/* one page of the list, by name (keyset: the next page starts after @AfterName).
   Balance = the openings until vouchers exist; Dr is plus, Cr is minus. */
CREATE OR ALTER PROCEDURE fin.sp_Ledger_List
    @CompanyId  INT,
    @Search     NVARCHAR(100) = NULL,
    @GroupId    INT = NULL,                 -- this group and its sub-groups
    @Filter     VARCHAR(10) = NULL,         -- party, bank, tax, income, expense
    @Inactive   BIT = 0,                    -- 1: the inactive ones too
    @AfterName  NVARCHAR(150) = NULL,
    @Take       INT = 200
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    IF @Take NOT BETWEEN 1 AND 1000 SET @Take = 200;

    DECLARE @groups TABLE (GroupId INT PRIMARY KEY);
    IF @GroupId IS NOT NULL
    BEGIN
        ;WITH d AS (SELECT GroupId FROM fin.AccountGroup WHERE GroupId = @GroupId AND CompanyId = @CompanyId
                    UNION ALL
                    SELECT c.GroupId FROM fin.AccountGroup c JOIN d ON c.ParentGroupId = d.GroupId)
        INSERT INTO @groups SELECT GroupId FROM d;
    END

    SELECT TOP (@Take)
           l.LedgerId, l.Name, l.Alias, l.GroupId, g.Name AS GroupName, g.LedgerKind, g.Nature, l.PartyRole, l.GSTIN, l.Mobile,
           l.TaxType, l.TaxSide, l.TaxRate, l.IsSystem, l.IsActive,
           ISNULL((SELECT SUM(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END)
                   FROM fin.LedgerOpening o WHERE o.LedgerId = l.LedgerId), 0) AS Balance
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.CompanyId = @CompanyId
      AND (@Inactive = 1 OR l.IsActive = 1)
      AND (@AfterName IS NULL OR l.Name > @AfterName)
      AND (@GroupId IS NULL OR l.GroupId IN (SELECT GroupId FROM @groups))
      AND (@Filter IS NULL
           OR (@Filter = 'party'   AND g.LedgerKind = 1)
           OR (@Filter = 'bank'    AND g.LedgerKind IN (2, 3))
           OR (@Filter = 'tax'     AND g.LedgerKind = 4)
           OR (@Filter = 'income'  AND g.Nature = 3)
           OR (@Filter = 'expense' AND g.Nature = 4))
      AND (@Search IS NULL OR l.Name LIKE N'%' + @Search + N'%' OR l.Alias LIKE N'%' + @Search + N'%'
           OR l.GSTIN LIKE @Search + N'%' OR l.Mobile LIKE N'%' + @Search + N'%')
    ORDER BY l.Name;
END
GO

/* one ledger: the ledger, its openings (every branch), its ship-to addresses */
CREATE OR ALTER PROCEDURE fin.sp_Ledger_Get
    @CompanyId INT,
    @LedgerId  INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LedgerId, l.GroupId, g.Name AS GroupName, g.LedgerKind, g.Nature, l.Name, l.Alias, l.PartyRole, l.GSTIN, l.GstRegType,
           l.StateCode, l.PAN, l.ContactPerson, l.Mobile, l.Email, l.Address, l.Pin, l.IsBillWise, l.CreditDays, l.CreditLimit,
           l.CreditLimitMode, l.BankName, l.AccountNo, l.Ifsc, l.BankBranch, l.TaxType, l.TaxSide, l.TaxRate, l.CustomerId,
           l.IsSystem, l.SystemKey, l.Notes, l.IsActive, l.TrackBy, CONVERT(BIGINT, l.RowVer) AS Version,
           l.CreatedAt, l.ModifiedAt
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.LedgerId = @LedgerId AND l.CompanyId = @CompanyId;

    SELECT loc.LocationId, loc.LocationName, ISNULL(o.Amount, 0) AS Amount, ISNULL(o.DrCr, 'D') AS DrCr
    FROM dbo.Locations loc
    LEFT JOIN fin.LedgerOpening o ON o.LedgerId = @LedgerId AND o.LocationId = loc.LocationId
    WHERE loc.CompanyId = @CompanyId AND (loc.IsActive = 1 OR o.LedgerId IS NOT NULL)
    ORDER BY loc.IsHeadOffice DESC, loc.LocationName;

    SELECT a.AddressId, a.Label, a.Address, a.Pin, a.StateCode, a.GSTIN, a.IsDefault
    FROM fin.PartyAddress a
    WHERE a.LedgerId = @LedgerId AND a.CompanyId = @CompanyId
    ORDER BY a.IsDefault DESC, a.Label;
END
GO

/* create or change a ledger with its openings and addresses (JSON from the API, already checked).
   @Version: the copy the user edited; a save on an older copy is refused. */
CREATE OR ALTER PROCEDURE fin.sp_Ledger_Save
    @CompanyId       INT,
    @LedgerId        INT = 0,
    @Version         BIGINT = NULL,
    @GroupId         INT,
    @Name            NVARCHAR(150),
    @Alias           NVARCHAR(100) = NULL,
    @PartyRole       TINYINT = NULL,
    @GSTIN           CHAR(15) = NULL,
    @GstRegType      TINYINT = NULL,
    @StateCode       CHAR(2) = NULL,
    @PAN             CHAR(10) = NULL,
    @ContactPerson   NVARCHAR(100) = NULL,
    @Mobile          VARCHAR(15) = NULL,
    @Email           NVARCHAR(150) = NULL,
    @Address         NVARCHAR(500) = NULL,
    @Pin             VARCHAR(10) = NULL,
    @IsBillWise      BIT = 0,
    @CreditDays      SMALLINT = NULL,
    @CreditLimit     DECIMAL(18,2) = NULL,
    @CreditLimitMode TINYINT = NULL,
    @BankName        NVARCHAR(100) = NULL,
    @AccountNo       VARCHAR(30) = NULL,
    @Ifsc            CHAR(11) = NULL,
    @BankBranch      NVARCHAR(100) = NULL,
    @TaxType         TINYINT = NULL,
    @TaxSide         TINYINT = NULL,
    @TaxRate         DECIMAL(6,3) = NULL,
    @TrackBy         TINYINT = 0,
    @Notes           NVARCHAR(500) = NULL,
    @IsActive        BIT = 1,
    @Openings        NVARCHAR(MAX) = NULL,   -- [{ "LocationId", "Amount", "DrCr" }]
    @Addresses       NVARCHAR(MAX) = NULL,   -- [{ "Label", "Address", "Pin", "StateCode", "GSTIN", "IsDefault" }]
    @UserId          INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Name = LTRIM(RTRIM(@Name));

    IF NOT EXISTS (SELECT 1 FROM fin.AccountGroup WHERE GroupId = @GroupId AND CompanyId = @CompanyId AND IsActive = 1)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose the group.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM fin.Ledger WHERE CompanyId = @CompanyId AND Name = @Name AND LedgerId <> @LedgerId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'There is already a ledger called ' + @Name + N'.' AS Message, 0 AS Id; RETURN; END
    IF @Openings IS NOT NULL AND EXISTS (SELECT 1 FROM OPENJSON(@Openings) WITH (LocationId INT) j
                                         WHERE NOT EXISTS (SELECT 1 FROM dbo.Locations l WHERE l.LocationId = j.LocationId AND l.CompanyId = @CompanyId))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Branch not found.' AS Message, 0 AS Id; RETURN; END

    IF @LedgerId <> 0
    BEGIN
        DECLARE @OldGroup INT, @IsSystem BIT, @OldVersion BIGINT;
        SELECT @OldGroup = GroupId, @IsSystem = IsSystem, @OldVersion = CONVERT(BIGINT, RowVer)
        FROM fin.Ledger WHERE LedgerId = @LedgerId AND CompanyId = @CompanyId;
        IF @OldGroup IS NULL
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'Ledger not found.' AS Message, 0 AS Id; RETURN; END
        IF @Version IS NULL OR @Version <> @OldVersion
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'Someone else changed this ledger after you opened it. Open it again to see their change.' AS Message, 0 AS Id; RETURN; END
        IF @IsSystem = 1 AND @GroupId <> @OldGroup
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'A system ledger stays in its group.' AS Message, 0 AS Id; RETURN; END
        IF @IsSystem = 1 AND @IsActive = 0
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'A system ledger cannot be deactivated.' AS Message, 0 AS Id; RETURN; END
    END

    BEGIN TRANSACTION;
    IF @LedgerId = 0
    BEGIN
        INSERT INTO fin.Ledger (CompanyId, GroupId, Name, Alias, PartyRole, GSTIN, GstRegType, StateCode, PAN, ContactPerson, Mobile, Email,
                                Address, Pin, IsBillWise, CreditDays, CreditLimit, CreditLimitMode, BankName, AccountNo, Ifsc, BankBranch,
                                TaxType, TaxSide, TaxRate, TrackBy, Notes, IsActive, CreatedBy)
        VALUES (@CompanyId, @GroupId, @Name, @Alias, @PartyRole, @GSTIN, @GstRegType, @StateCode, @PAN, @ContactPerson, @Mobile, @Email,
                @Address, @Pin, @IsBillWise, @CreditDays, @CreditLimit, @CreditLimitMode, @BankName, @AccountNo, @Ifsc, @BankBranch,
                @TaxType, @TaxSide, @TaxRate, ISNULL(@TrackBy, 0), @Notes, @IsActive, @UserId);
        SET @LedgerId = SCOPE_IDENTITY();
    END
    ELSE
        UPDATE fin.Ledger
        SET GroupId = @GroupId, Name = @Name, Alias = @Alias, PartyRole = @PartyRole, GSTIN = @GSTIN, GstRegType = @GstRegType,
            StateCode = @StateCode, PAN = @PAN, ContactPerson = @ContactPerson, Mobile = @Mobile, Email = @Email, Address = @Address,
            Pin = @Pin, IsBillWise = @IsBillWise, CreditDays = @CreditDays, CreditLimit = @CreditLimit, CreditLimitMode = @CreditLimitMode,
            BankName = @BankName, AccountNo = @AccountNo, Ifsc = @Ifsc, BankBranch = @BankBranch, TaxType = @TaxType, TaxSide = @TaxSide,
            TaxRate = @TaxRate, TrackBy = ISNULL(@TrackBy, 0), Notes = @Notes, IsActive = @IsActive, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE LedgerId = @LedgerId;

    IF @Openings IS NOT NULL
    BEGIN
        DELETE FROM fin.LedgerOpening WHERE LedgerId = @LedgerId;
        INSERT INTO fin.LedgerOpening (LedgerId, LocationId, CompanyId, Amount, DrCr)
        SELECT @LedgerId, j.LocationId, @CompanyId, j.Amount, j.DrCr
        FROM OPENJSON(@Openings) WITH (LocationId INT, Amount DECIMAL(18,2), DrCr CHAR(1)) j
        WHERE j.Amount > 0;
    END

    IF @Addresses IS NOT NULL
    BEGIN
        DELETE FROM fin.PartyAddress WHERE LedgerId = @LedgerId;
        INSERT INTO fin.PartyAddress (CompanyId, LedgerId, Label, Address, Pin, StateCode, GSTIN, IsDefault)
        SELECT @CompanyId, @LedgerId, j.Label, j.Address, j.Pin, j.StateCode, j.GSTIN, ISNULL(j.IsDefault, 0)
        FROM OPENJSON(@Addresses) WITH (Label NVARCHAR(60), Address NVARCHAR(500), Pin VARCHAR(10), StateCode CHAR(2),
                                        GSTIN CHAR(15), IsDefault BIT) j;
    END
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, N'Ledger saved.' AS Message, @LedgerId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   4b. A database seeded before 2026-12-18 has an Output and an Input ledger per GST tax.
       They become one ledger per tax (side Both): the Output one takes the key and, unless
       it was renamed, the plain name; the Input one is removed when it has no opening
       amount, else kept as an ordinary ledger. No voucher posts to them yet.
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.Ledger') IS NOT NULL
BEGIN
    DECLARE @pairs TABLE (Tax VARCHAR(10), Label NVARCHAR(20));
    INSERT INTO @pairs VALUES ('CGST', N'CGST'), ('SGST', N'SGST'), ('IGST', N'IGST'), ('CESS', N'Cess');

    BEGIN TRANSACTION;

    UPDATE o SET SystemKey = p.Tax, TaxSide = 3,
           Name = CASE WHEN o.Name = N'Output ' + p.Label
                            AND NOT EXISTS (SELECT 1 FROM fin.Ledger x WHERE x.CompanyId = o.CompanyId AND x.Name = p.Label)
                       THEN p.Label ELSE o.Name END
    FROM fin.Ledger o
    JOIN @pairs p ON o.SystemKey = 'OUT_' + p.Tax
    WHERE NOT EXISTS (SELECT 1 FROM fin.Ledger x WHERE x.CompanyId = o.CompanyId AND x.SystemKey = p.Tax);

    /* the Input twin: gone when nothing is on it, else an ordinary ledger the tenant can keep or deactivate */
    DECLARE @gone TABLE (LedgerId INT PRIMARY KEY);
    INSERT INTO @gone
    SELECT i.LedgerId
    FROM fin.Ledger i
    JOIN @pairs p ON i.SystemKey = 'IN_' + p.Tax
    WHERE NOT EXISTS (SELECT 1 FROM fin.LedgerOpening o WHERE o.LedgerId = i.LedgerId AND o.Amount <> 0)
      AND NOT EXISTS (SELECT 1 FROM fin.PartyAddress a WHERE a.LedgerId = i.LedgerId);

    DELETE FROM fin.LedgerOpening WHERE LedgerId IN (SELECT LedgerId FROM @gone);
    DELETE FROM fin.Ledger WHERE LedgerId IN (SELECT LedgerId FROM @gone);

    UPDATE i SET IsSystem = 0, SystemKey = NULL
    FROM fin.Ledger i
    JOIN @pairs p ON i.SystemKey = 'IN_' + p.Tax;

    COMMIT TRANSACTION;
END
GO

/* -----------------------------------------------------------------------------
   5. Defaults for every company already in this database
   ----------------------------------------------------------------------------- */
DECLARE @c INT;
DECLARE companies CURSOR LOCAL FAST_FORWARD FOR SELECT DISTINCT CompanyId FROM dbo.Locations WHERE CompanyId > 0;
OPEN companies;
FETCH NEXT FROM companies INTO @c;
WHILE @@FETCH_STATUS = 0
BEGIN
    EXEC fin.sp_EnsureLedgerDefaults @CompanyId = @c;
    FETCH NEXT FROM companies INTO @c;
END
CLOSE companies;
DEALLOCATE companies;
GO

PRINT 'Finance groups and ledgers (page 2) are in place.';
GO
