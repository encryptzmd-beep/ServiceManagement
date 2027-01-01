/* =============================================================================
   ProjectDB (company database) · 62 · Finance foundation (Finance Settings, page 1)
   -----------------------------------------------------------------------------
   The first tables of the Finance application (schema fin). Nothing is visible to
   users until Finance is switched on for the tenant (setting Finance.Enabled, off).

     dbo.Locations          NEW nullable columns for invoices: GSTIN, GstRegType,
                            LegalName, TradeName, StateCode, InvoiceAddress, InvoicePin,
                            IsHeadOffice. Nothing existing changes.
     fin.Setting            tenant settings (LocationId 0) and branch overrides
     fin.FinancialYear      financial years (April - March by default)
     fin.CostCentre         Branch > Cost centre
     fin.Project            Cost centre > Project (FinProjectId: not the tenancy ProjectId)
     fin.VoucherType        the voucher types (fixed ids, seeded)
     fin.VoucherSeries      number series per voucher type and branch
     fin.UserSeriesDefault  a user's default series per type and branch
     fin.SeriesCounter      the last number taken per series and period
     fin.ApprovalRule       voucher approval above an amount
     fin.MasterAudit        old -> new of every change to a Finance master or setting

     fin.sp_EnsureDefaults  per branch: cost centre General + project General, one series
                            per voucher type; settings with their defaults; the current FY.
                            Run at the end of this script for every company in the database,
                            and by the API when Finance Settings opens (new branches).

   Runs AFTER 61_Cancel_Ticket.sql. Run in EACH company database (select it in SSMS
   first; no USE on purpose). SAFE TO RE-RUN.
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
ELSE IF OBJECT_ID('dbo.Locations') IS NULL OR OBJECT_ID('dbo.Users') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database (dbo.Locations is missing).';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF SCHEMA_ID('fin') IS NULL EXEC('CREATE SCHEMA fin');
GO

/* -----------------------------------------------------------------------------
   1. Branch columns for invoices (all nullable)
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('dbo.Locations', 'GSTIN') IS NULL          ALTER TABLE dbo.Locations ADD GSTIN CHAR(15) NULL;
IF COL_LENGTH('dbo.Locations', 'GstRegType') IS NULL     ALTER TABLE dbo.Locations ADD GstRegType TINYINT NULL;      -- 1 Regular, 2 Composition, 3 Unregistered
IF COL_LENGTH('dbo.Locations', 'LegalName') IS NULL      ALTER TABLE dbo.Locations ADD LegalName NVARCHAR(200) NULL;
IF COL_LENGTH('dbo.Locations', 'TradeName') IS NULL      ALTER TABLE dbo.Locations ADD TradeName NVARCHAR(200) NULL;
IF COL_LENGTH('dbo.Locations', 'StateCode') IS NULL      ALTER TABLE dbo.Locations ADD StateCode CHAR(2) NULL;
IF COL_LENGTH('dbo.Locations', 'InvoiceAddress') IS NULL ALTER TABLE dbo.Locations ADD InvoiceAddress NVARCHAR(500) NULL;
IF COL_LENGTH('dbo.Locations', 'InvoicePin') IS NULL     ALTER TABLE dbo.Locations ADD InvoicePin VARCHAR(10) NULL;
IF COL_LENGTH('dbo.Locations', 'IsHeadOffice') IS NULL   ALTER TABLE dbo.Locations ADD IsHeadOffice BIT NOT NULL CONSTRAINT DF_Locations_IsHeadOffice DEFAULT (0);
GO

/* -----------------------------------------------------------------------------
   2. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.Setting') IS NULL
CREATE TABLE fin.Setting
(
    SettingId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_Setting PRIMARY KEY,
    CompanyId    INT           NOT NULL,
    LocationId   INT           NOT NULL CONSTRAINT DF_fin_Setting_Location DEFAULT (0),   -- 0 = whole tenant
    SettingKey   VARCHAR(60)   NOT NULL,
    SettingValue NVARCHAR(400) NOT NULL,
    ModifiedBy   INT           NULL,
    ModifiedAt   DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_Setting_ModifiedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT UQ_fin_Setting UNIQUE (CompanyId, LocationId, SettingKey)
);
GO

IF OBJECT_ID('fin.FinancialYear') IS NULL
CREATE TABLE fin.FinancialYear
(
    FinYearId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_FinancialYear PRIMARY KEY,
    CompanyId        INT          NOT NULL,
    Name             VARCHAR(9)   NOT NULL,                 -- 2027-28
    StartDate        DATE         NOT NULL,
    EndDate          DATE         NOT NULL,
    IsBooksStartYear BIT          NOT NULL CONSTRAINT DF_fin_FinancialYear_Books DEFAULT (0),
    CreatedAt        DATETIME2(0) NOT NULL CONSTRAINT DF_fin_FinancialYear_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT UQ_fin_FinancialYear UNIQUE (CompanyId, StartDate),
    CONSTRAINT CK_fin_FinancialYear_Dates CHECK (EndDate > StartDate)
);
GO

IF OBJECT_ID('fin.CostCentre') IS NULL
CREATE TABLE fin.CostCentre
(
    CostCentreId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_CostCentre PRIMARY KEY,
    CompanyId    INT           NOT NULL,
    LocationId   INT           NOT NULL,                    -- the branch (dbo.Locations)
    Code         VARCHAR(20)   NULL,
    Name         NVARCHAR(100) NOT NULL,
    IsDefault    BIT           NOT NULL CONSTRAINT DF_fin_CostCentre_IsDefault DEFAULT (0),
    IsActive     BIT           NOT NULL CONSTRAINT DF_fin_CostCentre_IsActive DEFAULT (1),
    CreatedBy    INT           NULL,
    CreatedAt    DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_CostCentre_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy   INT           NULL,
    ModifiedAt   DATETIME2(0)  NULL,
    CONSTRAINT UQ_fin_CostCentre_Name UNIQUE (CompanyId, LocationId, Name)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_CostCentre_Default' AND object_id = OBJECT_ID('fin.CostCentre'))
    CREATE UNIQUE INDEX UX_fin_CostCentre_Default ON fin.CostCentre (CompanyId, LocationId) WHERE IsDefault = 1;
GO

IF OBJECT_ID('fin.Project') IS NULL
CREATE TABLE fin.Project
(
    FinProjectId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_Project PRIMARY KEY,
    CompanyId        INT           NOT NULL,
    CostCentreId     INT           NOT NULL CONSTRAINT FK_fin_Project_CostCentre REFERENCES fin.CostCentre (CostCentreId),
    LocationId       INT           NOT NULL,                -- copied from the cost centre: reports filter without a join
    Code             VARCHAR(20)   NULL,
    Name             NVARCHAR(150) NOT NULL,
    CustomerLedgerId INT           NULL,                    -- linked when ledgers exist (page Ledgers)
    StartDate        DATE          NULL,
    EndDate          DATE          NULL,
    Status           TINYINT       NOT NULL CONSTRAINT DF_fin_Project_Status DEFAULT (1),   -- 1 Active, 2 Closed
    IsDefault        BIT           NOT NULL CONSTRAINT DF_fin_Project_IsDefault DEFAULT (0),
    IsActive         BIT           NOT NULL CONSTRAINT DF_fin_Project_IsActive DEFAULT (1),
    CreatedBy        INT           NULL,
    CreatedAt        DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_Project_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy       INT           NULL,
    ModifiedAt       DATETIME2(0)  NULL,
    CONSTRAINT UQ_fin_Project_Name UNIQUE (CompanyId, CostCentreId, Name),
    CONSTRAINT CK_fin_Project_Dates CHECK (EndDate IS NULL OR StartDate IS NULL OR EndDate >= StartDate)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_Project_Default' AND object_id = OBJECT_ID('fin.Project'))
    CREATE UNIQUE INDEX UX_fin_Project_Default ON fin.Project (CompanyId, CostCentreId) WHERE IsDefault = 1;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Project_Picker' AND object_id = OBJECT_ID('fin.Project'))
    CREATE INDEX IX_fin_Project_Picker ON fin.Project (CompanyId, IsActive) INCLUDE (Name, CostCentreId, LocationId, Status);
GO

IF OBJECT_ID('fin.VoucherType') IS NULL
CREATE TABLE fin.VoucherType
(
    VoucherTypeId SMALLINT     NOT NULL CONSTRAINT PK_fin_VoucherType PRIMARY KEY,
    Name          NVARCHAR(40) NOT NULL,
    ShortCode     VARCHAR(4)   NOT NULL,
    HasItems      BIT          NOT NULL,
    StockEffect   TINYINT      NOT NULL,      -- 0 none, 1 in, 2 out, 3 both
    PostsLedger   BIT          NOT NULL,
    IsGstDocument BIT          NOT NULL,
    SortOrder     SMALLINT     NOT NULL
);
GO
;WITH t (Id, Name, Code, HasItems, Stock, Posts, Gst) AS (
    SELECT * FROM (VALUES
        (1,  N'Sales Invoice',       'SI',  1, 2, 1, 1),
        (2,  N'Purchase',            'PI',  1, 1, 1, 0),
        (3,  N'Receipt',             'RV',  0, 0, 1, 0),
        (4,  N'Payment',             'PV',  0, 0, 1, 0),
        (5,  N'Journal',             'JV',  0, 0, 1, 0),
        (6,  N'Contra',              'CV',  0, 0, 1, 0),
        (7,  N'Credit Note',         'CN',  1, 1, 1, 1),
        (8,  N'Debit Note',          'DN',  1, 2, 1, 1),
        (9,  N'Sales Order',         'SO',  1, 0, 0, 0),
        (10, N'Purchase Order',      'PO',  1, 0, 0, 0),
        (11, N'Delivery Note',       'DC',  1, 2, 0, 1),
        (12, N'Receipt Note',        'GRN', 1, 1, 0, 0),
        (13, N'Stock Journal',       'SJ',  1, 3, 1, 0),
        (14, N'Physical Stock',      'PS',  1, 3, 1, 0),
        (15, N'Branch Transfer Out', 'BTO', 1, 2, 1, 1),
        (16, N'Branch Transfer In',  'BTI', 1, 1, 1, 0),
        (17, N'Job Work Out',        'JWO', 1, 2, 0, 1),
        (18, N'Job Work In',         'JWI', 1, 1, 0, 0),
        (19, N'Proforma Invoice',    'PF',  1, 0, 0, 0),
        (20, N'Godown Transfer',     'GT',  1, 3, 0, 0)
    ) v (Id, Name, Code, HasItems, Stock, Posts, Gst)
)
MERGE fin.VoucherType AS d
USING t ON d.VoucherTypeId = t.Id
WHEN MATCHED THEN UPDATE SET Name = t.Name, ShortCode = t.Code, HasItems = t.HasItems, StockEffect = t.Stock,
                             PostsLedger = t.Posts, IsGstDocument = t.Gst, SortOrder = t.Id
WHEN NOT MATCHED THEN INSERT (VoucherTypeId, Name, ShortCode, HasItems, StockEffect, PostsLedger, IsGstDocument, SortOrder)
                      VALUES (t.Id, t.Name, t.Code, t.HasItems, t.Stock, t.Posts, t.Gst, t.Id);
GO

IF OBJECT_ID('fin.VoucherSeries') IS NULL
CREATE TABLE fin.VoucherSeries
(
    SeriesId         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_VoucherSeries PRIMARY KEY,
    CompanyId        INT           NOT NULL,
    VoucherTypeId    SMALLINT      NOT NULL CONSTRAINT FK_fin_VoucherSeries_Type REFERENCES fin.VoucherType (VoucherTypeId),
    LocationId       INT           NOT NULL,
    Name             NVARCHAR(60)  NOT NULL,
    PrefixText       NVARCHAR(10)  NULL,
    SuffixText       NVARCHAR(10)  NULL,
    Separator        NCHAR(1)      NULL,                    -- '/', '-', '.' or NULL = none
    IncludeBranch    BIT           NOT NULL CONSTRAINT DF_fin_VoucherSeries_Branch DEFAULT (0),
    FyFormat         TINYINT       NOT NULL CONSTRAINT DF_fin_VoucherSeries_Fy DEFAULT (0),       -- 0 none, 1 27-28, 2 2027-28, 3 2728
    IncludeMonth     BIT           NOT NULL CONSTRAINT DF_fin_VoucherSeries_Month DEFAULT (0),
    PartOrder        VARCHAR(20)   NOT NULL CONSTRAINT DF_fin_VoucherSeries_Order DEFAULT ('P,B,Y,M,N,S'),
    Digits           TINYINT       NOT NULL CONSTRAINT DF_fin_VoucherSeries_Digits DEFAULT (4),
    StartNo          INT           NOT NULL CONSTRAINT DF_fin_VoucherSeries_Start DEFAULT (1),
    RestartOn        TINYINT       NOT NULL CONSTRAINT DF_fin_VoucherSeries_Restart DEFAULT (1),  -- 0 never, 1 yearly, 2 monthly
    Method           TINYINT       NOT NULL CONSTRAINT DF_fin_VoucherSeries_Method DEFAULT (1),   -- 1 automatic, 2 automatic + override, 3 manual
    RenumberOn       BIT           NOT NULL CONSTRAINT DF_fin_VoucherSeries_Renumber DEFAULT (1),
    PreventDuplicate BIT           NOT NULL CONSTRAINT DF_fin_VoucherSeries_NoDup DEFAULT (1),
    AllowedRoleIds   VARCHAR(100)  NULL,                    -- NULL = every role
    IsDefault        BIT           NOT NULL CONSTRAINT DF_fin_VoucherSeries_Default DEFAULT (0),
    IsActive         BIT           NOT NULL CONSTRAINT DF_fin_VoucherSeries_Active DEFAULT (1),
    CreatedBy        INT           NULL,
    CreatedAt        DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_VoucherSeries_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy       INT           NULL,
    ModifiedAt       DATETIME2(0)  NULL,
    CONSTRAINT UQ_fin_VoucherSeries_Name UNIQUE (CompanyId, VoucherTypeId, LocationId, Name),
    CONSTRAINT CK_fin_VoucherSeries_Digits CHECK (Digits BETWEEN 3 AND 6),
    CONSTRAINT CK_fin_VoucherSeries_Start CHECK (StartNo >= 1)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_VoucherSeries_Default' AND object_id = OBJECT_ID('fin.VoucherSeries'))
    CREATE UNIQUE INDEX UX_fin_VoucherSeries_Default ON fin.VoucherSeries (CompanyId, VoucherTypeId, LocationId) WHERE IsDefault = 1;
GO

IF OBJECT_ID('fin.UserSeriesDefault') IS NULL
CREATE TABLE fin.UserSeriesDefault
(
    CompanyId     INT      NOT NULL,
    UserId        INT      NOT NULL,
    VoucherTypeId SMALLINT NOT NULL,
    LocationId    INT      NOT NULL,
    SeriesId      INT      NOT NULL CONSTRAINT FK_fin_UserSeriesDefault_Series REFERENCES fin.VoucherSeries (SeriesId),
    CONSTRAINT PK_fin_UserSeriesDefault PRIMARY KEY (CompanyId, UserId, VoucherTypeId, LocationId)
);
GO

IF OBJECT_ID('fin.SeriesCounter') IS NULL
CREATE TABLE fin.SeriesCounter
(
    SeriesId  INT         NOT NULL CONSTRAINT FK_fin_SeriesCounter_Series REFERENCES fin.VoucherSeries (SeriesId),
    PeriodKey VARCHAR(7)  NOT NULL,                         -- 2027-28, 2027-12 or ALL
    LastNo    INT         NOT NULL,
    CONSTRAINT PK_fin_SeriesCounter PRIMARY KEY (SeriesId, PeriodKey)
);
GO

IF OBJECT_ID('fin.ApprovalRule') IS NULL
CREATE TABLE fin.ApprovalRule
(
    ApprovalRuleId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_ApprovalRule PRIMARY KEY,
    CompanyId      INT           NOT NULL,
    VoucherTypeId  SMALLINT      NOT NULL CONSTRAINT FK_fin_ApprovalRule_Type REFERENCES fin.VoucherType (VoucherTypeId),
    LocationId     INT           NOT NULL CONSTRAINT DF_fin_ApprovalRule_Location DEFAULT (0),   -- 0 = every branch
    MinAmount      DECIMAL(18,2) NOT NULL,
    ApproverRoleId INT           NOT NULL,
    IsActive       BIT           NOT NULL CONSTRAINT DF_fin_ApprovalRule_Active DEFAULT (1),
    CONSTRAINT CK_fin_ApprovalRule_Amount CHECK (MinAmount >= 0)
);
GO

IF OBJECT_ID('fin.MasterAudit') IS NULL
CREATE TABLE fin.MasterAudit
(
    AuditId    BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_MasterAudit PRIMARY KEY,
    CompanyId  INT           NOT NULL,
    EntityName VARCHAR(40)   NOT NULL,                      -- Setting, CostCentre, Project, VoucherSeries, Branch, FinancialYear, ApprovalRule
    EntityId   INT           NOT NULL,
    Action     CHAR(1)       NOT NULL,                      -- C created, U changed, D deactivated / deleted
    Changes    NVARCHAR(MAX) NOT NULL,                      -- JSON [{ "field", "old", "new" }], written by the API
    UserId     INT           NULL,
    At         DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_MasterAudit_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    Ip         VARCHAR(45)   NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_MasterAudit_Entity' AND object_id = OBJECT_ID('fin.MasterAudit'))
    CREATE INDEX IX_fin_MasterAudit_Entity ON fin.MasterAudit (CompanyId, EntityName, EntityId, At);
GO

/* -----------------------------------------------------------------------------
   3. Defaults
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_EnsureDefaults
    @CompanyId INT,
    @UserId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    BEGIN TRANSACTION;

    /* settings with their defaults (a value already chosen is never touched) */
    INSERT INTO fin.Setting (CompanyId, LocationId, SettingKey, SettingValue, ModifiedBy)
    SELECT @CompanyId, 0, d.K, d.V, @UserId
    FROM (VALUES
        ('Finance.Enabled', N'0'),
        ('Books.StartDate', N''),
        ('Books.FyStartMonth', N'4'),
        ('Qty.Decimals', N'2'),
        ('Rate.Decimals', N'2'),
        ('Invoice.Rounding', N'1'),             -- 0 none, 0.5, 1
        ('Voucher.DateDefault', N'Today'),      -- Today / LastUsed
        ('Stock.ReduceOn', N'Invoice'),         -- Invoice / Despatch
        ('Stock.Negative', N'Warn'),            -- Allow / Warn / Block
        ('Stock.Costing', N'Average'),          -- Average / FIFO
        ('Stock.TrackingAllowed', N'1'),
        ('Party.CreditLimitMode', N'Warn'),     -- Warn / Block
        ('Party.DefaultCreditDays', N'30'),
        ('Party.OverdueWarning', N'1'),
        ('Approval.Enabled', N'0'),
        ('Print.UpiId', N''),
        ('Print.UpiName', N'')
    ) d (K, V)
    WHERE NOT EXISTS (SELECT 1 FROM fin.Setting s WHERE s.CompanyId = @CompanyId AND s.LocationId = 0 AND s.SettingKey = d.K);

    /* the financial year of today (April - March) */
    DECLARE @FyStart DATE = DATEFROMPARTS(CASE WHEN MONTH(@Today) >= 4 THEN YEAR(@Today) ELSE YEAR(@Today) - 1 END, 4, 1);
    IF NOT EXISTS (SELECT 1 FROM fin.FinancialYear WHERE CompanyId = @CompanyId)
        INSERT INTO fin.FinancialYear (CompanyId, Name, StartDate, EndDate, IsBooksStartYear)
        VALUES (@CompanyId,
                CAST(YEAR(@FyStart) AS VARCHAR(4)) + '-' + RIGHT(CAST(YEAR(@FyStart) + 1 AS VARCHAR(4)), 2),
                @FyStart, DATEADD(DAY, -1, DATEADD(YEAR, 1, @FyStart)), 1);

    /* one head office: the first active branch, when none is marked */
    IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE CompanyId = @CompanyId AND IsHeadOffice = 1)
        UPDATE dbo.Locations SET IsHeadOffice = 1
        WHERE LocationId = (SELECT TOP 1 LocationId FROM dbo.Locations WHERE CompanyId = @CompanyId ORDER BY IsActive DESC, LocationId);

    /* every branch: cost centre General (default) */
    INSERT INTO fin.CostCentre (CompanyId, LocationId, Name, IsDefault, CreatedBy)
    SELECT @CompanyId, l.LocationId, N'General', 1, @UserId
    FROM dbo.Locations l
    WHERE l.CompanyId = @CompanyId
      AND NOT EXISTS (SELECT 1 FROM fin.CostCentre c WHERE c.CompanyId = @CompanyId AND c.LocationId = l.LocationId AND c.IsDefault = 1)
      AND NOT EXISTS (SELECT 1 FROM fin.CostCentre c WHERE c.CompanyId = @CompanyId AND c.LocationId = l.LocationId AND c.Name = N'General');

    /* every default cost centre: project General (default) */
    INSERT INTO fin.Project (CompanyId, CostCentreId, LocationId, Name, IsDefault, CreatedBy)
    SELECT @CompanyId, c.CostCentreId, c.LocationId, N'General', 1, @UserId
    FROM fin.CostCentre c
    WHERE c.CompanyId = @CompanyId AND c.IsDefault = 1
      AND NOT EXISTS (SELECT 1 FROM fin.Project p WHERE p.CompanyId = @CompanyId AND p.CostCentreId = c.CostCentreId AND p.IsDefault = 1)
      AND NOT EXISTS (SELECT 1 FROM fin.Project p WHERE p.CompanyId = @CompanyId AND p.CostCentreId = c.CostCentreId AND p.Name = N'General');

    /* every branch and voucher type: series Main (default), e.g. SI/0001 restarting yearly */
    INSERT INTO fin.VoucherSeries (CompanyId, VoucherTypeId, LocationId, Name, PrefixText, Separator, IsDefault, CreatedBy)
    SELECT @CompanyId, t.VoucherTypeId, l.LocationId, N'Main', t.ShortCode, N'/', 1, @UserId
    FROM dbo.Locations l
    CROSS JOIN fin.VoucherType t
    WHERE l.CompanyId = @CompanyId
      AND NOT EXISTS (SELECT 1 FROM fin.VoucherSeries s
                      WHERE s.CompanyId = @CompanyId AND s.VoucherTypeId = t.VoucherTypeId AND s.LocationId = l.LocationId);

    COMMIT TRANSACTION;
END
GO

/* -----------------------------------------------------------------------------
   4. Settings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Settings_Get
    @CompanyId  INT,
    @LocationId INT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SELECT s.SettingKey, s.SettingValue, s.ModifiedBy, s.ModifiedAt, u.FullName AS ModifiedByName
    FROM fin.Setting s
    LEFT JOIN dbo.Users u ON u.UserId = s.ModifiedBy
    WHERE s.CompanyId = @CompanyId AND s.LocationId = @LocationId
    ORDER BY s.SettingKey;
END
GO

/* one setting; the API checks the value and writes the audit row with the same call */
CREATE OR ALTER PROCEDURE fin.sp_Setting_Save
    @CompanyId  INT,
    @LocationId INT = 0,
    @SettingKey VARCHAR(60),
    @Value      NVARCHAR(400),
    @UserId     INT,
    @Ip         VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Old NVARCHAR(400), @Id INT;
    SELECT @Old = SettingValue, @Id = SettingId FROM fin.Setting
    WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND SettingKey = @SettingKey;

    IF @Id IS NOT NULL AND @Old = @Value
    BEGIN
        SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @Id AS Id, CAST(0 AS BIT) AS Changed;
        RETURN;
    END

    BEGIN TRANSACTION;
    IF @Id IS NULL
    BEGIN
        INSERT INTO fin.Setting (CompanyId, LocationId, SettingKey, SettingValue, ModifiedBy)
        VALUES (@CompanyId, @LocationId, @SettingKey, @Value, @UserId);
        SET @Id = SCOPE_IDENTITY();
    END
    ELSE
        UPDATE fin.Setting SET SettingValue = @Value, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE SettingId = @Id;

    INSERT INTO fin.MasterAudit (CompanyId, EntityName, EntityId, Action, Changes, UserId, Ip)
    VALUES (@CompanyId, 'Setting', @Id, CASE WHEN @Old IS NULL THEN 'C' ELSE 'U' END,
            N'[{"field":"' + @SettingKey + N'","old":"' + ISNULL(STRING_ESCAPE(@Old, 'json'), N'') + N'","new":"' + STRING_ESCAPE(@Value, 'json') + N'"}]',
            @UserId, @Ip);
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, N'Saved.' AS Message, @Id AS Id, CAST(1 AS BIT) AS Changed;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_FinancialYear_List
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT FinYearId, Name, StartDate, EndDate, IsBooksStartYear
    FROM fin.FinancialYear WHERE CompanyId = @CompanyId ORDER BY StartDate DESC;
END
GO

/* sets the books start date: the year that holds it becomes the books start year (created when missing) */
CREATE OR ALTER PROCEDURE fin.sp_BooksStart_Save
    @CompanyId INT,
    @StartDate DATE,
    @UserId    INT,
    @Ip        VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @FyStart DATE = DATEFROMPARTS(CASE WHEN MONTH(@StartDate) >= 4 THEN YEAR(@StartDate) ELSE YEAR(@StartDate) - 1 END, 4, 1);
    DECLARE @Name VARCHAR(9) = CAST(YEAR(@FyStart) AS VARCHAR(4)) + '-' + RIGHT(CAST(YEAR(@FyStart) + 1 AS VARCHAR(4)), 2);

    BEGIN TRANSACTION;
    IF NOT EXISTS (SELECT 1 FROM fin.FinancialYear WHERE CompanyId = @CompanyId AND StartDate = @FyStart)
        INSERT INTO fin.FinancialYear (CompanyId, Name, StartDate, EndDate)
        VALUES (@CompanyId, @Name, @FyStart, DATEADD(DAY, -1, DATEADD(YEAR, 1, @FyStart)));

    UPDATE fin.FinancialYear SET IsBooksStartYear = CASE WHEN StartDate = @FyStart THEN 1 ELSE 0 END
    WHERE CompanyId = @CompanyId;

    /* years before the books start are of no use: drop them while nothing refers to them */
    DELETE FROM fin.FinancialYear WHERE CompanyId = @CompanyId AND StartDate < @FyStart;
    COMMIT TRANSACTION;

    EXEC fin.sp_Setting_Save @CompanyId = @CompanyId, @LocationId = 0, @SettingKey = 'Books.StartDate',
         @Value = @StartDate, @UserId = @UserId, @Ip = @Ip;
END
GO

/* -----------------------------------------------------------------------------
   5. Branches & GST
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Branch_List
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT LocationId, LocationName, LocationCode, IsActive, IsHeadOffice, GSTIN, GstRegType, LegalName, TradeName,
           StateCode, InvoiceAddress, InvoicePin
    FROM dbo.Locations
    WHERE CompanyId = @CompanyId
    ORDER BY IsHeadOffice DESC, LocationName;
END
GO

/* the old values come back so the API can write the audit (old -> new) */
CREATE OR ALTER PROCEDURE fin.sp_Branch_SaveGst
    @CompanyId      INT,
    @LocationId     INT,
    @LocationCode   NVARCHAR(5),
    @GSTIN          CHAR(15),
    @GstRegType     TINYINT,
    @LegalName      NVARCHAR(200),
    @TradeName      NVARCHAR(200),
    @StateCode      CHAR(2),
    @InvoiceAddress NVARCHAR(500),
    @InvoicePin     VARCHAR(10),
    @IsHeadOffice   BIT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId)
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'Branch not found.' AS Message, 0 AS Id; RETURN;
    END
    /* several branches may share one GSTIN (branches in one state under one registration) */
    IF @LocationCode IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.Locations WHERE CompanyId = @CompanyId AND LocationCode = @LocationCode AND LocationId <> @LocationId)
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'Another branch already has the code ' + @LocationCode + N'.' AS Message, 0 AS Id; RETURN;
    END

    BEGIN TRANSACTION;
    IF @IsHeadOffice = 1
        UPDATE dbo.Locations SET IsHeadOffice = 0 WHERE CompanyId = @CompanyId AND LocationId <> @LocationId AND IsHeadOffice = 1;

    UPDATE dbo.Locations
    SET LocationCode = @LocationCode, GSTIN = @GSTIN, GstRegType = @GstRegType, LegalName = @LegalName, TradeName = @TradeName,
        StateCode = @StateCode, InvoiceAddress = @InvoiceAddress, InvoicePin = @InvoicePin,
        IsHeadOffice = CASE WHEN @IsHeadOffice = 1 THEN 1
                            WHEN IsHeadOffice = 1 THEN 1   -- the head office is moved by marking another branch
                            ELSE 0 END
    WHERE LocationId = @LocationId AND CompanyId = @CompanyId;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, N'Branch saved.' AS Message, @LocationId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   6. Cost centres & projects
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Structure_List
    @CompanyId      INT,
    @IncludeInactive BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.CostCentreId, c.LocationId, c.Code, c.Name, c.IsDefault, c.IsActive
    FROM fin.CostCentre c
    WHERE c.CompanyId = @CompanyId AND (@IncludeInactive = 1 OR c.IsActive = 1)
    ORDER BY c.LocationId, c.IsDefault DESC, c.Name;

    SELECT p.FinProjectId, p.CostCentreId, p.LocationId, p.Code, p.Name, p.CustomerLedgerId, p.StartDate, p.EndDate,
           p.Status, p.IsDefault, p.IsActive
    FROM fin.Project p
    WHERE p.CompanyId = @CompanyId AND (@IncludeInactive = 1 OR p.IsActive = 1)
    ORDER BY p.CostCentreId, p.IsDefault DESC, p.Name;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_CostCentre_Save
    @CompanyId    INT,
    @CostCentreId INT = 0,
    @LocationId   INT,
    @Code         VARCHAR(20) = NULL,
    @Name         NVARCHAR(100),
    @IsActive     BIT = 1,
    @UserId       INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Name = LTRIM(RTRIM(@Name));
    IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Branch not found.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM fin.CostCentre WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND Name = @Name AND CostCentreId <> @CostCentreId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'This branch already has a cost centre called ' + @Name + N'.' AS Message, 0 AS Id; RETURN; END

    IF @CostCentreId = 0
    BEGIN
        INSERT INTO fin.CostCentre (CompanyId, LocationId, Code, Name, CreatedBy)
        VALUES (@CompanyId, @LocationId, @Code, @Name, @UserId);
        SET @CostCentreId = SCOPE_IDENTITY();
        /* every cost centre starts with its own default project */
        INSERT INTO fin.Project (CompanyId, CostCentreId, LocationId, Name, IsDefault, CreatedBy)
        VALUES (@CompanyId, @CostCentreId, @LocationId, N'General', 1, @UserId);
        SELECT CAST(1 AS BIT) AS Success, N'Cost centre added.' AS Message, @CostCentreId AS Id;
        RETURN;
    END

    DECLARE @WasDefault BIT, @OldLocation INT;
    SELECT @WasDefault = IsDefault, @OldLocation = LocationId FROM fin.CostCentre WHERE CostCentreId = @CostCentreId AND CompanyId = @CompanyId;
    IF @WasDefault IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Cost centre not found.' AS Message, 0 AS Id; RETURN; END
    IF @OldLocation <> @LocationId
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'A cost centre cannot move to another branch.' AS Message, 0 AS Id; RETURN; END
    IF @IsActive = 0 AND @WasDefault = 1
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The default cost centre of a branch cannot be deactivated.' AS Message, 0 AS Id; RETURN; END

    BEGIN TRANSACTION;
    UPDATE fin.CostCentre SET Code = @Code, Name = @Name, IsActive = @IsActive, ModifiedBy = @UserId,
                              ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE CostCentreId = @CostCentreId;
    IF @IsActive = 0
        UPDATE fin.Project SET IsActive = 0, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE CostCentreId = @CostCentreId AND IsActive = 1;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'Cost centre saved.' AS Message, @CostCentreId AS Id;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Project_Save
    @CompanyId        INT,
    @FinProjectId     INT = 0,
    @CostCentreId     INT,
    @Code             VARCHAR(20) = NULL,
    @Name             NVARCHAR(150),
    @CustomerLedgerId INT = NULL,
    @StartDate        DATE = NULL,
    @EndDate          DATE = NULL,
    @Status           TINYINT = 1,
    @IsActive         BIT = 1,
    @UserId           INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Name = LTRIM(RTRIM(@Name));
    DECLARE @LocationId INT = (SELECT LocationId FROM fin.CostCentre WHERE CostCentreId = @CostCentreId AND CompanyId = @CompanyId AND IsActive = 1);
    IF @LocationId IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose an active cost centre.' AS Message, 0 AS Id; RETURN; END
    IF @EndDate IS NOT NULL AND @StartDate IS NOT NULL AND @EndDate < @StartDate
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The end date is before the start date.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM fin.Project WHERE CompanyId = @CompanyId AND CostCentreId = @CostCentreId AND Name = @Name AND FinProjectId <> @FinProjectId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'This cost centre already has a project called ' + @Name + N'.' AS Message, 0 AS Id; RETURN; END

    IF @FinProjectId = 0
    BEGIN
        INSERT INTO fin.Project (CompanyId, CostCentreId, LocationId, Code, Name, CustomerLedgerId, StartDate, EndDate, Status, CreatedBy)
        VALUES (@CompanyId, @CostCentreId, @LocationId, @Code, @Name, @CustomerLedgerId, @StartDate, @EndDate, @Status, @UserId);
        SELECT CAST(1 AS BIT) AS Success, N'Project added.' AS Message, CAST(SCOPE_IDENTITY() AS INT) AS Id;
        RETURN;
    END

    DECLARE @WasDefault BIT, @OldCc INT;
    SELECT @WasDefault = IsDefault, @OldCc = CostCentreId FROM fin.Project WHERE FinProjectId = @FinProjectId AND CompanyId = @CompanyId;
    IF @WasDefault IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Project not found.' AS Message, 0 AS Id; RETURN; END
    IF @WasDefault = 1 AND (@IsActive = 0 OR @Status = 2)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The default project of a cost centre cannot be closed or deactivated.' AS Message, 0 AS Id; RETURN; END
    IF @WasDefault = 1 AND @OldCc <> @CostCentreId
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The default project cannot move to another cost centre.' AS Message, 0 AS Id; RETURN; END

    UPDATE fin.Project
    SET CostCentreId = @CostCentreId, LocationId = @LocationId, Code = @Code, Name = @Name, CustomerLedgerId = @CustomerLedgerId,
        StartDate = @StartDate, EndDate = @EndDate, Status = @Status, IsActive = @IsActive,
        ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE FinProjectId = @FinProjectId;
    SELECT CAST(1 AS BIT) AS Success, N'Project saved.' AS Message, @FinProjectId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   7. Numbering
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Series_List
    @CompanyId     INT,
    @VoucherTypeId SMALLINT = NULL,
    @LocationId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT s.SeriesId, s.VoucherTypeId, t.Name AS VoucherTypeName, s.LocationId, l.LocationName, l.LocationCode,
           s.Name, s.PrefixText, s.SuffixText, s.Separator, s.IncludeBranch, s.FyFormat, s.IncludeMonth, s.PartOrder,
           s.Digits, s.StartNo, s.RestartOn, s.Method, s.RenumberOn, s.PreventDuplicate, s.AllowedRoleIds,
           s.IsDefault, s.IsActive,
           ISNULL((SELECT MAX(c.LastNo) FROM fin.SeriesCounter c WHERE c.SeriesId = s.SeriesId), 0) AS LastNo
    FROM fin.VoucherSeries s
    JOIN fin.VoucherType t ON t.VoucherTypeId = s.VoucherTypeId
    JOIN dbo.Locations l ON l.LocationId = s.LocationId
    WHERE s.CompanyId = @CompanyId
      AND (@VoucherTypeId IS NULL OR s.VoucherTypeId = @VoucherTypeId)
      AND (@LocationId IS NULL OR s.LocationId = @LocationId)
    ORDER BY t.SortOrder, l.LocationName, s.IsDefault DESC, s.Name;

    SELECT d.UserId, d.VoucherTypeId, d.LocationId, d.SeriesId, u.FullName
    FROM fin.UserSeriesDefault d
    LEFT JOIN dbo.Users u ON u.UserId = d.UserId
    WHERE d.CompanyId = @CompanyId;

    -- the people and roles to choose from (default series per user, who may use a series)
    SELECT u.UserId, u.FullName
    FROM dbo.Users u
    WHERE u.CompanyId = @CompanyId AND ISNULL(u.IsActive, 1) = 1
    ORDER BY u.FullName;

    SELECT r.RoleId, r.RoleName
    FROM dbo.Roles r
    WHERE r.CompanyId = @CompanyId AND ISNULL(r.IsActive, 1) = 1
    ORDER BY r.RoleName;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Series_Save
    @CompanyId        INT,
    @SeriesId         INT = 0,
    @VoucherTypeId    SMALLINT,
    @LocationId       INT,
    @Name             NVARCHAR(60),
    @PrefixText       NVARCHAR(10) = NULL,
    @SuffixText       NVARCHAR(10) = NULL,
    @Separator        NCHAR(1) = NULL,
    @IncludeBranch    BIT = 0,
    @FyFormat         TINYINT = 0,
    @IncludeMonth     BIT = 0,
    @PartOrder        VARCHAR(20) = 'P,B,Y,M,N,S',
    @Digits           TINYINT = 4,
    @StartNo          INT = 1,
    @RestartOn        TINYINT = 1,
    @Method           TINYINT = 1,
    @RenumberOn       BIT = 1,
    @PreventDuplicate BIT = 1,
    @AllowedRoleIds   VARCHAR(100) = NULL,
    @IsDefault        BIT = 0,
    @IsActive         BIT = 1,
    @UserId           INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Name = LTRIM(RTRIM(@Name));
    IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Branch not found.' AS Message, 0 AS Id; RETURN; END
    IF NOT EXISTS (SELECT 1 FROM fin.VoucherType WHERE VoucherTypeId = @VoucherTypeId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Unknown voucher type.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM fin.VoucherSeries WHERE CompanyId = @CompanyId AND VoucherTypeId = @VoucherTypeId AND LocationId = @LocationId
                                                AND Name = @Name AND SeriesId <> @SeriesId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'This branch already has a series called ' + @Name + N' for this voucher type.' AS Message, 0 AS Id; RETURN; END

    DECLARE @WasDefault BIT = 0;
    IF @SeriesId <> 0
    BEGIN
        SELECT @WasDefault = IsDefault FROM fin.VoucherSeries WHERE SeriesId = @SeriesId AND CompanyId = @CompanyId;
        IF @@ROWCOUNT = 0
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'Series not found.' AS Message, 0 AS Id; RETURN; END
        IF @WasDefault = 1 AND (@IsDefault = 0 OR @IsActive = 0)
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'Make another series the default first.' AS Message, 0 AS Id; RETURN; END
    END
    IF @IsDefault = 1 AND @IsActive = 0
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The default series must be active.' AS Message, 0 AS Id; RETURN; END

    BEGIN TRANSACTION;
    IF @IsDefault = 1
        UPDATE fin.VoucherSeries SET IsDefault = 0
        WHERE CompanyId = @CompanyId AND VoucherTypeId = @VoucherTypeId AND LocationId = @LocationId AND IsDefault = 1 AND SeriesId <> @SeriesId;

    IF @SeriesId = 0
    BEGIN
        /* the first series of a type and branch is always the default */
        IF NOT EXISTS (SELECT 1 FROM fin.VoucherSeries WHERE CompanyId = @CompanyId AND VoucherTypeId = @VoucherTypeId AND LocationId = @LocationId AND IsDefault = 1)
            SET @IsDefault = 1;
        INSERT INTO fin.VoucherSeries (CompanyId, VoucherTypeId, LocationId, Name, PrefixText, SuffixText, Separator, IncludeBranch, FyFormat,
                                       IncludeMonth, PartOrder, Digits, StartNo, RestartOn, Method, RenumberOn, PreventDuplicate,
                                       AllowedRoleIds, IsDefault, IsActive, CreatedBy)
        VALUES (@CompanyId, @VoucherTypeId, @LocationId, @Name, @PrefixText, @SuffixText, @Separator, @IncludeBranch, @FyFormat,
                @IncludeMonth, @PartOrder, @Digits, @StartNo, @RestartOn, @Method, @RenumberOn, @PreventDuplicate,
                @AllowedRoleIds, @IsDefault, @IsActive, @UserId);
        SET @SeriesId = SCOPE_IDENTITY();
    END
    ELSE
        UPDATE fin.VoucherSeries
        SET Name = @Name, PrefixText = @PrefixText, SuffixText = @SuffixText, Separator = @Separator, IncludeBranch = @IncludeBranch,
            FyFormat = @FyFormat, IncludeMonth = @IncludeMonth, PartOrder = @PartOrder, Digits = @Digits, StartNo = @StartNo,
            RestartOn = @RestartOn, Method = @Method, RenumberOn = @RenumberOn, PreventDuplicate = @PreventDuplicate,
            AllowedRoleIds = @AllowedRoleIds, IsDefault = @IsDefault, IsActive = @IsActive,
            ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE SeriesId = @SeriesId;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, N'Series saved.' AS Message, @SeriesId AS Id;
END
GO

/* a user's default series for a type and branch; @SeriesId NULL removes it */
CREATE OR ALTER PROCEDURE fin.sp_UserSeriesDefault_Save
    @CompanyId     INT,
    @UserId        INT,
    @VoucherTypeId SMALLINT,
    @LocationId    INT,
    @SeriesId      INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DELETE FROM fin.UserSeriesDefault WHERE CompanyId = @CompanyId AND UserId = @UserId AND VoucherTypeId = @VoucherTypeId AND LocationId = @LocationId;
    IF @SeriesId IS NOT NULL
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM fin.VoucherSeries WHERE SeriesId = @SeriesId AND CompanyId = @CompanyId AND VoucherTypeId = @VoucherTypeId
                                                        AND LocationId = @LocationId AND IsActive = 1)
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose an active series of this voucher type and branch.' AS Message, 0 AS Id; RETURN; END
        INSERT INTO fin.UserSeriesDefault (CompanyId, UserId, VoucherTypeId, LocationId, SeriesId)
        VALUES (@CompanyId, @UserId, @VoucherTypeId, @LocationId, @SeriesId);
    END
    SELECT CAST(1 AS BIT) AS Success, N'Saved.' AS Message, ISNULL(@SeriesId, 0) AS Id;
END
GO

/* -----------------------------------------------------------------------------
   8. Approvals
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ApprovalRule_List
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT a.ApprovalRuleId, a.VoucherTypeId, t.Name AS VoucherTypeName, a.LocationId, a.MinAmount, a.ApproverRoleId, a.IsActive
    FROM fin.ApprovalRule a
    JOIN fin.VoucherType t ON t.VoucherTypeId = a.VoucherTypeId
    WHERE a.CompanyId = @CompanyId
    ORDER BY t.SortOrder, a.MinAmount;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_ApprovalRule_Save
    @CompanyId      INT,
    @ApprovalRuleId INT = 0,
    @VoucherTypeId  SMALLINT,
    @LocationId     INT = 0,
    @MinAmount      DECIMAL(18,2),
    @ApproverRoleId INT,
    @IsActive       BIT = 1
AS
BEGIN
    SET NOCOUNT ON;
    IF @MinAmount < 0
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The amount cannot be negative.' AS Message, 0 AS Id; RETURN; END
    IF @ApprovalRuleId = 0
    BEGIN
        INSERT INTO fin.ApprovalRule (CompanyId, VoucherTypeId, LocationId, MinAmount, ApproverRoleId, IsActive)
        VALUES (@CompanyId, @VoucherTypeId, @LocationId, @MinAmount, @ApproverRoleId, @IsActive);
        SELECT CAST(1 AS BIT) AS Success, N'Rule added.' AS Message, CAST(SCOPE_IDENTITY() AS INT) AS Id;
        RETURN;
    END
    UPDATE fin.ApprovalRule SET VoucherTypeId = @VoucherTypeId, LocationId = @LocationId, MinAmount = @MinAmount,
                                ApproverRoleId = @ApproverRoleId, IsActive = @IsActive
    WHERE ApprovalRuleId = @ApprovalRuleId AND CompanyId = @CompanyId;
    IF @@ROWCOUNT = 0
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Rule not found.' AS Message, 0 AS Id; RETURN; END
    SELECT CAST(1 AS BIT) AS Success, N'Rule saved.' AS Message, @ApprovalRuleId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   9. Audit
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_MasterAudit_Write
    @CompanyId  INT,
    @EntityName VARCHAR(40),
    @EntityId   INT,
    @Action     CHAR(1),
    @Changes    NVARCHAR(MAX),
    @UserId     INT,
    @Ip         VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    INSERT INTO fin.MasterAudit (CompanyId, EntityName, EntityId, Action, Changes, UserId, Ip)
    VALUES (@CompanyId, @EntityName, @EntityId, @Action, @Changes, @UserId, @Ip);
END
GO

CREATE OR ALTER PROCEDURE fin.sp_MasterAudit_List
    @CompanyId  INT,
    @EntityName VARCHAR(40),
    @EntityId   INT = NULL,
    @Top        INT = 200
AS
BEGIN
    SET NOCOUNT ON;
    SELECT TOP (@Top) a.AuditId, a.EntityName, a.EntityId, a.Action, a.Changes, a.UserId, u.FullName AS UserName, a.At
    FROM fin.MasterAudit a
    LEFT JOIN dbo.Users u ON u.UserId = a.UserId
    WHERE a.CompanyId = @CompanyId AND a.EntityName = @EntityName AND (@EntityId IS NULL OR a.EntityId = @EntityId)
    ORDER BY a.At DESC, a.AuditId DESC;
END
GO

/* -----------------------------------------------------------------------------
   10. Defaults for every company already in this database
   ----------------------------------------------------------------------------- */
DECLARE @c INT;
DECLARE companies CURSOR LOCAL FAST_FORWARD FOR SELECT DISTINCT CompanyId FROM dbo.Locations WHERE CompanyId > 0;
OPEN companies;
FETCH NEXT FROM companies INTO @c;
WHILE @@FETCH_STATUS = 0
BEGIN
    EXEC fin.sp_EnsureDefaults @CompanyId = @c;
    FETCH NEXT FROM companies INTO @c;
END
CLOSE companies;
DEALLOCATE companies;
GO

PRINT 'Finance foundation (page 1) is in place. Finance stays off until switched on.';
GO
