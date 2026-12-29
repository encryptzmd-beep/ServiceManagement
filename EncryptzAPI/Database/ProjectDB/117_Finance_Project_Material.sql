/* =============================================================================
   ProjectDB · 117 · Finance › Inventory › Project Material (page 49)

   Goods taken from the stock of a branch for a project, what came back, and what each project used at the cost of the stock.
   Nothing is posted: the purchase is already in the books.

   ADDS
     fin.VoucherType           21 Project Material Issue (PMI), 22 Project Material Return (PMR)
     fin.ProjectMaterial       one issue or return: the project, the godown, who took or brought the goods
     fin.ProjectMaterialLine   its items; a return line names the issue line it comes back from
     fin.ProjectMaterialSerial the serial numbers of a line
     fin.fn_ProjectMaterialMoves / _Open   what was issued and taken back with its cost; what can still come back
     fin.sp_ProjectMaterial_Issue / _Return / _Cancel / _Get / _List / _Projects / _Open / _Report / _Cost

   CHANGES IN PLACE (nothing else in them is touched; a procedure that has the change is left alone)
     fin.sp_StockCost_Load     goods that come back take the cost they went out at
     fin.sp_StockItemLedger, sp_StockBatches, sp_StockBatchMoves, sp_SerialList, sp_SerialHistory   name the project
     fin.fn_StockWentOut, sp_StockAnalysis_Ageing   issued goods count as used; what comes back is not new stock

   Runs AFTER 116. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in Users & Roles (MainDB 136).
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
ELSE IF OBJECT_ID('fin.sp_GrossProfit') IS NULL OR OBJECT_ID('fin.JobWorkLine') IS NULL OR OBJECT_ID('fin.sp_SerialList') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 112 to 116 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The voucher types and their tables (kept when cancelled)
   ----------------------------------------------------------------------------- */
INSERT INTO fin.VoucherType (VoucherTypeId, Name, ShortCode, HasItems, StockEffect, PostsLedger, IsGstDocument, SortOrder)
SELECT t.Id, t.Name, t.Code, 1, t.Stock, 0, 0, t.Id
FROM (VALUES (21, N'Project Material Issue', 'PMI', 2), (22, N'Project Material Return', 'PMR', 1)) t (Id, Name, Code, Stock)
WHERE NOT EXISTS (SELECT 1 FROM fin.VoucherType x WHERE x.VoucherTypeId = t.Id);
GO
IF OBJECT_ID('fin.ProjectMaterial') IS NULL
CREATE TABLE fin.ProjectMaterial
(
    VoucherId    INT           NOT NULL CONSTRAINT PK_fin_ProjectMaterial PRIMARY KEY CONSTRAINT FK_fin_ProjectMaterial_Voucher REFERENCES fin.Voucher (VoucherId),
    CompanyId    INT           NOT NULL,
    ProjectId    INT           NOT NULL CONSTRAINT DF_fin_ProjectMaterial_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId   INT           NOT NULL,                 -- the branch
    Kind         TINYINT       NOT NULL,                 -- 1 issued, 2 taken back
    FinProjectId INT           NOT NULL CONSTRAINT FK_fin_ProjectMaterial_Project REFERENCES fin.Project (FinProjectId),
    GodownId     INT           NOT NULL CONSTRAINT FK_fin_ProjectMaterial_Godown REFERENCES fin.Godown (GodownId),   -- out of it, or back into it
    HandledBy    NVARCHAR(100) NULL,                     -- who took the goods, or brought them back
    CONSTRAINT CK_fin_ProjectMaterial_Kind CHECK (Kind IN (1, 2))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_ProjectMaterial_Project' AND object_id = OBJECT_ID('fin.ProjectMaterial'))
    CREATE INDEX IX_fin_ProjectMaterial_Project ON fin.ProjectMaterial (CompanyId, LocationId, FinProjectId, Kind);
GO
IF OBJECT_ID('fin.ProjectMaterialLine') IS NULL
CREATE TABLE fin.ProjectMaterialLine
(
    ProjectMaterialLineId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_ProjectMaterialLine PRIMARY KEY,
    VoucherId    INT            NOT NULL CONSTRAINT FK_fin_ProjectMaterialLine_Voucher REFERENCES fin.ProjectMaterial (VoucherId) ON DELETE CASCADE,
    CompanyId    INT            NOT NULL,
    LineNum      INT            NOT NULL,                -- the line of its stock movement too (fin.StockMove.SourceLine)
    IssueLineId  INT            NULL CONSTRAINT FK_fin_ProjectMaterialLine_Issue REFERENCES fin.ProjectMaterialLine (ProjectMaterialLineId),   -- a return: the issue line it comes back from
    ItemId       INT            NOT NULL CONSTRAINT FK_fin_ProjectMaterialLine_Item REFERENCES fin.Item (ItemId),
    BatchNo      NVARCHAR(40)   NULL,
    BatchKey     AS (ISNULL(BatchNo, N'')) PERSISTED,
    ExpiryDate   DATE           NULL,
    Qty          DECIMAL(18,4)  NOT NULL,                -- base unit
    CONSTRAINT UX_fin_ProjectMaterialLine_Line UNIQUE (VoucherId, LineNum),
    CONSTRAINT CK_fin_ProjectMaterialLine_Qty CHECK (Qty > 0)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_ProjectMaterialLine_Issue' AND object_id = OBJECT_ID('fin.ProjectMaterialLine'))
    CREATE INDEX IX_fin_ProjectMaterialLine_Issue ON fin.ProjectMaterialLine (IssueLineId) INCLUDE (VoucherId, Qty) WHERE IssueLineId IS NOT NULL;
GO
IF OBJECT_ID('fin.ProjectMaterialSerial') IS NULL
CREATE TABLE fin.ProjectMaterialSerial
(
    ProjectMaterialLineId INT  NOT NULL CONSTRAINT FK_fin_ProjectMaterialSerial_Line REFERENCES fin.ProjectMaterialLine (ProjectMaterialLineId) ON DELETE CASCADE,
    SerialNo     NVARCHAR(60)  NOT NULL,
    CompanyId    INT           NOT NULL,
    CONSTRAINT PK_fin_ProjectMaterialSerial PRIMARY KEY (ProjectMaterialLineId, SerialNo)
);
GO

/* -----------------------------------------------------------------------------
   2. What was issued (+) and taken back (-) in a period, with its cost: the cost of its stock movement.
      NoCost 1 = the cost of the goods is not known yet
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_ProjectMaterialMoves (@CompanyId INT, @LocationId INT, @From DATE, @To DATE)
RETURNS TABLE
AS
RETURN
    SELECT p.VoucherId, CONVERT(INT, p.Kind) AS Kind, p.FinProjectId, x.LineNum, x.ItemId, x.Qty, ISNULL(m.Value, 0) AS Value, CASE WHEN ISNULL(m.Value, 0) = 0 THEN 1 ELSE 0 END AS NoCost
    FROM fin.ProjectMaterial p
    JOIN fin.Voucher v ON v.VoucherId = p.VoucherId AND v.Status <> 3 AND v.VoucherDate >= @From AND v.VoucherDate <= @To
    JOIN fin.ProjectMaterialLine x ON x.VoucherId = p.VoucherId
    LEFT JOIN fin.StockMove m ON m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = p.VoucherId AND m.SourceLine = x.LineNum
    WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId;
GO

/* Every line of the issues of a project: what came back, what can still come back */
CREATE OR ALTER FUNCTION fin.fn_ProjectMaterialOpen (@CompanyId INT, @LocationId INT, @FinProjectId INT)
RETURNS TABLE
AS
RETURN
    SELECT x.ProjectMaterialLineId AS IssueLineId, x.VoucherId, v.VoucherNo, v.VoucherDate, v.SeqNo, x.LineNum, x.ItemId, x.BatchNo, x.ExpiryDate, x.Qty, b.Back, x.Qty - b.Back AS Pending
    FROM fin.ProjectMaterial p
    JOIN fin.Voucher v ON v.VoucherId = p.VoucherId AND v.Status <> 3
    JOIN fin.ProjectMaterialLine x ON x.VoucherId = p.VoucherId
    CROSS APPLY (SELECT ISNULL(SUM(r.Qty), 0) AS Back FROM fin.ProjectMaterialLine r JOIN fin.Voucher rv ON rv.VoucherId = r.VoucherId AND rv.Status <> 3 WHERE r.IssueLineId = x.ProjectMaterialLineId) b
    WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND p.FinProjectId = @FinProjectId AND p.Kind = 1;
GO

/* -----------------------------------------------------------------------------
   3. Issue goods to a project (or change an issue nothing came back from).
      @Lines [{ itemId, batchNo, qty, serials }]      Result: Success, Message, VoucherId, VoucherNo, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ProjectMaterial_Issue
    @CompanyId    INT,
    @LocationId   INT,
    @VoucherId    INT = 0,
    @Version      INT = NULL,
    @VoucherDate  DATE,
    @FinProjectId INT,
    @GodownId     INT,
    @HandledBy    NVARCHAR(100) = NULL,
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
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @msg NVARCHAR(400), @warnings NVARCHAR(MAX);
    SELECT @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N''), @VoucherId = ISNULL(@VoucherId, 0);

    CREATE TABLE #x (LineNum INT IDENTITY(1,1) PRIMARY KEY, ItemId INT, BatchNo NVARCHAR(40), BatchKey NVARCHAR(40), ExpiryDate DATE, Qty DECIMAL(18,4), Serials NVARCHAR(MAX));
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
    UPDATE x SET Serials = N'[]' FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE i.TrackSerial = 0;
    INSERT INTO #s (LineNum, SerialNo)
    SELECT x.LineNum, LTRIM(RTRIM(f.value)) FROM #x x CROSS APPLY OPENJSON(x.Serials) f WHERE LTRIM(RTRIM(f.value)) <> N'';

    BEGIN TRANSACTION;
    EXEC fin.sp_Books_Turn @CompanyId;

    /* the saved copy */
    DECLARE @status TINYINT, @ver INT, @by NVARCHAR(150), @at DATETIME2(0), @no NVARCHAR(30), @seq INT, @oldDate DATE, @oldGodown INT, @oldProject INT, @back NVARCHAR(30);
    IF @VoucherId > 0
    BEGIN
        SELECT @status = v.Status, @ver = v.Version, @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt), @no = v.VoucherNo, @oldDate = v.VoucherDate, @oldGodown = p.GodownId, @oldProject = p.FinProjectId
        FROM fin.Voucher v WITH (UPDLOCK, HOLDLOCK) JOIN fin.ProjectMaterial p ON p.VoucherId = v.VoucherId LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
        WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 21;
        SELECT TOP (1) @back = rv.VoucherNo FROM fin.ProjectMaterialLine x JOIN fin.ProjectMaterialLine r ON r.IssueLineId = x.ProjectMaterialLineId JOIN fin.Voucher rv ON rv.VoucherId = r.VoucherId AND rv.Status <> 3
        WHERE x.VoucherId = @VoucherId ORDER BY rv.VoucherId DESC;
        SET @msg = CASE WHEN @status IS NULL THEN N'Project material not found in this branch.'
                        WHEN @status = 3 THEN N'A cancelled issue cannot be changed.'
                        WHEN @back IS NOT NULL THEN @no + N' cannot be changed: goods came back from it (' + @back + N').'
                        WHEN @Version IS NULL OR @Version <> @ver THEN N'Changed by ' + ISNULL(@by, N'someone else') + N' at ' + FORMAT(@at, 'HH:mm') + N'. Reload to see the latest.' END;
    END

    DECLARE @project NVARCHAR(150), @open BIT;
    SELECT @project = p.Name, @open = CASE WHEN p.IsActive = 1 AND p.Status = 1 THEN 1 ELSE 0 END
    FROM fin.Project p WHERE p.FinProjectId = @FinProjectId AND p.CompanyId = @CompanyId AND p.LocationId = @LocationId;
    DECLARE @booksStart DATE = TRY_CAST(NULLIF((SELECT TOP (1) SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate'), N'') AS DATE);
    DECLARE @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId);
    IF @msg IS NULL
        SET @msg = CASE
            WHEN @VoucherDate IS NULL THEN N'Enter the date.'
            WHEN @booksStart IS NOT NULL AND @VoucherDate < @booksStart THEN N'The date is before the books start (' + FORMAT(@booksStart, 'dd-MM-yyyy') + N').'
            WHEN @lock IS NOT NULL AND (@VoucherDate <= @lock OR @oldDate <= @lock) THEN N'Books are locked up to ' + FORMAT(@lock, 'dd-MM-yyyy') + N'. Choose a later date, or reopen the books for correction.'
            WHEN @VoucherDate > CAST(@now AS DATE) THEN N'Goods cannot be issued on a future date.'
            WHEN NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId) THEN N'Choose a branch.'
            WHEN @project IS NULL THEN N'Choose a project of this branch.'
            WHEN @open = 0 AND ISNULL(@oldProject, 0) <> @FinProjectId THEN @project + N' is closed. Open it in Finance Settings (Cost centres & projects), or choose another project.'
            WHEN NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND CompanyId = @CompanyId AND LocationId = @LocationId AND (IsActive = 1 OR GodownId = @oldGodown)) THEN N'Choose the godown the goods leave.'
            WHEN EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND Kind IN (5, 9)) THEN N'Goods are issued from a godown of the branch, not from In transit or a job worker.'
            WHEN NOT EXISTS (SELECT 1 FROM #x) THEN N'Add at least one item to issue.'
            WHEN EXISTS (SELECT 1 FROM #x x WHERE NOT EXISTS (SELECT 1 FROM fin.Item i WHERE i.ItemId = x.ItemId AND i.CompanyId = @CompanyId)) THEN N'Item not found.'
        END;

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

    -- an issue of a project that is closed by now can be corrected, but no more goods go to it
    IF @msg IS NULL AND @open = 0
        SELECT TOP (1) @msg = @project + N' is closed: not more of ' + i.Name + N' can be issued than before.'
        FROM (SELECT ItemId, SUM(Qty) AS Qty FROM #x GROUP BY ItemId) x JOIN fin.Item i ON i.ItemId = x.ItemId
        WHERE x.Qty > (SELECT ISNULL(SUM(o.Qty), 0) FROM fin.ProjectMaterialLine o WHERE o.VoucherId = @VoucherId AND o.ItemId = x.ItemId);

    DECLARE @first BIT = CASE WHEN @VoucherId = 0 THEN 1 ELSE 0 END;
    IF @msg IS NULL AND @first = 1
        EXEC fin.sp_BranchTransfer_NewNo @CompanyId = @CompanyId, @LocationId = @LocationId, @VoucherTypeId = 21, @SeriesId = @SeriesId, @PeriodKey = @PeriodKey, @Template = @Template, @ManualNo = @ManualNo,
             @No = @no OUTPUT, @Seq = @seq OUTPUT, @Msg = @msg OUTPUT;
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END

    /* the expiry of a batch as it is in stock */
    UPDATE x SET ExpiryDate = (SELECT MAX(m.ExpiryDate) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.ItemId = x.ItemId AND m.BatchKey = x.BatchKey)
    FROM #x x WHERE x.BatchKey <> N'';

    IF @first = 1
    BEGIN
        SET @ver = 1;
        -- Amount 0: nothing is posted, and what the stock costs is shown only to those who may see it
        INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Narration, Amount, Status, Version, CreatedBy, CreatedAt, GodownId, FinProjectId)
        VALUES (@CompanyId, @LocationId, 21, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @Note, 0, 1, 1, @UserId, @now, @GodownId, @FinProjectId);
        SET @VoucherId = SCOPE_IDENTITY();
        INSERT INTO fin.ProjectMaterial (VoucherId, CompanyId, LocationId, Kind, FinProjectId, GodownId, HandledBy)
        VALUES (@VoucherId, @CompanyId, @LocationId, 1, @FinProjectId, @GodownId, @HandledBy);
    END
    ELSE
    BEGIN
        SET @ver = @ver + 1;
        UPDATE fin.Voucher SET VoucherDate = @VoucherDate, Narration = @Note, GodownId = @GodownId, FinProjectId = @FinProjectId, Version = @ver, ModifiedBy = @UserId, ModifiedAt = @now WHERE VoucherId = @VoucherId;
        UPDATE fin.ProjectMaterial SET FinProjectId = @FinProjectId, GodownId = @GodownId, HandledBy = @HandledBy WHERE VoucherId = @VoucherId;
        -- the lines of its cancelled returns point at the old lines: they keep their item and quantity, not the link
        UPDATE r SET IssueLineId = NULL FROM fin.ProjectMaterialLine r JOIN fin.ProjectMaterialLine x ON x.ProjectMaterialLineId = r.IssueLineId WHERE x.VoucherId = @VoucherId;
        DELETE FROM fin.ProjectMaterialLine WHERE VoucherId = @VoucherId;
    END
    INSERT INTO fin.ProjectMaterialLine (VoucherId, CompanyId, LineNum, ItemId, BatchNo, ExpiryDate, Qty)
    SELECT @VoucherId, @CompanyId, LineNum, ItemId, BatchNo, ExpiryDate, Qty FROM #x ORDER BY LineNum;
    INSERT INTO fin.ProjectMaterialSerial (ProjectMaterialLineId, SerialNo, CompanyId)
    SELECT DISTINCT l.ProjectMaterialLineId, s.SerialNo, @CompanyId FROM #s s JOIN fin.ProjectMaterialLine l ON l.VoucherId = @VoucherId AND l.LineNum = s.LineNum;

    DECLARE @moves NVARCHAR(MAX) = (
        SELECT x.LineNum AS [lineNo], @LocationId AS locationId, @GodownId AS godownId, x.ItemId AS itemId, x.BatchNo AS batchNo, x.ExpiryDate AS expiryDate, @VoucherDate AS [date],
               0 AS qtyIn, x.Qty AS qtyOut, JSON_QUERY(x.Serials) AS serials
        FROM #x x ORDER BY x.LineNum FOR JSON PATH);
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = @moves, @Warnings = @warnings OUTPUT;

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, @ver, CASE WHEN @first = 1 THEN 'C' ELSE 'U' END,
           (SELECT @no AS voucherNo, CONVERT(CHAR(10), @VoucherDate, 23) AS voucherDate, @project AS project, (SELECT Name FROM fin.Godown WHERE GodownId = @GodownId) AS godown, @HandledBy AS handledBy, @Note AS narration,
                   (SELECT i.Name AS item, x.BatchNo AS batch, x.Qty AS qty, u.Symbol AS unit,
                           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM #s s WHERE s.LineNum = x.LineNum) AS serials
                    FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId ORDER BY x.LineNum FOR JSON PATH) AS items
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, @no + CASE WHEN @first = 1 THEN N' saved: issued to ' + @project + N'.' ELSE N' changed.' END AS Message, @VoucherId AS VoucherId, @no AS VoucherNo, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   4. Take goods back from a project: each line comes off one issue line, at the cost it went out at.
      A return is not changed; it is cancelled and made again.
      @Lines [{ issueLineId, qty, serials }]      Result: Success, Message, VoucherId, VoucherNo, Warnings
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ProjectMaterial_Return
    @CompanyId    INT,
    @LocationId   INT,
    @VoucherDate  DATE,
    @FinProjectId INT,
    @GodownId     INT,
    @HandledBy    NVARCHAR(100) = NULL,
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
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @msg NVARCHAR(400), @warnings NVARCHAR(MAX), @VoucherId INT, @no NVARCHAR(30), @seq INT;
    SET @ManualNo = NULLIF(LTRIM(RTRIM(@ManualNo)), N'');

    CREATE TABLE #x (LineNum INT IDENTITY(1,1) PRIMARY KEY, IssueLineId INT, Qty DECIMAL(18,4), Serials NVARCHAR(MAX), ItemId INT, BatchNo NVARCHAR(40), ExpiryDate DATE, Pending DECIMAL(18,4), IssueNo NVARCHAR(30), IssueDate DATE, Rate DECIMAL(18,4));
    CREATE TABLE #s (LineNum INT, SerialNo NVARCHAR(60));
    BEGIN TRY
        INSERT INTO #x (IssueLineId, Qty, Serials)
        SELECT j.issueLineId, j.qty, ISNULL(j.serials, N'[]')
        FROM OPENJSON(ISNULL(@Lines, N'[]')) a CROSS APPLY OPENJSON(a.value) WITH (issueLineId INT, qty DECIMAL(18,4), serials NVARCHAR(MAX) AS JSON) j
        ORDER BY CAST(a.[key] AS INT);
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success, N'The lines could not be read.' AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END CATCH

    BEGIN TRANSACTION;
    EXEC fin.sp_Books_Turn @CompanyId;
    UPDATE x SET ItemId = o.ItemId, BatchNo = o.BatchNo, ExpiryDate = o.ExpiryDate, Pending = o.Pending, IssueNo = o.VoucherNo, IssueDate = o.VoucherDate,
                 Rate = (SELECT MAX(m.Value / m.QtyOut) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = o.VoucherId AND m.SourceLine = o.LineNum AND m.QtyOut > 0)
    FROM #x x JOIN fin.fn_ProjectMaterialOpen(@CompanyId, @LocationId, @FinProjectId) o ON o.IssueLineId = x.IssueLineId;
    UPDATE x SET Serials = N'[]' FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId WHERE i.TrackSerial = 0;
    INSERT INTO #s (LineNum, SerialNo) SELECT x.LineNum, LTRIM(RTRIM(f.value)) FROM #x x CROSS APPLY OPENJSON(x.Serials) f WHERE LTRIM(RTRIM(f.value)) <> N'';

    DECLARE @project NVARCHAR(150) = (SELECT Name FROM fin.Project WHERE FinProjectId = @FinProjectId AND CompanyId = @CompanyId AND LocationId = @LocationId);
    DECLARE @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId);
    SET @msg = CASE
        WHEN @VoucherDate IS NULL THEN N'Enter the date.'
        WHEN @lock IS NOT NULL AND @VoucherDate <= @lock THEN N'Books are locked up to ' + FORMAT(@lock, 'dd-MM-yyyy') + N'. Choose a later date, or reopen the books for correction.'
        WHEN @VoucherDate > CAST(@now AS DATE) THEN N'Goods cannot come back on a future date.'
        WHEN @project IS NULL THEN N'Choose a project of this branch.'
        WHEN NOT EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND CompanyId = @CompanyId AND LocationId = @LocationId AND IsActive = 1) THEN N'Choose the godown the goods go into.'
        WHEN EXISTS (SELECT 1 FROM fin.Godown WHERE GodownId = @GodownId AND Kind IN (5, 9)) THEN N'Goods come back into a godown of the branch, not into In transit or a job worker''s.'
        WHEN NOT EXISTS (SELECT 1 FROM #x) THEN N'Type the quantity of what came back.'
        WHEN EXISTS (SELECT 1 FROM #x WHERE ItemId IS NULL) THEN N'An issue was changed or cancelled. Reload to see what is with the project.'
        WHEN EXISTS (SELECT 1 FROM #x GROUP BY IssueLineId HAVING COUNT(*) > 1) THEN N'A line is there twice.' END;
    IF @msg IS NULL
        SELECT TOP (1) @msg = CASE WHEN ISNULL(x.Qty, 0) <= 0 THEN N'Type the quantity of ' + i.Name + N'.'
                                   WHEN @VoucherDate < x.IssueDate THEN i.Name + N' was issued on ' + FORMAT(x.IssueDate, 'dd-MM-yyyy') + N' (' + x.IssueNo + N'): it cannot come back before that.'
                                   WHEN x.Qty > x.Pending THEN i.Name + N': only ' + FORMAT(x.Pending, '0.####') + N' ' + u.Symbol + N' of ' + x.IssueNo + N' can still come back.'
                                   WHEN x.Qty <> ROUND(x.Qty, u.Decimals) THEN N'The quantity of ' + i.Name + N' has too many decimals (' + u.Symbol + N' takes ' + CAST(u.Decimals AS NVARCHAR(2)) + N').'
                                   ELSE N'Tick one serial number for each piece of ' + i.Name + N'.' END
        FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
        WHERE ISNULL(x.Qty, 0) <= 0 OR @VoucherDate < x.IssueDate OR x.Qty > x.Pending OR x.Qty <> ROUND(x.Qty, u.Decimals)
           OR (i.TrackSerial = 1 AND x.Qty <> (SELECT COUNT(DISTINCT s.SerialNo) FROM #s s WHERE s.LineNum = x.LineNum))
        ORDER BY x.LineNum;
    IF @msg IS NULL
        SELECT TOP (1) @msg = N'Serial number ' + s.SerialNo + N' is not with the project on ' + x.IssueNo + N'.'
        FROM #s s JOIN #x x ON x.LineNum = s.LineNum
        WHERE NOT EXISTS (SELECT 1 FROM fin.ProjectMaterialSerial o WHERE o.ProjectMaterialLineId = x.IssueLineId AND o.SerialNo = s.SerialNo)
           OR EXISTS (SELECT 1 FROM fin.ProjectMaterialLine r JOIN fin.Voucher rv ON rv.VoucherId = r.VoucherId AND rv.Status <> 3 JOIN fin.ProjectMaterialSerial rs ON rs.ProjectMaterialLineId = r.ProjectMaterialLineId
                      WHERE r.IssueLineId = x.IssueLineId AND rs.SerialNo = s.SerialNo);
    IF @msg IS NULL
        EXEC fin.sp_BranchTransfer_NewNo @CompanyId = @CompanyId, @LocationId = @LocationId, @VoucherTypeId = 22, @SeriesId = @SeriesId, @PeriodKey = @PeriodKey, @Template = @Template, @ManualNo = @ManualNo,
             @No = @no OUTPUT, @Seq = @seq OUTPUT, @Msg = @msg OUTPUT;
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS VoucherId, CAST(NULL AS NVARCHAR(30)) AS VoucherNo, CAST(NULL AS NVARCHAR(MAX)) AS Warnings;
        RETURN;
    END

    INSERT INTO fin.Voucher (CompanyId, LocationId, VoucherTypeId, SeriesId, VoucherNo, SeqNo, PeriodKey, VoucherDate, Narration, Amount, Status, Version, CreatedBy, CreatedAt, GodownId, FinProjectId)
    VALUES (@CompanyId, @LocationId, 22, @SeriesId, @no, @seq, ISNULL(@PeriodKey, 'ALL'), @VoucherDate, @Note, 0, 1, 1, @UserId, @now, @GodownId, @FinProjectId);
    SET @VoucherId = SCOPE_IDENTITY();
    INSERT INTO fin.ProjectMaterial (VoucherId, CompanyId, LocationId, Kind, FinProjectId, GodownId, HandledBy) VALUES (@VoucherId, @CompanyId, @LocationId, 2, @FinProjectId, @GodownId, @HandledBy);
    INSERT INTO fin.ProjectMaterialLine (VoucherId, CompanyId, LineNum, IssueLineId, ItemId, BatchNo, ExpiryDate, Qty)
    SELECT @VoucherId, @CompanyId, LineNum, IssueLineId, ItemId, BatchNo, ExpiryDate, Qty FROM #x ORDER BY LineNum;
    INSERT INTO fin.ProjectMaterialSerial (ProjectMaterialLineId, SerialNo, CompanyId)
    SELECT DISTINCT l.ProjectMaterialLineId, s.SerialNo, @CompanyId FROM #s s JOIN fin.ProjectMaterialLine l ON l.VoucherId = @VoucherId AND l.LineNum = s.LineNum;

    DECLARE @moves NVARCHAR(MAX) = (
        SELECT x.LineNum AS [lineNo], @LocationId AS locationId, @GodownId AS godownId, x.ItemId AS itemId, x.BatchNo AS batchNo, x.ExpiryDate AS expiryDate, @VoucherDate AS [date],
               x.Qty AS qtyIn, 0 AS qtyOut, ISNULL(x.Rate, 0) AS rate, JSON_QUERY(x.Serials) AS serials
        FROM #x x ORDER BY x.LineNum FOR JSON PATH);
    EXEC fin.sp_Stock_Write @CompanyId = @CompanyId, @SourceKind = 1, @SourceId = @VoucherId, @Moves = @moves, @Warnings = @warnings OUTPUT;

    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    SELECT @CompanyId, @VoucherId, 1, 'C',
           (SELECT @no AS voucherNo, CONVERT(CHAR(10), @VoucherDate, 23) AS voucherDate, @project AS project, (SELECT Name FROM fin.Godown WHERE GodownId = @GodownId) AS godown, @HandledBy AS handledBy, @Note AS narration,
                   (SELECT i.Name AS item, x.BatchNo AS batch, x.Qty AS qty, u.Symbol AS unit, x.IssueNo AS issue,
                           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), s.SerialNo), N', ') WITHIN GROUP (ORDER BY s.SerialNo) FROM #s s WHERE s.LineNum = x.LineNum) AS serials
                    FROM #x x JOIN fin.Item i ON i.ItemId = x.ItemId JOIN fin.Unit u ON u.UnitId = i.BaseUnitId ORDER BY x.LineNum FOR JSON PATH) AS items
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           @UserId, @now, @Ip;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, @no + N' saved: back in stock from ' + @project + N'.' AS Message, @VoucherId AS VoucherId, @no AS VoucherNo, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   5. Cancel. An issue only while nothing came back from it.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ProjectMaterial_Cancel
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
            @kind TINYINT, @back NVARCHAR(30), @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId);

    BEGIN TRANSACTION;
    EXEC fin.sp_Books_Turn @CompanyId;
    SELECT @status = v.Status, @no = v.VoucherNo, @ver = v.Version, @on = v.VoucherDate, @by = u.FullName, @at = ISNULL(v.ModifiedAt, v.CreatedAt), @kind = p.Kind
    FROM fin.Voucher v WITH (UPDLOCK, HOLDLOCK) JOIN fin.ProjectMaterial p ON p.VoucherId = v.VoucherId LEFT JOIN dbo.Users u ON u.UserId = ISNULL(v.ModifiedBy, v.CreatedBy)
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId IN (21, 22);
    SELECT TOP (1) @back = rv.VoucherNo FROM fin.ProjectMaterialLine x JOIN fin.ProjectMaterialLine r ON r.IssueLineId = x.ProjectMaterialLineId JOIN fin.Voucher rv ON rv.VoucherId = r.VoucherId AND rv.Status <> 3
    WHERE x.VoucherId = @VoucherId ORDER BY rv.VoucherId DESC;
    SET @msg = CASE WHEN @status IS NULL THEN N'Project material not found in this branch.'
                    WHEN @status = 3 THEN @no + N' is already cancelled.'
                    WHEN @Reason IS NULL THEN N'Type why ' + @no + N' is cancelled.'
                    WHEN @on <= @lock THEN N'Books are locked up to ' + FORMAT(@lock, 'dd-MM-yyyy') + N'. Reopen the books for correction.'
                    WHEN @back IS NOT NULL THEN N'Goods came back from ' + @no + N'. Cancel ' + @back + N' first.'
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
    SELECT CAST(1 AS BIT) AS Success, @no + CASE @kind WHEN 1 THEN N' cancelled: the goods are back in stock.' ELSE N' cancelled: the goods are with the project again.' END AS Message,
           @VoucherId AS VoucherId, @no AS VoucherNo, @warnings AS Warnings;
END
GO

/* -----------------------------------------------------------------------------
   6. One issue or return.   1 header   2 lines   3 serial numbers   4 the returns of an issue
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ProjectMaterial_Get
    @CompanyId  INT,
    @LocationId INT,
    @VoucherId  INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, CONVERT(INT, p.Kind) AS Kind, v.VoucherNo, v.SeriesId, v.VoucherDate, p.FinProjectId, pr.Name AS ProjectName, c.Name AS CostCentre, cl.Name AS CustomerName,
           CAST(CASE WHEN pr.IsActive = 1 AND pr.Status = 1 THEN 1 ELSE 0 END AS BIT) AS ProjectOpen, p.GodownId, g.Name AS Godown, p.HandledBy, v.Narration AS Note,
           CONVERT(INT, v.Status) AS Status, v.CancelReason, v.Version, u.FullName AS UserName, ISNULL(v.ModifiedAt, v.CreatedAt) AS At, lo.LocationName AS BranchName,
           (SELECT COUNT(*) FROM fin.CostRecalcQueue q WHERE q.CompanyId = @CompanyId AND q.LocationId = @LocationId) AS Updating,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x
            WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId AND (x.SeqNo < v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId < v.VoucherId))
            ORDER BY x.SeqNo DESC, x.VoucherId DESC) AS PreviousId,
           (SELECT TOP (1) x.VoucherId FROM fin.Voucher x
            WHERE x.CompanyId = v.CompanyId AND x.SeriesId = v.SeriesId AND x.LocationId = v.LocationId AND (x.SeqNo > v.SeqNo OR (x.SeqNo = v.SeqNo AND x.VoucherId > v.VoucherId))
            ORDER BY x.SeqNo, x.VoucherId) AS NextId
    FROM fin.Voucher v
    JOIN fin.ProjectMaterial p ON p.VoucherId = v.VoucherId
    JOIN fin.Project pr ON pr.FinProjectId = p.FinProjectId
    LEFT JOIN fin.CostCentre c ON c.CostCentreId = pr.CostCentreId
    LEFT JOIN fin.Ledger cl ON cl.LedgerId = pr.CustomerLedgerId
    JOIN fin.Godown g ON g.GodownId = p.GodownId
    LEFT JOIN dbo.Users u ON u.UserId = v.CreatedBy
    LEFT JOIN dbo.Locations lo ON lo.LocationId = v.LocationId
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId;

    SELECT x.LineNum, x.ProjectMaterialLineId AS LineId, x.IssueLineId, sv.VoucherNo AS IssueNo, sv.VoucherId AS IssueId, x.ItemId, i.Name AS ItemName, i.Code AS ItemCode, i.Barcode, un.Symbol AS UnitSymbol, CONVERT(INT, un.Decimals) AS Decimals,
           i.TrackBatch, i.TrackSerial, i.TrackExpiry, x.BatchNo, x.ExpiryDate, x.Qty,
           (SELECT ISNULL(SUM(r.Qty), 0) FROM fin.ProjectMaterialLine r JOIN fin.Voucher rv ON rv.VoucherId = r.VoucherId AND rv.Status <> 3 WHERE r.IssueLineId = x.ProjectMaterialLineId) AS Back,
           m.Value, CONVERT(DECIMAL(18,6), m.Value / x.Qty) AS UnitCost
    FROM fin.ProjectMaterial p
    JOIN fin.ProjectMaterialLine x ON x.VoucherId = p.VoucherId
    JOIN fin.Item i ON i.ItemId = x.ItemId
    JOIN fin.Unit un ON un.UnitId = i.BaseUnitId
    LEFT JOIN fin.ProjectMaterialLine s ON s.ProjectMaterialLineId = x.IssueLineId
    LEFT JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
    OUTER APPLY (SELECT MAX(o.Value) AS Value FROM fin.StockMove o WHERE o.CompanyId = @CompanyId AND o.SourceKind = 1 AND o.SourceId = x.VoucherId AND o.SourceLine = x.LineNum) m
    WHERE p.VoucherId = @VoucherId AND p.CompanyId = @CompanyId AND p.LocationId = @LocationId
    ORDER BY x.LineNum;

    SELECT x.ProjectMaterialLineId AS LineId, s.SerialNo
    FROM fin.ProjectMaterial p JOIN fin.ProjectMaterialLine x ON x.VoucherId = p.VoucherId JOIN fin.ProjectMaterialSerial s ON s.ProjectMaterialLineId = x.ProjectMaterialLineId
    WHERE p.VoucherId = @VoucherId AND p.CompanyId = @CompanyId AND p.LocationId = @LocationId
    ORDER BY x.LineNum, s.SerialNo;

    SELECT DISTINCT rv.VoucherId, rv.VoucherNo, rv.VoucherDate
    FROM fin.ProjectMaterial p JOIN fin.ProjectMaterialLine x ON x.VoucherId = p.VoucherId JOIN fin.ProjectMaterialLine r ON r.IssueLineId = x.ProjectMaterialLineId
    JOIN fin.Voucher rv ON rv.VoucherId = r.VoucherId AND rv.Status <> 3
    WHERE p.VoucherId = @VoucherId AND p.CompanyId = @CompanyId AND p.LocationId = @LocationId
    ORDER BY rv.VoucherId;
END
GO

/* -----------------------------------------------------------------------------
   7. The issues (@Kind 1), the returns (2) or both (NULL) of a branch, the newest first; then how many and their cost.
      With @ItemId only the vouchers with that item, with its quantity and cost.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ProjectMaterial_List
    @CompanyId     INT,
    @LocationId    INT,
    @Kind          TINYINT = 1,
    @FinProjectId  INT = NULL,
    @ItemId        INT = NULL,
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
    IF @Take IS NULL OR @Take < 1 OR @Take > 5000 SET @Take = 100;
    DECLARE @Like NVARCHAR(210) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    SELECT v.VoucherId, v.VoucherDate, v.SeqNo, v.Status
    INTO #v
    FROM fin.ProjectMaterial p
    JOIN fin.Voucher v ON v.VoucherId = p.VoucherId
    JOIN fin.Project pr ON pr.FinProjectId = p.FinProjectId
    WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND (@Kind IS NULL OR p.Kind = @Kind)
      AND (@ShowCancelled = 1 OR v.Status <> 3)
      AND (@FinProjectId IS NULL OR p.FinProjectId = @FinProjectId)
      AND (@ItemId IS NULL OR EXISTS (SELECT 1 FROM fin.ProjectMaterialLine z WHERE z.VoucherId = v.VoucherId AND z.ItemId = @ItemId))
      AND (@From IS NULL OR v.VoucherDate >= @From) AND (@To IS NULL OR v.VoucherDate <= @To)
      AND (@Search IS NULL OR v.VoucherNo LIKE @Like OR pr.Name LIKE @Like OR p.HandledBy LIKE @Like OR v.Narration LIKE @Like
           OR EXISTS (SELECT 1 FROM fin.ProjectMaterialLine z JOIN fin.Item i ON i.ItemId = z.ItemId
                      WHERE z.VoucherId = v.VoucherId AND (i.Name LIKE @Like OR i.Code LIKE @Like OR z.BatchNo LIKE @Like
                            OR EXISTS (SELECT 1 FROM fin.ProjectMaterialSerial s WHERE s.ProjectMaterialLineId = z.ProjectMaterialLineId AND s.SerialNo LIKE @Like))));

    SELECT v.VoucherId, v.VoucherNo, v.VoucherDate, CONVERT(INT, p.Kind) AS Kind, p.FinProjectId, pr.Name AS ProjectName, g.Name AS Godown, p.HandledBy, v.Narration AS Note, CONVERT(INT, v.Status) AS Status, u.FullName AS UserName,
           x.Lines, x.Items, x.Qty, CASE WHEN x.Lines = 1 OR @ItemId IS NOT NULL THEN x.Unit END AS Unit, x.Value, CAST(CASE WHEN x.Back > 0 THEN 1 ELSE 0 END AS BIT) AS PartBack
    FROM #v k
    JOIN fin.Voucher v ON v.VoucherId = k.VoucherId
    JOIN fin.ProjectMaterial p ON p.VoucherId = v.VoucherId
    JOIN fin.Project pr ON pr.FinProjectId = p.FinProjectId
    JOIN fin.Godown g ON g.GodownId = p.GodownId
    LEFT JOIN dbo.Users u ON u.UserId = v.CreatedBy
    CROSS APPLY (SELECT COUNT(*) AS Lines, STRING_AGG(CONVERT(NVARCHAR(MAX), i.Name), N', ') WITHIN GROUP (ORDER BY z.LineNum) AS Items, SUM(z.Qty) AS Qty, MIN(un.Symbol) AS Unit, SUM(m.Value) AS Value, SUM(b.Back) AS Back
                 FROM fin.ProjectMaterialLine z
                 JOIN fin.Item i ON i.ItemId = z.ItemId
                 JOIN fin.Unit un ON un.UnitId = i.BaseUnitId
                 OUTER APPLY (SELECT MAX(o.Value) AS Value FROM fin.StockMove o WHERE o.CompanyId = @CompanyId AND o.SourceKind = 1 AND o.SourceId = z.VoucherId AND o.SourceLine = z.LineNum) m
                 OUTER APPLY (SELECT SUM(r.Qty) AS Back FROM fin.ProjectMaterialLine r JOIN fin.Voucher rv ON rv.VoucherId = r.VoucherId AND rv.Status <> 3 WHERE r.IssueLineId = z.ProjectMaterialLineId) b
                 WHERE z.VoucherId = v.VoucherId AND (@ItemId IS NULL OR z.ItemId = @ItemId)) x
    ORDER BY k.VoucherDate DESC, p.Kind DESC, k.SeqNo DESC, k.VoucherId DESC
    OFFSET @Skip ROWS FETCH NEXT (@Take + 1) ROWS ONLY;

    SELECT (SELECT COUNT(*) FROM #v WHERE Status <> 3) AS Vouchers,
           ISNULL((SELECT SUM(CASE WHEN @Kind IS NULL AND p.Kind = 2 THEN -m.Value ELSE m.Value END)
                   FROM #v k JOIN fin.ProjectMaterial p ON p.VoucherId = k.VoucherId JOIN fin.StockMove m ON m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = k.VoucherId
                   WHERE k.Status <> 3 AND (@ItemId IS NULL OR m.ItemId = @ItemId)), 0) AS Value;
END
GO

/* -----------------------------------------------------------------------------
   8. The projects of the branch besides General (and General when it has material), with their material so far.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ProjectMaterial_Projects
    @CompanyId  INT,
    @LocationId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT p.FinProjectId, p.Name, c.Name AS CostCentre, l.Name AS CustomerName, CAST(CASE WHEN p.IsActive = 1 AND p.Status = 1 THEN 1 ELSE 0 END AS BIT) AS IsOpen, ISNULL(m.Value, 0) AS Value,
           CAST(CASE WHEN m.FinProjectId IS NULL THEN 0 ELSE 1 END AS BIT) AS HasMaterial
    FROM fin.Project p
    JOIN fin.CostCentre c ON c.CostCentreId = p.CostCentreId
    LEFT JOIN fin.Ledger l ON l.LedgerId = p.CustomerLedgerId
    LEFT JOIN (SELECT x.FinProjectId, SUM(CASE x.Kind WHEN 1 THEN x.Value ELSE -x.Value END) AS Value FROM fin.fn_ProjectMaterialMoves(@CompanyId, @LocationId, '19000101', '99991231') x GROUP BY x.FinProjectId) m ON m.FinProjectId = p.FinProjectId
    WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND (p.IsDefault = 0 OR m.FinProjectId IS NOT NULL)
    ORDER BY p.Name, p.FinProjectId;
END
GO

/* What can still come back from a project: its open issue lines, the oldest first; then their serial numbers */
CREATE OR ALTER PROCEDURE fin.sp_ProjectMaterial_Open
    @CompanyId    INT,
    @LocationId   INT,
    @FinProjectId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT o.IssueLineId, o.VoucherId AS IssueId, o.VoucherNo AS IssueNo, o.VoucherDate AS IssueDate, o.ItemId, i.Name AS ItemName, i.Code AS ItemCode, i.Barcode, un.Symbol AS UnitSymbol, CONVERT(INT, un.Decimals) AS Decimals,
           i.TrackBatch, i.TrackSerial, i.TrackExpiry, o.BatchNo, o.ExpiryDate, o.Qty AS Issued, o.Back, o.Pending, CONVERT(DECIMAL(18,6), m.Value / o.Qty) AS UnitCost
    FROM fin.fn_ProjectMaterialOpen(@CompanyId, @LocationId, @FinProjectId) o
    JOIN fin.Item i ON i.ItemId = o.ItemId
    JOIN fin.Unit un ON un.UnitId = i.BaseUnitId
    OUTER APPLY (SELECT MAX(x.Value) AS Value FROM fin.StockMove x WHERE x.CompanyId = @CompanyId AND x.SourceKind = 1 AND x.SourceId = o.VoucherId AND x.SourceLine = o.LineNum) m
    WHERE o.Pending > 0
    ORDER BY o.VoucherDate, o.SeqNo, o.VoucherId, o.LineNum;

    SELECT o.IssueLineId AS LineId, s.SerialNo
    FROM fin.fn_ProjectMaterialOpen(@CompanyId, @LocationId, @FinProjectId) o
    JOIN fin.ProjectMaterialSerial s ON s.ProjectMaterialLineId = o.IssueLineId
    WHERE o.Pending > 0 AND NOT EXISTS (SELECT 1 FROM fin.ProjectMaterialLine r JOIN fin.Voucher rv ON rv.VoucherId = r.VoucherId AND rv.Status <> 3 JOIN fin.ProjectMaterialSerial rs ON rs.ProjectMaterialLineId = r.ProjectMaterialLineId
                                        WHERE r.IssueLineId = o.IssueLineId AND rs.SerialNo = s.SerialNo)
    ORDER BY o.IssueLineId, s.SerialNo;
END
GO

/* -----------------------------------------------------------------------------
   9. What the projects used in a period, by project and item; then how many vouchers; then the items whose cost is still being worked out. And only the cost of each project.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ProjectMaterial_Report
    @CompanyId    INT,
    @LocationId   INT,
    @From         DATE,
    @To           DATE,
    @FinProjectId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT x.* INTO #x FROM fin.fn_ProjectMaterialMoves(@CompanyId, @LocationId, @From, @To) x WHERE @FinProjectId IS NULL OR x.FinProjectId = @FinProjectId OPTION (RECOMPILE);

    SELECT x.FinProjectId, p.Name AS ProjectName, c.Name AS CostCentre, l.Name AS CustomerName, x.ItemId, i.Name AS ItemName, i.Code AS ItemCode, un.Symbol AS UnitSymbol, CONVERT(INT, un.Decimals) AS Decimals,
           x.Issued, x.Back, x.IssuedValue, x.BackValue, CAST(x.NoCost AS BIT) AS NoCost
    FROM (SELECT FinProjectId, ItemId, SUM(CASE Kind WHEN 1 THEN Qty ELSE 0 END) AS Issued, SUM(CASE Kind WHEN 2 THEN Qty ELSE 0 END) AS Back,
                 SUM(CASE Kind WHEN 1 THEN Value ELSE 0 END) AS IssuedValue, SUM(CASE Kind WHEN 2 THEN Value ELSE 0 END) AS BackValue, MAX(NoCost) AS NoCost
          FROM #x GROUP BY FinProjectId, ItemId) x
    JOIN fin.Project p ON p.FinProjectId = x.FinProjectId
    LEFT JOIN fin.CostCentre c ON c.CostCentreId = p.CostCentreId
    LEFT JOIN fin.Ledger l ON l.LedgerId = p.CustomerLedgerId
    JOIN fin.Item i ON i.ItemId = x.ItemId
    JOIN fin.Unit un ON un.UnitId = i.BaseUnitId
    ORDER BY p.Name, p.FinProjectId, x.IssuedValue - x.BackValue DESC, i.Name;

    SELECT COUNT(DISTINCT CASE Kind WHEN 1 THEN VoucherId END) AS Issues, COUNT(DISTINCT CASE Kind WHEN 2 THEN VoucherId END) AS Returns FROM #x;

    SELECT q.ItemId, i.Name FROM fin.CostRecalcQueue q JOIN fin.Item i ON i.ItemId = q.ItemId WHERE q.CompanyId = @CompanyId AND q.LocationId = @LocationId ORDER BY i.Name;
END
GO

/* For Gross Profit by project */
CREATE OR ALTER PROCEDURE fin.sp_ProjectMaterial_Cost
    @CompanyId  INT,
    @LocationId INT,
    @From       DATE,
    @To         DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT p.FinProjectId, p.Name, c.Name AS CostCentre, SUM(CASE x.Kind WHEN 1 THEN x.Value ELSE -x.Value END) AS Material
    FROM fin.fn_ProjectMaterialMoves(@CompanyId, @LocationId, @From, @To) x
    JOIN fin.Project p ON p.FinProjectId = x.FinProjectId
    LEFT JOIN fin.CostCentre c ON c.CostCentreId = p.CostCentreId
    GROUP BY p.FinProjectId, p.Name, c.Name
    OPTION (RECOMPILE);
END
GO

/* -----------------------------------------------------------------------------
   10. Changed in place, as script 112 does. Each old piece of text must be there exactly once; one that names fin.ProjectMaterial is left alone.
   ----------------------------------------------------------------------------- */
DECLARE @p TABLE (No INT IDENTITY(1,1) PRIMARY KEY, Name SYSNAME, Old NVARCHAR(400), New NVARCHAR(MAX));
DECLARE @who NVARCHAR(400) = N'(SELECT CASE pm.Kind WHEN 1 THEN N''used by project '' ELSE N''back from project '' END + pp.Name FROM fin.ProjectMaterial pm JOIN fin.Project pp ON pp.FinProjectId = pm.FinProjectId WHERE pm.VoucherId = r.SourceId)';
INSERT INTO @p (Name, Old, New) VALUES
(N'sp_StockCost_Load', N'f.StockMoveId AS FromMoveId', N'ISNULL(f.StockMoveId, pf.StockMoveId) AS FromMoveId'),
(N'sp_StockCost_Load', N'OUTER APPLY (SELECT d.Value FROM fin.fn_StockJournalMade(',
 N'OUTER APPLY (SELECT TOP (1) o.StockMoveId   -- goods back from a project: the issue they went out on (fin.ProjectMaterial)
                 FROM fin.ProjectMaterialLine pb JOIN fin.ProjectMaterialLine pi ON pi.ProjectMaterialLineId = pb.IssueLineId
                 JOIN fin.StockMove o ON o.CompanyId = @CompanyId AND o.SourceKind = 1 AND o.SourceId = pi.VoucherId AND o.SourceLine = pi.LineNum AND o.QtyOut > 0 AND o.ItemId = @ItemId AND o.LocationId = @LocationId
                 WHERE v.VoucherTypeId = 22 AND pb.VoucherId = v.VoucherId AND pb.LineNum = m.SourceLine) pf
    OUTER APPLY (SELECT d.Value FROM fin.fn_StockJournalMade('),
(N'sp_StockItemLedger', N'WHEN v.VoucherTypeId = 7 THEN 4 ELSE 0 END AS DayRank', N'WHEN v.VoucherTypeId IN (7, 22) THEN 4 ELSE 0 END AS DayRank'),
(N'sp_StockItemLedger', N'CASE WHEN r.VoucherTypeId = 17 AND r.QtyOut > 0 THEN', N'CASE WHEN r.VoucherTypeId IN (21, 22) THEN ' + @who + N'
                WHEN r.VoucherTypeId = 17 AND r.QtyOut > 0 THEN'),
(N'sp_StockBatchMoves', N'WHEN v.VoucherTypeId = 7 THEN 4 ELSE 0 END AS DayRank', N'WHEN v.VoucherTypeId IN (7, 22) THEN 4 ELSE 0 END AS DayRank'),
(N'sp_StockBatchMoves', N'CASE WHEN r.VoucherTypeId = 18 THEN (SELECT', N'CASE WHEN r.VoucherTypeId IN (21, 22) THEN ' + @who + N'
                WHEN r.VoucherTypeId = 18 THEN (SELECT'),
(N'sp_StockBatches', N'CASE WHEN v.VoucherTypeId = 7 THEN 1 ELSE 0 END', N'CASE WHEN v.VoucherTypeId IN (7, 22) THEN 1 ELSE 0 END'),
(N'sp_StockBatches', N'WHEN f.VoucherTypeId = 13 THEN N''Made here''', N'WHEN f.VoucherTypeId = 13 THEN N''Made here''
                WHEN f.VoucherTypeId = 22 THEN N''Back from a project''   -- fin.ProjectMaterial'),
(N'sp_SerialList', N'CASE WHEN m.VoucherTypeId = 7 THEN 1 ELSE 0 END', N'CASE WHEN m.VoucherTypeId IN (7, 22) THEN 1 ELSE 0 END'),
(N'sp_SerialList', N'WHEN c.VoucherTypeId = 13 THEN N''Stock Journal''', N'WHEN c.VoucherTypeId = 13 THEN N''Stock Journal''
                WHEN c.VoucherTypeId = 21 THEN (SELECT pp.Name FROM fin.ProjectMaterial pm JOIN fin.Project pp ON pp.FinProjectId = pm.FinProjectId WHERE pm.VoucherId = c.SourceId)'),
(N'sp_SerialList', N'WHEN f.VoucherTypeId = 13 THEN N''Made here''', N'WHEN f.VoucherTypeId = 13 THEN N''Made here''
                WHEN f.VoucherTypeId = 22 THEN N''Back from a project'''),
(N'sp_SerialHistory', N'WHEN r.VoucherTypeId = 17 THEN N''sent to '' + p.Name', N'WHEN r.VoucherTypeId = 17 THEN N''sent to '' + p.Name
                WHEN r.VoucherTypeId IN (21, 22) THEN ' + @who),
(N'fn_StockWentOut', N'v.VoucherTypeId IN (1, 11, 13, 15)', N'v.VoucherTypeId IN (1, 11, 13, 15, 21 /* fin.ProjectMaterial */)'),
(N'fn_StockWentOut', N'(v.VoucherTypeId = 7', N'(v.VoucherTypeId IN (7, 22)'),
(N'sp_StockAnalysis_Ageing', N'v.VoucherTypeId IN (7, 14)', N'v.VoucherTypeId IN (7, 14, 22 /* fin.ProjectMaterial */)');

DECLARE @name SYSNAME, @old NVARCHAR(400), @new NVARCHAR(MAX), @sql NVARCHAR(MAX), @at INT, @no INT, @last INT, @why NVARCHAR(300), @kind NVARCHAR(20);
DECLARE procs CURSOR LOCAL STATIC FOR SELECT Name FROM @p GROUP BY Name ORDER BY MIN(No);
OPEN procs;
FETCH NEXT FROM procs INTO @name;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @sql = OBJECT_DEFINITION(OBJECT_ID(N'fin.' + @name));
    IF @sql IS NULL BEGIN SET @why = N'fin.' + @name + N' is missing: run the earlier Finance scripts first.'; THROW 51000, @why, 1; END
    IF CHARINDEX(N'fin.ProjectMaterial', @sql) = 0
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
        SET @kind = CASE WHEN @name LIKE N'fn[_]%' THEN N'FUNCTION' ELSE N'PROCEDURE' END;
        SET @at = CHARINDEX(@kind + N' fin.' + @name, @sql);
        IF @at = 0 BEGIN SET @why = N'fin.' + @name + N' is not as expected; it was not changed.'; THROW 51000, @why, 1; END
        SET @sql = N'CREATE OR ALTER ' + SUBSTRING(@sql, @at, LEN(@sql));
        EXEC sys.sp_executesql @sql;
    END
    FETCH NEXT FROM procs INTO @name;
END
CLOSE procs;
DEALLOCATE procs;
GO

PRINT 'Finance Project Material (page 49) is in place.';
GO

SET NOEXEC OFF;
GO
