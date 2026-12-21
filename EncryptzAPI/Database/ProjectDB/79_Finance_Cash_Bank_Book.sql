/* =============================================================================
   ProjectDB (company database) · 79 · Finance: Cash book / Bank book (page 16)
   -----------------------------------------------------------------------------
     No new table, column or index. Read only.
     fin.sp_Report_CashBank   every cash and bank ledger of one branch (groups of kind 2 Bank and 3 Cash:
                              Bank Accounts, Bank OD A/c, Cash-in-Hand and their sub-groups) with its opening
                              on @From and its debit and credit of the period; for a cash ledger the lowest
                              day-end balance in the period when it went below zero.
                              With @LedgerId: that ledger's opening and its debit and credit month by month.
     Whole months come from fin.LedgerMonthBalance, the days of a part month from fin.Posting
     (IX_fin_Posting_LedgerDate), as in the Ledger report and the Trial Balance.

   Runs AFTER 78. Run in EACH company database (select it in SSMS first; no USE on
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
ELSE IF OBJECT_ID('fin.sp_Report_TrialBalance', 'P') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 78 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   The Cash book / Bank book
     @From is moved to the books start when it is earlier.
     @LedgerId  NULL = the list; a cash / bank ledger = its month summary (nothing when it is not one)
     @ShowZero  1 = also ledgers with no opening and no entry (the list)
   Result sets: 1 head (books start, From, To, branch name); 2 the cash / bank groups;
   3 the ledgers: Opening (Dr +, Cr -), Debit and Credit of the period, Kind (2 bank, 3 cash),
     LowBalance and LowDate (a cash ledger whose day-end balance went below zero: the lowest balance
     and the first day it was below zero; else NULL);
   4 with @LedgerId only: Ym (yyyymm), Debit, Credit of each month of the period that has entries.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Report_CashBank
    @CompanyId  INT,
    @LocationId INT,
    @From       DATE,
    @To         DATE,
    @LedgerId   INT = NULL,
    @ShowZero   BIT = 0
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @booksStart DATE = (SELECT TOP (1) StartDate FROM fin.FinancialYear
                                WHERE CompanyId = @CompanyId ORDER BY IsBooksStartYear DESC, StartDate);
    IF @booksStart IS NULL SET @booksStart = DATEFROMPARTS(YEAR(@From) - CASE WHEN MONTH(@From) < 4 THEN 1 ELSE 0 END, 4, 1);
    IF @From < @booksStart SET @From = @booksStart;

    SELECT @booksStart AS BooksStart, @From AS FromDate, @To AS ToDate,
           (SELECT loc.LocationName FROM dbo.Locations loc WHERE loc.LocationId = @LocationId AND loc.CompanyId = @CompanyId) AS LocationName;

    SELECT g.GroupId, g.ParentGroupId, g.Name, g.Nature, g.SortOrder, g.LedgerKind
    FROM fin.AccountGroup g
    WHERE g.CompanyId = @CompanyId AND g.LedgerKind IN (2, 3)
    ORDER BY g.SortOrder, g.GroupId;

    /* the cash and bank ledgers asked for */
    CREATE TABLE #l (LedgerId INT PRIMARY KEY, Kind TINYINT, BooksOpening DECIMAL(18,2), Opening DECIMAL(18,2),
                     Debit DECIMAL(18,2), Credit DECIMAL(18,2), LowBalance DECIMAL(18,2), LowDate DATE);
    INSERT INTO #l (LedgerId, Kind, BooksOpening)
    SELECT l.LedgerId, g.LedgerKind,
           ISNULL((SELECT CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END FROM fin.LedgerOpening o
                   WHERE o.LedgerId = l.LedgerId AND o.LocationId = @LocationId AND o.CompanyId = @CompanyId), 0)
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId AND g.CompanyId = @CompanyId
    WHERE l.CompanyId = @CompanyId AND g.LedgerKind IN (2, 3)
      AND (@LedgerId IS NULL OR l.LedgerId = @LedgerId);

    /* whole months inside the period: [@fFull, @tFull]; the other days come from the postings */
    DECLARE @fromYm INT = YEAR(@From) * 100 + MONTH(@From);
    DECLARE @fromMonth DATE = DATEFROMPARTS(YEAR(@From), MONTH(@From), 1);
    DECLARE @fFull DATE = CASE WHEN DAY(@From) = 1 THEN @From ELSE DATEADD(MONTH, 1, @fromMonth) END;
    DECLARE @tFull DATE = CASE WHEN @To = EOMONTH(@To) THEN @To ELSE DATEADD(DAY, -1, DATEFROMPARTS(YEAR(@To), MONTH(@To), 1)) END;
    DECLARE @fFullYm INT = YEAR(@fFull) * 100 + MONTH(@fFull);
    DECLARE @tFullYm INT = YEAR(@tFull) * 100 + MONTH(@tFull);

    /* the opening: entered opening + whole months before @From + the days of @From's month before it */
    UPDATE x SET Opening = x.BooksOpening
                         + ISNULL((SELECT SUM(b.Debit - b.Credit) FROM fin.LedgerMonthBalance b
                                   WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.LedgerId = x.LedgerId AND b.Ym < @fromYm), 0)
                         + ISNULL((SELECT SUM(p.Debit - p.Credit) FROM fin.Posting p
                                   WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND p.LedgerId = x.LedgerId
                                     AND p.PostDate >= @fromMonth AND p.PostDate < @From), 0)
    FROM #l x;

    /* the period by month: whole months from the month totals, part months from the postings */
    CREATE TABLE #m (LedgerId INT, Ym INT, Debit DECIMAL(18,2), Credit DECIMAL(18,2), PRIMARY KEY (LedgerId, Ym));
    INSERT INTO #m (LedgerId, Ym, Debit, Credit)
    SELECT y.LedgerId, y.Ym, SUM(y.Debit), SUM(y.Credit)
    FROM (
        SELECT b.LedgerId, b.Ym, b.Debit, b.Credit
        FROM fin.LedgerMonthBalance b
        JOIN #l x ON x.LedgerId = b.LedgerId
        WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId
          AND @fFull <= @tFull AND b.Ym BETWEEN @fFullYm AND @tFullYm
        UNION ALL
        SELECT p.LedgerId, YEAR(p.PostDate) * 100 + MONTH(p.PostDate), p.Debit, p.Credit
        FROM fin.Posting p
        JOIN #l x ON x.LedgerId = p.LedgerId
        WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId
          AND p.PostDate BETWEEN @From AND @To
          AND NOT (@fFull <= @tFull AND p.PostDate BETWEEN @fFull AND @tFull)
    ) y
    GROUP BY y.LedgerId, y.Ym;

    UPDATE x SET Debit = ISNULL((SELECT SUM(m.Debit) FROM #m m WHERE m.LedgerId = x.LedgerId), 0),
                 Credit = ISNULL((SELECT SUM(m.Credit) FROM #m m WHERE m.LedgerId = x.LedgerId), 0)
    FROM #l x;

    /* cash below zero: the day-end balances of each cash ledger in the period */
    ;WITH d AS (
        SELECT p.LedgerId, p.PostDate, SUM(p.Debit - p.Credit) AS Net
        FROM fin.Posting p
        JOIN #l x ON x.LedgerId = p.LedgerId AND x.Kind = 3
        WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND p.PostDate BETWEEN @From AND @To
        GROUP BY p.LedgerId, p.PostDate
    ), r AS (
        SELECT d.LedgerId, d.PostDate,
               x.Opening + SUM(d.Net) OVER (PARTITION BY d.LedgerId ORDER BY d.PostDate ROWS UNBOUNDED PRECEDING) AS Bal
        FROM d JOIN #l x ON x.LedgerId = d.LedgerId
    ), n AS (
        SELECT LedgerId, MIN(Bal) AS LowBalance, MIN(PostDate) AS LowDate FROM r WHERE Bal < 0 GROUP BY LedgerId
    )
    UPDATE x SET LowBalance = n.LowBalance, LowDate = n.LowDate
    FROM #l x JOIN n ON n.LedgerId = x.LedgerId;
    /* an opening already below zero counts from @From */
    UPDATE #l SET LowBalance = CASE WHEN LowBalance IS NULL OR Opening < LowBalance THEN Opening ELSE LowBalance END, LowDate = @From
    WHERE Kind = 3 AND Opening < 0;

    SELECT l.LedgerId, l.Name, l.GroupId, l.IsActive, x.Kind, x.Opening, x.Debit, x.Credit, x.BooksOpening, x.LowBalance, x.LowDate
    FROM #l x
    JOIN fin.Ledger l ON l.LedgerId = x.LedgerId
    WHERE @LedgerId IS NOT NULL OR @ShowZero = 1 OR x.Opening <> 0 OR x.Debit <> 0 OR x.Credit <> 0
    ORDER BY l.Name;

    IF @LedgerId IS NOT NULL
        SELECT m.Ym, m.Debit, m.Credit FROM #m m ORDER BY m.Ym;
END
GO

SET NOEXEC OFF;
GO
