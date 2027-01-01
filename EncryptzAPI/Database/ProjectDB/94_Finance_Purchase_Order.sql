/* =============================================================================
   ProjectDB (company database) · 94 · Finance: Purchase Order (item vouchers, first part)
   -----------------------------------------------------------------------------
   The order cycle PO → Goods Received (GRV) → Purchase bill → Purchase Return: each step can pick
   the open lines of the step before, and each can also be made on its own. This script starts it:
     fin.VoucherItem        NEW: the item lines of a voucher (order, GRV, bill, return …): item,
                            godown, quantity (+ free), unit, rate, discount, taxable, GST heads,
                            due date, and SourceItemId = the line of the step before it was picked
                            from. ClosedQty = quantity short-closed on an order line.
     fin.Voucher            NEW nullable columns: PartyLedgerId, PartyRefNo, PartyRefDate,
                            DueDate, GodownId, CreditDays, ApprovalRoleId, ApprovedBy / At,
                            SentBackReason, ClosedBy / At / Reason. Status 2 = Waiting for approval.
     fin.sp_Order_Save      a purchase order (type 10): header + item lines; numbered like every
                            voucher; waits for approval when Finance Settings › Approvals says so
     fin.sp_Order_Get / sp_Order_List / sp_Order_Approve / sp_Order_SendBack / sp_Order_ShortClose
     fin.sp_Order_PendingLines   the open lines of a party's orders (for the GRV and the bill)
   An order moves no stock and posts nothing; cancel is fin.sp_Voucher_Cancel (script 72).

   Runs AFTER 72 (vouchers), 86 (items) and 93 (stock engine). Run in EACH company database
   (select it first; no USE on purpose). SAFE TO RE-RUN: only adds. Nothing changes for users
   until the page is ticked in Users & Roles (MainDB 115).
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
ELSE IF OBJECT_ID('fin.Voucher') IS NULL OR OBJECT_ID('fin.Item') IS NULL OR OBJECT_ID('fin.StockMove') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no Finance vouchers, items or stock engine yet. Run scripts 72, 86 and 93 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The voucher header: party, the party's own number and date, due date, godown, approval, close
   ----------------------------------------------------------------------------- */
IF COL_LENGTH('fin.Voucher', 'PartyLedgerId') IS NULL ALTER TABLE fin.Voucher ADD PartyLedgerId INT NULL;
IF COL_LENGTH('fin.Voucher', 'PartyRefNo') IS NULL ALTER TABLE fin.Voucher ADD PartyRefNo NVARCHAR(40) NULL;
IF COL_LENGTH('fin.Voucher', 'PartyRefDate') IS NULL ALTER TABLE fin.Voucher ADD PartyRefDate DATE NULL;
IF COL_LENGTH('fin.Voucher', 'DueDate') IS NULL ALTER TABLE fin.Voucher ADD DueDate DATE NULL;
IF COL_LENGTH('fin.Voucher', 'GodownId') IS NULL ALTER TABLE fin.Voucher ADD GodownId INT NULL;
IF COL_LENGTH('fin.Voucher', 'CreditDays') IS NULL ALTER TABLE fin.Voucher ADD CreditDays SMALLINT NULL;
IF COL_LENGTH('fin.Voucher', 'ApprovalRoleId') IS NULL ALTER TABLE fin.Voucher ADD ApprovalRoleId INT NULL;
IF COL_LENGTH('fin.Voucher', 'ApprovedBy') IS NULL ALTER TABLE fin.Voucher ADD ApprovedBy INT NULL;
IF COL_LENGTH('fin.Voucher', 'ApprovedAt') IS NULL ALTER TABLE fin.Voucher ADD ApprovedAt DATETIME2(0) NULL;
IF COL_LENGTH('fin.Voucher', 'SentBackReason') IS NULL ALTER TABLE fin.Voucher ADD SentBackReason NVARCHAR(200) NULL;
IF COL_LENGTH('fin.Voucher', 'ClosedBy') IS NULL ALTER TABLE fin.Voucher ADD ClosedBy INT NULL;
IF COL_LENGTH('fin.Voucher', 'ClosedAt') IS NULL ALTER TABLE fin.Voucher ADD ClosedAt DATETIME2(0) NULL;
IF COL_LENGTH('fin.Voucher', 'ClosedReason') IS NULL ALTER TABLE fin.Voucher ADD ClosedReason NVARCHAR(200) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Voucher_Party' AND object_id = OBJECT_ID('fin.Voucher'))
    CREATE INDEX IX_fin_Voucher_Party ON fin.Voucher (CompanyId, PartyLedgerId, VoucherTypeId) INCLUDE (LocationId, VoucherDate, Status, PartyRefNo) WHERE PartyLedgerId IS NOT NULL;
GO

/* -----------------------------------------------------------------------------
   2. The item lines
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.VoucherItem') IS NULL
CREATE TABLE fin.VoucherItem
(
    VoucherItemId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_VoucherItem PRIMARY KEY,
    VoucherId     INT            NOT NULL CONSTRAINT FK_fin_VoucherItem_Voucher REFERENCES fin.Voucher (VoucherId),
    CompanyId     INT            NOT NULL,
    LineNum       SMALLINT       NOT NULL,
    ItemId        INT            NOT NULL CONSTRAINT FK_fin_VoucherItem_Item REFERENCES fin.Item (ItemId),
    GodownId      INT            NULL CONSTRAINT FK_fin_VoucherItem_Godown REFERENCES fin.Godown (GodownId),
    Qty           DECIMAL(18,4)  NOT NULL,                 -- in the line's unit
    FreeQty       DECIMAL(18,4)  NOT NULL CONSTRAINT DF_fin_VoucherItem_Free DEFAULT (0),
    UnitId        INT            NOT NULL CONSTRAINT FK_fin_VoucherItem_Unit REFERENCES fin.Unit (UnitId),
    Factor        DECIMAL(18,6)  NOT NULL CONSTRAINT DF_fin_VoucherItem_Factor DEFAULT (1),   -- 1 of the unit = Factor base units
    Rate          DECIMAL(18,4)  NOT NULL,                 -- per the line's unit
    DiscountPct   DECIMAL(5,2)   NOT NULL CONSTRAINT DF_fin_VoucherItem_Disc DEFAULT (0),
    Taxable       DECIMAL(18,2)  NOT NULL,
    GstRate       DECIMAL(5,2)   NOT NULL CONSTRAINT DF_fin_VoucherItem_GstRate DEFAULT (0),
    Cgst          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_fin_VoucherItem_Cgst DEFAULT (0),
    Sgst          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_fin_VoucherItem_Sgst DEFAULT (0),
    Igst          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_fin_VoucherItem_Igst DEFAULT (0),
    Cess          DECIMAL(18,2)  NOT NULL CONSTRAINT DF_fin_VoucherItem_Cess DEFAULT (0),
    Amount        DECIMAL(18,2)  NOT NULL,                 -- taxable + tax
    DueDate       DATE           NULL,                     -- an order line due on its own date
    LineNote      NVARCHAR(200)  NULL,
    SourceItemId  INT            NULL CONSTRAINT FK_fin_VoucherItem_Source REFERENCES fin.VoucherItem (VoucherItemId),
    ClosedQty     DECIMAL(18,4)  NOT NULL CONSTRAINT DF_fin_VoucherItem_Closed DEFAULT (0),   -- short-closed on an order line
    CONSTRAINT CK_fin_VoucherItem_Qty CHECK (Qty > 0 AND FreeQty >= 0 AND ClosedQty >= 0 AND Factor > 0),
    CONSTRAINT CK_fin_VoucherItem_Rate CHECK (Rate >= 0 AND DiscountPct BETWEEN 0 AND 100)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_VoucherItem_Voucher' AND object_id = OBJECT_ID('fin.VoucherItem'))
    CREATE INDEX IX_fin_VoucherItem_Voucher ON fin.VoucherItem (VoucherId, LineNum);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_VoucherItem_Source' AND object_id = OBJECT_ID('fin.VoucherItem'))
    CREATE INDEX IX_fin_VoucherItem_Source ON fin.VoucherItem (SourceItemId) INCLUDE (Qty, FreeQty, VoucherId) WHERE SourceItemId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_VoucherItem_Item' AND object_id = OBJECT_ID('fin.VoucherItem'))
    CREATE INDEX IX_fin_VoucherItem_Item ON fin.VoucherItem (CompanyId, ItemId) INCLUDE (VoucherId, Rate, Qty);
GO

/* -----------------------------------------------------------------------------
   3. What came of an order line: the quantity received (lines picked from it on vouchers that
      are not cancelled), in the order line's own unit
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_OrderLineReceived (@VoucherItemId INT)
RETURNS DECIMAL(18,4)
AS
BEGIN
    RETURN ISNULL((SELECT SUM(c.Qty * c.Factor / o.Factor)
                   FROM fin.VoucherItem c
                   JOIN fin.Voucher v ON v.VoucherId = c.VoucherId AND v.Status <> 3
                   JOIN fin.VoucherItem o ON o.VoucherItemId = @VoucherItemId
                   WHERE c.SourceItemId = @VoucherItemId), 0);
END
GO

/* -----------------------------------------------------------------------------
   4. Save a purchase order (type 10)
      @Items: [{ voucherItemId (0 new), itemId, godownId, qty, unitId, factor, rate, discountPct, taxable,
                 gstRate, cgst, sgst, igst, cess, amount, dueDate, lineNote }]  (the API works out the
                 taxable and the GST estimate with the GST engine)
      Result: Success, Message, Id, VoucherNo, Status
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Order_Save
    @CompanyId     INT,
    @LocationId    INT,
    @VoucherId     INT = 0,
    @Version       BIGINT = NULL,
    @VoucherTypeId SMALLINT = 10,
    @SeriesId      INT,
    @VoucherDate   DATE,
    @PeriodKey     VARCHAR(7),
    @Template      NVARCHAR(40),
    @ManualNo      NVARCHAR(30) = NULL,
    @Reference     NVARCHAR(50) = NULL,
    @Narration     NVARCHAR(500) = NULL,
    @PartyLedgerId INT,
    @PartyRefNo    NVARCHAR(40) = NULL,
    @DueDate       DATE = NULL,
    @GodownId      INT = NULL,
    @CreditDays    SMALLINT = NULL,
    @Items         NVARCHAR(MAX),
    @UserId        INT,
    @Ip            VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @Reference = NULLIF(LTRIM(RTRIM(@Reference)), N'');
    SET @Narration = NULLIF(LTRIM(RTRIM(@Narration)), N'');
    SET @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N'');
    SET @PartyRefNo = NULLIF(LTRIM(RTRIM(@PartyRefNo)), N'');
    DECLARE @msg NVARCHAR(400);

    IF @VoucherTypeId <> 10
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'This voucher type cannot be saved here.' AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS TINYINT) AS Status; RETURN; END

    DECLARE @i TABLE (LineNum SMALLINT IDENTITY(1,1), VoucherItemId INT, ItemId INT, GodownId INT, Qty DECIMAL(18,4), UnitId INT, Factor DECIMAL(18,6),
                      Rate DECIMAL(18,4), DiscountPct DECIMAL(5,2), Taxable DECIMAL(18,2), GstRate DECIMAL(5,2), Cgst DECIMAL(18,2), Sgst DECIMAL(18,2),
                      Igst DECIMAL(18,2), Cess DECIMAL(18,2), Amount DECIMAL(18,2), DueDate DATE, LineNote NVARCHAR(200));
    BEGIN TRY
        INSERT INTO @i (VoucherItemId, ItemId, GodownId, Qty, UnitId, Factor, Rate, DiscountPct, Taxable, GstRate, Cgst, Sgst, Igst, Cess, Amount, DueDate, LineNote)
        SELECT NULLIF(j.voucherItemId, 0), j.itemId, NULLIF(j.godownId, 0), j.qty, j.unitId, ISNULL(NULLIF(j.factor, 0), 1), ISNULL(j.rate, 0), ISNULL(j.discountPct, 0),
               ISNULL(j.taxable, 0), ISNULL(j.gstRate, 0), ISNULL(j.cgst, 0), ISNULL(j.sgst, 0), ISNULL(j.igst, 0), ISNULL(j.cess, 0), ISNULL(j.amount, 0),
               j.dueDate, NULLIF(LTRIM(RTRIM(j.lineNote)), N'')
        FROM OPENJSON(@Items) a
        CROSS APPLY OPENJSON(a.value) WITH (voucherItemId INT, itemId INT, godownId INT, qty DECIMAL(18,4), unitId INT, factor DECIMAL(18,6), rate DECIMAL(18,4),
                                            discountPct DECIMAL(5,2), taxable DECIMAL(18,2), gstRate DECIMAL(5,2), cgst DECIMAL(18,2), sgst DECIMAL(18,2),
                                            igst DECIMAL(18,2), cess DECIMAL(18,2), amount DECIMAL(18,2), dueDate DATE, lineNote NVARCHAR(200)) j
        ORDER BY CAST(a.[key] AS INT);
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success, N'The lines could not be read.' AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS TINYINT) AS Status; RETURN;
    END CATCH

    DECLARE @n INT = (SELECT COUNT(*) FROM @i), @name NVARCHAR(200);
    DECLARE @amount DECIMAL(18,2) = (SELECT ISNULL(SUM(Amount), 0) FROM @i);
    DECLARE @booksStart DATE = TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting
                                WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE);

    IF @VoucherDate IS NULL SET @msg = N'Enter the date.';
    ELSE IF @booksStart IS NOT NULL AND @VoucherDate < @booksStart SET @msg = N'The date is before the books start (' + FORMAT(@booksStart, 'dd-MM-yyyy') + N').';
    ELSE IF @VoucherDate > DATEADD(YEAR, 1, CAST(@now AS DATE)) SET @msg = N'The date is more than a year ahead.';
    ELSE IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId) SET @msg = N'Choose a branch.';
    ELSE IF NOT EXISTS (SELECT 1 FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
                        WHERE l.LedgerId = @PartyLedgerId AND l.CompanyId = @CompanyId AND g.LedgerKind = 1
                          AND (l.IsActive = 1 OR EXISTS (SELECT 1 FROM fin.Voucher o WHERE o.VoucherId = @VoucherId AND o.PartyLedgerId = @PartyLedgerId)))
        SET @msg = N'Choose the supplier: an active customer or supplier ledger.';
    ELSE IF @DueDate IS NULL SET @msg = N'Enter the date the goods are due.';
    ELSE IF @DueDate < @VoucherDate SET @msg = N'The due date is before the order date.';
    ELSE IF @GodownId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND CompanyId = @CompanyId AND LocationId = @LocationId)
        SET @msg = N'Choose a godown of this branch.';
    ELSE IF @CreditDays IS NOT NULL AND (@CreditDays < 0 OR @CreditDays > 365) SET @msg = N'Payment terms are 0 to 365 days.';
    ELSE IF @n = 0 SET @msg = N'Add at least one item.';
    ELSE IF @n > 200 SET @msg = N'An order has at most 200 lines.';
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS TINYINT) AS Status; RETURN; END

    SELECT TOP (1) @msg = N'Line ' + CAST(x.LineNum AS NVARCHAR(5)) + N': choose an item.' FROM @i x
    WHERE NOT EXISTS (SELECT 1 FROM fin.Item t WHERE t.ItemId = x.ItemId AND t.CompanyId = @CompanyId) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = t.Name + N' is inactive.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE t.IsActive = 0 AND NOT EXISTS (SELECT 1 FROM fin.VoucherItem o WHERE o.VoucherId = @VoucherId AND o.ItemId = x.ItemId) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Type a quantity above 0 for ' + t.Name + N'.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId WHERE x.Qty IS NULL OR x.Qty <= 0 ORDER BY x.LineNum;
    IF @msg IS NULL   -- an order line needs a rate: an order of value 0 is refused
        SELECT TOP (1) @msg = N'Type the rate of ' + t.Name + N' (above 0).' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE x.Rate IS NULL OR x.Rate <= 0 ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'The discount of ' + t.Name + N' is 0 to 100%.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE x.DiscountPct < 0 OR x.DiscountPct > 100 ORDER BY x.LineNum;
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
        SELECT TOP (1) @msg = N'The due date of ' + t.Name + N' is before the order date.' FROM @i x JOIN fin.Item t ON t.ItemId = x.ItemId
        WHERE x.DueDate < @VoucherDate ORDER BY x.LineNum;
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS TINYINT) AS Status; RETURN; END

    -- the old order (a change)
    DECLARE @oldNo NVARCHAR(30), @oldSeries INT, @oldType SMALLINT, @oldLocation INT, @oldStatus TINYINT, @oldRow BIGINT, @oldBy NVARCHAR(150),
            @oldAt DATETIME2(0), @ver INT, @oldAmount DECIMAL(18,2), @oldApproved INT, @oldClosed DATETIME2(0);
    IF @VoucherId > 0
    BEGIN
        SELECT @oldNo = v.VoucherNo, @oldSeries = v.SeriesId, @oldType = v.VoucherTypeId, @oldLocation = v.LocationId, @oldStatus = v.Status,
               @oldRow = CONVERT(BIGINT, v.RowVer), @oldBy = u.FullName, @oldAt = ISNULL(v.ModifiedAt, v.CreatedAt), @ver = v.Version,
               @oldAmount = v.Amount, @oldApproved = v.ApprovedBy, @oldClosed = v.ClosedAt
        FROM fin.Voucher v LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
        WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;
        IF @oldNo IS NULL SET @msg = N'Voucher not found.';
        ELSE IF @oldLocation <> @LocationId SET @msg = N'This order belongs to another branch. Switch to that branch to change it.';
        ELSE IF @oldType <> @VoucherTypeId SET @msg = N'The type of a saved voucher cannot change here.';
        ELSE IF @oldStatus = 3 SET @msg = N'A cancelled order cannot be changed.';
        ELSE IF @oldClosed IS NOT NULL SET @msg = N'A closed order cannot be changed.';
        ELSE IF @Version IS NULL OR @Version <> @oldRow
            SET @msg = N'Changed by ' + ISNULL(@oldBy, N'someone else') + N' at ' + FORMAT(@oldAt, 'HH:mm') + N'. Reload to see the latest.';
        IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS TINYINT) AS Status; RETURN; END
        SET @SeriesId = @oldSeries;

        -- a line kept must be one of this order; a line with goods received keeps its item and is not lowered below them, nor removed
        IF EXISTS (SELECT 1 FROM @i x WHERE x.VoucherItemId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.VoucherItem o WHERE o.VoucherItemId = x.VoucherItemId AND o.VoucherId = @VoucherId))
            SET @msg = N'A line does not belong to this order. Reload to see the latest.';
        IF @msg IS NULL
            SELECT TOP (1) @msg = t.Name + N' has goods received on this order. Change or cancel the goods received first.'
            FROM fin.VoucherItem o JOIN fin.Item t ON t.ItemId = o.ItemId
            WHERE o.VoucherId = @VoucherId AND fin.fn_OrderLineReceived(o.VoucherItemId) > 0
              AND NOT EXISTS (SELECT 1 FROM @i x WHERE x.VoucherItemId = o.VoucherItemId AND x.ItemId = o.ItemId AND x.UnitId = o.UnitId);
        IF @msg IS NULL
            SELECT TOP (1) @msg = N'The quantity of ' + t.Name + N' cannot be below what is received (' + FORMAT(fin.fn_OrderLineReceived(o.VoucherItemId), '0.####') + N').'
            FROM fin.VoucherItem o JOIN @i x ON x.VoucherItemId = o.VoucherItemId JOIN fin.Item t ON t.ItemId = o.ItemId
            WHERE x.Qty < fin.fn_OrderLineReceived(o.VoucherItemId);
        IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS TINYINT) AS Status; RETURN; END
    END

    -- approval: the rule with the highest amount up to the order value, of this branch or of every branch
    DECLARE @role INT = (SELECT TOP (1) r.ApproverRoleId FROM fin.ApprovalRule r
                         WHERE r.CompanyId = @CompanyId AND r.VoucherTypeId = @VoucherTypeId AND r.IsActive = 1 AND r.LocationId IN (0, @LocationId)
                           AND r.MinAmount <= @amount
                         ORDER BY r.MinAmount DESC, r.LocationId DESC);
    -- an approved order keeps its approval when its value does not rise and no rate goes up
    DECLARE @keep BIT = CASE WHEN @VoucherId > 0 AND @oldStatus = 1 AND (@oldApproved IS NOT NULL OR @role IS NULL) AND @amount <= @oldAmount
                              AND NOT EXISTS (SELECT 1 FROM @i x JOIN fin.VoucherItem o ON o.VoucherItemId = x.VoucherItemId WHERE x.Rate > o.Rate)
                              AND NOT EXISTS (SELECT 1 FROM @i x WHERE x.VoucherItemId IS NULL)
                             THEN 1 ELSE 0 END;
    DECLARE @status TINYINT = CASE WHEN @role IS NULL OR @keep = 1 THEN 1 ELSE 2 END;

    -- the series
    DECLARE @method TINYINT, @startNo INT, @digits TINYINT;
    SELECT @method = Method, @startNo = StartNo, @digits = Digits
    FROM fin.VoucherSeries
    WHERE SeriesId = @SeriesId AND CompanyId = @CompanyId AND VoucherTypeId = @VoucherTypeId AND LocationId = @LocationId AND (IsActive = 1 OR @VoucherId > 0);
    IF @method IS NULL SET @msg = N'Choose a number series of this branch (Finance Settings › Numbering).';
    ELSE IF @VoucherId = 0 AND @method = 3 AND @ManualNo IS NULL SET @msg = N'Type the order number: this series is numbered by hand.';
    ELSE IF @VoucherId = 0 AND @method = 1 AND @ManualNo IS NOT NULL SET @msg = N'This series numbers vouchers automatically.';
    ELSE IF @VoucherId = 0 AND @ManualNo IS NOT NULL AND EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @SeriesId AND VoucherNo = @ManualNo)
        SET @msg = N'Number ' + @ManualNo + N' is already used in this series.';
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS TINYINT) AS Status; RETURN; END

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
                       0 AS Id, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(0 AS TINYINT) AS Status;
                RETURN;
            END
        END
        INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Reference, Narration,
                                 Amount, Status, Version, CreatedBy, CreatedAt, PartyLedgerId, PartyRefNo, DueDate, GodownId, CreditDays, ApprovalRoleId)
        VALUES (@CompanyId, @LocationId, @VoucherTypeId, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @Reference, @Narration,
                @amount, @status, 1, @UserId, @now, @PartyLedgerId, @PartyRefNo, @DueDate, @GodownId, @CreditDays, CASE WHEN @status = 2 THEN @role END);
        SET @VoucherId = SCOPE_IDENTITY();
        SET @ver = 1;
    END
    ELSE
    BEGIN
        SET @ver = @ver + 1;
        UPDATE fin.Voucher
        SET VoucherDate = @VoucherDate, Reference = @Reference, Narration = @Narration, Amount = @amount, Version = @ver, Status = @status,
            PartyLedgerId = @PartyLedgerId, PartyRefNo = @PartyRefNo, DueDate = @DueDate, GodownId = @GodownId, CreditDays = @CreditDays,
            ApprovalRoleId = CASE WHEN @status = 2 THEN @role END,
            ApprovedBy = CASE WHEN @status = 2 THEN NULL ELSE ApprovedBy END, ApprovedAt = CASE WHEN @status = 2 THEN NULL ELSE ApprovedAt END,
            SentBackReason = NULL, ModifiedBy = @UserId, ModifiedAt = @now
        WHERE VoucherId = @VoucherId;
        -- the lines dropped (none has goods received: checked above)
        DELETE o FROM fin.VoucherItem o WHERE o.VoucherId = @VoucherId AND NOT EXISTS (SELECT 1 FROM @i x WHERE x.VoucherItemId = o.VoucherItemId);
    END

    -- the lines kept, then the new ones
    UPDATE o SET LineNum = x.LineNum, ItemId = x.ItemId, GodownId = x.GodownId, Qty = x.Qty, UnitId = x.UnitId, Factor = x.Factor, Rate = x.Rate,
                 DiscountPct = x.DiscountPct, Taxable = x.Taxable, GstRate = x.GstRate, Cgst = x.Cgst, Sgst = x.Sgst, Igst = x.Igst, Cess = x.Cess,
                 Amount = x.Amount, DueDate = x.DueDate, LineNote = x.LineNote
    FROM fin.VoucherItem o JOIN @i x ON x.VoucherItemId = o.VoucherItemId
    WHERE o.VoucherId = @VoucherId;
    INSERT INTO fin.VoucherItem (VoucherId, CompanyId, LineNum, ItemId, GodownId, Qty, UnitId, Factor, Rate, DiscountPct, Taxable, GstRate, Cgst, Sgst, Igst, Cess, Amount, DueDate, LineNote)
    SELECT @VoucherId, @CompanyId, LineNum, ItemId, GodownId, Qty, UnitId, Factor, Rate, DiscountPct, Taxable, GstRate, Cgst, Sgst, Igst, Cess, Amount, DueDate, LineNote
    FROM @i WHERE VoucherItemId IS NULL ORDER BY LineNum;

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, @ver, CASE WHEN @ver = 1 THEN 'C' ELSE 'U' END,
           (SELECT v.VoucherNo AS voucherNo, CONVERT(CHAR(10), v.VoucherDate, 23) AS voucherDate, p.Name AS supplier, v.PartyRefNo AS quoteRef,
                   CONVERT(CHAR(10), v.DueDate, 23) AS dueBy, g.Name AS deliverTo, v.CreditDays AS paymentDays, v.Reference AS reference,
                   v.Narration AS narration, v.Amount AS amount, CASE v.Status WHEN 2 THEN 'Waiting for approval' ELSE 'Saved' END AS status,
                   (SELECT x.LineNum AS lineNum, t.Name AS item, x.Qty AS qty, u.Symbol AS unit, x.Rate AS rate, x.DiscountPct AS discountPct,
                           x.GstRate AS gstRate, x.Amount AS amount, CONVERT(CHAR(10), x.DueDate, 23) AS dueBy
                    FROM fin.VoucherItem x JOIN fin.Item t ON t.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = x.UnitId
                    WHERE x.VoucherId = v.VoucherId ORDER BY x.LineNum FOR JSON PATH) AS items
            FROM fin.Voucher v
            LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
            LEFT JOIN fin.Godown g ON g.GodownId = v.GodownId
            WHERE v.VoucherId = @VoucherId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success,
           @no + CASE WHEN @ver = 1 THEN N' saved' ELSE N' changed' END + CASE WHEN @status = 2 THEN N': waiting for approval.' ELSE N'.' END AS Message,
           @VoucherId AS Id, @no AS VoucherNo, @status AS Status;
END
GO

/* -----------------------------------------------------------------------------
   5. The state of an order: 2 Waiting for approval, 3 Cancelled, 4 Closed (short-closed),
      5 Received, 6 Partly received, 1 Open
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_OrderState (@VoucherId INT)
RETURNS TINYINT
AS
BEGIN
    DECLARE @status TINYINT, @closed DATETIME2(0), @ordered DECIMAL(18,4), @received DECIMAL(18,4), @pending DECIMAL(18,4);
    SELECT @status = Status, @closed = ClosedAt FROM fin.Voucher WHERE VoucherId = @VoucherId;
    IF @status = 3 RETURN 3;
    IF @status = 2 RETURN 2;
    IF @closed IS NOT NULL RETURN 4;
    SELECT @ordered = SUM(o.Qty), @received = SUM(r.Received), @pending = SUM(CASE WHEN o.Qty - o.ClosedQty - r.Received > 0 THEN o.Qty - o.ClosedQty - r.Received ELSE 0 END)
    FROM fin.VoucherItem o CROSS APPLY (SELECT fin.fn_OrderLineReceived(o.VoucherItemId) AS Received) r
    WHERE o.VoucherId = @VoucherId;
    IF ISNULL(@pending, 0) = 0 AND ISNULL(@ordered, 0) > 0 RETURN 5;
    IF ISNULL(@received, 0) > 0 RETURN 6;
    RETURN 1;
END
GO

/* -----------------------------------------------------------------------------
   6. One order: header (result 1), lines with what is received and pending (result 2),
      the previous / next order of the series in the header
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Order_Get
    @CompanyId INT,
    @VoucherId INT,
    @UserId    INT = NULL              -- the caller: CanApprove = the caller has the approver role of the order
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.LocationId, l.LocationName, v.VoucherTypeId, v.SeriesId, s.Name AS SeriesName, v.VoucherNo, v.VoucherDate, v.Reference, v.Narration,
           v.Amount, v.Status, CONVERT(BIGINT, v.RowVer) AS Version, v.CancelReason,
           v.PartyLedgerId, p.Name AS PartyName, p.GSTIN AS PartyGstin, p.StateCode AS PartyState, v.PartyRefNo, v.PartyRefDate, v.DueDate,
           v.GodownId, g.Name AS GodownName, v.CreditDays, v.ApprovalRoleId, r.RoleName AS ApprovalRoleName,
           v.ApprovedBy, ua.FullName AS ApprovedByName, v.ApprovedAt, v.SentBackReason,
           v.ClosedBy, uc.FullName AS ClosedByName, v.ClosedAt, v.ClosedReason,
           cu.FullName AS CreatedByName, fin.fn_OrderState(v.VoucherId) AS State,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.Users me WHERE me.UserId = @UserId AND me.RoleId = v.ApprovalRoleId) THEN 1 ELSE 0 END AS BIT) AS CanApprove,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId
               AND (x.SeqNo < v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId < v.VoucherId)) ORDER BY x.SeqNo DESC, x.VoucherId DESC) AS PreviousId,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId
               AND (x.SeqNo > v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId > v.VoucherId)) ORDER BY x.SeqNo, x.VoucherId) AS NextId
    FROM fin.Voucher v
    JOIN fin.VoucherSeries s ON s.SeriesId = v.SeriesId
    LEFT JOIN dbo.Locations l ON l.LocationId = v.LocationId
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    LEFT JOIN fin.Godown g ON g.GodownId = v.GodownId
    LEFT JOIN dbo.Roles r ON r.RoleId = v.ApprovalRoleId
    LEFT JOIN dbo.Users ua ON ua.UserId = v.ApprovedBy
    LEFT JOIN dbo.Users uc ON uc.UserId = v.ClosedBy
    LEFT JOIN dbo.Users cu ON cu.UserId = v.CreatedBy
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;

    SELECT x.VoucherItemId, x.LineNum, x.ItemId, t.Name AS ItemName, t.Code AS ItemCode, t.HsnCode, x.GodownId, g.Name AS GodownName, x.Qty, x.FreeQty,
           x.UnitId, u.Symbol AS UnitSymbol, u.Decimals, x.Factor, x.Rate, x.DiscountPct, x.Taxable, x.GstRate, x.Cgst, x.Sgst, x.Igst, x.Cess, x.Amount,
           x.DueDate, x.LineNote, x.ClosedQty, r.Received,
           CASE WHEN x.Qty - x.ClosedQty - r.Received > 0 THEN x.Qty - x.ClosedQty - r.Received ELSE 0 END AS Pending
    FROM fin.VoucherItem x
    JOIN fin.Item t ON t.ItemId = x.ItemId
    JOIN fin.Unit u ON u.UnitId = x.UnitId
    LEFT JOIN fin.Godown g ON g.GodownId = x.GodownId
    CROSS APPLY (SELECT fin.fn_OrderLineReceived(x.VoucherItemId) AS Received) r
    JOIN fin.Voucher v ON v.VoucherId = x.VoucherId AND v.CompanyId = @CompanyId
    WHERE x.VoucherId = @VoucherId
    ORDER BY x.LineNum;
END
GO

/* -----------------------------------------------------------------------------
   7. The list of a branch: @Chip 0 Open (open + partly received + waiting), 1 Waiting for approval,
      2 Overdue, 3 Closed (received, short-closed, cancelled), 4 All. Result 1: the counts; result 2: the rows.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Order_List
    @CompanyId     INT,
    @LocationId    INT,
    @VoucherTypeId SMALLINT = 10,
    @Chip          TINYINT = 0,
    @From          DATE = NULL,
    @To            DATE = NULL,
    @Search        NVARCHAR(100) = NULL,
    @Today         DATE = NULL,
    @Skip          INT = 0,
    @Take          INT = 100
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    SET @Today = ISNULL(@Today, CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE));
    IF @Take IS NULL OR @Take < 1 OR @Take > 1000 SET @Take = 100;
    DECLARE @Like NVARCHAR(110) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    SELECT v.VoucherId, v.VoucherNo, v.SeqNo, v.VoucherDate, v.DueDate, v.Amount, v.Status, v.PartyLedgerId, p.Name AS PartyName, v.PartyRefNo, v.Narration,
           fin.fn_OrderState(v.VoucherId) AS State, q.Ordered, q.Received, q.Pending, q.NextDue
    INTO #o
    FROM fin.Voucher v
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    OUTER APPLY (SELECT SUM(x.Qty) AS Ordered, SUM(r.Received) AS Received,
                        SUM(CASE WHEN x.Qty - x.ClosedQty - r.Received > 0 THEN x.Qty - x.ClosedQty - r.Received ELSE 0 END) AS Pending,
                        MIN(CASE WHEN x.Qty - x.ClosedQty - r.Received > 0 THEN ISNULL(x.DueDate, vv.DueDate) END) AS NextDue
                 FROM fin.VoucherItem x JOIN fin.Voucher vv ON vv.VoucherId = x.VoucherId
                 CROSS APPLY (SELECT fin.fn_OrderLineReceived(x.VoucherItemId) AS Received) r
                 WHERE x.VoucherId = v.VoucherId) q
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = @VoucherTypeId
      AND (@From IS NULL OR v.VoucherDate >= @From) AND (@To IS NULL OR v.VoucherDate <= @To)
      AND (@Search IS NULL OR v.VoucherNo LIKE @Like OR p.Name LIKE @Like OR v.PartyRefNo LIKE @Like OR v.Narration LIKE @Like
           OR EXISTS (SELECT 1 FROM fin.VoucherItem x JOIN fin.Item t ON t.ItemId = x.ItemId WHERE x.VoucherId = v.VoucherId AND (t.Name LIKE @Like OR t.Code LIKE @Like)));

    SELECT SUM(CASE WHEN State IN (1, 2, 6) THEN 1 ELSE 0 END) AS OpenCount,
           SUM(CASE WHEN State = 2 THEN 1 ELSE 0 END) AS ApprovalCount,
           SUM(CASE WHEN State IN (1, 6) AND NextDue < @Today THEN 1 ELSE 0 END) AS OverdueCount,
           SUM(CASE WHEN State IN (3, 4, 5) THEN 1 ELSE 0 END) AS ClosedCount,
           COUNT(*) AS AllCount
    FROM #o;

    SELECT VoucherId, VoucherNo, VoucherDate, DueDate, Amount, Status, PartyLedgerId, PartyName, PartyRefNo, Narration, State,
           ISNULL(Ordered, 0) AS Ordered, ISNULL(Received, 0) AS Received, ISNULL(Pending, 0) AS Pending, NextDue,
           CASE WHEN State IN (1, 6) AND NextDue < @Today THEN DATEDIFF(DAY, NextDue, @Today) ELSE 0 END AS DaysLate
    FROM #o
    WHERE (@Chip = 4)
       OR (@Chip = 0 AND State IN (1, 2, 6))
       OR (@Chip = 1 AND State = 2)
       OR (@Chip = 2 AND State IN (1, 6) AND NextDue < @Today)
       OR (@Chip = 3 AND State IN (3, 4, 5))
    ORDER BY VoucherDate DESC, SeqNo DESC, VoucherId DESC
    OFFSET @Skip ROWS FETCH NEXT @Take + 1 ROWS ONLY;

    DROP TABLE #o;
END
GO

/* -----------------------------------------------------------------------------
   8. Approve / send back (the approver role of the order, or the tenant admin), short-close
      Result: Success, Message, Id
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Order_Approve
    @CompanyId  INT,
    @LocationId INT,
    @VoucherId  INT,
    @Version    BIGINT = NULL,
    @Approve    BIT = 1,                   -- 0 = send back with @Reason
    @Reason     NVARCHAR(200) = NULL,
    @UserId     INT,
    @IsOwner    BIT = 0,
    @Ip         VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Reason = NULLIF(LTRIM(RTRIM(@Reason)), N'');
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @no NVARCHAR(30), @status TINYINT, @loc INT, @row BIGINT, @ver INT, @role INT, @roleName NVARCHAR(50), @type SMALLINT, @msg NVARCHAR(300);
    SELECT @no = v.VoucherNo, @status = v.Status, @loc = v.LocationId, @row = CONVERT(BIGINT, v.RowVer), @ver = v.Version, @role = v.ApprovalRoleId,
           @roleName = r.RoleName, @type = v.VoucherTypeId
    FROM fin.Voucher v LEFT JOIN dbo.Roles r ON r.RoleId = v.ApprovalRoleId
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;

    IF @no IS NULL OR @type <> 10 SET @msg = N'Voucher not found.';
    ELSE IF @loc <> @LocationId SET @msg = N'This order belongs to another branch. Switch to that branch.';
    ELSE IF @status <> 2 SET @msg = @no + N' is not waiting for approval.';
    ELSE IF @IsOwner = 0 AND NOT EXISTS (SELECT 1 FROM dbo.Users u WHERE u.UserId = @UserId AND u.RoleId = @role)
        SET @msg = N'Only the ' + ISNULL(@roleName, N'approver') + N' role approves this order.';
    ELSE IF @Approve = 0 AND @Reason IS NULL SET @msg = N'Type why the order is sent back.';
    ELSE IF @Version IS NULL OR @Version <> @row SET @msg = N'The order was changed. Reload to see the latest.';
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id; RETURN; END

    BEGIN TRANSACTION;
    SET @ver = @ver + 1;
    IF @Approve = 1
        UPDATE fin.Voucher SET Status = 1, ApprovedBy = @UserId, ApprovedAt = @now, SentBackReason = NULL, Version = @ver WHERE VoucherId = @VoucherId;
    ELSE
        UPDATE fin.Voucher SET SentBackReason = @Reason, Version = @ver WHERE VoucherId = @VoucherId;
    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    VALUES (@CompanyId, @VoucherId, @ver, 'U',
            (SELECT CASE WHEN @Approve = 1 THEN 'Approved' ELSE 'Sent back' END AS [event], @Reason AS reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId, @now, @Ip);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, @no + CASE WHEN @Approve = 1 THEN N' approved.' ELSE N' sent back.' END AS Message, @VoucherId AS Id;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Order_ShortClose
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
    DECLARE @no NVARCHAR(30), @loc INT, @row BIGINT, @ver INT, @type SMALLINT, @msg NVARCHAR(300), @state TINYINT;
    SELECT @no = v.VoucherNo, @loc = v.LocationId, @row = CONVERT(BIGINT, v.RowVer), @ver = v.Version, @type = v.VoucherTypeId, @state = fin.fn_OrderState(v.VoucherId)
    FROM fin.Voucher v WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;

    IF @no IS NULL OR @type <> 10 SET @msg = N'Voucher not found.';
    ELSE IF @loc <> @LocationId SET @msg = N'This order belongs to another branch. Switch to that branch.';
    ELSE IF @state = 2 SET @msg = @no + N' is waiting for approval: approve or change it first.';
    ELSE IF @state NOT IN (1, 6) SET @msg = @no + N' has nothing pending to close.';
    ELSE IF @Reason IS NULL SET @msg = N'Type why the pending quantity will not come.';
    ELSE IF @Version IS NULL OR @Version <> @row SET @msg = N'The order was changed. Reload to see the latest.';
    IF @msg IS NOT NULL BEGIN SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id; RETURN; END

    BEGIN TRANSACTION;
    UPDATE x SET ClosedQty = CASE WHEN x.Qty - fin.fn_OrderLineReceived(x.VoucherItemId) > 0 THEN x.Qty - fin.fn_OrderLineReceived(x.VoucherItemId) ELSE 0 END
    FROM fin.VoucherItem x WHERE x.VoucherId = @VoucherId;
    SET @ver = @ver + 1;
    UPDATE fin.Voucher SET ClosedBy = @UserId, ClosedAt = @now, ClosedReason = @Reason, Version = @ver WHERE VoucherId = @VoucherId;
    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    VALUES (@CompanyId, @VoucherId, @ver, 'U', (SELECT 'Short-closed' AS [event], @Reason AS reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId, @now, @Ip);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, @no + N' closed: the pending quantity will not come.' AS Message, @VoucherId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   9. The open lines of the approved orders of a branch (of one party, or all): for the GRV and the bill
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Order_PendingLines
    @CompanyId     INT,
    @LocationId    INT,
    @PartyLedgerId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.VoucherNo, v.VoucherDate, v.PartyLedgerId, p.Name AS PartyName, x.VoucherItemId, x.LineNum, x.ItemId, t.Name AS ItemName,
           x.UnitId, u.Symbol AS UnitSymbol, x.Factor, x.Rate, x.DiscountPct, ISNULL(x.GodownId, v.GodownId) AS GodownId, ISNULL(x.DueDate, v.DueDate) AS DueDate,
           x.Qty, r.Received, x.Qty - x.ClosedQty - r.Received AS Pending
    FROM fin.Voucher v
    JOIN fin.VoucherItem x ON x.VoucherId = v.VoucherId
    JOIN fin.Item t ON t.ItemId = x.ItemId
    JOIN fin.Unit u ON u.UnitId = x.UnitId
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    CROSS APPLY (SELECT fin.fn_OrderLineReceived(x.VoucherItemId) AS Received) r
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 10 AND v.Status = 1 AND v.ClosedAt IS NULL
      AND (@PartyLedgerId IS NULL OR v.PartyLedgerId = @PartyLedgerId)
      AND x.Qty - x.ClosedQty - r.Received > 0
    ORDER BY v.VoucherDate, v.SeqNo, x.LineNum;
END
GO

SET NOEXEC OFF;
GO
