/* =============================================================================
   ProjectDB (company database) · 87 · Finance: item groups and price lists (page 24)
   -----------------------------------------------------------------------------
   Item groups (fin.ItemGroup, script 86) get their own page; a group that is a product
   category (or sub-category) keeps the same name on both sides:
     - renaming the group renames the category and the products' Category / SubCategory
       text (fin.sp_ItemGroup_Save);
     - renaming the category on Supply Chain › Products › Categories renames the group
       (dbo.trg_ProductCategories_FinanceGroup, never raises).

   Price lists: named sets of sales rates (Retail, Wholesale, Dealer) for all branches or one.
     fin.PriceList       the lists; at most one default per tenant
     fin.PriceListRate   a rate of an item in a list from a date, optional quantity slab;
                         a new rate is a new row, so older vouchers keep their rate
     fin.Ledger.PriceListId   the list of a party (empty = the default list, else the item's rate)

     fin.sp_ItemGroup_Tree, fin.sp_ItemGroup_Save (again: category rename, deactivate check)
     fin.sp_PriceList_List, fin.sp_PriceList_Save
     fin.sp_PriceListRate_Grid, fin.sp_PriceListRate_Save
     fin.sp_Price_For          the rate of an item for a party, branch, date and quantity
     fin.sp_Ledger_PriceListGet, fin.sp_Ledger_PriceListSet
     fin.sp_MasterAudit_Search again, with PriceList

   Runs AFTER 86_Finance_Items.sql. Run in EACH company database (select it in SSMS first;
   no USE on purpose). SAFE TO RE-RUN: only adds; nothing changes until a tenant makes a list.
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
ELSE IF OBJECT_ID('fin.Item') IS NULL OR OBJECT_ID('fin.ItemGroup') IS NULL OR OBJECT_ID('fin.Ledger') IS NULL
     OR OBJECT_ID('dbo.ProductCategories') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier scripts. Run 21, 63 and 86 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Tables
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.PriceList') IS NULL
CREATE TABLE fin.PriceList
(
    PriceListId     INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_PriceList PRIMARY KEY,
    CompanyId       INT           NOT NULL,
    LocationId      INT           NULL,                       -- NULL = all branches
    Name            NVARCHAR(60)  NOT NULL,
    RatesIncludeGst BIT           NOT NULL CONSTRAINT DF_fin_PriceList_InclGst DEFAULT (0),
    IsDefault       BIT           NOT NULL CONSTRAINT DF_fin_PriceList_Default DEFAULT (0),
    IsActive        BIT           NOT NULL CONSTRAINT DF_fin_PriceList_Active DEFAULT (1),
    CreatedBy       INT           NULL,
    CreatedAt       DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_PriceList_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy      INT           NULL,
    ModifiedAt      DATETIME2(0)  NULL,
    RowVer          ROWVERSION    NOT NULL,
    CONSTRAINT CK_fin_PriceList_Default CHECK (IsDefault = 0 OR IsActive = 1)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_PriceList_Name' AND object_id = OBJECT_ID('fin.PriceList'))
    CREATE UNIQUE INDEX UX_fin_PriceList_Name ON fin.PriceList (CompanyId, Name);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_PriceList_Default' AND object_id = OBJECT_ID('fin.PriceList'))
    CREATE UNIQUE INDEX UX_fin_PriceList_Default ON fin.PriceList (CompanyId) WHERE IsDefault = 1;
GO

IF OBJECT_ID('fin.PriceListRate') IS NULL
CREATE TABLE fin.PriceListRate
(
    PriceListRateId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_PriceListRate PRIMARY KEY,
    CompanyId       INT            NOT NULL,
    PriceListId     INT            NOT NULL CONSTRAINT FK_fin_PriceListRate_List REFERENCES fin.PriceList (PriceListId),
    ItemId          INT            NOT NULL CONSTRAINT FK_fin_PriceListRate_Item REFERENCES fin.Item (ItemId),
    FromDate        DATE           NOT NULL,
    FromQty         DECIMAL(18,4)  NOT NULL CONSTRAINT DF_fin_PriceListRate_Qty DEFAULT (0),   -- 0 = any quantity
    Rate            DECIMAL(18,2)  NULL,                                                       -- NULL = back to the item's rate
    DiscountPct     DECIMAL(5,2)   NULL,
    CreatedBy       INT            NULL,
    CreatedAt       DATETIME2(0)   NOT NULL CONSTRAINT DF_fin_PriceListRate_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT CK_fin_PriceListRate_Values CHECK ((Rate IS NULL OR Rate >= 0) AND FromQty >= 0
                                                  AND (DiscountPct IS NULL OR (DiscountPct >= 0 AND DiscountPct <= 100)))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_PriceListRate_Key' AND object_id = OBJECT_ID('fin.PriceListRate'))
    CREATE UNIQUE INDEX UX_fin_PriceListRate_Key ON fin.PriceListRate (PriceListId, ItemId, FromQty, FromDate);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_PriceListRate_Item' AND object_id = OBJECT_ID('fin.PriceListRate'))
    CREATE INDEX IX_fin_PriceListRate_Item ON fin.PriceListRate (CompanyId, ItemId, PriceListId, FromDate DESC) INCLUDE (FromQty, Rate, DiscountPct);
GO

IF COL_LENGTH('fin.Ledger', 'PriceListId') IS NULL
    ALTER TABLE fin.Ledger ADD PriceListId INT NULL CONSTRAINT FK_fin_Ledger_PriceList REFERENCES fin.PriceList (PriceListId);
GO

/* -----------------------------------------------------------------------------
   2. A category renamed on the Products screen renames its item group (never raises)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER TRIGGER dbo.trg_ProductCategories_FinanceGroup ON dbo.ProductCategories
AFTER UPDATE
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT OFF;
    IF SESSION_CONTEXT(N'fin.ItemPush') = 1 RETURN;          -- the group itself is renaming the category
    IF OBJECT_ID('fin.ItemGroup') IS NULL OR NOT UPDATE(Name) RETURN;
    BEGIN TRY
        DECLARE @who INT = TRY_CAST(SESSION_CONTEXT(N'TenantUserId') AS INT);
        DECLARE @ch TABLE (GroupId INT, CompanyId INT, OldName NVARCHAR(100), NewName NVARCHAR(100));
        /* a category: the top group of that name */
        INSERT INTO @ch
        SELECT g.ItemGroupId, g.CompanyId, d.Name, i.Name
        FROM inserted i
        JOIN deleted d ON d.CategoryId = i.CategoryId
        JOIN fin.ItemGroup g ON g.Name = d.Name AND g.ParentId IS NULL
        WHERE i.ParentId IS NULL AND i.Name <> d.Name COLLATE Latin1_General_CS_AS;
        /* a sub-category: the group of that name under the category's group */
        INSERT INTO @ch
        SELECT g.ItemGroupId, g.CompanyId, d.Name, i.Name
        FROM inserted i
        JOIN deleted d ON d.CategoryId = i.CategoryId
        JOIN dbo.ProductCategories pc ON pc.CategoryId = i.ParentId
        JOIN fin.ItemGroup pg ON pg.Name = pc.Name
        JOIN fin.ItemGroup g ON g.ParentId = pg.ItemGroupId AND g.CompanyId = pg.CompanyId AND g.Name = d.Name
        WHERE i.ParentId IS NOT NULL AND i.Name <> d.Name COLLATE Latin1_General_CS_AS;

        UPDATE g SET Name = c.NewName, ModifiedBy = ISNULL(@who, g.ModifiedBy), ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        FROM fin.ItemGroup g
        JOIN @ch c ON c.GroupId = g.ItemGroupId
        WHERE NOT EXISTS (SELECT 1 FROM fin.ItemGroup x WHERE x.CompanyId = g.CompanyId AND x.Name = c.NewName AND x.ItemGroupId <> g.ItemGroupId);

        IF OBJECT_ID('fin.MasterAudit') IS NOT NULL
            INSERT INTO fin.MasterAudit (CompanyId, EntityName, EntityId, Action, Changes, UserId)
            SELECT c.CompanyId, 'ItemGroup', c.GroupId, 'U',
                   (SELECT x.field, x.old, x.new FROM (VALUES (N'Name', c.OldName, c.NewName), (N'From', N'', N'Product category renamed')) x(field, old, new) FOR JSON PATH),
                   @who
            FROM @ch c
            JOIN fin.ItemGroup g ON g.ItemGroupId = c.GroupId AND g.Name = c.NewName;
    END TRY
    BEGIN CATCH
        /* never stop a category save */
    END CATCH
END
GO

/* -----------------------------------------------------------------------------
   3. Item groups: the tree with counts; save again (category rename, deactivate check)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ItemGroup_Tree
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    ;WITH tree AS
    (
        SELECT g.ItemGroupId AS RootId, g.ItemGroupId, 0 AS Depth FROM fin.ItemGroup g WHERE g.CompanyId = @CompanyId
        UNION ALL
        SELECT t.RootId, c.ItemGroupId, t.Depth + 1 FROM tree t JOIN fin.ItemGroup c ON c.ParentId = t.ItemGroupId AND c.CompanyId = @CompanyId WHERE t.Depth < 50
    ),
    cnt AS
    (
        SELECT i.ItemGroupId, COUNT(*) AS N FROM fin.Item i WHERE i.CompanyId = @CompanyId AND i.IsActive = 1 AND i.ItemGroupId IS NOT NULL GROUP BY i.ItemGroupId
    )
    SELECT g.ItemGroupId, g.ParentId, p.Name AS ParentName, g.Name, g.IsActive,
           ISNULL((SELECT N FROM cnt WHERE cnt.ItemGroupId = g.ItemGroupId), 0) AS ItemCount,
           ISNULL((SELECT SUM(cnt.N) FROM tree t JOIN cnt ON cnt.ItemGroupId = t.ItemGroupId WHERE t.RootId = g.ItemGroupId), 0) AS TotalCount,
           CASE WHEN g.ParentId IS NULL AND EXISTS (SELECT 1 FROM dbo.ProductCategories c WHERE c.ParentId IS NULL AND c.Name = g.Name) THEN 1
                WHEN p.ItemGroupId IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.ProductCategories c JOIN dbo.ProductCategories pc ON pc.CategoryId = c.ParentId
                                                           WHERE c.Name = g.Name AND pc.Name = p.Name) THEN 2
                ELSE 0 END AS CategoryLevel,
           CONVERT(BIGINT, g.RowVer) AS Version
    FROM fin.ItemGroup g
    LEFT JOIN fin.ItemGroup p ON p.ItemGroupId = g.ParentId
    WHERE g.CompanyId = @CompanyId
    ORDER BY g.Name
    OPTION (MAXRECURSION 60);

    SELECT COUNT(*) AS PrimaryCount FROM fin.Item WHERE CompanyId = @CompanyId AND IsActive = 1 AND ItemGroupId IS NULL;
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
    SET @ParentId = NULLIF(@ParentId, 0);
    IF @Name = N''
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Enter the group name.' AS Message, 0 AS Id; RETURN; END
    DECLARE @Taken NVARCHAR(100) = (SELECT TOP (1) Name FROM fin.ItemGroup WHERE CompanyId = @CompanyId AND Name = @Name AND ItemGroupId <> @ItemGroupId);
    IF @Taken IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'"' + @Taken + N'" is already an item group.' AS Message, 0 AS Id; RETURN; END
    IF @ParentId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.ItemGroup WHERE ItemGroupId = @ParentId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The parent group was not found.' AS Message, 0 AS Id; RETURN; END

    IF @ItemGroupId = 0
    BEGIN
        INSERT INTO fin.ItemGroup (CompanyId, ParentId, Name, CreatedBy) VALUES (@CompanyId, @ParentId, @Name, @UserId);
        SELECT CAST(1 AS BIT) AS Success, N'Group added.' AS Message, CAST(SCOPE_IDENTITY() AS INT) AS Id;
        RETURN;
    END

    DECLARE @Old BIGINT, @OldName NVARCHAR(100), @OldParent INT, @WasActive BIT;
    SELECT @Old = CONVERT(BIGINT, RowVer), @OldName = Name, @OldParent = ParentId, @WasActive = IsActive
    FROM fin.ItemGroup WHERE ItemGroupId = @ItemGroupId AND CompanyId = @CompanyId;
    IF @Old IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Group not found.' AS Message, 0 AS Id; RETURN; END
    IF @Version IS NULL OR @Version <> @Old
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Someone else changed this group. Open it again to see the new values.' AS Message, 0 AS Id; RETURN; END
    /* a group cannot sit under itself or under one of its own sub-groups */
    IF @ParentId IS NOT NULL
    BEGIN
        DECLARE @cyc INT;
        ;WITH up AS (SELECT ItemGroupId, ParentId, 0 AS Depth FROM fin.ItemGroup WHERE ItemGroupId = @ParentId
                     UNION ALL SELECT g.ItemGroupId, g.ParentId, up.Depth + 1 FROM fin.ItemGroup g JOIN up ON g.ItemGroupId = up.ParentId WHERE up.Depth < 50)
        SELECT @cyc = COUNT(*) FROM up WHERE ItemGroupId = @ItemGroupId;
        IF @cyc > 0
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'A group cannot go under itself or one of its own sub-groups.' AS Message, 0 AS Id; RETURN; END
    END
    /* deactivating: no active item may be left in the group or its sub-groups */
    IF @IsActive = 0 AND @WasActive = 1
    BEGIN
        DECLARE @left INT;
        ;WITH down AS (SELECT ItemGroupId, 0 AS Depth FROM fin.ItemGroup WHERE ItemGroupId = @ItemGroupId
                       UNION ALL SELECT g.ItemGroupId, d.Depth + 1 FROM fin.ItemGroup g JOIN down d ON g.ParentId = d.ItemGroupId WHERE d.Depth < 50)
        SELECT @left = COUNT(*) FROM fin.Item i WHERE i.CompanyId = @CompanyId AND i.IsActive = 1 AND i.ItemGroupId IN (SELECT ItemGroupId FROM down);
        IF @left > 0
        BEGIN
            SELECT CAST(0 AS BIT) AS Success,
                   @OldName + N' still has ' + CAST(@left AS NVARCHAR(10)) + CASE WHEN @left = 1 THEN N' active item' ELSE N' active items' END
                   + N'. Move them to another group, or deactivate them, first.' AS Message, 0 AS Id;
            RETURN;
        END
    END

    /* the product category of the same name (a top group) or sub-category (under its category's group) */
    DECLARE @CatId INT, @CatParent INT, @CatParentName NVARCHAR(100);
    IF @Name <> @OldName COLLATE Latin1_General_CS_AS
    BEGIN
        IF @OldParent IS NULL
            SELECT @CatId = CategoryId FROM dbo.ProductCategories WHERE ParentId IS NULL AND Name = @OldName;
        ELSE
            SELECT @CatId = c.CategoryId, @CatParent = c.ParentId, @CatParentName = pc.Name
            FROM dbo.ProductCategories c
            JOIN dbo.ProductCategories pc ON pc.CategoryId = c.ParentId
            JOIN fin.ItemGroup pg ON pg.ItemGroupId = @OldParent AND pg.Name = pc.Name
            WHERE c.Name = @OldName;
        IF @CatId IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.ProductCategories WHERE ISNULL(ParentId, 0) = ISNULL(@CatParent, 0) AND Name = @Name AND CategoryId <> @CatId)
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'A product category named "' + @Name + N'" already exists.' AS Message, 0 AS Id; RETURN; END
    END

    BEGIN TRANSACTION;
    UPDATE fin.ItemGroup SET ParentId = @ParentId, Name = @Name, IsActive = @IsActive, ModifiedBy = @UserId,
           ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE ItemGroupId = @ItemGroupId AND CompanyId = @CompanyId;
    IF @CatId IS NOT NULL
    BEGIN
        EXEC sp_set_session_context N'fin.ItemPush', 1;
        UPDATE dbo.ProductCategories SET Name = @Name, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE CategoryId = @CatId;
        IF @CatParent IS NULL
            UPDATE dbo.ProductMaster SET Category = @Name WHERE LTRIM(RTRIM(Category)) = @OldName;
        ELSE
            UPDATE dbo.ProductMaster SET SubCategory = @Name WHERE LTRIM(RTRIM(SubCategory)) = @OldName AND LTRIM(RTRIM(Category)) = @CatParentName;
        EXEC sp_set_session_context N'fin.ItemPush', NULL;
    END
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, CASE WHEN @CatId IS NULL THEN N'Group saved.' ELSE N'Group saved; the product category is renamed too.' END AS Message,
           @ItemGroupId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   4. Price lists
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_PriceList_List
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    -- RateCount: items whose latest rate (in force or coming) is set
    SELECT p.PriceListId, p.Name, p.LocationId, l.LocationName, p.RatesIncludeGst, p.IsDefault, p.IsActive,
           (SELECT COUNT(*) FROM (SELECT r.ItemId, r.Rate, ROW_NUMBER() OVER (PARTITION BY r.ItemId ORDER BY r.FromDate DESC) AS Rn
                                  FROM fin.PriceListRate r WHERE r.PriceListId = p.PriceListId AND r.FromQty = 0) x
            WHERE x.Rn = 1 AND x.Rate IS NOT NULL) AS RateCount,
           (SELECT COUNT(*) FROM fin.Ledger d WHERE d.CompanyId = p.CompanyId AND d.PriceListId = p.PriceListId) AS PartyCount,
           CONVERT(BIGINT, p.RowVer) AS Version
    FROM fin.PriceList p
    LEFT JOIN dbo.Locations l ON l.LocationId = p.LocationId
    WHERE p.CompanyId = @CompanyId
    ORDER BY p.IsActive DESC, p.Name;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_PriceList_Save
    @CompanyId       INT,
    @PriceListId     INT = 0,
    @Version         BIGINT = NULL,
    @Name            NVARCHAR(60),
    @LocationId      INT = NULL,
    @RatesIncludeGst BIT = 0,
    @IsDefault       BIT = 0,
    @IsActive        BIT = 1,
    @UserId          INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    SET @Name = LTRIM(RTRIM(@Name));
    SET @LocationId = NULLIF(@LocationId, 0);
    IF @Name = N''
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Enter the price list name.' AS Message, 0 AS Id; RETURN; END
    DECLARE @Taken NVARCHAR(60) = (SELECT TOP (1) Name FROM fin.PriceList WHERE CompanyId = @CompanyId AND Name = @Name AND PriceListId <> @PriceListId);
    IF @Taken IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'"' + @Taken + N'" is already a price list.' AS Message, 0 AS Id; RETURN; END
    IF @LocationId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose one of your branches.' AS Message, 0 AS Id; RETURN; END
    IF @IsDefault = 1 AND @IsActive = 0
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The default list cannot be inactive. Make another list the default first.' AS Message, 0 AS Id; RETURN; END
    IF @IsDefault = 1 AND @LocationId IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The default list is for all branches.' AS Message, 0 AS Id; RETURN; END

    IF @PriceListId > 0
    BEGIN
        DECLARE @Old BIGINT = (SELECT CONVERT(BIGINT, RowVer) FROM fin.PriceList WHERE PriceListId = @PriceListId AND CompanyId = @CompanyId);
        IF @Old IS NULL
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'Price list not found.' AS Message, 0 AS Id; RETURN; END
        IF @Version IS NULL OR @Version <> @Old
        BEGIN SELECT CAST(0 AS BIT) AS Success, N'Someone else changed this price list. Open it again to see the new values.' AS Message, 0 AS Id; RETURN; END
    END

    BEGIN TRANSACTION;
    IF @IsDefault = 1
        UPDATE fin.PriceList SET IsDefault = 0, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE CompanyId = @CompanyId AND IsDefault = 1 AND PriceListId <> @PriceListId;
    IF @PriceListId = 0
    BEGIN
        INSERT INTO fin.PriceList (CompanyId, LocationId, Name, RatesIncludeGst, IsDefault, IsActive, CreatedBy)
        VALUES (@CompanyId, @LocationId, @Name, @RatesIncludeGst, @IsDefault, 1, @UserId);
        SET @PriceListId = CAST(SCOPE_IDENTITY() AS INT);
    END
    ELSE
        UPDATE fin.PriceList SET Name = @Name, LocationId = @LocationId, RatesIncludeGst = @RatesIncludeGst, IsDefault = @IsDefault,
               IsActive = @IsActive, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE PriceListId = @PriceListId AND CompanyId = @CompanyId;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'Price list saved.' AS Message, @PriceListId AS Id;
END
GO

/* the rates of a list as on a date: one row per active item (filter: group with its sub-groups, 0 = Primary; find) */
CREATE OR ALTER PROCEDURE fin.sp_PriceListRate_Grid
    @CompanyId   INT,
    @PriceListId INT,
    @AsOn        DATE,
    @GroupId     INT = NULL,
    @Find        NVARCHAR(100) = NULL,
    @Skip        INT = 0,
    @Take        INT = 200
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM fin.PriceList WHERE PriceListId = @PriceListId AND CompanyId = @CompanyId) RETURN;
    SET @Find = NULLIF(LTRIM(RTRIM(@Find)), N'');
    IF @Take IS NULL OR @Take < 1 SET @Take = 200;
    IF @Take > 100000 SET @Take = 100000;
    DECLARE @Like NVARCHAR(110) = N'%' + REPLACE(REPLACE(REPLACE(@Find, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';

    DECLARE @groups TABLE (ItemGroupId INT PRIMARY KEY);
    IF @GroupId > 0
    BEGIN
        ;WITH down AS (SELECT ItemGroupId, 0 AS Depth FROM fin.ItemGroup WHERE ItemGroupId = @GroupId AND CompanyId = @CompanyId
                       UNION ALL SELECT g.ItemGroupId, d.Depth + 1 FROM fin.ItemGroup g JOIN down d ON g.ParentId = d.ItemGroupId WHERE d.Depth < 50)
        INSERT INTO @groups SELECT ItemGroupId FROM down;
    END

    ;WITH latest AS
    (
        SELECT r.ItemId, r.FromQty, r.FromDate, r.Rate, r.DiscountPct,
               ROW_NUMBER() OVER (PARTITION BY r.ItemId, r.FromQty ORDER BY r.FromDate DESC) AS Rn
        FROM fin.PriceListRate r
        WHERE r.PriceListId = @PriceListId AND r.FromDate <= @AsOn
    ),
    items AS
    (
        SELECT i.ItemId, i.Code, i.Name, i.Kind, g.Name AS GroupName, u.Symbol AS UnitSymbol, i.SalesRate
        FROM fin.Item i
        LEFT JOIN fin.ItemGroup g ON g.ItemGroupId = i.ItemGroupId
        JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
        WHERE i.CompanyId = @CompanyId AND i.IsActive = 1
          AND (@GroupId IS NULL OR (@GroupId = 0 AND i.ItemGroupId IS NULL) OR i.ItemGroupId IN (SELECT ItemGroupId FROM @groups))
          AND (@Find IS NULL OR i.Name LIKE @Like OR i.Code LIKE @Like OR i.Barcode LIKE @Like)
    )
    SELECT it.ItemId, it.Code, it.Name, it.Kind, it.GroupName, it.UnitSymbol, it.SalesRate,
           b.Rate, b.DiscountPct, CASE WHEN b.Rate IS NULL THEN NULL ELSE b.FromDate END AS FromDate,
           (SELECT s.FromQty, s.Rate, s.DiscountPct FROM latest s WHERE s.ItemId = it.ItemId AND s.Rn = 1 AND s.FromQty > 0 AND s.Rate IS NOT NULL
            ORDER BY s.FromQty FOR JSON PATH) AS Slabs,
           COUNT(*) OVER () AS Total
    FROM items it
    LEFT JOIN latest b ON b.ItemId = it.ItemId AND b.Rn = 1 AND b.FromQty = 0
    ORDER BY it.Name
    OFFSET @Skip ROWS FETCH NEXT @Take ROWS ONLY;
END
GO

/* rates from a date: @Rows [{itemId, fromQty, rate, discountPct}]; rate null = back to the item's rate.
   A rate already given for the same item, slab and date is replaced (a correction); other dates are kept. */
CREATE OR ALTER PROCEDURE fin.sp_PriceListRate_Save
    @CompanyId   INT,
    @PriceListId INT,
    @FromDate    DATE,
    @Rows        NVARCHAR(MAX),
    @UserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF NOT EXISTS (SELECT 1 FROM fin.PriceList WHERE PriceListId = @PriceListId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Price list not found.' AS Message, 0 AS Id; RETURN; END
    IF @FromDate IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Choose the date the rates count from.' AS Message, 0 AS Id; RETURN; END
    IF ISJSON(@Rows) <> 1
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Nothing to save.' AS Message, 0 AS Id; RETURN; END

    DECLARE @r TABLE (ItemId INT NOT NULL, FromQty DECIMAL(18,4) NOT NULL, Rate DECIMAL(18,2) NULL, DiscountPct DECIMAL(5,2) NULL, PRIMARY KEY (ItemId, FromQty));
    INSERT INTO @r (ItemId, FromQty, Rate, DiscountPct)
    SELECT j.itemId, ISNULL(MAX(j.fromQty), 0), MAX(j.rate), MAX(j.discountPct)
    FROM OPENJSON(@Rows) WITH (itemId INT '$.itemId', fromQty DECIMAL(18,4) '$.fromQty', rate DECIMAL(18,2) '$.rate', discountPct DECIMAL(5,2) '$.discountPct') j
    WHERE j.itemId IS NOT NULL
    GROUP BY j.itemId, ISNULL(j.fromQty, 0);

    IF NOT EXISTS (SELECT 1 FROM @r)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Nothing to save.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM @r x WHERE NOT EXISTS (SELECT 1 FROM fin.Item i WHERE i.ItemId = x.ItemId AND i.CompanyId = @CompanyId))
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'An item was not found. Open the list again.' AS Message, 0 AS Id; RETURN; END
    IF EXISTS (SELECT 1 FROM @r WHERE Rate < 0 OR FromQty < 0 OR DiscountPct < 0 OR DiscountPct > 100)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Rates and quantities cannot be less than 0; discount is 0 to 100 %.' AS Message, 0 AS Id; RETURN; END

    DECLARE @n INT = (SELECT COUNT(*) FROM @r);
    BEGIN TRANSACTION;
    UPDATE t SET Rate = x.Rate, DiscountPct = x.DiscountPct, CreatedBy = @UserId, CreatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    FROM fin.PriceListRate t
    JOIN @r x ON x.ItemId = t.ItemId AND x.FromQty = t.FromQty
    WHERE t.PriceListId = @PriceListId AND t.FromDate = @FromDate;
    INSERT INTO fin.PriceListRate (CompanyId, PriceListId, ItemId, FromDate, FromQty, Rate, DiscountPct, CreatedBy)
    SELECT @CompanyId, @PriceListId, x.ItemId, @FromDate, x.FromQty, x.Rate, x.DiscountPct, @UserId
    FROM @r x
    WHERE NOT EXISTS (SELECT 1 FROM fin.PriceListRate t WHERE t.PriceListId = @PriceListId AND t.ItemId = x.ItemId AND t.FromQty = x.FromQty AND t.FromDate = @FromDate);
    UPDATE fin.PriceList SET ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE PriceListId = @PriceListId;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, CAST(@n AS NVARCHAR(10)) + CASE WHEN @n = 1 THEN N' rate saved.' ELSE N' rates saved.' END AS Message, @n AS Id;
END
GO

/* the sales rate of an item for a party at a branch on a date for a quantity:
   the party's list, else the default list, else the item's own sales rate.
   In a list: the highest slab up to the quantity whose latest rate (on or before the date) is not cleared. */
CREATE OR ALTER PROCEDURE fin.sp_Price_For
    @CompanyId  INT,
    @ItemId     INT,
    @LedgerId   INT = NULL,
    @LocationId INT = NULL,
    @Date       DATE,
    @Qty        DECIMAL(18,4) = 1
AS
BEGIN
    SET NOCOUNT ON;
    SET @Qty = ISNULL(@Qty, 1);
    DECLARE @lists TABLE (Seq INT, PriceListId INT, Source VARCHAR(10));
    INSERT INTO @lists
    SELECT 1, p.PriceListId, 'Party' FROM fin.Ledger d JOIN fin.PriceList p ON p.PriceListId = d.PriceListId
    WHERE d.LedgerId = @LedgerId AND d.CompanyId = @CompanyId AND p.IsActive = 1 AND (p.LocationId IS NULL OR p.LocationId = @LocationId);
    INSERT INTO @lists
    SELECT 2, p.PriceListId, 'Default' FROM fin.PriceList p
    WHERE p.CompanyId = @CompanyId AND p.IsDefault = 1 AND p.IsActive = 1 AND NOT EXISTS (SELECT 1 FROM @lists l WHERE l.PriceListId = p.PriceListId);

    ;WITH latest AS
    (
        SELECT l.Seq, l.PriceListId, l.Source, r.FromQty, r.Rate, r.DiscountPct, r.FromDate,
               ROW_NUMBER() OVER (PARTITION BY r.PriceListId, r.FromQty ORDER BY r.FromDate DESC) AS Rn
        FROM @lists l
        JOIN fin.PriceListRate r ON r.PriceListId = l.PriceListId AND r.ItemId = @ItemId AND r.FromDate <= @Date AND r.FromQty <= @Qty
    ),
    pick AS
    (
        SELECT TOP (1) Seq, PriceListId, Source, Rate, DiscountPct, FromQty, FromDate
        FROM latest WHERE Rn = 1 AND Rate IS NOT NULL
        ORDER BY Seq, FromQty DESC
    )
    SELECT p.PriceListId, p.Source, p.Rate, p.DiscountPct, p.FromQty, p.FromDate,
           CAST(ROUND(p.Rate * (100 - ISNULL(p.DiscountPct, 0)) / 100, 2) AS DECIMAL(18,2)) AS NetRate
    FROM pick p
    UNION ALL
    SELECT NULL, 'Item', i.SalesRate, NULL, 0, NULL, i.SalesRate
    FROM fin.Item i
    WHERE i.ItemId = @ItemId AND i.CompanyId = @CompanyId AND NOT EXISTS (SELECT 1 FROM pick);
END
GO

/* -----------------------------------------------------------------------------
   5. The price list of a party ledger (read and written beside fin.sp_Ledger_Save)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Ledger_PriceListGet
    @CompanyId INT,
    @LedgerId  INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT d.PriceListId, p.Name AS PriceListName FROM fin.Ledger d LEFT JOIN fin.PriceList p ON p.PriceListId = d.PriceListId
    WHERE d.LedgerId = @LedgerId AND d.CompanyId = @CompanyId;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Ledger_PriceListSet
    @CompanyId   INT,
    @LedgerId    INT,
    @PriceListId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @PriceListId = NULLIF(@PriceListId, 0);
    IF @PriceListId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.PriceList WHERE PriceListId = @PriceListId AND CompanyId = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Price list not found.' AS Message, 0 AS Id; RETURN; END
    UPDATE fin.Ledger SET PriceListId = @PriceListId WHERE LedgerId = @LedgerId AND CompanyId = @CompanyId
      AND ISNULL(PriceListId, 0) <> ISNULL(@PriceListId, 0);
    SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @LedgerId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   6. The Audit Trail search again (script 86's, with price lists)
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

PRINT 'Finance item groups and price lists (page 24) are in place.';
GO

SET NOEXEC OFF;
GO
