/* =============================================================================
   129_Finance_Hsn_Summary.sql   (Finance page 54: HSN Summary)

   What was bought by HSN / SAC code and GST rate, for any period. What was sold is read by script 119.

   ADDS
     fin.sp_HsnSummary_Inward   the item lines of the purchases, purchase returns and goods received from another
                                branch on its tax invoice, of a GSTIN in a period, with the tax as in GSTR-3B (script 120)

   Runs AFTER 128. Run in EACH tenant database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds a procedure that reads. No table, voucher, posting or stock is changed. Nothing changes
   for users until the page is ticked in Users & Roles (MainDB 141).
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

DECLARE @problem NVARCHAR(400);
IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
    SET @problem = 'You are connected to [' + DB_NAME() + ']. Select the tenant database first.';
ELSE IF OBJECT_ID('fin.sp_Gstr1_Read') IS NULL OR OBJECT_ID('fin.sp_Gstr3b_Read') IS NULL OR COL_LENGTH('fin.VoucherItem', 'ItcType') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run them up to 120 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   The inward item lines of a GSTIN from @From to @To, whichever branch made them. Kind 1 purchase, 2 purchase return,
   3 received from another branch. Positive for returns too. Qty in the unit of the GST returns (Uqc).
   IsReverseCharge 1: the tax is not on the bill, it is payable by us (the line's share of the HSN summary).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_HsnSummary_Inward
    @CompanyId INT,
    @Gstin     VARCHAR(15),
    @From      DATE,
    @To        DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.VoucherTypeId, v.LocationId, l.LocationName AS BranchName, v.VoucherNo, v.VoucherDate, v.PartyLedgerId, v.PartyRefNo, ISNULL(v.IsReverseCharge, 0) AS IsReverseCharge,
           t.VoucherId AS TransferId, t.FromGstin
    INTO #v
    FROM fin.Voucher v
    JOIN dbo.Locations l ON l.LocationId = v.LocationId AND l.CompanyId = @CompanyId
    LEFT JOIN fin.VoucherGstInfo g ON g.VoucherId = v.VoucherId
    LEFT JOIN fin.BranchTransferReceipt r ON r.VoucherId = v.VoucherId
    LEFT JOIN fin.BranchTransfer t ON t.VoucherId = r.TransferId
    WHERE v.CompanyId = @CompanyId AND v.VoucherDate >= @From AND v.VoucherDate <= @To AND v.Status <> 3
      AND (v.VoucherTypeId IN (2, 8) OR (v.VoucherTypeId = 16 AND r.Kind = 1 AND t.Document = 2))
      AND COALESCE(CASE WHEN v.VoucherTypeId = 16 THEN t.ToGstin END, g.BranchGstin, l.GSTIN) = @Gstin;

    ;WITH x AS (
        -- under reverse charge the tax is in the HSN summary of the voucher: each line takes its share, as in script 120
        SELECT v.VoucherId, x.ItemId, ISNULL(x.Taxability, i.Taxability) AS Taxability, x.VoucherItemId, ISNULL(x.Taxable, 0) AS Taxable, x.Qty * ISNULL(x.Factor, 1) AS BaseQty,
               ISNULL(x.GstRate, 0) AS GstRate, ISNULL(x.HsnCode, i.HsnCode) AS HsnCode, ISNULL(x.Igst, 0) AS Igst, ISNULL(x.Cgst, 0) AS Cgst, ISNULL(x.Sgst, 0) AS Sgst, ISNULL(x.Cess, 0) AS Cess
        FROM #v v JOIN fin.VoucherItem x ON x.VoucherId = v.VoucherId JOIN fin.Item i ON i.ItemId = x.ItemId WHERE v.VoucherTypeId IN (2, 8) AND v.IsReverseCharge = 1),
    c AS (
        SELECT x.*, SUM(x.Taxable) OVER (PARTITION BY x.VoucherId, x.HsnCode, x.GstRate) AS Whole,
               SUM(x.Taxable) OVER (PARTITION BY x.VoucherId, x.HsnCode, x.GstRate ORDER BY x.VoucherItemId ROWS UNBOUNDED PRECEDING) AS Upto
        FROM x),
    d AS (
        SELECT c.VoucherId, c.ItemId, c.HsnCode, c.GstRate, c.BaseQty, c.Taxability, CASE WHEN c.Taxability = 1 AND c.GstRate > 0 THEN 1 ELSE 0 END AS Rcm, c.Taxable, c.Igst, c.Cgst, c.Sgst, c.Cess,
               g.Igst AS GIgst, g.Cgst AS GCgst, g.Sgst AS GSgst, g.Cess AS GCess, c.Upto / NULLIF(c.Whole, 0) AS B, (c.Upto - c.Taxable) / NULLIF(c.Whole, 0) AS A
        FROM c OUTER APPLY (SELECT SUM(h.Igst) AS Igst, SUM(h.Cgst) AS Cgst, SUM(h.Sgst) AS Sgst, SUM(h.Cess) AS Cess FROM fin.VoucherGst h
                            WHERE h.VoucherId = c.VoucherId AND h.HsnCode = c.HsnCode AND h.GstRate = c.GstRate AND h.IsReverseCharge = 1) g),
    e AS (
        -- the bills with the tax on them
        SELECT v.VoucherId, x.ItemId, ISNULL(x.HsnCode, i.HsnCode) AS HsnCode, ISNULL(x.GstRate, 0) AS GstRate, x.Qty * ISNULL(x.Factor, 1) AS BaseQty, ISNULL(x.Taxability, i.Taxability) AS Taxability, 0 AS Rcm, ISNULL(x.Taxable, 0) AS Taxable,
               ISNULL(x.Igst, 0) AS Igst, ISNULL(x.Cgst, 0) AS Cgst, ISNULL(x.Sgst, 0) AS Sgst, ISNULL(x.Cess, 0) AS Cess
        FROM #v v JOIN fin.VoucherItem x ON x.VoucherId = v.VoucherId JOIN fin.Item i ON i.ItemId = x.ItemId WHERE v.VoucherTypeId IN (2, 8) AND v.IsReverseCharge = 0
        UNION ALL
        SELECT VoucherId, ItemId, HsnCode, GstRate, BaseQty, Taxability, Rcm, Taxable,
               CASE Rcm WHEN 1 THEN ISNULL(ROUND(GIgst * B, 2) - ROUND(GIgst * A, 2), 0) ELSE Igst END, CASE Rcm WHEN 1 THEN ISNULL(ROUND(GCgst * B, 2) - ROUND(GCgst * A, 2), 0) ELSE Cgst END,
               CASE Rcm WHEN 1 THEN ISNULL(ROUND(GSgst * B, 2) - ROUND(GSgst * A, 2), 0) ELSE Sgst END, CASE Rcm WHEN 1 THEN ISNULL(ROUND(GCess * B, 2) - ROUND(GCess * A, 2), 0) ELSE Cess END
        FROM d
        UNION ALL
        SELECT v.VoucherId, b.ItemId, b.HsnCode, ISNULL(b.GstRate, 0), r.Qty, i.Taxability, 0, r.Value, ISNULL(r.Igst, 0), ISNULL(r.Cgst, 0), ISNULL(r.Sgst, 0), ISNULL(r.Cess, 0)
        FROM #v v JOIN fin.BranchTransferReceiptLine r ON r.VoucherId = v.VoucherId AND r.Outcome IN (1, 3) JOIN fin.BranchTransferLine b ON b.BranchTransferLineId = r.BranchTransferLineId JOIN fin.Item i ON i.ItemId = b.ItemId
        WHERE v.VoucherTypeId = 16)
    SELECT v.VoucherId, v.VoucherTypeId, CONVERT(INT, CASE v.VoucherTypeId WHEN 2 THEN 1 WHEN 8 THEN 2 ELSE 3 END) AS Kind, v.TransferId, v.LocationId, v.BranchName, v.VoucherNo, v.VoucherDate, v.PartyRefNo,
           CASE WHEN v.TransferId IS NULL THEN p.Name ELSE fl.LocationName END AS PartyName,
           CASE WHEN v.TransferId IS NOT NULL THEN NULLIF(RTRIM(v.FromGstin), '') WHEN g.VoucherId IS NULL OR (g.PartyGstin IS NULL AND g.PartyRegType IN (1, 2, 5, 6)) THEN NULLIF(RTRIM(p.GSTIN), '') ELSE g.PartyGstin END AS Gstin,
           e.ItemId, i.Name AS ItemName, e.HsnCode, CONVERT(INT, e.Taxability) AS Taxability, CONVERT(DECIMAL(5,3), e.GstRate) AS GstRate, CONVERT(BIT, e.Rcm) AS IsReverseCharge,
           un.UqcCode AS Uqc, CONVERT(DECIMAL(18,3), e.BaseQty / ISNULL(NULLIF(f.Factor, 0), 1) * ISNULL(un.UqcFactor, 1)) AS Qty,
           e.Taxable, CONVERT(DECIMAL(18,2), e.Igst) AS Igst, CONVERT(DECIMAL(18,2), e.Cgst) AS Cgst, CONVERT(DECIMAL(18,2), e.Sgst) AS Sgst, CONVERT(DECIMAL(18,2), e.Cess) AS Cess
    FROM e
    JOIN #v v ON v.VoucherId = e.VoucherId
    JOIN fin.Item i ON i.ItemId = e.ItemId
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    LEFT JOIN fin.VoucherGstInfo g ON g.VoucherId = v.VoucherId
    LEFT JOIN fin.Voucher sent ON sent.VoucherId = v.TransferId
    LEFT JOIN dbo.Locations fl ON fl.LocationId = sent.LocationId
    -- the unit of the returns, when the item can be converted to it; else its base unit (as script 119)
    LEFT JOIN fin.ItemUnit iu ON iu.ItemId = i.ItemId AND iu.UnitId = i.ReportUnitId
    CROSS APPLY (SELECT CASE WHEN i.ReportUnitId IS NULL OR iu.ItemUnitId IS NULL THEN 1 ELSE iu.Factor END AS Factor, CASE WHEN iu.ItemUnitId IS NULL THEN i.BaseUnitId ELSE i.ReportUnitId END AS UnitId) f
    LEFT JOIN fin.Unit un ON un.UnitId = f.UnitId
    ORDER BY v.VoucherDate, v.VoucherTypeId, v.LocationId, v.VoucherId;
    DROP TABLE #v;
END
GO
SET NOEXEC OFF;
GO
