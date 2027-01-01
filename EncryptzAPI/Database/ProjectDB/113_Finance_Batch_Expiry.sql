/* =============================================================================
   ProjectDB · 113 · Finance › Reports › Batch / Expiry (page 45)

   Which batches of the branch are in stock, when they expire, and for one batch where it came from and who has it.
   Read only: everything comes from fin.StockMove of the items that track batches. No new table, nothing is changed.

   ADDS
     fin.sp_StockBatches       the batches in stock on a day, by godown (or also the used up ones; or of one item)
     fin.sp_StockBatchMoves    one batch: its movements and the customers who have it

   Runs AFTER 112. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in
   Users & Roles (MainDB 132).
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
ELSE IF OBJECT_ID('fin.StockMove') IS NULL OR OBJECT_ID('fin.JobWorkLine') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 108 to 112 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   The batches of the branch on a day.
     1  the items with their stock and value in the branch (what the values of the batches are split from)
     2  the batches by godown. The expiry is the batch's, not the godown's: the last of the dates its vouchers carry
     3  item groups   4  godowns   5  items whose cost is still being worked out
   A used up batch (@UsedUp = 1) has one row, with quantity 0, in the godown it was last in.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockBatches
    @CompanyId  INT,
    @LocationId INT,
    @On         DATE,
    @UsedUp     BIT = 0,
    @ItemId     INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    SELECT m.StockMoveId, m.ItemId, m.GodownId, m.BatchKey, m.ExpiryDate, m.MoveDate, m.SourceKind, m.SourceId, m.SourceLine, m.QtyIn, m.QtyOut, m.Value
    INTO #m
    FROM fin.StockMove m
    WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.MoveDate <= @On
      AND m.ItemId IN (SELECT i.ItemId FROM fin.Item i WHERE i.CompanyId = @CompanyId AND i.TrackBatch = 1 AND (@ItemId IS NULL OR i.ItemId = @ItemId));

    SELECT m.ItemId, m.BatchKey, m.GodownId, SUM(m.QtyIn - m.QtyOut) AS Qty, MAX(m.StockMoveId) AS LastMove
    INTO #g
    FROM #m m GROUP BY m.ItemId, m.BatchKey, m.GodownId;

    -- the rows of the list: every godown with stock; a batch without stock anywhere once, when asked for
    SELECT x.ItemId, x.BatchKey, x.GodownId, x.Qty
    INTO #b
    FROM (SELECT g.*, MAX(CASE WHEN g.Qty <> 0 THEN 1 ELSE 0 END) OVER (PARTITION BY g.ItemId, g.BatchKey) AS HasStock,
                 ROW_NUMBER() OVER (PARTITION BY g.ItemId, g.BatchKey ORDER BY g.LastMove DESC) AS Rn
          FROM #g g) x
    WHERE x.Qty <> 0 OR (@UsedUp = 1 AND x.HasStock = 0 AND x.Rn = 1);

    SELECT i.ItemId, i.Name, i.Code, i.ItemGroupId, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals, t.Qty, t.Value
    FROM (SELECT m.ItemId, SUM(m.QtyIn - m.QtyOut) AS Qty, SUM(CASE WHEN m.QtyIn > 0 THEN ISNULL(m.Value, 0) ELSE -ISNULL(m.Value, 0) END) AS Value FROM #m m GROUP BY m.ItemId) t
    JOIN fin.Item i ON i.ItemId = t.ItemId
    JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    WHERE EXISTS (SELECT 1 FROM #b b WHERE b.ItemId = i.ItemId)
    ORDER BY i.Name;

    ;WITH e AS (
        SELECT m.ItemId, m.BatchKey, MAX(m.ExpiryDate) AS ExpiryDate, MIN(m.ExpiryDate) AS FirstExpiry
        FROM #m m GROUP BY m.ItemId, m.BatchKey),
    f AS (  -- how the batch first came into the branch: not by a move between its own godowns, and a return of a customer only when nothing else brought it
        SELECT m.*, v.VoucherTypeId, v.PartyLedgerId,
               ROW_NUMBER() OVER (PARTITION BY m.ItemId, m.BatchKey ORDER BY CASE WHEN v.VoucherTypeId = 7 THEN 1 ELSE 0 END, m.MoveDate, m.SourceKind, m.SourceId, m.SourceLine, m.StockMoveId) AS Rn
        FROM #m m
        LEFT JOIN fin.Voucher v ON m.SourceKind = 1 AND v.VoucherId = m.SourceId
        WHERE m.QtyIn > 0 AND ISNULL(v.VoucherTypeId, 0) NOT IN (17, 20)
          AND (ISNULL(v.VoucherTypeId, 0) <> 18 OR NOT EXISTS (SELECT 1 FROM fin.JobWorkLine w WHERE w.VoucherId = v.VoucherId AND w.LineNum = m.SourceLine AND w.Side = 4)))
    SELECT b.ItemId, b.GodownId, b.BatchKey AS BatchNo, e.ExpiryDate, CASE WHEN e.FirstExpiry <> e.ExpiryDate THEN e.FirstExpiry END AS OtherExpiry, b.Qty,
           f.MoveDate AS InDate,
           CASE WHEN f.StockMoveId IS NULL THEN NULL
                WHEN f.SourceKind = 0 THEN N'Opening stock'
                WHEN f.VoucherTypeId = 13 THEN N'Made here'
                WHEN f.VoucherTypeId = 14 THEN N'Found in a stock count'
                WHEN f.VoucherTypeId = 16 THEN (SELECT CASE r.Kind WHEN 1 THEN l.LocationName ELSE N'Taken back from a transfer' END
                                                FROM fin.BranchTransferReceipt r JOIN fin.BranchTransfer t ON t.VoucherId = r.TransferId JOIN dbo.Locations l ON l.LocationId = t.LocationId
                                                WHERE r.VoucherId = f.SourceId)
                ELSE p.Name END AS InFrom
    FROM #b b
    JOIN e ON e.ItemId = b.ItemId AND e.BatchKey = b.BatchKey
    LEFT JOIN f ON f.ItemId = b.ItemId AND f.BatchKey = b.BatchKey AND f.Rn = 1
    LEFT JOIN fin.Ledger p ON p.LedgerId = f.PartyLedgerId;

    SELECT ItemGroupId, ParentId, Name FROM fin.ItemGroup WHERE CompanyId = @CompanyId ORDER BY Name;

    SELECT g.GodownId, g.Name FROM fin.Godown g
    WHERE g.CompanyId = @CompanyId AND g.LocationId = @LocationId AND (g.IsActive = 1 OR EXISTS (SELECT 1 FROM #b b WHERE b.GodownId = g.GodownId))
    ORDER BY g.Name;

    SELECT q.ItemId, i.Name FROM fin.CostRecalcQueue q JOIN fin.Item i ON i.ItemId = q.ItemId AND i.TrackBatch = 1
    WHERE q.CompanyId = @CompanyId AND q.LocationId = @LocationId AND (@ItemId IS NULL OR q.ItemId = @ItemId) ORDER BY i.Name;
END
GO

/* -----------------------------------------------------------------------------
   One batch of an item in the branch, up to a day.
     1  how many movements, in and out
     2  the movements, oldest first, with the balance (of all, also when only the last @Take are sent)
     3  the customers: what they were sold (invoice, or a delivery note that took the goods) and what came back
   A move between the godowns of the branch, or to a job worker and back unused, changes nothing and is left out,
   as in the Stock Item Ledger.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockBatchMoves
    @CompanyId  INT,
    @LocationId INT,
    @ItemId     INT,
    @BatchNo    NVARCHAR(40),
    @On         DATE,
    @Take       INT = 1000
AS
BEGIN
    SET NOCOUNT ON;
    IF @Take IS NULL OR @Take < 1 OR @Take > 5000 SET @Take = 1000;
    SET @BatchNo = ISNULL(@BatchNo, N'');

    SELECT m.StockMoveId, m.GodownId, m.MoveDate, m.ExpiryDate, m.SourceKind, m.SourceId, m.SourceLine, m.QtyIn, m.QtyOut, v.VoucherTypeId, v.VoucherNo, v.PartyLedgerId,
           CASE WHEN v.VoucherTypeId = 14 THEN 5 WHEN v.VoucherTypeId = 13 THEN 1 WHEN v.VoucherTypeId = 18 THEN 2 WHEN m.QtyOut > 0 THEN 3 WHEN v.VoucherTypeId = 7 THEN 4 ELSE 0 END AS DayRank
    INTO #m
    FROM fin.StockMove m
    LEFT JOIN fin.Voucher v ON m.SourceKind = 1 AND v.VoucherId = m.SourceId
    WHERE m.CompanyId = @CompanyId AND m.ItemId = @ItemId AND m.LocationId = @LocationId AND m.BatchKey = @BatchNo AND m.MoveDate <= @On
      AND ISNULL(v.VoucherTypeId, 0) NOT IN (17, 20)
      AND (ISNULL(v.VoucherTypeId, 0) <> 18 OR NOT EXISTS (SELECT 1 FROM fin.JobWorkLine w WHERE w.VoucherId = v.VoucherId AND w.LineNum = m.SourceLine AND w.Side = 4));

    SELECT COUNT(*) AS Moves, ISNULL(SUM(QtyIn), 0) AS QtyIn, ISNULL(SUM(QtyOut), 0) AS QtyOut FROM #m;

    ;WITH r AS (
        SELECT m.*, SUM(m.QtyIn - m.QtyOut) OVER (ORDER BY m.MoveDate, m.DayRank, m.SourceId, m.SourceLine, m.StockMoveId ROWS UNBOUNDED PRECEDING) AS BalQty,
               ROW_NUMBER() OVER (ORDER BY m.MoveDate DESC, m.DayRank DESC, m.SourceId DESC, m.SourceLine DESC, m.StockMoveId DESC) AS FromEnd
        FROM #m m)
    SELECT r.StockMoveId, r.MoveDate, CASE WHEN r.SourceKind = 1 THEN r.SourceId ELSE 0 END AS VoucherId, CONVERT(INT, ISNULL(r.VoucherTypeId, 0)) AS VoucherTypeId, r.VoucherNo,
           CASE WHEN r.VoucherTypeId = 18 THEN (SELECT CASE w.Side WHEN 2 THEN N'made by ' WHEN 3 THEN N'used by ' ELSE N'lost at ' END
                                                FROM fin.JobWorkLine w WHERE w.VoucherId = r.SourceId AND w.LineNum = r.SourceLine) + p.Name
                WHEN r.VoucherTypeId = 15 THEN N'to ' + tb.LocationName
                WHEN r.VoucherTypeId = 16 THEN CASE br.Kind WHEN 1 THEN N'from ' + fb.LocationName ELSE N'taken back, not sent to ' + tb.LocationName END
                WHEN r.VoucherTypeId = 13 THEN CASE WHEN r.QtyIn > 0 THEN N'made' ELSE N'used' END
                ELSE p.Name END AS PartyName,
           g.Name AS GodownName, r.ExpiryDate, r.QtyIn, r.QtyOut, r.BalQty
    FROM r
    JOIN fin.Godown g ON g.GodownId = r.GodownId
    LEFT JOIN fin.Ledger p ON p.LedgerId = r.PartyLedgerId
    LEFT JOIN fin.BranchTransferReceipt br ON r.VoucherTypeId = 16 AND br.VoucherId = r.SourceId
    LEFT JOIN fin.BranchTransfer bt ON bt.VoucherId = CASE r.VoucherTypeId WHEN 15 THEN r.SourceId WHEN 16 THEN br.TransferId END
    LEFT JOIN dbo.Locations tb ON tb.LocationId = bt.ToLocationId
    LEFT JOIN dbo.Locations fb ON fb.LocationId = bt.LocationId
    WHERE r.FromEnd <= @Take
    ORDER BY r.FromEnd DESC;

    SELECT m.PartyLedgerId AS LedgerId, p.Name, p.Mobile AS Phone, SUM(m.QtyOut) AS Sold, SUM(m.QtyIn) AS Returned
    FROM #m m JOIN fin.Ledger p ON p.LedgerId = m.PartyLedgerId
    WHERE m.VoucherTypeId IN (1, 7, 11)
    GROUP BY m.PartyLedgerId, p.Name, p.Mobile
    ORDER BY SUM(m.QtyOut - m.QtyIn) DESC, p.Name;
END
GO

PRINT 'Batch / Expiry report is ready.';
GO

SET NOEXEC OFF;
GO
