/* =============================================================================
   122_Finance_Cancelled_Links.sql   (a voucher whose later voucher was cancelled can be changed again)

     fin.sp_SalesInvoice_Save, fin.sp_Purchase_Save, fin.sp_DeliveryNote_Save, fin.sp_Grv_Save   (changed in place)
          A change writes the lines of the voucher again. The lines of a CANCELLED later voucher (a sales return,
          a purchase return, an invoice made from a DC, a purchase made from a GRV) still pointed to the old lines,
          so the save failed. Now they are moved to the new line of the same item (the same line number first, else
          the nearest one); when the item is no longer in the voucher, the link is taken off.
     fin.sp_Order_Save   (changed in place)
          An order keeps its lines; a line that is dropped lets go of the lines of cancelled vouchers first.

   Only the links of cancelled vouchers (Status 3) are touched: a live later voucher still keeps the voucher closed.

   Runs AFTER 121. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: a procedure that has the change is left alone. When one of the five is not as expected, none is
   changed. No data is changed by the script.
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
ELSE IF OBJECT_ID('fin.GstReturnFiled', 'U') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 121 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

DECLARE @p TABLE (Name SYSNAME PRIMARY KEY, Kind TINYINT, Body NVARCHAR(MAX));   -- 1 the lines are written again, 2 the lines are kept
INSERT INTO @p (Name, Kind) VALUES (N'sp_SalesInvoice_Save', 1), (N'sp_Purchase_Save', 1), (N'sp_DeliveryNote_Save', 1), (N'sp_Grv_Save', 1), (N'sp_Order_Save', 2);

DECLARE @mark NVARCHAR(60) = N'lines of cancelled vouchers (script 122)';
DECLARE @del1 NVARCHAR(200) = N'DELETE FROM fin.VoucherItem WHERE VoucherId = @VoucherId;';
DECLARE @del2 NVARCHAR(200) = N'DELETE o FROM fin.VoucherItem o WHERE o.VoucherId = @VoucherId AND NOT EXISTS (SELECT 1 FROM @i x WHERE x.VoucherItemId = o.VoucherItemId);';
DECLARE @ins NVARCHAR(100) = N'INSERT INTO fin.VoucherItem (', @end NVARCHAR(100) = N'ORDER BY x.LineNum;';

DECLARE @before1 NVARCHAR(MAX) = N'-- the lines of cancelled vouchers (script 122) let go of the old lines; they get the new ones below
        INSERT INTO @relink (VoucherItemId, LineNum, ItemId)
        SELECT b.VoucherItemId, o.LineNum, o.ItemId
        FROM fin.VoucherItem o JOIN fin.VoucherItem b ON b.SourceItemId = o.VoucherItemId JOIN fin.Voucher bv ON bv.VoucherId = b.VoucherId
        WHERE o.VoucherId = @VoucherId AND bv.CompanyId = @CompanyId AND bv.Status = 3;
        UPDATE b SET SourceItemId = NULL FROM fin.VoucherItem b JOIN @relink k ON k.VoucherItemId = b.VoucherItemId;
        ';
DECLARE @table1 NVARCHAR(MAX) = N'DECLARE @relink TABLE (VoucherItemId INT PRIMARY KEY, LineNum INT, ItemId INT);
        ';
DECLARE @after1 NVARCHAR(MAX) = N'
    UPDATE b SET SourceItemId = n.VoucherItemId
    FROM @relink k JOIN fin.VoucherItem b ON b.VoucherItemId = k.VoucherItemId
    CROSS APPLY (SELECT TOP (1) x.VoucherItemId FROM fin.VoucherItem x WHERE x.VoucherId = @VoucherId AND x.ItemId = k.ItemId
                 ORDER BY ABS(x.LineNum - k.LineNum), x.LineNum) n;';
DECLARE @before2 NVARCHAR(MAX) = N'-- the lines of cancelled vouchers (script 122) let go of them
        UPDATE b SET SourceItemId = NULL
        FROM fin.VoucherItem o JOIN fin.VoucherItem b ON b.SourceItemId = o.VoucherItemId JOIN fin.Voucher bv ON bv.VoucherId = b.VoucherId
        WHERE o.VoucherId = @VoucherId AND bv.CompanyId = @CompanyId AND bv.Status = 3
          AND NOT EXISTS (SELECT 1 FROM @i x WHERE x.VoucherItemId = o.VoucherItemId);
        ';

DECLARE @name SYSNAME, @kind TINYINT, @sql NVARCHAR(MAX), @del NVARCHAR(200), @d INT, @i INT, @e INT, @c INT, @msg NVARCHAR(300);

/* 1. all five are checked and worked out first */
DECLARE c CURSOR LOCAL STATIC FOR SELECT Name, Kind FROM @p ORDER BY Name;
OPEN c;
FETCH NEXT FROM c INTO @name, @kind;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @sql = OBJECT_DEFINITION(OBJECT_ID(N'fin.' + @name));
    IF @sql IS NULL
    BEGIN SET @msg = N'fin.' + @name + N' is missing: run the earlier Finance scripts first. Nothing was changed.'; THROW 51000, @msg, 1; END
    IF CHARINDEX(@mark, @sql) = 0
    BEGIN
        SET @del = CASE @kind WHEN 1 THEN @del1 ELSE @del2 END;
        SET @c = CHARINDEX(N'PROCEDURE fin.' + @name, @sql);
        SET @d = CHARINDEX(@del, @sql);
        SET @i = CHARINDEX(@ins, @sql, @d + 1);
        SET @e = CHARINDEX(@end, @sql, @i + 1);
        IF @c = 0 OR @d = 0 OR CHARINDEX(@del, @sql, @d + 1) > 0
           OR (@kind = 1 AND (@i = 0 OR @e = 0 OR CHARINDEX(@ins, @sql) <> @i OR CHARINDEX(@ins, @sql, @i + 1) > 0
                              OR CHARINDEX(N';', @sql, @i) <> @e + LEN(@end) - 1))   -- the end of that very INSERT
        BEGIN SET @msg = N'fin.' + @name + N' is not as expected. Nothing was changed.'; THROW 51000, @msg, 1; END
        IF @kind = 1
        BEGIN
            SET @sql = STUFF(@sql, @e + LEN(@end), 0, @after1);
            SET @sql = STUFF(@sql, @d, 0, @table1 + @before1);
        END
        ELSE SET @sql = STUFF(@sql, @d, 0, @before2);
        UPDATE @p SET Body = N'CREATE OR ALTER ' + SUBSTRING(@sql, @c, LEN(@sql)) WHERE Name = @name;
    END
    FETCH NEXT FROM c INTO @name, @kind;
END
CLOSE c;
DEALLOCATE c;

/* 2. then changed, all or none */
BEGIN TRANSACTION;
DECLARE w CURSOR LOCAL STATIC FOR SELECT Body FROM @p WHERE Body IS NOT NULL ORDER BY Name;
OPEN w;
FETCH NEXT FROM w INTO @sql;
WHILE @@FETCH_STATUS = 0
BEGIN
    EXEC sys.sp_executesql @sql;
    FETCH NEXT FROM w INTO @sql;
END
CLOSE w;
DEALLOCATE w;
COMMIT TRANSACTION;
GO

PRINT 'A voucher whose later voucher was cancelled can be changed again.';
GO

SET NOEXEC OFF;
GO
