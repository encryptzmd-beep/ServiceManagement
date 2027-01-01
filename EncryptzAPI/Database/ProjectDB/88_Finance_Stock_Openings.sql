/* =============================================================================
   ProjectDB (company database) · 88 · Finance: stock openings (page 25)
   -----------------------------------------------------------------------------
   The goods on hand on the books start date, per branch, godown and batch, with the
   serial numbers of serial items. Shown in Finance › Masters › Opening Balances, tab Stock.

     fin.StockOpening        one row per branch × godown × item × batch: qty and rate (base unit)
     fin.StockOpeningSerial  the serial numbers of a serial item's row

   The value of a branch (sum of Qty × Rate) is the opening of the system ledger
   Opening Stock (SystemKey OPENING_STOCK, Stock-in-Hand) of that branch, written by
   fin.sp_StockOpening_Recompute, never typed (fin.sp_Opening_Save refuses stock ledgers).

     fin.sp_StockOpening_List          the item grid of one branch (or all), with totals
     fin.sp_StockOpening_Detail        the rows and serials of one item in a branch
     fin.sp_StockOpening_Save          replaces the rows of the given items in a branch (JSON)
     fin.sp_StockOpening_Recompute     the Opening Stock ledger of a branch
     fin.sp_StockOpening_FromSpareParts  spare parts stock of a branch with no opening yet
     fin.sp_Item_StockOpeningUse       an item's openings per branch (the item form locks)
     fin.sp_Item_List                  redefined: with the opening stock

   Runs AFTER 86/87 (items) and 64/68 (openings, godowns). Run in EACH company database
   (select it first; no USE on purpose). SAFE TO RE-RUN: only adds. Nothing is visible to
   users until Finance is switched on.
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
ELSE IF OBJECT_ID('fin.Item') IS NULL OR OBJECT_ID('fin.Godown') IS NULL OR OBJECT_ID('fin.OpeningBill') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no Finance items, godowns or openings yet. Run scripts 64, 68 and 86 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.StockOpening') IS NULL
CREATE TABLE fin.StockOpening
(
    StockOpeningId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_StockOpening PRIMARY KEY,
    CompanyId      INT            NOT NULL,
    ProjectId      INT            NOT NULL CONSTRAINT DF_fin_StockOpening_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId     INT            NOT NULL,                 -- the branch
    GodownId       INT            NOT NULL CONSTRAINT FK_fin_StockOpening_Godown REFERENCES fin.Godown (GodownId),
    ItemId         INT            NOT NULL CONSTRAINT FK_fin_StockOpening_Item REFERENCES fin.Item (ItemId),
    BatchNo        NVARCHAR(40)   NULL,                     -- items that track batches
    BatchKey       AS (ISNULL(BatchNo, N'')) PERSISTED,
    MfgDate        DATE           NULL,
    ExpiryDate     DATE           NULL,                     -- items that track expiry
    Qty            DECIMAL(18,4)  NOT NULL,                 -- base unit
    Rate           DECIMAL(18,4)  NOT NULL,                 -- per base unit
    Amount         AS (CONVERT(DECIMAL(18,2), ROUND(Qty * Rate, 2))) PERSISTED,
    CreatedBy      INT            NULL,
    CreatedAt      DATETIME2(0)   NOT NULL CONSTRAINT DF_fin_StockOpening_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy     INT            NULL,
    ModifiedAt     DATETIME2(0)   NULL,
    RowVer         ROWVERSION     NOT NULL,
    CONSTRAINT CK_fin_StockOpening_Qty CHECK (Qty > 0),
    CONSTRAINT CK_fin_StockOpening_Rate CHECK (Rate >= 0),
    CONSTRAINT CK_fin_StockOpening_Dates CHECK (ExpiryDate IS NULL OR MfgDate IS NULL OR ExpiryDate >= MfgDate)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_StockOpening_Row' AND object_id = OBJECT_ID('fin.StockOpening'))
    CREATE UNIQUE INDEX UX_fin_StockOpening_Row ON fin.StockOpening (CompanyId, LocationId, GodownId, ItemId, BatchKey);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_StockOpening_Item' AND object_id = OBJECT_ID('fin.StockOpening'))
    CREATE INDEX IX_fin_StockOpening_Item ON fin.StockOpening (CompanyId, ItemId) INCLUDE (LocationId, Qty, Amount);
GO

IF OBJECT_ID('fin.StockOpeningSerial') IS NULL
CREATE TABLE fin.StockOpeningSerial
(
    StockOpeningSerialId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_StockOpeningSerial PRIMARY KEY,
    StockOpeningId       INT           NOT NULL CONSTRAINT FK_fin_StockOpeningSerial_Row REFERENCES fin.StockOpening (StockOpeningId) ON DELETE CASCADE,
    CompanyId            INT           NOT NULL,
    ItemId               INT           NOT NULL,
    SerialNo             NVARCHAR(60)  NOT NULL
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_StockOpeningSerial_No' AND object_id = OBJECT_ID('fin.StockOpeningSerial'))
    CREATE UNIQUE INDEX UX_fin_StockOpeningSerial_No ON fin.StockOpeningSerial (CompanyId, ItemId, SerialNo);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_StockOpeningSerial_Row' AND object_id = OBJECT_ID('fin.StockOpeningSerial'))
    CREATE INDEX IX_fin_StockOpeningSerial_Row ON fin.StockOpeningSerial (StockOpeningId);
GO

/* -----------------------------------------------------------------------------
   2. The Opening Stock ledger of a branch = the value of its stock openings (Dr)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockOpening_Recompute
    @CompanyId  INT,
    @LocationId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @LedgerId INT = (SELECT TOP (1) LedgerId FROM fin.Ledger WHERE CompanyId = @CompanyId AND SystemKey = 'OPENING_STOCK');
    IF @LedgerId IS NULL RETURN;
    DECLARE @Value DECIMAL(18,2) = ISNULL((SELECT SUM(Amount) FROM fin.StockOpening WHERE CompanyId = @CompanyId AND LocationId = @LocationId), 0);

    IF @Value = 0
        DELETE FROM fin.LedgerOpening WHERE LedgerId = @LedgerId AND LocationId = @LocationId;
    ELSE IF EXISTS (SELECT 1 FROM fin.LedgerOpening WHERE LedgerId = @LedgerId AND LocationId = @LocationId)
        UPDATE fin.LedgerOpening SET Amount = @Value, DrCr = 'D' WHERE LedgerId = @LedgerId AND LocationId = @LocationId;
    ELSE
        INSERT INTO fin.LedgerOpening (LedgerId, LocationId, CompanyId, Amount, DrCr) VALUES (@LedgerId, @LocationId, @CompanyId, @Value, 'D');
END
GO

/* -----------------------------------------------------------------------------
   3. The grid: active goods that keep stock (and any item that has an opening), with the
      opening of the branch (@LocationId NULL = all branches added up, read only).
      @Chip 0 all, 1 with stock, 2 without, 3 batch / serial items.
      Result 1: totals and the setting; result 2: the rows of the page.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockOpening_List
    @CompanyId  INT,
    @LocationId INT = NULL,
    @GroupId    INT = NULL,          -- with its sub-groups; 0 = Primary
    @Find       NVARCHAR(100) = NULL,
    @Chip       TINYINT = 0,
    @Skip       INT = 0,
    @Take       INT = 200
AS
BEGIN
    SET NOCOUNT ON;
    SET @Find = NULLIF(LTRIM(RTRIM(@Find)), N'');
    IF @Take IS NULL OR @Take < 1 OR @Take > 5000 SET @Take = 200;
    IF @Skip IS NULL OR @Skip < 0 SET @Skip = 0;
    DECLARE @Like NVARCHAR(110) = N'%' + REPLACE(REPLACE(REPLACE(@Find, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    DECLARE @groups TABLE (ItemGroupId INT PRIMARY KEY);
    IF @GroupId > 0
    BEGIN
        ;WITH t AS (SELECT ItemGroupId, 0 AS Depth FROM fin.ItemGroup WHERE ItemGroupId = @GroupId AND CompanyId = @CompanyId
                   UNION ALL SELECT g.ItemGroupId, t.Depth + 1 FROM fin.ItemGroup g JOIN t ON g.ParentId = t.ItemGroupId WHERE t.Depth < 50)
        INSERT INTO @groups SELECT DISTINCT ItemGroupId FROM t;
    END

    SELECT o.ItemId, SUM(o.Qty) AS Qty, SUM(o.Amount) AS Amount, COUNT(*) AS RowsCount,
           COUNT(DISTINCT o.GodownId) AS GodownCount, SUM(CASE WHEN o.BatchNo IS NULL THEN 0 ELSE 1 END) AS BatchCount,
           MIN(o.GodownId) AS GodownId, MIN(o.Rate) AS Rate, MAX(CONVERT(BIGINT, o.RowVer)) AS Version
    INTO #o
    FROM fin.StockOpening o
    WHERE o.CompanyId = @CompanyId AND (@LocationId IS NULL OR o.LocationId = @LocationId)
    GROUP BY o.ItemId;

    SELECT i.ItemId
    INTO #base
    FROM fin.Item i
    LEFT JOIN #o o ON o.ItemId = i.ItemId
    WHERE i.CompanyId = @CompanyId
      AND ((i.Kind = 1 AND i.MaintainStock = 1 AND i.IsActive = 1) OR o.ItemId IS NOT NULL)
      AND (@GroupId IS NULL OR (@GroupId = 0 AND i.ItemGroupId IS NULL) OR i.ItemGroupId IN (SELECT ItemGroupId FROM @groups))
      AND (@Find IS NULL OR i.Name LIKE @Like OR i.Code LIKE @Like OR i.Barcode LIKE @Like);

    SELECT TRY_CONVERT(DATE, (SELECT NULLIF(SettingValue, N'') FROM fin.Setting
                              WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate')) AS BooksStart,
           CAST(CASE WHEN (SELECT SettingValue FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0
                           AND SettingKey = 'Stock.MultipleGodowns') = N'1' THEN 1 ELSE 0 END AS BIT) AS MultipleGodowns,
           (SELECT COUNT(*) FROM #base) AS ItemCount,
           (SELECT COUNT(*) FROM #base b JOIN #o o ON o.ItemId = b.ItemId) AS WithStock,
           ISNULL((SELECT SUM(o.Amount) FROM #base b JOIN #o o ON o.ItemId = b.ItemId), 0) AS Value,
           ISNULL((SELECT SUM(Amount) FROM fin.StockOpening WHERE CompanyId = @CompanyId AND (@LocationId IS NULL OR LocationId = @LocationId)), 0) AS BranchValue;

    SELECT i.ItemId, i.Name, i.Code, i.ItemGroupId, g.Name AS GroupName,
           CASE WHEN pg.ItemGroupId IS NULL THEN g.Name ELSE pg.Name + N' ' + NCHAR(8250) + N' ' + g.Name END AS GroupPath,
           u.Symbol AS UnitSymbol, u.Decimals, i.TrackBatch, i.TrackExpiry, i.TrackSerial, i.PurchaseRate, i.IsActive,
           ISNULL(o.Qty, 0) AS Qty, ISNULL(o.Amount, 0) AS Amount, ISNULL(o.RowsCount, 0) AS RowsCount,
           ISNULL(o.GodownCount, 0) AS GodownCount, ISNULL(o.BatchCount, 0) AS BatchCount,
           (SELECT COUNT(*) FROM fin.StockOpeningSerial s JOIN fin.StockOpening x ON x.StockOpeningId = s.StockOpeningId
            WHERE x.CompanyId = @CompanyId AND x.ItemId = i.ItemId AND (@LocationId IS NULL OR x.LocationId = @LocationId)) AS SerialCount,
           CASE WHEN o.RowsCount = 1 THEN o.GodownId END AS GodownId,
           CASE WHEN o.RowsCount = 1 THEN gd.Name END AS GodownName,
           CASE WHEN o.RowsCount = 1 THEN o.Rate END AS Rate,
           ISNULL(o.Version, 0) AS Version,
           COUNT(*) OVER () AS Total
    FROM #base b
    JOIN fin.Item i ON i.ItemId = b.ItemId
    JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    LEFT JOIN fin.ItemGroup g ON g.ItemGroupId = i.ItemGroupId
    LEFT JOIN fin.ItemGroup pg ON pg.ItemGroupId = g.ParentId
    LEFT JOIN #o o ON o.ItemId = i.ItemId
    LEFT JOIN fin.Godown gd ON gd.GodownId = o.GodownId
    WHERE (@Chip = 0 OR (@Chip = 1 AND o.ItemId IS NOT NULL) OR (@Chip = 2 AND o.ItemId IS NULL)
           OR (@Chip = 3 AND (i.TrackBatch = 1 OR i.TrackSerial = 1)))
    ORDER BY CASE WHEN g.ItemGroupId IS NULL THEN 1 ELSE 0 END,
             CASE WHEN pg.ItemGroupId IS NULL THEN g.Name ELSE pg.Name + N' ' + NCHAR(8250) + N' ' + g.Name END, i.Name
    OFFSET @Skip ROWS FETCH NEXT @Take ROWS ONLY;

    DROP TABLE #base;
    DROP TABLE #o;
END
GO

/* the rows (result 1) and serial numbers (result 2) of one item in a branch */
CREATE OR ALTER PROCEDURE fin.sp_StockOpening_Detail
    @CompanyId  INT,
    @LocationId INT,
    @ItemId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT o.StockOpeningId, o.GodownId, g.Name AS GodownName, o.BatchNo, o.MfgDate, o.ExpiryDate, o.Qty, o.Rate, o.Amount
    FROM fin.StockOpening o
    JOIN fin.Godown g ON g.GodownId = o.GodownId
    WHERE o.CompanyId = @CompanyId AND o.LocationId = @LocationId AND o.ItemId = @ItemId
    ORDER BY g.Name, o.BatchKey;

    SELECT s.StockOpeningId, s.SerialNo
    FROM fin.StockOpeningSerial s
    JOIN fin.StockOpening o ON o.StockOpeningId = s.StockOpeningId
    WHERE o.CompanyId = @CompanyId AND o.LocationId = @LocationId AND o.ItemId = @ItemId
    ORDER BY s.StockOpeningSerialId;
END
GO

/* -----------------------------------------------------------------------------
   4. Save: replaces the rows of each given item in the branch, in one transaction.
      @Items: [{"itemId":5,"version":0,"rows":[{"godownId":1,"batchNo":null,"mfgDate":null,
                "expiryDate":null,"qty":10,"rate":650,"serials":["A1","A2"]}]}]
      An item with no rows loses its opening in the branch. The API checks the plain rules
      first (StockOpeningRules); everything that needs the database is checked here.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockOpening_Save
    @CompanyId  INT,
    @LocationId INT,
    @Items      NVARCHAR(MAX),
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose the branch.' AS Message, 0 AS Id; RETURN; END

    DECLARE @i TABLE (ItemId INT PRIMARY KEY, Version BIGINT);
    INSERT INTO @i (ItemId, Version)
    SELECT j.itemId, ISNULL(j.version, 0) FROM OPENJSON(@Items) WITH (itemId INT '$.itemId', version BIGINT '$.version') j;

    DECLARE @r TABLE (RowNo INT IDENTITY(1,1) PRIMARY KEY, ItemId INT, GodownId INT, BatchNo NVARCHAR(40), MfgDate DATE, ExpiryDate DATE,
                      Qty DECIMAL(18,4), Rate DECIMAL(18,4), Serials NVARCHAR(MAX));
    INSERT INTO @r (ItemId, GodownId, BatchNo, MfgDate, ExpiryDate, Qty, Rate, Serials)
    SELECT j.itemId, r.godownId, NULLIF(LTRIM(RTRIM(r.batchNo)), N''), r.mfgDate, r.expiryDate, r.qty, ISNULL(r.rate, 0), r.serials
    FROM OPENJSON(@Items) WITH (itemId INT '$.itemId', rows NVARCHAR(MAX) '$.rows' AS JSON) j
    CROSS APPLY OPENJSON(ISNULL(j.rows, N'[]')) WITH (godownId INT '$.godownId', batchNo NVARCHAR(40) '$.batchNo', mfgDate DATE '$.mfgDate',
                expiryDate DATE '$.expiryDate', qty DECIMAL(18,4) '$.qty', rate DECIMAL(18,4) '$.rate', serials NVARCHAR(MAX) '$.serials' AS JSON) r;

    DECLARE @s TABLE (RowNo INT, ItemId INT, SerialNo NVARCHAR(60));
    INSERT INTO @s (RowNo, ItemId, SerialNo)
    SELECT r.RowNo, r.ItemId, LTRIM(RTRIM(x.value))
    FROM @r r CROSS APPLY OPENJSON(ISNULL(r.Serials, N'[]')) x
    WHERE LTRIM(RTRIM(x.value)) <> N'';

    DECLARE @name NVARCHAR(200), @msg NVARCHAR(400);

    IF NOT EXISTS (SELECT 1 FROM @i)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Nothing to save.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM @r r WHERE NOT EXISTS (SELECT 1 FROM @i i WHERE i.ItemId = r.ItemId))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Item not found.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM @i i WHERE NOT EXISTS (SELECT 1 FROM fin.Item x WHERE x.ItemId = i.ItemId AND x.CompanyId = @CompanyId))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Item not found.' AS Message, 0 AS Id; RETURN; END

    /* only goods that keep stock */
    SELECT TOP (1) @name = x.Name FROM @r r JOIN fin.Item x ON x.ItemId = r.ItemId WHERE x.Kind <> 1 OR x.MaintainStock = 0;
    IF @name IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, @name + N' does not keep stock.' AS Message, 0 AS Id; RETURN; END

    /* someone else saved the item in the meantime */
    SELECT TOP (1) @name = x.Name
    FROM @i i JOIN fin.Item x ON x.ItemId = i.ItemId
    WHERE i.Version <> ISNULL((SELECT MAX(CONVERT(BIGINT, o.RowVer)) FROM fin.StockOpening o
                               WHERE o.CompanyId = @CompanyId AND o.LocationId = @LocationId AND o.ItemId = i.ItemId), 0);
    IF @name IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Someone else changed the opening stock of ' + @name + N'. Open it again.' AS Message, 0 AS Id; RETURN; END

    /* godowns of this branch, active, not In transit */
    IF EXISTS (SELECT 1 FROM @r r WHERE NOT EXISTS (SELECT 1 FROM fin.Godown g WHERE g.GodownId = r.GodownId AND g.CompanyId = @CompanyId
                                                    AND g.LocationId = @LocationId AND g.IsActive = 1 AND g.Kind <> 9))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose an active godown of this branch.' AS Message, 0 AS Id; RETURN; END

    /* quantities and rates */
    SELECT TOP (1) @name = x.Name FROM @r r JOIN fin.Item x ON x.ItemId = r.ItemId WHERE r.Qty IS NULL OR r.Qty <= 0 OR r.Rate < 0;
    IF @name IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Type a quantity above 0 and a rate of 0 or more for ' + @name + N'.' AS Message, 0 AS Id; RETURN; END
    SELECT TOP (1) @name = x.Name, @msg = u.Symbol + N' takes ' + CONVERT(NVARCHAR(2), u.Decimals) + N' decimal(s)'
    FROM @r r JOIN fin.Item x ON x.ItemId = r.ItemId JOIN fin.Unit u ON u.UnitId = x.BaseUnitId
    WHERE r.Qty <> ROUND(r.Qty, u.Decimals) OR (x.TrackSerial = 1 AND r.Qty <> ROUND(r.Qty, 0));
    IF @name IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The quantity of ' + @name + N' has too many decimals (' + @msg + N').' AS Message, 0 AS Id; RETURN; END

    /* batches and expiry */
    UPDATE r SET BatchNo = NULL, MfgDate = NULL, ExpiryDate = NULL FROM @r r JOIN fin.Item x ON x.ItemId = r.ItemId WHERE x.TrackBatch = 0;
    UPDATE r SET ExpiryDate = NULL FROM @r r JOIN fin.Item x ON x.ItemId = r.ItemId WHERE x.TrackExpiry = 0;
    SELECT TOP (1) @name = x.Name FROM @r r JOIN fin.Item x ON x.ItemId = r.ItemId WHERE x.TrackBatch = 1 AND r.BatchNo IS NULL;
    IF @name IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Type the batch number of every row of ' + @name + N'.' AS Message, 0 AS Id; RETURN; END
    SELECT TOP (1) @name = x.Name FROM @r r JOIN fin.Item x ON x.ItemId = r.ItemId WHERE x.TrackExpiry = 1 AND r.ExpiryDate IS NULL;
    IF @name IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Type the expiry date of every batch of ' + @name + N'.' AS Message, 0 AS Id; RETURN; END
    SELECT TOP (1) @name = x.Name FROM @r r JOIN fin.Item x ON x.ItemId = r.ItemId WHERE r.ExpiryDate < r.MfgDate;
    IF @name IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'An expiry date of ' + @name + N' is before its manufacturing date.' AS Message, 0 AS Id; RETURN; END
    SELECT TOP (1) @name = x.Name FROM @r r JOIN fin.Item x ON x.ItemId = r.ItemId
    GROUP BY x.Name, r.ItemId, r.GodownId, ISNULL(r.BatchNo, N'') HAVING COUNT(*) > 1;
    IF @name IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, @name + N' has the same godown and batch twice.' AS Message, 0 AS Id; RETURN; END

    /* serial numbers: only for serial items, one per piece, never twice for an item */
    DELETE s FROM @s s JOIN fin.Item x ON x.ItemId = s.ItemId WHERE x.TrackSerial = 0;
    SELECT TOP (1) @name = x.Name FROM @r r JOIN fin.Item x ON x.ItemId = r.ItemId
    WHERE x.TrackSerial = 1 AND r.Qty <> (SELECT COUNT(*) FROM @s s WHERE s.RowNo = r.RowNo);
    IF @name IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Type one serial number for each piece of ' + @name + N'.' AS Message, 0 AS Id; RETURN; END
    SELECT TOP (1) @msg = s.SerialNo FROM @s s GROUP BY s.ItemId, s.SerialNo HAVING COUNT(*) > 1;
    IF @msg IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Serial number ' + @msg + N' is typed twice.' AS Message, 0 AS Id; RETURN; END
    SELECT TOP (1) @msg = s.SerialNo + N' is already in stock at ' + ISNULL(l.LocationName, N'another branch') + N'.'
    FROM @s s
    JOIN fin.StockOpeningSerial e ON e.CompanyId = @CompanyId AND e.ItemId = s.ItemId AND e.SerialNo = s.SerialNo
    JOIN fin.StockOpening o ON o.StockOpeningId = e.StockOpeningId AND o.LocationId <> @LocationId
    LEFT JOIN dbo.Locations l ON l.LocationId = o.LocationId;
    IF @msg IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Serial number ' + @msg AS Message, 0 AS Id; RETURN; END

    BEGIN TRANSACTION;
    DELETE o FROM fin.StockOpening o JOIN @i i ON i.ItemId = o.ItemId
    WHERE o.CompanyId = @CompanyId AND o.LocationId = @LocationId;

    DECLARE @map TABLE (RowNo INT, StockOpeningId INT);
    MERGE fin.StockOpening AS t
    USING @r AS r ON 1 = 0
    WHEN NOT MATCHED THEN
        INSERT (CompanyId, LocationId, GodownId, ItemId, BatchNo, MfgDate, ExpiryDate, Qty, Rate, CreatedBy)
        VALUES (@CompanyId, @LocationId, r.GodownId, r.ItemId, r.BatchNo, r.MfgDate, r.ExpiryDate, r.Qty, r.Rate, @UserId)
    OUTPUT r.RowNo, inserted.StockOpeningId INTO @map (RowNo, StockOpeningId);

    INSERT INTO fin.StockOpeningSerial (StockOpeningId, CompanyId, ItemId, SerialNo)
    SELECT m.StockOpeningId, @CompanyId, s.ItemId, s.SerialNo FROM @s s JOIN @map m ON m.RowNo = s.RowNo;

    EXEC fin.sp_StockOpening_Recompute @CompanyId = @CompanyId, @LocationId = @LocationId;
    COMMIT TRANSACTION;

    DECLARE @n INT = (SELECT COUNT(*) FROM @i);
    SELECT CAST(1 AS BIT) AS Success,
           CASE WHEN @n = 1 THEN N'Opening stock of 1 item saved.' ELSE N'Opening stock of ' + CONVERT(NVARCHAR(10), @n) + N' items saved.' END AS Message,
           @n AS Id;
END
GO

/* -----------------------------------------------------------------------------
   5. Spare parts with stock in the branch and no opening yet (Take from spare parts stock)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_StockOpening_FromSpareParts
    @CompanyId  INT,
    @LocationId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT i.ItemId, i.Name, i.Code, CONVERT(DECIMAL(18,4), sp.StockQuantity) AS Qty, i.PurchaseRate, i.TrackBatch, i.TrackSerial
    FROM fin.Item i
    JOIN dbo.SpareParts sp ON sp.SparePartId = i.SparePartId
    WHERE i.CompanyId = @CompanyId AND i.Kind = 1 AND i.MaintainStock = 1 AND i.IsActive = 1
      AND sp.LocationId = @LocationId AND ISNULL(sp.StockQuantity, 0) > 0
      AND NOT EXISTS (SELECT 1 FROM fin.StockOpening o WHERE o.CompanyId = @CompanyId AND o.LocationId = @LocationId AND o.ItemId = i.ItemId)
    ORDER BY i.Name;
END
GO

/* -----------------------------------------------------------------------------
   6. An item's openings per branch: the item form keeps the stock flags and the unit fixed
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Item_StockOpeningUse
    @CompanyId INT,
    @ItemId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT o.LocationId, ISNULL(l.LocationName, N'Branch ' + CONVERT(NVARCHAR(10), o.LocationId)) AS LocationName,
           SUM(o.Qty) AS Qty, SUM(o.Amount) AS Amount, COUNT(*) AS RowsCount,
           SUM(CASE WHEN o.BatchNo IS NOT NULL AND o.ExpiryDate IS NULL THEN 1 ELSE 0 END) AS NoExpiry,
           (SELECT COUNT(*) FROM fin.StockOpeningSerial s JOIN fin.StockOpening x ON x.StockOpeningId = s.StockOpeningId
            WHERE x.CompanyId = @CompanyId AND x.ItemId = @ItemId AND x.LocationId = o.LocationId) AS SerialCount
    FROM fin.StockOpening o
    LEFT JOIN dbo.Locations l ON l.LocationId = o.LocationId
    WHERE o.CompanyId = @CompanyId AND o.ItemId = @ItemId
    GROUP BY o.LocationId, l.LocationName
    ORDER BY l.LocationName;
END
GO

/* -----------------------------------------------------------------------------
   7. The item list again (script 86's), with the opening stock of all branches
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Item_List
    @CompanyId    INT,
    @Kind         TINYINT = NULL,          -- 1 goods, 2 services
    @Source       CHAR(1) = NULL,          -- P products, S spare parts, F Finance only
    @GroupId      INT = NULL,              -- with its sub-groups; 0 = Primary (no group)
    @Find         NVARCHAR(100) = NULL,
    @ShowInactive BIT = 0,
    @Skip         INT = 0,
    @Take         INT = 100
AS
BEGIN
    SET NOCOUNT ON;
    SET @Find = NULLIF(LTRIM(RTRIM(@Find)), N'');
    IF @Take IS NULL OR @Take < 1 OR @Take > 500 SET @Take = 100;
    IF @Skip IS NULL OR @Skip < 0 SET @Skip = 0;
    DECLARE @Like NVARCHAR(110) = N'%' + REPLACE(REPLACE(REPLACE(@Find, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    DECLARE @groups TABLE (ItemGroupId INT PRIMARY KEY);
    IF @GroupId > 0
    BEGIN
        ;WITH t AS (SELECT ItemGroupId, 0 AS Depth FROM fin.ItemGroup WHERE ItemGroupId = @GroupId AND CompanyId = @CompanyId
                   UNION ALL SELECT g.ItemGroupId, t.Depth + 1 FROM fin.ItemGroup g JOIN t ON g.ParentId = t.ItemGroupId WHERE t.Depth < 50)
        INSERT INTO @groups SELECT DISTINCT ItemGroupId FROM t;
    END

    SELECT i.ItemId, i.Kind, i.ProductMasterId, i.SparePartId
    INTO #base
    FROM fin.Item i
    WHERE i.CompanyId = @CompanyId
      AND (@ShowInactive = 1 OR i.IsActive = 1)
      AND (@GroupId IS NULL OR (@GroupId = 0 AND i.ItemGroupId IS NULL) OR i.ItemGroupId IN (SELECT ItemGroupId FROM @groups))
      AND (@Find IS NULL OR i.Name LIKE @Like OR i.Code LIKE @Like OR i.Barcode LIKE @Like OR i.HsnCode LIKE @Find + N'%');

    SELECT COUNT(*) AS AllCount,
           SUM(CASE WHEN Kind = 1 THEN 1 ELSE 0 END) AS Goods,
           SUM(CASE WHEN Kind = 2 THEN 1 ELSE 0 END) AS Services,
           SUM(CASE WHEN ProductMasterId IS NOT NULL THEN 1 ELSE 0 END) AS FromProducts,
           SUM(CASE WHEN SparePartId IS NOT NULL THEN 1 ELSE 0 END) AS FromSpareParts,
           SUM(CASE WHEN ProductMasterId IS NULL AND SparePartId IS NULL THEN 1 ELSE 0 END) AS FinanceOnly
    FROM #base;

    SELECT i.ItemId, i.Kind, i.Name, i.Code, i.Barcode, i.ItemGroupId, g.Name AS GroupName, i.BaseUnitId, u.Symbol AS UnitSymbol,
           i.HsnCode, i.Taxability, i.SalesRate, i.Mrp, i.ProductMasterId, i.SparePartId, i.IsActive,
           (SELECT SUM(o.Qty) FROM fin.StockOpening o WHERE o.CompanyId = @CompanyId AND o.ItemId = i.ItemId) AS StockQty,
           COUNT(*) OVER () AS Total
    FROM #base b
    JOIN fin.Item i ON i.ItemId = b.ItemId
    JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    LEFT JOIN fin.ItemGroup g ON g.ItemGroupId = i.ItemGroupId
    WHERE (@Kind IS NULL OR b.Kind = @Kind)
      AND (@Source IS NULL OR (@Source = 'P' AND b.ProductMasterId IS NOT NULL) OR (@Source = 'S' AND b.SparePartId IS NOT NULL)
           OR (@Source = 'F' AND b.ProductMasterId IS NULL AND b.SparePartId IS NULL))
    ORDER BY i.Name
    OFFSET @Skip ROWS FETCH NEXT @Take ROWS ONLY;

    DROP TABLE #base;
END
GO

SET NOEXEC OFF;
GO
