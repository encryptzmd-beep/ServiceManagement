/* =============================================================================
   ProjectDB (company database) · Sales order rates that include GST
   -----------------------------------------------------------------------------
   A sales order can be entered with rates that include GST, as a quotation can
   (Settings > Sales > Prices gives a new order its default). Before, a sales order
   always added GST to its rates, so an inclusive rate was charged GST twice.

   CHANGES
     dbo.SalesOrders           + PricesIncludeGst BIT NOT NULL DEFAULT 0
     Copied with @PricesIncludeGst added (stored on the order, read back with it):
       dbo.sp_SalesOrder_Save      from 30_Sales_Order_Workflow.sql: with the flag the
                                   line amount (qty x rate - discount) holds the GST:
                                   taxable = ROUND(amount x 100 / (100 + percent), 2),
                                   GST = amount - taxable. The rates are kept as entered.
       dbo.sp_SalesOrder_GetById   from 36_Despatch_Driver_Phone.sql
     Nothing else in them changes.

   Existing orders keep GST added to their rates (PricesIncludeGst = 0); their
   amounts are not changed.

   Runs AFTER 40_Customer_History.sql. Run in EACH company database (select it in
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
ELSE IF OBJECT_ID('dbo.Locations') IS NULL OR OBJECT_ID('dbo.SalesOrders') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with sales orders.';
ELSE IF COL_LENGTH('dbo.Despatches', 'DriverPhone') IS NULL OR OBJECT_ID('dbo.sp_SalesOrder_SetStatus') IS NULL
    SET @problem = 'Run 30_Sales_Order_Workflow.sql and 36_Despatch_Driver_Phone.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF COL_LENGTH('dbo.SalesOrders', 'PricesIncludeGst') IS NULL
    ALTER TABLE dbo.SalesOrders ADD PricesIncludeGst BIT NOT NULL CONSTRAINT DF_SalesOrders_PricesIncludeGst DEFAULT (0);
GO

/* copied from 30_Sales_Order_Workflow.sql; changed: @PricesIncludeGst and the amounts */
CREATE OR ALTER PROCEDURE dbo.sp_SalesOrder_Save
    @SalesOrderId   INT = 0,
    @OrderDate      DATE,
    @CustomerId     INT,
    @PaymentMode    NVARCHAR(30)   = NULL,
    @ReferenceNo    NVARCHAR(100)  = NULL,
    @ContactNumber  NVARCHAR(20)   = NULL,
    @GSTIN          NVARCHAR(20)   = NULL,
    @BillingAddress NVARCHAR(500)  = NULL,
    @City           NVARCHAR(100)  = NULL,
    @State          NVARCHAR(100)  = NULL,
    @PinCode        NVARCHAR(10)   = NULL,
    @IsInterState   BIT            = 0,
    @Notes          NVARCHAR(2000) = NULL,
    @ItemsJson      NVARCHAR(MAX),
    @UserId         INT            = NULL,
    @PaymentDueDate DATE           = NULL,
    @Terms          NVARCHAR(4000) = NULL,
    @WarrantyText   NVARCHAR(4000) = NULL,
    @Status         NVARCHAR(20)   = 'Sales Order',
    @PricesIncludeGst BIT          = 0
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Now DATETIME2(7) = DATEADD(MINUTE, 330, GETUTCDATE());

    /* a new order starts as Sales Order, or as Sales Confirmed when the customer has already accepted
       (the CRM convert). Billed is set only by sp_SalesOrder_SetStatus, once the invoice is attached. */
    SET @Status = LTRIM(RTRIM(ISNULL(@Status, 'Sales Order')));
    IF @Status NOT IN ('Sales Order', 'Sales Confirmed')
    BEGIN SELECT 0 AS Success, 'A new sales order starts as Sales Order or Sales Confirmed.' AS Message, NULL AS SalesOrderId, NULL AS OrderNo; RETURN; END

    IF NOT EXISTS (SELECT 1 FROM dbo.Customers WHERE CustomerId = @CustomerId)
    BEGIN SELECT 0 AS Success, 'Select a customer first.' AS Message, NULL AS SalesOrderId, NULL AS OrderNo; RETURN; END

    IF @PaymentDueDate IS NOT NULL AND @PaymentDueDate < @OrderDate
    BEGIN SELECT 0 AS Success, 'The payment due date cannot be before the bill date.' AS Message, NULL AS SalesOrderId, NULL AS OrderNo; RETURN; END

    IF ISNULL(@ItemsJson, '') = '' OR ISJSON(@ItemsJson) = 0
    BEGIN SELECT 0 AS Success, 'Add at least one product line.' AS Message, NULL AS SalesOrderId, NULL AS OrderNo; RETURN; END

    DECLARE @Items TABLE
    (
        RowNo            INT IDENTITY(1,1),
        SalesOrderItemId INT,
        ProductMasterId  INT,
        ProductName      NVARCHAR(200),
        Brand            NVARCHAR(100),
        Model            NVARCHAR(100),
        Category         NVARCHAR(100),
        HsnSac           NVARCHAR(20),
        Qty              INT,
        Rate             DECIMAL(18,2),
        DiscountAmount   DECIMAL(18,2),
        GstPercent       DECIMAL(5,2),
        WarrantyMonths   INT,
        TaxableAmount    DECIMAL(18,2),
        GstAmount        DECIMAL(18,2),
        LineTotal        DECIMAL(18,2)
    );

    INSERT INTO @Items (SalesOrderItemId, ProductMasterId, ProductName, Brand, Model, Category, HsnSac,
                        Qty, Rate, DiscountAmount, GstPercent, WarrantyMonths)
    SELECT ISNULL(j.salesOrderItemId, 0),
           NULLIF(j.productMasterId, 0),
           ISNULL(NULLIF(LTRIM(RTRIM(j.productName)), ''), pm.ProductName),
           pm.Brand, pm.Model, pm.Category,
           NULLIF(LTRIM(RTRIM(j.hsnSac)), ''),
           CASE WHEN ISNULL(j.qty, 0) < 1 THEN 1 ELSE j.qty END,
           ISNULL(j.rate, 0),
           ISNULL(j.discountAmount, 0),
           ISNULL(j.gstPercent, 0),
           ISNULL(j.warrantyMonths, ISNULL(pm.WarrantyMonths, 12))
    FROM OPENJSON(@ItemsJson)
         WITH (salesOrderItemId INT           '$.salesOrderItemId',
               productMasterId  INT           '$.productMasterId',
               productName      NVARCHAR(200) '$.productName',
               hsnSac           NVARCHAR(20)  '$.hsnSac',
               qty              INT           '$.qty',
               rate             DECIMAL(18,2) '$.rate',
               discountAmount   DECIMAL(18,2) '$.discountAmount',
               gstPercent       DECIMAL(5,2)  '$.gstPercent',
               warrantyMonths   INT           '$.warrantyMonths') j
    LEFT JOIN dbo.ProductMaster pm ON pm.ProductMasterId = j.productMasterId;

    DELETE FROM @Items WHERE ProductName IS NULL;

    IF NOT EXISTS (SELECT 1 FROM @Items)
    BEGIN SELECT 0 AS Success, 'Add at least one product line.' AS Message, NULL AS SalesOrderId, NULL AS OrderNo; RETURN; END

    /* GST added to the rate (exclusive): taxable = qty x rate - discount, GST = ROUND(taxable x percent / 100, 2).
       Rates that include GST: the line amount qty x rate - discount already holds the GST, so
       taxable = ROUND(amount x 100 / (100 + percent), 2) and GST = amount - taxable (as a quotation, CrmRules.Totals). */
    SET @PricesIncludeGst = ISNULL(@PricesIncludeGst, 0);
    UPDATE @Items
    SET TaxableAmount = CASE WHEN @PricesIncludeGst = 1
                             THEN ROUND(((Qty * Rate) - DiscountAmount) * 100.0 / (100.0 + GstPercent), 2)
                             ELSE (Qty * Rate) - DiscountAmount END;
    UPDATE @Items
    SET GstAmount = CASE WHEN @PricesIncludeGst = 1
                         THEN ((Qty * Rate) - DiscountAmount) - TaxableAmount
                         ELSE ROUND(TaxableAmount * GstPercent / 100.0, 2) END;
    UPDATE @Items
    SET LineTotal = TaxableAmount + GstAmount;

    IF EXISTS (SELECT 1 FROM @Items WHERE (Qty * Rate) - DiscountAmount < 0)
    BEGIN SELECT 0 AS Success, 'Discount cannot exceed the line amount.' AS Message, NULL AS SalesOrderId, NULL AS OrderNo; RETURN; END

    DECLARE @SubTotal DECIMAL(18,2), @DiscountTotal DECIMAL(18,2), @TaxableTotal DECIMAL(18,2), @GstTotal DECIMAL(18,2);
    SELECT @SubTotal      = SUM(Qty * Rate),
           @DiscountTotal = SUM(DiscountAmount),
           @TaxableTotal  = SUM(TaxableAmount),
           @GstTotal      = SUM(GstAmount)
    FROM @Items;

    DECLARE @CGST DECIMAL(18,2) = CASE WHEN ISNULL(@IsInterState, 0) = 1 THEN 0 ELSE ROUND(@GstTotal / 2.0, 2) END;
    DECLARE @SGST DECIMAL(18,2) = CASE WHEN ISNULL(@IsInterState, 0) = 1 THEN 0 ELSE @GstTotal - ROUND(@GstTotal / 2.0, 2) END;
    DECLARE @IGST DECIMAL(18,2) = CASE WHEN ISNULL(@IsInterState, 0) = 1 THEN @GstTotal ELSE 0 END;
    DECLARE @GrandTotal DECIMAL(18,2) = @TaxableTotal + @GstTotal;

    BEGIN TRY
        BEGIN TRANSACTION;

        DECLARE @OrderNo NVARCHAR(30);

        IF ISNULL(@SalesOrderId, 0) = 0
        BEGIN
            /* number series from Settings > Sales (prefix, start number) */
            EXEC dbo.sp_Sales_NextNumber @Kind = 'Invoice', @Consume = 1, @Number = @OrderNo OUTPUT;

            INSERT INTO dbo.SalesOrders
                (OrderNo, OrderDate, CustomerId, PaymentMode, PaymentDueDate, ReferenceNo, ContactNumber, GSTIN, BillingAddress,
                 City, [State], PinCode, IsInterState, PricesIncludeGst, Notes, Terms, WarrantyText,
                 SubTotal, DiscountTotal, TaxableTotal, CGST, SGST, IGST, GrandTotal, [Status], CreatedBy, CreatedAt)
            VALUES
                (@OrderNo, @OrderDate, @CustomerId, @PaymentMode, @PaymentDueDate, @ReferenceNo, @ContactNumber, @GSTIN, @BillingAddress,
                 @City, @State, @PinCode, ISNULL(@IsInterState, 0), @PricesIncludeGst, @Notes,
                 LTRIM(RTRIM(ISNULL(@Terms, ''))), LTRIM(RTRIM(ISNULL(@WarrantyText, ''))),
                 @SubTotal, @DiscountTotal, @TaxableTotal, @CGST, @SGST, @IGST, @GrandTotal, @Status, @UserId, @Now);
            SET @SalesOrderId = SCOPE_IDENTITY();
        END
        ELSE
        BEGIN
            DECLARE @CurStatus NVARCHAR(20);
            SELECT @CurStatus = [Status], @OrderNo = OrderNo FROM dbo.SalesOrders WITH (UPDLOCK, HOLDLOCK) WHERE SalesOrderId = @SalesOrderId;

            IF @CurStatus IS NULL
            BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'Sales order not found.' AS Message, NULL AS SalesOrderId, NULL AS OrderNo; RETURN; END
            IF @CurStatus NOT IN ('Sales Order', 'Sales Confirmed')
            BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'A ' + LOWER(@CurStatus) + ' sales order cannot be changed.' AS Message, NULL AS SalesOrderId, NULL AS OrderNo; RETURN; END

            UPDATE dbo.SalesOrders
            SET OrderDate = @OrderDate, CustomerId = @CustomerId, PaymentMode = @PaymentMode, PaymentDueDate = @PaymentDueDate, ReferenceNo = @ReferenceNo,
                ContactNumber = @ContactNumber, GSTIN = @GSTIN, BillingAddress = @BillingAddress,
                City = @City, [State] = @State, PinCode = @PinCode, IsInterState = ISNULL(@IsInterState, 0), PricesIncludeGst = @PricesIncludeGst, Notes = @Notes,
                Terms = LTRIM(RTRIM(ISNULL(@Terms, ''))), WarrantyText = LTRIM(RTRIM(ISNULL(@WarrantyText, ''))),
                SubTotal = @SubTotal, DiscountTotal = @DiscountTotal, TaxableTotal = @TaxableTotal,
                CGST = @CGST, SGST = @SGST, IGST = @IGST, GrandTotal = @GrandTotal, UpdatedAt = @Now
            WHERE SalesOrderId = @SalesOrderId;

            DELETE FROM dbo.SalesOrderItems WHERE SalesOrderId = @SalesOrderId;
        END

        INSERT INTO dbo.SalesOrderItems
            (SalesOrderId, ProductMasterId, ProductName, Brand, Model, Category, HsnSac, Qty, Rate, DiscountAmount,
             GstPercent, TaxableAmount, GstAmount, LineTotal, WarrantyMonths, SortOrder)
        SELECT @SalesOrderId, ProductMasterId, ProductName, Brand, Model, Category, HsnSac, Qty, Rate, DiscountAmount,
               GstPercent, TaxableAmount, GstAmount, LineTotal, WarrantyMonths, RowNo
        FROM @Items ORDER BY RowNo;

        /* the billing details also update the customer master (phone / GSTIN / address) */
        UPDATE dbo.Customers
        SET GSTIN     = ISNULL(NULLIF(@GSTIN, ''), GSTIN),
            Address   = ISNULL(NULLIF(@BillingAddress, ''), Address),
            City      = ISNULL(NULLIF(@City, ''), City),
            [State]   = ISNULL(NULLIF(@State, ''), [State]),
            PinCode   = ISNULL(NULLIF(@PinCode, ''), PinCode),
            UpdatedAt = @Now
        WHERE CustomerId = @CustomerId;

        COMMIT TRANSACTION;

        SELECT 1 AS Success, 'Sales order ' + @OrderNo + ' saved.' AS Message, @SalesOrderId AS SalesOrderId, @OrderNo AS OrderNo;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        SELECT 0 AS Success, ERROR_MESSAGE() AS Message, NULL AS SalesOrderId, NULL AS OrderNo;
    END CATCH
END
GO

/* copied from 36_Despatch_Driver_Phone.sql; changed: PricesIncludeGst */
CREATE OR ALTER PROCEDURE dbo.sp_SalesOrder_GetById
    @SalesOrderId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    SELECT so.SalesOrderId, so.OrderNo, so.OrderDate, so.[Status], so.PaymentMode, so.PaymentDueDate, so.ReferenceNo,
           so.CustomerId, c.CustomerName, c.MobileNumber AS CustomerMobile, c.Email AS CustomerEmail,
           so.ContactNumber, so.GSTIN, so.BillingAddress, so.City, so.[State], so.PinCode, so.IsInterState, so.PricesIncludeGst, so.Notes, so.Terms, so.WarrantyText,
           so.SubTotal, so.DiscountTotal, so.TaxableTotal, so.CGST, so.SGST, so.IGST, so.GrandTotal,
           so.CreatedAt, so.UpdatedAt
    FROM dbo.SalesOrders so
    INNER JOIN dbo.Customers c ON c.CustomerId = so.CustomerId
    WHERE so.SalesOrderId = @SalesOrderId;

    SELECT i.SalesOrderItemId, i.SalesOrderId, i.ProductMasterId, i.ProductName, i.Brand, i.Model, i.Category, i.HsnSac,
           i.Qty, i.Rate, i.DiscountAmount, i.GstPercent, i.TaxableAmount, i.GstAmount, i.LineTotal, i.WarrantyMonths,
           pm.Description AS ProductDescription, pm.MRP AS Mrp,
           (SELECT COUNT(*) FROM dbo.DespatchItems di WHERE di.SalesOrderItemId = i.SalesOrderItemId) AS DespatchedQty,
           (SELECT STRING_AGG(di.SerialNumber, ', ') FROM dbo.DespatchItems di WHERE di.SalesOrderItemId = i.SalesOrderItemId) AS SerialNumbers,
           (SELECT MIN(di.WarrantyStartDate) FROM dbo.DespatchItems di WHERE di.SalesOrderItemId = i.SalesOrderItemId) AS WarrantyStartDate,
           (SELECT MAX(di.WarrantyEndDate)   FROM dbo.DespatchItems di WHERE di.SalesOrderItemId = i.SalesOrderItemId) AS WarrantyEndDate
    FROM dbo.SalesOrderItems i
    LEFT JOIN dbo.ProductMaster pm ON pm.ProductMasterId = i.ProductMasterId
    WHERE i.SalesOrderId = @SalesOrderId
    ORDER BY i.SortOrder, i.SalesOrderItemId;

    SELECT d.DespatchId, d.DespatchNo, d.DespatchDate, d.DeliveryAddress, d.ContactPerson, d.ContactNumber,
           d.TransporterName, d.VehicleNo, d.DriverName, d.DriverPhone, d.TrackingNo, d.DespatchMode, d.ReferenceDate, d.Remarks, d.[Status],
           d.InstallationComplaintId, cm.ComplaintNumber AS InstallationComplaintNo,
           cs.StatusName AS InstallationStatus, cs.StatusColor AS InstallationStatusColor,
           (SELECT STRING_AGG(u2.FullName, ', ')
            FROM dbo.TechnicianAssignments ta2
            INNER JOIN dbo.Technicians t2 ON ta2.TechnicianId = t2.TechnicianId
            INNER JOIN dbo.Users u2 ON t2.UserId = u2.UserId
            WHERE ta2.ComplaintId = cm.ComplaintId AND ta2.[Status] NOT IN ('Cancelled', 'Removed')) AS AssignedTechnicians,
           d.CreatedAt
    FROM dbo.Despatches d
    LEFT JOIN dbo.Complaints cm        ON cm.ComplaintId = d.InstallationComplaintId
    LEFT JOIN dbo.ComplaintStatuses cs ON cs.StatusId = cm.StatusId
    WHERE d.SalesOrderId = @SalesOrderId
    ORDER BY d.DespatchId DESC;
END
GO

PRINT '41_Sales_Order_Prices_Incl_Gst.sql applied.';
GO
SET NOEXEC OFF;
GO
