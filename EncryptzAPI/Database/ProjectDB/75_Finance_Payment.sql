/* =============================================================================
   ProjectDB (company database) · 75 · Finance: Payment (page 12)
   -----------------------------------------------------------------------------
     No new table or column: Payment uses fin.Voucher, fin.VoucherLedgerEntry and fin.BillAllocation.
     fin.fn_VoucherLineLabel  again: on a Payment line 1 is "Paid from", later lines "Line n-1"
     fin.sp_Voucher_Save      again (script 74's): Payment rules (line 1 cash / bank Cr, the others Dr and
                              not cash / bank); DrawnOn only on a Receipt
     A change to these procedures is made here from now on (Cancel, Get, List, OpeningBill_Save stay in 74).

   Runs AFTER 74. Run in EACH company database (select it in SSMS first; no USE on
   purpose). SAFE TO RE-RUN: only redefines procedures. No data is seeded.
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
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 74 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. How a line is named in a message: the first line of a Receipt / Payment is its header
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_VoucherLineLabel (@VoucherTypeId SMALLINT, @LineNum INT)
RETURNS NVARCHAR(20)
AS
BEGIN
    RETURN CASE WHEN @VoucherTypeId = 3 AND @LineNum = 1 THEN N'Received in'
                WHEN @VoucherTypeId = 4 AND @LineNum = 1 THEN N'Paid from'
                WHEN @VoucherTypeId IN (3, 4) THEN N'Line ' + CAST(@LineNum - 1 AS NVARCHAR(10))
                ELSE N'Line ' + CAST(@LineNum AS NVARCHAR(10)) END;
END
GO

/* -----------------------------------------------------------------------------
   2. Save: script 74's, plus
      - Payment (type 4): line 1 is the cash / bank ledger it is paid from (Cr); every other line
        is a debit and is not a cash or bank ledger (that is a Contra)
      - Receipt (type 3), as in 74: line 1 received in (Dr), the others credits
      - DrawnOn only on a Receipt's bank line (a payment's cheque is the tenant's own bank)
      - "allocations" of a bill-wise party line, checked and kept in fin.BillAllocation
      @Lines: JSON [{ "ledgerId", "drCr", "amount", "costCentreId", "finProjectId", "lineNarration",
                      "instrumentType", "instrumentNo", "instrumentDate", "drawnOn",
                      "allocations": [{ "allocType", "refNo", "dueDate", "openingBillId", "againstAllocationId", "amount" }] }]
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Voucher_Save
    @CompanyId     INT,
    @LocationId    INT,
    @VoucherId     INT = 0,
    @Version       BIGINT = NULL,
    @VoucherTypeId SMALLINT,
    @SeriesId      INT,
    @VoucherDate   DATE,
    @PeriodKey     VARCHAR(7),
    @Template      NVARCHAR(40),
    @ManualNo      NVARCHAR(30) = NULL,
    @Reference     NVARCHAR(50) = NULL,
    @Narration     NVARCHAR(500) = NULL,
    @Lines         NVARCHAR(MAX),
    @UserId        INT,
    @Ip            VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @Reference = NULLIF(LTRIM(RTRIM(@Reference)), N'');
    SET @Narration = NULLIF(LTRIM(RTRIM(@Narration)), N'');
    SET @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N'');

    -- the lines and their allocations
    DECLARE @l TABLE (LineNum SMALLINT IDENTITY(1,1), LedgerId INT, DrCr CHAR(1), Amount DECIMAL(18,2), CostCentreId INT NULL,
                      FinProjectId INT NULL, LineNarration NVARCHAR(200) NULL, TrackBy TINYINT NULL, LedgerOk BIT NULL,
                      InstrumentType TINYINT NULL, InstrumentNo NVARCHAR(30) NULL, InstrumentDate DATE NULL, LedgerKind TINYINT NULL, LedgerName NVARCHAR(150) NULL,
                      DrawnOn NVARCHAR(40) NULL, Allocs NVARCHAR(MAX) NULL, IsBillWise BIT NULL, CreditDays SMALLINT NULL);
    DECLARE @a TABLE (Seq INT IDENTITY(1,1), LineNum SMALLINT, LedgerId INT NULL, DrCr CHAR(1) NULL, AllocType TINYINT, RefNo NVARCHAR(40) NULL,
                      DueDate DATE NULL, OpeningBillId INT NULL, AgainstAllocationId INT NULL, Amount DECIMAL(18,2), KeepId INT NULL);
    BEGIN TRY
        INSERT INTO @l (LedgerId, DrCr, Amount, CostCentreId, FinProjectId, LineNarration, InstrumentType, InstrumentNo, InstrumentDate, DrawnOn, Allocs)
        SELECT j.ledgerId, UPPER(j.drCr), j.amount, NULLIF(j.costCentreId, 0), NULLIF(j.finProjectId, 0), NULLIF(LTRIM(RTRIM(j.lineNarration)), N''),
               NULLIF(j.instrumentType, 0), NULLIF(LTRIM(RTRIM(j.instrumentNo)), N''), j.instrumentDate, NULLIF(LTRIM(RTRIM(j.drawnOn)), N''), j.allocations
        FROM OPENJSON(@Lines) a
        CROSS APPLY OPENJSON(a.value) WITH (ledgerId INT, drCr CHAR(1), amount DECIMAL(18,2), costCentreId INT, finProjectId INT, lineNarration NVARCHAR(200),
                                            instrumentType TINYINT, instrumentNo NVARCHAR(30), instrumentDate DATE, drawnOn NVARCHAR(40),
                                            allocations NVARCHAR(MAX) AS JSON) j
        ORDER BY CAST(a.[key] AS INT);

        INSERT INTO @a (LineNum, AllocType, RefNo, DueDate, OpeningBillId, AgainstAllocationId, Amount)
        SELECT x.LineNum, j.allocType, NULLIF(LTRIM(RTRIM(j.refNo)), N''), j.dueDate, NULLIF(j.openingBillId, 0), NULLIF(j.againstAllocationId, 0), j.amount
        FROM @l x
        CROSS APPLY OPENJSON(x.Allocs) a
        CROSS APPLY OPENJSON(a.value) WITH (allocType TINYINT, refNo NVARCHAR(40), dueDate DATE, openingBillId INT, againstAllocationId INT, amount DECIMAL(18,2)) j
        WHERE x.Allocs IS NOT NULL
        ORDER BY x.LineNum, CAST(a.[key] AS INT);
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success, N'The lines could not be read.' AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo; RETURN;
    END CATCH

    DECLARE @msg NVARCHAR(300);
    DECLARE @n INT = (SELECT COUNT(*) FROM @l);
    DECLARE @dr DECIMAL(18,2) = (SELECT ISNULL(SUM(Amount), 0) FROM @l WHERE DrCr = 'D');
    DECLARE @cr DECIMAL(18,2) = (SELECT ISNULL(SUM(Amount), 0) FROM @l WHERE DrCr = 'C');

    IF @n < 2 SET @msg = CASE @VoucherTypeId WHEN 3 THEN N'Enter who the money is received from.' WHEN 4 THEN N'Enter who the money is paid to.' ELSE N'Enter at least two lines.' END;
    ELSE IF @n > 101 OR (@n > 100 AND @VoucherTypeId NOT IN (3, 4)) SET @msg = N'A voucher has at most 100 lines.';
    ELSE IF EXISTS (SELECT 1 FROM @l WHERE DrCr NOT IN ('D', 'C') OR DrCr IS NULL) SET @msg = N'Every line must be Dr or Cr.';
    ELSE IF EXISTS (SELECT 1 FROM @l WHERE Amount IS NULL OR Amount <= 0) SET @msg = N'Every line needs an amount above zero.';
    ELSE IF EXISTS (SELECT 1 FROM @l WHERE InstrumentType IS NOT NULL AND InstrumentType NOT IN (1, 2, 3, 4, 5, 9)) SET @msg = N'Choose the instrument: Cheque, NEFT, RTGS, IMPS, UPI or Other.';
    ELSE IF @dr <> @cr SET @msg = N'Debit and credit must be equal: difference ' + FORMAT(ABS(@dr - @cr), 'N2') + CASE WHEN @dr > @cr THEN N' Dr.' ELSE N' Cr.' END;
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo; RETURN; END

    -- the header checks
    DECLARE @booksStart DATE = TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting
                                WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE);
    IF @VoucherDate IS NULL SET @msg = N'Enter the date.';
    ELSE IF @booksStart IS NOT NULL AND @VoucherDate < @booksStart
        SET @msg = N'The date is before the books start (' + FORMAT(@booksStart, 'dd-MM-yyyy') + N').';
    ELSE IF @VoucherDate > DATEADD(YEAR, 1, CAST(@now AS DATE))
        SET @msg = N'The date is more than a year ahead.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId)
        SET @msg = N'Choose a branch.';
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo; RETURN; END

    -- the old voucher (a change)
    DECLARE @old TABLE (LedgerId INT);
    DECLARE @oldNo NVARCHAR(30), @oldSeries INT, @oldType SMALLINT, @oldLocation INT, @oldStatus TINYINT, @oldRow BIGINT,
            @oldBy NVARCHAR(150), @oldAt DATETIME2(0), @ver INT;
    IF @VoucherId > 0
    BEGIN
        SELECT @oldNo = v.VoucherNo, @oldSeries = v.SeriesId, @oldType = v.VoucherTypeId, @oldLocation = v.LocationId, @oldStatus = v.Status,
               @oldRow = CONVERT(BIGINT, v.RowVer), @oldBy = u.FullName, @oldAt = ISNULL(v.ModifiedAt, v.CreatedAt), @ver = v.Version
        FROM fin.Voucher v
        LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
        WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;
        IF @oldNo IS NULL SET @msg = N'Voucher not found.';
        ELSE IF @oldLocation <> @LocationId SET @msg = N'This voucher belongs to another branch. Switch to that branch to change it.';
        ELSE IF @oldType <> @VoucherTypeId SET @msg = N'The type of a saved voucher cannot change here.';
        ELSE IF @oldStatus = 3 SET @msg = N'A cancelled voucher cannot be changed.';
        ELSE IF @Version IS NULL OR @Version <> @oldRow
            SET @msg = N'Changed by ' + ISNULL(@oldBy, N'someone else') + N' at ' + FORMAT(@oldAt, 'HH:mm') + N'. Reload to see the latest.';
        IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo; RETURN; END
        SET @SeriesId = @oldSeries;
        INSERT INTO @old SELECT DISTINCT LedgerId FROM fin.VoucherLedgerEntry WHERE VoucherId = @VoucherId;
    END

    -- the series
    DECLARE @method TINYINT, @startNo INT, @digits TINYINT;
    SELECT @method = Method, @startNo = StartNo, @digits = Digits
    FROM fin.VoucherSeries
    WHERE SeriesId = @SeriesId AND CompanyId = @CompanyId AND VoucherTypeId = @VoucherTypeId AND LocationId = @LocationId
      AND (IsActive = 1 OR @VoucherId > 0);
    IF @method IS NULL SET @msg = N'Choose a number series of this branch (Finance Settings › Numbering).';
    ELSE IF @VoucherId = 0 AND @method = 3 AND @ManualNo IS NULL SET @msg = N'Type the voucher number: this series is numbered by hand.';
    ELSE IF @VoucherId = 0 AND @method = 1 AND @ManualNo IS NOT NULL SET @msg = N'This series numbers vouchers automatically.';
    ELSE IF @VoucherId = 0 AND @ManualNo IS NOT NULL AND EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @SeriesId AND VoucherNo = @ManualNo)
        SET @msg = N'Number ' + @ManualNo + N' is already used in this series.';
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo; RETURN; END

    -- the ledgers and the cost centre / project each one needs
    UPDATE x SET TrackBy = l.TrackBy, LedgerOk = CASE WHEN l.IsActive = 1 OR x.LedgerId IN (SELECT LedgerId FROM @old) THEN 1 ELSE 0 END,
                 LedgerKind = (SELECT g.LedgerKind FROM fin.AccountGroup g WHERE g.GroupId = l.GroupId), LedgerName = l.Name,
                 IsBillWise = l.IsBillWise, CreditDays = l.CreditDays
    FROM @l x JOIN fin.Ledger l ON l.LedgerId = x.LedgerId AND l.CompanyId = @CompanyId;
    -- a project brings its cost centre
    UPDATE x SET CostCentreId = p.CostCentreId
    FROM @l x JOIN fin.Project p ON p.FinProjectId = x.FinProjectId AND p.CompanyId = @CompanyId
    WHERE x.TrackBy = 2;
    UPDATE @l SET CostCentreId = NULL, FinProjectId = NULL WHERE TrackBy = 0;
    UPDATE @l SET FinProjectId = NULL WHERE TrackBy = 1;

    DECLARE @bad INT, @badName NVARCHAR(150);
    SELECT TOP (1) @bad = LineNum FROM @l WHERE TrackBy IS NULL ORDER BY LineNum;
    IF @bad IS NOT NULL SET @msg = fin.fn_VoucherLineLabel(@VoucherTypeId, @bad) + N': choose a ledger.';
    ELSE
    BEGIN
        SELECT TOP (1) @bad = LineNum FROM @l WHERE LedgerOk = 0 ORDER BY LineNum;
        IF @bad IS NOT NULL SET @msg = fin.fn_VoucherLineLabel(@VoucherTypeId, @bad) + N': the ledger is inactive.';
    END
    -- Contra (type 6) moves money between cash and bank ledgers only (ledger kind 2 bank, 3 cash)
    IF @msg IS NULL AND @VoucherTypeId = 6
    BEGIN
        SELECT TOP (1) @badName = LedgerName FROM @l WHERE LedgerKind NOT IN (2, 3) ORDER BY LineNum;
        IF @badName IS NOT NULL SET @msg = N'Contra takes only cash and bank ledgers. Use Journal, Payment or Receipt for ' + @badName + N'.';
    END
    -- Receipt (type 3): line 1 is where the money is received (cash or bank, Dr); the others are credits, not cash or bank
    IF @msg IS NULL AND @VoucherTypeId = 3
    BEGIN
        IF EXISTS (SELECT 1 FROM @l WHERE LineNum = 1 AND (DrCr <> 'D' OR LedgerKind NOT IN (2, 3)))
            SET @msg = N'Choose where the money is received: a cash or bank ledger.';
        ELSE
        BEGIN
            SELECT TOP (1) @bad = LineNum FROM @l WHERE LineNum > 1 AND DrCr <> 'C' ORDER BY LineNum;
            IF @bad IS NOT NULL SET @msg = fin.fn_VoucherLineLabel(@VoucherTypeId, @bad) + N': a receipt line is money received (Cr).';
            ELSE
            BEGIN
                SELECT TOP (1) @badName = LedgerName + CASE LedgerKind WHEN 2 THEN N' is a bank ledger' ELSE N' is a cash ledger' END
                FROM @l WHERE LineNum > 1 AND LedgerKind IN (2, 3) ORDER BY LineNum;
                IF @badName IS NOT NULL SET @msg = @badName + N'. Use Contra to move money between cash and bank.';
            END
        END
    END
    -- Payment (type 4): line 1 is where the money is paid from (cash or bank, Cr); the others are debits, not cash or bank
    IF @msg IS NULL AND @VoucherTypeId = 4
    BEGIN
        IF EXISTS (SELECT 1 FROM @l WHERE LineNum = 1 AND (DrCr <> 'C' OR LedgerKind NOT IN (2, 3)))
            SET @msg = N'Choose where the money is paid from: a cash or bank ledger.';
        ELSE
        BEGIN
            SELECT TOP (1) @bad = LineNum FROM @l WHERE LineNum > 1 AND DrCr <> 'D' ORDER BY LineNum;
            IF @bad IS NOT NULL SET @msg = fin.fn_VoucherLineLabel(@VoucherTypeId, @bad) + N': a payment line is money paid (Dr).';
            ELSE
            BEGIN
                SELECT TOP (1) @badName = LedgerName + CASE LedgerKind WHEN 2 THEN N' is a bank ledger' ELSE N' is a cash ledger' END
                FROM @l WHERE LineNum > 1 AND LedgerKind IN (2, 3) ORDER BY LineNum;
                IF @badName IS NOT NULL SET @msg = @badName + N'. Use Contra to move money between cash and bank.';
            END
        END
    END
    -- the bank a cheque is drawn on is kept on a Receipt only
    IF @VoucherTypeId <> 3 UPDATE @l SET DrawnOn = NULL;
    -- an instrument (cheque, NEFT …) belongs to a bank line only; its date starts as the voucher date
    IF @msg IS NULL
    BEGIN
        SELECT TOP (1) @bad = LineNum FROM @l WHERE LedgerKind <> 2 AND (InstrumentType IS NOT NULL OR InstrumentNo IS NOT NULL OR DrawnOn IS NOT NULL) ORDER BY LineNum;
        IF @bad IS NOT NULL SET @msg = fin.fn_VoucherLineLabel(@VoucherTypeId, @bad) + N': a cheque or transfer goes on a bank ledger only.';
    END
    UPDATE @l SET InstrumentDate = NULL WHERE InstrumentType IS NULL AND InstrumentNo IS NULL;
    UPDATE @l SET InstrumentDate = @VoucherDate WHERE (InstrumentType IS NOT NULL OR InstrumentNo IS NOT NULL) AND InstrumentDate IS NULL;
    UPDATE @l SET InstrumentType = 9 WHERE InstrumentType IS NULL AND InstrumentNo IS NOT NULL;
    IF @msg IS NULL
    BEGIN
        SELECT TOP (1) @bad = x.LineNum FROM @l x
        WHERE x.TrackBy = 1 AND NOT EXISTS (SELECT 1 FROM fin.CostCentre c WHERE c.CostCentreId = x.CostCentreId AND c.CompanyId = @CompanyId
                                                                            AND c.LocationId = @LocationId AND c.IsActive = 1)
        ORDER BY x.LineNum;
        IF @bad IS NOT NULL SET @msg = fin.fn_VoucherLineLabel(@VoucherTypeId, @bad) + N': choose a cost centre of this branch.';
    END
    IF @msg IS NULL
    BEGIN
        SELECT TOP (1) @bad = x.LineNum FROM @l x
        WHERE x.TrackBy = 2 AND NOT EXISTS (SELECT 1 FROM fin.Project p WHERE p.FinProjectId = x.FinProjectId AND p.CompanyId = @CompanyId
                                                                         AND p.LocationId = @LocationId AND p.IsActive = 1 AND p.Status = 1)
        ORDER BY x.LineNum;
        IF @bad IS NOT NULL SET @msg = fin.fn_VoucherLineLabel(@VoucherTypeId, @bad) + N': choose an open project of this branch.';
    END

    -- the allocations: only on a bill-wise line; their total is the line amount
    UPDATE a SET LedgerId = x.LedgerId, DrCr = x.DrCr,
                 DueDate = CASE WHEN a.AllocType = 2 THEN ISNULL(a.DueDate, DATEADD(DAY, ISNULL(x.CreditDays, 0), @VoucherDate)) ELSE NULL END
    FROM @a a JOIN @l x ON x.LineNum = a.LineNum;
    IF @msg IS NULL
    BEGIN
        SELECT TOP (1) @bad = x.LineNum, @badName = x.LedgerName FROM @l x
        WHERE ISNULL(x.IsBillWise, 0) = 0 AND EXISTS (SELECT 1 FROM @a a WHERE a.LineNum = x.LineNum) ORDER BY x.LineNum;
        IF @bad IS NOT NULL SET @msg = fin.fn_VoucherLineLabel(@VoucherTypeId, @bad) + N': ' + @badName + N' is not bill-wise; it posts on account.';
    END
    IF @msg IS NULL
    BEGIN
        SELECT TOP (1) @bad = LineNum FROM @a
        WHERE AllocType IS NULL OR AllocType NOT IN (1, 2, 3, 4) OR Amount IS NULL OR Amount <= 0
           OR (AllocType = 1 AND ((OpeningBillId IS NULL AND AgainstAllocationId IS NULL) OR (OpeningBillId IS NOT NULL AND AgainstAllocationId IS NOT NULL)))
           OR (AllocType <> 1 AND (OpeningBillId IS NOT NULL OR AgainstAllocationId IS NOT NULL))
        ORDER BY LineNum;
        IF @bad IS NOT NULL SET @msg = fin.fn_VoucherLineLabel(@VoucherTypeId, @bad) + N': every bill-wise row needs its type, its bill and an amount above zero.';
    END
    IF @msg IS NULL
    BEGIN
        SELECT TOP (1) @bad = LineNum FROM @a WHERE AllocType = 2 AND RefNo IS NULL ORDER BY LineNum;
        IF @bad IS NOT NULL SET @msg = fin.fn_VoucherLineLabel(@VoucherTypeId, @bad) + N': type the number of the new reference.';
    END
    UPDATE @a SET RefNo = NULL WHERE AllocType IN (1, 4);
    IF @msg IS NULL
    BEGIN
        SELECT TOP (1) @bad = LineNum FROM @a WHERE AllocType = 2 AND DueDate < @VoucherDate ORDER BY LineNum;
        IF @bad IS NOT NULL SET @msg = fin.fn_VoucherLineLabel(@VoucherTypeId, @bad) + N': the due date is before the voucher date.';
    END
    IF @msg IS NULL
    BEGIN
        DECLARE @lineAmt DECIMAL(18,2), @allocAmt DECIMAL(18,2);
        SELECT TOP (1) @bad = x.LineNum, @lineAmt = x.Amount, @allocAmt = s.Total
        FROM @l x JOIN (SELECT LineNum, SUM(Amount) AS Total FROM @a GROUP BY LineNum) s ON s.LineNum = x.LineNum
        WHERE s.Total <> x.Amount ORDER BY x.LineNum;
        IF @bad IS NOT NULL
            SET @msg = N'Allocate ' + FORMAT(@lineAmt, 'N2') + N' on ' + LOWER(LEFT(fin.fn_VoucherLineLabel(@VoucherTypeId, @bad), 1)) + SUBSTRING(fin.fn_VoucherLineLabel(@VoucherTypeId, @bad), 2, 20)
                     + N': ' + FORMAT(ABS(@lineAmt - @allocAmt), 'N2') + CASE WHEN @allocAmt < @lineAmt THEN N' is left.' ELSE N' too much.' END;
    END
    IF @msg IS NULL
    BEGIN
        DECLARE @dupRef NVARCHAR(40);
        SELECT TOP (1) @dupRef = RefNo FROM @a WHERE RefNo IS NOT NULL GROUP BY LedgerId, RefNo HAVING COUNT(*) > 1;
        IF @dupRef IS NOT NULL SET @msg = N'Reference ' + @dupRef + N' is typed twice.';
    END
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo; RETURN; END

    BEGIN TRANSACTION;

    -- the bills settled: locked, so two users cannot settle the same pending twice
    DECLARE @refs TABLE (OpeningBillId INT NULL, AllocationId INT NULL, RefNo NVARCHAR(40), Original DECIMAL(18,2), Settled DECIMAL(18,2),
                         Asked DECIMAL(18,2), Ok BIT, SettledBy NVARCHAR(30) NULL);
    INSERT INTO @refs (OpeningBillId, RefNo, Original, Asked, Ok)
    SELECT a.OpeningBillId, b.BillNo, b.Amount, SUM(a.Amount),
           CASE WHEN b.OpeningBillId IS NOT NULL AND b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.LedgerId = MIN(a.LedgerId)
                     AND MIN(a.LedgerId) = MAX(a.LedgerId) AND b.DrCr <> MIN(a.DrCr) THEN 1 ELSE 0 END
    FROM @a a LEFT JOIN fin.OpeningBill b WITH (UPDLOCK, HOLDLOCK) ON b.OpeningBillId = a.OpeningBillId
    WHERE a.OpeningBillId IS NOT NULL
    GROUP BY a.OpeningBillId, b.OpeningBillId, b.BillNo, b.Amount, b.CompanyId, b.LocationId, b.LedgerId, b.DrCr;
    INSERT INTO @refs (AllocationId, RefNo, Original, Asked, Ok)
    SELECT a.AgainstAllocationId, r.RefNo, r.Amount, SUM(a.Amount),
           CASE WHEN r.AllocationId IS NOT NULL AND r.CompanyId = @CompanyId AND r.LocationId = @LocationId AND r.LedgerId = MIN(a.LedgerId)
                     AND MIN(a.LedgerId) = MAX(a.LedgerId) AND r.DrCr <> MIN(a.DrCr) AND r.AllocType IN (2, 3) AND r.VoucherId <> @VoucherId THEN 1 ELSE 0 END
    FROM @a a LEFT JOIN fin.BillAllocation r WITH (UPDLOCK, HOLDLOCK) ON r.AllocationId = a.AgainstAllocationId
    WHERE a.AgainstAllocationId IS NOT NULL
    GROUP BY a.AgainstAllocationId, r.AllocationId, r.RefNo, r.Amount, r.CompanyId, r.LocationId, r.LedgerId, r.DrCr, r.AllocType, r.VoucherId;
    UPDATE f SET Settled = ISNULL((SELECT SUM(x.Amount) FROM fin.BillAllocation x WITH (UPDLOCK, HOLDLOCK)
                                   WHERE ((f.OpeningBillId IS NOT NULL AND x.OpeningBillId = f.OpeningBillId)
                                       OR (f.AllocationId IS NOT NULL AND x.AgainstAllocationId = f.AllocationId))
                                     AND x.VoucherId <> @VoucherId), 0)
    FROM @refs f;

    IF EXISTS (SELECT 1 FROM @refs WHERE Ok = 0)
        SET @msg = N'A bill chosen is not an open bill of this party at this branch. Reload the bills and try again.';
    ELSE
        SELECT TOP (1) @msg = RefNo + N' has ' + FORMAT(Original - Settled, 'N2') + N' pending. You typed ' + FORMAT(Asked, 'N2') + N'.'
        FROM @refs WHERE Asked > Original - Settled ORDER BY RefNo;

    -- a change: a New ref / Advance of this voucher that a later voucher settles must stay (same party and number)
    IF @msg IS NULL AND @VoucherId > 0
    BEGIN
        DECLARE @used TABLE (AllocationId INT, LedgerId INT, RefNo NVARCHAR(40), Used DECIMAL(18,2), UsedBy NVARCHAR(30));
        INSERT INTO @used
        SELECT o.AllocationId, o.LedgerId, o.RefNo, SUM(x.Amount), MIN(v.VoucherNo)
        FROM fin.BillAllocation o WITH (UPDLOCK, HOLDLOCK)
        JOIN fin.BillAllocation x ON x.AgainstAllocationId = o.AllocationId AND x.VoucherId <> @VoucherId
        JOIN fin.Voucher v ON v.VoucherId = x.VoucherId
        WHERE o.VoucherId = @VoucherId
        GROUP BY o.AllocationId, o.LedgerId, o.RefNo;
        UPDATE a SET KeepId = u.AllocationId FROM @a a JOIN @used u ON u.LedgerId = a.LedgerId AND u.RefNo = a.RefNo AND a.AllocType IN (2, 3);
        SELECT TOP (1) @msg = u.RefNo + N' is settled by ' + u.UsedBy + N'. Cancel that first.'
        FROM @used u WHERE NOT EXISTS (SELECT 1 FROM @a a WHERE a.KeepId = u.AllocationId) ORDER BY u.RefNo;
        IF @msg IS NULL
            SELECT TOP (1) @msg = u.RefNo + N': ' + FORMAT(u.Used, 'N2') + N' is settled by ' + u.UsedBy + N'; the amount cannot go below that.'
            FROM @used u JOIN @a a ON a.KeepId = u.AllocationId WHERE a.Amount < u.Used ORDER BY u.RefNo;
    END
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo; RETURN;
    END

    -- the financial year of the date (April to March) is made when it is the first voucher in it
    DECLARE @fyStart DATE = DATEFROMPARTS(CASE WHEN MONTH(@VoucherDate) >= 4 THEN YEAR(@VoucherDate) ELSE YEAR(@VoucherDate) - 1 END, 4, 1);
    IF NOT EXISTS (SELECT 1 FROM fin.FinancialYear WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId AND @VoucherDate BETWEEN StartDate AND EndDate)
        INSERT INTO fin.FinancialYear (CompanyId, Name, StartDate, EndDate)
        VALUES (@CompanyId, CAST(YEAR(@fyStart) AS VARCHAR(4)) + '-' + RIGHT(CAST(YEAR(@fyStart) + 1 AS VARCHAR(4)), 2), @fyStart, DATEADD(DAY, -1, DATEADD(YEAR, 1, @fyStart)));

    DECLARE @no NVARCHAR(30) = @oldNo, @seq INT;
    IF @VoucherId = 0
    BEGIN
        IF @ManualNo IS NOT NULL
        BEGIN
            SET @no = @ManualNo;
            -- the digits at the end decide the order of a typed number
            DECLARE @digitsAt INT = PATINDEX(N'%[^0-9]%', REVERSE(@ManualNo));
            SET @seq = ISNULL(TRY_CAST(RIGHT(@ManualNo, CASE WHEN @digitsAt = 0 THEN LEN(@ManualNo) ELSE @digitsAt - 1 END) AS INT), 0);
        END
        ELSE
        BEGIN
            -- the next number of the period; a number taken is never given again (also after a cancel)
            IF NOT EXISTS (SELECT 1 FROM fin.SeriesCounter WITH (UPDLOCK, HOLDLOCK) WHERE SeriesId = @SeriesId AND PeriodKey = @PeriodKey)
                INSERT INTO fin.SeriesCounter (SeriesId, PeriodKey, LastNo) VALUES (@SeriesId, @PeriodKey, @startNo - 1);
            UPDATE fin.SeriesCounter SET @seq = LastNo = LastNo + 1 WHERE SeriesId = @SeriesId AND PeriodKey = @PeriodKey;
            SET @no = REPLACE(@Template, N'{N}', RIGHT(REPLICATE(N'0', @digits) + CAST(@seq AS NVARCHAR(10)), CASE WHEN LEN(CAST(@seq AS NVARCHAR(10))) > @digits THEN LEN(CAST(@seq AS NVARCHAR(10))) ELSE @digits END));
            IF EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @SeriesId AND VoucherNo = @no)
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT CAST(0 AS BIT) AS Success, N'Number ' + @no + N' is already used in this series (typed by hand). Change the start number in Finance Settings › Numbering.' AS Message,
                       0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo;
                RETURN;
            END
        END
    END

    -- an Advance without a number is called after the voucher: ADV/RV/0007, ADV/PV/0004 (-2, -3 … for more on one voucher)
    ;WITH adv AS (SELECT RefNo, ROW_NUMBER() OVER (ORDER BY Seq) AS k FROM @a WHERE AllocType = 3 AND RefNo IS NULL)
    UPDATE adv SET RefNo = LEFT(N'ADV/' + @no + CASE WHEN k > 1 THEN N'-' + CAST(k AS NVARCHAR(5)) ELSE N'' END, 40);
    -- a new reference number is not used already for the party at this branch
    SELECT TOP (1) @msg = N'Reference ' + a.RefNo + N' already exists for ' + x.LedgerName + N'.'
    FROM @a a JOIN @l x ON x.LineNum = a.LineNum
    WHERE a.RefNo IS NOT NULL
      AND (EXISTS (SELECT 1 FROM fin.BillAllocation r WHERE r.CompanyId = @CompanyId AND r.LedgerId = a.LedgerId AND r.LocationId = @LocationId
                                                       AND r.RefNo = a.RefNo AND r.VoucherId <> @VoucherId)
        OR EXISTS (SELECT 1 FROM fin.OpeningBill b WHERE b.CompanyId = @CompanyId AND b.LedgerId = a.LedgerId AND b.LocationId = @LocationId AND b.BillNo = a.RefNo))
    ORDER BY a.Seq;
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo; RETURN;
    END

    IF @VoucherId = 0
    BEGIN
        INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Reference, Narration,
                                 Amount, Status, Version, CreatedBy, CreatedAt)
        VALUES (@CompanyId, @LocationId, @VoucherTypeId, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @Reference, @Narration,
                @dr, 1, 1, @UserId, @now);
        SET @VoucherId = SCOPE_IDENTITY();
        SET @ver = 1;
    END
    ELSE
    BEGIN
        -- take the old postings out of the month balances
        UPDATE b SET Debit = b.Debit - p.Debit, Credit = b.Credit - p.Credit
        FROM fin.LedgerMonthBalance b
        JOIN (SELECT LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate) AS Ym, SUM(Debit) AS Debit, SUM(Credit) AS Credit
              FROM fin.Posting WHERE VoucherId = @VoucherId GROUP BY LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate)) p
          ON p.LocationId = b.LocationId AND p.LedgerId = b.LedgerId AND p.Ym = b.Ym AND b.CompanyId = @CompanyId;
        DELETE FROM fin.Posting WHERE VoucherId = @VoucherId;
        DELETE FROM fin.VoucherLedgerEntry WHERE VoucherId = @VoucherId;
        -- the old allocations go, except a reference a later voucher settles (kept, so its id stays)
        DELETE FROM fin.BillAllocation WHERE VoucherId = @VoucherId AND AllocationId NOT IN (SELECT KeepId FROM @a WHERE KeepId IS NOT NULL);
        SET @ver = @ver + 1;
        UPDATE fin.Voucher
        SET VoucherDate = @VoucherDate, Reference = @Reference, Narration = @Narration, Amount = @dr, Version = @ver,
            ModifiedBy = @UserId, ModifiedAt = @now
        WHERE VoucherId = @VoucherId;
    END

    INSERT INTO fin.VoucherLedgerEntry (VoucherId, CompanyId, LineNum, LedgerId, DrCr, Amount, CostCentreId, FinProjectId, LineNarration,
                                        InstrumentType, InstrumentNo, InstrumentDate, DrawnOn)
    SELECT @VoucherId, @CompanyId, LineNum, LedgerId, DrCr, Amount, CostCentreId, FinProjectId, LineNarration,
           InstrumentType, InstrumentNo, InstrumentDate, DrawnOn FROM @l ORDER BY LineNum;

    -- the allocations
    UPDATE r SET LineNum = a.LineNum, AllocType = a.AllocType, RefDate = @VoucherDate, DueDate = a.DueDate, Amount = a.Amount,
                 FinProjectId = x.FinProjectId
    FROM fin.BillAllocation r JOIN @a a ON a.KeepId = r.AllocationId JOIN @l x ON x.LineNum = a.LineNum;
    INSERT INTO fin.BillAllocation (CompanyId, LocationId, VoucherId, LineNum, LedgerId, AllocType, RefNo, RefDate, DueDate,
                                    OpeningBillId, AgainstAllocationId, DrCr, Amount, FinProjectId)
    SELECT @CompanyId, @LocationId, @VoucherId, a.LineNum, a.LedgerId, a.AllocType, a.RefNo, @VoucherDate, a.DueDate,
           a.OpeningBillId, a.AgainstAllocationId, a.DrCr, a.Amount, x.FinProjectId
    FROM @a a JOIN @l x ON x.LineNum = a.LineNum
    WHERE a.KeepId IS NULL
    ORDER BY a.Seq;

    -- the postings: one per line
    INSERT INTO fin.Posting (CompanyId, LocationId, VoucherId, LedgerId, PostDate, Debit, Credit, CostCentreId, FinProjectId)
    SELECT @CompanyId, @LocationId, @VoucherId, LedgerId, @VoucherDate,
           CASE DrCr WHEN 'D' THEN Amount ELSE 0 END, CASE DrCr WHEN 'C' THEN Amount ELSE 0 END, CostCentreId, FinProjectId
    FROM @l;

    -- and into the month balances
    DECLARE @ym INT = YEAR(@VoucherDate) * 100 + MONTH(@VoucherDate);
    MERGE fin.LedgerMonthBalance WITH (HOLDLOCK) AS b
    USING (SELECT LedgerId, SUM(CASE DrCr WHEN 'D' THEN Amount ELSE 0 END) AS Debit, SUM(CASE DrCr WHEN 'C' THEN Amount ELSE 0 END) AS Credit
           FROM @l GROUP BY LedgerId) x
      ON b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.LedgerId = x.LedgerId AND b.Ym = @ym
    WHEN MATCHED THEN UPDATE SET Debit = b.Debit + x.Debit, Credit = b.Credit + x.Credit
    WHEN NOT MATCHED THEN INSERT (CompanyId, LocationId, LedgerId, Ym, Debit, Credit) VALUES (@CompanyId, @LocationId, x.LedgerId, @ym, x.Debit, x.Credit);

    -- the version as it now is
    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, @ver, CASE WHEN @ver = 1 THEN 'C' ELSE 'U' END,
           (SELECT v.VoucherNo AS voucherNo, CONVERT(CHAR(10), v.VoucherDate, 23) AS voucherDate, v.Reference AS reference, v.Narration AS narration,
                   v.Amount AS amount,
                   (SELECT e.LineNum AS lineNum, e.LedgerId AS ledgerId, l.Name AS ledger, e.DrCr AS drCr, e.Amount AS amount,
                           c.Name AS costCentre, p.Name AS project, e.LineNarration AS lineNarration,
                           CASE e.InstrumentType WHEN 1 THEN 'Cheque' WHEN 2 THEN 'NEFT' WHEN 3 THEN 'RTGS' WHEN 4 THEN 'IMPS' WHEN 5 THEN 'UPI' WHEN 9 THEN 'Other' END AS instrument,
                           e.InstrumentNo AS instrumentNo, CONVERT(CHAR(10), e.InstrumentDate, 23) AS instrumentDate, e.DrawnOn AS drawnOn,
                           (SELECT CASE a.AllocType WHEN 1 THEN 'Against' WHEN 2 THEN 'New ref' WHEN 3 THEN 'Advance' ELSE 'On account' END AS type,
                                   COALESCE(a.RefNo, ob.BillNo, t.RefNo) AS refNo, CONVERT(CHAR(10), a.DueDate, 23) AS dueDate, a.Amount AS amount
                            FROM fin.BillAllocation a
                            LEFT JOIN fin.OpeningBill ob ON ob.OpeningBillId = a.OpeningBillId
                            LEFT JOIN fin.BillAllocation t ON t.AllocationId = a.AgainstAllocationId
                            WHERE a.VoucherId = e.VoucherId AND a.LineNum = e.LineNum ORDER BY a.AllocationId FOR JSON PATH) AS allocations
                    FROM fin.VoucherLedgerEntry e
                    JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
                    LEFT JOIN fin.CostCentre c ON c.CostCentreId = e.CostCentreId
                    LEFT JOIN fin.Project p ON p.FinProjectId = e.FinProjectId
                    WHERE e.VoucherId = v.VoucherId ORDER BY e.LineNum FOR JSON PATH) AS lines
            FROM fin.Voucher v WHERE v.VoucherId = @VoucherId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, CASE WHEN @ver = 1 THEN @no + N' saved.' ELSE @no + N' changed.' END AS Message, @VoucherId AS Id, @no AS VoucherNo;
END
GO

SET NOEXEC OFF;
GO
