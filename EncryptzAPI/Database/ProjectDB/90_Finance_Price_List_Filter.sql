/* =============================================================================
   ProjectDB (company database) · 90 · Finance: Price Lists, new layout
   -----------------------------------------------------------------------------
   fin.sp_PriceListRate_Grid gets @WithRate (default 0 = as before): 1 shows only the
   items that have a list rate or a quantity slab on the date (the "Only items with a
   list rate" tick on the Price Lists page). No table changes. Safe to run again.
   ============================================================================= */
SET NOCOUNT ON;
GO

CREATE OR ALTER PROCEDURE fin.sp_PriceListRate_Grid
    @CompanyId   INT,
    @PriceListId INT,
    @AsOn        DATE,
    @GroupId     INT = NULL,
    @Find        NVARCHAR(100) = NULL,
    @Skip        INT = 0,
    @Take        INT = 200,
    @WithRate    BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM fin.PriceList WHERE PriceListId = @PriceListId AND CompanyId = @CompanyId) RETURN;
    SET @Find = NULLIF(LTRIM(RTRIM(@Find)), N'');
    SET @WithRate = ISNULL(@WithRate, 0);
    IF @Skip IS NULL OR @Skip < 0 SET @Skip = 0;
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
          AND (@WithRate = 0 OR EXISTS (SELECT 1 FROM latest x WHERE x.ItemId = i.ItemId AND x.Rn = 1 AND x.Rate IS NOT NULL))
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
