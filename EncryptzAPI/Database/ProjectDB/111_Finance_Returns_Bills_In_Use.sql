/* =============================================================================
   111_Finance_Returns_Bills_In_Use.sql   (Finance deep test, issues 9, 10, 11, 23 and 28)

     fin.sp_SalesReturn_Save, fin.sp_PurchaseReturn_Save   (changed in place)
          A return with lines of two bills was taken off the first bill only. Now each bill is first reduced by
          its own lines, up to its pending; what is left (charges, round off) goes on the bills in line order
          as before, the rest On account. The bills chosen by hand (Alt+B) are not touched.
          A sales return of an invoice line saved without the mark "rate includes GST" keeps the mark the API worked out.
     fin.sp_Purchase_Cancel   (message only) says that goods received on a GRV stay in stock.
     fin.sp_Report_LedgerBills   a line "On account" (RefKind 4) with what of the balance is on no bill, so the
          pending amounts add up to the balance of the ledger.
     fin.sp_Master_InUse   NEW  what an item, a godown or a ledger still holds (stock or balance), read before it
          is deactivated.

   Runs AFTER 110. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: a return procedure that has the change is left alone. No data is changed.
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
ELSE IF OBJECT_ID('fin.sp_Books_Turn', 'P') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 110 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* 1. The returns: each bill reduced by its own lines first */
DECLARE @names TABLE (Name SYSNAME PRIMARY KEY);
INSERT INTO @names (Name) VALUES (N'sp_SalesReturn_Save'), (N'sp_PurchaseReturn_Save');
DECLARE @name SYSNAME, @sql NVARCHAR(MAX), @at INT, @create INT, @msg NVARCHAR(300);
DECLARE @mark NVARCHAR(60) = N'DECLARE @own TABLE (AllocationId INT PRIMARY KEY';
DECLARE @anchor NVARCHAR(100) = N'DECLARE @k INT = 1, @kmax INT = (SELECT COUNT(*) FROM @bills);';
DECLARE @add NVARCHAR(MAX) = N'-- each bill by what came back of it, up to its pending; what is left (charges, round off) follows below in line order
            DECLARE @own TABLE (AllocationId INT PRIMARY KEY, Amount DECIMAL(18,2));
            INSERT INTO @own (AllocationId, Amount)
            SELECT o.AllocationId, CASE WHEN o.Pending < s.Amount THEN o.Pending ELSE s.Amount END
            FROM (SELECT BillId, SUM(Amount) AS Amount FROM @i WHERE BillId IS NOT NULL GROUP BY BillId) s
            CROSS APPLY (SELECT TOP (1) q.AllocationId, q.Pending FROM @open q JOIN fin.BillAllocation r ON r.AllocationId = q.AllocationId
                         WHERE r.VoucherId = s.BillId AND r.AllocType = 2 AND q.Pending > 0 ORDER BY q.AllocationId) o
            WHERE s.Amount > 0;
            -- a round off or a minus charge can make the return less than its lines: the biggest gives way
            DECLARE @over DECIMAL(18,2) = ISNULL((SELECT SUM(Amount) FROM @own), 0) - @left;
            WHILE @over > 0
            BEGIN
                DECLARE @big INT = (SELECT TOP (1) AllocationId FROM @own ORDER BY Amount DESC, AllocationId), @cut DECIMAL(18,2);
                SELECT @cut = CASE WHEN Amount < @over THEN Amount ELSE @over END FROM @own WHERE AllocationId = @big;
                UPDATE @own SET Amount = Amount - @cut WHERE AllocationId = @big;
                DELETE FROM @own WHERE Amount <= 0;
                SET @over = @over - @cut;
            END
            INSERT INTO @a (AgainstAllocationId, OpeningBillId, Amount) SELECT AllocationId, NULL, Amount FROM @own;
            UPDATE o SET Pending = o.Pending - w.Amount FROM @open o JOIN @own w ON w.AllocationId = o.AllocationId;
            SET @left = @left - ISNULL((SELECT SUM(Amount) FROM @own), 0);
            ';
DECLARE c CURSOR LOCAL STATIC FOR SELECT Name FROM @names ORDER BY Name;
OPEN c;
FETCH NEXT FROM c INTO @name;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @sql = OBJECT_DEFINITION(OBJECT_ID(N'fin.' + @name));
    IF @sql IS NULL
    BEGIN SET @msg = N'fin.' + @name + N' is missing: run the earlier Finance scripts first.'; THROW 51000, @msg, 1; END
    IF CHARINDEX(@mark, @sql) = 0
    BEGIN
        SET @at = CHARINDEX(@anchor, @sql);
        SET @create = CHARINDEX(N'PROCEDURE fin.' + @name, @sql);
        IF @at = 0 OR @create = 0 OR CHARINDEX(@anchor, @sql, @at + 1) > 0
        BEGIN SET @msg = N'fin.' + @name + N' is not as expected; it was not changed.'; THROW 51000, @msg, 1; END
        -- a line of an invoice saved without the mark "rate includes GST": the mark the API worked out (issue 28)
        SET @sql = REPLACE(@sql, N'RateIncludesGst = s.RateIncludesGst,', N'RateIncludesGst = ISNULL(s.RateIncludesGst, x.RateIncludesGst),');
        SET @at = CHARINDEX(@anchor, @sql);
        SET @create = CHARINDEX(N'PROCEDURE fin.' + @name, @sql);
        SET @sql = N'CREATE OR ALTER ' + SUBSTRING(STUFF(@sql, @at, 0, @add), @create, LEN(@sql) + LEN(@add) + 10);
        EXEC sys.sp_executesql @sql;
    END
    FETCH NEXT FROM c INTO @name;
END
CLOSE c;
DEALLOCATE c;
GO

/* 1b. The message of a cancelled purchase: goods received on a GRV stay in (issue 23) */
DECLARE @c NVARCHAR(MAX) = OBJECT_DEFINITION(OBJECT_ID(N'fin.sp_Purchase_Cancel'));
DECLARE @old NVARCHAR(200) = N'@no + N'' cancelled: its postings and stock are taken out.'' AS Message';
IF CHARINDEX(@old, @c) > 0
BEGIN
    SET @c = REPLACE(@c, @old, N'@no + CASE WHEN EXISTS (SELECT 1 FROM fin.VoucherItem gl JOIN fin.VoucherItem gs ON gs.VoucherItemId = gl.SourceItemId JOIN fin.Voucher gv ON gv.VoucherId = gs.VoucherId
                                 WHERE gl.VoucherId = @VoucherId AND gv.VoucherTypeId = 12)
                THEN N'' cancelled: its postings are taken out. The goods received on a GRV stay in stock.'' ELSE N'' cancelled: its postings and stock are taken out.'' END AS Message');
    SET @c = N'CREATE OR ALTER ' + SUBSTRING(@c, CHARINDEX(N'PROCEDURE fin.sp_Purchase_Cancel', @c), LEN(@c));
    EXEC sys.sp_executesql @c;
END
GO

/* 2. The Bills tab of the ledger report */
CREATE OR ALTER PROCEDURE fin.sp_Report_LedgerBills
    @CompanyId   INT,
    @LocationId  INT,
    @LedgerId    INT,
    @ShowSettled BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    SELECT 'O' AS Source, CASE b.RefType WHEN 2 THEN 3 ELSE 1 END AS RefKind,     -- 1 bill, 2 new ref, 3 advance, 4 on account
           b.BillNo AS RefNo, b.BillDate AS RefDate, b.DueDate, b.DrCr,
           CAST(NULL AS INT) AS VoucherId, CAST(NULL AS SMALLINT) AS VoucherTypeId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, b.Amount AS Original,
           ISNULL((SELECT SUM(a.Amount) FROM fin.BillAllocation a JOIN fin.Voucher v ON v.VoucherId = a.VoucherId
                   WHERE a.OpeningBillId = b.OpeningBillId AND v.Status <> 3), 0) AS Settled,
           (SELECT STRING_AGG(s.VoucherNo, N', ') WITHIN GROUP (ORDER BY s.VoucherDate, s.VoucherNo)
            FROM (SELECT DISTINCT v.VoucherNo, v.VoucherDate FROM fin.BillAllocation a JOIN fin.Voucher v ON v.VoucherId = a.VoucherId
                  WHERE a.OpeningBillId = b.OpeningBillId AND v.Status <> 3) s) AS SettledBy
    INTO #r
    FROM fin.OpeningBill b
    WHERE b.CompanyId = @CompanyId AND b.LedgerId = @LedgerId AND b.LocationId = @LocationId
    UNION ALL
    SELECT 'V', r.AllocType, r.RefNo, r.RefDate, r.DueDate, r.DrCr, v.VoucherId, v.VoucherTypeId, v.VoucherNo, r.Amount,
           ISNULL((SELECT SUM(a.Amount) FROM fin.BillAllocation a JOIN fin.Voucher av ON av.VoucherId = a.VoucherId
                   WHERE a.AgainstAllocationId = r.AllocationId AND av.Status <> 3), 0),
           (SELECT STRING_AGG(s.VoucherNo, N', ') WITHIN GROUP (ORDER BY s.VoucherDate, s.VoucherNo)
            FROM (SELECT DISTINCT av.VoucherNo, av.VoucherDate FROM fin.BillAllocation a JOIN fin.Voucher av ON av.VoucherId = a.VoucherId
                  WHERE a.AgainstAllocationId = r.AllocationId AND av.Status <> 3) s)
    FROM fin.BillAllocation r
    JOIN fin.Voucher v ON v.VoucherId = r.VoucherId
    WHERE r.CompanyId = @CompanyId AND r.LedgerId = @LedgerId AND r.LocationId = @LocationId
      AND r.AllocType IN (2, 3) AND v.Status <> 3;

    /* what of the balance is on no bill (Dr +, Cr -) */
    DECLARE @onAccount DECIMAL(18,2) =
          ISNULL((SELECT CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END FROM fin.LedgerOpening o
                  WHERE o.LedgerId = @LedgerId AND o.LocationId = @LocationId AND o.CompanyId = @CompanyId), 0)
        + ISNULL((SELECT SUM(m.Debit - m.Credit) FROM fin.LedgerMonthBalance m
                  WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.LedgerId = @LedgerId), 0)
        - ISNULL((SELECT SUM(CASE DrCr WHEN 'D' THEN 1 ELSE -1 END * (Original - Settled)) FROM #r), 0);

    SELECT x.Source, x.RefKind, x.RefNo, x.RefDate, x.DueDate, x.DrCr, x.VoucherId, x.VoucherTypeId, x.VoucherNo, x.Original, x.Settled, x.Pending,
           CASE WHEN x.Pending > 0 AND x.DueDate < @today THEN DATEDIFF(DAY, x.DueDate, @today) ELSE NULL END AS OverdueDays, x.SettledBy
    FROM (
        SELECT Source, RefKind, RefNo, RefDate, DueDate, DrCr, VoucherId, VoucherTypeId, VoucherNo, Original, Settled, Original - Settled AS Pending, SettledBy, 0 AS Last
        FROM #r WHERE @ShowSettled = 1 OR Original - Settled > 0
        UNION ALL
        SELECT 'A', 4, N'On account', @today, NULL, CASE WHEN @onAccount > 0 THEN 'D' ELSE 'C' END, NULL, NULL, NULL, ABS(@onAccount), 0, ABS(@onAccount), NULL, 1
        WHERE @onAccount <> 0
    ) x
    ORDER BY x.Last, ISNULL(x.DueDate, x.RefDate), x.RefDate, x.RefNo;
END
GO

/* 3. What a master still holds: @Kind 'item' = quantity by branch, 'godown' = quantity by item, 'ledger' = balance by branch (Dr +) */
CREATE OR ALTER PROCEDURE fin.sp_Master_InUse
    @CompanyId INT,
    @Kind      VARCHAR(10),
    @Id        INT
AS
BEGIN
    SET NOCOUNT ON;
    IF @Kind = 'item'
        SELECT loc.LocationName AS Name, SUM(m.QtyIn - m.QtyOut) AS Amount, u.Symbol AS Unit
        FROM fin.StockMonthBalance m
        JOIN fin.Item i ON i.ItemId = m.ItemId AND i.CompanyId = @CompanyId
        JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
        JOIN dbo.Locations loc ON loc.LocationId = m.LocationId
        WHERE m.CompanyId = @CompanyId AND m.ItemId = @Id
        GROUP BY loc.LocationName, u.Symbol HAVING SUM(m.QtyIn - m.QtyOut) <> 0
        ORDER BY loc.LocationName;
    ELSE IF @Kind = 'godown'
        SELECT i.Name, SUM(m.QtyIn - m.QtyOut) AS Amount, u.Symbol AS Unit
        FROM fin.StockMonthBalance m
        JOIN fin.Item i ON i.ItemId = m.ItemId
        JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
        WHERE m.CompanyId = @CompanyId AND m.GodownId = @Id
        GROUP BY i.Name, u.Symbol HAVING SUM(m.QtyIn - m.QtyOut) <> 0
        ORDER BY i.Name;
    ELSE
        SELECT loc.LocationName AS Name, SUM(x.Amount) AS Amount, CAST(NULL AS NVARCHAR(20)) AS Unit
        FROM (SELECT o.LocationId, CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END AS Amount FROM fin.LedgerOpening o WHERE o.CompanyId = @CompanyId AND o.LedgerId = @Id
              UNION ALL
              SELECT m.LocationId, m.Debit - m.Credit FROM fin.LedgerMonthBalance m WHERE m.CompanyId = @CompanyId AND m.LedgerId = @Id) x
        JOIN dbo.Locations loc ON loc.LocationId = x.LocationId
        GROUP BY loc.LocationName HAVING SUM(x.Amount) <> 0
        ORDER BY loc.LocationName;
END
GO

SET NOEXEC OFF;
GO
