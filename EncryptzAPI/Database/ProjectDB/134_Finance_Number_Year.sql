/* =============================================================================
   134_Finance_Number_Year.sql   (Finance: voucher numbers of a series that restarts)

   A series that restarts every year (or month) without the year in its number gave SI/0001 again in the next year, and the save
   was refused: the number was in use. Now the year is added by itself in every year but the one the series began in: SI/27-28/0001
   (the API makes the number: VoucherRules.InPeriod). And an automatic number that a person has already typed by hand is passed
   over; the next free one is taken.

   ADDS
     fin.VoucherSeries.PlainOn     a day of the period whose numbers carry no year; existing series: the period of their latest number
   CHANGES IN PLACE (the procedure in the database is kept as it is, with these additions only)
     the 12 procedures that give a number: the pass-over; a procedure that is not as expected stops the script and stays as it was
     fin.sp_Voucher_NewInfo, fin.sp_Series_List, fin.sp_NumberGaps: return PlainOn
     fin.sp_Series_List: LastNo is the last number of the running period (it was the highest of all periods)

   No voucher and no number is changed.

   Runs AFTER 133. Run in EACH tenant database (select it first; no USE on purpose), before the new API starts.
   SAFE TO RE-RUN: what is there already is left alone.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

DECLARE @problem NVARCHAR(400);
IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
    SET @problem = 'You are connected to [' + DB_NAME() + ']. Select the tenant database first.';
ELSE IF OBJECT_ID('fin.VoucherSeries') IS NULL OR OBJECT_ID('fin.sp_NumberGaps') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run them up to 133 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The day a series began: in that year (or month) its numbers keep their look
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('fin.VoucherSeries', 'PlainOn') IS NULL
BEGIN
    BEGIN TRANSACTION;
    ALTER TABLE fin.VoucherSeries ADD PlainOn DATE NOT NULL CONSTRAINT DF_fin_VoucherSeries_PlainOn DEFAULT (CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE));
    -- a series in use: the period of its latest counter (2026-27 = from 01-04-2026, 2026-12 = December 2026)
    EXEC sys.sp_executesql N'
        UPDATE s SET PlainOn = x.D
        FROM fin.VoucherSeries s
        JOIN (SELECT r.SeriesId, MAX(CASE r.RestartOn WHEN 1 THEN TRY_CONVERT(DATE, LEFT(c.PeriodKey, 4) + ''-04-01'', 23)
                                                      WHEN 2 THEN TRY_CONVERT(DATE, c.PeriodKey + ''-01'', 23) END) AS D
              FROM fin.VoucherSeries r JOIN fin.SeriesCounter c ON c.SeriesId = r.SeriesId
              WHERE c.PeriodKey <> ''ALL'' GROUP BY r.SeriesId) x ON x.SeriesId = s.SeriesId
        WHERE x.D IS NOT NULL;';
    COMMIT TRANSACTION;
END
GO

/* -----------------------------------------------------------------------------
   2. A number typed by hand is passed over, in every procedure that gives one
   ----------------------------------------------------------------------------- */
DECLARE @names TABLE (Name SYSNAME PRIMARY KEY);
INSERT INTO @names (Name) VALUES (N'sp_BranchTransfer_NewNo'), (N'sp_DeliveryNote_Save'), (N'sp_GodownTransfer_Save'), (N'sp_Grv_Save'), (N'sp_Order_Save'), (N'sp_Purchase_Save'),
    (N'sp_PurchaseReturn_Save'), (N'sp_SalesInvoice_Save'), (N'sp_SalesReturn_Save'), (N'sp_StockCount_Save'), (N'sp_StockJournal_Save'), (N'sp_Voucher_Save');
DECLARE @name SYSNAME, @sql NVARCHAR(MAX), @at INT, @m NVARCHAR(300), @nl NCHAR(1) = NCHAR(10);
DECLARE @end NVARCHAR(100) = N'ELSE @digits END));',
        @rcpt NVARCHAR(200) = N'IF EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @ReceiptSeriesId AND VoucherNo = @rcptNo)';
DECLARE @pass NVARCHAR(MAX) = @nl + N'            WHILE CHARINDEX(N''{N}'', @Template) > 0 AND EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @SeriesId AND VoucherNo = @no)     -- typed by hand: passed over' + @nl
    + N'            BEGIN' + @nl
    + N'                UPDATE fin.SeriesCounter SET @seq = LastNo = LastNo + 1 WHERE SeriesId = @SeriesId AND PeriodKey = @PeriodKey;' + @nl
    + N'                SET @no = REPLACE(@Template, N''{N}'', RIGHT(REPLICATE(N''0'', @digits) + CAST(@seq AS NVARCHAR(10)), IIF(LEN(CAST(@seq AS NVARCHAR(10))) > @digits, LEN(CAST(@seq AS NVARCHAR(10))), @digits)));' + @nl
    + N'            END';
DECLARE @passRcpt NVARCHAR(MAX) = N'WHILE CHARINDEX(N''{N}'', ISNULL(@ReceiptTemplate, N''{N}'')) > 0 AND EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @ReceiptSeriesId AND VoucherNo = @rcptNo)     -- typed by hand: passed over' + @nl
    + N'            BEGIN' + @nl
    + N'                UPDATE fin.SeriesCounter SET @rseq = LastNo = LastNo + 1 WHERE SeriesId = @ReceiptSeriesId AND PeriodKey = @rperiod;' + @nl
    + N'                SET @rcptNo = REPLACE(ISNULL(@ReceiptTemplate, N''{N}''), N''{N}'', RIGHT(REPLICATE(N''0'', @rDigits) + CAST(@rseq AS NVARCHAR(10)), IIF(LEN(CAST(@rseq AS NVARCHAR(10))) > @rDigits, LEN(CAST(@rseq AS NVARCHAR(10))), @rDigits)));' + @nl
    + N'            END' + @nl + N'            ';

BEGIN TRANSACTION;      -- all of them or none
DECLARE each CURSOR LOCAL FAST_FORWARD FOR SELECT Name FROM @names ORDER BY Name;
OPEN each;
FETCH NEXT FROM each INTO @name;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @sql = OBJECT_DEFINITION(OBJECT_ID(N'fin.' + @name));
    IF @sql IS NULL OR CHARINDEX(N'passed over', @sql) = 0
    BEGIN
        SET @at = CHARINDEX(N'PROCEDURE fin.' + @name, @sql);
        IF @sql IS NULL OR @at = 0 OR (LEN(@sql) - LEN(REPLACE(@sql, @end, N''))) <> LEN(@end)
           OR (LEN(@sql) - LEN(REPLACE(@sql, @rcpt, N''))) <> CASE WHEN @name = N'sp_SalesInvoice_Save' THEN LEN(@rcpt) ELSE 0 END
        BEGIN
            SET @m = N'fin.' + @name + N' is not as expected; no procedure was changed.';
            THROW 51000, @m, 1;
        END
        SET @sql = N'CREATE OR ALTER ' + SUBSTRING(REPLACE(REPLACE(@sql, @rcpt, @passRcpt + @rcpt), @end, @end + @pass), @at, LEN(@sql) + LEN(@pass) + LEN(@passRcpt) + 100);
        EXEC sys.sp_executesql @sql;
    END
    FETCH NEXT FROM each INTO @name;
END
CLOSE each; DEALLOCATE each;
COMMIT TRANSACTION;
GO

/* -----------------------------------------------------------------------------
   3. The three procedures that read a series return its day
   ----------------------------------------------------------------------------- */
DECLARE @t TABLE (Name SYSNAME PRIMARY KEY, Old NVARCHAR(200), New NVARCHAR(600));
INSERT INTO @t (Name, Old, New) VALUES
    (N'sp_Voucher_NewInfo', N's.StartNo, s.RestartOn, s.Method, s.IsDefault,', N's.StartNo, s.RestartOn, s.PlainOn, s.Method, s.IsDefault,'),
    (N'sp_NumberGaps', N's.StartNo, s.RestartOn, s.Method, s.IsActive', N's.StartNo, s.RestartOn, s.PlainOn, s.Method, s.IsActive'),
    (N'sp_Series_List', N'(SELECT MAX(c.LastNo) FROM fin.SeriesCounter c WHERE c.SeriesId = s.SeriesId), 0) AS LastNo',
     N'(SELECT c.LastNo FROM fin.SeriesCounter c CROSS JOIN (SELECT DATEADD(MINUTE, 330, GETUTCDATE()) AS Now) n
                   WHERE c.SeriesId = s.SeriesId AND c.PeriodKey = CASE s.RestartOn WHEN 2 THEN CONVERT(VARCHAR(7), n.Now, 120)
                         WHEN 1 THEN CONCAT(YEAR(DATEADD(MONTH, -3, n.Now)), ''-'', RIGHT(CONCAT(''0'', (YEAR(DATEADD(MONTH, -3, n.Now)) + 1) % 100), 2)) ELSE ''ALL'' END), 0) AS LastNo, s.PlainOn');
DECLARE @name SYSNAME, @old NVARCHAR(200), @new NVARCHAR(600), @sql NVARCHAR(MAX), @m NVARCHAR(300), @at INT;
BEGIN TRANSACTION;
DECLARE each CURSOR LOCAL FAST_FORWARD FOR SELECT Name, Old, New FROM @t ORDER BY Name;
OPEN each;
FETCH NEXT FROM each INTO @name, @old, @new;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @sql = OBJECT_DEFINITION(OBJECT_ID(N'fin.' + @name));
    IF @sql IS NULL OR CHARINDEX(N's.PlainOn', @sql) = 0
    BEGIN
        SET @at = CHARINDEX(N'PROCEDURE fin.' + @name, @sql);
        IF @sql IS NULL OR @at = 0 OR (LEN(@sql) - LEN(REPLACE(@sql, @old, N''))) <> LEN(@old)
        BEGIN
            SET @m = N'fin.' + @name + N' is not as expected; it was not changed.';
            THROW 51000, @m, 1;
        END
        SET @sql = N'CREATE OR ALTER ' + SUBSTRING(REPLACE(@sql, @old, @new), @at, LEN(@sql) + 600);
        EXEC sys.sp_executesql @sql;
    END
    FETCH NEXT FROM each INTO @name, @old, @new;
END
CLOSE each; DEALLOCATE each;
COMMIT TRANSACTION;
GO

SET NOEXEC OFF;
GO
