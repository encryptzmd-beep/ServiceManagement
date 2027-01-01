/* =============================================================================
   ProjectDB · 107 · Finance › Masters › BOM (page 42), and Fill from BOM in Stock Journal

   What an item is made of: the components (with a loss while making), the by-products and scrap, and the extra costs, for a
   quantity made. One BOM for each item, for all branches of the tenant. A BOM changes no stock, cost or ledger by itself:
   the Stock Journal reads it to fill its lines, and keeps its own lines when the BOM changes later.

   ADDS
     fin.Bom / fin.BomLine / fin.BomExtra
     fin.fn_BomQty                 a quantity with its loss, rounded up to the unit's decimals
     fin.fn_BomUses                every item an item is made from, at any depth
     fin.sp_Bom_Items / _Cost / _List / _Get / _Save / _SetActive / _UsedBy
     fin.sp_MasterAudit_Search     again (script 103's): it names a BOM by the item made

   Runs AFTER 106. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in
   Users & Roles (MainDB 129).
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
ELSE IF OBJECT_ID('fin.StockJournal') IS NULL OR OBJECT_ID('fin.fn_StockUnitCostOn') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no stock journal yet. Run script 106 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The BOMs, their items and their extra costs
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.Bom') IS NULL
CREATE TABLE fin.Bom
(
    BomId      INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_Bom PRIMARY KEY,
    CompanyId  INT            NOT NULL,
    ProjectId  INT            NOT NULL CONSTRAINT DF_fin_Bom_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    ItemId     INT            NOT NULL CONSTRAINT FK_fin_Bom_Item REFERENCES fin.Item (ItemId),    -- the item made
    Qty        DECIMAL(18,4)  NOT NULL,                 -- the quantities below are for this many (base unit)
    Note       NVARCHAR(200)  NULL,
    IsActive   BIT            NOT NULL CONSTRAINT DF_fin_Bom_Active DEFAULT (1),
    CreatedBy  INT            NULL,
    CreatedAt  DATETIME2(0)   NOT NULL CONSTRAINT DF_fin_Bom_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy INT            NULL,
    ModifiedAt DATETIME2(0)   NULL,
    RowVer     ROWVERSION     NOT NULL,
    CONSTRAINT UX_fin_Bom_Item UNIQUE (CompanyId, ItemId),
    CONSTRAINT CK_fin_Bom_Qty CHECK (Qty > 0)
);
GO
IF OBJECT_ID('fin.BomLine') IS NULL
CREATE TABLE fin.BomLine
(
    BomId     INT            NOT NULL CONSTRAINT FK_fin_BomLine_Bom REFERENCES fin.Bom (BomId) ON DELETE CASCADE,
    LineNum   INT            NOT NULL,
    CompanyId INT            NOT NULL,
    Side      TINYINT        NOT NULL,                  -- 1 component, 2 by-product or scrap
    ItemId    INT            NOT NULL CONSTRAINT FK_fin_BomLine_Item REFERENCES fin.Item (ItemId),
    Qty       DECIMAL(18,4)  NOT NULL,                  -- for fin.Bom.Qty of the item made
    LossPct   DECIMAL(5,2)   NOT NULL CONSTRAINT DF_fin_BomLine_Loss DEFAULT (0),   -- a component: wasted while making, added to Qty
    UnitCost  DECIMAL(18,4)  NULL,                      -- a by-product: the cost of one, typed
    CONSTRAINT PK_fin_BomLine PRIMARY KEY (BomId, LineNum),
    CONSTRAINT UX_fin_BomLine_Item UNIQUE (BomId, ItemId),
    CONSTRAINT CK_fin_BomLine_Qty CHECK (Qty > 0 AND Side IN (1, 2) AND LossPct BETWEEN 0 AND 100 AND (UnitCost IS NULL OR UnitCost >= 0))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_BomLine_Item' AND object_id = OBJECT_ID('fin.BomLine'))
    CREATE INDEX IX_fin_BomLine_Item ON fin.BomLine (ItemId, Side) INCLUDE (BomId, CompanyId);
GO
IF OBJECT_ID('fin.BomExtra') IS NULL
CREATE TABLE fin.BomExtra
(
    BomId     INT            NOT NULL CONSTRAINT FK_fin_BomExtra_Bom REFERENCES fin.Bom (BomId) ON DELETE CASCADE,
    LineNum   INT            NOT NULL,
    CompanyId INT            NOT NULL,
    Name      NVARCHAR(100)  NOT NULL,
    Amount    DECIMAL(18,2)  NOT NULL,                  -- for fin.Bom.Qty of the item made
    CONSTRAINT PK_fin_BomExtra PRIMARY KEY (BomId, LineNum),
    CONSTRAINT CK_fin_BomExtra_Amount CHECK (Amount > 0)
);
GO

/* 30 with 3 % loss = 30.9; 10 with 3 % of a unit without decimals = 11 */
CREATE OR ALTER FUNCTION fin.fn_BomQty (@Qty DECIMAL(18,4), @LossPct DECIMAL(5,2), @Decimals INT)
RETURNS TABLE
AS
RETURN
    SELECT CONVERT(DECIMAL(18,4), CEILING(@Qty * (100 + ISNULL(@LossPct, 0)) / 100 * p.Ten) / p.Ten) AS Qty
    FROM (SELECT CASE @Decimals WHEN 0 THEN 1 WHEN 1 THEN 10 WHEN 2 THEN 100 WHEN 3 THEN 1000 ELSE 10000 END AS Ten) p;
GO

/* -----------------------------------------------------------------------------
   2. Every item @ItemId is made from, through the BOMs of its components too. A BOM that is switched off counts:
      it can be switched on again.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_BomUses (@CompanyId INT, @ItemId INT)
RETURNS @u TABLE (ItemId INT PRIMARY KEY, Depth INT)
AS
BEGIN
    DECLARE @d INT = 0;
    INSERT INTO @u (ItemId, Depth)
    SELECT l.ItemId, 1 FROM fin.Bom b JOIN fin.BomLine l ON l.BomId = b.BomId AND l.Side = 1 WHERE b.CompanyId = @CompanyId AND b.ItemId = @ItemId;
    WHILE @@ROWCOUNT > 0
    BEGIN
        SET @d += 1;
        INSERT INTO @u (ItemId, Depth)
        SELECT DISTINCT l.ItemId, @d + 1
        FROM @u u JOIN fin.Bom b ON b.ItemId = u.ItemId AND b.CompanyId = @CompanyId JOIN fin.BomLine l ON l.BomId = b.BomId AND l.Side = 1
        WHERE u.Depth = @d AND NOT EXISTS (SELECT 1 FROM @u x WHERE x.ItemId = l.ItemId);
    END
    RETURN;
END
GO

/* -----------------------------------------------------------------------------
   3. The items to choose from. Those that cannot be on a BOM come too, so the page can say why:
      Refuse 0 fine, 1 a service or goods without stock, 2 inactive. BomId: the item has a BOM.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Bom_Items
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT i.ItemId, i.Name AS ItemName, i.Code AS ItemCode, i.Barcode, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals, b.BomId,
           CASE WHEN i.Kind <> 1 OR i.MaintainStock = 0 THEN 1 WHEN i.IsActive = 0 THEN 2 ELSE 0 END AS Refuse
    FROM fin.Item i
    JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    LEFT JOIN fin.Bom b ON b.CompanyId = i.CompanyId AND b.ItemId = i.ItemId
    WHERE i.CompanyId = @CompanyId
    ORDER BY i.Name;
END
GO

/* what one of an item costs at the branch on a day */
CREATE OR ALTER PROCEDURE fin.sp_Bom_Cost
    @CompanyId  INT,
    @LocationId INT,
    @AsOn       DATE,
    @ItemId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.ItemId, c.UnitCost FROM fin.fn_StockUnitCostOn(@CompanyId, @LocationId, @AsOn, NULL) c WHERE c.ItemId = @ItemId;
END
GO

/* -----------------------------------------------------------------------------
   4. The list, by the name of the item made. @WithCost: what one costs with today's stock cost of the branch.
      One row more than asked says there are more.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Bom_List
    @CompanyId    INT,
    @LocationId   INT,
    @AsOn         DATE,
    @ShowInactive BIT           = 0,
    @OnlyUsable   BIT           = 0,         -- for Fill from BOM: active, and the item made is active too
    @Search       NVARCHAR(100) = NULL,
    @WithCost     BIT           = 0,
    @Skip         INT           = 0,
    @Take         INT           = 100
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    DECLARE @Like NVARCHAR(110) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    SELECT b.BomId, b.ItemId, i.Name, ROW_NUMBER() OVER (ORDER BY i.Name, b.BomId) AS n
    INTO #b
    FROM fin.Bom b JOIN fin.Item i ON i.ItemId = b.ItemId
    WHERE b.CompanyId = @CompanyId
      AND (@ShowInactive = 1 OR b.IsActive = 1)
      AND (@OnlyUsable = 0 OR (b.IsActive = 1 AND i.IsActive = 1 AND i.Kind = 1 AND i.MaintainStock = 1))
      AND (@Search IS NULL OR i.Name LIKE @Like OR i.Code LIKE @Like OR i.Barcode = @Search
           OR EXISTS (SELECT 1 FROM fin.BomLine l JOIN fin.Item c ON c.ItemId = l.ItemId WHERE l.BomId = b.BomId AND (c.Name LIKE @Like OR c.Code LIKE @Like)))
    ORDER BY i.Name, b.BomId
    OFFSET @Skip ROWS FETCH NEXT @Take + 1 ROWS ONLY;

    CREATE TABLE #c (ItemId INT PRIMARY KEY, UnitCost DECIMAL(18,6));
    IF @WithCost = 1
        INSERT INTO #c (ItemId, UnitCost)
        SELECT c.ItemId, c.UnitCost
        FROM fin.fn_StockUnitCostOn(@CompanyId, @LocationId, @AsOn, NULL) c
        WHERE c.ItemId IN (SELECT l.ItemId FROM fin.BomLine l JOIN #b b ON b.BomId = l.BomId WHERE l.Side = 1);

    SELECT b.BomId, b.ItemId, i.Name AS ItemName, i.Code AS ItemCode, i.Barcode, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals, i.TrackBatch, i.TrackSerial, i.TrackExpiry,
           b.Qty, b.Note, b.IsActive, x.Components, x.ByProducts,
           (SELECT TOP (1) c.Name FROM fin.BomLine l JOIN fin.Item c ON c.ItemId = l.ItemId WHERE l.BomId = b.BomId AND l.Side = 2 ORDER BY l.LineNum) AS ByProduct,
           CASE WHEN @WithCost = 1 THEN CONVERT(DECIMAL(18,2), ROUND((ISNULL(x.Used, 0) + ISNULL(e.Amount, 0) - ISNULL(x.Less, 0)) / b.Qty, 2)) END AS CostOfOne,
           COALESCE(b.ModifiedAt, b.CreatedAt) AS ChangedAt, w.FullName AS ChangedBy
    FROM #b p
    JOIN fin.Bom b ON b.BomId = p.BomId
    JOIN fin.Item i ON i.ItemId = b.ItemId
    JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    OUTER APPLY (SELECT SUM(CASE WHEN l.Side = 1 THEN 1 ELSE 0 END) AS Components, SUM(CASE WHEN l.Side = 2 THEN 1 ELSE 0 END) AS ByProducts,
                        SUM(CASE WHEN l.Side = 1 THEN ROUND(q.Qty * c.UnitCost, 2) END) AS Used,
                        SUM(CASE WHEN l.Side = 2 THEN ROUND(l.Qty * l.UnitCost, 2) END) AS Less
                 FROM fin.BomLine l JOIN fin.Item li ON li.ItemId = l.ItemId JOIN fin.Unit lu ON lu.UnitId = li.BaseUnitId
                 CROSS APPLY fin.fn_BomQty(l.Qty, l.LossPct, lu.Decimals) q
                 LEFT JOIN #c c ON c.ItemId = l.ItemId
                 WHERE l.BomId = b.BomId) x
    OUTER APPLY (SELECT SUM(t.Amount) AS Amount FROM fin.BomExtra t WHERE t.BomId = b.BomId) e
    LEFT JOIN dbo.Users w ON w.UserId = COALESCE(b.ModifiedBy, b.CreatedBy)
    ORDER BY p.n;
END
GO

/* -----------------------------------------------------------------------------
   5. One BOM, by its id or by the item made. @WithCost: the cost of each component at the branch on the day.
      Result 1: the BOM, with the BOMs before and after it by name.   2: components and by-products.   3: extra costs.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Bom_Get
    @CompanyId  INT,
    @LocationId INT,
    @BomId      INT  = NULL,
    @ItemId     INT  = NULL,
    @AsOn       DATE,
    @WithCost   BIT  = 0
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @id INT, @name NVARCHAR(200);
    SELECT @id = b.BomId, @name = i.Name
    FROM fin.Bom b JOIN fin.Item i ON i.ItemId = b.ItemId
    WHERE b.CompanyId = @CompanyId AND (b.BomId = @BomId OR (@BomId IS NULL AND b.ItemId = @ItemId));

    SELECT b.BomId, b.ItemId, i.Name AS ItemName, i.Code AS ItemCode, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals, i.TrackBatch, i.TrackSerial, i.TrackExpiry,
           CONVERT(BIT, CASE WHEN i.IsActive = 1 AND i.Kind = 1 AND i.MaintainStock = 1 THEN 1 ELSE 0 END) AS ItemUsable,
           b.Qty, b.Note, b.IsActive, CONVERT(BIGINT, b.RowVer) AS Version, COALESCE(b.ModifiedAt, b.CreatedAt) AS ChangedAt, w.FullName AS ChangedBy,
           (SELECT TOP (1) o.BomId FROM fin.Bom o JOIN fin.Item oi ON oi.ItemId = o.ItemId
            WHERE o.CompanyId = @CompanyId AND o.IsActive = 1 AND (oi.Name < @name OR (oi.Name = @name AND o.BomId < @id)) ORDER BY oi.Name DESC, o.BomId DESC) AS PreviousId,
           (SELECT TOP (1) o.BomId FROM fin.Bom o JOIN fin.Item oi ON oi.ItemId = o.ItemId
            WHERE o.CompanyId = @CompanyId AND o.IsActive = 1 AND (oi.Name > @name OR (oi.Name = @name AND o.BomId > @id)) ORDER BY oi.Name, o.BomId) AS NextId
    FROM fin.Bom b
    JOIN fin.Item i ON i.ItemId = b.ItemId
    JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    LEFT JOIN dbo.Users w ON w.UserId = COALESCE(b.ModifiedBy, b.CreatedBy)
    WHERE b.BomId = @id;

    CREATE TABLE #c (ItemId INT PRIMARY KEY, UnitCost DECIMAL(18,6));
    IF @WithCost = 1
        INSERT INTO #c (ItemId, UnitCost)
        SELECT c.ItemId, c.UnitCost FROM fin.fn_StockUnitCostOn(@CompanyId, @LocationId, @AsOn, NULL) c
        WHERE c.ItemId IN (SELECT ItemId FROM fin.BomLine WHERE BomId = @id AND Side = 1);

    SELECT l.Side, l.LineNum, l.ItemId, i.Name AS ItemName, i.Code AS ItemCode, i.Barcode, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals, i.TrackBatch, i.TrackSerial, i.TrackExpiry,
           l.Qty, l.LossPct, CASE WHEN l.Side = 2 THEN CONVERT(DECIMAL(18,6), l.UnitCost) ELSE c.UnitCost END AS UnitCost,
           CONVERT(BIT, CASE WHEN o.BomId IS NULL THEN 0 ELSE 1 END) AS HasBom
    FROM fin.BomLine l
    JOIN fin.Item i ON i.ItemId = l.ItemId
    JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    LEFT JOIN #c c ON c.ItemId = l.ItemId
    LEFT JOIN fin.Bom o ON o.CompanyId = l.CompanyId AND o.ItemId = l.ItemId AND o.IsActive = 1
    WHERE l.BomId = @id
    ORDER BY l.Side, l.LineNum;

    SELECT Name, Amount FROM fin.BomExtra WHERE BomId = @id ORDER BY LineNum;
END
GO

/* -----------------------------------------------------------------------------
   6. Save (@BomId = 0: a new one). The item made is chosen once; @Version: the copy the person has, an older one is refused.
      @Lines [{ side, itemId, qty, lossPct, unitCost }]   @Extras [{ name, amount }]      Result: Success, Message, Id
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Bom_Save
    @CompanyId INT,
    @BomId     INT = 0,
    @Version   BIGINT = NULL,
    @ItemId    INT,
    @Qty       DECIMAL(18,4),
    @Note      NVARCHAR(200) = NULL,
    @Lines     NVARCHAR(MAX),
    @Extras    NVARCHAR(MAX) = NULL,
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @msg NVARCHAR(500), @made NVARCHAR(200), @other INT, @otherOn BIT, @was BIGINT, @wasItem INT;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @Note = NULLIF(LTRIM(RTRIM(@Note)), N'');
    IF @BomId IS NULL SET @BomId = 0;

    DECLARE @l TABLE (LineNum INT IDENTITY(1,1) PRIMARY KEY, Side TINYINT, ItemId INT, Qty DECIMAL(18,4), LossPct DECIMAL(5,2), UnitCost DECIMAL(18,4));
    DECLARE @e TABLE (LineNum INT IDENTITY(1,1) PRIMARY KEY, Name NVARCHAR(100), Amount DECIMAL(18,2));
    BEGIN TRY
        INSERT INTO @l (Side, ItemId, Qty, LossPct, UnitCost)
        SELECT j.side, j.itemId, j.qty, CASE WHEN j.side = 1 THEN ISNULL(j.lossPct, 0) ELSE 0 END, CASE WHEN j.side = 2 THEN j.unitCost END
        FROM OPENJSON(ISNULL(@Lines, N'[]')) a
        CROSS APPLY OPENJSON(a.value) WITH (side TINYINT, itemId INT, qty DECIMAL(18,4), lossPct DECIMAL(5,2), unitCost DECIMAL(18,4)) j
        ORDER BY j.side, CAST(a.[key] AS INT);
        INSERT INTO @e (Name, Amount)
        SELECT LTRIM(RTRIM(j.name)), j.amount
        FROM OPENJSON(ISNULL(@Extras, N'[]')) a CROSS APPLY OPENJSON(a.value) WITH (name NVARCHAR(100), amount DECIMAL(18,2)) j
        ORDER BY CAST(a.[key] AS INT);
    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success, N'The lines could not be read.' AS Message, 0 AS Id;
        RETURN;
    END CATCH

    BEGIN TRANSACTION;
    /* two people at once must not make a circle between two BOMs */
    DECLARE @key NVARCHAR(60) = N'fin.Bom.' + CAST(@CompanyId AS NVARCHAR(12)), @lock INT;
    EXEC @lock = sys.sp_getapplock @Resource = @key, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;
    IF @lock < 0 SET @msg = N'Someone else is saving a BOM. Try again in a moment.';

    IF @msg IS NULL AND @BomId > 0
    BEGIN
        SELECT @was = CONVERT(BIGINT, RowVer), @wasItem = ItemId FROM fin.Bom WITH (UPDLOCK) WHERE BomId = @BomId AND CompanyId = @CompanyId;
        SET @msg = CASE WHEN @was IS NULL THEN N'BOM not found.'
                        WHEN @Version IS NULL OR @Version <> @was THEN N'This BOM was changed by someone else. Reload to see the latest.'
                        WHEN @wasItem <> @ItemId THEN N'The item made cannot be changed. Make a new BOM for the other item.' END;
    END
    IF @msg IS NULL
    BEGIN
        SELECT @made = Name FROM fin.Item WHERE ItemId = @ItemId AND CompanyId = @CompanyId;
        SELECT @other = BomId, @otherOn = IsActive FROM fin.Bom WHERE CompanyId = @CompanyId AND ItemId = @ItemId AND BomId <> @BomId;
        SET @msg = CASE WHEN @made IS NULL THEN N'Item not found.'
                        WHEN @other IS NOT NULL AND @otherOn = 1 THEN @made + N' already has a BOM. Open it and change it.'
                        WHEN @other IS NOT NULL THEN @made + N' already has a BOM that is inactive. Open it with Show inactive and activate it.'
                        WHEN NOT EXISTS (SELECT 1 FROM @l WHERE Side = 1) THEN N'Add at least one component.' END;
    END
    /* each item: found, goods kept in stock, active, decimals, once, not the item made */
    IF @msg IS NULL
        SELECT TOP (1) @msg = CASE
            WHEN i.ItemId IS NULL THEN N'Item not found.'
            WHEN i.Kind <> 1 THEN i.Name + N' is a service: only goods kept in stock can be on a BOM.'
            WHEN i.MaintainStock = 0 THEN i.Name + N' is not kept in stock: only goods kept in stock can be on a BOM.'
            WHEN i.IsActive = 0 THEN i.Name + N' is inactive. Choose another item or activate it in Masters ' + NCHAR(8250) + N' Items.'
            WHEN x.Qty IS NULL OR x.Qty <= 0 THEN N'Type the quantity of ' + i.Name + N'.'
            WHEN x.Qty <> ROUND(x.Qty, u.Decimals) THEN N'The quantity of ' + i.Name + N' has at most ' + CAST(u.Decimals AS NVARCHAR(3)) + N' decimals.'
            WHEN x.Side = 1 AND x.ItemId = @ItemId THEN i.Name + N' cannot be a component of itself.'
            WHEN x.Side = 2 AND x.ItemId = @ItemId THEN i.Name + N' is the item made. It cannot be a by-product too.'
            WHEN x.Side = 1 AND EXISTS (SELECT 1 FROM @l o WHERE o.ItemId = x.ItemId AND o.Side = 2) THEN i.Name + N' is a component and a by-product. An item can be only one of them.'
            WHEN (SELECT COUNT(*) FROM @l o WHERE o.ItemId = x.ItemId) > 1 THEN i.Name + N' is on two lines.'
            WHEN x.LossPct NOT BETWEEN 0 AND 100 THEN N'The loss of ' + i.Name + N' is between 0 and 100 %.' END
        FROM (SELECT 0 AS LineNum, 0 AS Side, @ItemId AS ItemId, @Qty AS Qty, 0 AS LossPct UNION ALL SELECT LineNum, Side, ItemId, Qty, LossPct FROM @l) x
        LEFT JOIN fin.Item i ON i.ItemId = x.ItemId AND i.CompanyId = @CompanyId
        LEFT JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
        WHERE i.ItemId IS NULL OR i.Kind <> 1 OR i.MaintainStock = 0 OR i.IsActive = 0 OR x.Qty IS NULL OR x.Qty <= 0 OR x.Qty <> ROUND(x.Qty, u.Decimals)
           OR (x.Side > 0 AND x.ItemId = @ItemId) OR (SELECT COUNT(*) FROM @l o WHERE o.ItemId = x.ItemId) > 1 OR x.LossPct NOT BETWEEN 0 AND 100
        ORDER BY x.LineNum;
    /* a circle through the BOMs of the components */
    IF @msg IS NULL
        SELECT TOP (1) @msg = i.Name + N' is made from ' + @made + N', so it cannot be a component of it.'
        FROM @l x JOIN fin.Item i ON i.ItemId = x.ItemId
        WHERE x.Side = 1 AND EXISTS (SELECT 1 FROM fin.fn_BomUses(@CompanyId, x.ItemId) u WHERE u.ItemId = @ItemId)
        ORDER BY x.LineNum;
    IF @msg IS NULL AND EXISTS (SELECT 1 FROM @e WHERE Name IS NULL OR Name = N'' OR Amount IS NULL OR Amount <= 0)
        SET @msg = N'Type what each extra cost is for, and an amount above 0.';
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id;
        RETURN;
    END

    DECLARE @new BIT = CASE WHEN @BomId = 0 THEN 1 ELSE 0 END;
    IF @new = 1
    BEGIN
        INSERT INTO fin.Bom (CompanyId, ItemId, Qty, Note, CreatedBy, CreatedAt) VALUES (@CompanyId, @ItemId, @Qty, @Note, @UserId, @now);
        SET @BomId = CAST(SCOPE_IDENTITY() AS INT);
    END
    ELSE
    BEGIN
        UPDATE fin.Bom SET Qty = @Qty, Note = @Note, ModifiedBy = @UserId, ModifiedAt = @now WHERE BomId = @BomId AND CompanyId = @CompanyId;
        DELETE FROM fin.BomLine WHERE BomId = @BomId;
        DELETE FROM fin.BomExtra WHERE BomId = @BomId;
    END
    INSERT INTO fin.BomLine (BomId, LineNum, CompanyId, Side, ItemId, Qty, LossPct, UnitCost)
    SELECT @BomId, LineNum, @CompanyId, Side, ItemId, Qty, LossPct, UnitCost FROM @l;
    INSERT INTO fin.BomExtra (BomId, LineNum, CompanyId, Name, Amount)
    SELECT @BomId, LineNum, @CompanyId, Name, Amount FROM @e;
    COMMIT;
    SELECT CAST(1 AS BIT) AS Success, N'BOM of ' + @made + N' saved.' AS Message, @BomId AS Id;
END
GO

/* switch a BOM off or on; its lines stay */
CREATE OR ALTER PROCEDURE fin.sp_Bom_SetActive
    @CompanyId INT,
    @BomId     INT,
    @Version   BIGINT = NULL,
    @IsActive  BIT,
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @was BIGINT, @on BIT, @made NVARCHAR(200);
    BEGIN TRANSACTION;
    SELECT @was = CONVERT(BIGINT, b.RowVer), @on = b.IsActive, @made = i.Name
    FROM fin.Bom b WITH (UPDLOCK) JOIN fin.Item i ON i.ItemId = b.ItemId WHERE b.BomId = @BomId AND b.CompanyId = @CompanyId;
    DECLARE @msg NVARCHAR(300) = CASE WHEN @was IS NULL THEN N'BOM not found.'
        WHEN @Version IS NULL OR @Version <> @was THEN N'This BOM was changed by someone else. Reload to see the latest.'
        WHEN @on = @IsActive THEN N'The BOM of ' + @made + CASE WHEN @on = 1 THEN N' is already active.' ELSE N' is already inactive.' END END;
    IF @msg IS NOT NULL
    BEGIN
        ROLLBACK;
        SELECT CAST(0 AS BIT) AS Success, @msg AS Message, 0 AS Id;
        RETURN;
    END
    UPDATE fin.Bom SET IsActive = @IsActive, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE BomId = @BomId AND CompanyId = @CompanyId;
    COMMIT;
    SELECT CAST(1 AS BIT) AS Success, N'BOM of ' + @made + CASE WHEN @IsActive = 1 THEN N' activated.' ELSE N' deactivated.' END AS Message, @BomId AS Id;
END
GO

/* the BOMs an item is on: its base unit and stock keeping stay as they are then */
CREATE OR ALTER PROCEDURE fin.sp_Bom_UsedBy
    @CompanyId INT,
    @ItemId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT TOP (3) i.Name
    FROM fin.Bom b JOIN fin.Item i ON i.ItemId = b.ItemId
    WHERE b.CompanyId = @CompanyId AND (b.ItemId = @ItemId OR EXISTS (SELECT 1 FROM fin.BomLine l WHERE l.BomId = b.BomId AND l.ItemId = @ItemId))
    ORDER BY i.Name;
END
GO

/* -----------------------------------------------------------------------------
   7. The Audit Trail (script 103's), with Bom
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_MasterAudit_Search
    @CompanyId  INT,
    @From       DATE,
    @To         DATE,
    @EntityName VARCHAR(40)   = NULL,
    @UserId     INT           = NULL,
    @Action     CHAR(1)       = NULL,
    @Search     NVARCHAR(100) = NULL,
    @BeforeId   BIGINT        = NULL,
    @Take       INT           = 100
AS
BEGIN
    SET NOCOUNT ON;
    IF @Take IS NULL OR @Take < 1 SET @Take = 100;
    IF @Take > 500 SET @Take = 500;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    DECLARE @Like NVARCHAR(110) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';
    DECLARE @End DATETIME2(0) = DATEADD(DAY, 1, CAST(@To AS DATETIME2(0)));

    ;WITH a AS
    (
        SELECT m.AuditId, m.EntityName, m.EntityId, m.Action, m.Changes, m.UserId, m.At, m.Ip,
               CASE m.EntityName
                   WHEN 'Setting'       THEN JSON_VALUE(m.Changes, '$[0].field')
                   WHEN 'Branch'        THEN (SELECT l.LocationName FROM dbo.Locations l WHERE l.LocationId = m.EntityId AND l.CompanyId = m.CompanyId)
                   WHEN 'CostCentre'    THEN (SELECT c.Name FROM fin.CostCentre c WHERE c.CostCentreId = m.EntityId AND c.CompanyId = m.CompanyId)
                   WHEN 'Project'       THEN (SELECT p.Name FROM fin.Project p WHERE p.FinProjectId = m.EntityId AND p.CompanyId = m.CompanyId)
                   WHEN 'VoucherSeries' THEN (SELECT s.Name FROM fin.VoucherSeries s WHERE s.SeriesId = m.EntityId AND s.CompanyId = m.CompanyId)
                   WHEN 'ApprovalRule'  THEN (SELECT t.Name + N' above ' + FORMAT(r.MinAmount, N'0.##')
                                              FROM fin.ApprovalRule r INNER JOIN fin.VoucherType t ON t.VoucherTypeId = r.VoucherTypeId
                                              WHERE r.ApprovalRuleId = m.EntityId AND r.CompanyId = m.CompanyId)
                   WHEN 'FinancialYear' THEN (SELECT CAST(y.Name AS NVARCHAR(150)) FROM fin.FinancialYear y WHERE y.FinYearId = m.EntityId AND y.CompanyId = m.CompanyId)
                   WHEN 'Group'         THEN (SELECT g.Name FROM fin.AccountGroup g WHERE g.GroupId = m.EntityId AND g.CompanyId = m.CompanyId)
                   WHEN 'Ledger'        THEN (SELECT d.Name FROM fin.Ledger d WHERE d.LedgerId = m.EntityId AND d.CompanyId = m.CompanyId)
                   WHEN 'Unit'          THEN (SELECT u.Symbol FROM fin.Unit u WHERE u.UnitId = m.EntityId AND u.CompanyId = m.CompanyId)
                   WHEN 'Godown'        THEN (SELECT w.Name FROM fin.Godown w WHERE w.GodownId = m.EntityId AND w.CompanyId = m.CompanyId)
                   WHEN 'Salesman'      THEN (SELECT s.Name FROM fin.Salesman s WHERE s.SalesmanId = m.EntityId AND s.CompanyId = m.CompanyId)
                   WHEN 'CustomField'   THEN (SELECT c.Label FROM fin.CustomField c WHERE c.CustomFieldId = m.EntityId AND c.CompanyId = m.CompanyId)
                   WHEN 'Item'          THEN (SELECT CAST(i.Name AS NVARCHAR(150)) FROM fin.Item i WHERE i.ItemId = m.EntityId AND i.CompanyId = m.CompanyId)
                   WHEN 'ItemGroup'     THEN (SELECT g.Name FROM fin.ItemGroup g WHERE g.ItemGroupId = m.EntityId AND g.CompanyId = m.CompanyId)
                   WHEN 'ClosingStock'  THEN COALESCE(
                        (SELECT l.LocationName + N' ' + NCHAR(183) + N' ' + CONVERT(NVARCHAR(10), c.AsOn, 105) FROM fin.ClosingStock c JOIN dbo.Locations l ON l.LocationId = c.LocationId
                         WHERE c.ClosingStockId = m.EntityId AND c.CompanyId = m.CompanyId),
                        /* a deleted one: as its own delete entry names it */
                        (SELECT TOP (1) MAX(CASE WHEN j.field = 'Branch' THEN j.old END) + N' ' + NCHAR(183) + N' ' + MAX(CASE WHEN j.field = 'As on' THEN j.old END)
                         FROM fin.MasterAudit d CROSS APPLY OPENJSON(d.Changes) WITH (field NVARCHAR(40), old NVARCHAR(200)) j
                         WHERE d.CompanyId = m.CompanyId AND d.EntityName = 'ClosingStock' AND d.EntityId = m.EntityId AND d.Action = 'D'
                         GROUP BY d.AuditId))
                   WHEN 'Bom'           THEN (SELECT CAST(i.Name AS NVARCHAR(150)) FROM fin.Bom b JOIN fin.Item i ON i.ItemId = b.ItemId WHERE b.BomId = m.EntityId AND b.CompanyId = m.CompanyId)
                   WHEN 'PriceList'     THEN (SELECT p.Name FROM fin.PriceList p WHERE p.PriceListId = m.EntityId AND p.CompanyId = m.CompanyId)
               END AS RecordName,
               CASE WHEN JSON_VALUE(m.Changes, '$[0].field') IN ('Name', 'Symbol')
                    THEN NULLIF(JSON_VALUE(m.Changes, '$[0].new'), N'') END AS GoneName
        FROM fin.MasterAudit m
        WHERE m.CompanyId = @CompanyId
          AND m.At >= @From AND m.At < @End
          AND (@BeforeId IS NULL OR m.AuditId < @BeforeId)
          AND (@EntityName IS NULL OR m.EntityName = @EntityName)
          AND (@UserId IS NULL OR m.UserId = @UserId)
          AND (@Action IS NULL OR m.Action = @Action)
    )
    SELECT TOP (@Take + 1) a.AuditId, a.EntityName, a.EntityId, a.Action, a.Changes, a.UserId, u.FullName AS UserName, a.At, a.Ip,
           COALESCE(a.RecordName, a.GoneName + N' (removed)', N'#' + CAST(a.EntityId AS NVARCHAR(12))) AS RecordName
    FROM a
    LEFT JOIN dbo.Users u ON u.UserId = a.UserId
    WHERE @Search IS NULL OR a.RecordName LIKE @Like OR a.Changes LIKE @Like
    ORDER BY a.AuditId DESC;
END
GO

PRINT 'Finance BOM (page 42) is in place.';
GO

SET NOEXEC OFF;
GO
