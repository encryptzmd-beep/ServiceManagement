/* =============================================================================
   ProjectDB (company database) · 86 · Finance: items (page 23)
   -----------------------------------------------------------------------------
   Stock items and services. A product (dbo.ProductMaster) or a spare part (dbo.SpareParts)
   of the ERP has ONE Finance item, linked to it; items that exist only in Finance (services,
   consumables) need none. One item, the same values everywhere: name, code / part number,
   HSN, MRP, sales rate, active and group <-> product category are kept in step both ways.

     fin.ItemGroup   groups of items (a tree, two or more levels); no group = "Primary"
     fin.Item        the item: goods or service, units, HSN (the GST rate comes from the HSN
                     list by date), taxability, stock flags, rates, the link to the ERP row
     fin.ItemUnit    other units of an item: 1 BOX = 12 NOS, purchase / sales default

     fin.sp_Item_FollowErp     takes the shared fields from the products / spare parts into
                               their items; makes items for those without one (bring-in, and
                               new rows once the bring-in was done and Finance is on); unlinks
                               and deactivates the item of a deleted row. Writes the audit.
     dbo.trg_ProductMaster_FinanceItem, dbo.trg_SpareParts_FinanceItem
                               after a product / spare part is saved or deleted: the follow
                               above for those rows. Never raises, so an ERP save is never stopped.
     fin.sp_Item_Save          create / alter; a linked item writes its shared fields back to
                               the product / spare part in the same transaction
     fin.sp_Item_SetErpGst     the GST % of the linked products / spare parts from the HSN rate
                               of today (worked out by the API from the HSN list)
     fin.sp_Item_List, fin.sp_Item_Get, fin.sp_ItemGroup_List, fin.sp_ItemGroup_Save,
     fin.sp_Item_ErpSummary, fin.sp_Item_Link (for the product / spare part screens)
     fin.sp_MasterAudit_Search again, with Item and ItemGroup

   Setting Item.FromErp (0 until Finance Settings › Inventory › Create items is pressed).

   Runs AFTER 67_Finance_Units.sql and 71_Finance_Custom_Fields.sql. Run in EACH company
   database (select it in SSMS first; no USE on purpose). SAFE TO RE-RUN: only adds; no
   product or spare part is changed until a tenant presses Create items.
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
ELSE IF OBJECT_ID('fin.Unit') IS NULL OR OBJECT_ID('fin.MasterAudit') IS NULL OR OBJECT_ID('fin.CustomField') IS NULL
     OR OBJECT_ID('dbo.ProductMaster') IS NULL OR OBJECT_ID('dbo.SpareParts') IS NULL
     OR COL_LENGTH('dbo.ProductMaster', 'HsnSac') IS NULL OR COL_LENGTH('dbo.SpareParts', 'SalesRate') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier scripts. Run 35, 44, 62-71 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.ItemGroup') IS NULL
CREATE TABLE fin.ItemGroup
(
    ItemGroupId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_ItemGroup PRIMARY KEY,
    CompanyId   INT           NOT NULL,
    ParentId    INT           NULL CONSTRAINT FK_fin_ItemGroup_Parent REFERENCES fin.ItemGroup (ItemGroupId),
    Name        NVARCHAR(100) NOT NULL,
    IsActive    BIT           NOT NULL CONSTRAINT DF_fin_ItemGroup_Active DEFAULT (1),
    CreatedBy   INT           NULL,
    CreatedAt   DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_ItemGroup_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy  INT           NULL,
    ModifiedAt  DATETIME2(0)  NULL,
    RowVer      ROWVERSION    NOT NULL,
    CONSTRAINT UX_fin_ItemGroup_Name UNIQUE (CompanyId, Name),
    CONSTRAINT CK_fin_ItemGroup_Parent CHECK (ParentId IS NULL OR ParentId <> ItemGroupId)
);
GO

IF OBJECT_ID('fin.Item') IS NULL
CREATE TABLE fin.Item
(
    ItemId          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_Item PRIMARY KEY,
    CompanyId       INT            NOT NULL,
    Kind            TINYINT        NOT NULL CONSTRAINT DF_fin_Item_Kind DEFAULT (1),      -- 1 Goods, 2 Service
    Name            NVARCHAR(200)  NOT NULL,
    Code            NVARCHAR(100)  NULL,                                                   -- product code / part number
    Barcode         NVARCHAR(40)   NULL,
    ItemGroupId     INT            NULL CONSTRAINT FK_fin_Item_Group REFERENCES fin.ItemGroup (ItemGroupId),   -- NULL = Primary
    Description     NVARCHAR(500)  NULL,
    BaseUnitId      INT            NOT NULL CONSTRAINT FK_fin_Item_BaseUnit REFERENCES fin.Unit (UnitId),
    ReportUnitId    INT            NULL CONSTRAINT FK_fin_Item_ReportUnit REFERENCES fin.Unit (UnitId),       -- NULL = the base unit
    HsnCode         VARCHAR(8)     NULL,
    Taxability      TINYINT        NOT NULL CONSTRAINT DF_fin_Item_Taxability DEFAULT (1),  -- 1 Taxable, 2 Exempt, 3 Nil rated, 4 Non-GST
    ItcType         TINYINT        NOT NULL CONSTRAINT DF_fin_Item_Itc DEFAULT (1),         -- 1 Inputs, 2 Capital goods, 3 Ineligible
    MaintainStock   BIT            NOT NULL CONSTRAINT DF_fin_Item_Stock DEFAULT (1),
    Costing         TINYINT        NULL,                                                   -- NULL = setting Stock.Costing; 1 Average, 2 FIFO
    TrackBatch      BIT            NOT NULL CONSTRAINT DF_fin_Item_Batch DEFAULT (0),
    TrackExpiry     BIT            NOT NULL CONSTRAINT DF_fin_Item_Expiry DEFAULT (0),
    TrackSerial     BIT            NOT NULL CONSTRAINT DF_fin_Item_Serial DEFAULT (0),
    NegativeStock   TINYINT        NULL,                                                   -- NULL = setting Stock.Negative; 1 Allow, 2 Warn, 3 Block
    ReorderLevel    DECIMAL(18,4)  NULL,
    MinOrderQty     DECIMAL(18,4)  NULL,
    PurchaseRate    DECIMAL(18,2)  NULL,
    SalesRate       DECIMAL(18,2)  NULL,
    Mrp             DECIMAL(18,2)  NULL,
    RatesIncludeGst BIT            NOT NULL CONSTRAINT DF_fin_Item_InclGst DEFAULT (0),
    ProductMasterId INT            NULL,                                                   -- dbo.ProductMaster
    SparePartId     INT            NULL,                                                   -- dbo.SpareParts
    IsActive        BIT            NOT NULL CONSTRAINT DF_fin_Item_Active DEFAULT (1),
    CreatedBy       INT            NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_fin_Item_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy      INT            NULL,
    ModifiedAt      DATETIME2(0)   NULL,
    RowVer          ROWVERSION     NOT NULL,
    CONSTRAINT UX_fin_Item_Name UNIQUE (CompanyId, Name),
    CONSTRAINT CK_fin_Item_Kind CHECK (Kind IN (1, 2)),
    CONSTRAINT CK_fin_Item_Service CHECK (Kind = 1 OR (MaintainStock = 0 AND TrackBatch = 0 AND TrackExpiry = 0 AND TrackSerial = 0)),
    CONSTRAINT CK_fin_Item_Expiry CHECK (TrackExpiry = 0 OR TrackBatch = 1),
    CONSTRAINT CK_fin_Item_Tracking CHECK (MaintainStock = 1 OR (TrackBatch = 0 AND TrackSerial = 0)),
    CONSTRAINT CK_fin_Item_Taxability CHECK (Taxability BETWEEN 1 AND 4),
    CONSTRAINT CK_fin_Item_Itc CHECK (ItcType BETWEEN 1 AND 3),
    CONSTRAINT CK_fin_Item_Costing CHECK (Costing IS NULL OR Costing IN (1, 2)),
    CONSTRAINT CK_fin_Item_Negative CHECK (NegativeStock IS NULL OR NegativeStock BETWEEN 1 AND 3),
    CONSTRAINT CK_fin_Item_OneLink CHECK (ProductMasterId IS NULL OR SparePartId IS NULL),
    CONSTRAINT CK_fin_Item_Hsn CHECK (HsnCode IS NULL OR HsnCode NOT LIKE '%[^0-9]%')
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_Item_Code' AND object_id = OBJECT_ID('fin.Item'))
    CREATE UNIQUE INDEX UX_fin_Item_Code ON fin.Item (CompanyId, Code) WHERE Code IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_Item_Barcode' AND object_id = OBJECT_ID('fin.Item'))
    CREATE UNIQUE INDEX UX_fin_Item_Barcode ON fin.Item (CompanyId, Barcode) WHERE Barcode IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_Item_Product' AND object_id = OBJECT_ID('fin.Item'))
    CREATE UNIQUE INDEX UX_fin_Item_Product ON fin.Item (ProductMasterId) WHERE ProductMasterId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_Item_SparePart' AND object_id = OBJECT_ID('fin.Item'))
    CREATE UNIQUE INDEX UX_fin_Item_SparePart ON fin.Item (SparePartId) WHERE SparePartId IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Item_List' AND object_id = OBJECT_ID('fin.Item'))
    CREATE INDEX IX_fin_Item_List ON fin.Item (CompanyId, ItemGroupId, Name)
        INCLUDE (Kind, Code, BaseUnitId, HsnCode, SalesRate, Mrp, ProductMasterId, SparePartId, IsActive);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Item_Hsn' AND object_id = OBJECT_ID('fin.Item'))
    CREATE INDEX IX_fin_Item_Hsn ON fin.Item (CompanyId, HsnCode) WHERE HsnCode IS NOT NULL;
GO

IF OBJECT_ID('fin.ItemUnit') IS NULL
CREATE TABLE fin.ItemUnit
(
    ItemUnitId        INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_ItemUnit PRIMARY KEY,
    CompanyId         INT           NOT NULL,
    ItemId            INT           NOT NULL CONSTRAINT FK_fin_ItemUnit_Item REFERENCES fin.Item (ItemId),
    UnitId            INT           NOT NULL CONSTRAINT FK_fin_ItemUnit_Unit REFERENCES fin.Unit (UnitId),
    Factor            DECIMAL(18,6) NOT NULL,            -- 1 of this unit = Factor x base unit
    IsPurchaseDefault BIT           NOT NULL CONSTRAINT DF_fin_ItemUnit_Purchase DEFAULT (0),
    IsSalesDefault    BIT           NOT NULL CONSTRAINT DF_fin_ItemUnit_Sales DEFAULT (0),
    CONSTRAINT UX_fin_ItemUnit UNIQUE (ItemId, UnitId),
    CONSTRAINT CK_fin_ItemUnit_Factor CHECK (Factor > 0)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_ItemUnit_Purchase' AND object_id = OBJECT_ID('fin.ItemUnit'))
    CREATE UNIQUE INDEX UX_fin_ItemUnit_Purchase ON fin.ItemUnit (ItemId) WHERE IsPurchaseDefault = 1;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_ItemUnit_Sales' AND object_id = OBJECT_ID('fin.ItemUnit'))
    CREATE UNIQUE INDEX UX_fin_ItemUnit_Sales ON fin.ItemUnit (ItemId) WHERE IsSalesDefault = 1;
GO

/* -----------------------------------------------------------------------------
   2. Groups: list and save; a group named after a product category (used by the follow)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ItemGroup_List
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT g.ItemGroupId, g.ParentId, p.Name AS ParentName, g.Name, g.IsActive,
           (SELECT COUNT(*) FROM fin.Item i WHERE i.CompanyId = g.CompanyId AND i.ItemGroupId = g.ItemGroupId) AS ItemCount,
           CONVERT(BIGINT, g.RowVer) AS Version
    FROM fin.ItemGroup g
    LEFT JOIN fin.ItemGroup p ON p.ItemGroupId = g.ParentId
    WHERE g.CompanyId = @CompanyId
    ORDER BY g.Name;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_ItemGroup_Save
    @CompanyId   INT,
    @ItemGroupId INT = 0,
    @Version     BIGINT = NULL,
    @ParentId    INT = NULL,
    @Name        NVARCHAR(100),
    @IsActive    BIT = 1,
    @UserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Name = LTRIM(RTRIM(@Name));
    IF @Name = N''
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Enter the group name.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM fin.ItemGroup WHERE CompanyId = @CompanyId AND Name = @Name AND ItemGroupId <> @ItemGroupId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'"' + @Name + N'" is already an item group.' AS Message, 0 AS Id; RETURN; END
    IF @ParentId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.ItemGroup WHERE ItemGroupId = @ParentId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The parent group was not found.' AS Message, 0 AS Id; RETURN; END

    IF @ItemGroupId = 0
    BEGIN
        INSERT INTO fin.ItemGroup (CompanyId, ParentId, Name, CreatedBy) VALUES (@CompanyId, @ParentId, @Name, @UserId);
        SELECT CAST(1 AS BIT) AS Success, N'Group added.' AS Message, CAST(SCOPE_IDENTITY() AS INT) AS Id;
        RETURN;
    END

    DECLARE @Old BIGINT = (SELECT CONVERT(BIGINT, RowVer) FROM fin.ItemGroup WHERE ItemGroupId = @ItemGroupId AND CompanyId = @CompanyId);
    IF @Old IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Group not found.' AS Message, 0 AS Id; RETURN; END
    IF @Version IS NULL OR @Version <> @Old
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'This group was changed by someone else. Open it again.' AS Message, 0 AS Id; RETURN; END
    /* a group cannot sit under itself or under one of its own sub-groups */
    IF @ParentId IS NOT NULL
    BEGIN
        ;WITH up AS (SELECT ItemGroupId, ParentId, 0 AS Depth FROM fin.ItemGroup WHERE ItemGroupId = @ParentId
                     UNION ALL SELECT g.ItemGroupId, g.ParentId, up.Depth + 1 FROM fin.ItemGroup g JOIN up ON g.ItemGroupId = up.ParentId WHERE up.Depth < 50)
        SELECT 1 FROM up WHERE ItemGroupId = @ItemGroupId;
        IF @@ROWCOUNT > 0
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'A group cannot sit under itself or its own sub-group.' AS Message, 0 AS Id; RETURN; END
    END
    UPDATE fin.ItemGroup SET ParentId = @ParentId, Name = @Name, IsActive = @IsActive, ModifiedBy = @UserId,
           ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE ItemGroupId = @ItemGroupId AND CompanyId = @CompanyId;
    SELECT CAST(1 AS BIT) AS Success, N'Group saved.' AS Message, @ItemGroupId AS Id;
END
GO

/* the group for a product's category (and sub-category under it); made when missing.
   NULL when the product has no category. Never raises. */
CREATE OR ALTER PROCEDURE fin.sp_ItemGroup_ForCategory
    @CompanyId   INT,
    @Category    NVARCHAR(100),
    @SubCategory NVARCHAR(100),
    @GroupId     INT OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET @Category = NULLIF(LTRIM(RTRIM(@Category)), N'');
    SET @SubCategory = NULLIF(LTRIM(RTRIM(@SubCategory)), N'');
    SET @GroupId = NULL;
    IF @Category IS NULL RETURN;
    DECLARE @Top INT = (SELECT ItemGroupId FROM fin.ItemGroup WHERE CompanyId = @CompanyId AND Name = @Category);
    IF @Top IS NULL
    BEGIN
        INSERT INTO fin.ItemGroup (CompanyId, Name) VALUES (@CompanyId, @Category);
        SET @Top = CAST(SCOPE_IDENTITY() AS INT);
    END
    SET @GroupId = @Top;
    IF @SubCategory IS NULL OR @SubCategory = @Category RETURN;
    DECLARE @Sub INT = (SELECT ItemGroupId FROM fin.ItemGroup WHERE CompanyId = @CompanyId AND Name = @SubCategory);
    IF @Sub IS NULL
    BEGIN
        INSERT INTO fin.ItemGroup (CompanyId, ParentId, Name) VALUES (@CompanyId, @Top, @SubCategory);
        SET @Sub = CAST(SCOPE_IDENTITY() AS INT);
    END
    SET @GroupId = @Sub;
END
GO

/* -----------------------------------------------------------------------------
   3. Follow the ERP: products / spare parts -> their items
   @Source 'P' products, 'S' spare parts. @Ids: comma list (NULL = every row).
   @Create 1: make items for rows that have none (bring-in; the triggers pass 1 only once
   Item.FromErp = 1 and Finance.Enabled = 1). No XACT_ABORT here: it runs inside the ERP
   save (trigger) and must never stop it.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Item_FollowErp
    @CompanyId INT,
    @Source    CHAR(1),
    @Ids       NVARCHAR(MAX) = NULL,
    @Create    BIT = 0,
    @UserId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Label NVARCHAR(40) = CASE @Source WHEN 'P' THEN N'Product saved' ELSE N'Spare part saved' END;

    /* the rows asked about, as they are now (missing = deleted) */
    DECLARE @src TABLE (SrcId INT PRIMARY KEY, Present BIT, Name NVARCHAR(200), Code NVARCHAR(100), Hsn VARCHAR(8),
                        Mrp DECIMAL(18,2), SalesRate DECIMAL(18,2), IsActive BIT, Category NVARCHAR(100), SubCategory NVARCHAR(100));
    DECLARE @ask TABLE (SrcId INT PRIMARY KEY);
    IF @Ids IS NOT NULL
        INSERT INTO @ask SELECT DISTINCT TRY_CAST(value AS INT) FROM STRING_SPLIT(@Ids, ',') WHERE TRY_CAST(value AS INT) IS NOT NULL;

    IF @Source = 'P'
        INSERT INTO @src
        SELECT p.ProductMasterId, 1, LEFT(LTRIM(RTRIM(p.ProductName)), 200), NULLIF(LTRIM(RTRIM(p.ProductCode)), ''),
               CASE WHEN LTRIM(RTRIM(p.HsnSac)) NOT LIKE '%[^0-9]%' AND LEN(LTRIM(RTRIM(p.HsnSac))) BETWEEN 2 AND 8 THEN LTRIM(RTRIM(p.HsnSac)) END,
               p.MRP, p.SalesRate, ISNULL(p.IsActive, 1), p.Category, p.SubCategory
        FROM dbo.ProductMaster p
        WHERE p.CompanyId = @CompanyId AND NULLIF(LTRIM(RTRIM(p.ProductName)), '') IS NOT NULL
          AND (@Ids IS NULL OR p.ProductMasterId IN (SELECT SrcId FROM @ask));
    ELSE
        INSERT INTO @src
        SELECT s.SparePartId, 1, LEFT(LTRIM(RTRIM(s.PartName)), 200), NULLIF(LTRIM(RTRIM(s.PartNumber)), N''),
               CASE WHEN LTRIM(RTRIM(s.HsnSac)) NOT LIKE '%[^0-9]%' AND LEN(LTRIM(RTRIM(s.HsnSac))) BETWEEN 2 AND 8 THEN LTRIM(RTRIM(s.HsnSac)) END,
               s.MRP, s.SalesRate, ISNULL(s.IsActive, 1), N'Spare parts', NULL
        FROM dbo.SpareParts s
        WHERE ISNULL(s.CompanyId, @CompanyId) = @CompanyId AND NULLIF(LTRIM(RTRIM(s.PartName)), N'') IS NOT NULL
          AND (@Ids IS NULL OR s.SparePartId IN (SELECT SrcId FROM @ask));

    /* asked about but gone: deleted on the ERP screen */
    INSERT INTO @src (SrcId, Present)
    SELECT a.SrcId, 0 FROM @ask a WHERE NOT EXISTS (SELECT 1 FROM @src s WHERE s.SrcId = a.SrcId);

    /* ---- the linked items: shared fields follow ---- */
    DECLARE @chg TABLE (ItemId INT PRIMARY KEY, Present BIT, OName NVARCHAR(200), NName NVARCHAR(200), OCode NVARCHAR(100), NCode NVARCHAR(100),
                        OHsn VARCHAR(8), NHsn VARCHAR(8), OMrp DECIMAL(18,2), NMrp DECIMAL(18,2), ORate DECIMAL(18,2), NRate DECIMAL(18,2),
                        OActive BIT, NActive BIT, OGroup INT, NGroup INT, Category NVARCHAR(100), SubCategory NVARCHAR(100));
    INSERT INTO @chg
    SELECT i.ItemId, s.Present, i.Name, ISNULL(s.Name, i.Name), i.Code, CASE WHEN s.Present = 1 THEN s.Code ELSE i.Code END,
           i.HsnCode, CASE WHEN s.Present = 1 THEN s.Hsn ELSE i.HsnCode END, i.Mrp, CASE WHEN s.Present = 1 THEN s.Mrp ELSE i.Mrp END,
           i.SalesRate, CASE WHEN s.Present = 1 THEN s.SalesRate ELSE i.SalesRate END,
           i.IsActive, CASE WHEN s.Present = 1 THEN s.IsActive ELSE 0 END, i.ItemGroupId, i.ItemGroupId, s.Category, s.SubCategory
    FROM @src s
    JOIN fin.Item i ON i.CompanyId = @CompanyId
                   AND ((@Source = 'P' AND i.ProductMasterId = s.SrcId) OR (@Source = 'S' AND i.SparePartId = s.SrcId));

    /* a name or code another item has (or two rows of this save both take) is not taken */
    UPDATE c SET NName = c.OName FROM @chg c
    WHERE c.NName <> c.OName AND (EXISTS (SELECT 1 FROM fin.Item x WHERE x.CompanyId = @CompanyId AND x.Name = c.NName AND x.ItemId <> c.ItemId)
                                  OR (SELECT COUNT(*) FROM @chg y WHERE y.NName = c.NName) > 1);
    UPDATE c SET NCode = c.OCode FROM @chg c
    WHERE ISNULL(c.NCode, N'') <> ISNULL(c.OCode, N'') AND c.NCode IS NOT NULL
      AND (EXISTS (SELECT 1 FROM fin.Item x WHERE x.CompanyId = @CompanyId AND x.Code = c.NCode AND x.ItemId <> c.ItemId)
           OR (SELECT COUNT(*) FROM @chg y WHERE y.NCode = c.NCode) > 1);

    /* the group follows the product's category (products only; made when missing) */
    IF @Source = 'P'
    BEGIN
        DECLARE @gi INT, @gc NVARCHAR(100), @gs NVARCHAR(100), @gid INT;
        DECLARE grp CURSOR LOCAL FAST_FORWARD FOR SELECT ItemId, Category, SubCategory FROM @chg WHERE Present = 1 AND NULLIF(LTRIM(RTRIM(Category)), N'') IS NOT NULL;
        OPEN grp; FETCH NEXT FROM grp INTO @gi, @gc, @gs;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            EXEC fin.sp_ItemGroup_ForCategory @CompanyId, @gc, @gs, @gid OUTPUT;
            UPDATE @chg SET NGroup = @gid WHERE ItemId = @gi AND @gid IS NOT NULL;
            FETCH NEXT FROM grp INTO @gi, @gc, @gs;
        END
        CLOSE grp; DEALLOCATE grp;
    END

    UPDATE i
    SET Name = c.NName, Code = c.NCode, HsnCode = c.NHsn, Mrp = c.NMrp, SalesRate = c.NRate, IsActive = c.NActive, ItemGroupId = c.NGroup,
        ProductMasterId = CASE WHEN c.Present = 0 THEN NULL ELSE i.ProductMasterId END,
        SparePartId = CASE WHEN c.Present = 0 THEN NULL ELSE i.SparePartId END,
        ModifiedBy = ISNULL(@UserId, i.ModifiedBy), ModifiedAt = @Now
    FROM fin.Item i
    JOIN @chg c ON c.ItemId = i.ItemId
    WHERE c.Present = 0 OR c.NName <> c.OName OR ISNULL(c.NCode, N'') <> ISNULL(c.OCode, N'') OR ISNULL(c.NHsn, '') <> ISNULL(c.OHsn, '')
       OR ISNULL(c.NMrp, -1) <> ISNULL(c.OMrp, -1) OR ISNULL(c.NRate, -1) <> ISNULL(c.ORate, -1) OR c.NActive <> c.OActive
       OR ISNULL(c.NGroup, 0) <> ISNULL(c.OGroup, 0);

    INSERT INTO fin.MasterAudit (CompanyId, EntityName, EntityId, Action, Changes, UserId)
    SELECT @CompanyId, 'Item', c.ItemId, CASE WHEN c.OActive = 1 AND c.NActive = 0 THEN 'D' ELSE 'U' END, j.Changes, @UserId
    FROM @chg c
    CROSS APPLY (SELECT (SELECT v.field, v.old, v.new FROM (VALUES
                    (N'Name', c.OName, c.NName),
                    (N'Code', c.OCode, c.NCode),
                    (N'HSN/SAC', CAST(c.OHsn AS NVARCHAR(200)), CAST(c.NHsn AS NVARCHAR(200))),
                    (N'MRP', CAST(c.OMrp AS NVARCHAR(200)), CAST(c.NMrp AS NVARCHAR(200))),
                    (N'Sales rate', CAST(c.ORate AS NVARCHAR(200)), CAST(c.NRate AS NVARCHAR(200))),
                    (N'Group', (SELECT Name FROM fin.ItemGroup WHERE ItemGroupId = c.OGroup), (SELECT Name FROM fin.ItemGroup WHERE ItemGroupId = c.NGroup)),
                    (N'Active', CAST(c.OActive AS NVARCHAR(200)), CAST(c.NActive AS NVARCHAR(200))),
                    (N'Linked to', N'', CASE WHEN c.Present = 0 THEN CASE @Source WHEN 'P' THEN N'Product deleted: Finance only now' ELSE N'Spare part deleted: Finance only now' END END),
                    (N'From', N'', CASE WHEN c.Present = 1 THEN @Label END)) v (field, old, new)
                  WHERE ISNULL(v.old, N'') <> ISNULL(v.new, N'') FOR JSON PATH, INCLUDE_NULL_VALUES) AS Changes) j
    WHERE c.Present = 0 OR c.NName <> c.OName OR ISNULL(c.NCode, N'') <> ISNULL(c.OCode, N'') OR ISNULL(c.NHsn, '') <> ISNULL(c.OHsn, '')
       OR ISNULL(c.NMrp, -1) <> ISNULL(c.OMrp, -1) OR ISNULL(c.NRate, -1) <> ISNULL(c.ORate, -1) OR c.NActive <> c.OActive
       OR ISNULL(c.NGroup, 0) <> ISNULL(c.OGroup, 0);

    /* ---- rows without an item: make one ---- */
    IF @Create = 1
    BEGIN
        DECLARE @Nos INT = (SELECT TOP 1 UnitId FROM fin.Unit WHERE CompanyId = @CompanyId AND Symbol = N'NOS' ORDER BY UnitId);
        IF @Nos IS NULL
        BEGIN
            IF OBJECT_ID('fin.sp_EnsureUnitDefaults') IS NOT NULL EXEC fin.sp_EnsureUnitDefaults @CompanyId = @CompanyId;
            SET @Nos = (SELECT TOP 1 UnitId FROM fin.Unit WHERE CompanyId = @CompanyId AND Symbol = N'NOS' ORDER BY UnitId);
        END
        IF @Nos IS NULL RETURN;

        DECLARE @new TABLE (SrcId INT PRIMARY KEY, Name NVARCHAR(200), Code NVARCHAR(100), Hsn VARCHAR(8), Mrp DECIMAL(18,2), SalesRate DECIMAL(18,2),
                            IsActive BIT, Category NVARCHAR(100), SubCategory NVARCHAR(100), GroupId INT, Rn INT, CodeRn INT);
        INSERT INTO @new
        SELECT s.SrcId, s.Name, s.Code, s.Hsn, s.Mrp, s.SalesRate, s.IsActive, s.Category, s.SubCategory, NULL,
               ROW_NUMBER() OVER (PARTITION BY s.Name ORDER BY s.IsActive DESC, s.SrcId),
               ROW_NUMBER() OVER (PARTITION BY s.Code ORDER BY s.IsActive DESC, s.SrcId)
        FROM @src s
        WHERE s.Present = 1
          AND NOT EXISTS (SELECT 1 FROM fin.Item i WHERE i.CompanyId = @CompanyId
                          AND ((@Source = 'P' AND i.ProductMasterId = s.SrcId) OR (@Source = 'S' AND i.SparePartId = s.SrcId)));

        /* a name already taken: "Name (code)" or "Name (product 12)"; a code already taken: no code */
        UPDATE n SET Name = LEFT(n.Name, 170) + N' (' + ISNULL(n.Code, CASE @Source WHEN 'P' THEN N'product ' ELSE N'spare part ' END + CAST(n.SrcId AS NVARCHAR(12))) + N')'
        FROM @new n
        WHERE n.Rn > 1 OR EXISTS (SELECT 1 FROM fin.Item i WHERE i.CompanyId = @CompanyId AND i.Name = n.Name);
        UPDATE n SET Name = LEFT(n.Name, 170) + N' (' + CASE @Source WHEN 'P' THEN N'product ' ELSE N'spare part ' END + CAST(n.SrcId AS NVARCHAR(12)) + N')'
        FROM @new n
        WHERE EXISTS (SELECT 1 FROM fin.Item i WHERE i.CompanyId = @CompanyId AND i.Name = n.Name)
           OR (SELECT COUNT(*) FROM @new y WHERE y.Name = n.Name) > 1;
        UPDATE n SET Code = NULL FROM @new n
        WHERE n.Code IS NOT NULL AND (n.CodeRn > 1 OR EXISTS (SELECT 1 FROM fin.Item i WHERE i.CompanyId = @CompanyId AND i.Code = n.Code));
        /* still clashing after both tries: left for the next run (counted as waiting) */
        DELETE n FROM @new n
        WHERE EXISTS (SELECT 1 FROM fin.Item i WHERE i.CompanyId = @CompanyId AND i.Name = n.Name)
           OR (SELECT COUNT(*) FROM @new y WHERE y.Name = n.Name) > 1;

        DECLARE @ni INT, @nc NVARCHAR(100), @ns NVARCHAR(100), @ng INT;
        DECLARE ng CURSOR LOCAL FAST_FORWARD FOR
            SELECT DISTINCT Category, SubCategory FROM @new WHERE NULLIF(LTRIM(RTRIM(Category)), N'') IS NOT NULL;
        OPEN ng; FETCH NEXT FROM ng INTO @nc, @ns;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            EXEC fin.sp_ItemGroup_ForCategory @CompanyId, @nc, @ns, @ng OUTPUT;
            UPDATE @new SET GroupId = @ng WHERE Category = @nc AND ISNULL(SubCategory, N'') = ISNULL(@ns, N'');
            FETCH NEXT FROM ng INTO @nc, @ns;
        END
        CLOSE ng; DEALLOCATE ng;

        DECLARE @made TABLE (ItemId INT, Name NVARCHAR(200));
        INSERT INTO fin.Item (CompanyId, Kind, Name, Code, ItemGroupId, BaseUnitId, HsnCode, MaintainStock, SalesRate, Mrp,
                              ProductMasterId, SparePartId, IsActive, CreatedBy)
        OUTPUT inserted.ItemId, inserted.Name INTO @made
        SELECT @CompanyId, CASE WHEN n.Hsn LIKE '99%' THEN 2 ELSE 1 END, n.Name, n.Code, n.GroupId, @Nos, n.Hsn,
               CASE WHEN n.Hsn LIKE '99%' THEN 0 ELSE 1 END, n.SalesRate, n.Mrp,
               CASE WHEN @Source = 'P' THEN n.SrcId END, CASE WHEN @Source = 'S' THEN n.SrcId END, n.IsActive, @UserId
        FROM @new n;

        INSERT INTO fin.MasterAudit (CompanyId, EntityName, EntityId, Action, Changes, UserId)
        SELECT @CompanyId, 'Item', m.ItemId, 'C',
               (SELECT v.field, v.old, v.new FROM (VALUES (N'Name', N'', m.Name),
                    (N'From', N'', CASE @Source WHEN 'P' THEN N'Made from a product' ELSE N'Made from a spare part' END)) v (field, old, new)
                FOR JSON PATH, INCLUDE_NULL_VALUES), @UserId
        FROM @made m;
    END
END
GO

/* -----------------------------------------------------------------------------
   4. The triggers: after a product / spare part save or delete
   ----------------------------------------------------------------------------- */
CREATE OR ALTER TRIGGER dbo.trg_ProductMaster_FinanceItem ON dbo.ProductMaster
AFTER INSERT, UPDATE, DELETE
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT OFF;
    IF SESSION_CONTEXT(N'fin.ItemPush') = 1 RETURN;          -- the item itself is writing back
    IF OBJECT_ID('fin.Item') IS NULL RETURN;
    BEGIN TRY
        /* who saved: the API puts the signed-in user in SESSION_CONTEXT (TenantSessionContext) */
        DECLARE @who INT = TRY_CAST(SESSION_CONTEXT(N'TenantUserId') AS INT);
        DECLARE @c INT, @ids NVARCHAR(MAX), @create BIT;
        DECLARE cs CURSOR LOCAL FAST_FORWARD FOR
            SELECT DISTINCT CompanyId FROM (SELECT CompanyId FROM inserted UNION SELECT CompanyId FROM deleted) x WHERE CompanyId IS NOT NULL;
        OPEN cs; FETCH NEXT FROM cs INTO @c;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            SET @create = CASE WHEN EXISTS (SELECT 1 FROM fin.Setting WHERE CompanyId = @c AND LocationId = 0 AND SettingKey = 'Item.FromErp' AND SettingValue = N'1')
                                AND EXISTS (SELECT 1 FROM fin.Setting WHERE CompanyId = @c AND LocationId = 0 AND SettingKey = 'Finance.Enabled' AND SettingValue = N'1')
                               THEN 1 ELSE 0 END;
            IF @create = 1 OR EXISTS (SELECT 1 FROM fin.Item i WHERE i.CompanyId = @c AND i.ProductMasterId IN (SELECT ProductMasterId FROM inserted UNION SELECT ProductMasterId FROM deleted))
            BEGIN
                SET @ids = (SELECT STRING_AGG(CAST(ProductMasterId AS NVARCHAR(MAX)), ',')
                            FROM (SELECT ProductMasterId FROM inserted WHERE CompanyId = @c UNION SELECT ProductMasterId FROM deleted WHERE CompanyId = @c) x);
                EXEC fin.sp_Item_FollowErp @CompanyId = @c, @Source = 'P', @Ids = @ids, @Create = @create, @UserId = @who;
            END
            FETCH NEXT FROM cs INTO @c;
        END
        CLOSE cs; DEALLOCATE cs;
    END TRY
    BEGIN CATCH
        /* never stop a product save */
    END CATCH
END
GO

CREATE OR ALTER TRIGGER dbo.trg_SpareParts_FinanceItem ON dbo.SpareParts
AFTER INSERT, UPDATE, DELETE
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT OFF;
    IF SESSION_CONTEXT(N'fin.ItemPush') = 1 RETURN;
    IF OBJECT_ID('fin.Item') IS NULL RETURN;
    BEGIN TRY
        DECLARE @who INT = TRY_CAST(SESSION_CONTEXT(N'TenantUserId') AS INT);
        /* a spare part may carry no company: the company of the request, else the one company that brought items in */
        DECLARE @req INT = TRY_CAST(SESSION_CONTEXT(N'CompanyId') AS INT);
        DECLARE @only INT = (SELECT MIN(CompanyId) FROM fin.Setting WHERE LocationId = 0 AND SettingKey = 'Item.FromErp' AND SettingValue = N'1'
                             HAVING COUNT(DISTINCT CompanyId) = 1);
        DECLARE @rows TABLE (SparePartId INT PRIMARY KEY, CompanyId INT);
        INSERT INTO @rows
        SELECT x.SparePartId, COALESCE(x.CompanyId, (SELECT TOP 1 i.CompanyId FROM fin.Item i WHERE i.SparePartId = x.SparePartId), @req, @only)
        FROM (SELECT SparePartId, CompanyId FROM inserted UNION SELECT SparePartId, CompanyId FROM deleted) x
        GROUP BY x.SparePartId, x.CompanyId;

        DECLARE @c INT, @ids NVARCHAR(MAX), @create BIT;
        DECLARE cs CURSOR LOCAL FAST_FORWARD FOR SELECT DISTINCT CompanyId FROM @rows WHERE CompanyId IS NOT NULL;
        OPEN cs; FETCH NEXT FROM cs INTO @c;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            SET @create = CASE WHEN EXISTS (SELECT 1 FROM fin.Setting WHERE CompanyId = @c AND LocationId = 0 AND SettingKey = 'Item.FromErp' AND SettingValue = N'1')
                                AND EXISTS (SELECT 1 FROM fin.Setting WHERE CompanyId = @c AND LocationId = 0 AND SettingKey = 'Finance.Enabled' AND SettingValue = N'1')
                               THEN 1 ELSE 0 END;
            IF @create = 1 OR EXISTS (SELECT 1 FROM fin.Item i JOIN @rows r ON r.SparePartId = i.SparePartId WHERE i.CompanyId = @c)
            BEGIN
                SET @ids = (SELECT STRING_AGG(CAST(SparePartId AS NVARCHAR(MAX)), ',') FROM @rows WHERE CompanyId = @c);
                EXEC fin.sp_Item_FollowErp @CompanyId = @c, @Source = 'S', @Ids = @ids, @Create = @create, @UserId = @who;
            END
            FETCH NEXT FROM cs INTO @c;
        END
        CLOSE cs; DEALLOCATE cs;
    END TRY
    BEGIN CATCH
        /* never stop a spare part save */
    END CATCH
END
GO

/* -----------------------------------------------------------------------------
   5. Finance Settings › Inventory: counts and the bring-in
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Item_ErpSummary
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT (SELECT COUNT(*) FROM dbo.ProductMaster p WHERE p.CompanyId = @CompanyId AND NULLIF(LTRIM(RTRIM(p.ProductName)), '') IS NOT NULL) AS Products,
           (SELECT COUNT(*) FROM dbo.SpareParts s WHERE ISNULL(s.CompanyId, @CompanyId) = @CompanyId AND NULLIF(LTRIM(RTRIM(s.PartName)), N'') IS NOT NULL) AS SpareParts,
           (SELECT COUNT(*) FROM fin.Item i WHERE i.CompanyId = @CompanyId AND (i.ProductMasterId IS NOT NULL OR i.SparePartId IS NOT NULL)) AS Linked,
           (SELECT COUNT(*) FROM dbo.ProductMaster p WHERE p.CompanyId = @CompanyId AND NULLIF(LTRIM(RTRIM(p.ProductName)), '') IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM fin.Item i WHERE i.ProductMasterId = p.ProductMasterId))
         + (SELECT COUNT(*) FROM dbo.SpareParts s WHERE ISNULL(s.CompanyId, @CompanyId) = @CompanyId AND NULLIF(LTRIM(RTRIM(s.PartName)), N'') IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM fin.Item i WHERE i.SparePartId = s.SparePartId)) AS Waiting,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Item.FromErp' AND SettingValue = N'1')
                     THEN 1 ELSE 0 END AS BIT) AS FromErpDone;
END
GO

/* the bring-in: every product and spare part without an item gets one; from now on new ones follow */
CREATE OR ALTER PROCEDURE fin.sp_Item_FromErp
    @CompanyId INT,
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @before INT = (SELECT COUNT(*) FROM fin.Item WHERE CompanyId = @CompanyId);
    BEGIN TRANSACTION;
    EXEC fin.sp_Item_FollowErp @CompanyId = @CompanyId, @Source = 'P', @Create = 1, @UserId = @UserId;
    EXEC fin.sp_Item_FollowErp @CompanyId = @CompanyId, @Source = 'S', @Create = 1, @UserId = @UserId;
    IF EXISTS (SELECT 1 FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Item.FromErp')
        UPDATE fin.Setting SET SettingValue = N'1', ModifiedBy = @UserId WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Item.FromErp';
    ELSE
        INSERT INTO fin.Setting (CompanyId, LocationId, SettingKey, SettingValue, ModifiedBy) VALUES (@CompanyId, 0, 'Item.FromErp', N'1', @UserId);
    COMMIT TRANSACTION;
    SELECT (SELECT COUNT(*) FROM fin.Item WHERE CompanyId = @CompanyId) - @before AS Made;
END
GO

/* -----------------------------------------------------------------------------
   6. The GST % of linked products / spare parts from the HSN rate of today
   @Rates: [{"code":"8415","rate":18}, ...] for codes that have one rate today (the API reads
   the tenant's HSN list). Exempt / nil / non-GST items give 0.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Item_SetErpGst
    @CompanyId INT,
    @Rates     NVARCHAR(MAX),
    @ItemId    INT = NULL           -- NULL = every linked item with one of the codes
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @r TABLE (Code VARCHAR(8) PRIMARY KEY, Rate DECIMAL(5,2));
    INSERT INTO @r SELECT DISTINCT code, rate FROM OPENJSON(@Rates) WITH (code VARCHAR(8) '$.code', rate DECIMAL(5,2) '$.rate') WHERE code IS NOT NULL AND rate IS NOT NULL;

    EXEC sp_set_session_context N'fin.ItemPush', 1;
    UPDATE p SET GstPercent = CASE WHEN i.Taxability = 1 THEN r.Rate ELSE 0 END, UpdatedDate = GETDATE()
    FROM dbo.ProductMaster p
    JOIN fin.Item i ON i.ProductMasterId = p.ProductMasterId AND i.CompanyId = @CompanyId
    JOIN @r r ON r.Code = i.HsnCode
    WHERE (@ItemId IS NULL OR i.ItemId = @ItemId)
      AND ISNULL(p.GstPercent, -1) <> CASE WHEN i.Taxability = 1 THEN r.Rate ELSE 0 END;
    UPDATE s SET GstPercent = CASE WHEN i.Taxability = 1 THEN r.Rate ELSE 0 END
    FROM dbo.SpareParts s
    JOIN fin.Item i ON i.SparePartId = s.SparePartId AND i.CompanyId = @CompanyId
    JOIN @r r ON r.Code = i.HsnCode
    WHERE (@ItemId IS NULL OR i.ItemId = @ItemId)
      AND ISNULL(s.GstPercent, -1) <> CASE WHEN i.Taxability = 1 THEN r.Rate ELSE 0 END;
    EXEC sp_set_session_context N'fin.ItemPush', NULL;
END
GO

/* -----------------------------------------------------------------------------
   7. List, one item, the link for the ERP screens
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

    /* the base: tenant, active, group and find (the chips count within it) */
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

CREATE OR ALTER PROCEDURE fin.sp_Item_Get
    @CompanyId INT,
    @ItemId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT i.ItemId, i.Kind, i.Name, i.Code, i.Barcode, i.ItemGroupId, g.Name AS GroupName, i.Description, i.BaseUnitId, bu.Symbol AS UnitSymbol,
           i.ReportUnitId, i.HsnCode, i.Taxability, i.ItcType, i.MaintainStock, i.Costing, i.TrackBatch, i.TrackExpiry, i.TrackSerial,
           i.NegativeStock, i.ReorderLevel, i.MinOrderQty, i.PurchaseRate, i.SalesRate, i.Mrp, i.RatesIncludeGst,
           i.ProductMasterId, i.SparePartId,
           COALESCE(p.ProductName, s.PartName) AS LinkName, COALESCE(p.ProductCode, s.PartNumber) AS LinkCode,
           i.IsActive, CONVERT(BIGINT, i.RowVer) AS Version
    FROM fin.Item i
    JOIN fin.Unit bu ON bu.UnitId = i.BaseUnitId
    LEFT JOIN fin.ItemGroup g ON g.ItemGroupId = i.ItemGroupId
    LEFT JOIN dbo.ProductMaster p ON p.ProductMasterId = i.ProductMasterId
    LEFT JOIN dbo.SpareParts s ON s.SparePartId = i.SparePartId
    WHERE i.ItemId = @ItemId AND i.CompanyId = @CompanyId;

    SELECT iu.ItemUnitId, iu.UnitId, u.Symbol AS UnitSymbol, iu.Factor, iu.IsPurchaseDefault, iu.IsSalesDefault
    FROM fin.ItemUnit iu
    JOIN fin.Item i ON i.ItemId = iu.ItemId AND i.CompanyId = @CompanyId
    JOIN fin.Unit u ON u.UnitId = iu.UnitId
    WHERE iu.ItemId = @ItemId
    ORDER BY u.Symbol;
END
GO

/* the Finance item of a product or a spare part (the Finance tab on those screens) */
CREATE OR ALTER PROCEDURE fin.sp_Item_Link
    @CompanyId       INT,
    @ProductMasterId INT = NULL,
    @SparePartId     INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT i.ItemId, i.Name, i.Code, g.Name AS GroupName, u.Symbol AS UnitSymbol, i.HsnCode, i.Taxability, i.IsActive
    FROM fin.Item i
    JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    LEFT JOIN fin.ItemGroup g ON g.ItemGroupId = i.ItemGroupId
    WHERE i.CompanyId = @CompanyId
      AND ((@ProductMasterId IS NOT NULL AND i.ProductMasterId = @ProductMasterId) OR (@SparePartId IS NOT NULL AND i.SparePartId = @SparePartId));
END
GO

/* -----------------------------------------------------------------------------
   8. Save: create (@ItemId = 0) or alter. @Units: [{"unitId":5,"factor":12,"purchase":true,"sales":false}]
   A linked item writes its shared fields back to the product / spare part (same transaction).
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Item_Save
    @CompanyId       INT,
    @ItemId          INT = 0,
    @Version         BIGINT = NULL,
    @Kind            TINYINT,
    @Name            NVARCHAR(200),
    @Code            NVARCHAR(100) = NULL,
    @Barcode         NVARCHAR(40) = NULL,
    @ItemGroupId     INT = NULL,
    @Description     NVARCHAR(500) = NULL,
    @BaseUnitId      INT,
    @ReportUnitId    INT = NULL,
    @HsnCode         VARCHAR(8) = NULL,
    @Taxability      TINYINT = 1,
    @ItcType         TINYINT = 1,
    @MaintainStock   BIT = 1,
    @Costing         TINYINT = NULL,
    @TrackBatch      BIT = 0,
    @TrackExpiry     BIT = 0,
    @TrackSerial     BIT = 0,
    @NegativeStock   TINYINT = NULL,
    @ReorderLevel    DECIMAL(18,4) = NULL,
    @MinOrderQty     DECIMAL(18,4) = NULL,
    @PurchaseRate    DECIMAL(18,2) = NULL,
    @SalesRate       DECIMAL(18,2) = NULL,
    @Mrp             DECIMAL(18,2) = NULL,
    @RatesIncludeGst BIT = 0,
    @IsActive        BIT = 1,
    @Units           NVARCHAR(MAX) = NULL,
    @UserId          INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Name = LTRIM(RTRIM(@Name));
    SET @Code = NULLIF(LTRIM(RTRIM(@Code)), N'');
    SET @Barcode = NULLIF(LTRIM(RTRIM(@Barcode)), N'');
    SET @HsnCode = NULLIF(LTRIM(RTRIM(@HsnCode)), '');
    IF @Kind = 2 SELECT @MaintainStock = 0, @TrackBatch = 0, @TrackExpiry = 0, @TrackSerial = 0;
    IF @ReportUnitId = @BaseUnitId SET @ReportUnitId = NULL;

    DECLARE @unitRows TABLE (UnitId INT PRIMARY KEY, Factor DECIMAL(18,6), Purchase BIT, Sales BIT);
    INSERT INTO @unitRows
    SELECT unitId, factor, ISNULL(purchase, 0), ISNULL(sales, 0)
    FROM OPENJSON(ISNULL(@Units, N'[]')) WITH (unitId INT '$.unitId', factor DECIMAL(18,6) '$.factor', purchase BIT '$.purchase', sales BIT '$.sales');

    IF NOT EXISTS (SELECT 1 FROM fin.Unit WHERE UnitId = @BaseUnitId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose the base unit.' AS Message, 0 AS Id; RETURN; END
    IF @ReportUnitId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM @unitRows WHERE UnitId = @ReportUnitId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The GST report unit must be the base unit or one of the other units.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM @unitRows u WHERE NOT EXISTS (SELECT 1 FROM fin.Unit x WHERE x.UnitId = u.UnitId AND x.CompanyId = @CompanyId))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'An other unit was not found.' AS Message, 0 AS Id; RETURN; END
    IF @ItemGroupId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.ItemGroup WHERE ItemGroupId = @ItemGroupId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The group was not found.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM fin.Item WHERE CompanyId = @CompanyId AND Name = @Name AND ItemId <> @ItemId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'"' + @Name + N'" is already an item.' AS Message, 0 AS Id; RETURN; END
    IF @Code IS NOT NULL AND EXISTS (SELECT 1 FROM fin.Item WHERE CompanyId = @CompanyId AND Code = @Code AND ItemId <> @ItemId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Code ' + @Code + N' is already used by "' + (SELECT TOP 1 Name FROM fin.Item WHERE CompanyId = @CompanyId AND Code = @Code AND ItemId <> @ItemId) + N'".' AS Message, 0 AS Id; RETURN; END
    IF @Barcode IS NOT NULL AND EXISTS (SELECT 1 FROM fin.Item WHERE CompanyId = @CompanyId AND Barcode = @Barcode AND ItemId <> @ItemId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Barcode ' + @Barcode + N' is already used by "' + (SELECT TOP 1 Name FROM fin.Item WHERE CompanyId = @CompanyId AND Barcode = @Barcode AND ItemId <> @ItemId) + N'".' AS Message, 0 AS Id; RETURN; END

    DECLARE @Product INT, @Spare INT, @OldVersion BIGINT, @OldBase INT;
    IF @ItemId > 0
    BEGIN
        SELECT @Product = ProductMasterId, @Spare = SparePartId, @OldVersion = CONVERT(BIGINT, RowVer), @OldBase = BaseUnitId
        FROM fin.Item WHERE ItemId = @ItemId AND CompanyId = @CompanyId;
        IF @OldVersion IS NULL
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'Item not found.' AS Message, 0 AS Id; RETURN; END
        IF @Version IS NULL OR @Version <> @OldVersion
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'Someone else changed this item. Open it again to see the new values.' AS Message, 0 AS Id; RETURN; END
        /* the shared name must be free among the spare parts too (the spare part screen refuses two active parts of one name) */
        IF @Spare IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.SpareParts WHERE PartName = @Name AND IsActive = 1 AND SparePartId <> @Spare)
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'A spare part named "' + @Name + N'" already exists.' AS Message, 0 AS Id; RETURN; END
        IF @Spare IS NOT NULL AND @Code IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.SpareParts WHERE PartNumber = @Code AND SparePartId <> @Spare)
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'Part number ' + @Code + N' is already used by another spare part.' AS Message, 0 AS Id; RETURN; END
    END

    BEGIN TRANSACTION;
    IF @ItemId = 0
    BEGIN
        INSERT INTO fin.Item (CompanyId, Kind, Name, Code, Barcode, ItemGroupId, Description, BaseUnitId, ReportUnitId, HsnCode, Taxability, ItcType,
                              MaintainStock, Costing, TrackBatch, TrackExpiry, TrackSerial, NegativeStock, ReorderLevel, MinOrderQty,
                              PurchaseRate, SalesRate, Mrp, RatesIncludeGst, IsActive, CreatedBy)
        VALUES (@CompanyId, @Kind, @Name, @Code, @Barcode, @ItemGroupId, NULLIF(LTRIM(RTRIM(@Description)), N''), @BaseUnitId, @ReportUnitId, @HsnCode,
                @Taxability, @ItcType, @MaintainStock, @Costing, @TrackBatch, @TrackExpiry, @TrackSerial, @NegativeStock, @ReorderLevel, @MinOrderQty,
                @PurchaseRate, @SalesRate, @Mrp, @RatesIncludeGst, 1, @UserId);
        SET @ItemId = CAST(SCOPE_IDENTITY() AS INT);
    END
    ELSE
        UPDATE fin.Item
        SET Kind = @Kind, Name = @Name, Code = @Code, Barcode = @Barcode, ItemGroupId = @ItemGroupId, Description = NULLIF(LTRIM(RTRIM(@Description)), N''),
            BaseUnitId = @BaseUnitId, ReportUnitId = @ReportUnitId, HsnCode = @HsnCode, Taxability = @Taxability, ItcType = @ItcType,
            MaintainStock = @MaintainStock, Costing = @Costing, TrackBatch = @TrackBatch, TrackExpiry = @TrackExpiry, TrackSerial = @TrackSerial,
            NegativeStock = @NegativeStock, ReorderLevel = @ReorderLevel, MinOrderQty = @MinOrderQty, PurchaseRate = @PurchaseRate,
            SalesRate = @SalesRate, Mrp = @Mrp, RatesIncludeGst = @RatesIncludeGst, IsActive = @IsActive,
            ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE ItemId = @ItemId AND CompanyId = @CompanyId;

    /* other units: as given */
    DELETE iu FROM fin.ItemUnit iu WHERE iu.ItemId = @ItemId AND NOT EXISTS (SELECT 1 FROM @unitRows u WHERE u.UnitId = iu.UnitId);
    UPDATE iu SET Factor = u.Factor, IsPurchaseDefault = 0, IsSalesDefault = 0
    FROM fin.ItemUnit iu JOIN @unitRows u ON u.UnitId = iu.UnitId WHERE iu.ItemId = @ItemId;
    INSERT INTO fin.ItemUnit (CompanyId, ItemId, UnitId, Factor)
    SELECT @CompanyId, @ItemId, u.UnitId, u.Factor FROM @unitRows u
    WHERE NOT EXISTS (SELECT 1 FROM fin.ItemUnit iu WHERE iu.ItemId = @ItemId AND iu.UnitId = u.UnitId);
    UPDATE iu SET IsPurchaseDefault = u.Purchase, IsSalesDefault = u.Sales
    FROM fin.ItemUnit iu JOIN @unitRows u ON u.UnitId = iu.UnitId WHERE iu.ItemId = @ItemId;

    /* the product / spare part takes the shared fields (its trigger is told to stay out) */
    IF @Product IS NOT NULL OR @Spare IS NOT NULL
    BEGIN
        DECLARE @Cat NVARCHAR(100), @Sub NVARCHAR(100);
        SELECT @Cat = ISNULL(pg.Name, g.Name), @Sub = CASE WHEN pg.ItemGroupId IS NOT NULL THEN g.Name END
        FROM fin.ItemGroup g LEFT JOIN fin.ItemGroup pg ON pg.ItemGroupId = g.ParentId
        WHERE g.ItemGroupId = @ItemGroupId;
        EXEC sp_set_session_context N'fin.ItemPush', 1;
        IF @Product IS NOT NULL
            UPDATE dbo.ProductMaster
            SET ProductName = LEFT(@Name, 200), ProductCode = LEFT(@Code, 50), HsnSac = @HsnCode, MRP = @Mrp, SalesRate = @SalesRate, IsActive = @IsActive,
                Category = CASE WHEN @ItemGroupId IS NULL THEN Category ELSE LEFT(@Cat, 100) END,
                SubCategory = CASE WHEN @ItemGroupId IS NULL THEN SubCategory ELSE LEFT(@Sub, 100) END,
                UpdatedDate = GETDATE()
            WHERE ProductMasterId = @Product;
        IF @Spare IS NOT NULL
            UPDATE dbo.SpareParts
            SET PartName = @Name, PartNumber = @Code, HsnSac = @HsnCode, MRP = @Mrp, SalesRate = @SalesRate, IsActive = @IsActive
            WHERE SparePartId = @Spare;
        EXEC sp_set_session_context N'fin.ItemPush', NULL;
    END
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, CASE WHEN @Version IS NULL THEN N'Item added.' ELSE N'Item saved.' END AS Message, @ItemId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   9. The Audit Trail search again (script 71's, with items and item groups)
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

PRINT 'Finance items (page 23) are in place.';
GO

SET NOEXEC OFF;
GO
