/* =============================================================================
   ProjectDB (company database) · Despatch: driver phone number, several serials per unit
   -----------------------------------------------------------------------------
   CHANGES
     dbo.Despatches, dbo.ServiceDespatches   + DriverPhone NVARCHAR(20) NULL
     dbo.sp_Despatch_Create   a unit may carry several serial numbers (e.g. the indoor and
                              the outdoor unit of an AC), kept in its SerialNumber joined with
                              ' / ' (100 characters in all). The "entered more than once" and
                              "already registered" checks look at each serial on its own.
                              Searches use LIKE, so they find any one of them already.
     Copied with the driver phone added (stored next to DriverName, read back with it):
       dbo.sp_Despatch_Create            from 30_Sales_Order_Workflow.sql
       dbo.sp_Despatch_GetById           from 23_Sales_Documents_Despatch_Mode.sql
       dbo.sp_SalesOrder_GetById         from 29_Document_Print.sql
       dbo.sp_ServiceDespatch_List       from 25_Unified_Despatch.sql
       dbo.sp_ServiceDespatch_Create     from 25_Unified_Despatch.sql
       dbo.sp_Despatch_AddDetails        from 25_Unified_Despatch.sql
       dbo.sp_ServiceDespatch_AddDetails from 25_Unified_Despatch.sql
     Nothing else in them changes.

   Runs AFTER 35_Product_Hsn_Gst.sql. Run in EACH company database (select it in SSMS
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
ELSE IF OBJECT_ID('dbo.Locations') IS NULL OR OBJECT_ID('dbo.Despatches') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with despatches.';
ELSE IF OBJECT_ID('dbo.ServiceDespatches') IS NULL OR COL_LENGTH('dbo.Despatches', 'DetailsAddedBy') IS NULL
    SET @problem = 'Run 25_Unified_Despatch.sql and the scripts after it first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF COL_LENGTH('dbo.Despatches', 'DriverPhone') IS NULL
    ALTER TABLE dbo.Despatches ADD DriverPhone NVARCHAR(20) NULL;
GO
IF COL_LENGTH('dbo.ServiceDespatches', 'DriverPhone') IS NULL
    ALTER TABLE dbo.ServiceDespatches ADD DriverPhone NVARCHAR(20) NULL;
GO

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
            @BillAddress NVARCHAR(500), @BillCity NVARCHAR(100), @BillState NVARCHAR(100), @BillPin NVARCHAR(10), @BillContact NVARCHAR(20);
    SELECT @OrderNo = OrderNo, @OrderDate = OrderDate, @CustomerId = CustomerId, @Status = [Status],
           @BillAddress = BillingAddress, @BillCity = City, @BillState = [State], @BillPin = PinCode, @BillContact = ContactNumber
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

    SET @DeliveryAddress = ISNULL(NULLIF(LTRIM(RTRIM(@DeliveryAddress)), ''),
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
                 PurchaseDate, WarrantyExpiryDate, IsActive, CreatedAt, UpdatedAt)
            VALUES
                (@CustomerId, @PName, @Serial, @PBrand, @PModel, @PModel, @PCategory,
                 @OrderDate, @WarrantyEnd, 1, @Now, @Now);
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

CREATE OR ALTER PROCEDURE dbo.sp_Despatch_GetById
    @DespatchId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    SELECT d.DespatchId, d.DespatchNo, d.DespatchDate, d.DeliveryAddress, d.ContactPerson, d.ContactNumber,
           d.TransporterName, d.VehicleNo, d.DriverName, d.DriverPhone, d.TrackingNo, d.DespatchMode, d.ReferenceDate, d.Remarks, d.[Status],
           so.SalesOrderId, so.OrderNo, so.OrderDate, so.GrandTotal, so.PaymentMode,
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

CREATE OR ALTER PROCEDURE dbo.sp_SalesOrder_GetById
    @SalesOrderId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    SELECT so.SalesOrderId, so.OrderNo, so.OrderDate, so.[Status], so.PaymentMode, so.PaymentDueDate, so.ReferenceNo,
           so.CustomerId, c.CustomerName, c.MobileNumber AS CustomerMobile, c.Email AS CustomerEmail,
           so.ContactNumber, so.GSTIN, so.BillingAddress, so.City, so.[State], so.PinCode, so.IsInterState, so.Notes, so.Terms, so.WarrantyText,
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

CREATE OR ALTER PROCEDURE dbo.sp_ServiceDespatch_List
    @Stage      NVARCHAR(12)  = 'Pending',   -- Pending | Despatched
    @SourceType NVARCHAR(10)  = NULL,        -- Spare | Repair | NULL = both
    @SearchTerm NVARCHAR(100) = NULL,
    @FromDate   DATE          = NULL,
    @ToDate     DATE          = NULL,
    @PageNumber INT           = 1,
    @PageSize   INT           = 20
AS
BEGIN
    SET NOCOUNT ON;
    SET @SearchTerm = NULLIF(LTRIM(RTRIM(@SearchTerm)), '');
    SET @SourceType = NULLIF(LTRIM(RTRIM(@SourceType)), '');
    SET @PageNumber = CASE WHEN ISNULL(@PageNumber, 0) < 1 THEN 1 ELSE @PageNumber END;
    SET @PageSize   = CASE WHEN ISNULL(@PageSize, 0) BETWEEN 1 AND 200 THEN @PageSize ELSE 20 END;

    ;WITH Requests AS
    (
        SELECT 'Spare' AS SourceType, r.RequestId AS SourceId, r.ComplaintId, c.ComplaintNumber,
               ISNULL(r.PartName, sp.PartName) AS PartName, ISNULL(r.PartNumber, sp.PartNumber) AS PartReference,
               r.Quantity, r.UrgencyLevel, r.[Status], u.FullName AS TechnicianName,
               cu.CustomerName, cu.MobileNumber AS CustomerMobile,
               COALESCE(r.ApprovedAt, r.RequestedAt, r.CreatedAt) AS ReadyAt, r.UpdatedAt,
               CAST(COALESCE(r.UnitPrice, sp.UnitPrice) AS DECIMAL(18,2)) AS UnitPrice, sp.StockQuantity,
               CAST(r.Remarks AS NVARCHAR(1000)) AS RequestNotes, CAST(NULL AS NVARCHAR(1000)) AS StatusNotes,
               COALESCE(r.RequestedAt, r.CreatedAt) AS RequestedAt, r.ApprovedAt, appr.FullName AS ApprovedByName,
               c.Subject AS ComplaintSubject, pr.ProductName, pr.SerialNumber AS ProductSerial,
               cu.Address AS CustomerAddress, cu.City AS CustomerCity, u.MobileNumber AS TechnicianMobile
        FROM dbo.SparePartRequests r
        LEFT JOIN dbo.SpareParts sp  ON sp.SparePartId = r.SparePartId
        LEFT JOIN dbo.Complaints c   ON c.ComplaintId = r.ComplaintId
        LEFT JOIN dbo.Products pr    ON pr.ProductId = c.ProductId
        LEFT JOIN dbo.Customers cu   ON cu.CustomerId = c.CustomerId
        LEFT JOIN dbo.Technicians t  ON t.TechnicianId = r.TechnicianId
        LEFT JOIN dbo.Users u        ON u.UserId = t.UserId
        LEFT JOIN dbo.Users appr     ON appr.UserId = r.ApprovedBy
        WHERE (@Stage = 'Pending' AND r.[Status] = 'Approved')
           OR (@Stage = 'Despatched' AND r.[Status] IN ('Dispatched', 'Used'))

        UNION ALL

        SELECT 'Repair', r.RepairRequestId, r.ComplaintId, c.ComplaintNumber,
               r.PartName, r.PartSerialNumber,
               1, NULL, r.[Status], u.FullName,
               cu.CustomerName, cu.MobileNumber,
               ISNULL(r.UpdatedAt, r.CreatedAt), r.UpdatedAt,
               CAST(NULL AS DECIMAL(18,2)), CAST(NULL AS INT),
               CAST(r.Notes AS NVARCHAR(1000)), CAST(r.StatusNotes AS NVARCHAR(1000)),
               r.CreatedAt, NULL, NULL,
               c.Subject, pr.ProductName, pr.SerialNumber,
               cu.Address, cu.City, u.MobileNumber
        FROM dbo.RepairPartRequests r
        LEFT JOIN dbo.Complaints c   ON c.ComplaintId = r.ComplaintId
        LEFT JOIN dbo.Products pr    ON pr.ProductId = COALESCE(r.ProductId, c.ProductId)
        LEFT JOIN dbo.Customers cu   ON cu.CustomerId = COALESCE(r.CustomerId, c.CustomerId)
        LEFT JOIN dbo.Technicians t  ON t.TechnicianId = r.TechnicianId
        LEFT JOIN dbo.Users u        ON u.UserId = t.UserId
        WHERE (@Stage = 'Pending' AND r.[Status] = 'Repaired')
           OR (@Stage = 'Despatched' AND r.[Status] IN ('Dispatched', 'Delivered', 'Resolved'))
    )
    SELECT q.SourceType, q.SourceId, q.ComplaintId, q.ComplaintNumber, q.PartName, q.PartReference, q.Quantity,
           q.UrgencyLevel, q.[Status], q.TechnicianName, q.CustomerName, q.CustomerMobile, q.ReadyAt,
           d.ServiceDespatchId, d.DespatchNo, ISNULL(d.DespatchDate, CAST(q.UpdatedAt AS DATE)) AS DespatchDate,
           d.DespatchMode, d.ReferenceNo, d.ReferenceDate, d.TransporterName, d.VehicleNo, d.DriverName, d.DriverPhone, d.Remarks,
           q.UnitPrice, q.StockQuantity, q.RequestNotes, q.StatusNotes, q.RequestedAt, q.ApprovedAt, q.ApprovedByName,
           q.ComplaintSubject, q.ProductName, q.ProductSerial, q.CustomerAddress, q.CustomerCity, q.TechnicianMobile,
           d.CreatedAt AS DespatchedAt, despatcher.FullName AS DespatchedByName, ISNULL(d.AddedLater, 0) AS AddedLater,
           COUNT(*) OVER() AS TotalCount
    FROM Requests q
    LEFT JOIN dbo.ServiceDespatches d ON d.SourceType = q.SourceType AND d.SourceId = q.SourceId
    LEFT JOIN dbo.Users despatcher ON despatcher.UserId = d.CreatedBy
    WHERE (@SourceType IS NULL OR q.SourceType = @SourceType)
      AND (@Stage = 'Pending' OR @FromDate IS NULL OR ISNULL(d.DespatchDate, CAST(q.UpdatedAt AS DATE)) >= @FromDate)
      AND (@Stage = 'Pending' OR @ToDate   IS NULL OR ISNULL(d.DespatchDate, CAST(q.UpdatedAt AS DATE)) <= @ToDate)
      AND (@SearchTerm IS NULL
           OR q.PartName        LIKE '%' + @SearchTerm + '%'
           OR q.PartReference   LIKE '%' + @SearchTerm + '%'
           OR q.ComplaintNumber LIKE '%' + @SearchTerm + '%'
           OR q.CustomerName    LIKE '%' + @SearchTerm + '%'
           OR q.CustomerMobile  LIKE '%' + @SearchTerm + '%'
           OR q.TechnicianName  LIKE '%' + @SearchTerm + '%'
           OR q.ComplaintSubject LIKE '%' + @SearchTerm + '%'
           OR q.ProductName     LIKE '%' + @SearchTerm + '%'
           OR q.ProductSerial   LIKE '%' + @SearchTerm + '%'
           OR q.CustomerCity    LIKE '%' + @SearchTerm + '%'
           OR d.DespatchNo      LIKE '%' + @SearchTerm + '%'
           OR d.ReferenceNo     LIKE '%' + @SearchTerm + '%')
    ORDER BY CASE WHEN @Stage = 'Pending' THEN q.ReadyAt END ASC,
             CASE WHEN @Stage = 'Despatched' THEN ISNULL(d.DespatchDate, CAST(q.UpdatedAt AS DATE)) END DESC,
             q.SourceType, q.SourceId DESC
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_ServiceDespatch_Create
    @SourceType      NVARCHAR(10),
    @SourceId        INT,
    @DespatchDate    DATE,
    @DespatchMode    NVARCHAR(30),
    @ReferenceNo     NVARCHAR(100) = NULL,
    @ReferenceDate   DATE          = NULL,
    @TransporterName NVARCHAR(150) = NULL,
    @VehicleNo       NVARCHAR(50)  = NULL,
    @DriverName      NVARCHAR(150) = NULL,
    @DriverPhone      NVARCHAR(20)  = NULL,
    @Remarks         NVARCHAR(500) = NULL,
    @UserId          INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Now DATETIME2(7) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Status NVARCHAR(50), @ComplaintId INT, @Earliest DATE, @Ready NVARCHAR(20);

    BEGIN TRANSACTION;

    IF @SourceType = 'Spare'
    BEGIN
        SET @Ready = 'Approved';
        SELECT @Status = [Status], @ComplaintId = ComplaintId, @Earliest = CAST(COALESCE(ApprovedAt, RequestedAt, CreatedAt) AS DATE)
        FROM dbo.SparePartRequests WITH (UPDLOCK, HOLDLOCK) WHERE RequestId = @SourceId;
    END
    ELSE IF @SourceType = 'Repair'
    BEGIN
        SET @Ready = 'Repaired';
        SELECT @Status = [Status], @ComplaintId = ComplaintId, @Earliest = CAST(CreatedAt AS DATE)
        FROM dbo.RepairPartRequests WITH (UPDLOCK, HOLDLOCK) WHERE RepairRequestId = @SourceId;
    END

    IF @Status IS NULL
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'Request not found.' AS Message, NULL AS ServiceDespatchId, NULL AS DespatchNo; RETURN; END
    IF @Status <> @Ready
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'Only a request that is ' + @Ready + ' can be despatched. This one is ' + @Status + '.' AS Message, NULL AS ServiceDespatchId, NULL AS DespatchNo; RETURN; END
    IF @Earliest IS NOT NULL AND @DespatchDate < @Earliest
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'Despatch date cannot be before ' + CONVERT(NVARCHAR(11), @Earliest, 106) + '.' AS Message, NULL AS ServiceDespatchId, NULL AS DespatchNo; RETURN; END

    DECLARE @Prefix NVARCHAR(20) = 'SDP-' + CONVERT(NVARCHAR(8), CAST(@Now AS DATE), 112) + '-';
    DECLARE @Next INT = ISNULL((SELECT MAX(CAST(RIGHT(DespatchNo, 4) AS INT))
                                FROM dbo.ServiceDespatches WITH (UPDLOCK, HOLDLOCK)
                                WHERE DespatchNo LIKE @Prefix + '%'), 0) + 1;
    DECLARE @No NVARCHAR(30) = @Prefix + RIGHT('0000' + CAST(@Next AS NVARCHAR(10)), 4);

    INSERT INTO dbo.ServiceDespatches
        (DespatchNo, SourceType, SourceId, ComplaintId, DespatchDate, DespatchMode, ReferenceNo, ReferenceDate,
         TransporterName, VehicleNo, DriverName, DriverPhone, Remarks, CreatedBy)
    VALUES
        (@No, @SourceType, @SourceId, @ComplaintId, @DespatchDate, @DespatchMode, @ReferenceNo, @ReferenceDate,
         @TransporterName, @VehicleNo, @DriverName, @DriverPhone, @Remarks, @UserId);
    DECLARE @Id INT = SCOPE_IDENTITY();

    IF @SourceType = 'Spare'
        UPDATE dbo.SparePartRequests SET [Status] = 'Dispatched', UpdatedAt = @Now WHERE RequestId = @SourceId;
    ELSE
        UPDATE dbo.RepairPartRequests SET [Status] = 'Dispatched', StatusNotes = ISNULL(@Remarks, 'Despatch ' + @No), UpdatedAt = @Now WHERE RepairRequestId = @SourceId;

    COMMIT TRANSACTION;
    SELECT 1 AS Success, 'Despatch ' + @No + ' saved.' AS Message, @Id AS ServiceDespatchId, @No AS DespatchNo;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Despatch_AddDetails
    @DespatchId      INT,
    @DespatchMode    NVARCHAR(30),
    @ReferenceNo     NVARCHAR(100),
    @ReferenceDate   DATE          = NULL,
    @TransporterName NVARCHAR(150) = NULL,
    @VehicleNo       NVARCHAR(50)  = NULL,
    @DriverName      NVARCHAR(150) = NULL,
    @DriverPhone      NVARCHAR(20)  = NULL,
    @UserId          INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Mode NVARCHAR(30), @Reference NVARCHAR(100), @Found BIT = 0;

    BEGIN TRANSACTION;
    SELECT @Found = 1, @Mode = NULLIF(LTRIM(RTRIM(DespatchMode)), ''), @Reference = NULLIF(LTRIM(RTRIM(TrackingNo)), '')
    FROM dbo.Despatches WITH (UPDLOCK, HOLDLOCK) WHERE DespatchId = @DespatchId;

    IF @Found = 0
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'Despatch not found.' AS Message; RETURN; END
    IF @Mode IS NOT NULL AND @Reference IS NOT NULL
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'This despatch already has its mode and reference.' AS Message; RETURN; END

    UPDATE dbo.Despatches
    SET DespatchMode    = ISNULL(@Mode, @DespatchMode),
        TrackingNo      = ISNULL(@Reference, @ReferenceNo),
        ReferenceDate   = ISNULL(ReferenceDate, @ReferenceDate),
        TransporterName = ISNULL(TransporterName, @TransporterName),
        VehicleNo       = ISNULL(VehicleNo, @VehicleNo),
        DriverName      = ISNULL(DriverName, @DriverName),
        DriverPhone      = ISNULL(DriverPhone, @DriverPhone),
        DetailsAddedBy  = @UserId,
        DetailsAddedAt  = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE DespatchId = @DespatchId;

    COMMIT TRANSACTION;
    SELECT 1 AS Success, 'Despatch details added.' AS Message;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_ServiceDespatch_AddDetails
    @SourceType      NVARCHAR(10),
    @SourceId        INT,
    @DespatchDate    DATE,
    @DespatchMode    NVARCHAR(30),
    @ReferenceNo     NVARCHAR(100),
    @ReferenceDate   DATE          = NULL,
    @TransporterName NVARCHAR(150) = NULL,
    @VehicleNo       NVARCHAR(50)  = NULL,
    @DriverName      NVARCHAR(150) = NULL,
    @DriverPhone      NVARCHAR(20)  = NULL,
    @Remarks         NVARCHAR(500) = NULL,
    @UserId          INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @Now DATETIME2(7) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Status NVARCHAR(50), @ComplaintId INT, @Earliest DATE, @RowId INT, @Reference NVARCHAR(100);

    BEGIN TRANSACTION;
    IF @SourceType = 'Spare'
        SELECT @Status = [Status], @ComplaintId = ComplaintId, @Earliest = CAST(COALESCE(ApprovedAt, RequestedAt, CreatedAt) AS DATE)
        FROM dbo.SparePartRequests WITH (UPDLOCK, HOLDLOCK) WHERE RequestId = @SourceId;
    ELSE IF @SourceType = 'Repair'
        SELECT @Status = [Status], @ComplaintId = ComplaintId, @Earliest = CAST(CreatedAt AS DATE)
        FROM dbo.RepairPartRequests WITH (UPDLOCK, HOLDLOCK) WHERE RepairRequestId = @SourceId;

    IF @Status IS NULL
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'Request not found.' AS Message; RETURN; END
    IF NOT ((@SourceType = 'Spare' AND @Status IN ('Dispatched', 'Used'))
         OR (@SourceType = 'Repair' AND @Status IN ('Dispatched', 'Delivered', 'Resolved')))
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'This request has not been despatched.' AS Message; RETURN; END
    IF @Earliest IS NOT NULL AND @DespatchDate < @Earliest
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'Despatch date cannot be before ' + CONVERT(NVARCHAR(11), @Earliest, 106) + '.' AS Message; RETURN; END

    SELECT @RowId = ServiceDespatchId, @Reference = NULLIF(LTRIM(RTRIM(ReferenceNo)), '')
    FROM dbo.ServiceDespatches WITH (UPDLOCK, HOLDLOCK) WHERE SourceType = @SourceType AND SourceId = @SourceId;

    IF @RowId IS NOT NULL AND @Reference IS NOT NULL
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'This despatch already has its mode and reference.' AS Message; RETURN; END

    IF @RowId IS NOT NULL
        UPDATE dbo.ServiceDespatches
        SET ReferenceNo     = @ReferenceNo,
            ReferenceDate   = ISNULL(ReferenceDate, @ReferenceDate),
            TransporterName = ISNULL(TransporterName, @TransporterName),
            VehicleNo       = ISNULL(VehicleNo, @VehicleNo),
            DriverName      = ISNULL(DriverName, @DriverName),
            DriverPhone      = ISNULL(DriverPhone, @DriverPhone),
            Remarks         = ISNULL(Remarks, @Remarks),
            AddedLater      = 1
        WHERE ServiceDespatchId = @RowId;
    ELSE
    BEGIN
        DECLARE @Prefix NVARCHAR(20) = 'SDP-' + CONVERT(NVARCHAR(8), CAST(@Now AS DATE), 112) + '-';
        DECLARE @Next INT = ISNULL((SELECT MAX(CAST(RIGHT(DespatchNo, 4) AS INT))
                                    FROM dbo.ServiceDespatches WITH (UPDLOCK, HOLDLOCK)
                                    WHERE DespatchNo LIKE @Prefix + '%'), 0) + 1;
        INSERT INTO dbo.ServiceDespatches
            (DespatchNo, SourceType, SourceId, ComplaintId, DespatchDate, DespatchMode, ReferenceNo, ReferenceDate,
             TransporterName, VehicleNo, DriverName, DriverPhone, Remarks, CreatedBy, AddedLater)
        VALUES
            (@Prefix + RIGHT('0000' + CAST(@Next AS NVARCHAR(10)), 4), @SourceType, @SourceId, @ComplaintId, @DespatchDate,
             @DespatchMode, @ReferenceNo, @ReferenceDate, @TransporterName, @VehicleNo, @DriverName, @DriverPhone, @Remarks, @UserId, 1);
    END

    COMMIT TRANSACTION;
    SELECT 1 AS Success, 'Despatch details added.' AS Message;
END
GO

PRINT 'Despatch driver phone applied.';
GO
SET NOEXEC OFF;
GO
