/* =============================================================================
   ProjectDB (company database) · 92 · Finance: GST overrides
   -----------------------------------------------------------------------------
   How sales to a party are taxed beyond the normal CGST + SGST / IGST rule:
     fin.Ledger           NEW nullable columns GstSupplyType (1 Normal, 2 Export under LUT,
                          3 Export with IGST, 4 SEZ under LUT, 5 SEZ with IGST, 6 Deemed export,
                          7 Merchant export), GstTds (the party deducts GST TDS), Country
                          (an overseas party). GstRegType gets two values: 6 UIN holder,
                          7 Overseas.
     fin.BranchLut        NEW: the LUT / bond of each branch, one row per period (kept, so an old
                          invoice prints the LUT of its date)
     fin.sp_Ledger_GstGet, fin.sp_Ledger_GstSet       read and written beside fin.sp_Ledger_Save
     fin.sp_BranchLut_List, fin.sp_BranchLut_Save     Finance Settings › Branches & GST
     fin.sp_Gst_Context   again (script 89's): the party's supply type and TDS, the branch's LUT
                          valid on the voucher date (@AsOn, optional)

   Runs AFTER 63 (ledgers) and 89 (GST engine). Run in EACH company database (select it first;
   no USE on purpose). SAFE TO RE-RUN: only adds. Nothing changes for users: every party stays
   Normal, and no voucher writes GST until the Purchase and Sales vouchers come.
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
ELSE IF OBJECT_ID('fin.Ledger') IS NULL OR OBJECT_ID('fin.sp_Gst_Context') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no Finance ledgers or GST engine yet. Run scripts 63 and 89 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Columns and table
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('fin.Ledger', 'GstSupplyType') IS NULL ALTER TABLE fin.Ledger ADD GstSupplyType TINYINT NULL;      -- NULL = 1 Normal
IF COL_LENGTH('fin.Ledger', 'GstTds') IS NULL        ALTER TABLE fin.Ledger ADD GstTds BIT NULL;                -- deducts GST TDS (Govt, local body, PSU)
IF COL_LENGTH('fin.Ledger', 'Country') IS NULL       ALTER TABLE fin.Ledger ADD Country NVARCHAR(60) NULL;      -- an overseas party
GO

IF OBJECT_ID('fin.BranchLut') IS NULL
BEGIN
    CREATE TABLE fin.BranchLut (
        LutId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_BranchLut PRIMARY KEY,
        CompanyId  INT           NOT NULL,
        LocationId INT           NOT NULL,
        Arn        NVARCHAR(20)  NOT NULL,                 -- the LUT / bond ARN from the GST portal (RFD-11)
        ValidFrom  DATE          NOT NULL,
        ValidTo    DATE          NOT NULL,
        CreatedBy  INT           NULL,
        CreatedAt  DATETIME2(0)  NOT NULL CONSTRAINT DF_BranchLut_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
        ModifiedBy INT           NULL,
        ModifiedAt DATETIME2(0)  NULL,
        CONSTRAINT CK_BranchLut_Dates CHECK (ValidTo >= ValidFrom)
    );
    CREATE UNIQUE INDEX UX_BranchLut_From ON fin.BranchLut (CompanyId, LocationId, ValidFrom);
END
GO

/* -----------------------------------------------------------------------------
   2. The GST overrides of a party ledger (beside fin.sp_Ledger_Save)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Ledger_GstGet
    @CompanyId INT,
    @LedgerId  INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT GstSupplyType, GstTds, Country FROM fin.Ledger WHERE LedgerId = @LedgerId AND CompanyId = @CompanyId;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Ledger_GstSet
    @CompanyId     INT,
    @LedgerId      INT,
    @GstSupplyType TINYINT = NULL,
    @GstTds        BIT = NULL,
    @Country       NVARCHAR(60) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF @GstSupplyType = 1 SET @GstSupplyType = NULL;
    IF @GstTds = 0 SET @GstTds = NULL;
    SET @Country = NULLIF(LTRIM(RTRIM(@Country)), N'');
    IF @GstSupplyType IS NOT NULL AND @GstSupplyType NOT BETWEEN 2 AND 7
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose how sales to this party are taxed.' AS Message, 0 AS Id; RETURN; END
    UPDATE fin.Ledger SET GstSupplyType = @GstSupplyType, GstTds = @GstTds, Country = @Country
    WHERE LedgerId = @LedgerId AND CompanyId = @CompanyId
      AND (ISNULL(GstSupplyType, 0) <> ISNULL(@GstSupplyType, 0) OR ISNULL(GstTds, 0) <> ISNULL(@GstTds, 0)
           OR ISNULL(Country, N'') <> ISNULL(@Country, N''));
    SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @LedgerId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   3. The LUT of each branch
   ----------------------------------------------------------------------------- */
/* every LUT of the tenant, newest first per branch */
CREATE OR ALTER PROCEDURE fin.sp_BranchLut_List
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT LutId, LocationId, Arn, ValidFrom, ValidTo
    FROM fin.BranchLut WHERE CompanyId = @CompanyId
    ORDER BY LocationId, ValidFrom DESC;
END
GO

/* adds the LUT of a period, or changes the one that starts on the same day */
CREATE OR ALTER PROCEDURE fin.sp_BranchLut_Save
    @CompanyId  INT,
    @LocationId INT,
    @Arn        NVARCHAR(20),
    @ValidFrom  DATE,
    @ValidTo    DATE,
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET @Arn = UPPER(NULLIF(LTRIM(RTRIM(@Arn)), N''));
    IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Branch not found.' AS Message, 0 AS Id; RETURN; END
    IF @Arn IS NULL OR @ValidFrom IS NULL OR @ValidTo IS NULL OR @ValidTo < @ValidFrom
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Give the LUT number and its valid dates.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM fin.BranchLut WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND ValidFrom <> @ValidFrom
               AND ValidFrom <= @ValidTo AND ValidTo >= @ValidFrom)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Another LUT of this branch covers some of these dates.' AS Message, 0 AS Id; RETURN; END

    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @id INT = (SELECT LutId FROM fin.BranchLut WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND ValidFrom = @ValidFrom);
    IF @id IS NULL
    BEGIN
        INSERT INTO fin.BranchLut (CompanyId, LocationId, Arn, ValidFrom, ValidTo, CreatedBy) VALUES (@CompanyId, @LocationId, @Arn, @ValidFrom, @ValidTo, @UserId);
        SET @id = SCOPE_IDENTITY();
    END
    ELSE
        UPDATE fin.BranchLut SET Arn = @Arn, ValidTo = @ValidTo, ModifiedBy = @UserId, ModifiedAt = @now WHERE LutId = @id;
    SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @id AS Id;
END
GO

/* -----------------------------------------------------------------------------
   4. fin.sp_Gst_Context again (script 89's) with the overrides
      1) the branch, with its LUT valid on @AsOn  2) the party, with its supply type, TDS, country
      3) the items  4) the rounding setting
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Gst_Context
    @CompanyId  INT,
    @LocationId INT,
    @LedgerId   INT = NULL,
    @ItemIds    NVARCHAR(MAX) = NULL,    -- [4, 5, 7]
    @AsOn       DATE = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LocationId, l.LocationName AS Name, l.GSTIN AS Gstin, l.GstRegType AS RegType, l.StateCode,
           lut.Arn AS LutArn, lut.ValidFrom AS LutFrom, lut.ValidTo AS LutTo
    FROM dbo.Locations l
    OUTER APPLY (SELECT TOP (1) b.Arn, b.ValidFrom, b.ValidTo FROM fin.BranchLut b
                 WHERE b.CompanyId = @CompanyId AND b.LocationId = l.LocationId
                   AND @AsOn IS NOT NULL AND b.ValidFrom <= @AsOn AND b.ValidTo >= @AsOn
                 ORDER BY b.ValidFrom DESC) lut
    WHERE l.LocationId = @LocationId AND l.CompanyId = @CompanyId;

    SELECT p.LedgerId, p.Name, p.GSTIN AS Gstin, p.GstRegType AS RegType,
           COALESCE(p.StateCode, a.StateCode) AS StateCode,
           p.GstSupplyType AS SupplyType, ISNULL(p.GstTds, 0) AS GstTds, p.Country
    FROM fin.Ledger p
    OUTER APPLY (SELECT TOP (1) x.StateCode FROM fin.PartyAddress x
                 WHERE x.LedgerId = p.LedgerId AND x.CompanyId = @CompanyId AND x.StateCode IS NOT NULL
                 ORDER BY x.IsDefault DESC, x.AddressId) a
    WHERE p.LedgerId = @LedgerId AND p.CompanyId = @CompanyId;

    SELECT i.ItemId, i.Name, i.Kind, i.HsnCode, i.Taxability, i.ItcType, i.RatesIncludeGst, i.GstRateChoice
    FROM fin.Item i
    WHERE i.CompanyId = @CompanyId
      AND i.ItemId IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(ISNULL(@ItemIds, N'[]')));

    SELECT COALESCE(b.SettingValue, t.SettingValue, N'0') AS Rounding
    FROM (SELECT 1 AS x) one
    LEFT JOIN fin.Setting b ON b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.SettingKey = 'Invoice.Rounding'
    LEFT JOIN fin.Setting t ON t.CompanyId = @CompanyId AND t.LocationId = 0 AND t.SettingKey = 'Invoice.Rounding';
END
GO

PRINT 'Finance GST overrides are ready: party supply types (export, SEZ, deemed and merchant export), GST TDS, and the LUT of each branch.';
GO
