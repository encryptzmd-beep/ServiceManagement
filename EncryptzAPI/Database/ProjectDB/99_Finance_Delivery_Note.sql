/* =============================================================================
   99_Finance_Delivery_Note.sql   (Finance page 34: Delivery Note / DC, voucher type 11)

   The challan that goes with the goods to a customer, before the invoice. It posts nothing to the
   accounts. Whether it takes the stock out follows Finance Settings › Inventory › Stock reduces on
   (Stock.ReduceOn):
     Despatch  the DC takes the stock out (fin.sp_Stock_Write, script 93); the invoice made from it
               does not take it out again;
     Invoice   the DC is a challan only (no stock move); the invoice made from it takes the stock out.
   Each DC keeps what it did on the day (fin.Voucher.DcStockOut), so a later change of the setting
   does not change old DCs. Lines typed on an invoice always take the stock out (script 98).
   Sale only: every DC waits for an invoice. An invoice picks DC lines (SourceItemId = the DC line),
   keeping the DC's item, godown, unit and batch; its serial numbers are those of the DC line.

     fin.Voucher.DcStockOut       NEW  on a DC: 1 = it took the stock out, 0 = a challan only
     fin.Voucher.TransportRef     NEW  on a DC: the transporter / LR number (the vehicle is Reference)
     fin.VoucherItemSerial        NEW  serial numbers of a DC line, and of an invoice line picked from a DC
     fin.fn_DcState               1 Not invoiced, 3 Cancelled, 5 Invoiced, 6 Part invoiced
     fin.sp_DeliveryNote_Save / _Get / _List / _Cancel / _Open (lines an invoice can pick) / _Invoices
     fin.sp_SalesInvoice_Save / _Get  (again, from script 98) lines picked from a DC

   Runs AFTER 98 (sales invoice). Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in Users & Roles
   (MainDB 120); invoices without DC lines save as before.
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
ELSE IF OBJECT_ID('fin.sp_SalesInvoice_Save') IS NULL OR OBJECT_ID('fin.sp_Stock_Write') IS NULL OR OBJECT_ID('fin.fn_OrderLineReceived') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no sales invoice or stock engine yet. Run scripts 93, 94 and 98 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Columns and the serial numbers of a line
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('fin.Voucher', 'DcStockOut') IS NULL   ALTER TABLE fin.Voucher ADD DcStockOut BIT NULL;
IF COL_LENGTH('fin.Voucher', 'TransportRef') IS NULL ALTER TABLE fin.Voucher ADD TransportRef NVARCHAR(60) NULL;
GO
IF OBJECT_ID('fin.VoucherItemSerial') IS NULL
BEGIN
    CREATE TABLE fin.VoucherItemSerial
    (
        VoucherItemSerialId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_VoucherItemSerial PRIMARY KEY,
        CompanyId           INT           NOT NULL,
        VoucherItemId       INT           NOT NULL,
        SerialNo            NVARCHAR(60)  NOT NULL
    );
    CREATE INDEX IX_fin_VoucherItemSerial_Item ON fin.VoucherItemSerial (VoucherItemId) INCLUDE (SerialNo);
    CREATE INDEX IX_fin_VoucherItemSerial_Serial ON fin.VoucherItemSerial (CompanyId, SerialNo);
END
GO

/* -----------------------------------------------------------------------------
   2. The state of a DC: 3 Cancelled, 5 Invoiced (every line), 6 Part invoiced, 1 Not invoiced
      (invoiced = lines of invoices picked from it, not cancelled)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_DcState (@VoucherId INT)
RETURNS TINYINT
AS
BEGIN
    DECLARE @status TINYINT, @qty DECIMAL(18,4), @done DECIMAL(18,4), @open DECIMAL(18,4);
    SELECT @status = Status FROM fin.Voucher WHERE VoucherId = @VoucherId;
    IF @status = 3 RETURN 3;
    SELECT @qty = SUM(x.Qty), @done = SUM(b.Done), @open = SUM(CASE WHEN x.Qty - b.Done > 0 THEN x.Qty - b.Done ELSE 0 END)
    FROM fin.VoucherItem x CROSS APPLY (SELECT fin.fn_OrderLineReceived(x.VoucherItemId) AS Done) b
    WHERE x.VoucherId = @VoucherId;
    IF ISNULL(@qty, 0) > 0 AND ISNULL(@open, 0) = 0 RETURN 5;
    IF ISNULL(@done, 0) > 0 RETURN 6;
    RETURN 1;
END
GO

/* -----------------------------------------------------------------------------
   3. Save a DC (type 11)
      @Items: [{ itemId, godownId, qty, unitId, factor, rate, discountPct, taxable, batchNo, lineNote, serials: ["..."] }]
      Header: @PartyRefNo / @PartyRefDate = the customer's order, @GodownId = despatch from (a line may have
              its own), @Reference = vehicle number, @TransportRef = transporter / LR number
      Result: Success, Message, Id, VoucherNo, StockOut, Warnings (negative stock, the order already on another DC)
      A stock refusal (serial not in stock, batch missing, negative stock blocked) is THROW 51010 from the stock engine.
   ----------------------------------------------------------------------------- */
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
                      Rate DECIMAL(18,4), DiscountPct DECIMAL(5,2), Taxable DECIMAL(18,2), BatchNo NVARCHAR(40), LineNote NVARCHAR(200), Serials NVARCHAR(MAX));
    DECLARE @s TABLE (LineNum SMALLINT, SerialNo NVARCHAR(60));
    BEGIN TRY
        INSERT INTO @i (ItemId, GodownId, Qty, UnitId, Factor, Rate, DiscountPct, Taxable, BatchNo, LineNote, Serials)
        SELECT j.itemId, NULLIF(j.godownId, 0), j.qty, j.unitId, ISNULL(NULLIF(j.factor, 0), 1), ISNULL(j.rate, 0), ISNULL(j.discountPct, 0),
               ISNULL(j.taxable, 0), NULLIF(LTRIM(RTRIM(j.batchNo)), N''), NULLIF(LTRIM(RTRIM(j.lineNote)), N''), ISNULL(j.serials, N'[]')
        FROM OPENJSON(@Items) a
        CROSS APPLY OPENJSON(a.value) WITH (itemId INT, godownId INT, qty DECIMAL(18,4), unitId INT, factor DECIMAL(18,6), rate DECIMAL(18,4),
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

    INSERT INTO fin.VoucherItem (VoucherId, CompanyId, LineNum, ItemId, GodownId, Qty, UnitId, Factor, Rate, DiscountPct, Taxable, Amount, LineNote, BatchNo)
    SELECT @VoucherId, @CompanyId, x.LineNum, x.ItemId, x.GodownId, x.Qty, x.UnitId, x.Factor, x.Rate, x.DiscountPct, x.Taxable, x.Taxable, x.LineNote,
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
                   (SELECT x.LineNum AS lineNum, t.Name AS item, x.Qty AS qty, u.Symbol AS unit, x.Rate AS rate, x.DiscountPct AS discountPct,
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

/* -----------------------------------------------------------------------------
   4. One DC: header (1), lines with what is invoiced (2), the serial numbers of each line (3), the invoices (4)
   ----------------------------------------------------------------------------- */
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
           x.Rate, x.DiscountPct, x.Taxable, x.Amount, x.LineNote, x.BatchNo, fin.fn_OrderLineReceived(x.VoucherItemId) AS Invoiced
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

/* -----------------------------------------------------------------------------
   5. The list of a branch: @Chip 0 Not invoiced, 1 Part invoiced, 2 Invoiced, 3 All.
      Cancelled ones only with @ShowCancelled. Result 1: the counts; result 2: the rows.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_DeliveryNote_List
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

    SELECT v.VoucherId, v.VoucherNo, v.SeqNo, v.VoucherDate, v.Amount, v.Status, v.PartyLedgerId, p.Name AS PartyName, v.PartyRefNo, v.Reference,
           v.Narration, ISNULL(v.DcStockOut, 0) AS StockOut, fin.fn_DcState(v.VoucherId) AS State,
           (SELECT SUM(x.Qty) FROM fin.VoucherItem x WHERE x.VoucherId = v.VoucherId) AS Qty
    INTO #d
    FROM fin.Voucher v
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 11
      AND (@ShowCancelled = 1 OR v.Status <> 3)
      AND (@From IS NULL OR v.VoucherDate >= @From) AND (@To IS NULL OR v.VoucherDate <= @To)
      AND (@Search IS NULL OR v.VoucherNo LIKE @Like OR p.Name LIKE @Like OR v.PartyRefNo LIKE @Like OR v.Narration LIKE @Like OR v.Reference LIKE @Like
           OR v.TransportRef LIKE @Like
           OR EXISTS (SELECT 1 FROM fin.VoucherItem x JOIN fin.Item t ON t.ItemId = x.ItemId WHERE x.VoucherId = v.VoucherId AND (t.Name LIKE @Like OR t.Code LIKE @Like))
           OR EXISTS (SELECT 1 FROM fin.VoucherItem x JOIN fin.VoucherItemSerial s ON s.VoucherItemId = x.VoucherItemId WHERE x.VoucherId = v.VoucherId AND s.SerialNo LIKE @Like));

    SELECT SUM(CASE WHEN State = 1 THEN 1 ELSE 0 END) AS NotInvoicedCount,
           SUM(CASE WHEN State = 6 THEN 1 ELSE 0 END) AS PartCount,
           SUM(CASE WHEN State = 5 THEN 1 ELSE 0 END) AS InvoicedCount,
           COUNT(*) AS AllCount
    FROM #d;

    SELECT VoucherId, VoucherNo, VoucherDate, Amount, Status, PartyLedgerId, PartyName, PartyRefNo, Reference, Narration, StockOut, State, ISNULL(Qty, 0) AS Qty
    FROM #d
    WHERE (@Chip = 3) OR (@Chip = 0 AND State = 1) OR (@Chip = 1 AND State = 6) OR (@Chip = 2 AND State = 5)
    ORDER BY VoucherDate DESC, SeqNo DESC, VoucherId DESC
    OFFSET @Skip ROWS FETCH NEXT @Take + 1 ROWS ONLY;

    DROP TABLE #d;
END
GO

/* -----------------------------------------------------------------------------
   6. Cancel a DC: refused while an invoice picked a line of it. A DC that took the stock out brings it back.
      Result: Success, Message, Id, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_DeliveryNote_Cancel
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
            @msg NVARCHAR(300), @invNo NVARCHAR(30), @warnings NVARCHAR(MAX), @stockOut BIT;
    SELECT @no = v.VoucherNo, @status = v.Status, @loc = v.LocationId, @row = CONVERT(BIGINT, v.RowVer), @ver = v.Version, @type = v.VoucherTypeId,
           @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt), @stockOut = ISNULL(v.DcStockOut, 0)
    FROM fin.Voucher v LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;
    SELECT TOP (1) @invNo = bv.VoucherNo
    FROM fin.VoucherItem o JOIN fin.VoucherItem b ON b.SourceItemId = o.VoucherItemId JOIN fin.Voucher bv ON bv.VoucherId = b.VoucherId AND bv.Status <> 3
    WHERE o.VoucherId = @VoucherId ORDER BY bv.VoucherDate, bv.VoucherId;

    IF @no IS NULL OR @type <> 11 SET @msg = N'Delivery note not found.';
    ELSE IF @loc <> @LocationId SET @msg = N'This delivery note belongs to another branch. Switch to that branch to cancel it.';
    ELSE IF @status = 3 SET @msg = N'This delivery note is already cancelled.';
    ELSE IF @invNo IS NOT NULL SET @msg = @no + N' is invoiced (' + @invNo + N'). Change or cancel the invoice first.';
    ELSE IF @Reason IS NULL SET @msg = N'Type why the delivery note is cancelled.';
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
    SELECT CAST(1 AS BIT) AS Success,
           @no + N' cancelled' + CASE WHEN @stockOut = 1 THEN N': the goods are back in stock.' ELSE N'.' END AS Message, @VoucherId AS Id, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   7. What an invoice of a customer can pick at a branch: DC lines not fully invoiced (1), each with what is
      left besides @VoucherId (the invoice being changed), and the serial numbers of those lines not on another
      invoice (2)
   ----------------------------------------------------------------------------- */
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
           x.Factor, x.Rate, x.DiscountPct, x.BatchNo, x.Qty - o.Used AS OpenQty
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

/* -----------------------------------------------------------------------------
   8. The DCs a customer has not fully invoiced at a branch (the customer card of the DC and invoice pages)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_DeliveryNote_Pending
    @CompanyId     INT,
    @LocationId    INT,
    @PartyLedgerId INT,
    @VoucherId     INT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SELECT COUNT(*) AS Count, ISNULL(SUM(v.Amount), 0) AS Value
    FROM fin.Voucher v
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 11 AND v.Status <> 3 AND v.PartyLedgerId = @PartyLedgerId
      AND v.VoucherId <> @VoucherId AND fin.fn_DcState(v.VoucherId) IN (1, 6);
END
GO

/* -----------------------------------------------------------------------------
   9. The sales invoice again (script 98): lines picked from a DC (sourceItemId = the DC line). A DC that took the
      stock out: the line moves no stock; a challan only: the line takes the stock out as a typed line does.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_SalesInvoice_Save
    @CompanyId          INT,
    @LocationId         INT,
    @VoucherId          INT = 0,
    @Version            BIGINT = NULL,
    @SeriesId           INT,
    @VoucherDate        DATE,
    @PeriodKey          VARCHAR(7),
    @Template           NVARCHAR(40),
    @ManualNo           NVARCHAR(30) = NULL,
    @Reference          NVARCHAR(50) = NULL,
    @Narration          NVARCHAR(500) = NULL,
    @PartyLedgerId      INT,
    @PartyRefNo         NVARCHAR(40) = NULL,
    @PartyRefDate       DATE = NULL,
    @DueDate            DATE = NULL,
    @GodownId           INT = NULL,
    @ItemLedgerId       INT = NULL,
    @SalesmanId         INT = NULL,
    @ShipToAddressId    INT = NULL,
    @PlaceOfSupply      CHAR(2) = NULL,
    @GstDocKind         TINYINT = NULL,
    @Amount             DECIMAL(18,2),
    @Items              NVARCHAR(MAX),
    @Charges            NVARCHAR(MAX) = NULL,
    @Ledger             NVARCHAR(MAX),
    @Gst                NVARCHAR(MAX) = NULL,
    @ReceivedLedgerId   INT = NULL,
    @ReceivedAmount     DECIMAL(18,2) = 0,
    @ReceivedInstrument TINYINT = NULL,
    @ReceivedRef        NVARCHAR(30) = NULL,
    @ReceiptSeriesId    INT = NULL,
    @ReceiptTemplate    NVARCHAR(40) = NULL,
    @ReceiptPeriodKey   VARCHAR(7) = NULL,
    @ConfirmCredit      BIT = 0,
    @UserId             INT,
    @Ip                 VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @type SMALLINT = 1;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @Reference = NULLIF(LTRIM(RTRIM(@Reference)), N'');
    SET @Narration = NULLIF(LTRIM(RTRIM(@Narration)), N'');
    SET @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N'');
    SET @PartyRefNo = NULLIF(LTRIM(RTRIM(@PartyRefNo)), N'');
    SET @ReceivedRef = NULLIF(LTRIM(RTRIM(@ReceivedRef)), N'');
    SET @ReceivedAmount = ISNULL(@ReceivedAmount, 0);
    IF @ReceivedAmount = 0 SELECT @ReceivedLedgerId = NULL, @ReceivedInstrument = NULL, @ReceivedRef = NULL;
    DECLARE @msg NVARCHAR(400);

    DECLARE @i TABLE (LineNum SMALLINT IDENTITY(1,1), SourceItemId INT, ItemId INT, GodownId INT, Qty DECIMAL(18,4), UnitId INT, Factor DECIMAL(18,6), Rate DECIMAL(18,4),
                      RateIncludesGst BIT, DiscountPct DECIMAL(5,2), ChargeShare DECIMAL(18,2), Taxable DECIMAL(18,2), GstRate DECIMAL(5,3),
                      Cgst DECIMAL(18,2), Sgst DECIMAL(18,2), Igst DECIMAL(18,2), Cess DECIMAL(18,2), Amount DECIMAL(18,2),
                      BatchNo NVARCHAR(40), LineNote NVARCHAR(200), Serials NVARCHAR(MAX));
    DECLARE @c TABLE (LineNum SMALLINT IDENTITY(1,1), LedgerId INT, Amount DECIMAL(18,2));
    DECLARE @l TABLE (Seq INT IDENTITY(1,1), LedgerId INT, LedgerKey VARCHAR(30), DrCr CHAR(1), Amount DECIMAL(18,2));
    BEGIN TRY
        INSERT INTO @i (SourceItemId, ItemId, GodownId, Qty, UnitId, Factor, Rate, RateIncludesGst, DiscountPct, ChargeShare, Taxable, GstRate, Cgst, Sgst, Igst, Cess,
                        Amount, BatchNo, LineNote, Serials)
        SELECT NULLIF(j.sourceItemId, 0), j.itemId, NULLIF(j.godownId, 0), j.qty, j.unitId, ISNULL(NULLIF(j.factor, 0), 1), ISNULL(j.rate, 0), j.rateIncludesGst,
               ISNULL(j.discountPct, 0), ISNULL(j.chargeShare, 0), ISNULL(j.taxable, 0), j.gstRate, ISNULL(j.cgst, 0), ISNULL(j.sgst, 0), ISNULL(j.igst, 0),
               ISNULL(j.cess, 0), ISNULL(j.amount, 0), NULLIF(LTRIM(RTRIM(j.batchNo)), N''), NULLIF(LTRIM(RTRIM(j.lineNote)), N''), ISNULL(j.serials, N'[]')
        FROM OPENJSON(@Items) a
        CROSS APPLY OPENJSON(a.value) WITH (sourceItemId INT, itemId INT, godownId INT, qty DECIMAL(18,4), unitId INT, factor DECIMAL(18,6), rate DECIMAL(18,4),
                                            rateIncludesGst BIT, discountPct DECIMAL(5,2), chargeShare DECIMAL(18,2), taxable DECIMAL(18,2), gstRate DECIMAL(5,3),
                                            cgst DECIMAL(18,2), sgst DECIMAL(18,2), igst DECIMAL(18,2), cess DECIMAL(18,2), amount DECIMAL(18,2),
                                            batchNo NVARCHAR(40), lineNote NVARCHAR(200), serials NVARCHAR(MAX) AS JSON) j
        ORDER BY CAST(a.[key] AS INT);

        INSERT INTO @c (LedgerId, Amount)
        SELECT j.ledgerId, j.amount
        FROM OPENJSON(ISNULL(@Charges, N'[]')) a
        CROSS APPLY OPENJSON(a.value) WITH (ledgerId INT, amount DECIMAL(18,2)) j
        ORDER BY CAST(a.[key] AS INT);

        INSERT INTO @l (LedgerId, LedgerKey, DrCr, Amount)
        SELECT NULLIF(j.ledgerId, 0), NULLIF(j.ledgerKey, ''), UPPER(j.drCr), j.amount
        FROM OPENJSON(@Ledger) a
        CROSS APPLY OPENJSON(a.value) WITH (ledgerId INT, ledgerKey VARCHAR(30), drCr CHAR(1), amount DECIMAL(18,2)) j
        WHERE j.amount <> 0
        ORDER BY CAST(a.[key] AS INT);
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success, N'The lines could not be read.' AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo,
               CAST(0 AS BIT) AS NeedsConfirm, CAST(NULL AS NVARCHAR(MAX)) AS Warnings, CAST(NULL AS NVARCHAR(30)) AS ReceiptNo;
        RETURN;
    END CATCH

    DECLARE @n INT = (SELECT COUNT(*) FROM @i);
    DECLARE @booksStart DATE = TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting
                                WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE);
    DECLARE @partyBillWise BIT, @partyName NVARCHAR(150), @creditDays SMALLINT, @creditLimit DECIMAL(18,2), @creditMode TINYINT;
    SELECT @partyBillWise = l.IsBillWise, @partyName = l.Name, @creditDays = l.CreditDays, @creditLimit = l.CreditLimit, @creditMode = l.CreditLimitMode
    FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.LedgerId = @PartyLedgerId AND l.CompanyId = @CompanyId AND g.LedgerKind = 1
      AND (l.IsActive = 1 OR EXISTS (SELECT 1 FROM fin.Voucher o WHERE o.VoucherId = @VoucherId AND o.PartyLedgerId = @PartyLedgerId));
    DECLARE @recvKind TINYINT, @recvName NVARCHAR(150);
    IF @ReceivedAmount <> 0
        SELECT @recvKind = g.LedgerKind, @recvName = l.Name
        FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
        WHERE l.LedgerId = @ReceivedLedgerId AND l.CompanyId = @CompanyId AND g.LedgerKind IN (2, 3) AND l.IsActive = 1;

    IF @VoucherDate IS NULL SET @msg = N'Enter the date.';
    ELSE IF @booksStart IS NOT NULL AND @VoucherDate < @booksStart SET @msg = N'The date is before the books start (' + FORMAT(@booksStart, 'dd-MM-yyyy') + N').';
    ELSE IF @VoucherDate > CAST(@now AS DATE) SET @msg = N'An invoice cannot be on a future date.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId) SET @msg = N'Choose a branch.';
    ELSE IF @partyName IS NULL SET @msg = N'Choose the customer: an active customer or supplier ledger.';
    ELSE IF @PartyRefDate IS NOT NULL AND @PartyRefDate > @VoucherDate SET @msg = N'The customer''s order date cannot be after the invoice date.';
    ELSE IF @DueDate IS NOT NULL AND @DueDate < @VoucherDate SET @msg = N'The due date is before the invoice date.';
    ELSE IF @GodownId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND CompanyId = @CompanyId AND LocationId = @LocationId)
        SET @msg = N'Choose a godown of this branch.';
    ELSE IF @SalesmanId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.Salesman s WHERE s.SalesmanId = @SalesmanId AND s.CompanyId = @CompanyId AND s.LocationId = @LocationId
                                                     AND (s.IsActive = 1 OR EXISTS (SELECT 1 FROM fin.Voucher o WHERE o.VoucherId = @VoucherId AND o.SalesmanId = @SalesmanId)))
        SET @msg = N'Choose an active salesman of this branch.';
    ELSE IF @ShipToAddressId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.PartyAddress a WHERE a.AddressId = @ShipToAddressId AND a.LedgerId = @PartyLedgerId)
        SET @msg = N'Choose a ship-to address of this customer.';
    ELSE IF @n = 0 SET @msg = N'Add at least one item.';
    ELSE IF @n > 200 SET @msg = N'An invoice has at most 200 lines.';
    ELSE IF (SELECT COUNT(*) FROM @c) > 20 SET @msg = N'An invoice has at most 20 charges.';
    ELSE IF @Amount IS NULL OR @Amount < 0 SET @msg = N'The invoice amount cannot be below 0.';
    ELSE IF @ReceivedAmount < 0 SET @msg = N'Received now cannot be below 0.';
    ELSE IF @ReceivedAmount > @Amount SET @msg = N'Received now (' + FORMAT(@ReceivedAmount, 'N2', 'en-IN') + N') is more than the invoice amount (' + FORMAT(@Amount, 'N2', 'en-IN') + N').';
    ELSE IF @ReceivedAmount > 0 AND @recvKind IS NULL SET @msg = N'Received now: choose an active cash or bank ledger.';
    ELSE IF @ReceivedAmount > 0 AND @recvKind = 3 AND (@ReceivedInstrument IS NOT NULL OR @ReceivedRef IS NOT NULL) SELECT @ReceivedInstrument = NULL, @ReceivedRef = NULL;
    ELSE IF @ReceivedInstrument IS NOT NULL AND @ReceivedInstrument NOT IN (1, 2, 3, 4, 5, 9) SET @msg = N'Choose the instrument: Cheque, NEFT, RTGS, IMPS, UPI or Other.';
    IF @msg IS NOT NULL GOTO refuse;
    -- the due date: the invoice date + the customer's credit days
    IF @DueDate IS NULL SET @DueDate = DATEADD(DAY, ISNULL(@creditDays, 0), @VoucherDate);

    -- the sales ledger: not a party, bank, cash or tax ledger
    IF @ItemLedgerId IS NULL SET @ItemLedgerId = (SELECT TOP (1) LedgerId FROM fin.Ledger WHERE CompanyId = @CompanyId AND SystemKey = 'SALES');
    IF NOT EXISTS (SELECT 1 FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
                   WHERE l.LedgerId = @ItemLedgerId AND l.CompanyId = @CompanyId AND g.LedgerKind NOT IN (1, 2, 3, 4)
                     AND (l.IsActive = 1 OR EXISTS (SELECT 1 FROM fin.Voucher o WHERE o.VoucherId = @VoucherId AND o.ItemLedgerId = @ItemLedgerId)))
    BEGIN SET @msg = N'Choose the sales ledger: not a party, bank, cash or tax ledger.'; GOTO refuse; END
    SELECT TOP (1) @msg = N'Charge ' + CAST(x.LineNum AS NVARCHAR(5)) + N': choose a ledger (not a party, bank, cash or tax ledger) and an amount above 0.'
    FROM @c x LEFT JOIN fin.Ledger l ON l.LedgerId = x.LedgerId AND l.CompanyId = @CompanyId LEFT JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.LedgerId IS NULL OR g.LedgerKind IN (1, 2, 3, 4) OR x.Amount IS NULL OR x.Amount <= 0
    ORDER BY x.LineNum;
    IF @msg IS NOT NULL GOTO refuse;

    -- lines picked from delivery notes (type 11, script 99): of this branch and customer, not cancelled, not before the DC's
    -- date, no more than is left on the DC line; the line takes the DC's item, godown, unit and batch, and serial numbers of the DC line
    DECLARE @d TABLE (LineNum SMALLINT, SourceItemId INT, DcNo NVARCHAR(30), DcDate DATE, DcType SMALLINT, DcLocation INT, DcParty INT, DcStatus TINYINT,
                      StockOut BIT, OpenQty DECIMAL(18,4), ThisQty DECIMAL(18,4), ItemName NVARCHAR(200));
    DECLARE @ds TABLE (LineNum SMALLINT, SerialNo NVARCHAR(60));
    INSERT INTO @d (LineNum, SourceItemId, DcNo, DcDate, DcType, DcLocation, DcParty, DcStatus, StockOut, OpenQty, ItemName)
    SELECT x.LineNum, x.SourceItemId, dv.VoucherNo, dv.VoucherDate, dv.VoucherTypeId, dv.LocationId, dv.PartyLedgerId, dv.Status, ISNULL(dv.DcStockOut, 0),
           d.Qty - ISNULL((SELECT SUM(c.Qty * c.Factor) FROM fin.VoucherItem c JOIN fin.Voucher cv ON cv.VoucherId = c.VoucherId AND cv.Status <> 3
                           WHERE c.SourceItemId = d.VoucherItemId AND c.VoucherId <> @VoucherId), 0) / d.Factor, t.Name
    FROM @i x
    LEFT JOIN fin.VoucherItem d ON d.VoucherItemId = x.SourceItemId AND d.CompanyId = @CompanyId
    LEFT JOIN fin.Voucher dv ON dv.VoucherId = d.VoucherId
    LEFT JOIN fin.Item t ON t.ItemId = d.ItemId
    WHERE x.SourceItemId IS NOT NULL;
    UPDATE p SET ThisQty = s.Qty
    FROM @d p JOIN (SELECT x.SourceItemId, SUM(x.Qty * x.Factor / d.Factor) AS Qty FROM @i x JOIN fin.VoucherItem d ON d.VoucherItemId = x.SourceItemId
                    GROUP BY x.SourceItemId) s ON s.SourceItemId = p.SourceItemId;
    SELECT TOP (1) @msg = CASE
               WHEN p.DcNo IS NULL OR p.DcType <> 11 OR p.DcLocation <> @LocationId THEN N'Line ' + CAST(p.LineNum AS NVARCHAR(5)) + N': the delivery note line was not found in this branch.'
               WHEN p.DcParty <> @PartyLedgerId THEN N'Line ' + CAST(p.LineNum AS NVARCHAR(5)) + N': ' + p.DcNo + N' is of another customer.'
               WHEN p.DcStatus = 3 THEN p.DcNo + N' is cancelled.'
               WHEN p.DcDate > @VoucherDate THEN N'The invoice cannot be before the date of ' + p.DcNo + N' (' + FORMAT(p.DcDate, 'dd-MM-yyyy') + N').'
               WHEN p.ThisQty > p.OpenQty THEN N'Invoiced ' + FORMAT(p.ThisQty, '0.####') + N' of ' + p.ItemName + N' is more than left on ' + p.DcNo
                                               + N' (' + FORMAT(CASE WHEN p.OpenQty > 0 THEN p.OpenQty ELSE 0 END, '0.####') + N').'
           END
    FROM @d p
    WHERE p.DcNo IS NULL OR p.DcType <> 11 OR p.DcLocation <> @LocationId OR p.DcParty <> @PartyLedgerId OR p.DcStatus = 3 OR p.DcDate > @VoucherDate
       OR p.ThisQty > p.OpenQty
    ORDER BY p.LineNum;
    IF @msg IS NOT NULL GOTO refuse;
    UPDATE x SET ItemId = d.ItemId, GodownId = ISNULL(d.GodownId, dv.GodownId), UnitId = d.UnitId, Factor = d.Factor, BatchNo = d.BatchNo
    FROM @i x JOIN fin.VoucherItem d ON d.VoucherItemId = x.SourceItemId JOIN fin.Voucher dv ON dv.VoucherId = d.VoucherId;
    INSERT INTO @ds (LineNum, SerialNo)
    SELECT x.LineNum, LTRIM(RTRIM(s.value)) FROM @i x CROSS APPLY OPENJSON(x.Serials) s WHERE x.SourceItemId IS NOT NULL AND LTRIM(RTRIM(s.value)) <> N'';
    SELECT TOP (1) @msg = t.Name + N' needs ' + FORMAT(x.Qty * x.Factor, '0.####') + N' serial numbers (' + CAST((SELECT COUNT(*) FROM @ds s WHERE s.LineNum = x.LineNum) AS NVARCHAR(10)) + N' ticked).'
    FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
    WHERE x.SourceItemId IS NOT NULL AND t.TrackSerial = 1 AND x.Qty * x.Factor <> (SELECT COUNT(*) FROM @ds s WHERE s.LineNum = x.LineNum)
    ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = s.SerialNo + N' is not on ' + p.DcNo + N'.'
        FROM @ds s JOIN @i x ON x.LineNum = s.LineNum JOIN @d p ON p.LineNum = s.LineNum
        WHERE NOT EXISTS (SELECT 1 FROM fin.VoucherItemSerial ds WHERE ds.VoucherItemId = x.SourceItemId AND ds.SerialNo = s.SerialNo)
        ORDER BY s.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = s.SerialNo + N' of ' + p.DcNo + N' is already on ' + cv.VoucherNo + N'.'
        FROM @ds s JOIN @i x ON x.LineNum = s.LineNum JOIN @d p ON p.LineNum = s.LineNum
        JOIN fin.VoucherItem c ON c.SourceItemId = x.SourceItemId AND c.VoucherId <> @VoucherId
        JOIN fin.Voucher cv ON cv.VoucherId = c.VoucherId AND cv.Status <> 3
        JOIN fin.VoucherItemSerial cs ON cs.VoucherItemId = c.VoucherItemId AND cs.SerialNo = s.SerialNo
        ORDER BY s.LineNum;
    IF @msg IS NOT NULL GOTO refuse;

    -- the lines
    SELECT TOP (1) @msg = N'Line ' + CAST(x.LineNum AS NVARCHAR(5)) + N': choose an item.' FROM @i x
    WHERE NOT EXISTS (SELECT 1 FROM fin.Item t WHERE t.ItemId = x.ItemId AND t.CompanyId = @CompanyId) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = t.Name + N' is inactive.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.IsActive = 0 AND NOT EXISTS (SELECT 1 FROM fin.VoucherItem o WHERE o.VoucherId = @VoucherId AND o.ItemId = x.ItemId) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Type the quantity of ' + t.Name + N'.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE x.Qty IS NULL OR x.Qty <= 0 ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Type the selling rate of ' + t.Name + N' (above 0), the discount 0 to 100%.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE x.Rate <= 0 OR x.DiscountPct < 0 OR x.DiscountPct > 100 ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Choose a unit of ' + t.Name + N'.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE NOT (x.UnitId = t.BaseUnitId AND x.Factor = 1) AND NOT EXISTS (SELECT 1 FROM fin.ItemUnit u WHERE u.ItemId = x.ItemId AND u.UnitId = x.UnitId AND u.Factor = x.Factor)
        ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'The quantity of ' + t.Name + N' has too many decimals (' + u.Symbol + N' takes ' + CAST(u.Decimals AS NVARCHAR(2)) + N').'
        FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = x.UnitId
        WHERE x.Qty <> ROUND(x.Qty, u.Decimals) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Line ' + CAST(x.LineNum AS NVARCHAR(5)) + N': choose a godown of this branch.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.Kind = 1 AND t.MaintainStock = 1
          AND NOT EXISTS (SELECT 1 FROM fin.Godown g WHERE g.GodownId = ISNULL(x.GodownId, @GodownId) AND g.CompanyId = @CompanyId AND g.LocationId = @LocationId)
        ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Choose the batch of ' + t.Name + N'.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.Kind = 1 AND t.MaintainStock = 1 AND t.TrackBatch = 1 AND x.BatchNo IS NULL ORDER BY x.LineNum;
    IF @msg IS NOT NULL GOTO refuse;

    -- the old invoice (a change) and its receipt
    DECLARE @oldNo NVARCHAR(30), @oldSeries INT, @oldType SMALLINT, @oldLocation INT, @oldStatus TINYINT, @oldRow BIGINT, @oldBy NVARCHAR(150),
            @oldAt DATETIME2(0), @ver INT, @rcptId INT;
    IF @VoucherId > 0
    BEGIN
        SELECT @oldNo = v.VoucherNo, @oldSeries = v.SeriesId, @oldType = v.VoucherTypeId, @oldLocation = v.LocationId, @oldStatus = v.Status,
               @oldRow = CONVERT(BIGINT, v.RowVer), @oldBy = u.FullName, @oldAt = ISNULL(v.ModifiedAt, v.CreatedAt), @ver = v.Version
        FROM fin.Voucher v LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
        WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;
        IF @oldNo IS NULL OR @oldType <> @type SET @msg = N'Invoice not found.';
        ELSE IF @oldLocation <> @LocationId SET @msg = N'This invoice belongs to another branch. Switch to that branch to change it.';
        ELSE IF @oldStatus = 3 SET @msg = N'A cancelled invoice cannot be changed.';
        ELSE IF @Version IS NULL OR @Version <> @oldRow
            SET @msg = N'Changed by ' + ISNULL(@oldBy, N'someone else') + N' at ' + FORMAT(@oldAt, 'HH:mm') + N'. Reload to see the latest.';
        IF @msg IS NOT NULL GOTO refuse;
        SET @SeriesId = @oldSeries;
        SET @rcptId = (SELECT TOP (1) r.VoucherId FROM fin.Voucher r WHERE r.LinkedVoucherId = @VoucherId AND r.CompanyId = @CompanyId
                                                                       AND r.VoucherTypeId = 3 AND r.Status <> 3 ORDER BY r.VoucherId);
    END

    -- the series of the invoice and of its receipt
    DECLARE @method TINYINT, @startNo INT, @digits TINYINT;
    SELECT @method = Method, @startNo = StartNo, @digits = Digits
    FROM fin.VoucherSeries
    WHERE SeriesId = @SeriesId AND CompanyId = @CompanyId AND VoucherTypeId = @type AND LocationId = @LocationId AND (IsActive = 1 OR @VoucherId > 0);
    IF @method IS NULL SET @msg = N'Choose a number series of this branch (Finance Settings › Numbering).';
    ELSE IF @VoucherId = 0 AND @method = 3 AND @ManualNo IS NULL SET @msg = N'Type the invoice number: this series is numbered by hand.';
    ELSE IF @VoucherId = 0 AND @method = 1 AND @ManualNo IS NOT NULL SET @msg = N'This series numbers invoices automatically.';
    ELSE IF @VoucherId = 0 AND @ManualNo IS NOT NULL AND EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @SeriesId AND VoucherNo = @ManualNo)
        SET @msg = N'Number ' + @ManualNo + N' is already used in this series.';
    IF @msg IS NOT NULL GOTO refuse;
    DECLARE @rMethod TINYINT, @rStartNo INT, @rDigits TINYINT;
    IF @ReceivedAmount > 0 AND @rcptId IS NULL
    BEGIN
        SELECT @rMethod = Method, @rStartNo = StartNo, @rDigits = Digits
        FROM fin.VoucherSeries
        WHERE SeriesId = @ReceiptSeriesId AND CompanyId = @CompanyId AND VoucherTypeId = 3 AND LocationId = @LocationId AND IsActive = 1;
        IF @rMethod IS NULL SET @msg = N'Received now needs a receipt number series of this branch (Finance Settings › Numbering).';
        ELSE IF @rMethod = 3 SET @msg = N'The receipt series is numbered by hand: save the money received on the Receipt page.';
        IF @msg IS NOT NULL GOTO refuse;
    END

    -- what other vouchers settled of this bill (the linked receipt is this invoice's own)
    DECLARE @allocId INT, @used DECIMAL(18,2) = 0, @usedBy NVARCHAR(30);
    IF @VoucherId > 0
    BEGIN
        SELECT TOP (1) @allocId = a.AllocationId FROM fin.BillAllocation a WHERE a.VoucherId = @VoucherId AND a.AllocType = 2 ORDER BY a.AllocationId;
        SELECT @used = ISNULL(SUM(x.Amount), 0), @usedBy = MIN(v.VoucherNo)
        FROM fin.BillAllocation x JOIN fin.Voucher v ON v.VoucherId = x.VoucherId
        WHERE x.AgainstAllocationId = @allocId AND x.VoucherId <> @VoucherId AND x.VoucherId <> ISNULL(@rcptId, 0);
        IF @used > 0 AND (ISNULL(@partyBillWise, 0) = 0 OR @PartyLedgerId <> (SELECT LedgerId FROM fin.BillAllocation WHERE AllocationId = @allocId))
            SET @msg = N'The bill is settled by ' + @usedBy + N': the customer cannot change. Cancel that first.';
        ELSE IF @used + @ReceivedAmount > @Amount
            SET @msg = N'The bill is settled by ' + @usedBy + N' for ' + FORMAT(@used, 'N2', 'en-IN') + N': the amount less received now cannot go below that.';
        IF @msg IS NOT NULL GOTO refuse;
    END

    -- the credit limit: the customer's balance at all branches (without this invoice and its receipt) + what this invoice leaves to receive
    DECLARE @mode TINYINT = ISNULL(@creditMode, CASE (SELECT TOP (1) SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Party.CreditLimitMode')
                                                     WHEN N'Block' THEN 2 ELSE 1 END);
    DECLARE @warnings NVARCHAR(MAX), @stockWarnings NVARCHAR(MAX);
    IF ISNULL(@creditLimit, 0) > 0
    BEGIN
        DECLARE @balance DECIMAL(18,2) =
              ISNULL((SELECT SUM(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END) FROM fin.LedgerOpening o WHERE o.LedgerId = @PartyLedgerId), 0)
            + ISNULL((SELECT SUM(b.Debit - b.Credit) FROM fin.LedgerMonthBalance b WHERE b.CompanyId = @CompanyId AND b.LedgerId = @PartyLedgerId), 0)
            - ISNULL((SELECT SUM(p.Debit - p.Credit) FROM fin.Posting p
                      WHERE p.LedgerId = @PartyLedgerId AND p.CompanyId = @CompanyId AND p.VoucherId IN (@VoucherId, ISNULL(@rcptId, 0))), 0);
        DECLARE @after DECIMAL(18,2) = @balance + @Amount - @ReceivedAmount;
        IF @after > @creditLimit
        BEGIN
            DECLARE @over NVARCHAR(300) = @partyName + N' goes over the credit limit of ' + FORMAT(@creditLimit, 'N2', 'en-IN') + N' by ' + FORMAT(@after - @creditLimit, 'N2', 'en-IN') + N'.';
            IF @mode = 2 BEGIN SET @msg = @partyName + N' is over the credit limit of ' + FORMAT(@creditLimit, 'N2', 'en-IN') + N' by ' + FORMAT(@after - @creditLimit, 'N2', 'en-IN') + N' (Block).'; GOTO refuse; END
            IF ISNULL(@ConfirmCredit, 0) = 0
            BEGIN
                SELECT CAST(0 AS BIT) AS Success, @over + N' Save anyway?' AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo,
                       CAST(1 AS BIT) AS NeedsConfirm, CAST(NULL AS NVARCHAR(MAX)) AS Warnings, CAST(NULL AS NVARCHAR(30)) AS ReceiptNo;
                RETURN;
            END
            SET @warnings = @over;
        END
    END

    BEGIN TRANSACTION;

    -- the ledgers: system keys to ids
    UPDATE x SET LedgerId = l.LedgerId
    FROM @l x JOIN fin.Ledger l ON l.CompanyId = @CompanyId AND l.SystemKey = x.LedgerKey
    WHERE x.LedgerId IS NULL AND x.LedgerKey IS NOT NULL;
    UPDATE @l SET LedgerId = @ItemLedgerId WHERE LedgerKey = 'ITEMS';
    IF @Amount > 0 INSERT INTO @l (LedgerId, LedgerKey, DrCr, Amount) VALUES (@PartyLedgerId, NULL, 'D', @Amount);

    DECLARE @dr DECIMAL(18,2) = (SELECT ISNULL(SUM(Amount), 0) FROM @l WHERE DrCr = 'D');
    DECLARE @cr DECIMAL(18,2) = (SELECT ISNULL(SUM(Amount), 0) FROM @l WHERE DrCr = 'C');
    IF EXISTS (SELECT 1 FROM @l x WHERE x.LedgerId IS NULL OR x.DrCr NOT IN ('D', 'C') OR x.Amount < 0
                                     OR NOT EXISTS (SELECT 1 FROM fin.Ledger l WHERE l.LedgerId = x.LedgerId AND l.CompanyId = @CompanyId))
        SET @msg = N'A ledger of the posting was not found (Sales, CGST, SGST, IGST, Cess, Round Off). Check Finance › Masters › Ledgers.';
    ELSE IF @dr <> @cr SET @msg = N'Debit and credit must be equal: difference ' + FORMAT(ABS(@dr - @cr), 'N2', 'en-IN') + N'.';
    IF @msg IS NOT NULL BEGIN ROLLBACK TRANSACTION; GOTO refuse; END

    -- the financial year of the date is made when it is the first voucher in it
    DECLARE @fyStart DATE = DATEFROMPARTS(CASE WHEN MONTH(@VoucherDate) >= 4 THEN YEAR(@VoucherDate) ELSE YEAR(@VoucherDate) - 1 END, 4, 1);
    IF NOT EXISTS (SELECT 1 FROM fin.FinancialYear WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId AND @VoucherDate BETWEEN StartDate AND EndDate)
        INSERT INTO fin.FinancialYear (CompanyId, Name, StartDate, EndDate)
        VALUES (@CompanyId, CAST(YEAR(@fyStart) AS VARCHAR(4)) + '-' + RIGHT(CAST(YEAR(@fyStart) + 1 AS VARCHAR(4)), 2), @fyStart, DATEADD(DAY, -1, DATEADD(YEAR, 1, @fyStart)));

    -- the linked receipt's postings and allocation go first (its allocation points at this bill)
    IF @rcptId IS NOT NULL
    BEGIN
        UPDATE b SET Debit = b.Debit - p.Debit, Credit = b.Credit - p.Credit
        FROM fin.LedgerMonthBalance b
        JOIN (SELECT LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate) AS Ym, SUM(Debit) AS Debit, SUM(Credit) AS Credit
              FROM fin.Posting WHERE VoucherId = @rcptId GROUP BY LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate)) p
          ON p.LocationId = b.LocationId AND p.LedgerId = b.LedgerId AND p.Ym = b.Ym AND b.CompanyId = @CompanyId;
        DELETE FROM fin.Posting WHERE VoucherId = @rcptId;
        DELETE FROM fin.BillAllocation WHERE VoucherId = @rcptId;
        DELETE FROM fin.VoucherLedgerEntry WHERE VoucherId = @rcptId;
    END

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
                                 Amount, Status, Version, CreatedBy, CreatedAt, PartyLedgerId, PartyRefNo, PartyRefDate, DueDate, GodownId, ItemLedgerId,
                                 SalesmanId, ShipToAddressId, ShipTo)
        VALUES (@CompanyId, @LocationId, @type, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @Reference, @Narration,
                @Amount, 1, 1, @UserId, @now, @PartyLedgerId, @PartyRefNo, @PartyRefDate, @DueDate, @GodownId, @ItemLedgerId,
                @SalesmanId, @ShipToAddressId,
                (SELECT LEFT(CONCAT(a.Label + N' · ', a.Address, N' ' + a.Pin), 600) FROM fin.PartyAddress a WHERE a.AddressId = @ShipToAddressId));
        SET @VoucherId = SCOPE_IDENTITY();
        SET @ver = 1;
    END
    ELSE
    BEGIN
        UPDATE b SET Debit = b.Debit - p.Debit, Credit = b.Credit - p.Credit
        FROM fin.LedgerMonthBalance b
        JOIN (SELECT LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate) AS Ym, SUM(Debit) AS Debit, SUM(Credit) AS Credit
              FROM fin.Posting WHERE VoucherId = @VoucherId GROUP BY LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate)) p
          ON p.LocationId = b.LocationId AND p.LedgerId = b.LedgerId AND p.Ym = b.Ym AND b.CompanyId = @CompanyId;
        DELETE FROM fin.Posting WHERE VoucherId = @VoucherId;
        DELETE FROM fin.VoucherLedgerEntry WHERE VoucherId = @VoucherId;
        DELETE FROM fin.VoucherCharge WHERE VoucherId = @VoucherId;
        DELETE s FROM fin.VoucherItemSerial s JOIN fin.VoucherItem x ON x.VoucherItemId = s.VoucherItemId WHERE x.VoucherId = @VoucherId;
        DELETE FROM fin.VoucherItem WHERE VoucherId = @VoucherId;
        SET @ver = @ver + 1;
        UPDATE fin.Voucher
        SET VoucherDate = @VoucherDate, Reference = @Reference, Narration = @Narration, Amount = @Amount, Version = @ver,
            PartyLedgerId = @PartyLedgerId, PartyRefNo = @PartyRefNo, PartyRefDate = @PartyRefDate, DueDate = @DueDate, GodownId = @GodownId,
            ItemLedgerId = @ItemLedgerId, SalesmanId = @SalesmanId,
            ShipTo = CASE WHEN ISNULL(ShipToAddressId, 0) = ISNULL(@ShipToAddressId, 0) THEN ShipTo
                          ELSE (SELECT LEFT(CONCAT(a.Label + N' · ', a.Address, N' ' + a.Pin), 600) FROM fin.PartyAddress a WHERE a.AddressId = @ShipToAddressId) END,
            ShipToAddressId = @ShipToAddressId, ModifiedBy = @UserId, ModifiedAt = @now
        WHERE VoucherId = @VoucherId;
    END

    INSERT INTO fin.VoucherItem (VoucherId, CompanyId, LineNum, ItemId, GodownId, Qty, FreeQty, UnitId, Factor, Rate, RateIncludesGst, DiscountPct, Taxable, GstRate,
                                 Cgst, Sgst, Igst, Cess, Amount, LineNote, BatchNo, ChargeShare, SourceItemId)
    SELECT @VoucherId, @CompanyId, x.LineNum, x.ItemId, CASE WHEN t.Kind = 1 THEN ISNULL(x.GodownId, @GodownId) END, x.Qty, 0, x.UnitId, x.Factor,
           x.Rate, x.RateIncludesGst, x.DiscountPct, x.Taxable, ISNULL(x.GstRate, 0), x.Cgst, x.Sgst, x.Igst, x.Cess, x.Amount, x.LineNote,
           CASE WHEN t.TrackBatch = 1 THEN x.BatchNo END, NULLIF(x.ChargeShare, 0), x.SourceItemId
    FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
    ORDER BY x.LineNum;
    -- the serial numbers of the lines picked from a DC (a DC that took the stock out moves nothing here)
    INSERT INTO fin.VoucherItemSerial (CompanyId, VoucherItemId, SerialNo)
    SELECT @CompanyId, vi.VoucherItemId, s.SerialNo FROM @ds s JOIN fin.VoucherItem vi ON vi.VoucherId = @VoucherId AND vi.LineNum = s.LineNum;

    INSERT INTO fin.VoucherCharge (VoucherId, CompanyId, LocationId, LineNum, LedgerId, Amount, AddToCost)
    SELECT @VoucherId, @CompanyId, @LocationId, LineNum, LedgerId, Amount, 0 FROM @c ORDER BY LineNum;

    -- the ledger lines (the customer first), one per ledger and side
    DECLARE @e TABLE (LineNum SMALLINT IDENTITY(1,1), LedgerId INT, DrCr CHAR(1), Amount DECIMAL(18,2));
    INSERT INTO @e (LedgerId, DrCr, Amount)
    SELECT LedgerId, DrCr, SUM(Amount) FROM @l GROUP BY LedgerId, DrCr HAVING SUM(Amount) > 0
    ORDER BY CASE WHEN LedgerId = @PartyLedgerId THEN 0 ELSE 1 END, MIN(Seq);
    INSERT INTO fin.VoucherLedgerEntry (VoucherId, CompanyId, LineNum, LedgerId, DrCr, Amount)
    SELECT @VoucherId, @CompanyId, LineNum, LedgerId, DrCr, Amount FROM @e ORDER BY LineNum;
    INSERT INTO fin.Posting (CompanyId, LocationId, VoucherId, LedgerId, PostDate, Debit, Credit)
    SELECT @CompanyId, @LocationId, @VoucherId, LedgerId, @VoucherDate, CASE DrCr WHEN 'D' THEN Amount ELSE 0 END, CASE DrCr WHEN 'C' THEN Amount ELSE 0 END
    FROM @e;
    DECLARE @ym INT = YEAR(@VoucherDate) * 100 + MONTH(@VoucherDate);
    MERGE fin.LedgerMonthBalance WITH (HOLDLOCK) AS b
    USING (SELECT LedgerId, SUM(CASE DrCr WHEN 'D' THEN Amount ELSE 0 END) AS Debit, SUM(CASE DrCr WHEN 'C' THEN Amount ELSE 0 END) AS Credit
           FROM @e GROUP BY LedgerId) x
      ON b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.LedgerId = x.LedgerId AND b.Ym = @ym
    WHEN MATCHED THEN UPDATE SET Debit = b.Debit + x.Debit, Credit = b.Credit + x.Credit
    WHEN NOT MATCHED THEN INSERT (CompanyId, LocationId, LedgerId, Ym, Debit, Credit) VALUES (@CompanyId, @LocationId, x.LedgerId, @ym, x.Debit, x.Credit);

    -- the customer's bill: a New ref of the invoice amount (its number), due on the due date
    DECLARE @refNo NVARCHAR(40) = @no;
    IF EXISTS (SELECT 1 FROM fin.BillAllocation r WHERE r.CompanyId = @CompanyId AND r.LedgerId = @PartyLedgerId AND r.LocationId = @LocationId
                                                    AND r.RefNo = @refNo AND r.VoucherId <> @VoucherId)
       OR EXISTS (SELECT 1 FROM fin.OpeningBill b WHERE b.CompanyId = @CompanyId AND b.LedgerId = @PartyLedgerId AND b.LocationId = @LocationId AND b.BillNo = @refNo)
        SET @refNo = LEFT(@no + N' · ' + CAST(@VoucherId AS NVARCHAR(12)), 40);
    DECLARE @partyLine SMALLINT = (SELECT TOP (1) LineNum FROM @e WHERE LedgerId = @PartyLedgerId AND DrCr = 'D' ORDER BY LineNum);
    IF ISNULL(@partyBillWise, 0) = 1 AND @partyLine IS NOT NULL
    BEGIN
        IF @allocId IS NOT NULL
            UPDATE fin.BillAllocation SET LineNum = @partyLine, LedgerId = @PartyLedgerId, RefNo = @refNo, RefDate = @VoucherDate,
                                          DueDate = ISNULL(@DueDate, @VoucherDate), Amount = @Amount, DrCr = 'D'
            WHERE AllocationId = @allocId;
        ELSE
        BEGIN
            INSERT INTO fin.BillAllocation (CompanyId, LocationId, VoucherId, LineNum, LedgerId, AllocType, RefNo, RefDate, DueDate, DrCr, Amount)
            VALUES (@CompanyId, @LocationId, @VoucherId, @partyLine, @PartyLedgerId, 2, @refNo, @VoucherDate, ISNULL(@DueDate, @VoucherDate), 'D', @Amount);
            SET @allocId = SCOPE_IDENTITY();
        END
        DELETE FROM fin.BillAllocation WHERE VoucherId = @VoucherId AND AllocationId <> @allocId;
    END
    ELSE
    BEGIN
        DELETE FROM fin.BillAllocation WHERE VoucherId = @VoucherId;
        SET @allocId = NULL;
    END

    -- the HSN summary and GST heads
    EXEC fin.sp_VoucherGst_Write @CompanyId = @CompanyId, @VoucherId = @VoucherId, @PlaceOfSupply = @PlaceOfSupply,
         @IsReverseCharge = 0, @GstDocKind = @GstDocKind, @Rows = @Gst;

    -- the stock out: lines of items that keep stock (costed later by the costing worker); not the lines of a DC that took the stock out
    DECLARE @moves NVARCHAR(MAX) = (
        SELECT x.LineNum AS [lineNo], @LocationId AS locationId, ISNULL(x.GodownId, @GodownId) AS godownId, x.ItemId AS itemId,
               CASE WHEN t.TrackBatch = 1 THEN x.BatchNo END AS batchNo, @VoucherDate AS [date], 0 AS qtyIn, x.Qty * x.Factor AS qtyOut,
               JSON_QUERY(x.Serials) AS serials
        FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.Kind = 1 AND t.MaintainStock = 1 AND NOT EXISTS (SELECT 1 FROM @d d WHERE d.LineNum = x.LineNum AND d.StockOut = 1)
        ORDER BY x.LineNum
        FOR JSON PATH);
    SET @moves = ISNULL(@moves, N'[]');
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = @moves, @Warnings = @stockWarnings OUTPUT;
    IF @stockWarnings IS NOT NULL SET @warnings = CONCAT(@warnings + NCHAR(10), @stockWarnings);

    -- the money received now: a receipt against this bill, numbered in the receipt series; none = the old one is cancelled
    DECLARE @rcptNo NVARCHAR(30), @rver INT;
    IF @ReceivedAmount > 0
    BEGIN
        IF @rcptId IS NULL
        BEGIN
            DECLARE @rseq INT, @rperiod VARCHAR(7) = ISNULL(@ReceiptPeriodKey, 'ALL');
            IF NOT EXISTS (SELECT 1 FROM fin.SeriesCounter WITH (UPDLOCK, HOLDLOCK) WHERE SeriesId = @ReceiptSeriesId AND PeriodKey = @rperiod)
                INSERT INTO fin.SeriesCounter (SeriesId, PeriodKey, LastNo) VALUES (@ReceiptSeriesId, @rperiod, @rStartNo - 1);
            UPDATE fin.SeriesCounter SET @rseq = LastNo = LastNo + 1 WHERE SeriesId = @ReceiptSeriesId AND PeriodKey = @rperiod;
            SET @rcptNo = REPLACE(ISNULL(@ReceiptTemplate, N'{N}'), N'{N}', RIGHT(REPLICATE(N'0', @rDigits) + CAST(@rseq AS NVARCHAR(10)),
                          CASE WHEN LEN(CAST(@rseq AS NVARCHAR(10))) > @rDigits THEN LEN(CAST(@rseq AS NVARCHAR(10))) ELSE @rDigits END));
            IF EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @ReceiptSeriesId AND VoucherNo = @rcptNo)
            BEGIN
                ROLLBACK TRANSACTION;
                SET @msg = N'Receipt number ' + @rcptNo + N' is already used (typed by hand). Change the receipt start number in Finance Settings › Numbering.';
                GOTO refuse;
            END
            INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Reference, Narration,
                                     Amount, Status, Version, CreatedBy, CreatedAt, LinkedVoucherId)
            VALUES (@CompanyId, @LocationId, 3, @ReceiptSeriesId, @rcptNo, @rseq, @rperiod, @VoucherDate, LEFT(@no, 50), N'Received with invoice ' + @no + N'.',
                    @ReceivedAmount, 1, 1, @UserId, @now, @VoucherId);
            SET @rcptId = SCOPE_IDENTITY();
            SET @rver = 1;
        END
        ELSE
        BEGIN
            SELECT @rcptNo = VoucherNo, @rver = Version + 1 FROM fin.Voucher WHERE VoucherId = @rcptId;
            UPDATE fin.Voucher SET VoucherDate = @VoucherDate, Reference = LEFT(@no, 50), Amount = @ReceivedAmount, Version = @rver, ModifiedBy = @UserId, ModifiedAt = @now
            WHERE VoucherId = @rcptId;
        END
        INSERT INTO fin.VoucherLedgerEntry (VoucherId, CompanyId, LineNum, LedgerId, DrCr, Amount, InstrumentType, InstrumentNo, InstrumentDate)
        VALUES (@rcptId, @CompanyId, 1, @ReceivedLedgerId, 'D', @ReceivedAmount, @ReceivedInstrument, @ReceivedRef,
                CASE WHEN @ReceivedInstrument IS NOT NULL OR @ReceivedRef IS NOT NULL THEN @VoucherDate END),
               (@rcptId, @CompanyId, 2, @PartyLedgerId, 'C', @ReceivedAmount, NULL, NULL, NULL);
        INSERT INTO fin.Posting (CompanyId, LocationId, VoucherId, LedgerId, PostDate, Debit, Credit)
        VALUES (@CompanyId, @LocationId, @rcptId, @ReceivedLedgerId, @VoucherDate, @ReceivedAmount, 0),
               (@CompanyId, @LocationId, @rcptId, @PartyLedgerId, @VoucherDate, 0, @ReceivedAmount);
        MERGE fin.LedgerMonthBalance WITH (HOLDLOCK) AS b
        USING (SELECT @ReceivedLedgerId AS LedgerId, @ReceivedAmount AS Debit, CAST(0 AS DECIMAL(18,2)) AS Credit
               UNION ALL SELECT @PartyLedgerId, 0, @ReceivedAmount) x
          ON b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.LedgerId = x.LedgerId AND b.Ym = @ym
        WHEN MATCHED THEN UPDATE SET Debit = b.Debit + x.Debit, Credit = b.Credit + x.Credit
        WHEN NOT MATCHED THEN INSERT (CompanyId, LocationId, LedgerId, Ym, Debit, Credit) VALUES (@CompanyId, @LocationId, x.LedgerId, @ym, x.Debit, x.Credit);
        IF @allocId IS NOT NULL
            INSERT INTO fin.BillAllocation (CompanyId, LocationId, VoucherId, LineNum, LedgerId, AllocType, RefDate, AgainstAllocationId, DrCr, Amount)
            VALUES (@CompanyId, @LocationId, @rcptId, 2, @PartyLedgerId, 1, @VoucherDate, @allocId, 'C', @ReceivedAmount);

        INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
        SELECT @CompanyId, @rcptId, @rver, CASE WHEN @rver = 1 THEN 'C' ELSE 'U' END,
               (SELECT v.VoucherNo AS voucherNo, CONVERT(CHAR(10), v.VoucherDate, 23) AS voucherDate, v.Reference AS reference, v.Narration AS narration,
                       v.Amount AS amount, @no AS invoice,
                       (SELECT e.LineNum AS lineNum, e.LedgerId AS ledgerId, l.Name AS ledger, e.DrCr AS drCr, e.Amount AS amount,
                               CASE e.InstrumentType WHEN 1 THEN 'Cheque' WHEN 2 THEN 'NEFT' WHEN 3 THEN 'RTGS' WHEN 4 THEN 'IMPS' WHEN 5 THEN 'UPI' WHEN 9 THEN 'Other' END AS instrument,
                               e.InstrumentNo AS instrumentNo, CONVERT(CHAR(10), e.InstrumentDate, 23) AS instrumentDate,
                               (SELECT CASE a.AllocType WHEN 1 THEN 'Against' WHEN 2 THEN 'New ref' WHEN 3 THEN 'Advance' ELSE 'On account' END AS type,
                                       t.RefNo AS refNo, a.Amount AS amount
                                FROM fin.BillAllocation a LEFT JOIN fin.BillAllocation t ON t.AllocationId = a.AgainstAllocationId
                                WHERE a.VoucherId = e.VoucherId AND a.LineNum = e.LineNum ORDER BY a.AllocationId FOR JSON PATH) AS allocations
                        FROM fin.VoucherLedgerEntry e JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
                        WHERE e.VoucherId = v.VoucherId ORDER BY e.LineNum FOR JSON PATH) AS lines
                FROM fin.Voucher v WHERE v.VoucherId = @rcptId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
               @UserId, @now, @Ip;
    END
    ELSE IF @rcptId IS NOT NULL
    BEGIN
        SELECT @rver = Version + 1 FROM fin.Voucher WHERE VoucherId = @rcptId;
        UPDATE fin.Voucher SET Status = 3, CancelReason = N'Received now taken off invoice ' + @no + N'.', CancelledBy = @UserId, CancelledAt = @now,
                               Version = @rver, ModifiedBy = @UserId, ModifiedAt = @now
        WHERE VoucherId = @rcptId;
        INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
        VALUES (@CompanyId, @rcptId, @rver, 'X', (SELECT N'Received now taken off invoice ' + @no + N'.' AS reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId, @now, @Ip);
        SET @rcptId = NULL;
    END

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, @ver, CASE WHEN @ver = 1 THEN 'C' ELSE 'U' END,
           (SELECT v.VoucherNo AS voucherNo, CONVERT(CHAR(10), v.VoucherDate, 23) AS voucherDate, p.Name AS customer, v.PartyRefNo AS orderNo,
                   CONVERT(CHAR(10), v.PartyRefDate, 23) AS orderDate, CONVERT(CHAR(10), v.DueDate, 23) AS dueDate, il.Name AS salesLedger,
                   sm.Name AS salesman, v.ShipTo AS shipTo, v.PlaceOfSupply AS placeOfSupply, v.Reference AS reference, v.Narration AS narration, v.Amount AS amount,
                   JSON_QUERY((SELECT r.VoucherNo AS receipt, r.Amount AS amount, rl.Name AS ledger
                    FROM fin.Voucher r JOIN fin.VoucherLedgerEntry re ON re.VoucherId = r.VoucherId AND re.LineNum = 1 JOIN fin.Ledger rl ON rl.LedgerId = re.LedgerId
                    WHERE r.VoucherId = @rcptId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)) AS received,
                   (SELECT x.LineNum AS lineNum, t.Name AS item, x.Qty AS qty, u.Symbol AS unit, x.Rate AS rate, x.RateIncludesGst AS inclGst,
                           x.DiscountPct AS discountPct, x.Taxable AS taxable, x.GstRate AS gstRate, xg.Name AS godown, x.BatchNo AS batch, x.Amount AS amount,
                           dcv.VoucherNo AS dc
                    FROM fin.VoucherItem x JOIN fin.Item t ON t.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = x.UnitId
                    LEFT JOIN fin.Godown xg ON xg.GodownId = x.GodownId
                    LEFT JOIN fin.VoucherItem dci ON dci.VoucherItemId = x.SourceItemId LEFT JOIN fin.Voucher dcv ON dcv.VoucherId = dci.VoucherId
                    WHERE x.VoucherId = v.VoucherId ORDER BY x.LineNum FOR JSON PATH) AS items,
                   (SELECT c.LineNum AS lineNum, cl.Name AS ledger, c.Amount AS amount
                    FROM fin.VoucherCharge c JOIN fin.Ledger cl ON cl.LedgerId = c.LedgerId
                    WHERE c.VoucherId = v.VoucherId ORDER BY c.LineNum FOR JSON PATH) AS charges,
                   (SELECT e.LineNum AS lineNum, el.Name AS ledger, e.DrCr AS drCr, e.Amount AS amount
                    FROM fin.VoucherLedgerEntry e JOIN fin.Ledger el ON el.LedgerId = e.LedgerId
                    WHERE e.VoucherId = v.VoucherId ORDER BY e.LineNum FOR JSON PATH) AS lines
            FROM fin.Voucher v
            LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
            LEFT JOIN fin.Ledger il ON il.LedgerId = v.ItemLedgerId
            LEFT JOIN fin.Salesman sm ON sm.SalesmanId = v.SalesmanId
            WHERE v.VoucherId = @VoucherId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success,
           @no + CASE WHEN @ver = 1 THEN N' saved' ELSE N' changed' END + CASE WHEN @rcptNo IS NOT NULL THEN N' with receipt ' + @rcptNo ELSE N'' END + N'.' AS Message,
           @VoucherId AS Id, @no AS VoucherNo, CAST(0 AS BIT) AS NeedsConfirm, @warnings AS Warnings, @rcptNo AS ReceiptNo;
    RETURN;

refuse:
    SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo,
           CAST(0 AS BIT) AS NeedsConfirm, CAST(NULL AS NVARCHAR(MAX)) AS Warnings, CAST(NULL AS NVARCHAR(30)) AS ReceiptNo;
END
GO

/* -----------------------------------------------------------------------------
   10. One invoice (script 98), with the DC each line was picked from and what is left on it
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_SalesInvoice_Get
    @CompanyId INT,
    @VoucherId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @rcpt INT = (SELECT TOP (1) r.VoucherId FROM fin.Voucher r WHERE r.LinkedVoucherId = @VoucherId AND r.CompanyId = @CompanyId
                                                                         AND r.VoucherTypeId = 3 AND r.Status <> 3 ORDER BY r.VoucherId);
    SELECT v.VoucherId, v.LocationId, l.LocationName, v.VoucherTypeId, v.SeriesId, s.Name AS SeriesName, v.VoucherNo, v.VoucherDate, v.Reference, v.Narration,
           v.Amount, v.Status, CONVERT(BIGINT, v.RowVer) AS Version, v.CancelReason,
           v.PartyLedgerId, p.Name AS PartyName, p.GSTIN AS PartyGstin, p.StateCode AS PartyStateCode, p.Address AS PartyAddress, p.Pin AS PartyPin,
           v.PartyRefNo, v.PartyRefDate, v.DueDate, v.GodownId, g.Name AS GodownName, v.ItemLedgerId, il.Name AS ItemLedgerName,
           v.SalesmanId, sm.Name AS SalesmanName, v.ShipToAddressId, v.ShipTo, v.PlaceOfSupply, v.GstDocKind,
           cu.FullName AS CreatedByName,
           (SELECT TOP (1) a.RefNo FROM fin.BillAllocation a WHERE a.VoucherId = v.VoucherId AND a.AllocType = 2) AS BillRef,
           ISNULL((SELECT SUM(x.Amount) FROM fin.BillAllocation a JOIN fin.BillAllocation x ON x.AgainstAllocationId = a.AllocationId
                   JOIN fin.Voucher xv ON xv.VoucherId = x.VoucherId AND xv.Status <> 3
                   WHERE a.VoucherId = v.VoucherId AND a.AllocType = 2 AND x.VoucherId <> ISNULL(@rcpt, 0)), 0) AS Settled,
           NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Print.UpiId'), N'') AS UpiId,
           NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Print.UpiName'), N'') AS UpiName,
           @rcpt AS ReceiptId, r.VoucherNo AS ReceiptNo, ISNULL(r.Amount, 0) AS ReceivedAmount, re.LedgerId AS ReceivedLedgerId, rl.Name AS ReceivedLedgerName,
           re.InstrumentType AS ReceivedInstrument, re.InstrumentNo AS ReceivedRef,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId
               AND (x.SeqNo < v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId < v.VoucherId)) ORDER BY x.SeqNo DESC, x.VoucherId DESC) AS PreviousId,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId
               AND (x.SeqNo > v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId > v.VoucherId)) ORDER BY x.SeqNo, x.VoucherId) AS NextId
    FROM fin.Voucher v
    JOIN fin.VoucherSeries s ON s.SeriesId = v.SeriesId
    LEFT JOIN dbo.Locations l ON l.LocationId = v.LocationId
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    LEFT JOIN fin.Ledger il ON il.LedgerId = v.ItemLedgerId
    LEFT JOIN fin.Godown g ON g.GodownId = v.GodownId
    LEFT JOIN fin.Salesman sm ON sm.SalesmanId = v.SalesmanId
    LEFT JOIN dbo.Users cu ON cu.UserId = v.CreatedBy
    LEFT JOIN fin.Voucher r ON r.VoucherId = @rcpt
    LEFT JOIN fin.VoucherLedgerEntry re ON re.VoucherId = @rcpt AND re.LineNum = 1
    LEFT JOIN fin.Ledger rl ON rl.LedgerId = re.LedgerId
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;

    SELECT x.VoucherItemId, x.LineNum, x.ItemId, t.Name AS ItemName, t.Code AS ItemCode, t.Kind AS ItemKind, t.HsnCode, t.TrackBatch, t.TrackSerial, t.TrackExpiry,
           t.MaintainStock, x.GodownId, g.Name AS GodownName, x.Qty, x.UnitId, u.Symbol AS UnitSymbol, u.Decimals, x.Factor,
           x.Rate, x.RateIncludesGst, x.DiscountPct, ISNULL(x.ChargeShare, 0) AS ChargeShare, x.Taxable, x.GstRate, x.Cgst, x.Sgst, x.Igst, x.Cess, x.Amount,
           x.LineNote, x.BatchNo, x.SourceItemId, dv.VoucherId AS SourceId, dv.VoucherNo AS SourceNo, dv.VoucherTypeId AS SourceType,
           CAST(ISNULL(dv.DcStockOut, 0) AS BIT) AS SourceStockOut,
           CASE WHEN d.VoucherItemId IS NULL THEN NULL
                ELSE d.Qty - fin.fn_OrderLineReceived(d.VoucherItemId) + CASE WHEN v.Status <> 3 THEN x.Qty * x.Factor / d.Factor ELSE 0 END END AS OpenQty
    FROM fin.VoucherItem x
    JOIN fin.Voucher v ON v.VoucherId = x.VoucherId AND v.CompanyId = @CompanyId
    JOIN fin.Item t ON t.ItemId = x.ItemId
    JOIN fin.Unit u ON u.UnitId = x.UnitId
    LEFT JOIN fin.Godown g ON g.GodownId = x.GodownId
    LEFT JOIN fin.VoucherItem d ON d.VoucherItemId = x.SourceItemId
    LEFT JOIN fin.Voucher dv ON dv.VoucherId = d.VoucherId
    WHERE x.VoucherId = @VoucherId
    ORDER BY x.LineNum;

    -- serial numbers: the invoice's own stock moves, and those of the lines picked from a DC
    SELECT LineNum, SerialNo FROM (
        SELECT m.SourceLine AS LineNum, ms.SerialNo
        FROM fin.StockMove m JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId
        WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @VoucherId
        UNION
        SELECT x.LineNum, s.SerialNo
        FROM fin.VoucherItemSerial s JOIN fin.VoucherItem x ON x.VoucherItemId = s.VoucherItemId
        WHERE x.VoucherId = @VoucherId AND s.CompanyId = @CompanyId) z
    ORDER BY LineNum, SerialNo;

    SELECT c.LineNum, c.LedgerId, l.Name AS LedgerName, c.Amount, c.AddToCost
    FROM fin.VoucherCharge c JOIN fin.Ledger l ON l.LedgerId = c.LedgerId
    WHERE c.VoucherId = @VoucherId AND c.CompanyId = @CompanyId
    ORDER BY c.LineNum;

    SELECT e.LineNum, e.LedgerId, l.Name AS LedgerName, e.DrCr, e.Amount
    FROM fin.VoucherLedgerEntry e JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
    WHERE e.VoucherId = @VoucherId AND e.CompanyId = @CompanyId
    ORDER BY e.LineNum;

    SELECT HsnCode, GstRate, CessPercent, IsReverseCharge AS ReverseCharge, Qty, Taxable, Cgst, Sgst, Igst, Cess
    FROM fin.VoucherGst WHERE VoucherId = @VoucherId AND CompanyId = @CompanyId
    ORDER BY HsnCode, GstRate;
END
GO

SET NOEXEC OFF;
GO
