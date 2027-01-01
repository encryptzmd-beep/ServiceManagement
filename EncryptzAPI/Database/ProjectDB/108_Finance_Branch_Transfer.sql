/* =============================================================================
   ProjectDB · 108 · Finance › Inventory › Branch Transfer (page 43)

   Goods sent from one branch of the tenant to another (voucher type 15, series BTO) and received there (type 16, series BTI).
   The goods leave the stock of the sending branch when they are sent and enter the stock of the other one when they are received;
   in between they are "on the way": in no branch's stock, worked out from these tables. Short goods are Not sent (the sender takes
   them back, type 16 at its own branch), Lost or damaged on the way (a loss of the receiving branch) or still on the way.
   The same GSTIN: delivery challan, no GST. Another GSTIN: tax invoice. Both branches get ledger entries.

   ADDS
     fin.BranchTransfer / BranchTransferLine / BranchTransferSerial            what was sent, and at what value (does not change later)
     fin.BranchTransferReceipt / BranchTransferReceiptLine / ...ReceiptSerial  what was received, lost, not sent and taken back
     fin.fn_BranchTransferState         what became of each line up to a day
     fin.sp_BranchTransfer_Ledgers      the ledgers of the page, made the first time they are needed
     fin.sp_BranchTransfer_NewNo / _Post                                       used by the procedures below
     fin.sp_BranchTransfer_Branches / _Save / _Receive (also takes back) / _Cancel / _Get / _List / _OnTheWay
     fin.sp_StockItemLedger    again (script 106's): shows the other branch of a transfer

   Runs AFTER 107. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in
   Users & Roles (MainDB 130).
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
ELSE IF OBJECT_ID('fin.StockJournal') IS NULL OR OBJECT_ID('fin.GodownTransfer') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no stock journal yet. Run script 106 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. What was sent (kept when cancelled)
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.BranchTransfer') IS NULL
CREATE TABLE fin.BranchTransfer
(
    VoucherId    INT           NOT NULL CONSTRAINT PK_fin_BranchTransfer PRIMARY KEY CONSTRAINT FK_fin_BranchTransfer_Voucher REFERENCES fin.Voucher (VoucherId),
    CompanyId    INT           NOT NULL,
    ProjectId    INT           NOT NULL CONSTRAINT DF_fin_BranchTransfer_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId   INT           NOT NULL,                 -- the branch that sends
    ToLocationId INT           NOT NULL,                 -- the branch that receives
    FromGodownId INT           NOT NULL CONSTRAINT FK_fin_BranchTransfer_From REFERENCES fin.Godown (GodownId),
    Document     TINYINT       NOT NULL,                 -- 1 Delivery challan (same GSTIN), 2 Tax invoice (another GSTIN)
    FromGstin    VARCHAR(15)   NULL,                     -- as they were when the goods were sent
    ToGstin      VARCHAR(15)   NULL,
    FromState    CHAR(2)       NULL,
    ToState      CHAR(2)       NULL,
    VehicleNo    NVARCHAR(20)  NULL,
    Transporter  NVARCHAR(100) NULL,
    EwayBillNo   NVARCHAR(20)  NULL,
    GoodsValue   DECIMAL(18,2) NOT NULL,
    Cgst         DECIMAL(18,2) NOT NULL CONSTRAINT DF_fin_BranchTransfer_Cgst DEFAULT (0),
    Sgst         DECIMAL(18,2) NOT NULL CONSTRAINT DF_fin_BranchTransfer_Sgst DEFAULT (0),
    Igst         DECIMAL(18,2) NOT NULL CONSTRAINT DF_fin_BranchTransfer_Igst DEFAULT (0),
    Cess         DECIMAL(18,2) NOT NULL CONSTRAINT DF_fin_BranchTransfer_Cess DEFAULT (0),
    RoundOff     DECIMAL(18,2) NOT NULL CONSTRAINT DF_fin_BranchTransfer_RoundOff DEFAULT (0),
    CONSTRAINT CK_fin_BranchTransfer_Branches CHECK (LocationId <> ToLocationId),
    CONSTRAINT CK_fin_BranchTransfer_Document CHECK (Document IN (1, 2))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_BranchTransfer_To' AND object_id = OBJECT_ID('fin.BranchTransfer'))
    CREATE INDEX IX_fin_BranchTransfer_To ON fin.BranchTransfer (CompanyId, ToLocationId) INCLUDE (LocationId);
GO
IF OBJECT_ID('fin.BranchTransferLine') IS NULL
CREATE TABLE fin.BranchTransferLine
(
    BranchTransferLineId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_BranchTransferLine PRIMARY KEY,
    VoucherId    INT            NOT NULL CONSTRAINT FK_fin_BranchTransferLine_Transfer REFERENCES fin.BranchTransfer (VoucherId) ON DELETE CASCADE,
    CompanyId    INT            NOT NULL,
    LineNum      INT            NOT NULL,                -- the line of its stock movements too (fin.StockMove.SourceLine)
    ItemId       INT            NOT NULL CONSTRAINT FK_fin_BranchTransferLine_Item REFERENCES fin.Item (ItemId),
    BatchNo      NVARCHAR(40)   NULL,
    BatchKey     AS (ISNULL(BatchNo, N'')) PERSISTED,
    ExpiryDate   DATE           NULL,
    Qty          DECIMAL(18,4)  NOT NULL,                -- base unit
    Rate         DECIMAL(18,4)  NOT NULL,                -- the transfer value of one, without GST
    Value        DECIMAL(18,2)  NOT NULL,
    HsnCode      VARCHAR(8)     NULL,
    GstRate      DECIMAL(5,3)   NOT NULL CONSTRAINT DF_fin_BranchTransferLine_GstRate DEFAULT (0),
    CessPercent  DECIMAL(7,3)   NOT NULL CONSTRAINT DF_fin_BranchTransferLine_CessPercent DEFAULT (0),
    Cgst         DECIMAL(18,2)  NOT NULL CONSTRAINT DF_fin_BranchTransferLine_Cgst DEFAULT (0),
    Sgst         DECIMAL(18,2)  NOT NULL CONSTRAINT DF_fin_BranchTransferLine_Sgst DEFAULT (0),
    Igst         DECIMAL(18,2)  NOT NULL CONSTRAINT DF_fin_BranchTransferLine_Igst DEFAULT (0),
    Cess         DECIMAL(18,2)  NOT NULL CONSTRAINT DF_fin_BranchTransferLine_Cess DEFAULT (0),
    CONSTRAINT UX_fin_BranchTransferLine_Item UNIQUE (VoucherId, ItemId, BatchKey),
    CONSTRAINT CK_fin_BranchTransferLine_Qty CHECK (Qty > 0 AND Rate >= 0 AND Value >= 0)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_BranchTransferLine_Item' AND object_id = OBJECT_ID('fin.BranchTransferLine'))
    CREATE INDEX IX_fin_BranchTransferLine_Item ON fin.BranchTransferLine (ItemId);
GO
IF OBJECT_ID('fin.BranchTransferSerial') IS NULL
CREATE TABLE fin.BranchTransferSerial
(
    BranchTransferLineId INT NOT NULL CONSTRAINT FK_fin_BranchTransferSerial_Line REFERENCES fin.BranchTransferLine (BranchTransferLineId) ON DELETE CASCADE,
    SerialNo     NVARCHAR(60)   NOT NULL,
    CompanyId    INT            NOT NULL,
    CONSTRAINT PK_fin_BranchTransferSerial PRIMARY KEY (BranchTransferLineId, SerialNo)
);
GO

/* -----------------------------------------------------------------------------
   2. What became of it: one voucher for each receipt, and for each time the sender takes goods back
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.BranchTransferReceipt') IS NULL
CREATE TABLE fin.BranchTransferReceipt
(
    VoucherId    INT           NOT NULL CONSTRAINT PK_fin_BranchTransferReceipt PRIMARY KEY CONSTRAINT FK_fin_BranchTransferReceipt_Voucher REFERENCES fin.Voucher (VoucherId),
    TransferId   INT           NOT NULL CONSTRAINT FK_fin_BranchTransferReceipt_Transfer REFERENCES fin.BranchTransfer (VoucherId),
    CompanyId    INT           NOT NULL,
    ProjectId    INT           NOT NULL CONSTRAINT DF_fin_BranchTransferReceipt_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId   INT           NOT NULL,                 -- the branch whose voucher this is
    Kind         TINYINT       NOT NULL,                 -- 1 received by the other branch, 2 taken back by the sender
    GodownId     INT           NOT NULL CONSTRAINT FK_fin_BranchTransferReceipt_Godown REFERENCES fin.Godown (GodownId),
    HandledBy    NVARCHAR(100) NULL,
    RoundOff     DECIMAL(18,2) NOT NULL CONSTRAINT DF_fin_BranchTransferReceipt_RoundOff DEFAULT (0),
    CONSTRAINT CK_fin_BranchTransferReceipt_Kind CHECK (Kind IN (1, 2))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_BranchTransferReceipt_Transfer' AND object_id = OBJECT_ID('fin.BranchTransferReceipt'))
    CREATE INDEX IX_fin_BranchTransferReceipt_Transfer ON fin.BranchTransferReceipt (TransferId);
GO
IF OBJECT_ID('fin.BranchTransferReceiptLine') IS NULL
CREATE TABLE fin.BranchTransferReceiptLine
(
    VoucherId    INT           NOT NULL CONSTRAINT FK_fin_BranchTransferReceiptLine_Receipt REFERENCES fin.BranchTransferReceipt (VoucherId),
    BranchTransferLineId INT   NOT NULL CONSTRAINT FK_fin_BranchTransferReceiptLine_Line REFERENCES fin.BranchTransferLine (BranchTransferLineId),
    Outcome      TINYINT       NOT NULL,                 -- 1 Received, 2 Not sent, 3 Lost or damaged on the way, 4 Taken back
    CompanyId    INT           NOT NULL,
    Qty          DECIMAL(18,4) NOT NULL,
    Value        DECIMAL(18,2) NOT NULL,                 -- its share of the line
    Cgst         DECIMAL(18,2) NOT NULL,
    Sgst         DECIMAL(18,2) NOT NULL,
    Igst         DECIMAL(18,2) NOT NULL,
    Cess         DECIMAL(18,2) NOT NULL,
    TaxIsCost    BIT           NOT NULL,                 -- the tax is not taken as input tax: it is part of the cost, or of the loss
    CONSTRAINT PK_fin_BranchTransferReceiptLine PRIMARY KEY (VoucherId, BranchTransferLineId, Outcome),
    CONSTRAINT CK_fin_BranchTransferReceiptLine_Outcome CHECK (Outcome BETWEEN 1 AND 4 AND Qty > 0)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_BranchTransferReceiptLine_Line' AND object_id = OBJECT_ID('fin.BranchTransferReceiptLine'))
    CREATE INDEX IX_fin_BranchTransferReceiptLine_Line ON fin.BranchTransferReceiptLine (BranchTransferLineId) INCLUDE (Qty, Value);
GO
IF OBJECT_ID('fin.BranchTransferReceiptSerial') IS NULL
CREATE TABLE fin.BranchTransferReceiptSerial
(
    VoucherId    INT           NOT NULL,
    BranchTransferLineId INT   NOT NULL,
    Outcome      TINYINT       NOT NULL,
    SerialNo     NVARCHAR(60)  NOT NULL,
    CompanyId    INT           NOT NULL,
    CONSTRAINT PK_fin_BranchTransferReceiptSerial PRIMARY KEY (VoucherId, BranchTransferLineId, SerialNo),
    CONSTRAINT FK_fin_BranchTransferReceiptSerial_Line FOREIGN KEY (VoucherId, BranchTransferLineId, Outcome)
        REFERENCES fin.BranchTransferReceiptLine (VoucherId, BranchTransferLineId, Outcome)
);
GO

/* -----------------------------------------------------------------------------
   3. What became of each line of a transfer up to a day (NULL = up to now); cancelled receipts do not count
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_BranchTransferState (@TransferId INT, @On DATE)
RETURNS TABLE
AS
RETURN
    SELECT l.BranchTransferLineId, l.LineNum, l.Qty, l.Value, x.Received, x.NotSent, x.Lost, x.TakenBack, x.GoneValue,
           l.Qty - x.Received - x.NotSent - x.Lost AS OnTheWay, x.NotSent - x.TakenBack AS ToTakeBack
    FROM fin.BranchTransferLine l
    CROSS APPLY (SELECT ISNULL(SUM(CASE WHEN r.Outcome = 1 THEN r.Qty END), 0) AS Received, ISNULL(SUM(CASE WHEN r.Outcome = 2 THEN r.Qty END), 0) AS NotSent,
                        ISNULL(SUM(CASE WHEN r.Outcome = 3 THEN r.Qty END), 0) AS Lost, ISNULL(SUM(CASE WHEN r.Outcome = 4 THEN r.Qty END), 0) AS TakenBack,
                        ISNULL(SUM(CASE WHEN r.Outcome <= 3 THEN r.Value END), 0) AS GoneValue
                 FROM fin.BranchTransferReceiptLine r JOIN fin.Voucher v ON v.VoucherId = r.VoucherId AND v.Status <> 3
                 WHERE r.BranchTransferLineId = l.BranchTransferLineId AND (@On IS NULL OR v.VoucherDate <= @On)) x
    WHERE l.VoucherId = @TransferId;
GO

/* -----------------------------------------------------------------------------
   4. The ledgers: Branch Transfer Out / In, Stock Lost in Transit, and one ledger for each branch (group Branch / Divisions)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_BranchTransfer_Ledgers
    @CompanyId INT,
    @BranchA   INT,
    @BranchB   INT,
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @n TABLE (SystemKey VARCHAR(30), GroupNo INT, Name NVARCHAR(150));
    INSERT INTO @n VALUES ('BRANCH_OUT', 14, N'Branch Transfer Out'), ('BRANCH_IN', 13, N'Branch Transfer In'), ('TRANSIT_LOSS', 8, N'Stock Lost in Transit');
    INSERT INTO @n SELECT 'BRANCH_' + CONVERT(VARCHAR(12), LocationId), 1, LEFT(LocationName, 130) + N' (branch)'
    FROM dbo.Locations WHERE CompanyId = @CompanyId AND LocationId IN (@BranchA, @BranchB);
    INSERT INTO fin.Ledger (CompanyId, GroupId, Name, IsBillWise, IsSystem, SystemKey, CreatedBy)
    SELECT @CompanyId, g.GroupId,
           CASE WHEN EXISTS (SELECT 1 FROM fin.Ledger x WHERE x.CompanyId = @CompanyId AND x.Name = n.Name) THEN n.Name + N' ' + REPLACE(n.SystemKey, 'BRANCH_', '') ELSE n.Name END,
           0, 1, n.SystemKey, @UserId
    FROM @n n
    CROSS APPLY (SELECT TOP (1) a.GroupId FROM fin.AccountGroup a WHERE a.CompanyId = @CompanyId AND a.SystemNo = n.GroupNo) g
    WHERE NOT EXISTS (SELECT 1 FROM fin.Ledger l WITH (UPDLOCK, HOLDLOCK) WHERE l.CompanyId = @CompanyId AND l.SystemKey = n.SystemKey);
END
GO

/* -----------------------------------------------------------------------------
   5. The next number of a series (or the one typed); @Msg is why not. Called inside the transaction of the save.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_BranchTransfer_NewNo
    @CompanyId     INT,
    @LocationId    INT,
    @VoucherTypeId SMALLINT,
    @SeriesId      INT,
    @PeriodKey     VARCHAR(7),
    @Template      NVARCHAR(40),
    @ManualNo      NVARCHAR(30),
    @No            NVARCHAR(30) OUTPUT,
    @Seq           INT OUTPUT,
    @Msg           NVARCHAR(400) OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @method TINYINT, @startNo INT, @digits TINYINT;
    SELECT @method = Method, @startNo = StartNo, @digits = Digits
    FROM fin.VoucherSeries WHERE SeriesId = @SeriesId AND CompanyId = @CompanyId AND VoucherTypeId = @VoucherTypeId AND LocationId = @LocationId AND IsActive = 1;
    SET @Msg = CASE
        WHEN @method IS NULL THEN N'Choose a number series of this branch (Finance Settings ' + NCHAR(8250) + N' Numbering).'
        WHEN @method = 3 AND @ManualNo IS NULL THEN N'Type the number: this series is numbered by hand.'
        WHEN @method = 1 AND @ManualNo IS NOT NULL THEN N'This series numbers vouchers automatically.'
        WHEN @ManualNo IS NOT NULL AND EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @SeriesId AND VoucherNo = @ManualNo)
            THEN N'Number ' + @ManualNo + N' is already used in this series.' END;
    IF @Msg IS NOT NULL RETURN;
    IF @ManualNo IS NOT NULL
    BEGIN
        DECLARE @digitsAt INT = PATINDEX(N'%[^0-9]%', REVERSE(@ManualNo));
        SELECT @No = @ManualNo, @Seq = ISNULL(TRY_CAST(RIGHT(@ManualNo, CASE WHEN @digitsAt = 0 THEN LEN(@ManualNo) ELSE @digitsAt - 1 END) AS INT), 0);
        RETURN;
    END
    IF NOT EXISTS (SELECT 1 FROM fin.SeriesCounter WITH (UPDLOCK, HOLDLOCK) WHERE SeriesId = @SeriesId AND PeriodKey = @PeriodKey)
        INSERT INTO fin.SeriesCounter (SeriesId, PeriodKey, LastNo) VALUES (@SeriesId, @PeriodKey, @startNo - 1);
    UPDATE fin.SeriesCounter SET @Seq = LastNo = LastNo + 1 WHERE SeriesId = @SeriesId AND PeriodKey = @PeriodKey;
    SET @No = REPLACE(@Template, N'{N}', RIGHT(REPLICATE(N'0', @digits) + CAST(@Seq AS NVARCHAR(10)), CASE WHEN LEN(CAST(@Seq AS NVARCHAR(10))) > @digits THEN LEN(CAST(@Seq AS NVARCHAR(10))) ELSE @digits END));
    IF EXISTS (SELECT 1 FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId = @SeriesId AND VoucherNo = @No)
        SET @Msg = N'Number ' + @No + N' is already used in this series (typed by hand). Change the start number in Finance Settings ' + NCHAR(8250) + N' Numbering.';
END
GO

/* -----------------------------------------------------------------------------
   6. The ledger entries of a voucher: the old ones out of the month balances, the new ones in. @Ledger '[]' = none (cancelled).
      @Ledger: [{ key: system key, side: D | C, amount }]; an amount below 0 goes to the other side.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_BranchTransfer_Post
    @CompanyId  INT,
    @LocationId INT,
    @VoucherId  INT,
    @PostDate   DATE,
    @Ledger     NVARCHAR(MAX),
    @KeepLines  BIT = 0                 -- a cancelled voucher keeps the lines it had
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    UPDATE b SET Debit = b.Debit - p.Debit, Credit = b.Credit - p.Credit
    FROM fin.LedgerMonthBalance b
    JOIN (SELECT LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate) AS Ym, SUM(Debit) AS Debit, SUM(Credit) AS Credit
          FROM fin.Posting WHERE VoucherId = @VoucherId GROUP BY LocationId, LedgerId, YEAR(PostDate) * 100 + MONTH(PostDate)) p
      ON p.LocationId = b.LocationId AND p.LedgerId = b.LedgerId AND p.Ym = b.Ym AND b.CompanyId = @CompanyId;
    DELETE FROM fin.Posting WHERE VoucherId = @VoucherId;
    IF @KeepLines = 1 RETURN;
    DELETE FROM fin.VoucherLedgerEntry WHERE VoucherId = @VoucherId;

    DECLARE @l TABLE (Seq INT IDENTITY(1,1), SystemKey VARCHAR(30), LedgerId INT, DrCr CHAR(1), Amount DECIMAL(18,2));
    INSERT INTO @l (SystemKey, LedgerId, DrCr, Amount)
    SELECT j.[key], g.LedgerId, CASE WHEN j.amount < 0 THEN CASE j.side WHEN 'D' THEN 'C' ELSE 'D' END ELSE j.side END, ABS(j.amount)
    FROM OPENJSON(@Ledger) a CROSS APPLY OPENJSON(a.value) WITH ([key] VARCHAR(30), side CHAR(1), amount DECIMAL(18,2)) j
    LEFT JOIN fin.Ledger g ON g.CompanyId = @CompanyId AND g.SystemKey = j.[key]
    WHERE j.amount <> 0 ORDER BY CAST(a.[key] AS INT);

    DECLARE @msg NVARCHAR(400);
    IF EXISTS (SELECT 1 FROM @l WHERE LedgerId IS NULL)
        SET @msg = N'A ledger of the posting was not found (Branch Transfer, CGST, SGST, IGST, Cess, Round Off). Check Finance ' + NCHAR(8250) + N' Masters ' + NCHAR(8250) + N' Ledgers.';
    ELSE IF ISNULL((SELECT SUM(CASE DrCr WHEN 'D' THEN Amount ELSE -Amount END) FROM @l), 0) <> 0
        SET @msg = N'Debit and credit are not equal. Nothing was saved.';
    IF @msg IS NOT NULL THROW 51010, @msg, 1;
    IF NOT EXISTS (SELECT 1 FROM @l) RETURN;

    -- the financial year of the date is made when it is the first voucher in it
    DECLARE @fyStart DATE = DATEFROMPARTS(CASE WHEN MONTH(@PostDate) >= 4 THEN YEAR(@PostDate) ELSE YEAR(@PostDate) - 1 END, 4, 1);
    IF NOT EXISTS (SELECT 1 FROM fin.FinancialYear WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId AND @PostDate BETWEEN StartDate AND EndDate)
        INSERT INTO fin.FinancialYear (CompanyId, Name, StartDate, EndDate)
        VALUES (@CompanyId, CAST(YEAR(@fyStart) AS VARCHAR(4)) + '-' + RIGHT(CAST(YEAR(@fyStart) + 1 AS VARCHAR(4)), 2), @fyStart, DATEADD(DAY, -1, DATEADD(YEAR, 1, @fyStart)));

    INSERT INTO fin.VoucherLedgerEntry (VoucherId, CompanyId, LineNum, LedgerId, DrCr, Amount)
    SELECT @VoucherId, @CompanyId, ROW_NUMBER() OVER (ORDER BY MIN(Seq)), LedgerId, DrCr, SUM(Amount) FROM @l GROUP BY LedgerId, DrCr;
    INSERT INTO fin.Posting (CompanyId, LocationId, VoucherId, LedgerId, PostDate, Debit, Credit)
    SELECT @CompanyId, @LocationId, @VoucherId, LedgerId, @PostDate, CASE DrCr WHEN 'D' THEN Amount ELSE 0 END, CASE DrCr WHEN 'C' THEN Amount ELSE 0 END
    FROM fin.VoucherLedgerEntry WHERE VoucherId = @VoucherId ORDER BY LineNum;
    MERGE fin.LedgerMonthBalance WITH (HOLDLOCK) AS b
    USING (SELECT LedgerId, SUM(CASE DrCr WHEN 'D' THEN Amount ELSE 0 END) AS Debit, SUM(CASE DrCr WHEN 'C' THEN Amount ELSE 0 END) AS Credit FROM @l GROUP BY LedgerId) x
      ON b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.LedgerId = x.LedgerId AND b.Ym = YEAR(@PostDate) * 100 + MONTH(@PostDate)
    WHEN MATCHED THEN UPDATE SET Debit = b.Debit + x.Debit, Credit = b.Credit + x.Credit
    WHEN NOT MATCHED THEN INSERT (CompanyId, LocationId, LedgerId, Ym, Debit, Credit) VALUES (@CompanyId, @LocationId, x.LedgerId, YEAR(@PostDate) * 100 + MONTH(@PostDate), x.Debit, x.Credit);
END
GO

/* -----------------------------------------------------------------------------
   7. The branch and the ones goods can be sent to
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_BranchTransfer_Branches
    @CompanyId  INT,
    @LocationId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LocationId, l.LocationName AS Name, l.GSTIN AS Gstin, l.StateCode, l.IsActive
    FROM dbo.Locations l
    WHERE l.CompanyId = @CompanyId AND (l.IsActive = 1 OR l.LocationId = @LocationId)
    ORDER BY CASE WHEN l.LocationId = @LocationId THEN 0 ELSE 1 END, l.LocationName, l.LocationId;
END
GO

/* -----------------------------------------------------------------------------
   8. Send goods (or change what was sent, until the other branch has received something).
      The value and the tax of each line come worked out (GstEngine); what is saved does not change later.
      Result: Success, Message, VoucherId, VoucherNo, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_BranchTransfer_Save
    @CompanyId     INT,
    @LocationId    INT,
    @VoucherId     INT = 0,
    @Version       INT = NULL,
    @VoucherDate   DATE,
    @FromGodownId  INT,
    @ToLocationId  INT,
    @Document      TINYINT,
    @GstDocKind    TINYINT = NULL,
    @PlaceOfSupply CHAR(2) = NULL,
    @VehicleNo     NVARCHAR(20) = NULL,
    @Transporter   NVARCHAR(100) = NULL,
    @EwayBillNo    NVARCHAR(20) = NULL,
    @Note          NVARCHAR(200) = NULL,
    @RoundOff      DECIMAL(18,2) = 0,
    @Lines         NVARCHAR(MAX),
    @Gst           NVARCHAR(MAX) = NULL,
    @SeriesId      INT = NULL,
    @PeriodKey     VARCHAR(7) = NULL,
    @Template      NVARCHAR(40) = NULL,
    @ManualNo      NVARCHAR(30) = NULL,
    @UserId        INT,
    @Ip            VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @msg NVARCHAR(400), @warnings NVARCHAR(MAX);
    SELECT @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N''), @VoucherId = ISNULL(@VoucherId, 0), @RoundOff = ISNULL(@RoundOff, 0);

    CREATE TABLE #x (LineNum INT IDENTITY(1,1) PRIMARY KEY, ItemId INT, BatchNo NVARCHAR(40), BatchKey NVARCHAR(40), ExpiryDate DATE, Qty DECIMAL(18,4), Rate DECIMAL(18,4), Value DECIMAL(18,2),
                     HsnCode VARCHAR(8), GstRate DECIMAL(5,3), CessPercent DECIMAL(7,3), Cgst DECIMAL(18,2), Sgst DECIMAL(18,2), Igst DECIMAL(18,2), Cess DECIMAL(18,2), Serials NVARCHAR(MAX));
    CREATE TABLE #s (LineNum INT, SerialNo NVARCHAR(60));
    INSERT INTO #x (ItemId, BatchNo, BatchKey, Qty, Rate, Value, HsnCode, GstRate, CessPercent, Cgst, Sgst, Igst, Cess, Serials)
    SELECT j.itemId, NULLIF(LTRIM(RTRIM(j.batchNo)), N''), ISNULL(LTRIM(RTRIM(j.batchNo)), N''), j.qty, ISNULL(j.rate, 0), ISNULL(j.value, 0), j.hsnCode, ISNULL(j.gstRate, 0), ISNULL(j.cessPercent, 0),
           ISNULL(j.cgst, 0), ISNULL(j.sgst, 0), ISNULL(j.igst, 0), ISNULL(j.cess, 0), ISNULL(j.serials, N'[]')
    FROM OPENJSON(@Lines) a
    CROSS APPLY OPENJSON(a.value) WITH (itemId INT, batchNo NVARCHAR(40), qty DECIMAL(18,4), rate DECIMAL(18,4), value DECIMAL(18,2), hsnCode VARCHAR(8), gstRate DECIMAL(5,3), cessPercent DECIMAL(7,3),
                                        cgst DECIMAL(18,2), sgst DECIMAL(18,2), igst DECIMAL(18,2), cess DECIMAL(18,2), serials NVARCHAR(MAX) AS JSON) j
    ORDER BY CAST(a.[key] AS INT);
    UPDATE x SET BatchNo = NULL, BatchKey = N'' FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE i.TrackBatch = 0;
    INSERT INTO #s (LineNum, SerialNo)
    SELECT x.LineNum, LTRIM(RTRIM(f.value)) FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId AND i.TrackSerial = 1 CROSS APPLY OPENJSON(x.Serials) f WHERE LTRIM(RTRIM(f.value)) <> N'';
    DECLARE @goods DECIMAL(18,2), @cgst DECIMAL(18,2), @sgst DECIMAL(18,2), @igst DECIMAL(18,2), @cess DECIMAL(18,2);
    SELECT @goods = ISNULL(SUM(Value), 0), @cgst = ISNULL(SUM(Cgst), 0), @sgst = ISNULL(SUM(Sgst), 0), @igst = ISNULL(SUM(Igst), 0), @cess = ISNULL(SUM(Cess), 0) FROM #x;
    DECLARE @total DECIMAL(18,2) = @goods + @cgst + @sgst + @igst + @cess + @RoundOff;

    BEGIN TRANSACTION;
    -- nobody else moves stock, sends or receives between here and the end
    DECLARE @res NVARCHAR(60) = N'fin.Stock.' + CONVERT(NVARCHAR(12), @CompanyId), @got INT;
    EXEC @got = sp_getapplock @Resource = @res, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
    IF @got < 0 THROW 51010, N'Stock is being saved by someone else. Try again.', 1;

    /* the saved copy */
    DECLARE @status TINYINT, @ver INT, @by NVARCHAR(150), @at DATETIME2(0), @no NVARCHAR(30), @seq INT, @oldDate DATE, @oldFrom INT, @first BIT = CASE WHEN @VoucherId = 0 THEN 1 ELSE 0 END;
    IF @VoucherId > 0
    BEGIN
        SELECT @status = v.Status, @ver = v.Version, @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt), @no = v.VoucherNo, @oldDate = v.VoucherDate, @oldFrom = t.FromGodownId
        FROM fin.Voucher v WITH (UPDLOCK, HOLDLOCK) JOIN fin.BranchTransfer t ON t.VoucherId = v.VoucherId LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
        WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 15;
        SET @msg = CASE WHEN @status IS NULL THEN N'Transfer not found in this branch.'
                        WHEN @status = 3 THEN N'A cancelled transfer cannot be changed.' END;
        IF @msg IS NULL
            SELECT TOP (1) @msg = l.LocationName + N' has received these goods. Cancel its receipt ' + v.VoucherNo + N' first.'
            FROM fin.BranchTransferReceipt r JOIN fin.Voucher v ON v.VoucherId = r.VoucherId AND v.Status <> 3 JOIN dbo.Locations l ON l.LocationId = r.LocationId
            WHERE r.TransferId = @VoucherId AND r.Kind = 1 ORDER BY v.VoucherId DESC;
        IF @msg IS NULL AND (@Version IS NULL OR @Version <> @ver)
            SET @msg = N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.';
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
            WHEN @VoucherDate > CAST(@now AS DATE) THEN N'Goods cannot be sent on a future date.'
            WHEN NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId) THEN N'Choose a branch.'
            WHEN @ToLocationId = @LocationId THEN N'Choose another branch. Goods move inside a branch with Godown Transfer.'
            WHEN NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @ToLocationId AND CompanyId = @CompanyId AND IsActive = 1) THEN N'Choose the branch the goods go to.'
            WHEN NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @FromGodownId AND CompanyId = @CompanyId AND LocationId = @LocationId AND (IsActive = 1 OR GodownId = @oldFrom)) THEN N'Choose the godown the goods leave.'
            WHEN EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @FromGodownId AND Kind IN (5, 9)) THEN N'Goods are sent from a godown of the branch, not from In transit or a job worker.'
            WHEN ISNULL(@Document, 0) NOT IN (1, 2) THEN N'The document could not be decided.'
            WHEN @Document = 1 AND @total <> @goods THEN N'A delivery challan has no tax.'
            WHEN NOT EXISTS (SELECT 1 FROM #x) THEN N'Add at least one item to send.'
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
                                   WHEN x.Rate < 0 OR x.Value < 0 THEN N'The value of ' + i.Name + N' is 0 or more.'
                                   WHEN i.TrackBatch = 1 AND x.BatchNo IS NULL THEN N'Choose the batch of ' + i.Name + N'.'
                                   WHEN x.Qty <> ROUND(x.Qty, u.Decimals) THEN N'The quantity of ' + i.Name + N' has too many decimals (' + u.Symbol + N' takes ' + CAST(u.Decimals AS NVARCHAR(2)) + N').'
                                   ELSE N'Tick one serial number for each piece of ' + i.Name + N'.' END
        FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
        WHERE ISNULL(x.Qty, 0) <= 0 OR x.Rate < 0 OR x.Value < 0 OR (i.TrackBatch = 1 AND x.BatchNo IS NULL) OR x.Qty <> ROUND(x.Qty, u.Decimals)
           OR (i.TrackSerial = 1 AND x.Qty <> (SELECT COUNT(DISTINCT s.SerialNo) FROM #s s WHERE s.LineNum = x.LineNum))
        ORDER BY x.LineNum;
    IF @msg IS NULL AND @first = 1
        EXEC fin.sp_BranchTransfer_NewNo @CompanyId, @LocationId, 15, @SeriesId, @PeriodKey, @Template, @ManualNo, @no OUTPUT, @seq OUTPUT, @msg OUTPUT;
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END

    EXEC fin.sp_BranchTransfer_Ledgers @CompanyId, @LocationId, @ToLocationId, @UserId;
    DECLARE @partyKey VARCHAR(30) = 'BRANCH_' + CONVERT(VARCHAR(12), @ToLocationId);
    DECLARE @party INT = (SELECT LedgerId FROM fin.Ledger WHERE CompanyId = @CompanyId AND SystemKey = @partyKey);
    -- the expiry of the batch as it is in stock
    UPDATE x SET ExpiryDate = (SELECT MAX(m.ExpiryDate) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.ItemId = x.ItemId AND m.BatchKey = x.BatchKey)
    FROM #x x WHERE x.BatchKey <> N'';

    IF @first = 1
    BEGIN
        SET @ver = 1;
        INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Reference, Narration, Amount, Status, Version, CreatedBy, CreatedAt, PartyLedgerId, GodownId)
        VALUES (@CompanyId, @LocationId, 15, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @VehicleNo, @Note, @total, 1, 1, @UserId, @now, @party, @FromGodownId);
        SET @VoucherId = SCOPE_IDENTITY();
        INSERT INTO fin.BranchTransfer (VoucherId, CompanyId, LocationId, ToLocationId, FromGodownId, Document, GoodsValue) VALUES (@VoucherId, @CompanyId, @LocationId, @ToLocationId, @FromGodownId, @Document, 0);
    END
    ELSE
    BEGIN
        SET @ver = @ver + 1;
        UPDATE fin.Voucher SET VoucherDate = @VoucherDate, Reference = @VehicleNo, Narration = @Note, Amount = @total, PartyLedgerId = @party, GodownId = @FromGodownId, Version = @ver, ModifiedBy = @UserId, ModifiedAt = @now
        WHERE VoucherId = @VoucherId;
        -- what cancelled receipts said of the old lines goes with them; their numbers and reasons stay
        DELETE s FROM fin.BranchTransferReceiptSerial s JOIN fin.BranchTransferReceipt r ON r.VoucherId = s.VoucherId WHERE r.TransferId = @VoucherId;
        DELETE s FROM fin.BranchTransferReceiptLine s JOIN fin.BranchTransferReceipt r ON r.VoucherId = s.VoucherId WHERE r.TransferId = @VoucherId;
        DELETE FROM fin.BranchTransferLine WHERE VoucherId = @VoucherId;
    END
    UPDATE t SET ToLocationId = @ToLocationId, FromGodownId = @FromGodownId, Document = @Document, FromGstin = a.GSTIN, ToGstin = b.GSTIN, FromState = a.StateCode, ToState = b.StateCode,
                 VehicleNo = @VehicleNo, Transporter = @Transporter, EwayBillNo = @EwayBillNo, GoodsValue = @goods, Cgst = @cgst, Sgst = @sgst, Igst = @igst, Cess = @cess, RoundOff = @RoundOff
    FROM fin.BranchTransfer t JOIN dbo.Locations a ON a.LocationId = @LocationId JOIN dbo.Locations b ON b.LocationId = @ToLocationId
    WHERE t.VoucherId = @VoucherId;
    INSERT INTO fin.BranchTransferLine (VoucherId, CompanyId, LineNum, ItemId, BatchNo, ExpiryDate, Qty, Rate, Value, HsnCode, GstRate, CessPercent, Cgst, Sgst, Igst, Cess)
    SELECT @VoucherId, @CompanyId, x.LineNum, x.ItemId, x.BatchNo, x.ExpiryDate, x.Qty, x.Rate, x.Value, ISNULL(NULLIF(x.HsnCode, ''), LEFT(i.HsnCode, 8)), x.GstRate, x.CessPercent, x.Cgst, x.Sgst, x.Igst, x.Cess
    FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId ORDER BY x.LineNum;
    INSERT INTO fin.BranchTransferSerial (BranchTransferLineId, SerialNo, CompanyId)
    SELECT DISTINCT l.BranchTransferLineId, s.SerialNo, @CompanyId FROM #s s JOIN fin.BranchTransferLine l ON l.VoucherId = @VoucherId AND l.LineNum = s.LineNum;

    /* the ledger entries, the GST, and the goods out of the godown */
    DECLARE @ledger NVARCHAR(MAX) = (SELECT e.[key], e.side, e.amount FROM (VALUES (1, @partyKey, 'D', @total), (2, 'BRANCH_OUT', 'C', @goods), (3, 'CGST', 'C', @cgst), (4, 'SGST', 'C', @sgst),
                                     (5, 'IGST', 'C', @igst), (6, 'CESS', 'C', @cess), (7, 'ROUND_OFF', 'C', @RoundOff)) e (n, [key], side, amount) ORDER BY e.n FOR JSON PATH);
    EXEC fin.sp_BranchTransfer_Post @CompanyId, @LocationId, @VoucherId, @VoucherDate, @ledger;
    EXEC fin.sp_VoucherGst_Write @CompanyId = @CompanyId, @VoucherId = @VoucherId, @PlaceOfSupply = @PlaceOfSupply, @IsReverseCharge = 0, @GstDocKind = @GstDocKind, @Rows = @Gst;
    DECLARE @moves NVARCHAR(MAX) = (
        SELECT x.LineNum AS [lineNo], @LocationId AS locationId, @FromGodownId AS godownId, x.ItemId AS itemId, x.BatchNo AS batchNo, x.ExpiryDate AS expiryDate, @VoucherDate AS [date],
               0 AS qtyIn, x.Qty AS qtyOut, JSON_QUERY(x.Serials) AS serials
        FROM #x x ORDER BY x.LineNum FOR JSON PATH);
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = @moves, @Warnings = @warnings OUTPUT;

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, @ver, CASE WHEN @first = 1 THEN 'C' ELSE 'U' END,
           (SELECT @no AS voucherNo, CONVERT(CHAR(10), @VoucherDate, 23) AS voucherDate, (SELECT Name FROM fin.Godown WHERE GodownId = @FromGodownId) AS fromGodown,
                   (SELECT LocationName FROM dbo.Locations WHERE LocationId = @ToLocationId) AS toBranch, CASE @Document WHEN 1 THEN N'Delivery challan' ELSE N'Tax invoice' END AS document,
                   @VehicleNo AS vehicle, @Transporter AS transporter, @EwayBillNo AS ewayBill, @Note AS narration,
                   (SELECT x.LineNum AS lineNum, i.Name AS item, x.BatchNo AS batch, x.Qty AS qty, u.Symbol AS unit,
                           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM #s s WHERE s.LineNum = x.LineNum) AS serials
                    FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId ORDER BY x.LineNum FOR JSON PATH) AS items
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, @no + CASE WHEN @first = 1 THEN N' saved: the goods are on the way to ' ELSE N' changed: the goods are on the way to ' END
           + (SELECT LocationName FROM dbo.Locations WHERE LocationId = @ToLocationId) + N'.' AS Message, @VoucherId AS VoucherId, @no AS VoucherNo, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   9. Receive (@Kind 1, at the branch the goods go to) or take back what was not sent (@Kind 2, at the branch that sent them).
      @Lines (receive): [{ lineNum, received, notSent, lost, receivedSerials, notSentSerials, lostSerials }]; what is not named stays
      on the way. Take back: everything that waits to be taken back.
      Result: Success, Message, VoucherId, VoucherNo, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_BranchTransfer_Receive
    @CompanyId   INT,
    @LocationId  INT,
    @TransferId  INT,
    @Version     INT = NULL,             -- of the transfer the person has open
    @Kind        TINYINT = 1,
    @VoucherDate DATE,
    @GodownId    INT,
    @HandledBy   NVARCHAR(100) = NULL,
    @Note        NVARCHAR(200) = NULL,
    @Lines       NVARCHAR(MAX) = NULL,
    @SeriesId    INT = NULL,
    @PeriodKey   VARCHAR(7) = NULL,
    @Template    NVARCHAR(40) = NULL,
    @ManualNo    NVARCHAR(30) = NULL,
    @UserId      INT,
    @Ip          VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @msg NVARCHAR(400), @warnings NVARCHAR(MAX);
    SET @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N'');

    CREATE TABLE #r (LineId INT, LineNum INT, Outcome TINYINT, ItemId INT, Qty DECIMAL(18,4), Value DECIMAL(18,2), Cgst DECIMAL(18,2), Sgst DECIMAL(18,2), Igst DECIMAL(18,2), Cess DECIMAL(18,2), TaxIsCost BIT);
    CREATE TABLE #s (LineId INT, Outcome TINYINT, SerialNo NVARCHAR(60));

    BEGIN TRANSACTION;
    DECLARE @res NVARCHAR(60) = N'fin.Stock.' + CONVERT(NVARCHAR(12), @CompanyId), @got INT;
    EXEC @got = sp_getapplock @Resource = @res, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
    IF @got < 0 THROW 51010, N'Stock is being saved by someone else. Try again.', 1;

    DECLARE @status TINYINT, @ver INT, @by NVARCHAR(150), @at DATETIME2(0), @sentNo NVARCHAR(30), @sentOn DATE, @from INT, @to INT, @doc TINYINT, @docRound DECIMAL(18,2);
    SELECT @status = v.Status, @ver = v.Version, @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt), @sentNo = v.VoucherNo, @sentOn = v.VoucherDate, @from = t.LocationId, @to = t.ToLocationId,
           @doc = t.Document, @docRound = t.RoundOff
    FROM fin.BranchTransfer t JOIN fin.Voucher v WITH (UPDLOCK, HOLDLOCK) ON v.VoucherId = t.VoucherId LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
    WHERE t.VoucherId = @TransferId AND t.CompanyId = @CompanyId AND @LocationId = CASE @Kind WHEN 1 THEN t.ToLocationId ELSE t.LocationId END;

    DECLARE @booksStart DATE = TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting
                                WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE);
    DECLARE @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId);
    DECLARE @saidOn DATE = (SELECT MAX(v.VoucherDate) FROM fin.BranchTransferReceipt r JOIN fin.Voucher v ON v.VoucherId = r.VoucherId AND v.Status <> 3
                            WHERE @Kind = 2 AND r.TransferId = @TransferId AND EXISTS (SELECT 1 FROM fin.BranchTransferReceiptLine l WHERE l.VoucherId = r.VoucherId AND l.Outcome = 2));
    SET @msg = CASE
        WHEN @status IS NULL THEN CASE @Kind WHEN 1 THEN N'These goods are not coming to this branch.' ELSE N'Transfer not found in this branch.' END
        WHEN @status = 3 THEN @sentNo + N' is cancelled.'
        WHEN @Version IS NULL OR @Version <> @ver THEN N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.'
        WHEN @VoucherDate IS NULL THEN N'Enter the date.'
        WHEN @VoucherDate < @sentOn THEN CASE @Kind WHEN 1 THEN N'Received on' ELSE N'The date' END + N' cannot be before ' + FORMAT(@sentOn, 'dd-MM-yyyy') + N', the day the goods were sent.'
        WHEN @VoucherDate < @saidOn THEN N'The date cannot be before ' + FORMAT(@saidOn, 'dd-MM-yyyy') + N', the day the other branch said the goods were not sent.'
        WHEN @VoucherDate > CAST(@now AS DATE) THEN CASE @Kind WHEN 1 THEN N'Goods cannot be received on a future date.' ELSE N'Goods cannot be taken back on a future date.' END
        WHEN @booksStart IS NOT NULL AND @VoucherDate < @booksStart THEN N'The date is before the books start (' + FORMAT(@booksStart, 'dd-MM-yyyy') + N').'
        WHEN @VoucherDate <= @lock THEN N'Books are locked up to ' + FORMAT(@lock, 'dd-MM-yyyy') + N'. Choose a later date, or reopen the books for correction.'
        WHEN NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND CompanyId = @CompanyId AND LocationId = @LocationId AND IsActive = 1 AND Kind NOT IN (5, 9)) THEN N'Choose the godown the goods go into.'
    END;

    IF @msg IS NULL AND @Kind = 1
    BEGIN
        DECLARE @j TABLE (LineNum INT, Outcome TINYINT, Qty DECIMAL(18,4), Serials NVARCHAR(MAX));
        INSERT INTO @j (LineNum, Outcome, Qty, Serials)
        SELECT j.lineNum, o.Outcome, o.Qty, o.Serials
        FROM OPENJSON(ISNULL(@Lines, N'[]')) WITH (lineNum INT, received DECIMAL(18,4), notSent DECIMAL(18,4), lost DECIMAL(18,4),
             receivedSerials NVARCHAR(MAX) AS JSON, notSentSerials NVARCHAR(MAX) AS JSON, lostSerials NVARCHAR(MAX) AS JSON) j
        CROSS APPLY (VALUES (1, ISNULL(j.received, 0), j.receivedSerials), (2, ISNULL(j.notSent, 0), j.notSentSerials), (3, ISNULL(j.lost, 0), j.lostSerials)) o (Outcome, Qty, Serials);

        IF EXISTS (SELECT 1 FROM @j j WHERE NOT EXISTS (SELECT 1 FROM fin.BranchTransferLine l WHERE l.VoucherId = @TransferId AND l.LineNum = j.LineNum)) OR EXISTS (SELECT 1 FROM @j GROUP BY LineNum, Outcome HAVING COUNT(*) > 1)
            SET @msg = N'The lines do not match the transfer. Reload to see the latest.';
        ELSE IF EXISTS (SELECT 1 FROM @j WHERE Qty < 0) SET @msg = N'A quantity cannot be below 0.';
        ELSE IF NOT EXISTS (SELECT 1 FROM @j WHERE Qty > 0) SET @msg = N'Type what was received.';
        IF @msg IS NULL
            SELECT TOP (1) @msg = CASE WHEN x.Qty > s.OnTheWay THEN N'More than was sent cannot be received: ' + FORMAT(s.OnTheWay, '0.####') + N' ' + u.Symbol + N' of ' + i.Name + N' is on the way.'
                                       ELSE N'The quantity of ' + i.Name + N' has too many decimals (' + u.Symbol + N' takes ' + CAST(u.Decimals AS NVARCHAR(2)) + N').' END
            FROM (SELECT LineNum, SUM(Qty) AS Qty FROM @j GROUP BY LineNum) x
            JOIN fin.fn_BranchTransferState(@TransferId, NULL) s ON s.LineNum = x.LineNum
            JOIN fin.BranchTransferLine l ON l.BranchTransferLineId = s.BranchTransferLineId JOIN fin.Item i ON i.ItemId = l.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
            WHERE x.Qty > s.OnTheWay OR EXISTS (SELECT 1 FROM @j j WHERE j.LineNum = x.LineNum AND j.Qty <> ROUND(j.Qty, u.Decimals))
            ORDER BY x.LineNum;

        INSERT INTO #r (LineId, LineNum, Outcome, ItemId, Qty)
        SELECT l.BranchTransferLineId, j.LineNum, j.Outcome, l.ItemId, j.Qty FROM @j j JOIN fin.BranchTransferLine l ON l.VoucherId = @TransferId AND l.LineNum = j.LineNum WHERE j.Qty > 0;
        INSERT INTO #s (LineId, Outcome, SerialNo)
        SELECT DISTINCT r.LineId, r.Outcome, LTRIM(RTRIM(f.value)) FROM #r r JOIN fin.Item i ON i.ItemId = r.ItemId AND i.TrackSerial = 1 JOIN @j j ON j.LineNum = r.LineNum AND j.Outcome = r.Outcome
        CROSS APPLY OPENJSON(ISNULL(j.Serials, N'[]')) f WHERE LTRIM(RTRIM(f.value)) <> N'';
        IF @msg IS NULL
            SELECT TOP (1) @msg = N'Serial number ' + s.SerialNo + N' is not on the way with ' + @sentNo + N'.' FROM #s s
            WHERE NOT EXISTS (SELECT 1 FROM fin.BranchTransferSerial b WHERE b.BranchTransferLineId = s.LineId AND b.SerialNo = s.SerialNo)
               OR EXISTS (SELECT 1 FROM fin.BranchTransferReceiptSerial b JOIN fin.Voucher v ON v.VoucherId = b.VoucherId AND v.Status <> 3 WHERE b.BranchTransferLineId = s.LineId AND b.SerialNo = s.SerialNo)
               OR EXISTS (SELECT 1 FROM #s o WHERE o.LineId = s.LineId AND o.SerialNo = s.SerialNo AND o.Outcome <> s.Outcome)
            ORDER BY s.SerialNo;
        IF @msg IS NULL
            SELECT TOP (1) @msg = N'Tick one serial number for each piece of ' + i.Name + N'.' FROM #r r JOIN fin.Item i ON i.ItemId = r.ItemId AND i.TrackSerial = 1
            WHERE r.Qty <> (SELECT COUNT(*) FROM #s s WHERE s.LineId = r.LineId AND s.Outcome = r.Outcome) ORDER BY r.LineNum;

        -- the share of the value and the tax of the line; the last of a line takes what is left of it to the paisa
        IF @msg IS NULL
        BEGIN
            ;WITH g AS (SELECT l.BranchTransferLineId AS LineId, l.Qty, l.Value, l.Cgst, l.Sgst, l.Igst, l.Cess, s.OnTheWay,
                               l.Value - s.GoneValue AS LeftValue, l.Cgst - p.Cgst AS LeftCgst, l.Sgst - p.Sgst AS LeftSgst, l.Igst - p.Igst AS LeftIgst, l.Cess - p.Cess AS LeftCess
                        FROM fin.BranchTransferLine l JOIN fin.fn_BranchTransferState(@TransferId, NULL) s ON s.BranchTransferLineId = l.BranchTransferLineId
                        CROSS APPLY (SELECT ISNULL(SUM(r.Cgst), 0) AS Cgst, ISNULL(SUM(r.Sgst), 0) AS Sgst, ISNULL(SUM(r.Igst), 0) AS Igst, ISNULL(SUM(r.Cess), 0) AS Cess
                                     FROM fin.BranchTransferReceiptLine r JOIN fin.Voucher v ON v.VoucherId = r.VoucherId AND v.Status <> 3 WHERE r.BranchTransferLineId = l.BranchTransferLineId AND r.Outcome <= 3) p
                        WHERE l.VoucherId = @TransferId),
            c AS (SELECT r.LineId, r.Outcome, r.Qty, SUM(r.Qty) OVER (PARTITION BY r.LineId ORDER BY r.Outcome ROWS UNBOUNDED PRECEDING) AS Upto FROM #r r),
            a AS (SELECT c.LineId, c.Outcome, k.Kind, k.Amount, k.LeftAmount, g.Qty AS LineQty, g.OnTheWay, c.Upto, c.Upto - c.Qty AS Before
                  FROM c JOIN g ON g.LineId = c.LineId CROSS APPLY (VALUES (1, g.Value, g.LeftValue), (2, g.Cgst, g.LeftCgst), (3, g.Sgst, g.LeftSgst), (4, g.Igst, g.LeftIgst), (5, g.Cess, g.LeftCess)) k (Kind, Amount, LeftAmount)),
            b AS (SELECT LineId, Outcome, Kind,
                         CASE WHEN Upto >= OnTheWay OR ROUND(Amount * Upto / LineQty, 2) > LeftAmount THEN LeftAmount ELSE ROUND(Amount * Upto / LineQty, 2) END
                       - CASE WHEN ROUND(Amount * Before / LineQty, 2) > LeftAmount THEN LeftAmount ELSE ROUND(Amount * Before / LineQty, 2) END AS Share
                  FROM a)
            UPDATE r SET Value = x.V, Cgst = x.C, Sgst = x.S, Igst = x.I, Cess = x.E,
                         TaxIsCost = CASE WHEN r.Outcome = 3 OR (r.Outcome = 1 AND (i.ItcType = 3 OR ISNULL(b2.GstRegType, 1) NOT IN (1, 5))) THEN 1 ELSE 0 END
            FROM #r r JOIN fin.Item i ON i.ItemId = r.ItemId JOIN dbo.Locations b2 ON b2.LocationId = @LocationId
            JOIN (SELECT LineId, Outcome, SUM(CASE Kind WHEN 1 THEN Share END) AS V, SUM(CASE Kind WHEN 2 THEN Share END) AS C, SUM(CASE Kind WHEN 3 THEN Share END) AS S,
                         SUM(CASE Kind WHEN 4 THEN Share END) AS I, SUM(CASE Kind WHEN 5 THEN Share END) AS E FROM b GROUP BY LineId, Outcome) x ON x.LineId = r.LineId AND x.Outcome = r.Outcome;
        END
    END
    ELSE IF @msg IS NULL
    BEGIN
        INSERT INTO #r (LineId, LineNum, Outcome, ItemId, Qty, Value, Cgst, Sgst, Igst, Cess, TaxIsCost)
        SELECT l.BranchTransferLineId, l.LineNum, 4, l.ItemId, SUM(p.Way * r.Qty), SUM(p.Way * r.Value), SUM(p.Way * r.Cgst), SUM(p.Way * r.Sgst), SUM(p.Way * r.Igst), SUM(p.Way * r.Cess), 0
        FROM fin.BranchTransferLine l JOIN fin.BranchTransferReceiptLine r ON r.BranchTransferLineId = l.BranchTransferLineId AND r.Outcome IN (2, 4)
        JOIN fin.Voucher v ON v.VoucherId = r.VoucherId AND v.Status <> 3
        CROSS APPLY (SELECT CASE r.Outcome WHEN 2 THEN 1 ELSE -1 END AS Way) p
        WHERE l.VoucherId = @TransferId GROUP BY l.BranchTransferLineId, l.LineNum, l.ItemId HAVING SUM(p.Way * r.Qty) > 0;
        INSERT INTO #s (LineId, Outcome, SerialNo)
        SELECT s.BranchTransferLineId, 4, s.SerialNo FROM fin.BranchTransferReceiptSerial s JOIN #r r ON r.LineId = s.BranchTransferLineId JOIN fin.Voucher v ON v.VoucherId = s.VoucherId AND v.Status <> 3
        WHERE s.Outcome IN (2, 4) GROUP BY s.BranchTransferLineId, s.SerialNo HAVING SUM(CASE s.Outcome WHEN 2 THEN 1 ELSE -1 END) > 0;
        IF NOT EXISTS (SELECT 1 FROM #r) SET @msg = N'Nothing waits to be taken back.';
    END

    DECLARE @no NVARCHAR(30), @seq INT;
    IF @msg IS NULL
        EXEC fin.sp_BranchTransfer_NewNo @CompanyId, @LocationId, 16, @SeriesId, @PeriodKey, @Template, @ManualNo, @no OUTPUT, @seq OUTPUT, @msg OUTPUT;
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END

    /* the round off of the invoice: with the receipt that leaves nothing on the way; with the take back when nothing was sent at all */
    DECLARE @open DECIMAL(18,4), @kept DECIMAL(18,4), @round DECIMAL(18,2) = 0;
    SELECT @open = SUM(s.OnTheWay), @kept = SUM(s.Received + s.Lost) FROM fin.fn_BranchTransferState(@TransferId, NULL) s;
    IF @Kind = 1 AND @open = (SELECT SUM(Qty) FROM #r) AND @kept + ISNULL((SELECT SUM(Qty) FROM #r WHERE Outcome IN (1, 3)), 0) > 0 SET @round = @docRound;
    IF @Kind = 2 AND @open = 0 AND @kept = 0 AND NOT EXISTS (SELECT 1 FROM fin.fn_BranchTransferState(@TransferId, NULL) s WHERE s.TakenBack > 0) SET @round = @docRound;

    EXEC fin.sp_BranchTransfer_Ledgers @CompanyId, @from, @to, @UserId;
    DECLARE @partyKey VARCHAR(30) = 'BRANCH_' + CONVERT(VARCHAR(12), CASE @Kind WHEN 1 THEN @from ELSE @to END);
    DECLARE @party INT = (SELECT LedgerId FROM fin.Ledger WHERE CompanyId = @CompanyId AND SystemKey = @partyKey);
    DECLARE @in DECIMAL(18,2), @lost DECIMAL(18,2), @c DECIMAL(18,2), @s DECIMAL(18,2), @i DECIMAL(18,2), @e DECIMAL(18,2);
    SELECT @in = ISNULL(SUM(CASE WHEN Outcome IN (1, 4) THEN Value + CASE WHEN TaxIsCost = 1 THEN Cgst + Sgst + Igst + Cess ELSE 0 END END), 0),
           @lost = ISNULL(SUM(CASE WHEN Outcome = 3 THEN Value + Cgst + Sgst + Igst + Cess END), 0),
           @c = ISNULL(SUM(CASE WHEN Outcome IN (1, 4) AND TaxIsCost = 0 THEN Cgst END), 0), @s = ISNULL(SUM(CASE WHEN Outcome IN (1, 4) AND TaxIsCost = 0 THEN Sgst END), 0),
           @i = ISNULL(SUM(CASE WHEN Outcome IN (1, 4) AND TaxIsCost = 0 THEN Igst END), 0), @e = ISNULL(SUM(CASE WHEN Outcome IN (1, 4) AND TaxIsCost = 0 THEN Cess END), 0)
    FROM #r;
    DECLARE @total DECIMAL(18,2) = @in + @lost + @c + @s + @i + @e + @round;

    DECLARE @VoucherId INT;
    INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Reference, Narration, Amount, Status, Version, CreatedBy, CreatedAt, PartyLedgerId, GodownId, LinkedVoucherId)
    VALUES (@CompanyId, @LocationId, 16, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @sentNo, @Note, @total, 1, 1, @UserId, @now, @party, @GodownId, @TransferId);
    SET @VoucherId = SCOPE_IDENTITY();
    INSERT INTO fin.BranchTransferReceipt (VoucherId, TransferId, CompanyId, LocationId, Kind, GodownId, HandledBy, RoundOff) VALUES (@VoucherId, @TransferId, @CompanyId, @LocationId, @Kind, @GodownId, @HandledBy, @round);
    INSERT INTO fin.BranchTransferReceiptLine (VoucherId, BranchTransferLineId, Outcome, CompanyId, Qty, Value, Cgst, Sgst, Igst, Cess, TaxIsCost)
    SELECT @VoucherId, LineId, Outcome, @CompanyId, Qty, Value, Cgst, Sgst, Igst, Cess, TaxIsCost FROM #r;
    INSERT INTO fin.BranchTransferReceiptSerial (VoucherId, BranchTransferLineId, Outcome, SerialNo, CompanyId) SELECT @VoucherId, LineId, Outcome, SerialNo, @CompanyId FROM #s;

    DECLARE @ledger NVARCHAR(MAX) = (SELECT x.[key], x.side, x.amount FROM (VALUES (1, CASE @Kind WHEN 1 THEN 'BRANCH_IN' ELSE 'BRANCH_OUT' END, 'D', @in), (2, 'CGST', 'D', @c), (3, 'SGST', 'D', @s), (4, 'IGST', 'D', @i),
                                     (5, 'CESS', 'D', @e), (6, 'TRANSIT_LOSS', 'D', @lost), (7, 'ROUND_OFF', 'D', @round), (8, @partyKey, 'C', @total)) x (n, [key], side, amount) ORDER BY x.n FOR JSON PATH);
    EXEC fin.sp_BranchTransfer_Post @CompanyId, @LocationId, @VoucherId, @VoucherDate, @ledger;
    IF @doc = 2
    BEGIN
        DECLARE @gst NVARCHAR(MAX) = (SELECT l.HsnCode AS hsnCode, l.GstRate AS gstRate, l.CessPercent AS cessPercent, SUM(r.Qty) AS qty, SUM(r.Value) AS taxable, SUM(r.Cgst) AS cgst, SUM(r.Sgst) AS sgst, SUM(r.Igst) AS igst, SUM(r.Cess) AS cess
                                      FROM #r r JOIN fin.BranchTransferLine l ON l.BranchTransferLineId = r.LineId WHERE r.Outcome IN (1, 4) AND r.TaxIsCost = 0
                                      GROUP BY l.HsnCode, l.GstRate, l.CessPercent FOR JSON PATH);
        DECLARE @pos CHAR(2) = (SELECT PlaceOfSupply FROM fin.Voucher WHERE VoucherId = @TransferId);
        EXEC fin.sp_VoucherGst_Write @CompanyId = @CompanyId, @VoucherId = @VoucherId, @PlaceOfSupply = @pos, @IsReverseCharge = 0, @GstDocKind = NULL, @Rows = @gst;
    END

    /* the goods into the godown: received at the transfer value, taken back at what they cost when they left */
    CREATE TABLE #v (LineNum INT, Value DECIMAL(18,2), Qty DECIMAL(18,4));
    INSERT INTO #v (LineNum, Qty, Value)
    SELECT r.LineNum, r.Qty, CASE @Kind WHEN 1 THEN r.Value + CASE WHEN r.TaxIsCost = 1 THEN r.Cgst + r.Sgst + r.Igst + r.Cess ELSE 0 END
                                        ELSE ROUND(ISNULL((SELECT SUM(m.Value) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @TransferId AND m.SourceLine = r.LineNum), l.Value) * r.Qty / l.Qty, 2) END
    FROM #r r JOIN fin.BranchTransferLine l ON l.BranchTransferLineId = r.LineId WHERE r.Outcome IN (1, 4);
    DECLARE @moves NVARCHAR(MAX) = (
        SELECT r.LineNum AS [lineNo], @LocationId AS locationId, @GodownId AS godownId, r.ItemId AS itemId, l.BatchNo AS batchNo, l.ExpiryDate AS expiryDate, @VoucherDate AS [date],
               r.Qty AS qtyIn, 0 AS qtyOut, CONVERT(DECIMAL(18,4), v.Value / r.Qty) AS rate,
               JSON_QUERY(ISNULL((SELECT N'[' + STRING_AGG(CONVERT(NVARCHAR(MAX), N'"' + STRING_ESCAPE(s.SerialNo, 'json') + N'"'), N',') + N']' FROM #s s WHERE s.LineId = r.LineId AND s.Outcome = r.Outcome), N'[]')) AS serials
        FROM #r r JOIN fin.BranchTransferLine l ON l.BranchTransferLineId = r.LineId JOIN #v v ON v.LineNum = r.LineNum
        WHERE r.Outcome IN (1, 4) ORDER BY r.LineNum FOR JSON PATH);
    SET @moves = ISNULL(@moves, N'[]');
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = @moves, @Warnings = @warnings OUTPUT;
    -- to the paisa what was posted: a rate has four decimals only
    UPDATE b SET ValueIn = b.ValueIn + d.Diff
    FROM fin.StockMonthBalance b
    JOIN (SELECT m.LocationId, m.GodownId, m.ItemId, SUM(v.Value - m.Value) AS Diff FROM fin.StockMove m JOIN #v v ON v.LineNum = m.SourceLine
          WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @VoucherId GROUP BY m.LocationId, m.GodownId, m.ItemId) d ON d.LocationId = b.LocationId AND d.GodownId = b.GodownId AND d.ItemId = b.ItemId
    WHERE b.CompanyId = @CompanyId AND b.Ym = YEAR(@VoucherDate) * 100 + MONTH(@VoucherDate) AND d.Diff <> 0;
    UPDATE m SET Value = v.Value FROM fin.StockMove m JOIN #v v ON v.LineNum = m.SourceLine WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = @VoucherId AND m.Value <> v.Value;

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, 1, 'C',
           (SELECT @no AS voucherNo, CONVERT(CHAR(10), @VoucherDate, 23) AS voucherDate, @sentNo AS transfer, (SELECT Name FROM fin.Godown WHERE GodownId = @GodownId) AS toGodown, @HandledBy AS handledBy, @Note AS narration,
                   (SELECT r.LineNum AS lineNum, i.Name AS item, CASE r.Outcome WHEN 1 THEN N'Received' WHEN 2 THEN N'Not sent' WHEN 3 THEN N'Lost or damaged on the way' ELSE N'Taken back' END AS outcome, r.Qty AS qty, u.Symbol AS unit,
                           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM #s s WHERE s.LineId = r.LineId AND s.Outcome = r.Outcome) AS serials
                    FROM #r r JOIN fin.Item i ON i.ItemId = r.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId ORDER BY r.LineNum, r.Outcome FOR JSON PATH) AS items
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success,
           @no + CASE WHEN @Kind = 2 THEN N' saved: the goods are back in ' + (SELECT Name FROM fin.Godown WHERE GodownId = @GodownId) + N'.'
                      WHEN @moves = N'[]' THEN N' saved: nothing came into the stock.'
                      ELSE N' saved: the goods are in ' + (SELECT Name FROM fin.Godown WHERE GodownId = @GodownId) + N'.' END AS Message,
           @VoucherId AS VoucherId, @no AS VoucherNo, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   10. Cancel a transfer (nothing received), a receipt, or a take back, in the branch it belongs to; the number stays.
       Result: Success, Message, VoucherId, VoucherNo, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_BranchTransfer_Cancel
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
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @status TINYINT, @no NVARCHAR(30), @ver INT, @on DATE, @msg NVARCHAR(400), @warnings NVARCHAR(MAX), @by NVARCHAR(150), @at DATETIME2(0),
            @kind TINYINT, @transfer INT, @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId);

    BEGIN TRANSACTION;
    DECLARE @res NVARCHAR(60) = N'fin.Stock.' + CONVERT(NVARCHAR(12), @CompanyId), @got INT;
    EXEC @got = sp_getapplock @Resource = @res, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
    IF @got < 0 THROW 51010, N'Stock is being saved by someone else. Try again.', 1;
    SELECT @status = v.Status, @no = v.VoucherNo, @ver = v.Version, @on = v.VoucherDate, @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt),
           @kind = ISNULL(r.Kind, 0), @transfer = ISNULL(r.TransferId, t.VoucherId)
    FROM fin.Voucher v WITH (UPDLOCK, HOLDLOCK) LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
    LEFT JOIN fin.BranchTransfer t ON t.VoucherId = v.VoucherId LEFT JOIN fin.BranchTransferReceipt r ON r.VoucherId = v.VoucherId
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId IN (15, 16);
    SET @msg = CASE WHEN @status IS NULL THEN N'Transfer not found in this branch.'
                    WHEN @status = 3 THEN @no + N' is already cancelled.'
                    WHEN @Reason IS NULL THEN N'Type why ' + @no + N' is cancelled.'
                    WHEN @on <= @lock THEN N'Books are locked up to ' + FORMAT(@lock, 'dd-MM-yyyy') + N'. Reopen the books for correction.' END;
    IF @msg IS NULL AND @kind = 0
        SELECT TOP (1) @msg = l.LocationName + N' has received these goods. Cancel its receipt ' + v.VoucherNo + N' first.'
        FROM fin.BranchTransferReceipt r JOIN fin.Voucher v ON v.VoucherId = r.VoucherId AND v.Status <> 3 JOIN dbo.Locations l ON l.LocationId = r.LocationId
        WHERE r.TransferId = @VoucherId AND r.Kind = 1 ORDER BY v.VoucherId DESC;
    IF @msg IS NULL AND @kind = 1 AND EXISTS (SELECT 1 FROM fin.BranchTransferReceiptLine x JOIN fin.fn_BranchTransferState(@transfer, NULL) s ON s.BranchTransferLineId = x.BranchTransferLineId
                                              WHERE x.VoucherId = @VoucherId AND x.Outcome = 2 AND s.NotSent - x.Qty < s.TakenBack)
        SELECT TOP (1) @msg = l.LocationName + N' has taken back what was not sent. Cancel its ' + v.VoucherNo + N' first.'
        FROM fin.BranchTransferReceipt r JOIN fin.Voucher v ON v.VoucherId = r.VoucherId AND v.Status <> 3 JOIN dbo.Locations l ON l.LocationId = r.LocationId
        WHERE r.TransferId = @transfer AND r.Kind = 2 ORDER BY v.VoucherId DESC;
    IF @msg IS NULL AND (@Version IS NULL OR @Version <> @ver)
        SET @msg = N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.';
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = N'[]', @Warnings = @warnings OUTPUT;
    EXEC fin.sp_BranchTransfer_Post @CompanyId = @CompanyId, @LocationId = @LocationId, @VoucherId = @VoucherId, @PostDate = @on, @Ledger = N'[]', @KeepLines = 1;
    SET @ver = @ver + 1;
    UPDATE fin.Voucher SET Status = 3, CancelReason = @Reason, CancelledBy = @UserId, CancelledAt = @now, Version = @ver, ModifiedBy = @UserId, ModifiedAt = @now WHERE VoucherId = @VoucherId;
    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    VALUES (@CompanyId, @VoucherId, @ver, 'X', (SELECT @Reason AS reason FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), @UserId, @now, @Ip);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, @no + CASE @kind WHEN 0 THEN N' cancelled: the goods are back in the stock.' WHEN 1 THEN N' cancelled: the goods are on the way again.' ELSE N' cancelled: the goods wait to be taken back again.' END AS Message,
           @VoucherId AS VoucherId, @no AS VoucherNo, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   11. One transfer with what became of it, for the branch that sent it and the one it goes to.
       Results: header, lines, serial numbers, receipts, lines of the receipts, ledger entries (of the caller's branch only)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_BranchTransfer_Get
    @CompanyId  INT,
    @LocationId INT,
    @VoucherId  INT                      -- the transfer, or one of its receipts
AS
BEGIN
    SET NOCOUNT ON;
    SET @VoucherId = ISNULL((SELECT TransferId FROM fin.BranchTransferReceipt WHERE VoucherId = @VoucherId AND CompanyId = @CompanyId), @VoucherId);
    IF NOT EXISTS (SELECT 1 FROM fin.BranchTransfer WHERE VoucherId = @VoucherId AND CompanyId = @CompanyId AND @LocationId IN (LocationId, ToLocationId)) SET @VoucherId = 0;

    SELECT v.VoucherId, v.VoucherNo, v.SeriesId, v.VoucherDate, t.LocationId AS FromLocationId, a.LocationName AS FromBranch, t.ToLocationId, b.LocationName AS ToBranch, t.FromGodownId, g.Name AS FromGodown,
           CONVERT(INT, t.Document) AS Document, CONVERT(INT, v.GstDocKind) AS GstDocKind, t.FromGstin, t.ToGstin, t.FromState, t.ToState, v.PlaceOfSupply, t.VehicleNo, t.Transporter, t.EwayBillNo, v.Narration AS Note,
           t.GoodsValue, t.Cgst, t.Sgst, t.Igst, t.Cess, t.RoundOff, v.Amount AS Total, CONVERT(INT, v.Status) AS Status, v.CancelReason, v.Version, u.FullName AS UserName, v.CreatedAt AS At,
           COALESCE(b.InvoiceAddress, b.Address) AS ToAddress,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x
            WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId AND (x.SeqNo < v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId < v.VoucherId))
              AND EXISTS (SELECT 1 FROM fin.BranchTransfer y WHERE y.VoucherId = x.VoucherId AND @LocationId IN (y.LocationId, y.ToLocationId)) ORDER BY x.SeqNo DESC, x.VoucherId DESC) AS PreviousId,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x
            WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId AND (x.SeqNo > v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId > v.VoucherId))
              AND EXISTS (SELECT 1 FROM fin.BranchTransfer y WHERE y.VoucherId = x.VoucherId AND @LocationId IN (y.LocationId, y.ToLocationId)) ORDER BY x.SeqNo, x.VoucherId) AS NextId
    FROM fin.BranchTransfer t
    JOIN fin.Voucher v ON v.VoucherId = t.VoucherId
    JOIN dbo.Locations a ON a.LocationId = t.LocationId
    JOIN dbo.Locations b ON b.LocationId = t.ToLocationId
    JOIN fin.Godown g ON g.GodownId = t.FromGodownId
    LEFT JOIN dbo.Users u ON u.UserId = v.CreatedBy
    WHERE t.VoucherId = @VoucherId;

    SELECT l.LineNum, l.ItemId, i.Name AS ItemName, i.Code AS ItemCode, i.Barcode, un.Symbol AS UnitSymbol, CONVERT(INT, un.Decimals) AS Decimals, i.TrackBatch, i.TrackSerial, i.TrackExpiry, l.BatchNo, l.ExpiryDate,
           l.Qty, l.Rate, l.Value, l.HsnCode, l.GstRate, l.Cgst, l.Sgst, l.Igst, l.Cess, s.Received, s.NotSent, s.Lost, s.TakenBack, s.OnTheWay
    FROM fin.BranchTransferLine l
    JOIN fin.fn_BranchTransferState(@VoucherId, NULL) s ON s.BranchTransferLineId = l.BranchTransferLineId
    JOIN fin.Item i ON i.ItemId = l.ItemId JOIN fin.Unit un ON un.UnitId = i.BaseUnitId
    ORDER BY l.LineNum;

    -- Outcome 0 = on the way
    SELECT l.LineNum, s.SerialNo, CONVERT(INT, ISNULL(x.Outcome, 0)) AS Outcome
    FROM fin.BranchTransferSerial s JOIN fin.BranchTransferLine l ON l.BranchTransferLineId = s.BranchTransferLineId
    OUTER APPLY (SELECT MAX(r.Outcome) AS Outcome FROM fin.BranchTransferReceiptSerial r JOIN fin.Voucher v ON v.VoucherId = r.VoucherId AND v.Status <> 3
                 WHERE r.BranchTransferLineId = s.BranchTransferLineId AND r.SerialNo = s.SerialNo) x
    WHERE l.VoucherId = @VoucherId ORDER BY l.LineNum, s.SerialNo;

    SELECT v.VoucherId, v.VoucherNo, v.VoucherDate, CONVERT(INT, r.Kind) AS Kind, r.LocationId, l.LocationName AS Branch, g.Name AS Godown, r.HandledBy, v.Narration AS Note, r.RoundOff, v.Amount AS Total,
           CONVERT(INT, v.Status) AS Status, v.CancelReason, v.Version, u.FullName AS UserName, v.CreatedAt AS At
    FROM fin.BranchTransferReceipt r JOIN fin.Voucher v ON v.VoucherId = r.VoucherId JOIN dbo.Locations l ON l.LocationId = r.LocationId JOIN fin.Godown g ON g.GodownId = r.GodownId
    LEFT JOIN dbo.Users u ON u.UserId = v.CreatedBy
    WHERE r.TransferId = @VoucherId ORDER BY v.VoucherId;

    SELECT x.VoucherId, l.LineNum, CONVERT(INT, x.Outcome) AS Outcome, x.Qty, x.Value, x.Cgst, x.Sgst, x.Igst, x.Cess,
           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM fin.BranchTransferReceiptSerial s
            WHERE s.VoucherId = x.VoucherId AND s.BranchTransferLineId = x.BranchTransferLineId AND s.Outcome = x.Outcome) AS Serials
    FROM fin.BranchTransferReceipt r JOIN fin.BranchTransferReceiptLine x ON x.VoucherId = r.VoucherId JOIN fin.BranchTransferLine l ON l.BranchTransferLineId = x.BranchTransferLineId
    WHERE r.TransferId = @VoucherId ORDER BY x.VoucherId, l.LineNum, x.Outcome;

    SELECT v.VoucherId, v.VoucherNo, e.LedgerId, g.Name AS Ledger, ag.Name AS GroupName, e.DrCr, e.Amount
    FROM fin.Voucher v JOIN fin.VoucherLedgerEntry e ON e.VoucherId = v.VoucherId JOIN fin.Ledger g ON g.LedgerId = e.LedgerId JOIN fin.AccountGroup ag ON ag.GroupId = g.GroupId
    WHERE v.LocationId = @LocationId AND v.Status <> 3 AND (v.VoucherId = @VoucherId OR v.VoucherId IN (SELECT r.VoucherId FROM fin.BranchTransferReceipt r WHERE r.TransferId = @VoucherId))
    ORDER BY v.VoucherId, e.LineNum;
END
GO

/* -----------------------------------------------------------------------------
   12. The transfers a branch sent (@Side 1) or that come to it (2), the newest first.
       @State: 1 on the way, 2 to take back, 3 everything received.   Result 2: how many wait to be received here.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_BranchTransfer_List
    @CompanyId     INT,
    @LocationId    INT,
    @Side          TINYINT = 1,
    @OtherId       INT = NULL,
    @State         TINYINT = NULL,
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

    SELECT v.VoucherId, v.VoucherNo, v.VoucherDate, o.LocationName AS OtherBranch, CONVERT(INT, t.Document) AS Document, CONVERT(INT, v.GstDocKind) AS GstDocKind, t.VehicleNo, t.EwayBillNo, v.Narration AS Note,
           CONVERT(INT, v.Status) AS Status, u.FullName AS UserName, x.Lines, x.FirstItem, t.GoodsValue AS Value, t.Cgst + t.Sgst + t.Igst + t.Cess AS Gst, s.Qty, s.OnTheWay, s.ToTakeBack
    FROM fin.BranchTransfer t
    JOIN fin.Voucher v ON v.VoucherId = t.VoucherId
    JOIN dbo.Locations o ON o.LocationId = CASE @Side WHEN 1 THEN t.ToLocationId ELSE t.LocationId END
    LEFT JOIN dbo.Users u ON u.UserId = v.CreatedBy
    OUTER APPLY (SELECT COUNT(*) AS Lines, MAX(CASE WHEN l.LineNum = 1 THEN i.Name END) AS FirstItem FROM fin.BranchTransferLine l JOIN fin.Item i ON i.ItemId = l.ItemId WHERE l.VoucherId = v.VoucherId) x
    CROSS APPLY (SELECT SUM(y.Qty) AS Qty, SUM(y.OnTheWay) AS OnTheWay, SUM(y.ToTakeBack) AS ToTakeBack FROM fin.fn_BranchTransferState(t.VoucherId, NULL) y) s
    WHERE t.CompanyId = @CompanyId AND ((@Side = 1 AND t.LocationId = @LocationId) OR (@Side = 2 AND t.ToLocationId = @LocationId))
      AND (@ShowCancelled = 1 OR v.Status <> 3)
      AND (@OtherId IS NULL OR o.LocationId = @OtherId)
      AND (@State IS NULL OR (v.Status <> 3 AND ((@State = 1 AND s.OnTheWay > 0) OR (@State = 2 AND s.ToTakeBack > 0) OR (@State = 3 AND s.OnTheWay = 0 AND (s.ToTakeBack = 0 OR @Side = 2)))))
      AND (@From IS NULL OR v.VoucherDate >= @From) AND (@To IS NULL OR v.VoucherDate <= @To)
      AND (@Search IS NULL OR v.VoucherNo LIKE @Like OR o.LocationName LIKE @Like OR t.VehicleNo LIKE @Like OR t.Transporter LIKE @Like OR t.EwayBillNo LIKE @Like OR v.Narration LIKE @Like
           OR EXISTS (SELECT 1 FROM fin.BranchTransferReceipt r JOIN fin.Voucher rv ON rv.VoucherId = r.VoucherId WHERE r.TransferId = v.VoucherId AND rv.VoucherNo LIKE @Like)
           OR EXISTS (SELECT 1 FROM fin.BranchTransferLine l JOIN fin.Item i ON i.ItemId = l.ItemId
                      WHERE l.VoucherId = v.VoucherId AND (i.Name LIKE @Like OR i.Code LIKE @Like OR l.BatchNo LIKE @Like
                            OR EXISTS (SELECT 1 FROM fin.BranchTransferSerial n WHERE n.BranchTransferLineId = l.BranchTransferLineId AND n.SerialNo LIKE @Like))))
    ORDER BY v.VoucherDate DESC, v.SeqNo DESC, v.VoucherId DESC
    OFFSET @Skip ROWS FETCH NEXT (@Take + 1) ROWS ONLY;

    SELECT COUNT(*) AS Coming FROM fin.BranchTransfer t JOIN fin.Voucher v ON v.VoucherId = t.VoucherId AND v.Status <> 3
    WHERE t.CompanyId = @CompanyId AND t.ToLocationId = @LocationId AND EXISTS (SELECT 1 FROM fin.fn_BranchTransferState(t.VoucherId, NULL) s WHERE s.OnTheWay > 0);
END
GO

/* -----------------------------------------------------------------------------
   13. What is on the way to a branch at the end of a day (Stock Summary): in no branch's stock
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_BranchTransfer_OnTheWay
    @CompanyId  INT,
    @LocationId INT,
    @On         DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT COUNT(DISTINCT t.VoucherId) AS Transfers, ISNULL(SUM(s.OnTheWay), 0) AS Qty, ISNULL(SUM(s.Value - s.GoneValue), 0) AS Value
    FROM fin.BranchTransfer t JOIN fin.Voucher v ON v.VoucherId = t.VoucherId AND v.Status <> 3 AND v.VoucherDate <= @On
    CROSS APPLY fin.fn_BranchTransferState(t.VoucherId, @On) s
    WHERE t.CompanyId = @CompanyId AND t.ToLocationId = @LocationId AND s.OnTheWay > 0;
END
GO

/* -----------------------------------------------------------------------------
   14. Script 106's Stock Item Ledger, which names the other branch of a transfer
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
           CASE WHEN v.VoucherTypeId = 14 THEN 5 WHEN v.VoucherTypeId = 13 THEN 1 WHEN v.VoucherTypeId = 20 THEN 2 WHEN m.QtyOut > 0 THEN 3 WHEN v.VoucherTypeId = 7 THEN 4 ELSE 0 END AS DayRank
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
           CASE WHEN r.VoucherTypeId = 15 THEN N'to ' + tb.LocationName
                WHEN r.VoucherTypeId = 16 THEN CASE br.Kind WHEN 1 THEN N'from ' + fb.LocationName ELSE N'taken back, not sent to ' + tb.LocationName END
                WHEN r.VoucherTypeId = 20 THEN CASE WHEN r.QtyOut > 0 THEN N'to ' + tg.Name ELSE N'from ' + fg.Name END
                WHEN r.VoucherTypeId = 13 THEN CASE WHEN r.QtyIn > 0 THEN N'made' WHEN sj.Purpose IS NULL THEN N'used' ELSE N'used: ' + fin.fn_StockJournalPurpose(sj.Purpose) END ELSE p.Name END AS PartyName,
           g.Name AS GodownName, r.BatchNo, r.ExpiryDate,
           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM fin.StockMoveSerial s WHERE s.StockMoveId = r.StockMoveId) AS Serials,
           r.QtyIn, r.QtyOut, r.Value, r.BalQty, CONVERT(DECIMAL(18,2), r.BalValue) AS BalValue
    FROM r
    JOIN fin.Godown g ON g.GodownId = r.GodownId
    LEFT JOIN fin.Ledger p ON p.LedgerId = r.PartyLedgerId
    LEFT JOIN fin.GodownTransfer gt ON r.VoucherTypeId = 20 AND gt.VoucherId = r.SourceId
    LEFT JOIN fin.StockJournal sj ON r.VoucherTypeId = 13 AND sj.VoucherId = r.SourceId
    LEFT JOIN fin.Godown fg ON fg.GodownId = gt.FromGodownId
    LEFT JOIN fin.Godown tg ON tg.GodownId = gt.ToGodownId
    LEFT JOIN fin.BranchTransferReceipt br ON r.VoucherTypeId = 16 AND br.VoucherId = r.SourceId
    LEFT JOIN fin.BranchTransfer bt ON bt.VoucherId = CASE r.VoucherTypeId WHEN 15 THEN r.SourceId WHEN 16 THEN br.TransferId END
    LEFT JOIN dbo.Locations tb ON tb.LocationId = bt.ToLocationId
    LEFT JOIN dbo.Locations fb ON fb.LocationId = bt.LocationId
    ORDER BY r.MoveDate, r.DayRank, r.SourceId, r.SourceLine, r.StockMoveId
    OFFSET @Skip ROWS FETCH NEXT (@Take + 1) ROWS ONLY;
END
GO

PRINT 'Finance Branch Transfer (page 43) is in place.';
GO

SET NOEXEC OFF;
GO
