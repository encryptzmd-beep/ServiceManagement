/* =============================================================================
   ProjectDB · 106 · Finance › Inventory › Stock Journal (page 41)

   Goods used and goods made from them (voucher type 13, series SJ): what is used goes out of one godown, what is made comes
   into one. The made goods cost what was used plus the extra costs typed (labour, freight); a by-product takes the cost typed
   for it and the rest is shared over the other made items by quantity. Only used (own use, wastage, free sample) and only made
   (with a typed cost) can be saved too. Nothing is posted to the ledgers.

   ADDS
     fin.StockJournal / fin.StockJournalLine / fin.StockJournalSerial / fin.StockJournalExtra
     fin.fn_StockJournalPurpose / fn_StockJournalMade / fn_StockJournalInValue
     fin.sp_StockJournal_Items / _Save / _Get / _List / _Cancel
     fin.sp_StockCost_Load     again (script 102's): a made item comes in at what was used for it
     fin.sp_StockCost_Apply    again (script 102's): when the cost of a used item changes, what was made from it is costed again
     fin.sp_StockItemLedger    again (script 105's): a stock journal says made or used

   Runs AFTER 105. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in
   Users & Roles (MainDB 128).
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
ELSE IF OBJECT_ID('fin.GodownTransfer') IS NULL OR OBJECT_ID('fin.sp_StockCost_Apply') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no godown transfer yet. Run script 105 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The journals: what fin.Voucher has no place for, the lines of both sides and the extra costs (kept when cancelled)
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.StockJournal') IS NULL
CREATE TABLE fin.StockJournal
(
    VoucherId    INT           NOT NULL CONSTRAINT PK_fin_StockJournal PRIMARY KEY CONSTRAINT FK_fin_StockJournal_Voucher REFERENCES fin.Voucher (VoucherId),
    CompanyId    INT           NOT NULL,
    ProjectId    INT           NOT NULL CONSTRAINT DF_fin_StockJournal_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId   INT           NOT NULL,                 -- the branch
    FromGodownId INT           NULL CONSTRAINT FK_fin_StockJournal_From REFERENCES fin.Godown (GodownId),   -- the used goods leave it
    ToGodownId   INT           NULL CONSTRAINT FK_fin_StockJournal_To REFERENCES fin.Godown (GodownId),     -- the made goods go into it
    Purpose      TINYINT       NULL,                     -- nothing made: 1 Own use, 2 Wastage, 3 Free sample, 4 Other
    DoneBy       NVARCHAR(100) NULL,
    CONSTRAINT CK_fin_StockJournal_Purpose CHECK (Purpose IS NULL OR Purpose BETWEEN 1 AND 4)
);
GO
IF OBJECT_ID('fin.StockJournalLine') IS NULL
CREATE TABLE fin.StockJournalLine
(
    StockJournalLineId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_StockJournalLine PRIMARY KEY,
    VoucherId    INT            NOT NULL CONSTRAINT FK_fin_StockJournalLine_Journal REFERENCES fin.StockJournal (VoucherId) ON DELETE CASCADE,
    CompanyId    INT            NOT NULL,
    Side         TINYINT        NOT NULL,                -- 1 used, 2 made
    LineNum      INT            NOT NULL,                -- over both sides: the line of its stock movement too (fin.StockMove.SourceLine)
    ItemId       INT            NOT NULL CONSTRAINT FK_fin_StockJournalLine_Item REFERENCES fin.Item (ItemId),
    BatchNo      NVARCHAR(40)   NULL,
    BatchKey     AS (ISNULL(BatchNo, N'')) PERSISTED,
    ExpiryDate   DATE           NULL,
    Qty          DECIMAL(18,4)  NOT NULL,                -- base unit
    TypedRate    DECIMAL(18,4)  NULL,                    -- a made item: the cost of one as typed; NULL = worked out from what was used
    CONSTRAINT UX_fin_StockJournalLine_Line UNIQUE (VoucherId, LineNum),
    CONSTRAINT UX_fin_StockJournalLine_Item UNIQUE (VoucherId, ItemId, BatchKey),
    CONSTRAINT CK_fin_StockJournalLine_Side CHECK (Side IN (1, 2)),
    CONSTRAINT CK_fin_StockJournalLine_Qty CHECK (Qty > 0),
    CONSTRAINT CK_fin_StockJournalLine_Rate CHECK (TypedRate IS NULL OR (Side = 2 AND TypedRate >= 0))
);
GO
IF OBJECT_ID('fin.StockJournalSerial') IS NULL
CREATE TABLE fin.StockJournalSerial
(
    StockJournalLineId INT NOT NULL CONSTRAINT FK_fin_StockJournalSerial_Line REFERENCES fin.StockJournalLine (StockJournalLineId) ON DELETE CASCADE,
    SerialNo     NVARCHAR(60)   NOT NULL,
    CompanyId    INT            NOT NULL,
    CONSTRAINT PK_fin_StockJournalSerial PRIMARY KEY (StockJournalLineId, SerialNo)
);
GO
IF OBJECT_ID('fin.StockJournalExtra') IS NULL
CREATE TABLE fin.StockJournalExtra
(
    VoucherId    INT            NOT NULL CONSTRAINT FK_fin_StockJournalExtra_Journal REFERENCES fin.StockJournal (VoucherId) ON DELETE CASCADE,
    LineNum      INT            NOT NULL,
    CompanyId    INT            NOT NULL,
    Name         NVARCHAR(100)  NOT NULL,
    Amount       DECIMAL(18,2)  NOT NULL,
    CONSTRAINT PK_fin_StockJournalExtra PRIMARY KEY (VoucherId, LineNum),
    CONSTRAINT CK_fin_StockJournalExtra_Amount CHECK (Amount > 0)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_StockJournalLine_Item' AND object_id = OBJECT_ID('fin.StockJournalLine'))
    CREATE INDEX IX_fin_StockJournalLine_Item ON fin.StockJournalLine (ItemId, Side) INCLUDE (VoucherId, LineNum, CompanyId, TypedRate);
GO

CREATE OR ALTER FUNCTION fin.fn_StockJournalPurpose (@Purpose TINYINT)
RETURNS NVARCHAR(20)
AS
BEGIN
    RETURN CASE @Purpose WHEN 1 THEN N'Own use' WHEN 2 THEN N'Wastage' WHEN 3 THEN N'Free sample' WHEN 4 THEN N'Other' END;
END
GO

/* -----------------------------------------------------------------------------
   2. What the made goods of a journal are worth: the typed cost, or their share (by quantity) of the used goods and the extra
      costs less what is typed. NULL while a used item still waits for its cost. The shares always add up to the whole.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_StockJournalMade (@CompanyId INT, @VoucherId INT)
RETURNS TABLE
AS
RETURN
    WITH l AS (
        SELECT LineNum, ItemId, Qty, TypedRate,
               SUM(CASE WHEN TypedRate IS NULL THEN Qty ELSE 0 END) OVER () AS AutoQty,
               SUM(CASE WHEN TypedRate IS NULL THEN Qty ELSE 0 END) OVER (ORDER BY LineNum ROWS UNBOUNDED PRECEDING) AS UpTo,
               SUM(CASE WHEN TypedRate IS NULL THEN 0 ELSE ROUND(Qty * TypedRate, 2) END) OVER () AS Typed
        FROM fin.StockJournalLine WHERE VoucherId = @VoucherId AND CompanyId = @CompanyId AND Side = 2),
    t AS (
        SELECT (SELECT ISNULL(SUM(m.Value), 0) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @VoucherId AND m.QtyOut > 0)
               + (SELECT ISNULL(SUM(e.Amount), 0) FROM fin.StockJournalExtra e WHERE e.VoucherId = @VoucherId AND e.CompanyId = @CompanyId) AS Whole,
               (SELECT COUNT(*) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @VoucherId AND m.QtyOut > 0 AND m.Value IS NULL) AS Waiting)
    SELECT l.LineNum, l.ItemId,
           CONVERT(DECIMAL(18,2), CASE WHEN l.TypedRate IS NOT NULL THEN ROUND(l.Qty * l.TypedRate, 2)
                                       WHEN t.Waiting > 0 THEN NULL
                                       WHEN t.Whole <= l.Typed THEN 0
                                       ELSE ROUND(CONVERT(DECIMAL(18,2), t.Whole - l.Typed) * CONVERT(DECIMAL(18,4), l.UpTo) / CONVERT(DECIMAL(18,4), l.AutoQty), 2)
                                          - ROUND(CONVERT(DECIMAL(18,2), t.Whole - l.Typed) * CONVERT(DECIMAL(18,4), l.UpTo - l.Qty) / CONVERT(DECIMAL(18,4), l.AutoQty), 2) END) AS Value
    FROM l CROSS JOIN t;
GO

/* What an item made at a branch should be worth now: part of the stamp of the costing, so that a cost worked out while a used item changed is not written */
CREATE OR ALTER FUNCTION fin.fn_StockJournalInValue (@CompanyId INT, @ItemId INT, @LocationId INT)
RETURNS TABLE
AS
RETURN
    SELECT CONVERT(DECIMAL(18,2), ISNULL(SUM(d.Value), 0)) AS Value
    FROM fin.StockJournalLine j
    JOIN fin.Voucher v ON v.VoucherId = j.VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.Status <> 3
    CROSS APPLY (SELECT f.Value FROM fin.fn_StockJournalMade(@CompanyId, j.VoucherId) f WHERE f.LineNum = j.LineNum) d
    WHERE j.ItemId = @ItemId AND j.Side = 2 AND j.CompanyId = @CompanyId;
GO

/* -----------------------------------------------------------------------------
   3. The goods that can be made: every active goods item that keeps stock
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockJournal_Items
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT i.ItemId, i.Name AS ItemName, i.Code AS ItemCode, i.Barcode, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals, i.TrackBatch, i.TrackSerial, i.TrackExpiry
    FROM fin.Item i JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    WHERE i.CompanyId = @CompanyId AND i.Kind = 1 AND i.MaintainStock = 1 AND i.IsActive = 1
    ORDER BY i.Name;
END
GO

/* -----------------------------------------------------------------------------
   4. Save a journal: the number on the first save, the lines, and the goods out of the one godown and into the other.
      @Used [{ itemId, batchNo, qty, serials }]   @Made [{ itemId, batchNo, expiryDate, qty, rate, serials }]   @Extras [{ name, amount }]
      Result: Success, Message, VoucherId, VoucherNo, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockJournal_Save
    @CompanyId    INT,
    @LocationId   INT,
    @VoucherId    INT = 0,
    @Version      INT = NULL,
    @VoucherDate  DATE,
    @FromGodownId INT = NULL,
    @ToGodownId   INT = NULL,
    @Purpose      TINYINT = NULL,
    @DoneBy       NVARCHAR(100) = NULL,
    @Note         NVARCHAR(200) = NULL,
    @Used         NVARCHAR(MAX),
    @Made         NVARCHAR(MAX),
    @Extras       NVARCHAR(MAX) = NULL,
    @SeriesId     INT = NULL,
    @PeriodKey    VARCHAR(7) = NULL,
    @Template     NVARCHAR(40) = NULL,
    @ManualNo     NVARCHAR(30) = NULL,
    @UserId       INT,
    @Ip           VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @type SMALLINT = 13, @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @msg NVARCHAR(400);
    SET @DoneBy = NULLIF(LTRIM(RTRIM(@DoneBy)), N'');
    SET @Note = NULLIF(LTRIM(RTRIM(@Note)), N'');
    SET @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N'');
    IF @VoucherId IS NULL SET @VoucherId = 0;

    CREATE TABLE #x (LineNum INT IDENTITY(1,1) PRIMARY KEY, Side TINYINT, ItemId INT, BatchNo NVARCHAR(40), BatchKey NVARCHAR(40), ExpiryDate DATE, Qty DECIMAL(18,4), TypedRate DECIMAL(18,4), Serials NVARCHAR(MAX),
                     UnitCost DECIMAL(18,6), Value DECIMAL(18,2));
    CREATE TABLE #s (LineNum INT, SerialNo NVARCHAR(60));
    DECLARE @e TABLE (LineNum INT IDENTITY(1,1) PRIMARY KEY, Name NVARCHAR(100), Amount DECIMAL(18,2));
    BEGIN TRY
        INSERT INTO #x (Side, ItemId, BatchNo, BatchKey, ExpiryDate, Qty, TypedRate, Serials)
        SELECT w.Side, j.itemId, NULLIF(LTRIM(RTRIM(j.batchNo)), N''), ISNULL(LTRIM(RTRIM(j.batchNo)), N''), CASE WHEN w.Side = 2 THEN j.expiryDate END, j.qty, CASE WHEN w.Side = 2 THEN j.rate END, ISNULL(j.serials, N'[]')
        FROM (VALUES (1, ISNULL(@Used, N'[]')), (2, ISNULL(@Made, N'[]'))) w (Side, Lines)
        CROSS APPLY OPENJSON(w.Lines) a
        CROSS APPLY OPENJSON(a.value) WITH (itemId INT, batchNo NVARCHAR(40), expiryDate DATE, qty DECIMAL(18,4), rate DECIMAL(18,4), serials NVARCHAR(MAX) AS JSON) j
        ORDER BY w.Side, CAST(a.[key] AS INT);
        INSERT INTO @e (Name, Amount)
        SELECT LTRIM(RTRIM(j.name)), j.amount
        FROM OPENJSON(ISNULL(@Extras, N'[]')) a CROSS APPLY OPENJSON(a.value) WITH (name NVARCHAR(100), amount DECIMAL(18,2)) j
        ORDER BY CAST(a.[key] AS INT);
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success, N'The lines could not be read.' AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END CATCH
    UPDATE x SET BatchNo = NULL, BatchKey = N'' FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE i.TrackBatch = 0;
    UPDATE x SET ExpiryDate = NULL FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE i.TrackBatch = 0 OR i.TrackExpiry = 0;
    INSERT INTO #s (LineNum, SerialNo)
    SELECT x.LineNum, LTRIM(RTRIM(f.value)) FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId AND i.TrackSerial = 1 CROSS APPLY OPENJSON(x.Serials) f WHERE LTRIM(RTRIM(f.value)) <> N'';

    DECLARE @hasUsed BIT = CASE WHEN EXISTS (SELECT 1 FROM #x WHERE Side = 1) THEN 1 ELSE 0 END, @hasMade BIT = CASE WHEN EXISTS (SELECT 1 FROM #x WHERE Side = 2) THEN 1 ELSE 0 END,
            @extra DECIMAL(18,2) = (SELECT ISNULL(SUM(Amount), 0) FROM @e);
    IF @hasUsed = 0 SET @FromGodownId = NULL;
    IF @hasMade = 0 SET @ToGodownId = NULL ELSE SET @Purpose = NULL;

    /* the saved copy */
    DECLARE @status TINYINT, @ver INT, @by NVARCHAR(150), @at DATETIME2(0), @no NVARCHAR(30), @oldDate DATE, @oldFrom INT, @oldTo INT;
    IF @VoucherId > 0
    BEGIN
        SELECT @status = v.Status, @ver = v.Version, @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt), @no = v.VoucherNo, @oldDate = v.VoucherDate, @oldFrom = t.FromGodownId, @oldTo = t.ToGodownId
        FROM fin.Voucher v JOIN fin.StockJournal t ON t.VoucherId = v.VoucherId LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
        WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = @type;
        SET @msg = CASE WHEN @status IS NULL THEN N'Stock journal not found in this branch.'
                        WHEN @status = 3 THEN N'A cancelled stock journal cannot be changed.'
                        WHEN @Version IS NULL OR @Version <> @ver THEN N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.' END;
    END

    DECLARE @booksStart DATE = TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting
                                WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE);
    DECLARE @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId);
    IF @msg IS NULL
        SET @msg = CASE
            WHEN @VoucherDate IS NULL THEN N'Enter the date.'
            WHEN @booksStart IS NOT NULL AND @VoucherDate < @booksStart THEN N'The date is before the books start (' + FORMAT(@booksStart, 'dd-MM-yyyy') + N').'
            WHEN @lock IS NOT NULL AND (@VoucherDate <= @lock OR @oldDate <= @lock)
                THEN N'Books are locked up to ' + FORMAT(@lock, 'dd-MM-yyyy') + N'. Choose a later date, or reopen the books for correction.'
            WHEN @VoucherDate > CAST(@now AS DATE) THEN N'Goods cannot be used or made on a future date.'
            WHEN NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId) THEN N'Choose a branch.'
            WHEN @hasUsed = 0 AND @hasMade = 0 THEN N'Add at least one item that is used or made.'
            WHEN @hasUsed = 1 AND NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @FromGodownId AND CompanyId = @CompanyId AND LocationId = @LocationId AND (IsActive = 1 OR GodownId = @oldFrom)) THEN N'Choose the godown the goods are used from.'
            WHEN @hasMade = 1 AND NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @ToGodownId AND CompanyId = @CompanyId AND LocationId = @LocationId AND (IsActive = 1 OR GodownId = @oldTo)) THEN N'Choose the godown the made goods go into.'
            WHEN EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId IN (@FromGodownId, @ToGodownId) AND Kind = 9) THEN N'In transit is used by branch transfers only.'
            WHEN EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId IN (@FromGodownId, @ToGodownId) AND Kind = 5) THEN N'What a job worker uses and makes is entered in Job Work, not in a stock journal.'
            WHEN @hasMade = 0 AND (@Purpose IS NULL OR @Purpose NOT BETWEEN 1 AND 4) THEN N'Nothing is made: choose what the goods are used for.'
            WHEN @hasMade = 0 AND @extra > 0 THEN N'Extra costs go into the goods made: add what was made.'
            WHEN EXISTS (SELECT 1 FROM @e WHERE ISNULL(Name, N'') = N'' OR ISNULL(Amount, 0) <= 0) THEN N'Type what each extra cost is for, and an amount above 0.'
        END;

    /* the lines */
    IF @msg IS NULL AND EXISTS (SELECT 1 FROM #x x WHERE NOT EXISTS (SELECT 1 FROM fin.Item i WHERE i.ItemId = x.ItemId AND i.CompanyId = @CompanyId)) SET @msg = N'Item not found.';
    IF @msg IS NULL
        SELECT TOP (1) @msg = i.Name + N' does not keep stock.' FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE i.Kind <> 1 OR i.MaintainStock = 0 ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = i.Name + N' is on both sides. An item is either used or made.'
        FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE x.Side = 2 AND EXISTS (SELECT 1 FROM #x o WHERE o.Side = 1 AND o.ItemId = x.ItemId) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = i.Name + CASE WHEN MAX(x.BatchKey) <> N'' THEN N' (batch ' + MAX(x.BatchKey) + N')' ELSE N'' END + N' is on two lines.'
        FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId GROUP BY x.ItemId, i.Name, x.BatchKey HAVING COUNT(*) > 1;
    IF @msg IS NULL
        SELECT TOP (1) @msg = CASE WHEN ISNULL(x.Qty, 0) <= 0 THEN N'Type the quantity of ' + i.Name + N'.'
                                   WHEN i.TrackBatch = 1 AND x.BatchNo IS NULL THEN CASE WHEN x.Side = 1 THEN N'Choose the batch of ' ELSE N'Type the batch of ' END + i.Name + N'.'
                                   WHEN x.Qty <> ROUND(x.Qty, u.Decimals) THEN N'The quantity of ' + i.Name + N' has too many decimals (' + u.Symbol + N' takes ' + CAST(u.Decimals AS NVARCHAR(2)) + N').'
                                   WHEN x.TypedRate < 0 THEN N'The cost of ' + i.Name + N' is 0 or more.'
                                   ELSE CASE WHEN x.Side = 1 THEN N'Tick' ELSE N'Type' END + N' one serial number for each piece of ' + i.Name + N'.' END
        FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
        WHERE ISNULL(x.Qty, 0) <= 0 OR (i.TrackBatch = 1 AND x.BatchNo IS NULL) OR x.Qty <> ROUND(x.Qty, u.Decimals) OR x.TypedRate < 0
           OR (i.TrackSerial = 1 AND x.Qty <> (SELECT COUNT(DISTINCT s.SerialNo) FROM #s s WHERE s.LineNum = x.LineNum))
        ORDER BY x.LineNum;
    IF @msg IS NULL AND @hasUsed = 0 AND @extra = 0
        SELECT TOP (1) @msg = N'Type the cost of ' + i.Name + N': nothing is used, so it cannot be worked out.' FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE x.Side = 2 AND x.TypedRate IS NULL ORDER BY x.LineNum;

    /* the number of a new one */
    DECLARE @method TINYINT, @startNo INT, @digits TINYINT;
    IF @msg IS NULL AND @VoucherId = 0
    BEGIN
        SELECT @method = Method, @startNo = StartNo, @digits = Digits
        FROM fin.VoucherSeries WHERE SeriesId = @SeriesId AND CompanyId = @CompanyId AND VoucherTypeId = @type AND LocationId = @LocationId AND IsActive = 1;
        SET @msg = CASE
            WHEN @method IS NULL THEN N'Choose a number series of this branch (Finance Settings ' + NCHAR(8250) + N' Numbering).'
            WHEN @method = 3 AND @ManualNo IS NULL THEN N'Type the number: this series is numbered by hand.'
            WHEN @method = 1 AND @ManualNo IS NOT NULL THEN N'This series numbers vouchers automatically.'
            WHEN @ManualNo IS NOT NULL AND EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @SeriesId AND VoucherNo = @ManualNo)
                THEN N'Number ' + @ManualNo + N' is already used in this series.'
        END;
    END
    IF @msg IS NOT NULL
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END

    BEGIN TRANSACTION;
    -- nobody else moves stock between here and the write
    DECLARE @res NVARCHAR(60) = N'fin.Stock.' + CONVERT(NVARCHAR(12), @CompanyId), @got INT;
    EXEC @got = sp_getapplock @Resource = @res, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
    IF @got < 0 THROW 51010, N'Stock is being saved by someone else. Try again.', 1;
    IF @VoucherId > 0 AND NOT EXISTS (SELECT 1 FROM fin.Voucher WITH (UPDLOCK, HOLDLOCK) WHERE VoucherId = @VoucherId AND Version = @Version AND Status <> 3)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Changed by someone else just now. Reload to see the latest.' AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END

    /* the expiry of a batch as it is in stock; what the used goods cost until the costing works it out, and with it the made goods */
    UPDATE x SET ExpiryDate = (SELECT MAX(m.ExpiryDate) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.ItemId = x.ItemId AND m.BatchKey = x.BatchKey)
    FROM #x x WHERE x.BatchKey <> N'' AND x.ExpiryDate IS NULL;
    UPDATE x SET UnitCost = c.UnitCost, Value = ROUND(x.Qty * c.UnitCost, 2) FROM #x x JOIN fin.fn_StockUnitCostOn(@CompanyId, @LocationId, @VoucherDate, NULLIF(@VoucherId, 0)) c ON c.ItemId = x.ItemId WHERE x.Side = 1;
    UPDATE #x SET Value = ROUND(Qty * TypedRate, 2) WHERE Side = 2 AND TypedRate IS NOT NULL;
    DECLARE @whole DECIMAL(18,2) = @extra + (SELECT ISNULL(SUM(Value), 0) FROM #x WHERE Side = 1), @typed DECIMAL(18,2) = (SELECT ISNULL(SUM(Value), 0) FROM #x WHERE Side = 2),
            @autoQty DECIMAL(18,4) = (SELECT SUM(Qty) FROM #x WHERE Side = 2 AND TypedRate IS NULL);
    IF @hasUsed = 1 AND @typed > @whole AND NOT EXISTS (SELECT 1 FROM #x WHERE Side = 1 AND ISNULL(UnitCost, 0) <= 0)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'The typed costs of the made items are more than the used goods and extra costs.' AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END
    UPDATE #x SET Value = ROUND(CASE WHEN @whole > @typed THEN @whole - @typed ELSE 0 END * Qty / @autoQty, 2) WHERE Side = 2 AND TypedRate IS NULL;

    DECLARE @seq INT, @first BIT = CASE WHEN @VoucherId = 0 THEN 1 ELSE 0 END;
    IF @first = 1
    BEGIN
        SET @ver = 1;
        IF @ManualNo IS NOT NULL
        BEGIN
            SET @no = @ManualNo;
            DECLARE @digitsAt INT = PATINDEX(N'%[^0-9]%', REVERSE(@ManualNo));
            SET @seq = ISNULL(TRY_CAST(RIGHT(@ManualNo, CASE WHEN @digitsAt = 0 THEN LEN(@ManualNo) ELSE @digitsAt - 1 END) AS INT), 0);
        END
        ELSE
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM fin.SeriesCounter WITH (UPDLOCK, HOLDLOCK) WHERE SeriesId = @SeriesId AND PeriodKey = @PeriodKey)
                INSERT INTO fin.SeriesCounter (SeriesId, PeriodKey, LastNo) VALUES (@SeriesId, @PeriodKey, @startNo - 1);
            UPDATE fin.SeriesCounter SET @seq = LastNo = LastNo + 1 WHERE SeriesId = @SeriesId AND PeriodKey = @PeriodKey;
            SET @no = REPLACE(@Template, N'{N}', RIGHT(REPLICATE(N'0', @digits) + CAST(@seq AS NVARCHAR(10)), CASE WHEN LEN(CAST(@seq AS NVARCHAR(10))) > @digits THEN LEN(CAST(@seq AS NVARCHAR(10))) ELSE @digits END));
            IF EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @SeriesId AND VoucherNo = @no)
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT CAST(0 AS BIT) AS Success, N'Number ' + @no + N' is already used in this series (typed by hand). Change the start number in Finance Settings ' + NCHAR(8250) + N' Numbering.' AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
                RETURN;
            END
        END
        -- Amount 0: nothing is posted, and what the stock costs is shown only to those who may see it
        INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Narration, Amount, Status, Version, CreatedBy, CreatedAt, GodownId)
        VALUES (@CompanyId, @LocationId, @type, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @Note, 0, 1, 1, @UserId, @now, ISNULL(@FromGodownId, @ToGodownId));
        SET @VoucherId = SCOPE_IDENTITY();
        INSERT INTO fin.StockJournal (VoucherId, CompanyId, LocationId, FromGodownId, ToGodownId, Purpose, DoneBy) VALUES (@VoucherId, @CompanyId, @LocationId, @FromGodownId, @ToGodownId, @Purpose, @DoneBy);
    END
    ELSE
    BEGIN
        SET @ver = @ver + 1;
        UPDATE fin.Voucher SET VoucherDate = @VoucherDate, Narration = @Note, GodownId = ISNULL(@FromGodownId, @ToGodownId), Version = @ver, ModifiedBy = @UserId, ModifiedAt = @now WHERE VoucherId = @VoucherId;
        UPDATE fin.StockJournal SET FromGodownId = @FromGodownId, ToGodownId = @ToGodownId, Purpose = @Purpose, DoneBy = @DoneBy WHERE VoucherId = @VoucherId;
        DELETE FROM fin.StockJournalLine WHERE VoucherId = @VoucherId;
        DELETE FROM fin.StockJournalExtra WHERE VoucherId = @VoucherId;
    END
    INSERT INTO fin.StockJournalLine (VoucherId, CompanyId, Side, LineNum, ItemId, BatchNo, ExpiryDate, Qty, TypedRate)
    SELECT @VoucherId, @CompanyId, Side, LineNum, ItemId, BatchNo, ExpiryDate, Qty, TypedRate FROM #x ORDER BY LineNum;
    INSERT INTO fin.StockJournalSerial (StockJournalLineId, SerialNo, CompanyId)
    SELECT DISTINCT l.StockJournalLineId, s.SerialNo, @CompanyId FROM #s s JOIN fin.StockJournalLine l ON l.VoucherId = @VoucherId AND l.LineNum = s.LineNum;
    INSERT INTO fin.StockJournalExtra (VoucherId, LineNum, CompanyId, Name, Amount) SELECT @VoucherId, LineNum, @CompanyId, Name, Amount FROM @e;

    /* the used goods out, the made goods in */
    DECLARE @moves NVARCHAR(MAX) = (
        SELECT x.LineNum AS [lineNo], @LocationId AS locationId, CASE WHEN x.Side = 1 THEN @FromGodownId ELSE @ToGodownId END AS godownId, x.ItemId AS itemId, x.BatchNo AS batchNo, x.ExpiryDate AS expiryDate, @VoucherDate AS [date],
               CASE WHEN x.Side = 2 THEN x.Qty ELSE 0 END AS qtyIn, CASE WHEN x.Side = 1 THEN x.Qty ELSE 0 END AS qtyOut,
               CONVERT(DECIMAL(18,4), CASE WHEN x.Side = 1 THEN ISNULL(x.UnitCost, 0) ELSE ISNULL(x.TypedRate, ISNULL(x.Value, 0) / x.Qty) END) AS rate, JSON_QUERY(x.Serials) AS serials
        FROM #x x ORDER BY x.LineNum
        FOR JSON PATH);
    DECLARE @warnings NVARCHAR(MAX);
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = @moves, @Warnings = @warnings OUTPUT;

    -- the typed costs and extra costs are in the history too; the service takes them out for those without Finance Stock Value
    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, @ver, CASE WHEN @first = 1 THEN 'C' ELSE 'U' END,
           (SELECT @no AS voucherNo, CONVERT(CHAR(10), @VoucherDate, 23) AS voucherDate, (SELECT Name FROM fin.Godown WHERE GodownId = @FromGodownId) AS fromGodown,
                   (SELECT Name FROM fin.Godown WHERE GodownId = @ToGodownId) AS toGodown, fin.fn_StockJournalPurpose(@Purpose) AS purpose, @DoneBy AS doneBy, @Note AS narration,
                   (SELECT x.Side AS side, i.Name AS item, x.BatchNo AS batch, x.Qty AS qty, u.Symbol AS unit, x.TypedRate AS rate,
                           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM #s s WHERE s.LineNum = x.LineNum) AS serials
                    FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId ORDER BY x.LineNum FOR JSON PATH) AS items,
                   (SELECT Name AS name, Amount AS amount FROM @e ORDER BY LineNum FOR JSON PATH) AS extras
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, @no + CASE WHEN @first = 1 THEN N' saved.' ELSE N' changed.' END AS Message, @VoucherId AS VoucherId, @no AS VoucherNo, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   5. One journal as saved.   Results: header, lines of both sides (with what they are worth), serial numbers, extra costs
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockJournal_Get
    @CompanyId  INT,
    @LocationId INT,
    @VoucherId  INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.VoucherNo, v.SeriesId, v.VoucherDate, ISNULL(t.FromGodownId, 0) AS FromGodownId, fg.Name AS FromGodown, ISNULL(t.ToGodownId, 0) AS ToGodownId, tg.Name AS ToGodown,
           CONVERT(INT, t.Purpose) AS Purpose, t.DoneBy, v.Narration AS Note,
           CONVERT(INT, v.Status) AS Status, v.CancelReason, v.Version, u.FullName AS UserName, ISNULL(v.ModifiedAt, v.CreatedAt) AS At, l.LocationName AS BranchName,
           (SELECT COUNT(*) FROM fin.CostRecalcQueue q WHERE q.CompanyId = @CompanyId AND q.LocationId = @LocationId) AS Updating,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x
            WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId AND (x.SeqNo < v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId < v.VoucherId))
            ORDER BY x.SeqNo DESC, x.VoucherId DESC) AS PreviousId,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x
            WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId AND (x.SeqNo > v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId > v.VoucherId))
            ORDER BY x.SeqNo, x.VoucherId) AS NextId
    FROM fin.Voucher v
    JOIN fin.StockJournal t ON t.VoucherId = v.VoucherId
    LEFT JOIN fin.Godown fg ON fg.GodownId = t.FromGodownId
    LEFT JOIN fin.Godown tg ON tg.GodownId = t.ToGodownId
    LEFT JOIN dbo.Users u ON u.UserId = v.CreatedBy
    LEFT JOIN dbo.Locations l ON l.LocationId = v.LocationId
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId;

    SELECT CONVERT(INT, x.Side) AS Side, x.LineNum, x.ItemId, i.Name AS ItemName, i.Code AS ItemCode, i.Barcode, un.Symbol AS UnitSymbol, CONVERT(INT, un.Decimals) AS Decimals,
           i.TrackBatch, i.TrackSerial, i.TrackExpiry, x.BatchNo, x.ExpiryDate, x.Qty, x.TypedRate, m.Value, CONVERT(DECIMAL(18,6), m.Value / x.Qty) AS UnitCost
    FROM fin.StockJournalLine x
    JOIN fin.StockJournal t ON t.VoucherId = x.VoucherId AND t.CompanyId = @CompanyId AND t.LocationId = @LocationId
    JOIN fin.Item i ON i.ItemId = x.ItemId
    JOIN fin.Unit un ON un.UnitId = i.BaseUnitId
    OUTER APPLY (SELECT SUM(o.Value) AS Value FROM fin.StockMove o WHERE o.CompanyId = @CompanyId AND o.SourceKind = 1 AND o.SourceId = x.VoucherId AND o.SourceLine = x.LineNum) m
    WHERE x.VoucherId = @VoucherId
    ORDER BY x.LineNum;

    SELECT x.ItemId, x.BatchNo, s.SerialNo
    FROM fin.StockJournalSerial s
    JOIN fin.StockJournalLine x ON x.StockJournalLineId = s.StockJournalLineId
    JOIN fin.StockJournal t ON t.VoucherId = x.VoucherId AND t.CompanyId = @CompanyId AND t.LocationId = @LocationId
    WHERE x.VoucherId = @VoucherId
    ORDER BY x.LineNum, s.SerialNo;

    SELECT e.Name, e.Amount
    FROM fin.StockJournalExtra e JOIN fin.StockJournal t ON t.VoucherId = e.VoucherId AND t.CompanyId = @CompanyId AND t.LocationId = @LocationId
    WHERE e.VoucherId = @VoucherId
    ORDER BY e.LineNum;
END
GO

/* -----------------------------------------------------------------------------
   6. The journals of a branch, the newest number first.   @Kind: 1 made, 2 used only, 3 made only (nothing used)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockJournal_List
    @CompanyId     INT,
    @LocationId    INT,
    @Kind          INT = NULL,
    @ShowCancelled BIT = 0,
    @From          DATE = NULL,
    @To            DATE = NULL,
    @Search        NVARCHAR(100) = NULL,
    @Skip          INT = 0,
    @Take          INT = 100
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    IF @Skip IS NULL OR @Skip < 0 SET @Skip = 0;
    IF @Take IS NULL OR @Take < 1 OR @Take > 1000 SET @Take = 100;
    DECLARE @Like NVARCHAR(210) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    SELECT v.VoucherId, v.VoucherNo, v.VoucherDate, k.Kind, CONVERT(INT, t.Purpose) AS Purpose, t.DoneBy, v.Narration AS Note, CONVERT(INT, v.Status) AS Status, u.FullName AS UserName,
           x.UsedLines, x.UsedItem, x.MadeLines, x.MadeItem,
           CONVERT(DECIMAL(18,2), ISNULL(CASE WHEN x.MadeLines > 0 THEN m.MadeValue ELSE m.UsedValue END, 0)) AS Value
    FROM fin.Voucher v
    JOIN fin.StockJournal t ON t.VoucherId = v.VoucherId
    LEFT JOIN dbo.Users u ON u.UserId = v.CreatedBy
    CROSS APPLY (SELECT ISNULL(SUM(CASE WHEN l.Side = 1 THEN 1 ELSE 0 END), 0) AS UsedLines, ISNULL(SUM(CASE WHEN l.Side = 2 THEN 1 ELSE 0 END), 0) AS MadeLines,
                        MAX(CASE WHEN l.Side = 1 AND l.LineNum = f.UsedFirst THEN i.Name END) AS UsedItem, MAX(CASE WHEN l.Side = 2 AND l.LineNum = f.MadeFirst THEN i.Name END) AS MadeItem
                 FROM fin.StockJournalLine l JOIN fin.Item i ON i.ItemId = l.ItemId
                 CROSS JOIN (SELECT MIN(CASE WHEN Side = 1 THEN LineNum END) AS UsedFirst, MIN(CASE WHEN Side = 2 THEN LineNum END) AS MadeFirst FROM fin.StockJournalLine WHERE VoucherId = v.VoucherId) f
                 WHERE l.VoucherId = v.VoucherId) x
    CROSS APPLY (SELECT CASE WHEN x.MadeLines = 0 THEN 2 WHEN x.UsedLines = 0 THEN 3 ELSE 1 END AS Kind) k
    OUTER APPLY (SELECT SUM(CASE WHEN o.QtyIn > 0 THEN o.Value END) AS MadeValue, SUM(CASE WHEN o.QtyOut > 0 THEN o.Value END) AS UsedValue
                 FROM fin.StockMove o WHERE o.CompanyId = @CompanyId AND o.SourceKind = 1 AND o.SourceId = v.VoucherId) m
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 13
      AND (@ShowCancelled = 1 OR v.Status <> 3)
      AND (@From IS NULL OR v.VoucherDate >= @From) AND (@To IS NULL OR v.VoucherDate <= @To)
      AND (@Kind IS NULL OR k.Kind = @Kind)
      AND (@Search IS NULL OR v.VoucherNo LIKE @Like OR t.DoneBy LIKE @Like OR v.Narration LIKE @Like OR fin.fn_StockJournalPurpose(t.Purpose) LIKE @Like
           OR EXISTS (SELECT 1 FROM fin.StockJournalLine l JOIN fin.Item i ON i.ItemId = l.ItemId
                      WHERE l.VoucherId = v.VoucherId AND (i.Name LIKE @Like OR i.Code LIKE @Like OR l.BatchNo LIKE @Like
                            OR EXISTS (SELECT 1 FROM fin.StockJournalSerial s WHERE s.StockJournalLineId = l.StockJournalLineId AND s.SerialNo LIKE @Like))))
    ORDER BY v.VoucherDate DESC, v.SeqNo DESC, v.VoucherId DESC
    OFFSET @Skip ROWS FETCH NEXT (@Take + 1) ROWS ONLY;
END
GO

/* -----------------------------------------------------------------------------
   7. Cancel a journal: the used goods are back, the made goods are gone; the number and the lines stay.
      Result: Success, Message, VoucherId, VoucherNo, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockJournal_Cancel
    @CompanyId  INT,
    @LocationId INT,
    @VoucherId  INT,
    @Version    INT = NULL,
    @Reason     NVARCHAR(200),
    @UserId     INT,
    @Ip         VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Reason = NULLIF(LTRIM(RTRIM(@Reason)), N'');
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @status TINYINT, @no NVARCHAR(30), @ver INT, @on DATE, @msg NVARCHAR(300), @warnings NVARCHAR(MAX), @by NVARCHAR(150), @at DATETIME2(0),
            @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId);

    BEGIN TRANSACTION;
    SELECT @status = v.Status, @no = v.VoucherNo, @ver = v.Version, @on = v.VoucherDate, @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt)
    FROM fin.Voucher v WITH (UPDLOCK, HOLDLOCK) LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 13;
    SET @msg = CASE WHEN @status IS NULL THEN N'Stock journal not found in this branch.'
                    WHEN @status = 3 THEN N'This stock journal is already cancelled.'
                    WHEN @Reason IS NULL THEN N'Type why the stock journal is cancelled.'
                    WHEN @on <= @lock THEN N'Books are locked up to ' + FORMAT(@lock, 'dd-MM-yyyy') + N'. Reopen the books for correction.'
                    WHEN @Version IS NULL OR @Version <> @ver THEN N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.' END;
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = N'[]', @Warnings = @warnings OUTPUT;
    SET @ver = @ver + 1;
    UPDATE fin.Voucher SET Status = 3, CancelReason = @Reason, CancelledBy = @UserId, CancelledAt = @now, Version = @ver, ModifiedBy = @UserId, ModifiedAt = @now WHERE VoucherId = @VoucherId;
    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    VALUES (@CompanyId, @VoucherId, @ver, 'X', (SELECT @Reason AS reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId, @now, @Ip);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, @no + N' cancelled: the stock is as it was before it.' AS Message, @VoucherId AS VoucherId, @no AS VoucherNo, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   8. Script 102's costing: a made item comes in at what was used for it (FixedValue), and is costed again when that changes.
      @Follow = 0: what was made from it is left as it is (a circle of journals over sales entered before their goods would never end).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockCost_Load
    @CompanyId  INT,
    @ItemId     INT,
    @LocationId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT CONVERT(INT, ISNULL(i.Costing, CASE (SELECT TOP (1) SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Stock.Costing')
                                 WHEN N'FIFO' THEN 2 ELSE 1 END)) AS Costing,
           (SELECT COUNT(*) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.ItemId = @ItemId AND m.LocationId = @LocationId) AS Moves,
           ISNULL((SELECT MAX(m.StockMoveId) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.ItemId = @ItemId AND m.LocationId = @LocationId), 0) AS MaxId,
           ISNULL((SELECT SUM(m.Value) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.ItemId = @ItemId AND m.LocationId = @LocationId AND m.QtyIn > 0), 0)
           + (SELECT Value FROM fin.fn_StockJournalInValue(@CompanyId, @ItemId, @LocationId)) AS InValue
    FROM fin.Item i
    WHERE i.ItemId = @ItemId AND i.CompanyId = @CompanyId;

    SELECT m.StockMoveId, m.MoveDate, CONVERT(INT, m.SourceKind) AS SourceKind, m.SourceId, m.SourceLine, m.QtyIn, m.QtyOut, m.Rate, m.Value, m.IsCosted,
           CONVERT(INT, ISNULL(v.VoucherTypeId, 0)) AS VoucherTypeId,
           CASE WHEN v.VoucherTypeId = 8 AND m.QtyOut > 0 AND x.SourceItemId IS NOT NULL THEN x.StockValue WHEN v.VoucherTypeId = 13 AND m.QtyIn > 0 THEN j.Value END AS FixedValue,
           f.StockMoveId AS FromMoveId
    FROM fin.StockMove m
    LEFT JOIN fin.Voucher v ON m.SourceKind = 1 AND v.VoucherId = m.SourceId
    LEFT JOIN fin.VoucherItem x ON v.VoucherTypeId IN (7, 8) AND x.VoucherId = v.VoucherId AND x.LineNum = m.SourceLine
    OUTER APPLY (SELECT TOP (1) o.StockMoveId
                 FROM fin.VoucherItem s
                 LEFT JOIN fin.VoucherItem d ON d.VoucherItemId = s.SourceItemId
                 LEFT JOIN fin.Voucher dv ON dv.VoucherId = d.VoucherId AND (dv.VoucherTypeId = 12 OR (dv.VoucherTypeId = 11 AND dv.DcStockOut = 1))
                 JOIN fin.StockMove o ON o.CompanyId = @CompanyId AND o.SourceKind = 1 AND o.ItemId = @ItemId AND o.LocationId = @LocationId
                                     AND o.SourceId = ISNULL(dv.VoucherId, s.VoucherId) AND o.SourceLine = CASE WHEN dv.VoucherId IS NULL THEN s.LineNum ELSE d.LineNum END
                 WHERE s.VoucherItemId = x.SourceItemId) f
    OUTER APPLY (SELECT d.Value FROM fin.fn_StockJournalMade(@CompanyId, m.SourceId) d WHERE v.VoucherTypeId = 13 AND m.QtyIn > 0 AND d.LineNum = m.SourceLine) j
    WHERE m.CompanyId = @CompanyId AND m.ItemId = @ItemId AND m.LocationId = @LocationId;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_StockCost_Apply
    @CompanyId  INT,
    @ItemId     INT,
    @LocationId INT,
    @Costing    INT,
    @Moves      INT,
    @MaxId      BIGINT,
    @InValue    DECIMAL(18,2),
    @Rows       NVARCHAR(MAX),
    @Follow     BIT = 1
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    DECLARE @lock NVARCHAR(60) = N'fin.Stock.' + CONVERT(NVARCHAR(12), @CompanyId), @got INT;
    EXEC @got = sp_getapplock @Resource = @lock, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;
    IF @got < 0 BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS BIT) AS Done; RETURN; END

    DECLARE @n INT, @id BIGINT, @in DECIMAL(18,2);
    SELECT @n = COUNT(*), @id = ISNULL(MAX(StockMoveId), 0), @in = ISNULL(SUM(CASE WHEN QtyIn > 0 THEN Value END), 0)
    FROM fin.StockMove WHERE CompanyId = @CompanyId AND ItemId = @ItemId AND LocationId = @LocationId;
    SELECT @in = @in + Value FROM fin.fn_StockJournalInValue(@CompanyId, @ItemId, @LocationId);
    IF @n <> @Moves OR @id <> @MaxId OR @in <> @InValue BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS BIT) AS Done; RETURN; END

    DECLARE @changed TABLE (GodownId INT, Ym INT, SourceKind TINYINT, SourceId INT, MoveDate DATE, QtyOut DECIMAL(18,4));
    UPDATE m SET Rate = j.rate, Value = j.value, IsCosted = 1
    OUTPUT inserted.GodownId, YEAR(inserted.MoveDate) * 100 + MONTH(inserted.MoveDate), inserted.SourceKind, inserted.SourceId, inserted.MoveDate, inserted.QtyOut INTO @changed
    FROM fin.StockMove m
    JOIN OPENJSON(ISNULL(@Rows, N'[]')) WITH (id BIGINT '$.id', rate DECIMAL(18,4) '$.rate', value DECIMAL(18,2) '$.value') j ON j.id = m.StockMoveId
    WHERE m.CompanyId = @CompanyId AND m.ItemId = @ItemId AND m.LocationId = @LocationId;

    UPDATE b SET ValueIn = s.ValueIn, ValueOut = s.ValueOut
    FROM fin.StockMonthBalance b
    CROSS APPLY (SELECT ISNULL(SUM(CASE WHEN x.QtyIn > 0 THEN x.Value END), 0) AS ValueIn, ISNULL(SUM(CASE WHEN x.QtyOut > 0 THEN x.Value END), 0) AS ValueOut
                 FROM fin.StockMove x
                 WHERE x.CompanyId = @CompanyId AND x.ItemId = @ItemId AND x.LocationId = @LocationId AND x.GodownId = b.GodownId
                   AND x.MoveDate >= DATEFROMPARTS(b.Ym / 100, b.Ym % 100, 1) AND x.MoveDate < DATEADD(MONTH, 1, DATEFROMPARTS(b.Ym / 100, b.Ym % 100, 1))) s
    WHERE b.CompanyId = @CompanyId AND b.ItemId = @ItemId AND b.LocationId = @LocationId
      AND EXISTS (SELECT 1 FROM @changed c WHERE c.GodownId = b.GodownId AND c.Ym = b.Ym);

    DELETE FROM fin.CostRecalcQueue WHERE CompanyId = @CompanyId AND ItemId = @ItemId AND LocationId = @LocationId;
    UPDATE fin.StockCostState SET Costing = @Costing, CostedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE CompanyId = @CompanyId AND ItemId = @ItemId AND LocationId = @LocationId;
    IF @@ROWCOUNT = 0
        INSERT INTO fin.StockCostState (CompanyId, ItemId, LocationId, Costing) VALUES (@CompanyId, @ItemId, @LocationId, @Costing);

    /* what was made from it in a stock journal is costed again */
    IF @Follow = 1
        MERGE fin.CostRecalcQueue AS q
        USING (SELECT j.ItemId, MIN(c.MoveDate) AS FromDate FROM @changed c JOIN fin.StockJournalLine j ON j.VoucherId = c.SourceId AND j.CompanyId = @CompanyId AND j.Side = 2 AND j.TypedRate IS NULL
               WHERE c.SourceKind = 1 AND c.QtyOut > 0 GROUP BY j.ItemId) AS n
           ON q.CompanyId = @CompanyId AND q.ItemId = n.ItemId AND q.LocationId = @LocationId
        WHEN MATCHED AND n.FromDate < q.FromDate THEN UPDATE SET FromDate = n.FromDate, QueuedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHEN NOT MATCHED THEN INSERT (CompanyId, ItemId, LocationId, FromDate) VALUES (@CompanyId, n.ItemId, @LocationId, n.FromDate);

    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Done;
END
GO

/* -----------------------------------------------------------------------------
   9. Script 105's Stock Item Ledger. On one day: inward, stock journals, godown transfers, outward, sales returns, then the physical stock.
      A stock journal says made or used in place of the party.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockItemLedger
    @CompanyId  INT,
    @LocationId INT,
    @ItemId     INT,
    @From       DATE,
    @To         DATE,
    @GodownId   INT = NULL,
    @Skip       INT = 0,
    @Take       INT = 500
AS
BEGIN
    SET NOCOUNT ON;
    IF @Skip IS NULL OR @Skip < 0 SET @Skip = 0;
    IF @Take IS NULL OR @Take < 1 OR @Take > 2000 SET @Take = 500;

    SELECT m.StockMoveId, m.GodownId, m.BatchNo, m.ExpiryDate, m.MoveDate, m.SourceId, m.SourceLine, m.QtyIn, m.QtyOut, m.Value,
           CASE WHEN m.QtyIn > 0 THEN ISNULL(m.Value, 0) ELSE -ISNULL(m.Value, 0) END AS Signed,
           CASE WHEN m.SourceKind = 0 OR m.MoveDate < @From THEN 1 ELSE 0 END AS IsOpening,
           v.VoucherTypeId, v.VoucherNo, v.PartyLedgerId,
           CASE WHEN v.VoucherTypeId = 14 THEN 5 WHEN v.VoucherTypeId = 13 THEN 1 WHEN v.VoucherTypeId = 20 THEN 2 WHEN m.QtyOut > 0 THEN 3 WHEN v.VoucherTypeId = 7 THEN 4 ELSE 0 END AS DayRank
    INTO #m
    FROM fin.StockMove m
    LEFT JOIN fin.Voucher v ON m.SourceKind = 1 AND v.VoucherId = m.SourceId
    WHERE m.CompanyId = @CompanyId AND m.ItemId = @ItemId AND m.LocationId = @LocationId AND m.MoveDate <= @To
      AND (@GodownId IS NULL OR m.GodownId = @GodownId)
      AND (@GodownId IS NOT NULL OR ISNULL(v.VoucherTypeId, 0) <> 20);          -- all godowns together: a transfer changes nothing

    DECLARE @q DECIMAL(18,4), @v DECIMAL(18,2);
    SELECT @q = ISNULL(SUM(QtyIn - QtyOut), 0), @v = ISNULL(SUM(Signed), 0) FROM #m WHERE IsOpening = 1;

    SELECT i.ItemId, i.Name, i.Code, g.Name AS GroupName, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals, i.TrackBatch, i.TrackSerial,
           CONVERT(INT, ISNULL(i.Costing, CASE (SELECT TOP (1) SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Stock.Costing')
                                 WHEN N'FIFO' THEN 2 ELSE 1 END)) AS Costing,
           @q AS OpenQty, @v AS OpenValue,
           ISNULL((SELECT SUM(QtyIn) FROM #m WHERE IsOpening = 0), 0) AS InQty, ISNULL((SELECT SUM(Value) FROM #m WHERE IsOpening = 0 AND QtyIn > 0), 0) AS InValue,
           ISNULL((SELECT SUM(QtyOut) FROM #m WHERE IsOpening = 0), 0) AS OutQty, ISNULL((SELECT SUM(Value) FROM #m WHERE IsOpening = 0 AND QtyOut > 0), 0) AS OutValue,
           (SELECT COUNT(*) FROM #m WHERE IsOpening = 0) AS AllCount,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM fin.CostRecalcQueue q WHERE q.CompanyId = @CompanyId AND q.ItemId = @ItemId AND q.LocationId = @LocationId) THEN 1 ELSE 0 END AS BIT) AS Updating
    FROM fin.Item i JOIN fin.Unit u ON u.UnitId = i.BaseUnitId LEFT JOIN fin.ItemGroup g ON g.ItemGroupId = i.ItemGroupId
    WHERE i.ItemId = @ItemId AND i.CompanyId = @CompanyId;

    ;WITH r AS (
        SELECT m.*, @q + SUM(m.QtyIn - m.QtyOut) OVER (ORDER BY m.MoveDate, m.DayRank, m.SourceId, m.SourceLine, m.StockMoveId ROWS UNBOUNDED PRECEDING) AS BalQty,
               @v + SUM(m.Signed) OVER (ORDER BY m.MoveDate, m.DayRank, m.SourceId, m.SourceLine, m.StockMoveId ROWS UNBOUNDED PRECEDING) AS BalValue
        FROM #m m WHERE m.IsOpening = 0)
    SELECT r.StockMoveId, r.MoveDate, r.SourceId AS VoucherId, CONVERT(INT, ISNULL(r.VoucherTypeId, 0)) AS VoucherTypeId, r.VoucherNo,
           CASE WHEN r.VoucherTypeId = 20 THEN CASE WHEN r.QtyOut > 0 THEN N'to ' + tg.Name ELSE N'from ' + fg.Name END
                WHEN r.VoucherTypeId = 13 THEN CASE WHEN r.QtyIn > 0 THEN N'made' WHEN sj.Purpose IS NULL THEN N'used' ELSE N'used: ' + fin.fn_StockJournalPurpose(sj.Purpose) END ELSE p.Name END AS PartyName,
           g.Name AS GodownName, r.BatchNo, r.ExpiryDate,
           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM fin.StockMoveSerial s WHERE s.StockMoveId = r.StockMoveId) AS Serials,
           r.QtyIn, r.QtyOut, r.Value, r.BalQty, CONVERT(DECIMAL(18,2), r.BalValue) AS BalValue
    FROM r
    JOIN fin.Godown g ON g.GodownId = r.GodownId
    LEFT JOIN fin.Ledger p ON p.LedgerId = r.PartyLedgerId
    LEFT JOIN fin.GodownTransfer gt ON r.VoucherTypeId = 20 AND gt.VoucherId = r.SourceId
    LEFT JOIN fin.StockJournal sj ON r.VoucherTypeId = 13 AND sj.VoucherId = r.SourceId
    LEFT JOIN fin.Godown fg ON fg.GodownId = gt.FromGodownId
    LEFT JOIN fin.Godown tg ON tg.GodownId = gt.ToGodownId
    ORDER BY r.MoveDate, r.DayRank, r.SourceId, r.SourceLine, r.StockMoveId
    OFFSET @Skip ROWS FETCH NEXT (@Take + 1) ROWS ONLY;
END
GO

SET NOEXEC OFF;
GO
