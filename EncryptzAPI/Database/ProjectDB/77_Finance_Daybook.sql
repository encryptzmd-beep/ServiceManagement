/* =============================================================================
   ProjectDB (company database) · 77 · Finance: Daybook (page 14)
   -----------------------------------------------------------------------------
     No new table, column or index (IX_fin_Voucher_Date of script 72 already covers the branch and date). Read only.
     fin.sp_Report_Daybook   every voucher of one branch in a period, oldest first, paged: the totals (from the
                             postings of saved vouchers), the count per type and per day, the vouchers of the page
                             with who saved them last, their lines and their bill allocations

   Runs AFTER 76. Run in EACH company database (select it in SSMS first; no USE on
   purpose). SAFE TO RE-RUN: redefines the procedure. No data is changed.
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
ELSE IF OBJECT_ID('fin.sp_Report_Ledger', 'P') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 76 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   The Daybook
     @Types          comma list of voucher type ids (NULL or '' = all)
     @ShowCancelled  1 = cancelled vouchers are listed too (they never count in the totals: they have no postings)
   Result sets: 1 head (vouchers, cancelled, debit, credit, branch name); 2 count per type; 3 count and amount per day;
   4 the vouchers of the page; 5 their lines; 6 their bill allocations.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Report_Daybook
    @CompanyId     INT,
    @LocationId    INT,
    @From          DATE,
    @To            DATE,
    @Types         NVARCHAR(100) = NULL,
    @ShowCancelled BIT = 0,
    @Skip          INT = 0,
    @Take          INT = 500
AS
BEGIN
    SET NOCOUNT ON;
    IF @Take IS NULL OR @Take < 1 SET @Take = 500;
    IF @Skip IS NULL OR @Skip < 0 SET @Skip = 0;
    IF @Types = N'' SET @Types = NULL;

    CREATE TABLE #v (VoucherId INT PRIMARY KEY, VoucherTypeId SMALLINT, Status TINYINT, VoucherDate DATE, SeriesId INT, SeqNo INT, Amount DECIMAL(18,2));
    INSERT INTO #v (VoucherId, VoucherTypeId, Status, VoucherDate, SeriesId, SeqNo, Amount)
    SELECT v.VoucherId, v.VoucherTypeId, v.Status, v.VoucherDate, v.SeriesId, v.SeqNo, v.Amount
    FROM fin.Voucher v
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId
      AND v.VoucherDate BETWEEN @From AND @To
      AND (v.Status = 1 OR (@ShowCancelled = 1 AND v.Status = 3))
      AND (@Types IS NULL OR v.VoucherTypeId IN (SELECT TRY_CAST(s.value AS SMALLINT) FROM STRING_SPLIT(@Types, N',') s));

    SELECT SUM(CASE WHEN x.Status = 1 THEN 1 ELSE 0 END) AS Vouchers,
           SUM(CASE WHEN x.Status = 3 THEN 1 ELSE 0 END) AS Cancelled,
           ISNULL((SELECT SUM(p.Debit) FROM #v s JOIN fin.Posting p ON p.VoucherId = s.VoucherId WHERE s.Status = 1), 0) AS Debit,
           ISNULL((SELECT SUM(p.Credit) FROM #v s JOIN fin.Posting p ON p.VoucherId = s.VoucherId WHERE s.Status = 1), 0) AS Credit,
           (SELECT loc.LocationName FROM dbo.Locations loc WHERE loc.LocationId = @LocationId AND loc.CompanyId = @CompanyId) AS LocationName
    FROM (SELECT Status FROM #v UNION ALL SELECT CAST(NULL AS TINYINT)) x;   -- one row even when nothing is found

    SELECT t.VoucherTypeId, t.Name AS VoucherTypeName, COUNT(*) AS Vouchers
    FROM #v x JOIN fin.VoucherType t ON t.VoucherTypeId = x.VoucherTypeId
    WHERE x.Status = 1
    GROUP BY t.VoucherTypeId, t.Name
    ORDER BY t.VoucherTypeId;

    SELECT x.VoucherDate, SUM(CASE WHEN x.Status = 1 THEN 1 ELSE 0 END) AS Vouchers,
           SUM(CASE WHEN x.Status = 1 THEN x.Amount ELSE 0 END) AS Amount
    FROM #v x
    GROUP BY x.VoucherDate
    ORDER BY x.VoucherDate;

    CREATE TABLE #page (RowNo INT PRIMARY KEY, VoucherId INT);
    INSERT INTO #page (RowNo, VoucherId)
    SELECT o.RowNo, o.VoucherId
    FROM (SELECT ROW_NUMBER() OVER (ORDER BY x.VoucherDate, x.VoucherTypeId, x.SeriesId, x.SeqNo, x.VoucherId) AS RowNo, x.VoucherId FROM #v x) o
    WHERE o.RowNo > @Skip AND o.RowNo <= @Skip + @Take;

    SELECT pg.RowNo, v.VoucherId, v.VoucherTypeId, t.Name AS VoucherTypeName, v.VoucherNo, v.VoucherDate, v.Reference, v.Narration,
           v.Amount, v.Status, v.CancelReason,
           COALESCE(mu.FullName, cr.FullName) AS EnteredBy, ISNULL(v.ModifiedAt, v.CreatedAt) AS EnteredAt
    FROM #page pg
    JOIN fin.Voucher v ON v.VoucherId = pg.VoucherId
    JOIN fin.VoucherType t ON t.VoucherTypeId = v.VoucherTypeId
    LEFT JOIN dbo.Users cr ON cr.UserId = v.CreatedBy
    LEFT JOIN dbo.Users mu ON mu.UserId = v.ModifiedBy
    ORDER BY pg.RowNo;

    SELECT e.VoucherId, e.LineNum, e.LedgerId, l.Name AS LedgerName, lg.LedgerKind, e.DrCr, e.Amount, e.LineNarration,
           e.InstrumentType, e.InstrumentNo, e.InstrumentDate
    FROM #page pg
    JOIN fin.VoucherLedgerEntry e ON e.VoucherId = pg.VoucherId
    JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
    JOIN fin.AccountGroup lg ON lg.GroupId = l.GroupId
    ORDER BY e.VoucherId, e.LineNum;

    SELECT a.VoucherId, a.LineNum, a.LedgerId, a.AllocType, a.Amount,
           COALESCE(a.RefNo, ob.BillNo, ag.RefNo) AS RefNo
    FROM #page pg
    JOIN fin.BillAllocation a ON a.VoucherId = pg.VoucherId
    LEFT JOIN fin.OpeningBill ob ON ob.OpeningBillId = a.OpeningBillId
    LEFT JOIN fin.BillAllocation ag ON ag.AllocationId = a.AgainstAllocationId
    ORDER BY a.VoucherId, a.LineNum, a.AllocationId;
END
GO

SET NOEXEC OFF;
GO
