/* =============================================================================
   110_Finance_One_Lock_Order.sql   (Finance deep test, issue 5)

   Two people saving at the same moment could stop each other for good (a deadlock): one save held the
   stock and waited for the financial year, the other held the financial year and waited for the stock.
   SQL Server then threw one of them out and nothing of it was saved.

   Now every Finance save and cancel that posts to the ledgers or the stock takes ONE lock first, the
   same one the stock engine, the cost worker, Branch Transfer, Godown Transfer and Stock Journal take
   ('fin.Stock.' + the tenant). Saves of a tenant wait their turn, some milliseconds, and never cross.

     fin.sp_Books_Turn      NEW  takes the tenant's lock until the save commits (waits up to 30 seconds)
     the 23 procedures below   as they are in the database, with one line added after BEGIN TRANSACTION:
                            EXEC fin.sp_Books_Turn @CompanyId;

   The procedures are changed in place, from their own text, so nothing else in them can differ. When a
   later script creates one of them again, it must keep that line (or this script is run again).
   Runs AFTER 109. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: a procedure that has the line is left alone. No data is changed.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
CREATE OR ALTER PROCEDURE fin.sp_Books_Turn
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @lock NVARCHAR(60) = N'fin.Stock.' + CONVERT(NVARCHAR(12), @CompanyId), @got INT;
    EXEC @got = sp_getapplock @Resource = @lock, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
    IF @got < 0 THROW 51010, N'Someone else is saving. Try again.', 1;
END
GO

DECLARE @names TABLE (Name SYSNAME PRIMARY KEY);
INSERT INTO @names (Name) VALUES
    (N'sp_SalesInvoice_Save'),
    (N'sp_SalesInvoice_Cancel'),
    (N'sp_SalesReturn_Save'),
    (N'sp_SalesReturn_Cancel'),
    (N'sp_Purchase_Save'),
    (N'sp_Purchase_Cancel'),
    (N'sp_PurchaseReturn_Save'),
    (N'sp_PurchaseReturn_Cancel'),
    (N'sp_Grv_Save'),
    (N'sp_Grv_Cancel'),
    (N'sp_DeliveryNote_Save'),
    (N'sp_DeliveryNote_Cancel'),
    (N'sp_Voucher_Save'),
    (N'sp_Voucher_Cancel'),
    (N'sp_VoucherBatch_Undo'),
    (N'sp_GodownTransfer_Cancel'),
    (N'sp_StockJournal_Cancel'),
    (N'sp_StockCount_Save'),
    (N'sp_StockCount_Cancel'),
    (N'sp_StockOpening_Save'),
    (N'sp_Opening_Save'),
    (N'sp_OpeningBill_Save'),
    (N'sp_OpeningSplit_Save');
DECLARE @name SYSNAME, @sql NVARCHAR(MAX), @at INT, @create INT, @msg NVARCHAR(300);
DECLARE @anchor NVARCHAR(40) = N'BEGIN TRANSACTION;', @line NVARCHAR(60) = N'EXEC fin.sp_Books_Turn @CompanyId;';
DECLARE c CURSOR LOCAL STATIC FOR SELECT Name FROM @names ORDER BY Name;
OPEN c;
FETCH NEXT FROM c INTO @name;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @sql = OBJECT_DEFINITION(OBJECT_ID(N'fin.' + @name));
    IF @sql IS NULL
    BEGIN SET @msg = N'fin.' + @name + N' is missing: run the earlier Finance scripts first.'; THROW 51000, @msg, 1; END
    IF CHARINDEX(@line, @sql) = 0
    BEGIN
        SET @at = CHARINDEX(@anchor, @sql);
        SET @create = PATINDEX(N'%CREATE%PROCEDURE fin.' + REPLACE(@name, N'_', N'[_]') + N'%', @sql);
        IF @at = 0 OR @create = 0 OR CHARINDEX(@anchor, @sql, @at + 1) > 0
        BEGIN SET @msg = N'fin.' + @name + N' is not as expected; it was not changed.'; THROW 51000, @msg, 1; END
        SET @sql = STUFF(@sql, @at, LEN(@anchor), @anchor + NCHAR(13) + NCHAR(10) + N'    ' + @line);
        -- the text before CREATE is the comment above the procedure: kept out, a comment may hold the word create
        SET @create = CHARINDEX(N'PROCEDURE fin.' + @name, @sql);
        SET @sql = N'CREATE OR ALTER ' + SUBSTRING(@sql, @create, LEN(@sql));
        EXEC sys.sp_executesql @sql;
    END
    FETCH NEXT FROM c INTO @name;
END
CLOSE c;
DEALLOCATE c;
GO
