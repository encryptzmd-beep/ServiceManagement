/* =============================================================================
   120_Finance_Gstr3b.sql   (Finance page 52: GSTR-3B)

   The monthly or quarterly summary of a GSTIN: tax on sales (read by script 119), input tax credit from the
   purchases of all its branches, reverse charge, and the amounts typed for the month.

   ADDS
     fin.VoucherItem                NEW nullable column ItcType: how the tax of a purchase line was taken
     fin.Gstr3bAmount               the amounts of a month the books do not hold (typed on the page)
     fin.sp_VoucherGst_Write        as in 119, and it keeps ItcType of a purchase and its return
     fin.sp_Gstr3b_Read             the purchases, returns and branch receipts of a GSTIN in a period, and what to compare
     fin.sp_Gstr3bAmount_Save       the typed amounts of a period

   Purchases saved before this script have no kept ItcType: the item as it is now is used.

   Runs AFTER 119. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. No voucher, posting or stock is changed. Nothing changes for users until
   the page is ticked in Users & Roles (MainDB 139).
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
ELSE IF OBJECT_ID('fin.VoucherGstInfo') IS NULL OR OBJECT_ID('fin.sp_Gstr1_Read') IS NULL OR COL_LENGTH('fin.VoucherItem', 'HsnCode') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run them up to 119 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. What is kept
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('fin.VoucherItem', 'ItcType') IS NULL ALTER TABLE fin.VoucherItem ADD ItcType TINYINT NULL;   -- 1 Inputs, 2 Capital goods, 3 not allowed
GO
IF OBJECT_ID('fin.Gstr3bAmount') IS NULL
CREATE TABLE fin.Gstr3bAmount
(
    CompanyId     INT           NOT NULL,
    ProjectId     INT           NOT NULL CONSTRAINT DF_fin_Gstr3bAmount_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    Gstin         VARCHAR(15)   NOT NULL,
    Ym            INT           NOT NULL,               -- yyyymm; of a quarter its last month
    IsQuarter     BIT           NOT NULL,
    Kind          TINYINT       NOT NULL,               -- 1 import of goods, 2 ISD, 3 taken back for good, 4 taken back for now, 5 taken again, 6 credit from before, 7 interest, 8 late fee
    Igst          DECIMAL(18,2) NOT NULL CONSTRAINT DF_fin_Gstr3bAmount_Igst DEFAULT (0),
    Cgst          DECIMAL(18,2) NOT NULL CONSTRAINT DF_fin_Gstr3bAmount_Cgst DEFAULT (0),
    Sgst          DECIMAL(18,2) NOT NULL CONSTRAINT DF_fin_Gstr3bAmount_Sgst DEFAULT (0),
    Cess          DECIMAL(18,2) NOT NULL CONSTRAINT DF_fin_Gstr3bAmount_Cess DEFAULT (0),
    ModifiedBy    INT           NOT NULL,
    ModifiedAt    DATETIME2(0)  NOT NULL,
    CONSTRAINT PK_fin_Gstr3bAmount PRIMARY KEY (CompanyId, Gstin, Ym, IsQuarter, Kind),
    CONSTRAINT CK_fin_Gstr3bAmount_Kind CHECK (Kind BETWEEN 1 AND 8)
);
GO

/* -----------------------------------------------------------------------------
   2. The HSN summary of a voucher and what is kept for the returns (script 119's, and ItcType)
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
    DECLARE @LocationId INT, @type SMALLINT, @party INT;
    SELECT @LocationId = LocationId, @type = VoucherTypeId, @party = PartyLedgerId FROM fin.Voucher WHERE VoucherId = @VoucherId AND CompanyId = @CompanyId;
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

    IF @type IN (1, 2, 7, 8)
    BEGIN
        UPDATE x SET HsnCode = COALESCE(s.HsnCode, i.HsnCode), Taxability = COALESCE(s.Taxability, i.Taxability)
        FROM fin.VoucherItem x
        JOIN fin.Item i ON i.ItemId = x.ItemId
        LEFT JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId AND @type IN (7, 8)
        WHERE x.VoucherId = @VoucherId;

        IF @type IN (2, 8)
            UPDATE x SET ItcType = COALESCE(s.ItcType, CASE WHEN ISNULL(b.GstRegType, CASE WHEN NULLIF(RTRIM(b.GSTIN), '') IS NULL THEN 3 ELSE 1 END) = 1 THEN i.ItcType ELSE 3 END)
            FROM fin.VoucherItem x
            JOIN fin.Item i ON i.ItemId = x.ItemId
            JOIN dbo.Locations b ON b.LocationId = @LocationId
            LEFT JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId AND @type = 8
            WHERE x.VoucherId = @VoucherId;

        DELETE FROM fin.VoucherGstInfo WHERE VoucherId = @VoucherId;
        INSERT INTO fin.VoucherGstInfo (VoucherId, CompanyId, LocationId, BranchGstin, PartyGstin, PartyRegType, SupplyType)
        SELECT @VoucherId, @CompanyId, @LocationId, NULLIF(RTRIM(l.GSTIN), ''),
               CASE WHEN o.VoucherId IS NULL THEN NULLIF(RTRIM(p.GSTIN), '') ELSE o.PartyGstin END,
               CASE WHEN o.VoucherId IS NULL THEN p.GstRegType ELSE o.PartyRegType END,
               CASE WHEN o.VoucherId IS NULL THEN p.GstSupplyType ELSE o.SupplyType END
        FROM dbo.Locations l
        LEFT JOIN fin.Ledger p ON p.LedgerId = @party AND p.CompanyId = @CompanyId
        OUTER APPLY (SELECT TOP (1) g.VoucherId, g.PartyGstin, g.PartyRegType, g.SupplyType
                     FROM fin.VoucherItem x JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId JOIN fin.VoucherGstInfo g ON g.VoucherId = s.VoucherId
                     WHERE @type IN (7, 8) AND x.VoucherId = @VoucherId ORDER BY g.VoucherId DESC) o
        WHERE l.LocationId = @LocationId;
    END
    COMMIT;
END
GO

/* -----------------------------------------------------------------------------
   3. The inward documents of a GSTIN from @From to @To, whichever branch made them.
      Result 1: a row for each document, kind of item, taxability and way the tax was taken. Kind 1 purchase, 2 purchase return
                with items, 3 goods received from another branch on its tax invoice. Positive for returns too.
                IsReverseCharge 1: the tax is not on the bill, it is payable by us (the share of the HSN summary).
      Result 2: the typed amounts of the period.
      Result 3: journals, and notes without items, on the GST ledgers: not in the return.
      Result 4: what the documents of the return posted on the GST ledgers (credit less debit), to compare.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Gstr3b_Read
    @CompanyId INT,
    @Gstin     VARCHAR(15),
    @From      DATE,
    @To        DATE,
    @Ym        INT,
    @IsQuarter BIT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.VoucherTypeId, v.LocationId, l.LocationName AS BranchName, v.VoucherNo, v.VoucherDate, v.PartyLedgerId, v.PartyRefNo, ISNULL(v.IsReverseCharge, 0) AS IsReverseCharge,
           t.VoucherId AS TransferId, r.Kind AS ReceiptKind, t.Document, t.FromGstin,
           CASE WHEN v.VoucherTypeId IN (7, 8) AND NOT EXISTS (SELECT 1 FROM fin.VoucherItem x WHERE x.VoucherId = v.VoucherId) THEN 1 ELSE 0 END AS NoItems
    INTO #v
    FROM fin.Voucher v
    JOIN dbo.Locations l ON l.LocationId = v.LocationId AND l.CompanyId = @CompanyId
    LEFT JOIN fin.VoucherGstInfo g ON g.VoucherId = v.VoucherId
    LEFT JOIN fin.BranchTransferReceipt r ON r.VoucherId = v.VoucherId
    LEFT JOIN fin.BranchTransfer t ON t.VoucherId = ISNULL(r.TransferId, v.VoucherId)
    WHERE v.CompanyId = @CompanyId AND v.VoucherDate >= @From AND v.VoucherDate <= @To AND v.Status <> 3 AND v.VoucherTypeId IN (1, 2, 5, 7, 8, 15, 16)
      AND COALESCE(CASE WHEN v.VoucherTypeId = 16 AND r.Kind = 1 THEN t.ToGstin ELSE t.FromGstin END, g.BranchGstin, l.GSTIN) = @Gstin;

    ;WITH x AS (
        SELECT v.VoucherId, i.Kind AS ItemKind, ISNULL(x.Taxability, i.Taxability) AS Taxability, ISNULL(x.ItcType, i.ItcType) AS ItcType, v.IsReverseCharge, x.VoucherItemId, ISNULL(x.Taxable, 0) AS Taxable,
               ISNULL(x.GstRate, 0) AS GstRate, ISNULL(x.HsnCode, i.HsnCode) AS HsnCode, ISNULL(x.Igst, 0) AS Igst, ISNULL(x.Cgst, 0) AS Cgst, ISNULL(x.Sgst, 0) AS Sgst, ISNULL(x.Cess, 0) AS Cess
        FROM #v v JOIN fin.VoucherItem x ON x.VoucherId = v.VoucherId JOIN fin.Item i ON i.ItemId = x.ItemId WHERE v.VoucherTypeId IN (2, 8)),
    c AS (
        SELECT x.*, SUM(x.Taxable) OVER (PARTITION BY x.VoucherId, x.HsnCode, x.GstRate) AS Whole,
               SUM(x.Taxable) OVER (PARTITION BY x.VoucherId, x.HsnCode, x.GstRate ORDER BY x.VoucherItemId ROWS UNBOUNDED PRECEDING) AS Upto
        FROM x),
    d AS (
        SELECT c.VoucherId, c.ItemKind, c.Taxability, c.ItcType, CASE WHEN c.IsReverseCharge = 1 AND c.Taxability = 1 AND c.GstRate > 0 THEN 1 ELSE 0 END AS Rcm, c.Taxable, c.Igst, c.Cgst, c.Sgst, c.Cess,
               g.Igst AS GIgst, g.Cgst AS GCgst, g.Sgst AS GSgst, g.Cess AS GCess, c.Upto / NULLIF(c.Whole, 0) AS B, (c.Upto - c.Taxable) / NULLIF(c.Whole, 0) AS A
        FROM c OUTER APPLY (SELECT SUM(h.Igst) AS Igst, SUM(h.Cgst) AS Cgst, SUM(h.Sgst) AS Sgst, SUM(h.Cess) AS Cess FROM fin.VoucherGst h
                            WHERE h.VoucherId = c.VoucherId AND h.HsnCode = c.HsnCode AND h.GstRate = c.GstRate AND h.IsReverseCharge = 1) g),
    e AS (
        -- under reverse charge the lines hold no tax: each takes its share of the HSN summary, the shares of a summary row add up to it
        SELECT VoucherId, ItemKind, Taxability, ItcType, Rcm, Taxable,
               CASE Rcm WHEN 1 THEN ISNULL(ROUND(GIgst * B, 2) - ROUND(GIgst * A, 2), 0) ELSE Igst END AS Igst, CASE Rcm WHEN 1 THEN ISNULL(ROUND(GCgst * B, 2) - ROUND(GCgst * A, 2), 0) ELSE Cgst END AS Cgst,
               CASE Rcm WHEN 1 THEN ISNULL(ROUND(GSgst * B, 2) - ROUND(GSgst * A, 2), 0) ELSE Sgst END AS Sgst, CASE Rcm WHEN 1 THEN ISNULL(ROUND(GCess * B, 2) - ROUND(GCess * A, 2), 0) ELSE Cess END AS Cess
        FROM d
        UNION ALL
        -- received or lost on the way; tax that became cost was not taken
        SELECT v.VoucherId, i.Kind, i.Taxability, CASE WHEN r.TaxIsCost = 1 THEN 3 WHEN i.ItcType = 3 THEN 1 ELSE i.ItcType END, 0, r.Value, r.Igst, r.Cgst, r.Sgst, r.Cess
        FROM #v v JOIN fin.BranchTransferReceiptLine r ON r.VoucherId = v.VoucherId AND r.Outcome IN (1, 3) JOIN fin.BranchTransferLine b ON b.BranchTransferLineId = r.BranchTransferLineId JOIN fin.Item i ON i.ItemId = b.ItemId
        WHERE v.VoucherTypeId = 16 AND v.ReceiptKind = 1 AND v.Document = 2)
    SELECT v.VoucherId, v.VoucherTypeId, CONVERT(INT, CASE v.VoucherTypeId WHEN 2 THEN 1 WHEN 8 THEN 2 ELSE 3 END) AS Kind, v.TransferId, v.LocationId, v.BranchName, v.VoucherNo, v.VoucherDate, v.PartyLedgerId, v.PartyRefNo,
           CASE WHEN v.TransferId IS NULL THEN p.Name ELSE fl.LocationName END AS PartyName,
           CASE WHEN v.TransferId IS NOT NULL THEN NULLIF(RTRIM(v.FromGstin), '') WHEN g.VoucherId IS NULL OR (g.PartyGstin IS NULL AND g.PartyRegType IN (1, 2, 5, 6)) THEN NULLIF(RTRIM(p.GSTIN), '') ELSE g.PartyGstin END AS Gstin,
           CONVERT(INT, CASE WHEN v.TransferId IS NOT NULL THEN 1 WHEN g.VoucherId IS NULL THEN p.GstRegType ELSE g.PartyRegType END) AS RegType, p.StateCode,
           CONVERT(INT, q.ItemKind) AS ItemKind, CONVERT(INT, q.Taxability) AS Taxability, CONVERT(INT, q.ItcType) AS ItcType, CONVERT(BIT, q.Rcm) AS IsReverseCharge, q.Taxable,
           CONVERT(DECIMAL(18,2), q.Igst) AS Igst, CONVERT(DECIMAL(18,2), q.Cgst) AS Cgst, CONVERT(DECIMAL(18,2), q.Sgst) AS Sgst, CONVERT(DECIMAL(18,2), q.Cess) AS Cess
    FROM (SELECT VoucherId, ItemKind, Taxability, ItcType, Rcm, SUM(Taxable) AS Taxable, SUM(Igst) AS Igst, SUM(Cgst) AS Cgst, SUM(Sgst) AS Sgst, SUM(Cess) AS Cess FROM e GROUP BY VoucherId, ItemKind, Taxability, ItcType, Rcm) q
    JOIN #v v ON v.VoucherId = q.VoucherId
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    LEFT JOIN fin.VoucherGstInfo g ON g.VoucherId = v.VoucherId
    LEFT JOIN fin.Voucher sent ON sent.VoucherId = v.TransferId
    LEFT JOIN dbo.Locations fl ON fl.LocationId = sent.LocationId
    ORDER BY v.VoucherDate, v.VoucherTypeId, v.LocationId, v.VoucherId;

    SELECT CONVERT(INT, Kind) AS Kind, Igst, Cgst, Sgst, Cess FROM fin.Gstr3bAmount WHERE CompanyId = @CompanyId AND Gstin = @Gstin AND Ym = @Ym AND IsQuarter = @IsQuarter ORDER BY Kind;

    SELECT v.VoucherId, v.VoucherTypeId, v.LocationId, v.BranchName, v.VoucherNo, v.VoucherDate, l.Name AS LedgerName, SUM(p.Credit - p.Debit) AS Amount
    FROM #v v JOIN fin.Posting p ON p.VoucherId = v.VoucherId JOIN fin.Ledger l ON l.LedgerId = p.LedgerId AND l.SystemKey IN ('CGST', 'SGST', 'IGST', 'CESS', 'RCM_PAYABLE')
    WHERE v.VoucherTypeId = 5 OR v.NoItems = 1
    GROUP BY v.VoucherId, v.VoucherTypeId, v.LocationId, v.BranchName, v.VoucherNo, v.VoucherDate, l.LedgerId, l.Name
    ORDER BY v.VoucherDate, v.VoucherId, l.Name;

    SELECT ISNULL(SUM(CASE l.SystemKey WHEN 'IGST' THEN p.Credit - p.Debit END), 0) AS Igst, ISNULL(SUM(CASE l.SystemKey WHEN 'CGST' THEN p.Credit - p.Debit END), 0) AS Cgst,
           ISNULL(SUM(CASE l.SystemKey WHEN 'SGST' THEN p.Credit - p.Debit END), 0) AS Sgst, ISNULL(SUM(CASE l.SystemKey WHEN 'CESS' THEN p.Credit - p.Debit END), 0) AS Cess
    FROM #v v JOIN fin.Posting p ON p.VoucherId = v.VoucherId JOIN fin.Ledger l ON l.LedgerId = p.LedgerId
    WHERE v.VoucherTypeId <> 5 AND v.NoItems = 0;
    DROP TABLE #v;
END
GO

/* -----------------------------------------------------------------------------
   4. The typed amounts of a period, all kinds at once; a kind with nothing in it is taken away.
      Only for who may work in every branch of the GSTIN.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Gstr3bAmount_Save
    @CompanyId  INT,
    @Gstin      VARCHAR(15),
    @Ym         INT,
    @IsQuarter  BIT,
    @Rows       NVARCHAR(MAX),
    @MainUserId INT,
    @IsAdmin    BIT = 0,
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE CompanyId = @CompanyId AND GSTIN = @Gstin)
       OR (ISNULL(@IsAdmin, 0) = 0 AND EXISTS (SELECT 1 FROM dbo.Locations l WHERE l.CompanyId = @CompanyId AND l.GSTIN = @Gstin AND l.IsActive = 1
                                              AND NOT EXISTS (SELECT 1 FROM dbo.UserLocationAccess a WHERE a.MainUserId = @MainUserId AND a.LocationId = l.LocationId)))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'That GSTIN is not one of your branches.' AS Message; RETURN; END

    BEGIN TRANSACTION;
    DELETE FROM fin.Gstr3bAmount WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId AND Gstin = @Gstin AND Ym = @Ym AND IsQuarter = @IsQuarter;
    INSERT INTO fin.Gstr3bAmount (CompanyId, Gstin, Ym, IsQuarter, Kind, Igst, Cgst, Sgst, Cess, ModifiedBy, ModifiedAt)
    SELECT @CompanyId, @Gstin, @Ym, @IsQuarter, j.Kind, j.Igst, j.Cgst, j.Sgst, j.Cess, @UserId, DATEADD(MINUTE, 330, GETUTCDATE())
    FROM OPENJSON(ISNULL(@Rows, N'[]')) WITH (Kind TINYINT '$.kind', Igst DECIMAL(18,2) '$.igst', Cgst DECIMAL(18,2) '$.cgst', Sgst DECIMAL(18,2) '$.sgst', Cess DECIMAL(18,2) '$.cess') j
    WHERE j.Igst <> 0 OR j.Cgst <> 0 OR j.Sgst <> 0 OR j.Cess <> 0;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'Saved.' AS Message;
END
GO

PRINT 'Finance GSTR-3B is ready. Tick it in Users & Roles after MainDB 139.';
GO
SET NOEXEC OFF;
GO
