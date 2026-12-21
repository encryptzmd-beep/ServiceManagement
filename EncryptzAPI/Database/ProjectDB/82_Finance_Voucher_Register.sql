/* =============================================================================
   ProjectDB (company database) · 82 · Finance: Voucher Register (page 19)
   -----------------------------------------------------------------------------
     No new table, column or index. Read only.
     fin.sp_Voucher_RegisterMonths  per month and voucher type of one branch: saved vouchers, cancelled ones and
                                    the total of the saved; how many are out of order.
     fin.sp_Voucher_Register        the vouchers of a period in series and number order, with filters (a ledger on
                                    any line, amount range, status, cost centre, project, series, who entered it,
                                    text), their lines and bills (for the main ledger, as in the Daybook), and the
                                    voucher before each one in its series when that one is dated later.
     "Out of order": in a series a higher number must not have an earlier date. It is worked out over the whole
     series (a series belongs to one branch; every date up to the period end), not only over the rows shown, so a filter never hides
     the reason. Cancelled vouchers keep their number and date and count too.
     Indexes used: IX_fin_Voucher_Order, IX_fin_Voucher_Date, IX_fin_VoucherLedgerEntry_Ledger.

   Runs AFTER 81. Run in EACH company database (select it in SSMS first; no USE on
   purpose). SAFE TO RE-RUN: redefines the procedures. No data is changed.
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
ELSE IF OBJECT_ID('fin.sp_Report_BalanceSheet', 'P') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 81 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   The months
     @Types  comma list of voucher type ids; NULL = all.
   Result sets: 1 head (branch name, out of order in the period);
   2 per month (Ym = yyyymm) and type: Vouchers (saved), Cancelled, Amount (saved only).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Voucher_RegisterMonths
    @CompanyId  INT,
    @LocationId INT,
    @From       DATE,
    @To         DATE,
    @Types      NVARCHAR(100) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF @Types = N'' SET @Types = NULL;

    /* the series of the types asked, with the date of the voucher before each one */
    SELECT v.VoucherId, v.LocationId, v.VoucherDate, v.Status, v.VoucherTypeId, v.Amount,
           LAG(v.VoucherDate) OVER (PARTITION BY v.SeriesId ORDER BY v.SeqNo, v.VoucherId) AS PrevDate
    INTO #s
    FROM fin.Voucher v
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherDate <= @To
      AND (@Types IS NULL OR v.VoucherTypeId IN (SELECT TRY_CAST(s.value AS SMALLINT) FROM STRING_SPLIT(@Types, N',') s));

    SELECT (SELECT loc.LocationName FROM dbo.Locations loc WHERE loc.LocationId = @LocationId AND loc.CompanyId = @CompanyId) AS LocationName,
           (SELECT COUNT(*) FROM #s x WHERE x.LocationId = @LocationId AND x.VoucherDate BETWEEN @From AND @To AND x.VoucherDate < x.PrevDate) AS OutOfOrder;

    SELECT YEAR(x.VoucherDate) * 100 + MONTH(x.VoucherDate) AS Ym, x.VoucherTypeId,
           SUM(CASE WHEN x.Status = 1 THEN 1 ELSE 0 END) AS Vouchers,
           SUM(CASE WHEN x.Status = 3 THEN 1 ELSE 0 END) AS Cancelled,
           CAST(SUM(CASE WHEN x.Status = 1 THEN x.Amount ELSE 0 END) AS DECIMAL(18,2)) AS Amount
    FROM #s x
    WHERE x.LocationId = @LocationId AND x.VoucherDate BETWEEN @From AND @To AND x.Status IN (1, 3)
    GROUP BY YEAR(x.VoucherDate) * 100 + MONTH(x.VoucherDate), x.VoucherTypeId
    ORDER BY Ym, x.VoucherTypeId;
END
GO

/* -----------------------------------------------------------------------------
   The vouchers
     @Status  1 saved, 3 cancelled, 0 both.   @EnteredBy  the user who saved it last (or made it).
   Result sets: 1 head (RowsFound, saved, cancelled, total of the saved, branch name);
   2 the page of rows in series / number order, with PrevNo and PrevDate when the voucher before it in the
     series is dated later; 3 their lines; 4 their bills; 5 the series and 6 the people of the period (for filters).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Voucher_Register
    @CompanyId    INT,
    @LocationId   INT,
    @From         DATE,
    @To           DATE,
    @Types        NVARCHAR(100) = NULL,
    @LedgerId     INT = NULL,
    @AmountFrom   DECIMAL(18,2) = NULL,
    @AmountTo     DECIMAL(18,2) = NULL,
    @Status       TINYINT = 1,
    @CostCentreId INT = NULL,
    @FinProjectId INT = NULL,
    @SeriesId     INT = NULL,
    @EnteredBy    INT = NULL,
    @Search       NVARCHAR(100) = NULL,
    @Skip         INT = 0,
    @Take         INT = 500
AS
BEGIN
    SET NOCOUNT ON;
    IF @Types = N'' SET @Types = NULL;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    IF @Take IS NULL OR @Take < 1 OR @Take > 1000 SET @Take = 500;
    IF @Skip IS NULL OR @Skip < 0 SET @Skip = 0;
    DECLARE @amount DECIMAL(18,2) = TRY_CAST(REPLACE(@Search, N',', N'') AS DECIMAL(18,2));

    SELECT v.VoucherId, v.LocationId, v.VoucherDate, v.Status, v.VoucherTypeId, v.SeriesId, v.SeqNo, v.VoucherNo, v.Amount,
           LAG(v.VoucherNo) OVER (PARTITION BY v.SeriesId ORDER BY v.SeqNo, v.VoucherId) AS PrevNo,
           LAG(v.VoucherDate) OVER (PARTITION BY v.SeriesId ORDER BY v.SeqNo, v.VoucherId) AS PrevDate
    INTO #s
    FROM fin.Voucher v
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherDate <= @To
      AND (@Types IS NULL OR v.VoucherTypeId IN (SELECT TRY_CAST(s.value AS SMALLINT) FROM STRING_SPLIT(@Types, N',') s));

    CREATE TABLE #v (VoucherId INT PRIMARY KEY, SeriesId INT, SeqNo INT, Status TINYINT, Amount DECIMAL(18,2), PrevNo NVARCHAR(40), PrevDate DATE);
    INSERT INTO #v (VoucherId, SeriesId, SeqNo, Status, Amount, PrevNo, PrevDate)
    SELECT s.VoucherId, s.SeriesId, s.SeqNo, s.Status, s.Amount,
           CASE WHEN s.VoucherDate < s.PrevDate THEN s.PrevNo END, CASE WHEN s.VoucherDate < s.PrevDate THEN s.PrevDate END
    FROM #s s
    JOIN fin.Voucher v ON v.VoucherId = s.VoucherId
    WHERE s.LocationId = @LocationId AND s.VoucherDate BETWEEN @From AND @To
      AND ((@Status = 0 AND s.Status IN (1, 3)) OR s.Status = @Status)
      AND (@AmountFrom IS NULL OR s.Amount >= @AmountFrom)
      AND (@AmountTo IS NULL OR s.Amount <= @AmountTo)
      AND (@SeriesId IS NULL OR s.SeriesId = @SeriesId)
      AND (@EnteredBy IS NULL OR ISNULL(v.ModifiedBy, v.CreatedBy) = @EnteredBy)
      AND (@LedgerId IS NULL OR EXISTS (SELECT 1 FROM fin.VoucherLedgerEntry e WHERE e.VoucherId = s.VoucherId AND e.LedgerId = @LedgerId))
      AND (@CostCentreId IS NULL OR EXISTS (SELECT 1 FROM fin.VoucherLedgerEntry e WHERE e.VoucherId = s.VoucherId AND e.CostCentreId = @CostCentreId))
      AND (@FinProjectId IS NULL OR EXISTS (SELECT 1 FROM fin.VoucherLedgerEntry e WHERE e.VoucherId = s.VoucherId AND e.FinProjectId = @FinProjectId))
      AND (@Search IS NULL
           OR v.VoucherNo LIKE N'%' + @Search + N'%' OR v.Reference LIKE N'%' + @Search + N'%' OR v.Narration LIKE N'%' + @Search + N'%'
           OR (@amount IS NOT NULL AND v.Amount = @amount)
           OR EXISTS (SELECT 1 FROM fin.VoucherLedgerEntry e JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
                      WHERE e.VoucherId = v.VoucherId
                        AND (l.Name LIKE N'%' + @Search + N'%' OR e.LineNarration LIKE N'%' + @Search + N'%' OR e.InstrumentNo LIKE N'%' + @Search + N'%')));

    SELECT COUNT(*) AS RowsFound,
           SUM(CASE WHEN Status = 1 THEN 1 ELSE 0 END) AS Vouchers,
           SUM(CASE WHEN Status = 3 THEN 1 ELSE 0 END) AS Cancelled,
           CAST(ISNULL(SUM(CASE WHEN Status = 1 THEN Amount ELSE 0 END), 0) AS DECIMAL(18,2)) AS Amount,
           (SELECT loc.LocationName FROM dbo.Locations loc WHERE loc.LocationId = @LocationId AND loc.CompanyId = @CompanyId) AS LocationName
    FROM #v;

    CREATE TABLE #page (RowNo INT PRIMARY KEY, VoucherId INT);
    INSERT INTO #page (RowNo, VoucherId)
    SELECT o.RowNo, o.VoucherId
    FROM (SELECT ROW_NUMBER() OVER (ORDER BY t.Name, ser.Name, x.SeriesId, x.SeqNo, x.VoucherId) AS RowNo, x.VoucherId
          FROM #v x JOIN fin.VoucherSeries ser ON ser.SeriesId = x.SeriesId JOIN fin.VoucherType t ON t.VoucherTypeId = ser.VoucherTypeId
          ) o
    WHERE o.RowNo > @Skip AND o.RowNo <= @Skip + @Take;

    SELECT pg.RowNo, v.VoucherId, v.VoucherTypeId, t.Name AS VoucherTypeName, v.SeriesId, ser.Name AS SeriesName, v.VoucherNo, v.VoucherDate,
           v.Reference, v.Narration, v.Amount, v.Status, v.CancelReason,
           COALESCE(mu.FullName, cr.FullName) AS EnteredBy, ISNULL(v.ModifiedAt, v.CreatedAt) AS EnteredAt,
           x.PrevNo, x.PrevDate
    FROM #page pg
    JOIN #v x ON x.VoucherId = pg.VoucherId
    JOIN fin.Voucher v ON v.VoucherId = pg.VoucherId
    JOIN fin.VoucherType t ON t.VoucherTypeId = v.VoucherTypeId
    JOIN fin.VoucherSeries ser ON ser.SeriesId = v.SeriesId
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

    /* for the filters: the series of these types and the people who entered vouchers in the period */
    SELECT ser.SeriesId, ser.Name, ser.VoucherTypeId, t.Name AS VoucherTypeName
    FROM fin.VoucherSeries ser
    JOIN fin.VoucherType t ON t.VoucherTypeId = ser.VoucherTypeId
    WHERE ser.CompanyId = @CompanyId
      AND (@Types IS NULL OR ser.VoucherTypeId IN (SELECT TRY_CAST(s.value AS SMALLINT) FROM STRING_SPLIT(@Types, N',') s))
      AND EXISTS (SELECT 1 FROM #s x WHERE x.SeriesId = ser.SeriesId AND x.LocationId = @LocationId)
    ORDER BY t.Name, ser.Name;

    SELECT DISTINCT u.UserId, u.FullName
    FROM fin.Voucher v
    JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherDate BETWEEN @From AND @To
    ORDER BY u.FullName;
END
GO

SET NOEXEC OFF;
GO
