/* =============================================================================
   ProjectDB (company database) · Delivery address on quotations and sales orders
   -----------------------------------------------------------------------------
   A quotation and a sales order can carry a delivery address (where the goods go),
   kept apart from the customer's own / billing address. It goes on from the
   quotation to the sales order (CRM convert), to the despatch, to the installation
   ticket and job card, and is kept on every unit (dbo.Products) for warranty enquiries.

   CHANGES
     crm.Quotations            + DeliveryAddress NVARCHAR(500) NULL
     dbo.SalesOrders           + DeliveryAddress NVARCHAR(500) NULL
     dbo.Products              + DeliveryAddress NVARCHAR(500) NULL (the address the unit was delivered to)
     Copied with the delivery address added:
       crm.sp_Quotation_Save        from 39_Quotation_Optional_Items.sql (@DeliveryAddress, saved)
       crm.sp_Quotation_Revise      from 39_Quotation_Optional_Items.sql (copied to the revision)
       crm.sp_Quotation_Get         from 39_Quotation_Optional_Items.sql (read back)
       dbo.sp_SalesOrder_Save       from 41_Sales_Order_Prices_Incl_Gst.sql (@DeliveryAddress, saved;
                                    never written to the customer master)
       dbo.sp_SalesOrder_GetById    from 41_Sales_Order_Prices_Incl_Gst.sql (read back)
       dbo.sp_Despatch_Create       from 36_Despatch_Driver_Phone.sql: a despatch without an address
                                    takes the order's delivery address, then the billing address
                                    (before: the billing address); each unit keeps it
       dbo.sp_Despatch_GetById      from 36_Despatch_Driver_Phone.sql (+ the bill's billing address)
       dbo.sp_JobCard_Get           from 42_Job_Card_Products.sql (+ DeliveryAddress: the despatch's of an
                                    installation, else the unit's; + BillingAddress: the customer's own)
       dbo.sp_Sales_WarrantyLookup  from 09_Sales_Order_Despatch.sql (+ DeliveryAddress: the unit's,
                                    else its despatch's; searched too)
     Nothing else in them changes.

   Existing quotations and orders have no delivery address; nothing is changed for them.
   Runs AFTER 42_Job_Card_Products.sql. Run in EACH company database (select it in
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
ELSE IF OBJECT_ID('dbo.Locations') IS NULL OR OBJECT_ID('dbo.SalesOrders') IS NULL OR OBJECT_ID('crm.Quotations') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with sales orders and quotations.';
ELSE IF COL_LENGTH('crm.Quotations', 'OptionalItems') IS NULL OR COL_LENGTH('dbo.SalesOrders', 'PricesIncludeGst') IS NULL
    SET @problem = 'Run 39_Quotation_Optional_Items.sql and 41_Sales_Order_Prices_Incl_Gst.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF COL_LENGTH('crm.Quotations', 'DeliveryAddress') IS NULL
    ALTER TABLE crm.Quotations ADD DeliveryAddress NVARCHAR(500) NULL;
GO
IF COL_LENGTH('dbo.SalesOrders', 'DeliveryAddress') IS NULL
    ALTER TABLE dbo.SalesOrders ADD DeliveryAddress NVARCHAR(500) NULL;
GO
IF COL_LENGTH('dbo.Products', 'DeliveryAddress') IS NULL
    ALTER TABLE dbo.Products ADD DeliveryAddress NVARCHAR(500) NULL;
GO

/* copied from 39_Quotation_Optional_Items.sql; changed: @DeliveryAddress */
CREATE OR ALTER PROCEDURE crm.sp_Quotation_Save
    @CompanyId     INT,
    @QuotationId   INT,
    @LeadId        INT,
    @UserId        INT,
    @IsManager     BIT,
    @LocationId INT,
    @QuoteDate     DATE           = NULL,
    @ValidUntil    DATE           = NULL,
    @IsInterState  BIT            = 0,
    @SubTotal      DECIMAL(18,2)  = 0,
    @DiscountTotal DECIMAL(18,2)  = 0,
    @TaxableTotal  DECIMAL(18,2)  = 0,
    @CGST          DECIMAL(18,2)  = 0,
    @SGST          DECIMAL(18,2)  = 0,
    @IGST          DECIMAL(18,2)  = 0,
    @GrandTotal    DECIMAL(18,2)  = 0,
    @Terms         NVARCHAR(4000) = NULL,
    @ReferenceNo   NVARCHAR(100)  = NULL,
    @PaymentDueDate DATE          = NULL,
    @CustomerGstin NVARCHAR(20)   = NULL,
    @PricesIncludeGst BIT         = 0,
    @WarrantyText  NVARCHAR(4000) = NULL,
    @ItemsJson     NVARCHAR(MAX),
    @OptionalItems NVARCHAR(4000) = NULL,  -- NULL keeps what the quotation has (a new one: none)
    @DeliveryAddress NVARCHAR(500) = NULL  -- where the goods go; NULL or empty = the customer's own address
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @QuoteDate = ISNULL(@QuoteDate, CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE));

    IF @ValidUntil IS NOT NULL AND @ValidUntil < @QuoteDate
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'The quotation cannot be valid until a day before its date' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF @PaymentDueDate IS NOT NULL AND @PaymentDueDate < @QuoteDate
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'The payment due date cannot be before the quotation date' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    SET @ReferenceNo   = NULLIF(LTRIM(RTRIM(@ReferenceNo)), '');
    SET @CustomerGstin = NULLIF(UPPER(LTRIM(RTRIM(@CustomerGstin))), '');
    SET @DeliveryAddress = NULLIF(LTRIM(RTRIM(@DeliveryAddress)), '');

    DECLARE @Items TABLE
    (
        ProductMasterId INT, ProductName NVARCHAR(200), HsnSac NVARCHAR(20), Qty INT, Rate DECIMAL(18,2),
        DiscountAmount DECIMAL(18,2), GstPercent DECIMAL(5,2), WarrantyMonths INT, TaxableAmount DECIMAL(18,2),
        GstAmount DECIMAL(18,2), LineTotal DECIMAL(18,2), SortOrder INT
    );

    IF ISNULL(@ItemsJson, '') <> '' AND ISJSON(@ItemsJson) = 1
        INSERT INTO @Items (ProductMasterId, ProductName, HsnSac, Qty, Rate, DiscountAmount, GstPercent, WarrantyMonths,
                            TaxableAmount, GstAmount, LineTotal, SortOrder)
        SELECT NULLIF(i.productMasterId, 0), LTRIM(RTRIM(i.productName)), NULLIF(LTRIM(RTRIM(i.hsnSac)), ''),
               CASE WHEN ISNULL(i.qty, 0) < 1 THEN 1 ELSE i.qty END, ISNULL(i.rate, 0), ISNULL(i.discountAmount, 0),
               ISNULL(i.gstPercent, 0), ISNULL(i.warrantyMonths, 12), ISNULL(i.taxableAmount, 0), ISNULL(i.gstAmount, 0),
               ISNULL(i.lineTotal, 0), ISNULL(i.sortOrder, CAST(a.[key] AS INT) + 1)
        FROM OPENJSON(@ItemsJson) a
        CROSS APPLY OPENJSON(a.value)
             WITH (productMasterId INT           '$.productMasterId',
                   productName     NVARCHAR(200) '$.productName',
                   hsnSac          NVARCHAR(20)  '$.hsnSac',
                   qty             INT           '$.qty',
                   rate            DECIMAL(18,2) '$.rate',
                   discountAmount  DECIMAL(18,2) '$.discountAmount',
                   gstPercent      DECIMAL(5,2)  '$.gstPercent',
                   warrantyMonths  INT           '$.warrantyMonths',
                   taxableAmount   DECIMAL(18,2) '$.taxableAmount',
                   gstAmount       DECIMAL(18,2) '$.gstAmount',
                   lineTotal       DECIMAL(18,2) '$.lineTotal',
                   sortOrder       INT           '$.sortOrder') i
        WHERE NULLIF(LTRIM(RTRIM(i.productName)), '') IS NOT NULL;

    IF NOT EXISTS (SELECT 1 FROM @Items)
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'Add at least one product line' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    BEGIN TRANSACTION;

    DECLARE @LeadStatus NVARCHAR(20), @Converting DATETIME2, @ConvertNeedsCheck BIT;
    SELECT @LeadStatus = Status, @Converting = ConvertingAt, @ConvertNeedsCheck = ConvertNeedsCheck FROM crm.Leads WITH (UPDLOCK, HOLDLOCK)
    WHERE LeadId = @LeadId AND CompanyId = @CompanyId AND (@IsManager = 1 OR OwnerUserId = @UserId) AND LocationId = @LocationId;

    IF @LeadStatus IS NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Lead not found' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF @LeadStatus IN ('Converted', 'Lost')
       OR NOT (@Converting IS NULL OR (@Converting < DATEADD(MINUTE, -15, SYSUTCDATETIME()) AND @ConvertNeedsCheck = 0))
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success,
               CASE WHEN @ConvertNeedsCheck = 1 THEN N'A manager must check the sales orders for this lead first'
                    ELSE N'A converted or lost lead cannot be changed' END AS Message,
               CAST(0 AS INT) AS Id; RETURN;
    END

    IF ISNULL(@QuotationId, 0) = 0
    BEGIN
        DECLARE @n INT = 1 + ISNULL((SELECT MAX(TRY_CAST(SUBSTRING(QuotationNo, 4, 20) AS INT)) FROM crm.Quotations WITH (UPDLOCK, HOLDLOCK)
                                     WHERE CompanyId = @CompanyId AND QuotationNo LIKE 'QT-%'), 0);
        DECLARE @QuotationNo NVARCHAR(20) = 'QT-' + CASE WHEN @n < 10000 THEN RIGHT('0000' + CAST(@n AS VARCHAR(10)), 4) ELSE CAST(@n AS VARCHAR(10)) END;

        INSERT INTO crm.Quotations (CompanyId, LeadId, QuotationNo, RevisionNo, QuoteDate, ValidUntil, IsInterState, SubTotal, DiscountTotal,
                                    TaxableTotal, CGST, SGST, IGST, GrandTotal, Terms, ReferenceNo, PaymentDueDate, CustomerGstin, PricesIncludeGst, WarrantyText, OptionalItems, DeliveryAddress, Status, CreatedBy)
        VALUES (@CompanyId, @LeadId, @QuotationNo, 1, @QuoteDate, @ValidUntil, ISNULL(@IsInterState, 0), ISNULL(@SubTotal, 0),
                ISNULL(@DiscountTotal, 0), ISNULL(@TaxableTotal, 0), ISNULL(@CGST, 0), ISNULL(@SGST, 0), ISNULL(@IGST, 0),
                ISNULL(@GrandTotal, 0), LTRIM(RTRIM(ISNULL(@Terms, ''))), @ReferenceNo, @PaymentDueDate, @CustomerGstin, ISNULL(@PricesIncludeGst, 0),
                LTRIM(RTRIM(ISNULL(@WarrantyText, ''))), LTRIM(RTRIM(ISNULL(@OptionalItems, ''))), @DeliveryAddress, 'Draft', @UserId);

        SET @QuotationId = SCOPE_IDENTITY();
    END
    ELSE
    BEGIN
        DECLARE @QuotationStatus NVARCHAR(20);
        SELECT @QuotationStatus = Status FROM crm.Quotations WITH (UPDLOCK, HOLDLOCK)
        WHERE QuotationId = @QuotationId AND LeadId = @LeadId AND CompanyId = @CompanyId;

        IF @QuotationStatus IS NULL
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS BIT) AS Success, N'Quotation not found' AS Message, CAST(0 AS INT) AS Id; RETURN;
        END

        IF @QuotationStatus <> 'Draft'
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS BIT) AS Success, N'Only a draft quotation can be changed. Revise it instead' AS Message, CAST(0 AS INT) AS Id; RETURN;
        END

        UPDATE crm.Quotations
        SET QuoteDate = @QuoteDate, ValidUntil = @ValidUntil, IsInterState = ISNULL(@IsInterState, 0), SubTotal = ISNULL(@SubTotal, 0),
            DiscountTotal = ISNULL(@DiscountTotal, 0), TaxableTotal = ISNULL(@TaxableTotal, 0), CGST = ISNULL(@CGST, 0),
            SGST = ISNULL(@SGST, 0), IGST = ISNULL(@IGST, 0), GrandTotal = ISNULL(@GrandTotal, 0),
            Terms = LTRIM(RTRIM(ISNULL(@Terms, ''))), ReferenceNo = @ReferenceNo,
            PaymentDueDate = @PaymentDueDate, CustomerGstin = @CustomerGstin,
            PricesIncludeGst = ISNULL(@PricesIncludeGst, 0), WarrantyText = LTRIM(RTRIM(ISNULL(@WarrantyText, ''))),
            OptionalItems = CASE WHEN @OptionalItems IS NULL THEN OptionalItems ELSE LTRIM(RTRIM(@OptionalItems)) END,
            DeliveryAddress = @DeliveryAddress, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE QuotationId = @QuotationId AND CompanyId = @CompanyId;

        DELETE FROM crm.QuotationItems WHERE QuotationId = @QuotationId AND CompanyId = @CompanyId;
    END

    INSERT INTO crm.QuotationItems (CompanyId, QuotationId, ProductMasterId, ProductName, HsnSac, Qty, Rate, DiscountAmount, GstPercent,
                                    WarrantyMonths, TaxableAmount, GstAmount, LineTotal, SortOrder)
    SELECT @CompanyId, @QuotationId, ProductMasterId, ProductName, HsnSac, Qty, Rate, DiscountAmount, GstPercent,
           WarrantyMonths, TaxableAmount, GstAmount, LineTotal, SortOrder
    FROM @Items;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'Quotation saved' AS Message, @QuotationId AS Id;
END
GO

/* copied from 39_Quotation_Optional_Items.sql; changed: DeliveryAddress copied */
CREATE OR ALTER PROCEDURE crm.sp_Quotation_Revise
    @CompanyId   INT,
    @QuotationId INT,
    @UserId      INT,
    @IsManager   BIT,
    @LocationId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRANSACTION;

    DECLARE @LeadId INT, @QuotationNo NVARCHAR(20), @RevisionNo INT, @Status NVARCHAR(20), @LeadStatus NVARCHAR(20), @Converting DATETIME2, @ConvertNeedsCheck BIT;
    SELECT @LeadId = q.LeadId, @QuotationNo = q.QuotationNo, @RevisionNo = q.RevisionNo, @Status = q.Status,
           @LeadStatus = l.Status, @Converting = l.ConvertingAt, @ConvertNeedsCheck = l.ConvertNeedsCheck
    FROM crm.Quotations q WITH (UPDLOCK, HOLDLOCK)
    INNER JOIN crm.Leads l WITH (UPDLOCK, HOLDLOCK) ON l.LeadId = q.LeadId AND l.CompanyId = @CompanyId
    WHERE q.QuotationId = @QuotationId AND q.CompanyId = @CompanyId
      AND (@IsManager = 1 OR l.OwnerUserId = @UserId) AND l.LocationId = @LocationId;

    IF @LeadId IS NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Quotation not found' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF @LeadStatus IN ('Converted', 'Lost')
       OR NOT (@Converting IS NULL OR (@Converting < DATEADD(MINUTE, -15, SYSUTCDATETIME()) AND @ConvertNeedsCheck = 0))
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success,
               CASE WHEN @ConvertNeedsCheck = 1 THEN N'A manager must check the sales orders for this lead first'
                    ELSE N'A converted or lost lead cannot be changed' END AS Message,
               CAST(0 AS INT) AS Id; RETURN;
    END

    IF @Status = 'Draft'
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'This quotation is a draft: change it directly' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF @Status NOT IN ('Sent', 'Rejected')
       OR EXISTS (SELECT 1 FROM crm.Quotations WHERE CompanyId = @CompanyId AND QuotationNo = @QuotationNo AND RevisionNo > @RevisionNo)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Only the latest sent or rejected revision can be revised' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    INSERT INTO crm.Quotations (CompanyId, LeadId, QuotationNo, RevisionNo, QuoteDate, ValidUntil, IsInterState, SubTotal, DiscountTotal,
                                TaxableTotal, CGST, SGST, IGST, GrandTotal, Terms, ReferenceNo, PaymentDueDate, CustomerGstin, PricesIncludeGst, WarrantyText, OptionalItems, DeliveryAddress, Status, CreatedBy)
    SELECT @CompanyId, LeadId, QuotationNo, RevisionNo + 1, CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE), ValidUntil, IsInterState,
           SubTotal, DiscountTotal, TaxableTotal, CGST, SGST, IGST, GrandTotal, Terms, ReferenceNo, PaymentDueDate, CustomerGstin, PricesIncludeGst, WarrantyText, OptionalItems, DeliveryAddress, 'Draft', @UserId
    FROM crm.Quotations
    WHERE QuotationId = @QuotationId AND CompanyId = @CompanyId;

    DECLARE @NewId INT = SCOPE_IDENTITY();

    INSERT INTO crm.QuotationItems (CompanyId, QuotationId, ProductMasterId, ProductName, HsnSac, Qty, Rate, DiscountAmount, GstPercent,
                                    WarrantyMonths, TaxableAmount, GstAmount, LineTotal, SortOrder)
    SELECT @CompanyId, @NewId, ProductMasterId, ProductName, HsnSac, Qty, Rate, DiscountAmount, GstPercent,
           WarrantyMonths, TaxableAmount, GstAmount, LineTotal, SortOrder
    FROM crm.QuotationItems
    WHERE QuotationId = @QuotationId AND CompanyId = @CompanyId
    ORDER BY SortOrder, QuotationItemId;

    UPDATE crm.Quotations
    SET Status = 'Superseded', UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE QuotationId = @QuotationId AND CompanyId = @CompanyId;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'Revision ' + CAST(@RevisionNo + 1 AS NVARCHAR(10)) + N' made' AS Message, @NewId AS Id;
END
GO

/* copied from 39_Quotation_Optional_Items.sql; changed: q.DeliveryAddress */
CREATE OR ALTER PROCEDURE crm.sp_Quotation_Get
    @CompanyId   INT,
    @QuotationId INT,
    @UserId      INT,
    @IsManager   BIT,
    @LocationId INT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT q.QuotationId, q.LeadId, q.QuotationNo, q.RevisionNo, q.QuoteDate, q.ValidUntil, q.IsInterState,
           q.SubTotal, q.DiscountTotal, q.TaxableTotal, q.CGST, q.SGST, q.IGST, q.GrandTotal, q.Terms, q.ReferenceNo, q.PaymentDueDate, q.CustomerGstin, q.PricesIncludeGst, q.WarrantyText, q.OptionalItems, q.DeliveryAddress, q.Status,
           q.CreatedBy, ISNULL(u.FullName, N'') AS CreatedByName, q.CreatedAt, q.UpdatedAt,
           l.LeadNo, l.ContactName, l.Mobile, l.Email, l.Address, l.City, l.[State], l.PinCode, l.Status AS LeadStatus,
           CAST(CASE WHEN NOT EXISTS (SELECT 1 FROM crm.Quotations q2
                                      WHERE q2.CompanyId = @CompanyId AND q2.QuotationNo = q.QuotationNo AND q2.RevisionNo > q.RevisionNo)
                     THEN 1 ELSE 0 END AS BIT) AS IsLatest
    FROM crm.Quotations q
    INNER JOIN crm.Leads l ON l.LeadId = q.LeadId AND l.CompanyId = @CompanyId AND l.IsDeleted = 0
    LEFT JOIN dbo.Users u ON u.UserId = q.CreatedBy
    WHERE q.QuotationId = @QuotationId AND q.CompanyId = @CompanyId
      AND (@IsManager = 1 OR l.OwnerUserId = @UserId) AND l.LocationId = @LocationId;

    SELECT i.QuotationItemId, i.ProductMasterId, i.ProductName, i.HsnSac, i.Qty, i.Rate, i.DiscountAmount, i.GstPercent,
           i.WarrantyMonths, i.TaxableAmount, i.GstAmount, i.LineTotal, i.SortOrder,
           pm.Description AS ProductDescription, pm.MRP AS Mrp
    FROM crm.QuotationItems i
    INNER JOIN crm.Quotations q ON q.QuotationId = i.QuotationId AND q.CompanyId = @CompanyId
    INNER JOIN crm.Leads l ON l.LeadId = q.LeadId AND l.CompanyId = @CompanyId AND l.IsDeleted = 0
    LEFT JOIN dbo.ProductMaster pm ON pm.ProductMasterId = i.ProductMasterId
    WHERE i.QuotationId = @QuotationId AND i.CompanyId = @CompanyId
      AND (@IsManager = 1 OR l.OwnerUserId = @UserId) AND l.LocationId = @LocationId
    ORDER BY i.SortOrder, i.QuotationItemId;
END
GO

/* copied from 41_Sales_Order_Prices_Incl_Gst.sql; changed: @DeliveryAddress */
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
    @PricesIncludeGst BIT          = 0,
    @DeliveryAddress NVARCHAR(500) = NULL   -- where the goods go; NULL or empty = the billing address
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Now DATETIME2(7) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @DeliveryAddress = NULLIF(LTRIM(RTRIM(@DeliveryAddress)), '');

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
                 City, [State], PinCode, DeliveryAddress, IsInterState, PricesIncludeGst, Notes, Terms, WarrantyText,
                 SubTotal, DiscountTotal, TaxableTotal, CGST, SGST, IGST, GrandTotal, [Status], CreatedBy, CreatedAt)
            VALUES
                (@OrderNo, @OrderDate, @CustomerId, @PaymentMode, @PaymentDueDate, @ReferenceNo, @ContactNumber, @GSTIN, @BillingAddress,
                 @City, @State, @PinCode, @DeliveryAddress, ISNULL(@IsInterState, 0), @PricesIncludeGst, @Notes,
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
                City = @City, [State] = @State, PinCode = @PinCode, DeliveryAddress = @DeliveryAddress, IsInterState = ISNULL(@IsInterState, 0), PricesIncludeGst = @PricesIncludeGst, Notes = @Notes,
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

        /* the billing details also update the customer master (phone / GSTIN / address);
           the delivery address stays on the order only */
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

/* copied from 41_Sales_Order_Prices_Incl_Gst.sql; changed: so.DeliveryAddress */
CREATE OR ALTER PROCEDURE dbo.sp_SalesOrder_GetById
    @SalesOrderId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    SELECT so.SalesOrderId, so.OrderNo, so.OrderDate, so.[Status], so.PaymentMode, so.PaymentDueDate, so.ReferenceNo,
           so.CustomerId, c.CustomerName, c.MobileNumber AS CustomerMobile, c.Email AS CustomerEmail,
           so.ContactNumber, so.GSTIN, so.BillingAddress, so.City, so.[State], so.PinCode, so.DeliveryAddress, so.IsInterState, so.PricesIncludeGst, so.Notes, so.Terms, so.WarrantyText,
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

/* copied from 36_Despatch_Driver_Phone.sql; changed: the default address and Products.DeliveryAddress */
CREATE OR ALTER PROCEDURE dbo.sp_Despatch_Create
    @SalesOrderId                INT,
    @DespatchDate                DATE           = NULL,
    @DeliveryAddress             NVARCHAR(500)  = NULL,
    @ContactPerson               NVARCHAR(150)  = NULL,
    @ContactNumber               NVARCHAR(20)   = NULL,
    @TransporterName             NVARCHAR(150)  = NULL,
    @VehicleNo                   NVARCHAR(50)   = NULL,
    @DriverName                  NVARCHAR(150)  = NULL,
    @DriverPhone                  NVARCHAR(20)   = NULL,
    @TrackingNo                  NVARCHAR(100)  = NULL,
    @Remarks                     NVARCHAR(1000) = NULL,
    @DespatchMode                NVARCHAR(30)   = NULL,
    @ReferenceDate               DATE           = NULL,
    @ItemsJson                   NVARCHAR(MAX),
    @CreateInstallationComplaint BIT            = 1,
    @Priority                    NVARCHAR(20)   = 'Medium',
    @PreferredDate               DATE           = NULL,
    @UserId                      INT            = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Now DATETIME2(7) = DATEADD(MINUTE, 330, GETUTCDATE());
    SET @DespatchDate = ISNULL(@DespatchDate, CAST(@Now AS DATE));
    SET @Priority = CASE WHEN @Priority IN ('Critical', 'High', 'Medium', 'Low') THEN @Priority ELSE 'Medium' END;

    DECLARE @OrderNo NVARCHAR(30), @OrderDate DATE, @CustomerId INT, @Status NVARCHAR(20),
            @BillAddress NVARCHAR(500), @BillCity NVARCHAR(100), @BillState NVARCHAR(100), @BillPin NVARCHAR(10), @BillContact NVARCHAR(20),
            @OrderDelivery NVARCHAR(500);
    SELECT @OrderNo = OrderNo, @OrderDate = OrderDate, @CustomerId = CustomerId, @Status = [Status],
           @BillAddress = BillingAddress, @BillCity = City, @BillState = [State], @BillPin = PinCode, @BillContact = ContactNumber,
           @OrderDelivery = DeliveryAddress
    FROM dbo.SalesOrders WHERE SalesOrderId = @SalesOrderId;

    IF @OrderNo IS NULL
    BEGIN SELECT 0 AS Success, 'Bill not found.' AS Message, NULL AS DespatchId, NULL AS DespatchNo, NULL AS ComplaintId, NULL AS ComplaintNumber; RETURN; END
    IF @Status = 'Despatched'
    BEGIN SELECT 0 AS Success, 'Bill ' + @OrderNo + ' is already despatched.' AS Message, NULL AS DespatchId, NULL AS DespatchNo, NULL AS ComplaintId, NULL AS ComplaintNumber; RETURN; END
    IF @Status = 'Cancelled'
    BEGIN SELECT 0 AS Success, 'Bill ' + @OrderNo + ' is cancelled.' AS Message, NULL AS DespatchId, NULL AS DespatchNo, NULL AS ComplaintId, NULL AS ComplaintNumber; RETURN; END
    /* only a billed order (its invoice attached) comes to Despatch */
    IF @Status <> 'Billed'
    BEGIN SELECT 0 AS Success, 'Sales order ' + @OrderNo + ' is not billed yet. Attach its invoice and mark it billed first.' AS Message, NULL AS DespatchId, NULL AS DespatchNo, NULL AS ComplaintId, NULL AS ComplaintNumber; RETURN; END

    DECLARE @CustomerName NVARCHAR(150), @CustomerMobile NVARCHAR(20), @CustLat DECIMAL(9,6), @CustLng DECIMAL(9,6);
    SELECT @CustomerName = CustomerName, @CustomerMobile = MobileNumber, @CustLat = Latitude, @CustLng = Longitude
    FROM dbo.Customers WHERE CustomerId = @CustomerId;

    /* units: the serial numbers sent, filled up to Qty with generated ones */
    DECLARE @Units TABLE
    (
        UnitNo           INT IDENTITY(1,1),
        SalesOrderItemId INT,
        SerialNumber     NVARCHAR(100),
        ProductName      NVARCHAR(200),
        Brand            NVARCHAR(100),
        Model            NVARCHAR(100),
        Category         NVARCHAR(100),
        WarrantyMonths   INT,
        ProductId        INT NULL
    );

    DECLARE @Sent TABLE (SalesOrderItemId INT, SerialNumber NVARCHAR(100), Seq INT);
    IF ISNULL(@ItemsJson, '') <> '' AND ISJSON(@ItemsJson) = 1
        INSERT INTO @Sent (SalesOrderItemId, SerialNumber, Seq)
        SELECT j.salesOrderItemId, NULLIF(LTRIM(RTRIM(j.serialNumber)), ''),
               ROW_NUMBER() OVER (PARTITION BY j.salesOrderItemId ORDER BY (SELECT NULL))
        FROM OPENJSON(@ItemsJson)
             WITH (salesOrderItemId INT '$.salesOrderItemId', serialNumber NVARCHAR(100) '$.serialNumber') j
        WHERE j.salesOrderItemId IS NOT NULL;

    ;WITH N AS (SELECT TOP (1000) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS n FROM sys.all_objects)
    INSERT INTO @Units (SalesOrderItemId, SerialNumber, ProductName, Brand, Model, Category, WarrantyMonths)
    SELECT i.SalesOrderItemId,
           ISNULL(s.SerialNumber, 'AUTO-' + @OrderNo + '-' + CAST(i.SalesOrderItemId AS VARCHAR(10)) + '-' + CAST(N.n AS VARCHAR(10))),
           i.ProductName, i.Brand, i.Model, i.Category, i.WarrantyMonths
    FROM dbo.SalesOrderItems i
    INNER JOIN N ON N.n <= i.Qty
    LEFT JOIN @Sent s ON s.SalesOrderItemId = i.SalesOrderItemId AND s.Seq = N.n
    WHERE i.SalesOrderId = @SalesOrderId
      -- a service line (no product from the master, no warranty) gets no serial number
      AND (i.ProductMasterId IS NOT NULL OR i.WarrantyMonths > 0)
    ORDER BY i.SortOrder, i.SalesOrderItemId, N.n;

    IF NOT EXISTS (SELECT 1 FROM @Units)
    BEGIN SELECT 0 AS Success, 'The bill has no product lines.' AS Message, NULL AS DespatchId, NULL AS DespatchNo, NULL AS ComplaintId, NULL AS ComplaintNumber; RETURN; END

    /* a serial number is one unit. A unit may carry several (e.g. the indoor and the outdoor unit of
       an AC), joined with ' / ': each of them is checked on its own. */
    DECLARE @Each TABLE (SerialNumber NVARCHAR(100));
    INSERT INTO @Each (SerialNumber)
    SELECT LTRIM(RTRIM(s.value))
    FROM @Units u
    CROSS APPLY STRING_SPLIT(u.SerialNumber, '/') s
    WHERE LTRIM(RTRIM(s.value)) <> '';

    IF EXISTS (SELECT SerialNumber FROM @Each GROUP BY SerialNumber HAVING COUNT(*) > 1)
    BEGIN
        DECLARE @Dup NVARCHAR(100) = (SELECT TOP 1 SerialNumber FROM @Each GROUP BY SerialNumber HAVING COUNT(*) > 1);
        SELECT 0 AS Success, 'Serial number ' + @Dup + ' is entered more than once.' AS Message, NULL AS DespatchId, NULL AS DespatchNo, NULL AS ComplaintId, NULL AS ComplaintNumber; RETURN;
    END
    DECLARE @Used NVARCHAR(100) =
        (SELECT TOP 1 e.SerialNumber
         FROM @Each e
         WHERE EXISTS (SELECT 1 FROM dbo.Products p
                       WHERE p.IsActive = 1
                         AND (p.SerialNumber = e.SerialNumber
                              OR (p.SerialNumber LIKE '%/%'
                                  AND EXISTS (SELECT 1 FROM STRING_SPLIT(p.SerialNumber, '/') ps
                                              WHERE LTRIM(RTRIM(ps.value)) = e.SerialNumber)))));
    IF @Used IS NOT NULL
    BEGIN
        SELECT 0 AS Success, 'Serial number ' + @Used + ' is already registered to a customer.' AS Message, NULL AS DespatchId, NULL AS DespatchNo, NULL AS ComplaintId, NULL AS ComplaintNumber; RETURN;
    END

    /* the address typed here, else the order's delivery address, else the billing address */
    SET @DeliveryAddress = COALESCE(NULLIF(LTRIM(RTRIM(@DeliveryAddress)), ''), NULLIF(LTRIM(RTRIM(@OrderDelivery)), ''),
                                  NULLIF(CONCAT_WS(', ', NULLIF(@BillAddress, ''), NULLIF(@BillCity, ''), NULLIF(@BillState, ''), NULLIF(@BillPin, '')), ''));
    SET @ContactNumber = ISNULL(NULLIF(LTRIM(RTRIM(@ContactNumber)), ''), ISNULL(NULLIF(@BillContact, ''), @CustomerMobile));
    SET @ContactPerson = ISNULL(NULLIF(LTRIM(RTRIM(@ContactPerson)), ''), @CustomerName);

    BEGIN TRY
        BEGIN TRANSACTION;

        /* 1. despatch header (number series from Settings > Sales) */
        DECLARE @DespatchNo NVARCHAR(30);
        EXEC dbo.sp_Sales_NextNumber @Kind = 'Despatch', @Consume = 1, @Number = @DespatchNo OUTPUT;

        INSERT INTO dbo.Despatches
            (DespatchNo, SalesOrderId, DespatchDate, DeliveryAddress, ContactPerson, ContactNumber,
             TransporterName, VehicleNo, DriverName, DriverPhone, TrackingNo, DespatchMode, ReferenceDate, Remarks, [Status], CreatedBy, CreatedAt)
        VALUES
            (@DespatchNo, @SalesOrderId, @DespatchDate, @DeliveryAddress, @ContactPerson, @ContactNumber,
             @TransporterName, @VehicleNo, @DriverName, @DriverPhone, @TrackingNo, NULLIF(LTRIM(RTRIM(@DespatchMode)), ''), @ReferenceDate, @Remarks, 'Despatched', @UserId, @Now);
        DECLARE @DespatchId INT = SCOPE_IDENTITY();

        /* 2. one Products row (installed base of the customer) per unit */
        DECLARE @UnitNo INT, @ItemId INT, @Serial NVARCHAR(100), @PName NVARCHAR(200), @PBrand NVARCHAR(100),
                @PModel NVARCHAR(100), @PCategory NVARCHAR(100), @Months INT, @ProductId INT, @WarrantyEnd DATE;

        DECLARE units CURSOR LOCAL FAST_FORWARD FOR
            SELECT UnitNo, SalesOrderItemId, SerialNumber, ProductName, Brand, Model, Category, WarrantyMonths FROM @Units ORDER BY UnitNo;
        OPEN units; FETCH NEXT FROM units INTO @UnitNo, @ItemId, @Serial, @PName, @PBrand, @PModel, @PCategory, @Months;
        WHILE @@FETCH_STATUS = 0
        BEGIN
            SET @WarrantyEnd = DATEADD(MONTH, ISNULL(@Months, 0), @DespatchDate);

            INSERT INTO dbo.Products
                (CustomerId, ProductName, SerialNumber, Brand, Model, ModelNumber, Category,
                 PurchaseDate, WarrantyExpiryDate, DeliveryAddress, IsActive, CreatedAt, UpdatedAt)
            VALUES
                (@CustomerId, @PName, @Serial, @PBrand, @PModel, @PModel, @PCategory,
                 @OrderDate, @WarrantyEnd, @DeliveryAddress, 1, @Now, @Now);
            SET @ProductId = SCOPE_IDENTITY();

            INSERT INTO dbo.DespatchItems
                (DespatchId, SalesOrderItemId, ProductId, SerialNumber, WarrantyMonths, WarrantyStartDate, WarrantyEndDate)
            VALUES
                (@DespatchId, @ItemId, @ProductId, @Serial, ISNULL(@Months, 0), @DespatchDate, @WarrantyEnd);

            UPDATE @Units SET ProductId = @ProductId WHERE UnitNo = @UnitNo;

            FETCH NEXT FROM units INTO @UnitNo, @ItemId, @Serial, @PName, @PBrand, @PModel, @PCategory, @Months;
        END
        CLOSE units; DEALLOCATE units;

        /* 3. the installation complaint (shows on the dashboard like any other complaint) */
        DECLARE @ComplaintId INT = NULL, @ComplaintNo NVARCHAR(30) = NULL;

        IF ISNULL(@CreateInstallationComplaint, 1) = 1
        BEGIN
            DECLARE @FirstProductId INT, @FirstName NVARCHAR(200), @FirstBrand NVARCHAR(100), @FirstModel NVARCHAR(100), @FirstCategory NVARCHAR(100), @UnitCount INT;
            SELECT TOP 1 @FirstProductId = ProductId, @FirstName = ProductName, @FirstBrand = Brand, @FirstModel = Model, @FirstCategory = Category
            FROM @Units ORDER BY UnitNo;
            SELECT @UnitCount = COUNT(*) FROM @Units;

            DECLARE @Subject NVARCHAR(200) = LEFT('New Installation - ' + @FirstName
                + CASE WHEN @UnitCount > 1 THEN ' (+' + CAST(@UnitCount - 1 AS VARCHAR(10)) + ' more)' ELSE '' END, 200);

            DECLARE @Lines NVARCHAR(MAX);
            SELECT @Lines = STRING_AGG(CAST(
                       u.ProductName + ISNULL(' ' + u.Model, '') + ' | SN: ' + u.SerialNumber
                       + ' | Warranty ' + CAST(u.WarrantyMonths AS VARCHAR(10)) + ' months till '
                       + FORMAT(DATEADD(MONTH, u.WarrantyMonths, @DespatchDate), 'dd-MMM-yyyy') AS NVARCHAR(MAX)), CHAR(10))
                   WITHIN GROUP (ORDER BY u.UnitNo)
            FROM @Units u;

            DECLARE @Description NVARCHAR(2000) = LEFT(
                'Installation of products despatched against bill ' + @OrderNo + ' (despatch ' + @DespatchNo + ', '
                + FORMAT(@DespatchDate, 'dd-MMM-yyyy') + ').' + CHAR(10) + ISNULL(@Lines, '')
                + CASE WHEN ISNULL(@Remarks, '') <> '' THEN CHAR(10) + 'Remarks: ' + @Remarks ELSE '' END, 2000);

            /* complaint number series from Settings > Complaint */
            EXEC dbo.sp_Sales_NextNumber @Kind = 'Complaint', @Consume = 1, @Number = @ComplaintNo OUTPUT;

            DECLARE @SLAHours INT = CASE @Priority WHEN 'Critical' THEN 4 WHEN 'High' THEN 12 WHEN 'Medium' THEN 24 ELSE 48 END;

            INSERT INTO dbo.Complaints
                (ComplaintNumber, CustomerId, ProductId, [Subject], [Description], Priority, StatusId, SLADeadline,
                 IsActive, CreatedAt, UpdatedAt, CreatedDate, ContactNumber, PreferredDate,
                 Latitude, Longitude, LocationAddress, LocationName,
                 Category, BrandName, ModelNumber, NatureOfJob, IsWarranty, IsCustomerConfirmed)
            VALUES
                (@ComplaintNo, @CustomerId, @FirstProductId, @Subject, @Description, @Priority, 1, DATEADD(HOUR, @SLAHours, @Now),
                 1, @Now, @Now, @Now, @ContactNumber, @PreferredDate,
                 @CustLat, @CustLng, @DeliveryAddress, @DeliveryAddress,
                 @FirstCategory, @FirstBrand, @FirstModel, 'Installation', 1, 0);
            SET @ComplaintId = SCOPE_IDENTITY();

            IF OBJECT_ID('dbo.ComplaintTimeline') IS NOT NULL
                INSERT INTO dbo.ComplaintTimeline (ComplaintId, StatusId, Remarks, ActionBy, ActionAt, CreatedAt, UpdatedAt)
                VALUES (@ComplaintId, 1, 'Installation request created from despatch ' + @DespatchNo + ' of bill ' + @OrderNo, @UserId, @Now, @Now, @Now);

            UPDATE dbo.Despatches SET InstallationComplaintId = @ComplaintId WHERE DespatchId = @DespatchId;
        END

        /* 4. the bill */
        UPDATE dbo.SalesOrders SET [Status] = 'Despatched', UpdatedAt = @Now WHERE SalesOrderId = @SalesOrderId;

        COMMIT TRANSACTION;

        SELECT 1 AS Success,
               'Despatch ' + @DespatchNo + ' saved'
               + CASE WHEN @ComplaintNo IS NOT NULL THEN '; installation complaint ' + @ComplaintNo + ' created.' ELSE '.' END AS Message,
               @DespatchId AS DespatchId, @DespatchNo AS DespatchNo, @ComplaintId AS ComplaintId, @ComplaintNo AS ComplaintNumber;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        SELECT 0 AS Success, ERROR_MESSAGE() AS Message, NULL AS DespatchId, NULL AS DespatchNo, NULL AS ComplaintId, NULL AS ComplaintNumber;
    END CATCH
END
GO

/* copied from 36_Despatch_Driver_Phone.sql; changed: BillingAddress */
CREATE OR ALTER PROCEDURE dbo.sp_Despatch_GetById
    @DespatchId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    SELECT d.DespatchId, d.DespatchNo, d.DespatchDate, d.DeliveryAddress, d.ContactPerson, d.ContactNumber,
           d.TransporterName, d.VehicleNo, d.DriverName, d.DriverPhone, d.TrackingNo, d.DespatchMode, d.ReferenceDate, d.Remarks, d.[Status],
           so.SalesOrderId, so.OrderNo, so.OrderDate, so.GrandTotal, so.PaymentMode,
           NULLIF(CONCAT_WS(', ', NULLIF(so.BillingAddress, ''), NULLIF(so.City, ''), NULLIF(so.[State], ''), NULLIF(so.PinCode, '')), '') AS BillingAddress,
           c.CustomerId, c.CustomerName, c.MobileNumber AS CustomerMobile, c.Email AS CustomerEmail,
           d.InstallationComplaintId, cm.ComplaintNumber AS InstallationComplaintNo,
           cs.StatusName AS InstallationStatus, cs.StatusColor AS InstallationStatusColor,
           (SELECT STRING_AGG(u2.FullName, ', ')
            FROM dbo.TechnicianAssignments ta2
            INNER JOIN dbo.Technicians t2 ON ta2.TechnicianId = t2.TechnicianId
            INNER JOIN dbo.Users u2 ON t2.UserId = u2.UserId
            WHERE ta2.ComplaintId = cm.ComplaintId AND ta2.[Status] NOT IN ('Cancelled', 'Removed')) AS AssignedTechnicians,
           d.CreatedAt
    FROM dbo.Despatches d
    INNER JOIN dbo.SalesOrders so      ON so.SalesOrderId = d.SalesOrderId
    INNER JOIN dbo.Customers c         ON c.CustomerId = so.CustomerId
    LEFT JOIN dbo.Complaints cm        ON cm.ComplaintId = d.InstallationComplaintId
    LEFT JOIN dbo.ComplaintStatuses cs ON cs.StatusId = cm.StatusId
    WHERE d.DespatchId = @DespatchId;

    SELECT di.DespatchItemId, di.SalesOrderItemId, di.ProductId, di.SerialNumber,
           i.ProductName, i.Brand, i.Model, i.Category, i.HsnSac,
           di.WarrantyMonths, di.WarrantyStartDate, di.WarrantyEndDate,
           CASE WHEN di.WarrantyEndDate >= @Today THEN 'In Warranty' ELSE 'Expired' END AS WarrantyStatus,
           DATEDIFF(DAY, @Today, di.WarrantyEndDate) AS WarrantyDaysLeft
    FROM dbo.DespatchItems di
    INNER JOIN dbo.SalesOrderItems i ON i.SalesOrderItemId = di.SalesOrderItemId
    WHERE di.DespatchId = @DespatchId
    ORDER BY di.DespatchItemId;
END
GO

/* copied from 42_Job_Card_Products.sql; changed: DeliveryAddress (the despatch's, else the unit's) and BillingAddress */
CREATE OR ALTER PROCEDURE dbo.sp_JobCard_Get
    @AssignmentId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ComplaintId INT = (SELECT ComplaintId FROM dbo.TechnicianAssignments WHERE AssignmentId = @AssignmentId);

    SELECT a.AssignmentId,
           a.ComplaintId,
           ISNULL(c.ComplaintNumber, c.ComplaintNo)        AS ComplaintNumber,
           c.Subject,
           c.Description,
           c.NatureOfJob,
           c.Category                                      AS ComplaintCategory,
           ISNULL(a.Priority, c.Priority)                  AS Priority,
           c.SLADeadline,
           c.CreatedAt                                     AS ComplaintDate,
           c.PreferredDate,
           c.PreferredTimeSlot,
           c.IsWarranty,
           st.StatusName,
           a.AssignmentRole,
           a.Status                                        AS AssignmentStatus,
           DATEADD(MINUTE, 330, a.AssignedAt)              AS AssignedAt,
           a.ScheduledDate,
           a.StartTime,
           a.EndTime,
           a.TimeSlot,
           a.EstimatedDuration,
           a.Notes,
           tu.FullName                                     AS TechnicianName,
           tu.MobileNumber                                 AS TechnicianMobile,
           cust.CustomerName,
           ISNULL(NULLIF(c.ContactNumber, ''), cust.MobileNumber) AS CustomerMobile,
           cust.AlternatePhone                             AS CustomerAlternatePhone,
           cust.Email                                      AS CustomerEmail,
           ISNULL(NULLIF(c.LocationAddress, ''), cust.Address) AS CustomerAddress,
           cust.Landmark,
           cust.City,
           cust.[State],
           cust.PinCode,
           COALESCE(NULLIF(dd.DeliveryAddress, ''), NULLIF(p.DeliveryAddress, '')) AS DeliveryAddress,
           NULLIF(CONCAT_WS(', ', NULLIF(cust.Address, ''), NULLIF(cust.City, ''), NULLIF(cust.[State], ''), NULLIF(cust.PinCode, '')), '') AS BillingAddress,
           ISNULL(c.Latitude, cust.Latitude)               AS Latitude,
           ISNULL(c.Longitude, cust.Longitude)             AS Longitude,
           p.ProductName,
           ISNULL(NULLIF(p.Brand, ''), c.BrandName)        AS Brand,
           ISNULL(NULLIF(p.Model, ''), ISNULL(NULLIF(p.ModelNumber, ''), c.ModelNumber)) AS Model,
           p.SerialNumber,
           p.Category                                      AS ProductCategory,
           p.PurchaseDate,
           p.WarrantyExpiryDate
    FROM dbo.TechnicianAssignments a
    INNER JOIN dbo.Complaints c        ON c.ComplaintId = a.ComplaintId
    LEFT JOIN dbo.ComplaintStatuses st ON st.StatusId = c.StatusId
    LEFT JOIN dbo.Customers cust       ON cust.CustomerId = c.CustomerId
    LEFT JOIN dbo.Products p           ON p.ProductId = c.ProductId
    OUTER APPLY (SELECT TOP 1 d.DeliveryAddress FROM dbo.Despatches d
                 WHERE d.InstallationComplaintId = c.ComplaintId ORDER BY d.DespatchId DESC) dd
    LEFT JOIN dbo.Technicians t        ON t.TechnicianId = a.TechnicianId
    LEFT JOIN dbo.Users tu             ON tu.UserId = t.UserId
    WHERE a.AssignmentId = @AssignmentId;

    SELECT a.AssignmentId,
           tu.FullName     AS TechnicianName,
           tu.MobileNumber AS TechnicianMobile,
           a.AssignmentRole,
           a.ScheduledDate,
           a.StartTime,
           a.EndTime
    FROM dbo.TechnicianAssignments a
    LEFT JOIN dbo.Technicians t ON t.TechnicianId = a.TechnicianId
    LEFT JOIN dbo.Users tu      ON tu.UserId = t.UserId
    WHERE a.ComplaintId = @ComplaintId AND a.Status NOT IN ('Removed', 'Cancelled')
    ORDER BY CASE WHEN a.AssignmentRole = 'Primary' THEN 0 ELSE 1 END, a.AssignmentId;

    /* every product of the despatch this installation job was raised for, one line per bill
       line with its quantity and serial numbers (no lines for other jobs) */
    SELECT i.ProductName,
           i.Brand,
           i.Model,
           COUNT(*)                                                       AS Qty,
           STRING_AGG(CAST(di.SerialNumber AS NVARCHAR(MAX)), ', ')
               WITHIN GROUP (ORDER BY di.DespatchItemId)                  AS SerialNumbers
    FROM dbo.Despatches d
    INNER JOIN dbo.DespatchItems di   ON di.DespatchId = d.DespatchId
    INNER JOIN dbo.SalesOrderItems i  ON i.SalesOrderItemId = di.SalesOrderItemId
    WHERE @ComplaintId IS NOT NULL AND d.InstallationComplaintId = @ComplaintId
    GROUP BY i.SalesOrderItemId, i.SortOrder, i.ProductName, i.Brand, i.Model
    ORDER BY i.SortOrder, i.SalesOrderItemId;
END
GO

/* copied from 09_Sales_Order_Despatch.sql; changed: DeliveryAddress */
CREATE OR ALTER PROCEDURE dbo.sp_Sales_WarrantyLookup
    @SearchTerm NVARCHAR(100) = NULL,
    @CustomerId INT = NULL,
    @OnlyActive BIT = NULL,          -- 1 = in warranty only · 0 = expired only · NULL = all
    @PageNumber INT = 1,
    @PageSize   INT = 20
AS
BEGIN
    SET NOCOUNT ON;
    SET @SearchTerm = NULLIF(LTRIM(RTRIM(@SearchTerm)), '');
    SET @PageNumber = CASE WHEN ISNULL(@PageNumber, 0) < 1 THEN 1 ELSE @PageNumber END;
    SET @PageSize   = CASE WHEN ISNULL(@PageSize, 0) BETWEEN 1 AND 200 THEN @PageSize ELSE 20 END;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    SELECT p.ProductId, p.ProductName, p.SerialNumber, p.Brand, ISNULL(p.Model, p.ModelNumber) AS Model, p.Category,
           p.PurchaseDate, p.WarrantyExpiryDate,
           CASE WHEN p.WarrantyExpiryDate IS NULL THEN 'No Warranty'
                WHEN p.WarrantyExpiryDate >= @Today THEN 'In Warranty'
                ELSE 'Expired' END AS WarrantyStatus,
           CASE WHEN p.WarrantyExpiryDate IS NULL THEN NULL ELSE DATEDIFF(DAY, @Today, p.WarrantyExpiryDate) END AS WarrantyDaysLeft,
           c.CustomerId, c.CustomerName, c.MobileNumber AS CustomerMobile, c.City,
           COALESCE(NULLIF(p.DeliveryAddress, ''), NULLIF(d.DeliveryAddress, '')) AS DeliveryAddress,
           so.SalesOrderId, so.OrderNo, so.OrderDate,
           d.DespatchId, d.DespatchNo, d.DespatchDate, di.WarrantyStartDate, di.WarrantyMonths,
           (SELECT COUNT(*) FROM dbo.Complaints cm WHERE cm.ProductId = p.ProductId AND ISNULL(cm.IsActive, 1) = 1) AS TotalComplaints,
           (SELECT COUNT(*) FROM dbo.Complaints cm
            INNER JOIN dbo.ComplaintStatuses cs ON cs.StatusId = cm.StatusId
            WHERE cm.ProductId = p.ProductId AND ISNULL(cm.IsActive, 1) = 1
              AND cs.StatusName NOT IN ('Closed', 'WorkCompleted', 'Cancelled')) AS OpenComplaints,
           lc.ComplaintNumber AS LastComplaintNo, lc.StatusName AS LastComplaintStatus, lc.CreatedAt AS LastComplaintAt, lc.NatureOfJob AS LastComplaintType,
           COUNT(*) OVER() AS TotalCount
    FROM dbo.Products p
    INNER JOIN dbo.Customers c ON c.CustomerId = p.CustomerId
    OUTER APPLY (SELECT TOP 1 di.DespatchId, di.WarrantyStartDate, di.WarrantyMonths
                 FROM dbo.DespatchItems di WHERE di.ProductId = p.ProductId ORDER BY di.DespatchItemId DESC) di
    LEFT JOIN dbo.Despatches d    ON d.DespatchId = di.DespatchId
    LEFT JOIN dbo.SalesOrders so  ON so.SalesOrderId = d.SalesOrderId
    OUTER APPLY (SELECT TOP 1 cm.ComplaintNumber, cs.StatusName, cm.CreatedAt, cm.NatureOfJob
                 FROM dbo.Complaints cm
                 LEFT JOIN dbo.ComplaintStatuses cs ON cs.StatusId = cm.StatusId
                 WHERE cm.ProductId = p.ProductId ORDER BY cm.ComplaintId DESC) lc
    WHERE p.IsActive = 1
      AND (@CustomerId IS NULL OR p.CustomerId = @CustomerId)
      AND (@OnlyActive IS NULL
           OR (@OnlyActive = 1 AND p.WarrantyExpiryDate >= @Today)
           OR (@OnlyActive = 0 AND (p.WarrantyExpiryDate IS NULL OR p.WarrantyExpiryDate < @Today)))
      AND (@SearchTerm IS NULL
           OR p.SerialNumber   LIKE '%' + @SearchTerm + '%'
           OR p.ProductName    LIKE '%' + @SearchTerm + '%'
           OR c.CustomerName   LIKE '%' + @SearchTerm + '%'
           OR c.MobileNumber   LIKE '%' + @SearchTerm + '%'
           OR so.OrderNo       LIKE '%' + @SearchTerm + '%'
           OR d.DespatchNo     LIKE '%' + @SearchTerm + '%'
           OR p.DeliveryAddress LIKE '%' + @SearchTerm + '%'
           OR d.DeliveryAddress LIKE '%' + @SearchTerm + '%')
    ORDER BY p.CreatedAt DESC, p.ProductId DESC
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END
GO

PRINT '43_Delivery_Address.sql applied.';
GO
SET NOEXEC OFF;
GO
