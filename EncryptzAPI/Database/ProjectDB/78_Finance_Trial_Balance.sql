/* =============================================================================
   ProjectDB (company database) · 78 · Finance: Trial Balance (page 15)
   -----------------------------------------------------------------------------
     No new table, column or index. Read only.
     fin.sp_Report_TrialBalance   every ledger of one branch with its opening on @From, its debit and credit
                                  of the period and (in the API) its closing on @To; the groups to build the tree.
                                  Whole months come from fin.LedgerMonthBalance, the days of a part month from
                                  fin.Posting (IX_fin_Posting_LedgerDate), so a year reads twelve rows a ledger.
     Income and expense ledgers start every financial year at zero: what they had before the year of @From
     (from a later year than the books start) is added to the opening of Profit & Loss A/c (SystemKey PROFIT_LOSS),
     as Tally does.

   Runs AFTER 77. Run in EACH company database (select it in SSMS first; no USE on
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
ELSE IF OBJECT_ID('fin.sp_Report_Daybook', 'P') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 77 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   The Trial Balance
     @From is moved to the books start when it is earlier.
     @ShowZero  1 = every ledger, also those with no opening and no entry
   Result sets: 1 head (books start, FY start of @From, From, To, branch name);
   2 the groups (all, in their order); 3 the ledgers: Opening (Dr +, Cr -), Debit and Credit of the period,
   BooksOpening (the opening entered, Dr +, Cr -; their sum is the difference in opening balances).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Report_TrialBalance
    @CompanyId  INT,
    @LocationId INT,
    @From       DATE,
    @To         DATE,
    @ShowZero   BIT = 0
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @booksStart DATE = (SELECT TOP (1) StartDate FROM fin.FinancialYear
                                WHERE CompanyId = @CompanyId ORDER BY IsBooksStartYear DESC, StartDate);
    IF @booksStart IS NULL SET @booksStart = DATEFROMPARTS(YEAR(@From) - CASE WHEN MONTH(@From) < 4 THEN 1 ELSE 0 END, 4, 1);
    IF @From < @booksStart SET @From = @booksStart;

    /* the financial year of @From: same month and day as the books start */
    DECLARE @fyStart DATE = DATEFROMPARTS(YEAR(@From), MONTH(@booksStart), 1);
    IF @fyStart > @From SET @fyStart = DATEADD(YEAR, -1, @fyStart);

    SELECT @booksStart AS BooksStart, @fyStart AS FyStart, @From AS FromDate, @To AS ToDate,
           (SELECT loc.LocationName FROM dbo.Locations loc WHERE loc.LocationId = @LocationId AND loc.CompanyId = @CompanyId) AS LocationName;

    SELECT g.GroupId, g.ParentGroupId, g.Name, g.Nature, g.SortOrder
    FROM fin.AccountGroup g
    WHERE g.CompanyId = @CompanyId
    ORDER BY g.SortOrder, g.GroupId;

    /* debit and credit of each ledger before three dates: 1 the FY start, 2 @From, 3 the day after @To */
    DECLARE @end DATE = DATEADD(DAY, 1, @To);
    CREATE TABLE #cut (K TINYINT PRIMARY KEY, D DATE, Ym INT, MonthStart DATE);
    INSERT INTO #cut (K, D) VALUES (1, @fyStart), (2, @From), (3, @end);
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

    CREATE TABLE #l (LedgerId INT PRIMARY KEY, Nature TINYINT, BooksOpening DECIMAL(18,2), CumFy DECIMAL(18,2), CumFrom DECIMAL(18,2),
                     Debit DECIMAL(18,2), Credit DECIMAL(18,2), Carried DECIMAL(18,2), Opening DECIMAL(18,2));
    INSERT INTO #l (LedgerId, Nature, BooksOpening, CumFy, CumFrom, Debit, Credit)
    SELECT l.LedgerId, g.Nature,
           ISNULL((SELECT CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END FROM fin.LedgerOpening o
                   WHERE o.LedgerId = l.LedgerId AND o.LocationId = @LocationId AND o.CompanyId = @CompanyId), 0),
           ISNULL(s1.Debit - s1.Credit, 0), ISNULL(s2.Debit - s2.Credit, 0),
           ISNULL(s3.Debit, 0) - ISNULL(s2.Debit, 0), ISNULL(s3.Credit, 0) - ISNULL(s2.Credit, 0)
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    LEFT JOIN #sum s1 ON s1.LedgerId = l.LedgerId AND s1.K = 1
    LEFT JOIN #sum s2 ON s2.LedgerId = l.LedgerId AND s2.K = 2
    LEFT JOIN #sum s3 ON s3.LedgerId = l.LedgerId AND s3.K = 3
    WHERE l.CompanyId = @CompanyId;

    /* income and expense: what is before the year of @From goes to Profit & Loss A/c */
    UPDATE #l SET Carried = CASE WHEN Nature IN (3, 4) AND @fyStart > @booksStart THEN BooksOpening + CumFy ELSE 0 END;
    UPDATE #l SET Opening = BooksOpening + CumFrom - Carried;

    DECLARE @pl INT = (SELECT LedgerId FROM fin.Ledger WHERE CompanyId = @CompanyId AND SystemKey = 'PROFIT_LOSS');
    IF @pl IS NOT NULL
        UPDATE #l SET Opening = Opening + (SELECT SUM(Carried) FROM #l) WHERE LedgerId = @pl;

    SELECT l.LedgerId, l.Name, l.GroupId, l.IsActive, x.Opening, x.Debit, x.Credit, x.BooksOpening
    FROM #l x
    JOIN fin.Ledger l ON l.LedgerId = x.LedgerId
    WHERE @ShowZero = 1 OR x.Opening <> 0 OR x.Debit <> 0 OR x.Credit <> 0 OR x.BooksOpening <> 0
    ORDER BY l.Name;
END
GO

SET NOEXEC OFF;
GO
