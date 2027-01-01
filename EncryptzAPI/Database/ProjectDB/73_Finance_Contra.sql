/* =============================================================================
   ProjectDB (company database) · 73 · Finance: Contra and the instrument of a bank line (page 10)
   -----------------------------------------------------------------------------
     fin.VoucherLedgerEntry  three new columns (NULL on every existing line):
                             InstrumentType (1 Cheque, 2 NEFT, 3 RTGS, 4 IMPS, 5 UPI, 9 Other),
                             InstrumentNo (cheque number or UTR), InstrumentDate
     fin.sp_Voucher_Save     again (script 72's): the instrument per line, only on a bank
                             ledger; a Contra (type 6) takes only cash and bank ledgers
     fin.sp_Voucher_Get      again: the instrument and the ledger kind of each line
     fin.sp_Voucher_List     again: Find also matches the cheque number / UTR
     A change to these procedures is made here from now on.

   Runs AFTER 72. Run in EACH company database (select it in SSMS first; no USE on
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
ELSE IF OBJECT_ID('fin.VoucherLedgerEntry') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 72 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The instrument of a bank line
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('fin.VoucherLedgerEntry', 'InstrumentType') IS NULL
    ALTER TABLE fin.VoucherLedgerEntry ADD InstrumentType TINYINT NULL;
IF COL_LENGTH('fin.VoucherLedgerEntry', 'InstrumentNo') IS NULL
    ALTER TABLE fin.VoucherLedgerEntry ADD InstrumentNo NVARCHAR(30) NULL;
IF COL_LENGTH('fin.VoucherLedgerEntry', 'InstrumentDate') IS NULL
    ALTER TABLE fin.VoucherLedgerEntry ADD InstrumentDate DATE NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_VoucherLedgerEntry_Instrument' AND object_id = OBJECT_ID('fin.VoucherLedgerEntry'))
    CREATE INDEX IX_fin_VoucherLedgerEntry_Instrument ON fin.VoucherLedgerEntry (CompanyId, InstrumentNo) INCLUDE (VoucherId) WHERE InstrumentNo IS NOT NULL;
GO

/* -----------------------------------------------------------------------------
   2. Save: script 72's, plus the instrument per line and the Contra ledger rule.
      @Lines: JSON [{ "ledgerId", "drCr", "amount", "costCentreId", "finProjectId", "lineNarration",
                      "instrumentType", "instrumentNo", "instrumentDate" }]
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
                      FinProjectId INT NULL, LineNarration NVARCHAR(200) NULL, TrackBy TINYINT NULL, LedgerOk BIT NULL,
                      InstrumentType TINYINT NULL, InstrumentNo NVARCHAR(30) NULL, InstrumentDate DATE NULL, LedgerKind TINYINT NULL, LedgerName NVARCHAR(150) NULL);
    BEGIN TRY
        INSERT INTO @l (LedgerId, DrCr, Amount, CostCentreId, FinProjectId, LineNarration, InstrumentType, InstrumentNo, InstrumentDate)
        SELECT j.ledgerId, UPPER(j.drCr), j.amount, NULLIF(j.costCentreId, 0), NULLIF(j.finProjectId, 0), NULLIF(LTRIM(RTRIM(j.lineNarration)), N''),
               NULLIF(j.instrumentType, 0), NULLIF(LTRIM(RTRIM(j.instrumentNo)), N''), j.instrumentDate
        FROM OPENJSON(@Lines) a
        CROSS APPLY OPENJSON(a.value) WITH (ledgerId INT, drCr CHAR(1), amount DECIMAL(18,2), costCentreId INT, finProjectId INT, lineNarration NVARCHAR(200),
                                            instrumentType TINYINT, instrumentNo NVARCHAR(30), instrumentDate DATE) j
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
                 LedgerKind = (SELECT g.LedgerKind FROM fin.AccountGroup g WHERE g.GroupId = l.GroupId), LedgerName = l.Name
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
    -- Contra (type 6) moves money between cash and bank ledgers only (ledger kind 2 bank, 3 cash)
    IF @msg IS NULL AND @VoucherTypeId = 6
    BEGIN
        DECLARE @badName NVARCHAR(150);
        SELECT TOP (1) @badName = LedgerName FROM @l WHERE LedgerKind NOT IN (2, 3) ORDER BY LineNum;
        IF @badName IS NOT NULL SET @msg = N'Contra takes only cash and bank ledgers. Use Journal, Payment or Receipt for ' + @badName + N'.';
    END
    -- an instrument (cheque, NEFT …) belongs to a bank line only; its date starts as the voucher date
    IF @msg IS NULL
    BEGIN
        SELECT TOP (1) @bad = LineNum FROM @l WHERE LedgerKind <> 2 AND (InstrumentType IS NOT NULL OR InstrumentNo IS NOT NULL) ORDER BY LineNum;
        IF @bad IS NOT NULL SET @msg = N'Line ' + CAST(@bad AS NVARCHAR) + N': a cheque or transfer goes on a bank ledger only.';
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

    INSERT INTO fin.VoucherLedgerEntry (VoucherId, CompanyId, LineNum, LedgerId, DrCr, Amount, CostCentreId, FinProjectId, LineNarration,
                                        InstrumentType, InstrumentNo, InstrumentDate)
    SELECT @VoucherId, @CompanyId, LineNum, LedgerId, DrCr, Amount, CostCentreId, FinProjectId, LineNarration,
           InstrumentType, InstrumentNo, InstrumentDate FROM @l ORDER BY LineNum;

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
                           c.Name AS costCentre, p.Name AS project, e.LineNarration AS lineNarration,
                           CASE e.InstrumentType WHEN 1 THEN 'Cheque' WHEN 2 THEN 'NEFT' WHEN 3 THEN 'RTGS' WHEN 4 THEN 'IMPS' WHEN 5 THEN 'UPI' WHEN 9 THEN 'Other' END AS instrument,
                           e.InstrumentNo AS instrumentNo, CONVERT(CHAR(10), e.InstrumentDate, 23) AS instrumentDate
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
   3. One voucher: script 72's, plus the instrument and the ledger kind of each line.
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
           e.CostCentreId, c.Name AS CostCentreName, e.FinProjectId, p.Name AS ProjectName, e.LineNarration,
           g.LedgerKind, e.InstrumentType, e.InstrumentNo, e.InstrumentDate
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
   4. The list: script 72's, Find also matches the cheque number / UTR.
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
                        AND (l.Name LIKE N'%' + @Search + N'%' OR e.LineNarration LIKE N'%' + @Search + N'%' OR e.InstrumentNo LIKE N'%' + @Search + N'%' OR (@amount IS NOT NULL AND e.Amount = @amount))))
    ORDER BY v.SeqNo DESC, v.VoucherId DESC
    OFFSET @Skip ROWS FETCH NEXT @Take + 1 ROWS ONLY;
END
GO

SET NOEXEC OFF;
GO
