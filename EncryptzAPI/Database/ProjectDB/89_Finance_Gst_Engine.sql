/* =============================================================================
   ProjectDB (company database) · 89 · Finance: GST engine (F3.5)
   -----------------------------------------------------------------------------
   The tax of the item vouchers (Purchase, Sales and notes with items) is worked out by
   EncryptzBL/Common/Finance/GstEngine.cs. This script keeps what the engine reads and
   what the vouchers will write:

     fin.Voucher            NEW nullable columns: PlaceOfSupply, IsReverseCharge, GstDocKind
     fin.Item               NEW nullable column GstRateChoice: the rate of the item when its HSN has
                            more than one rate "as described" (about a third of the codes)
     fin.VoucherGst         the HSN summary of a voucher (one row per HSN × rate × cess × RCM)

     fin.sp_Gst_Context     the branch, the party and the items of a voucher, and the rounding
     fin.sp_Hsn_RatesOn     the own-list rate rows of some codes on a date (the standard list:
                            MainDB 113 dbo.sp_Hsn_RatesOn)
     fin.sp_VoucherGst_Write  replaces the HSN summary of a voucher (called by the voucher save)
     fin.sp_Item_SetGstChoice, fin.sp_Item_GstChoices, fin.sp_Item_SetErpGstChosen
                            the rate chosen on an item (Items page) and its push to the
                            linked product / spare part

   Runs AFTER 72 (vouchers), 85 (own HSN list) and 86 (items). Run in EACH company database
   (select it first; no USE on purpose). SAFE TO RE-RUN: only adds. Nothing changes for users:
   no voucher writes GST until the Purchase and Sales vouchers come.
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
ELSE IF OBJECT_ID('fin.Voucher') IS NULL OR OBJECT_ID('fin.Item') IS NULL OR OBJECT_ID('fin.HsnSacRate') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no Finance vouchers, items or HSN list yet. Run scripts 72, 85 and 86 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Columns and table
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('fin.Voucher', 'PlaceOfSupply') IS NULL   ALTER TABLE fin.Voucher ADD PlaceOfSupply CHAR(2) NULL;     -- state code; 96 abroad
IF COL_LENGTH('fin.Voucher', 'IsReverseCharge') IS NULL ALTER TABLE fin.Voucher ADD IsReverseCharge BIT NULL;      -- any line under reverse charge
IF COL_LENGTH('fin.Item', 'GstRateChoice') IS NULL   ALTER TABLE fin.Item ADD GstRateChoice DECIMAL(5,3) NULL;  -- NULL = the only rate of the HSN
IF COL_LENGTH('fin.Voucher', 'GstDocKind') IS NULL      ALTER TABLE fin.Voucher ADD GstDocKind TINYINT NULL;       -- 1 Tax invoice, 2 Bill of supply
GO

IF OBJECT_ID('fin.VoucherGst') IS NULL
CREATE TABLE fin.VoucherGst
(
    VoucherGstId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_VoucherGst PRIMARY KEY,
    VoucherId       INT            NOT NULL CONSTRAINT FK_fin_VoucherGst_Voucher REFERENCES fin.Voucher (VoucherId) ON DELETE CASCADE,
    CompanyId       INT            NOT NULL,
    ProjectId       INT            NOT NULL CONSTRAINT DF_fin_VoucherGst_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId      INT            NOT NULL,
    HsnCode         VARCHAR(8)     NOT NULL,
    GstRate         DECIMAL(5,3)   NOT NULL,
    CessPercent     DECIMAL(7,3)   NOT NULL CONSTRAINT DF_fin_VoucherGst_CessPct DEFAULT (0),
    IsReverseCharge BIT            NOT NULL CONSTRAINT DF_fin_VoucherGst_Rcm DEFAULT (0),
    Qty             DECIMAL(18,4)  NOT NULL,
    Taxable         DECIMAL(18,2)  NOT NULL,
    Cgst            DECIMAL(18,2)  NOT NULL CONSTRAINT DF_fin_VoucherGst_Cgst DEFAULT (0),
    Sgst            DECIMAL(18,2)  NOT NULL CONSTRAINT DF_fin_VoucherGst_Sgst DEFAULT (0),
    Igst            DECIMAL(18,2)  NOT NULL CONSTRAINT DF_fin_VoucherGst_Igst DEFAULT (0),
    Cess            DECIMAL(18,2)  NOT NULL CONSTRAINT DF_fin_VoucherGst_Cess DEFAULT (0),
    CONSTRAINT CK_fin_VoucherGst_Rate CHECK (GstRate >= 0 AND GstRate <= 40)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_VoucherGst_Voucher' AND object_id = OBJECT_ID('fin.VoucherGst'))
    CREATE INDEX IX_fin_VoucherGst_Voucher ON fin.VoucherGst (VoucherId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_VoucherGst_Hsn' AND object_id = OBJECT_ID('fin.VoucherGst'))
    CREATE INDEX IX_fin_VoucherGst_Hsn ON fin.VoucherGst (CompanyId, LocationId, HsnCode) INCLUDE (GstRate, Taxable, Cgst, Sgst, Igst, Cess);
GO

/* -----------------------------------------------------------------------------
   2. fin.sp_Gst_Context: what the engine needs for one voucher
      1) the branch  2) the party (state from the ledger, else its default address)
      3) the items   4) the rounding setting (branch, else tenant; default 0)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Gst_Context
    @CompanyId  INT,
    @LocationId INT,
    @LedgerId   INT = NULL,
    @ItemIds    NVARCHAR(MAX) = NULL     -- [4, 5, 7]
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LocationId, l.LocationName AS Name, l.GSTIN AS Gstin, l.GstRegType AS RegType, l.StateCode
    FROM dbo.Locations l
    WHERE l.LocationId = @LocationId AND l.CompanyId = @CompanyId;

    SELECT p.LedgerId, p.Name, p.GSTIN AS Gstin, p.GstRegType AS RegType,
           COALESCE(p.StateCode, a.StateCode) AS StateCode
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

/* -----------------------------------------------------------------------------
   3. fin.sp_Hsn_RatesOn: own-list rate rows valid on a date, for some codes
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Hsn_RatesOn
    @CompanyId INT,
    @Codes     NVARCHAR(MAX),            -- ["8415","996511"]
    @AsOn      DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT h.Code, r.HsnSacRateId, r.HsnSacId, r.FromDate, r.ToDate, r.CondType, r.CondValue, r.CondText, r.GstRate,
           r.CessType, r.CessPercent, r.CessPerUnit, r.IsVerified
    FROM fin.HsnSac h
    JOIN fin.HsnSacRate r ON r.HsnSacId = h.HsnSacId
    WHERE h.CompanyId = @CompanyId
      AND h.Code IN (SELECT CONVERT(VARCHAR(20), value) FROM OPENJSON(ISNULL(@Codes, N'[]')))
      AND r.FromDate <= @AsOn AND (r.ToDate IS NULL OR r.ToDate >= @AsOn)
    ORDER BY h.Code, r.CondType, r.CondValue, r.GstRate;
END
GO

/* -----------------------------------------------------------------------------
   4. fin.sp_VoucherGst_Write: the HSN summary and GST heads of a voucher
      @Rows: [{ "hsnCode","gstRate","cessPercent","reverseCharge","qty","taxable","cgst","sgst","igst","cess" }]
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_VoucherGst_Write
    @CompanyId       INT,
    @VoucherId       INT,
    @PlaceOfSupply   CHAR(2) = NULL,
    @IsReverseCharge BIT = NULL,
    @GstDocKind      TINYINT = NULL,
    @Rows            NVARCHAR(MAX) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @LocationId INT = (SELECT LocationId FROM fin.Voucher WHERE VoucherId = @VoucherId AND CompanyId = @CompanyId);
    IF @LocationId IS NULL
    BEGIN
        RAISERROR('Voucher not found.', 16, 1);
        RETURN;
    END

    BEGIN TRAN;
    UPDATE fin.Voucher SET PlaceOfSupply = @PlaceOfSupply, IsReverseCharge = @IsReverseCharge, GstDocKind = @GstDocKind
    WHERE VoucherId = @VoucherId;

    DELETE FROM fin.VoucherGst WHERE VoucherId = @VoucherId;
    INSERT INTO fin.VoucherGst (VoucherId, CompanyId, LocationId, HsnCode, GstRate, CessPercent, IsReverseCharge, Qty, Taxable, Cgst, Sgst, Igst, Cess)
    SELECT @VoucherId, @CompanyId, @LocationId, j.HsnCode, j.GstRate, ISNULL(j.CessPercent, 0), ISNULL(j.ReverseCharge, 0),
           ISNULL(j.Qty, 0), j.Taxable, ISNULL(j.Cgst, 0), ISNULL(j.Sgst, 0), ISNULL(j.Igst, 0), ISNULL(j.Cess, 0)
    FROM OPENJSON(ISNULL(@Rows, N'[]')) WITH (
        HsnCode VARCHAR(8) '$.hsnCode', GstRate DECIMAL(5,3) '$.gstRate', CessPercent DECIMAL(7,3) '$.cessPercent',
        ReverseCharge BIT '$.reverseCharge', Qty DECIMAL(18,4) '$.qty', Taxable DECIMAL(18,2) '$.taxable',
        Cgst DECIMAL(18,2) '$.cgst', Sgst DECIMAL(18,2) '$.sgst', Igst DECIMAL(18,2) '$.igst', Cess DECIMAL(18,2) '$.cess') j
    WHERE j.HsnCode IS NOT NULL AND j.GstRate IS NOT NULL AND j.Taxable IS NOT NULL;
    COMMIT;
END
GO

/* -----------------------------------------------------------------------------
   5. The GST rate chosen on an item (Finance › Masters › Items), for codes with more
      than one rate "as described". The API checks the rate against the HSN list.
      fin.sp_Item_SetGstChoice    sets or clears it (after fin.sp_Item_Save)
      fin.sp_Item_GstChoices      the choices of some items (list, form)
      fin.sp_Item_SetErpGstChosen the chosen rate to the linked product / spare part
                                  (fin.sp_Item_SetErpGst only writes codes with one rate)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Item_SetGstChoice
    @CompanyId INT,
    @ItemId    INT,
    @Rate      DECIMAL(5,3) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE fin.Item SET GstRateChoice = @Rate
    WHERE ItemId = @ItemId AND CompanyId = @CompanyId AND ISNULL(GstRateChoice, -1) <> ISNULL(@Rate, -1);
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Item_GstChoices
    @CompanyId INT,
    @ItemIds   NVARCHAR(MAX)            -- [4, 5]
AS
BEGIN
    SET NOCOUNT ON;
    SELECT i.ItemId, i.GstRateChoice
    FROM fin.Item i
    WHERE i.CompanyId = @CompanyId AND i.GstRateChoice IS NOT NULL
      AND i.ItemId IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(ISNULL(@ItemIds, N'[]')));
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Item_SetErpGstChosen
    @CompanyId INT,
    @ItemId    INT = NULL                -- NULL = every linked item with a chosen rate
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    EXEC sp_set_session_context N'fin.ItemPush', 1;
    UPDATE p SET GstPercent = CASE WHEN i.Taxability = 1 THEN i.GstRateChoice ELSE 0 END, UpdatedDate = GETDATE()
    FROM dbo.ProductMaster p
    JOIN fin.Item i ON i.ProductMasterId = p.ProductMasterId AND i.CompanyId = @CompanyId
    WHERE i.GstRateChoice IS NOT NULL AND (@ItemId IS NULL OR i.ItemId = @ItemId)
      AND ISNULL(p.GstPercent, -1) <> CASE WHEN i.Taxability = 1 THEN i.GstRateChoice ELSE 0 END;
    UPDATE s SET GstPercent = CASE WHEN i.Taxability = 1 THEN i.GstRateChoice ELSE 0 END
    FROM dbo.SpareParts s
    JOIN fin.Item i ON i.SparePartId = s.SparePartId AND i.CompanyId = @CompanyId
    WHERE i.GstRateChoice IS NOT NULL AND (@ItemId IS NULL OR i.ItemId = @ItemId)
      AND ISNULL(s.GstPercent, -1) <> CASE WHEN i.Taxability = 1 THEN i.GstRateChoice ELSE 0 END;
    EXEC sp_set_session_context N'fin.ItemPush', NULL;
END
GO
