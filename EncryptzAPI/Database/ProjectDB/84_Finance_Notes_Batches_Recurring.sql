/* =============================================================================
   ProjectDB (company database) · 84 · Finance: Credit / Debit Note, Duplicate and Recurring (page 21)
   -----------------------------------------------------------------------------
     fin.Voucher            + NoteReason (Credit / Debit Note: 1 Goods returned, 2 Rate difference, 3 Discount,
                              4 Damaged / short, 5 Other), + BatchId (the duplicate or recurring run that made it)
     fin.VoucherBatch       one run of Duplicate to dates or of a recurring schedule; Undo cancels all its vouchers
     fin.RecurringSchedule  a voucher made again every day / week / month / quarter / year
     fin.fn_VoucherLineLabel  line 1 of a Credit / Debit Note is "Party"
     fin.sp_Voucher_Save    script 75's, plus @NoteReason and @BatchId and the Credit / Debit Note rules:
                              Credit Note (7): line 1 the party credited (Cr), the other lines debits;
                              Debit Note (8): line 1 the party debited (Dr), the other lines credits;
                              a line is neither the party nor a cash / bank ledger; the reason is required;
                              only the party line is settled against bills (accounts only: no items, no GST return)
     fin.sp_Voucher_Get     script 74's, plus NoteReason and BatchId (with the batch number)
     fin.sp_VoucherBatch_Start / _List / _Undo
     fin.sp_Recurring_List / _Save / _SetActive / _Posted

   Runs AFTER 83. Run in EACH company database (select it in SSMS first; no USE on
   purpose). SAFE TO RE-RUN: columns and tables are added only when missing; the procedures
   are redefined. No existing row is changed. Nothing posts by itself: a schedule is
   "Ask me first" unless its owner ticks "Post automatically", and the night run is off
   until the platform setting FinanceRecurringAutoPost is 1.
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
ELSE IF OBJECT_ID('fin.sp_Report_Outstanding', 'P') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 83 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.VoucherBatch', 'U') IS NULL
BEGIN
    CREATE TABLE fin.VoucherBatch
    (
        BatchId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_VoucherBatch PRIMARY KEY,
        CompanyId        INT           NOT NULL,
        LocationId       INT           NOT NULL,
        Source           TINYINT       NOT NULL,          -- 1 Duplicate to dates, 2 a schedule posted by a user, 3 a schedule posted by the night run
        SourceVoucherId  INT           NULL,              -- the voucher copied
        ScheduleId       INT           NULL,
        MadeBy           INT           NULL,              -- NULL = the night run
        MadeAt           DATETIME2(0)  NOT NULL,
        PrevNextDate     DATE          NULL,              -- the schedule's next date and runs before this run (put back by Undo)
        PrevRuns         INT           NULL,
        Status           TINYINT       NOT NULL CONSTRAINT DF_fin_VoucherBatch_Status DEFAULT (1),  -- 1 saved, 2 undone
        UndoReason       NVARCHAR(200) NULL,
        UndoneBy         INT           NULL,
        UndoneAt         DATETIME2(0)  NULL
    );
    CREATE INDEX IX_fin_VoucherBatch_Location ON fin.VoucherBatch (CompanyId, LocationId, BatchId DESC);
END
GO

IF OBJECT_ID('fin.RecurringSchedule', 'U') IS NULL
BEGIN
    CREATE TABLE fin.RecurringSchedule
    (
        ScheduleId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_RecurringSchedule PRIMARY KEY,
        CompanyId         INT           NOT NULL,
        LocationId        INT           NOT NULL,
        Name              NVARCHAR(80)  NOT NULL,
        VoucherId         INT           NOT NULL,          -- the voucher it copies
        SeriesId          INT           NOT NULL,          -- the series its copies are numbered in
        Frequency         TINYINT       NOT NULL,          -- 1 day, 2 week, 3 month, 4 quarter, 5 year
        DayOfMonth        TINYINT       NULL,              -- month / quarter / year: 1-31 (31 = the last day)
        StartDate         DATE          NOT NULL,
        EndDate           DATE          NULL,              -- NULL with MaxRuns NULL = never ends
        MaxRuns           INT           NULL,
        RunsDone          INT           NOT NULL CONSTRAINT DF_fin_RecurringSchedule_Runs DEFAULT (0),
        NextDate          DATE          NULL,              -- NULL = finished
        AutoPost          BIT           NOT NULL CONSTRAINT DF_fin_RecurringSchedule_Auto DEFAULT (0),  -- 0 Ask me first
        NarrationTemplate NVARCHAR(500) NULL,              -- {month} becomes "January 2027"
        AskAmount         BIT           NOT NULL CONSTRAINT DF_fin_RecurringSchedule_Ask DEFAULT (0),
        IsActive          BIT           NOT NULL CONSTRAINT DF_fin_RecurringSchedule_Active DEFAULT (1),
        LastRunAt         DATETIME2(0)  NULL,
        LastVoucherId     INT           NULL,
        LastBatchId       INT           NULL,
        CreatedBy         INT           NOT NULL,
        CreatedAt         DATETIME2(0)  NOT NULL,
        ModifiedBy        INT           NULL,
        ModifiedAt        DATETIME2(0)  NULL,
        RowVer            ROWVERSION
    );
    CREATE INDEX IX_fin_RecurringSchedule_Location ON fin.RecurringSchedule (CompanyId, LocationId, IsActive, NextDate);
END
GO

IF COL_LENGTH('fin.Voucher', 'NoteReason') IS NULL
    ALTER TABLE fin.Voucher ADD NoteReason TINYINT NULL;
GO
IF COL_LENGTH('fin.Voucher', 'BatchId') IS NULL
    ALTER TABLE fin.Voucher ADD BatchId INT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Voucher_Batch' AND object_id = OBJECT_ID('fin.Voucher'))
    CREATE INDEX IX_fin_Voucher_Batch ON fin.Voucher (BatchId) WHERE BatchId IS NOT NULL;
GO

/* -----------------------------------------------------------------------------
   2. How a line is named in a message: the first line of a Receipt / Payment / Credit Note / Debit Note is its header
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_VoucherLineLabel (@VoucherTypeId SMALLINT, @LineNum INT)
RETURNS NVARCHAR(20)
AS
BEGIN
    RETURN CASE WHEN @VoucherTypeId = 3 AND @LineNum = 1 THEN N'Received in'
                WHEN @VoucherTypeId = 4 AND @LineNum = 1 THEN N'Paid from'
                WHEN @VoucherTypeId IN (7, 8) AND @LineNum = 1 THEN N'Party'
                WHEN @VoucherTypeId IN (3, 4, 7, 8) THEN N'Line ' + CAST(@LineNum - 1 AS NVARCHAR(10))
                ELSE N'Line ' + CAST(@LineNum AS NVARCHAR(10)) END;
END
GO

/* -----------------------------------------------------------------------------
   3. Save: script 75's, plus @NoteReason, @BatchId and the Credit / Debit Note rules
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
    @Ip            VARCHAR(45) = NULL,
    @NoteReason    TINYINT = NULL,
    @BatchId       INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @Reference = NULLIF(LTRIM(RTRIM(@Reference)), N'');
    SET @Narration = NULLIF(LTRIM(RTRIM(@Narration)), N'');
    SET @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N'');
    IF @VoucherTypeId NOT IN (7, 8) SET @NoteReason = NULL;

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

    IF @n < 2 SET @msg = CASE @VoucherTypeId WHEN 3 THEN N'Enter who the money is received from.' WHEN 4 THEN N'Enter who the money is paid to.'
                                             WHEN 7 THEN N'Enter what the note is for: at least one line.' WHEN 8 THEN N'Enter what the note is for: at least one line.'
                                             ELSE N'Enter at least two lines.' END;
    ELSE IF @n > 101 OR (@n > 100 AND @VoucherTypeId NOT IN (3, 4, 7, 8)) SET @msg = N'A voucher has at most 100 lines.';
    ELSE IF EXISTS (SELECT 1 FROM @l WHERE DrCr NOT IN ('D', 'C') OR DrCr IS NULL) SET @msg = N'Every line must be Dr or Cr.';
    ELSE IF EXISTS (SELECT 1 FROM @l WHERE Amount IS NULL OR Amount <= 0) SET @msg = N'Every line needs an amount above zero.';
    ELSE IF EXISTS (SELECT 1 FROM @l WHERE InstrumentType IS NOT NULL AND InstrumentType NOT IN (1, 2, 3, 4, 5, 9)) SET @msg = N'Choose the instrument: Cheque, NEFT, RTGS, IMPS, UPI or Other.';
    ELSE IF @VoucherTypeId IN (7, 8) AND (@NoteReason IS NULL OR @NoteReason NOT IN (1, 2, 3, 4, 5)) SET @msg = N'Choose the reason.';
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
    -- Credit Note (7): line 1 is the party credited (Cr); Debit Note (8): line 1 is the party debited (Dr).
    -- The other lines are on the other side, and are neither the party itself nor a cash / bank ledger.
    IF @msg IS NULL AND @VoucherTypeId IN (7, 8)
    BEGIN
        DECLARE @partySide CHAR(1) = CASE @VoucherTypeId WHEN 7 THEN 'C' ELSE 'D' END, @partyId INT;
        SELECT @partyId = LedgerId FROM @l WHERE LineNum = 1;
        IF EXISTS (SELECT 1 FROM @l WHERE LineNum = 1 AND ISNULL(LedgerKind, 0) <> 1)
            SET @msg = N'The party must be a customer or supplier ledger (Sundry Debtors / Creditors or their sub-groups).';
        ELSE IF EXISTS (SELECT 1 FROM @l WHERE LineNum = 1 AND DrCr <> @partySide)
            SET @msg = CASE @VoucherTypeId WHEN 7 THEN N'Party: a credit note credits the party (Cr).' ELSE N'Party: a debit note debits the party (Dr).' END;
        ELSE
        BEGIN
            SELECT TOP (1) @bad = LineNum FROM @l WHERE LineNum > 1 AND DrCr = @partySide ORDER BY LineNum;
            IF @bad IS NOT NULL
                SET @msg = fin.fn_VoucherLineLabel(@VoucherTypeId, @bad) + CASE @VoucherTypeId WHEN 7 THEN N': a credit note line is a debit (Dr).' ELSE N': a debit note line is a credit (Cr).' END;
            ELSE IF EXISTS (SELECT 1 FROM @l WHERE LineNum > 1 AND (LedgerId = @partyId OR LedgerKind IN (2, 3)))
                SET @msg = N'A line cannot be the party itself or a cash / bank ledger (use a Receipt or Payment).';
        END
        -- only the party line is settled against bills
        IF @msg IS NULL AND EXISTS (SELECT 1 FROM @a WHERE LineNum > 1)
            SET @msg = N'Only the party line is settled against bills.';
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
                                 Amount, Status, Version, CreatedBy, CreatedAt, NoteReason, BatchId)
        VALUES (@CompanyId, @LocationId, @VoucherTypeId, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @Reference, @Narration,
                @dr, 1, 1, @UserId, @now, @NoteReason,
                (SELECT BatchId FROM fin.VoucherBatch WHERE BatchId = @BatchId AND CompanyId = @CompanyId AND LocationId = @LocationId AND Status = 1));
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
        SET VoucherDate = @VoucherDate, Reference = @Reference, Narration = @Narration, Amount = @dr, Version = @ver, NoteReason = @NoteReason,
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
                   v.Amount AS amount, v.NoteReason AS noteReason, v.BatchId AS batchId,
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

/* -----------------------------------------------------------------------------
   4. One voucher: script 74's, plus the note reason and the batch that made it.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Voucher_Get
    @CompanyId INT,
    @VoucherId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.LocationId, loc.LocationName, v.VoucherTypeId, t.Name AS VoucherTypeName, v.SeriesId, s.Name AS SeriesName,
           v.VoucherNo, v.VoucherDate, v.Reference, v.Narration, v.Amount, v.Status, v.CancelReason, v.CancelledAt,
           cu.FullName AS CancelledByName, v.CreatedAt, cr.FullName AS CreatedByName, v.ModifiedAt, mu.FullName AS ModifiedByName,
           CONVERT(BIGINT, v.RowVer) AS Version, v.NoteReason, v.BatchId,
           CASE WHEN v.BatchId IS NULL THEN NULL ELSE N'B-' + RIGHT(N'0000' + CAST(v.BatchId AS NVARCHAR(10)), CASE WHEN v.BatchId > 9999 THEN 10 ELSE 4 END) END AS BatchNo,
           (SELECT TOP (1) p.VoucherId FROM fin.Voucher p
            WHERE p.CompanyId = v.CompanyId AND p.SeriesId = v.SeriesId AND (p.SeqNo < v.SeqNo OR (p.SeqNo = v.SeqNo AND p.VoucherId < v.VoucherId))
            ORDER BY p.SeqNo DESC, p.VoucherId DESC) AS PreviousId,
           (SELECT TOP (1) n.VoucherId FROM fin.Voucher n
            WHERE n.CompanyId = v.CompanyId AND n.SeriesId = v.SeriesId AND (n.SeqNo > v.SeqNo OR (n.SeqNo = v.SeqNo AND n.VoucherId > v.VoucherId))
            ORDER BY n.SeqNo, n.VoucherId) AS NextId
    FROM fin.Voucher v
    JOIN fin.VoucherType t ON t.VoucherTypeId = v.VoucherTypeId
    JOIN fin.VoucherSeries s ON s.SeriesId = v.SeriesId
    JOIN dbo.Locations loc ON loc.LocationId = v.LocationId
    LEFT JOIN dbo.Users cr ON cr.UserId = v.CreatedBy
    LEFT JOIN dbo.Users mu ON mu.UserId = v.ModifiedBy
    LEFT JOIN dbo.Users cu ON cu.UserId = v.CancelledBy
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;

    SELECT e.LineNum, e.LedgerId, l.Name AS LedgerName, g.Name AS GroupName, l.TrackBy, e.DrCr, e.Amount,
           e.CostCentreId, c.Name AS CostCentreName, e.FinProjectId, p.Name AS ProjectName, e.LineNarration,
           g.LedgerKind, e.InstrumentType, e.InstrumentNo, e.InstrumentDate, e.DrawnOn, l.IsBillWise
    FROM fin.VoucherLedgerEntry e
    JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    LEFT JOIN fin.CostCentre c ON c.CostCentreId = e.CostCentreId
    LEFT JOIN fin.Project p ON p.FinProjectId = e.FinProjectId
    WHERE e.VoucherId = @VoucherId AND e.CompanyId = @CompanyId
    ORDER BY e.LineNum;

    SELECT a.AllocationId, a.LineNum, a.AllocType, COALESCE(a.RefNo, ob.BillNo, t.RefNo) AS RefNo, a.RefDate, a.DueDate,
           a.OpeningBillId, a.AgainstAllocationId, a.Amount,
           COALESCE(ob.BillDate, t.RefDate) AS BillDate, COALESCE(ob.DueDate, t.DueDate) AS BillDueDate
    FROM fin.BillAllocation a
    LEFT JOIN fin.OpeningBill ob ON ob.OpeningBillId = a.OpeningBillId
    LEFT JOIN fin.BillAllocation t ON t.AllocationId = a.AgainstAllocationId
    WHERE a.VoucherId = @VoucherId AND a.CompanyId = @CompanyId
    ORDER BY a.LineNum, a.AllocationId;
END
GO

/* -----------------------------------------------------------------------------
   5. Batches: a run of Duplicate to dates or of a schedule. The API starts one, then saves
      each voucher with its @BatchId. Undo cancels all the batch's vouchers at once.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_VoucherBatch_Start
    @CompanyId       INT,
    @LocationId      INT,
    @Source          TINYINT,
    @SourceVoucherId INT = NULL,
    @ScheduleId      INT = NULL,
    @UserId          INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    INSERT INTO fin.VoucherBatch (CompanyId, LocationId, Source, SourceVoucherId, ScheduleId, MadeBy, MadeAt, PrevNextDate, PrevRuns)
    SELECT @CompanyId, @LocationId, @Source, @SourceVoucherId, s.ScheduleId, @UserId, @now, s.NextDate, s.RunsDone
    FROM (SELECT 1 AS One) x
    LEFT JOIN fin.RecurringSchedule s ON s.ScheduleId = @ScheduleId AND s.CompanyId = @CompanyId AND s.LocationId = @LocationId;
    SELECT CAST(SCOPE_IDENTITY() AS INT) AS BatchId;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_VoucherBatch_List
    @CompanyId  INT,
    @LocationId INT,
    @BatchId    INT = NULL,
    @Take       INT = 100
AS
BEGIN
    SET NOCOUNT ON;
    IF @Take NOT BETWEEN 1 AND 500 SET @Take = 100;
    DECLARE @b TABLE (BatchId INT PRIMARY KEY);
    INSERT INTO @b
    SELECT TOP (@Take) BatchId FROM fin.VoucherBatch
    WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND (@BatchId IS NULL OR BatchId = @BatchId)
    ORDER BY BatchId DESC;

    SELECT b.BatchId, N'B-' + RIGHT(N'0000' + CAST(b.BatchId AS NVARCHAR(10)), CASE WHEN b.BatchId > 9999 THEN 10 ELSE 4 END) AS BatchNo,
           b.Source, b.SourceVoucherId, sv.VoucherNo AS SourceVoucherNo, b.ScheduleId, rs.Name AS ScheduleName,
           b.MadeAt, mu.FullName AS MadeByName, b.Status, b.UndoReason, b.UndoneAt, uu.FullName AS UndoneByName,
           (SELECT COUNT(*) FROM fin.Voucher v WHERE v.BatchId = b.BatchId AND v.CompanyId = @CompanyId) AS VoucherCount,
           (SELECT ISNULL(SUM(v.Amount), 0) FROM fin.Voucher v WHERE v.BatchId = b.BatchId AND v.CompanyId = @CompanyId) AS Total
    FROM fin.VoucherBatch b
    JOIN @b k ON k.BatchId = b.BatchId
    LEFT JOIN fin.Voucher sv ON sv.VoucherId = b.SourceVoucherId
    LEFT JOIN fin.RecurringSchedule rs ON rs.ScheduleId = b.ScheduleId
    LEFT JOIN dbo.Users mu ON mu.UserId = b.MadeBy
    LEFT JOIN dbo.Users uu ON uu.UserId = b.UndoneBy
    ORDER BY b.BatchId DESC;

    SELECT v.BatchId, v.VoucherId, v.VoucherTypeId, v.VoucherNo, v.VoucherDate, v.Amount, v.Status
    FROM fin.Voucher v JOIN @b k ON k.BatchId = v.BatchId
    WHERE v.CompanyId = @CompanyId
    ORDER BY v.BatchId DESC, v.VoucherDate, v.SeqNo, v.VoucherId;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_VoucherBatch_Undo
    @CompanyId  INT,
    @LocationId INT,
    @BatchId    INT,
    @Reason     NVARCHAR(200),
    @UserId     INT,
    @Ip         VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Reason = NULLIF(LTRIM(RTRIM(@Reason)), N'');
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @status TINYINT, @loc INT, @schedule INT, @prevNext DATE, @prevRuns INT, @msg NVARCHAR(300);
    DECLARE @no NVARCHAR(20) = N'B-' + RIGHT(N'0000' + CAST(@BatchId AS NVARCHAR(10)), CASE WHEN @BatchId > 9999 THEN 10 ELSE 4 END);
    SELECT @status = Status, @loc = LocationId, @schedule = ScheduleId, @prevNext = PrevNextDate, @prevRuns = PrevRuns
    FROM fin.VoucherBatch WHERE BatchId = @BatchId AND CompanyId = @CompanyId;

    IF @status IS NULL SET @msg = N'Batch not found.';
    ELSE IF @loc <> @LocationId SET @msg = N'This batch belongs to another branch. Switch to that branch to undo it.';
    ELSE IF @status = 2 SET @msg = @no + N' is already undone.';
    ELSE IF @Reason IS NULL SET @msg = N'Type why the batch is undone.';
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, 0 AS Cancelled; RETURN; END

    BEGIN TRANSACTION;
    DECLARE @v TABLE (VoucherId INT PRIMARY KEY, Version INT);
    INSERT INTO @v
    SELECT VoucherId, Version FROM fin.Voucher WITH (UPDLOCK, HOLDLOCK)
    WHERE BatchId = @BatchId AND CompanyId = @CompanyId AND Status <> 3;

    -- a reference made by the batch that a voucher outside it settles must stay
    SELECT TOP (1) @msg = o.RefNo + N' is settled by ' + sv.VoucherNo + N'. Cancel that first.'
    FROM fin.BillAllocation o WITH (UPDLOCK, HOLDLOCK)
    JOIN @v k ON k.VoucherId = o.VoucherId
    JOIN fin.BillAllocation x ON x.AgainstAllocationId = o.AllocationId
    JOIN fin.Voucher sv ON sv.VoucherId = x.VoucherId
    WHERE x.VoucherId NOT IN (SELECT VoucherId FROM @v)
    ORDER BY o.RefNo, sv.VoucherNo;
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, 0 AS Cancelled; RETURN;
    END

    UPDATE b SET Debit = b.Debit - p.Debit, Credit = b.Credit - p.Credit
    FROM fin.LedgerMonthBalance b
    JOIN (SELECT p.LocationId, p.LedgerId, YEAR(p.PostDate) * 100 + MONTH(p.PostDate) AS Ym, SUM(p.Debit) AS Debit, SUM(p.Credit) AS Credit
          FROM fin.Posting p JOIN @v k ON k.VoucherId = p.VoucherId
          GROUP BY p.LocationId, p.LedgerId, YEAR(p.PostDate) * 100 + MONTH(p.PostDate)) p
      ON p.LocationId = b.LocationId AND p.LedgerId = b.LedgerId AND p.Ym = b.Ym AND b.CompanyId = @CompanyId;
    DELETE p FROM fin.Posting p JOIN @v k ON k.VoucherId = p.VoucherId;
    -- the batch's own settlements of its own references first, then the rest
    DELETE a FROM fin.BillAllocation a JOIN @v k ON k.VoucherId = a.VoucherId WHERE a.AgainstAllocationId IS NOT NULL;
    DELETE a FROM fin.BillAllocation a JOIN @v k ON k.VoucherId = a.VoucherId;

    DECLARE @why NVARCHAR(200) = LEFT(@no + N' undone: ' + @Reason, 200);
    UPDATE v SET Status = 3, CancelReason = @why, CancelledBy = @UserId, CancelledAt = @now, Version = k.Version + 1,
                 ModifiedBy = @UserId, ModifiedAt = @now
    FROM fin.Voucher v JOIN @v k ON k.VoucherId = v.VoucherId;
    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, k.VoucherId, k.Version + 1, 'X', (SELECT @why AS reason, @BatchId AS batchId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId, @now, @Ip
    FROM @v k;

    UPDATE fin.VoucherBatch SET Status = 2, UndoReason = @Reason, UndoneBy = @UserId, UndoneAt = @now WHERE BatchId = @BatchId;
    -- the schedule's last run is undone: it is due again from where it was
    UPDATE fin.RecurringSchedule
    SET NextDate = @prevNext, RunsDone = ISNULL(@prevRuns, RunsDone), LastBatchId = NULL, LastVoucherId = NULL, ModifiedBy = @UserId, ModifiedAt = @now
    WHERE ScheduleId = @schedule AND CompanyId = @CompanyId AND LastBatchId = @BatchId;
    COMMIT TRANSACTION;

    DECLARE @count INT = (SELECT COUNT(*) FROM @v);
    SELECT CAST(1 AS BIT) AS Success,
           @no + N' undone: ' + CAST(@count AS NVARCHAR(10)) + CASE WHEN @count = 1 THEN N' voucher cancelled.' ELSE N' vouchers cancelled.' END AS Message,
           @BatchId AS Id, @count AS Cancelled;
END
GO

/* -----------------------------------------------------------------------------
   6. Recurring schedules. The API works out each next date; the database keeps it.
      @AutoDueOn (night run): every branch's schedules that post automatically and are due on or before it.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Recurring_List
    @CompanyId  INT,
    @LocationId INT = NULL,
    @ScheduleId INT = NULL,
    @AutoDueOn  DATE = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT s.ScheduleId, s.LocationId, s.Name, s.VoucherId, v.VoucherNo, v.VoucherTypeId, t.Name AS VoucherTypeName, v.Amount AS VoucherAmount,
           v.Status AS VoucherStatus, s.SeriesId, se.Name AS SeriesName, s.Frequency, s.DayOfMonth, s.StartDate, s.EndDate, s.MaxRuns,
           s.RunsDone, s.NextDate, s.AutoPost, s.NarrationTemplate, s.AskAmount, s.IsActive, s.LastRunAt, s.LastVoucherId,
           lv.VoucherNo AS LastVoucherNo, lv.VoucherDate AS LastVoucherDate, s.CreatedBy, CONVERT(BIGINT, s.RowVer) AS Version
    FROM fin.RecurringSchedule s
    JOIN fin.Voucher v ON v.VoucherId = s.VoucherId
    JOIN fin.VoucherType t ON t.VoucherTypeId = v.VoucherTypeId
    JOIN fin.VoucherSeries se ON se.SeriesId = s.SeriesId
    LEFT JOIN fin.Voucher lv ON lv.VoucherId = s.LastVoucherId
    WHERE s.CompanyId = @CompanyId
      AND (@AutoDueOn IS NOT NULL OR s.LocationId = @LocationId)
      AND (@ScheduleId IS NULL OR s.ScheduleId = @ScheduleId)
      AND (@AutoDueOn IS NULL OR (s.AutoPost = 1 AND s.IsActive = 1 AND s.NextDate <= @AutoDueOn))
    ORDER BY s.IsActive DESC, CASE WHEN s.NextDate IS NULL THEN 1 ELSE 0 END, s.NextDate, s.Name;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Recurring_Save
    @CompanyId         INT,
    @LocationId        INT,
    @ScheduleId        INT = 0,
    @Version           BIGINT = NULL,
    @Name              NVARCHAR(80),
    @VoucherId         INT,
    @SeriesId          INT,
    @Frequency         TINYINT,
    @DayOfMonth        TINYINT = NULL,
    @StartDate         DATE,
    @EndDate           DATE = NULL,
    @MaxRuns           INT = NULL,
    @NextDate          DATE = NULL,
    @AutoPost          BIT = 0,
    @NarrationTemplate NVARCHAR(500) = NULL,
    @AskAmount         BIT = 0,
    @UserId            INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @Name = NULLIF(LTRIM(RTRIM(@Name)), N'');
    SET @NarrationTemplate = NULLIF(LTRIM(RTRIM(@NarrationTemplate)), N'');
    DECLARE @msg NVARCHAR(300), @type SMALLINT, @vStatus TINYINT, @vLoc INT;
    SELECT @type = VoucherTypeId, @vStatus = Status, @vLoc = LocationId FROM fin.Voucher WHERE VoucherId = @VoucherId AND CompanyId = @CompanyId;

    IF @Name IS NULL SET @msg = N'Type a name for the schedule.';
    ELSE IF @type IS NULL OR @vLoc <> @LocationId SET @msg = N'Choose a saved voucher of this branch to copy.';
    ELSE IF @vStatus = 3 SET @msg = N'A cancelled voucher cannot be copied.';
    ELSE IF @type NOT IN (3, 4, 5, 6, 7, 8) SET @msg = N'Only Journal, Contra, Receipt, Payment, Credit Note and Debit Note can recur.';
    ELSE IF NOT EXISTS (SELECT 1 FROM fin.VoucherSeries WHERE SeriesId = @SeriesId AND CompanyId = @CompanyId AND LocationId = @LocationId
                                                         AND VoucherTypeId = @type AND IsActive = 1 AND Method <> 3)
        SET @msg = N'Choose a number series of this branch that numbers vouchers automatically.';
    ELSE IF EXISTS (SELECT 1 FROM fin.RecurringSchedule WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND Name = @Name AND ScheduleId <> @ScheduleId)
        SET @msg = N'A schedule named ' + @Name + N' already exists at this branch.';
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id; RETURN; END

    IF @ScheduleId > 0
    BEGIN
        DECLARE @row BIGINT, @loc INT;
        SELECT @row = CONVERT(BIGINT, RowVer), @loc = LocationId FROM fin.RecurringSchedule WHERE ScheduleId = @ScheduleId AND CompanyId = @CompanyId;
        IF @row IS NULL OR @loc <> @LocationId SET @msg = N'Schedule not found in this branch.';
        ELSE IF @Version IS NULL OR @Version <> @row SET @msg = N'The schedule was changed by someone else. Reload to see the latest.';
        IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id; RETURN; END
        UPDATE fin.RecurringSchedule
        SET Name = @Name, VoucherId = @VoucherId, SeriesId = @SeriesId, Frequency = @Frequency, DayOfMonth = @DayOfMonth, StartDate = @StartDate,
            EndDate = @EndDate, MaxRuns = @MaxRuns, NextDate = @NextDate, AutoPost = @AutoPost, NarrationTemplate = @NarrationTemplate,
            AskAmount = @AskAmount, ModifiedBy = @UserId, ModifiedAt = @now
        WHERE ScheduleId = @ScheduleId;
        SELECT CAST(1 AS BIT) AS Success, @Name + N' saved.' AS Message, @ScheduleId AS Id;
        RETURN;
    END
    INSERT INTO fin.RecurringSchedule (CompanyId, LocationId, Name, VoucherId, SeriesId, Frequency, DayOfMonth, StartDate, EndDate, MaxRuns,
                                       NextDate, AutoPost, NarrationTemplate, AskAmount, CreatedBy, CreatedAt)
    VALUES (@CompanyId, @LocationId, @Name, @VoucherId, @SeriesId, @Frequency, @DayOfMonth, @StartDate, @EndDate, @MaxRuns,
            @NextDate, @AutoPost, @NarrationTemplate, @AskAmount, @UserId, @now);
    SELECT CAST(1 AS BIT) AS Success, @Name + N' saved.' AS Message, CAST(SCOPE_IDENTITY() AS INT) AS Id;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Recurring_SetActive
    @CompanyId  INT,
    @LocationId INT,
    @ScheduleId INT,
    @IsActive   BIT,
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    UPDATE fin.RecurringSchedule SET IsActive = @IsActive, ModifiedBy = @UserId, ModifiedAt = @now
    WHERE ScheduleId = @ScheduleId AND CompanyId = @CompanyId AND LocationId = @LocationId;
    IF @@ROWCOUNT = 0 SELECT CAST(0 AS BIT) AS Success, N'Schedule not found in this branch.' AS Message, 0 AS Id;
    ELSE SELECT CAST(1 AS BIT) AS Success, CASE WHEN @IsActive = 1 THEN N'Schedule resumed.' ELSE N'Schedule paused.' END AS Message, @ScheduleId AS Id;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Recurring_Posted
    @CompanyId  INT,
    @ScheduleId INT,
    @BatchId    INT,
    @VoucherId  INT,
    @Runs       INT,
    @NextDate   DATE = NULL,
    @UserId     INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    UPDATE fin.RecurringSchedule
    SET RunsDone = RunsDone + @Runs, NextDate = @NextDate, LastRunAt = @now, LastVoucherId = @VoucherId, LastBatchId = @BatchId,
        ModifiedBy = ISNULL(@UserId, ModifiedBy), ModifiedAt = @now
    WHERE ScheduleId = @ScheduleId AND CompanyId = @CompanyId;
END
GO

SET NOEXEC OFF;
GO
