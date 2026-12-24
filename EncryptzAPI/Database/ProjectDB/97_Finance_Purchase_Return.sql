/* =============================================================================
   97_Finance_Purchase_Return.sql   (Finance page 32: Purchase Return = Debit Note with items, voucher type 8)

   Goods sent back to a supplier. Each line is picked from one of the supplier's bills (SourceItemId =
   the bill line: item, unit, rate, discount and GST are the bill's; no more than is left to return) or
   typed (rate and GST typed). On save the stock goes out (a bill line at the cost it came in at), the
   purchase and input GST ledgers are credited and the supplier is debited: taken off the bills it came
   from (bill-wise Against ref, up to their pending), the rest On account. Numbers come from the Debit
   Note series; the Debit Note page keeps the accounts-only notes and does not list these.

     fin.Voucher.NoteReason      reason 6 Wrong item is new (1 Goods returned, 4 Damaged / short, 5 Other)
     fin.VoucherItem             SourceItemId = the bill line; StockValue = the cost that went out
     fin.sp_PurchaseReturn_Returnable   the supplier's bill lines that can still go back, and their
                                         serial numbers in stock
     fin.sp_PurchaseReturn_Save / _Get / _List / _Cancel
     fin.sp_Purchase_Returns     the returns of a bill (the Purchase page refuses a change or cancel then)
     fin.sp_Voucher_List         script 74's, without the Debit Notes with items

   The API works out the GST (engine, ProjectDB 89; a bill line keeps the bill's rate) and the ledger
   lines; the procedure checks again what needs the database and writes the voucher, its postings, the
   bill-wise lines, the HSN summary, the stock and the audit in one transaction.

   Runs AFTER 96 (purchase). Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in Users & Roles
   (MainDB 118).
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
ELSE IF OBJECT_ID('fin.sp_Purchase_Save') IS NULL OR COL_LENGTH('fin.Voucher', 'NoteReason') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no purchase or notes yet. Run scripts 84 and 96 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. What can go back: the supplier's bill lines at the branch with something left to return
      (billed qty − the other returns, in the bill line's unit), newest bill first (result 1), and
      the serial numbers of those lines still in stock, with the godown they are in (result 2).
      @VoucherId: the return being changed (its own lines and serials are given back).
      @BillId: only that bill (Return goods on the Purchase page).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_PurchaseReturn_Returnable
    @CompanyId     INT,
    @LocationId    INT,
    @PartyLedgerId INT,
    @VoucherId     INT = 0,
    @BillId        INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @VoucherId = ISNULL(@VoucherId, 0);
    SELECT b.VoucherId AS BillId, b.VoucherNo AS BillNo, b.VoucherDate AS BillDate, b.PartyRefNo, b.PartyRefDate, b.PlaceOfSupply,
           ISNULL(b.IsReverseCharge, 0) AS IsReverseCharge, b.ItemLedgerId,
           x.VoucherItemId, x.LineNum, x.ItemId, t.Name AS ItemName, t.Code AS ItemCode, t.Kind AS ItemKind, t.HsnCode, t.TrackBatch, t.TrackSerial,
           t.TrackExpiry, t.MaintainStock, x.UnitId, u.Symbol AS UnitSymbol, u.Decimals, x.Factor, x.Rate, x.DiscountPct, x.Taxable, x.GstRate,
           COALESCE(x.GodownId, s.GodownId, sv.GodownId, b.GodownId) AS GodownId, gd.Name AS GodownName, x.BatchNo, x.ExpiryDate,
           x.Qty AS Billed, r.Returned, x.Qty - r.Returned AS Returnable,
           CONVERT(DECIMAL(18,4), x.StockValue / NULLIF((x.Qty + ISNULL(x.FreeQty, 0)) * x.Factor, 0)) AS CostPerBase
    FROM fin.Voucher b
    JOIN fin.VoucherItem x ON x.VoucherId = b.VoucherId
    JOIN fin.Item t ON t.ItemId = x.ItemId
    JOIN fin.Unit u ON u.UnitId = x.UnitId
    LEFT JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId
    LEFT JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId AND sv.VoucherTypeId = 12
    LEFT JOIN fin.Godown gd ON gd.GodownId = COALESCE(x.GodownId, s.GodownId, sv.GodownId, b.GodownId)
    CROSS APPLY (SELECT ISNULL((SELECT SUM(c.Qty * c.Factor) FROM fin.VoucherItem c JOIN fin.Voucher cv ON cv.VoucherId = c.VoucherId
                                AND cv.Status <> 3 AND cv.VoucherTypeId = 8
                                WHERE c.SourceItemId = x.VoucherItemId AND c.VoucherId <> @VoucherId), 0) / x.Factor AS Returned) r
    WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.PartyLedgerId = @PartyLedgerId AND b.VoucherTypeId = 2 AND b.Status <> 3
      AND (@BillId IS NULL OR b.VoucherId = @BillId)
      AND x.Qty - r.Returned > 0
    ORDER BY b.VoucherDate DESC, b.SeqNo DESC, x.LineNum;

    -- serial numbers that came in on these lines (the bill's own move, or the GRV's) and are in stock now
    SELECT x.VoucherItemId, ms.SerialNo, w.GodownId, g.Name AS GodownName
    FROM fin.Voucher b
    JOIN fin.VoucherItem x ON x.VoucherId = b.VoucherId
    LEFT JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId
    LEFT JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
    JOIN fin.StockMove m ON m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.QtyIn > 0
                        AND ((sv.VoucherTypeId = 12 AND m.SourceId = sv.VoucherId AND m.SourceLine = s.LineNum)
                          OR (ISNULL(sv.VoucherTypeId, 0) <> 12 AND m.SourceId = x.VoucherId AND m.SourceLine = x.LineNum))
    JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId AND ms.Direction = 1
    CROSS APPLY (SELECT TOP (1) s2.GodownId FROM fin.StockMoveSerial s2 JOIN fin.StockMove m2 ON m2.StockMoveId = s2.StockMoveId
                 WHERE s2.CompanyId = @CompanyId AND s2.ItemId = ms.ItemId AND s2.SerialNo = ms.SerialNo
                   AND NOT (m2.SourceKind = 1 AND m2.SourceId = @VoucherId)
                 GROUP BY s2.GodownId HAVING SUM(s2.Direction) = 1) w
    JOIN fin.Godown g ON g.GodownId = w.GodownId
    WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.PartyLedgerId = @PartyLedgerId AND b.VoucherTypeId = 2 AND b.Status <> 3
      AND (@BillId IS NULL OR b.VoucherId = @BillId)
    ORDER BY x.VoucherItemId, ms.SerialNo;
END
GO

/* -----------------------------------------------------------------------------
   2. Save a purchase return (type 8 with items)
      @Items:  [{ sourceItemId (a bill line, 0 none), itemId, godownId, qty, unitId, factor, rate, discountPct,
                  taxable, gstRate, cgst, sgst, igst, cess, amount, batchNo, expiryDate, lineNote, serials: ["..."] }]
      @Ledger: [{ ledgerId | ledgerKey (ITEMS, CGST, SGST, IGST, CESS, ROUND_OFF, RCM_PAYABLE), drCr, amount }]
               the supplier's line is added here (Dr, the return amount); Dr = Cr is checked
      @Gst:    the HSN summary rows (fin.sp_VoucherGst_Write)
      @Allocations: NULL = taken off the bills the lines came from, up to their pending, the rest On account;
               else [{ againstAllocationId | openingBillId, amount }] (the rest On account)
      Result: Success, Message, Id, VoucherNo, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_PurchaseReturn_Save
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
    @Narration       NVARCHAR(500) = NULL,
    @PartyLedgerId   INT,
    @PartyRefNo      NVARCHAR(40) = NULL,
    @PartyRefDate    DATE = NULL,
    @NoteReason      TINYINT,
    @GodownId        INT = NULL,
    @ItemLedgerId    INT = NULL,
    @PlaceOfSupply   CHAR(2) = NULL,
    @IsReverseCharge BIT = 0,
    @Amount          DECIMAL(18,2),
    @Items           NVARCHAR(MAX),
    @Ledger          NVARCHAR(MAX),
    @Gst             NVARCHAR(MAX) = NULL,
    @Allocations     NVARCHAR(MAX) = NULL,
    @UserId          INT,
    @Ip              VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @type SMALLINT = 8;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @Reference = NULLIF(LTRIM(RTRIM(@Reference)), N'');
    SET @Narration = NULLIF(LTRIM(RTRIM(@Narration)), N'');
    SET @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N'');
    SET @PartyRefNo = NULLIF(LTRIM(RTRIM(@PartyRefNo)), N'');
    SET @IsReverseCharge = ISNULL(@IsReverseCharge, 0);
    DECLARE @msg NVARCHAR(400);

    DECLARE @i TABLE (LineNum SMALLINT IDENTITY(1,1), SourceItemId INT, ItemId INT, GodownId INT, Qty DECIMAL(18,4), UnitId INT, Factor DECIMAL(18,6),
                      Rate DECIMAL(18,4), DiscountPct DECIMAL(5,2), Taxable DECIMAL(18,2), GstRate DECIMAL(5,3), Cgst DECIMAL(18,2), Sgst DECIMAL(18,2),
                      Igst DECIMAL(18,2), Cess DECIMAL(18,2), Amount DECIMAL(18,2), StockValue DECIMAL(18,2), BatchNo NVARCHAR(40), ExpiryDate DATE,
                      LineNote NVARCHAR(200), Serials NVARCHAR(MAX), BillId INT NULL);
    DECLARE @l TABLE (Seq INT IDENTITY(1,1), LedgerId INT, LedgerKey VARCHAR(30), DrCr CHAR(1), Amount DECIMAL(18,2));
    DECLARE @a TABLE (Seq INT IDENTITY(1,1), AgainstAllocationId INT, OpeningBillId INT, Amount DECIMAL(18,2));
    BEGIN TRY
        INSERT INTO @i (SourceItemId, ItemId, GodownId, Qty, UnitId, Factor, Rate, DiscountPct, Taxable, GstRate, Cgst, Sgst, Igst, Cess, Amount,
                        BatchNo, ExpiryDate, LineNote, Serials)
        SELECT NULLIF(j.sourceItemId, 0), j.itemId, NULLIF(j.godownId, 0), j.qty, j.unitId, ISNULL(NULLIF(j.factor, 0), 1), ISNULL(j.rate, 0),
               ISNULL(j.discountPct, 0), ISNULL(j.taxable, 0), j.gstRate, ISNULL(j.cgst, 0), ISNULL(j.sgst, 0), ISNULL(j.igst, 0), ISNULL(j.cess, 0),
               ISNULL(j.amount, 0), NULLIF(LTRIM(RTRIM(j.batchNo)), N''), j.expiryDate, NULLIF(LTRIM(RTRIM(j.lineNote)), N''), ISNULL(j.serials, N'[]')
        FROM OPENJSON(@Items) x
        CROSS APPLY OPENJSON(x.value) WITH (sourceItemId INT, itemId INT, godownId INT, qty DECIMAL(18,4), unitId INT, factor DECIMAL(18,6),
                                            rate DECIMAL(18,4), discountPct DECIMAL(5,2), taxable DECIMAL(18,2), gstRate DECIMAL(5,3),
                                            cgst DECIMAL(18,2), sgst DECIMAL(18,2), igst DECIMAL(18,2), cess DECIMAL(18,2), amount DECIMAL(18,2),
                                            batchNo NVARCHAR(40), expiryDate DATE, lineNote NVARCHAR(200), serials NVARCHAR(MAX) AS JSON) j
        ORDER BY CAST(x.[key] AS INT);

        INSERT INTO @l (LedgerId, LedgerKey, DrCr, Amount)
        SELECT NULLIF(j.ledgerId, 0), NULLIF(j.ledgerKey, ''), UPPER(j.drCr), j.amount
        FROM OPENJSON(@Ledger) x
        CROSS APPLY OPENJSON(x.value) WITH (ledgerId INT, ledgerKey VARCHAR(30), drCr CHAR(1), amount DECIMAL(18,2)) j
        WHERE j.amount <> 0
        ORDER BY CAST(x.[key] AS INT);

        IF @Allocations IS NOT NULL
            INSERT INTO @a (AgainstAllocationId, OpeningBillId, Amount)
            SELECT NULLIF(j.againstAllocationId, 0), NULLIF(j.openingBillId, 0), j.amount
            FROM OPENJSON(@Allocations) x
            CROSS APPLY OPENJSON(x.value) WITH (againstAllocationId INT, openingBillId INT, amount DECIMAL(18,2)) j
            WHERE ISNULL(j.amount, 0) <> 0
            ORDER BY CAST(x.[key] AS INT);
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success, N'The lines could not be read.' AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo,
               CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END CATCH

    DECLARE @n INT = (SELECT COUNT(*) FROM @i);
    DECLARE @booksStart DATE = TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting
                                WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE);
    DECLARE @partyBillWise BIT, @partyName NVARCHAR(150);
    SELECT @partyBillWise = l.IsBillWise, @partyName = l.Name
    FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.LedgerId = @PartyLedgerId AND l.CompanyId = @CompanyId AND g.LedgerKind = 1
      AND (l.IsActive = 1 OR EXISTS (SELECT 1 FROM fin.Voucher o WHERE o.VoucherId = @VoucherId AND o.PartyLedgerId = @PartyLedgerId));

    IF @VoucherDate IS NULL SET @msg = N'Enter the date.';
    ELSE IF @booksStart IS NOT NULL AND @VoucherDate < @booksStart SET @msg = N'The date is before the books start (' + FORMAT(@booksStart, 'dd-MM-yyyy') + N').';
    ELSE IF @VoucherDate > CAST(@now AS DATE) SET @msg = N'A purchase return cannot be on a future date.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId) SET @msg = N'Choose a branch.';
    ELSE IF @partyName IS NULL SET @msg = N'Choose the supplier: an active customer or supplier ledger.';
    ELSE IF @NoteReason IS NULL OR @NoteReason NOT IN (1, 4, 5, 6) SET @msg = N'Choose the reason for the return.';
    ELSE IF @PartyRefDate IS NOT NULL AND @PartyRefDate > @VoucherDate SET @msg = N'The supplier''s credit note date cannot be after the return date.';
    ELSE IF @PartyRefDate IS NOT NULL AND @PartyRefNo IS NULL SET @msg = N'Type the supplier''s credit note number with its date.';
    ELSE IF @GodownId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND CompanyId = @CompanyId AND LocationId = @LocationId)
        SET @msg = N'Choose a godown of this branch.';
    ELSE IF @n = 0 SET @msg = N'Add at least one item.';
    ELSE IF @n > 200 SET @msg = N'A purchase return has at most 200 lines.';
    ELSE IF @Amount IS NULL OR @Amount <= 0 SET @msg = N'The return amount must be above 0.';
    IF @msg IS NOT NULL GOTO refuse;

    IF @ItemLedgerId IS NULL SET @ItemLedgerId = (SELECT TOP (1) LedgerId FROM fin.Ledger WHERE CompanyId = @CompanyId AND SystemKey = 'PURCHASE');
    IF NOT EXISTS (SELECT 1 FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
                   WHERE l.LedgerId = @ItemLedgerId AND l.CompanyId = @CompanyId AND g.LedgerKind NOT IN (1, 2, 3, 4)
                     AND (l.IsActive = 1 OR EXISTS (SELECT 1 FROM fin.Voucher o WHERE o.VoucherId = @VoucherId AND o.ItemLedgerId = @ItemLedgerId)))
    BEGIN SET @msg = N'Choose the purchase ledger: not a party, bank, cash or tax ledger.'; GOTO refuse; END

    -- the lines
    SELECT TOP (1) @msg = N'Line ' + CAST(x.LineNum AS NVARCHAR(5)) + N': choose an item.' FROM @i x
    WHERE NOT EXISTS (SELECT 1 FROM fin.Item t WHERE t.ItemId = x.ItemId AND t.CompanyId = @CompanyId) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Type the quantity of ' + t.Name + N'.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE x.Qty IS NULL OR x.Qty <= 0 ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Type the rate of ' + t.Name + N' (above 0).' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE x.SourceItemId IS NULL AND (x.Rate IS NULL OR x.Rate <= 0) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'The discount of ' + t.Name + N' is 0 to 100%.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE x.DiscountPct < 0 OR x.DiscountPct > 100 ORDER BY x.LineNum;
    IF @msg IS NOT NULL GOTO refuse;

    -- a line from a bill keeps the bill's item, unit, rate, discount, godown and batch
    UPDATE x SET UnitId = s.UnitId, Factor = s.Factor, Rate = s.Rate, DiscountPct = s.DiscountPct, BillId = s.VoucherId,
                 GodownId = COALESCE(x.GodownId, s.GodownId, gs.GodownId, gv.GodownId, sv.GodownId), BatchNo = s.BatchNo, ExpiryDate = s.ExpiryDate,
                 StockValue = CONVERT(DECIMAL(18,2), ROUND(x.Qty * s.Factor * s.StockValue / NULLIF((s.Qty + ISNULL(s.FreeQty, 0)) * s.Factor, 0), 2))
    FROM @i x
    JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId AND s.CompanyId = @CompanyId
    JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
    LEFT JOIN fin.VoucherItem gs ON gs.VoucherItemId = s.SourceItemId
    LEFT JOIN fin.Voucher gv ON gv.VoucherId = gs.VoucherId AND gv.VoucherTypeId = 12
    WHERE x.SourceItemId IS NOT NULL;

    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Choose a unit of ' + t.Name + N'.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE NOT (x.UnitId = t.BaseUnitId AND x.Factor = 1) AND NOT EXISTS (SELECT 1 FROM fin.ItemUnit u WHERE u.ItemId = x.ItemId AND u.UnitId = x.UnitId AND u.Factor = x.Factor)
          AND x.SourceItemId IS NULL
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
    IF @msg IS NOT NULL GOTO refuse;

    -- the old return (a change)
    DECLARE @oldNo NVARCHAR(30), @oldSeries INT, @oldType SMALLINT, @oldLocation INT, @oldStatus TINYINT, @oldRow BIGINT, @oldBy NVARCHAR(150),
            @oldAt DATETIME2(0), @ver INT;
    IF @VoucherId > 0
    BEGIN
        SELECT @oldNo = v.VoucherNo, @oldSeries = v.SeriesId, @oldType = v.VoucherTypeId, @oldLocation = v.LocationId, @oldStatus = v.Status,
               @oldRow = CONVERT(BIGINT, v.RowVer), @oldBy = u.FullName, @oldAt = ISNULL(v.ModifiedAt, v.CreatedAt), @ver = v.Version
        FROM fin.Voucher v LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
        WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;
        IF @oldNo IS NULL OR @oldType <> @type OR NOT EXISTS (SELECT 1 FROM fin.VoucherItem WHERE VoucherId = @VoucherId) SET @msg = N'Purchase return not found.';
        ELSE IF @oldLocation <> @LocationId SET @msg = N'This return belongs to another branch. Switch to that branch to change it.';
        ELSE IF @oldStatus = 3 SET @msg = N'A cancelled return cannot be changed.';
        ELSE IF @Version IS NULL OR @Version <> @oldRow
            SET @msg = N'Changed by ' + ISNULL(@oldBy, N'someone else') + N' at ' + FORMAT(@oldAt, 'HH:mm') + N'. Reload to see the latest.';
        IF @msg IS NOT NULL GOTO refuse;
        SET @SeriesId = @oldSeries;
    END

    -- the bill lines: same branch, supplier and item; not cancelled; no more than is left to return
    DECLARE @o TABLE (LineNum SMALLINT, SourceItemId INT, SrcNo NVARCHAR(30), SrcDate DATE, SrcType SMALLINT, SrcLocation INT, SrcParty INT,
                      SrcStatus TINYINT, SrcItem INT, OpenQty DECIMAL(18,4), ThisQty DECIMAL(18,4), ItemName NVARCHAR(200));
    INSERT INTO @o
    SELECT x.LineNum, x.SourceItemId, sv.VoucherNo, sv.VoucherDate, sv.VoucherTypeId, sv.LocationId, sv.PartyLedgerId, sv.Status, s.ItemId,
           s.Qty - ISNULL((SELECT SUM(c.Qty * c.Factor) FROM fin.VoucherItem c JOIN fin.Voucher cv ON cv.VoucherId = c.VoucherId AND cv.Status <> 3
                           AND cv.VoucherTypeId = 8 WHERE c.SourceItemId = s.VoucherItemId AND c.VoucherId <> @VoucherId), 0) / s.Factor,
           NULL, t.Name
    FROM @i x
    LEFT JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId AND s.CompanyId = @CompanyId
    LEFT JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
    LEFT JOIN fin.Item t ON t.ItemId = x.ItemId
    WHERE x.SourceItemId IS NOT NULL;
    UPDATE p SET ThisQty = s.Qty
    FROM @o p JOIN (SELECT x.SourceItemId, SUM(x.Qty) AS Qty FROM @i x GROUP BY x.SourceItemId) s ON s.SourceItemId = p.SourceItemId;

    SELECT TOP (1) @msg = CASE
               WHEN p.SrcNo IS NULL OR p.SrcType <> 2 OR p.SrcLocation <> @LocationId THEN N'Line ' + CAST(p.LineNum AS NVARCHAR(5)) + N': the bill line was not found in this branch.'
               WHEN p.SrcParty <> @PartyLedgerId THEN N'Line ' + CAST(p.LineNum AS NVARCHAR(5)) + N': ' + p.SrcNo + N' is of another supplier.'
               WHEN p.SrcItem <> (SELECT x.ItemId FROM @i x WHERE x.LineNum = p.LineNum) THEN N'Line ' + CAST(p.LineNum AS NVARCHAR(5)) + N': the item is not the one on ' + p.SrcNo + N'.'
               WHEN p.SrcStatus = 3 THEN p.SrcNo + N' is cancelled: nothing on it can be returned.'
               WHEN p.SrcDate > @VoucherDate THEN N'The return cannot be before ' + p.SrcNo + N' (' + FORMAT(p.SrcDate, 'dd-MM-yyyy') + N').'
               WHEN p.ThisQty > p.OpenQty THEN N'Line ' + CAST(p.LineNum AS NVARCHAR(5)) + N' returns ' + FORMAT(p.ThisQty, '0.####') + N' of ' + p.ItemName
                                               + N' but ' + p.SrcNo + N' has only ' + FORMAT(CASE WHEN p.OpenQty > 0 THEN p.OpenQty ELSE 0 END, '0.####') + N' left to return.'
           END
    FROM @o p
    WHERE p.SrcNo IS NULL OR p.SrcType <> 2 OR p.SrcLocation <> @LocationId OR p.SrcParty <> @PartyLedgerId
       OR p.SrcItem <> (SELECT x.ItemId FROM @i x WHERE x.LineNum = p.LineNum) OR p.SrcStatus = 3 OR p.SrcDate > @VoucherDate OR p.ThisQty > p.OpenQty
    ORDER BY p.LineNum;
    IF @msg IS NOT NULL GOTO refuse;

    -- the serial numbers of a bill line are ones that came in on it
    SELECT TOP (1) @msg = N'Serial number ' + LTRIM(RTRIM(js.value)) + N' of ' + t.Name + N' did not come on ' + sv.VoucherNo + N'.'
    FROM @i x
    CROSS APPLY OPENJSON(x.Serials) js
    JOIN fin.Item t ON t.ItemId = x.ItemId
    JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId
    JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
    LEFT JOIN fin.VoucherItem gs ON gs.VoucherItemId = s.SourceItemId
    LEFT JOIN fin.Voucher gv ON gv.VoucherId = gs.VoucherId
    WHERE x.SourceItemId IS NOT NULL AND t.TrackSerial = 1 AND LTRIM(RTRIM(js.value)) <> N''
      AND NOT EXISTS (SELECT 1 FROM fin.StockMove m JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId AND ms.Direction = 1
                      WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND ms.SerialNo = LTRIM(RTRIM(js.value))
                        AND ((gv.VoucherTypeId = 12 AND m.SourceId = gv.VoucherId AND m.SourceLine = gs.LineNum)
                          OR (ISNULL(gv.VoucherTypeId, 0) <> 12 AND m.SourceId = s.VoucherId AND m.SourceLine = s.LineNum)))
    ORDER BY x.LineNum;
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

    DECLARE @warnings NVARCHAR(MAX), @stockWarnings NVARCHAR(MAX);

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
    INSERT INTO @l (LedgerId, LedgerKey, DrCr, Amount) VALUES (@PartyLedgerId, NULL, 'D', @Amount);

    DECLARE @dr DECIMAL(18,2) = (SELECT ISNULL(SUM(Amount), 0) FROM @l WHERE DrCr = 'D');
    DECLARE @cr DECIMAL(18,2) = (SELECT ISNULL(SUM(Amount), 0) FROM @l WHERE DrCr = 'C');
    IF EXISTS (SELECT 1 FROM @l x WHERE x.LedgerId IS NULL OR x.DrCr NOT IN ('D', 'C') OR x.Amount < 0
                                     OR NOT EXISTS (SELECT 1 FROM fin.Ledger l WHERE l.LedgerId = x.LedgerId AND l.CompanyId = @CompanyId))
        SET @msg = N'A ledger of the posting was not found (CGST, SGST, IGST, Cess, Round Off). Check Finance › Masters › Ledgers.';
    ELSE IF @dr <> @cr SET @msg = N'Debit and credit must be equal: difference ' + FORMAT(ABS(@dr - @cr), 'N2') + N'.';
    IF @msg IS NOT NULL BEGIN ROLLBACK TRANSACTION; GOTO refuse; END

    -- the financial year of the date is made when it is the first voucher in it
    DECLARE @fyStart DATE = DATEFROMPARTS(CASE WHEN MONTH(@VoucherDate) >= 4 THEN YEAR(@VoucherDate) ELSE YEAR(@VoucherDate) - 1 END, 4, 1);
    IF NOT EXISTS (SELECT 1 FROM fin.FinancialYear WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId AND @VoucherDate BETWEEN StartDate AND EndDate)
        INSERT INTO fin.FinancialYear (CompanyId, Name, StartDate, EndDate)
        VALUES (@CompanyId, CAST(YEAR(@fyStart) AS VARCHAR(4)) + '-' + RIGHT(CAST(YEAR(@fyStart) + 1 AS VARCHAR(4)), 2), @fyStart, DATEADD(DAY, -1, DATEADD(YEAR, 1, @fyStart)));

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
                                 Amount, Status, Version, CreatedBy, CreatedAt, PartyLedgerId, PartyRefNo, PartyRefDate, GodownId, ItemLedgerId, NoteReason)
        VALUES (@CompanyId, @LocationId, @type, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @Reference, @Narration,
                @Amount, 1, 1, @UserId, @now, @PartyLedgerId, @PartyRefNo, @PartyRefDate, @GodownId, @ItemLedgerId, @NoteReason);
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
        DELETE FROM fin.BillAllocation WHERE VoucherId = @VoucherId;
        DELETE FROM fin.VoucherLedgerEntry WHERE VoucherId = @VoucherId;
        DELETE FROM fin.VoucherItem WHERE VoucherId = @VoucherId;
        SET @ver = @ver + 1;
        UPDATE fin.Voucher
        SET VoucherDate = @VoucherDate, Reference = @Reference, Narration = @Narration, Amount = @Amount, Version = @ver,
            PartyLedgerId = @PartyLedgerId, PartyRefNo = @PartyRefNo, PartyRefDate = @PartyRefDate, GodownId = @GodownId,
            ItemLedgerId = @ItemLedgerId, NoteReason = @NoteReason, ModifiedBy = @UserId, ModifiedAt = @now
        WHERE VoucherId = @VoucherId;
    END

    INSERT INTO fin.VoucherItem (VoucherId, CompanyId, LineNum, ItemId, GodownId, Qty, FreeQty, UnitId, Factor, Rate, DiscountPct, Taxable, GstRate,
                                 Cgst, Sgst, Igst, Cess, Amount, LineNote, SourceItemId, BatchNo, ExpiryDate, StockValue)
    SELECT @VoucherId, @CompanyId, x.LineNum, x.ItemId, CASE WHEN t.Kind = 1 THEN ISNULL(x.GodownId, @GodownId) END, x.Qty, 0, x.UnitId, x.Factor,
           x.Rate, x.DiscountPct, x.Taxable, ISNULL(x.GstRate, 0), x.Cgst, x.Sgst, x.Igst, x.Cess, x.Amount, x.LineNote, x.SourceItemId,
           CASE WHEN t.TrackBatch = 1 THEN x.BatchNo END, CASE WHEN t.TrackBatch = 1 AND t.TrackExpiry = 1 THEN x.ExpiryDate END,
           CASE WHEN t.Kind = 1 AND t.MaintainStock = 1 THEN x.StockValue END
    FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
    ORDER BY x.LineNum;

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

    -- bill-wise: what the supplier owes less is taken off its bills (Against ref), the rest On account
    DECLARE @partyLine SMALLINT = (SELECT TOP (1) LineNum FROM @e WHERE LedgerId = @PartyLedgerId AND DrCr = 'D' ORDER BY LineNum);
    IF ISNULL(@partyBillWise, 0) = 1 AND @partyLine IS NOT NULL
    BEGIN
        -- the open bills of the supplier at the branch (Cr), with what is pending besides this return
        DECLARE @open TABLE (AllocationId INT NULL, OpeningBillId INT NULL, Label NVARCHAR(80), Pending DECIMAL(18,2));
        INSERT INTO @open
        SELECT r.AllocationId, NULL, r.RefNo,
               r.Amount - ISNULL((SELECT SUM(x.Amount) FROM fin.BillAllocation x WITH (UPDLOCK, HOLDLOCK) WHERE x.AgainstAllocationId = r.AllocationId AND x.VoucherId <> @VoucherId), 0)
        FROM fin.BillAllocation r JOIN fin.Voucher v ON v.VoucherId = r.VoucherId
        WHERE r.CompanyId = @CompanyId AND r.LedgerId = @PartyLedgerId AND r.LocationId = @LocationId AND r.DrCr = 'C' AND r.AllocType IN (2, 3) AND v.Status <> 3;
        INSERT INTO @open
        SELECT NULL, b.OpeningBillId, b.BillNo,
               b.Amount - ISNULL((SELECT SUM(x.Amount) FROM fin.BillAllocation x WITH (UPDLOCK, HOLDLOCK) WHERE x.OpeningBillId = b.OpeningBillId AND x.VoucherId <> @VoucherId), 0)
        FROM fin.OpeningBill b
        WHERE b.CompanyId = @CompanyId AND b.LedgerId = @PartyLedgerId AND b.LocationId = @LocationId AND b.DrCr = 'C';

        IF @Allocations IS NULL
        BEGIN
            -- the bills the lines came from, in line order, each up to its pending
            DECLARE @left DECIMAL(18,2) = @Amount, @bill INT, @take DECIMAL(18,2), @target INT;
            DECLARE @bills TABLE (Ord INT IDENTITY(1,1), BillId INT);
            INSERT INTO @bills (BillId) SELECT BillId FROM @i WHERE BillId IS NOT NULL GROUP BY BillId ORDER BY MIN(LineNum);
            DECLARE @k INT = 1, @kmax INT = (SELECT COUNT(*) FROM @bills);
            WHILE @k <= @kmax AND @left > 0
            BEGIN
                SELECT @bill = BillId FROM @bills WHERE Ord = @k;
                SELECT TOP (1) @target = o.AllocationId, @take = CASE WHEN o.Pending < @left THEN o.Pending ELSE @left END
                FROM @open o JOIN fin.BillAllocation r ON r.AllocationId = o.AllocationId
                WHERE r.VoucherId = @bill AND r.AllocType = 2 AND o.Pending > 0;
                IF @target IS NOT NULL AND @take > 0
                BEGIN
                    INSERT INTO @a (AgainstAllocationId, OpeningBillId, Amount) VALUES (@target, NULL, @take);
                    SET @left = @left - @take;
                END
                SELECT @target = NULL, @take = NULL, @k = @k + 1;
            END
        END
        ELSE
        BEGIN
            SELECT TOP (1) @msg = N'Choose each bill to take it off, with an amount above 0.' FROM @a
            WHERE Amount <= 0 OR (AgainstAllocationId IS NULL AND OpeningBillId IS NULL) OR (AgainstAllocationId IS NOT NULL AND OpeningBillId IS NOT NULL);
            IF @msg IS NULL
                SELECT TOP (1) @msg = N'A bill to take it off was not found among the open bills of ' + @partyName + N'.' FROM @a a
                WHERE NOT EXISTS (SELECT 1 FROM @open o WHERE (o.AllocationId = a.AgainstAllocationId) OR (o.OpeningBillId = a.OpeningBillId));
            IF @msg IS NULL
                SELECT TOP (1) @msg = N'Bill ' + o.Label + N' has only ' + FORMAT(o.Pending, 'N2') + N' pending.'
                FROM (SELECT AgainstAllocationId, OpeningBillId, SUM(Amount) AS Amount FROM @a GROUP BY AgainstAllocationId, OpeningBillId) a
                JOIN @open o ON (o.AllocationId = a.AgainstAllocationId) OR (o.OpeningBillId = a.OpeningBillId)
                WHERE a.Amount > o.Pending;
            IF @msg IS NULL AND (SELECT SUM(Amount) FROM @a) > @Amount
                SET @msg = N'The bills taken off come to more than the return (' + FORMAT(@Amount, 'N2') + N').';
            IF @msg IS NOT NULL BEGIN ROLLBACK TRANSACTION; GOTO refuse; END
        END

        INSERT INTO fin.BillAllocation (CompanyId, LocationId, VoucherId, LineNum, LedgerId, AllocType, RefNo, RefDate, DueDate, OpeningBillId, AgainstAllocationId, DrCr, Amount)
        SELECT @CompanyId, @LocationId, @VoucherId, @partyLine, @PartyLedgerId, 1, NULL, @VoucherDate, NULL, OpeningBillId, AgainstAllocationId, 'D', SUM(Amount)
        FROM @a GROUP BY AgainstAllocationId, OpeningBillId;
        DECLARE @rest DECIMAL(18,2) = @Amount - ISNULL((SELECT SUM(Amount) FROM @a), 0);
        IF @rest > 0
            INSERT INTO fin.BillAllocation (CompanyId, LocationId, VoucherId, LineNum, LedgerId, AllocType, RefNo, RefDate, DueDate, DrCr, Amount)
            VALUES (@CompanyId, @LocationId, @VoucherId, @partyLine, @PartyLedgerId, 4, NULL, @VoucherDate, NULL, 'D', @rest);
    END

    -- the HSN summary and GST heads
    EXEC fin.sp_VoucherGst_Write @CompanyId = @CompanyId, @VoucherId = @VoucherId, @PlaceOfSupply = @PlaceOfSupply,
         @IsReverseCharge = @IsReverseCharge, @GstDocKind = NULL, @Rows = @Gst;

    -- the stock out: every line of an item that keeps stock
    DECLARE @moves NVARCHAR(MAX) = (
        SELECT x.LineNum AS [lineNo], @LocationId AS locationId, ISNULL(x.GodownId, @GodownId) AS godownId, x.ItemId AS itemId,
               x.BatchNo AS batchNo, x.ExpiryDate AS expiryDate, @VoucherDate AS [date], 0 AS qtyIn, x.Qty * x.Factor AS qtyOut,
               JSON_QUERY(x.Serials) AS serials
        FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.Kind = 1 AND t.MaintainStock = 1
        ORDER BY x.LineNum
        FOR JSON PATH);
    SET @moves = ISNULL(@moves, N'[]');
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = @moves, @Warnings = @stockWarnings OUTPUT;
    SET @warnings = @stockWarnings;

    -- a bill line goes out at the cost it came in at (bill rate + charges added to the cost); typed lines are costed later
    UPDATE m SET Rate = CONVERT(DECIMAL(18,4), x.StockValue / NULLIF(m.QtyOut, 0)), Value = x.StockValue, IsCosted = 1
    FROM fin.StockMove m JOIN @i x ON x.LineNum = m.SourceLine
    WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @VoucherId AND m.QtyOut > 0 AND x.SourceItemId IS NOT NULL AND x.StockValue IS NOT NULL;
    UPDATE b SET ValueOut = ISNULL((SELECT SUM(ISNULL(x.Value, 0)) FROM fin.StockMove x
                                    WHERE x.CompanyId = b.CompanyId AND x.LocationId = b.LocationId AND x.GodownId = b.GodownId AND x.ItemId = b.ItemId
                                      AND x.QtyOut > 0 AND YEAR(x.MoveDate) * 100 + MONTH(x.MoveDate) = b.Ym), 0)
    FROM fin.StockMonthBalance b
    WHERE b.CompanyId = @CompanyId
      AND EXISTS (SELECT 1 FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @VoucherId
                    AND m.LocationId = b.LocationId AND m.GodownId = b.GodownId AND m.ItemId = b.ItemId
                    AND YEAR(m.MoveDate) * 100 + MONTH(m.MoveDate) = b.Ym);

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, @ver, CASE WHEN @ver = 1 THEN 'C' ELSE 'U' END,
           (SELECT v.VoucherNo AS voucherNo, CONVERT(CHAR(10), v.VoucherDate, 23) AS voucherDate, p.Name AS supplier,
                   CASE v.NoteReason WHEN 1 THEN N'Goods returned' WHEN 4 THEN N'Damaged / short' WHEN 6 THEN N'Wrong item' ELSE N'Other' END AS reason,
                   v.PartyRefNo AS creditNoteNo, CONVERT(CHAR(10), v.PartyRefDate, 23) AS creditNoteDate, il.Name AS purchaseLedger,
                   v.PlaceOfSupply AS placeOfSupply, v.IsReverseCharge AS reverseCharge, v.Reference AS reference, v.Narration AS narration, v.Amount AS amount,
                   (SELECT x.LineNum AS lineNum, t.Name AS item, sv.VoucherNo AS [from], x.Qty AS qty, u.Symbol AS unit, x.Rate AS rate,
                           x.DiscountPct AS discountPct, x.Taxable AS taxable, x.GstRate AS gstRate, xg.Name AS godown, x.BatchNo AS batch, x.Amount AS amount
                    FROM fin.VoucherItem x JOIN fin.Item t ON t.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = x.UnitId
                    LEFT JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId LEFT JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
                    LEFT JOIN fin.Godown xg ON xg.GodownId = x.GodownId
                    WHERE x.VoucherId = v.VoucherId ORDER BY x.LineNum FOR JSON PATH) AS items,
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
           @VoucherId AS Id, @no AS VoucherNo, @warnings AS Warnings;
    RETURN;

refuse:
    SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   3. One purchase return: header (1), lines with the bill they came from and what is left to
      return there besides this return (2), serial numbers (3), ledger lines (4), the HSN summary (5),
      the bills it is taken off (6)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_PurchaseReturn_Get
    @CompanyId INT,
    @VoucherId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.LocationId, l.LocationName, v.VoucherTypeId, v.SeriesId, s.Name AS SeriesName, v.VoucherNo, v.VoucherDate, v.Reference, v.Narration,
           v.Amount, v.Status, CONVERT(BIGINT, v.RowVer) AS Version, v.CancelReason, v.NoteReason,
           v.PartyLedgerId, p.Name AS PartyName, p.GSTIN AS PartyGstin, v.PartyRefNo, v.PartyRefDate,
           v.GodownId, g.Name AS GodownName, v.ItemLedgerId, il.Name AS ItemLedgerName, v.PlaceOfSupply, ISNULL(v.IsReverseCharge, 0) AS IsReverseCharge,
           cu.FullName AS CreatedByName,
           CASE WHEN EXISTS (SELECT 1 FROM fin.VoucherItem x WHERE x.VoucherId = v.VoucherId) THEN 1 ELSE 0 END AS HasItems,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId
               AND EXISTS (SELECT 1 FROM fin.VoucherItem xi WHERE xi.VoucherId = x.VoucherId)
               AND (x.SeqNo < v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId < v.VoucherId)) ORDER BY x.SeqNo DESC, x.VoucherId DESC) AS PreviousId,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId
               AND EXISTS (SELECT 1 FROM fin.VoucherItem xi WHERE xi.VoucherId = x.VoucherId)
               AND (x.SeqNo > v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId > v.VoucherId)) ORDER BY x.SeqNo, x.VoucherId) AS NextId
    FROM fin.Voucher v
    JOIN fin.VoucherSeries s ON s.SeriesId = v.SeriesId
    LEFT JOIN dbo.Locations l ON l.LocationId = v.LocationId
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    LEFT JOIN fin.Ledger il ON il.LedgerId = v.ItemLedgerId
    LEFT JOIN fin.Godown g ON g.GodownId = v.GodownId
    LEFT JOIN dbo.Users cu ON cu.UserId = v.CreatedBy
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;

    -- OpenQty = what the bill line still has to return besides this return (what this line may take, in that line's unit)
    SELECT x.VoucherItemId, x.LineNum, x.ItemId, t.Name AS ItemName, t.Code AS ItemCode, t.Kind AS ItemKind, t.HsnCode, t.TrackBatch, t.TrackSerial, t.TrackExpiry,
           t.MaintainStock, x.GodownId, g.Name AS GodownName, x.Qty, x.UnitId, u.Symbol AS UnitSymbol, u.Decimals, x.Factor,
           x.Rate, x.DiscountPct, x.Taxable, x.GstRate, x.Cgst, x.Sgst, x.Igst, x.Cess, x.Amount, x.StockValue,
           x.LineNote, x.BatchNo, x.ExpiryDate, x.SourceItemId, sv.VoucherId AS SourceId, sv.VoucherNo AS SourceNo, sv.VoucherTypeId AS SourceType,
           CASE WHEN s.VoucherItemId IS NULL THEN NULL
                ELSE s.Qty - ISNULL((SELECT SUM(c.Qty * c.Factor) FROM fin.VoucherItem c JOIN fin.Voucher cv ON cv.VoucherId = c.VoucherId AND cv.Status <> 3
                                     AND cv.VoucherTypeId = 8 WHERE c.SourceItemId = s.VoucherItemId AND c.VoucherId <> x.VoucherId), 0) / s.Factor END AS OpenQty
    FROM fin.VoucherItem x
    JOIN fin.Voucher v ON v.VoucherId = x.VoucherId AND v.CompanyId = @CompanyId
    JOIN fin.Item t ON t.ItemId = x.ItemId
    JOIN fin.Unit u ON u.UnitId = x.UnitId
    LEFT JOIN fin.Godown g ON g.GodownId = x.GodownId
    LEFT JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId
    LEFT JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
    WHERE x.VoucherId = @VoucherId
    ORDER BY x.LineNum;

    SELECT m.SourceLine AS LineNum, ms.SerialNo
    FROM fin.StockMove m JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId
    WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @VoucherId
    ORDER BY m.SourceLine, ms.StockMoveSerialId;

    SELECT e.LineNum, e.LedgerId, l.Name AS LedgerName, e.DrCr, e.Amount
    FROM fin.VoucherLedgerEntry e JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
    WHERE e.VoucherId = @VoucherId AND e.CompanyId = @CompanyId
    ORDER BY e.LineNum;

    SELECT HsnCode, GstRate, CessPercent, IsReverseCharge AS ReverseCharge, Qty, Taxable, Cgst, Sgst, Igst, Cess
    FROM fin.VoucherGst WHERE VoucherId = @VoucherId AND CompanyId = @CompanyId
    ORDER BY HsnCode, GstRate;

    SELECT a.AllocType, a.AgainstAllocationId, a.OpeningBillId, COALESCE(t.RefNo, ob.BillNo) AS RefNo, tv.VoucherNo AS BillVoucherNo, a.Amount
    FROM fin.BillAllocation a
    LEFT JOIN fin.BillAllocation t ON t.AllocationId = a.AgainstAllocationId
    LEFT JOIN fin.Voucher tv ON tv.VoucherId = t.VoucherId
    LEFT JOIN fin.OpeningBill ob ON ob.OpeningBillId = a.OpeningBillId
    WHERE a.VoucherId = @VoucherId AND a.CompanyId = @CompanyId
    ORDER BY CASE a.AllocType WHEN 4 THEN 1 ELSE 0 END, a.AllocationId;
END
GO

/* -----------------------------------------------------------------------------
   4. The list of a branch, newest first; cancelled ones only with @ShowCancelled.
      Result 1: the count and total; result 2: the rows.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_PurchaseReturn_List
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
           v.Narration, ISNULL(v.IsReverseCharge, 0) AS IsReverseCharge, v.NoteReason,
           ISNULL((SELECT SUM(x.Taxable) FROM fin.VoucherItem x WHERE x.VoucherId = v.VoucherId), 0) AS Taxable,
           ISNULL((SELECT SUM(x.Cgst + x.Sgst + x.Igst + x.Cess) FROM fin.VoucherGst x WHERE x.VoucherId = v.VoucherId), 0) AS Gst,
           (SELECT STRING_AGG(o.Bill, N', ') WITHIN GROUP (ORDER BY o.Bill)
            FROM (SELECT DISTINCT ISNULL(sv.PartyRefNo, sv.VoucherNo) AS Bill FROM fin.VoucherItem x JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId
                  JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId WHERE x.VoucherId = v.VoucherId) o) AS Sources,
           CASE WHEN EXISTS (SELECT 1 FROM fin.VoucherItem x WHERE x.VoucherId = v.VoucherId AND x.SourceItemId IS NULL) THEN 1 ELSE 0 END AS HasTyped
    INTO #p
    FROM fin.Voucher v
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 8
      AND EXISTS (SELECT 1 FROM fin.VoucherItem xi WHERE xi.VoucherId = v.VoucherId)
      AND (@ShowCancelled = 1 OR v.Status <> 3)
      AND (@From IS NULL OR v.VoucherDate >= @From) AND (@To IS NULL OR v.VoucherDate <= @To)
      AND (@Search IS NULL OR v.VoucherNo LIKE @Like OR p.Name LIKE @Like OR v.PartyRefNo LIKE @Like OR v.Narration LIKE @Like OR v.Reference LIKE @Like
           OR CONVERT(NVARCHAR(30), v.Amount) LIKE @Like
           OR EXISTS (SELECT 1 FROM fin.VoucherItem x JOIN fin.Item t ON t.ItemId = x.ItemId WHERE x.VoucherId = v.VoucherId AND (t.Name LIKE @Like OR t.Code LIKE @Like))
           OR EXISTS (SELECT 1 FROM fin.VoucherItem x JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
                      WHERE x.VoucherId = v.VoucherId AND (sv.VoucherNo LIKE @Like OR sv.PartyRefNo LIKE @Like))
           OR EXISTS (SELECT 1 FROM fin.StockMove m JOIN fin.StockMoveSerial ms ON ms.StockMoveId = m.StockMoveId
                      WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = v.VoucherId AND ms.SerialNo LIKE @Like));

    SELECT COUNT(*) AS AllCount, ISNULL(SUM(CASE WHEN Status <> 3 THEN Amount END), 0) AS Total FROM #p;

    SELECT VoucherId, VoucherNo, VoucherDate, Amount, Status, PartyLedgerId, PartyName, PartyRefNo, PartyRefDate, Narration, IsReverseCharge, NoteReason,
           Taxable, Gst, Sources, HasTyped
    FROM #p
    ORDER BY VoucherDate DESC, SeqNo DESC, VoucherId DESC
    OFFSET @Skip ROWS FETCH NEXT @Take + 1 ROWS ONLY;

    DROP TABLE #p;
END
GO

/* -----------------------------------------------------------------------------
   5. Cancel a purchase return: the postings, the bill-wise lines and the stock out go (the stock
      comes back; refused when a serial number went out again since, THROW 51010).
      Result: Success, Message, Id, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_PurchaseReturn_Cancel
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

    IF @no IS NULL OR @type <> 8 OR NOT EXISTS (SELECT 1 FROM fin.VoucherItem WHERE VoucherId = @VoucherId) SET @msg = N'Purchase return not found.';
    ELSE IF @loc <> @LocationId SET @msg = N'This return belongs to another branch. Switch to that branch to cancel it.';
    ELSE IF @status = 3 SET @msg = N'This return is already cancelled.';
    ELSE IF @Reason IS NULL SET @msg = N'Type why the return is cancelled.';
    ELSE IF @Version IS NULL OR @Version <> @row
        SET @msg = N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.';
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(MAX)) AS Warnings; RETURN; END

    BEGIN TRANSACTION;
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
    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    VALUES (@CompanyId, @VoucherId, @ver, 'X', (SELECT @Reason AS reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId, @now, @Ip);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, @no + N' cancelled: its postings are taken out and the stock is back.' AS Message, @VoucherId AS Id, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   6. The returns of a bill (not cancelled): the Purchase page shows them and refuses a change or a
      cancel of the bill while there are any.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Purchase_Returns
    @CompanyId INT,
    @VoucherId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT rv.VoucherId, rv.VoucherNo, rv.VoucherDate, rv.Amount
    FROM fin.Voucher rv
    WHERE rv.CompanyId = @CompanyId AND rv.VoucherTypeId = 8 AND rv.Status <> 3
      AND EXISTS (SELECT 1 FROM fin.VoucherItem r JOIN fin.VoucherItem b ON b.VoucherItemId = r.SourceItemId
                  WHERE r.VoucherId = rv.VoucherId AND b.VoucherId = @VoucherId)
    ORDER BY rv.VoucherDate, rv.SeqNo;
END
GO

/* -----------------------------------------------------------------------------
   7. The voucher list (script 74's) without the Debit Notes with items: those are on the Purchase
      Return page
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Voucher_List
    @CompanyId     INT,
    @LocationId    INT,
    @VoucherTypeId SMALLINT,
    @From          DATE = NULL,
    @To            DATE = NULL,
    @Search        NVARCHAR(100) = NULL,
    @Cancelled     BIT = 0,
    @Skip          INT = 0,
    @Take          INT = 100
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    IF @Take NOT BETWEEN 1 AND 1000 SET @Take = 100;
    IF @Skip < 0 SET @Skip = 0;
    DECLARE @amount DECIMAL(18,2) = TRY_CAST(REPLACE(@Search, N',', N'') AS DECIMAL(18,2));

    SELECT v.VoucherId, v.VoucherDate, v.VoucherNo, v.Reference, v.Narration, v.Amount, v.Status,
           (SELECT TOP (1) l.Name FROM fin.VoucherLedgerEntry e JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
            WHERE e.VoucherId = v.VoucherId AND e.DrCr = 'D' ORDER BY e.LineNum) AS FirstDebit,
           (SELECT TOP (1) l.Name FROM fin.VoucherLedgerEntry e JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
            WHERE e.VoucherId = v.VoucherId AND e.DrCr = 'C' ORDER BY e.LineNum) AS FirstCredit,
           (SELECT COUNT(*) FROM fin.VoucherLedgerEntry e WHERE e.VoucherId = v.VoucherId) AS LineCount,
           (SELECT TOP (1) e.InstrumentType FROM fin.VoucherLedgerEntry e WHERE e.VoucherId = v.VoucherId AND e.InstrumentType IS NOT NULL ORDER BY e.LineNum) AS InstrumentType,
           (SELECT TOP (1) e.InstrumentNo FROM fin.VoucherLedgerEntry e WHERE e.VoucherId = v.VoucherId AND e.InstrumentType IS NOT NULL ORDER BY e.LineNum) AS InstrumentNo
    FROM fin.Voucher v
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = @VoucherTypeId
      AND NOT (v.VoucherTypeId IN (7, 8) AND EXISTS (SELECT 1 FROM fin.VoucherItem xi WHERE xi.VoucherId = v.VoucherId))
      AND (@Cancelled = 1 OR v.Status <> 3)
      AND (@From IS NULL OR v.VoucherDate >= @From)
      AND (@To IS NULL OR v.VoucherDate <= @To)
      AND (@Search IS NULL
           OR v.VoucherNo LIKE N'%' + @Search + N'%' OR v.Reference LIKE N'%' + @Search + N'%' OR v.Narration LIKE N'%' + @Search + N'%'
           OR (@amount IS NOT NULL AND v.Amount = @amount)
           OR EXISTS (SELECT 1 FROM fin.VoucherLedgerEntry e JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
                      WHERE e.VoucherId = v.VoucherId
                        AND (l.Name LIKE N'%' + @Search + N'%' OR e.LineNarration LIKE N'%' + @Search + N'%' OR e.InstrumentNo LIKE N'%' + @Search + N'%' OR (@amount IS NOT NULL AND e.Amount = @amount)))
           OR EXISTS (SELECT 1 FROM fin.BillAllocation a
                      LEFT JOIN fin.OpeningBill ob ON ob.OpeningBillId = a.OpeningBillId
                      LEFT JOIN fin.BillAllocation t ON t.AllocationId = a.AgainstAllocationId
                      WHERE a.VoucherId = v.VoucherId AND COALESCE(a.RefNo, ob.BillNo, t.RefNo) LIKE N'%' + @Search + N'%'))
    ORDER BY v.SeqNo DESC, v.VoucherId DESC
    OFFSET @Skip ROWS FETCH NEXT @Take + 1 ROWS ONLY;
END
GO

SET NOEXEC OFF;
GO
