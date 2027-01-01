/* =============================================================================
   ProjectDB (company database) · 93 · Finance: stock engine
   -----------------------------------------------------------------------------
   One place where every quantity that goes into or out of a godown is written:
     fin.StockMove          NEW: one row per stock line (branch, godown, item, batch, date,
                            quantity in or out, rate, value). Source 0 = the stock openings of a
                            branch (SourceId = LocationId), 1 = a voucher (SourceId = VoucherId).
     fin.StockMoveSerial    NEW: the serial numbers of a move (+1 in, -1 out)
     fin.StockMonthBalance  NEW: quantity and value in / out by branch, godown, item and month
     fin.CostRecalcQueue    NEW: items whose cost must be worked out again from a date (the
                            costing worker drains it later)
     fin.sp_Stock_Write     replaces all moves of one source; checks batches, serial numbers
                            (never twice in stock, never out when not in stock) and negative
                            stock (Allow / Warn / Block: the item's own choice, else the setting
                            Stock.Negative). A refusal is THROW 51010 with a message for the user.
     fin.sp_Stock_SyncOpenings  the stock openings of a branch as its first moves
     fin.sp_StockOpening_Recompute   again (script 88's): also syncs the moves
     fin.sp_Stock_OnHand    stock of an item by branch, godown and batch on a date, and its
                            serial numbers in stock
     fin.sp_Item_List       again (script 88's): the Stock column from the moves

   Runs AFTER 88 (stock openings). Run in EACH company database (select it first; no USE on
   purpose). SAFE TO RE-RUN: only adds; the opening moves are written again from the openings.
   Nothing changes for users: the stock column shows the same quantities, and no voucher writes
   stock until the Purchase and Sales vouchers come.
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
ELSE IF OBJECT_ID('fin.StockOpening') IS NULL OR OBJECT_ID('fin.Item') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no Finance items or stock openings yet. Run scripts 86 and 88 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.StockMove') IS NULL
CREATE TABLE fin.StockMove
(
    StockMoveId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_StockMove PRIMARY KEY,
    CompanyId   INT            NOT NULL,
    ProjectId   INT            NOT NULL CONSTRAINT DF_fin_StockMove_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId  INT            NOT NULL,                 -- the branch
    GodownId    INT            NOT NULL CONSTRAINT FK_fin_StockMove_Godown REFERENCES fin.Godown (GodownId),
    ItemId      INT            NOT NULL CONSTRAINT FK_fin_StockMove_Item REFERENCES fin.Item (ItemId),
    BatchNo     NVARCHAR(40)   NULL,
    BatchKey    AS (ISNULL(BatchNo, N'')) PERSISTED,
    ExpiryDate  DATE           NULL,
    MoveDate    DATE           NOT NULL,
    SourceKind  TINYINT        NOT NULL,                 -- 0 stock openings of a branch, 1 voucher
    SourceId    INT            NOT NULL,                 -- LocationId for openings, VoucherId for vouchers
    SourceLine      INT            NOT NULL,                 -- the source's own line (StockOpeningId for openings)
    QtyIn       DECIMAL(18,4)  NOT NULL CONSTRAINT DF_fin_StockMove_QtyIn DEFAULT (0),    -- base unit
    QtyOut      DECIMAL(18,4)  NOT NULL CONSTRAINT DF_fin_StockMove_QtyOut DEFAULT (0),   -- base unit
    Rate        DECIMAL(18,4)  NULL,                     -- per base unit: given for an in, the cost for an out (set by costing)
    Value       DECIMAL(18,2)  NULL,                     -- in: qty x rate; out: the cost (NULL until costed)
    IsCosted    BIT            NOT NULL CONSTRAINT DF_fin_StockMove_IsCosted DEFAULT (0),
    CreatedAt   DATETIME2(0)   NOT NULL CONSTRAINT DF_fin_StockMove_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT CK_fin_StockMove_Qty CHECK (QtyIn >= 0 AND QtyOut >= 0 AND (QtyIn > 0 OR QtyOut > 0) AND (QtyIn = 0 OR QtyOut = 0)),
    CONSTRAINT CK_fin_StockMove_Source CHECK (SourceKind IN (0, 1))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_StockMove_Item' AND object_id = OBJECT_ID('fin.StockMove'))
    CREATE INDEX IX_fin_StockMove_Item ON fin.StockMove (CompanyId, ItemId, LocationId, GodownId, BatchKey, MoveDate) INCLUDE (QtyIn, QtyOut, Value, ExpiryDate);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_StockMove_Source' AND object_id = OBJECT_ID('fin.StockMove'))
    CREATE INDEX IX_fin_StockMove_Source ON fin.StockMove (CompanyId, SourceKind, SourceId);
GO

IF OBJECT_ID('fin.StockMoveSerial') IS NULL
CREATE TABLE fin.StockMoveSerial
(
    StockMoveSerialId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_StockMoveSerial PRIMARY KEY,
    StockMoveId       BIGINT        NOT NULL CONSTRAINT FK_fin_StockMoveSerial_Move REFERENCES fin.StockMove (StockMoveId) ON DELETE CASCADE,
    CompanyId         INT           NOT NULL,
    ItemId            INT           NOT NULL,
    GodownId          INT           NOT NULL,
    SerialNo          NVARCHAR(60)  NOT NULL,
    Direction         SMALLINT      NOT NULL,            -- +1 in, -1 out
    CONSTRAINT CK_fin_StockMoveSerial_Direction CHECK (Direction IN (-1, 1))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_StockMoveSerial_No' AND object_id = OBJECT_ID('fin.StockMoveSerial'))
    CREATE INDEX IX_fin_StockMoveSerial_No ON fin.StockMoveSerial (CompanyId, ItemId, SerialNo) INCLUDE (GodownId, Direction);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_StockMoveSerial_Move' AND object_id = OBJECT_ID('fin.StockMoveSerial'))
    CREATE INDEX IX_fin_StockMoveSerial_Move ON fin.StockMoveSerial (StockMoveId);
GO

IF OBJECT_ID('fin.StockMonthBalance') IS NULL
CREATE TABLE fin.StockMonthBalance
(
    CompanyId  INT            NOT NULL,
    LocationId INT            NOT NULL,
    GodownId   INT            NOT NULL,
    ItemId     INT            NOT NULL,
    Ym         INT            NOT NULL,                 -- 202612
    QtyIn      DECIMAL(18,4)  NOT NULL,
    QtyOut     DECIMAL(18,4)  NOT NULL,
    ValueIn    DECIMAL(18,2)  NOT NULL,
    ValueOut   DECIMAL(18,2)  NOT NULL,                 -- costed outs only
    CONSTRAINT PK_fin_StockMonthBalance PRIMARY KEY (CompanyId, ItemId, LocationId, GodownId, Ym)
);
GO

IF OBJECT_ID('fin.CostRecalcQueue') IS NULL
CREATE TABLE fin.CostRecalcQueue
(
    CompanyId  INT           NOT NULL,
    ItemId     INT           NOT NULL,
    LocationId INT           NOT NULL,
    FromDate   DATE          NOT NULL,                  -- work the cost out again from this date
    QueuedAt   DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_CostRecalcQueue_QueuedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT PK_fin_CostRecalcQueue PRIMARY KEY (CompanyId, ItemId, LocationId)
);
GO

/* -----------------------------------------------------------------------------
   2. Write the moves of one source (replaces the ones it had)
      @Moves: [{ lineNo, locationId, godownId, itemId, batchNo, expiryDate, date, qtyIn, qtyOut,
                 rate, serials: ["..."] }]  (quantities and rates in the base unit)
      @Warnings OUT: the negative-stock warnings (one per line), NULL when none.
      Refusal: THROW 51010 with the message for the user (the caller's transaction rolls back).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Stock_Write
    @CompanyId  INT,
    @SourceKind TINYINT,
    @SourceId   INT,
    @Moves      NVARCHAR(MAX),
    @Warnings   NVARCHAR(MAX) = NULL OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Warnings = NULL;
    DECLARE @msg NVARCHAR(2000), @name NVARCHAR(200);

    IF @SourceKind NOT IN (0, 1) OR @SourceId IS NULL
        THROW 51010, N'Unknown stock source.', 1;

    DECLARE @m TABLE (RowNo INT IDENTITY(1,1) PRIMARY KEY, SourceLine INT, LocationId INT, GodownId INT, ItemId INT, BatchNo NVARCHAR(40),
                      ExpiryDate DATE, MoveDate DATE, QtyIn DECIMAL(18,4), QtyOut DECIMAL(18,4), Rate DECIMAL(18,4), Serials NVARCHAR(MAX));
    INSERT INTO @m (SourceLine, LocationId, GodownId, ItemId, BatchNo, ExpiryDate, MoveDate, QtyIn, QtyOut, Rate, Serials)
    SELECT ISNULL(j.[lineNo], 0), j.locationId, j.godownId, j.itemId, NULLIF(LTRIM(RTRIM(j.batchNo)), N''), j.expiryDate, j.[date],
           ISNULL(j.qtyIn, 0), ISNULL(j.qtyOut, 0), j.rate, j.serials
    FROM OPENJSON(ISNULL(@Moves, N'[]')) WITH ([lineNo] INT '$.lineNo', locationId INT '$.locationId', godownId INT '$.godownId', itemId INT '$.itemId',
         batchNo NVARCHAR(40) '$.batchNo', expiryDate DATE '$.expiryDate', [date] DATE '$.date', qtyIn DECIMAL(18,4) '$.qtyIn',
         qtyOut DECIMAL(18,4) '$.qtyOut', rate DECIMAL(18,4) '$.rate', serials NVARCHAR(MAX) '$.serials' AS JSON) j;

    DECLARE @s TABLE (RowNo INT, ItemId INT, SerialNo NVARCHAR(60));
    INSERT INTO @s (RowNo, ItemId, SerialNo)
    SELECT m.RowNo, m.ItemId, LTRIM(RTRIM(x.value)) FROM @m m CROSS APPLY OPENJSON(ISNULL(m.Serials, N'[]')) x WHERE LTRIM(RTRIM(x.value)) <> N'';

    /* the lines */
    IF EXISTS (SELECT 1 FROM @m m WHERE NOT EXISTS (SELECT 1 FROM fin.Item i WHERE i.ItemId = m.ItemId AND i.CompanyId = @CompanyId))
        THROW 51010, N'Item not found.', 1;
    SELECT TOP (1) @name = i.Name FROM @m m JOIN fin.Item i ON i.ItemId = m.ItemId WHERE i.Kind <> 1 OR i.MaintainStock = 0;
    IF @name IS NOT NULL BEGIN SET @msg = @name + N' does not keep stock.'; THROW 51010, @msg, 1; END
    IF EXISTS (SELECT 1 FROM @m m WHERE NOT EXISTS (SELECT 1 FROM fin.Godown g WHERE g.GodownId = m.GodownId AND g.CompanyId = @CompanyId AND g.LocationId = m.LocationId))
        THROW 51010, N'Choose a godown of the branch.', 1;
    IF EXISTS (SELECT 1 FROM @m WHERE MoveDate IS NULL)
        THROW 51010, N'A stock line has no date.', 1;
    SELECT TOP (1) @name = i.Name FROM @m m JOIN fin.Item i ON i.ItemId = m.ItemId
    WHERE m.QtyIn < 0 OR m.QtyOut < 0 OR (m.QtyIn = 0 AND m.QtyOut = 0) OR (m.QtyIn > 0 AND m.QtyOut > 0) OR m.Rate < 0;
    IF @name IS NOT NULL BEGIN SET @msg = N'Each stock line of ' + @name + N' moves a quantity above 0 in or out, at a rate of 0 or more.'; THROW 51010, @msg, 1; END

    /* batches and serial numbers */
    UPDATE m SET BatchNo = NULL, ExpiryDate = NULL FROM @m m JOIN fin.Item i ON i.ItemId = m.ItemId WHERE i.TrackBatch = 0;
    UPDATE m SET ExpiryDate = NULL FROM @m m JOIN fin.Item i ON i.ItemId = m.ItemId WHERE i.TrackExpiry = 0;
    SELECT TOP (1) @name = i.Name FROM @m m JOIN fin.Item i ON i.ItemId = m.ItemId WHERE i.TrackBatch = 1 AND m.BatchNo IS NULL;
    IF @name IS NOT NULL BEGIN SET @msg = N'Type the batch number of ' + @name + N'.'; THROW 51010, @msg, 1; END
    DELETE s FROM @s s JOIN fin.Item i ON i.ItemId = s.ItemId WHERE i.TrackSerial = 0;
    SELECT TOP (1) @name = i.Name FROM @m m JOIN fin.Item i ON i.ItemId = m.ItemId
    WHERE i.TrackSerial = 1 AND (m.QtyIn + m.QtyOut) <> (SELECT COUNT(*) FROM @s s WHERE s.RowNo = m.RowNo);
    IF @name IS NOT NULL BEGIN SET @msg = N'Type one serial number for each piece of ' + @name + N'.'; THROW 51010, @msg, 1; END
    SELECT TOP (1) @msg = N'Serial number ' + s.SerialNo + N' is typed twice.' FROM @s s JOIN @m m ON m.RowNo = s.RowNo
    GROUP BY s.ItemId, s.SerialNo, SIGN(m.QtyIn) HAVING COUNT(*) > 1;
    IF @msg IS NOT NULL THROW 51010, @msg, 1;

    BEGIN TRANSACTION;
    DECLARE @lock NVARCHAR(60) = N'fin.Stock.' + CONVERT(NVARCHAR(12), @CompanyId), @got INT;
    EXEC @got = sp_getapplock @Resource = @lock, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
    IF @got < 0 THROW 51010, N'Stock is being saved by someone else. Try again.', 1;

    /* what this write touches: the old moves and the new ones */
    CREATE TABLE #t (LocationId INT, GodownId INT, ItemId INT, BatchKey NVARCHAR(40), MoveDate DATE);
    INSERT INTO #t SELECT LocationId, GodownId, ItemId, BatchKey, MoveDate FROM fin.StockMove
    WHERE CompanyId = @CompanyId AND SourceKind = @SourceKind AND SourceId = @SourceId;
    INSERT INTO #t SELECT LocationId, GodownId, ItemId, ISNULL(BatchNo, N''), MoveDate FROM @m;

    DELETE FROM fin.StockMove WHERE CompanyId = @CompanyId AND SourceKind = @SourceKind AND SourceId = @SourceId;

    DECLARE @map TABLE (RowNo INT, StockMoveId BIGINT);
    MERGE fin.StockMove AS t
    USING @m AS m ON 1 = 0
    WHEN NOT MATCHED THEN
        INSERT (CompanyId, LocationId, GodownId, ItemId, BatchNo, ExpiryDate, MoveDate, SourceKind, SourceId, SourceLine, QtyIn, QtyOut, Rate, Value, IsCosted)
        VALUES (@CompanyId, m.LocationId, m.GodownId, m.ItemId, m.BatchNo, m.ExpiryDate, m.MoveDate, @SourceKind, @SourceId, m.SourceLine, m.QtyIn, m.QtyOut,
                CASE WHEN m.QtyIn > 0 THEN ISNULL(m.Rate, 0) END,
                CASE WHEN m.QtyIn > 0 THEN CONVERT(DECIMAL(18,2), ROUND(m.QtyIn * ISNULL(m.Rate, 0), 2)) END,
                CASE WHEN m.QtyIn > 0 THEN 1 ELSE 0 END)
    OUTPUT m.RowNo, inserted.StockMoveId INTO @map (RowNo, StockMoveId);

    INSERT INTO fin.StockMoveSerial (StockMoveId, CompanyId, ItemId, GodownId, SerialNo, Direction)
    SELECT p.StockMoveId, @CompanyId, s.ItemId, m.GodownId, s.SerialNo, CASE WHEN m.QtyIn > 0 THEN 1 ELSE -1 END
    FROM @s s JOIN @m m ON m.RowNo = s.RowNo JOIN @map p ON p.RowNo = s.RowNo;

    /* serial numbers: in stock at most once, never out when not in stock (in that godown) */
    SELECT TOP (1) @msg = N'Serial number ' + x.SerialNo + N' of ' + i.Name +
                          CASE WHEN x.Net > 1 THEN N' is already in stock.' ELSE N' is not in stock.' END
    FROM (SELECT ms.ItemId, ms.SerialNo, SUM(ms.Direction) AS Net FROM fin.StockMoveSerial ms
          WHERE ms.CompanyId = @CompanyId AND ms.ItemId IN (SELECT ItemId FROM #t)
          GROUP BY ms.ItemId, ms.SerialNo HAVING SUM(ms.Direction) NOT IN (0, 1)) x
    JOIN fin.Item i ON i.ItemId = x.ItemId
    ORDER BY x.Net DESC, x.SerialNo;
    IF @msg IS NOT NULL THROW 51010, @msg, 1;
    SELECT TOP (1) @msg = N'Serial number ' + x.SerialNo + N' of ' + i.Name + N' is not in ' + g.Name + N'.'
    FROM (SELECT ms.ItemId, ms.SerialNo, ms.GodownId FROM fin.StockMoveSerial ms
          WHERE ms.CompanyId = @CompanyId AND ms.ItemId IN (SELECT ItemId FROM #t)
          GROUP BY ms.ItemId, ms.SerialNo, ms.GodownId HAVING SUM(ms.Direction) < 0) x
    JOIN fin.Item i ON i.ItemId = x.ItemId JOIN fin.Godown g ON g.GodownId = x.GodownId
    ORDER BY x.SerialNo;
    IF @msg IS NOT NULL THROW 51010, @msg, 1;

    /* negative stock: the day-end balance of each godown and batch, from the first date touched */
    DECLARE @tenantMode TINYINT = CASE (SELECT TOP (1) SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Stock.Negative')
                                      WHEN N'Allow' THEN 1 WHEN N'Block' THEN 3 ELSE 2 END;
    SELECT k.LocationId, k.GodownId, k.ItemId, k.BatchKey, MIN(k.MoveDate) AS FromDate,
           COALESCE(NULLIF(MAX(ISNULL(i.NegativeStock, 0)), 0), @tenantMode) AS Mode
    INTO #k
    FROM #t k JOIN fin.Item i ON i.ItemId = k.ItemId
    GROUP BY k.LocationId, k.GodownId, k.ItemId, k.BatchKey;

    ;WITH d AS (
        SELECT k.LocationId, k.GodownId, k.ItemId, k.BatchKey, k.Mode, mv.MoveDate, SUM(mv.QtyIn - mv.QtyOut) AS Net
        FROM #k k JOIN fin.StockMove mv ON mv.CompanyId = @CompanyId AND mv.ItemId = k.ItemId AND mv.LocationId = k.LocationId
                                       AND mv.GodownId = k.GodownId AND mv.BatchKey = k.BatchKey AND mv.MoveDate >= k.FromDate
        WHERE k.Mode > 1
        GROUP BY k.LocationId, k.GodownId, k.ItemId, k.BatchKey, k.Mode, mv.MoveDate),
    r AS (
        SELECT d.*, ISNULL((SELECT SUM(b.QtyIn - b.QtyOut) FROM fin.StockMove b
                            WHERE b.CompanyId = @CompanyId AND b.ItemId = d.ItemId AND b.LocationId = d.LocationId AND b.GodownId = d.GodownId
                              AND b.BatchKey = d.BatchKey AND b.MoveDate < (SELECT k.FromDate FROM #k k WHERE k.LocationId = d.LocationId
                                  AND k.GodownId = d.GodownId AND k.ItemId = d.ItemId AND k.BatchKey = d.BatchKey)), 0)
               + SUM(d.Net) OVER (PARTITION BY d.LocationId, d.GodownId, d.ItemId, d.BatchKey ORDER BY d.MoveDate ROWS UNBOUNDED PRECEDING) AS Bal
        FROM d),
    f AS (
        SELECT r.*, ROW_NUMBER() OVER (PARTITION BY r.LocationId, r.GodownId, r.ItemId, r.BatchKey ORDER BY r.MoveDate) AS Rn
        FROM r WHERE r.Bal < 0)
    SELECT f.Mode, N'Not enough stock of ' + i.Name + CASE WHEN f.BatchKey <> N'' THEN N' (batch ' + f.BatchKey + N')' ELSE N'' END
           + N' in ' + g.Name + N' on ' + FORMAT(f.MoveDate, 'dd-MM-yyyy') + N': short by '
           + FORMAT(-f.Bal, '0.####') + N' ' + u.Symbol + N'.' AS Message
    INTO #neg
    FROM f JOIN fin.Item i ON i.ItemId = f.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId JOIN fin.Godown g ON g.GodownId = f.GodownId
    WHERE f.Rn = 1;

    SELECT TOP (1) @msg = Message FROM #neg WHERE Mode = 3 ORDER BY Message;
    IF @msg IS NOT NULL THROW 51010, @msg, 1;
    SELECT @Warnings = STRING_AGG(Message, NCHAR(10)) WITHIN GROUP (ORDER BY Message) FROM #neg WHERE Mode = 2;

    /* the month balances of what was touched */
    SELECT DISTINCT LocationId, GodownId, ItemId, YEAR(MoveDate) * 100 + MONTH(MoveDate) AS Ym INTO #ym FROM #t;
    DELETE b FROM fin.StockMonthBalance b JOIN #ym y ON y.LocationId = b.LocationId AND y.GodownId = b.GodownId AND y.ItemId = b.ItemId AND y.Ym = b.Ym
    WHERE b.CompanyId = @CompanyId;
    INSERT INTO fin.StockMonthBalance (CompanyId, LocationId, GodownId, ItemId, Ym, QtyIn, QtyOut, ValueIn, ValueOut)
    SELECT @CompanyId, y.LocationId, y.GodownId, y.ItemId, y.Ym, SUM(mv.QtyIn), SUM(mv.QtyOut),
           SUM(CASE WHEN mv.QtyIn > 0 THEN ISNULL(mv.Value, 0) ELSE 0 END), SUM(CASE WHEN mv.QtyOut > 0 THEN ISNULL(mv.Value, 0) ELSE 0 END)
    FROM #ym y JOIN fin.StockMove mv ON mv.CompanyId = @CompanyId AND mv.ItemId = y.ItemId AND mv.LocationId = y.LocationId AND mv.GodownId = y.GodownId
                                    AND mv.MoveDate >= DATEFROMPARTS(y.Ym / 100, y.Ym % 100, 1) AND mv.MoveDate < DATEADD(MONTH, 1, DATEFROMPARTS(y.Ym / 100, y.Ym % 100, 1))
    GROUP BY y.LocationId, y.GodownId, y.ItemId, y.Ym;

    /* the cost of each item and branch is worked out again from the first date touched */
    MERGE fin.CostRecalcQueue AS q
    USING (SELECT ItemId, LocationId, MIN(MoveDate) AS FromDate FROM #t GROUP BY ItemId, LocationId) AS n
       ON q.CompanyId = @CompanyId AND q.ItemId = n.ItemId AND q.LocationId = n.LocationId
    WHEN MATCHED AND n.FromDate < q.FromDate THEN UPDATE SET FromDate = n.FromDate, QueuedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHEN NOT MATCHED THEN INSERT (CompanyId, ItemId, LocationId, FromDate) VALUES (@CompanyId, n.ItemId, n.LocationId, n.FromDate);

    COMMIT TRANSACTION;
    DROP TABLE #t; DROP TABLE #k; DROP TABLE #neg; DROP TABLE #ym;
END
GO

/* -----------------------------------------------------------------------------
   3. The stock openings of a branch as its first moves (dated the books start)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Stock_SyncOpenings
    @CompanyId  INT,
    @LocationId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @d DATE = COALESCE(
        TRY_CONVERT(DATE, (SELECT TOP (1) SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), 23),
        (SELECT MIN(StartDate) FROM fin.FinancialYear WHERE CompanyId = @CompanyId AND IsBooksStartYear = 1),
        CONVERT(DATE, '2000-01-01'));
    DECLARE @j NVARCHAR(MAX) = (
        SELECT o.StockOpeningId AS [lineNo], o.LocationId AS locationId, o.GodownId AS godownId, o.ItemId AS itemId, o.BatchNo AS batchNo,
               o.ExpiryDate AS expiryDate, @d AS [date], o.Qty AS qtyIn, 0 AS qtyOut, o.Rate AS rate,
               JSON_QUERY(ISNULL((SELECT N'[' + STRING_AGG(N'"' + STRING_ESCAPE(s.SerialNo, 'json') + N'"', N',') + N']'
                                  FROM fin.StockOpeningSerial s WHERE s.StockOpeningId = o.StockOpeningId), N'[]')) AS serials
        FROM fin.StockOpening o
        WHERE o.CompanyId = @CompanyId AND o.LocationId = @LocationId
        FOR JSON PATH, INCLUDE_NULL_VALUES);
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 0, @SourceId = @LocationId, @Moves = @j;
END
GO

/* script 88's, and the moves of the openings follow (inside the save's transaction) */
CREATE OR ALTER PROCEDURE fin.sp_StockOpening_Recompute
    @CompanyId  INT,
    @LocationId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @LedgerId INT = (SELECT TOP (1) LedgerId FROM fin.Ledger WHERE CompanyId = @CompanyId AND SystemKey = 'OPENING_STOCK');
    IF @LedgerId IS NOT NULL
    BEGIN
        DECLARE @Value DECIMAL(18,2) = ISNULL((SELECT SUM(Amount) FROM fin.StockOpening WHERE CompanyId = @CompanyId AND LocationId = @LocationId), 0);
        IF @Value = 0
            DELETE FROM fin.LedgerOpening WHERE LedgerId = @LedgerId AND LocationId = @LocationId;
        ELSE IF EXISTS (SELECT 1 FROM fin.LedgerOpening WHERE LedgerId = @LedgerId AND LocationId = @LocationId)
            UPDATE fin.LedgerOpening SET Amount = @Value, DrCr = 'D' WHERE LedgerId = @LedgerId AND LocationId = @LocationId;
        ELSE
            INSERT INTO fin.LedgerOpening (LedgerId, LocationId, CompanyId, Amount, DrCr) VALUES (@LedgerId, @LocationId, @CompanyId, @Value, 'D');
    END
    EXEC fin.sp_Stock_SyncOpenings @CompanyId = @CompanyId, @LocationId = @LocationId;
END
GO

/* -----------------------------------------------------------------------------
   4. Stock of an item on a date (NULL = today and later too): by branch, godown and batch;
      result 2: its serial numbers in stock (serial items).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Stock_OnHand
    @CompanyId  INT,
    @ItemId     INT,
    @LocationId INT = NULL,
    @GodownId   INT = NULL,
    @AsOn       DATE = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT mv.LocationId, l.LocationName, mv.GodownId, g.Name AS GodownName, NULLIF(mv.BatchKey, N'') AS BatchNo,
           MAX(mv.ExpiryDate) AS ExpiryDate, SUM(mv.QtyIn - mv.QtyOut) AS Qty
    FROM fin.StockMove mv
    JOIN fin.Godown g ON g.GodownId = mv.GodownId
    LEFT JOIN dbo.Locations l ON l.LocationId = mv.LocationId
    WHERE mv.CompanyId = @CompanyId AND mv.ItemId = @ItemId
      AND (@LocationId IS NULL OR mv.LocationId = @LocationId)
      AND (@GodownId IS NULL OR mv.GodownId = @GodownId)
      AND (@AsOn IS NULL OR mv.MoveDate <= @AsOn)
    GROUP BY mv.LocationId, l.LocationName, mv.GodownId, g.Name, mv.BatchKey
    HAVING SUM(mv.QtyIn - mv.QtyOut) <> 0
    ORDER BY l.LocationName, g.Name, mv.BatchKey;

    SELECT ms.SerialNo, ms.GodownId, g.Name AS GodownName, mv.LocationId
    FROM fin.StockMoveSerial ms
    JOIN fin.StockMove mv ON mv.StockMoveId = ms.StockMoveId
    JOIN fin.Godown g ON g.GodownId = ms.GodownId
    WHERE ms.CompanyId = @CompanyId AND ms.ItemId = @ItemId
      AND (@LocationId IS NULL OR mv.LocationId = @LocationId)
      AND (@GodownId IS NULL OR ms.GodownId = @GodownId)
      AND (@AsOn IS NULL OR mv.MoveDate <= @AsOn)
    GROUP BY ms.SerialNo, ms.GodownId, g.Name, mv.LocationId
    HAVING SUM(ms.Direction) > 0
    ORDER BY ms.SerialNo;
END
GO

/* -----------------------------------------------------------------------------
   5. The item list: the Stock column from the moves (script 88's otherwise)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Item_List
    @CompanyId    INT,
    @Kind         TINYINT = NULL,          -- 1 goods, 2 services
    @Source       CHAR(1) = NULL,          -- P products, S spare parts, F Finance only
    @GroupId      INT = NULL,              -- with its sub-groups; 0 = Primary (no group)
    @Find         NVARCHAR(100) = NULL,
    @ShowInactive BIT = 0,
    @Skip         INT = 0,
    @Take         INT = 100
AS
BEGIN
    SET NOCOUNT ON;
    SET @Find = NULLIF(LTRIM(RTRIM(@Find)), N'');
    IF @Take IS NULL OR @Take < 1 OR @Take > 500 SET @Take = 100;
    IF @Skip IS NULL OR @Skip < 0 SET @Skip = 0;
    DECLARE @Like NVARCHAR(110) = N'%' + REPLACE(REPLACE(REPLACE(@Find, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    DECLARE @groups TABLE (ItemGroupId INT PRIMARY KEY);
    IF @GroupId > 0
    BEGIN
        ;WITH t AS (SELECT ItemGroupId, 0 AS Depth FROM fin.ItemGroup WHERE ItemGroupId = @GroupId AND CompanyId = @CompanyId
                   UNION ALL SELECT g.ItemGroupId, t.Depth + 1 FROM fin.ItemGroup g JOIN t ON g.ParentId = t.ItemGroupId WHERE t.Depth < 50)
        INSERT INTO @groups SELECT DISTINCT ItemGroupId FROM t;
    END

    SELECT i.ItemId, i.Kind, i.ProductMasterId, i.SparePartId
    INTO #base
    FROM fin.Item i
    WHERE i.CompanyId = @CompanyId
      AND (@ShowInactive = 1 OR i.IsActive = 1)
      AND (@GroupId IS NULL OR (@GroupId = 0 AND i.ItemGroupId IS NULL) OR i.ItemGroupId IN (SELECT ItemGroupId FROM @groups))
      AND (@Find IS NULL OR i.Name LIKE @Like OR i.Code LIKE @Like OR i.Barcode LIKE @Like OR i.HsnCode LIKE @Find + N'%');

    SELECT COUNT(*) AS AllCount,
           SUM(CASE WHEN Kind = 1 THEN 1 ELSE 0 END) AS Goods,
           SUM(CASE WHEN Kind = 2 THEN 1 ELSE 0 END) AS Services,
           SUM(CASE WHEN ProductMasterId IS NOT NULL THEN 1 ELSE 0 END) AS FromProducts,
           SUM(CASE WHEN SparePartId IS NOT NULL THEN 1 ELSE 0 END) AS FromSpareParts,
           SUM(CASE WHEN ProductMasterId IS NULL AND SparePartId IS NULL THEN 1 ELSE 0 END) AS FinanceOnly
    FROM #base;

    SELECT i.ItemId, i.Kind, i.Name, i.Code, i.Barcode, i.ItemGroupId, g.Name AS GroupName, i.BaseUnitId, u.Symbol AS UnitSymbol,
           i.HsnCode, i.Taxability, i.SalesRate, i.Mrp, i.ProductMasterId, i.SparePartId, i.IsActive,
           (SELECT SUM(sb.QtyIn - sb.QtyOut) FROM fin.StockMonthBalance sb WHERE sb.CompanyId = @CompanyId AND sb.ItemId = i.ItemId) AS StockQty,
           COUNT(*) OVER () AS Total
    FROM #base b
    JOIN fin.Item i ON i.ItemId = b.ItemId
    JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    LEFT JOIN fin.ItemGroup g ON g.ItemGroupId = i.ItemGroupId
    WHERE (@Kind IS NULL OR b.Kind = @Kind)
      AND (@Source IS NULL OR (@Source = 'P' AND b.ProductMasterId IS NOT NULL) OR (@Source = 'S' AND b.SparePartId IS NOT NULL)
           OR (@Source = 'F' AND b.ProductMasterId IS NULL AND b.SparePartId IS NULL))
    ORDER BY i.Name
    OFFSET @Skip ROWS FETCH NEXT @Take ROWS ONLY;

    DROP TABLE #base;
END
GO

/* -----------------------------------------------------------------------------
   6. The openings already saved become moves (again on every run)
   ----------------------------------------------------------------------------- */
DECLARE @c INT, @l INT;
DECLARE b CURSOR LOCAL FAST_FORWARD FOR SELECT DISTINCT CompanyId, LocationId FROM fin.StockOpening;
OPEN b;
FETCH NEXT FROM b INTO @c, @l;
WHILE @@FETCH_STATUS = 0
BEGIN
    EXEC fin.sp_Stock_SyncOpenings @CompanyId = @c, @LocationId = @l;
    FETCH NEXT FROM b INTO @c, @l;
END
CLOSE b; DEALLOCATE b;
GO

SET NOEXEC OFF;
GO
