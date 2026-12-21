/* =============================================================================
   ProjectDB (company database) · 76 · Finance: Ledger report (page 13)
   -----------------------------------------------------------------------------
     No new table or column. Read only.
     IX_fin_Posting_LedgerDate   on fin.Posting (CompanyId, LocationId, LedgerId, PostDate): the rows of one
                                 ledger at one branch in a period, with the voucher and amounts included
     fin.sp_Report_Ledger        the ledger, its opening at From, its vouchers in the period (one row per
                                 voucher, oldest first, with the running balance), paged; the lines and
                                 bill allocations of the vouchers of the page (Particulars, Detailed), totals
     fin.sp_Report_LedgerBills   a bill-wise party's references at the branch: opening bills, New refs and
                                 Advances with original, settled, pending, overdue days and the vouchers that
                                 settled them

   Runs AFTER 75. Run in EACH company database (select it in SSMS first; no USE on
   purpose). SAFE TO RE-RUN: adds an index only when missing and redefines procedures. No data is changed.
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
ELSE IF OBJECT_ID('fin.BillAllocation', 'U') IS NULL OR COL_LENGTH('fin.VoucherLedgerEntry', 'DrawnOn') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 75 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The index: one ledger at one branch, by date
   ----------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Posting_LedgerDate' AND object_id = OBJECT_ID('fin.Posting'))
    CREATE INDEX IX_fin_Posting_LedgerDate ON fin.Posting (CompanyId, LocationId, LedgerId, PostDate) INCLUDE (Debit, Credit, VoucherId);
GO

/* -----------------------------------------------------------------------------
   2. The ledger report
      Result sets: 1 the ledger; 2 opening, totals, the row count of the period and the branch name; 3 the rows of the page
      (one per voucher, oldest first, balance after the row: + Dr, - Cr); 4 the lines of those vouchers;
      5 their bill allocations. Cancelled vouchers have no postings, so they are not listed.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Report_Ledger
    @CompanyId  INT,
    @LocationId INT,
    @LedgerId   INT,
    @From       DATE,
    @To         DATE,
    @Skip       INT = 0,
    @Take       INT = 500
AS
BEGIN
    SET NOCOUNT ON;
    IF @Take IS NULL OR @Take < 1 SET @Take = 500;
    IF @Skip IS NULL OR @Skip < 0 SET @Skip = 0;

    SELECT l.LedgerId, l.Name, g.Name AS GroupName, g.Nature, l.IsBillWise, l.CreditDays, l.GSTIN, l.Address, l.Pin, l.Mobile,
           l.IsActive, l.CustomerId, g.LedgerKind
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.LedgerId = @LedgerId AND l.CompanyId = @CompanyId;

    IF @@ROWCOUNT = 0 RETURN;

    /* the opening at @From: the books opening, whole months from the month totals, the days of @From's month from the postings */
    DECLARE @monthStart DATE = DATEFROMPARTS(YEAR(@From), MONTH(@From), 1);
    DECLARE @ym INT = YEAR(@From) * 100 + MONTH(@From);
    DECLARE @opening DECIMAL(18,2) =
          ISNULL((SELECT CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END FROM fin.LedgerOpening o
                  WHERE o.LedgerId = @LedgerId AND o.LocationId = @LocationId AND o.CompanyId = @CompanyId), 0)
        + ISNULL((SELECT SUM(b.Debit - b.Credit) FROM fin.LedgerMonthBalance b
                  WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.LedgerId = @LedgerId AND b.Ym < @ym), 0)
        + ISNULL((SELECT SUM(p.Debit - p.Credit) FROM fin.Posting p
                  WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND p.LedgerId = @LedgerId
                    AND p.PostDate >= @monthStart AND p.PostDate < @From), 0);

    /* one row per voucher of the period */
    CREATE TABLE #r (VoucherId INT PRIMARY KEY, Debit DECIMAL(18,2), Credit DECIMAL(18,2));
    INSERT INTO #r (VoucherId, Debit, Credit)
    SELECT p.VoucherId, SUM(p.Debit), SUM(p.Credit)
    FROM fin.Posting p
    WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND p.LedgerId = @LedgerId
      AND p.PostDate BETWEEN @From AND @To
    GROUP BY p.VoucherId;

    SELECT @opening AS Opening,
           ISNULL(SUM(Debit), 0) AS Debit, ISNULL(SUM(Credit), 0) AS Credit,
           @opening + ISNULL(SUM(Debit - Credit), 0) AS Closing,
           COUNT(*) AS Entries,
           (SELECT loc.LocationName FROM dbo.Locations loc WHERE loc.LocationId = @LocationId AND loc.CompanyId = @CompanyId) AS LocationName
    FROM #r;

    CREATE TABLE #page (RowNo INT PRIMARY KEY, VoucherId INT, VoucherTypeId SMALLINT, VoucherTypeName NVARCHAR(50), VoucherNo NVARCHAR(30),
                        VoucherDate DATE, Reference NVARCHAR(50), Narration NVARCHAR(500), Debit DECIMAL(18,2), Credit DECIMAL(18,2), Balance DECIMAL(18,2));
    INSERT INTO #page
    SELECT x.RowNo, x.VoucherId, x.VoucherTypeId, x.VoucherTypeName, x.VoucherNo, x.VoucherDate, x.Reference, x.Narration, x.Debit, x.Credit, x.Balance
    FROM (
        SELECT ROW_NUMBER() OVER (ORDER BY v.VoucherDate, v.VoucherTypeId, v.SeriesId, v.SeqNo, v.VoucherId) AS RowNo,
               v.VoucherId, v.VoucherTypeId, t.Name AS VoucherTypeName, v.VoucherNo, v.VoucherDate, v.Reference, v.Narration, r.Debit, r.Credit,
               @opening + SUM(r.Debit - r.Credit) OVER (ORDER BY v.VoucherDate, v.VoucherTypeId, v.SeriesId, v.SeqNo, v.VoucherId
                                                        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS Balance
        FROM #r r
        JOIN fin.Voucher v ON v.VoucherId = r.VoucherId AND v.CompanyId = @CompanyId
        JOIN fin.VoucherType t ON t.VoucherTypeId = v.VoucherTypeId
    ) x
    WHERE x.RowNo > @Skip AND x.RowNo <= @Skip + @Take;

    SELECT RowNo, VoucherId, VoucherTypeId, VoucherTypeName, VoucherNo, VoucherDate, Reference, Narration, Debit, Credit, Balance
    FROM #page ORDER BY RowNo;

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

/* -----------------------------------------------------------------------------
   3. The bill-wise tab of a party: its references at the branch
      Side D: the party owes the tenant (a sales bill, an advance paid); C: the tenant owes the party.
      Settled by: the saved vouchers whose allocations are against it.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Report_LedgerBills
    @CompanyId   INT,
    @LocationId  INT,
    @LedgerId    INT,
    @ShowSettled BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    SELECT x.Source, x.RefKind, x.RefNo, x.RefDate, x.DueDate, x.DrCr, x.VoucherId, x.VoucherTypeId, x.VoucherNo,
           x.Original, x.Settled, x.Original - x.Settled AS Pending,
           CASE WHEN x.Original - x.Settled > 0 AND x.DueDate < @today THEN DATEDIFF(DAY, x.DueDate, @today) ELSE NULL END AS OverdueDays,
           x.SettledBy
    FROM (
        SELECT 'O' AS Source, CASE b.RefType WHEN 2 THEN 3 ELSE 1 END AS RefKind,     -- 1 bill, 2 new ref, 3 advance
               b.BillNo AS RefNo, b.BillDate AS RefDate, b.DueDate, b.DrCr,
               CAST(NULL AS INT) AS VoucherId, CAST(NULL AS SMALLINT) AS VoucherTypeId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, b.Amount AS Original,
               ISNULL((SELECT SUM(a.Amount) FROM fin.BillAllocation a JOIN fin.Voucher v ON v.VoucherId = a.VoucherId
                       WHERE a.OpeningBillId = b.OpeningBillId AND v.Status <> 3), 0) AS Settled,
               (SELECT STRING_AGG(s.VoucherNo, N', ') WITHIN GROUP (ORDER BY s.VoucherDate, s.VoucherNo)
                FROM (SELECT DISTINCT v.VoucherNo, v.VoucherDate FROM fin.BillAllocation a JOIN fin.Voucher v ON v.VoucherId = a.VoucherId
                      WHERE a.OpeningBillId = b.OpeningBillId AND v.Status <> 3) s) AS SettledBy
        FROM fin.OpeningBill b
        WHERE b.CompanyId = @CompanyId AND b.LedgerId = @LedgerId AND b.LocationId = @LocationId
        UNION ALL
        SELECT 'V', r.AllocType, r.RefNo, r.RefDate, r.DueDate, r.DrCr, v.VoucherId, v.VoucherTypeId, v.VoucherNo, r.Amount,
               ISNULL((SELECT SUM(a.Amount) FROM fin.BillAllocation a JOIN fin.Voucher av ON av.VoucherId = a.VoucherId
                       WHERE a.AgainstAllocationId = r.AllocationId AND av.Status <> 3), 0),
               (SELECT STRING_AGG(s.VoucherNo, N', ') WITHIN GROUP (ORDER BY s.VoucherDate, s.VoucherNo)
                FROM (SELECT DISTINCT av.VoucherNo, av.VoucherDate FROM fin.BillAllocation a JOIN fin.Voucher av ON av.VoucherId = a.VoucherId
                      WHERE a.AgainstAllocationId = r.AllocationId AND av.Status <> 3) s)
        FROM fin.BillAllocation r
        JOIN fin.Voucher v ON v.VoucherId = r.VoucherId
        WHERE r.CompanyId = @CompanyId AND r.LedgerId = @LedgerId AND r.LocationId = @LocationId
          AND r.AllocType IN (2, 3) AND v.Status <> 3
    ) x
    WHERE @ShowSettled = 1 OR x.Original - x.Settled > 0
    ORDER BY ISNULL(x.DueDate, x.RefDate), x.RefDate, x.RefNo;
END
GO

SET NOEXEC OFF;
GO
