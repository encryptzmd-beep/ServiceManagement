/* =============================================================================
   96_Finance_Purchase_Invoice.sql   (Finance page 31: Purchase Invoice, voucher type 2)

   A supplier's bill. Each line is direct (stock comes in now), from a purchase order line
   (stock comes in now and the order counts it as received) or from a goods received line
   (the stock came in on the GRV; the bill books the cost and the GRV becomes Billed).
   Charges (freight, packing) are shared over the item lines by value: they take the GST of
   the items and, when "added to the cost", go into the stock value.

     fin.Voucher.ItemLedgerId    NEW  the purchase ledger the items are debited to
     fin.VoucherItem.ChargeShare NEW  the part of the charges in the line's taxable value
     fin.VoucherItem.StockValue  NEW  what the line puts into stock (value + charges added to the cost
                                      + GST that cannot be taken as credit)
     fin.VoucherCharge           NEW  the charges of a bill
     fin.sp_Purchase_Save / sp_Purchase_Get / sp_Purchase_List / sp_Purchase_Cancel
     fin.sp_Purchase_OpenLines   what a supplier's bill can pick: goods received not billed, then
                                 order lines not yet received
     fin.sp_Grv_Revalue          a GRV's stock takes the rate of the bills that picked it
     fin.sp_Grv_Bills            the bills of a GRV
     fin.sp_Purchase_Context     the supplier and the ledgers a bill posts to

   The API works out the GST (engine, ProjectDB 89) and the ledger lines; the procedure checks
   again what needs the database and writes the voucher, its postings, the supplier's bill
   (bill-wise New ref), the HSN summary, the stock and the audit in one transaction.

   Runs AFTER 95 (goods received). Run in EACH company database (select it first; no USE on
   purpose). SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in
   Users & Roles (MainDB 117).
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
ELSE IF OBJECT_ID('fin.sp_Grv_Save') IS NULL OR OBJECT_ID('fin.BillAllocation') IS NULL OR OBJECT_ID('fin.VoucherGst') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no goods received, bill-wise or GST tables yet. Run scripts 74, 89 and 95 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Columns and the charges table
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('fin.Voucher', 'ItemLedgerId') IS NULL ALTER TABLE fin.Voucher ADD ItemLedgerId INT NULL;
IF COL_LENGTH('fin.VoucherItem', 'ChargeShare') IS NULL ALTER TABLE fin.VoucherItem ADD ChargeShare DECIMAL(18,2) NULL;
IF COL_LENGTH('fin.VoucherItem', 'StockValue') IS NULL ALTER TABLE fin.VoucherItem ADD StockValue DECIMAL(18,2) NULL;
GO

IF OBJECT_ID('fin.VoucherCharge') IS NULL
CREATE TABLE fin.VoucherCharge
(
    VoucherChargeId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_VoucherCharge PRIMARY KEY,
    VoucherId       INT            NOT NULL CONSTRAINT FK_fin_VoucherCharge_Voucher REFERENCES fin.Voucher (VoucherId),
    CompanyId       INT            NOT NULL,
    ProjectId       INT            NOT NULL CONSTRAINT DF_fin_VoucherCharge_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId      INT            NOT NULL,
    LineNum         SMALLINT       NOT NULL,
    LedgerId        INT            NOT NULL CONSTRAINT FK_fin_VoucherCharge_Ledger REFERENCES fin.Ledger (LedgerId),
    Amount          DECIMAL(18,2)  NOT NULL,
    AddToCost       BIT            NOT NULL CONSTRAINT DF_fin_VoucherCharge_AddToCost DEFAULT (1),
    CONSTRAINT CK_fin_VoucherCharge_Amount CHECK (Amount > 0)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_VoucherCharge_Voucher' AND object_id = OBJECT_ID('fin.VoucherCharge'))
    CREATE INDEX IX_fin_VoucherCharge_Voucher ON fin.VoucherCharge (VoucherId, LineNum);
GO

/* -----------------------------------------------------------------------------
   2. A GRV's stock value: each line at the rate of the bills that picked it, the rest at its own.
      Run after a bill is saved, changed or cancelled. The month balances of the GRV's moves follow.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Grv_Revalue
    @CompanyId INT,
    @GrvId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @v TABLE (LineNum INT PRIMARY KEY, Value DECIMAL(18,2));
    INSERT INTO @v
    SELECT g.LineNum,
           CONVERT(DECIMAL(18,2), ISNULL(b.Value, 0)
             + CASE WHEN g.Qty * g.Factor > ISNULL(b.QtyBase, 0) THEN (g.Qty * g.Factor - ISNULL(b.QtyBase, 0)) * g.Taxable / NULLIF(g.Qty * g.Factor, 0) ELSE 0 END)
    FROM fin.VoucherItem g
    OUTER APPLY (SELECT SUM((c.Qty + ISNULL(c.FreeQty, 0)) * c.Factor) AS QtyBase, SUM(ISNULL(c.StockValue, c.Taxable)) AS Value
                 FROM fin.VoucherItem c JOIN fin.Voucher cv ON cv.VoucherId = c.VoucherId AND cv.Status <> 3 AND cv.VoucherTypeId = 2
                 WHERE c.SourceItemId = g.VoucherItemId) b
    WHERE g.VoucherId = @GrvId AND g.CompanyId = @CompanyId;

    UPDATE m SET Value = v.Value, Rate = CONVERT(DECIMAL(18,4), v.Value / NULLIF(m.QtyIn, 0))
    FROM fin.StockMove m JOIN @v v ON v.LineNum = m.SourceLine
    WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @GrvId AND m.QtyIn > 0
      AND ISNULL(m.Value, -1) <> v.Value;

    UPDATE b SET ValueIn = ISNULL((SELECT SUM(ISNULL(x.Value, 0)) FROM fin.StockMove x
                                   WHERE x.CompanyId = b.CompanyId AND x.LocationId = b.LocationId AND x.GodownId = b.GodownId AND x.ItemId = b.ItemId
                                     AND x.QtyIn > 0 AND YEAR(x.MoveDate) * 100 + MONTH(x.MoveDate) = b.Ym), 0)
    FROM fin.StockMonthBalance b
    WHERE b.CompanyId = @CompanyId
      AND EXISTS (SELECT 1 FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @GrvId
                    AND m.LocationId = b.LocationId AND m.GodownId = b.GodownId AND m.ItemId = b.ItemId
                    AND YEAR(m.MoveDate) * 100 + MONTH(m.MoveDate) = b.Ym);
END
GO

/* -----------------------------------------------------------------------------
   3. Save a purchase invoice (type 2)
      @Items:   [{ sourceItemId (a GRV or order line, 0 none), itemId, godownId, qty, freeQty, unitId, factor, rate,
                   discountPct, chargeShare, taxable (with the charges), gstRate, cgst, sgst, igst, cess, amount,
                   stockValue, batchNo, expiryDate, lineNote, serials: ["..."] }]
      @Charges: [{ ledgerId, amount, addToCost }]
      @Ledger:  [{ ledgerId | ledgerKey (PURCHASE, CGST, SGST, IGST, CESS, ROUND_OFF, RCM_PAYABLE), drCr, amount }]
                the supplier's line is added here (Cr, the bill amount); Dr = Cr is checked
      @Gst:     the HSN summary rows (fin.sp_VoucherGst_Write)
      @ConfirmDuplicate: 0 = refuse with NeedsConfirm = 1 when the supplier's bill number is on another bill
      Result: Success, Message, Id, VoucherNo, NeedsConfirm, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Purchase_Save
    @CompanyId        INT,
    @LocationId       INT,
    @VoucherId        INT = 0,
    @Version          BIGINT = NULL,
    @SeriesId         INT,
    @VoucherDate      DATE,
    @PeriodKey        VARCHAR(7),
    @Template         NVARCHAR(40),
    @ManualNo         NVARCHAR(30) = NULL,
    @Reference        NVARCHAR(50) = NULL,
    @Narration        NVARCHAR(500) = NULL,
    @PartyLedgerId    INT,
    @PartyRefNo       NVARCHAR(40) = NULL,
    @PartyRefDate     DATE = NULL,
    @DueDate          DATE = NULL,
    @GodownId         INT = NULL,
    @ItemLedgerId     INT = NULL,
    @PlaceOfSupply    CHAR(2) = NULL,
    @IsReverseCharge  BIT = 0,
    @Amount           DECIMAL(18,2),
    @Items            NVARCHAR(MAX),
    @Charges          NVARCHAR(MAX) = NULL,
    @Ledger           NVARCHAR(MAX),
    @Gst              NVARCHAR(MAX) = NULL,
    @ConfirmDuplicate BIT = 0,
    @UserId           INT,
    @Ip               VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @type SMALLINT = 2;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @Reference = NULLIF(LTRIM(RTRIM(@Reference)), N'');
    SET @Narration = NULLIF(LTRIM(RTRIM(@Narration)), N'');
    SET @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N'');
    SET @PartyRefNo = NULLIF(LTRIM(RTRIM(@PartyRefNo)), N'');
    SET @IsReverseCharge = ISNULL(@IsReverseCharge, 0);
    DECLARE @msg NVARCHAR(400);

    DECLARE @i TABLE (LineNum SMALLINT IDENTITY(1,1), SourceItemId INT, ItemId INT, GodownId INT, Qty DECIMAL(18,4), FreeQty DECIMAL(18,4), UnitId INT,
                      Factor DECIMAL(18,6), Rate DECIMAL(18,4), DiscountPct DECIMAL(5,2), ChargeShare DECIMAL(18,2), Taxable DECIMAL(18,2),
                      GstRate DECIMAL(5,3), Cgst DECIMAL(18,2), Sgst DECIMAL(18,2), Igst DECIMAL(18,2), Cess DECIMAL(18,2), Amount DECIMAL(18,2),
                      StockValue DECIMAL(18,2), BatchNo NVARCHAR(40), ExpiryDate DATE, LineNote NVARCHAR(200), Serials NVARCHAR(MAX),
                      SourceType SMALLINT NULL);
    DECLARE @c TABLE (LineNum SMALLINT IDENTITY(1,1), LedgerId INT, Amount DECIMAL(18,2), AddToCost BIT);
    DECLARE @l TABLE (Seq INT IDENTITY(1,1), LedgerId INT, LedgerKey VARCHAR(30), DrCr CHAR(1), Amount DECIMAL(18,2));
    BEGIN TRY
        INSERT INTO @i (SourceItemId, ItemId, GodownId, Qty, FreeQty, UnitId, Factor, Rate, DiscountPct, ChargeShare, Taxable, GstRate, Cgst, Sgst, Igst, Cess,
                        Amount, StockValue, BatchNo, ExpiryDate, LineNote, Serials)
        SELECT NULLIF(j.sourceItemId, 0), j.itemId, NULLIF(j.godownId, 0), j.qty, ISNULL(j.freeQty, 0), j.unitId, ISNULL(NULLIF(j.factor, 0), 1), ISNULL(j.rate, 0),
               ISNULL(j.discountPct, 0), ISNULL(j.chargeShare, 0), ISNULL(j.taxable, 0), j.gstRate, ISNULL(j.cgst, 0), ISNULL(j.sgst, 0), ISNULL(j.igst, 0),
               ISNULL(j.cess, 0), ISNULL(j.amount, 0), ISNULL(j.stockValue, 0), NULLIF(LTRIM(RTRIM(j.batchNo)), N''), j.expiryDate,
               NULLIF(LTRIM(RTRIM(j.lineNote)), N''), ISNULL(j.serials, N'[]')
        FROM OPENJSON(@Items) a
        CROSS APPLY OPENJSON(a.value) WITH (sourceItemId INT, itemId INT, godownId INT, qty DECIMAL(18,4), freeQty DECIMAL(18,4), unitId INT, factor DECIMAL(18,6),
                                            rate DECIMAL(18,4), discountPct DECIMAL(5,2), chargeShare DECIMAL(18,2), taxable DECIMAL(18,2), gstRate DECIMAL(5,3),
                                            cgst DECIMAL(18,2), sgst DECIMAL(18,2), igst DECIMAL(18,2), cess DECIMAL(18,2), amount DECIMAL(18,2),
                                            stockValue DECIMAL(18,2), batchNo NVARCHAR(40), expiryDate DATE, lineNote NVARCHAR(200), serials NVARCHAR(MAX) AS JSON) j
        ORDER BY CAST(a.[key] AS INT);

        INSERT INTO @c (LedgerId, Amount, AddToCost)
        SELECT j.ledgerId, j.amount, ISNULL(j.addToCost, 1)
        FROM OPENJSON(ISNULL(@Charges, N'[]')) a
        CROSS APPLY OPENJSON(a.value) WITH (ledgerId INT, amount DECIMAL(18,2), addToCost BIT) j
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
               CAST(0 AS BIT) AS NeedsConfirm, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END CATCH

    DECLARE @n INT = (SELECT COUNT(*) FROM @i);
    DECLARE @booksStart DATE = TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting
                                WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE);
    DECLARE @partyBillWise BIT, @partyName NVARCHAR(150), @creditDays SMALLINT;
    SELECT @partyBillWise = l.IsBillWise, @partyName = l.Name, @creditDays = l.CreditDays
    FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.LedgerId = @PartyLedgerId AND l.CompanyId = @CompanyId AND g.LedgerKind = 1
      AND (l.IsActive = 1 OR EXISTS (SELECT 1 FROM fin.Voucher o WHERE o.VoucherId = @VoucherId AND o.PartyLedgerId = @PartyLedgerId));

    IF @VoucherDate IS NULL SET @msg = N'Enter the date.';
    ELSE IF @booksStart IS NOT NULL AND @VoucherDate < @booksStart SET @msg = N'The date is before the books start (' + FORMAT(@booksStart, 'dd-MM-yyyy') + N').';
    ELSE IF @VoucherDate > CAST(@now AS DATE) SET @msg = N'A purchase cannot be on a future date.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId) SET @msg = N'Choose a branch.';
    ELSE IF @partyName IS NULL SET @msg = N'Choose the supplier: an active customer or supplier ledger.';
    ELSE IF @PartyRefNo IS NULL OR @PartyRefDate IS NULL SET @msg = N'Type the supplier''s bill number and date.';
    ELSE IF @PartyRefDate > @VoucherDate SET @msg = N'The bill date cannot be after the voucher date.';
    ELSE IF @DueDate IS NOT NULL AND @DueDate < @PartyRefDate SET @msg = N'The due date is before the bill date.';
    ELSE IF @GodownId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND CompanyId = @CompanyId AND LocationId = @LocationId)
        SET @msg = N'Choose a godown of this branch.';
    ELSE IF @n = 0 SET @msg = N'Add at least one item.';
    ELSE IF @n > 200 SET @msg = N'A purchase has at most 200 lines.';
    ELSE IF (SELECT COUNT(*) FROM @c) > 20 SET @msg = N'A purchase has at most 20 charges.';
    ELSE IF @Amount IS NULL OR @Amount < 0 SET @msg = N'The bill amount cannot be below 0.';
    IF @msg IS NOT NULL GOTO refuse;
    -- the due date: the bill date + the supplier's credit days
    IF @DueDate IS NULL SET @DueDate = DATEADD(DAY, ISNULL(@creditDays, 0), @PartyRefDate);

    -- the purchase ledger: not a party, bank, cash or tax ledger
    IF @ItemLedgerId IS NULL SET @ItemLedgerId = (SELECT TOP (1) LedgerId FROM fin.Ledger WHERE CompanyId = @CompanyId AND SystemKey = 'PURCHASE');
    IF NOT EXISTS (SELECT 1 FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
                   WHERE l.LedgerId = @ItemLedgerId AND l.CompanyId = @CompanyId AND g.LedgerKind NOT IN (1, 2, 3, 4)
                     AND (l.IsActive = 1 OR EXISTS (SELECT 1 FROM fin.Voucher o WHERE o.VoucherId = @VoucherId AND o.ItemLedgerId = @ItemLedgerId)))
    BEGIN SET @msg = N'Choose the purchase ledger: not a party, bank, cash or tax ledger.'; GOTO refuse; END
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
        WHERE x.Qty IS NULL OR x.Qty <= 0 OR x.FreeQty < 0 ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'The rate of ' + t.Name + N' is 0 or more, the discount 0 to 100%.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE x.Rate < 0 OR x.DiscountPct < 0 OR x.DiscountPct > 100 ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Free quantity is for goods: ' + t.Name + N' is a service.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE x.FreeQty > 0 AND t.Kind <> 1 ORDER BY x.LineNum;
    IF @msg IS NOT NULL GOTO refuse;

    -- where each picked line comes from: a goods received line (12) or an order line (10)
    UPDATE x SET SourceType = sv.VoucherTypeId
    FROM @i x JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId AND s.CompanyId = @CompanyId JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
    WHERE x.SourceItemId IS NOT NULL;
    -- a GRV line keeps the GRV's item, unit, godown and batch; its stock is already in (no serials here, no free quantity)
    UPDATE x SET UnitId = s.UnitId, Factor = s.Factor, GodownId = ISNULL(s.GodownId, sv.GodownId), BatchNo = s.BatchNo, ExpiryDate = s.ExpiryDate, Serials = N'[]'
    FROM @i x JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
    WHERE x.SourceType = 12;

    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Choose a unit of ' + t.Name + N'.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE NOT (x.UnitId = t.BaseUnitId AND x.Factor = 1) AND NOT EXISTS (SELECT 1 FROM fin.ItemUnit u WHERE u.ItemId = x.ItemId AND u.UnitId = x.UnitId AND u.Factor = x.Factor)
        ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'The quantity of ' + t.Name + N' has too many decimals (' + u.Symbol + N' takes ' + CAST(u.Decimals AS NVARCHAR(2)) + N').'
        FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = x.UnitId
        WHERE x.Qty <> ROUND(x.Qty, u.Decimals) OR x.FreeQty <> ROUND(x.FreeQty, u.Decimals) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Line ' + CAST(x.LineNum AS NVARCHAR(5)) + N': choose a godown of this branch.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.Kind = 1 AND t.MaintainStock = 1 AND ISNULL(x.SourceType, 0) <> 12
          AND NOT EXISTS (SELECT 1 FROM fin.Godown g WHERE g.GodownId = ISNULL(x.GodownId, @GodownId) AND g.CompanyId = @CompanyId AND g.LocationId = @LocationId)
        ORDER BY x.LineNum;
    IF @msg IS NOT NULL GOTO refuse;

    -- the old bill (a change)
    DECLARE @oldNo NVARCHAR(30), @oldSeries INT, @oldType SMALLINT, @oldLocation INT, @oldStatus TINYINT, @oldRow BIGINT, @oldBy NVARCHAR(150),
            @oldAt DATETIME2(0), @ver INT;
    IF @VoucherId > 0
    BEGIN
        SELECT @oldNo = v.VoucherNo, @oldSeries = v.SeriesId, @oldType = v.VoucherTypeId, @oldLocation = v.LocationId, @oldStatus = v.Status,
               @oldRow = CONVERT(BIGINT, v.RowVer), @oldBy = u.FullName, @oldAt = ISNULL(v.ModifiedAt, v.CreatedAt), @ver = v.Version
        FROM fin.Voucher v LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
        WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;
        IF @oldNo IS NULL OR @oldType <> @type SET @msg = N'Purchase not found.';
        ELSE IF @oldLocation <> @LocationId SET @msg = N'This purchase belongs to another branch. Switch to that branch to change it.';
        ELSE IF @oldStatus = 3 SET @msg = N'A cancelled purchase cannot be changed.';
        ELSE IF @Version IS NULL OR @Version <> @oldRow
            SET @msg = N'Changed by ' + ISNULL(@oldBy, N'someone else') + N' at ' + FORMAT(@oldAt, 'HH:mm') + N'. Reload to see the latest.';
        IF @msg IS NOT NULL GOTO refuse;
        SET @SeriesId = @oldSeries;
    END

    -- the picked lines: same branch, supplier and item; not cancelled; no more than is open
    DECLARE @o TABLE (LineNum SMALLINT, SourceItemId INT, SrcNo NVARCHAR(30), SrcDate DATE, SrcType SMALLINT, SrcLocation INT, SrcParty INT,
                      SrcStatus TINYINT, SrcClosed BIT, SrcItem INT, Kept BIT, OpenQty DECIMAL(18,4), ThisQty DECIMAL(18,4), ItemName NVARCHAR(200));
    INSERT INTO @o
    SELECT x.LineNum, x.SourceItemId, sv.VoucherNo, sv.VoucherDate, sv.VoucherTypeId, sv.LocationId, sv.PartyLedgerId, sv.Status,
           CASE WHEN sv.ClosedAt IS NULL THEN 0 ELSE 1 END, s.ItemId,
           CASE WHEN EXISTS (SELECT 1 FROM fin.VoucherItem k WHERE k.VoucherId = @VoucherId AND @VoucherId > 0 AND k.SourceItemId = x.SourceItemId) THEN 1 ELSE 0 END,
           s.Qty - CASE WHEN sv.VoucherTypeId = 10 THEN s.ClosedQty ELSE 0 END
             - ISNULL((SELECT SUM(c.Qty * c.Factor) + CASE WHEN sv.VoucherTypeId = 12 THEN SUM(ISNULL(c.FreeQty, 0) * c.Factor) ELSE 0 END
                       FROM fin.VoucherItem c JOIN fin.Voucher cv ON cv.VoucherId = c.VoucherId AND cv.Status <> 3
                       WHERE c.SourceItemId = s.VoucherItemId AND c.VoucherId <> @VoucherId), 0) / s.Factor,
           NULL, t.Name
    FROM @i x
    LEFT JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId AND s.CompanyId = @CompanyId
    LEFT JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
    LEFT JOIN fin.Item t ON t.ItemId = x.ItemId
    WHERE x.SourceItemId IS NOT NULL;
    UPDATE p SET ThisQty = s.Qty
    FROM @o p JOIN (SELECT x.SourceItemId, SUM((x.Qty + CASE WHEN x.SourceType = 12 THEN x.FreeQty ELSE 0 END) * x.Factor / o.Factor) AS Qty
                    FROM @i x JOIN fin.VoucherItem o ON o.VoucherItemId = x.SourceItemId GROUP BY x.SourceItemId) s ON s.SourceItemId = p.SourceItemId;

    SELECT TOP (1) @msg = CASE
               WHEN p.SrcNo IS NULL OR p.SrcType NOT IN (10, 12) OR p.SrcLocation <> @LocationId THEN N'Line ' + CAST(p.LineNum AS NVARCHAR(5)) + N': the order or GRV line was not found in this branch.'
               WHEN p.SrcParty <> @PartyLedgerId THEN N'Line ' + CAST(p.LineNum AS NVARCHAR(5)) + N': ' + p.SrcNo + N' is of another supplier.'
               WHEN p.SrcItem <> (SELECT x.ItemId FROM @i x WHERE x.LineNum = p.LineNum) THEN N'Line ' + CAST(p.LineNum AS NVARCHAR(5)) + N': the item is not the one on ' + p.SrcNo + N'.'
               WHEN p.SrcStatus = 3 THEN p.SrcNo + N' is cancelled: it cannot be billed.'
               WHEN p.SrcType = 10 AND p.SrcStatus = 2 AND p.Kept = 0 THEN p.SrcNo + N' is waiting for approval: it cannot be billed yet.'
               WHEN p.SrcType = 10 AND p.SrcClosed = 1 AND p.Kept = 0 THEN p.SrcNo + N' is closed: nothing more comes on it.'
               WHEN p.SrcDate > @VoucherDate THEN N'The purchase cannot be before ' + p.SrcNo + N' (' + FORMAT(p.SrcDate, 'dd-MM-yyyy') + N').'
               WHEN p.ThisQty > p.OpenQty AND p.SrcType = 12 THEN N'Line ' + CAST(p.LineNum AS NVARCHAR(5)) + N' bills ' + FORMAT(p.ThisQty, '0.####') + N' of ' + p.ItemName
                                               + N' but ' + p.SrcNo + N' has only ' + FORMAT(CASE WHEN p.OpenQty > 0 THEN p.OpenQty ELSE 0 END, '0.####') + N' not billed.'
               WHEN p.ThisQty > p.OpenQty THEN N'Billed ' + FORMAT(p.ThisQty, '0.####') + N' of ' + p.ItemName + N' is more than pending on ' + p.SrcNo
                                               + N' (' + FORMAT(CASE WHEN p.OpenQty > 0 THEN p.OpenQty ELSE 0 END, '0.####') + N'). Take the extra on a line without the order.'
           END
    FROM @o p
    WHERE p.SrcNo IS NULL OR p.SrcType NOT IN (10, 12) OR p.SrcLocation <> @LocationId OR p.SrcParty <> @PartyLedgerId
       OR p.SrcItem <> (SELECT x.ItemId FROM @i x WHERE x.LineNum = p.LineNum) OR p.SrcStatus = 3
       OR (p.SrcType = 10 AND p.SrcStatus = 2 AND p.Kept = 0) OR (p.SrcType = 10 AND p.SrcClosed = 1 AND p.Kept = 0)
       OR p.SrcDate > @VoucherDate OR p.ThisQty > p.OpenQty
    ORDER BY p.LineNum;
    IF @msg IS NOT NULL GOTO refuse;

    -- the series
    DECLARE @method TINYINT, @startNo INT, @digits TINYINT;
    SELECT @method = Method, @startNo = StartNo, @digits = Digits
    FROM fin.VoucherSeries
    WHERE SeriesId = @SeriesId AND CompanyId = @CompanyId AND VoucherTypeId = @type AND LocationId = @LocationId AND (IsActive = 1 OR @VoucherId > 0);
    IF @method IS NULL SET @msg = N'Choose a number series of this branch (Finance Settings › Numbering).';
    ELSE IF @VoucherId = 0 AND @method = 3 AND @ManualNo IS NULL SET @msg = N'Type the voucher number: this series is numbered by hand.';
    ELSE IF @VoucherId = 0 AND @method = 1 AND @ManualNo IS NOT NULL SET @msg = N'This series numbers vouchers automatically.';
    ELSE IF @VoucherId = 0 AND @ManualNo IS NOT NULL AND EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @SeriesId AND VoucherNo = @ManualNo)
        SET @msg = N'Number ' + @ManualNo + N' is already used in this series.';
    IF @msg IS NOT NULL GOTO refuse;

    -- the supplier's bill number on another bill: asked first, then saved
    DECLARE @dup NVARCHAR(300);
    SELECT TOP (1) @dup = N'Bill ' + @PartyRefNo + N' of ' + @partyName + N' is already entered as ' + v.VoucherNo + N' on ' + FORMAT(v.VoucherDate, 'dd-MM-yyyy') + N'.'
    FROM fin.Voucher v
    WHERE v.CompanyId = @CompanyId AND v.VoucherTypeId = @type AND v.PartyLedgerId = @PartyLedgerId AND v.PartyRefNo = @PartyRefNo
      AND v.Status <> 3 AND v.VoucherId <> @VoucherId
    ORDER BY v.VoucherDate;
    IF @dup IS NOT NULL AND ISNULL(@ConfirmDuplicate, 0) = 0
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, @dup + N' Save anyway?' AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo,
               CAST(1 AS BIT) AS NeedsConfirm, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END
    DECLARE @warnings NVARCHAR(MAX) = @dup, @stockWarnings NVARCHAR(MAX);

    BEGIN TRANSACTION;

    -- the ledgers: system keys to ids; GST RCM Payable is made the first time it is needed
    IF EXISTS (SELECT 1 FROM @l WHERE LedgerKey = 'RCM_PAYABLE')
       AND NOT EXISTS (SELECT 1 FROM fin.Ledger WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId AND SystemKey = 'RCM_PAYABLE')
        INSERT INTO fin.Ledger (CompanyId, GroupId, Name, TaxType, TaxSide, IsBillWise, IsSystem, SystemKey, CreatedBy)
        SELECT TOP (1) @CompanyId, g.GroupId,
               CASE WHEN EXISTS (SELECT 1 FROM fin.Ledger x WHERE x.CompanyId = @CompanyId AND x.Name = N'GST RCM Payable') THEN N'GST RCM Payable (system)' ELSE N'GST RCM Payable' END,
               NULL, 1, 0, 1, 'RCM_PAYABLE', @UserId
        FROM fin.AccountGroup g WHERE g.CompanyId = @CompanyId AND g.SystemNo = 20;
    UPDATE x SET LedgerId = l.LedgerId
    FROM @l x JOIN fin.Ledger l ON l.CompanyId = @CompanyId AND l.SystemKey = x.LedgerKey
    WHERE x.LedgerId IS NULL AND x.LedgerKey IS NOT NULL;
    UPDATE @l SET LedgerId = @ItemLedgerId WHERE LedgerKey = 'ITEMS';
    IF @Amount > 0 INSERT INTO @l (LedgerId, LedgerKey, DrCr, Amount) VALUES (@PartyLedgerId, NULL, 'C', @Amount);

    DECLARE @dr DECIMAL(18,2) = (SELECT ISNULL(SUM(Amount), 0) FROM @l WHERE DrCr = 'D');
    DECLARE @cr DECIMAL(18,2) = (SELECT ISNULL(SUM(Amount), 0) FROM @l WHERE DrCr = 'C');
    IF EXISTS (SELECT 1 FROM @l x WHERE x.LedgerId IS NULL OR x.DrCr NOT IN ('D', 'C') OR x.Amount < 0
                                     OR NOT EXISTS (SELECT 1 FROM fin.Ledger l WHERE l.LedgerId = x.LedgerId AND l.CompanyId = @CompanyId))
        SET @msg = N'A ledger of the posting was not found (CGST, SGST, IGST, Cess, Round Off). Check Finance › Masters › Ledgers.';
    ELSE IF @dr <> @cr SET @msg = N'Debit and credit must be equal: difference ' + FORMAT(ABS(@dr - @cr), 'N2') + N'.';
    IF @msg IS NOT NULL BEGIN ROLLBACK TRANSACTION; GOTO refuse; END

    -- the supplier's bill (bill-wise): a later payment that settles it keeps it
    DECLARE @allocId INT, @used DECIMAL(18,2) = 0, @usedBy NVARCHAR(30);
    IF @VoucherId > 0
    BEGIN
        SELECT TOP (1) @allocId = a.AllocationId FROM fin.BillAllocation a WITH (UPDLOCK, HOLDLOCK) WHERE a.VoucherId = @VoucherId AND a.AllocType = 2 ORDER BY a.AllocationId;
        SELECT @used = ISNULL(SUM(x.Amount), 0), @usedBy = MIN(v.VoucherNo)
        FROM fin.BillAllocation x JOIN fin.Voucher v ON v.VoucherId = x.VoucherId
        WHERE x.AgainstAllocationId = @allocId AND x.VoucherId <> @VoucherId;
        IF @used > 0 AND (ISNULL(@partyBillWise, 0) = 0 OR @PartyLedgerId <> (SELECT LedgerId FROM fin.BillAllocation WHERE AllocationId = @allocId))
            SET @msg = N'The bill is settled by ' + @usedBy + N': the supplier cannot change. Cancel that first.';
        ELSE IF @used > @Amount
            SET @msg = N'The bill is settled by ' + @usedBy + N' for ' + FORMAT(@used, 'N2') + N': the amount cannot go below that.';
        IF @msg IS NOT NULL BEGIN ROLLBACK TRANSACTION; GOTO refuse; END
    END
    DECLARE @refNo NVARCHAR(40) = @PartyRefNo;

    -- the financial year of the date is made when it is the first voucher in it
    DECLARE @fyStart DATE = DATEFROMPARTS(CASE WHEN MONTH(@VoucherDate) >= 4 THEN YEAR(@VoucherDate) ELSE YEAR(@VoucherDate) - 1 END, 4, 1);
    IF NOT EXISTS (SELECT 1 FROM fin.FinancialYear WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId AND @VoucherDate BETWEEN StartDate AND EndDate)
        INSERT INTO fin.FinancialYear (CompanyId, Name, StartDate, EndDate)
        VALUES (@CompanyId, CAST(YEAR(@fyStart) AS VARCHAR(4)) + '-' + RIGHT(CAST(YEAR(@fyStart) + 1 AS VARCHAR(4)), 2), @fyStart, DATEADD(DAY, -1, DATEADD(YEAR, 1, @fyStart)));

    DECLARE @no NVARCHAR(30) = @oldNo, @seq INT;
    DECLARE @grvs TABLE (GrvId INT PRIMARY KEY);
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
                                 Amount, Status, Version, CreatedBy, CreatedAt, PartyLedgerId, PartyRefNo, PartyRefDate, DueDate, GodownId, ItemLedgerId)
        VALUES (@CompanyId, @LocationId, @type, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @Reference, @Narration,
                @Amount, 1, 1, @UserId, @now, @PartyLedgerId, @PartyRefNo, @PartyRefDate, @DueDate, @GodownId, @ItemLedgerId);
        SET @VoucherId = SCOPE_IDENTITY();
        SET @ver = 1;
    END
    ELSE
    BEGIN
        -- the GRVs the old lines picked are valued again after the change
        INSERT INTO @grvs SELECT DISTINCT s.VoucherId FROM fin.VoucherItem x JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId
                                                       JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId AND sv.VoucherTypeId = 12
                          WHERE x.VoucherId = @VoucherId;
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
            ItemLedgerId = @ItemLedgerId, ModifiedBy = @UserId, ModifiedAt = @now
        WHERE VoucherId = @VoucherId;
    END

    -- a bill number already used for this supplier at this branch (an opening bill, another voucher) gets the voucher number added
    IF EXISTS (SELECT 1 FROM fin.BillAllocation r WHERE r.CompanyId = @CompanyId AND r.LedgerId = @PartyLedgerId AND r.LocationId = @LocationId
                                                    AND r.RefNo = @refNo AND r.VoucherId <> @VoucherId)
       OR EXISTS (SELECT 1 FROM fin.OpeningBill b WHERE b.CompanyId = @CompanyId AND b.LedgerId = @PartyLedgerId AND b.LocationId = @LocationId AND b.BillNo = @refNo)
        SET @refNo = LEFT(@PartyRefNo, 40 - LEN(@no) - 3) + N' · ' + @no;

    INSERT INTO fin.VoucherItem (VoucherId, CompanyId, LineNum, ItemId, GodownId, Qty, FreeQty, UnitId, Factor, Rate, DiscountPct, Taxable, GstRate,
                                 Cgst, Sgst, Igst, Cess, Amount, LineNote, SourceItemId, BatchNo, ExpiryDate, ChargeShare, StockValue)
    SELECT @VoucherId, @CompanyId, x.LineNum, x.ItemId, CASE WHEN t.Kind = 1 THEN ISNULL(x.GodownId, @GodownId) END, x.Qty, x.FreeQty, x.UnitId, x.Factor,
           x.Rate, x.DiscountPct, x.Taxable, ISNULL(x.GstRate, 0), x.Cgst, x.Sgst, x.Igst, x.Cess, x.Amount, x.LineNote, x.SourceItemId,
           CASE WHEN t.TrackBatch = 1 THEN x.BatchNo END, CASE WHEN t.TrackBatch = 1 AND t.TrackExpiry = 1 THEN x.ExpiryDate END,
           NULLIF(x.ChargeShare, 0), CASE WHEN t.Kind = 1 AND t.MaintainStock = 1 THEN x.StockValue END
    FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
    ORDER BY x.LineNum;

    INSERT INTO fin.VoucherCharge (VoucherId, CompanyId, LocationId, LineNum, LedgerId, Amount, AddToCost)
    SELECT @VoucherId, @CompanyId, @LocationId, LineNum, LedgerId, Amount, AddToCost FROM @c ORDER BY LineNum;

    -- the ledger lines (the supplier first), one per ledger and side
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

    -- the supplier's bill: a New ref of the bill amount, due on the due date
    DECLARE @partyLine SMALLINT = (SELECT TOP (1) LineNum FROM @e WHERE LedgerId = @PartyLedgerId AND DrCr = 'C' ORDER BY LineNum);
    IF ISNULL(@partyBillWise, 0) = 1 AND @partyLine IS NOT NULL
    BEGIN
        IF @allocId IS NOT NULL
            UPDATE fin.BillAllocation SET LineNum = @partyLine, LedgerId = @PartyLedgerId, RefNo = @refNo, RefDate = @VoucherDate,
                                          DueDate = ISNULL(@DueDate, @VoucherDate), Amount = @Amount, DrCr = 'C'
            WHERE AllocationId = @allocId;
        ELSE
            INSERT INTO fin.BillAllocation (CompanyId, LocationId, VoucherId, LineNum, LedgerId, AllocType, RefNo, RefDate, DueDate, DrCr, Amount)
            VALUES (@CompanyId, @LocationId, @VoucherId, @partyLine, @PartyLedgerId, 2, @refNo, @VoucherDate, ISNULL(@DueDate, @VoucherDate), 'C', @Amount);
        DELETE FROM fin.BillAllocation WHERE VoucherId = @VoucherId AND AllocationId <> ISNULL(@allocId, (SELECT MAX(AllocationId) FROM fin.BillAllocation WHERE VoucherId = @VoucherId));
    END
    ELSE
        DELETE FROM fin.BillAllocation WHERE VoucherId = @VoucherId;

    -- the HSN summary and GST heads
    EXEC fin.sp_VoucherGst_Write @CompanyId = @CompanyId, @VoucherId = @VoucherId, @PlaceOfSupply = @PlaceOfSupply,
         @IsReverseCharge = @IsReverseCharge, @GstDocKind = NULL, @Rows = @Gst;

    -- the stock in: direct and order lines of items that keep stock; GRV lines came in on the GRV
    DECLARE @moves NVARCHAR(MAX) = (
        SELECT x.LineNum AS [lineNo], @LocationId AS locationId, ISNULL(x.GodownId, @GodownId) AS godownId, x.ItemId AS itemId,
               x.BatchNo AS batchNo, x.ExpiryDate AS expiryDate, @VoucherDate AS [date], (x.Qty + x.FreeQty) * x.Factor AS qtyIn, 0 AS qtyOut,
               CONVERT(DECIMAL(18,4), x.StockValue / ((x.Qty + x.FreeQty) * x.Factor)) AS rate, JSON_QUERY(x.Serials) AS serials
        FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.Kind = 1 AND t.MaintainStock = 1 AND ISNULL(x.SourceType, 0) <> 12
        ORDER BY x.LineNum
        FOR JSON PATH);
    SET @moves = ISNULL(@moves, N'[]');
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = @moves, @Warnings = @stockWarnings OUTPUT;
    IF @stockWarnings IS NOT NULL SET @warnings = CONCAT(@warnings + NCHAR(10), @stockWarnings);

    -- the GRVs picked (now and before) take the bill rate
    INSERT INTO @grvs SELECT DISTINCT s.VoucherId FROM @i x JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId
                      WHERE x.SourceType = 12 AND s.VoucherId NOT IN (SELECT GrvId FROM @grvs);
    DECLARE @g INT = (SELECT MIN(GrvId) FROM @grvs);
    WHILE @g IS NOT NULL
    BEGIN
        EXEC fin.sp_Grv_Revalue @CompanyId = @CompanyId, @GrvId = @g;
        SET @g = (SELECT MIN(GrvId) FROM @grvs WHERE GrvId > @g);
    END

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, @ver, CASE WHEN @ver = 1 THEN 'C' ELSE 'U' END,
           (SELECT v.VoucherNo AS voucherNo, CONVERT(CHAR(10), v.VoucherDate, 23) AS voucherDate, p.Name AS supplier, v.PartyRefNo AS billNo,
                   CONVERT(CHAR(10), v.PartyRefDate, 23) AS billDate, CONVERT(CHAR(10), v.DueDate, 23) AS dueDate, il.Name AS purchaseLedger,
                   v.PlaceOfSupply AS placeOfSupply, v.IsReverseCharge AS reverseCharge, v.Reference AS reference, v.Narration AS narration, v.Amount AS amount,
                   (SELECT x.LineNum AS lineNum, t.Name AS item, sv.VoucherNo AS [from], x.Qty AS qty, x.FreeQty AS free, u.Symbol AS unit, x.Rate AS rate,
                           x.DiscountPct AS discountPct, x.Taxable AS taxable, x.GstRate AS gstRate, xg.Name AS godown, x.BatchNo AS batch, x.Amount AS amount
                    FROM fin.VoucherItem x JOIN fin.Item t ON t.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = x.UnitId
                    LEFT JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId LEFT JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
                    LEFT JOIN fin.Godown xg ON xg.GodownId = x.GodownId
                    WHERE x.VoucherId = v.VoucherId ORDER BY x.LineNum FOR JSON PATH) AS items,
                   (SELECT c.LineNum AS lineNum, cl.Name AS ledger, c.Amount AS amount, c.AddToCost AS addToCost
                    FROM fin.VoucherCharge c JOIN fin.Ledger cl ON cl.LedgerId = c.LedgerId
                    WHERE c.VoucherId = v.VoucherId ORDER BY c.LineNum FOR JSON PATH) AS charges,
                   (SELECT e.LineNum AS lineNum, el.Name AS ledger, e.DrCr AS drCr, e.Amount AS amount
                    FROM fin.VoucherLedgerEntry e JOIN fin.Ledger el ON el.LedgerId = e.LedgerId
                    WHERE e.VoucherId = v.VoucherId ORDER BY e.LineNum FOR JSON PATH) AS lines
            FROM fin.Voucher v
            LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
            LEFT JOIN fin.Ledger il ON il.LedgerId = v.ItemLedgerId
            WHERE v.VoucherId = @VoucherId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, @no + CASE WHEN @ver = 1 THEN N' saved.' ELSE N' changed.' END AS Message,
           @VoucherId AS Id, @no AS VoucherNo, CAST(0 AS BIT) AS NeedsConfirm, @warnings AS Warnings;
    RETURN;

refuse:
    SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo,
           CAST(0 AS BIT) AS NeedsConfirm, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   4. One purchase: header (1), lines with where they came from and what is open there (2),
      serial numbers (3), charges (4), ledger lines (5), the HSN summary (6)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Purchase_Get
    @CompanyId INT,
    @VoucherId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.LocationId, l.LocationName, v.VoucherTypeId, v.SeriesId, s.Name AS SeriesName, v.VoucherNo, v.VoucherDate, v.Reference, v.Narration,
           v.Amount, v.Status, CONVERT(BIGINT, v.RowVer) AS Version, v.CancelReason,
           v.PartyLedgerId, p.Name AS PartyName, p.GSTIN AS PartyGstin, v.PartyRefNo, v.PartyRefDate, v.DueDate,
           v.GodownId, g.Name AS GodownName, v.ItemLedgerId, il.Name AS ItemLedgerName, v.PlaceOfSupply, ISNULL(v.IsReverseCharge, 0) AS IsReverseCharge,
           cu.FullName AS CreatedByName,
           (SELECT TOP (1) a.RefNo FROM fin.BillAllocation a WHERE a.VoucherId = v.VoucherId AND a.AllocType = 2) AS BillRef,
           ISNULL((SELECT SUM(x.Amount) FROM fin.BillAllocation a JOIN fin.BillAllocation x ON x.AgainstAllocationId = a.AllocationId
                   JOIN fin.Voucher xv ON xv.VoucherId = x.VoucherId AND xv.Status <> 3
                   WHERE a.VoucherId = v.VoucherId AND a.AllocType = 2), 0) AS Settled,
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
    LEFT JOIN dbo.Users cu ON cu.UserId = v.CreatedBy
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;

    -- OpenQty = what the GRV / order line still has besides this bill (what this line may take, in that line's unit)
    SELECT x.VoucherItemId, x.LineNum, x.ItemId, t.Name AS ItemName, t.Code AS ItemCode, t.Kind AS ItemKind, t.HsnCode, t.TrackBatch, t.TrackSerial, t.TrackExpiry,
           t.MaintainStock, x.GodownId, g.Name AS GodownName, x.Qty, ISNULL(x.FreeQty, 0) AS FreeQty, x.UnitId, u.Symbol AS UnitSymbol, u.Decimals, x.Factor,
           x.Rate, x.DiscountPct, ISNULL(x.ChargeShare, 0) AS ChargeShare, x.Taxable, x.GstRate, x.Cgst, x.Sgst, x.Igst, x.Cess, x.Amount, x.StockValue,
           x.LineNote, x.BatchNo, x.ExpiryDate, x.SourceItemId, sv.VoucherId AS SourceId, sv.VoucherNo AS SourceNo, sv.VoucherTypeId AS SourceType,
           CASE WHEN s.VoucherItemId IS NULL THEN NULL
                ELSE s.Qty - CASE WHEN sv.VoucherTypeId = 10 THEN s.ClosedQty ELSE 0 END - fin.fn_OrderLineReceived(s.VoucherItemId)
                     + CASE WHEN v.Status <> 3 THEN (x.Qty + CASE WHEN sv.VoucherTypeId = 12 THEN ISNULL(x.FreeQty, 0) ELSE 0 END) * x.Factor / s.Factor ELSE 0 END END AS OpenQty
    FROM fin.VoucherItem x
    JOIN fin.Voucher v ON v.VoucherId = x.VoucherId AND v.CompanyId = @CompanyId
    JOIN fin.Item t ON t.ItemId = x.ItemId
    JOIN fin.Unit u ON u.UnitId = x.UnitId
    LEFT JOIN fin.Godown g ON g.GodownId = x.GodownId
    LEFT JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId
    LEFT JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
    WHERE x.VoucherId = @VoucherId
    ORDER BY x.LineNum;

    -- serial numbers: the bill's own stock moves; a GRV line shows the GRV's
    SELECT x.LineNum, ms.SerialNo
    FROM fin.VoucherItem x
    JOIN fin.Voucher v ON v.VoucherId = x.VoucherId AND v.CompanyId = @CompanyId
    LEFT JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId
    LEFT JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
    JOIN fin.StockMove m ON m.CompanyId = @CompanyId AND m.SourceKind = 1
                        AND ((sv.VoucherTypeId = 12 AND m.SourceId = sv.VoucherId AND m.SourceLine = s.LineNum)
                          OR (ISNULL(sv.VoucherTypeId, 0) <> 12 AND m.SourceId = x.VoucherId AND m.SourceLine = x.LineNum))
    JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId
    WHERE x.VoucherId = @VoucherId
    ORDER BY x.LineNum, ms.StockMoveSerialId;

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
      Result 1: the count and totals; result 2: the rows.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Purchase_List
    @CompanyId     INT,
    @LocationId    INT,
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

    SELECT v.VoucherId, v.VoucherNo, v.SeqNo, v.VoucherDate, v.Amount, v.Status, v.PartyLedgerId, p.Name AS PartyName, v.PartyRefNo, v.PartyRefDate,
           v.Narration, ISNULL(v.IsReverseCharge, 0) AS IsReverseCharge,
           ISNULL((SELECT SUM(x.Taxable) FROM fin.VoucherItem x WHERE x.VoucherId = v.VoucherId), 0) AS Taxable,
           ISNULL((SELECT SUM(x.Cgst + x.Sgst + x.Igst + x.Cess) FROM fin.VoucherGst x WHERE x.VoucherId = v.VoucherId), 0) AS Gst,
           (SELECT STRING_AGG(o.VoucherNo, N', ') WITHIN GROUP (ORDER BY o.VoucherNo)
            FROM (SELECT DISTINCT sv.VoucherNo FROM fin.VoucherItem x JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId
                  JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId WHERE x.VoucherId = v.VoucherId) o) AS Sources
    INTO #p
    FROM fin.Voucher v
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 2
      AND (@ShowCancelled = 1 OR v.Status <> 3)
      AND (@From IS NULL OR v.VoucherDate >= @From) AND (@To IS NULL OR v.VoucherDate <= @To)
      AND (@Search IS NULL OR v.VoucherNo LIKE @Like OR p.Name LIKE @Like OR v.PartyRefNo LIKE @Like OR v.Narration LIKE @Like OR v.Reference LIKE @Like
           OR CONVERT(NVARCHAR(30), v.Amount) LIKE @Like
           OR EXISTS (SELECT 1 FROM fin.VoucherItem x JOIN fin.Item t ON t.ItemId = x.ItemId WHERE x.VoucherId = v.VoucherId AND (t.Name LIKE @Like OR t.Code LIKE @Like))
           OR EXISTS (SELECT 1 FROM fin.StockMove m JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId
                      WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = v.VoucherId AND ms.SerialNo LIKE @Like));

    SELECT COUNT(*) AS AllCount, ISNULL(SUM(CASE WHEN Status <> 3 THEN Amount END), 0) AS Total FROM #p;

    SELECT VoucherId, VoucherNo, VoucherDate, Amount, Status, PartyLedgerId, PartyName, PartyRefNo, PartyRefDate, Narration, IsReverseCharge, Taxable, Gst, Sources
    FROM #p
    ORDER BY VoucherDate DESC, SeqNo DESC, VoucherId DESC
    OFFSET @Skip ROWS FETCH NEXT @Take + 1 ROWS ONLY;

    DROP TABLE #p;
END
GO

/* -----------------------------------------------------------------------------
   6. What a supplier's bill can pick at a branch: goods received not fully billed (Kind 12),
      then order lines not yet received (Kind 10). @VoucherId: the bill being changed (its own
      lines are given back). Open = in the source line's unit.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Purchase_OpenLines
    @CompanyId     INT,
    @LocationId    INT,
    @PartyLedgerId INT,
    @VoucherId     INT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SELECT CAST(v.VoucherTypeId AS INT) AS Kind, v.VoucherId, v.VoucherNo, v.VoucherDate, x.VoucherItemId, x.LineNum, x.ItemId, t.Name AS ItemName, t.Code AS ItemCode,
           t.Kind AS ItemKind, t.HsnCode, t.TrackBatch, t.TrackSerial, t.TrackExpiry, t.MaintainStock,
           x.UnitId, u.Symbol AS UnitSymbol, u.Decimals, x.Factor, x.Rate, x.DiscountPct, ISNULL(x.GodownId, v.GodownId) AS GodownId, gd.Name AS GodownName,
           x.BatchNo, x.ExpiryDate, x.Qty, o.Used, x.Qty - CASE WHEN v.VoucherTypeId = 10 THEN x.ClosedQty ELSE 0 END - o.Used AS OpenQty
    FROM fin.Voucher v
    JOIN fin.VoucherItem x ON x.VoucherId = v.VoucherId
    JOIN fin.Item t ON t.ItemId = x.ItemId
    JOIN fin.Unit u ON u.UnitId = x.UnitId
    LEFT JOIN fin.Godown gd ON gd.GodownId = ISNULL(x.GodownId, v.GodownId)
    CROSS APPLY (SELECT ISNULL((SELECT SUM(c.Qty * c.Factor) + CASE WHEN v.VoucherTypeId = 12 THEN SUM(ISNULL(c.FreeQty, 0) * c.Factor) ELSE 0 END
                                FROM fin.VoucherItem c JOIN fin.Voucher cv ON cv.VoucherId = c.VoucherId AND cv.Status <> 3
                                WHERE c.SourceItemId = x.VoucherItemId AND c.VoucherId <> @VoucherId), 0) / x.Factor AS Used) o
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.PartyLedgerId = @PartyLedgerId
      AND ((v.VoucherTypeId = 12 AND v.Status <> 3) OR (v.VoucherTypeId = 10 AND v.Status = 1 AND v.ClosedAt IS NULL))
      AND x.Qty - CASE WHEN v.VoucherTypeId = 10 THEN x.ClosedQty ELSE 0 END - o.Used > 0
    ORDER BY CASE v.VoucherTypeId WHEN 12 THEN 0 ELSE 1 END, v.VoucherDate, v.SeqNo, x.LineNum;
END
GO

/* -----------------------------------------------------------------------------
   7. Cancel a purchase: refused while a payment settles its bill. The postings, the bill and the
      stock go (refused when that makes the stock negative and the tenant blocks it, THROW 51010);
      the GRVs it picked are Not billed again, at their own rate.
      Result: Success, Message, Id, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Purchase_Cancel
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

    IF @no IS NULL OR @type <> 2 SET @msg = N'Purchase not found.';
    ELSE IF @loc <> @LocationId SET @msg = N'This purchase belongs to another branch. Switch to that branch to cancel it.';
    ELSE IF @status = 3 SET @msg = N'This purchase is already cancelled.';
    ELSE IF @Reason IS NULL SET @msg = N'Type why the purchase is cancelled.';
    ELSE IF @Version IS NULL OR @Version <> @row
        SET @msg = N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.';
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(MAX)) AS Warnings; RETURN; END

    BEGIN TRANSACTION;
    SELECT TOP (1) @msg = o.RefNo + N' is settled by ' + v.VoucherNo + N'. Cancel that first.'
    FROM fin.BillAllocation o WITH (UPDLOCK, HOLDLOCK)
    JOIN fin.BillAllocation x ON x.AgainstAllocationId = o.AllocationId AND x.VoucherId <> @VoucherId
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
          FROM fin.Posting WHERE VoucherId = @VoucherId GROUP BY LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate)) p
      ON p.LocationId = b.LocationId AND p.LedgerId = b.LedgerId AND p.Ym = b.Ym AND b.CompanyId = @CompanyId;
    DELETE FROM fin.Posting WHERE VoucherId = @VoucherId;
    DELETE FROM fin.BillAllocation WHERE VoucherId = @VoucherId;
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = N'[]', @Warnings = @warnings OUTPUT;
    SET @ver = @ver + 1;
    UPDATE fin.Voucher SET Status = 3, CancelReason = @Reason, CancelledBy = @UserId, CancelledAt = @now, Version = @ver, ModifiedBy = @UserId, ModifiedAt = @now
    WHERE VoucherId = @VoucherId;

    DECLARE @grvs TABLE (GrvId INT PRIMARY KEY);
    INSERT INTO @grvs SELECT DISTINCT s.VoucherId FROM fin.VoucherItem x JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId
                                                   JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId AND sv.VoucherTypeId = 12
                      WHERE x.VoucherId = @VoucherId;
    DECLARE @g INT = (SELECT MIN(GrvId) FROM @grvs);
    WHILE @g IS NOT NULL
    BEGIN
        EXEC fin.sp_Grv_Revalue @CompanyId = @CompanyId, @GrvId = @g;
        SET @g = (SELECT MIN(GrvId) FROM @grvs WHERE GrvId > @g);
    END

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    VALUES (@CompanyId, @VoucherId, @ver, 'X', (SELECT @Reason AS reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId, @now, @Ip);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, @no + N' cancelled: its postings and stock are taken out.' AS Message, @VoucherId AS Id, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   8. A GRV's bills: the purchases that picked its lines (shown on the GRV page)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Grv_Bills
    @CompanyId INT,
    @VoucherId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT DISTINCT bv.VoucherId, bv.VoucherNo, bv.VoucherDate
    FROM fin.VoucherItem o
    JOIN fin.VoucherItem b ON b.SourceItemId = o.VoucherItemId
    JOIN fin.Voucher bv ON bv.VoucherId = b.VoucherId AND bv.Status <> 3 AND bv.VoucherTypeId = 2
    WHERE o.VoucherId = @VoucherId AND o.CompanyId = @CompanyId
    ORDER BY bv.VoucherDate, bv.VoucherNo;
END
GO

/* -----------------------------------------------------------------------------
   9. What the API needs to work out a bill: the supplier (1) and the ledgers it posts to (2):
      the system ones by key and the purchase / charge ledgers chosen
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Purchase_Context
    @CompanyId     INT,
    @PartyLedgerId INT = NULL,
    @LedgerIds     NVARCHAR(MAX) = NULL     -- [17, 41]
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LedgerId, l.Name, ISNULL(l.IsBillWise, 0) AS IsBillWise, ISNULL(l.CreditDays, 0) AS CreditDays, l.GSTIN AS Gstin
    FROM fin.Ledger l WHERE l.LedgerId = @PartyLedgerId AND l.CompanyId = @CompanyId;

    SELECT l.LedgerId, l.Name, l.SystemKey, g.LedgerKind
    FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.CompanyId = @CompanyId
      AND (l.SystemKey IN ('PURCHASE', 'CGST', 'SGST', 'IGST', 'CESS', 'ROUND_OFF', 'RCM_PAYABLE')
           OR l.LedgerId IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(ISNULL(@LedgerIds, N'[]'))));
END
GO

SET NOEXEC OFF;
GO
