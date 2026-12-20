/* =============================================================================
   ProjectDB (company database) · 72 · Finance: vouchers (the engine) and Journal (page 9)
   -----------------------------------------------------------------------------
   The tables every voucher uses from now on, and the save engine, first used by Journal.

     fin.Voucher             one row per voucher: type, series, number (never used again),
                             date, branch, reference, narration, status (1 Saved, 3 Cancelled)
     fin.VoucherLedgerEntry  the lines as entered: ledger, Dr / Cr, amount, cost centre /
                             project (by the ledger's Track by), line narration
     fin.Posting             what the books count, written by the engine (a cancelled
                             voucher has none)
     fin.LedgerMonthBalance  debit and credit per branch, ledger and month, kept with the
                             postings in the same transaction (balances and reports read it)
     fin.VoucherAudit        one snapshot (JSON) per version: created, changed, cancelled

     fin.sp_Voucher_NewInfo, fin.sp_Voucher_Save, fin.sp_Voucher_Cancel, fin.sp_Voucher_Get,
     fin.sp_Voucher_List, fin.sp_Voucher_History, fin.sp_Voucher_Narrations,
     fin.sp_Ledger_Balance (the line panel), fin.sp_Ledger_Activity (the ledger's Balance card)
     fin.sp_Ledger_List       again (script 71's): the balance counts the vouchers
     fin.sp_CustomerLedger_Get again (script 66's): the balance counts the vouchers
     A change to either procedure is made here from now on.

   Runs AFTER 62 to 71. Run in EACH company database (select it in SSMS first; no USE on
   purpose). SAFE TO RE-RUN: only adds. No data is seeded.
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
ELSE IF OBJECT_ID('fin.VoucherSeries') IS NULL OR OBJECT_ID('fin.Ledger') IS NULL OR OBJECT_ID('fin.CustomFieldValue') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 71 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.Voucher') IS NULL
CREATE TABLE fin.Voucher
(
    VoucherId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_Voucher PRIMARY KEY,
    CompanyId     INT            NOT NULL,
    LocationId    INT            NOT NULL,
    VoucherTypeId SMALLINT       NOT NULL CONSTRAINT FK_fin_Voucher_Type REFERENCES fin.VoucherType (VoucherTypeId),
    SeriesId      INT            NOT NULL CONSTRAINT FK_fin_Voucher_Series REFERENCES fin.VoucherSeries (SeriesId),
    VoucherNo     NVARCHAR(30)   NOT NULL,
    SeqNo         INT            NOT NULL,              -- the counter value (or the digits of a typed number): the order
    PeriodKey     VARCHAR(7)     NOT NULL,              -- the counter period: 2026-27, 2026-12 or ALL
    VoucherDate   DATE           NOT NULL,
    Reference     NVARCHAR(50)   NULL,
    Narration     NVARCHAR(500)  NULL,
    Amount        DECIMAL(18,2)  NOT NULL,              -- total debit
    Status        TINYINT        NOT NULL CONSTRAINT DF_fin_Voucher_Status DEFAULT (1),   -- 1 Saved, 2 Pending approval (later), 3 Cancelled
    CancelReason  NVARCHAR(200)  NULL,
    CancelledBy   INT            NULL,
    CancelledAt   DATETIME2(0)   NULL,
    Version       INT            NOT NULL CONSTRAINT DF_fin_Voucher_Version DEFAULT (1),
    CreatedBy     INT            NULL,
    CreatedAt     DATETIME2(0)   NOT NULL CONSTRAINT DF_fin_Voucher_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy    INT            NULL,
    ModifiedAt    DATETIME2(0)   NULL,
    RowVer        ROWVERSION     NOT NULL,
    CONSTRAINT UX_fin_Voucher_No UNIQUE (CompanyId, SeriesId, VoucherNo),
    CONSTRAINT CK_fin_Voucher_Status CHECK (Status IN (1, 2, 3)),
    CONSTRAINT CK_fin_Voucher_Amount CHECK (Amount >= 0)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Voucher_Order' AND object_id = OBJECT_ID('fin.Voucher'))
    CREATE INDEX IX_fin_Voucher_Order ON fin.Voucher (CompanyId, VoucherTypeId, LocationId, SeriesId, SeqNo) INCLUDE (VoucherNo, VoucherDate, Status);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Voucher_Date' AND object_id = OBJECT_ID('fin.Voucher'))
    CREATE INDEX IX_fin_Voucher_Date ON fin.Voucher (CompanyId, LocationId, VoucherDate) INCLUDE (VoucherTypeId, Status, Amount);
GO

IF OBJECT_ID('fin.VoucherLedgerEntry') IS NULL
CREATE TABLE fin.VoucherLedgerEntry
(
    EntryId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_VoucherLedgerEntry PRIMARY KEY,
    VoucherId     INT            NOT NULL CONSTRAINT FK_fin_VoucherLedgerEntry_Voucher REFERENCES fin.Voucher (VoucherId),
    CompanyId     INT            NOT NULL,
    LineNum        SMALLINT       NOT NULL,
    LedgerId      INT            NOT NULL CONSTRAINT FK_fin_VoucherLedgerEntry_Ledger REFERENCES fin.Ledger (LedgerId),
    DrCr          CHAR(1)        NOT NULL,
    Amount        DECIMAL(18,2)  NOT NULL,
    CostCentreId  INT            NULL,
    FinProjectId  INT            NULL,
    LineNarration NVARCHAR(200)  NULL,
    CONSTRAINT CK_fin_VoucherLedgerEntry_DrCr CHECK (DrCr IN ('D', 'C')),
    CONSTRAINT CK_fin_VoucherLedgerEntry_Amount CHECK (Amount > 0)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_VoucherLedgerEntry_Voucher' AND object_id = OBJECT_ID('fin.VoucherLedgerEntry'))
    CREATE INDEX IX_fin_VoucherLedgerEntry_Voucher ON fin.VoucherLedgerEntry (VoucherId, LineNum);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_VoucherLedgerEntry_Ledger' AND object_id = OBJECT_ID('fin.VoucherLedgerEntry'))
    CREATE INDEX IX_fin_VoucherLedgerEntry_Ledger ON fin.VoucherLedgerEntry (CompanyId, LedgerId) INCLUDE (VoucherId);
GO

IF OBJECT_ID('fin.Posting') IS NULL
CREATE TABLE fin.Posting
(
    PostingId    BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_Posting PRIMARY KEY,
    CompanyId    INT            NOT NULL,
    LocationId   INT            NOT NULL,
    VoucherId    INT            NOT NULL CONSTRAINT FK_fin_Posting_Voucher REFERENCES fin.Voucher (VoucherId),
    LedgerId     INT            NOT NULL,
    PostDate     DATE           NOT NULL,
    Debit        DECIMAL(18,2)  NOT NULL,
    Credit       DECIMAL(18,2)  NOT NULL,
    CostCentreId INT            NULL,
    FinProjectId INT            NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Posting_Ledger' AND object_id = OBJECT_ID('fin.Posting'))
    CREATE INDEX IX_fin_Posting_Ledger ON fin.Posting (CompanyId, LedgerId, LocationId, PostDate) INCLUDE (Debit, Credit, VoucherId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Posting_Voucher' AND object_id = OBJECT_ID('fin.Posting'))
    CREATE INDEX IX_fin_Posting_Voucher ON fin.Posting (VoucherId);
GO

IF OBJECT_ID('fin.LedgerMonthBalance') IS NULL
CREATE TABLE fin.LedgerMonthBalance
(
    CompanyId  INT            NOT NULL,
    LocationId INT            NOT NULL,
    LedgerId   INT            NOT NULL,
    Ym         INT            NOT NULL,                 -- 202612
    Debit      DECIMAL(18,2)  NOT NULL,
    Credit     DECIMAL(18,2)  NOT NULL,
    CONSTRAINT PK_fin_LedgerMonthBalance PRIMARY KEY (CompanyId, LocationId, LedgerId, Ym)
);
GO

IF OBJECT_ID('fin.VoucherAudit') IS NULL
CREATE TABLE fin.VoucherAudit
(
    AuditId    BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_VoucherAudit PRIMARY KEY,
    CompanyId  INT            NOT NULL,
    VoucherId  INT            NOT NULL CONSTRAINT FK_fin_VoucherAudit_Voucher REFERENCES fin.Voucher (VoucherId),
    Version    INT            NOT NULL,
    Action     CHAR(1)        NOT NULL,                 -- C created, U changed, X cancelled
    Snapshot   NVARCHAR(MAX)  NOT NULL,                 -- header and lines as JSON
    ChangedBy  INT            NULL,
    ChangedAt  DATETIME2(0)   NOT NULL CONSTRAINT DF_fin_VoucherAudit_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    Ip         VARCHAR(45)    NULL,
    CONSTRAINT CK_fin_VoucherAudit_Action CHECK (Action IN ('C', 'U', 'X'))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_VoucherAudit_Voucher' AND object_id = OBJECT_ID('fin.VoucherAudit'))
    CREATE INDEX IX_fin_VoucherAudit_Voucher ON fin.VoucherAudit (VoucherId, Version);
GO

/* -----------------------------------------------------------------------------
   2. What a new voucher starts with: the series of the type at the branch (and the user's
      default), their counters, the books start and the last date this user used.
      The API makes the next number from these (FinanceRules.FormatNumber).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Voucher_NewInfo
    @CompanyId     INT,
    @LocationId    INT,
    @VoucherTypeId SMALLINT,
    @UserId        INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT s.SeriesId, s.Name, s.PrefixText, s.SuffixText, s.Separator, s.IncludeBranch, l.LocationCode AS BranchCode,
           s.FyFormat, s.IncludeMonth, s.PartOrder, s.Digits, s.StartNo, s.RestartOn, s.Method, s.IsDefault,
           CAST(CASE WHEN d.SeriesId IS NOT NULL THEN 1 ELSE 0 END AS BIT) AS IsUserDefault
    FROM fin.VoucherSeries s
    JOIN dbo.Locations l ON l.LocationId = s.LocationId
    LEFT JOIN fin.UserSeriesDefault d ON d.CompanyId = @CompanyId AND d.UserId = @UserId AND d.VoucherTypeId = @VoucherTypeId
                                     AND d.LocationId = @LocationId AND d.SeriesId = s.SeriesId
    WHERE s.CompanyId = @CompanyId AND s.VoucherTypeId = @VoucherTypeId AND s.LocationId = @LocationId AND s.IsActive = 1
    ORDER BY s.IsDefault DESC, s.Name;

    SELECT c.SeriesId, c.PeriodKey, c.LastNo
    FROM fin.SeriesCounter c
    JOIN fin.VoucherSeries s ON s.SeriesId = c.SeriesId
    WHERE s.CompanyId = @CompanyId AND s.VoucherTypeId = @VoucherTypeId AND s.LocationId = @LocationId;

    SELECT TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting
                            WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE) AS BooksStart,
           (SELECT TOP (1) SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Voucher.DateDefault') AS DateDefault,
           (SELECT TOP (1) v.VoucherDate FROM fin.Voucher v
            WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = @VoucherTypeId AND v.CreatedBy = @UserId
            ORDER BY v.VoucherId DESC) AS LastDate;
END
GO

/* -----------------------------------------------------------------------------
   3. Save (create or change) in one transaction.
      @Lines: JSON [{ "ledgerId", "drCr" ("D"/"C"), "amount", "costCentreId", "finProjectId", "lineNarration" }]
      @Template: the number with {N} where the counter goes (made by the API from the series),
      @PeriodKey: the counter period of the date. @ManualNo: a typed number (Manual, or
      Automatic + override). A change keeps the number, the type and the series.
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

    -- the lines
    DECLARE @l TABLE (LineNum SMALLINT IDENTITY(1,1), LedgerId INT, DrCr CHAR(1), Amount DECIMAL(18,2), CostCentreId INT NULL,
                      FinProjectId INT NULL, LineNarration NVARCHAR(200) NULL, TrackBy TINYINT NULL, LedgerOk BIT NULL);
    BEGIN TRY
        INSERT INTO @l (LedgerId, DrCr, Amount, CostCentreId, FinProjectId, LineNarration)
        SELECT j.ledgerId, UPPER(j.drCr), j.amount, NULLIF(j.costCentreId, 0), NULLIF(j.finProjectId, 0), NULLIF(LTRIM(RTRIM(j.lineNarration)), N'')
        FROM OPENJSON(@Lines) a
        CROSS APPLY OPENJSON(a.value) WITH (ledgerId INT, drCr CHAR(1), amount DECIMAL(18,2), costCentreId INT, finProjectId INT, lineNarration NVARCHAR(200)) j
        ORDER BY CAST(a.[key] AS INT);
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success, N'The lines could not be read.' AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo; RETURN;
    END CATCH

    DECLARE @msg NVARCHAR(300);
    DECLARE @n INT = (SELECT COUNT(*) FROM @l);
    DECLARE @dr DECIMAL(18,2) = (SELECT ISNULL(SUM(Amount), 0) FROM @l WHERE DrCr = 'D');
    DECLARE @cr DECIMAL(18,2) = (SELECT ISNULL(SUM(Amount), 0) FROM @l WHERE DrCr = 'C');

    IF @n < 2 SET @msg = N'Enter at least two lines.';
    ELSE IF @n > 100 SET @msg = N'A voucher has at most 100 lines.';
    ELSE IF EXISTS (SELECT 1 FROM @l WHERE DrCr NOT IN ('D', 'C') OR DrCr IS NULL) SET @msg = N'Every line must be Dr or Cr.';
    ELSE IF EXISTS (SELECT 1 FROM @l WHERE Amount IS NULL OR Amount <= 0) SET @msg = N'Every line needs an amount above zero.';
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
    UPDATE x SET TrackBy = l.TrackBy, LedgerOk = CASE WHEN l.IsActive = 1 OR x.LedgerId IN (SELECT LedgerId FROM @old) THEN 1 ELSE 0 END
    FROM @l x JOIN fin.Ledger l ON l.LedgerId = x.LedgerId AND l.CompanyId = @CompanyId;
    -- a project brings its cost centre
    UPDATE x SET CostCentreId = p.CostCentreId
    FROM @l x JOIN fin.Project p ON p.FinProjectId = x.FinProjectId AND p.CompanyId = @CompanyId
    WHERE x.TrackBy = 2;
    UPDATE @l SET CostCentreId = NULL, FinProjectId = NULL WHERE TrackBy = 0;
    UPDATE @l SET FinProjectId = NULL WHERE TrackBy = 1;

    DECLARE @bad INT;
    SELECT TOP (1) @bad = LineNum FROM @l WHERE TrackBy IS NULL ORDER BY LineNum;
    IF @bad IS NOT NULL SET @msg = N'Line ' + CAST(@bad AS NVARCHAR) + N': choose a ledger.';
    ELSE
    BEGIN
        SELECT TOP (1) @bad = LineNum FROM @l WHERE LedgerOk = 0 ORDER BY LineNum;
        IF @bad IS NOT NULL SET @msg = N'Line ' + CAST(@bad AS NVARCHAR) + N': the ledger is inactive.';
    END
    IF @msg IS NULL
    BEGIN
        SELECT TOP (1) @bad = x.LineNum FROM @l x
        WHERE x.TrackBy = 1 AND NOT EXISTS (SELECT 1 FROM fin.CostCentre c WHERE c.CostCentreId = x.CostCentreId AND c.CompanyId = @CompanyId
                                                                            AND c.LocationId = @LocationId AND c.IsActive = 1)
        ORDER BY x.LineNum;
        IF @bad IS NOT NULL SET @msg = N'Line ' + CAST(@bad AS NVARCHAR) + N': choose a cost centre of this branch.';
    END
    IF @msg IS NULL
    BEGIN
        SELECT TOP (1) @bad = x.LineNum FROM @l x
        WHERE x.TrackBy = 2 AND NOT EXISTS (SELECT 1 FROM fin.Project p WHERE p.FinProjectId = x.FinProjectId AND p.CompanyId = @CompanyId
                                                                         AND p.LocationId = @LocationId AND p.IsActive = 1 AND p.Status = 1)
        ORDER BY x.LineNum;
        IF @bad IS NOT NULL SET @msg = N'Line ' + CAST(@bad AS NVARCHAR) + N': choose an open project of this branch.';
    END
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo; RETURN; END

    BEGIN TRANSACTION;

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
        SET @ver = @ver + 1;
        UPDATE fin.Voucher
        SET VoucherDate = @VoucherDate, Reference = @Reference, Narration = @Narration, Amount = @dr, Version = @ver,
            ModifiedBy = @UserId, ModifiedAt = @now
        WHERE VoucherId = @VoucherId;
    END

    INSERT INTO fin.VoucherLedgerEntry (VoucherId, CompanyId, LineNum, LedgerId, DrCr, Amount, CostCentreId, FinProjectId, LineNarration)
    SELECT @VoucherId, @CompanyId, LineNum, LedgerId, DrCr, Amount, CostCentreId, FinProjectId, LineNarration FROM @l ORDER BY LineNum;

    -- the postings: for Journal one per line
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
                           c.Name AS costCentre, p.Name AS project, e.LineNarration AS lineNarration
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
   4. Cancel: the number stays, the amounts stop counting (postings and month balances out).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Voucher_Cancel
    @CompanyId  INT,
    @LocationId INT,
    @VoucherId  INT,
    @Version    BIGINT = NULL,
    @Reason     NVARCHAR(200),
    @UserId     INT,
    @Ip         VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Reason = NULLIF(LTRIM(RTRIM(@Reason)), N'');
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @no NVARCHAR(30), @status TINYINT, @loc INT, @row BIGINT, @ver INT, @by NVARCHAR(150), @at DATETIME2(0), @msg NVARCHAR(300);
    SELECT @no = v.VoucherNo, @status = v.Status, @loc = v.LocationId, @row = CONVERT(BIGINT, v.RowVer), @ver = v.Version,
           @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt)
    FROM fin.Voucher v LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;

    IF @no IS NULL SET @msg = N'Voucher not found.';
    ELSE IF @loc <> @LocationId SET @msg = N'This voucher belongs to another branch. Switch to that branch to cancel it.';
    ELSE IF @status = 3 SET @msg = N'This voucher is already cancelled.';
    ELSE IF @Reason IS NULL SET @msg = N'Type why the voucher is cancelled.';
    ELSE IF @Version IS NULL OR @Version <> @row
        SET @msg = N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.';
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id; RETURN; END

    BEGIN TRANSACTION;
    UPDATE b SET Debit = b.Debit - p.Debit, Credit = b.Credit - p.Credit
    FROM fin.LedgerMonthBalance b
    JOIN (SELECT LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate) AS Ym, SUM(Debit) AS Debit, SUM(Credit) AS Credit
          FROM fin.Posting WHERE VoucherId = @VoucherId GROUP BY LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate)) p
      ON p.LocationId = b.LocationId AND p.LedgerId = b.LedgerId AND p.Ym = b.Ym AND b.CompanyId = @CompanyId;
    DELETE FROM fin.Posting WHERE VoucherId = @VoucherId;
    SET @ver = @ver + 1;
    UPDATE fin.Voucher SET Status = 3, CancelReason = @Reason, CancelledBy = @UserId, CancelledAt = @now, Version = @ver,
                           ModifiedBy = @UserId, ModifiedAt = @now
    WHERE VoucherId = @VoucherId;
    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    VALUES (@CompanyId, @VoucherId, @ver, 'X', (SELECT @Reason AS reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId, @now, @Ip);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, @no + N' cancelled.' AS Message, @VoucherId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   5. One voucher: header, lines (with ledger, cost centre and project names), and the
      previous / next number of the same series and branch.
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
           CONVERT(BIGINT, v.RowVer) AS Version,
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
           e.CostCentreId, c.Name AS CostCentreName, e.FinProjectId, p.Name AS ProjectName, e.LineNarration
    FROM fin.VoucherLedgerEntry e
    JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    LEFT JOIN fin.CostCentre c ON c.CostCentreId = e.CostCentreId
    LEFT JOIN fin.Project p ON p.FinProjectId = e.FinProjectId
    WHERE e.VoucherId = @VoucherId AND e.CompanyId = @CompanyId
    ORDER BY e.LineNum;
END
GO

/* -----------------------------------------------------------------------------
   6. The list of one type at one branch: newest number first, 100 at a time.
      Find: number, reference, narration, line narration, ledger name, or an amount.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Voucher_List
    @CompanyId     INT,
    @LocationId    INT,
    @VoucherTypeId SMALLINT,
    @From          DATE = NULL,
    @To            DATE = NULL,
    @Search        NVARCHAR(100) = NULL,
    @Cancelled     BIT = 0,
    @Skip          INT = 0,
    @Take          INT = 100
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    IF @Take NOT BETWEEN 1 AND 1000 SET @Take = 100;
    IF @Skip < 0 SET @Skip = 0;
    DECLARE @amount DECIMAL(18,2) = TRY_CAST(REPLACE(@Search, N',', N'') AS DECIMAL(18,2));

    SELECT v.VoucherId, v.VoucherDate, v.VoucherNo, v.Reference, v.Narration, v.Amount, v.Status,
           (SELECT TOP (1) l.Name FROM fin.VoucherLedgerEntry e JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
            WHERE e.VoucherId = v.VoucherId AND e.DrCr = 'D' ORDER BY e.LineNum) AS FirstDebit,
           (SELECT TOP (1) l.Name FROM fin.VoucherLedgerEntry e JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
            WHERE e.VoucherId = v.VoucherId AND e.DrCr = 'C' ORDER BY e.LineNum) AS FirstCredit,
           (SELECT COUNT(*) FROM fin.VoucherLedgerEntry e WHERE e.VoucherId = v.VoucherId) AS LineCount
    FROM fin.Voucher v
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = @VoucherTypeId
      AND (@Cancelled = 1 OR v.Status <> 3)
      AND (@From IS NULL OR v.VoucherDate >= @From)
      AND (@To IS NULL OR v.VoucherDate <= @To)
      AND (@Search IS NULL
           OR v.VoucherNo LIKE N'%' + @Search + N'%' OR v.Reference LIKE N'%' + @Search + N'%' OR v.Narration LIKE N'%' + @Search + N'%'
           OR (@amount IS NOT NULL AND v.Amount = @amount)
           OR EXISTS (SELECT 1 FROM fin.VoucherLedgerEntry e JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
                      WHERE e.VoucherId = v.VoucherId
                        AND (l.Name LIKE N'%' + @Search + N'%' OR e.LineNarration LIKE N'%' + @Search + N'%' OR (@amount IS NOT NULL AND e.Amount = @amount))))
    ORDER BY v.SeqNo DESC, v.VoucherId DESC
    OFFSET @Skip ROWS FETCH NEXT @Take + 1 ROWS ONLY;
END
GO

/* the versions of a voucher, newest first */
CREATE OR ALTER PROCEDURE fin.sp_Voucher_History
    @CompanyId INT,
    @VoucherId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT a.AuditId, a.Version, a.Action, a.Snapshot, a.ChangedBy, u.FullName AS ChangedByName, a.ChangedAt, a.Ip
    FROM fin.VoucherAudit a
    LEFT JOIN dbo.Users u ON u.UserId = a.ChangedBy
    WHERE a.VoucherId = @VoucherId AND a.CompanyId = @CompanyId
    ORDER BY a.Version DESC;
END
GO

/* the last narrations of a type at a branch (offered as chips on a new voucher) */
CREATE OR ALTER PROCEDURE fin.sp_Voucher_Narrations
    @CompanyId     INT,
    @LocationId    INT,
    @VoucherTypeId SMALLINT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT TOP (5) n.Narration
    FROM (SELECT v.Narration, MAX(v.VoucherId) AS LastId
          FROM (SELECT TOP (200) Narration, VoucherId FROM fin.Voucher
                WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND VoucherTypeId = @VoucherTypeId AND Narration IS NOT NULL
                ORDER BY VoucherId DESC) v
          GROUP BY v.Narration) n
    ORDER BY n.LastId DESC;
END
GO

/* -----------------------------------------------------------------------------
   7. Balances. Dr is plus, Cr is minus. A ledger's balance at a branch: its opening there
      plus the month balances of the vouchers. @ExcludeVoucherId: the voucher being edited,
      so the screen can add the lines on screen instead.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Ledger_Balance
    @CompanyId        INT,
    @LocationId       INT,
    @LedgerId         INT,
    @ExcludeVoucherId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LedgerId, l.Name, g.Name AS GroupName, l.TrackBy, l.IsActive,
           ISNULL((SELECT CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END FROM fin.LedgerOpening o
                   WHERE o.LedgerId = l.LedgerId AND o.LocationId = @LocationId), 0)
         + ISNULL((SELECT SUM(b.Debit - b.Credit) FROM fin.LedgerMonthBalance b
                   WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.LedgerId = l.LedgerId), 0)
         - ISNULL((SELECT SUM(p.Debit - p.Credit) FROM fin.Posting p
                   WHERE p.VoucherId = @ExcludeVoucherId AND p.LedgerId = l.LedgerId AND p.CompanyId = @CompanyId), 0) AS Balance
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.LedgerId = @LedgerId AND l.CompanyId = @CompanyId;
END
GO

/* the ledger form's Balance card: balance per branch, and its last vouchers */
CREATE OR ALTER PROCEDURE fin.sp_Ledger_Activity
    @CompanyId INT,
    @LedgerId  INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT loc.LocationId, loc.LocationName,
           ISNULL(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END, 0) AS Opening,
           ISNULL(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END, 0) + ISNULL(m.Movement, 0) AS Balance
    FROM dbo.Locations loc
    LEFT JOIN fin.LedgerOpening o ON o.LedgerId = @LedgerId AND o.LocationId = loc.LocationId
    LEFT JOIN (SELECT LocationId, SUM(Debit - Credit) AS Movement FROM fin.LedgerMonthBalance
               WHERE CompanyId = @CompanyId AND LedgerId = @LedgerId GROUP BY LocationId) m ON m.LocationId = loc.LocationId
    WHERE loc.CompanyId = @CompanyId AND (loc.IsActive = 1 OR o.LedgerId IS NOT NULL OR m.LocationId IS NOT NULL)
    ORDER BY loc.IsHeadOffice DESC, loc.LocationName;

    SELECT TOP (5) v.VoucherId, v.VoucherTypeId, t.Name AS VoucherTypeName, v.VoucherNo, v.VoucherDate, loc.LocationName,
           SUM(p.Debit) AS Debit, SUM(p.Credit) AS Credit
    FROM fin.Posting p
    JOIN fin.Voucher v ON v.VoucherId = p.VoucherId
    JOIN fin.VoucherType t ON t.VoucherTypeId = v.VoucherTypeId
    JOIN dbo.Locations loc ON loc.LocationId = v.LocationId
    WHERE p.CompanyId = @CompanyId AND p.LedgerId = @LedgerId
    GROUP BY v.VoucherId, v.VoucherTypeId, t.Name, v.VoucherNo, v.VoucherDate, loc.LocationName
    ORDER BY v.VoucherDate DESC, v.VoucherId DESC;
END
GO

/* -----------------------------------------------------------------------------
   8. The ledger list again (script 71's): the balance now counts the vouchers.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Ledger_List
    @CompanyId  INT,
    @Search     NVARCHAR(100) = NULL,
    @GroupId    INT = NULL,                 -- this group and its sub-groups
    @Filter     VARCHAR(10) = NULL,         -- party, bank, tax, income, expense
    @Inactive   BIT = 0,                    -- 1: the inactive ones too
    @AfterName  NVARCHAR(150) = NULL,
    @Take       INT = 200
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    IF @Take NOT BETWEEN 1 AND 1000 SET @Take = 200;

    DECLARE @groups TABLE (GroupId INT PRIMARY KEY);
    IF @GroupId IS NOT NULL
    BEGIN
        ;WITH d AS (SELECT GroupId FROM fin.AccountGroup WHERE GroupId = @GroupId AND CompanyId = @CompanyId
                    UNION ALL
                    SELECT c.GroupId FROM fin.AccountGroup c JOIN d ON c.ParentGroupId = d.GroupId)
        INSERT INTO @groups SELECT GroupId FROM d;
    END

    SELECT TOP (@Take)
           l.LedgerId, l.Name, l.Alias, l.GroupId, g.Name AS GroupName, g.LedgerKind, g.Nature, l.PartyRole, l.GSTIN, l.Mobile,
           l.TaxType, l.TaxSide, l.TaxRate, l.IsSystem, l.IsActive, l.TrackBy,
           ISNULL((SELECT SUM(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END)
                   FROM fin.LedgerOpening o WHERE o.LedgerId = l.LedgerId), 0)
         + ISNULL((SELECT SUM(b.Debit - b.Credit) FROM fin.LedgerMonthBalance b
                   WHERE b.CompanyId = @CompanyId AND b.LedgerId = l.LedgerId), 0) AS Balance
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.CompanyId = @CompanyId
      AND (@Inactive = 1 OR l.IsActive = 1)
      AND (@AfterName IS NULL OR l.Name > @AfterName)
      AND (@GroupId IS NULL OR l.GroupId IN (SELECT GroupId FROM @groups))
      AND (@Filter IS NULL
           OR (@Filter = 'party'   AND g.LedgerKind = 1)
           OR (@Filter = 'bank'    AND g.LedgerKind IN (2, 3))
           OR (@Filter = 'tax'     AND g.LedgerKind = 4)
           OR (@Filter = 'income'  AND g.Nature = 3)
           OR (@Filter = 'expense' AND g.Nature = 4))
      AND (@Search IS NULL OR l.Name LIKE N'%' + @Search + N'%' OR l.Alias LIKE N'%' + @Search + N'%'
           OR l.GSTIN LIKE @Search + N'%' OR l.Mobile LIKE N'%' + @Search + N'%'
           OR EXISTS (SELECT 1 FROM fin.CustomFieldValue v JOIN fin.CustomField f ON f.CustomFieldId = v.CustomFieldId
                      WHERE v.RecordId = l.LedgerId AND v.CompanyId = @CompanyId AND f.Entity = 'Ledger' AND f.IsActive = 1
                        AND v.Value LIKE N'%' + @Search + N'%'))
    ORDER BY l.Name;
END
GO

/* -----------------------------------------------------------------------------
   9. A customer's Finance tab again (script 66's): the balance now counts the vouchers.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_CustomerLedger_Get
    @CompanyId  INT,
    @CustomerId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @LedgerId INT = (SELECT LedgerId FROM fin.Ledger WHERE CompanyId = @CompanyId AND CustomerId = @CustomerId);

    SELECT l.LedgerId, l.Name, g.Name AS GroupName, l.PartyRole, l.IsBillWise, l.CreditDays, l.CreditLimit, l.CreditLimitMode, l.IsActive,
           ISNULL((SELECT SUM(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END) FROM fin.LedgerOpening o WHERE o.LedgerId = l.LedgerId), 0)
         + ISNULL((SELECT SUM(b.Debit - b.Credit) FROM fin.LedgerMonthBalance b WHERE b.CompanyId = @CompanyId AND b.LedgerId = l.LedgerId), 0) AS Balance
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.LedgerId = @LedgerId;

    SELECT loc.LocationId, loc.LocationName,
           ISNULL(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END, 0) AS Opening,
           ISNULL(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END, 0) + ISNULL(m.Movement, 0) AS Balance
    FROM dbo.Locations loc
    LEFT JOIN fin.LedgerOpening o ON o.LedgerId = @LedgerId AND o.LocationId = loc.LocationId
    LEFT JOIN (SELECT LocationId, SUM(Debit - Credit) AS Movement FROM fin.LedgerMonthBalance
               WHERE CompanyId = @CompanyId AND LedgerId = @LedgerId GROUP BY LocationId) m ON m.LocationId = loc.LocationId
    WHERE loc.CompanyId = @CompanyId AND @LedgerId IS NOT NULL AND (o.LedgerId IS NOT NULL OR m.LocationId IS NOT NULL)
    ORDER BY loc.IsHeadOffice DESC, loc.LocationName;
END
GO

SET NOEXEC OFF;
GO
