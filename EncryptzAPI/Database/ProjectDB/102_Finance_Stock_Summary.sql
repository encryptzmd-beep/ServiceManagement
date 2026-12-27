/* =============================================================================
   102_Finance_Stock_Summary.sql   (Finance page 37: Stock Summary and Stock Item Ledger)

   What the branch has in stock and what it is worth, and the cost behind it.

   COSTING (first part of the costing worker, F4.1). A sale takes stock out without a cost; the item and
   branch are put in fin.CostRecalcQueue (script 93). The API takes the queue, works the cost of every
   movement of that item and branch out again (Average or FIFO, EncryptzBL StockCosting) and writes only
   the movements whose cost changed. NO voucher, posting or ledger balance is touched.

     fin.StockCostState        NEW  the method an item was last costed with at a branch (a changed
                                    method queues the item again)
     fin.sp_Grv_Revalue        again (script 96's) and it now queues the items whose value changed
     fin.sp_StockCost_Pending  the items waiting for their cost
     fin.sp_StockCost_Load     the movements of one item at one branch
     fin.sp_StockCost_Apply    writes the changed costs, unless stock moved in the meantime

   REPORT (read only)
     fin.sp_StockSummary       opening, in, out by item and godown; closing by batch
     fin.sp_StockItemLedger    the movements of an item with the running balance

   Runs AFTER 101. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in Users & Roles (MainDB 124).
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
ELSE IF OBJECT_ID('fin.sp_SalesReturn_Save') IS NULL OR OBJECT_ID('fin.StockMove') IS NULL OR OBJECT_ID('fin.sp_Grv_Revalue') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no sales return yet. Run script 100 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The method an item was last costed with at a branch
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.StockCostState') IS NULL
CREATE TABLE fin.StockCostState
(
    CompanyId  INT          NOT NULL,
    ItemId     INT          NOT NULL,
    LocationId INT          NOT NULL,
    Costing    TINYINT      NOT NULL,                   -- 1 Average, 2 FIFO
    CostedAt   DATETIME2(0) NOT NULL CONSTRAINT DF_fin_StockCostState_CostedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT PK_fin_StockCostState PRIMARY KEY (CompanyId, ItemId, LocationId)
);
GO

/* -----------------------------------------------------------------------------
   2. Script 96's, and the items whose value changed are costed again
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Grv_Revalue
    @CompanyId INT,
    @GrvId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @v TABLE (LineNum INT PRIMARY KEY, Value DECIMAL(18,2));
    INSERT INTO @v
    SELECT g.LineNum,
           CONVERT(DECIMAL(18,2), ISNULL(b.Value, 0)
             + CASE WHEN g.Qty * g.Factor > ISNULL(b.QtyBase, 0) THEN (g.Qty * g.Factor - ISNULL(b.QtyBase, 0)) * g.Taxable / NULLIF(g.Qty * g.Factor, 0) ELSE 0 END)
    FROM fin.VoucherItem g
    OUTER APPLY (SELECT SUM((c.Qty + ISNULL(c.FreeQty, 0)) * c.Factor) AS QtyBase, SUM(ISNULL(c.StockValue, c.Taxable)) AS Value
                 FROM fin.VoucherItem c JOIN fin.Voucher cv ON cv.VoucherId = c.VoucherId AND cv.Status <> 3 AND cv.VoucherTypeId = 2
                 WHERE c.SourceItemId = g.VoucherItemId) b
    WHERE g.VoucherId = @GrvId AND g.CompanyId = @CompanyId;

    DECLARE @changed TABLE (ItemId INT, LocationId INT, MoveDate DATE);
    UPDATE m SET Value = v.Value, Rate = CONVERT(DECIMAL(18,4), v.Value / NULLIF(m.QtyIn, 0))
    OUTPUT inserted.ItemId, inserted.LocationId, inserted.MoveDate INTO @changed
    FROM fin.StockMove m JOIN @v v ON v.LineNum = m.SourceLine
    WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @GrvId AND m.QtyIn > 0
      AND ISNULL(m.Value, -1) <> v.Value;

    UPDATE b SET ValueIn = ISNULL((SELECT SUM(ISNULL(x.Value, 0)) FROM fin.StockMove x
                                   WHERE x.CompanyId = b.CompanyId AND x.LocationId = b.LocationId AND x.GodownId = b.GodownId AND x.ItemId = b.ItemId
                                     AND x.QtyIn > 0 AND YEAR(x.MoveDate) * 100 + MONTH(x.MoveDate) = b.Ym), 0)
    FROM fin.StockMonthBalance b
    WHERE b.CompanyId = @CompanyId
      AND EXISTS (SELECT 1 FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @GrvId
                    AND m.LocationId = b.LocationId AND m.GodownId = b.GodownId AND m.ItemId = b.ItemId
                    AND YEAR(m.MoveDate) * 100 + MONTH(m.MoveDate) = b.Ym);

    MERGE fin.CostRecalcQueue AS q
    USING (SELECT ItemId, LocationId, MIN(MoveDate) AS FromDate FROM @changed GROUP BY ItemId, LocationId) AS n
       ON q.CompanyId = @CompanyId AND q.ItemId = n.ItemId AND q.LocationId = n.LocationId
    WHEN MATCHED AND n.FromDate < q.FromDate THEN UPDATE SET FromDate = n.FromDate, QueuedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHEN NOT MATCHED THEN INSERT (CompanyId, ItemId, LocationId, FromDate) VALUES (@CompanyId, n.ItemId, n.LocationId, n.FromDate);
END
GO

/* -----------------------------------------------------------------------------
   3. The items waiting for their cost (a changed costing method queues the item first)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockCost_Pending
    @CompanyId  INT,
    @LocationId INT = NULL,
    @Take       INT = 200
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @default TINYINT = CASE (SELECT TOP (1) SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Stock.Costing')
                                    WHEN N'FIFO' THEN 2 ELSE 1 END;
    INSERT INTO fin.CostRecalcQueue (CompanyId, ItemId, LocationId, FromDate)
    SELECT s.CompanyId, s.ItemId, s.LocationId, CONVERT(DATE, '2000-01-01')
    FROM fin.StockCostState s JOIN fin.Item i ON i.ItemId = s.ItemId
    WHERE s.CompanyId = @CompanyId AND s.Costing <> ISNULL(i.Costing, @default)
      AND NOT EXISTS (SELECT 1 FROM fin.CostRecalcQueue q WITH (UPDLOCK, HOLDLOCK) WHERE q.CompanyId = s.CompanyId AND q.ItemId = s.ItemId AND q.LocationId = s.LocationId);

    SELECT TOP (@Take) q.ItemId, q.LocationId
    FROM fin.CostRecalcQueue q
    WHERE q.CompanyId = @CompanyId AND (@LocationId IS NULL OR q.LocationId = @LocationId)
    ORDER BY q.QueuedAt, q.ItemId, q.LocationId;
END
GO

/* -----------------------------------------------------------------------------
   4. The movements of one item at one branch, to work the cost out.
      Result 1: Costing (1 Average, 2 FIFO) and the stamp (Moves, MaxId, InValue) checked by Apply.
      Result 2: the movements. FixedValue: a purchase return goes out at the cost of its bill line.
                FromMoveId: a sales return's sale, or a purchase return's purchase (its own movement).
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
           ISNULL((SELECT SUM(m.Value) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.ItemId = @ItemId AND m.LocationId = @LocationId AND m.QtyIn > 0), 0) AS InValue
    FROM fin.Item i
    WHERE i.ItemId = @ItemId AND i.CompanyId = @CompanyId;

    SELECT m.StockMoveId, m.MoveDate, CONVERT(INT, m.SourceKind) AS SourceKind, m.SourceId, m.SourceLine, m.QtyIn, m.QtyOut, m.Rate, m.Value, m.IsCosted,
           CONVERT(INT, ISNULL(v.VoucherTypeId, 0)) AS VoucherTypeId,
           CASE WHEN v.VoucherTypeId = 8 AND m.QtyOut > 0 AND x.SourceItemId IS NOT NULL THEN x.StockValue END AS FixedValue,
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
    WHERE m.CompanyId = @CompanyId AND m.ItemId = @ItemId AND m.LocationId = @LocationId;
END
GO

/* -----------------------------------------------------------------------------
   5. Write the costs that changed. @Rows: [{ id, rate, value }].
      Done = 0 (nothing written, the item stays queued) when stock moved since the load.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockCost_Apply
    @CompanyId  INT,
    @ItemId     INT,
    @LocationId INT,
    @Costing    INT,
    @Moves      INT,
    @MaxId      BIGINT,
    @InValue    DECIMAL(18,2),
    @Rows       NVARCHAR(MAX)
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
    IF @n <> @Moves OR @id <> @MaxId OR @in <> @InValue BEGIN ROLLBACK TRANSACTION; SELECT CAST(0 AS BIT) AS Done; RETURN; END

    DECLARE @changed TABLE (GodownId INT, Ym INT);
    UPDATE m SET Rate = j.rate, Value = j.value, IsCosted = 1
    OUTPUT inserted.GodownId, YEAR(inserted.MoveDate) * 100 + MONTH(inserted.MoveDate) INTO @changed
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

    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Done;
END
GO

/* -----------------------------------------------------------------------------
   6. Stock Summary of a branch for a period.
      Opening = everything before the period, and the opening stock itself (dated the books start).
      Whole months come from the month balances, the days at the ends from the movements.
      Result 1: the figures by item and godown.   Result 2: the items.   Result 3: every item group.
      Result 4: the godowns of the branch.        Result 5: closing quantity by batch and godown.
      Result 6: the items still waiting for their cost.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockSummary
    @CompanyId  INT,
    @LocationId INT,
    @From       DATE,
    @To         DATE,
    @AllItems   BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @firstOfFrom DATE = DATEFROMPARTS(YEAR(@From), MONTH(@From), 1);
    DECLARE @m1 DATE = CASE WHEN @From = @firstOfFrom THEN @From ELSE DATEADD(MONTH, 1, @firstOfFrom) END;           -- the first whole month
    DECLARE @m2 DATE = CASE WHEN @To = EOMONTH(@To) THEN DATEADD(DAY, 1, @To) ELSE DATEFROMPARTS(YEAR(@To), MONTH(@To), 1) END;  -- the day after the last one
    IF @m1 >= @m2 SELECT @m1 = DATEADD(DAY, 1, @To), @m2 = DATEADD(DAY, 1, @To);                                     -- no whole month: movements only
    DECLARE @ymFrom INT = YEAR(@From) * 100 + MONTH(@From), @ym1 INT = YEAR(@m1) * 100 + MONTH(@m1), @ym2 INT = YEAR(@m2) * 100 + MONTH(@m2);

    CREATE TABLE #f (ItemId INT, GodownId INT, OpenQty DECIMAL(18,4), OpenValue DECIMAL(18,2), InQty DECIMAL(18,4), InValue DECIMAL(18,2), OutQty DECIMAL(18,4), OutValue DECIMAL(18,2));
    -- the months before the period
    INSERT INTO #f SELECT b.ItemId, b.GodownId, SUM(b.QtyIn - b.QtyOut), SUM(b.ValueIn - b.ValueOut), 0, 0, 0, 0
    FROM fin.StockMonthBalance b WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.Ym < @ymFrom GROUP BY b.ItemId, b.GodownId;
    -- the whole months of the period
    IF @m1 < @m2
        INSERT INTO #f SELECT b.ItemId, b.GodownId, 0, 0, SUM(b.QtyIn), SUM(b.ValueIn), SUM(b.QtyOut), SUM(b.ValueOut)
        FROM fin.StockMonthBalance b WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.Ym >= @ym1 AND b.Ym < @ym2 GROUP BY b.ItemId, b.GodownId;
    -- the days of the first month before the period
    IF @From > @firstOfFrom
        INSERT INTO #f SELECT m.ItemId, m.GodownId, SUM(m.QtyIn - m.QtyOut), SUM(CASE WHEN m.QtyIn > 0 THEN ISNULL(m.Value, 0) ELSE -ISNULL(m.Value, 0) END), 0, 0, 0, 0
        FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.MoveDate >= @firstOfFrom AND m.MoveDate < @From GROUP BY m.ItemId, m.GodownId;
    -- the days of the period outside whole months
    INSERT INTO #f SELECT m.ItemId, m.GodownId, 0, 0, SUM(m.QtyIn), SUM(CASE WHEN m.QtyIn > 0 THEN ISNULL(m.Value, 0) ELSE 0 END),
                          SUM(m.QtyOut), SUM(CASE WHEN m.QtyOut > 0 THEN ISNULL(m.Value, 0) ELSE 0 END)
    FROM fin.StockMove m
    WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.MoveDate >= @From AND m.MoveDate <= @To
      AND (m.MoveDate < @m1 OR m.MoveDate >= @m2)
    GROUP BY m.ItemId, m.GodownId;
    -- the opening stock dated inside the period is opening, not inward
    INSERT INTO #f SELECT m.ItemId, m.GodownId, SUM(m.QtyIn), SUM(ISNULL(m.Value, 0)), -SUM(m.QtyIn), -SUM(ISNULL(m.Value, 0)), 0, 0
    FROM fin.StockMove m
    WHERE m.CompanyId = @CompanyId AND m.SourceKind = 0 AND m.SourceId = @LocationId AND m.MoveDate >= @From AND m.MoveDate <= @To
    GROUP BY m.ItemId, m.GodownId;

    SELECT f.ItemId, f.GodownId, SUM(f.OpenQty) AS OpenQty, SUM(f.OpenValue) AS OpenValue, SUM(f.InQty) AS InQty, SUM(f.InValue) AS InValue,
           SUM(f.OutQty) AS OutQty, SUM(f.OutValue) AS OutValue
    INTO #s
    FROM #f f GROUP BY f.ItemId, f.GodownId
    HAVING SUM(f.OpenQty) <> 0 OR SUM(f.InQty) <> 0 OR SUM(f.OutQty) <> 0 OR SUM(f.OpenValue) <> 0;

    SELECT ItemId, GodownId, OpenQty, OpenValue, InQty, InValue, OutQty, OutValue FROM #s;

    SELECT i.ItemId, i.Name, i.Code, i.ItemGroupId, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals, i.TrackBatch, i.TrackSerial
    FROM fin.Item i JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    WHERE i.CompanyId = @CompanyId
      AND (EXISTS (SELECT 1 FROM #s s WHERE s.ItemId = i.ItemId) OR (@AllItems = 1 AND i.Kind = 1 AND i.MaintainStock = 1 AND i.IsActive = 1))
    ORDER BY i.Name;

    SELECT ItemGroupId, ParentId, Name FROM fin.ItemGroup WHERE CompanyId = @CompanyId ORDER BY Name;

    SELECT g.GodownId, g.Name FROM fin.Godown g
    WHERE g.CompanyId = @CompanyId AND g.LocationId = @LocationId AND (g.IsActive = 1 OR EXISTS (SELECT 1 FROM #s s WHERE s.GodownId = g.GodownId))
    ORDER BY g.Name;

    SELECT m.ItemId, m.GodownId, m.BatchKey AS BatchNo, MAX(m.ExpiryDate) AS ExpiryDate, SUM(m.QtyIn - m.QtyOut) AS Qty
    FROM fin.StockMove m JOIN fin.Item i ON i.ItemId = m.ItemId AND i.TrackBatch = 1
    WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.MoveDate <= @To
    GROUP BY m.ItemId, m.GodownId, m.BatchKey
    HAVING SUM(m.QtyIn - m.QtyOut) <> 0;

    SELECT q.ItemId, i.Name FROM fin.CostRecalcQueue q JOIN fin.Item i ON i.ItemId = q.ItemId
    WHERE q.CompanyId = @CompanyId AND q.LocationId = @LocationId ORDER BY i.Name;
END
GO

/* -----------------------------------------------------------------------------
   7. Stock Item Ledger: the movements of an item at the branch with the running balance.
      On one day: inward, then outward, then sales returns (the order the cost is worked out in).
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
           CASE WHEN m.QtyOut > 0 THEN 1 WHEN v.VoucherTypeId = 7 THEN 2 ELSE 0 END AS DayRank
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
