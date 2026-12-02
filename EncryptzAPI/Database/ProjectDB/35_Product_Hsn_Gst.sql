/* =============================================================================
   ProjectDB (company database) · Item Master: HSN/SAC code, GST rate, sales rate
   -----------------------------------------------------------------------------
   CHANGES
     dbo.ProductMaster            + HsnSac     NVARCHAR(20)  NULL  (HSN / SAC code)
                                  + GstPercent DECIMAL(5,2)  NULL  (GST rate %, NULL = not set)
                                  + SalesRate  DECIMAL(18,2) NULL  (selling rate, NULL = sell at MRP)
     dbo.sp_ProductMaster_Upsert  copied from 24_QA_Product_Job_Fixes.sql:
                                  + @HsnSac, @GstPercent, @SalesRate, @SetTax. CREATE stores
                                  them; UPDATE changes them only with @SetTax = 1 (so the
                                  spare part screens, which do not send them, keep them).
                                  Every product read returns them.
     crm.sp_Product_Search        copied from 17_CRM_Product_Fixes.sql: + HsnSac, GstPercent, SalesRate
     crm.sp_LeadProducts_List     copied from 26_CRM_Lead_Products.sql: + HsnSac, GstPercent, SalesRate

   A quotation or a bill line picks up the product's HSN, GST and sales rate (MRP when
   there is none) when the product is chosen; lines saved before keep what they have.

   Runs AFTER 34_Ticket_Job_Type.sql. Run in EACH company database (select it in SSMS
   first; no USE on purpose). New company databases created by the API get it
   automatically. No data is changed. SAFE TO RE-RUN.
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
ELSE IF OBJECT_ID('dbo.Locations') IS NULL OR OBJECT_ID('dbo.ProductMaster') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database.';
ELSE IF COL_LENGTH('dbo.ProductMaster', 'IsDeleted') IS NULL
    SET @problem = 'Run 24_QA_Product_Job_Fixes.sql first.';
ELSE IF OBJECT_ID('crm.LeadProducts') IS NULL
    SET @problem = 'Run 26_CRM_Lead_Products.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF COL_LENGTH('dbo.ProductMaster', 'HsnSac') IS NULL
    ALTER TABLE dbo.ProductMaster ADD HsnSac NVARCHAR(20) NULL;
GO
IF COL_LENGTH('dbo.ProductMaster', 'GstPercent') IS NULL
    ALTER TABLE dbo.ProductMaster ADD GstPercent DECIMAL(5,2) NULL;
GO
IF COL_LENGTH('dbo.ProductMaster', 'SalesRate') IS NULL
    ALTER TABLE dbo.ProductMaster ADD SalesRate DECIMAL(18,2) NULL;
GO

CREATE OR ALTER PROCEDURE [dbo].[sp_ProductMaster_Upsert]
    @OperationType VARCHAR(20), -- 'CREATE', 'UPDATE', 'DELETE', 'GET', 'GETBYID', 'GETDROPDOWNS', 'BULKDELETE', 'BULKUPDATE'
    @ProductMasterId INT = NULL,
    @ProductCode VARCHAR(50) = NULL,
    @ProductName VARCHAR(200) = NULL,
    @Brand VARCHAR(100) = 'AEROFIT',
    @Category VARCHAR(100) = NULL,
    @SubCategory VARCHAR(100) = NULL,
    @Model VARCHAR(100) = NULL,
    @Description VARCHAR(500) = NULL,
    @MRP DECIMAL(18,2) = NULL,
    @Org VARCHAR(10) = NULL,
    @PriceChangeStatus VARCHAR(50) = NULL,
    @PriceEffectiveDate DATE = NULL,
    @WarrantyMonths INT = 12,
    @IsActive BIT = 1,
    @UserId INT = NULL,
    @SearchTerm VARCHAR(200) = NULL,
    @PageNumber INT = 1,
    @PageSize INT = 20,
    @SortColumn VARCHAR(50) = 'ProductMasterId',
    @SortDirection VARCHAR(4) = 'DESC',
    @ProductIds VARCHAR(MAX) = NULL,  -- For bulk operations (comma-separated IDs)
    @IncludeInactive BIT = 0,         -- the product master screen lists inactive products too
    @HsnSac NVARCHAR(20) = NULL,      -- HSN / SAC code ('' or NULL = none)
    @GstPercent DECIMAL(5,2) = NULL,  -- GST rate %, NULL = not set
    @SalesRate DECIMAL(18,2) = NULL,  -- selling rate, NULL = sell at MRP
    @SetTax BIT = 0                   -- UPDATE: 1 = store @HsnSac, @GstPercent and @SalesRate as given
AS
BEGIN
    SET NOCOUNT ON;

    SET @HsnSac = NULLIF(LTRIM(RTRIM(@HsnSac)), '');

    BEGIN TRY
        -- CREATE OPERATION
        IF @OperationType = 'CREATE'
        BEGIN
            IF EXISTS (SELECT 1 FROM [dbo].[ProductMaster] WHERE ProductCode = LTRIM(RTRIM(@ProductCode)) AND IsDeleted = 0)
            BEGIN
                SELECT 0 AS Result, 'Product code ' + LTRIM(RTRIM(@ProductCode)) + ' already exists' AS Message;
                RETURN;
            END
            INSERT INTO [dbo].[ProductMaster] (
                ProductCode, ProductName, Brand, Category, SubCategory, Model,
                Description, MRP, Org, PriceChangeStatus, PriceEffectiveDate,
                WarrantyMonths, IsActive, CreatedDate, UpdatedDate, HsnSac, GstPercent, SalesRate
            )
            VALUES (
                @ProductCode, @ProductName, @Brand, @Category, @SubCategory, @Model,
                @Description, @MRP, @Org, @PriceChangeStatus, @PriceEffectiveDate,
                @WarrantyMonths, @IsActive, DATEADD(MINUTE, 330, GETUTCDATE()), DATEADD(MINUTE, 330, GETUTCDATE()),
                @HsnSac, @GstPercent, @SalesRate
            );

            SELECT @ProductMasterId = SCOPE_IDENTITY();

            SELECT
                ProductMasterId, ProductCode, ProductName, Brand, Category, SubCategory,
                Model, Description, MRP, Org, PriceChangeStatus, PriceEffectiveDate,
                WarrantyMonths, IsActive, CreatedDate, UpdatedDate, HsnSac, GstPercent, SalesRate,
                1 AS Result, 'Product created successfully' AS Message
            FROM [dbo].[ProductMaster]
            WHERE ProductMasterId = @ProductMasterId;
        END

        -- UPDATE OPERATION
        ELSE IF @OperationType = 'UPDATE'
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM [dbo].[ProductMaster] WHERE ProductMasterId = @ProductMasterId)
            BEGIN
                SELECT 0 AS Result, 'Product not found' AS Message;
                RETURN;
            END

            IF @ProductCode IS NOT NULL AND EXISTS (
                SELECT 1 FROM [dbo].[ProductMaster]
                WHERE ProductCode = LTRIM(RTRIM(@ProductCode)) AND ProductMasterId <> @ProductMasterId AND IsDeleted = 0)
            BEGIN
                SELECT 0 AS Result, 'Product code ' + LTRIM(RTRIM(@ProductCode)) + ' already exists' AS Message;
                RETURN;
            END

            UPDATE [dbo].[ProductMaster] SET
                ProductCode = ISNULL(@ProductCode, ProductCode),
                ProductName = ISNULL(@ProductName, ProductName),
                Brand = ISNULL(@Brand, Brand),
                Category = ISNULL(@Category, Category),
                SubCategory = ISNULL(@SubCategory, SubCategory),
                Model = ISNULL(@Model, Model),
                Description = ISNULL(@Description, Description),
                MRP = ISNULL(@MRP, MRP),
                Org = ISNULL(@Org, Org),
                PriceChangeStatus = ISNULL(@PriceChangeStatus, PriceChangeStatus),
                PriceEffectiveDate = ISNULL(@PriceEffectiveDate, PriceEffectiveDate),
                WarrantyMonths = ISNULL(@WarrantyMonths, WarrantyMonths),
                IsActive = ISNULL(@IsActive, IsActive),
                HsnSac = CASE WHEN @SetTax = 1 THEN @HsnSac ELSE HsnSac END,
                GstPercent = CASE WHEN @SetTax = 1 THEN @GstPercent ELSE GstPercent END,
                SalesRate = CASE WHEN @SetTax = 1 THEN @SalesRate ELSE SalesRate END,
                UpdatedDate = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE ProductMasterId = @ProductMasterId;

            SELECT
                ProductMasterId, ProductCode, ProductName, Brand, Category, SubCategory,
                Model, Description, MRP, Org, PriceChangeStatus, PriceEffectiveDate,
                WarrantyMonths, IsActive, CreatedDate, UpdatedDate, HsnSac, GstPercent, SalesRate,
                1 AS Result, 'Product updated successfully' AS Message
            FROM [dbo].[ProductMaster]
            WHERE ProductMasterId = @ProductMasterId;
        END

        -- DELETE OPERATION (Soft Delete)
        ELSE IF @OperationType = 'DELETE'
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM [dbo].[ProductMaster] WHERE ProductMasterId = @ProductMasterId)
            BEGIN
                SELECT 0 AS Result, 'Product not found' AS Message;
                RETURN;
            END

            UPDATE [dbo].[ProductMaster] SET
                IsActive = 0,
                IsDeleted = 1,
                UpdatedDate = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE ProductMasterId = @ProductMasterId;

            SELECT 1 AS Result, 'Product deleted successfully' AS Message, @ProductMasterId AS ProductMasterId;
        END

        -- BULK DELETE OPERATION
        ELSE IF @OperationType = 'BULKDELETE'
        BEGIN
            IF @ProductIds IS NULL OR @ProductIds = ''
            BEGIN
                SELECT 0 AS Result, 'No product IDs provided' AS Message;
                RETURN;
            END

            DECLARE @Ids TABLE (Id INT);
            INSERT INTO @Ids
            SELECT value FROM STRING_SPLIT(@ProductIds, ',');

            UPDATE [dbo].[ProductMaster] SET
                IsActive = 0,
                IsDeleted = 1,
                UpdatedDate = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE ProductMasterId IN (SELECT Id FROM @Ids);

            DECLARE @DeletedCount INT = @@ROWCOUNT;
            SELECT 1 AS Result, CONCAT(@DeletedCount, ' products deleted successfully') AS Message;
        END

        -- BULK UPDATE STATUS
        ELSE IF @OperationType = 'BULKUPDATE'
        BEGIN
            IF @ProductIds IS NULL OR @ProductIds = ''
            BEGIN
                SELECT 0 AS Result, 'No product IDs provided' AS Message;
                RETURN;
            END

            DECLARE @Ids2 TABLE (Id INT);
            INSERT INTO @Ids2
            SELECT value FROM STRING_SPLIT(@ProductIds, ',');

            UPDATE [dbo].[ProductMaster] SET
                IsActive = @IsActive,
                UpdatedDate = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE ProductMasterId IN (SELECT Id FROM @Ids2) AND IsDeleted = 0;

            DECLARE @UpdatedCount INT = @@ROWCOUNT;
            SELECT 1 AS Result, CONCAT(@UpdatedCount, ' products updated successfully') AS Message;
        END

        -- GET BY ID OPERATION
        ELSE IF @OperationType = 'GETBYID'
        BEGIN
            SELECT
                ProductMasterId, ProductCode, ProductName, Brand, Category, SubCategory,
                Model, Description, MRP, Org, PriceChangeStatus, PriceEffectiveDate,
                WarrantyMonths, IsActive, CreatedDate, UpdatedDate, HsnSac, GstPercent, SalesRate,
                1 AS Result, 'Success' AS Message
            FROM [dbo].[ProductMaster]
            WHERE ProductMasterId = @ProductMasterId;

            IF @@ROWCOUNT = 0
            BEGIN
                SELECT 0 AS Result, 'Product not found' AS Message;
            END
        END

        -- GET ALL WITH PAGINATION AND SEARCH
        ELSE IF @OperationType = 'GET'
        BEGIN
            DECLARE @Offset INT = (@PageNumber - 1) * @PageSize;
            DECLARE @TotalCount INT;

            SELECT @TotalCount = COUNT(*)
            FROM [dbo].[ProductMaster]
            WHERE (@SearchTerm IS NULL OR
                   ProductCode LIKE '%' + @SearchTerm + '%' OR
                   ProductName LIKE '%' + @SearchTerm + '%' OR
                   Model LIKE '%' + @SearchTerm + '%' OR
                   Category LIKE '%' + @SearchTerm + '%' OR
                   Description LIKE '%' + @SearchTerm + '%' OR
                   HsnSac LIKE '%' + @SearchTerm + '%')
                   AND IsDeleted = 0 AND (@IncludeInactive = 1 OR IsActive = 1);

            SELECT
                ProductMasterId, ProductCode, ProductName, Brand, Category, SubCategory,
                Model, Description, MRP, Org, PriceChangeStatus, PriceEffectiveDate,
                WarrantyMonths, IsActive, CreatedDate, UpdatedDate, HsnSac, GstPercent, SalesRate,
                @TotalCount AS TotalCount,
                @PageNumber AS CurrentPage,
                CASE WHEN @TotalCount = 0 THEN 1 ELSE CEILING(CAST(@TotalCount AS FLOAT) / @PageSize) END AS TotalPages,
                1 AS Result, 'Success' AS Message
            FROM [dbo].[ProductMaster]
            WHERE (@SearchTerm IS NULL OR
                   ProductCode LIKE '%' + @SearchTerm + '%' OR
                   ProductName LIKE '%' + @SearchTerm + '%' OR
                   Model LIKE '%' + @SearchTerm + '%' OR
                   Category LIKE '%' + @SearchTerm + '%' OR
                   Description LIKE '%' + @SearchTerm + '%' OR
                   HsnSac LIKE '%' + @SearchTerm + '%')
                   AND IsDeleted = 0 AND (@IncludeInactive = 1 OR IsActive = 1)
            ORDER BY
                CASE WHEN @SortColumn = 'ProductMasterId' AND @SortDirection = 'ASC' THEN ProductMasterId END ASC,
                CASE WHEN @SortColumn = 'ProductMasterId' AND @SortDirection = 'DESC' THEN ProductMasterId END DESC,
                CASE WHEN @SortColumn = 'ProductCode' AND @SortDirection = 'ASC' THEN ProductCode END ASC,
                CASE WHEN @SortColumn = 'ProductCode' AND @SortDirection = 'DESC' THEN ProductCode END DESC,
                CASE WHEN @SortColumn = 'ProductName' AND @SortDirection = 'ASC' THEN ProductName END ASC,
                CASE WHEN @SortColumn = 'ProductName' AND @SortDirection = 'DESC' THEN ProductName END DESC,
                CASE WHEN @SortColumn = 'Model' AND @SortDirection = 'ASC' THEN Model END ASC,
                CASE WHEN @SortColumn = 'Model' AND @SortDirection = 'DESC' THEN Model END DESC,
                CASE WHEN @SortColumn = 'MRP' AND @SortDirection = 'ASC' THEN MRP END ASC,
                CASE WHEN @SortColumn = 'MRP' AND @SortDirection = 'DESC' THEN MRP END DESC,
                CASE WHEN @SortColumn = 'Category' AND @SortDirection = 'ASC' THEN Category END ASC,
                CASE WHEN @SortColumn = 'Category' AND @SortDirection = 'DESC' THEN Category END DESC,
                ProductMasterId DESC
            OFFSET @Offset ROWS
            FETCH NEXT @PageSize ROWS ONLY;
        END

        -- GET DROPDOWN DATA - single result set with Type column
        ELSE IF @OperationType = 'GETDROPDOWNS'
        BEGIN
            SELECT 'Category' AS Type, Category AS Value, Category AS Label
            FROM [dbo].[ProductMaster]
            WHERE IsActive = 1 AND Category IS NOT NULL AND Category != ''
            GROUP BY Category

            UNION ALL

            SELECT 'SubCategory' AS Type, SubCategory AS Value, SubCategory AS Label
            FROM [dbo].[ProductMaster]
            WHERE IsActive = 1 AND SubCategory IS NOT NULL AND SubCategory != ''
            GROUP BY SubCategory

            UNION ALL

            SELECT 'Brand' AS Type, Brand AS Value, Brand AS Label
            FROM [dbo].[ProductMaster]
            WHERE IsActive = 1 AND Brand IS NOT NULL AND Brand != ''
            GROUP BY Brand

            UNION ALL

            SELECT 'Org' AS Type, Org AS Value, Org AS Label
            FROM [dbo].[ProductMaster]
            WHERE IsActive = 1 AND Org IS NOT NULL AND Org != ''
            GROUP BY Org

            ORDER BY Type, Label;
        END

    END TRY
    BEGIN CATCH
        SELECT
            0 AS Result,
            ERROR_MESSAGE() AS Message,
            ERROR_NUMBER() AS ErrorNumber,
            ERROR_LINE() AS ErrorLine;
    END CATCH
END;
GO

CREATE OR ALTER PROCEDURE crm.sp_Product_Search
    @CompanyId INT,
    @Search    NVARCHAR(200) = NULL,
    @Top       INT           = 20,
    @Category  NVARCHAR(100) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    SET @Search   = NULLIF(LTRIM(RTRIM(@Search)), '');
    SET @Category = NULLIF(LTRIM(RTRIM(ISNULL(@Category, ''))), '');
    SET @Top      = CASE WHEN ISNULL(@Top, 20) < 1 THEN 20 WHEN @Top > 100 THEN 100 ELSE @Top END;

    SELECT TOP (@Top) p.ProductMasterId, p.ProductCode, p.ProductName, p.Brand, p.Model, p.Category, p.MRP, p.WarrantyMonths,
           p.HsnSac, p.GstPercent, p.SalesRate
    FROM dbo.ProductMaster p
    WHERE p.IsActive = 1
      AND (@Category IS NULL OR LTRIM(RTRIM(p.Category)) = @Category)
      AND (@Search IS NULL OR p.ProductName LIKE '%' + @Search + '%' OR p.ProductCode LIKE '%' + @Search + '%'
                           OR p.Brand LIKE '%' + @Search + '%' OR p.Model LIKE '%' + @Search + '%')
    ORDER BY p.ProductName;
END
GO

CREATE OR ALTER PROCEDURE crm.sp_LeadProducts_List
    @CompanyId  INT,
    @LeadId     INT,
    @UserId     INT,
    @IsManager  BIT,
    @LocationId INT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT lp.ProductMasterId, lp.Qty, p.ProductCode, p.ProductName, p.Brand, p.Model, p.Category, p.MRP, p.WarrantyMonths,
           p.HsnSac, p.GstPercent, p.SalesRate
    FROM crm.LeadProducts lp
    INNER JOIN crm.Leads l ON l.LeadId = lp.LeadId AND l.CompanyId = @CompanyId
    INNER JOIN dbo.ProductMaster p ON p.ProductMasterId = lp.ProductMasterId
    WHERE lp.LeadId = @LeadId AND lp.CompanyId = @CompanyId AND l.IsDeleted = 0
      AND (@IsManager = 1 OR l.OwnerUserId = @UserId) AND l.LocationId = @LocationId
    ORDER BY lp.SortOrder, lp.LeadProductId;
END
GO

PRINT 'Item Master HSN/SAC code and GST rate applied.';
GO
SET NOEXEC OFF;
GO
