/* =============================================================================
   119_Finance_Gstr1.sql   (Finance page 51: GSTR-1)

   The monthly or quarterly return of outward supplies of one GSTIN, for all its branches together.
   What a voucher was sold as (the customer's GSTIN, registration and supply type, and the HSN code and
   taxability of each line) is kept with the voucher from now on, so a later change of the ledger or the
   item does not change a return that was filed.

   ADDS
     fin.VoucherItem                NEW nullable columns HsnCode, Taxability
     fin.VoucherGstInfo             the GSTINs, registration and supply type of a voucher, as when it was saved
     fin.GstShippingBill            port code, number and date of the shipping bill of an export invoice
     fin.sp_VoucherGst_Write        as in 89, and it keeps the above (called by every voucher save with GST)
     fin.sp_Gstr1_Branches          the branches of the tenant with their GSTIN, and which ones the person may open
     fin.sp_Gstr1_Read              the documents of a GSTIN in a period, their lines, and the numbers issued
     fin.sp_GstShippingBill_Save    the shipping bill of an export invoice

   Vouchers saved before this script have no kept details: the ledger and the item as they are now are used.

   Runs AFTER 118. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. No voucher, posting or stock is changed. Nothing changes for users until
   the page is ticked in Users & Roles (MainDB 138).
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
ELSE IF OBJECT_ID('fin.sp_VoucherGst_Write') IS NULL OR OBJECT_ID('fin.BranchTransferReceiptLine') IS NULL OR OBJECT_ID('fin.sp_ProjectStatement') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run them up to 118 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. What is kept with a voucher
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('fin.VoucherItem', 'HsnCode') IS NULL ALTER TABLE fin.VoucherItem ADD HsnCode VARCHAR(8) NULL;
IF COL_LENGTH('fin.VoucherItem', 'Taxability') IS NULL ALTER TABLE fin.VoucherItem ADD Taxability TINYINT NULL;   -- 1 Taxable, 2 Exempt, 3 Nil rated, 4 Non-GST
GO
IF OBJECT_ID('fin.VoucherGstInfo') IS NULL
CREATE TABLE fin.VoucherGstInfo
(
    VoucherId     INT         NOT NULL CONSTRAINT PK_fin_VoucherGstInfo PRIMARY KEY CONSTRAINT FK_fin_VoucherGstInfo_Voucher REFERENCES fin.Voucher (VoucherId),
    CompanyId     INT         NOT NULL,
    ProjectId     INT         NOT NULL CONSTRAINT DF_fin_VoucherGstInfo_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId    INT         NOT NULL,                 -- the branch
    BranchGstin   VARCHAR(15) NULL,
    PartyGstin    VARCHAR(15) NULL,
    PartyRegType  TINYINT     NULL,                     -- as fin.Ledger.GstRegType
    SupplyType    TINYINT     NULL                      -- as fin.Ledger.GstSupplyType (NULL = the usual one of the registration)
);
GO
IF OBJECT_ID('fin.GstShippingBill') IS NULL
CREATE TABLE fin.GstShippingBill
(
    VoucherId     INT          NOT NULL CONSTRAINT PK_fin_GstShippingBill PRIMARY KEY CONSTRAINT FK_fin_GstShippingBill_Voucher REFERENCES fin.Voucher (VoucherId),
    CompanyId     INT          NOT NULL,
    ProjectId     INT          NOT NULL CONSTRAINT DF_fin_GstShippingBill_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId    INT          NOT NULL,
    PortCode      VARCHAR(6)   NULL,                    -- empty with the number and date = taken away again
    BillNo        VARCHAR(7)   NULL,
    BillDate      DATE         NULL,
    ModifiedBy    INT          NOT NULL,
    ModifiedAt    DATETIME2(0) NOT NULL
);
GO

/* -----------------------------------------------------------------------------
   2. The HSN summary of a voucher (script 89's), and what is kept for the returns.
      A return keeps what its invoice was sold as. A branch transfer has its GSTINs in fin.BranchTransfer.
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
   3. The branches with their GSTIN. Allowed 0 = the person may not work in that branch.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Gstr1_Branches
    @CompanyId  INT,
    @MainUserId INT,
    @IsAdmin    BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LocationId, l.LocationName AS Name, NULLIF(RTRIM(l.GSTIN), '') AS Gstin, l.GstRegType AS RegType, l.IsActive,
           CAST(CASE WHEN ISNULL(@IsAdmin, 0) = 1 OR EXISTS (SELECT 1 FROM dbo.UserLocationAccess a WHERE a.MainUserId = @MainUserId AND a.LocationId = l.LocationId) THEN 1 ELSE 0 END AS BIT) AS Allowed
    FROM dbo.Locations l
    WHERE l.CompanyId = @CompanyId
    ORDER BY l.LocationId;
END
GO

/* -----------------------------------------------------------------------------
   4. The outward documents of a GSTIN from @From to @To, whichever branch made them.
      Result 1: the documents (not cancelled). Kind 1 invoice, 2 credit note with items, 3 tax invoice to another branch,
                4 credit note of goods taken back from such an invoice. OriginalAmount: the invoice a credit note is against.
      Result 2: their lines; Qty in the unit of the GST returns (Uqc). Positive for credit notes too.
      Result 3: the numbers issued, cancelled ones too. DocNum is the number of the kind in table 13: 1 invoices, 5 credit notes,
                9 challans for job work, 12 other challans.
      Result 4: how many credit notes have no items (no GST in them, so not in the return).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Gstr1_Read
    @CompanyId INT,
    @Gstin     VARCHAR(15),
    @From      DATE,
    @To        DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.VoucherTypeId, v.LocationId, v.SeriesId, v.PeriodKey, v.SeqNo, v.VoucherNo, v.VoucherDate, v.Status,
           v.PartyLedgerId, v.PlaceOfSupply, v.GstDocKind, v.Amount, ISNULL(v.IsReverseCharge, 0) AS IsReverseCharge,
           t.VoucherId AS TransferId, t.Document, t.ToGstin, t.ToLocationId,
           CAST(CASE WHEN v.VoucherTypeId = 7 AND NOT EXISTS (SELECT 1 FROM fin.VoucherItem x WHERE x.VoucherId = v.VoucherId) THEN 1 ELSE 0 END AS BIT) AS NoItems
    INTO #v
    FROM fin.Voucher v
    JOIN dbo.Locations l ON l.LocationId = v.LocationId AND l.CompanyId = @CompanyId
    LEFT JOIN fin.VoucherGstInfo g ON g.VoucherId = v.VoucherId
    LEFT JOIN fin.BranchTransferReceipt r ON r.VoucherId = v.VoucherId
    LEFT JOIN fin.BranchTransfer t ON t.VoucherId = ISNULL(r.TransferId, v.VoucherId)
    WHERE v.CompanyId = @CompanyId AND v.VoucherDate >= @From AND v.VoucherDate <= @To
      AND (v.VoucherTypeId IN (1, 7, 15, 17) OR (v.VoucherTypeId = 16 AND r.Kind = 2 AND t.Document = 2))
      AND COALESCE(t.FromGstin, g.BranchGstin, l.GSTIN) = @Gstin;

    SELECT v.VoucherId, v.VoucherTypeId, CONVERT(INT, CASE v.VoucherTypeId WHEN 1 THEN 1 WHEN 7 THEN 2 WHEN 15 THEN 3 ELSE 4 END) AS Kind,
           v.LocationId, l.LocationName AS BranchName, v.VoucherNo, v.VoucherDate, v.PartyLedgerId, v.TransferId,
           CASE WHEN v.TransferId IS NULL THEN p.Name ELSE tl.LocationName END AS PartyName,
           CASE WHEN v.TransferId IS NOT NULL THEN NULLIF(RTRIM(v.ToGstin), '')
                WHEN g.VoucherId IS NULL OR (g.PartyGstin IS NULL AND g.PartyRegType IN (1, 2, 5, 6)) THEN NULLIF(RTRIM(p.GSTIN), '')
                ELSE g.PartyGstin END AS Gstin,
           CONVERT(INT, CASE WHEN v.TransferId IS NOT NULL THEN CASE WHEN NULLIF(RTRIM(v.ToGstin), '') IS NULL THEN 3 ELSE 1 END WHEN g.VoucherId IS NULL THEN p.GstRegType ELSE g.PartyRegType END) AS RegType,
           CONVERT(INT, CASE WHEN v.TransferId IS NOT NULL THEN 1 WHEN g.VoucherId IS NULL THEN p.GstSupplyType ELSE g.SupplyType END) AS SupplyType,
           v.PlaceOfSupply, CONVERT(INT, v.GstDocKind) AS GstDocKind, CAST(v.IsReverseCharge AS BIT) AS IsReverseCharge, v.Amount, o.OriginalAmount,
           s.PortCode, s.BillNo, s.BillDate
    FROM #v v
    JOIN dbo.Locations l ON l.LocationId = v.LocationId
    LEFT JOIN dbo.Locations tl ON tl.LocationId = v.ToLocationId
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    LEFT JOIN fin.VoucherGstInfo g ON g.VoucherId = v.VoucherId
    LEFT JOIN fin.GstShippingBill s ON s.VoucherId = v.VoucherId
    OUTER APPLY (SELECT MAX(sv.Amount) AS OriginalAmount FROM fin.VoucherItem x JOIN fin.VoucherItem si ON si.VoucherItemId = x.SourceItemId
                 JOIN fin.Voucher sv ON sv.VoucherId = si.VoucherId WHERE v.VoucherTypeId = 7 AND x.VoucherId = v.VoucherId) o
    WHERE v.Status <> 3 AND v.NoItems = 0 AND (v.VoucherTypeId IN (1, 7, 16) OR (v.VoucherTypeId = 15 AND v.Document = 2))
    ORDER BY v.VoucherDate, v.VoucherTypeId, v.LocationId, v.SeriesId, v.SeqNo, v.VoucherId;

    SELECT q.VoucherId, q.ItemId, q.HsnCode, i.Name AS ItemName, CONVERT(INT, i.Kind) AS ItemKind, CONVERT(INT, ISNULL(q.Taxability, i.Taxability)) AS Taxability, q.GstRate,
           u.UqcCode AS Uqc, CONVERT(DECIMAL(18,3), q.BaseQty / ISNULL(NULLIF(f.Factor, 0), 1) * ISNULL(u.UqcFactor, 1)) AS Qty,
           q.Taxable, q.Cgst, q.Sgst, q.Igst, q.Cess
    FROM (SELECT x.VoucherId, x.ItemId, ISNULL(x.HsnCode, i.HsnCode) AS HsnCode, x.Taxability, CONVERT(DECIMAL(5,3), ISNULL(x.GstRate, 0)) AS GstRate, x.Qty * ISNULL(x.Factor, 1) AS BaseQty,
                 ISNULL(x.Taxable, 0) AS Taxable, ISNULL(x.Cgst, 0) AS Cgst, ISNULL(x.Sgst, 0) AS Sgst, ISNULL(x.Igst, 0) AS Igst, ISNULL(x.Cess, 0) AS Cess
          FROM #v v JOIN fin.VoucherItem x ON x.VoucherId = v.VoucherId JOIN fin.Item i ON i.ItemId = x.ItemId
          WHERE v.VoucherTypeId IN (1, 7) AND v.Status <> 3
          UNION ALL
          SELECT v.VoucherId, b.ItemId, b.HsnCode, NULL, ISNULL(b.GstRate, 0), b.Qty, b.Value, ISNULL(b.Cgst, 0), ISNULL(b.Sgst, 0), ISNULL(b.Igst, 0), ISNULL(b.Cess, 0)
          FROM #v v JOIN fin.BranchTransferLine b ON b.VoucherId = v.VoucherId WHERE v.VoucherTypeId = 15 AND v.Document = 2 AND v.Status <> 3
          UNION ALL
          SELECT v.VoucherId, b.ItemId, b.HsnCode, NULL, ISNULL(b.GstRate, 0), r.Qty, r.Value, ISNULL(r.Cgst, 0), ISNULL(r.Sgst, 0), ISNULL(r.Igst, 0), ISNULL(r.Cess, 0)
          FROM #v v JOIN fin.BranchTransferReceiptLine r ON r.VoucherId = v.VoucherId AND r.Outcome = 4 JOIN fin.BranchTransferLine b ON b.BranchTransferLineId = r.BranchTransferLineId
          WHERE v.VoucherTypeId = 16 AND v.Status <> 3) q
    JOIN fin.Item i ON i.ItemId = q.ItemId
    -- the unit of the returns, when the item can be converted to it; else its base unit
    LEFT JOIN fin.ItemUnit iu ON iu.ItemId = i.ItemId AND iu.UnitId = i.ReportUnitId
    CROSS APPLY (SELECT CASE WHEN i.ReportUnitId IS NULL OR iu.ItemUnitId IS NULL THEN 1 ELSE iu.Factor END AS Factor, CASE WHEN iu.ItemUnitId IS NULL THEN i.BaseUnitId ELSE i.ReportUnitId END AS UnitId) f
    LEFT JOIN fin.Unit u ON u.UnitId = f.UnitId
    ORDER BY q.VoucherId, q.GstRate;

    SELECT x.DocNum, x.LocationId, l.LocationName AS BranchName, s.Name AS SeriesName, x.FromNo, x.ToNo, COUNT(*) AS Total, SUM(CASE WHEN x.Status = 3 THEN 1 ELSE 0 END) AS Cancelled
    FROM (SELECT d.DocNum, v.LocationId, v.SeriesId, v.PeriodKey, v.Status,
                 FIRST_VALUE(v.VoucherNo) OVER (PARTITION BY d.DocNum, v.LocationId, v.SeriesId, v.PeriodKey ORDER BY v.SeqNo, v.VoucherId ROWS UNBOUNDED PRECEDING) AS FromNo,
                 FIRST_VALUE(v.VoucherNo) OVER (PARTITION BY d.DocNum, v.LocationId, v.SeriesId, v.PeriodKey ORDER BY v.SeqNo DESC, v.VoucherId DESC ROWS UNBOUNDED PRECEDING) AS ToNo
          FROM #v v
          CROSS APPLY (SELECT CASE WHEN v.VoucherTypeId = 1 OR (v.VoucherTypeId = 15 AND v.Document = 2) THEN 1 WHEN v.VoucherTypeId IN (7, 16) THEN 5 WHEN v.VoucherTypeId = 17 THEN 9 ELSE 12 END AS DocNum) d) x
    JOIN dbo.Locations l ON l.LocationId = x.LocationId
    LEFT JOIN fin.VoucherSeries s ON s.SeriesId = x.SeriesId
    GROUP BY x.DocNum, x.LocationId, l.LocationName, x.SeriesId, s.Name, x.PeriodKey, x.FromNo, x.ToNo
    ORDER BY x.DocNum, x.LocationId, x.SeriesId, x.PeriodKey;

    SELECT COUNT(*) AS NotesWithoutItems FROM #v WHERE NoItems = 1 AND Status <> 3;
    DROP TABLE #v;
END
GO

/* -----------------------------------------------------------------------------
   5. The shipping bill of an export invoice (all three empty = taken away)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_GstShippingBill_Save
    @CompanyId  INT,
    @VoucherId  INT,
    @PortCode   VARCHAR(6) = NULL,
    @BillNo     VARCHAR(7) = NULL,
    @BillDate   DATE = NULL,
    @MainUserId INT,
    @IsAdmin    BIT = 0,
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @loc INT, @date DATE, @no NVARCHAR(30), @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SELECT @loc = v.LocationId, @date = v.VoucherDate, @no = v.VoucherNo FROM fin.Voucher v
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.VoucherTypeId = 1 AND v.Status <> 3 AND v.PlaceOfSupply = '96'
      AND (ISNULL(@IsAdmin, 0) = 1 OR EXISTS (SELECT 1 FROM dbo.UserLocationAccess a WHERE a.MainUserId = @MainUserId AND a.LocationId = v.LocationId));
    IF @loc IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Export invoice not found.' AS Message, 0 AS Id; RETURN; END
    IF @BillDate < @date
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The shipping bill date cannot be before the invoice date (' + CONVERT(NVARCHAR(10), @date, 105) + N').' AS Message, 0 AS Id; RETURN; END

    BEGIN TRANSACTION;
    UPDATE fin.GstShippingBill WITH (UPDLOCK, HOLDLOCK) SET PortCode = @PortCode, BillNo = @BillNo, BillDate = @BillDate, ModifiedBy = @UserId, ModifiedAt = @now WHERE VoucherId = @VoucherId;
    IF @@ROWCOUNT = 0
        INSERT INTO fin.GstShippingBill (VoucherId, CompanyId, LocationId, PortCode, BillNo, BillDate, ModifiedBy, ModifiedAt) VALUES (@VoucherId, @CompanyId, @loc, @PortCode, @BillNo, @BillDate, @UserId, @now);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, CASE WHEN @BillNo IS NULL THEN N'The shipping bill of ' + @no + N' is taken away.' ELSE N'The shipping bill of ' + @no + N' is saved.' END AS Message, @VoucherId AS Id;
END
GO

PRINT 'Finance GSTR-1 is ready. Tick it in Users & Roles after MainDB 138.';
GO
SET NOEXEC OFF;
GO
