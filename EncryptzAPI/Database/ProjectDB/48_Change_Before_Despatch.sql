/* =============================================================================
   ProjectDB (company database) · Change a quotation or sales order before despatch
   -----------------------------------------------------------------------------
   1. A billed sales order that is not despatched can be reopened for changes: it goes back
      to Sales Confirmed (off the Despatch list). Its invoice PDF stays attached as
      "Invoice (replaced)", so a new invoice must be attached before it is marked Billed again.
   2. An accepted quotation whose sales order is not billed or despatched can be revised. The
      new revision is a draft that can be changed, printed, sent or cancelled; "Update sales
      order" (API) puts its lines on the same sales order, marks it Accepted and the revision
      before it Superseded.

   CHANGES
     dbo.SalesOrders                + ReopenedAt, ReopenedBy (when and by whom it was last reopened)
     dbo.sp_SalesOrder_Reopen       NEW: Billed, not despatched -> Sales Confirmed
     crm.fn_OrderChangeBlock        NEW: why a sales order cannot take a quotation's change (NULL = it can)
     crm.fn_Quotation_IsOrderChange NEW: 1 = a draft or sent revision made after the accepted one
     crm.sp_Quotation_Revise        copied from 43_Delivery_Address.sql: + an accepted revision of a
                                    converted lead whose order is open; the number is the highest + 1
     crm.sp_Quotation_Save          copied from 43_Delivery_Address.sql: + saves an order-change revision
     crm.sp_Quotation_SetStatus     copied from 20_Transaction_Toolbar.sql: + sent / cancelled for an
                                    order-change revision
     crm.sp_Quotation_Get           copied from 43_Delivery_Address.sql: + order columns (SalesOrderId,
                                    OrderNo, OrderStatus, OrderChangeBlock, IsOrderChange, CanReviseForOrder)
     crm.sp_Quotation_ChangeCheck   NEW: may this revision update its sales order (returns the order)
     crm.sp_Quotation_ChangeFinish  NEW: the revision Accepted, the one before it Superseded, a lead note
   Nothing that worked before works differently: a quotation of an open lead and a sales order not
   billed behave as before.

   Runs AFTER 47_Mobile_Optional_Sales.sql. Run in EACH company database (select it in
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
ELSE IF OBJECT_ID('dbo.SalesOrders') IS NULL OR OBJECT_ID('dbo.Despatches') IS NULL OR OBJECT_ID('dbo.SalesDocuments') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with sales orders, despatches and documents.';
ELSE IF OBJECT_ID('crm.Quotations') IS NULL OR COL_LENGTH('crm.Quotations', 'DeliveryAddress') IS NULL OR COL_LENGTH('crm.Quotations', 'SentAt') IS NULL
    SET @problem = 'Run 20_Transaction_Toolbar.sql and 43_Delivery_Address.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF COL_LENGTH('dbo.SalesOrders', 'ReopenedAt') IS NULL
    ALTER TABLE dbo.SalesOrders ADD ReopenedAt DATETIME2(7) NULL;
GO
IF COL_LENGTH('dbo.SalesOrders', 'ReopenedBy') IS NULL
    ALTER TABLE dbo.SalesOrders ADD ReopenedBy INT NULL;
GO

/* A billed sales order that is not despatched goes back to Sales Confirmed, to be changed.
   Its invoice is kept as "Invoice (replaced)": a new invoice is attached before it is billed again. */
CREATE OR ALTER PROCEDURE dbo.sp_SalesOrder_Reopen
    @SalesOrderId INT,
    @UserId       INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRANSACTION;

    DECLARE @Current NVARCHAR(20), @OrderNo NVARCHAR(30);
    SELECT @Current = [Status], @OrderNo = OrderNo
    FROM dbo.SalesOrders WITH (UPDLOCK, HOLDLOCK)
    WHERE SalesOrderId = @SalesOrderId AND IsActive = 1;

    IF @Current IS NULL
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'Sales order not found.' AS Message; RETURN; END

    IF @Current IN ('Sales Order', 'Sales Confirmed')
    BEGIN ROLLBACK TRANSACTION; SELECT 1 AS Success, 'Sales order ' + @OrderNo + ' can be changed already.' AS Message; RETURN; END

    IF @Current <> 'Billed'
       OR EXISTS (SELECT 1 FROM dbo.Despatches WITH (UPDLOCK, HOLDLOCK) WHERE SalesOrderId = @SalesOrderId AND [Status] <> 'Cancelled')
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT 0 AS Success,
               'Sales order ' + @OrderNo + ' is ' + CASE WHEN @Current = 'Billed' THEN 'despatched' ELSE LOWER(@Current) END
               + ' and cannot be reopened.' AS Message;
        RETURN;
    END

    UPDATE dbo.SalesOrders
    SET [Status] = 'Sales Confirmed', ReopenedAt = DATEADD(MINUTE, 330, GETUTCDATE()), ReopenedBy = @UserId,
        UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE SalesOrderId = @SalesOrderId;

    -- the old invoice no longer answers for the order: kept, under another name
    UPDATE dbo.SalesDocuments
    SET DocumentType = N'Invoice (replaced)'
    WHERE SalesOrderId = @SalesOrderId AND DocumentType = N'Invoice' AND IsDeleted = 0;

    COMMIT TRANSACTION;
    SELECT 1 AS Success, 'Sales order ' + @OrderNo + ' reopened. Change it, attach the new invoice and mark it billed again.' AS Message;
END
GO

/* Why sales order @SalesOrderId cannot take a quotation's change; NULL = it can (not billed, not despatched). */
CREATE OR ALTER FUNCTION crm.fn_OrderChangeBlock (@SalesOrderId INT)
RETURNS NVARCHAR(200)
AS
BEGIN
    DECLARE @Status NVARCHAR(20), @OrderNo NVARCHAR(30);
    SELECT @Status = [Status], @OrderNo = OrderNo FROM dbo.SalesOrders WHERE SalesOrderId = @SalesOrderId AND IsActive = 1;

    IF @Status IS NULL RETURN N'The sales order of this lead was not found';
    IF EXISTS (SELECT 1 FROM dbo.Despatches WHERE SalesOrderId = @SalesOrderId AND [Status] <> 'Cancelled') OR @Status = 'Despatched'
        RETURN N'Sales order ' + @OrderNo + N' is despatched and cannot be changed';
    IF @Status = 'Billed'
        RETURN N'Sales order ' + @OrderNo + N' is billed. Reopen it for changes first';
    IF @Status NOT IN ('Sales Order', 'Sales Confirmed')
        RETURN N'Sales order ' + @OrderNo + N' is ' + LOWER(@Status) + N' and cannot be changed';
    RETURN NULL;
END
GO

/* 1 = a draft or sent revision of a converted lead, made after its accepted revision (it changes the sales order). */
CREATE OR ALTER FUNCTION crm.fn_Quotation_IsOrderChange (@QuotationId INT)
RETURNS BIT
AS
BEGIN
    RETURN CASE WHEN EXISTS (
        SELECT 1
        FROM crm.Quotations q
        INNER JOIN crm.Leads l ON l.LeadId = q.LeadId AND l.CompanyId = q.CompanyId
        WHERE q.QuotationId = @QuotationId AND q.Status IN ('Draft', 'Sent')
          AND l.Status = 'Converted' AND l.SalesOrderId IS NOT NULL
          AND EXISTS (SELECT 1 FROM crm.Quotations a
                      WHERE a.CompanyId = q.CompanyId AND a.QuotationNo = q.QuotationNo
                        AND a.RevisionNo < q.RevisionNo AND a.Status = 'Accepted'))
        THEN 1 ELSE 0 END;
END
GO

/* copied from 43_Delivery_Address.sql; changed: an accepted revision of a converted lead whose order is open */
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

    DECLARE @LeadId INT, @QuotationNo NVARCHAR(20), @RevisionNo INT, @Status NVARCHAR(20), @LeadStatus NVARCHAR(20), @Converting DATETIME2, @ConvertNeedsCheck BIT,
            @SalesOrderId INT;
    SELECT @LeadId = q.LeadId, @QuotationNo = q.QuotationNo, @RevisionNo = q.RevisionNo, @Status = q.Status,
           @LeadStatus = l.Status, @Converting = l.ConvertingAt, @ConvertNeedsCheck = l.ConvertNeedsCheck, @SalesOrderId = l.SalesOrderId
    FROM crm.Quotations q WITH (UPDLOCK, HOLDLOCK)
    INNER JOIN crm.Leads l WITH (UPDLOCK, HOLDLOCK) ON l.LeadId = q.LeadId AND l.CompanyId = @CompanyId
    WHERE q.QuotationId = @QuotationId AND q.CompanyId = @CompanyId
      AND (@IsManager = 1 OR l.OwnerUserId = @UserId) AND l.LocationId = @LocationId;

    IF @LeadId IS NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Quotation not found' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    /* the accepted revision of a converted lead, or a sent revision that changes its sales order: revised while that
       order is not billed or despatched */
    DECLARE @ForOrder BIT = CASE WHEN @LeadStatus = 'Converted' AND @SalesOrderId IS NOT NULL
                                      AND (@Status = 'Accepted' OR (@Status = 'Sent' AND crm.fn_Quotation_IsOrderChange(@QuotationId) = 1))
                                 THEN 1 ELSE 0 END;

    IF @ForOrder = 1
    BEGIN
        DECLARE @Block NVARCHAR(200) = crm.fn_OrderChangeBlock(@SalesOrderId);
        IF @Block IS NOT NULL
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS BIT) AS Success, @Block AS Message, CAST(0 AS INT) AS Id; RETURN;
        END
        -- a cancelled later revision does not count; a draft or sent one does (change that one)
        IF EXISTS (SELECT 1 FROM crm.Quotations WHERE CompanyId = @CompanyId AND QuotationNo = @QuotationNo AND RevisionNo > @RevisionNo AND Status <> 'Cancelled')
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS BIT) AS Success, N'A newer revision of this quotation is open already: change that one' AS Message, CAST(0 AS INT) AS Id; RETURN;
        END
    END
    ELSE
    BEGIN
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
    END

    -- after a cancelled revision the number goes on from the highest
    DECLARE @NewRevision INT = 1 + (SELECT MAX(RevisionNo) FROM crm.Quotations WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId AND QuotationNo = @QuotationNo);

    INSERT INTO crm.Quotations (CompanyId, LeadId, QuotationNo, RevisionNo, QuoteDate, ValidUntil, IsInterState, SubTotal, DiscountTotal,
                                TaxableTotal, CGST, SGST, IGST, GrandTotal, Terms, ReferenceNo, PaymentDueDate, CustomerGstin, PricesIncludeGst, WarrantyText, OptionalItems, DeliveryAddress, Status, CreatedBy)
    SELECT @CompanyId, LeadId, QuotationNo, @NewRevision, CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE), ValidUntil, IsInterState,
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

    -- an accepted revision stays Accepted until the new one is put on the sales order (crm.sp_Quotation_ChangeFinish)
    IF @Status <> 'Accepted'
        UPDATE crm.Quotations
        SET Status = 'Superseded', UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE QuotationId = @QuotationId AND CompanyId = @CompanyId;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'Revision ' + CAST(@NewRevision AS NVARCHAR(10)) + N' made' AS Message, @NewId AS Id;
END
GO

/* copied from 43_Delivery_Address.sql; changed: an order-change revision of a converted lead is saved */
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

    DECLARE @LeadStatus NVARCHAR(20), @Converting DATETIME2, @ConvertNeedsCheck BIT, @SalesOrderId INT;
    SELECT @LeadStatus = Status, @Converting = ConvertingAt, @ConvertNeedsCheck = ConvertNeedsCheck, @SalesOrderId = SalesOrderId FROM crm.Leads WITH (UPDLOCK, HOLDLOCK)
    WHERE LeadId = @LeadId AND CompanyId = @CompanyId AND (@IsManager = 1 OR OwnerUserId = @UserId) AND LocationId = @LocationId;

    IF @LeadStatus IS NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Lead not found' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    /* a draft revision that changes the sales order of a converted lead, while that order is not billed or despatched */
    DECLARE @ChangeBlock NVARCHAR(200) = CASE WHEN ISNULL(@QuotationId, 0) > 0 AND @LeadStatus = 'Converted'
                                                    AND crm.fn_Quotation_IsOrderChange(@QuotationId) = 1
                                              THEN ISNULL(crm.fn_OrderChangeBlock(@SalesOrderId), N'') END;
    IF @ChangeBlock <> N''
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, @ChangeBlock AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    IF (@LeadStatus IN ('Converted', 'Lost') AND @ChangeBlock IS NULL)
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

/* copied from 20_Transaction_Toolbar.sql; changed: an order-change revision is marked sent or cancelled */
CREATE OR ALTER PROCEDURE crm.sp_Quotation_SetStatus
    @CompanyId   INT,
    @QuotationId INT,
    @UserId      INT,
    @IsManager   BIT,
    @LocationId INT,
    @Status      NVARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Status = LTRIM(RTRIM(ISNULL(@Status, '')));

    IF @Status NOT IN ('Sent', 'Rejected', 'Cancelled')
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'A quotation can be marked sent, rejected or cancelled' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    BEGIN TRANSACTION;

    DECLARE @LeadId INT, @QuotationNo NVARCHAR(20), @Current NVARCHAR(20), @LeadStatus NVARCHAR(20), @Converting DATETIME2, @ConvertNeedsCheck BIT;
    SELECT @LeadId = q.LeadId, @QuotationNo = q.QuotationNo, @Current = q.Status, @LeadStatus = l.Status, @Converting = l.ConvertingAt,
           @ConvertNeedsCheck = l.ConvertNeedsCheck
    FROM crm.Quotations q WITH (UPDLOCK, HOLDLOCK)
    INNER JOIN crm.Leads l WITH (UPDLOCK, HOLDLOCK) ON l.LeadId = q.LeadId AND l.CompanyId = @CompanyId
    WHERE q.QuotationId = @QuotationId AND q.CompanyId = @CompanyId
      AND (@IsManager = 1 OR l.OwnerUserId = @UserId) AND l.LocationId = @LocationId;

    IF @LeadId IS NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Quotation not found' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    /* a revision that changes the sales order of a converted lead: sent while the order is open, cancelled at any time */
    DECLARE @OrderChange BIT = CASE WHEN @LeadStatus = 'Converted' THEN crm.fn_Quotation_IsOrderChange(@QuotationId) ELSE 0 END;
    IF @OrderChange = 1
    BEGIN
        DECLARE @Block NVARCHAR(200) = CASE WHEN @Status = 'Sent'
                                            THEN crm.fn_OrderChangeBlock((SELECT SalesOrderId FROM crm.Leads WHERE LeadId = @LeadId AND CompanyId = @CompanyId)) END;
        IF @Status = 'Rejected' SET @Block = N'Cancel this revision instead: the sales order keeps the accepted one';
        IF @Block IS NOT NULL
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS BIT) AS Success, @Block AS Message, CAST(0 AS INT) AS Id; RETURN;
        END
    END

    IF (@LeadStatus IN ('Converted', 'Lost') AND @OrderChange = 0)
       OR NOT (@Converting IS NULL OR (@Converting < DATEADD(MINUTE, -15, SYSUTCDATETIME()) AND @ConvertNeedsCheck = 0))
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success,
               CASE WHEN @ConvertNeedsCheck = 1 THEN N'A manager must check the sales orders for this lead first'
                    ELSE N'A converted or lost lead cannot be changed' END AS Message,
               CAST(0 AS INT) AS Id; RETURN;
    END

    IF NOT ((@Status = 'Sent' AND @Current IN ('Draft', 'Rejected'))
         OR (@Status = 'Rejected' AND @Current = 'Sent')
         OR (@Status = 'Cancelled' AND @Current IN ('Draft', 'Sent', 'Rejected')))
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'A ' + LOWER(@Current) + N' quotation cannot be marked ' + LOWER(@Status) AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    UPDATE crm.Quotations
    SET Status = @Status, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE()),
        SentAt = CASE WHEN @Status = 'Sent' THEN DATEADD(MINUTE, 330, GETUTCDATE()) ELSE SentAt END
    WHERE QuotationId = @QuotationId AND CompanyId = @CompanyId;

    IF @Status = 'Sent' AND @LeadStatus IN ('New', 'Contacted', 'Qualified')
    BEGIN
        UPDATE crm.Leads
        SET Status = 'Quotation', UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
        WHERE LeadId = @LeadId AND CompanyId = @CompanyId;

        INSERT INTO crm.LeadStatusHistory (CompanyId, LeadId, FromStatus, ToStatus, ChangedBy, Note)
        VALUES (@CompanyId, @LeadId, @LeadStatus, 'Quotation', @UserId, N'Quotation ' + @QuotationNo + N' sent');
    END

    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'Quotation marked ' + LOWER(@Status) AS Message, @QuotationId AS Id;
END
GO

/* copied from 43_Delivery_Address.sql; changed: the sales order of the lead and what may change it */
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
                     THEN 1 ELSE 0 END AS BIT) AS IsLatest,
           -- the sales order of a converted lead, and what may change it
           so.SalesOrderId, so.OrderNo, so.[Status] AS OrderStatus,
           CASE WHEN so.SalesOrderId IS NOT NULL THEN crm.fn_OrderChangeBlock(so.SalesOrderId) END AS OrderChangeBlock,
           crm.fn_Quotation_IsOrderChange(q.QuotationId) AS IsOrderChange,
           CAST(CASE WHEN q.Status = 'Accepted' AND l.Status = 'Converted' AND so.SalesOrderId IS NOT NULL
                      AND NOT EXISTS (SELECT 1 FROM crm.Quotations q3
                                      WHERE q3.CompanyId = @CompanyId AND q3.QuotationNo = q.QuotationNo
                                        AND q3.RevisionNo > q.RevisionNo AND q3.Status <> 'Cancelled')
                     THEN 1 ELSE 0 END AS BIT) AS CanReviseForOrder
    FROM crm.Quotations q
    INNER JOIN crm.Leads l ON l.LeadId = q.LeadId AND l.CompanyId = @CompanyId AND l.IsDeleted = 0
    LEFT JOIN dbo.SalesOrders so ON so.SalesOrderId = l.SalesOrderId AND so.IsActive = 1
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

/* May this revision update the sales order of its lead? Id = the order when it may. */
CREATE OR ALTER PROCEDURE crm.sp_Quotation_ChangeCheck
    @CompanyId   INT,
    @QuotationId INT,
    @UserId      INT,
    @IsManager   BIT,
    @LocationId  INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @LeadStatus NVARCHAR(20), @SalesOrderId INT, @Status NVARCHAR(20);
    SELECT @LeadStatus = l.Status, @SalesOrderId = l.SalesOrderId, @Status = q.Status
    FROM crm.Quotations q
    INNER JOIN crm.Leads l ON l.LeadId = q.LeadId AND l.CompanyId = @CompanyId AND l.IsDeleted = 0
    WHERE q.QuotationId = @QuotationId AND q.CompanyId = @CompanyId
      AND (@IsManager = 1 OR l.OwnerUserId = @UserId) AND l.LocationId = @LocationId;

    IF @LeadStatus IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Quotation not found' AS Message, CAST(0 AS INT) AS Id; RETURN; END

    IF crm.fn_Quotation_IsOrderChange(@QuotationId) = 0
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'Only a draft or sent revision made after the accepted one can update the sales order' AS Message,
               CAST(0 AS INT) AS Id; RETURN;
    END

    DECLARE @Block NVARCHAR(200) = crm.fn_OrderChangeBlock(@SalesOrderId);
    IF @Block IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, @Block AS Message, CAST(0 AS INT) AS Id; RETURN; END

    SELECT CAST(1 AS BIT) AS Success, N'The sales order can be updated' AS Message, @SalesOrderId AS Id;
END
GO

/* After the sales order took the revision's lines: the revision Accepted, the accepted one before it Superseded, a note on the lead. */
CREATE OR ALTER PROCEDURE crm.sp_Quotation_ChangeFinish
    @CompanyId    INT,
    @QuotationId  INT,
    @UserId       INT,
    @IsManager    BIT,
    @LocationId   INT,
    @SalesOrderId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRANSACTION;

    DECLARE @LeadId INT, @QuotationNo NVARCHAR(20), @RevisionNo INT, @OrderNo NVARCHAR(30);
    SELECT @LeadId = q.LeadId, @QuotationNo = q.QuotationNo, @RevisionNo = q.RevisionNo
    FROM crm.Quotations q WITH (UPDLOCK, HOLDLOCK)
    INNER JOIN crm.Leads l WITH (UPDLOCK, HOLDLOCK) ON l.LeadId = q.LeadId AND l.CompanyId = @CompanyId AND l.IsDeleted = 0
    WHERE q.QuotationId = @QuotationId AND q.CompanyId = @CompanyId AND l.SalesOrderId = @SalesOrderId
      AND (@IsManager = 1 OR l.OwnerUserId = @UserId) AND l.LocationId = @LocationId;

    IF @LeadId IS NULL OR crm.fn_Quotation_IsOrderChange(@QuotationId) = 0
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'This revision cannot be marked accepted' AS Message, CAST(0 AS INT) AS Id; RETURN;
    END

    SET @OrderNo = (SELECT OrderNo FROM dbo.SalesOrders WHERE SalesOrderId = @SalesOrderId);

    UPDATE crm.Quotations
    SET Status = 'Superseded', UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE CompanyId = @CompanyId AND QuotationNo = @QuotationNo AND RevisionNo < @RevisionNo AND Status = 'Accepted';

    UPDATE crm.Quotations
    SET Status = 'Accepted', UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE QuotationId = @QuotationId AND CompanyId = @CompanyId;

    INSERT INTO crm.LeadStatusHistory (CompanyId, LeadId, FromStatus, ToStatus, ChangedBy, Note)
    VALUES (@CompanyId, @LeadId, 'Converted', 'Converted', @UserId,
            N'Sales order ' + ISNULL(@OrderNo, N'') + N' changed to quotation ' + @QuotationNo + N' / R' + CAST(@RevisionNo AS NVARCHAR(10)));

    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success,
           N'Sales order ' + ISNULL(@OrderNo, N'') + N' updated to ' + @QuotationNo + N' / R' + CAST(@RevisionNo AS NVARCHAR(10)) AS Message,
           @QuotationId AS Id;
END
GO

PRINT 'Change of a quotation or sales order before despatch applied.';
GO
SET NOEXEC OFF;
GO
