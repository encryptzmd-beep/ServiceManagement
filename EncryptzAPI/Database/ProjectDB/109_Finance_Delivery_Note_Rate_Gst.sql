/* =============================================================================
   109_Finance_Delivery_Note_Rate_Gst.sql   (Finance deep test, issue 1)

   A delivery note line now keeps whether its rate includes GST (the item's or price list's setting when
   the item was picked), so the sales invoice made from it does not add GST a second time.

     fin.VoucherItem.RateIncludesGst   also written on DC lines (the column came with script 98)
     fin.sp_DeliveryNote_Save / _Get / _Open   again, from script 99, with that mark

   DCs saved before this script have no mark (null): their rate is taken as without GST, as before.
   Runs AFTER 99. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only procedures; no data is changed.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO
IF OBJECT_ID('fin.sp_DeliveryNote_Save', 'P') IS NULL OR COL_LENGTH('fin.VoucherItem', 'RateIncludesGst') IS NULL
BEGIN
    RAISERROR('Run 98_Finance_Sales_Invoice.sql and 99_Finance_Delivery_Note.sql first.', 16, 1);
    SET NOEXEC ON;
END
GO

/* 1. Save (@Items as in script 99, plus rateIncludesGst) */
CREATE OR ALTER PROCEDURE fin.sp_DeliveryNote_Save
    @CompanyId       INT,
    @LocationId      INT,
    @VoucherId       INT = 0,
    @Version         BIGINT = NULL,
    @SeriesId        INT,
    @VoucherDate     DATE,
    @PeriodKey       VARCHAR(7),
    @Template        NVARCHAR(40),
    @ManualNo        NVARCHAR(30) = NULL,
    @Reference       NVARCHAR(50) = NULL,
    @TransportRef    NVARCHAR(60) = NULL,
    @Narration       NVARCHAR(500) = NULL,
    @PartyLedgerId   INT,
    @PartyRefNo      NVARCHAR(40) = NULL,
    @PartyRefDate    DATE = NULL,
    @GodownId        INT,
    @SalesmanId      INT = NULL,
    @ShipToAddressId INT = NULL,
    @Items           NVARCHAR(MAX),
    @UserId          INT,
    @Ip              VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @type SMALLINT = 11;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @Reference = NULLIF(LTRIM(RTRIM(@Reference)), N'');
    SET @TransportRef = NULLIF(LTRIM(RTRIM(@TransportRef)), N'');
    SET @Narration = NULLIF(LTRIM(RTRIM(@Narration)), N'');
    SET @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N'');
    SET @PartyRefNo = NULLIF(LTRIM(RTRIM(@PartyRefNo)), N'');
    DECLARE @msg NVARCHAR(400);

    DECLARE @i TABLE (LineNum SMALLINT IDENTITY(1,1), ItemId INT, GodownId INT, Qty DECIMAL(18,4), UnitId INT, Factor DECIMAL(18,6),
                      Rate DECIMAL(18,4), RateIncludesGst BIT, DiscountPct DECIMAL(5,2), Taxable DECIMAL(18,2), BatchNo NVARCHAR(40), LineNote NVARCHAR(200), Serials NVARCHAR(MAX));
    DECLARE @s TABLE (LineNum SMALLINT, SerialNo NVARCHAR(60));
    BEGIN TRY
        INSERT INTO @i (ItemId, GodownId, Qty, UnitId, Factor, Rate, RateIncludesGst, DiscountPct, Taxable, BatchNo, LineNote, Serials)
        SELECT j.itemId, NULLIF(j.godownId, 0), j.qty, j.unitId, ISNULL(NULLIF(j.factor, 0), 1), ISNULL(j.rate, 0), ISNULL(j.rateIncludesGst, 0), ISNULL(j.discountPct, 0),
               ISNULL(j.taxable, 0), NULLIF(LTRIM(RTRIM(j.batchNo)), N''), NULLIF(LTRIM(RTRIM(j.lineNote)), N''), ISNULL(j.serials, N'[]')
        FROM OPENJSON(@Items) a
        CROSS APPLY OPENJSON(a.value) WITH (itemId INT, godownId INT, qty DECIMAL(18,4), unitId INT, factor DECIMAL(18,6), rate DECIMAL(18,4), rateIncludesGst BIT,
                                            discountPct DECIMAL(5,2), taxable DECIMAL(18,2), batchNo NVARCHAR(40), lineNote NVARCHAR(200),
                                            serials NVARCHAR(MAX) AS JSON) j
        ORDER BY CAST(a.[key] AS INT);
        INSERT INTO @s (LineNum, SerialNo)
        SELECT x.LineNum, LTRIM(RTRIM(s.value)) FROM @i x CROSS APPLY OPENJSON(x.Serials) s WHERE LTRIM(RTRIM(s.value)) <> N'';
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success, N'The lines could not be read.' AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo,
               CAST(0 AS BIT) AS StockOut, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END CATCH

    DECLARE @n INT = (SELECT COUNT(*) FROM @i);
    DECLARE @amount DECIMAL(18,2) = (SELECT ISNULL(SUM(Taxable), 0) FROM @i);
    DECLARE @booksStart DATE = TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting
                                WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE);

    IF @VoucherDate IS NULL SET @msg = N'Enter the date.';
    ELSE IF @booksStart IS NOT NULL AND @VoucherDate < @booksStart SET @msg = N'The date is before the books start (' + FORMAT(@booksStart, 'dd-MM-yyyy') + N').';
    ELSE IF @VoucherDate > CAST(@now AS DATE) SET @msg = N'A delivery note cannot be on a future date.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId) SET @msg = N'Choose a branch.';
    ELSE IF NOT EXISTS (SELECT 1 FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
                        WHERE l.LedgerId = @PartyLedgerId AND l.CompanyId = @CompanyId AND g.LedgerKind = 1
                          AND (l.IsActive = 1 OR EXISTS (SELECT 1 FROM fin.Voucher o WHERE o.VoucherId = @VoucherId AND o.PartyLedgerId = @PartyLedgerId)))
        SET @msg = N'Choose the customer: an active customer or supplier ledger.';
    ELSE IF @PartyRefDate IS NOT NULL AND @PartyRefDate > @VoucherDate SET @msg = N'The customer''s order date cannot be after the delivery note date.';
    ELSE IF @GodownId IS NULL OR NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND CompanyId = @CompanyId AND LocationId = @LocationId)
        SET @msg = N'Choose the godown the goods go from.';
    ELSE IF @SalesmanId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.Salesman s WHERE s.SalesmanId = @SalesmanId AND s.CompanyId = @CompanyId AND s.LocationId = @LocationId
                                                     AND (s.IsActive = 1 OR EXISTS (SELECT 1 FROM fin.Voucher o WHERE o.VoucherId = @VoucherId AND o.SalesmanId = @SalesmanId)))
        SET @msg = N'Choose an active salesman of this branch.';
    ELSE IF @ShipToAddressId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.PartyAddress a WHERE a.AddressId = @ShipToAddressId AND a.LedgerId = @PartyLedgerId)
        SET @msg = N'Choose a ship-to address of this customer.';
    ELSE IF @n = 0 SET @msg = N'Add at least one item.';
    ELSE IF @n > 200 SET @msg = N'A delivery note has at most 200 lines.';
    IF @msg IS NOT NULL GOTO refuse;

    -- the lines
    SELECT TOP (1) @msg = N'Line ' + CAST(x.LineNum AS NVARCHAR(5)) + N': choose an item.' FROM @i x
    WHERE NOT EXISTS (SELECT 1 FROM fin.Item t WHERE t.ItemId = x.ItemId AND t.CompanyId = @CompanyId) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = t.Name + N' is a service: a delivery note takes goods only.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.Kind <> 1 OR t.MaintainStock = 0 ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = t.Name + N' is inactive.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.IsActive = 0 AND NOT EXISTS (SELECT 1 FROM fin.VoucherItem o WHERE o.VoucherId = @VoucherId AND o.ItemId = x.ItemId) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Type the quantity of ' + t.Name + N'.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId WHERE x.Qty IS NULL OR x.Qty <= 0 ORDER BY x.LineNum;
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
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Choose the batch of ' + t.Name + N'.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.TrackBatch = 1 AND x.BatchNo IS NULL ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = t.Name + N' needs ' + FORMAT(x.Qty * x.Factor, '0.####') + N' serial numbers (' + CAST((SELECT COUNT(*) FROM @s s WHERE s.LineNum = x.LineNum) AS NVARCHAR(10)) + N' ticked).'
        FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.TrackSerial = 1 AND x.Qty * x.Factor <> (SELECT COUNT(*) FROM @s s WHERE s.LineNum = x.LineNum) ORDER BY x.LineNum;
    IF @msg IS NOT NULL GOTO refuse;

    -- the old DC (a change): not when an invoice picked a line of it
    DECLARE @oldNo NVARCHAR(30), @oldSeries INT, @oldType SMALLINT, @oldLocation INT, @oldStatus TINYINT, @oldRow BIGINT, @oldBy NVARCHAR(150),
            @oldAt DATETIME2(0), @ver INT, @invNo NVARCHAR(30), @stockOut BIT;
    IF @VoucherId > 0
    BEGIN
        SELECT @oldNo = v.VoucherNo, @oldSeries = v.SeriesId, @oldType = v.VoucherTypeId, @oldLocation = v.LocationId, @oldStatus = v.Status,
               @oldRow = CONVERT(BIGINT, v.RowVer), @oldBy = u.FullName, @oldAt = ISNULL(v.ModifiedAt, v.CreatedAt), @ver = v.Version, @stockOut = v.DcStockOut
        FROM fin.Voucher v LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
        WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;
        SELECT TOP (1) @invNo = bv.VoucherNo
        FROM fin.VoucherItem o JOIN fin.VoucherItem b ON b.SourceItemId = o.VoucherItemId JOIN fin.Voucher bv ON bv.VoucherId = b.VoucherId AND bv.Status <> 3
        WHERE o.VoucherId = @VoucherId ORDER BY bv.VoucherDate, bv.VoucherId;
        IF @oldNo IS NULL OR @oldType <> @type SET @msg = N'Delivery note not found.';
        ELSE IF @oldLocation <> @LocationId SET @msg = N'This delivery note belongs to another branch. Switch to that branch to change it.';
        ELSE IF @oldStatus = 3 SET @msg = N'A cancelled delivery note cannot be changed.';
        ELSE IF @invNo IS NOT NULL SET @msg = @oldNo + N' is invoiced (' + @invNo + N'). Change or cancel the invoice first.';
        ELSE IF @Version IS NULL OR @Version <> @oldRow
            SET @msg = N'Changed by ' + ISNULL(@oldBy, N'someone else') + N' at ' + FORMAT(@oldAt, 'HH:mm') + N'. Reload to see the latest.';
        IF @msg IS NOT NULL GOTO refuse;
        SET @SeriesId = @oldSeries;
    END
    -- a new DC follows the setting; a changed one keeps what it did on the day
    IF @stockOut IS NULL
        SET @stockOut = CASE WHEN (SELECT TOP (1) SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Stock.ReduceOn') = N'Despatch'
                             THEN 1 ELSE 0 END;

    -- a challan only: each serial number must be in stock in the line's godown and not on another open challan
    IF @stockOut = 0
    BEGIN
        SELECT TOP (1) @msg = s.SerialNo + N' of ' + t.Name + N' is not in stock in ' + g.Name + N'.'
        FROM @s s JOIN @i x ON x.LineNum = s.LineNum JOIN fin.Item t ON t.ItemId = x.ItemId
        JOIN fin.Godown g ON g.GodownId = ISNULL(x.GodownId, @GodownId)
        WHERE ISNULL((SELECT SUM(ms.Direction) FROM fin.StockMoveSerial ms
                      WHERE ms.CompanyId = @CompanyId AND ms.ItemId = x.ItemId AND ms.SerialNo = s.SerialNo AND ms.GodownId = ISNULL(x.GodownId, @GodownId)), 0) <= 0
        ORDER BY s.LineNum, s.SerialNo;
        IF @msg IS NULL
            SELECT TOP (1) @msg = s.SerialNo + N' is already on ' + ov.VoucherNo + N' (not invoiced yet).'
            FROM @s s JOIN @i x ON x.LineNum = s.LineNum
            JOIN fin.VoucherItemSerial os ON os.CompanyId = @CompanyId AND os.SerialNo = s.SerialNo
            JOIN fin.VoucherItem oi ON oi.VoucherItemId = os.VoucherItemId AND oi.ItemId = x.ItemId
            JOIN fin.Voucher ov ON ov.VoucherId = oi.VoucherId AND ov.VoucherTypeId = 11 AND ov.Status <> 3 AND ov.DcStockOut = 0 AND ov.VoucherId <> @VoucherId
            WHERE NOT EXISTS (SELECT 1 FROM fin.VoucherItem bi JOIN fin.Voucher bv ON bv.VoucherId = bi.VoucherId AND bv.Status <> 3
                              JOIN fin.VoucherItemSerial bs ON bs.VoucherItemId = bi.VoucherItemId AND bs.SerialNo = s.SerialNo
                              WHERE bi.SourceItemId = oi.VoucherItemId)
            ORDER BY s.LineNum;
        IF @msg IS NOT NULL GOTO refuse;
    END

    -- the series
    DECLARE @method TINYINT, @startNo INT, @digits TINYINT;
    SELECT @method = Method, @startNo = StartNo, @digits = Digits
    FROM fin.VoucherSeries
    WHERE SeriesId = @SeriesId AND CompanyId = @CompanyId AND VoucherTypeId = @type AND LocationId = @LocationId AND (IsActive = 1 OR @VoucherId > 0);
    IF @method IS NULL SET @msg = N'Choose a number series of this branch (Finance Settings › Numbering).';
    ELSE IF @VoucherId = 0 AND @method = 3 AND @ManualNo IS NULL SET @msg = N'Type the delivery note number: this series is numbered by hand.';
    ELSE IF @VoucherId = 0 AND @method = 1 AND @ManualNo IS NOT NULL SET @msg = N'This series numbers vouchers automatically.';
    ELSE IF @VoucherId = 0 AND @ManualNo IS NOT NULL AND EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @SeriesId AND VoucherNo = @ManualNo)
        SET @msg = N'Number ' + @ManualNo + N' is already used in this series.';
    IF @msg IS NOT NULL GOTO refuse;

    -- a warning, not a refusal: the customer's order already on another DC
    DECLARE @warnings NVARCHAR(MAX) = NULL, @stockWarnings NVARCHAR(MAX);
    IF @PartyRefNo IS NOT NULL
        SELECT TOP (1) @warnings = N'Order ' + @PartyRefNo + N' of this customer is already on ' + v.VoucherNo + N' (' + FORMAT(v.VoucherDate, 'dd-MM-yyyy') + N').'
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
                SET @msg = N'Number ' + @no + N' is already used in this series (typed by hand). Change the start number in Finance Settings › Numbering.';
                GOTO refuse;
            END
        END
        INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Reference, Narration,
                                 Amount, Status, Version, CreatedBy, CreatedAt, PartyLedgerId, PartyRefNo, PartyRefDate, GodownId,
                                 SalesmanId, ShipToAddressId, ShipTo, DcStockOut, TransportRef)
        VALUES (@CompanyId, @LocationId, @type, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @Reference, @Narration,
                @amount, 1, 1, @UserId, @now, @PartyLedgerId, @PartyRefNo, @PartyRefDate, @GodownId,
                @SalesmanId, @ShipToAddressId,
                (SELECT LEFT(CONCAT(a.Label + N' · ', a.Address, N' ' + a.Pin), 600) FROM fin.PartyAddress a WHERE a.AddressId = @ShipToAddressId),
                @stockOut, @TransportRef);
        SET @VoucherId = SCOPE_IDENTITY();
        SET @ver = 1;
    END
    ELSE
    BEGIN
        SET @ver = @ver + 1;
        UPDATE fin.Voucher
        SET VoucherDate = @VoucherDate, Reference = @Reference, TransportRef = @TransportRef, Narration = @Narration, Amount = @amount, Version = @ver,
            PartyLedgerId = @PartyLedgerId, PartyRefNo = @PartyRefNo, PartyRefDate = @PartyRefDate, GodownId = @GodownId, SalesmanId = @SalesmanId,
            ShipTo = CASE WHEN ISNULL(ShipToAddressId, 0) = ISNULL(@ShipToAddressId, 0) THEN ShipTo
                          ELSE (SELECT LEFT(CONCAT(a.Label + N' · ', a.Address, N' ' + a.Pin), 600) FROM fin.PartyAddress a WHERE a.AddressId = @ShipToAddressId) END,
            ShipToAddressId = @ShipToAddressId, ModifiedBy = @UserId, ModifiedAt = @now
        WHERE VoucherId = @VoucherId;
        -- no invoice picked a line of it (checked above): the lines are written again
        DELETE s FROM fin.VoucherItemSerial s JOIN fin.VoucherItem x ON x.VoucherItemId = s.VoucherItemId WHERE x.VoucherId = @VoucherId;
        DELETE FROM fin.VoucherItem WHERE VoucherId = @VoucherId;
    END

    INSERT INTO fin.VoucherItem (VoucherId, CompanyId, LineNum, ItemId, GodownId, Qty, UnitId, Factor, Rate, RateIncludesGst, DiscountPct, Taxable, Amount, LineNote, BatchNo)
    SELECT @VoucherId, @CompanyId, x.LineNum, x.ItemId, x.GodownId, x.Qty, x.UnitId, x.Factor, x.Rate, x.RateIncludesGst, x.DiscountPct, x.Taxable, x.Taxable, x.LineNote,
           CASE WHEN t.TrackBatch = 1 THEN x.BatchNo END
    FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
    ORDER BY x.LineNum;
    INSERT INTO fin.VoucherItemSerial (CompanyId, VoucherItemId, SerialNo)
    SELECT @CompanyId, vi.VoucherItemId, s.SerialNo
    FROM @s s JOIN fin.VoucherItem vi ON vi.VoucherId = @VoucherId AND vi.LineNum = s.LineNum;

    -- the stock out (Stock reduces on Despatch); a challan only moves nothing
    DECLARE @moves NVARCHAR(MAX) = N'[]';
    IF @stockOut = 1
        SET @moves = ISNULL((
            SELECT x.LineNum AS [lineNo], @LocationId AS locationId, ISNULL(x.GodownId, @GodownId) AS godownId, x.ItemId AS itemId,
                   CASE WHEN t.TrackBatch = 1 THEN x.BatchNo END AS batchNo, @VoucherDate AS [date], 0 AS qtyIn, x.Qty * x.Factor AS qtyOut,
                   JSON_QUERY(x.Serials) AS serials
            FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
            WHERE t.Kind = 1 AND t.MaintainStock = 1
            ORDER BY x.LineNum
            FOR JSON PATH), N'[]');
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = @moves, @Warnings = @stockWarnings OUTPUT;
    IF @stockWarnings IS NOT NULL SET @warnings = CONCAT(@warnings + NCHAR(10), @stockWarnings);

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, @ver, CASE WHEN @ver = 1 THEN 'C' ELSE 'U' END,
           (SELECT v.VoucherNo AS voucherNo, CONVERT(CHAR(10), v.VoucherDate, 23) AS voucherDate, p.Name AS customer, v.PartyRefNo AS orderNo,
                   CONVERT(CHAR(10), v.PartyRefDate, 23) AS orderDate, g.Name AS despatchFrom, sm.Name AS salesman, v.ShipTo AS shipTo,
                   v.Reference AS vehicle, v.TransportRef AS transport, v.Narration AS narration, v.Amount AS amount,
                   CASE WHEN v.DcStockOut = 1 THEN 'Stock out' ELSE 'Challan only' END AS stock,
                   (SELECT x.LineNum AS lineNum, t.Name AS item, x.Qty AS qty, u.Symbol AS unit, x.Rate AS rate, x.RateIncludesGst AS inclGst, x.DiscountPct AS discountPct,
                           xg.Name AS godown, x.BatchNo AS batch, x.Taxable AS amount,
                           (SELECT STRING_AGG(s.SerialNo, N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM fin.VoucherItemSerial s WHERE s.VoucherItemId = x.VoucherItemId) AS serials
                    FROM fin.VoucherItem x JOIN fin.Item t ON t.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = x.UnitId
                    LEFT JOIN fin.Godown xg ON xg.GodownId = ISNULL(x.GodownId, v.GodownId)
                    WHERE x.VoucherId = v.VoucherId ORDER BY x.LineNum FOR JSON PATH) AS items
            FROM fin.Voucher v
            LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
            LEFT JOIN fin.Godown g ON g.GodownId = v.GodownId
            LEFT JOIN fin.Salesman sm ON sm.SalesmanId = v.SalesmanId
            WHERE v.VoucherId = @VoucherId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success,
           @no + CASE WHEN @ver = 1 THEN N' saved' ELSE N' changed' END
               + CASE WHEN @stockOut = 1 THEN N': the goods are out of stock.' ELSE N' (a challan only: the invoice takes the stock out).' END AS Message,
           @VoucherId AS Id, @no AS VoucherNo, @stockOut AS StockOut, @warnings AS Warnings;
    RETURN;

refuse:
    SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS BIT) AS StockOut, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
END
GO

/* 2. One DC */
CREATE OR ALTER PROCEDURE fin.sp_DeliveryNote_Get
    @CompanyId INT,
    @VoucherId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.LocationId, l.LocationName, v.VoucherTypeId, v.SeriesId, s.Name AS SeriesName, v.VoucherNo, v.VoucherDate, v.Reference,
           v.TransportRef, v.Narration, v.Amount, v.Status, CONVERT(BIGINT, v.RowVer) AS Version, v.CancelReason,
           v.PartyLedgerId, p.Name AS PartyName, p.GSTIN AS PartyGstin, p.Address AS PartyAddress, p.Pin AS PartyPin, v.PartyRefNo, v.PartyRefDate,
           v.GodownId, g.Name AS GodownName, v.SalesmanId, sm.Name AS SalesmanName, v.ShipToAddressId, v.ShipTo,
           ISNULL(v.DcStockOut, 0) AS StockOut, cu.FullName AS CreatedByName, fin.fn_DcState(v.VoucherId) AS State,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId
               AND (x.SeqNo < v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId < v.VoucherId)) ORDER BY x.SeqNo DESC, x.VoucherId DESC) AS PreviousId,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId
               AND (x.SeqNo > v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId > v.VoucherId)) ORDER BY x.SeqNo, x.VoucherId) AS NextId
    FROM fin.Voucher v
    JOIN fin.VoucherSeries s ON s.SeriesId = v.SeriesId
    LEFT JOIN dbo.Locations l ON l.LocationId = v.LocationId
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    LEFT JOIN fin.Godown g ON g.GodownId = v.GodownId
    LEFT JOIN fin.Salesman sm ON sm.SalesmanId = v.SalesmanId
    LEFT JOIN dbo.Users cu ON cu.UserId = v.CreatedBy
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.VoucherTypeId = 11;

    SELECT x.VoucherItemId, x.LineNum, x.ItemId, t.Name AS ItemName, t.Code AS ItemCode, t.Kind AS ItemKind, t.HsnCode, t.TrackBatch, t.TrackSerial,
           t.TrackExpiry, t.MaintainStock, x.GodownId, g.Name AS GodownName, x.Qty, x.UnitId, u.Symbol AS UnitSymbol, u.Decimals, x.Factor,
           x.Rate, x.RateIncludesGst, x.DiscountPct, x.Taxable, x.Amount, x.LineNote, x.BatchNo, fin.fn_OrderLineReceived(x.VoucherItemId) AS Invoiced
    FROM fin.VoucherItem x
    JOIN fin.Voucher v ON v.VoucherId = x.VoucherId AND v.CompanyId = @CompanyId
    JOIN fin.Item t ON t.ItemId = x.ItemId
    JOIN fin.Unit u ON u.UnitId = x.UnitId
    LEFT JOIN fin.Godown g ON g.GodownId = x.GodownId
    WHERE x.VoucherId = @VoucherId
    ORDER BY x.LineNum;

    SELECT x.LineNum, s.SerialNo
    FROM fin.VoucherItemSerial s JOIN fin.VoucherItem x ON x.VoucherItemId = s.VoucherItemId
    WHERE x.VoucherId = @VoucherId AND s.CompanyId = @CompanyId
    ORDER BY x.LineNum, s.SerialNo;

    SELECT DISTINCT bv.VoucherId, bv.VoucherNo, bv.VoucherDate
    FROM fin.VoucherItem o JOIN fin.VoucherItem b ON b.SourceItemId = o.VoucherItemId
    JOIN fin.Voucher bv ON bv.VoucherId = b.VoucherId AND bv.Status <> 3 AND bv.CompanyId = @CompanyId
    WHERE o.VoucherId = @VoucherId
    ORDER BY bv.VoucherDate, bv.VoucherNo;
END
GO

/* 3. The lines an invoice can pick */
CREATE OR ALTER PROCEDURE fin.sp_DeliveryNote_Open
    @CompanyId     INT,
    @LocationId    INT,
    @PartyLedgerId INT,
    @VoucherId     INT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SELECT x.VoucherItemId, v.VoucherId AS SourceId, v.VoucherNo AS SourceNo, v.VoucherDate AS SourceDate, ISNULL(v.DcStockOut, 0) AS StockOut,
           x.LineNum, x.ItemId, t.Name AS ItemName, t.Code AS ItemCode, t.Kind AS ItemKind, t.HsnCode, t.TrackBatch, t.TrackSerial, t.TrackExpiry,
           t.MaintainStock, ISNULL(x.GodownId, v.GodownId) AS GodownId, g.Name AS GodownName, x.Qty, x.UnitId, u.Symbol AS UnitSymbol, u.Decimals,
           x.Factor, x.Rate, x.RateIncludesGst, x.DiscountPct, x.BatchNo, x.Qty - o.Used AS OpenQty
    FROM fin.VoucherItem x
    JOIN fin.Voucher v ON v.VoucherId = x.VoucherId
    JOIN fin.Item t ON t.ItemId = x.ItemId
    JOIN fin.Unit u ON u.UnitId = x.UnitId
    LEFT JOIN fin.Godown g ON g.GodownId = ISNULL(x.GodownId, v.GodownId)
    CROSS APPLY (SELECT ISNULL((SELECT SUM(c.Qty * c.Factor) FROM fin.VoucherItem c JOIN fin.Voucher cv ON cv.VoucherId = c.VoucherId AND cv.Status <> 3
                                WHERE c.SourceItemId = x.VoucherItemId AND c.VoucherId <> @VoucherId), 0) / x.Factor AS Used) o
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 11 AND v.Status <> 3 AND v.PartyLedgerId = @PartyLedgerId
      AND x.Qty - o.Used > 0
    ORDER BY v.VoucherDate, v.SeqNo, x.LineNum;

    SELECT s.VoucherItemId, s.SerialNo
    FROM fin.VoucherItemSerial s
    JOIN fin.VoucherItem x ON x.VoucherItemId = s.VoucherItemId
    JOIN fin.Voucher v ON v.VoucherId = x.VoucherId
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 11 AND v.Status <> 3 AND v.PartyLedgerId = @PartyLedgerId
      AND NOT EXISTS (SELECT 1 FROM fin.VoucherItem c JOIN fin.Voucher cv ON cv.VoucherId = c.VoucherId AND cv.Status <> 3 AND cv.VoucherId <> @VoucherId
                      JOIN fin.VoucherItemSerial cs ON cs.VoucherItemId = c.VoucherItemId AND cs.SerialNo = s.SerialNo
                      WHERE c.SourceItemId = x.VoucherItemId)
    ORDER BY s.VoucherItemId, s.SerialNo;
END
GO

SET NOEXEC OFF;
GO
