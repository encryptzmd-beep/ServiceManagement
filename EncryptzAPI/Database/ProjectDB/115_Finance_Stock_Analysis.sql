/* =============================================================================
   ProjectDB · 115 · Finance › Reports › Stock Analysis (page 47)

   Three reports of the branch in use: what moves and what stands, what to buy, and how old the stock is.
   Everything is read from the stock movements and the orders. New is only the reorder level of a branch: an item has one
   level for all branches (fin.Item.ReorderLevel); a branch may now have its own.

   ADDS
     fin.ItemBranchLevel              the reorder level of an item at one branch; no row = the level on the item
     IX_fin_StockMove_Day             the movements of a branch by day (the reports of a period read it)
     fin.fn_StockOn                   quantity and value of every item of a branch on a day, as the Stock Summary has them
     fin.fn_StockWentOut              what left the branch for use: sold (less returned), used, sent to other branches
     fin.sp_StockAnalysis_Movement    what went out in a period, the stock and when the item last went out
     fin.sp_StockAnalysis_Reorder     stock, on order, on the way, level, pace, and who sold it last at what rate
     fin.sp_StockAnalysis_Ageing      the days the stock that is left came in
     fin.sp_ItemBranchLevel_Set       the level of an item at a branch, with its line on the Audit Trail
     fin.sp_ItemBranchLevel_Get       the level that counts at a branch (Purchase Order shows it)

   Runs AFTER 114. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in
   Users & Roles (MainDB 134).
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
ELSE IF OBJECT_ID('fin.JobWorkLine') IS NULL OR OBJECT_ID('fin.BranchTransferReceipt') IS NULL OR OBJECT_ID('fin.sp_SerialList') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 108 to 114 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF OBJECT_ID('fin.ItemBranchLevel') IS NULL
CREATE TABLE fin.ItemBranchLevel
(
    CompanyId    INT           NOT NULL,
    LocationId   INT           NOT NULL,                 -- the branch
    ItemId       INT           NOT NULL CONSTRAINT FK_fin_ItemBranchLevel_Item REFERENCES fin.Item (ItemId) ON DELETE CASCADE,
    ReorderLevel DECIMAL(18,4) NOT NULL,                 -- base unit; 0 = never to order at this branch
    ModifiedBy   INT           NULL,
    ModifiedAt   DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_ItemBranchLevel_ModifiedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT PK_fin_ItemBranchLevel PRIMARY KEY (CompanyId, LocationId, ItemId),
    CONSTRAINT CK_fin_ItemBranchLevel_Level CHECK (ReorderLevel >= 0)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_StockMove_Day' AND object_id = OBJECT_ID('fin.StockMove'))
    CREATE INDEX IX_fin_StockMove_Day ON fin.StockMove (CompanyId, LocationId, MoveDate) INCLUDE (ItemId, QtyIn, QtyOut, Value, SourceKind, SourceId, SourceLine);
GO

/* -----------------------------------------------------------------------------
   The stock of a branch at the end of a day: whole months from the month balances, the month of the day from the movements
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_StockOn (@CompanyId INT, @LocationId INT, @On DATE)
RETURNS TABLE
AS
RETURN
    SELECT x.ItemId, SUM(x.Qty) AS Qty, SUM(x.Value) AS Value
    FROM (SELECT b.ItemId, b.QtyIn - b.QtyOut AS Qty, b.ValueIn - b.ValueOut AS Value
          FROM fin.StockMonthBalance b
          WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.Ym < YEAR(@On) * 100 + MONTH(@On)
          UNION ALL
          SELECT m.ItemId, m.QtyIn - m.QtyOut, CASE WHEN m.QtyIn > 0 THEN ISNULL(m.Value, 0) ELSE -ISNULL(m.Value, 0) END
          FROM fin.StockMove m
          WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.MoveDate >= DATEFROMPARTS(YEAR(@On), MONTH(@On), 1) AND m.MoveDate <= @On) x
    GROUP BY x.ItemId;
GO

/* -----------------------------------------------------------------------------
   What went out for use from @From to @To. Out: Sales Invoice, Delivery Note, used in a Stock Journal, sent to another branch,
   used by a job worker. Less: Sales Return, and goods of a transfer that were taken back. Not counted: a move between godowns
   or to a job worker, a return to the supplier, a stock count, goods lost.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_StockWentOut (@CompanyId INT, @LocationId INT, @From DATE, @To DATE)
RETURNS TABLE
AS
RETURN
    SELECT m.ItemId, m.MoveDate, m.QtyOut - m.QtyIn AS Qty
    FROM fin.StockMove m
    JOIN fin.Voucher v ON v.VoucherId = m.SourceId
    WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.SourceKind = 1 AND m.MoveDate >= @From AND m.MoveDate <= @To
      AND ((m.QtyOut > 0 AND (v.VoucherTypeId IN (1, 11, 13, 15)
                              OR (v.VoucherTypeId = 18 AND EXISTS (SELECT 1 FROM fin.JobWorkLine w WHERE w.VoucherId = m.SourceId AND w.LineNum = m.SourceLine AND w.Side = 3))))
        OR (m.QtyIn > 0 AND (v.VoucherTypeId = 7
                             OR (v.VoucherTypeId = 16 AND EXISTS (SELECT 1 FROM fin.BranchTransferReceipt r WHERE r.VoucherId = m.SourceId AND r.Kind = 2)))));
GO

/* -----------------------------------------------------------------------------
   Movement. The period is the last @Days days up to @On, but it does not start before the first stock of the branch: books that
   are 20 days old show the pace of 20 days, not of 90.
     1  the days counted   2  every item in stock, or that went out   3  the groups   4  items whose cost is being worked out
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockAnalysis_Movement
    @CompanyId  INT,
    @LocationId INT,
    @On         DATE,
    @Days       INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @from DATE = DATEADD(DAY, 1 - @Days, @On), @first DATE;
    SELECT @first = MIN(m.MoveDate) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId;
    IF @first > @from AND @first <= @On SET @from = @first;

    SELECT s.ItemId, s.Qty, s.Value INTO #s FROM fin.fn_StockOn(@CompanyId, @LocationId, @On) s;

    SELECT o.ItemId, SUM(o.Qty) AS WentOut, MAX(CASE WHEN o.Qty > 0 THEN o.MoveDate END) AS LastOut
    INTO #o
    FROM fin.fn_StockWentOut(@CompanyId, @LocationId, @from, @On) o GROUP BY o.ItemId;

    SELECT ISNULL(s.ItemId, o.ItemId) AS ItemId, ISNULL(s.Qty, 0) AS Qty, ISNULL(s.Value, 0) AS Value, ISNULL(o.WentOut, 0) AS WentOut, o.LastOut
    INTO #r
    FROM #s s FULL JOIN #o o ON o.ItemId = s.ItemId
    WHERE ISNULL(s.Qty, 0) <> 0 OR ISNULL(o.WentOut, 0) > 0;

    -- nothing went out in the period: when did it last, and when did it come in
    SELECT r.ItemId INTO #q FROM #r r WHERE r.LastOut IS NULL;
    SELECT h.ItemId, MAX(h.MoveDate) AS LastOut INTO #h
    FROM fin.fn_StockWentOut(@CompanyId, @LocationId, '20000101', @from) h
    WHERE h.Qty > 0 AND h.ItemId IN (SELECT ItemId FROM #q) GROUP BY h.ItemId;
    SELECT m.ItemId, MIN(m.MoveDate) AS FirstIn INTO #i
    FROM fin.StockMove m
    WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.QtyIn > 0 AND m.MoveDate <= @On
      AND m.ItemId IN (SELECT q.ItemId FROM #q q WHERE NOT EXISTS (SELECT 1 FROM #h h WHERE h.ItemId = q.ItemId))
    GROUP BY m.ItemId;

    SELECT @from AS [From], DATEDIFF(DAY, @from, @On) + 1 AS Days;

    SELECT r.ItemId, i.Name, i.Code, i.ItemGroupId, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals,
           r.Qty, r.Value, r.WentOut, ISNULL(r.LastOut, h.LastOut) AS LastOut, f.FirstIn
    FROM #r r
    JOIN fin.Item i ON i.ItemId = r.ItemId
    JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    LEFT JOIN #h h ON h.ItemId = r.ItemId
    LEFT JOIN #i f ON f.ItemId = r.ItemId
    ORDER BY i.Name;

    SELECT ItemGroupId, ParentId, Name FROM fin.ItemGroup WHERE CompanyId = @CompanyId ORDER BY Name;

    SELECT q.ItemId, i.Name FROM fin.CostRecalcQueue q JOIN fin.Item i ON i.ItemId = q.ItemId
    WHERE q.CompanyId = @CompanyId AND q.LocationId = @LocationId ORDER BY i.Name;
END
GO

/* -----------------------------------------------------------------------------
   Reorder, as things are today. Every item with a level, and the items without one that are in stock, on order or go out.
     Qty, OnOrder, OnTheWay   base unit. On order = open lines of purchase orders, also of those that wait for approval;
                              on the way = sent by another branch and not received yet
     LastRate                 of one base unit, less the discount, on the last bill (or, without a bill, goods received or order)
     1  the items   2  the groups
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockAnalysis_Reorder
    @CompanyId  INT,
    @LocationId INT,
    @Today      DATE,
    @Days       INT = 90
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @from DATE = DATEADD(DAY, 1 - @Days, @Today), @first DATE;
    SELECT @first = MIN(m.MoveDate) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId;
    IF @first > @from AND @first <= @Today SET @from = @first;

    SELECT s.ItemId, s.Qty INTO #s FROM fin.fn_StockOn(@CompanyId, @LocationId, @Today) s WHERE s.Qty <> 0;

    SELECT o.ItemId, SUM(o.Qty) AS WentOut INTO #o
    FROM fin.fn_StockWentOut(@CompanyId, @LocationId, @from, @Today) o GROUP BY o.ItemId;

    SELECT x.ItemId, SUM((x.Qty - x.ClosedQty) * x.Factor - ISNULL(c.Done, 0)) AS Qty INTO #p
    FROM fin.Voucher v
    JOIN fin.VoucherItem x ON x.VoucherId = v.VoucherId
    OUTER APPLY (SELECT SUM(k.Qty * k.Factor) AS Done FROM fin.VoucherItem k JOIN fin.Voucher kv ON kv.VoucherId = k.VoucherId AND kv.Status <> 3 WHERE k.SourceItemId = x.VoucherItemId) c
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 10 AND v.Status IN (1, 2) AND v.ClosedAt IS NULL
      AND (x.Qty - x.ClosedQty) * x.Factor > ISNULL(c.Done, 0)
    GROUP BY x.ItemId;

    SELECT l.ItemId, SUM(z.OnTheWay) AS Qty INTO #w
    FROM fin.BranchTransfer t
    JOIN fin.Voucher v ON v.VoucherId = t.VoucherId AND v.Status <> 3 AND v.VoucherDate <= @Today
    CROSS APPLY fin.fn_BranchTransferState(t.VoucherId, @Today) z
    JOIN fin.BranchTransferLine l ON l.BranchTransferLineId = z.BranchTransferLineId
    WHERE t.CompanyId = @CompanyId AND t.ToLocationId = @LocationId AND z.OnTheWay > 0
    GROUP BY l.ItemId;

    SELECT i.ItemId, i.Name, i.Code, i.ItemGroupId, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals,
           ISNULL(s.Qty, 0) AS Qty, ISNULL(p.Qty, 0) AS OnOrder, ISNULL(w.Qty, 0) AS OnTheWay, ISNULL(o.WentOut, 0) AS WentOut,
           i.ReorderLevel AS ItemLevel, b.ReorderLevel AS BranchLevel, i.MinOrderQty
    INTO #r
    FROM fin.Item i
    JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    LEFT JOIN fin.ItemBranchLevel b ON b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.ItemId = i.ItemId
    LEFT JOIN #s s ON s.ItemId = i.ItemId
    LEFT JOIN #o o ON o.ItemId = i.ItemId
    LEFT JOIN #p p ON p.ItemId = i.ItemId
    LEFT JOIN #w w ON w.ItemId = i.ItemId
    WHERE i.CompanyId = @CompanyId AND i.Kind = 1 AND i.MaintainStock = 1 AND i.IsActive = 1
      AND (b.ReorderLevel IS NOT NULL OR i.ReorderLevel IS NOT NULL OR s.ItemId IS NOT NULL OR p.ItemId IS NOT NULL OR w.ItemId IS NOT NULL OR o.WentOut > 0);

    ;WITH l AS (
        SELECT x.ItemId, v.PartyLedgerId, x.Rate * (1 - x.DiscountPct / 100) / x.Factor AS Rate, v.VoucherDate,
               ROW_NUMBER() OVER (PARTITION BY x.ItemId ORDER BY CASE v.VoucherTypeId WHEN 2 THEN 0 WHEN 12 THEN 1 ELSE 2 END, v.VoucherDate DESC, v.VoucherId DESC, x.LineNum DESC) AS Rn
        FROM #r r
        JOIN fin.VoucherItem x ON x.CompanyId = @CompanyId AND x.ItemId = r.ItemId
        JOIN fin.Voucher v ON v.VoucherId = x.VoucherId
        WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId IN (2, 10, 12) AND v.Status <> 3)
    SELECT r.ItemId, r.Name, r.Code, r.ItemGroupId, r.UnitSymbol, r.Decimals, r.Qty, r.OnOrder, r.OnTheWay, r.WentOut, DATEDIFF(DAY, @from, @Today) + 1 AS Days,
           r.ItemLevel, r.BranchLevel, r.MinOrderQty, l.PartyLedgerId AS SupplierId, d.Name AS SupplierName, l.VoucherDate AS LastDate, CONVERT(DECIMAL(18,4), NULLIF(l.Rate, 0)) AS LastRate
    FROM #r r
    LEFT JOIN l ON l.ItemId = r.ItemId AND l.Rn = 1
    LEFT JOIN fin.Ledger d ON d.LedgerId = l.PartyLedgerId
    ORDER BY r.Name;

    SELECT ItemGroupId, ParentId, Name FROM fin.ItemGroup WHERE CompanyId = @CompanyId ORDER BY Name;
END
GO

/* -----------------------------------------------------------------------------
   Ageing. What came in first goes out first, so the stock that is left is the last that came in. A sales return, goods of a
   transfer that were taken back and goods found in a count are not new goods: they count only when there is more stock than
   ever came in otherwise, with the first day the item came in. Moves between godowns and to a job worker do not count.
     1  the items in stock   2  the days the stock came in, with the quantity left of each
     3  the items below zero: how many, and their value (they have no age)   4  the groups   5  items whose cost is being worked out
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockAnalysis_Ageing
    @CompanyId  INT,
    @LocationId INT,
    @On         DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT s.ItemId, s.Qty, s.Value INTO #s FROM fin.fn_StockOn(@CompanyId, @LocationId, @On) s WHERE s.Qty <> 0 OR s.Value <> 0;

    SELECT m.ItemId, m.MoveDate, m.QtyIn, m.SourceKind, m.SourceLine, m.SourceId INTO #m
    FROM fin.StockMove m
    WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.QtyIn > 0 AND m.MoveDate <= @On
      AND m.ItemId IN (SELECT s.ItemId FROM #s s WHERE s.Qty > 0);

    ;WITH a AS (
        SELECT m.ItemId, m.MoveDate, m.QtyIn, CASE WHEN m.SourceKind = 0 THEN 1 ELSE 0 END AS Opening,
               CASE WHEN v.VoucherTypeId IN (7, 14) OR (v.VoucherTypeId = 16 AND EXISTS (SELECT 1 FROM fin.BranchTransferReceipt r WHERE r.VoucherId = m.SourceId AND r.Kind = 2)) THEN 0 ELSE 1 END AS IsNew
        FROM #m m
        LEFT JOIN fin.Voucher v ON m.SourceKind = 1 AND v.VoucherId = m.SourceId
        WHERE ISNULL(v.VoucherTypeId, 0) NOT IN (17, 20)
          AND (ISNULL(v.VoucherTypeId, 0) <> 18 OR NOT EXISTS (SELECT 1 FROM fin.JobWorkLine w WHERE w.VoucherId = v.VoucherId AND w.LineNum = m.SourceLine AND w.Side = 4))),
    d AS (SELECT a.ItemId, a.MoveDate, a.IsNew, SUM(a.QtyIn) AS Qty, MAX(a.Opening) AS Opening FROM a GROUP BY a.ItemId, a.MoveDate, a.IsNew),
    r AS (SELECT d.*, SUM(d.Qty) OVER (PARTITION BY d.ItemId ORDER BY d.IsNew DESC, d.MoveDate DESC ROWS UNBOUNDED PRECEDING) - d.Qty AS Newer,
                 MIN(CASE WHEN d.IsNew = 1 THEN d.MoveDate END) OVER (PARTITION BY d.ItemId) AS FirstNew
          FROM d)
    SELECT r.ItemId, CASE WHEN r.IsNew = 1 THEN r.MoveDate ELSE ISNULL(r.FirstNew, r.MoveDate) END AS InDate,
           CASE WHEN r.Qty < s.Qty - r.Newer THEN r.Qty ELSE s.Qty - r.Newer END AS Qty, CONVERT(BIT, r.Opening) AS Opening
    INTO #a
    FROM r JOIN #s s ON s.ItemId = r.ItemId
    WHERE s.Qty > r.Newer;

    SELECT s.ItemId, i.Name, i.Code, i.ItemGroupId, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals, s.Qty, s.Value
    FROM #s s JOIN fin.Item i ON i.ItemId = s.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    WHERE s.Qty > 0 ORDER BY i.Name;

    SELECT a.ItemId, a.InDate, SUM(a.Qty) AS Qty, CONVERT(BIT, MAX(CONVERT(INT, a.Opening))) AS Opening FROM #a a GROUP BY a.ItemId, a.InDate ORDER BY a.ItemId, a.InDate;

    SELECT COUNT(*) AS Items, ISNULL(SUM(s.Value), 0) AS Value FROM #s s WHERE s.Qty <= 0;

    SELECT ItemGroupId, ParentId, Name FROM fin.ItemGroup WHERE CompanyId = @CompanyId ORDER BY Name;

    SELECT q.ItemId, i.Name FROM fin.CostRecalcQueue q JOIN fin.Item i ON i.ItemId = q.ItemId
    WHERE q.CompanyId = @CompanyId AND q.LocationId = @LocationId ORDER BY i.Name;
END
GO

/* -----------------------------------------------------------------------------
   The reorder level of an item at a branch: empty = the level on the item again. On the Audit Trail under the item.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ItemBranchLevel_Set
    @CompanyId  INT,
    @LocationId INT,
    @ItemId     INT,
    @Level      DECIMAL(18,4) = NULL,
    @UserId     INT,
    @Ip         VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @branch NVARCHAR(100) = (SELECT l.LocationName FROM dbo.Locations l WHERE l.LocationId = @LocationId AND l.CompanyId = @CompanyId);
    IF @branch IS NULL THROW 51000, N'Choose a branch first.', 1;
    IF NOT EXISTS (SELECT 1 FROM fin.Item i WHERE i.ItemId = @ItemId AND i.CompanyId = @CompanyId AND i.Kind = 1 AND i.MaintainStock = 1) THROW 51000, N'Item not found, or it keeps no stock.', 1;
    IF @Level < 0 THROW 51000, N'The reorder level cannot be below 0.', 1;

    BEGIN TRANSACTION;
    DECLARE @old DECIMAL(18,4) = (SELECT b.ReorderLevel FROM fin.ItemBranchLevel b WITH (UPDLOCK, HOLDLOCK) WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.ItemId = @ItemId);
    IF ISNULL(@old, -1) <> ISNULL(@Level, -1)
    BEGIN
        IF @Level IS NULL
            DELETE FROM fin.ItemBranchLevel WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND ItemId = @ItemId;
        ELSE IF @old IS NULL
            INSERT INTO fin.ItemBranchLevel (CompanyId, LocationId, ItemId, ReorderLevel, ModifiedBy) VALUES (@CompanyId, @LocationId, @ItemId, @Level, @UserId);
        ELSE
            UPDATE fin.ItemBranchLevel SET ReorderLevel = @Level, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND ItemId = @ItemId;

        DECLARE @changes NVARCHAR(MAX) = (SELECT N'Reorder level, ' + @branch AS field, ISNULL(FORMAT(@old, N'0.####', N'en-US'), N'') AS old, ISNULL(FORMAT(@Level, N'0.####', N'en-US'), N'') AS new FOR JSON PATH);
        EXEC fin.sp_MasterAudit_Write @CompanyId = @CompanyId, @EntityName = 'Item', @EntityId = @ItemId, @Action = 'U', @Changes = @changes, @UserId = @UserId, @Ip = @Ip;
    END
    COMMIT TRANSACTION;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_ItemBranchLevel_Get
    @CompanyId  INT,
    @LocationId INT,
    @ItemId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT b.ReorderLevel FROM fin.ItemBranchLevel b WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.ItemId = @ItemId;
END
GO

PRINT 'Stock Analysis report is ready.';
GO

SET NOEXEC OFF;
GO
