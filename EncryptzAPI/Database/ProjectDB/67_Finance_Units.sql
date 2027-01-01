/* =============================================================================
   ProjectDB (company database) · 67 · Finance: units of measure (page 4)
   -----------------------------------------------------------------------------
   Every unit maps to a GST UQC (Unique Quantity Code) with a conversion value:
   1 unit = UqcFactor × UQC (PKT = 1 PAC, BAG50 = 50 KGS), so GST returns get the legal
   code and quantity. No compound units: conversions between units (Box = 12 Nos) belong
   to the item and come with the Items page.

     fin.Uqc     the 45 UQC codes of the GST portal (a legal list, the same for every tenant)
     fin.Unit    the tenant's units: 18 common ones seeded (IsSystem: symbol, UQC and
                 conversion locked) + the tenant's own

     fin.sp_EnsureUnitDefaults   the 18 common units for a company (run at the end of this
                                 script for every company and by the API when the page opens)
     fin.sp_Unit_List, fin.sp_Unit_Save, fin.sp_Uqc_List

   Runs AFTER 62_Finance_Foundation.sql. Run in EACH company database (select it in SSMS
   first; no USE on purpose). SAFE TO RE-RUN: only adds; a unit already there (renamed or
   deactivated by the tenant) is never changed.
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
IF OBJECT_ID('fin.Uqc') IS NULL
CREATE TABLE fin.Uqc
(
    Code      CHAR(3)      NOT NULL CONSTRAINT PK_fin_Uqc PRIMARY KEY,
    Name      NVARCHAR(40) NOT NULL,
    Kind      TINYINT      NOT NULL,               -- 1 Measure, 2 Quantity (as GSTN lists them)
    SortOrder SMALLINT     NOT NULL,
    CONSTRAINT CK_fin_Uqc_Kind CHECK (Kind IN (1, 2))
);
GO

IF OBJECT_ID('fin.Unit') IS NULL
CREATE TABLE fin.Unit
(
    UnitId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_Unit PRIMARY KEY,
    CompanyId  INT           NOT NULL,
    Symbol     NVARCHAR(15)  NOT NULL,
    Name       NVARCHAR(60)  NOT NULL,
    UqcCode    CHAR(3)       NOT NULL CONSTRAINT FK_fin_Unit_Uqc REFERENCES fin.Uqc (Code),
    UqcFactor  DECIMAL(18,6) NOT NULL CONSTRAINT DF_fin_Unit_Factor DEFAULT (1),   -- 1 unit = UqcFactor × UQC
    Decimals   TINYINT       NOT NULL CONSTRAINT DF_fin_Unit_Decimals DEFAULT (0),
    IsSystem   BIT           NOT NULL CONSTRAINT DF_fin_Unit_System DEFAULT (0),
    IsActive   BIT           NOT NULL CONSTRAINT DF_fin_Unit_Active DEFAULT (1),
    CreatedBy  INT           NULL,
    CreatedAt  DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_Unit_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy INT           NULL,
    ModifiedAt DATETIME2(0)  NULL,
    RowVer     ROWVERSION    NOT NULL,
    CONSTRAINT UX_fin_Unit_Symbol UNIQUE (CompanyId, Symbol),
    CONSTRAINT CK_fin_Unit_Factor CHECK (UqcFactor > 0),
    CONSTRAINT CK_fin_Unit_Decimals CHECK (Decimals BETWEEN 0 AND 4)
);
GO

/* -----------------------------------------------------------------------------
   2. The 45 UQC codes (GST portal)
   ----------------------------------------------------------------------------- */
MERGE fin.Uqc AS t
USING (VALUES
    ('BAG', N'Bags', 2, 10),            ('BAL', N'Bale', 2, 20),              ('BDL', N'Bundles', 2, 30),
    ('BKL', N'Buckles', 2, 40),         ('BOU', N'Billion of units', 2, 50),  ('BOX', N'Box', 2, 60),
    ('BTL', N'Bottles', 2, 70),         ('BUN', N'Bunches', 2, 80),           ('CAN', N'Cans', 2, 90),
    ('CBM', N'Cubic meters', 1, 100),   ('CCM', N'Cubic centimeters', 1, 110),('CMS', N'Centimeters', 1, 120),
    ('CTN', N'Cartons', 2, 130),        ('DOZ', N'Dozens', 2, 140),           ('DRM', N'Drums', 2, 150),
    ('GGK', N'Great gross', 2, 160),    ('GMS', N'Grammes', 1, 170),          ('GRS', N'Gross', 2, 180),
    ('GYD', N'Gross yards', 1, 190),    ('KGS', N'Kilograms', 1, 200),        ('KLR', N'Kilolitre', 1, 210),
    ('KME', N'Kilometre', 1, 220),      ('LTR', N'Litres', 1, 230),           ('MLT', N'Millilitre', 1, 240),
    ('MTR', N'Meters', 1, 250),         ('MTS', N'Metric ton', 1, 260),       ('NOS', N'Numbers', 2, 270),
    ('OTH', N'Others', 2, 280),         ('PAC', N'Packs', 2, 290),            ('PCS', N'Pieces', 2, 300),
    ('PRS', N'Pairs', 2, 310),          ('QTL', N'Quintal', 1, 320),          ('ROL', N'Rolls', 2, 330),
    ('SET', N'Sets', 2, 340),           ('SQF', N'Square feet', 1, 350),      ('SQM', N'Square meters', 1, 360),
    ('SQY', N'Square yards', 1, 370),   ('TBS', N'Tablets', 2, 380),          ('TGM', N'Ten gross', 2, 390),
    ('THD', N'Thousands', 2, 400),      ('TON', N'Tonnes', 1, 410),           ('TUB', N'Tubes', 2, 420),
    ('UGS', N'US gallons', 1, 430),     ('UNT', N'Units', 2, 440),            ('YDS', N'Yards', 1, 450)
) AS s (Code, Name, Kind, SortOrder)
ON t.Code = s.Code
WHEN NOT MATCHED THEN INSERT (Code, Name, Kind, SortOrder) VALUES (s.Code, s.Name, s.Kind, s.SortOrder);
GO

/* -----------------------------------------------------------------------------
   3. The 18 common units of a company
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_EnsureUnitDefaults
    @CompanyId INT,
    @UserId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    /* nothing to do: the common case, one cheap read */
    IF (SELECT COUNT(*) FROM fin.Unit WHERE CompanyId = @CompanyId AND IsSystem = 1) >= 18 RETURN;

    DECLARE @u TABLE (Symbol NVARCHAR(15) PRIMARY KEY, Name NVARCHAR(60), Uqc CHAR(3), Decimals TINYINT);
    INSERT INTO @u VALUES
        (N'NOS',  N'Numbers',       'NOS', 0), (N'PCS',  N'Pieces',     'PCS', 0), (N'KG',   N'Kilogram',  'KGS', 3),
        (N'G',    N'Gram',          'GMS', 0), (N'LTR',  N'Litre',      'LTR', 3), (N'ML',   N'Millilitre','MLT', 0),
        (N'MTR',  N'Metre',         'MTR', 2), (N'SQFT', N'Square feet','SQF', 2), (N'BOX',  N'Box',       'BOX', 0),
        (N'PKT',  N'Packet',        'PAC', 0), (N'SET',  N'Set',        'SET', 0), (N'PAIR', N'Pair',      'PRS', 0),
        (N'DOZ',  N'Dozen',         'DOZ', 0), (N'BAG',  N'Bag',        'BAG', 0), (N'ROLL', N'Roll',      'ROL', 0),
        (N'HRS',  N'Hours',         'OTH', 2), (N'DAY',  N'Days',       'OTH', 0), (N'JOB',  N'Job (service)', 'OTH', 0);

    /* a symbol the tenant already made itself stays the tenant's */
    INSERT INTO fin.Unit (CompanyId, Symbol, Name, UqcCode, UqcFactor, Decimals, IsSystem, CreatedBy)
    SELECT @CompanyId, u.Symbol, u.Name, u.Uqc, 1, u.Decimals, 1, @UserId
    FROM @u u
    WHERE NOT EXISTS (SELECT 1 FROM fin.Unit x WHERE x.CompanyId = @CompanyId AND x.Symbol = u.Symbol);
END
GO

/* -----------------------------------------------------------------------------
   4. List and save
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Uqc_List
AS
BEGIN
    SET NOCOUNT ON;
    SELECT Code, Name, Kind FROM fin.Uqc ORDER BY Code;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Unit_List
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT u.UnitId, u.Symbol, u.Name, u.UqcCode, q.Name AS UqcName, u.UqcFactor, u.Decimals, u.IsSystem, u.IsActive,
           CONVERT(BIGINT, u.RowVer) AS Version
    FROM fin.Unit u
    JOIN fin.Uqc q ON q.Code = u.UqcCode
    WHERE u.CompanyId = @CompanyId
    ORDER BY u.Symbol;
END
GO

/* create (@UnitId = 0) or alter. A standard unit keeps its symbol, UQC and conversion.
   @Version: the copy the user edited; a save on an older copy is refused. */
CREATE OR ALTER PROCEDURE fin.sp_Unit_Save
    @CompanyId INT,
    @UnitId    INT = 0,
    @Version   BIGINT = NULL,
    @Symbol    NVARCHAR(15),
    @Name      NVARCHAR(60),
    @UqcCode   CHAR(3),
    @UqcFactor DECIMAL(18,6),
    @Decimals  TINYINT,
    @IsActive  BIT = 1,
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Symbol = UPPER(LTRIM(RTRIM(@Symbol)));
    SET @Name = LTRIM(RTRIM(@Name));

    IF NOT EXISTS (SELECT 1 FROM fin.Uqc WHERE Code = @UqcCode)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose the GST UQC.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM fin.Unit WHERE CompanyId = @CompanyId AND Symbol = @Symbol AND UnitId <> @UnitId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'"' + @Symbol + N'" is already a unit.' AS Message, 0 AS Id; RETURN; END

    IF @UnitId = 0
    BEGIN
        INSERT INTO fin.Unit (CompanyId, Symbol, Name, UqcCode, UqcFactor, Decimals, IsSystem, IsActive, CreatedBy)
        VALUES (@CompanyId, @Symbol, @Name, @UqcCode, @UqcFactor, @Decimals, 0, 1, @UserId);
        SELECT CAST(1 AS BIT) AS Success, N'Unit added.' AS Message, CAST(SCOPE_IDENTITY() AS INT) AS Id;
        RETURN;
    END

    DECLARE @IsSystem BIT, @OldVersion BIGINT, @OldSymbol NVARCHAR(15), @OldUqc CHAR(3), @OldFactor DECIMAL(18,6);
    SELECT @IsSystem = IsSystem, @OldVersion = CONVERT(BIGINT, RowVer), @OldSymbol = Symbol, @OldUqc = UqcCode, @OldFactor = UqcFactor
    FROM fin.Unit WHERE UnitId = @UnitId AND CompanyId = @CompanyId;
    IF @IsSystem IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Unit not found.' AS Message, 0 AS Id; RETURN; END
    IF @Version IS NULL OR @Version <> @OldVersion
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'This unit was changed by someone else. Open it again.' AS Message, 0 AS Id; RETURN; END
    IF @IsSystem = 1 AND (@Symbol <> @OldSymbol OR @UqcCode <> @OldUqc OR @UqcFactor <> @OldFactor)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'A standard unit keeps its symbol, UQC and conversion. Add your own unit instead.' AS Message, 0 AS Id; RETURN; END

    UPDATE fin.Unit
    SET Symbol = @Symbol, Name = @Name, UqcCode = @UqcCode, UqcFactor = @UqcFactor, Decimals = @Decimals, IsActive = @IsActive,
        ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE UnitId = @UnitId AND CompanyId = @CompanyId;
    SELECT CAST(1 AS BIT) AS Success, N'Unit saved.' AS Message, @UnitId AS Id;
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
    EXEC fin.sp_EnsureUnitDefaults @CompanyId = @c;
    FETCH NEXT FROM companies INTO @c;
END
CLOSE companies;
DEALLOCATE companies;
GO

PRINT 'Finance units (page 4) are in place.';
GO
