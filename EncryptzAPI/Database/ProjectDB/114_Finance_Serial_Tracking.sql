/* =============================================================================
   ProjectDB · 114 · Finance › Reports › Serial Tracking (page 46)

   Where each serial number is now, who bought it, until when its warranty runs, and every voucher it was on.
   Everything is read from fin.StockMoveSerial. New is only the warranty: its months are typed on the item, and what they were
   on the day of the sale is kept with the sale, so that a later change on the item does not touch what is already sold.

   ADDS
     fin.Item.WarrantyMonths              months of warranty; empty = the linked product's (dbo.ProductMaster), 0 = none
     fin.StockMoveSerial.WarrantyMonths   the months at the sale (Sales Invoice, Delivery Note); empty on what was sold before
                                          this script, or while the item had no months: the item's present months count
     fin.sp_Item_Warranty / _SetWarranty  the months of an item
     fin.fn_SerialMoves                   the movements of serial numbers in a branch, in the order they happened
     fin.sp_SerialList                    where every piece is now: cards, page by page, with find
     fin.sp_SerialHistory                 one piece: the sale, the purchase, every movement
   CHANGES IN PLACE
     fin.sp_Stock_Write                   writes the months with a sale; an edit of the voucher keeps those it had

   Runs AFTER 113. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in
   Users & Roles (MainDB 133).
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
ELSE IF OBJECT_ID('fin.StockMoveSerial') IS NULL OR OBJECT_ID('fin.JobWorkLine') IS NULL OR OBJECT_ID('fin.sp_StockBatches') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 108 to 113 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF COL_LENGTH('fin.Item', 'WarrantyMonths') IS NULL
    ALTER TABLE fin.Item ADD WarrantyMonths SMALLINT NULL;
GO
IF COL_LENGTH('fin.StockMoveSerial', 'WarrantyMonths') IS NULL
    ALTER TABLE fin.StockMoveSerial ADD WarrantyMonths SMALLINT NULL;
GO

/* -----------------------------------------------------------------------------
   The months of an item: its own, and those of the linked product (used while its own are empty)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Item_Warranty
    @CompanyId INT,
    @ItemId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT CONVERT(INT, i.WarrantyMonths) AS WarrantyMonths, CONVERT(INT, p.WarrantyMonths) AS LinkWarrantyMonths
    FROM fin.Item i LEFT JOIN dbo.ProductMaster p ON p.ProductMasterId = i.ProductMasterId
    WHERE i.ItemId = @ItemId AND i.CompanyId = @CompanyId;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Item_SetWarranty
    @CompanyId INT,
    @ItemId    INT,
    @Months    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF @Months < 0 OR @Months > 600 THROW 51010, N'Warranty is 0 to 600 months.', 1;
    UPDATE fin.Item SET WarrantyMonths = @Months
    WHERE ItemId = @ItemId AND CompanyId = @CompanyId AND ISNULL(WarrantyMonths, -1) <> ISNULL(@Months, -1);
END
GO

/* -----------------------------------------------------------------------------
   The movements of serial numbers in a branch. A piece comes in and goes out in turn, so within one day the ins and outs are put
   in turn (Seq), starting with an out when the piece was in stock that morning: the order the vouchers were typed in may differ.
     Net    1 = the piece is in stock of the branch, 0 = it is not
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_SerialMoves (@CompanyId INT, @LocationId INT, @ItemId INT, @SerialNo NVARCHAR(60))
RETURNS TABLE
AS
RETURN
    SELECT x.*, 2 * x.K - CASE WHEN (x.DayOpen > 0 AND x.Direction = -1) OR (x.DayOpen <= 0 AND x.Direction = 1) THEN 1 ELSE 0 END AS Seq
    FROM (
        SELECT ms.StockMoveSerialId, ms.ItemId, ms.SerialNo, ms.GodownId, ms.Direction, ms.WarrantyMonths,
               m.MoveDate, m.SourceKind, m.SourceId, m.SourceLine, CONVERT(INT, ISNULL(v.VoucherTypeId, 0)) AS VoucherTypeId, v.VoucherNo, v.PartyLedgerId,
               SUM(ms.Direction) OVER (PARTITION BY ms.ItemId, ms.SerialNo) AS Net,
               SUM(ms.Direction) OVER (PARTITION BY ms.ItemId, ms.SerialNo ORDER BY m.MoveDate RANGE UNBOUNDED PRECEDING)
                 - SUM(ms.Direction) OVER (PARTITION BY ms.ItemId, ms.SerialNo, m.MoveDate) AS DayOpen,
               ROW_NUMBER() OVER (PARTITION BY ms.ItemId, ms.SerialNo, m.MoveDate, ms.Direction ORDER BY m.SourceKind, m.SourceId, ms.StockMoveSerialId) AS K
        FROM fin.StockMoveSerial ms
        JOIN fin.StockMove m ON m.StockMoveId = ms.StockMoveId AND m.CompanyId = @CompanyId AND m.LocationId = @LocationId
        LEFT JOIN fin.Voucher v ON m.SourceKind = 1 AND v.VoucherId = m.SourceId
        WHERE ms.CompanyId = @CompanyId AND (@ItemId IS NULL OR ms.ItemId = @ItemId) AND (@SerialNo IS NULL OR ms.SerialNo = @SerialNo)
    ) x;
GO

/* -----------------------------------------------------------------------------
   Every piece the branch had, and where it is now.
     State  1 In stock, 2 With customer, 3 At job worker, 4 Back to supplier, 5 To another branch, 6 Used, 7 Not found (stock count), 8 Lost at a job worker
     @Card  0 all, 1 in stock, 2 with customers, 3 warranty ends in 30 days, 4 warranty over, 5 other
     1  how many pieces on each card, and in the list   2  the pieces, the last moved first (a serial number that is the
     find itself before all)   3  the items with serial numbers   4  the godowns with pieces
   The warranty runs from the day of the sale; its last day is the day before the same date after so many months.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_SerialList
    @CompanyId  INT,
    @LocationId INT,
    @Today      DATE,
    @Card       TINYINT = 0,
    @ItemId     INT = NULL,
    @GodownId   INT = NULL,
    @Find       NVARCHAR(100) = NULL,
    @SerialNo   NVARCHAR(60) = NULL,
    @Skip       INT = 0,
    @Take       INT = 100
AS
BEGIN
    SET NOCOUNT ON;
    IF @Take IS NULL OR @Take < 1 OR @Take > 5000 SET @Take = 100;
    IF @Skip IS NULL OR @Skip < 0 SET @Skip = 0;
    SET @Find = NULLIF(LTRIM(RTRIM(@Find)), N'');
    DECLARE @Like NVARCHAR(320) = N'%' + REPLACE(REPLACE(REPLACE(@Find, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    SELECT f.* INTO #m FROM fin.fn_SerialMoves(@CompanyId, @LocationId, CASE WHEN @SerialNo IS NULL THEN NULL ELSE @ItemId END, @SerialNo) f OPTION (RECOMPILE);

    ;WITH l AS (SELECT m.*, ROW_NUMBER() OVER (PARTITION BY m.ItemId, m.SerialNo ORDER BY m.MoveDate DESC, m.Seq DESC) AS FromEnd FROM #m m),
    f AS (  -- how the piece first came into the branch, as on Batch / Expiry
        SELECT m.*, ROW_NUMBER() OVER (PARTITION BY m.ItemId, m.SerialNo ORDER BY CASE WHEN m.VoucherTypeId = 7 THEN 1 ELSE 0 END, m.MoveDate, m.Seq) AS Rn
        FROM #m m
        WHERE m.Direction = 1 AND m.VoucherTypeId NOT IN (17, 20)
          AND (m.VoucherTypeId <> 18 OR NOT EXISTS (SELECT 1 FROM fin.JobWorkLine w WHERE w.VoucherId = m.SourceId AND w.LineNum = m.SourceLine AND w.Side = 4))),
    s AS (
        SELECT l.*, g.Name AS GodownName, w.Side,
               CASE WHEN l.Net > 0 THEN CASE WHEN g.Kind = 5 THEN 3 ELSE 1 END
                    WHEN l.VoucherTypeId IN (1, 11) THEN 2 WHEN l.VoucherTypeId = 8 THEN 4 WHEN l.VoucherTypeId = 15 THEN 5 WHEN l.VoucherTypeId = 14 THEN 7
                    WHEN l.VoucherTypeId = 18 AND w.Side = 5 THEN 8 ELSE 6 END AS State
        FROM l JOIN fin.Godown g ON g.GodownId = l.GodownId
        LEFT JOIN fin.JobWorkLine w ON l.VoucherTypeId = 18 AND w.VoucherId = l.SourceId AND w.LineNum = l.SourceLine
        WHERE l.FromEnd = 1),
    c AS (
        SELECT s.*, CASE WHEN s.State = 2 THEN COALESCE(s.WarrantyMonths, i.WarrantyMonths, p.WarrantyMonths, 0) ELSE 0 END AS Months, i.Name AS ItemName, i.Code
        FROM s JOIN fin.Item i ON i.ItemId = s.ItemId
        LEFT JOIN dbo.ProductMaster p ON p.ProductMasterId = i.ProductMasterId)
    SELECT c.ItemId, c.ItemName, c.Code, c.SerialNo, c.State, c.GodownId,
           CASE WHEN c.State IN (1, 3) THEN c.GodownName WHEN c.State = 5 THEN tb.LocationName WHEN c.State = 7 THEN N'Stock count' WHEN c.VoucherTypeId = 13 THEN N'Stock Journal' ELSE lp.Name END AS WhereName,
           CASE WHEN c.State <> 1 THEN c.MoveDate END AS OutDate, CASE WHEN c.State <> 1 THEN c.SourceId END AS OutVoucherId, CASE WHEN c.State <> 1 THEN c.VoucherTypeId END AS OutTypeId,
           CASE WHEN c.State <> 1 THEN c.VoucherNo END AS OutVoucherNo, NULLIF(c.Months, 0) AS WarrantyMonths, t.Till AS WarrantyTill, DATEDIFF(DAY, @Today, t.Till) AS DaysLeft,
           f.MoveDate AS InDate, CASE WHEN f.SourceKind = 1 THEN f.SourceId ELSE 0 END AS InVoucherId, f.VoucherTypeId AS InTypeId, f.VoucherNo AS InVoucherNo,
           CASE WHEN f.StockMoveSerialId IS NULL THEN NULL
                WHEN f.SourceKind = 0 THEN N'Opening stock'
                WHEN f.VoucherTypeId = 13 THEN N'Made here'
                WHEN f.VoucherTypeId = 14 THEN N'Found in a stock count'
                WHEN f.VoucherTypeId = 16 THEN (SELECT CASE r.Kind WHEN 1 THEN fb.LocationName ELSE N'Taken back from a transfer' END
                                                FROM fin.BranchTransferReceipt r JOIN fin.BranchTransfer b ON b.VoucherId = r.TransferId JOIN dbo.Locations fb ON fb.LocationId = b.LocationId
                                                WHERE r.VoucherId = f.SourceId)
                ELSE fp.Name END AS InFrom,
           c.MoveDate AS LastDate, CASE WHEN c.SourceKind = 1 THEN c.SourceId ELSE 0 END AS LastSource
    INTO #p
    FROM c
    LEFT JOIN f ON f.ItemId = c.ItemId AND f.SerialNo = c.SerialNo AND f.Rn = 1
    LEFT JOIN fin.Ledger lp ON lp.LedgerId = c.PartyLedgerId
    LEFT JOIN fin.Ledger fp ON fp.LedgerId = f.PartyLedgerId
    LEFT JOIN fin.BranchTransfer bt ON c.VoucherTypeId = 15 AND bt.VoucherId = c.SourceId
    LEFT JOIN dbo.Locations tb ON tb.LocationId = bt.ToLocationId
    OUTER APPLY (SELECT CASE WHEN c.Months > 0 THEN DATEADD(DAY, -1, DATEADD(MONTH, c.Months, c.MoveDate)) END AS Till) t;

    SELECT DISTINCT p.ItemId, p.ItemName AS Name, p.Code INTO #i FROM #p p;
    SELECT DISTINCT g.GodownId, g.Name INTO #g FROM #p p JOIN fin.Godown g ON g.GodownId = p.GodownId WHERE p.State IN (1, 3);

    DELETE FROM #p
    WHERE (@ItemId IS NOT NULL AND ItemId <> @ItemId)
       OR (@GodownId IS NOT NULL AND (GodownId <> @GodownId OR State NOT IN (1, 3)))
       OR (@Find IS NOT NULL AND NOT (SerialNo LIKE @Like OR ItemName LIKE @Like OR ISNULL(Code, N'') LIKE @Like OR ISNULL(WhereName, N'') LIKE @Like OR ISNULL(InFrom, N'') LIKE @Like));

    SELECT COUNT(*) AS Pieces, ISNULL(SUM(CASE WHEN State = 1 THEN 1 ELSE 0 END), 0) AS InStock, ISNULL(SUM(CASE WHEN State = 2 THEN 1 ELSE 0 END), 0) AS WithCustomers,
           ISNULL(SUM(CASE WHEN DaysLeft BETWEEN 0 AND 30 THEN 1 ELSE 0 END), 0) AS Ending, ISNULL(SUM(CASE WHEN DaysLeft < 0 THEN 1 ELSE 0 END), 0) AS Ended,
           ISNULL(SUM(CASE WHEN State > 2 THEN 1 ELSE 0 END), 0) AS Other
    FROM #p;

    SELECT ItemId, ItemName, Code, SerialNo, State, WhereName, OutDate, OutVoucherId, OutTypeId, OutVoucherNo, WarrantyMonths, WarrantyTill, DaysLeft, InDate, InVoucherId, InTypeId, InVoucherNo, InFrom
    FROM #p
    WHERE @Card = 0 OR (@Card = 1 AND State = 1) OR (@Card = 2 AND State = 2) OR (@Card = 3 AND DaysLeft BETWEEN 0 AND 30) OR (@Card = 4 AND DaysLeft < 0) OR (@Card = 5 AND State > 2)
    ORDER BY CASE WHEN SerialNo = @Find THEN 0 ELSE 1 END, LastDate DESC, LastSource DESC, ItemName, SerialNo, ItemId
    OFFSET @Skip ROWS FETCH NEXT @Take ROWS ONLY;

    SELECT ItemId, Name, Code FROM #i ORDER BY Name;
    SELECT GodownId, Name FROM #g ORDER BY Name;
END
GO

/* -----------------------------------------------------------------------------
   One piece in the branch.
     1  what fin.sp_SerialList does not have: the phone of the customer; the invoice of a delivery note; the bill of a goods received
     2  its movements, oldest first. A move between two places of the branch (godown, job worker) is one line, Direction 0
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_SerialHistory
    @CompanyId   INT,
    @LocationId  INT,
    @ItemId      INT,
    @SerialNo    NVARCHAR(60),
    @OutVoucherId INT = NULL,       -- from the row of fin.sp_SerialList
    @InVoucherId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    SELECT p.Mobile AS Phone, inv.VoucherId AS InvoiceId, inv.VoucherNo AS InvoiceNo, bill.VoucherId AS BillId, bill.VoucherNo AS BillNo
    FROM (SELECT 1 AS X) one
    LEFT JOIN fin.Voucher o ON o.VoucherId = @OutVoucherId AND o.CompanyId = @CompanyId AND o.LocationId = @LocationId AND o.VoucherTypeId IN (1, 11)
    LEFT JOIN fin.Ledger p ON p.LedgerId = o.PartyLedgerId
    LEFT JOIN fin.Voucher n ON n.VoucherId = @InVoucherId AND n.CompanyId = @CompanyId AND n.LocationId = @LocationId
    OUTER APPLY (SELECT TOP (1) v.VoucherId, v.VoucherNo
                 FROM fin.VoucherItem a JOIN fin.VoucherItem b ON b.SourceItemId = a.VoucherItemId JOIN fin.Voucher v ON v.VoucherId = b.VoucherId AND v.Status <> 3 AND v.VoucherTypeId = 1
                 JOIN fin.VoucherItemSerial s ON s.VoucherItemId = b.VoucherItemId AND s.SerialNo = @SerialNo
                 WHERE o.VoucherTypeId = 11 AND a.VoucherId = o.VoucherId AND a.ItemId = @ItemId ORDER BY v.VoucherId DESC) inv
    -- a bill does not name the serial numbers of a goods received line: it is told only when that line is on one bill
    OUTER APPLY (SELECT MIN(v.VoucherId) AS VoucherId, MIN(v.VoucherNo) AS VoucherNo
                 FROM fin.StockMove m JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId AND ms.ItemId = @ItemId AND ms.SerialNo = @SerialNo AND ms.Direction = 1
                 JOIN fin.VoucherItem a ON a.VoucherId = n.VoucherId AND a.LineNum = m.SourceLine AND a.ItemId = @ItemId
                 JOIN fin.VoucherItem b ON b.SourceItemId = a.VoucherItemId JOIN fin.Voucher v ON v.VoucherId = b.VoucherId AND v.Status <> 3 AND v.VoucherTypeId = 2
                 WHERE n.VoucherTypeId = 12 AND m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = n.VoucherId
                 HAVING COUNT(DISTINCT v.VoucherId) = 1) bill;

    SELECT f.* INTO #m FROM fin.fn_SerialMoves(@CompanyId, @LocationId, @ItemId, @SerialNo) f OPTION (RECOMPILE);

    SELECT r.StockMoveSerialId AS MoveId, r.MoveDate, CASE WHEN r.SourceKind = 1 THEN r.SourceId ELSE 0 END AS VoucherId, r.VoucherTypeId, r.VoucherNo,
           CASE WHEN r.VoucherTypeId = 20 THEN N'to ' + og.Name
                WHEN r.VoucherTypeId = 17 THEN N'sent to ' + p.Name
                WHEN r.VoucherTypeId = 18 THEN CASE jw.Side WHEN 2 THEN N'made by ' WHEN 3 THEN N'used by ' WHEN 4 THEN N'back unused from ' ELSE N'lost at ' END + p.Name
                WHEN r.VoucherTypeId = 15 THEN N'to ' + tb.LocationName
                WHEN r.VoucherTypeId = 16 THEN CASE br.Kind WHEN 1 THEN N'from ' + fb.LocationName ELSE N'taken back, not sent to ' + tb.LocationName END
                WHEN r.VoucherTypeId = 13 THEN CASE WHEN r.Direction = 1 THEN N'made' ELSE N'used' END
                WHEN r.VoucherTypeId = 14 THEN CASE WHEN r.Direction = 1 THEN N'found' ELSE N'not found' END
                ELSE p.Name END AS PartyName,
           CASE WHEN jw.Side = 4 THEN og.Name ELSE g.Name END AS GodownName,
           CONVERT(INT, CASE WHEN og.GodownId IS NOT NULL THEN 0 ELSE r.Direction END) AS Direction
    FROM #m r
    JOIN fin.Godown g ON g.GodownId = r.GodownId
    LEFT JOIN fin.Ledger p ON p.LedgerId = r.PartyLedgerId
    LEFT JOIN fin.JobWorkLine jw ON r.VoucherTypeId = 18 AND jw.VoucherId = r.SourceId AND jw.LineNum = r.SourceLine
    LEFT JOIN #m o ON r.SourceKind = 1 AND o.SourceKind = 1 AND o.SourceId = r.SourceId AND o.Direction = -r.Direction AND (r.VoucherTypeId IN (17, 20) OR jw.Side = 4)
    LEFT JOIN fin.Godown og ON og.GodownId = o.GodownId
    LEFT JOIN fin.BranchTransferReceipt br ON r.VoucherTypeId = 16 AND br.VoucherId = r.SourceId
    LEFT JOIN fin.BranchTransfer bt ON bt.VoucherId = CASE r.VoucherTypeId WHEN 15 THEN r.SourceId WHEN 16 THEN br.TransferId END
    LEFT JOIN dbo.Locations tb ON tb.LocationId = bt.ToLocationId
    LEFT JOIN dbo.Locations fb ON fb.LocationId = bt.LocationId
    WHERE og.GodownId IS NULL OR r.Direction = -1
    ORDER BY r.MoveDate, r.Seq;
END
GO

/* -----------------------------------------------------------------------------
   fin.sp_Stock_Write, changed in place: the months of warranty go with the sale. Each old piece of text must be there exactly
   once; a procedure that has the change (it names WarrantyMonths) is left alone.
   ----------------------------------------------------------------------------- */
DECLARE @p TABLE (No INT IDENTITY(1,1) PRIMARY KEY, Old NVARCHAR(400), New NVARCHAR(MAX));
INSERT INTO @p (Old, New) VALUES
(N'    DELETE FROM fin.StockMove WHERE CompanyId = @CompanyId AND SourceKind = @SourceKind AND SourceId = @SourceId;',
 N'    /* the months of warranty this sale had: an edit keeps them */
    DECLARE @sale BIT = CASE WHEN @SourceKind = 1 AND EXISTS (SELECT 1 FROM fin.Voucher v WHERE v.VoucherId = @SourceId AND v.CompanyId = @CompanyId AND v.VoucherTypeId IN (1, 11)) THEN 1 ELSE 0 END;
    DECLARE @had TABLE (ItemId INT, SerialNo NVARCHAR(60), WarrantyMonths SMALLINT);
    IF @sale = 1
        INSERT INTO @had (ItemId, SerialNo, WarrantyMonths)
        SELECT ms.ItemId, ms.SerialNo, ms.WarrantyMonths FROM fin.StockMove mv JOIN fin.StockMoveSerial ms ON ms.StockMoveId = mv.StockMoveId
        WHERE mv.CompanyId = @CompanyId AND mv.SourceKind = @SourceKind AND mv.SourceId = @SourceId AND ms.Direction = -1;

    DELETE FROM fin.StockMove WHERE CompanyId = @CompanyId AND SourceKind = @SourceKind AND SourceId = @SourceId;'),
(N'    /* serial numbers: in stock at most once, never out when not in stock (in that godown) */',
 N'    IF @sale = 1
        UPDATE ms SET WarrantyMonths = CASE WHEN h.ItemId IS NOT NULL THEN h.WarrantyMonths ELSE COALESCE(i.WarrantyMonths, pm.WarrantyMonths) END
        FROM fin.StockMoveSerial ms JOIN @map mp ON mp.StockMoveId = ms.StockMoveId JOIN fin.Item i ON i.ItemId = ms.ItemId
        LEFT JOIN dbo.ProductMaster pm ON pm.ProductMasterId = i.ProductMasterId
        LEFT JOIN @had h ON h.ItemId = ms.ItemId AND h.SerialNo = ms.SerialNo
        WHERE ms.Direction = -1;

    /* serial numbers: in stock at most once, never out when not in stock (in that godown) */');

DECLARE @sql NVARCHAR(MAX) = OBJECT_DEFINITION(OBJECT_ID(N'fin.sp_Stock_Write')), @no INT = 1, @old NVARCHAR(400), @new NVARCHAR(MAX), @at INT, @why NVARCHAR(300);
IF @sql IS NULL THROW 51000, N'fin.sp_Stock_Write is missing: run the earlier Finance scripts first.', 1;
IF CHARINDEX(N'WarrantyMonths', @sql) = 0
BEGIN
    WHILE @no <= 2
    BEGIN
        SELECT @old = Old, @new = New FROM @p WHERE No = @no;
        SET @at = CHARINDEX(@old, @sql);
        IF @at = 0 OR CHARINDEX(@old, @sql, @at + 1) > 0
        BEGIN SET @why = N'fin.sp_Stock_Write is not as expected; it was not changed (' + LEFT(LTRIM(@old), 80) + N').'; THROW 51000, @why, 1; END
        SET @sql = STUFF(@sql, @at, DATALENGTH(@old) / 2, @new);
        SET @no = @no + 1;
    END
    SET @at = CHARINDEX(N'PROCEDURE fin.sp_Stock_Write', @sql);
    IF @at = 0 THROW 51000, N'fin.sp_Stock_Write is not as expected; it was not changed.', 1;
    SET @sql = N'CREATE OR ALTER ' + SUBSTRING(@sql, @at, LEN(@sql));
    EXEC sys.sp_executesql @sql;
END
GO

PRINT 'Serial Tracking report is ready.';
GO

SET NOEXEC OFF;
GO
