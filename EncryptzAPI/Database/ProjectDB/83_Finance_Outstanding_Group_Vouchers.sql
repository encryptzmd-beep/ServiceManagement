/* =============================================================================
   ProjectDB (company database) · 83 · Finance: Outstanding and Group Vouchers (page 20)
   -----------------------------------------------------------------------------
     No new table, column or index. Read only.
     fin.sp_Report_Outstanding    every party ledger of one branch (groups of kind Party, or one group and its
                                  sub-groups) with its balance as on a date, its open references as on that date
                                  (opening bills, New refs and Advances of saved vouchers, less what saved vouchers
                                  dated on or before it settled) and, for a party that is not bill-wise, its entries
                                  (the API ages its balance by the entries it is made of, oldest paid first).
     fin.sp_Report_GroupVouchers  every entry of the ledgers of a group and its sub-groups in a period, with the
                                  group's opening and the ledger on the other side, for the running balance.
     Indexes used: IX_fin_Posting_Ledger, IX_fin_BillAllocation_* of script 74, IX_fin_VoucherLedgerEntry_Voucher.

   Runs AFTER 82. Run in EACH company database (select it in SSMS first; no USE on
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
ELSE IF OBJECT_ID('fin.sp_Voucher_Register', 'P') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 82 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   Outstanding as on @AsOn
     @GroupId  one group and its sub-groups; NULL = every group of kind Party (Sundry Debtors, Sundry Creditors …)
   Result sets: 1 head (branch name, books start); 2 the parties (Balance: Dr +, Cr −) that have a balance or an
   open reference; 3 their open references (Pending > 0) with the vouchers that settled part of them;
   4 the entries of the parties that are not bill-wise (the opening as one entry on the books start).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Report_Outstanding
    @CompanyId  INT,
    @LocationId INT,
    @AsOn       DATE,
    @GroupId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @booksStart DATE = (SELECT TOP (1) StartDate FROM fin.FinancialYear
                                WHERE CompanyId = @CompanyId ORDER BY IsBooksStartYear DESC, StartDate);
    IF @booksStart IS NULL SET @booksStart = DATEFROMPARTS(YEAR(@AsOn) - CASE WHEN MONTH(@AsOn) < 4 THEN 1 ELSE 0 END, 4, 1);

    SELECT (SELECT loc.LocationName FROM dbo.Locations loc WHERE loc.LocationId = @LocationId AND loc.CompanyId = @CompanyId) AS LocationName,
           @booksStart AS BooksStart, @AsOn AS AsOn;

    /* the groups: one and its sub-groups, or every group of kind Party */
    CREATE TABLE #g (GroupId INT PRIMARY KEY);
    IF @GroupId IS NULL
        INSERT INTO #g (GroupId) SELECT g.GroupId FROM fin.AccountGroup g WHERE g.CompanyId = @CompanyId AND g.LedgerKind = 1;
    ELSE
        WITH t AS (
            SELECT g.GroupId FROM fin.AccountGroup g WHERE g.CompanyId = @CompanyId AND g.GroupId = @GroupId
            UNION ALL
            SELECT c.GroupId FROM fin.AccountGroup c JOIN t ON c.ParentGroupId = t.GroupId WHERE c.CompanyId = @CompanyId
        )
        INSERT INTO #g (GroupId) SELECT DISTINCT GroupId FROM t;

    CREATE TABLE #p (LedgerId INT PRIMARY KEY, IsBillWise BIT, Balance DECIMAL(18,2));
    INSERT INTO #p (LedgerId, IsBillWise, Balance)
    SELECT l.LedgerId, l.IsBillWise,
           ISNULL((SELECT CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END FROM fin.LedgerOpening o
                   WHERE o.LedgerId = l.LedgerId AND o.LocationId = @LocationId AND o.CompanyId = @CompanyId), 0)
         + ISNULL((SELECT SUM(p.Debit - p.Credit) FROM fin.Posting p
                   WHERE p.CompanyId = @CompanyId AND p.LedgerId = l.LedgerId AND p.LocationId = @LocationId AND p.PostDate <= @AsOn), 0)
    FROM fin.Ledger l
    JOIN #g ON #g.GroupId = l.GroupId
    WHERE l.CompanyId = @CompanyId;

    /* open references as on @AsOn */
    CREATE TABLE #r (LedgerId INT, Source CHAR(1), RefKind TINYINT, RefNo NVARCHAR(40), RefDate DATE, DueDate DATE, DrCr CHAR(1),
                     VoucherId INT, VoucherTypeId SMALLINT, VoucherNo NVARCHAR(40), Original DECIMAL(18,2), Settled DECIMAL(18,2), SettledBy NVARCHAR(400));
    INSERT INTO #r
    SELECT b.LedgerId, 'O', CASE b.RefType WHEN 2 THEN 3 ELSE 1 END, b.BillNo, b.BillDate, b.DueDate, b.DrCr, NULL, NULL, NULL, b.Amount,
           ISNULL((SELECT SUM(a.Amount) FROM fin.BillAllocation a JOIN fin.Voucher v ON v.VoucherId = a.VoucherId
                   WHERE a.OpeningBillId = b.OpeningBillId AND v.Status <> 3 AND v.VoucherDate <= @AsOn), 0),
           (SELECT STRING_AGG(s.VoucherNo, N', ') WITHIN GROUP (ORDER BY s.VoucherDate, s.VoucherNo)
            FROM (SELECT DISTINCT v.VoucherNo, v.VoucherDate FROM fin.BillAllocation a JOIN fin.Voucher v ON v.VoucherId = a.VoucherId
                  WHERE a.OpeningBillId = b.OpeningBillId AND v.Status <> 3 AND v.VoucherDate <= @AsOn) s)
    FROM fin.OpeningBill b
    JOIN #p ON #p.LedgerId = b.LedgerId
    WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId
    UNION ALL
    SELECT r.LedgerId, 'V', r.AllocType, r.RefNo, r.RefDate, r.DueDate, r.DrCr, v.VoucherId, v.VoucherTypeId, v.VoucherNo, r.Amount,
           ISNULL((SELECT SUM(a.Amount) FROM fin.BillAllocation a JOIN fin.Voucher av ON av.VoucherId = a.VoucherId
                   WHERE a.AgainstAllocationId = r.AllocationId AND av.Status <> 3 AND av.VoucherDate <= @AsOn), 0),
           (SELECT STRING_AGG(s.VoucherNo, N', ') WITHIN GROUP (ORDER BY s.VoucherDate, s.VoucherNo)
            FROM (SELECT DISTINCT av.VoucherNo, av.VoucherDate FROM fin.BillAllocation a JOIN fin.Voucher av ON av.VoucherId = a.VoucherId
                  WHERE a.AgainstAllocationId = r.AllocationId AND av.Status <> 3 AND av.VoucherDate <= @AsOn) s)
    FROM fin.BillAllocation r
    JOIN #p ON #p.LedgerId = r.LedgerId
    JOIN fin.Voucher v ON v.VoucherId = r.VoucherId
    WHERE r.CompanyId = @CompanyId AND r.LocationId = @LocationId AND r.AllocType IN (2, 3) AND v.Status <> 3 AND v.VoucherDate <= @AsOn;

    SELECT l.LedgerId, l.Name, g.Name AS GroupName, l.IsBillWise, l.CreditDays, l.Mobile, p.Balance
    FROM #p p
    JOIN fin.Ledger l ON l.LedgerId = p.LedgerId
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE p.Balance <> 0 OR EXISTS (SELECT 1 FROM #r r WHERE r.LedgerId = p.LedgerId AND r.Original > r.Settled)
    ORDER BY l.Name;

    SELECT r.LedgerId, r.Source, r.RefKind, r.RefNo, r.RefDate, r.DueDate, r.DrCr, r.VoucherId, r.VoucherTypeId, r.VoucherNo,
           r.Original, r.Settled, r.Original - r.Settled AS Pending, r.SettledBy
    FROM #r r
    WHERE r.Original > r.Settled
    ORDER BY r.LedgerId, ISNULL(r.DueDate, r.RefDate), r.RefDate, r.RefNo;

    /* the entries of the parties that are not bill-wise (with a balance), for ageing by entry */
    SELECT x.LedgerId, x.PostDate, x.Debit, x.Credit, x.VoucherId, v.VoucherNo
    FROM (
        SELECT o.LedgerId, @booksStart AS PostDate, CASE o.DrCr WHEN 'D' THEN o.Amount ELSE 0 END AS Debit, CASE o.DrCr WHEN 'C' THEN o.Amount ELSE 0 END AS Credit,
               CAST(NULL AS INT) AS VoucherId
        FROM fin.LedgerOpening o JOIN #p ON #p.LedgerId = o.LedgerId AND #p.IsBillWise = 0 AND #p.Balance <> 0
        WHERE o.CompanyId = @CompanyId AND o.LocationId = @LocationId AND o.Amount <> 0
        UNION ALL
        SELECT p.LedgerId, p.PostDate, p.Debit, p.Credit, p.VoucherId
        FROM fin.Posting p JOIN #p ON #p.LedgerId = p.LedgerId AND #p.IsBillWise = 0 AND #p.Balance <> 0
        WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND p.PostDate <= @AsOn
    ) x
    LEFT JOIN fin.Voucher v ON v.VoucherId = x.VoucherId
    ORDER BY x.LedgerId, x.PostDate, x.VoucherId;
END
GO

/* -----------------------------------------------------------------------------
   Group Vouchers: the entries of the ledgers of @GroupId and its sub-groups from @From to @To
   Result sets: 1 head (group, branch, opening of the group on @From: Dr +, Cr −, entries found, their debit and credit);
   2 the page of entries (date, voucher, ledger, the first ledger on the other side, debit, credit, the balance after it).
   Income and expense ledgers start each financial year at nil, as in the Trial Balance.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Report_GroupVouchers
    @CompanyId  INT,
    @LocationId INT,
    @GroupId    INT,
    @From       DATE,
    @To         DATE,
    @Skip       INT = 0,
    @Take       INT = 500
AS
BEGIN
    SET NOCOUNT ON;
    IF @Take IS NULL OR @Take < 1 OR @Take > 1000 SET @Take = 500;
    IF @Skip IS NULL OR @Skip < 0 SET @Skip = 0;
    DECLARE @booksStart DATE = (SELECT TOP (1) StartDate FROM fin.FinancialYear
                                WHERE CompanyId = @CompanyId ORDER BY IsBooksStartYear DESC, StartDate);
    IF @booksStart IS NULL SET @booksStart = DATEFROMPARTS(YEAR(@From) - CASE WHEN MONTH(@From) < 4 THEN 1 ELSE 0 END, 4, 1);
    IF @From < @booksStart SET @From = @booksStart;
    DECLARE @fyStart DATE = DATEFROMPARTS(YEAR(@From), MONTH(@booksStart), 1);
    IF @fyStart > @From SET @fyStart = DATEADD(YEAR, -1, @fyStart);

    WITH t AS (
        SELECT g.GroupId FROM fin.AccountGroup g WHERE g.CompanyId = @CompanyId AND g.GroupId = @GroupId
        UNION ALL
        SELECT c.GroupId FROM fin.AccountGroup c JOIN t ON c.ParentGroupId = t.GroupId WHERE c.CompanyId = @CompanyId
    )
    SELECT l.LedgerId, ag.Nature INTO #l
    FROM fin.Ledger l JOIN fin.AccountGroup ag ON ag.GroupId = l.GroupId
    WHERE l.CompanyId = @CompanyId AND l.GroupId IN (SELECT GroupId FROM t);

    DECLARE @opening DECIMAL(18,2) =
        ISNULL((SELECT SUM(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END) FROM fin.LedgerOpening o JOIN #l ON #l.LedgerId = o.LedgerId
                WHERE o.CompanyId = @CompanyId AND o.LocationId = @LocationId AND NOT (#l.Nature IN (3, 4) AND @fyStart > @booksStart)), 0)
      + ISNULL((SELECT SUM(p.Debit - p.Credit) FROM fin.Posting p JOIN #l ON #l.LedgerId = p.LedgerId
                WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND p.PostDate < @From
                  AND p.PostDate >= CASE WHEN #l.Nature IN (3, 4) THEN @fyStart ELSE @booksStart END), 0);

    SELECT ROW_NUMBER() OVER (ORDER BY p.PostDate, v.VoucherTypeId, v.SeqNo, p.VoucherId, p.LedgerId) AS RowNo,
           p.PostDate, p.VoucherId, p.LedgerId, p.Debit, p.Credit,
           SUM(p.Debit - p.Credit) OVER (ORDER BY p.PostDate, v.VoucherTypeId, v.SeqNo, p.VoucherId, p.LedgerId ROWS UNBOUNDED PRECEDING) AS Moved
    INTO #e
    FROM fin.Posting p
    JOIN #l ON #l.LedgerId = p.LedgerId
    JOIN fin.Voucher v ON v.VoucherId = p.VoucherId
    WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND p.PostDate BETWEEN @From AND @To;

    SELECT (SELECT Name FROM fin.AccountGroup WHERE GroupId = @GroupId AND CompanyId = @CompanyId) AS GroupName,
           (SELECT loc.LocationName FROM dbo.Locations loc WHERE loc.LocationId = @LocationId AND loc.CompanyId = @CompanyId) AS LocationName,
           @From AS FromDate, @To AS ToDate, @opening AS Opening,
           (SELECT COUNT(*) FROM #e) AS RowsFound,
           ISNULL((SELECT SUM(Debit) FROM #e), 0) AS Debit, ISNULL((SELECT SUM(Credit) FROM #e), 0) AS Credit;

    SELECT e.RowNo, e.PostDate, e.VoucherId, v.VoucherTypeId, t.Name AS VoucherTypeName, v.VoucherNo, e.LedgerId, l.Name AS LedgerName,
           o.LedgerName AS Against, e.Debit, e.Credit, @opening + e.Moved AS Balance, v.Narration
    FROM #e e
    JOIN fin.Voucher v ON v.VoucherId = e.VoucherId
    JOIN fin.VoucherType t ON t.VoucherTypeId = v.VoucherTypeId
    JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
    OUTER APPLY (SELECT TOP (1) ol.Name AS LedgerName FROM fin.VoucherLedgerEntry x JOIN fin.Ledger ol ON ol.LedgerId = x.LedgerId
                 WHERE x.VoucherId = e.VoucherId AND x.LedgerId <> e.LedgerId AND x.DrCr = CASE WHEN e.Debit > 0 THEN 'C' ELSE 'D' END
                 ORDER BY x.LineNum) o
    WHERE e.RowNo > @Skip AND e.RowNo <= @Skip + @Take
    ORDER BY e.RowNo;
END
GO

SET NOEXEC OFF;
GO
