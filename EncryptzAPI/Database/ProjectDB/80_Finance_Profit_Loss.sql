/* =============================================================================
   ProjectDB (company database) · 80 · Finance: Profit & Loss (page 17)
   -----------------------------------------------------------------------------
     No new table, column or index. Read only.
     fin.sp_Report_ProfitLoss   the income and expense groups and ledgers of one branch with their debit and
                                credit of the period, and the Stock-in-Hand ledgers (group kind 7) with their
                                balance on the first and on the last day (opening and closing stock until
                                inventory is built). The API builds the Trading and Profit & Loss sides.
     Whole months come from fin.LedgerMonthBalance, the days of a part month from fin.Posting
     (IX_fin_Posting_LedgerDate), as in the Trial Balance. The openings entered for income and expense
     ledgers count only when the period starts on the books start.

   Runs AFTER 79. Run in EACH company database (select it in SSMS first; no USE on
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
ELSE IF OBJECT_ID('fin.sp_Report_CashBank', 'P') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 79 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   The Profit & Loss
     @From is moved to the books start when it is earlier.
   Result sets: 1 head (books start, From, To, branch name);
   2 the groups: income and expense (nature 3, 4) and Stock-in-Hand (kind 7), with AffectsGrossProfit;
   3 the ledgers of those groups with something to show: Debit and Credit of the period (income / expense),
     OpenBal and CloseBal (Dr +, Cr -) on the first day and after the last day (stock).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Report_ProfitLoss
    @CompanyId  INT,
    @LocationId INT,
    @From       DATE,
    @To         DATE
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @booksStart DATE = (SELECT TOP (1) StartDate FROM fin.FinancialYear
                                WHERE CompanyId = @CompanyId ORDER BY IsBooksStartYear DESC, StartDate);
    IF @booksStart IS NULL SET @booksStart = DATEFROMPARTS(YEAR(@From) - CASE WHEN MONTH(@From) < 4 THEN 1 ELSE 0 END, 4, 1);
    IF @From < @booksStart SET @From = @booksStart;

    SELECT @booksStart AS BooksStart, @From AS FromDate, @To AS ToDate,
           (SELECT loc.LocationName FROM dbo.Locations loc WHERE loc.LocationId = @LocationId AND loc.CompanyId = @CompanyId) AS LocationName;

    SELECT g.GroupId, g.ParentGroupId, g.Name, g.Nature, g.SortOrder, g.AffectsGrossProfit, g.LedgerKind
    FROM fin.AccountGroup g
    WHERE g.CompanyId = @CompanyId AND (g.Nature IN (3, 4) OR g.LedgerKind = 7)
    ORDER BY g.SortOrder, g.GroupId;

    /* the ledgers: income / expense and stock */
    CREATE TABLE #l (LedgerId INT PRIMARY KEY, Stock BIT, BooksOpening DECIMAL(18,2));
    INSERT INTO #l (LedgerId, Stock, BooksOpening)
    SELECT l.LedgerId, CASE WHEN g.LedgerKind = 7 THEN 1 ELSE 0 END,
           ISNULL((SELECT CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END FROM fin.LedgerOpening o
                   WHERE o.LedgerId = l.LedgerId AND o.LocationId = @LocationId AND o.CompanyId = @CompanyId), 0)
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId AND g.CompanyId = @CompanyId
    WHERE l.CompanyId = @CompanyId AND (g.Nature IN (3, 4) OR g.LedgerKind = 7);

    /* debit and credit of each ledger before two dates: 1 @From, 2 the day after @To */
    DECLARE @end DATE = DATEADD(DAY, 1, @To);
    CREATE TABLE #cut (K TINYINT PRIMARY KEY, D DATE, Ym INT, MonthStart DATE);
    INSERT INTO #cut (K, D) VALUES (1, @From), (2, @end);
    UPDATE #cut SET Ym = YEAR(D) * 100 + MONTH(D), MonthStart = DATEFROMPARTS(YEAR(D), MONTH(D), 1);

    CREATE TABLE #sum (LedgerId INT, K TINYINT, Debit DECIMAL(18,2), Credit DECIMAL(18,2), PRIMARY KEY (LedgerId, K));
    INSERT INTO #sum (LedgerId, K, Debit, Credit)
    SELECT x.LedgerId, x.K, SUM(x.Debit), SUM(x.Credit)
    FROM (
        SELECT b.LedgerId, c.K, b.Debit, b.Credit
        FROM fin.LedgerMonthBalance b
        JOIN #cut c ON b.Ym < c.Ym
        JOIN #l x ON x.LedgerId = b.LedgerId
        WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId
        UNION ALL
        SELECT p.LedgerId, c.K, p.Debit, p.Credit
        FROM #cut c
        JOIN fin.Posting p ON p.PostDate >= c.MonthStart AND p.PostDate < c.D
        JOIN #l x ON x.LedgerId = p.LedgerId
        WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId
    ) x
    GROUP BY x.LedgerId, x.K;

    DECLARE @first BIT = CASE WHEN @From = @booksStart THEN 1 ELSE 0 END;

    SELECT l.LedgerId, l.Name, l.GroupId, l.IsActive, x.Stock,
           /* income / expense: the period, with the opening entered when the period starts on the books start */
           CAST(ISNULL(s2.Debit, 0) - ISNULL(s1.Debit, 0)
                + CASE WHEN x.Stock = 0 AND @first = 1 AND x.BooksOpening > 0 THEN x.BooksOpening ELSE 0 END AS DECIMAL(18,2)) AS Debit,
           CAST(ISNULL(s2.Credit, 0) - ISNULL(s1.Credit, 0)
                + CASE WHEN x.Stock = 0 AND @first = 1 AND x.BooksOpening < 0 THEN -x.BooksOpening ELSE 0 END AS DECIMAL(18,2)) AS Credit,
           CAST(x.BooksOpening + ISNULL(s1.Debit - s1.Credit, 0) AS DECIMAL(18,2)) AS OpenBal,
           CAST(x.BooksOpening + ISNULL(s2.Debit - s2.Credit, 0) AS DECIMAL(18,2)) AS CloseBal
    INTO #out
    FROM #l x
    JOIN fin.Ledger l ON l.LedgerId = x.LedgerId
    LEFT JOIN #sum s1 ON s1.LedgerId = x.LedgerId AND s1.K = 1
    LEFT JOIN #sum s2 ON s2.LedgerId = x.LedgerId AND s2.K = 2;

    SELECT LedgerId, Name, GroupId, IsActive, Stock, Debit, Credit, OpenBal, CloseBal
    FROM #out
    WHERE (Stock = 0 AND (Debit <> 0 OR Credit <> 0)) OR (Stock = 1 AND (OpenBal <> 0 OR CloseBal <> 0))
    ORDER BY Name;
END
GO

SET NOEXEC OFF;
GO
