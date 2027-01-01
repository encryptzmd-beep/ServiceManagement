/* =============================================================================
   98_Finance_Sales_Invoice.sql   (Finance page 33: Sales Invoice, voucher type 1)

   A bill to a customer. Each line is an item with godown, quantity, rate (the party's price
   list, then the default list, then the item's sale rate), discount and GST; serial items take
   serial numbers that are in stock, batch items a batch. Charges (freight, packing) are shared
   over the item lines by value and take their GST. On save the stock goes out (always: the
   setting "Stock reduces on" applies once the Delivery Note page comes), the customer gets a
   bill to receive (bill-wise New ref) and sales and output GST are credited.
   Money taken while billing makes a linked Receipt (type 3) set against this bill, saved,
   changed and cancelled with the invoice.

     fin.Voucher.SalesmanId       NEW  the salesman of a sales invoice (fin.Salesman)
     fin.Voucher.ShipToAddressId  NEW  the customer's ship-to address chosen (fin.PartyAddress)
     fin.Voucher.ShipTo           NEW  the ship-to address as printed (kept as it was on the day)
     fin.Voucher.LinkedVoucherId  NEW  on a receipt saved with an invoice: that invoice
     fin.VoucherItem.RateIncludesGst NEW  the line's rate includes GST (null = the item's setting)
     fin.sp_SalesInvoice_Save / _Get / _List / _Cancel
     fin.sp_SalesInvoice_Context  the customer (credit limit, balance) and the ledgers an invoice posts to
     fin.sp_SalesInvoice_ItemStock  batches and serial numbers of an item in stock at the branch, and the
                                  customer's last rate
     fin.sp_Voucher_LinkedTo      the invoice a receipt was saved with (the Receipt page refuses changes)

   The API works out the GST (engine, ProjectDB 89) and the ledger lines; the procedure checks
   again what needs the database and writes the voucher, its postings, the customer's bill, the
   HSN summary, the stock out, the linked receipt and the audit in one transaction.

   Runs AFTER 97 (purchase return). Run in EACH company database (select it first; no USE on
   purpose). SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in
   Users & Roles (MainDB 119).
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
ELSE IF OBJECT_ID('fin.sp_Purchase_Save') IS NULL OR OBJECT_ID('fin.VoucherCharge') IS NULL OR OBJECT_ID('fin.Salesman') IS NULL
     OR OBJECT_ID('fin.PartyAddress') IS NULL OR OBJECT_ID('fin.sp_Price_For') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no purchase, salesman, ship-to or price list tables yet. Run scripts 63, 69, 87 and 96 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Columns
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('fin.Voucher', 'SalesmanId') IS NULL      ALTER TABLE fin.Voucher ADD SalesmanId INT NULL;
IF COL_LENGTH('fin.Voucher', 'ShipToAddressId') IS NULL ALTER TABLE fin.Voucher ADD ShipToAddressId INT NULL;
IF COL_LENGTH('fin.Voucher', 'ShipTo') IS NULL          ALTER TABLE fin.Voucher ADD ShipTo NVARCHAR(600) NULL;
IF COL_LENGTH('fin.Voucher', 'LinkedVoucherId') IS NULL ALTER TABLE fin.Voucher ADD LinkedVoucherId INT NULL;
IF COL_LENGTH('fin.VoucherItem', 'RateIncludesGst') IS NULL ALTER TABLE fin.VoucherItem ADD RateIncludesGst BIT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Voucher_Linked' AND object_id = OBJECT_ID('fin.Voucher'))
    CREATE INDEX IX_fin_Voucher_Linked ON fin.Voucher (LinkedVoucherId) INCLUDE (VoucherTypeId, Status) WHERE LinkedVoucherId IS NOT NULL;
GO

/* -----------------------------------------------------------------------------
   2. What the API needs to work out an invoice: the customer with its credit limit and its balance
      at all branches without this invoice and its receipt (1), the ledgers it posts to (2), the
      ship-to addresses (3), the setting Party.CreditLimitMode (4)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_SalesInvoice_Context
    @CompanyId        INT,
    @PartyLedgerId    INT = NULL,
    @LedgerIds        NVARCHAR(MAX) = NULL,     -- [17, 41]
    @ExcludeVoucherId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @skip TABLE (VoucherId INT PRIMARY KEY);
    IF @ExcludeVoucherId > 0
        INSERT INTO @skip SELECT @ExcludeVoucherId
        UNION SELECT r.VoucherId FROM fin.Voucher r WHERE r.LinkedVoucherId = @ExcludeVoucherId AND r.CompanyId = @CompanyId;

    SELECT l.LedgerId, l.Name, ISNULL(l.IsBillWise, 0) AS IsBillWise, ISNULL(l.CreditDays, 0) AS CreditDays, l.GSTIN AS Gstin, l.StateCode,
           l.CreditLimit, l.CreditLimitMode, l.Address, l.Pin,
           ISNULL((SELECT SUM(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END) FROM fin.LedgerOpening o WHERE o.LedgerId = l.LedgerId), 0)
         + ISNULL((SELECT SUM(b.Debit - b.Credit) FROM fin.LedgerMonthBalance b WHERE b.CompanyId = @CompanyId AND b.LedgerId = l.LedgerId), 0)
         - ISNULL((SELECT SUM(p.Debit - p.Credit) FROM fin.Posting p JOIN @skip s ON s.VoucherId = p.VoucherId
                   WHERE p.LedgerId = l.LedgerId AND p.CompanyId = @CompanyId), 0) AS Balance
    FROM fin.Ledger l WHERE l.LedgerId = @PartyLedgerId AND l.CompanyId = @CompanyId;

    SELECT l.LedgerId, l.Name, l.SystemKey, g.LedgerKind
    FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.CompanyId = @CompanyId
      AND (l.SystemKey IN ('SALES', 'CGST', 'SGST', 'IGST', 'CESS', 'ROUND_OFF')
           OR l.LedgerId IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(ISNULL(@LedgerIds, N'[]'))));

    SELECT a.AddressId, a.Label, a.Address, a.Pin, a.StateCode, a.GSTIN AS Gstin, a.IsDefault
    FROM fin.PartyAddress a JOIN fin.Ledger l ON l.LedgerId = a.LedgerId AND l.CompanyId = @CompanyId
    WHERE a.LedgerId = @PartyLedgerId
    ORDER BY a.IsDefault DESC, a.AddressId;

    SELECT ISNULL((SELECT TOP (1) SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Party.CreditLimitMode'), N'Warn') AS CreditLimitMode;
END
GO

/* -----------------------------------------------------------------------------
   3. Save a sales invoice (type 1)
      @Items:   [{ itemId, godownId, qty, unitId, factor, rate, rateIncludesGst, discountPct, chargeShare, taxable (with the
                   charges), gstRate, cgst, sgst, igst, cess, amount, batchNo, lineNote, serials: ["..."] }]
      @Charges: [{ ledgerId, amount }]
      @Ledger:  [{ ledgerId | ledgerKey (ITEMS = the sales ledger, CGST, SGST, IGST, CESS, ROUND_OFF), drCr, amount }]
                the customer's line is added here (Dr, the invoice amount); Dr = Cr is checked
      @Gst:     the HSN summary rows (fin.sp_VoucherGst_Write)
      Received now: @ReceivedLedgerId (cash or bank of the branch), @ReceivedAmount (0 = none), @ReceivedInstrument
                (bank only: 1 Cheque, 2 NEFT, 3 RTGS, 4 IMPS, 5 UPI, 9 Other), @ReceivedRef; the receipt is numbered in
                @ReceiptSeriesId with @ReceiptTemplate / @ReceiptPeriodKey
      @ConfirmCredit: 0 = refuse with NeedsConfirm = 1 when the customer goes over the credit limit (Warn)
      Result: Success, Message, Id, VoucherNo, NeedsConfirm, Warnings, ReceiptNo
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

    DECLARE @i TABLE (LineNum SMALLINT IDENTITY(1,1), ItemId INT, GodownId INT, Qty DECIMAL(18,4), UnitId INT, Factor DECIMAL(18,6), Rate DECIMAL(18,4),
                      RateIncludesGst BIT, DiscountPct DECIMAL(5,2), ChargeShare DECIMAL(18,2), Taxable DECIMAL(18,2), GstRate DECIMAL(5,3),
                      Cgst DECIMAL(18,2), Sgst DECIMAL(18,2), Igst DECIMAL(18,2), Cess DECIMAL(18,2), Amount DECIMAL(18,2),
                      BatchNo NVARCHAR(40), LineNote NVARCHAR(200), Serials NVARCHAR(MAX));
    DECLARE @c TABLE (LineNum SMALLINT IDENTITY(1,1), LedgerId INT, Amount DECIMAL(18,2));
    DECLARE @l TABLE (Seq INT IDENTITY(1,1), LedgerId INT, LedgerKey VARCHAR(30), DrCr CHAR(1), Amount DECIMAL(18,2));
    BEGIN TRY
        INSERT INTO @i (ItemId, GodownId, Qty, UnitId, Factor, Rate, RateIncludesGst, DiscountPct, ChargeShare, Taxable, GstRate, Cgst, Sgst, Igst, Cess,
                        Amount, BatchNo, LineNote, Serials)
        SELECT j.itemId, NULLIF(j.godownId, 0), j.qty, j.unitId, ISNULL(NULLIF(j.factor, 0), 1), ISNULL(j.rate, 0), j.rateIncludesGst,
               ISNULL(j.discountPct, 0), ISNULL(j.chargeShare, 0), ISNULL(j.taxable, 0), j.gstRate, ISNULL(j.cgst, 0), ISNULL(j.sgst, 0), ISNULL(j.igst, 0),
               ISNULL(j.cess, 0), ISNULL(j.amount, 0), NULLIF(LTRIM(RTRIM(j.batchNo)), N''), NULLIF(LTRIM(RTRIM(j.lineNote)), N''), ISNULL(j.serials, N'[]')
        FROM OPENJSON(@Items) a
        CROSS APPLY OPENJSON(a.value) WITH (itemId INT, godownId INT, qty DECIMAL(18,4), unitId INT, factor DECIMAL(18,6), rate DECIMAL(18,4),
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
                                 Cgst, Sgst, Igst, Cess, Amount, LineNote, BatchNo, ChargeShare)
    SELECT @VoucherId, @CompanyId, x.LineNum, x.ItemId, CASE WHEN t.Kind = 1 THEN ISNULL(x.GodownId, @GodownId) END, x.Qty, 0, x.UnitId, x.Factor,
           x.Rate, x.RateIncludesGst, x.DiscountPct, x.Taxable, ISNULL(x.GstRate, 0), x.Cgst, x.Sgst, x.Igst, x.Cess, x.Amount, x.LineNote,
           CASE WHEN t.TrackBatch = 1 THEN x.BatchNo END, NULLIF(x.ChargeShare, 0)
    FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
    ORDER BY x.LineNum;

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

    -- the stock out: lines of items that keep stock (costed later by the costing worker)
    DECLARE @moves NVARCHAR(MAX) = (
        SELECT x.LineNum AS [lineNo], @LocationId AS locationId, ISNULL(x.GodownId, @GodownId) AS godownId, x.ItemId AS itemId,
               CASE WHEN t.TrackBatch = 1 THEN x.BatchNo END AS batchNo, @VoucherDate AS [date], 0 AS qtyIn, x.Qty * x.Factor AS qtyOut,
               JSON_QUERY(x.Serials) AS serials
        FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.Kind = 1 AND t.MaintainStock = 1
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
                           x.DiscountPct AS discountPct, x.Taxable AS taxable, x.GstRate AS gstRate, xg.Name AS godown, x.BatchNo AS batch, x.Amount AS amount
                    FROM fin.VoucherItem x JOIN fin.Item t ON t.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = x.UnitId
                    LEFT JOIN fin.Godown xg ON xg.GodownId = x.GodownId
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
   4. One invoice: header with the received-now receipt (1), lines (2), serial numbers out (3), charges (4),
      ledger lines (5), the HSN summary (6)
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
           x.LineNote, x.BatchNo
    FROM fin.VoucherItem x
    JOIN fin.Voucher v ON v.VoucherId = x.VoucherId AND v.CompanyId = @CompanyId
    JOIN fin.Item t ON t.ItemId = x.ItemId
    JOIN fin.Unit u ON u.UnitId = x.UnitId
    LEFT JOIN fin.Godown g ON g.GodownId = x.GodownId
    WHERE x.VoucherId = @VoucherId
    ORDER BY x.LineNum;

    SELECT m.SourceLine AS LineNum, ms.SerialNo
    FROM fin.StockMove m JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId
    WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @VoucherId
    ORDER BY m.SourceLine, ms.SerialNo;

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

/* -----------------------------------------------------------------------------
   5. The list of a branch, newest first; cancelled ones only with @ShowCancelled.
      ToReceive = what is left of the bill (bill-wise customers; NULL otherwise).
      Result 1: the count and totals; result 2: the rows.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_SalesInvoice_List
    @CompanyId     INT,
    @LocationId    INT,
    @ShowCancelled BIT = 0,
    @SeriesId      INT = NULL,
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

    SELECT v.VoucherId, v.VoucherNo, v.SeqNo, v.VoucherDate, v.Amount, v.Status, v.PartyLedgerId, p.Name AS PartyName, p.GSTIN AS PartyGstin,
           v.SeriesId, s.Name AS SeriesName, sm.Name AS SalesmanName, v.Narration,
           ISNULL((SELECT SUM(x.Taxable) FROM fin.VoucherItem x WHERE x.VoucherId = v.VoucherId), 0) AS Taxable,
           ISNULL((SELECT SUM(x.Cgst + x.Sgst + x.Igst + x.Cess) FROM fin.VoucherGst x WHERE x.VoucherId = v.VoucherId), 0) AS Gst,
           (SELECT a.Amount - ISNULL((SELECT SUM(x.Amount) FROM fin.BillAllocation x JOIN fin.Voucher xv ON xv.VoucherId = x.VoucherId AND xv.Status <> 3
                                      WHERE x.AgainstAllocationId = a.AllocationId), 0)
            FROM fin.BillAllocation a WHERE a.VoucherId = v.VoucherId AND a.AllocType = 2) AS ToReceive,
           ISNULL((SELECT SUM(r.Amount) FROM fin.Voucher r WHERE r.LinkedVoucherId = v.VoucherId AND r.VoucherTypeId = 3 AND r.Status <> 3), 0) AS ReceivedNow
    INTO #p
    FROM fin.Voucher v
    JOIN fin.VoucherSeries s ON s.SeriesId = v.SeriesId
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    LEFT JOIN fin.Salesman sm ON sm.SalesmanId = v.SalesmanId
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 1
      AND (@ShowCancelled = 1 OR v.Status <> 3)
      AND (@SeriesId IS NULL OR v.SeriesId = @SeriesId)
      AND (@From IS NULL OR v.VoucherDate >= @From) AND (@To IS NULL OR v.VoucherDate <= @To)
      AND (@Search IS NULL OR v.VoucherNo LIKE @Like OR p.Name LIKE @Like OR v.PartyRefNo LIKE @Like OR v.Narration LIKE @Like OR v.Reference LIKE @Like
           OR sm.Name LIKE @Like OR CONVERT(NVARCHAR(30), v.Amount) LIKE @Like
           OR EXISTS (SELECT 1 FROM fin.VoucherItem x JOIN fin.Item t ON t.ItemId = x.ItemId WHERE x.VoucherId = v.VoucherId AND (t.Name LIKE @Like OR t.Code LIKE @Like))
           OR EXISTS (SELECT 1 FROM fin.StockMove m JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId
                      WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = v.VoucherId AND ms.SerialNo LIKE @Like));

    SELECT COUNT(*) AS AllCount, ISNULL(SUM(CASE WHEN Status <> 3 THEN Amount END), 0) AS Total FROM #p;

    SELECT VoucherId, VoucherNo, VoucherDate, Amount, Status, PartyLedgerId, PartyName, PartyGstin, SeriesId, SeriesName, SalesmanName, Narration,
           Taxable, Gst, ToReceive, ReceivedNow
    FROM #p
    ORDER BY VoucherDate DESC, SeqNo DESC, VoucherId DESC
    OFFSET @Skip ROWS FETCH NEXT @Take + 1 ROWS ONLY;

    DROP TABLE #p;
END
GO

/* -----------------------------------------------------------------------------
   6. Cancel an invoice: refused while another receipt or note settles its bill. Its receipt saved with it
      is cancelled too; the postings, the bill and the stock out go (the goods are back in stock).
      Result: Success, Message, Id, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_SalesInvoice_Cancel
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
            @msg NVARCHAR(300), @warnings NVARCHAR(MAX);
    SELECT @no = v.VoucherNo, @status = v.Status, @loc = v.LocationId, @row = CONVERT(BIGINT, v.RowVer), @ver = v.Version, @type = v.VoucherTypeId,
           @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt)
    FROM fin.Voucher v LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;

    IF @no IS NULL OR @type <> 1 SET @msg = N'Invoice not found.';
    ELSE IF @loc <> @LocationId SET @msg = N'This invoice belongs to another branch. Switch to that branch to cancel it.';
    ELSE IF @status = 3 SET @msg = N'This invoice is already cancelled.';
    ELSE IF @Reason IS NULL SET @msg = N'Type why the invoice is cancelled.';
    ELSE IF @Version IS NULL OR @Version <> @row
        SET @msg = N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.';
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(MAX)) AS Warnings; RETURN; END

    DECLARE @rcpt INT = (SELECT TOP (1) r.VoucherId FROM fin.Voucher r WHERE r.LinkedVoucherId = @VoucherId AND r.CompanyId = @CompanyId
                                                                         AND r.VoucherTypeId = 3 AND r.Status <> 3 ORDER BY r.VoucherId);
    BEGIN TRANSACTION;
    SELECT TOP (1) @msg = o.RefNo + N' is settled by ' + v.VoucherNo + N'. Cancel that first.'
    FROM fin.BillAllocation o WITH (UPDLOCK, HOLDLOCK)
    JOIN fin.BillAllocation x ON x.AgainstAllocationId = o.AllocationId AND x.VoucherId <> @VoucherId AND x.VoucherId <> ISNULL(@rcpt, 0)
    JOIN fin.Voucher v ON v.VoucherId = x.VoucherId
    WHERE o.VoucherId = @VoucherId
    ORDER BY o.RefNo, v.VoucherNo;
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(MAX)) AS Warnings; RETURN;
    END

    UPDATE b SET Debit = b.Debit - p.Debit, Credit = b.Credit - p.Credit
    FROM fin.LedgerMonthBalance b
    JOIN (SELECT LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate) AS Ym, SUM(Debit) AS Debit, SUM(Credit) AS Credit
          FROM fin.Posting WHERE VoucherId IN (@VoucherId, ISNULL(@rcpt, 0)) GROUP BY LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate)) p
      ON p.LocationId = b.LocationId AND p.LedgerId = b.LedgerId AND p.Ym = b.Ym AND b.CompanyId = @CompanyId;
    DELETE FROM fin.Posting WHERE VoucherId IN (@VoucherId, ISNULL(@rcpt, 0));
    IF @rcpt IS NOT NULL
    BEGIN
        DELETE FROM fin.BillAllocation WHERE VoucherId = @rcpt;
        DECLARE @rver INT = (SELECT Version + 1 FROM fin.Voucher WHERE VoucherId = @rcpt);
        UPDATE fin.Voucher SET Status = 3, CancelReason = N'Invoice ' + @no + N' cancelled: ' + LEFT(@Reason, 150), CancelledBy = @UserId, CancelledAt = @now,
                               Version = @rver, ModifiedBy = @UserId, ModifiedAt = @now
        WHERE VoucherId = @rcpt;
        INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
        VALUES (@CompanyId, @rcpt, @rver, 'X', (SELECT N'Invoice ' + @no + N' cancelled: ' + @Reason AS reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId, @now, @Ip);
    END
    DELETE FROM fin.BillAllocation WHERE VoucherId = @VoucherId;
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = N'[]', @Warnings = @warnings OUTPUT;
    SET @ver = @ver + 1;
    UPDATE fin.Voucher SET Status = 3, CancelReason = @Reason, CancelledBy = @UserId, CancelledAt = @now, Version = @ver, ModifiedBy = @UserId, ModifiedAt = @now
    WHERE VoucherId = @VoucherId;

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    VALUES (@CompanyId, @VoucherId, @ver, 'X', (SELECT @Reason AS reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId, @now, @Ip);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success,
           @no + N' cancelled: its postings are taken out and the goods are back in stock' + CASE WHEN @rcpt IS NOT NULL THEN N'; its receipt is cancelled too.' ELSE N'.' END AS Message,
           @VoucherId AS Id, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   7. An item on an invoice line: batches in stock by godown at the branch (1) and the serial numbers in stock
      (2), each with what @VoucherId itself took out given back; the customer's last rate (3)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_SalesInvoice_ItemStock
    @CompanyId     INT,
    @LocationId    INT,
    @ItemId        INT,
    @VoucherId     INT = 0,
    @PartyLedgerId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT mv.GodownId, g.Name AS GodownName, NULLIF(mv.BatchKey, N'') AS BatchNo, MAX(mv.ExpiryDate) AS ExpiryDate,
           SUM(mv.QtyIn - mv.QtyOut) + ISNULL(SUM(CASE WHEN mv.SourceKind = 1 AND mv.SourceId = @VoucherId THEN mv.QtyOut END), 0) AS Qty
    FROM fin.StockMove mv
    JOIN fin.Godown g ON g.GodownId = mv.GodownId
    WHERE mv.CompanyId = @CompanyId AND mv.ItemId = @ItemId AND mv.LocationId = @LocationId
    GROUP BY mv.GodownId, g.Name, mv.BatchKey
    HAVING SUM(mv.QtyIn - mv.QtyOut) + ISNULL(SUM(CASE WHEN mv.SourceKind = 1 AND mv.SourceId = @VoucherId THEN mv.QtyOut END), 0) <> 0
    ORDER BY g.Name, MAX(mv.ExpiryDate), mv.BatchKey;

    SELECT ms.SerialNo, ms.GodownId, g.Name AS GodownName
    FROM fin.StockMoveSerial ms
    JOIN fin.StockMove mv ON mv.StockMoveId = ms.StockMoveId
    JOIN fin.Godown g ON g.GodownId = ms.GodownId
    WHERE ms.CompanyId = @CompanyId AND ms.ItemId = @ItemId AND mv.LocationId = @LocationId
      AND NOT (mv.SourceKind = 1 AND mv.SourceId = @VoucherId)
    GROUP BY ms.SerialNo, ms.GodownId, g.Name
    HAVING SUM(ms.Direction) > 0
    ORDER BY ms.SerialNo;

    SELECT TOP (1) x.Rate AS LastRate, x.RateIncludesGst AS LastInclGst, v.VoucherDate AS LastDate, v.VoucherNo AS LastNo
    FROM fin.VoucherItem x JOIN fin.Voucher v ON v.VoucherId = x.VoucherId
    WHERE v.CompanyId = @CompanyId AND v.VoucherTypeId = 1 AND v.Status <> 3 AND v.PartyLedgerId = @PartyLedgerId AND x.ItemId = @ItemId
      AND v.VoucherId <> @VoucherId
    ORDER BY v.VoucherDate DESC, v.VoucherId DESC;
END
GO

/* -----------------------------------------------------------------------------
   8. The invoice a receipt was saved with (the Receipt page shows it but does not change or cancel it)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Voucher_LinkedTo
    @CompanyId INT,
    @VoucherId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT i.VoucherId, i.VoucherNo, i.VoucherTypeId
    FROM fin.Voucher r JOIN fin.Voucher i ON i.VoucherId = r.LinkedVoucherId
    WHERE r.VoucherId = @VoucherId AND r.CompanyId = @CompanyId;
END
GO

SET NOEXEC OFF;
GO
