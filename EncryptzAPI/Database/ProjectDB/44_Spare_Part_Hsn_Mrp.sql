/* =============================================================================
   ProjectDB (company database) · Spare part master: HSN/SAC code, GST rate, MRP, sales rate
   -----------------------------------------------------------------------------
   The spare part master gets the same tax and price fields as the product master
   (35_Product_Hsn_Gst.sql). The existing Unit Price stays the purchase cost that a
   spare request is approved at.

   CHANGES
     dbo.SpareParts             + HsnSac     NVARCHAR(20)  NULL  (HSN / SAC code)
                                + GstPercent DECIMAL(5,2)  NULL  (GST rate %, NULL = not set)
                                + MRP        DECIMAL(18,2) NULL  (maximum retail price)
                                + SalesRate  DECIMAL(18,2) NULL  (selling rate, NULL = sell at MRP)
     dbo.sp_ManageSpareParts    copied from New_Tenant_Database.sql:
                                + @HsnSac, @GstPercent, @MRP, @SalesRate, @SetPrices. CREATE stores
                                them; UPDATE changes them only with @SetPrices = 1 (so an older API,
                                which does not send them, keeps them). GET, GETBYID and GETDROPDOWN
                                return them; GET also searches the HSN code.
                                Nothing else in it changes.

   Existing spare parts have none of the four; nothing is changed for them.
   Runs AFTER 43_Delivery_Address.sql. Run in EACH company database (select it in
   SSMS first; no USE on purpose). New company databases created by the API get it
   automatically. SAFE TO RE-RUN.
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
ELSE IF OBJECT_ID('dbo.Locations') IS NULL OR OBJECT_ID('dbo.SpareParts') IS NULL OR OBJECT_ID('dbo.SparePartRequests') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with spare parts.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF COL_LENGTH('dbo.SpareParts', 'HsnSac') IS NULL
    ALTER TABLE dbo.SpareParts ADD HsnSac NVARCHAR(20) NULL;
GO
IF COL_LENGTH('dbo.SpareParts', 'GstPercent') IS NULL
    ALTER TABLE dbo.SpareParts ADD GstPercent DECIMAL(5,2) NULL;
GO
IF COL_LENGTH('dbo.SpareParts', 'MRP') IS NULL
    ALTER TABLE dbo.SpareParts ADD MRP DECIMAL(18,2) NULL;
GO
IF COL_LENGTH('dbo.SpareParts', 'SalesRate') IS NULL
    ALTER TABLE dbo.SpareParts ADD SalesRate DECIMAL(18,2) NULL;
GO

CREATE OR ALTER PROCEDURE [dbo].[sp_ManageSpareParts]
    @OperationType NVARCHAR(20), -- 'GET', 'GETBYID', 'CREATE', 'UPDATE', 'DELETE', 'BULKDELETE', 'GETDROPDOWN'
    @SparePartId INT = NULL,
    @PartName NVARCHAR(200) = NULL,
    @PartNumber NVARCHAR(100) = NULL,
    @StockQuantity INT = NULL,
    @UnitPrice DECIMAL(10,2) = NULL,
    @IsActive BIT = 1,
    @CompanyId INT = NULL,
    @SearchTerm NVARCHAR(200) = NULL,
    @PageNumber INT = 1,
    @PageSize INT = 20,
    @SortBy NVARCHAR(50) = 'SparePartId',
    @SortOrder NVARCHAR(4) = 'DESC',
    @HsnSac NVARCHAR(20) = NULL,       -- HSN / SAC code ('' or NULL = none)
    @GstPercent DECIMAL(5,2) = NULL,   -- GST rate %, NULL = not set
    @MRP DECIMAL(18,2) = NULL,         -- maximum retail price, NULL = not set
    @SalesRate DECIMAL(18,2) = NULL,   -- selling rate, NULL = sell at MRP
    @SetPrices BIT = 0                 -- UPDATE: 1 = store @HsnSac, @GstPercent, @MRP and @SalesRate as given
AS
BEGIN
    SET NOCOUNT ON;

    SET @HsnSac = NULLIF(LTRIM(RTRIM(@HsnSac)), '');

    BEGIN TRY
        -- ============================================
        -- GET ALL (with pagination and search)
        -- ============================================
        IF @OperationType = 'GET'
        BEGIN
            DECLARE @Offset INT = (@PageNumber - 1) * @PageSize;
            DECLARE @TotalCount INT;

            -- Get total count
            SELECT @TotalCount = COUNT(*)
            FROM SpareParts
            WHERE (@SearchTerm IS NULL OR
                   PartName LIKE '%' + @SearchTerm + '%' OR
                   PartNumber LIKE '%' + @SearchTerm + '%' OR
                   HsnSac LIKE '%' + @SearchTerm + '%')
              AND (@IsActive IS NULL OR IsActive = @IsActive);

            -- Get paginated data
            SELECT
                SparePartId,
                PartName,
                PartNumber,
                ISNULL(StockQuantity, 0) AS StockQuantity,
                UnitPrice,
                IsActive,
                CompanyId,
                HsnSac, GstPercent, MRP, SalesRate,
                @TotalCount AS TotalCount,
                @PageNumber AS CurrentPage,
                CASE WHEN @TotalCount = 0 THEN 1 ELSE CEILING(CAST(@TotalCount AS FLOAT) / @PageSize) END AS TotalPages
            FROM SpareParts
            WHERE (@SearchTerm IS NULL OR
                   PartName LIKE '%' + @SearchTerm + '%' OR
                   PartNumber LIKE '%' + @SearchTerm + '%' OR
                   HsnSac LIKE '%' + @SearchTerm + '%')
              AND (@IsActive IS NULL OR IsActive = @IsActive)
            ORDER BY
                CASE WHEN @SortBy = 'SparePartId' AND @SortOrder = 'ASC' THEN SparePartId END ASC,
                CASE WHEN @SortBy = 'SparePartId' AND @SortOrder = 'DESC' THEN SparePartId END DESC,
                CASE WHEN @SortBy = 'PartName' AND @SortOrder = 'ASC' THEN PartName END ASC,
                CASE WHEN @SortBy = 'PartName' AND @SortOrder = 'DESC' THEN PartName END DESC,
                CASE WHEN @SortBy = 'StockQuantity' AND @SortOrder = 'ASC' THEN StockQuantity END ASC,
                CASE WHEN @SortBy = 'StockQuantity' AND @SortOrder = 'DESC' THEN StockQuantity END DESC,
                CASE WHEN @SortBy = 'UnitPrice' AND @SortOrder = 'ASC' THEN UnitPrice END ASC,
                CASE WHEN @SortBy = 'UnitPrice' AND @SortOrder = 'DESC' THEN UnitPrice END DESC,
                SparePartId DESC
            OFFSET @Offset ROWS
            FETCH NEXT @PageSize ROWS ONLY;
        END

        -- ============================================
        -- GET BY ID
        -- ============================================
        ELSE IF @OperationType = 'GETBYID'
        BEGIN
            SELECT
                SparePartId,
                PartName,
                PartNumber,
                ISNULL(StockQuantity, 0) AS StockQuantity,
                UnitPrice,
                IsActive,
                CompanyId,
                HsnSac, GstPercent, MRP, SalesRate
            FROM SpareParts
            WHERE SparePartId = @SparePartId;
        END

        -- ============================================
        -- CREATE
        -- ============================================
        ELSE IF @OperationType = 'CREATE'
        BEGIN
            -- Check for duplicate PartName
            IF EXISTS (SELECT 1 FROM SpareParts WHERE PartName = @PartName AND IsActive = 1)
            BEGIN
                SELECT 0 AS Success, 'Part name already exists' AS Message, NULL AS SparePartId;
                RETURN;
            END

            INSERT INTO SpareParts (PartName, PartNumber, StockQuantity, UnitPrice, IsActive, CompanyId,
                                    HsnSac, GstPercent, MRP, SalesRate)
            VALUES (@PartName, @PartNumber, ISNULL(@StockQuantity, 0), @UnitPrice, ISNULL(@IsActive, 1), @CompanyId,
                    @HsnSac, @GstPercent, @MRP, @SalesRate);

            SELECT 1 AS Success, 'Spare part created successfully' AS Message, SCOPE_IDENTITY() AS SparePartId;
        END

        -- ============================================
        -- UPDATE
        -- ============================================
        ELSE IF @OperationType = 'UPDATE'
        BEGIN
            -- Check if exists
            IF NOT EXISTS (SELECT 1 FROM SpareParts WHERE SparePartId = @SparePartId)
            BEGIN
                SELECT 0 AS Success, 'Spare part not found' AS Message, NULL AS SparePartId;
                RETURN;
            END

            -- Check duplicate PartName (excluding current record)
            IF EXISTS (SELECT 1 FROM SpareParts WHERE PartName = @PartName AND SparePartId != @SparePartId AND IsActive = 1)
            BEGIN
                SELECT 0 AS Success, 'Part name already exists' AS Message, NULL AS SparePartId;
                RETURN;
            END

            UPDATE SpareParts
            SET PartName = ISNULL(@PartName, PartName),
                PartNumber = @PartNumber,
                StockQuantity = ISNULL(@StockQuantity, StockQuantity),
                UnitPrice = @UnitPrice,
                IsActive = ISNULL(@IsActive, IsActive),
                CompanyId = @CompanyId,
                HsnSac = CASE WHEN @SetPrices = 1 THEN @HsnSac ELSE HsnSac END,
                GstPercent = CASE WHEN @SetPrices = 1 THEN @GstPercent ELSE GstPercent END,
                MRP = CASE WHEN @SetPrices = 1 THEN @MRP ELSE MRP END,
                SalesRate = CASE WHEN @SetPrices = 1 THEN @SalesRate ELSE SalesRate END
            WHERE SparePartId = @SparePartId;

            SELECT 1 AS Success, 'Spare part updated successfully' AS Message, @SparePartId AS SparePartId;
        END

        -- ============================================
        -- DELETE (Soft Delete)
        -- ============================================
        ELSE IF @OperationType = 'DELETE'
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM SpareParts WHERE SparePartId = @SparePartId)
            BEGIN
                SELECT 0 AS Success, 'Spare part not found' AS Message;
                RETURN;
            END

            -- Check if part is used in any requests
            IF EXISTS (SELECT 1 FROM SparePartRequests WHERE SparePartId = @SparePartId)
            BEGIN
                -- Soft delete instead of hard delete
                UPDATE SpareParts SET IsActive = 0 WHERE SparePartId = @SparePartId;
                SELECT 1 AS Success, 'Spare part deactivated (has existing requests)' AS Message;
            END
            ELSE
            BEGIN
                DELETE FROM SpareParts WHERE SparePartId = @SparePartId;
                SELECT 1 AS Success, 'Spare part deleted successfully' AS Message;
            END
        END

        -- ============================================
        -- BULK DELETE
        -- ============================================
        ELSE IF @OperationType = 'BULKDELETE'
        BEGIN
            DECLARE @DeletedCount INT = 0;

            -- Create temp table for IDs
            DECLARE @Ids TABLE (Id INT);
            INSERT INTO @Ids SELECT value FROM STRING_SPLIT(@SearchTerm, ',');

            -- Soft delete (update IsActive = 0) for parts with existing requests
            UPDATE SpareParts
            SET IsActive = 0
            WHERE SparePartId IN (SELECT Id FROM @Ids)
              AND EXISTS (SELECT 1 FROM SparePartRequests WHERE SparePartId = SpareParts.SparePartId);

            SET @DeletedCount = @@ROWCOUNT;

            -- Hard delete for parts without requests
            DELETE FROM SpareParts
            WHERE SparePartId IN (SELECT Id FROM @Ids)
              AND NOT EXISTS (SELECT 1 FROM SparePartRequests WHERE SparePartId = SpareParts.SparePartId);

            SET @DeletedCount = @DeletedCount + @@ROWCOUNT;

            SELECT 1 AS Success, CONCAT(@DeletedCount, ' spare part(s) processed') AS Message;
        END

        -- ============================================
        -- GET DROPDOWN
        -- ============================================
        ELSE IF @OperationType = 'GETDROPDOWN'
        BEGIN
            SELECT SparePartId, PartName, PartNumber, StockQuantity, HsnSac, GstPercent, MRP, SalesRate
            FROM SpareParts
            WHERE IsActive = 1
            ORDER BY PartName;
        END

    END TRY
    BEGIN CATCH
        SELECT 0 AS Success, ERROR_MESSAGE() AS Message, NULL AS SparePartId;
    END CATCH
END
GO

PRINT 'Spare part master HSN/SAC code, GST rate, MRP and sales rate applied.';
GO
SET NOEXEC OFF;
GO
