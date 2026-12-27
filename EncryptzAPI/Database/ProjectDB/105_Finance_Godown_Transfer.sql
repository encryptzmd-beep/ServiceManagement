/* =============================================================================
   ProjectDB · 105 · Finance › Inventory › Godown Transfer (page 40)

   Goods moved from one godown of a branch to another (voucher type 20, series GT): one From, one To, any number of items,
   by batch and serial number. Each line goes out of the one and into the other in the same stock write, so the stock of the
   branch and its value stay the same. Nothing is posted.

   ADDS
     fin.GodownTransfer / fin.GodownTransferLine / fin.GodownTransferSerial
     fin.sp_GodownTransfer_Stock / _Save / _Get / _List / _Cancel
     fin.sp_StockSummary       again (script 102's): says what moved between godowns, so the branch's In and Out leave it out
     fin.sp_StockItemLedger    again (script 104's): a transfer shows when a godown is chosen, with the other godown

   Runs AFTER 104. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in
   Users & Roles (MainDB 127).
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
ELSE IF OBJECT_ID('fin.StockCount') IS NULL OR OBJECT_ID('fin.fn_StockUnitCostOn') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no physical stock yet. Run script 104 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The transfers: what fin.Voucher has no place for, and the lines (kept when cancelled)
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.GodownTransfer') IS NULL
CREATE TABLE fin.GodownTransfer
(
    VoucherId    INT           NOT NULL CONSTRAINT PK_fin_GodownTransfer PRIMARY KEY CONSTRAINT FK_fin_GodownTransfer_Voucher REFERENCES fin.Voucher (VoucherId),
    CompanyId    INT           NOT NULL,
    ProjectId    INT           NOT NULL CONSTRAINT DF_fin_GodownTransfer_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId   INT           NOT NULL,                 -- the branch of both godowns
    FromGodownId INT           NOT NULL CONSTRAINT FK_fin_GodownTransfer_From REFERENCES fin.Godown (GodownId),
    ToGodownId   INT           NOT NULL CONSTRAINT FK_fin_GodownTransfer_To REFERENCES fin.Godown (GodownId),
    MovedBy      NVARCHAR(100) NULL,
    CONSTRAINT CK_fin_GodownTransfer_Godowns CHECK (FromGodownId <> ToGodownId)
);
GO
IF OBJECT_ID('fin.GodownTransferLine') IS NULL
CREATE TABLE fin.GodownTransferLine
(
    GodownTransferLineId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_GodownTransferLine PRIMARY KEY,
    VoucherId    INT            NOT NULL CONSTRAINT FK_fin_GodownTransferLine_Transfer REFERENCES fin.GodownTransfer (VoucherId) ON DELETE CASCADE,
    CompanyId    INT            NOT NULL,
    LineNum      INT            NOT NULL,                -- the line of its two stock movements too (fin.StockMove.SourceLine)
    ItemId       INT            NOT NULL CONSTRAINT FK_fin_GodownTransferLine_Item REFERENCES fin.Item (ItemId),
    BatchNo      NVARCHAR(40)   NULL,
    BatchKey     AS (ISNULL(BatchNo, N'')) PERSISTED,
    ExpiryDate   DATE           NULL,
    Qty          DECIMAL(18,4)  NOT NULL,                -- base unit
    CONSTRAINT UX_fin_GodownTransferLine_Item UNIQUE (VoucherId, ItemId, BatchKey),
    CONSTRAINT CK_fin_GodownTransferLine_Qty CHECK (Qty > 0)
);
GO
IF OBJECT_ID('fin.GodownTransferSerial') IS NULL
CREATE TABLE fin.GodownTransferSerial
(
    GodownTransferLineId INT NOT NULL CONSTRAINT FK_fin_GodownTransferSerial_Line REFERENCES fin.GodownTransferLine (GodownTransferLineId) ON DELETE CASCADE,
    SerialNo     NVARCHAR(60)   NOT NULL,
    CompanyId    INT            NOT NULL,
    CONSTRAINT PK_fin_GodownTransferSerial PRIMARY KEY (GodownTransferLineId, SerialNo)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_GodownTransferLine_Item' AND object_id = OBJECT_ID('fin.GodownTransferLine'))
    CREATE INDEX IX_fin_GodownTransferLine_Item ON fin.GodownTransferLine (ItemId);
GO

/* -----------------------------------------------------------------------------
   2. What can be moved: the goods in the From godown at the end of the day, by batch, with what the To godown has.
      @VoucherId: the transfer being changed, left out.   Result 1: the goods.   Result 2: their serial numbers.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_GodownTransfer_Stock
    @CompanyId    INT,
    @LocationId   INT,
    @AsOn         DATE,
    @FromGodownId INT,
    @ToGodownId   INT = NULL,
    @VoucherId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT m.StockMoveId, m.GodownId, m.ItemId, CASE WHEN i.TrackBatch = 1 THEN m.BatchKey ELSE N'' END AS BatchKey, m.ExpiryDate, m.QtyIn - m.QtyOut AS Qty, i.TrackSerial
    INTO #m
    FROM fin.StockMove m JOIN fin.Item i ON i.ItemId = m.ItemId
    WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.MoveDate <= @AsOn AND m.GodownId IN (@FromGodownId, @ToGodownId)
      AND NOT (m.SourceKind = 1 AND m.SourceId = ISNULL(@VoucherId, 0));

    SELECT ItemId, BatchKey, SUM(Qty) AS Qty, MAX(ExpiryDate) AS ExpiryDate INTO #f
    FROM #m WHERE GodownId = @FromGodownId GROUP BY ItemId, BatchKey HAVING SUM(Qty) > 0;

    SELECT i.ItemId, i.Name AS ItemName, i.Code AS ItemCode, i.Barcode, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals, i.TrackBatch, i.TrackSerial, i.TrackExpiry,
           NULLIF(f.BatchKey, N'') AS BatchNo, f.ExpiryDate, f.Qty AS FromQty,
           ISNULL((SELECT SUM(t.Qty) FROM #m t WHERE t.GodownId = @ToGodownId AND t.ItemId = f.ItemId AND t.BatchKey = f.BatchKey), 0) AS ToQty, c.UnitCost
    FROM #f f
    JOIN fin.Item i ON i.ItemId = f.ItemId
    JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    LEFT JOIN fin.fn_StockUnitCostOn(@CompanyId, @LocationId, @AsOn, NULL) c ON c.ItemId = f.ItemId
    ORDER BY i.Name, CASE WHEN f.ExpiryDate IS NULL THEN 1 ELSE 0 END, f.ExpiryDate, f.BatchKey;

    SELECT m.ItemId, NULLIF(m.BatchKey, N'') AS BatchNo, s.SerialNo
    FROM #m m JOIN fin.StockMoveSerial s ON s.StockMoveId = m.StockMoveId
    WHERE m.GodownId = @FromGodownId AND m.TrackSerial = 1
    GROUP BY m.ItemId, m.BatchKey, s.SerialNo HAVING SUM(s.Direction) > 0
    ORDER BY m.ItemId, s.SerialNo;
END
GO

/* -----------------------------------------------------------------------------
   3. Save a transfer: the number on the first save, the lines, and the goods out of the one godown and into the other.
      Result: Success, Message, VoucherId, VoucherNo, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_GodownTransfer_Save
    @CompanyId    INT,
    @LocationId   INT,
    @VoucherId    INT = 0,
    @Version      INT = NULL,
    @VoucherDate  DATE,
    @FromGodownId INT,
    @ToGodownId   INT,
    @MovedBy      NVARCHAR(100) = NULL,
    @Note         NVARCHAR(200) = NULL,
    @Lines        NVARCHAR(MAX),
    @SeriesId     INT = NULL,
    @PeriodKey    VARCHAR(7) = NULL,
    @Template     NVARCHAR(40) = NULL,
    @ManualNo     NVARCHAR(30) = NULL,
    @UserId       INT,
    @Ip           VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @type SMALLINT = 20, @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @msg NVARCHAR(400);
    SET @MovedBy = NULLIF(LTRIM(RTRIM(@MovedBy)), N'');
    SET @Note = NULLIF(LTRIM(RTRIM(@Note)), N'');
    SET @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N'');
    IF @VoucherId IS NULL SET @VoucherId = 0;

    CREATE TABLE #x (LineNum INT IDENTITY(1,1) PRIMARY KEY, ItemId INT, BatchNo NVARCHAR(40), BatchKey NVARCHAR(40), ExpiryDate DATE, Qty DECIMAL(18,4), Serials NVARCHAR(MAX), UnitCost DECIMAL(18,6));
    CREATE TABLE #s (LineNum INT, SerialNo NVARCHAR(60));
    BEGIN TRY
        INSERT INTO #x (ItemId, BatchNo, BatchKey, Qty, Serials)
        SELECT j.itemId, NULLIF(LTRIM(RTRIM(j.batchNo)), N''), ISNULL(LTRIM(RTRIM(j.batchNo)), N''), j.qty, ISNULL(j.serials, N'[]')
        FROM OPENJSON(@Lines) a
        CROSS APPLY OPENJSON(a.value) WITH (itemId INT, batchNo NVARCHAR(40), qty DECIMAL(18,4), serials NVARCHAR(MAX) AS JSON) j
        ORDER BY CAST(a.[key] AS INT);
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success, N'The lines could not be read.' AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END CATCH
    UPDATE x SET BatchNo = NULL, BatchKey = N'' FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE i.TrackBatch = 0;
    INSERT INTO #s (LineNum, SerialNo)
    SELECT x.LineNum, LTRIM(RTRIM(f.value)) FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId AND i.TrackSerial = 1 CROSS APPLY OPENJSON(x.Serials) f WHERE LTRIM(RTRIM(f.value)) <> N'';

    /* the saved copy */
    DECLARE @status TINYINT, @ver INT, @by NVARCHAR(150), @at DATETIME2(0), @no NVARCHAR(30), @oldDate DATE, @oldFrom INT, @oldTo INT;
    IF @VoucherId > 0
    BEGIN
        SELECT @status = v.Status, @ver = v.Version, @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt), @no = v.VoucherNo, @oldDate = v.VoucherDate, @oldFrom = t.FromGodownId, @oldTo = t.ToGodownId
        FROM fin.Voucher v JOIN fin.GodownTransfer t ON t.VoucherId = v.VoucherId LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
        WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = @type;
        SET @msg = CASE WHEN @status IS NULL THEN N'Transfer not found in this branch.'
                        WHEN @status = 3 THEN N'A cancelled transfer cannot be changed.'
                        WHEN @Version IS NULL OR @Version <> @ver THEN N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.' END;
    END

    DECLARE @booksStart DATE = TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting
                                WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE);
    DECLARE @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId);
    IF @msg IS NULL
        SET @msg = CASE
            WHEN @VoucherDate IS NULL THEN N'Enter the date.'
            WHEN @booksStart IS NOT NULL AND @VoucherDate < @booksStart THEN N'The date is before the books start (' + FORMAT(@booksStart, 'dd-MM-yyyy') + N').'
            WHEN @lock IS NOT NULL AND (@VoucherDate <= @lock OR @oldDate <= @lock)
                THEN N'Books are locked up to ' + FORMAT(@lock, 'dd-MM-yyyy') + N'. Choose a later date, or reopen the books for correction.'
            WHEN @VoucherDate > CAST(@now AS DATE) THEN N'Goods cannot be moved on a future date.'
            WHEN NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId) THEN N'Choose a branch.'
            WHEN NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @FromGodownId AND CompanyId = @CompanyId AND LocationId = @LocationId AND (IsActive = 1 OR GodownId = @oldFrom)) THEN N'Choose the godown the goods leave.'
            WHEN NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @ToGodownId AND CompanyId = @CompanyId AND LocationId = @LocationId AND (IsActive = 1 OR GodownId = @oldTo)) THEN N'Choose the godown the goods go into.'
            WHEN @FromGodownId = @ToGodownId THEN N'Choose two different godowns.'
            WHEN EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId IN (@FromGodownId, @ToGodownId) AND Kind = 9) THEN N'In transit is used by branch transfers only.'
            WHEN EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId IN (@FromGodownId, @ToGodownId) AND Kind = 5) THEN N'Goods go to a job worker with Job Work, not with a godown transfer.'
            WHEN NOT EXISTS (SELECT 1 FROM #x) THEN N'Add at least one item to move.'
        END;

    /* the lines */
    IF @msg IS NULL AND EXISTS (SELECT 1 FROM #x x WHERE NOT EXISTS (SELECT 1 FROM fin.Item i WHERE i.ItemId = x.ItemId AND i.CompanyId = @CompanyId)) SET @msg = N'Item not found.';
    IF @msg IS NULL
        SELECT TOP (1) @msg = i.Name + N' does not keep stock.' FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE i.Kind <> 1 OR i.MaintainStock = 0 ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = i.Name + CASE WHEN MAX(x.BatchKey) <> N'' THEN N' (batch ' + MAX(x.BatchKey) + N')' ELSE N'' END + N' is on two lines.'
        FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId GROUP BY x.ItemId, i.Name, x.BatchKey HAVING COUNT(*) > 1;
    IF @msg IS NULL
        SELECT TOP (1) @msg = CASE WHEN ISNULL(x.Qty, 0) <= 0 THEN N'Type the quantity of ' + i.Name + N'.'
                                   WHEN i.TrackBatch = 1 AND x.BatchNo IS NULL THEN N'Choose the batch of ' + i.Name + N'.'
                                   WHEN x.Qty <> ROUND(x.Qty, u.Decimals) THEN N'The quantity of ' + i.Name + N' has too many decimals (' + u.Symbol + N' takes ' + CAST(u.Decimals AS NVARCHAR(2)) + N').'
                                   ELSE N'Tick one serial number for each piece of ' + i.Name + N'.' END
        FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
        WHERE ISNULL(x.Qty, 0) <= 0 OR (i.TrackBatch = 1 AND x.BatchNo IS NULL) OR x.Qty <> ROUND(x.Qty, u.Decimals)
           OR (i.TrackSerial = 1 AND x.Qty <> (SELECT COUNT(DISTINCT s.SerialNo) FROM #s s WHERE s.LineNum = x.LineNum))
        ORDER BY x.LineNum;

    /* the number of a new one */
    DECLARE @method TINYINT, @startNo INT, @digits TINYINT;
    IF @msg IS NULL AND @VoucherId = 0
    BEGIN
        SELECT @method = Method, @startNo = StartNo, @digits = Digits
        FROM fin.VoucherSeries WHERE SeriesId = @SeriesId AND CompanyId = @CompanyId AND VoucherTypeId = @type AND LocationId = @LocationId AND IsActive = 1;
        SET @msg = CASE
            WHEN @method IS NULL THEN N'Choose a number series of this branch (Finance Settings ' + NCHAR(8250) + N' Numbering).'
            WHEN @method = 3 AND @ManualNo IS NULL THEN N'Type the number: this series is numbered by hand.'
            WHEN @method = 1 AND @ManualNo IS NOT NULL THEN N'This series numbers vouchers automatically.'
            WHEN @ManualNo IS NOT NULL AND EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @SeriesId AND VoucherNo = @ManualNo)
                THEN N'Number ' + @ManualNo + N' is already used in this series.'
        END;
    END
    IF @msg IS NOT NULL
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END

    BEGIN TRANSACTION;
    -- nobody else moves stock between here and the write
    DECLARE @res NVARCHAR(60) = N'fin.Stock.' + CONVERT(NVARCHAR(12), @CompanyId), @got INT;
    EXEC @got = sp_getapplock @Resource = @res, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
    IF @got < 0 THROW 51010, N'Stock is being saved by someone else. Try again.', 1;
    IF @VoucherId > 0 AND NOT EXISTS (SELECT 1 FROM fin.Voucher WITH (UPDLOCK, HOLDLOCK) WHERE VoucherId = @VoucherId AND Version = @Version AND Status <> 3)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Changed by someone else just now. Reload to see the latest.' AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END

    /* the expiry of the batch as it is in stock; the cost until the costing works it out */
    UPDATE x SET ExpiryDate = (SELECT MAX(m.ExpiryDate) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.ItemId = x.ItemId AND m.BatchKey = x.BatchKey)
    FROM #x x WHERE x.BatchKey <> N'';
    UPDATE x SET UnitCost = c.UnitCost FROM #x x JOIN fin.fn_StockUnitCostOn(@CompanyId, @LocationId, @VoucherDate, NULL) c ON c.ItemId = x.ItemId;

    DECLARE @seq INT, @first BIT = CASE WHEN @VoucherId = 0 THEN 1 ELSE 0 END;
    IF @first = 1
    BEGIN
        SET @ver = 1;
        IF @ManualNo IS NOT NULL
        BEGIN
            SET @no = @ManualNo;
            DECLARE @digitsAt INT = PATINDEX(N'%[^0-9]%', REVERSE(@ManualNo));
            SET @seq = ISNULL(TRY_CAST(RIGHT(@ManualNo, CASE WHEN @digitsAt = 0 THEN LEN(@ManualNo) ELSE @digitsAt - 1 END) AS INT), 0);
        END
        ELSE
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM fin.SeriesCounter WITH (UPDLOCK, HOLDLOCK) WHERE SeriesId = @SeriesId AND PeriodKey = @PeriodKey)
                INSERT INTO fin.SeriesCounter (SeriesId, PeriodKey, LastNo) VALUES (@SeriesId, @PeriodKey, @startNo - 1);
            UPDATE fin.SeriesCounter SET @seq = LastNo = LastNo + 1 WHERE SeriesId = @SeriesId AND PeriodKey = @PeriodKey;
            SET @no = REPLACE(@Template, N'{N}', RIGHT(REPLICATE(N'0', @digits) + CAST(@seq AS NVARCHAR(10)), CASE WHEN LEN(CAST(@seq AS NVARCHAR(10))) > @digits THEN LEN(CAST(@seq AS NVARCHAR(10))) ELSE @digits END));
            IF EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @SeriesId AND VoucherNo = @no)
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT CAST(0 AS BIT) AS Success, N'Number ' + @no + N' is already used in this series (typed by hand). Change the start number in Finance Settings ' + NCHAR(8250) + N' Numbering.' AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
                RETURN;
            END
        END
        -- Amount 0: nothing is posted, and what the stock costs is shown only to those who may see it
        INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Narration, Amount, Status, Version, CreatedBy, CreatedAt, GodownId)
        VALUES (@CompanyId, @LocationId, @type, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @Note, 0, 1, 1, @UserId, @now, @FromGodownId);
        SET @VoucherId = SCOPE_IDENTITY();
        INSERT INTO fin.GodownTransfer (VoucherId, CompanyId, LocationId, FromGodownId, ToGodownId, MovedBy) VALUES (@VoucherId, @CompanyId, @LocationId, @FromGodownId, @ToGodownId, @MovedBy);
    END
    ELSE
    BEGIN
        SET @ver = @ver + 1;
        UPDATE fin.Voucher SET VoucherDate = @VoucherDate, Narration = @Note, GodownId = @FromGodownId, Version = @ver, ModifiedBy = @UserId, ModifiedAt = @now WHERE VoucherId = @VoucherId;
        UPDATE fin.GodownTransfer SET FromGodownId = @FromGodownId, ToGodownId = @ToGodownId, MovedBy = @MovedBy WHERE VoucherId = @VoucherId;
        DELETE FROM fin.GodownTransferLine WHERE VoucherId = @VoucherId;
    END
    INSERT INTO fin.GodownTransferLine (VoucherId, CompanyId, LineNum, ItemId, BatchNo, ExpiryDate, Qty)
    SELECT @VoucherId, @CompanyId, LineNum, ItemId, BatchNo, ExpiryDate, Qty FROM #x ORDER BY LineNum;
    INSERT INTO fin.GodownTransferSerial (GodownTransferLineId, SerialNo, CompanyId)
    SELECT DISTINCT l.GodownTransferLineId, s.SerialNo, @CompanyId FROM #s s JOIN fin.GodownTransferLine l ON l.VoucherId = @VoucherId AND l.LineNum = s.LineNum;

    /* out of the one and into the other */
    DECLARE @moves NVARCHAR(MAX) = (
        SELECT x.LineNum AS [lineNo], @LocationId AS locationId, d.GodownId AS godownId, x.ItemId AS itemId, x.BatchNo AS batchNo, x.ExpiryDate AS expiryDate, @VoucherDate AS [date],
               CASE WHEN d.Way = 2 THEN x.Qty ELSE 0 END AS qtyIn, CASE WHEN d.Way = 1 THEN x.Qty ELSE 0 END AS qtyOut, CONVERT(DECIMAL(18,4), ISNULL(x.UnitCost, 0)) AS rate, JSON_QUERY(x.Serials) AS serials
        FROM #x x CROSS JOIN (VALUES (1, @FromGodownId), (2, @ToGodownId)) d (Way, GodownId)
        ORDER BY x.LineNum, d.Way
        FOR JSON PATH);
    DECLARE @warnings NVARCHAR(MAX);
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = @moves, @Warnings = @warnings OUTPUT;

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, @ver, CASE WHEN @first = 1 THEN 'C' ELSE 'U' END,
           (SELECT @no AS voucherNo, CONVERT(CHAR(10), @VoucherDate, 23) AS voucherDate, (SELECT Name FROM fin.Godown WHERE GodownId = @FromGodownId) AS fromGodown,
                   (SELECT Name FROM fin.Godown WHERE GodownId = @ToGodownId) AS toGodown, @MovedBy AS movedBy, @Note AS narration,
                   (SELECT x.LineNum AS lineNum, i.Name AS item, x.BatchNo AS batch, x.Qty AS qty, u.Symbol AS unit,
                           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM #s s WHERE s.LineNum = x.LineNum) AS serials
                    FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId ORDER BY x.LineNum FOR JSON PATH) AS items
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, @no + CASE WHEN @first = 1 THEN N' saved: the goods are in ' ELSE N' changed: the goods are in ' END + (SELECT Name FROM fin.Godown WHERE GodownId = @ToGodownId) + N'.' AS Message,
           @VoucherId AS VoucherId, @no AS VoucherNo, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   4. One transfer as saved: header, lines (with what they are worth) and serial numbers
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_GodownTransfer_Get
    @CompanyId  INT,
    @LocationId INT,
    @VoucherId  INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.VoucherNo, v.SeriesId, v.VoucherDate, t.FromGodownId, fg.Name AS FromGodown, t.ToGodownId, tg.Name AS ToGodown, t.MovedBy, v.Narration AS Note,
           CONVERT(INT, v.Status) AS Status, v.CancelReason, v.Version, u.FullName AS UserName, ISNULL(v.ModifiedAt, v.CreatedAt) AS At, l.LocationName AS BranchName,
           (SELECT COUNT(*) FROM fin.CostRecalcQueue q WHERE q.CompanyId = @CompanyId AND q.LocationId = @LocationId) AS Updating,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x
            WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId AND (x.SeqNo < v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId < v.VoucherId))
            ORDER BY x.SeqNo DESC, x.VoucherId DESC) AS PreviousId,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x
            WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId AND (x.SeqNo > v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId > v.VoucherId))
            ORDER BY x.SeqNo, x.VoucherId) AS NextId
    FROM fin.Voucher v
    JOIN fin.GodownTransfer t ON t.VoucherId = v.VoucherId
    JOIN fin.Godown fg ON fg.GodownId = t.FromGodownId
    JOIN fin.Godown tg ON tg.GodownId = t.ToGodownId
    LEFT JOIN dbo.Users u ON u.UserId = v.CreatedBy
    LEFT JOIN dbo.Locations l ON l.LocationId = v.LocationId
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId;

    SELECT x.LineNum, x.ItemId, i.Name AS ItemName, i.Code AS ItemCode, i.Barcode, un.Symbol AS UnitSymbol, CONVERT(INT, un.Decimals) AS Decimals,
           i.TrackBatch, i.TrackSerial, i.TrackExpiry, x.BatchNo, x.ExpiryDate, x.Qty, m.Value, CONVERT(DECIMAL(18,6), m.Value / x.Qty) AS UnitCost
    FROM fin.GodownTransferLine x
    JOIN fin.GodownTransfer t ON t.VoucherId = x.VoucherId AND t.CompanyId = @CompanyId AND t.LocationId = @LocationId
    JOIN fin.Item i ON i.ItemId = x.ItemId
    JOIN fin.Unit un ON un.UnitId = i.BaseUnitId
    OUTER APPLY (SELECT SUM(o.Value) AS Value FROM fin.StockMove o WHERE o.CompanyId = @CompanyId AND o.SourceKind = 1 AND o.SourceId = x.VoucherId AND o.SourceLine = x.LineNum AND o.QtyIn > 0) m
    WHERE x.VoucherId = @VoucherId
    ORDER BY x.LineNum;

    SELECT x.ItemId, x.BatchNo, s.SerialNo
    FROM fin.GodownTransferSerial s
    JOIN fin.GodownTransferLine x ON x.GodownTransferLineId = s.GodownTransferLineId
    JOIN fin.GodownTransfer t ON t.VoucherId = x.VoucherId AND t.CompanyId = @CompanyId AND t.LocationId = @LocationId
    WHERE x.VoucherId = @VoucherId
    ORDER BY x.LineNum, s.SerialNo;
END
GO

/* -----------------------------------------------------------------------------
   5. The transfers of a branch, the newest number first; @GodownId: those that leave it or go into it
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_GodownTransfer_List
    @CompanyId     INT,
    @LocationId    INT,
    @GodownId      INT = NULL,
    @ShowCancelled BIT = 0,
    @From          DATE = NULL,
    @To            DATE = NULL,
    @Search        NVARCHAR(100) = NULL,
    @Skip          INT = 0,
    @Take          INT = 100
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    IF @Skip IS NULL OR @Skip < 0 SET @Skip = 0;
    IF @Take IS NULL OR @Take < 1 OR @Take > 1000 SET @Take = 100;
    DECLARE @Like NVARCHAR(210) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    SELECT v.VoucherId, v.VoucherNo, v.VoucherDate, fg.Name AS FromGodown, tg.Name AS ToGodown, t.MovedBy, v.Narration AS Note, CONVERT(INT, v.Status) AS Status, u.FullName AS UserName,
           x.Lines, x.FirstItem, CONVERT(DECIMAL(18,2), ISNULL(m.Value, 0)) AS Value
    FROM fin.Voucher v
    JOIN fin.GodownTransfer t ON t.VoucherId = v.VoucherId
    JOIN fin.Godown fg ON fg.GodownId = t.FromGodownId
    JOIN fin.Godown tg ON tg.GodownId = t.ToGodownId
    LEFT JOIN dbo.Users u ON u.UserId = v.CreatedBy
    OUTER APPLY (SELECT COUNT(*) AS Lines, MAX(CASE WHEN l.LineNum = 1 THEN i.Name END) AS FirstItem FROM fin.GodownTransferLine l JOIN fin.Item i ON i.ItemId = l.ItemId WHERE l.VoucherId = v.VoucherId) x
    OUTER APPLY (SELECT SUM(o.Value) AS Value FROM fin.StockMove o WHERE o.CompanyId = @CompanyId AND o.SourceKind = 1 AND o.SourceId = v.VoucherId AND o.QtyIn > 0) m
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 20
      AND (@ShowCancelled = 1 OR v.Status <> 3)
      AND (@From IS NULL OR v.VoucherDate >= @From) AND (@To IS NULL OR v.VoucherDate <= @To)
      AND (@GodownId IS NULL OR @GodownId IN (t.FromGodownId, t.ToGodownId))
      AND (@Search IS NULL OR v.VoucherNo LIKE @Like OR fg.Name LIKE @Like OR tg.Name LIKE @Like OR t.MovedBy LIKE @Like OR v.Narration LIKE @Like
           OR EXISTS (SELECT 1 FROM fin.GodownTransferLine l JOIN fin.Item i ON i.ItemId = l.ItemId
                      WHERE l.VoucherId = v.VoucherId AND (i.Name LIKE @Like OR i.Code LIKE @Like OR l.BatchNo LIKE @Like
                            OR EXISTS (SELECT 1 FROM fin.GodownTransferSerial s WHERE s.GodownTransferLineId = l.GodownTransferLineId AND s.SerialNo LIKE @Like))))
    ORDER BY v.VoucherDate DESC, v.SeqNo DESC, v.VoucherId DESC
    OFFSET @Skip ROWS FETCH NEXT (@Take + 1) ROWS ONLY;
END
GO

/* -----------------------------------------------------------------------------
   6. Cancel a transfer: the goods are back where they were; the number and the lines stay.
      Result: Success, Message, VoucherId, VoucherNo, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_GodownTransfer_Cancel
    @CompanyId  INT,
    @LocationId INT,
    @VoucherId  INT,
    @Version    INT = NULL,
    @Reason     NVARCHAR(200),
    @UserId     INT,
    @Ip         VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Reason = NULLIF(LTRIM(RTRIM(@Reason)), N'');
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @status TINYINT, @no NVARCHAR(30), @ver INT, @on DATE, @msg NVARCHAR(300), @warnings NVARCHAR(MAX), @by NVARCHAR(150), @at DATETIME2(0),
            @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId);

    BEGIN TRANSACTION;
    SELECT @status = v.Status, @no = v.VoucherNo, @ver = v.Version, @on = v.VoucherDate, @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt)
    FROM fin.Voucher v WITH (UPDLOCK, HOLDLOCK) LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 20;
    SET @msg = CASE WHEN @status IS NULL THEN N'Transfer not found in this branch.'
                    WHEN @status = 3 THEN N'This transfer is already cancelled.'
                    WHEN @Reason IS NULL THEN N'Type why the transfer is cancelled.'
                    WHEN @on <= @lock THEN N'Books are locked up to ' + FORMAT(@lock, 'dd-MM-yyyy') + N'. Reopen the books for correction.'
                    WHEN @Version IS NULL OR @Version <> @ver THEN N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.' END;
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = N'[]', @Warnings = @warnings OUTPUT;
    SET @ver = @ver + 1;
    UPDATE fin.Voucher SET Status = 3, CancelReason = @Reason, CancelledBy = @UserId, CancelledAt = @now, Version = @ver, ModifiedBy = @UserId, ModifiedAt = @now WHERE VoucherId = @VoucherId;
    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    VALUES (@CompanyId, @VoucherId, @ver, 'X', (SELECT @Reason AS reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId, @now, @Ip);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, @no + N' cancelled: the goods are back where they were.' AS Message, @VoucherId AS VoucherId, @no AS VoucherNo, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   7. Script 102's Stock Summary, which also says what moved between the godowns in the period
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

    -- what moved between godowns in the period (page 40): in the In and Out of each godown, not of the branch
    SELECT m.ItemId, m.GodownId, SUM(m.QtyIn) AS MovedInQty, SUM(CASE WHEN m.QtyIn > 0 THEN ISNULL(m.Value, 0) ELSE 0 END) AS MovedInValue,
           SUM(m.QtyOut) AS MovedOutQty, SUM(CASE WHEN m.QtyOut > 0 THEN ISNULL(m.Value, 0) ELSE 0 END) AS MovedOutValue
    INTO #t
    FROM fin.Voucher v JOIN fin.StockMove m ON m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = v.VoucherId
    WHERE v.CompanyId = @CompanyId AND v.VoucherTypeId = 20 AND v.LocationId = @LocationId AND v.Status <> 3 AND v.VoucherDate >= @From AND v.VoucherDate <= @To
    GROUP BY m.ItemId, m.GodownId;

    SELECT s.ItemId, s.GodownId, s.OpenQty, s.OpenValue, s.InQty, s.InValue, s.OutQty, s.OutValue,
           ISNULL(t.MovedInQty, 0) AS MovedInQty, ISNULL(t.MovedInValue, 0) AS MovedInValue, ISNULL(t.MovedOutQty, 0) AS MovedOutQty, ISNULL(t.MovedOutValue, 0) AS MovedOutValue
    FROM #s s LEFT JOIN #t t ON t.ItemId = s.ItemId AND t.GodownId = s.GodownId;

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
   8. Script 104's Stock Item Ledger. On one day: inward, godown transfers, outward, sales returns, then the physical stock.
      A transfer shows when a godown is chosen, with the other godown in place of the party.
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
           CASE WHEN v.VoucherTypeId = 14 THEN 4 WHEN v.VoucherTypeId = 20 THEN 1 WHEN m.QtyOut > 0 THEN 2 WHEN v.VoucherTypeId = 7 THEN 3 ELSE 0 END AS DayRank
    INTO #m
    FROM fin.StockMove m
    LEFT JOIN fin.Voucher v ON m.SourceKind = 1 AND v.VoucherId = m.SourceId
    WHERE m.CompanyId = @CompanyId AND m.ItemId = @ItemId AND m.LocationId = @LocationId AND m.MoveDate <= @To
      AND (@GodownId IS NULL OR m.GodownId = @GodownId)
      AND (@GodownId IS NOT NULL OR ISNULL(v.VoucherTypeId, 0) <> 20);          -- all godowns together: a transfer changes nothing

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
    SELECT r.StockMoveId, r.MoveDate, r.SourceId AS VoucherId, CONVERT(INT, ISNULL(r.VoucherTypeId, 0)) AS VoucherTypeId, r.VoucherNo,
           CASE WHEN r.VoucherTypeId = 20 THEN CASE WHEN r.QtyOut > 0 THEN N'to ' + tg.Name ELSE N'from ' + fg.Name END ELSE p.Name END AS PartyName,
           g.Name AS GodownName, r.BatchNo, r.ExpiryDate,
           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM fin.StockMoveSerial s WHERE s.StockMoveId = r.StockMoveId) AS Serials,
           r.QtyIn, r.QtyOut, r.Value, r.BalQty, CONVERT(DECIMAL(18,2), r.BalValue) AS BalValue
    FROM r
    JOIN fin.Godown g ON g.GodownId = r.GodownId
    LEFT JOIN fin.Ledger p ON p.LedgerId = r.PartyLedgerId
    LEFT JOIN fin.GodownTransfer gt ON r.VoucherTypeId = 20 AND gt.VoucherId = r.SourceId
    LEFT JOIN fin.Godown fg ON fg.GodownId = gt.FromGodownId
    LEFT JOIN fin.Godown tg ON tg.GodownId = gt.ToGodownId
    ORDER BY r.MoveDate, r.DayRank, r.SourceId, r.SourceLine, r.StockMoveId
    OFFSET @Skip ROWS FETCH NEXT (@Take + 1) ROWS ONLY;
END
GO

SET NOEXEC OFF;
GO
