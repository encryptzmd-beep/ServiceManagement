/* =============================================================================
   ProjectDB (company database) · Spare parts on quotations and sales orders
   -----------------------------------------------------------------------------
   A quotation and a sales order can take a spare part from the spare part master,
   as they take a product. The line copies the part's name, HSN, GST rate and rate
   (sales rate, else MRP) by value, with no warranty: like a service line it has no
   product master link, so a despatch gives it no serial number and no installation
   unit. Stock is not changed by a sale or a despatch, as before.

   CHANGES
     dbo.sp_SparePart_ForSale   NEW: the active spare parts shaped like crm.sp_Product_Search
                                rows (ProductMasterId 0, SparePartId, ItemType 'Spare'), with the
                                HSN, GST, MRP and sales rate of 44_Spare_Part_Hsn_Mrp.sql.
     Nothing else changes; no table is changed.

   Runs AFTER 44_Spare_Part_Hsn_Mrp.sql. Run in EACH company database (select it in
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
ELSE IF OBJECT_ID('dbo.Locations') IS NULL OR OBJECT_ID('dbo.SpareParts') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with spare parts.';
ELSE IF COL_LENGTH('dbo.SpareParts', 'SalesRate') IS NULL
    SET @problem = 'Run 44_Spare_Part_Hsn_Mrp.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_SparePart_ForSale
    @Search NVARCHAR(200) = NULL,
    @Top    INT           = 100
AS
BEGIN
    SET NOCOUNT ON;

    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), '');
    SET @Top    = CASE WHEN ISNULL(@Top, 100) < 1 THEN 100 WHEN @Top > 500 THEN 500 ELSE @Top END;

    SELECT TOP (@Top)
           0                               AS ProductMasterId,
           sp.SparePartId,
           N'Spare'                        AS ItemType,
           ISNULL(sp.PartNumber, N'')      AS ProductCode,
           sp.PartName                     AS ProductName,
           N''                             AS Brand,
           N''                             AS Model,
           N'Spare Parts'                  AS Category,
           CAST(ISNULL(sp.MRP, 0) AS DECIMAL(18,2)) AS MRP,
           0                               AS WarrantyMonths,
           sp.HsnSac, sp.GstPercent, sp.SalesRate,
           ISNULL(sp.StockQuantity, 0)     AS StockQuantity
    FROM dbo.SpareParts sp
    WHERE sp.IsActive = 1
      AND (@Search IS NULL OR sp.PartName LIKE '%' + @Search + '%' OR sp.PartNumber LIKE '%' + @Search + '%'
                           OR sp.HsnSac LIKE '%' + @Search + '%')
    ORDER BY sp.PartName;
END
GO

PRINT 'Spare parts for quotations and sales orders applied.';
GO
SET NOEXEC OFF;
GO
