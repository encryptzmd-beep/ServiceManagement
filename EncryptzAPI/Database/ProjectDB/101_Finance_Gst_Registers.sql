/* =============================================================================
   101_Finance_Gst_Registers.sql   (Finance page 36: Sales Register and Purchase Register)

   The GST registers of a branch, read only. A month summary of the period (count, taxable, CGST, SGST,
   IGST, Cess, total) and the documents of a month in date and number order with the party, GSTIN,
   place of supply and the tax. Returns sit in the same month as minus rows, so every total is net:

     Sales     Sales Invoice (type 1)  less  Sales Return (Credit Note with items, type 7)
     Purchase  Purchase (type 2)       less  Purchase Return (Debit Note with items, type 8)

   Accounts-only credit and debit notes (no items) are not in the registers. Cancelled documents are
   never in the totals; they are listed (greyed) only when asked. The tax is that of fin.VoucherGst (the
   HSN summary each voucher writes); the total is the voucher amount (a reverse-charge bill's tax shows
   in the GST columns but is not in its total).

     fin.fn_GstRegisterDocs     one row per document with its signed figures
     fin.sp_GstRegister_Months  the months of the period, and the series of the register's invoices
     fin.sp_GstRegister_Rows    the documents of a period (paged), and their totals

   Runs AFTER 100 (sales return). Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds a function and procedures; no table or data changes. Nothing changes for
   users until the pages are ticked in Users & Roles (MainDB 123).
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
ELSE IF OBJECT_ID('fin.sp_SalesReturn_Save') IS NULL OR OBJECT_ID('fin.VoucherGst') IS NULL OR COL_LENGTH('fin.Voucher', 'PlaceOfSupply') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no sales return yet. Run script 100 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The documents of a register: an invoice (+1) or a return (-1) with its figures, signed.
      @Side 'S' sales or 'P' purchase. @SeriesId: only the invoices of that series and the returns
      against them. @Returns 0 leaves the returns out; @Cancelled 1 lists cancelled ones too.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_GstRegisterDocs
    (@CompanyId INT, @LocationId INT, @Side CHAR(1), @From DATE, @To DATE, @SeriesId INT, @Returns BIT, @Cancelled BIT)
RETURNS TABLE
AS
RETURN
    SELECT v.VoucherId, v.VoucherTypeId, v.SeriesId, v.SeqNo, v.VoucherNo, v.VoucherDate, v.Status,
           CAST(CASE WHEN v.VoucherTypeId IN (7, 8) THEN 1 ELSE 0 END AS BIT) AS IsReturn,
           CASE WHEN v.VoucherTypeId IN (7, 8) THEN -1 ELSE 1 END AS Sign,
           v.PartyLedgerId, p.Name AS PartyName, p.GSTIN AS Gstin, v.PlaceOfSupply, v.PartyRefNo, v.PartyRefDate,
           CAST(ISNULL(v.IsReverseCharge, 0) AS BIT) AS IsReverseCharge,
           ISNULL(g.Taxable, 0) AS Taxable, ISNULL(g.Cgst, 0) AS Cgst, ISNULL(g.Sgst, 0) AS Sgst, ISNULL(g.Igst, 0) AS Igst, ISNULL(g.Cess, 0) AS Cess,
           v.Amount
    FROM fin.Voucher v
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    OUTER APPLY (SELECT SUM(x.Taxable) AS Taxable, SUM(x.Cgst) AS Cgst, SUM(x.Sgst) AS Sgst, SUM(x.Igst) AS Igst, SUM(x.Cess) AS Cess
                 FROM fin.VoucherGst x WHERE x.VoucherId = v.VoucherId) g
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId
      AND v.VoucherDate >= @From AND v.VoucherDate <= @To
      AND (@Cancelled = 1 OR v.Status <> 3)
      AND (   v.VoucherTypeId = CASE @Side WHEN 'S' THEN 1 WHEN 'P' THEN 2 END
              AND (@SeriesId IS NULL OR v.SeriesId = @SeriesId)
           OR @Returns = 1 AND v.VoucherTypeId = CASE @Side WHEN 'S' THEN 7 WHEN 'P' THEN 8 END
              AND EXISTS (SELECT 1 FROM fin.VoucherItem xi WHERE xi.VoucherId = v.VoucherId)
              AND (@SeriesId IS NULL OR EXISTS (SELECT 1 FROM fin.VoucherItem xi JOIN fin.VoucherItem s ON s.VoucherItemId = xi.SourceItemId
                                                JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
                                                WHERE xi.VoucherId = v.VoucherId AND sv.SeriesId = @SeriesId)));
GO

/* -----------------------------------------------------------------------------
   2. The months of the period.
      Result 1: Ym (yyyymm), Invoices, Returns, Cancelled, Taxable, Cgst, Sgst, Igst, Cess, Total
                (saved documents only, returns minus); only months with a document.
      Result 2: the series of the register's invoices at the branch (SeriesId, Name).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_GstRegister_Months
    @CompanyId  INT,
    @LocationId INT,
    @Side       CHAR(1),
    @From       DATE,
    @To         DATE,
    @SeriesId   INT = NULL,
    @Returns    BIT = 1
AS
BEGIN
    SET NOCOUNT ON;
    IF @Side NOT IN ('S', 'P') THROW 51000, N'Choose Sales or Purchase.', 1;

    SELECT YEAR(d.VoucherDate) * 100 + MONTH(d.VoucherDate) AS Ym,
           SUM(CASE WHEN d.Status <> 3 AND d.IsReturn = 0 THEN 1 ELSE 0 END) AS Invoices,
           SUM(CASE WHEN d.Status <> 3 AND d.IsReturn = 1 THEN 1 ELSE 0 END) AS Returns,
           SUM(CASE WHEN d.Status = 3 THEN 1 ELSE 0 END) AS Cancelled,
           ISNULL(SUM(CASE WHEN d.Status <> 3 THEN d.Sign * d.Taxable END), 0) AS Taxable,
           ISNULL(SUM(CASE WHEN d.Status <> 3 THEN d.Sign * d.Cgst END), 0) AS Cgst,
           ISNULL(SUM(CASE WHEN d.Status <> 3 THEN d.Sign * d.Sgst END), 0) AS Sgst,
           ISNULL(SUM(CASE WHEN d.Status <> 3 THEN d.Sign * d.Igst END), 0) AS Igst,
           ISNULL(SUM(CASE WHEN d.Status <> 3 THEN d.Sign * d.Cess END), 0) AS Cess,
           ISNULL(SUM(CASE WHEN d.Status <> 3 THEN d.Sign * d.Amount END), 0) AS Total
    FROM fin.fn_GstRegisterDocs(@CompanyId, @LocationId, @Side, @From, @To, @SeriesId, @Returns, 1) d
    GROUP BY YEAR(d.VoucherDate) * 100 + MONTH(d.VoucherDate)
    ORDER BY Ym;

    SELECT s.SeriesId, s.Name
    FROM fin.VoucherSeries s
    WHERE s.CompanyId = @CompanyId AND s.LocationId = @LocationId AND s.VoucherTypeId = CASE @Side WHEN 'S' THEN 1 ELSE 2 END
    ORDER BY s.Name, s.SeriesId;
END
GO

/* -----------------------------------------------------------------------------
   3. The documents of a period (a month from the summary), in date and number order.
      Result 1: AllCount (listed), Invoices, Returns, Taxable, Cgst, Sgst, Igst, Cess, Total (saved only, net)
      Result 2: the rows (Take + 1 for "more"): signed figures; Against = the invoices a return came from.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_GstRegister_Rows
    @CompanyId  INT,
    @LocationId INT,
    @Side       CHAR(1),
    @From       DATE,
    @To         DATE,
    @SeriesId   INT = NULL,
    @Returns    BIT = 1,
    @Cancelled  BIT = 0,
    @Search     NVARCHAR(100) = NULL,
    @Skip       INT = 0,
    @Take       INT = 200
AS
BEGIN
    SET NOCOUNT ON;
    IF @Side NOT IN ('S', 'P') THROW 51000, N'Choose Sales or Purchase.', 1;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    IF @Skip IS NULL OR @Skip < 0 SET @Skip = 0;
    IF @Take IS NULL OR @Take < 1 OR @Take > 2000 SET @Take = 200;
    DECLARE @Like NVARCHAR(110) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    SELECT d.*,
           CASE WHEN d.IsReturn = 1 THEN (SELECT STRING_AGG(o.Bill, N', ') WITHIN GROUP (ORDER BY o.Bill)
            FROM (SELECT DISTINCT sv.VoucherNo AS Bill FROM fin.VoucherItem x JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId
                  JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId WHERE x.VoucherId = d.VoucherId) o) END AS Against
    INTO #d
    FROM fin.fn_GstRegisterDocs(@CompanyId, @LocationId, @Side, @From, @To, @SeriesId, @Returns, @Cancelled) d
    WHERE @Search IS NULL OR d.VoucherNo LIKE @Like OR d.PartyName LIKE @Like OR d.Gstin LIKE @Like OR d.PartyRefNo LIKE @Like
          OR CONVERT(NVARCHAR(30), d.Amount) LIKE @Like;

    SELECT COUNT(*) AS AllCount,
           SUM(CASE WHEN Status <> 3 AND IsReturn = 0 THEN 1 ELSE 0 END) AS Invoices,
           SUM(CASE WHEN Status <> 3 AND IsReturn = 1 THEN 1 ELSE 0 END) AS Returns,
           ISNULL(SUM(CASE WHEN Status <> 3 THEN Sign * Taxable END), 0) AS Taxable,
           ISNULL(SUM(CASE WHEN Status <> 3 THEN Sign * Cgst END), 0) AS Cgst,
           ISNULL(SUM(CASE WHEN Status <> 3 THEN Sign * Sgst END), 0) AS Sgst,
           ISNULL(SUM(CASE WHEN Status <> 3 THEN Sign * Igst END), 0) AS Igst,
           ISNULL(SUM(CASE WHEN Status <> 3 THEN Sign * Cess END), 0) AS Cess,
           ISNULL(SUM(CASE WHEN Status <> 3 THEN Sign * Amount END), 0) AS Total
    FROM #d;

    SELECT VoucherId, VoucherTypeId, VoucherNo, VoucherDate, Status, IsReturn, PartyLedgerId, PartyName, Gstin, PlaceOfSupply,
           PartyRefNo, PartyRefDate, IsReverseCharge, Against,
           Sign * Taxable AS Taxable, Sign * Cgst AS Cgst, Sign * Sgst AS Sgst, Sign * Igst AS Igst, Sign * Cess AS Cess, Sign * Amount AS Total
    FROM #d
    ORDER BY VoucherDate, IsReturn, SeriesId, SeqNo, VoucherId
    OFFSET @Skip ROWS FETCH NEXT @Take + 1 ROWS ONLY;

    DROP TABLE #d;
END
GO

SET NOEXEC OFF;
GO
