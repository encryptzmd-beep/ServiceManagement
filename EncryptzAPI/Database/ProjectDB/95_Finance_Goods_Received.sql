/* =============================================================================
   ProjectDB (company database) · 95 · Finance: Goods Received (GRV, voucher type 12)
   -----------------------------------------------------------------------------
   The second step of the order cycle PO → GRV → Purchase bill → Purchase Return. A GRV records
   goods that came in from a supplier, before or without the bill:
     - its lines can be picked from the open lines of the supplier's approved orders
       (SourceItemId = the order line), or typed on their own;
     - saving it brings the stock in through the stock engine (fin.sp_Stock_Write, script 93:
       godown, batch, expiry, serial numbers) in the same transaction; it posts nothing to the
       accounts (the bill does);
     - the bill made later from a GRV picks its lines (SourceItemId = the GRV line) and does not
       bring the stock in again.
     fin.VoucherItem        NEW nullable columns BatchNo, ExpiryDate (the serial numbers of a line
                            are its stock moves' serials)
     fin.fn_GrvState        1 Not billed, 3 Cancelled, 5 Billed, 6 Partly billed
     fin.sp_Grv_Save / sp_Grv_Get / sp_Grv_List / sp_Grv_Cancel

   Runs AFTER 94 (purchase order). Run in EACH company database (select it first; no USE on
   purpose). SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in
   Users & Roles (MainDB 116).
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
ELSE IF OBJECT_ID('fin.VoucherItem') IS NULL OR OBJECT_ID('fin.sp_Stock_Write') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no purchase orders or stock engine yet. Run scripts 93 and 94 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The batch of a line (the serial numbers are on its stock moves)
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('fin.VoucherItem', 'BatchNo') IS NULL ALTER TABLE fin.VoucherItem ADD BatchNo NVARCHAR(40) NULL;
IF COL_LENGTH('fin.VoucherItem', 'ExpiryDate') IS NULL ALTER TABLE fin.VoucherItem ADD ExpiryDate DATE NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Voucher_PartyRef' AND object_id = OBJECT_ID('fin.Voucher'))
    CREATE INDEX IX_fin_Voucher_PartyRef ON fin.Voucher (CompanyId, VoucherTypeId, PartyLedgerId, PartyRefNo) INCLUDE (VoucherNo, VoucherDate, Status) WHERE PartyRefNo IS NOT NULL;
GO

/* -----------------------------------------------------------------------------
   2. The state of a GRV: 3 Cancelled, 5 Billed (every line), 6 Partly billed, 1 Not billed
      (billed = lines of bills picked from it, fin.fn_OrderLineReceived of script 94)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_GrvState (@VoucherId INT)
RETURNS TINYINT
AS
BEGIN
    DECLARE @status TINYINT, @qty DECIMAL(18,4), @billed DECIMAL(18,4), @open DECIMAL(18,4);
    SELECT @status = Status FROM fin.Voucher WHERE VoucherId = @VoucherId;
    IF @status = 3 RETURN 3;
    SELECT @qty = SUM(x.Qty), @billed = SUM(b.Billed), @open = SUM(CASE WHEN x.Qty - b.Billed > 0 THEN x.Qty - b.Billed ELSE 0 END)
    FROM fin.VoucherItem x CROSS APPLY (SELECT fin.fn_OrderLineReceived(x.VoucherItemId) AS Billed) b
    WHERE x.VoucherId = @VoucherId;
    IF ISNULL(@qty, 0) > 0 AND ISNULL(@open, 0) = 0 RETURN 5;
    IF ISNULL(@billed, 0) > 0 RETURN 6;
    RETURN 1;
END
GO

/* -----------------------------------------------------------------------------
   3. Save a GRV (type 12) and bring its stock in
      @Items: [{ sourceItemId (the order line, 0 none), itemId, godownId, qty, unitId, factor, rate,
                 discountPct, taxable, batchNo, expiryDate, lineNote, serials: ["..."] }]
      Header: @PartyRefNo = the supplier's challan / DC number, @PartyRefDate its date,
              @GodownId = receive into (a line may have its own), @Reference = vehicle / LR number
      Result: Success, Message, Id, VoucherNo, Status, Warnings (negative stock, a challan already
              on another GRV of the supplier)
      A stock refusal (serial already in stock, batch missing, negative stock blocked) is THROW 51010
      from the stock engine: nothing is saved.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Grv_Save
    @CompanyId     INT,
    @LocationId    INT,
    @VoucherId     INT = 0,
    @Version       BIGINT = NULL,
    @SeriesId      INT,
    @VoucherDate   DATE,
    @PeriodKey     VARCHAR(7),
    @Template      NVARCHAR(40),
    @ManualNo      NVARCHAR(30) = NULL,
    @Reference     NVARCHAR(50) = NULL,
    @Narration     NVARCHAR(500) = NULL,
    @PartyLedgerId INT,
    @PartyRefNo    NVARCHAR(40) = NULL,
    @PartyRefDate  DATE = NULL,
    @GodownId      INT,
    @Items         NVARCHAR(MAX),
    @UserId        INT,
    @Ip            VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @type SMALLINT = 12;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @Reference = NULLIF(LTRIM(RTRIM(@Reference)), N'');
    SET @Narration = NULLIF(LTRIM(RTRIM(@Narration)), N'');
    SET @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N'');
    SET @PartyRefNo = NULLIF(LTRIM(RTRIM(@PartyRefNo)), N'');
    DECLARE @msg NVARCHAR(400);

    DECLARE @i TABLE (LineNum SMALLINT IDENTITY(1,1), SourceItemId INT, ItemId INT, GodownId INT, Qty DECIMAL(18,4), UnitId INT, Factor DECIMAL(18,6),
                      Rate DECIMAL(18,4), DiscountPct DECIMAL(5,2), Taxable DECIMAL(18,2), BatchNo NVARCHAR(40), ExpiryDate DATE,
                      LineNote NVARCHAR(200), Serials NVARCHAR(MAX));
    BEGIN TRY
        INSERT INTO @i (SourceItemId, ItemId, GodownId, Qty, UnitId, Factor, Rate, DiscountPct, Taxable, BatchNo, ExpiryDate, LineNote, Serials)
        SELECT NULLIF(j.sourceItemId, 0), j.itemId, NULLIF(j.godownId, 0), j.qty, j.unitId, ISNULL(NULLIF(j.factor, 0), 1), ISNULL(j.rate, 0),
               ISNULL(j.discountPct, 0), ISNULL(j.taxable, 0), NULLIF(LTRIM(RTRIM(j.batchNo)), N''), j.expiryDate,
               NULLIF(LTRIM(RTRIM(j.lineNote)), N''), ISNULL(j.serials, N'[]')
        FROM OPENJSON(@Items) a
        CROSS APPLY OPENJSON(a.value) WITH (sourceItemId INT, itemId INT, godownId INT, qty DECIMAL(18,4), unitId INT, factor DECIMAL(18,6), rate DECIMAL(18,4),
                                            discountPct DECIMAL(5,2), taxable DECIMAL(18,2), batchNo NVARCHAR(40), expiryDate DATE,
                                            lineNote NVARCHAR(200), serials NVARCHAR(MAX) AS JSON) j
        ORDER BY CAST(a.[key] AS INT);
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success, N'The lines could not be read.' AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo,
               CAST(0 AS TINYINT) AS Status, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END CATCH

    DECLARE @n INT = (SELECT COUNT(*) FROM @i);
    DECLARE @amount DECIMAL(18,2) = (SELECT ISNULL(SUM(Taxable), 0) FROM @i);
    DECLARE @booksStart DATE = TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting
                                WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE);

    IF @VoucherDate IS NULL SET @msg = N'Enter the date.';
    ELSE IF @booksStart IS NOT NULL AND @VoucherDate < @booksStart SET @msg = N'The date is before the books start (' + FORMAT(@booksStart, 'dd-MM-yyyy') + N').';
    ELSE IF @VoucherDate > CAST(@now AS DATE) SET @msg = N'Goods cannot be received on a future date.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId) SET @msg = N'Choose a branch.';
    ELSE IF NOT EXISTS (SELECT 1 FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
                        WHERE l.LedgerId = @PartyLedgerId AND l.CompanyId = @CompanyId AND g.LedgerKind = 1
                          AND (l.IsActive = 1 OR EXISTS (SELECT 1 FROM fin.Voucher o WHERE o.VoucherId = @VoucherId AND o.PartyLedgerId = @PartyLedgerId)))
        SET @msg = N'Choose the supplier: an active customer or supplier ledger.';
    ELSE IF @PartyRefDate IS NOT NULL AND @PartyRefDate > @VoucherDate SET @msg = N'The challan date is after the date the goods came.';
    ELSE IF @GodownId IS NULL OR NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND CompanyId = @CompanyId AND LocationId = @LocationId)
        SET @msg = N'Choose the godown the goods go into.';
    ELSE IF @n = 0 SET @msg = N'Add at least one item.';
    ELSE IF @n > 200 SET @msg = N'A GRV has at most 200 lines.';
    IF @msg IS NOT NULL
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS TINYINT) AS Status, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END

    -- the lines
    SELECT TOP (1) @msg = N'Line ' + CAST(x.LineNum AS NVARCHAR(5)) + N': choose an item.' FROM @i x
    WHERE NOT EXISTS (SELECT 1 FROM fin.Item t WHERE t.ItemId = x.ItemId AND t.CompanyId = @CompanyId) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = t.Name + N' is a service: a GRV takes goods only.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId WHERE t.Kind <> 1 ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = t.Name + N' is inactive.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.IsActive = 0 AND NOT EXISTS (SELECT 1 FROM fin.VoucherItem o WHERE o.VoucherId = @VoucherId AND o.ItemId = x.ItemId) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Type the quantity received of ' + t.Name + N'.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId WHERE x.Qty IS NULL OR x.Qty <= 0 ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'The rate of ' + t.Name + N' is 0 or more, the discount 0 to 100%.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE x.Rate < 0 OR x.DiscountPct < 0 OR x.DiscountPct > 100 ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Choose a unit of ' + t.Name + N'.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE NOT (x.UnitId = t.BaseUnitId AND x.Factor = 1) AND NOT EXISTS (SELECT 1 FROM fin.ItemUnit u WHERE u.ItemId = x.ItemId AND u.UnitId = x.UnitId AND u.Factor = x.Factor)
        ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'The quantity of ' + t.Name + N' has too many decimals (' + u.Symbol + N' takes ' + CAST(u.Decimals AS NVARCHAR(2)) + N').'
        FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = x.UnitId WHERE x.Qty <> ROUND(x.Qty, u.Decimals) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Line ' + CAST(x.LineNum AS NVARCHAR(5)) + N': choose a godown of this branch.' FROM @i x
        WHERE x.GodownId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.Godown g WHERE g.GodownId = x.GodownId AND g.CompanyId = @CompanyId AND g.LocationId = @LocationId)
        ORDER BY x.LineNum;
    IF @msg IS NOT NULL
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS TINYINT) AS Status, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END

    -- the old GRV (a change)
    DECLARE @oldNo NVARCHAR(30), @oldSeries INT, @oldType SMALLINT, @oldLocation INT, @oldStatus TINYINT, @oldRow BIGINT, @oldBy NVARCHAR(150),
            @oldAt DATETIME2(0), @ver INT, @billNo NVARCHAR(30);
    IF @VoucherId > 0
    BEGIN
        SELECT @oldNo = v.VoucherNo, @oldSeries = v.SeriesId, @oldType = v.VoucherTypeId, @oldLocation = v.LocationId, @oldStatus = v.Status,
               @oldRow = CONVERT(BIGINT, v.RowVer), @oldBy = u.FullName, @oldAt = ISNULL(v.ModifiedAt, v.CreatedAt), @ver = v.Version
        FROM fin.Voucher v LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
        WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;
        SELECT TOP (1) @billNo = bv.VoucherNo
        FROM fin.VoucherItem o JOIN fin.VoucherItem b ON b.SourceItemId = o.VoucherItemId JOIN fin.Voucher bv ON bv.VoucherId = b.VoucherId AND bv.Status <> 3
        WHERE o.VoucherId = @VoucherId ORDER BY bv.VoucherDate, bv.VoucherId;
        IF @oldNo IS NULL OR @oldType <> @type SET @msg = N'GRV not found.';
        ELSE IF @oldLocation <> @LocationId SET @msg = N'This GRV belongs to another branch. Switch to that branch to change it.';
        ELSE IF @oldStatus = 3 SET @msg = N'A cancelled GRV cannot be changed.';
        ELSE IF @billNo IS NOT NULL SET @msg = @oldNo + N' is billed (' + @billNo + N'). Change or cancel the bill first.';
        ELSE IF @Version IS NULL OR @Version <> @oldRow
            SET @msg = N'Changed by ' + ISNULL(@oldBy, N'someone else') + N' at ' + FORMAT(@oldAt, 'HH:mm') + N'. Reload to see the latest.';
        IF @msg IS NOT NULL
        BEGIN
            SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS TINYINT) AS Status, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
            RETURN;
        END
        SET @SeriesId = @oldSeries;
    END

    -- the order lines picked: an order of this tenant, branch and supplier, the same item, approved and not closed
    -- (a line already on this GRV keeps its order even if the order was closed later), and no more than is pending
    DECLARE @o TABLE (LineNum SMALLINT, SourceItemId INT, OrderNo NVARCHAR(30), OrderDate DATE, OrderType SMALLINT, OrderLocation INT, OrderParty INT,
                      OrderStatus TINYINT, OrderClosed BIT, OrderItem INT, Kept BIT, Pending DECIMAL(18,4), ThisQty DECIMAL(18,4), ItemName NVARCHAR(200), Unit NVARCHAR(20));
    INSERT INTO @o
    SELECT x.LineNum, x.SourceItemId, ov.VoucherNo, ov.VoucherDate, ov.VoucherTypeId, ov.LocationId, ov.PartyLedgerId, ov.Status,
           CASE WHEN ov.ClosedAt IS NULL THEN 0 ELSE 1 END, o.ItemId,
           CASE WHEN EXISTS (SELECT 1 FROM fin.VoucherItem k WHERE k.VoucherId = @VoucherId AND @VoucherId > 0 AND k.SourceItemId = x.SourceItemId) THEN 1 ELSE 0 END,
           o.Qty - o.ClosedQty - ISNULL((SELECT SUM(c.Qty * c.Factor) FROM fin.VoucherItem c JOIN fin.Voucher cv ON cv.VoucherId = c.VoucherId AND cv.Status <> 3
                                         WHERE c.SourceItemId = o.VoucherItemId AND c.VoucherId <> @VoucherId), 0) / o.Factor,   -- a short-close kept what this GRV had
           NULL, t.Name, u.Symbol
    FROM @i x
    LEFT JOIN fin.VoucherItem o ON o.VoucherItemId = x.SourceItemId AND o.CompanyId = @CompanyId
    LEFT JOIN fin.Voucher ov ON ov.VoucherId = o.VoucherId
    LEFT JOIN fin.Item t ON t.ItemId = x.ItemId
    LEFT JOIN fin.Unit u ON u.UnitId = o.UnitId
    WHERE x.SourceItemId IS NOT NULL;
    -- the quantity of this GRV per order line, in the order line's unit (two lines may take from one order line)
    UPDATE p SET ThisQty = s.Qty
    FROM @o p JOIN (SELECT x.SourceItemId, SUM(x.Qty * x.Factor / o.Factor) AS Qty FROM @i x JOIN fin.VoucherItem o ON o.VoucherItemId = x.SourceItemId
                    GROUP BY x.SourceItemId) s ON s.SourceItemId = p.SourceItemId;

    SELECT TOP (1) @msg = CASE
               WHEN p.OrderNo IS NULL OR p.OrderType <> 10 OR p.OrderLocation <> @LocationId THEN N'Line ' + CAST(p.LineNum AS NVARCHAR(5)) + N': the order line was not found in this branch.'
               WHEN p.OrderParty <> @PartyLedgerId THEN N'Line ' + CAST(p.LineNum AS NVARCHAR(5)) + N': ' + p.OrderNo + N' is of another supplier.'
               WHEN p.OrderItem <> (SELECT x.ItemId FROM @i x WHERE x.LineNum = p.LineNum) THEN N'Line ' + CAST(p.LineNum AS NVARCHAR(5)) + N': the item is not the one on ' + p.OrderNo + N'.'
               WHEN p.OrderStatus = 3 THEN p.OrderNo + N' is cancelled.'
               WHEN p.OrderStatus = 2 AND p.Kept = 0 THEN p.OrderNo + N' is waiting for approval: it cannot be received yet.'
               WHEN p.OrderClosed = 1 AND p.Kept = 0 THEN p.OrderNo + N' is closed: nothing more comes on it.'
               WHEN p.OrderDate > @VoucherDate THEN N'Goods cannot be received before the order date of ' + p.OrderNo + N' (' + FORMAT(p.OrderDate, 'dd-MM-yyyy') + N').'
               WHEN p.ThisQty > p.Pending THEN N'Received ' + FORMAT(p.ThisQty, '0.####') + N' of ' + p.ItemName + N' is more than pending on ' + p.OrderNo
                                               + N' (' + FORMAT(CASE WHEN p.Pending > 0 THEN p.Pending ELSE 0 END, '0.####') + N'). Take the extra on a line without the order.'
           END
    FROM @o p
    WHERE p.OrderNo IS NULL OR p.OrderType <> 10 OR p.OrderLocation <> @LocationId OR p.OrderParty <> @PartyLedgerId
       OR p.OrderItem <> (SELECT x.ItemId FROM @i x WHERE x.LineNum = p.LineNum) OR p.OrderStatus = 3
       OR (p.OrderStatus = 2 AND p.Kept = 0) OR (p.OrderClosed = 1 AND p.Kept = 0) OR p.OrderDate > @VoucherDate OR p.ThisQty > p.Pending
    ORDER BY p.LineNum;
    IF @msg IS NOT NULL
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS TINYINT) AS Status, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END

    -- the series
    DECLARE @method TINYINT, @startNo INT, @digits TINYINT;
    SELECT @method = Method, @startNo = StartNo, @digits = Digits
    FROM fin.VoucherSeries
    WHERE SeriesId = @SeriesId AND CompanyId = @CompanyId AND VoucherTypeId = @type AND LocationId = @LocationId AND (IsActive = 1 OR @VoucherId > 0);
    IF @method IS NULL SET @msg = N'Choose a number series of this branch (Finance Settings › Numbering).';
    ELSE IF @VoucherId = 0 AND @method = 3 AND @ManualNo IS NULL SET @msg = N'Type the GRV number: this series is numbered by hand.';
    ELSE IF @VoucherId = 0 AND @method = 1 AND @ManualNo IS NOT NULL SET @msg = N'This series numbers vouchers automatically.';
    ELSE IF @VoucherId = 0 AND @ManualNo IS NOT NULL AND EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @SeriesId AND VoucherNo = @ManualNo)
        SET @msg = N'Number ' + @ManualNo + N' is already used in this series.';
    IF @msg IS NOT NULL
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS TINYINT) AS Status, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END

    -- a warning, not a refusal: the same challan of the supplier on another GRV
    DECLARE @warnings NVARCHAR(MAX) = NULL, @stockWarnings NVARCHAR(MAX);
    IF @PartyRefNo IS NOT NULL
        SELECT TOP (1) @warnings = N'Challan ' + @PartyRefNo + N' of this supplier is already on ' + v.VoucherNo + N' (' + FORMAT(v.VoucherDate, 'dd-MM-yyyy') + N').'
        FROM fin.Voucher v
        WHERE v.CompanyId = @CompanyId AND v.VoucherTypeId = @type AND v.PartyLedgerId = @PartyLedgerId AND v.PartyRefNo = @PartyRefNo
          AND v.Status <> 3 AND v.VoucherId <> @VoucherId
        ORDER BY v.VoucherDate;

    BEGIN TRANSACTION;
    DECLARE @no NVARCHAR(30) = @oldNo, @seq INT;
    IF @VoucherId = 0
    BEGIN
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
                SELECT CAST(0 AS BIT) AS Success, N'Number ' + @no + N' is already used in this series (typed by hand). Change the start number in Finance Settings › Numbering.' AS Message,
                       0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS TINYINT) AS Status, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
                RETURN;
            END
        END
        INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Reference, Narration,
                                 Amount, Status, Version, CreatedBy, CreatedAt, PartyLedgerId, PartyRefNo, PartyRefDate, GodownId)
        VALUES (@CompanyId, @LocationId, @type, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @Reference, @Narration,
                @amount, 1, 1, @UserId, @now, @PartyLedgerId, @PartyRefNo, @PartyRefDate, @GodownId);
        SET @VoucherId = SCOPE_IDENTITY();
        SET @ver = 1;
    END
    ELSE
    BEGIN
        SET @ver = @ver + 1;
        UPDATE fin.Voucher
        SET VoucherDate = @VoucherDate, Reference = @Reference, Narration = @Narration, Amount = @amount, Version = @ver,
            PartyLedgerId = @PartyLedgerId, PartyRefNo = @PartyRefNo, PartyRefDate = @PartyRefDate, GodownId = @GodownId,
            ModifiedBy = @UserId, ModifiedAt = @now
        WHERE VoucherId = @VoucherId;
        -- no bill has picked a line of it (checked above): the lines are written again
        DELETE FROM fin.VoucherItem WHERE VoucherId = @VoucherId;
    END

    INSERT INTO fin.VoucherItem (VoucherId, CompanyId, LineNum, ItemId, GodownId, Qty, UnitId, Factor, Rate, DiscountPct, Taxable, Amount, LineNote, SourceItemId, BatchNo, ExpiryDate)
    SELECT @VoucherId, @CompanyId, x.LineNum, x.ItemId, x.GodownId, x.Qty, x.UnitId, x.Factor, x.Rate, x.DiscountPct, x.Taxable, x.Taxable, x.LineNote, x.SourceItemId,
           CASE WHEN t.TrackBatch = 1 THEN x.BatchNo END, CASE WHEN t.TrackBatch = 1 AND t.TrackExpiry = 1 THEN x.ExpiryDate END
    FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
    ORDER BY x.LineNum;

    -- the stock in: each line of an item that keeps stock, in the base unit, at the line's value
    DECLARE @moves NVARCHAR(MAX) = (
        SELECT x.LineNum AS [lineNo], @LocationId AS locationId, ISNULL(x.GodownId, @GodownId) AS godownId, x.ItemId AS itemId,
               x.BatchNo AS batchNo, x.ExpiryDate AS expiryDate, @VoucherDate AS [date], x.Qty * x.Factor AS qtyIn, 0 AS qtyOut,
               CONVERT(DECIMAL(18,4), x.Taxable / (x.Qty * x.Factor)) AS rate, JSON_QUERY(x.Serials) AS serials
        FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.Kind = 1 AND t.MaintainStock = 1
        ORDER BY x.LineNum
        FOR JSON PATH);
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = @moves, @Warnings = @stockWarnings OUTPUT;
    IF @stockWarnings IS NOT NULL SET @warnings = CONCAT(@warnings + NCHAR(10), @stockWarnings);

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, @ver, CASE WHEN @ver = 1 THEN 'C' ELSE 'U' END,
           (SELECT v.VoucherNo AS voucherNo, CONVERT(CHAR(10), v.VoucherDate, 23) AS voucherDate, p.Name AS supplier, v.PartyRefNo AS challan,
                   CONVERT(CHAR(10), v.PartyRefDate, 23) AS challanDate, g.Name AS receivedInto, v.Reference AS vehicle,
                   v.Narration AS narration, v.Amount AS amount,
                   (SELECT x.LineNum AS lineNum, t.Name AS item, ov.VoucherNo AS [order], x.Qty AS qty, u.Symbol AS unit, x.Rate AS rate,
                           xg.Name AS godown, x.BatchNo AS batch, x.Taxable AS amount
                    FROM fin.VoucherItem x JOIN fin.Item t ON t.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = x.UnitId
                    LEFT JOIN fin.VoucherItem o ON o.VoucherItemId = x.SourceItemId LEFT JOIN fin.Voucher ov ON ov.VoucherId = o.VoucherId
                    LEFT JOIN fin.Godown xg ON xg.GodownId = ISNULL(x.GodownId, v.GodownId)
                    WHERE x.VoucherId = v.VoucherId ORDER BY x.LineNum FOR JSON PATH) AS items
            FROM fin.Voucher v
            LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
            LEFT JOIN fin.Godown g ON g.GodownId = v.GodownId
            WHERE v.VoucherId = @VoucherId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, @no + CASE WHEN @ver = 1 THEN N' saved: the stock is in.' ELSE N' changed.' END AS Message,
           @VoucherId AS Id, @no AS VoucherNo, CAST(1 AS TINYINT) AS Status, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   4. One GRV: header (result 1), lines with their order, what is still pending on the order line
      and what is billed (result 2), the serial numbers of each line (result 3)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Grv_Get
    @CompanyId INT,
    @VoucherId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.LocationId, l.LocationName, v.VoucherTypeId, v.SeriesId, s.Name AS SeriesName, v.VoucherNo, v.VoucherDate, v.Reference, v.Narration,
           v.Amount, v.Status, CONVERT(BIGINT, v.RowVer) AS Version, v.CancelReason,
           v.PartyLedgerId, p.Name AS PartyName, p.GSTIN AS PartyGstin, v.PartyRefNo, v.PartyRefDate,
           v.GodownId, g.Name AS GodownName, cu.FullName AS CreatedByName, fin.fn_GrvState(v.VoucherId) AS State,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId
               AND (x.SeqNo < v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId < v.VoucherId)) ORDER BY x.SeqNo DESC, x.VoucherId DESC) AS PreviousId,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId
               AND (x.SeqNo > v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId > v.VoucherId)) ORDER BY x.SeqNo, x.VoucherId) AS NextId
    FROM fin.Voucher v
    JOIN fin.VoucherSeries s ON s.SeriesId = v.SeriesId
    LEFT JOIN dbo.Locations l ON l.LocationId = v.LocationId
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    LEFT JOIN fin.Godown g ON g.GodownId = v.GodownId
    LEFT JOIN dbo.Users cu ON cu.UserId = v.CreatedBy
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;

    -- Pending = what the order line still waits for besides this GRV (what this line may take, in the order line's unit)
    SELECT x.VoucherItemId, x.LineNum, x.ItemId, t.Name AS ItemName, t.Code AS ItemCode, t.TrackBatch, t.TrackSerial, t.TrackExpiry, t.MaintainStock,
           x.GodownId, g.Name AS GodownName, x.Qty, x.UnitId, u.Symbol AS UnitSymbol, u.Decimals, x.Factor, x.Rate, x.DiscountPct, x.Taxable, x.Amount,
           x.LineNote, x.BatchNo, x.ExpiryDate, x.SourceItemId, ov.VoucherId AS OrderId, ov.VoucherNo AS OrderNo,
           CASE WHEN o.VoucherItemId IS NULL THEN NULL
                ELSE o.Qty - o.ClosedQty - fin.fn_OrderLineReceived(o.VoucherItemId) + CASE WHEN v.Status <> 3 THEN x.Qty * x.Factor / o.Factor ELSE 0 END END AS Pending,
           fin.fn_OrderLineReceived(x.VoucherItemId) AS Billed
    FROM fin.VoucherItem x
    JOIN fin.Voucher v ON v.VoucherId = x.VoucherId AND v.CompanyId = @CompanyId
    JOIN fin.Item t ON t.ItemId = x.ItemId
    JOIN fin.Unit u ON u.UnitId = x.UnitId
    LEFT JOIN fin.Godown g ON g.GodownId = x.GodownId
    LEFT JOIN fin.VoucherItem o ON o.VoucherItemId = x.SourceItemId
    LEFT JOIN fin.Voucher ov ON ov.VoucherId = o.VoucherId
    WHERE x.VoucherId = @VoucherId
    ORDER BY x.LineNum;

    SELECT m.SourceLine AS LineNum, ms.SerialNo
    FROM fin.StockMove m
    JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId
    WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @VoucherId
    ORDER BY m.SourceLine, ms.StockMoveSerialId;
END
GO

/* -----------------------------------------------------------------------------
   5. The list of a branch: @Chip 0 Not billed (not billed + partly billed), 1 Billed, 2 All.
      Cancelled ones only with @ShowCancelled. Result 1: the counts; result 2: the rows.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Grv_List
    @CompanyId     INT,
    @LocationId    INT,
    @Chip          TINYINT = 0,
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
    IF @Take IS NULL OR @Take < 1 OR @Take > 1000 SET @Take = 100;
    DECLARE @Like NVARCHAR(110) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    SELECT v.VoucherId, v.VoucherNo, v.SeqNo, v.VoucherDate, v.Amount, v.Status, v.PartyLedgerId, p.Name AS PartyName, v.PartyRefNo, v.Narration,
           fin.fn_GrvState(v.VoucherId) AS State,
           (SELECT SUM(x.Qty) FROM fin.VoucherItem x WHERE x.VoucherId = v.VoucherId) AS Qty,
           (SELECT STRING_AGG(o.VoucherNo, N', ') WITHIN GROUP (ORDER BY o.VoucherNo)
            FROM (SELECT DISTINCT ov.VoucherNo FROM fin.VoucherItem x JOIN fin.VoucherItem oi ON oi.VoucherItemId = x.SourceItemId
                  JOIN fin.Voucher ov ON ov.VoucherId = oi.VoucherId WHERE x.VoucherId = v.VoucherId) o) AS Orders
    INTO #g
    FROM fin.Voucher v
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 12
      AND (@ShowCancelled = 1 OR v.Status <> 3)
      AND (@From IS NULL OR v.VoucherDate >= @From) AND (@To IS NULL OR v.VoucherDate <= @To)
      AND (@Search IS NULL OR v.VoucherNo LIKE @Like OR p.Name LIKE @Like OR v.PartyRefNo LIKE @Like OR v.Narration LIKE @Like OR v.Reference LIKE @Like
           OR EXISTS (SELECT 1 FROM fin.VoucherItem x JOIN fin.Item t ON t.ItemId = x.ItemId WHERE x.VoucherId = v.VoucherId AND (t.Name LIKE @Like OR t.Code LIKE @Like))
           OR EXISTS (SELECT 1 FROM fin.StockMove m JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId
                      WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = v.VoucherId AND ms.SerialNo LIKE @Like));

    SELECT SUM(CASE WHEN State IN (1, 6) THEN 1 ELSE 0 END) AS NotBilledCount,
           SUM(CASE WHEN State = 5 THEN 1 ELSE 0 END) AS BilledCount,
           COUNT(*) AS AllCount
    FROM #g;

    SELECT VoucherId, VoucherNo, VoucherDate, Amount, Status, PartyLedgerId, PartyName, PartyRefNo, Narration, State, ISNULL(Qty, 0) AS Qty, Orders
    FROM #g
    WHERE (@Chip = 2) OR (@Chip = 0 AND State IN (1, 6)) OR (@Chip = 1 AND State = 5)
    ORDER BY VoucherDate DESC, SeqNo DESC, VoucherId DESC
    OFFSET @Skip ROWS FETCH NEXT @Take + 1 ROWS ONLY;

    DROP TABLE #g;
END
GO

/* -----------------------------------------------------------------------------
   6. Cancel a GRV: its stock goes out again (refused when that makes the stock negative and the
      tenant blocks it, THROW 51010 from the stock engine). A billed GRV is not cancelled.
      Result: Success, Message, Id, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Grv_Cancel
    @CompanyId  INT,
    @LocationId INT,
    @VoucherId  INT,
    @Version    BIGINT = NULL,
    @Reason     NVARCHAR(200),
    @UserId     INT,
    @Ip         VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Reason = NULLIF(LTRIM(RTRIM(@Reason)), N'');
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @no NVARCHAR(30), @status TINYINT, @loc INT, @row BIGINT, @ver INT, @type SMALLINT, @by NVARCHAR(150), @at DATETIME2(0),
            @msg NVARCHAR(300), @billNo NVARCHAR(30), @warnings NVARCHAR(MAX);
    SELECT @no = v.VoucherNo, @status = v.Status, @loc = v.LocationId, @row = CONVERT(BIGINT, v.RowVer), @ver = v.Version, @type = v.VoucherTypeId,
           @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt)
    FROM fin.Voucher v LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;
    SELECT TOP (1) @billNo = bv.VoucherNo
    FROM fin.VoucherItem o JOIN fin.VoucherItem b ON b.SourceItemId = o.VoucherItemId JOIN fin.Voucher bv ON bv.VoucherId = b.VoucherId AND bv.Status <> 3
    WHERE o.VoucherId = @VoucherId ORDER BY bv.VoucherDate, bv.VoucherId;

    IF @no IS NULL OR @type <> 12 SET @msg = N'GRV not found.';
    ELSE IF @loc <> @LocationId SET @msg = N'This GRV belongs to another branch. Switch to that branch to cancel it.';
    ELSE IF @status = 3 SET @msg = N'This GRV is already cancelled.';
    ELSE IF @billNo IS NOT NULL SET @msg = @no + N' is billed (' + @billNo + N'). Change or cancel the bill first.';
    ELSE IF @Reason IS NULL SET @msg = N'Type why the GRV is cancelled.';
    ELSE IF @Version IS NULL OR @Version <> @row
        SET @msg = N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.';
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(MAX)) AS Warnings; RETURN; END

    BEGIN TRANSACTION;
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = N'[]', @Warnings = @warnings OUTPUT;
    SET @ver = @ver + 1;
    UPDATE fin.Voucher SET Status = 3, CancelReason = @Reason, CancelledBy = @UserId, CancelledAt = @now, Version = @ver, ModifiedBy = @UserId, ModifiedAt = @now
    WHERE VoucherId = @VoucherId;
    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    VALUES (@CompanyId, @VoucherId, @ver, 'X', (SELECT @Reason AS reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId, @now, @Ip);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, @no + N' cancelled: its stock is out again.' AS Message, @VoucherId AS Id, @warnings AS Warnings;
END
GO

SET NOEXEC OFF;
GO
