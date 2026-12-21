/* =============================================================================
   ProjectDB (company database) · 81 · Finance: Balance Sheet (page 18)
   -----------------------------------------------------------------------------
     No new table, column or index. Read only.
     fin.sp_Report_BalanceSheet  the asset and liability groups and ledgers of one branch with their balance on
                                 the first day of the period, debit and credit of the period (closing = the
                                 balance as at the last day), and the profit of the days before the period.
                                 The API adds the Nett Profit of the period (fin.sp_Report_ProfitLoss) and
                                 builds the two sides.
     Whole months come from fin.LedgerMonthBalance, the days of a part month from fin.Posting
     (IX_fin_Posting_LedgerDate), as in the Trial Balance.

   Runs AFTER 80. Run in EACH company database (select it in SSMS first; no USE on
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
ELSE IF OBJECT_ID('fin.sp_Report_ProfitLoss', 'P') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 80 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   The Balance Sheet
     @From is moved to the books start when it is earlier.
   Result sets: 1 head (books start, From, To, branch name);
   2 the groups: asset and liability (nature 1, 2) with SystemNo and LedgerKind;
   3 the ledgers of those groups with something to show: Opening (Dr +, Cr -) on @From, Debit and Credit of the
     period, BooksOpening, PlLedger (1 = the Profit & Loss A/c ledger, SystemKey PROFIT_LOSS);
   4 one row: PriorProfit (the nett profit from the books start to the day before @From: income and expense
     with their openings, and the change of the Stock-in-Hand ledgers in those days; 0 when @From is the books
     start) and OpeningDifference (Σ Dr − Σ Cr of every opening entered for the branch).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Report_BalanceSheet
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

    SELECT g.GroupId, g.ParentGroupId, g.Name, g.Nature, g.SortOrder, g.SystemNo, g.LedgerKind
    FROM fin.AccountGroup g
    WHERE g.CompanyId = @CompanyId AND g.Nature IN (1, 2)
    ORDER BY g.SortOrder, g.GroupId;

    /* every ledger of the tenant: the balance sheet ones are listed, the others give the profit before @From */
    CREATE TABLE #l (LedgerId INT PRIMARY KEY, Nature TINYINT, Stock BIT, BooksOpening DECIMAL(18,2));
    INSERT INTO #l (LedgerId, Nature, Stock, BooksOpening)
    SELECT l.LedgerId, g.Nature, CASE WHEN g.LedgerKind = 7 THEN 1 ELSE 0 END,
           ISNULL((SELECT CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END FROM fin.LedgerOpening o
                   WHERE o.LedgerId = l.LedgerId AND o.LocationId = @LocationId AND o.CompanyId = @CompanyId), 0)
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId AND g.CompanyId = @CompanyId
    WHERE l.CompanyId = @CompanyId;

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
        WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId
        UNION ALL
        SELECT p.LedgerId, c.K, p.Debit, p.Credit
        FROM #cut c
        JOIN fin.Posting p ON p.PostDate >= c.MonthStart AND p.PostDate < c.D
        WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId
    ) x
    GROUP BY x.LedgerId, x.K;

    DECLARE @pl INT = (SELECT LedgerId FROM fin.Ledger WHERE CompanyId = @CompanyId AND SystemKey = 'PROFIT_LOSS');

    SELECT l.LedgerId, l.Name, l.GroupId, l.IsActive,
           CAST(x.BooksOpening + ISNULL(s1.Debit - s1.Credit, 0) AS DECIMAL(18,2)) AS Opening,
           CAST(ISNULL(s2.Debit, 0) - ISNULL(s1.Debit, 0) AS DECIMAL(18,2)) AS Debit,
           CAST(ISNULL(s2.Credit, 0) - ISNULL(s1.Credit, 0) AS DECIMAL(18,2)) AS Credit,
           x.BooksOpening,
           CAST(CASE WHEN l.LedgerId = @pl THEN 1 ELSE 0 END AS BIT) AS PlLedger
    INTO #out
    FROM #l x
    JOIN fin.Ledger l ON l.LedgerId = x.LedgerId
    LEFT JOIN #sum s1 ON s1.LedgerId = x.LedgerId AND s1.K = 1
    LEFT JOIN #sum s2 ON s2.LedgerId = x.LedgerId AND s2.K = 2
    WHERE x.Nature IN (1, 2);

    SELECT LedgerId, Name, GroupId, IsActive, Opening, Debit, Credit, BooksOpening, PlLedger
    FROM #out
    WHERE Opening <> 0 OR Debit <> 0 OR Credit <> 0
    ORDER BY Name;

    /* the profit before @From: −(income and expense with their openings) + the change of the stock ledgers;
       on the books start the openings of income and expense belong to the period (as in the Profit & Loss) */
    DECLARE @first BIT = CASE WHEN @From = @booksStart THEN 1 ELSE 0 END;
    SELECT CAST(CASE WHEN @first = 1 THEN 0 ELSE
                ISNULL((SELECT SUM(CASE WHEN x.Nature IN (3, 4) THEN -(x.BooksOpening + ISNULL(s1.Debit - s1.Credit, 0))
                                        WHEN x.Stock = 1       THEN ISNULL(s1.Debit - s1.Credit, 0)
                                        ELSE 0 END)
                        FROM #l x LEFT JOIN #sum s1 ON s1.LedgerId = x.LedgerId AND s1.K = 1), 0) END AS DECIMAL(18,2)) AS PriorProfit,
           CAST(ISNULL((SELECT SUM(BooksOpening) FROM #l), 0) AS DECIMAL(18,2)) AS OpeningDifference;
END
GO

SET NOEXEC OFF;
GO
