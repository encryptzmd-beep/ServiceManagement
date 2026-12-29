/* =============================================================================
   ProjectDB · 112 · Finance › Inventory › Job Work (page 44)

   Material sent to a job worker (voucher type 17, series JWO) and the finished goods received from them (type 18, series JWI).
   The material stays the stock of the tenant: it moves into the godown of the job worker (fin.Godown, Kind 5), at its cost.
   A receipt says what became of the material: used (it goes into the cost of what was made), back unused, or lost. The made
   goods come in at the used material, the job work charge and the other costs of the receipt; a by-product at the cost typed.
   Nothing is posted to the ledgers: the bill of the job worker is entered in Purchase.

   ADDS
     fin.JobWork / JobWorkLine / JobWorkSerial / JobWorkCost
     fin.fn_JobWorkState     what became of each line of a challan up to a day
     fin.fn_JobWorkMade      what the made goods of a receipt are worth
     fin.sp_JobWork_Send / _Receive / _Cancel / _Get / _List / _Pending
   AGAIN
     fin.fn_StockJournalInValue   (script 106's) counts the goods made by job workers too
   CHANGED IN PLACE (from their own text, so nothing else in them can differ)
     fin.sp_Stock_Write       goods go in and out of a job worker's godown in Job Work only, and of In transit in Branch Transfer
                              only; a voucher that already used such a godown can still be changed
     fin.sp_StockCost_Load / _Apply   the cost of what a job worker made, and again when the cost of the material changes
     fin.sp_StockSummary      goods sent to a job worker and back count as moved between godowns
     fin.sp_StockItemLedger   says the job worker, and what was sent, made, used, back or lost

   Runs AFTER 111. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in
   Users & Roles (MainDB 131).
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
ELSE IF OBJECT_ID('fin.BranchTransfer') IS NULL OR OBJECT_ID('fin.sp_Books_Turn', 'P') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 108 to 111 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The vouchers, their lines, serial numbers and costs (kept when cancelled)
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.JobWork') IS NULL
CREATE TABLE fin.JobWork
(
    VoucherId      INT           NOT NULL CONSTRAINT PK_fin_JobWork PRIMARY KEY CONSTRAINT FK_fin_JobWork_Voucher REFERENCES fin.Voucher (VoucherId),
    CompanyId      INT           NOT NULL,
    ProjectId      INT           NOT NULL CONSTRAINT DF_fin_JobWork_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId     INT           NOT NULL,                 -- the branch
    Kind           TINYINT       NOT NULL,                 -- 1 sent (challan), 2 received
    WorkerLedgerId INT           NOT NULL CONSTRAINT FK_fin_JobWork_Worker REFERENCES fin.Ledger (LedgerId),
    WorkerGodownId INT           NOT NULL CONSTRAINT FK_fin_JobWork_WorkerGodown REFERENCES fin.Godown (GodownId),
    GodownId       INT           NOT NULL CONSTRAINT FK_fin_JobWork_Godown REFERENCES fin.Godown (GodownId),   -- sent from it, or received into it
    OutVoucherId   INT           NULL CONSTRAINT FK_fin_JobWork_Out REFERENCES fin.JobWork (VoucherId),        -- a receipt: its challan
    MakeItemId     INT           NULL CONSTRAINT FK_fin_JobWork_Make REFERENCES fin.Item (ItemId),             -- a challan: what is to be made
    MakeQty        DECIMAL(18,4) NULL,
    ReturnKind     TINYINT       NULL,                     -- a challan: 1 one year (material), 2 three years (machines), 3 no limit (moulds, dies)
    ReturnBy       DATE          NULL,
    WorkText       NVARCHAR(200) NULL,
    VehicleNo      NVARCHAR(20)  NULL,
    Transporter    NVARCHAR(100) NULL,
    EwayBillNo     NVARCHAR(20)  NULL,
    WorkerGstin    VARCHAR(15)   NULL,                     -- as it was when the goods were sent
    WorkerState    CHAR(2)       NULL,
    WorkerDocNo    NVARCHAR(30)  NULL,                     -- a receipt: the challan number of the job worker
    HandledBy      NVARCHAR(100) NULL,                     -- a receipt: who received the goods
    CONSTRAINT CK_fin_JobWork_Kind CHECK ((Kind = 1 AND OutVoucherId IS NULL AND ReturnKind IN (1, 2, 3)) OR (Kind = 2 AND OutVoucherId IS NOT NULL)),
    CONSTRAINT CK_fin_JobWork_Make CHECK ((MakeItemId IS NULL AND MakeQty IS NULL) OR (MakeItemId IS NOT NULL AND MakeQty > 0))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_JobWork_Out' AND object_id = OBJECT_ID('fin.JobWork'))
    CREATE INDEX IX_fin_JobWork_Out ON fin.JobWork (OutVoucherId) WHERE OutVoucherId IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_JobWork_Worker' AND object_id = OBJECT_ID('fin.JobWork'))
    CREATE INDEX IX_fin_JobWork_Worker ON fin.JobWork (CompanyId, LocationId, WorkerLedgerId, Kind);
GO
IF OBJECT_ID('fin.JobWorkLine') IS NULL
CREATE TABLE fin.JobWorkLine
(
    JobWorkLineId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_JobWorkLine PRIMARY KEY,
    VoucherId    INT            NOT NULL CONSTRAINT FK_fin_JobWorkLine_JobWork REFERENCES fin.JobWork (VoucherId) ON DELETE CASCADE,
    CompanyId    INT            NOT NULL,
    LineNum      INT            NOT NULL,                -- the line of its stock movements too (fin.StockMove.SourceLine)
    Side         TINYINT        NOT NULL,                -- 1 sent; of a receipt: 2 made, 3 used, 4 back unused, 5 lost
    OutLine      INT            NULL,                    -- sides 3, 4 and 5: the LineNum of the challan line it comes off
    ItemId       INT            NOT NULL CONSTRAINT FK_fin_JobWorkLine_Item REFERENCES fin.Item (ItemId),
    BatchNo      NVARCHAR(40)   NULL,
    BatchKey     AS (ISNULL(BatchNo, N'')) PERSISTED,
    ExpiryDate   DATE           NULL,
    Qty          DECIMAL(18,4)  NOT NULL,                -- base unit
    TypedRate    DECIMAL(18,4)  NULL,                    -- a made item: the cost of one as typed; NULL = worked out from what was used
    Rate         DECIMAL(18,4)  NULL,                    -- a sent item: the value of one on the challan, as printed
    Value        DECIMAL(18,2)  NULL,
    CONSTRAINT UX_fin_JobWorkLine_Line UNIQUE (VoucherId, LineNum),
    CONSTRAINT CK_fin_JobWorkLine_Side CHECK ((Side IN (1, 2) AND OutLine IS NULL) OR (Side IN (3, 4, 5) AND OutLine IS NOT NULL)),
    CONSTRAINT CK_fin_JobWorkLine_Qty CHECK (Qty > 0),
    CONSTRAINT CK_fin_JobWorkLine_Rate CHECK (TypedRate IS NULL OR (Side = 2 AND TypedRate >= 0))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_JobWorkLine_Item' AND object_id = OBJECT_ID('fin.JobWorkLine'))
    CREATE INDEX IX_fin_JobWorkLine_Item ON fin.JobWorkLine (ItemId, Side) INCLUDE (VoucherId, LineNum, CompanyId, TypedRate);
GO
IF OBJECT_ID('fin.JobWorkSerial') IS NULL
CREATE TABLE fin.JobWorkSerial
(
    JobWorkLineId INT           NOT NULL CONSTRAINT FK_fin_JobWorkSerial_Line REFERENCES fin.JobWorkLine (JobWorkLineId) ON DELETE CASCADE,
    SerialNo     NVARCHAR(60)   NOT NULL,
    CompanyId    INT            NOT NULL,
    CONSTRAINT PK_fin_JobWorkSerial PRIMARY KEY (JobWorkLineId, SerialNo)
);
GO
IF OBJECT_ID('fin.JobWorkCost') IS NULL
CREATE TABLE fin.JobWorkCost
(
    VoucherId    INT            NOT NULL CONSTRAINT FK_fin_JobWorkCost_JobWork REFERENCES fin.JobWork (VoucherId) ON DELETE CASCADE,
    LineNum      INT            NOT NULL,
    CompanyId    INT            NOT NULL,
    Kind         TINYINT        NOT NULL,                -- 1 job work charge, 2 other
    Name         NVARCHAR(100)  NOT NULL,
    Amount       DECIMAL(18,2)  NOT NULL,
    CONSTRAINT PK_fin_JobWorkCost PRIMARY KEY (VoucherId, LineNum),
    CONSTRAINT CK_fin_JobWorkCost_Kind CHECK (Kind IN (1, 2)),
    CONSTRAINT CK_fin_JobWorkCost_Amount CHECK (Amount > 0)
);
GO

/* -----------------------------------------------------------------------------
   2. What became of each line of a challan up to a day (NULL = up to now); cancelled receipts do not count
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_JobWorkState (@OutVoucherId INT, @On DATE)
RETURNS TABLE
AS
RETURN
    SELECT l.JobWorkLineId, l.LineNum, l.ItemId, l.BatchNo, l.BatchKey, l.ExpiryDate, l.Qty, x.Used, x.Back, x.Lost, l.Qty - x.Used - x.Back - x.Lost AS Pending
    FROM fin.JobWorkLine l
    CROSS APPLY (SELECT ISNULL(SUM(CASE WHEN r.Side = 3 THEN r.Qty END), 0) AS Used, ISNULL(SUM(CASE WHEN r.Side = 4 THEN r.Qty END), 0) AS Back,
                        ISNULL(SUM(CASE WHEN r.Side = 5 THEN r.Qty END), 0) AS Lost
                 FROM fin.JobWork w
                 JOIN fin.Voucher v ON v.VoucherId = w.VoucherId AND v.Status <> 3 AND (@On IS NULL OR v.VoucherDate <= @On)
                 JOIN fin.JobWorkLine r ON r.VoucherId = w.VoucherId AND r.OutLine = l.LineNum
                 WHERE w.OutVoucherId = l.VoucherId) x
    WHERE l.VoucherId = @OutVoucherId AND l.Side = 1;
GO

/* -----------------------------------------------------------------------------
   3. What the made goods of a receipt are worth: the typed cost, or their share (by quantity) of the used material, the charge and
      the other costs, less what is typed. NULL while a used item still waits for its cost. The shares always add up to the whole.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_JobWorkMade (@CompanyId INT, @VoucherId INT)
RETURNS TABLE
AS
RETURN
    WITH l AS (
        SELECT LineNum, ItemId, Qty, TypedRate,
               SUM(CASE WHEN TypedRate IS NULL THEN Qty ELSE 0 END) OVER () AS AutoQty,
               SUM(CASE WHEN TypedRate IS NULL THEN Qty ELSE 0 END) OVER (ORDER BY LineNum ROWS UNBOUNDED PRECEDING) AS UpTo,
               SUM(CASE WHEN TypedRate IS NULL THEN 0 ELSE ROUND(Qty * TypedRate, 2) END) OVER () AS Typed
        FROM fin.JobWorkLine WHERE VoucherId = @VoucherId AND CompanyId = @CompanyId AND Side = 2),
    u AS (
        SELECT m.Value
        FROM fin.JobWorkLine x JOIN fin.StockMove m ON m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = x.VoucherId AND m.SourceLine = x.LineNum AND m.QtyOut > 0
        WHERE x.VoucherId = @VoucherId AND x.CompanyId = @CompanyId AND x.Side = 3),
    t AS (
        SELECT (SELECT ISNULL(SUM(Value), 0) FROM u) + (SELECT ISNULL(SUM(c.Amount), 0) FROM fin.JobWorkCost c WHERE c.VoucherId = @VoucherId AND c.CompanyId = @CompanyId) AS Whole,
               (SELECT COUNT(*) FROM u WHERE Value IS NULL) AS Waiting)
    SELECT l.LineNum, l.ItemId,
           CONVERT(DECIMAL(18,2), CASE WHEN l.TypedRate IS NOT NULL THEN ROUND(l.Qty * l.TypedRate, 2)
                                       WHEN t.Waiting > 0 THEN NULL
                                       WHEN t.Whole <= l.Typed THEN 0
                                       ELSE ROUND(CONVERT(DECIMAL(18,2), t.Whole - l.Typed) * CONVERT(DECIMAL(18,4), l.UpTo) / CONVERT(DECIMAL(18,4), l.AutoQty), 2)
                                          - ROUND(CONVERT(DECIMAL(18,2), t.Whole - l.Typed) * CONVERT(DECIMAL(18,4), l.UpTo - l.Qty) / CONVERT(DECIMAL(18,4), l.AutoQty), 2) END) AS Value
    FROM l CROSS JOIN t;
GO

/* What an item made at a branch should be worth now, in stock journals and by job workers: part of the stamp of the costing */
CREATE OR ALTER FUNCTION fin.fn_StockJournalInValue (@CompanyId INT, @ItemId INT, @LocationId INT)
RETURNS TABLE
AS
RETURN
    SELECT CONVERT(DECIMAL(18,2), ISNULL(SUM(z.Value), 0)) AS Value
    FROM (SELECT d.Value
          FROM fin.StockJournalLine j
          JOIN fin.Voucher v ON v.VoucherId = j.VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.Status <> 3
          CROSS APPLY (SELECT f.Value FROM fin.fn_StockJournalMade(@CompanyId, j.VoucherId) f WHERE f.LineNum = j.LineNum) d
          WHERE j.ItemId = @ItemId AND j.Side = 2 AND j.CompanyId = @CompanyId
          UNION ALL
          SELECT d.Value
          FROM fin.JobWorkLine j
          JOIN fin.Voucher v ON v.VoucherId = j.VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.Status <> 3
          CROSS APPLY (SELECT f.Value FROM fin.fn_JobWorkMade(@CompanyId, j.VoucherId) f WHERE f.LineNum = j.LineNum) d
          WHERE j.ItemId = @ItemId AND j.Side = 2 AND j.CompanyId = @CompanyId) z;
GO

/* -----------------------------------------------------------------------------
   4. Send material (or change a challan nothing was received against). The godown of the job worker is made the first time.
      @Lines [{ itemId, batchNo, qty, serials }]      Result: Success, Message, VoucherId, VoucherNo, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_JobWork_Send
    @CompanyId      INT,
    @LocationId     INT,
    @VoucherId      INT = 0,
    @Version        INT = NULL,
    @VoucherDate    DATE,
    @WorkerLedgerId INT,
    @GodownId       INT,
    @MakeItemId     INT = NULL,
    @MakeQty        DECIMAL(18,4) = NULL,
    @ReturnKind     TINYINT = 1,
    @WorkText       NVARCHAR(200) = NULL,
    @VehicleNo      NVARCHAR(20) = NULL,
    @Transporter    NVARCHAR(100) = NULL,
    @EwayBillNo     NVARCHAR(20) = NULL,
    @Note           NVARCHAR(200) = NULL,
    @Lines          NVARCHAR(MAX),
    @SeriesId       INT = NULL,
    @PeriodKey      VARCHAR(7) = NULL,
    @Template       NVARCHAR(40) = NULL,
    @ManualNo       NVARCHAR(30) = NULL,
    @UserId         INT,
    @Ip             VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @msg NVARCHAR(400), @warnings NVARCHAR(MAX);
    SELECT @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N''), @VoucherId = ISNULL(@VoucherId, 0);
    IF @MakeItemId IS NULL OR @MakeItemId <= 0 SELECT @MakeItemId = NULL, @MakeQty = NULL;

    CREATE TABLE #x (LineNum INT IDENTITY(1,1) PRIMARY KEY, ItemId INT, BatchNo NVARCHAR(40), BatchKey NVARCHAR(40), ExpiryDate DATE, Qty DECIMAL(18,4), Serials NVARCHAR(MAX), UnitCost DECIMAL(18,6));
    CREATE TABLE #s (LineNum INT, SerialNo NVARCHAR(60));
    BEGIN TRY
        INSERT INTO #x (ItemId, BatchNo, BatchKey, Qty, Serials)
        SELECT j.itemId, NULLIF(LTRIM(RTRIM(j.batchNo)), N''), ISNULL(LTRIM(RTRIM(j.batchNo)), N''), j.qty, ISNULL(j.serials, N'[]')
        FROM OPENJSON(ISNULL(@Lines, N'[]')) a CROSS APPLY OPENJSON(a.value) WITH (itemId INT, batchNo NVARCHAR(40), qty DECIMAL(18,4), serials NVARCHAR(MAX) AS JSON) j
        ORDER BY CAST(a.[key] AS INT);
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success, N'The lines could not be read.' AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END CATCH
    UPDATE x SET BatchNo = NULL, BatchKey = N'' FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE i.TrackBatch = 0;
    INSERT INTO #s (LineNum, SerialNo)
    SELECT x.LineNum, LTRIM(RTRIM(f.value)) FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId AND i.TrackSerial = 1 CROSS APPLY OPENJSON(x.Serials) f WHERE LTRIM(RTRIM(f.value)) <> N'';

    BEGIN TRANSACTION;
    EXEC fin.sp_Books_Turn @CompanyId;

    /* the saved copy */
    DECLARE @status TINYINT, @ver INT, @by NVARCHAR(150), @at DATETIME2(0), @no NVARCHAR(30), @seq INT, @oldDate DATE, @oldGodown INT, @receipt NVARCHAR(30);
    IF @VoucherId > 0
    BEGIN
        SELECT @status = v.Status, @ver = v.Version, @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt), @no = v.VoucherNo, @oldDate = v.VoucherDate, @oldGodown = w.GodownId
        FROM fin.Voucher v WITH (UPDLOCK, HOLDLOCK) JOIN fin.JobWork w ON w.VoucherId = v.VoucherId LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
        WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 17;
        SELECT TOP (1) @receipt = v.VoucherNo FROM fin.JobWork w JOIN fin.Voucher v ON v.VoucherId = w.VoucherId AND v.Status <> 3 WHERE w.OutVoucherId = @VoucherId ORDER BY v.VoucherId DESC;
        SET @msg = CASE WHEN @status IS NULL THEN N'Job work not found in this branch.'
                        WHEN @status = 3 THEN N'A cancelled challan cannot be changed.'
                        WHEN @receipt IS NOT NULL THEN @no + N' cannot be changed: goods are received against it (' + @receipt + N').'
                        WHEN @Version IS NULL OR @Version <> @ver THEN N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.' END;
    END

    DECLARE @worker NVARCHAR(150), @gstin VARCHAR(15), @state CHAR(2);
    SELECT @worker = l.Name, @gstin = NULLIF(RTRIM(l.GSTIN), ''), @state = l.StateCode
    FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.LedgerId = @WorkerLedgerId AND l.CompanyId = @CompanyId AND g.LedgerKind = 1 AND l.IsSystem = 0;
    DECLARE @booksStart DATE = TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE);
    DECLARE @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId);
    IF @msg IS NULL
        SET @msg = CASE
            WHEN @VoucherDate IS NULL THEN N'Enter the date.'
            WHEN @booksStart IS NOT NULL AND @VoucherDate < @booksStart THEN N'The date is before the books start (' + FORMAT(@booksStart, 'dd-MM-yyyy') + N').'
            WHEN @lock IS NOT NULL AND (@VoucherDate <= @lock OR @oldDate <= @lock) THEN N'Books are locked up to ' + FORMAT(@lock, 'dd-MM-yyyy') + N'. Choose a later date, or reopen the books for correction.'
            WHEN @VoucherDate > CAST(@now AS DATE) THEN N'Material cannot be sent on a future date.'
            WHEN NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId) THEN N'Choose a branch.'
            WHEN @worker IS NULL THEN N'Choose the job worker.'
            WHEN NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND CompanyId = @CompanyId AND LocationId = @LocationId AND (IsActive = 1 OR GodownId = @oldGodown)) THEN N'Choose the godown the material leaves.'
            WHEN EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND Kind IN (5, 9)) THEN N'Material is sent from a godown of the branch, not from In transit or a job worker.'
            WHEN @ReturnKind IS NULL OR @ReturnKind NOT IN (1, 2, 3) THEN N'Choose when the goods must be back.'
            WHEN NOT EXISTS (SELECT 1 FROM #x) THEN N'Add at least one item to send.'
            WHEN EXISTS (SELECT 1 FROM #x x WHERE NOT EXISTS (SELECT 1 FROM fin.Item i WHERE i.ItemId = x.ItemId AND i.CompanyId = @CompanyId)) THEN N'Item not found.'
        END;

    /* what is to be made */
    IF @msg IS NULL AND @MakeItemId IS NOT NULL
    BEGIN
        SELECT @msg = CASE WHEN i.Kind <> 1 OR i.MaintainStock = 0 THEN i.Name + N' does not keep stock, so it cannot be made.'
                           WHEN ISNULL(@MakeQty, 0) <= 0 THEN N'Type the quantity to be made of ' + i.Name + N'.'
                           WHEN @MakeQty <> ROUND(@MakeQty, u.Decimals) THEN N'The quantity of ' + i.Name + N' has too many decimals (' + u.Symbol + N' takes ' + CAST(u.Decimals AS NVARCHAR(2)) + N').'
                           WHEN EXISTS (SELECT 1 FROM #x x WHERE x.ItemId = i.ItemId) THEN i.Name + N' is sent itself. Choose another item to be made, or leave it empty.' ELSE N'' END
        FROM fin.Item i JOIN fin.Unit u ON u.UnitId = i.BaseUnitId WHERE i.ItemId = @MakeItemId AND i.CompanyId = @CompanyId;
        SET @msg = NULLIF(ISNULL(@msg, N'The item to be made was not found.'), N'');
    END

    /* the lines */
    IF @msg IS NULL
        SELECT TOP (1) @msg = i.Name + N' does not keep stock.' FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE i.Kind <> 1 OR i.MaintainStock = 0 ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = i.Name + CASE WHEN x.BatchKey <> N'' THEN N' (batch ' + x.BatchKey + N')' ELSE N'' END + N' is on two lines.'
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

    DECLARE @first BIT = CASE WHEN @VoucherId = 0 THEN 1 ELSE 0 END;
    IF @msg IS NULL AND @first = 1
        EXEC fin.sp_BranchTransfer_NewNo @CompanyId = @CompanyId, @LocationId = @LocationId, @VoucherTypeId = 17, @SeriesId = @SeriesId, @PeriodKey = @PeriodKey, @Template = @Template, @ManualNo = @ManualNo,
             @No = @no OUTPUT, @Seq = @seq OUTPUT, @Msg = @msg OUTPUT;
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END

    /* the godown of the job worker in this branch */
    DECLARE @workerGodown INT = (SELECT TOP (1) GodownId FROM fin.Godown WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND Kind = 5 AND LedgerId = @WorkerLedgerId ORDER BY IsActive DESC, GodownId);
    IF @workerGodown IS NULL
    BEGIN
        DECLARE @gname NVARCHAR(60) = LEFT(@worker, 60), @n INT = 2;
        IF EXISTS (SELECT 1 FROM fin.Godown WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND Name = @gname) SET @gname = LEFT(@worker, 47) + N' (job worker)';
        WHILE EXISTS (SELECT 1 FROM fin.Godown WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND Name = @gname)
            SELECT @gname = LEFT(@worker, 43) + N' (job worker ' + CONVERT(NVARCHAR(4), @n) + N')', @n = @n + 1;
        INSERT INTO fin.Godown (CompanyId, LocationId, Name, Kind, LedgerId, IsDefault, IsSystem, IsActive, CreatedBy) VALUES (@CompanyId, @LocationId, @gname, 5, @WorkerLedgerId, 0, 0, 1, @UserId);
        SET @workerGodown = SCOPE_IDENTITY();
        DECLARE @changes NVARCHAR(MAX) = (SELECT [field], N'' AS [old], [new] FROM (VALUES (1, N'Name', @gname), (2, N'Type', N'Job worker'), (3, N'Job worker', @worker), (4, N'Made by', N'Job Work, the first time material is sent')) c (No, [field], [new]) ORDER BY No FOR JSON PATH);
        EXEC fin.sp_MasterAudit_Write @CompanyId = @CompanyId, @EntityName = 'Godown', @EntityId = @workerGodown, @Action = 'C', @Changes = @changes, @UserId = @UserId, @Ip = @Ip;
    END
    ELSE
        UPDATE fin.Godown SET IsActive = 1, ModifiedBy = @UserId, ModifiedAt = @now WHERE GodownId = @workerGodown AND IsActive = 0;

    /* the expiry of a batch as it is in stock, and the value: what the goods cost on the day */
    UPDATE x SET ExpiryDate = (SELECT MAX(m.ExpiryDate) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.ItemId = x.ItemId AND m.BatchKey = x.BatchKey)
    FROM #x x WHERE x.BatchKey <> N'';
    UPDATE x SET UnitCost = ISNULL(c.UnitCost, 0) FROM #x x JOIN fin.fn_StockUnitCostOn(@CompanyId, @LocationId, @VoucherDate, NULLIF(@VoucherId, 0)) c ON c.ItemId = x.ItemId;
    DECLARE @returnBy DATE = CASE @ReturnKind WHEN 1 THEN DATEADD(YEAR, 1, @VoucherDate) WHEN 2 THEN DATEADD(YEAR, 3, @VoucherDate) END;

    IF @first = 1
    BEGIN
        SET @ver = 1;
        -- Amount 0: nothing is posted, and what the stock costs is shown only to those who may see it
        INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Narration, Amount, Status, Version, CreatedBy, CreatedAt, GodownId, PartyLedgerId)
        VALUES (@CompanyId, @LocationId, 17, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @Note, 0, 1, 1, @UserId, @now, @GodownId, @WorkerLedgerId);
        SET @VoucherId = SCOPE_IDENTITY();
        INSERT INTO fin.JobWork (VoucherId, CompanyId, LocationId, Kind, WorkerLedgerId, WorkerGodownId, GodownId, MakeItemId, MakeQty, ReturnKind, ReturnBy, WorkText, VehicleNo, Transporter, EwayBillNo, WorkerGstin, WorkerState)
        VALUES (@VoucherId, @CompanyId, @LocationId, 1, @WorkerLedgerId, @workerGodown, @GodownId, @MakeItemId, @MakeQty, @ReturnKind, @returnBy, @WorkText, @VehicleNo, @Transporter, @EwayBillNo, @gstin, @state);
    END
    ELSE
    BEGIN
        SET @ver = @ver + 1;
        UPDATE fin.Voucher SET VoucherDate = @VoucherDate, Narration = @Note, GodownId = @GodownId, PartyLedgerId = @WorkerLedgerId, Version = @ver, ModifiedBy = @UserId, ModifiedAt = @now WHERE VoucherId = @VoucherId;
        UPDATE fin.JobWork SET WorkerLedgerId = @WorkerLedgerId, WorkerGodownId = @workerGodown, GodownId = @GodownId, MakeItemId = @MakeItemId, MakeQty = @MakeQty, ReturnKind = @ReturnKind, ReturnBy = @returnBy,
               WorkText = @WorkText, VehicleNo = @VehicleNo, Transporter = @Transporter, EwayBillNo = @EwayBillNo, WorkerGstin = @gstin, WorkerState = @state
        WHERE VoucherId = @VoucherId;
        DELETE FROM fin.JobWorkLine WHERE VoucherId = @VoucherId;
    END
    INSERT INTO fin.JobWorkLine (VoucherId, CompanyId, LineNum, Side, ItemId, BatchNo, ExpiryDate, Qty, Rate, Value)
    SELECT @VoucherId, @CompanyId, LineNum, 1, ItemId, BatchNo, ExpiryDate, Qty, UnitCost, ROUND(Qty * UnitCost, 2) FROM #x ORDER BY LineNum;
    INSERT INTO fin.JobWorkSerial (JobWorkLineId, SerialNo, CompanyId)
    SELECT DISTINCT l.JobWorkLineId, s.SerialNo, @CompanyId FROM #s s JOIN fin.JobWorkLine l ON l.VoucherId = @VoucherId AND l.LineNum = s.LineNum;

    /* out of the own godown, into the job worker's */
    DECLARE @moves NVARCHAR(MAX) = (
        SELECT x.LineNum AS [lineNo], @LocationId AS locationId, d.GodownId AS godownId, x.ItemId AS itemId, x.BatchNo AS batchNo, x.ExpiryDate AS expiryDate, @VoucherDate AS [date],
               CASE WHEN d.Dir = 1 THEN x.Qty ELSE 0 END AS qtyIn, CASE WHEN d.Dir = -1 THEN x.Qty ELSE 0 END AS qtyOut, CONVERT(DECIMAL(18,4), x.UnitCost) AS rate, JSON_QUERY(x.Serials) AS serials
        FROM #x x CROSS JOIN (VALUES (-1, @GodownId), (1, @workerGodown)) d (Dir, GodownId)
        ORDER BY x.LineNum, d.Dir
        FOR JSON PATH);
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = @moves, @Warnings = @warnings OUTPUT;

    -- the value of one is in the history too; the service takes it out for those without Finance Stock Value
    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, @ver, CASE WHEN @first = 1 THEN 'C' ELSE 'U' END,
           (SELECT @no AS voucherNo, CONVERT(CHAR(10), @VoucherDate, 23) AS voucherDate, @worker AS worker, (SELECT Name FROM fin.Godown WHERE GodownId = @GodownId) AS fromGodown,
                   (SELECT Name FROM fin.Item WHERE ItemId = @MakeItemId) AS makeItem, @MakeQty AS makeQty, CONVERT(CHAR(10), @returnBy, 23) AS returnBy, @WorkText AS work,
                   @VehicleNo AS vehicleNo, @Transporter AS transporter, @EwayBillNo AS ewayBillNo, @Note AS narration,
                   (SELECT i.Name AS item, x.BatchNo AS batch, x.Qty AS qty, u.Symbol AS unit, CONVERT(DECIMAL(18,4), x.UnitCost) AS rate,
                           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM #s s WHERE s.LineNum = x.LineNum) AS serials
                    FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId ORDER BY x.LineNum FOR JSON PATH) AS items
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, @no + CASE WHEN @first = 1 THEN N' saved: the material is with ' + @worker + N'.' ELSE N' changed.' END AS Message, @VoucherId AS VoucherId, @no AS VoucherNo, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   5. Receive against a challan. Used and lost material leaves the job worker's godown; back unused comes into the own godown at its
      cost; the made goods come in at the used material and the costs.
      @Made [{ itemId, batchNo, expiryDate, qty, rate, serials }]   @Costs [{ kind, name, amount }]
      @Material [{ lineNum (of the challan), used, back, lost, usedSerials, backSerials, lostSerials }]
      Result: Success, Message, VoucherId, VoucherNo, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_JobWork_Receive
    @CompanyId    INT,
    @LocationId   INT,
    @OutVoucherId INT,
    @Version      INT = NULL,                     -- of the challan
    @VoucherDate  DATE,
    @GodownId     INT,
    @WorkerDocNo  NVARCHAR(30) = NULL,
    @HandledBy    NVARCHAR(100) = NULL,
    @Note         NVARCHAR(200) = NULL,
    @Made         NVARCHAR(MAX) = NULL,
    @Material     NVARCHAR(MAX) = NULL,
    @Costs        NVARCHAR(MAX) = NULL,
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
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @msg NVARCHAR(500), @warnings NVARCHAR(MAX);
    SET @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N'');

    CREATE TABLE #x (LineNum INT IDENTITY(1,1) PRIMARY KEY, Side TINYINT, OutLine INT, ItemId INT, BatchNo NVARCHAR(40), BatchKey NVARCHAR(40), ExpiryDate DATE, Qty DECIMAL(18,4), TypedRate DECIMAL(18,4), Serials NVARCHAR(MAX),
                     UnitCost DECIMAL(18,6), Value DECIMAL(18,2));
    CREATE TABLE #s (LineNum INT, SerialNo NVARCHAR(60));
    CREATE TABLE #c (LineNum INT IDENTITY(1,1) PRIMARY KEY, Kind TINYINT, Name NVARCHAR(100), Amount DECIMAL(18,2));
    BEGIN TRY
        INSERT INTO #x (Side, ItemId, BatchNo, BatchKey, ExpiryDate, Qty, TypedRate, Serials)
        SELECT 2, j.itemId, NULLIF(LTRIM(RTRIM(j.batchNo)), N''), ISNULL(LTRIM(RTRIM(j.batchNo)), N''), j.expiryDate, j.qty, j.rate, ISNULL(j.serials, N'[]')
        FROM OPENJSON(ISNULL(@Made, N'[]')) a CROSS APPLY OPENJSON(a.value) WITH (itemId INT, batchNo NVARCHAR(40), expiryDate DATE, qty DECIMAL(18,4), rate DECIMAL(18,4), serials NVARCHAR(MAX) AS JSON) j
        ORDER BY CAST(a.[key] AS INT);
        INSERT INTO #x (Side, OutLine, Qty, Serials)
        SELECT p.Side, j.lineNum, p.Qty, ISNULL(p.Serials, N'[]')
        FROM OPENJSON(ISNULL(@Material, N'[]')) a
        CROSS APPLY OPENJSON(a.value) WITH (lineNum INT, used DECIMAL(18,4), back DECIMAL(18,4), lost DECIMAL(18,4), usedSerials NVARCHAR(MAX) AS JSON, backSerials NVARCHAR(MAX) AS JSON, lostSerials NVARCHAR(MAX) AS JSON) j
        CROSS APPLY (VALUES (3, j.used, j.usedSerials), (4, j.back, j.backSerials), (5, j.lost, j.lostSerials)) p (Side, Qty, Serials)
        WHERE ISNULL(p.Qty, 0) <> 0
        ORDER BY p.Side, CAST(a.[key] AS INT);
        INSERT INTO #c (Kind, Name, Amount)
        SELECT CASE WHEN j.kind = 1 THEN 1 ELSE 2 END, LTRIM(RTRIM(j.name)), j.amount
        FROM OPENJSON(ISNULL(@Costs, N'[]')) a CROSS APPLY OPENJSON(a.value) WITH (kind INT, name NVARCHAR(100), amount DECIMAL(18,2)) j
        ORDER BY CAST(a.[key] AS INT);
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success, N'The lines could not be read.' AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END CATCH

    BEGIN TRANSACTION;
    EXEC fin.sp_Books_Turn @CompanyId;

    DECLARE @status TINYINT, @ver INT, @by NVARCHAR(150), @at DATETIME2(0), @outNo NVARCHAR(30), @outDate DATE, @workerLedger INT, @workerGodown INT, @worker NVARCHAR(150);
    SELECT @status = v.Status, @ver = v.Version, @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt), @outNo = v.VoucherNo, @outDate = v.VoucherDate, @workerLedger = w.WorkerLedgerId, @workerGodown = w.WorkerGodownId, @worker = l.Name
    FROM fin.Voucher v WITH (UPDLOCK, HOLDLOCK) JOIN fin.JobWork w ON w.VoucherId = v.VoucherId JOIN fin.Ledger l ON l.LedgerId = w.WorkerLedgerId LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
    WHERE v.VoucherId = @OutVoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 17;

    SELECT l.LineNum, l.ItemId, l.BatchNo, l.BatchKey, l.ExpiryDate, l.Pending INTO #p FROM fin.fn_JobWorkState(@OutVoucherId, NULL) l;
    UPDATE x SET ItemId = p.ItemId, BatchNo = p.BatchNo, BatchKey = p.BatchKey, ExpiryDate = p.ExpiryDate FROM #x x JOIN #p p ON p.LineNum = x.OutLine WHERE x.Side > 2;
    UPDATE x SET BatchNo = NULL, BatchKey = N'' FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE x.Side = 2 AND i.TrackBatch = 0;
    UPDATE x SET ExpiryDate = NULL FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE x.Side = 2 AND (i.TrackBatch = 0 OR i.TrackExpiry = 0);
    INSERT INTO #s (LineNum, SerialNo)
    SELECT x.LineNum, LTRIM(RTRIM(f.value)) FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId AND i.TrackSerial = 1 CROSS APPLY OPENJSON(x.Serials) f WHERE LTRIM(RTRIM(f.value)) <> N'';

    DECLARE @hasMade BIT = CASE WHEN EXISTS (SELECT 1 FROM #x WHERE Side = 2) THEN 1 ELSE 0 END, @hasUsed BIT = CASE WHEN EXISTS (SELECT 1 FROM #x WHERE Side = 3) THEN 1 ELSE 0 END,
            @extra DECIMAL(18,2) = (SELECT ISNULL(SUM(Amount), 0) FROM #c);
    DECLARE @booksStart DATE = TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE);
    DECLARE @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId);
    SET @msg = CASE
        WHEN @status IS NULL THEN N'Choose the challan the goods were sent with.'
        WHEN @status = 3 THEN @outNo + N' is cancelled.'
        WHEN @Version IS NULL OR @Version <> @ver THEN @outNo + N' was changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.'
        WHEN @VoucherDate IS NULL THEN N'Enter the date.'
        WHEN @VoucherDate < @outDate THEN N'The date is before the challan date ' + FORMAT(@outDate, 'dd-MM-yyyy') + N'.'
        WHEN @booksStart IS NOT NULL AND @VoucherDate < @booksStart THEN N'The date is before the books start (' + FORMAT(@booksStart, 'dd-MM-yyyy') + N').'
        WHEN @lock IS NOT NULL AND @VoucherDate <= @lock THEN N'Books are locked up to ' + FORMAT(@lock, 'dd-MM-yyyy') + N'. Choose a later date, or reopen the books for correction.'
        WHEN @VoucherDate > CAST(@now AS DATE) THEN N'Goods cannot be received on a future date.'
        WHEN NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND CompanyId = @CompanyId AND LocationId = @LocationId AND IsActive = 1 AND Kind NOT IN (5, 9)) THEN N'Choose the godown the goods go into.'
        WHEN NOT EXISTS (SELECT 1 FROM #x) THEN N'Type what was received, used, came back or was lost.'
        WHEN EXISTS (SELECT 1 FROM #x WHERE Side > 2 AND ItemId IS NULL) THEN N'A line is not on ' + @outNo + N'. Open the challan again.'
        WHEN EXISTS (SELECT 1 FROM #x WHERE Side > 2 AND Qty < 0) THEN N'A quantity cannot be below 0.'
        WHEN EXISTS (SELECT 1 FROM #x x WHERE x.Side = 2 AND NOT EXISTS (SELECT 1 FROM fin.Item i WHERE i.ItemId = x.ItemId AND i.CompanyId = @CompanyId)) THEN N'Item not found.'
        WHEN EXISTS (SELECT 1 FROM #c WHERE ISNULL(Name, N'') = N'' OR ISNULL(Amount, 0) <= 0) THEN N'Type what each cost is for, and an amount above 0.'
    END;

    /* the material: never more than is still with the job worker */
    IF @msg IS NULL
        SELECT TOP (1) @msg = i.Name + CASE WHEN p.BatchKey <> N'' THEN N' (batch ' + p.BatchKey + N')' ELSE N'' END + N': ' + FORMAT(t.Qty, '0.####') + N' ' + u.Symbol + N' entered, only '
                              + FORMAT(p.Pending, '0.####') + N' ' + u.Symbol + N' is with ' + @worker + N' on ' + @outNo + N'.'
        FROM (SELECT OutLine, SUM(Qty) AS Qty FROM #x WHERE Side > 2 GROUP BY OutLine) t JOIN #p p ON p.LineNum = t.OutLine JOIN fin.Item i ON i.ItemId = p.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
        WHERE t.Qty > p.Pending ORDER BY t.OutLine;

    /* the made goods */
    IF @msg IS NULL
        SELECT TOP (1) @msg = i.Name + N' does not keep stock.' FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE x.Side = 2 AND (i.Kind <> 1 OR i.MaintainStock = 0) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = i.Name + N' was sent on ' + @outNo + N'. What comes back as it was goes under Back unused.'
        FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE x.Side = 2 AND EXISTS (SELECT 1 FROM #p p WHERE p.ItemId = x.ItemId) ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = i.Name + CASE WHEN x.BatchKey <> N'' THEN N' (batch ' + x.BatchKey + N')' ELSE N'' END + N' is on two lines.'
        FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE x.Side = 2 GROUP BY x.ItemId, i.Name, x.BatchKey HAVING COUNT(*) > 1;
    IF @msg IS NULL
        SELECT TOP (1) @msg = CASE WHEN ISNULL(x.Qty, 0) <= 0 THEN N'Type the quantity of ' + i.Name + N'.'
                                   WHEN i.TrackBatch = 1 AND x.BatchNo IS NULL THEN N'Type the batch of ' + i.Name + N'.'
                                   WHEN x.Qty <> ROUND(x.Qty, u.Decimals) THEN N'The quantity of ' + i.Name + N' has too many decimals (' + u.Symbol + N' takes ' + CAST(u.Decimals AS NVARCHAR(2)) + N').'
                                   WHEN x.TypedRate < 0 THEN N'The cost of ' + i.Name + N' is 0 or more.'
                                   ELSE CASE WHEN x.Side = 2 THEN N'Type' ELSE N'Tick' END + N' one serial number for each piece of ' + i.Name + N'.' END
        FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
        WHERE ISNULL(x.Qty, 0) <= 0 OR (i.TrackBatch = 1 AND x.BatchNo IS NULL) OR x.Qty <> ROUND(x.Qty, u.Decimals) OR x.TypedRate < 0
           OR (i.TrackSerial = 1 AND x.Qty <> (SELECT COUNT(DISTINCT s.SerialNo) FROM #s s WHERE s.LineNum = x.LineNum))
        ORDER BY x.LineNum;

    /* the serial numbers: of this challan line, still there, each once */
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Serial number ' + s.SerialNo + N' of ' + i.Name + N' is ticked twice.'
        FROM #s s JOIN #x x ON x.LineNum = s.LineNum AND x.Side > 2 JOIN fin.Item i ON i.ItemId = x.ItemId GROUP BY x.OutLine, i.Name, s.SerialNo HAVING COUNT(*) > 1;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Serial number ' + s.SerialNo + N' of ' + i.Name + N' is not with ' + @worker + N' on ' + @outNo + N'.'
        FROM #s s JOIN #x x ON x.LineNum = s.LineNum AND x.Side > 2 JOIN fin.Item i ON i.ItemId = x.ItemId
        WHERE NOT EXISTS (SELECT 1 FROM fin.JobWorkLine l JOIN fin.JobWorkSerial o ON o.JobWorkLineId = l.JobWorkLineId AND o.SerialNo = s.SerialNo WHERE l.VoucherId = @OutVoucherId AND l.LineNum = x.OutLine)
           OR EXISTS (SELECT 1 FROM fin.JobWork w JOIN fin.Voucher v ON v.VoucherId = w.VoucherId AND v.Status <> 3 JOIN fin.JobWorkLine l ON l.VoucherId = w.VoucherId AND l.OutLine = x.OutLine
                      JOIN fin.JobWorkSerial o ON o.JobWorkLineId = l.JobWorkLineId AND o.SerialNo = s.SerialNo WHERE w.OutVoucherId = @OutVoucherId)
        ORDER BY s.LineNum, s.SerialNo;

    /* what goes together */
    IF @msg IS NULL AND @hasMade = 1 AND @hasUsed = 0
        SELECT TOP (1) @msg = i.Name + N' is received but no material is used. Enter the used material, or type its cost.' FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE x.Side = 2 AND x.TypedRate IS NULL ORDER BY x.LineNum;
    IF @msg IS NULL AND @hasMade = 0 AND @hasUsed = 1 SET @msg = N'Material is used but nothing is received. Enter the finished goods.';
    IF @msg IS NULL AND @hasMade = 0 AND @extra > 0 SET @msg = N'The charge and the other costs go into the finished goods: enter what was received.';

    DECLARE @no NVARCHAR(30), @seq INT;
    IF @msg IS NULL
        EXEC fin.sp_BranchTransfer_NewNo @CompanyId = @CompanyId, @LocationId = @LocationId, @VoucherTypeId = 18, @SeriesId = @SeriesId, @PeriodKey = @PeriodKey, @Template = @Template, @ManualNo = @ManualNo,
             @No = @no OUTPUT, @Seq = @seq OUTPUT, @Msg = @msg OUTPUT;

    /* what the material costs until the costing works it out, and with it the made goods */
    DECLARE @whole DECIMAL(18,2), @typed DECIMAL(18,2);
    IF @msg IS NULL
    BEGIN
        UPDATE x SET UnitCost = ISNULL(c.UnitCost, 0), Value = ROUND(x.Qty * ISNULL(c.UnitCost, 0), 2) FROM #x x JOIN fin.fn_StockUnitCostOn(@CompanyId, @LocationId, @VoucherDate, NULL) c ON c.ItemId = x.ItemId WHERE x.Side > 2;
        UPDATE #x SET Value = ROUND(Qty * TypedRate, 2) WHERE Side = 2 AND TypedRate IS NOT NULL;
        SELECT @whole = @extra + (SELECT ISNULL(SUM(Value), 0) FROM #x WHERE Side = 3), @typed = (SELECT ISNULL(SUM(Value), 0) FROM #x WHERE Side = 2);
        IF @hasUsed = 1 AND @typed > @whole AND NOT EXISTS (SELECT 1 FROM #x WHERE Side = 3 AND ISNULL(UnitCost, 0) <= 0)
            SET @msg = N'The typed costs of the received items are more than the used material and the costs.';
    END
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END
    DECLARE @autoQty DECIMAL(18,4) = (SELECT SUM(Qty) FROM #x WHERE Side = 2 AND TypedRate IS NULL);
    UPDATE #x SET Value = ROUND(CASE WHEN @whole > @typed THEN @whole - @typed ELSE 0 END * Qty / @autoQty, 2) WHERE Side = 2 AND TypedRate IS NULL;
    -- a batch made again keeps its expiry
    UPDATE x SET ExpiryDate = (SELECT MAX(m.ExpiryDate) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.ItemId = x.ItemId AND m.BatchKey = x.BatchKey)
    FROM #x x WHERE x.Side = 2 AND x.BatchKey <> N'' AND x.ExpiryDate IS NULL;

    INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Narration, Amount, Status, Version, CreatedBy, CreatedAt, GodownId, PartyLedgerId)
    VALUES (@CompanyId, @LocationId, 18, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @Note, 0, 1, 1, @UserId, @now, @GodownId, @workerLedger);
    DECLARE @VoucherId INT = SCOPE_IDENTITY();
    INSERT INTO fin.JobWork (VoucherId, CompanyId, LocationId, Kind, WorkerLedgerId, WorkerGodownId, GodownId, OutVoucherId, WorkerDocNo, HandledBy)
    VALUES (@VoucherId, @CompanyId, @LocationId, 2, @workerLedger, @workerGodown, @GodownId, @OutVoucherId, @WorkerDocNo, @HandledBy);
    INSERT INTO fin.JobWorkLine (VoucherId, CompanyId, LineNum, Side, OutLine, ItemId, BatchNo, ExpiryDate, Qty, TypedRate)
    SELECT @VoucherId, @CompanyId, LineNum, Side, OutLine, ItemId, BatchNo, ExpiryDate, Qty, TypedRate FROM #x ORDER BY LineNum;
    INSERT INTO fin.JobWorkSerial (JobWorkLineId, SerialNo, CompanyId)
    SELECT DISTINCT l.JobWorkLineId, s.SerialNo, @CompanyId FROM #s s JOIN fin.JobWorkLine l ON l.VoucherId = @VoucherId AND l.LineNum = s.LineNum;
    INSERT INTO fin.JobWorkCost (VoucherId, LineNum, CompanyId, Kind, Name, Amount) SELECT @VoucherId, LineNum, @CompanyId, Kind, Name, Amount FROM #c;

    DECLARE @moves NVARCHAR(MAX) = (
        SELECT x.LineNum AS [lineNo], @LocationId AS locationId, d.GodownId AS godownId, x.ItemId AS itemId, x.BatchNo AS batchNo, x.ExpiryDate AS expiryDate, @VoucherDate AS [date],
               CASE WHEN d.Dir = 1 THEN x.Qty ELSE 0 END AS qtyIn, CASE WHEN d.Dir = -1 THEN x.Qty ELSE 0 END AS qtyOut,
               CONVERT(DECIMAL(18,4), CASE WHEN x.Side = 2 THEN ISNULL(x.TypedRate, ISNULL(x.Value, 0) / x.Qty) ELSE x.UnitCost END) AS rate, JSON_QUERY(x.Serials) AS serials
        FROM #x x JOIN (VALUES (2, 1, @GodownId), (3, -1, @workerGodown), (4, -1, @workerGodown), (4, 1, @GodownId), (5, -1, @workerGodown)) d (Side, Dir, GodownId) ON d.Side = x.Side
        ORDER BY x.LineNum, d.Dir
        FOR JSON PATH);
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = @moves, @Warnings = @warnings OUTPUT;

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, 1, 'C',
           (SELECT @no AS voucherNo, CONVERT(CHAR(10), @VoucherDate, 23) AS voucherDate, @worker AS worker, @outNo AS challan, (SELECT Name FROM fin.Godown WHERE GodownId = @GodownId) AS toGodown,
                   @WorkerDocNo AS workerDocNo, @HandledBy AS handledBy, @Note AS narration,
                   (SELECT x.Side AS side, i.Name AS item, x.BatchNo AS batch, x.Qty AS qty, u.Symbol AS unit, x.TypedRate AS rate,
                           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM #s s WHERE s.LineNum = x.LineNum) AS serials
                    FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId ORDER BY x.LineNum FOR JSON PATH) AS items,
                   (SELECT Name AS name, Amount AS amount FROM #c ORDER BY LineNum FOR JSON PATH) AS extras
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success,
           @no + N' saved: ' + @outNo + CASE WHEN EXISTS (SELECT 1 FROM fin.fn_JobWorkState(@OutVoucherId, NULL) WHERE Pending > 0) THEN N' stays open.' ELSE N' is closed.' END AS Message,
           @VoucherId AS VoucherId, @no AS VoucherNo, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   6. Cancel a challan nothing was received against, or a receipt (the last one of its challan first)
      Result: Success, Message, VoucherId, VoucherNo, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_JobWork_Cancel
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
            @kind TINYINT, @out INT, @later NVARCHAR(30), @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId);

    BEGIN TRANSACTION;
    EXEC fin.sp_Books_Turn @CompanyId;
    SELECT @status = v.Status, @no = v.VoucherNo, @ver = v.Version, @on = v.VoucherDate, @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt), @kind = w.Kind, @out = w.OutVoucherId
    FROM fin.Voucher v WITH (UPDLOCK, HOLDLOCK) JOIN fin.JobWork w ON w.VoucherId = v.VoucherId LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId IN (17, 18);
    SELECT TOP (1) @later = v.VoucherNo FROM fin.JobWork w JOIN fin.Voucher v ON v.VoucherId = w.VoucherId AND v.Status <> 3
    WHERE w.OutVoucherId = ISNULL(@out, @VoucherId) AND (@kind = 1 OR v.VoucherId > @VoucherId) ORDER BY v.VoucherId DESC;
    SET @msg = CASE WHEN @status IS NULL THEN N'Job work not found in this branch.'
                    WHEN @status = 3 THEN @no + N' is already cancelled.'
                    WHEN @Reason IS NULL THEN N'Type why ' + @no + N' is cancelled.'
                    WHEN @on <= @lock THEN N'Books are locked up to ' + FORMAT(@lock, 'dd-MM-yyyy') + N'. Reopen the books for correction.'
                    WHEN @later IS NOT NULL AND @kind = 1 THEN N'Goods are received against ' + @no + N'. Cancel the receipt ' + @later + N' first.'
                    WHEN @later IS NOT NULL THEN N'Cancel the later receipt ' + @later + N' first.'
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
    SELECT CAST(1 AS BIT) AS Success, @no + CASE @kind WHEN 1 THEN N' cancelled: the material is back in the godown.' ELSE N' cancelled: the material is with the job worker again.' END AS Message,
           @VoucherId AS VoucherId, @no AS VoucherNo, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   7. A challan with its receipts; the id of a receipt gives its challan (OpenReceiptId says which one was asked).
      Results: header, lines with what became of them, their serial numbers (Side 0 = still there), receipts, lines of the receipts,
      serial numbers of the made goods, costs of the receipts
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_JobWork_Get
    @CompanyId  INT,
    @LocationId INT,
    @VoucherId  INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @asked INT = @VoucherId, @out INT;
    SELECT @out = ISNULL(OutVoucherId, VoucherId) FROM fin.JobWork WHERE VoucherId = @asked AND CompanyId = @CompanyId AND LocationId = @LocationId;

    SELECT v.VoucherId, v.VoucherNo, v.SeriesId, v.VoucherDate, CASE WHEN @asked <> @out THEN @asked END AS OpenReceiptId,
           w.WorkerLedgerId, l.Name AS Worker, w.WorkerGodownId, l.Address AS WorkerAddress, l.Pin AS WorkerPin, w.WorkerGstin, w.WorkerState, w.GodownId, g.Name AS Godown,
           w.MakeItemId, mi.Name AS MakeItem, mi.Code AS MakeCode, w.MakeQty, mu.Symbol AS MakeUnit,
           ISNULL((SELECT SUM(x.Qty) FROM fin.JobWork r JOIN fin.Voucher rv ON rv.VoucherId = r.VoucherId AND rv.Status <> 3 JOIN fin.JobWorkLine x ON x.VoucherId = r.VoucherId AND x.Side = 2 AND x.ItemId = w.MakeItemId
                   WHERE r.OutVoucherId = v.VoucherId), 0) AS MadeQty,
           CONVERT(INT, w.ReturnKind) AS ReturnKind, w.ReturnBy, w.WorkText, w.VehicleNo, w.Transporter, w.EwayBillNo, v.Narration AS Note,
           CONVERT(INT, v.Status) AS Status, v.CancelReason, v.Version, u.FullName AS UserName, ISNULL(v.ModifiedAt, v.CreatedAt) AS At, lo.LocationName AS BranchName,
           (SELECT COUNT(*) FROM fin.CostRecalcQueue q WHERE q.CompanyId = @CompanyId AND q.LocationId = @LocationId) AS Updating,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x
            WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId AND (x.SeqNo < v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId < v.VoucherId))
            ORDER BY x.SeqNo DESC, x.VoucherId DESC) AS PreviousId,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x
            WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId AND (x.SeqNo > v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId > v.VoucherId))
            ORDER BY x.SeqNo, x.VoucherId) AS NextId
    FROM fin.Voucher v
    JOIN fin.JobWork w ON w.VoucherId = v.VoucherId
    JOIN fin.Ledger l ON l.LedgerId = w.WorkerLedgerId
    JOIN fin.Godown g ON g.GodownId = w.GodownId
    LEFT JOIN fin.Item mi ON mi.ItemId = w.MakeItemId
    LEFT JOIN fin.Unit mu ON mu.UnitId = mi.BaseUnitId
    LEFT JOIN dbo.Users u ON u.UserId = v.CreatedBy
    LEFT JOIN dbo.Locations lo ON lo.LocationId = v.LocationId
    WHERE v.VoucherId = @out AND v.CompanyId = @CompanyId;

    SELECT s.LineNum, s.ItemId, i.Name AS ItemName, i.Code AS ItemCode, i.Barcode, i.HsnCode, un.Symbol AS UnitSymbol, CONVERT(INT, un.Decimals) AS Decimals, i.TrackBatch, i.TrackSerial, i.TrackExpiry,
           s.BatchNo, s.ExpiryDate, s.Qty, x.Rate, x.Value, s.Used, s.Back, s.Lost, s.Pending
    FROM fin.fn_JobWorkState(@out, NULL) s
    JOIN fin.JobWorkLine x ON x.JobWorkLineId = s.JobWorkLineId
    JOIN fin.Item i ON i.ItemId = s.ItemId
    JOIN fin.Unit un ON un.UnitId = i.BaseUnitId
    ORDER BY s.LineNum;

    SELECT x.LineNum, s.SerialNo, CONVERT(INT, ISNULL(o.Side, 0)) AS Side
    FROM fin.JobWorkLine x JOIN fin.JobWorkSerial s ON s.JobWorkLineId = x.JobWorkLineId
    OUTER APPLY (SELECT TOP (1) rl.Side FROM fin.JobWork r JOIN fin.Voucher rv ON rv.VoucherId = r.VoucherId AND rv.Status <> 3 JOIN fin.JobWorkLine rl ON rl.VoucherId = r.VoucherId AND rl.OutLine = x.LineNum
                 JOIN fin.JobWorkSerial rs ON rs.JobWorkLineId = rl.JobWorkLineId AND rs.SerialNo = s.SerialNo WHERE r.OutVoucherId = @out) o
    WHERE x.VoucherId = @out
    ORDER BY x.LineNum, s.SerialNo;

    SELECT v.VoucherId, v.VoucherNo, v.VoucherDate, r.GodownId, g.Name AS Godown, r.WorkerDocNo, r.HandledBy, v.Narration AS Note, CONVERT(INT, v.Status) AS Status, v.CancelReason, v.Version,
           u.FullName AS UserName, ISNULL(v.ModifiedAt, v.CreatedAt) AS At
    FROM fin.JobWork r JOIN fin.Voucher v ON v.VoucherId = r.VoucherId JOIN fin.Godown g ON g.GodownId = r.GodownId LEFT JOIN dbo.Users u ON u.UserId = v.CreatedBy
    WHERE r.OutVoucherId = @out AND r.CompanyId = @CompanyId
    ORDER BY v.VoucherId;

    SELECT x.VoucherId, x.LineNum, CONVERT(INT, x.Side) AS Side, x.OutLine, x.ItemId, i.Name AS ItemName, i.Code AS ItemCode, un.Symbol AS UnitSymbol, CONVERT(INT, un.Decimals) AS Decimals,
           x.BatchNo, x.ExpiryDate, x.Qty, x.TypedRate, m.Value, CONVERT(DECIMAL(18,6), m.Value / x.Qty) AS UnitCost,
           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM fin.JobWorkSerial s WHERE s.JobWorkLineId = x.JobWorkLineId) AS Serials
    FROM fin.JobWork r
    JOIN fin.JobWorkLine x ON x.VoucherId = r.VoucherId
    JOIN fin.Item i ON i.ItemId = x.ItemId
    JOIN fin.Unit un ON un.UnitId = i.BaseUnitId
    OUTER APPLY (SELECT MAX(o.Value) AS Value FROM fin.StockMove o WHERE o.CompanyId = @CompanyId AND o.SourceKind = 1 AND o.SourceId = x.VoucherId AND o.SourceLine = x.LineNum) m
    WHERE r.OutVoucherId = @out AND r.CompanyId = @CompanyId
    ORDER BY x.VoucherId, x.LineNum;

    SELECT c.VoucherId, CONVERT(INT, c.Kind) AS Kind, c.Name, c.Amount
    FROM fin.JobWork r JOIN fin.JobWorkCost c ON c.VoucherId = r.VoucherId
    WHERE r.OutVoucherId = @out AND r.CompanyId = @CompanyId
    ORDER BY c.VoucherId, c.LineNum;
END
GO

/* -----------------------------------------------------------------------------
   8. The challans (@Side 1) or the receipts (@Side 2) of a branch, the newest first; then the number of challans still open.
      @State (challans): 1 open, 2 closed
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_JobWork_List
    @CompanyId     INT,
    @LocationId    INT,
    @Side          TINYINT = 1,
    @WorkerId      INT = NULL,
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
    IF @State IS NOT NULL SET @ShowCancelled = 0;

    IF @Side = 1
        SELECT v.VoucherId, v.VoucherNo, v.VoucherDate, w.WorkerLedgerId, l.Name AS Worker, x.Lines, f.Name AS FirstItem, mi.Name AS MakeItem, w.MakeQty, mu.Symbol AS MakeUnit,
               x.Value, w.ReturnBy, CONVERT(INT, w.ReturnKind) AS ReturnKind, CONVERT(INT, v.Status) AS Status,
               CASE WHEN x.OpenLines = 0 THEN 3 WHEN x.Gone > 0 THEN 2 ELSE 1 END AS State, x.OpenLines, x.OpenQty, CASE WHEN x.OpenLines = 1 THEN o.Symbol END AS OpenUnit,
               CAST(NULL AS NVARCHAR(30)) AS ChallanNo, CAST(NULL AS NVARCHAR(30)) AS WorkerDocNo, CAST(NULL AS DECIMAL(18,4)) AS Qty, CAST(NULL AS NVARCHAR(20)) AS Unit, v.Narration AS Note, u.FullName AS UserName
        FROM fin.JobWork w
        JOIN fin.Voucher v ON v.VoucherId = w.VoucherId
        JOIN fin.Ledger l ON l.LedgerId = w.WorkerLedgerId
        LEFT JOIN fin.Item mi ON mi.ItemId = w.MakeItemId
        LEFT JOIN fin.Unit mu ON mu.UnitId = mi.BaseUnitId
        LEFT JOIN dbo.Users u ON u.UserId = v.CreatedBy
        CROSS APPLY (SELECT COUNT(*) AS Lines, SUM(s.Used + s.Back + s.Lost) AS Gone, SUM(CASE WHEN s.Pending > 0 THEN 1 ELSE 0 END) AS OpenLines, SUM(s.Pending) AS OpenQty,
                            (SELECT SUM(z.Value) FROM fin.JobWorkLine z WHERE z.VoucherId = v.VoucherId) AS Value FROM fin.fn_JobWorkState(v.VoucherId, NULL) s) x
        OUTER APPLY (SELECT TOP (1) i.Name FROM fin.JobWorkLine z JOIN fin.Item i ON i.ItemId = z.ItemId WHERE z.VoucherId = v.VoucherId ORDER BY z.LineNum) f
        OUTER APPLY (SELECT TOP (1) un.Symbol FROM fin.fn_JobWorkState(v.VoucherId, NULL) s JOIN fin.Item i ON i.ItemId = s.ItemId JOIN fin.Unit un ON un.UnitId = i.BaseUnitId WHERE s.Pending > 0) o
        WHERE w.CompanyId = @CompanyId AND w.LocationId = @LocationId AND w.Kind = 1
          AND (@ShowCancelled = 1 OR v.Status <> 3)
          AND (@WorkerId IS NULL OR w.WorkerLedgerId = @WorkerId)
          AND (@State IS NULL OR (@State = 1 AND x.OpenLines > 0) OR (@State = 2 AND x.OpenLines = 0))
          AND (@From IS NULL OR v.VoucherDate >= @From) AND (@To IS NULL OR v.VoucherDate <= @To)
          AND (@Search IS NULL OR v.VoucherNo LIKE @Like OR l.Name LIKE @Like OR mi.Name LIKE @Like OR v.Narration LIKE @Like OR w.WorkText LIKE @Like OR w.VehicleNo LIKE @Like OR w.EwayBillNo LIKE @Like
               OR EXISTS (SELECT 1 FROM fin.JobWorkLine z JOIN fin.Item i ON i.ItemId = z.ItemId
                          WHERE z.VoucherId = v.VoucherId AND (i.Name LIKE @Like OR i.Code LIKE @Like OR z.BatchNo LIKE @Like
                                OR EXISTS (SELECT 1 FROM fin.JobWorkSerial s WHERE s.JobWorkLineId = z.JobWorkLineId AND s.SerialNo LIKE @Like))))
        ORDER BY v.VoucherDate DESC, v.SeqNo DESC, v.VoucherId DESC
        OFFSET @Skip ROWS FETCH NEXT (@Take + 1) ROWS ONLY;
    ELSE
        SELECT v.VoucherId, v.VoucherNo, v.VoucherDate, w.WorkerLedgerId, l.Name AS Worker, x.Lines, f.Name AS FirstItem, CAST(NULL AS NVARCHAR(200)) AS MakeItem, CAST(NULL AS DECIMAL(18,4)) AS MakeQty, CAST(NULL AS NVARCHAR(20)) AS MakeUnit,
               m.Value, CAST(NULL AS DATE) AS ReturnBy, CAST(NULL AS INT) AS ReturnKind, CONVERT(INT, v.Status) AS Status, 0 AS State, 0 AS OpenLines, CAST(0 AS DECIMAL(18,4)) AS OpenQty, CAST(NULL AS NVARCHAR(20)) AS OpenUnit,
               ov.VoucherNo AS ChallanNo, w.WorkerDocNo, f.Qty, f.Unit, v.Narration AS Note, u.FullName AS UserName
        FROM fin.JobWork w
        JOIN fin.Voucher v ON v.VoucherId = w.VoucherId
        JOIN fin.Voucher ov ON ov.VoucherId = w.OutVoucherId
        JOIN fin.Ledger l ON l.LedgerId = w.WorkerLedgerId
        LEFT JOIN dbo.Users u ON u.UserId = v.CreatedBy
        CROSS APPLY (SELECT COUNT(*) AS Lines FROM fin.JobWorkLine z WHERE z.VoucherId = v.VoucherId AND z.Side = 2) x
        OUTER APPLY (SELECT TOP (1) i.Name, z.Qty, un.Symbol AS Unit FROM fin.JobWorkLine z JOIN fin.Item i ON i.ItemId = z.ItemId JOIN fin.Unit un ON un.UnitId = i.BaseUnitId
                     WHERE z.VoucherId = v.VoucherId AND z.Side = 2 ORDER BY z.LineNum) f
        OUTER APPLY (SELECT SUM(o.Value) AS Value FROM fin.JobWorkLine z JOIN fin.StockMove o ON o.CompanyId = @CompanyId AND o.SourceKind = 1 AND o.SourceId = z.VoucherId AND o.SourceLine = z.LineNum AND o.QtyIn > 0
                     WHERE z.VoucherId = v.VoucherId AND z.Side = 2) m
        WHERE w.CompanyId = @CompanyId AND w.LocationId = @LocationId AND w.Kind = 2
          AND (@ShowCancelled = 1 OR v.Status <> 3)
          AND (@WorkerId IS NULL OR w.WorkerLedgerId = @WorkerId)
          AND (@From IS NULL OR v.VoucherDate >= @From) AND (@To IS NULL OR v.VoucherDate <= @To)
          AND (@Search IS NULL OR v.VoucherNo LIKE @Like OR ov.VoucherNo LIKE @Like OR l.Name LIKE @Like OR w.WorkerDocNo LIKE @Like OR w.HandledBy LIKE @Like OR v.Narration LIKE @Like
               OR EXISTS (SELECT 1 FROM fin.JobWorkLine z JOIN fin.Item i ON i.ItemId = z.ItemId
                          WHERE z.VoucherId = v.VoucherId AND (i.Name LIKE @Like OR i.Code LIKE @Like OR z.BatchNo LIKE @Like
                                OR EXISTS (SELECT 1 FROM fin.JobWorkSerial s WHERE s.JobWorkLineId = z.JobWorkLineId AND s.SerialNo LIKE @Like))))
        ORDER BY v.VoucherDate DESC, v.SeqNo DESC, v.VoucherId DESC
        OFFSET @Skip ROWS FETCH NEXT (@Take + 1) ROWS ONLY;

    SELECT COUNT(*) AS OpenChallans
    FROM fin.JobWork w JOIN fin.Voucher v ON v.VoucherId = w.VoucherId AND v.Status <> 3
    WHERE w.CompanyId = @CompanyId AND w.LocationId = @LocationId AND w.Kind = 1 AND EXISTS (SELECT 1 FROM fin.fn_JobWorkState(v.VoucherId, NULL) s WHERE s.Pending > 0);
END
GO

/* -----------------------------------------------------------------------------
   9. The pending material: what was with the job workers at the end of a day
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_JobWork_Pending
    @CompanyId  INT,
    @LocationId INT,
    @AsOn       DATE,
    @WorkerId   INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.VoucherNo, v.VoucherDate, w.WorkerLedgerId, l.Name AS Worker, s.LineNum, s.ItemId, i.Name AS ItemName, i.Code AS ItemCode, un.Symbol AS UnitSymbol, CONVERT(INT, un.Decimals) AS Decimals,
           s.BatchNo, s.Qty AS Sent, s.Used, s.Back, s.Lost, s.Pending,
           CONVERT(DECIMAL(18,2), ROUND(ISNULL(m.Value, x.Value) * s.Pending / s.Qty, 2)) AS Value, DATEDIFF(DAY, v.VoucherDate, @AsOn) AS Days, w.ReturnBy, CONVERT(INT, w.ReturnKind) AS ReturnKind
    FROM fin.JobWork w
    JOIN fin.Voucher v ON v.VoucherId = w.VoucherId AND v.Status <> 3 AND v.VoucherDate <= @AsOn
    JOIN fin.Ledger l ON l.LedgerId = w.WorkerLedgerId
    CROSS APPLY fin.fn_JobWorkState(v.VoucherId, @AsOn) s
    JOIN fin.JobWorkLine x ON x.JobWorkLineId = s.JobWorkLineId
    JOIN fin.Item i ON i.ItemId = s.ItemId
    JOIN fin.Unit un ON un.UnitId = i.BaseUnitId
    OUTER APPLY (SELECT TOP (1) o.Value FROM fin.StockMove o WHERE o.CompanyId = @CompanyId AND o.SourceKind = 1 AND o.SourceId = v.VoucherId AND o.SourceLine = s.LineNum AND o.QtyOut > 0) m
    WHERE w.CompanyId = @CompanyId AND w.LocationId = @LocationId AND w.Kind = 1 AND s.Pending > 0 AND (@WorkerId IS NULL OR w.WorkerLedgerId = @WorkerId)
    ORDER BY l.Name, v.VoucherDate, v.SeqNo, v.VoucherId, s.LineNum;
END
GO

/* -----------------------------------------------------------------------------
   10. The procedures changed in place. Each old piece of text must be there exactly once; a procedure that has the change
       (it names fin.JobWorkLine or, for sp_Stock_Write, "in Job Work only") is left alone.
   ----------------------------------------------------------------------------- */
DECLARE @p TABLE (No INT IDENTITY(1,1) PRIMARY KEY, Name SYSNAME, Mark NVARCHAR(60), Old NVARCHAR(400), New NVARCHAR(MAX));
INSERT INTO @p (Name, Mark, Old, New) VALUES
(N'sp_Stock_Write', N'in Job Work only', N'IF EXISTS (SELECT 1 FROM @m WHERE MoveDate IS NULL)',
 N'-- a job worker''s godown is used by Job Work, In transit by Branch Transfer; what already uses one can still be changed
    IF NOT (@SourceKind = 1 AND EXISTS (SELECT 1 FROM fin.Voucher v WHERE v.VoucherId = @SourceId AND v.CompanyId = @CompanyId AND v.VoucherTypeId IN (17, 18)))
        SELECT TOP (1) @msg = g.Name + CASE g.Kind WHEN 5 THEN N'' is the stock at a job worker: goods go in and out of it in Job Work only.'' ELSE N'' is used by branch transfers only.'' END
        FROM @m m JOIN fin.Godown g ON g.GodownId = m.GodownId AND g.Kind IN (5, 9)
        WHERE NOT EXISTS (SELECT 1 FROM fin.StockMove o WHERE o.CompanyId = @CompanyId AND o.SourceKind = @SourceKind AND o.SourceId = @SourceId AND o.GodownId = m.GodownId);
    IF @msg IS NOT NULL THROW 51010, @msg, 1;
    IF EXISTS (SELECT 1 FROM @m WHERE MoveDate IS NULL)'),
(N'sp_StockCost_Load', N'fin.JobWorkLine', N'WHEN v.VoucherTypeId = 13 AND m.QtyIn > 0 THEN j.Value END AS FixedValue,',
 N'WHEN v.VoucherTypeId = 13 AND m.QtyIn > 0 THEN j.Value WHEN jw.Side = 2 THEN jm.Value END AS FixedValue,
           CONVERT(BIT, CASE WHEN v.VoucherTypeId IN (17, 20) OR jw.Side = 4 THEN 1 ELSE 0 END) AS Moved,'),
(N'sp_StockCost_Load', N'fin.JobWorkLine', N'LEFT JOIN fin.Voucher v ON m.SourceKind = 1 AND v.VoucherId = m.SourceId',
 N'LEFT JOIN fin.Voucher v ON m.SourceKind = 1 AND v.VoucherId = m.SourceId
    LEFT JOIN fin.JobWorkLine jw ON v.VoucherTypeId = 18 AND jw.VoucherId = v.VoucherId AND jw.LineNum = m.SourceLine
    OUTER APPLY (SELECT d.Value FROM fin.fn_JobWorkMade(@CompanyId, m.SourceId) d WHERE jw.Side = 2 AND d.LineNum = m.SourceLine) jm'),
(N'sp_StockCost_Apply', N'fin.JobWorkLine', N'    COMMIT TRANSACTION;',
 N'    /* and what a job worker made from it */
    IF @Follow = 1
        MERGE fin.CostRecalcQueue AS q
        USING (SELECT j.ItemId, MIN(c.MoveDate) AS FromDate FROM @changed c JOIN fin.JobWorkLine j ON j.VoucherId = c.SourceId AND j.CompanyId = @CompanyId AND j.Side = 2 AND j.TypedRate IS NULL
               WHERE c.SourceKind = 1 AND c.QtyOut > 0 GROUP BY j.ItemId) AS n
           ON q.CompanyId = @CompanyId AND q.ItemId = n.ItemId AND q.LocationId = @LocationId
        WHEN MATCHED AND n.FromDate < q.FromDate THEN UPDATE SET FromDate = n.FromDate, QueuedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHEN NOT MATCHED THEN INSERT (CompanyId, ItemId, LocationId, FromDate) VALUES (@CompanyId, n.ItemId, @LocationId, n.FromDate);

    COMMIT TRANSACTION;'),
(N'sp_StockSummary', N'fin.JobWorkLine', N'v.VoucherTypeId = 20 AND v.LocationId = @LocationId',
 N'(v.VoucherTypeId IN (17, 20) OR (v.VoucherTypeId = 18 AND EXISTS (SELECT 1 FROM fin.JobWorkLine w WHERE w.VoucherId = v.VoucherId AND w.LineNum = m.SourceLine AND w.Side = 4)))
      AND v.LocationId = @LocationId'),
(N'sp_StockItemLedger', N'fin.JobWorkLine', N'WHEN v.VoucherTypeId = 20 THEN 2 WHEN m.QtyOut', N'WHEN v.VoucherTypeId IN (17, 18, 20) THEN 2 WHEN m.QtyOut'),
(N'sp_StockItemLedger', N'fin.JobWorkLine', N'AND (@GodownId IS NOT NULL OR ISNULL(v.VoucherTypeId, 0) <> 20);',
 N'AND (@GodownId IS NOT NULL OR ISNULL(v.VoucherTypeId, 0) NOT IN (17, 20))
      AND (@GodownId IS NOT NULL OR ISNULL(v.VoucherTypeId, 0) <> 18 OR NOT EXISTS (SELECT 1 FROM fin.JobWorkLine w WHERE w.VoucherId = v.VoucherId AND w.LineNum = m.SourceLine AND w.Side = 4));'),
(N'sp_StockItemLedger', N'fin.JobWorkLine', N'CASE WHEN r.VoucherTypeId = 15 THEN N''to '' + tb.LocationName',
 N'CASE WHEN r.VoucherTypeId = 17 AND r.QtyOut > 0 THEN N''sent to '' + p.Name
                WHEN r.VoucherTypeId = 17 THEN N''from '' + (SELECT og.Name FROM fin.JobWork w JOIN fin.Godown og ON og.GodownId = w.GodownId WHERE w.VoucherId = r.SourceId)
                WHEN r.VoucherTypeId = 18 THEN (SELECT CASE w.Side WHEN 2 THEN N''made by '' WHEN 3 THEN N''used by '' WHEN 4 THEN N''back unused from '' ELSE N''lost at '' END
                                                FROM fin.JobWorkLine w WHERE w.VoucherId = r.SourceId AND w.LineNum = r.SourceLine) + p.Name
                WHEN r.VoucherTypeId = 15 THEN N''to '' + tb.LocationName');

DECLARE @name SYSNAME, @mark NVARCHAR(60), @old NVARCHAR(400), @new NVARCHAR(MAX), @sql NVARCHAR(MAX), @at INT, @no INT, @last INT, @why NVARCHAR(300);
DECLARE procs CURSOR LOCAL STATIC FOR SELECT Name, MAX(Mark) FROM @p GROUP BY Name ORDER BY MIN(No);
OPEN procs;
FETCH NEXT FROM procs INTO @name, @mark;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @sql = OBJECT_DEFINITION(OBJECT_ID(N'fin.' + @name));
    IF @sql IS NULL BEGIN SET @why = N'fin.' + @name + N' is missing: run the earlier Finance scripts first.'; THROW 51000, @why, 1; END
    IF CHARINDEX(@mark, @sql) = 0
    BEGIN
        SELECT @no = MIN(No), @last = MAX(No) FROM @p WHERE Name = @name;
        WHILE @no <= @last
        BEGIN
            SELECT @old = Old, @new = New FROM @p WHERE No = @no;
            SET @at = CHARINDEX(@old, @sql);
            IF @at = 0 OR CHARINDEX(@old, @sql, @at + 1) > 0
            BEGIN SET @why = N'fin.' + @name + N' is not as expected; it was not changed (' + LEFT(@old, 80) + N').'; THROW 51000, @why, 1; END
            SET @sql = STUFF(@sql, @at, DATALENGTH(@old) / 2, @new);
            SET @no = @no + 1;
        END
        SET @at = CHARINDEX(N'PROCEDURE fin.' + @name, @sql);
        IF @at = 0 BEGIN SET @why = N'fin.' + @name + N' is not as expected; it was not changed.'; THROW 51000, @why, 1; END
        SET @sql = N'CREATE OR ALTER ' + SUBSTRING(@sql, @at, LEN(@sql));
        EXEC sys.sp_executesql @sql;
    END
    FETCH NEXT FROM procs INTO @name, @mark;
END
CLOSE procs;
DEALLOCATE procs;
GO

PRINT 'Finance Job Work (page 44) is in place.';
GO

SET NOEXEC OFF;
GO
