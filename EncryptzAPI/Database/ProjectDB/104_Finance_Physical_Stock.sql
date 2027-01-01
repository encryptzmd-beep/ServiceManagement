/* =============================================================================
   104_Finance_Physical_Stock.sql   (Finance page 39: Physical Stock, voucher type 14)

   The goods of a godown are counted; the count is compared with the books and the stock is corrected.
     - While counting, the count is saved as often as needed in its own tables: the stock does not change
       and there is no voucher yet.
     - Adjust stock gives it its number (series PS), and writes only the differences to the stock
       (fin.sp_Stock_Write): a shortage goes out at cost, an extra comes in at the item's cost.
       An empty line is not counted and is not changed.
     - It is the stock at the end of the day: on its date it is worked out after everything else.
     - Nothing is posted to the ledgers.

     fin.StockCount            NEW  a count: branch, godown, date, 1 Counting / 2 Adjusted / 3 Cancelled
     fin.StockCountLine        NEW  an item (and batch) of a count: book, counted, reason, cost
     fin.StockCountSerial      NEW  the serial numbers of a line: in the books, found
     fin.fn_StockCountMoves    the movements a count is compared with (without its own)
     fin.fn_StockUnitCostOn    what one unit of each item costs at a branch on a date
     fin.sp_StockCount_Sheet / _Save / _Get / _List / _Cancel
     fin.sp_StockItemLedger    again (script 102's): a physical stock is the last line of its day

   Runs AFTER 103. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in
   Users & Roles (MainDB 126).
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
ELSE IF OBJECT_ID('fin.StockCostState') IS NULL OR OBJECT_ID('fin.sp_Stock_Write') IS NULL OR OBJECT_ID('fin.ClosingStock') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no closing stock yet. Run script 103 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The counts
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.StockCount') IS NULL
CREATE TABLE fin.StockCount
(
    StockCountId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_StockCount PRIMARY KEY,
    CompanyId    INT           NOT NULL,
    ProjectId    INT           NOT NULL CONSTRAINT DF_fin_StockCount_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId   INT           NOT NULL,                 -- the branch
    AsOn         DATE          NOT NULL,                 -- the stock at the end of this day
    GodownId     INT           NOT NULL CONSTRAINT FK_fin_StockCount_Godown REFERENCES fin.Godown (GodownId),
    ItemGroupId  INT           NULL,                     -- NULL = all groups
    AllItems     BIT           NOT NULL CONSTRAINT DF_fin_StockCount_AllItems DEFAULT (0),   -- 0 = items with stock
    CountedBy    NVARCHAR(100) NULL,
    Note         NVARCHAR(200) NULL,
    Status       TINYINT       NOT NULL CONSTRAINT DF_fin_StockCount_Status DEFAULT (1),     -- 1 Counting, 2 Adjusted, 3 Cancelled
    VoucherId    INT           NULL CONSTRAINT FK_fin_StockCount_Voucher REFERENCES fin.Voucher (VoucherId),
    CancelReason NVARCHAR(200) NULL,
    CreatedBy    INT           NULL,
    CreatedAt    DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_StockCount_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy   INT           NULL,
    ModifiedAt   DATETIME2(0)  NULL,
    RowVer       ROWVERSION    NOT NULL,
    CONSTRAINT CK_fin_StockCount_Status CHECK (Status IN (1, 2, 3)),
    CONSTRAINT CK_fin_StockCount_Adjusted CHECK (Status <> 2 OR VoucherId IS NOT NULL)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_StockCount_Date' AND object_id = OBJECT_ID('fin.StockCount'))
    CREATE INDEX IX_fin_StockCount_Date ON fin.StockCount (CompanyId, LocationId, AsOn) INCLUDE (Status, GodownId, VoucherId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_StockCount_Voucher' AND object_id = OBJECT_ID('fin.StockCount'))
    CREATE UNIQUE INDEX UX_fin_StockCount_Voucher ON fin.StockCount (VoucherId) WHERE VoucherId IS NOT NULL;
GO

IF OBJECT_ID('fin.StockCountLine') IS NULL
CREATE TABLE fin.StockCountLine
(
    StockCountLineId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_StockCountLine PRIMARY KEY,
    StockCountId INT            NOT NULL CONSTRAINT FK_fin_StockCountLine_Count REFERENCES fin.StockCount (StockCountId) ON DELETE CASCADE,
    CompanyId    INT            NOT NULL,
    LineNum      INT            NOT NULL,                -- the movement's line too (fin.StockMove.SourceLine)
    ItemId       INT            NOT NULL CONSTRAINT FK_fin_StockCountLine_Item REFERENCES fin.Item (ItemId),
    BatchNo      NVARCHAR(40)   NULL,
    BatchKey     AS (ISNULL(BatchNo, N'')) PERSISTED,
    ExpiryDate   DATE           NULL,
    BookQty      DECIMAL(18,4)  NOT NULL,                -- base unit, when last saved (fixed when adjusted)
    CountedQty   DECIMAL(18,4)  NULL,                    -- base unit; NULL = not counted
    Reason       TINYINT        NULL,                    -- of a shortage: 1 Difference, 2 Wastage, 3 Damaged, 4 Used
    UnitCost     DECIMAL(18,6)  NOT NULL CONSTRAINT DF_fin_StockCountLine_Cost DEFAULT (0),  -- on the date, when last saved
    CONSTRAINT UX_fin_StockCountLine_Item UNIQUE (StockCountId, ItemId, BatchKey),
    CONSTRAINT CK_fin_StockCountLine_Counted CHECK (CountedQty IS NULL OR CountedQty >= 0),
    CONSTRAINT CK_fin_StockCountLine_Reason CHECK (Reason IS NULL OR Reason BETWEEN 1 AND 4)
);
GO

IF OBJECT_ID('fin.StockCountSerial') IS NULL
CREATE TABLE fin.StockCountSerial
(
    StockCountLineId INT          NOT NULL CONSTRAINT FK_fin_StockCountSerial_Line REFERENCES fin.StockCountLine (StockCountLineId) ON DELETE CASCADE,
    SerialNo         NVARCHAR(60) NOT NULL,
    CompanyId        INT          NOT NULL,
    InBook           BIT          NOT NULL,              -- in the godown by the books when last saved
    Found            BIT          NOT NULL,              -- 0 = in the books but not there
    CONSTRAINT PK_fin_StockCountSerial PRIMARY KEY (StockCountLineId, SerialNo)
);
GO

/* -----------------------------------------------------------------------------
   2. The movements a count is compared with: up to the end of its day, without its own,
      and without the later counts of the same day (they were made on top of it)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_StockCountMoves (@CompanyId INT, @LocationId INT, @AsOn DATE, @VoucherId INT)
RETURNS TABLE
AS
RETURN
    SELECT m.StockMoveId, m.GodownId, m.ItemId, m.BatchKey, m.ExpiryDate, m.MoveDate, m.QtyIn, m.QtyOut, m.Value
    FROM fin.StockMove m
    WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.MoveDate <= @AsOn
      AND NOT (m.SourceKind = 1 AND m.SourceId = ISNULL(@VoucherId, 0))
      AND NOT (@VoucherId IS NOT NULL AND m.MoveDate = @AsOn AND m.SourceKind = 1 AND m.SourceId > @VoucherId
               AND EXISTS (SELECT 1 FROM fin.Voucher v WHERE v.VoucherId = m.SourceId AND v.VoucherTypeId = 14));
GO

/* The cost of one unit: the value of the branch's stock over its quantity; with no stock the last known cost,
   and for an item that never moved its purchase rate. */
CREATE OR ALTER FUNCTION fin.fn_StockUnitCostOn (@CompanyId INT, @LocationId INT, @AsOn DATE, @VoucherId INT)
RETURNS TABLE
AS
RETURN
    SELECT i.ItemId,
           CONVERT(DECIMAL(18,6), CASE WHEN s.Qty > 0 AND s.Val > 0 THEN s.Val / s.Qty ELSE COALESCE(l.UnitCost, i.PurchaseRate, 0) END) AS UnitCost
    FROM fin.Item i
    OUTER APPLY (SELECT SUM(m.QtyIn - m.QtyOut) AS Qty, SUM(CASE WHEN m.QtyIn > 0 THEN ISNULL(m.Value, 0) ELSE -ISNULL(m.Value, 0) END) AS Val
                 FROM fin.fn_StockCountMoves(@CompanyId, @LocationId, @AsOn, @VoucherId) m WHERE m.ItemId = i.ItemId) s
    OUTER APPLY (SELECT TOP (1) m.Value / (m.QtyIn + m.QtyOut) AS UnitCost
                 FROM fin.fn_StockCountMoves(@CompanyId, @LocationId, @AsOn, @VoucherId) m WHERE m.ItemId = i.ItemId AND m.Value > 0
                 ORDER BY m.MoveDate DESC, m.StockMoveId DESC) l
    WHERE i.CompanyId = @CompanyId;
GO

/* -----------------------------------------------------------------------------
   3. The lines to count: what the books have in the godown (or every goods item with @AllItems),
      and what is already saved on the count.
      Result 1: the lines.   Result 2: the serial numbers.   Result 3: items still waiting for their cost.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockCount_Sheet
    @CompanyId    INT,
    @LocationId   INT,
    @AsOn         DATE,
    @GodownId     INT,
    @ItemGroupId  INT = NULL,
    @AllItems     BIT = 0,
    @StockCountId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND CompanyId = @CompanyId AND LocationId = @LocationId) SET @GodownId = 0;
    DECLARE @own INT = (SELECT VoucherId FROM fin.StockCount WHERE StockCountId = @StockCountId AND CompanyId = @CompanyId AND LocationId = @LocationId);

    CREATE TABLE #g (ItemGroupId INT PRIMARY KEY);
    IF @ItemGroupId IS NOT NULL
        WITH t AS (SELECT ItemGroupId FROM fin.ItemGroup WHERE ItemGroupId = @ItemGroupId AND CompanyId = @CompanyId
                   UNION ALL
                   SELECT c.ItemGroupId FROM fin.ItemGroup c JOIN t ON c.ParentId = t.ItemGroupId WHERE c.CompanyId = @CompanyId)
        INSERT INTO #g SELECT DISTINCT ItemGroupId FROM t;

    SELECT m.ItemId, CASE WHEN i.TrackBatch = 1 THEN m.BatchKey ELSE N'' END AS BatchKey, SUM(m.QtyIn - m.QtyOut) AS Qty, MAX(m.ExpiryDate) AS ExpiryDate
    INTO #b
    FROM fin.fn_StockCountMoves(@CompanyId, @LocationId, @AsOn, @own) m JOIN fin.Item i ON i.ItemId = m.ItemId
    WHERE m.GodownId = @GodownId AND i.MaintainStock = 1
    GROUP BY m.ItemId, CASE WHEN i.TrackBatch = 1 THEN m.BatchKey ELSE N'' END
    HAVING SUM(m.QtyIn - m.QtyOut) <> 0;

    CREATE TABLE #l (ItemId INT, BatchKey NVARCHAR(40), LineNum INT, CountedQty DECIMAL(18,4), Reason TINYINT, ExpiryDate DATE, StockCountLineId INT);
    INSERT INTO #l
    SELECT s.ItemId, s.BatchKey, s.LineNum, s.CountedQty, s.Reason, s.ExpiryDate, s.StockCountLineId
    FROM fin.StockCountLine s JOIN fin.StockCount c ON c.StockCountId = s.StockCountId
    WHERE c.StockCountId = @StockCountId AND c.CompanyId = @CompanyId AND c.LocationId = @LocationId
      AND (s.CountedQty IS NOT NULL OR EXISTS (SELECT 1 FROM #b b WHERE b.ItemId = s.ItemId AND b.BatchKey = s.BatchKey));
    INSERT INTO #l (ItemId, BatchKey, ExpiryDate)
    SELECT b.ItemId, b.BatchKey, b.ExpiryDate
    FROM #b b JOIN fin.Item i ON i.ItemId = b.ItemId
    WHERE (@ItemGroupId IS NULL OR i.ItemGroupId IN (SELECT ItemGroupId FROM #g))
      AND NOT EXISTS (SELECT 1 FROM #l l WHERE l.ItemId = b.ItemId AND l.BatchKey = b.BatchKey);
    IF @AllItems = 1 AND @GodownId > 0
        INSERT INTO #l (ItemId, BatchKey)
        SELECT i.ItemId, N''
        FROM fin.Item i
        WHERE i.CompanyId = @CompanyId AND i.Kind = 1 AND i.MaintainStock = 1 AND i.IsActive = 1
          AND (@ItemGroupId IS NULL OR i.ItemGroupId IN (SELECT ItemGroupId FROM #g))
          AND NOT EXISTS (SELECT 1 FROM #l l WHERE l.ItemId = i.ItemId);

    SELECT l.LineNum, l.ItemId, i.Name AS ItemName, i.Code AS ItemCode, i.Barcode, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals,
           i.TrackBatch, i.TrackSerial, i.TrackExpiry, NULLIF(l.BatchKey, N'') AS BatchNo, ISNULL(l.ExpiryDate, b.ExpiryDate) AS ExpiryDate,
           ISNULL(b.Qty, 0) AS BookQty, l.CountedQty, CONVERT(INT, l.Reason) AS Reason, c.UnitCost
    FROM #l l
    JOIN fin.Item i ON i.ItemId = l.ItemId
    JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    LEFT JOIN #b b ON b.ItemId = l.ItemId AND b.BatchKey = l.BatchKey
    LEFT JOIN fin.fn_StockUnitCostOn(@CompanyId, @LocationId, @AsOn, @own) c ON c.ItemId = l.ItemId
    ORDER BY i.Name, l.BatchKey;

    WITH k AS (
        SELECT ms.ItemId, CASE WHEN i.TrackBatch = 1 THEN m.BatchKey ELSE N'' END AS BatchKey, ms.SerialNo
        FROM fin.fn_StockCountMoves(@CompanyId, @LocationId, @AsOn, @own) m
        JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId
        JOIN fin.Item i ON i.ItemId = m.ItemId AND i.TrackSerial = 1
        WHERE m.GodownId = @GodownId
        GROUP BY ms.ItemId, CASE WHEN i.TrackBatch = 1 THEN m.BatchKey ELSE N'' END, ms.SerialNo
        HAVING SUM(ms.Direction) > 0),
    f AS (
        SELECT l.ItemId, l.BatchKey, s.SerialNo FROM #l l JOIN fin.StockCountSerial s ON s.StockCountLineId = l.StockCountLineId AND s.Found = 1)
    SELECT ISNULL(k.ItemId, f.ItemId) AS ItemId, NULLIF(ISNULL(k.BatchKey, f.BatchKey), N'') AS BatchNo, ISNULL(k.SerialNo, f.SerialNo) AS SerialNo,
           CAST(CASE WHEN k.SerialNo IS NULL THEN 0 ELSE 1 END AS BIT) AS InBook, CAST(CASE WHEN f.SerialNo IS NULL THEN 0 ELSE 1 END AS BIT) AS Found
    FROM k FULL JOIN f ON f.ItemId = k.ItemId AND f.BatchKey = k.BatchKey AND f.SerialNo = k.SerialNo
    WHERE EXISTS (SELECT 1 FROM #l l WHERE l.ItemId = ISNULL(k.ItemId, f.ItemId) AND l.BatchKey = ISNULL(k.BatchKey, f.BatchKey))
    ORDER BY ItemId, SerialNo;

    SELECT COUNT(*) AS Updating FROM fin.CostRecalcQueue WHERE CompanyId = @CompanyId AND LocationId = @LocationId;
END
GO

/* -----------------------------------------------------------------------------
   4. Save a count, and with @Adjust = 1 correct the stock.
      @Lines: [{ itemId, batchNo, expiryDate, book, counted, reason, found: [], missing: [] }]
        book / missing: what the person saw; when the books have moved since, Adjust is refused (BookChanged = 1).
      A count already adjusted is adjusted again by every save (its number stays).
      Result: Success, Message, Id, VoucherId, VoucherNo, Warnings, BookChanged.
      Books lock: THROW 51000; a stock refusal: THROW 51010 (fin.sp_Stock_Write).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockCount_Save
    @CompanyId    INT,
    @LocationId   INT,
    @StockCountId INT = 0,
    @Version      BIGINT = NULL,
    @AsOn         DATE,
    @GodownId     INT,
    @ItemGroupId  INT = NULL,
    @AllItems     BIT = 0,
    @CountedBy    NVARCHAR(100) = NULL,
    @Note         NVARCHAR(200) = NULL,
    @Lines        NVARCHAR(MAX),
    @Adjust       BIT = 0,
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
    DECLARE @type SMALLINT = 14, @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @msg NVARCHAR(400), @changed BIT = 0;
    SET @CountedBy = NULLIF(LTRIM(RTRIM(@CountedBy)), N'');
    SET @Note = NULLIF(LTRIM(RTRIM(@Note)), N'');
    SET @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N'');
    IF @ItemGroupId = 0 SET @ItemGroupId = NULL;
    IF @StockCountId IS NULL SET @StockCountId = 0;

    CREATE TABLE #x (LineNum INT IDENTITY(1,1) PRIMARY KEY, ItemId INT, BatchNo NVARCHAR(40), BatchKey NVARCHAR(40), ExpiryDate DATE, SeenBook DECIMAL(18,4), Counted DECIMAL(18,4),
                     Reason TINYINT, Found NVARCHAR(MAX), Missing NVARCHAR(MAX), Book DECIMAL(18,4) NOT NULL DEFAULT (0), UnitCost DECIMAL(18,6) NOT NULL DEFAULT (0));
    CREATE TABLE #s (LineNum INT, SerialNo NVARCHAR(60), InBook BIT, Found BIT, Seen BIT);
    BEGIN TRY
        INSERT INTO #x (ItemId, BatchNo, BatchKey, ExpiryDate, SeenBook, Counted, Reason, Found, Missing)
        SELECT j.itemId, NULLIF(LTRIM(RTRIM(j.batchNo)), N''), ISNULL(LTRIM(RTRIM(j.batchNo)), N''), j.expiryDate, j.book, j.counted, j.reason, ISNULL(j.found, N'[]'), ISNULL(j.missing, N'[]')
        FROM OPENJSON(@Lines) a
        CROSS APPLY OPENJSON(a.value) WITH (itemId INT, batchNo NVARCHAR(40), expiryDate DATE, book DECIMAL(18,4), counted DECIMAL(18,4), reason TINYINT,
                                            found NVARCHAR(MAX) AS JSON, missing NVARCHAR(MAX) AS JSON) j
        ORDER BY CAST(a.[key] AS INT);
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success, N'The lines could not be read.' AS Message, 0 AS Id, CAST(NULL AS INT) AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo,
               CAST(NULL AS NVARCHAR(MAX)) AS Warnings, CAST(0 AS BIT) AS BookChanged;
        RETURN;
    END CATCH
    UPDATE x SET BatchNo = NULL, BatchKey = N'', ExpiryDate = NULL FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE i.TrackBatch = 0;
    UPDATE x SET ExpiryDate = NULL FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE i.TrackExpiry = 0;
    INSERT INTO #s (LineNum, SerialNo, InBook, Found, Seen)
    SELECT x.LineNum, LTRIM(RTRIM(f.value)), 0, 1, 1
    FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId AND i.TrackSerial = 1 CROSS APPLY OPENJSON(x.Found) f
    WHERE x.Counted IS NOT NULL AND LTRIM(RTRIM(f.value)) <> N'';

    /* the saved copy */
    DECLARE @status TINYINT, @voucher INT, @row BIGINT, @by NVARCHAR(150), @at DATETIME2(0), @no NVARCHAR(30), @oldOn DATE;
    IF @StockCountId > 0
    BEGIN
        SELECT @status = c.Status, @voucher = c.VoucherId, @row = CONVERT(BIGINT, c.RowVer), @by = u.FullName, @at = ISNULL(c.ModifiedAt, c.CreatedAt), @no = v.VoucherNo, @oldOn = c.AsOn
        FROM fin.StockCount c LEFT JOIN dbo.Users u ON u.UserId = ISNULL(c.ModifiedBy, c.CreatedBy) LEFT JOIN fin.Voucher v ON v.VoucherId = c.VoucherId
        WHERE c.StockCountId = @StockCountId AND c.CompanyId = @CompanyId AND c.LocationId = @LocationId;
        IF @status IS NULL SET @msg = N'Count not found in this branch.';
        ELSE IF @status = 3 SET @msg = N'A cancelled count cannot be changed.';
        ELSE IF @Version IS NULL OR @Version <> @row
            SET @msg = N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.';
        IF @status = 2 SET @Adjust = 1;
    END

    DECLARE @booksStart DATE = TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting
                                WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE);
    DECLARE @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId);
    IF @msg IS NULL
        SET @msg = CASE
            WHEN @AsOn IS NULL THEN N'Enter the date of the count.'
            WHEN @booksStart IS NOT NULL AND @AsOn < @booksStart THEN N'The date is before the books start (' + FORMAT(@booksStart, 'dd-MM-yyyy') + N').'
            WHEN @lock IS NOT NULL AND (@AsOn <= @lock OR (@status = 2 AND @oldOn <= @lock))
                THEN N'Books are locked up to ' + FORMAT(@lock, 'dd-MM-yyyy') + N'. Choose a later date, or reopen the books for correction.'
            WHEN @Adjust = 1 AND @AsOn > CAST(@now AS DATE) THEN N'The stock on ' + FORMAT(@AsOn, 'dd-MM-yyyy') + N' can be adjusted from that day on. Save the count until then.'
            WHEN NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId) THEN N'Choose a branch.'
            WHEN NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND CompanyId = @CompanyId AND LocationId = @LocationId) THEN N'Choose a godown of this branch.'
            WHEN @ItemGroupId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.ItemGroup WHERE ItemGroupId = @ItemGroupId AND CompanyId = @CompanyId) THEN N'Item group not found.'
            WHEN NOT EXISTS (SELECT 1 FROM #x) THEN N'There is nothing to count here. Add an item.'
            WHEN @Adjust = 1 AND NOT EXISTS (SELECT 1 FROM #x WHERE Counted IS NOT NULL) THEN N'Count at least one item first.'
        END;

    /* the lines */
    IF @msg IS NULL AND EXISTS (SELECT 1 FROM #x x WHERE NOT EXISTS (SELECT 1 FROM fin.Item i WHERE i.ItemId = x.ItemId AND i.CompanyId = @CompanyId)) SET @msg = N'Item not found.';
    IF @msg IS NULL
        SELECT TOP (1) @msg = i.Name + N' does not keep stock.' FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE i.Kind <> 1 OR i.MaintainStock = 0 ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = i.Name + CASE WHEN MAX(x.BatchKey) <> N'' THEN N' (batch ' + MAX(x.BatchKey) + N')' ELSE N'' END + N' is on two lines.'
        FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId GROUP BY x.ItemId, i.Name, x.BatchKey HAVING COUNT(*) > 1;
    IF @msg IS NULL
        SELECT TOP (1) @msg = CASE WHEN x.Counted < 0 THEN N'The counted quantity of ' + i.Name + N' is 0 or more.'
                                   WHEN i.TrackBatch = 1 AND x.BatchNo IS NULL THEN N'Type the batch number of ' + i.Name + N'.'
                                   WHEN x.Counted <> ROUND(x.Counted, u.Decimals) THEN N'The counted quantity of ' + i.Name + N' has too many decimals (' + u.Symbol + N' takes ' + CAST(u.Decimals AS NVARCHAR(2)) + N').'
                                   WHEN i.TrackSerial = 1 AND x.Counted <> (SELECT COUNT(*) FROM #s s WHERE s.LineNum = x.LineNum) THEN N'Tick one serial number for each piece of ' + i.Name + N' counted.'
                                   ELSE N'Choose a reason for ' + i.Name + N'.' END
        FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
        WHERE x.Counted IS NOT NULL
          AND (x.Counted < 0 OR (i.TrackBatch = 1 AND x.BatchNo IS NULL) OR x.Counted <> ROUND(x.Counted, u.Decimals) OR x.Reason NOT BETWEEN 1 AND 4
               OR (i.TrackSerial = 1 AND x.Counted <> (SELECT COUNT(*) FROM #s s WHERE s.LineNum = x.LineNum)))
        ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Serial number ' + s.SerialNo + N' of ' + i.Name + N' is ticked twice.'
        FROM #s s JOIN #x x ON x.LineNum = s.LineNum JOIN fin.Item i ON i.ItemId = x.ItemId GROUP BY x.ItemId, i.Name, s.SerialNo HAVING COUNT(*) > 1;

    /* the number, when it is adjusted for the first time */
    DECLARE @method TINYINT, @startNo INT, @digits TINYINT;
    IF @msg IS NULL AND @Adjust = 1 AND @voucher IS NULL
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
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS INT) AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings, CAST(0 AS BIT) AS BookChanged;
        RETURN;
    END

    BEGIN TRANSACTION;
    IF @Adjust = 1
    BEGIN
        -- nobody moves stock between reading the books and writing the difference
        DECLARE @res NVARCHAR(60) = N'fin.Stock.' + CONVERT(NVARCHAR(12), @CompanyId), @got INT;
        EXEC @got = sp_getapplock @Resource = @res, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
        IF @got < 0 THROW 51010, N'Stock is being saved by someone else. Try again.', 1;
    END
    IF @StockCountId > 0 AND NOT EXISTS (SELECT 1 FROM fin.StockCount WITH (UPDLOCK, HOLDLOCK) WHERE StockCountId = @StockCountId AND CONVERT(BIGINT, RowVer) = @Version)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Changed by someone else just now. Reload to see the latest.' AS Message, 0 AS Id, CAST(NULL AS INT) AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo,
               CAST(NULL AS NVARCHAR(MAX)) AS Warnings, CAST(0 AS BIT) AS BookChanged;
        RETURN;
    END

    /* the books */
    SELECT m.StockMoveId, m.ItemId, CASE WHEN i.TrackBatch = 1 THEN m.BatchKey ELSE N'' END AS BatchKey, m.QtyIn - m.QtyOut AS Qty, m.ExpiryDate, i.TrackSerial
    INTO #m
    FROM fin.fn_StockCountMoves(@CompanyId, @LocationId, @AsOn, @voucher) m JOIN fin.Item i ON i.ItemId = m.ItemId
    WHERE m.GodownId = @GodownId AND m.ItemId IN (SELECT ItemId FROM #x);
    UPDATE x SET Book = b.Qty, ExpiryDate = ISNULL(b.ExpiryDate, x.ExpiryDate)
    FROM #x x JOIN (SELECT ItemId, BatchKey, SUM(Qty) AS Qty, MAX(ExpiryDate) AS ExpiryDate FROM #m GROUP BY ItemId, BatchKey) b ON b.ItemId = x.ItemId AND b.BatchKey = x.BatchKey;
    UPDATE x SET UnitCost = ISNULL(c.UnitCost, 0) FROM #x x JOIN fin.fn_StockUnitCostOn(@CompanyId, @LocationId, @AsOn, @voucher) c ON c.ItemId = x.ItemId;
    SELECT x.LineNum, ms.SerialNo
    INTO #bs
    FROM #m m JOIN #x x ON x.ItemId = m.ItemId AND x.BatchKey = m.BatchKey AND x.Counted IS NOT NULL
    JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId
    WHERE m.TrackSerial = 1
    GROUP BY x.LineNum, ms.SerialNo HAVING SUM(ms.Direction) > 0;
    UPDATE s SET InBook = 1 FROM #s s JOIN #bs b ON b.LineNum = s.LineNum AND b.SerialNo = s.SerialNo;
    INSERT INTO #s (LineNum, SerialNo, InBook, Found, Seen)
    SELECT b.LineNum, b.SerialNo, 1, 0, CASE WHEN EXISTS (SELECT 1 FROM #x x CROSS APPLY OPENJSON(x.Missing) j WHERE x.LineNum = b.LineNum AND LTRIM(RTRIM(j.value)) = b.SerialNo COLLATE DATABASE_DEFAULT) THEN 1 ELSE 0 END
    FROM #bs b WHERE NOT EXISTS (SELECT 1 FROM #s s WHERE s.LineNum = b.LineNum AND s.SerialNo = b.SerialNo);
    UPDATE #x SET Reason = CASE WHEN Counted IS NULL OR Counted = Book THEN NULL WHEN Counted > Book THEN 1 ELSE ISNULL(Reason, 1) END;

    IF @Adjust = 1
    BEGIN
        SELECT TOP (1) @msg = N'The book stock of ' + i.Name + CASE WHEN x.BatchNo IS NOT NULL THEN N' (batch ' + x.BatchNo + N')' ELSE N'' END
                              + CASE WHEN x.SeenBook <> x.Book THEN N' changed from ' + FORMAT(x.SeenBook, '0.####') + N' to ' + FORMAT(x.Book, '0.####') ELSE N' has other serial numbers now' END
                              + N'. Check the difference and adjust again.', @changed = 1
        FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId
        WHERE x.Counted IS NOT NULL AND (x.SeenBook IS NULL OR x.SeenBook <> x.Book OR EXISTS (SELECT 1 FROM #s s WHERE s.LineNum = x.LineNum AND s.Found = 0 AND s.Seen = 0))
        ORDER BY x.LineNum;
        IF @msg IS NULL
            SELECT TOP (1) @msg = i.Name + N': the books have ' + FORMAT(x.Book, '0.####') + N' but ' + CAST((SELECT COUNT(*) FROM #s s WHERE s.LineNum = x.LineNum AND s.InBook = 1) AS NVARCHAR(10))
                                  + N' serial numbers. Correct the serial numbers of its stock first.'
            FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId AND i.TrackSerial = 1
            WHERE x.Counted IS NOT NULL AND x.Book <> (SELECT COUNT(*) FROM #s s WHERE s.LineNum = x.LineNum AND s.InBook = 1)
            ORDER BY x.LineNum;
        IF @msg IS NOT NULL
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS INT) AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings, @changed AS BookChanged;
            RETURN;
        END
    END

    /* the voucher */
    DECLARE @ver INT = 1, @seq INT, @first BIT = 0;
    IF @Adjust = 1 AND @voucher IS NULL
    BEGIN
        SET @first = 1;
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
                SELECT CAST(0 AS BIT) AS Success, N'Number ' + @no + N' is already used in this series (typed by hand). Change the start number in Finance Settings ' + NCHAR(8250) + N' Numbering.' AS Message,
                       0 AS Id, CAST(NULL AS INT) AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings, CAST(0 AS BIT) AS BookChanged;
                RETURN;
            END
        END
        -- Amount 0: nothing is posted, and what the stock costs is shown only to those who may see it
        INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Narration, Amount, Status, Version, CreatedBy, CreatedAt, GodownId)
        VALUES (@CompanyId, @LocationId, @type, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @AsOn, @Note, 0, 1, 1, @UserId, @now, @GodownId);
        SET @voucher = SCOPE_IDENTITY();
    END
    ELSE IF @Adjust = 1
    BEGIN
        SELECT @ver = Version + 1 FROM fin.Voucher WHERE VoucherId = @voucher;
        UPDATE fin.Voucher SET VoucherDate = @AsOn, Narration = @Note, GodownId = @GodownId, Version = @ver, ModifiedBy = @UserId, ModifiedAt = @now WHERE VoucherId = @voucher;
    END

    /* the count */
    IF @StockCountId = 0
    BEGIN
        INSERT INTO fin.StockCount (CompanyId, LocationId, AsOn, GodownId, ItemGroupId, AllItems, CountedBy, Note, Status, VoucherId, CreatedBy, CreatedAt)
        VALUES (@CompanyId, @LocationId, @AsOn, @GodownId, @ItemGroupId, @AllItems, @CountedBy, @Note, CASE WHEN @Adjust = 1 THEN 2 ELSE 1 END, @voucher, @UserId, @now);
        SET @StockCountId = SCOPE_IDENTITY();
    END
    ELSE
    BEGIN
        UPDATE fin.StockCount SET AsOn = @AsOn, GodownId = @GodownId, ItemGroupId = @ItemGroupId, AllItems = @AllItems, CountedBy = @CountedBy, Note = @Note,
               Status = CASE WHEN @Adjust = 1 THEN 2 ELSE 1 END, VoucherId = @voucher, ModifiedBy = @UserId, ModifiedAt = @now
        WHERE StockCountId = @StockCountId;
        DELETE FROM fin.StockCountLine WHERE StockCountId = @StockCountId;
    END
    INSERT INTO fin.StockCountLine (StockCountId, CompanyId, LineNum, ItemId, BatchNo, ExpiryDate, BookQty, CountedQty, Reason, UnitCost)
    SELECT @StockCountId, @CompanyId, x.LineNum, x.ItemId, x.BatchNo, x.ExpiryDate, x.Book, x.Counted, x.Reason, x.UnitCost
    FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId
    ORDER BY x.LineNum;
    INSERT INTO fin.StockCountSerial (StockCountLineId, SerialNo, CompanyId, InBook, Found)
    SELECT l.StockCountLineId, s.SerialNo, @CompanyId, s.InBook, s.Found
    FROM #s s JOIN fin.StockCountLine l ON l.StockCountId = @StockCountId AND l.LineNum = s.LineNum;

    IF @Adjust = 0
    BEGIN
        COMMIT TRANSACTION;
        SELECT CAST(1 AS BIT) AS Success, N'Count saved: ' + CAST((SELECT COUNT(*) FROM #x WHERE Counted IS NOT NULL) AS NVARCHAR(10)) + N' of ' + CAST((SELECT COUNT(*) FROM #x) AS NVARCHAR(10))
               + N' counted. The stock is not changed yet.' AS Message, @StockCountId AS Id, CAST(NULL AS INT) AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo,
               CAST(NULL AS NVARCHAR(MAX)) AS Warnings, CAST(0 AS BIT) AS BookChanged;
        RETURN;
    END

    /* only the differences go to the stock; of a serial item the numbers not found go out and the others come in */
    DECLARE @moves NVARCHAR(MAX) = (
        SELECT z.[lineNo], @LocationId AS locationId, @GodownId AS godownId, z.itemId, z.batchNo, z.expiryDate, @AsOn AS [date], z.qtyIn, z.qtyOut, z.rate, JSON_QUERY(z.serials) AS serials
        FROM (SELECT x.LineNum AS [lineNo], x.ItemId AS itemId, x.BatchNo AS batchNo, x.ExpiryDate AS expiryDate,
                     CASE WHEN x.Counted > x.Book THEN x.Counted - x.Book ELSE 0 END AS qtyIn, CASE WHEN x.Counted < x.Book THEN x.Book - x.Counted ELSE 0 END AS qtyOut,
                     CONVERT(DECIMAL(18,4), x.UnitCost) AS rate, N'[]' AS serials
              FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId
              WHERE i.TrackSerial = 0 AND x.Counted <> x.Book
              UNION ALL
              SELECT x.LineNum, x.ItemId, x.BatchNo, x.ExpiryDate, CASE WHEN s.Found = 1 THEN COUNT(*) ELSE 0 END, CASE WHEN s.Found = 0 THEN COUNT(*) ELSE 0 END,
                     CONVERT(DECIMAL(18,4), x.UnitCost), N'[' + STRING_AGG(CONVERT(NVARCHAR(MAX), N'"' + STRING_ESCAPE(s.SerialNo, 'json') + N'"'), N',') + N']'
              FROM #x x JOIN #s s ON s.LineNum = x.LineNum AND s.Found <> s.InBook
              GROUP BY x.LineNum, x.ItemId, x.BatchNo, x.ExpiryDate, x.UnitCost, s.Found) z
        ORDER BY z.[lineNo], z.qtyOut DESC
        FOR JSON PATH);
    DECLARE @warnings NVARCHAR(MAX);
    SET @moves = ISNULL(@moves, N'[]');
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @voucher, @Moves = @moves, @Warnings = @warnings OUTPUT;

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @voucher, @ver, CASE WHEN @first = 1 THEN 'C' ELSE 'U' END,
           (SELECT @no AS voucherNo, CONVERT(CHAR(10), @AsOn, 23) AS voucherDate, (SELECT Name FROM fin.Godown WHERE GodownId = @GodownId) AS godown,
                   @CountedBy AS countedBy, @Note AS narration, (SELECT COUNT(*) FROM #x WHERE Counted IS NOT NULL) AS counted,
                   (SELECT x.LineNum AS lineNum, i.Name AS item, x.BatchNo AS batch, x.Book AS book, x.Counted AS counted, x.Counted - x.Book AS difference,
                           CHOOSE(x.Reason, N'Difference', N'Wastage', N'Damaged', N'Used') AS reason,
                           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') FROM #s s WHERE s.LineNum = x.LineNum AND s.Found = 0) AS serialsOut,
                           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') FROM #s s WHERE s.LineNum = x.LineNum AND s.Found = 1 AND s.InBook = 0) AS serialsIn
                    FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId
                    WHERE x.Counted <> x.Book OR EXISTS (SELECT 1 FROM #s s WHERE s.LineNum = x.LineNum AND s.Found <> s.InBook)
                    ORDER BY x.LineNum FOR JSON PATH) AS items
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;
    DECLARE @diff INT = (SELECT COUNT(*) FROM #x x WHERE x.Counted <> x.Book OR EXISTS (SELECT 1 FROM #s s WHERE s.LineNum = x.LineNum AND s.Found <> s.InBook));
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, @no + CASE WHEN @first = 1 THEN N' saved: ' ELSE N' changed: ' END
           + CASE @diff WHEN 0 THEN N'the count agrees with the books.' WHEN 1 THEN N'the stock of 1 line is corrected.' ELSE N'the stock of ' + CAST(@diff AS NVARCHAR(10)) + N' lines is corrected.' END AS Message,
           @StockCountId AS Id, @voucher AS VoucherId, @no AS VoucherNo, @warnings AS Warnings, CAST(0 AS BIT) AS BookChanged;
END
GO

/* -----------------------------------------------------------------------------
   5. One count as saved: header, lines (what the difference cost, once adjusted) and serial numbers.
      ChangedItems: lines of an adjusted count whose book stock is not what it was compared with.
      Found by its own id, or by its voucher (the stock item ledger opens it that way).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockCount_Get
    @CompanyId    INT,
    @LocationId   INT,
    @StockCountId INT = NULL,
    @VoucherId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF @StockCountId IS NULL SET @StockCountId = (SELECT StockCountId FROM fin.StockCount WHERE VoucherId = @VoucherId AND CompanyId = @CompanyId);
    DECLARE @status TINYINT, @on DATE, @godown INT, @changedItems INT = 0;
    SELECT @status = Status, @on = AsOn, @godown = GodownId, @VoucherId = VoucherId
    FROM fin.StockCount WHERE StockCountId = @StockCountId AND CompanyId = @CompanyId AND LocationId = @LocationId;

    IF @status = 2
    BEGIN
        SELECT m.StockMoveId, m.ItemId, CASE WHEN i.TrackBatch = 1 THEN m.BatchKey ELSE N'' END AS BatchKey, m.QtyIn - m.QtyOut AS Qty
        INTO #m
        FROM fin.fn_StockCountMoves(@CompanyId, @LocationId, @on, @VoucherId) m JOIN fin.Item i ON i.ItemId = m.ItemId
        WHERE m.GodownId = @godown AND m.ItemId IN (SELECT ItemId FROM fin.StockCountLine WHERE StockCountId = @StockCountId AND CountedQty IS NOT NULL);
        SELECT m.ItemId, m.BatchKey, ms.SerialNo INTO #k
        FROM #m m JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId JOIN fin.Item i ON i.ItemId = m.ItemId AND i.TrackSerial = 1
        GROUP BY m.ItemId, m.BatchKey, ms.SerialNo HAVING SUM(ms.Direction) > 0;
        SELECT @changedItems = COUNT(*)
        FROM fin.StockCountLine l
        WHERE l.StockCountId = @StockCountId AND l.CountedQty IS NOT NULL
          AND (l.BookQty <> ISNULL((SELECT SUM(m.Qty) FROM #m m WHERE m.ItemId = l.ItemId AND m.BatchKey = l.BatchKey), 0)
               OR EXISTS (SELECT 1 FROM #k k WHERE k.ItemId = l.ItemId AND k.BatchKey = l.BatchKey
                            AND NOT EXISTS (SELECT 1 FROM fin.StockCountSerial s WHERE s.StockCountLineId = l.StockCountLineId AND s.InBook = 1 AND s.SerialNo = k.SerialNo)));
    END

    SELECT c.StockCountId, c.AsOn, c.GodownId, g.Name AS GodownName, c.ItemGroupId, ig.Name AS ItemGroupName, c.AllItems, c.CountedBy, c.Note, CONVERT(INT, c.Status) AS Status,
           c.VoucherId, v.VoucherNo, v.SeriesId, c.CancelReason, CONVERT(BIGINT, c.RowVer) AS Version, u.FullName AS UserName, ISNULL(c.ModifiedAt, c.CreatedAt) AS At,
           l.LocationName AS BranchName, @changedItems AS ChangedItems,
           (SELECT COUNT(*) FROM fin.CostRecalcQueue q WHERE q.CompanyId = @CompanyId AND q.LocationId = @LocationId) AS Updating,
           (SELECT TOP (1) xc.StockCountId FROM fin.Voucher x JOIN fin.StockCount xc ON xc.VoucherId = x.VoucherId
            WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId AND (x.SeqNo < v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId < v.VoucherId))
            ORDER BY x.SeqNo DESC, x.VoucherId DESC) AS PreviousId,
           (SELECT TOP (1) xc.StockCountId FROM fin.Voucher x JOIN fin.StockCount xc ON xc.VoucherId = x.VoucherId
            WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId AND (x.SeqNo > v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId > v.VoucherId))
            ORDER BY x.SeqNo, x.VoucherId) AS NextId
    FROM fin.StockCount c
    JOIN fin.Godown g ON g.GodownId = c.GodownId
    LEFT JOIN fin.ItemGroup ig ON ig.ItemGroupId = c.ItemGroupId
    LEFT JOIN fin.Voucher v ON v.VoucherId = c.VoucherId
    LEFT JOIN dbo.Users u ON u.UserId = c.CreatedBy
    LEFT JOIN dbo.Locations l ON l.LocationId = c.LocationId
    WHERE c.StockCountId = @StockCountId AND c.CompanyId = @CompanyId AND c.LocationId = @LocationId;

    SELECT l.LineNum, l.ItemId, i.Name AS ItemName, i.Code AS ItemCode, i.Barcode, un.Symbol AS UnitSymbol, CONVERT(INT, un.Decimals) AS Decimals,
           i.TrackBatch, i.TrackSerial, i.TrackExpiry, l.BatchNo, l.ExpiryDate, l.BookQty, l.CountedQty, CONVERT(INT, l.Reason) AS Reason, l.UnitCost,
           m.InValue, m.OutValue
    FROM fin.StockCountLine l
    JOIN fin.StockCount c ON c.StockCountId = l.StockCountId AND c.CompanyId = @CompanyId AND c.LocationId = @LocationId
    JOIN fin.Item i ON i.ItemId = l.ItemId
    JOIN fin.Unit un ON un.UnitId = i.BaseUnitId
    OUTER APPLY (SELECT SUM(CASE WHEN x.QtyIn > 0 THEN x.Value END) AS InValue, SUM(CASE WHEN x.QtyOut > 0 THEN x.Value END) AS OutValue
                 FROM fin.StockMove x WHERE x.CompanyId = @CompanyId AND x.SourceKind = 1 AND x.SourceId = c.VoucherId AND x.SourceLine = l.LineNum) m
    WHERE l.StockCountId = @StockCountId
    ORDER BY i.Name, l.BatchKey;

    SELECT l.ItemId, l.BatchNo, s.SerialNo, s.InBook, s.Found
    FROM fin.StockCountSerial s
    JOIN fin.StockCountLine l ON l.StockCountLineId = s.StockCountLineId
    JOIN fin.StockCount c ON c.StockCountId = l.StockCountId AND c.CompanyId = @CompanyId AND c.LocationId = @LocationId
    WHERE l.StockCountId = @StockCountId
    ORDER BY l.ItemId, s.SerialNo;
END
GO

/* -----------------------------------------------------------------------------
   6. The counts of a branch: @Chip 0 All, 1 Counting, 2 Adjusted; cancelled ones only with @ShowCancelled.
      Short and extra: of the movements once adjusted; before that at the cost when last saved.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockCount_List
    @CompanyId     INT,
    @LocationId    INT,
    @Chip          TINYINT = 0,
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
    DECLARE @Like NVARCHAR(110) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    SELECT c.StockCountId, c.VoucherId, v.VoucherNo, v.SeqNo, c.AsOn, g.Name AS GodownName, c.CountedBy, c.Note, CONVERT(INT, c.Status) AS Status, u.FullName AS UserName
    INTO #c
    FROM fin.StockCount c
    JOIN fin.Godown g ON g.GodownId = c.GodownId
    LEFT JOIN fin.Voucher v ON v.VoucherId = c.VoucherId
    LEFT JOIN dbo.Users u ON u.UserId = c.CreatedBy
    WHERE c.CompanyId = @CompanyId AND c.LocationId = @LocationId
      AND (@ShowCancelled = 1 OR c.Status <> 3)
      AND (@From IS NULL OR c.AsOn >= @From) AND (@To IS NULL OR c.AsOn <= @To)
      AND (@Search IS NULL OR v.VoucherNo LIKE @Like OR g.Name LIKE @Like OR c.Note LIKE @Like OR c.CountedBy LIKE @Like
           OR EXISTS (SELECT 1 FROM fin.StockCountLine x JOIN fin.Item t ON t.ItemId = x.ItemId WHERE x.StockCountId = c.StockCountId AND x.CountedQty IS NOT NULL AND (t.Name LIKE @Like OR t.Code LIKE @Like)));

    SELECT COUNT(*) AS AllCount, ISNULL(SUM(CASE WHEN Status = 1 THEN 1 ELSE 0 END), 0) AS CountingCount, ISNULL(SUM(CASE WHEN Status = 2 THEN 1 ELSE 0 END), 0) AS AdjustedCount FROM #c;

    SELECT c.StockCountId, c.VoucherId, c.VoucherNo, c.AsOn, c.GodownName, c.CountedBy, c.Note, c.Status, c.UserName, l.Lines, l.Counted, l.Different,
           CONVERT(DECIMAL(18,2), CASE c.Status WHEN 2 THEN ISNULL(m.Short, 0) WHEN 1 THEN ISNULL(l.Short, 0) ELSE 0 END) AS ShortValue,
           CONVERT(DECIMAL(18,2), CASE c.Status WHEN 2 THEN ISNULL(m.Extra, 0) WHEN 1 THEN ISNULL(l.Extra, 0) ELSE 0 END) AS ExtraValue
    FROM (SELECT * FROM #c WHERE @Chip NOT IN (1, 2) OR Status = @Chip
          ORDER BY AsOn DESC, CASE WHEN Status = 1 THEN 0 ELSE 1 END, SeqNo DESC, StockCountId DESC OFFSET @Skip ROWS FETCH NEXT (@Take + 1) ROWS ONLY) c
    OUTER APPLY (SELECT COUNT(*) AS Lines, COUNT(x.CountedQty) AS Counted,
                        SUM(CASE WHEN x.CountedQty <> x.BookQty OR ISNULL(s.Outs, 0) > 0 OR ISNULL(s.Ins, 0) > 0 THEN 1 ELSE 0 END) AS Different,
                        SUM(ROUND(CASE WHEN x.CountedQty IS NULL THEN 0 WHEN t.TrackSerial = 1 THEN ISNULL(s.Outs, 0) WHEN x.CountedQty < x.BookQty THEN x.BookQty - x.CountedQty ELSE 0 END * x.UnitCost, 2)) AS Short,
                        SUM(ROUND(CASE WHEN x.CountedQty IS NULL THEN 0 WHEN t.TrackSerial = 1 THEN ISNULL(s.Ins, 0) WHEN x.CountedQty > x.BookQty THEN x.CountedQty - x.BookQty ELSE 0 END * x.UnitCost, 2)) AS Extra
                 FROM fin.StockCountLine x JOIN fin.Item t ON t.ItemId = x.ItemId
                 OUTER APPLY (SELECT SUM(CASE WHEN q.Found = 0 THEN 1 ELSE 0 END) AS Outs, SUM(CASE WHEN q.Found = 1 AND q.InBook = 0 THEN 1 ELSE 0 END) AS Ins
                              FROM fin.StockCountSerial q WHERE q.StockCountLineId = x.StockCountLineId) s
                 WHERE x.StockCountId = c.StockCountId) l
    OUTER APPLY (SELECT SUM(CASE WHEN x.QtyOut > 0 THEN x.Value END) AS Short, SUM(CASE WHEN x.QtyIn > 0 THEN x.Value END) AS Extra
                 FROM fin.StockMove x WHERE x.CompanyId = @CompanyId AND x.SourceKind = 1 AND x.SourceId = c.VoucherId) m
    ORDER BY c.AsOn DESC, CASE WHEN c.Status = 1 THEN 0 ELSE 1 END, c.SeqNo DESC, c.StockCountId DESC;
END
GO

/* -----------------------------------------------------------------------------
   7. Cancel a count: once adjusted, its corrections leave the stock again; the number stays.
      Result: Success, Message, Id, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockCount_Cancel
    @CompanyId    INT,
    @LocationId   INT,
    @StockCountId INT,
    @Version      BIGINT = NULL,
    @Reason       NVARCHAR(200),
    @UserId       INT,
    @Ip           VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Reason = NULLIF(LTRIM(RTRIM(@Reason)), N'');
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @status TINYINT, @voucher INT, @no NVARCHAR(30), @ver INT, @msg NVARCHAR(300), @warnings NVARCHAR(MAX),
            @row BIGINT, @by NVARCHAR(150), @at DATETIME2(0);

    BEGIN TRANSACTION;
    SELECT @status = c.Status, @voucher = c.VoucherId, @no = v.VoucherNo, @ver = v.Version, @row = CONVERT(BIGINT, c.RowVer), @by = u.FullName, @at = ISNULL(c.ModifiedAt, c.CreatedAt)
    FROM fin.StockCount c WITH (UPDLOCK, HOLDLOCK) LEFT JOIN fin.Voucher v ON v.VoucherId = c.VoucherId LEFT JOIN dbo.Users u ON u.UserId = ISNULL(c.ModifiedBy, c.CreatedBy)
    WHERE c.StockCountId = @StockCountId AND c.CompanyId = @CompanyId AND c.LocationId = @LocationId;
    IF @status IS NULL SET @msg = N'Count not found in this branch.';
    ELSE IF @status = 3 SET @msg = N'This count is already cancelled.';
    ELSE IF @Reason IS NULL SET @msg = N'Type why the count is cancelled.';
    ELSE IF @Version IS NULL OR @Version <> @row
        SET @msg = N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.';
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(MAX)) AS Warnings; RETURN;
    END

    IF @status = 2
    BEGIN
        EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @voucher, @Moves = N'[]', @Warnings = @warnings OUTPUT;
        SET @ver = @ver + 1;
        UPDATE fin.Voucher SET Status = 3, CancelReason = @Reason, CancelledBy = @UserId, CancelledAt = @now, Version = @ver, ModifiedBy = @UserId, ModifiedAt = @now WHERE VoucherId = @voucher;
        INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
        VALUES (@CompanyId, @voucher, @ver, 'X', (SELECT @Reason AS reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId, @now, @Ip);
    END
    UPDATE fin.StockCount SET Status = 3, CancelReason = @Reason, ModifiedBy = @UserId, ModifiedAt = @now WHERE StockCountId = @StockCountId;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, CASE WHEN @status = 2 THEN @no + N' cancelled: the stock is as before the count.' ELSE N'The count is cancelled.' END AS Message,
           @StockCountId AS Id, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   8. Script 102's Stock Item Ledger: the movements of an item at the branch with the running balance.
      On one day: inward, outward, sales returns, then the physical stock (the order the cost is worked out in).
      Result 1: the item, and its opening, inward and outward of the period.
      Result 2: a page of movements (Take + 1 rows, so the caller knows there is more).
      With @GodownId the balance is that godown's quantity.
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
           CASE WHEN v.VoucherTypeId = 14 THEN 3 WHEN m.QtyOut > 0 THEN 1 WHEN v.VoucherTypeId = 7 THEN 2 ELSE 0 END AS DayRank
    INTO #m
    FROM fin.StockMove m
    LEFT JOIN fin.Voucher v ON m.SourceKind = 1 AND v.VoucherId = m.SourceId
    WHERE m.CompanyId = @CompanyId AND m.ItemId = @ItemId AND m.LocationId = @LocationId AND m.MoveDate <= @To
      AND (@GodownId IS NULL OR m.GodownId = @GodownId);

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
    SELECT r.StockMoveId, r.MoveDate, r.SourceId AS VoucherId, CONVERT(INT, ISNULL(r.VoucherTypeId, 0)) AS VoucherTypeId, r.VoucherNo, p.Name AS PartyName,
           g.Name AS GodownName, r.BatchNo, r.ExpiryDate,
           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM fin.StockMoveSerial s WHERE s.StockMoveId = r.StockMoveId) AS Serials,
           r.QtyIn, r.QtyOut, r.Value, r.BalQty, CONVERT(DECIMAL(18,2), r.BalValue) AS BalValue
    FROM r
    JOIN fin.Godown g ON g.GodownId = r.GodownId
    LEFT JOIN fin.Ledger p ON p.LedgerId = r.PartyLedgerId
    ORDER BY r.MoveDate, r.DayRank, r.SourceId, r.SourceLine, r.StockMoveId
    OFFSET @Skip ROWS FETCH NEXT (@Take + 1) ROWS ONLY;
END
GO

SET NOEXEC OFF;
GO
