/* =============================================================================
   135_Finance_Start_Number.sql   (Finance Settings › Numbering: the start number; the next number shown on a new voucher)

   A start number changed in the middle of the year was shown in the settings but never used: the counter of the year was there
   already. Now a higher start number moves the counter of the running year (or month) forward; it never goes back. The numbers left
   out are written down as a reason, so that Voucher Number Gaps explains them.

   ADDS
     fin.sp_Voucher_NumbersTaken   which of the given numbers a series has used: a new voucher shows the number it will get
   CHANGES IN PLACE (the procedure in the database is kept as it is, with one addition)
     fin.sp_Series_Save            the counter follows a higher start number

   No voucher, number or counter is changed by the script itself.

   Runs AFTER 134. Run in EACH tenant database (select it first; no USE on purpose), before the new API starts.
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
ELSE IF OBJECT_ID('fin.NumberGapReason') IS NULL OR COL_LENGTH('fin.VoucherSeries', 'PlainOn') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run them up to 134 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Which numbers are used
      @Numbers: JSON [{ "seriesId": 5, "no": "JV/0007" }]
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Voucher_NumbersTaken
    @CompanyId INT,
    @Numbers   NVARCHAR(MAX)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @n TABLE (SeriesId INT NOT NULL, VoucherNo NVARCHAR(30) NOT NULL);
    INSERT INTO @n (SeriesId, VoucherNo) SELECT DISTINCT seriesId, no FROM OPENJSON(@Numbers) WITH (seriesId INT, no NVARCHAR(30)) WHERE seriesId IS NOT NULL AND no IS NOT NULL;
    SELECT n.SeriesId, n.VoucherNo FROM @n n
    WHERE EXISTS (SELECT 1 FROM fin.Voucher v WHERE v.CompanyId = @CompanyId AND v.SeriesId = n.SeriesId AND v.VoucherNo = n.VoucherNo)
    OPTION (RECOMPILE);
END
GO

/* -----------------------------------------------------------------------------
   2. The counter follows the start number. It is changed before the series row: a voucher save takes the counter first too.
   ----------------------------------------------------------------------------- */
DECLARE @sql NVARCHAR(MAX) = OBJECT_DEFINITION(OBJECT_ID(N'fin.sp_Series_Save')), @at INT, @old NVARCHAR(100) = N'BEGIN TRANSACTION;';
IF @sql IS NULL OR CHARINDEX(N'@oldStart', @sql) = 0
BEGIN
    SET @at = CHARINDEX(N'PROCEDURE fin.sp_Series_Save', @sql);
    IF @sql IS NULL OR @at = 0 OR (LEN(@sql) - LEN(REPLACE(@sql, @old, N''))) <> LEN(@old)
        THROW 51000, N'fin.sp_Series_Save is not as expected; it was not changed.', 1;
    SET @sql = REPLACE(@sql, @old, @old + N'
    -- a changed start number: the counter of the running year (month) goes forward to it, never back; what is left out gets its reason
    DECLARE @oldStart INT = (SELECT StartNo FROM fin.VoucherSeries WHERE SeriesId = @SeriesId AND CompanyId = @CompanyId), @last INT,
            @now DATETIME = DATEADD(MINUTE, 330, GETUTCDATE());
    IF @oldStart <> @StartNo
    BEGIN
        DECLARE @fy INT = YEAR(DATEADD(MONTH, -3, @now));
        DECLARE @running VARCHAR(7) = CASE @RestartOn WHEN 2 THEN CONVERT(VARCHAR(7), @now, 120)
                                                      WHEN 1 THEN CONCAT(@fy, ''-'', RIGHT(CONCAT(''0'', (@fy + 1) % 100), 2)) ELSE ''ALL'' END;
        DECLARE @left TABLE (PeriodKey VARCHAR(7), FromNo INT, ToNo INT, Reason NVARCHAR(200));
        UPDATE fin.SeriesCounter SET @last = LastNo, LastNo = @StartNo - 1 WHERE SeriesId = @SeriesId AND PeriodKey = @running AND LastNo < @StartNo - 1;
        IF @last IS NOT NULL
            INSERT INTO @left VALUES (@running, @last + 1, @StartNo - 1, CONCAT(N''Start number changed to '', @StartNo));
        IF @oldStart > @StartNo      -- the numbers below the old start were never meant to be used
            INSERT INTO @left SELECT c.PeriodKey, @StartNo, @oldStart - 1, CONCAT(N''The numbers started at '', @oldStart) FROM fin.SeriesCounter c
            WHERE c.SeriesId = @SeriesId AND c.LastNo >= @oldStart
              AND NOT EXISTS (SELECT 1 FROM fin.NumberGapReason g WHERE g.SeriesId = @SeriesId AND g.PeriodKey = c.PeriodKey AND g.Stem = N'''' AND g.ToNo = @oldStart - 1);
        INSERT INTO fin.NumberGapReason (CompanyId, LocationId, SeriesId, PeriodKey, Stem, FromNo, ToNo, Reason, WrittenBy)
        SELECT @CompanyId, @LocationId, @SeriesId, x.PeriodKey, N'''', x.FromNo, x.ToNo, x.Reason, @UserId FROM @left x
        WHERE NOT EXISTS (SELECT 1 FROM fin.NumberGapReason g WHERE g.SeriesId = @SeriesId AND g.PeriodKey = x.PeriodKey AND g.Stem = N'''' AND g.FromNo = x.FromNo AND g.ToNo = x.ToNo);
    END
');
    SET @at = CHARINDEX(N'PROCEDURE fin.sp_Series_Save', @sql);
    SET @sql = N'CREATE OR ALTER ' + SUBSTRING(@sql, @at, LEN(@sql));
    EXEC sys.sp_executesql @sql;
END
GO

SET NOEXEC OFF;
GO
