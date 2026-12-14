/* =============================================================================
   ProjectDB (company database) · 59 · Cancel a despatch
   -----------------------------------------------------------------------------
   A despatch saved by mistake can be cancelled with a reason. The record is kept as
   Cancelled and everything the despatch made is taken back in one transaction:

     Sales despatch   the bill goes back to Billed, its units leave the customer's products
                      (warranty ends, serial numbers can be used again), the installation
                      ticket is cancelled and its technicians are taken off it
     Spare part       the request goes back to Approved
     Repaired part    the request goes back to Repaired
     Stock            is not changed: a despatch does not change it

   Refused once the installation has started, a unit has another ticket / repair / warranty
   return / service request, the spare part is Used or the repaired part is Delivered.

   OFF until "Allow Cancelling Despatch" is switched on under Settings › Sales.

   CHANGES
     dbo.Despatches                     new columns CancelledAt, CancelledBy, CancelReason
     dbo.ServiceDespatchCancellations   NEW: a cancelled spare or repair despatch is moved here,
                                        so that its request can be despatched again
     SystemSettings                     NEW row Sales.AllowCancellingDespatch = false
     dbo.sp_Despatch_Cancel             NEW
     dbo.sp_ServiceDespatch_Cancel      NEW
     Copied and changed: sp_Despatch_GetAll, sp_Despatch_GetById, sp_Despatch_AddDetails,
     sp_ServiceDespatch_Create, sp_ServiceDespatch_AddDetails, sp_ServiceDespatch_List,
     sp_SalesOrder_GetAll, sp_SalesOrder_GetById, sp_SalesDocument_Save, sp_Customer_GetProducts

   Runs AFTER 54_Schema_History.sql. Run in EACH company database (select it in SSMS
   first; no USE on purpose). SAFE TO RE-RUN.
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
ELSE IF OBJECT_ID('dbo.Despatches') IS NULL OR OBJECT_ID('dbo.SalesOrders') IS NULL OR OBJECT_ID('dbo.SystemSettings') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with despatches.';
ELSE IF OBJECT_ID('dbo.ServiceDespatches') IS NULL OR COL_LENGTH('dbo.ServiceDespatches', 'DriverPhone') IS NULL
    SET @problem = 'Run 36_Despatch_Driver_Phone.sql first.';
ELSE IF COL_LENGTH('dbo.SalesOrders', 'DeliveryAddress') IS NULL
    SET @problem = 'Run 43_Delivery_Address.sql first.';
ELSE IF COL_LENGTH('dbo.SalesOrders', 'ReopenedAt') IS NULL
    SET @problem = 'Run 48_Change_Before_Despatch.sql first.';
ELSE IF OBJECT_ID('crm.Quotations') IS NULL
    SET @problem = 'Run 14_CRM.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF COL_LENGTH('dbo.Despatches', 'CancelledAt') IS NULL
    ALTER TABLE dbo.Despatches ADD CancelledAt DATETIME2(7) NULL;
GO
IF COL_LENGTH('dbo.Despatches', 'CancelledBy') IS NULL
    ALTER TABLE dbo.Despatches ADD CancelledBy INT NULL;
GO
IF COL_LENGTH('dbo.Despatches', 'CancelReason') IS NULL
    ALTER TABLE dbo.Despatches ADD CancelReason NVARCHAR(500) NULL;
GO

IF OBJECT_ID('dbo.ServiceDespatchCancellations') IS NULL
BEGIN
    CREATE TABLE dbo.ServiceDespatchCancellations
    (
        CancellationId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ServiceDespatchCancellations PRIMARY KEY,
        ServiceDespatchId INT            NOT NULL CONSTRAINT UQ_ServiceDespatchCancellations_Despatch UNIQUE,
        DespatchNo        NVARCHAR(30)   NOT NULL,
        SourceType        NVARCHAR(10)   NOT NULL,
        SourceId          INT            NOT NULL,
        ComplaintId       INT            NULL,
        DespatchDate      DATE           NOT NULL,
        DespatchMode      NVARCHAR(30)   NOT NULL,
        ReferenceNo       NVARCHAR(100)  NULL,
        ReferenceDate     DATE           NULL,
        TransporterName   NVARCHAR(150)  NULL,
        VehicleNo         NVARCHAR(50)   NULL,
        DriverName        NVARCHAR(150)  NULL,
        DriverPhone       NVARCHAR(20)   NULL,
        Remarks           NVARCHAR(500)  NULL,
        AddedLater        BIT            NOT NULL CONSTRAINT DF_ServiceDespatchCancellations_AddedLater DEFAULT (0),
        CreatedBy         INT            NULL,
        CreatedAt         DATETIME2(7)   NOT NULL,
        CancelReason      NVARCHAR(500)  NOT NULL,
        CancelledBy       INT            NULL,
        CancelledAt       DATETIME2(7)   NOT NULL CONSTRAINT DF_ServiceDespatchCancellations_CancelledAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
        CompanyId         INT            NOT NULL CONSTRAINT DF_ServiceDespatchCancellations_CompanyId  DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'CompanyId')), 0)),
        ProjectId         INT            NOT NULL CONSTRAINT DF_ServiceDespatchCancellations_ProjectId  DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
        LocationId        INT            NOT NULL CONSTRAINT DF_ServiceDespatchCancellations_LocationId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'LocationId')), 0))
    );
    CREATE INDEX IX_ServiceDespatchCancellations_Source ON dbo.ServiceDespatchCancellations (SourceType, SourceId);
END
GO

/* location-scoped like the despatches themselves */
IF EXISTS (SELECT 1 FROM sys.security_policies WHERE name = 'TenantScopePolicy')
   AND OBJECT_ID('Security.fn_LocationScope') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.security_predicates WHERE target_object_id = OBJECT_ID('dbo.ServiceDespatchCancellations'))
    EXEC (N'ALTER SECURITY POLICY Security.TenantScopePolicy ADD FILTER PREDICATE Security.fn_LocationScope(ProjectId, LocationId) ON dbo.ServiceDespatchCancellations;');
GO

/* off until it is switched on under Settings › Sales; a re-run never changes it back */
IF NOT EXISTS (SELECT 1 FROM dbo.SystemSettings WHERE SettingKey = 'Sales.AllowCancellingDespatch')
    INSERT INTO dbo.SystemSettings (SettingKey, SettingValue, SettingGroup, DataType, Description, IsEditable, ModifiedDate)
    VALUES ('Sales.AllowCancellingDespatch', N'false', 'Sales', 'bool',
            N'A person with the Delete right of Despatch can cancel a despatch, with a reason, until its installation starts or its spare part is used', 1,
            DATEADD(MINUTE, 330, GETUTCDATE()));
GO

/* Cancels a sales despatch. @CheckOnly = 1 changes nothing and only says whether it can be.
   First result: Success, Message. Second result: every reason it is refused. */
CREATE OR ALTER PROCEDURE dbo.sp_Despatch_Cancel
    @DespatchId INT,
    @Reason     NVARCHAR(500) = NULL,
    @UserId     INT           = NULL,
    @CheckOnly  BIT           = 0
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Now DATETIME2(7) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Reasons TABLE (Seq INT IDENTITY(1,1), Reason NVARCHAR(300));
    SET @Reason = NULLIF(LTRIM(RTRIM(@Reason)), '');

    IF NOT EXISTS (SELECT 1 FROM dbo.SystemSettings
                   WHERE SettingKey = 'Sales.AllowCancellingDespatch' AND LOWER(LTRIM(RTRIM(SettingValue))) IN ('true', '1', 'yes'))
    BEGIN
        SELECT 0 AS Success, N'Cancelling a despatch is switched off. It is switched on under Settings › Sales.' AS Message;
        SELECT Reason FROM @Reasons; RETURN;
    END
    IF @CheckOnly = 0 AND @Reason IS NULL
    BEGIN SELECT 0 AS Success, 'Please enter the reason.' AS Message; SELECT Reason FROM @Reasons; RETURN; END

    BEGIN TRANSACTION;

    DECLARE @DespatchNo NVARCHAR(30), @Status NVARCHAR(20), @SalesOrderId INT, @TicketId INT;
    /* the bill first, as every step that changes it does: two people never cancel and reopen at once */
    SELECT @SalesOrderId = SalesOrderId FROM dbo.Despatches WHERE DespatchId = @DespatchId;
    DECLARE @OrderNo NVARCHAR(30), @OrderStatus NVARCHAR(20);
    SELECT @OrderNo = OrderNo, @OrderStatus = [Status]
    FROM dbo.SalesOrders WITH (UPDLOCK, HOLDLOCK) WHERE SalesOrderId = @SalesOrderId;
    SELECT @DespatchNo = DespatchNo, @Status = [Status], @TicketId = InstallationComplaintId
    FROM dbo.Despatches WITH (UPDLOCK, HOLDLOCK) WHERE DespatchId = @DespatchId;

    IF @DespatchNo IS NULL
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'Despatch not found.' AS Message; SELECT Reason FROM @Reasons; RETURN; END
    IF @Status = 'Cancelled'
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, @DespatchNo + ' is already cancelled.' AS Message; SELECT Reason FROM @Reasons; RETURN; END

    IF ISNULL(@OrderStatus, '') <> 'Despatched'
        INSERT INTO @Reasons (Reason) VALUES ('Bill ' + ISNULL(@OrderNo, '') + ' is ' + ISNULL(@OrderStatus, 'not found') + ', not Despatched.');

    /* the installation: an assignment alone is not work, a visit, photo, part or payment is */
    DECLARE @TicketNo NVARCHAR(50), @TicketStatusId INT, @TicketStatus NVARCHAR(50), @CancelledId INT;
    SELECT TOP 1 @CancelledId = StatusId FROM dbo.ComplaintStatuses WHERE StatusName = 'Cancelled' ORDER BY StatusId;
    IF @TicketId IS NOT NULL
    BEGIN
        SELECT @TicketNo = ISNULL(ISNULL(c.ComplaintNumber, c.ComplaintNo), ''), @TicketStatusId = c.StatusId
        FROM dbo.Complaints c WITH (UPDLOCK, HOLDLOCK) WHERE c.ComplaintId = @TicketId;
        SELECT @TicketStatus = StatusName FROM dbo.ComplaintStatuses WHERE StatusId = @TicketStatusId;

        IF @TicketStatus IN ('WorkCompleted', 'Closed')
            INSERT INTO @Reasons (Reason) VALUES ('Installation ' + @TicketNo + ' is ' + CASE @TicketStatus WHEN 'Closed' THEN 'closed.' ELSE 'completed.' END);
        ELSE IF EXISTS (SELECT 1 FROM dbo.TechnicianAssignments WITH (UPDLOCK, HOLDLOCK) WHERE ComplaintId = @TicketId AND [Status] IN ('InProgress', 'Completed'))
             OR EXISTS (SELECT 1 FROM dbo.TechnicianSiteArrivals WHERE ComplaintId = @TicketId)
             OR EXISTS (SELECT 1 FROM dbo.ServiceImages          WHERE ComplaintId = @TicketId)
             OR EXISTS (SELECT 1 FROM dbo.SparePartRequests      WHERE ComplaintId = @TicketId)
             OR EXISTS (SELECT 1 FROM dbo.RepairPartRequests     WHERE ComplaintId = @TicketId)
             OR EXISTS (SELECT 1 FROM dbo.ComplaintPayments      WHERE ComplaintId = @TicketId)
            INSERT INTO @Reasons (Reason) VALUES ('The technician has started installation ' + @TicketNo + '.');
        ELSE IF @CancelledId IS NULL
            INSERT INTO @Reasons (Reason) VALUES ('This database has no ticket status Cancelled for installation ' + @TicketNo + '.');
    END

    /* a unit the customer has already come back with */
    INSERT INTO @Reasons (Reason)
    SELECT TOP 10 r.Reason FROM
    (
        SELECT di.DespatchItemId, 1 AS Kind, 'Serial ' + di.SerialNumber + ' has another ticket: ' + ISNULL(ISNULL(c.ComplaintNumber, c.ComplaintNo), '') + '.' AS Reason
        FROM dbo.DespatchItems di
        INNER JOIN dbo.Complaints c ON c.ProductId = di.ProductId
        WHERE di.DespatchId = @DespatchId AND c.ComplaintId <> ISNULL(@TicketId, 0)
          AND ISNULL(c.IsActive, 1) = 1 AND ISNULL(c.StatusId, 0) <> ISNULL(@CancelledId, -1)
        UNION ALL
        SELECT di.DespatchItemId, 2, 'Serial ' + di.SerialNumber + ' has a part sent for repair.'
        FROM dbo.DespatchItems di
        WHERE di.DespatchId = @DespatchId
          AND EXISTS (SELECT 1 FROM dbo.RepairPartRequests p WHERE p.ProductId = di.ProductId AND p.ComplaintId <> ISNULL(@TicketId, 0))
        UNION ALL
        SELECT di.DespatchItemId, 3, 'Serial ' + di.SerialNumber + ' has a warranty return.'
        FROM dbo.DespatchItems di
        WHERE di.DespatchId = @DespatchId AND EXISTS (SELECT 1 FROM dbo.WarrantyReturns w WHERE w.ProductId = di.ProductId)
        UNION ALL
        SELECT di.DespatchItemId, 4, 'Serial ' + di.SerialNumber + ' has a service request of the customer.'
        FROM dbo.DespatchItems di
        WHERE di.DespatchId = @DespatchId
          AND EXISTS (SELECT 1 FROM dbo.CustomerServiceRequests s WHERE s.ProductId = di.ProductId AND ISNULL(s.IsActive, 1) = 1)
    ) r
    ORDER BY r.Kind, r.DespatchItemId;

    IF EXISTS (SELECT 1 FROM @Reasons)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT 0 AS Success, @DespatchNo + ' cannot be cancelled.' AS Message;
        SELECT Reason FROM @Reasons ORDER BY Seq;
        RETURN;
    END
    IF @CheckOnly = 1
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT 1 AS Success, @DespatchNo + ' can be cancelled.' AS Message;
        SELECT Reason FROM @Reasons;
        RETURN;
    END

    UPDATE dbo.Despatches
    SET [Status] = 'Cancelled', CancelledAt = @Now, CancelledBy = @UserId, CancelReason = @Reason
    WHERE DespatchId = @DespatchId;

    UPDATE dbo.SalesOrders SET [Status] = 'Billed', UpdatedAt = @Now WHERE SalesOrderId = @SalesOrderId;

    /* the units leave the customer's products: no warranty, and the serial numbers are free again */
    UPDATE p SET IsActive = 0, UpdatedAt = @Now
    FROM dbo.Products p
    INNER JOIN dbo.DespatchItems di ON di.ProductId = p.ProductId
    WHERE di.DespatchId = @DespatchId;

    IF @TicketId IS NOT NULL
    BEGIN
        IF ISNULL(@TicketStatusId, 0) <> @CancelledId
        BEGIN
            UPDATE dbo.Complaints SET StatusId = @CancelledId, UpdatedAt = @Now WHERE ComplaintId = @TicketId;
            INSERT INTO dbo.ComplaintTimeline (ComplaintId, StatusId, Remarks, ActionBy, ActionAt, CreatedAt, UpdatedAt)
            VALUES (@TicketId, @CancelledId, 'Despatch ' + @DespatchNo + ' was cancelled: ' + @Reason, @UserId, @Now, @Now, @Now);
        END

        DECLARE @Off TABLE (AssignmentId INT, TechnicianId INT, AssignmentRole NVARCHAR(20));
        UPDATE dbo.TechnicianAssignments
        SET [Status] = 'Removed', UpdatedAt = @Now
        OUTPUT inserted.AssignmentId, inserted.TechnicianId, inserted.AssignmentRole INTO @Off
        WHERE ComplaintId = @TicketId AND ISNULL([Status], '') NOT IN ('Removed', 'Cancelled', 'Completed');

        INSERT INTO dbo.AssignmentAuditLog (AssignmentId, ComplaintId, [Action], OldTechnicianId, OldRole, ChangedBy, Remarks)
        SELECT AssignmentId, @TicketId, 'Removed', TechnicianId, AssignmentRole, @UserId, LEFT('Despatch ' + @DespatchNo + ' was cancelled: ' + @Reason, 500)
        FROM @Off;

        /* free again when this was their only job, as when a technician is unassigned */
        UPDATE tp SET AvailabilityStatus = 1
        FROM dbo.TechnicianProfiles tp
        INNER JOIN dbo.Technicians t ON t.UserId = tp.UserId
        INNER JOIN @Off o ON o.TechnicianId = t.TechnicianId
        WHERE tp.AvailabilityStatus = 2
          AND NOT EXISTS (SELECT 1 FROM dbo.TechnicianAssignments a
                          WHERE a.TechnicianId = t.TechnicianId AND a.[Status] NOT IN ('Removed', 'Cancelled', 'Completed'));

        UPDATE dbo.Schedules SET IsActive = 0, ModifiedBy = @UserId, ModifiedDate = @Now WHERE ComplaintId = @TicketId AND ISNULL(IsActive, 1) = 1;
    END

    COMMIT TRANSACTION;
    SELECT 1 AS Success, 'Despatch ' + @DespatchNo + ' cancelled. Bill ' + @OrderNo + ' waits for despatch again.' AS Message;
    SELECT Reason FROM @Reasons;
END
GO

/* Cancels the despatch of a spare part or a repaired part. The same two results as above. */
CREATE OR ALTER PROCEDURE dbo.sp_ServiceDespatch_Cancel
    @ServiceDespatchId INT,
    @Reason            NVARCHAR(500) = NULL,
    @UserId            INT           = NULL,
    @CheckOnly         BIT           = 0
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Now DATETIME2(7) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Reasons TABLE (Seq INT IDENTITY(1,1), Reason NVARCHAR(300));
    SET @Reason = NULLIF(LTRIM(RTRIM(@Reason)), '');

    IF NOT EXISTS (SELECT 1 FROM dbo.SystemSettings
                   WHERE SettingKey = 'Sales.AllowCancellingDespatch' AND LOWER(LTRIM(RTRIM(SettingValue))) IN ('true', '1', 'yes'))
    BEGIN
        SELECT 0 AS Success, N'Cancelling a despatch is switched off. It is switched on under Settings › Sales.' AS Message;
        SELECT Reason FROM @Reasons; RETURN;
    END
    IF @CheckOnly = 0 AND @Reason IS NULL
    BEGIN SELECT 0 AS Success, 'Please enter the reason.' AS Message; SELECT Reason FROM @Reasons; RETURN; END

    BEGIN TRANSACTION;

    DECLARE @DespatchNo NVARCHAR(30), @SourceType NVARCHAR(10), @SourceId INT, @Status NVARCHAR(50), @BackTo NVARCHAR(20);
    SELECT @SourceType = SourceType, @SourceId = SourceId FROM dbo.ServiceDespatches WHERE ServiceDespatchId = @ServiceDespatchId;

    /* the request first, then its despatch: the order the despatch itself takes them in */
    IF @SourceType = 'Spare'
        SELECT @Status = [Status], @BackTo = 'Approved' FROM dbo.SparePartRequests WITH (UPDLOCK, HOLDLOCK) WHERE RequestId = @SourceId;
    ELSE IF @SourceType = 'Repair'
        SELECT @Status = [Status], @BackTo = 'Repaired' FROM dbo.RepairPartRequests WITH (UPDLOCK, HOLDLOCK) WHERE RepairRequestId = @SourceId;
    SELECT @DespatchNo = DespatchNo FROM dbo.ServiceDespatches WITH (UPDLOCK, HOLDLOCK) WHERE ServiceDespatchId = @ServiceDespatchId;

    IF @DespatchNo IS NULL
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT @DespatchNo = DespatchNo FROM dbo.ServiceDespatchCancellations WHERE ServiceDespatchId = @ServiceDespatchId;
        SELECT 0 AS Success, ISNULL(@DespatchNo + ' is already cancelled.', 'Despatch not found.') AS Message;
        SELECT Reason FROM @Reasons; RETURN;
    END

    IF ISNULL(@Status, '') <> 'Dispatched'
        INSERT INTO @Reasons (Reason)
        VALUES (CASE WHEN @Status IS NULL THEN 'Its request was not found.'
                     ELSE 'The ' + CASE @SourceType WHEN 'Spare' THEN 'spare' ELSE 'repaired' END + ' part is marked ' + @Status + '.' END);

    IF EXISTS (SELECT 1 FROM @Reasons) OR @CheckOnly = 1
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CASE WHEN EXISTS (SELECT 1 FROM @Reasons) THEN 0 ELSE 1 END AS Success,
               @DespatchNo + CASE WHEN EXISTS (SELECT 1 FROM @Reasons) THEN ' cannot be cancelled.' ELSE ' can be cancelled.' END AS Message;
        SELECT Reason FROM @Reasons ORDER BY Seq; RETURN;
    END

    INSERT INTO dbo.ServiceDespatchCancellations
        (ServiceDespatchId, DespatchNo, SourceType, SourceId, ComplaintId, DespatchDate, DespatchMode, ReferenceNo, ReferenceDate,
         TransporterName, VehicleNo, DriverName, DriverPhone, Remarks, AddedLater, CreatedBy, CreatedAt,
         CancelReason, CancelledBy, CancelledAt, CompanyId, ProjectId, LocationId)
    SELECT ServiceDespatchId, DespatchNo, SourceType, SourceId, ComplaintId, DespatchDate, DespatchMode, ReferenceNo, ReferenceDate,
           TransporterName, VehicleNo, DriverName, DriverPhone, Remarks, AddedLater, CreatedBy, CreatedAt,
           @Reason, @UserId, @Now, CompanyId, ProjectId, LocationId
    FROM dbo.ServiceDespatches WHERE ServiceDespatchId = @ServiceDespatchId;

    DELETE FROM dbo.ServiceDespatches WHERE ServiceDespatchId = @ServiceDespatchId;

    IF @SourceType = 'Spare'
        UPDATE dbo.SparePartRequests SET [Status] = @BackTo, UpdatedAt = @Now WHERE RequestId = @SourceId;
    ELSE
        UPDATE dbo.RepairPartRequests
        SET [Status] = @BackTo, StatusNotes = 'Despatch ' + @DespatchNo + ' was cancelled: ' + @Reason, UpdatedAt = @Now
        WHERE RepairRequestId = @SourceId;

    COMMIT TRANSACTION;
    SELECT 1 AS Success,
           'Despatch ' + @DespatchNo + ' cancelled. The ' + CASE @SourceType WHEN 'Spare' THEN 'spare' ELSE 'repaired' END
           + ' part is ' + @BackTo + ' and waits for despatch again.' AS Message;
    SELECT Reason FROM @Reasons;
END
GO

/* ── procedures copied from earlier scripts ───────────────────────────────── */
/* copied from 23_Sales_Documents_Despatch_Mode.sql; changed: @Status (Despatched unless Cancelled is asked for) and the cancellation */
CREATE OR ALTER PROCEDURE dbo.sp_Despatch_GetAll
    @SearchTerm NVARCHAR(100) = NULL,
    @FromDate   DATE          = NULL,
    @ToDate     DATE          = NULL,
    @PageNumber INT           = 1,
    @PageSize   INT           = 20,
    @Status     NVARCHAR(20)  = 'Despatched'   -- Despatched | Cancelled
AS
BEGIN
    SET NOCOUNT ON;
    SET @SearchTerm = NULLIF(LTRIM(RTRIM(@SearchTerm)), '');
    SET @PageNumber = CASE WHEN ISNULL(@PageNumber, 0) < 1 THEN 1 ELSE @PageNumber END;
    SET @PageSize   = CASE WHEN ISNULL(@PageSize, 0) BETWEEN 1 AND 200 THEN @PageSize ELSE 20 END;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    SELECT d.DespatchId, d.DespatchNo, d.DespatchDate, d.[Status], d.TransporterName, d.VehicleNo, d.TrackingNo, d.DespatchMode, d.ReferenceDate,
           so.SalesOrderId, so.OrderNo, so.OrderDate, so.GrandTotal,
           c.CustomerId, c.CustomerName, c.MobileNumber AS CustomerMobile, so.City,
           (SELECT COUNT(*) FROM dbo.DespatchItems di WHERE di.DespatchId = d.DespatchId) AS UnitCount,
           (SELECT MIN(di.WarrantyEndDate) FROM dbo.DespatchItems di WHERE di.DespatchId = d.DespatchId) AS WarrantyEndDate,
           CASE WHEN (SELECT MIN(di.WarrantyEndDate) FROM dbo.DespatchItems di WHERE di.DespatchId = d.DespatchId) >= @Today
                THEN 'In Warranty' ELSE 'Expired' END AS WarrantyStatus,
           d.InstallationComplaintId, cm.ComplaintNumber AS InstallationComplaintNo,
           cs.StatusName AS InstallationStatus, cs.StatusColor AS InstallationStatusColor,
           (SELECT STRING_AGG(u2.FullName, ', ')
            FROM dbo.TechnicianAssignments ta2
            INNER JOIN dbo.Technicians t2 ON ta2.TechnicianId = t2.TechnicianId
            INNER JOIN dbo.Users u2 ON t2.UserId = u2.UserId
            WHERE ta2.ComplaintId = cm.ComplaintId AND ta2.[Status] NOT IN ('Cancelled', 'Removed')) AS AssignedTechnicians,
           d.CreatedAt, d.CancelledAt, d.CancelReason, cb.FullName AS CancelledByName,
           COUNT(*) OVER() AS TotalCount
    FROM dbo.Despatches d
    INNER JOIN dbo.SalesOrders so      ON so.SalesOrderId = d.SalesOrderId
    INNER JOIN dbo.Customers c         ON c.CustomerId = so.CustomerId
    LEFT JOIN dbo.Complaints cm        ON cm.ComplaintId = d.InstallationComplaintId
    LEFT JOIN dbo.ComplaintStatuses cs ON cs.StatusId = cm.StatusId
    LEFT JOIN dbo.Users cb             ON cb.UserId = d.CancelledBy
    WHERE ((@Status = 'Cancelled' AND d.[Status] = 'Cancelled') OR (ISNULL(@Status, '') <> 'Cancelled' AND d.[Status] <> 'Cancelled'))
      AND (@FromDate IS NULL OR d.DespatchDate >= @FromDate)
      AND (@ToDate   IS NULL OR d.DespatchDate <= @ToDate)
      AND (@SearchTerm IS NULL
           OR d.DespatchNo     LIKE '%' + @SearchTerm + '%'
           OR so.OrderNo       LIKE '%' + @SearchTerm + '%'
           OR d.TrackingNo     LIKE '%' + @SearchTerm + '%'
           OR c.CustomerName   LIKE '%' + @SearchTerm + '%'
           OR c.MobileNumber   LIKE '%' + @SearchTerm + '%'
           OR cm.ComplaintNumber LIKE '%' + @SearchTerm + '%'
           OR EXISTS (SELECT 1 FROM dbo.DespatchItems di WHERE di.DespatchId = d.DespatchId AND di.SerialNumber LIKE '%' + @SearchTerm + '%'))
    ORDER BY d.DespatchId DESC
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END
GO

/* copied from 43_Delivery_Address.sql; changed: the cancellation, the later despatch of the same bill, and CancelEnabled */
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
           d.CreatedAt, d.CancelledAt, d.CancelReason, cb.FullName AS CancelledByName,
           CAST(ISNULL((SELECT TOP 1 CASE WHEN LOWER(LTRIM(RTRIM(ss.SettingValue))) IN ('true', '1', 'yes') THEN 1 ELSE 0 END
                        FROM dbo.SystemSettings ss WHERE ss.SettingKey = 'Sales.AllowCancellingDespatch'), 0) AS BIT) AS CancelEnabled,
           later.DespatchId AS LaterDespatchId, later.DespatchNo AS LaterDespatchNo
    FROM dbo.Despatches d
    INNER JOIN dbo.SalesOrders so      ON so.SalesOrderId = d.SalesOrderId
    INNER JOIN dbo.Customers c         ON c.CustomerId = so.CustomerId
    LEFT JOIN dbo.Complaints cm        ON cm.ComplaintId = d.InstallationComplaintId
    LEFT JOIN dbo.ComplaintStatuses cs ON cs.StatusId = cm.StatusId
    LEFT JOIN dbo.Users cb             ON cb.UserId = d.CancelledBy
    /* a cancelled despatch: the one the bill went out with after it */
    OUTER APPLY (SELECT TOP 1 n.DespatchId, n.DespatchNo FROM dbo.Despatches n
                 WHERE d.[Status] = 'Cancelled' AND n.SalesOrderId = d.SalesOrderId AND n.[Status] <> 'Cancelled'
                 ORDER BY n.DespatchId DESC) later
    WHERE d.DespatchId = @DespatchId;

    SELECT di.DespatchItemId, di.SalesOrderItemId, di.ProductId, di.SerialNumber,
           i.ProductName, i.Brand, i.Model, i.Category, i.HsnSac,
           di.WarrantyMonths, di.WarrantyStartDate, di.WarrantyEndDate,
           CASE WHEN d.[Status] = 'Cancelled' THEN 'Cancelled' WHEN di.WarrantyEndDate >= @Today THEN 'In Warranty' ELSE 'Expired' END AS WarrantyStatus,
           CASE WHEN d.[Status] = 'Cancelled' THEN NULL ELSE DATEDIFF(DAY, @Today, di.WarrantyEndDate) END AS WarrantyDaysLeft
    FROM dbo.DespatchItems di
    INNER JOIN dbo.Despatches d      ON d.DespatchId = di.DespatchId
    INNER JOIN dbo.SalesOrderItems i ON i.SalesOrderItemId = di.SalesOrderItemId
    WHERE di.DespatchId = @DespatchId
    ORDER BY di.DespatchItemId;
END
GO

/* copied from 36_Despatch_Driver_Phone.sql; changed: a cancelled despatch is refused */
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
    DECLARE @Mode NVARCHAR(30), @Reference NVARCHAR(100), @Found BIT = 0, @Status NVARCHAR(20);

    BEGIN TRANSACTION;
    SELECT @Found = 1, @Status = [Status], @Mode = NULLIF(LTRIM(RTRIM(DespatchMode)), ''), @Reference = NULLIF(LTRIM(RTRIM(TrackingNo)), '')
    FROM dbo.Despatches WITH (UPDLOCK, HOLDLOCK) WHERE DespatchId = @DespatchId;

    IF @Found = 0
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'Despatch not found.' AS Message; RETURN; END
    IF @Status = 'Cancelled'
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'This despatch is cancelled.' AS Message; RETURN; END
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

/* copied from 36_Despatch_Driver_Phone.sql; changed: the number of a cancelled despatch is not used again */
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
    DECLARE @Next INT = ISNULL((SELECT MAX(CAST(RIGHT(n.DespatchNo, 4) AS INT))
                                FROM (SELECT DespatchNo FROM dbo.ServiceDespatches WITH (UPDLOCK, HOLDLOCK) WHERE DespatchNo LIKE @Prefix + '%'
                                      UNION ALL
                                      SELECT DespatchNo FROM dbo.ServiceDespatchCancellations WHERE DespatchNo LIKE @Prefix + '%') n), 0) + 1;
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

/* copied from 36_Despatch_Driver_Phone.sql; changed: the number of a cancelled despatch is not used again */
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
        DECLARE @Next INT = ISNULL((SELECT MAX(CAST(RIGHT(n.DespatchNo, 4) AS INT))
                                    FROM (SELECT DespatchNo FROM dbo.ServiceDespatches WITH (UPDLOCK, HOLDLOCK) WHERE DespatchNo LIKE @Prefix + '%'
                                          UNION ALL
                                          SELECT DespatchNo FROM dbo.ServiceDespatchCancellations WHERE DespatchNo LIKE @Prefix + '%') n), 0) + 1;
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

/* copied from 36_Despatch_Driver_Phone.sql; changed: the stage Cancelled, and CancelEnabled */
CREATE OR ALTER PROCEDURE dbo.sp_ServiceDespatch_List
    @Stage      NVARCHAR(12)  = 'Pending',   -- Pending | Despatched | Cancelled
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
           OR (@Stage = 'Cancelled' AND EXISTS (SELECT 1 FROM dbo.ServiceDespatchCancellations x WHERE x.SourceType = 'Spare' AND x.SourceId = r.RequestId))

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
           OR (@Stage = 'Cancelled' AND EXISTS (SELECT 1 FROM dbo.ServiceDespatchCancellations x WHERE x.SourceType = 'Repair' AND x.SourceId = r.RepairRequestId))
    ),
    /* the despatch of a request; under Cancelled each cancelled one is a line of its own */
    Sent AS
    (
        SELECT ServiceDespatchId, DespatchNo, SourceType, SourceId, DespatchDate, DespatchMode, ReferenceNo, ReferenceDate,
               TransporterName, VehicleNo, DriverName, DriverPhone, Remarks, CreatedBy, CreatedAt, AddedLater,
               CAST(NULL AS DATETIME2(7)) AS CancelledAt, CAST(NULL AS INT) AS CancelledBy, CAST(NULL AS NVARCHAR(500)) AS CancelReason
        FROM dbo.ServiceDespatches WHERE @Stage <> 'Cancelled'
        UNION ALL
        SELECT ServiceDespatchId, DespatchNo, SourceType, SourceId, DespatchDate, DespatchMode, ReferenceNo, ReferenceDate,
               TransporterName, VehicleNo, DriverName, DriverPhone, Remarks, CreatedBy, CreatedAt, AddedLater,
               CancelledAt, CancelledBy, CancelReason
        FROM dbo.ServiceDespatchCancellations WHERE @Stage = 'Cancelled'
    )
    SELECT q.SourceType, q.SourceId, q.ComplaintId, q.ComplaintNumber, q.PartName, q.PartReference, q.Quantity,
           q.UrgencyLevel, CASE WHEN @Stage = 'Cancelled' THEN 'Cancelled' ELSE q.[Status] END AS [Status], q.TechnicianName, q.CustomerName, q.CustomerMobile, q.ReadyAt,
           d.ServiceDespatchId, d.DespatchNo, ISNULL(d.DespatchDate, CAST(q.UpdatedAt AS DATE)) AS DespatchDate,
           d.DespatchMode, d.ReferenceNo, d.ReferenceDate, d.TransporterName, d.VehicleNo, d.DriverName, d.DriverPhone, d.Remarks,
           q.UnitPrice, q.StockQuantity, q.RequestNotes, q.StatusNotes, q.RequestedAt, q.ApprovedAt, q.ApprovedByName,
           q.ComplaintSubject, q.ProductName, q.ProductSerial, q.CustomerAddress, q.CustomerCity, q.TechnicianMobile,
           d.CreatedAt AS DespatchedAt, despatcher.FullName AS DespatchedByName, ISNULL(d.AddedLater, 0) AS AddedLater,
           d.CancelledAt, d.CancelReason, canceller.FullName AS CancelledByName,
           CAST(ISNULL((SELECT TOP 1 CASE WHEN LOWER(LTRIM(RTRIM(ss.SettingValue))) IN ('true', '1', 'yes') THEN 1 ELSE 0 END
                        FROM dbo.SystemSettings ss WHERE ss.SettingKey = 'Sales.AllowCancellingDespatch'), 0) AS BIT) AS CancelEnabled,
           COUNT(*) OVER() AS TotalCount
    FROM Requests q
    LEFT JOIN Sent d ON d.SourceType = q.SourceType AND d.SourceId = q.SourceId
    LEFT JOIN dbo.Users despatcher ON despatcher.UserId = d.CreatedBy
    LEFT JOIN dbo.Users canceller ON canceller.UserId = d.CancelledBy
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
             CASE WHEN @Stage = 'Cancelled' THEN d.DespatchNo END DESC,
             q.SourceType, q.SourceId DESC
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END
GO

/* copied from 51_Sales_Order_Search_Quotation.sql; changed: a cancelled despatch is not shown on the order */
CREATE OR ALTER PROCEDURE dbo.sp_SalesOrder_GetAll
    @SearchTerm NVARCHAR(100) = NULL,
    @Status     NVARCHAR(20)  = NULL,
    @FromDate   DATE          = NULL,
    @ToDate     DATE          = NULL,
    @PageNumber INT           = 1,
    @PageSize   INT           = 20
AS
BEGIN
    SET NOCOUNT ON;
    SET @SearchTerm = NULLIF(LTRIM(RTRIM(@SearchTerm)), '');
    SET @Status     = NULLIF(LTRIM(RTRIM(@Status)), '');
    SET @PageNumber = CASE WHEN ISNULL(@PageNumber, 0) < 1 THEN 1 ELSE @PageNumber END;
    SET @PageSize   = CASE WHEN ISNULL(@PageSize, 0) BETWEEN 1 AND 200 THEN @PageSize ELSE 20 END;

    SELECT so.SalesOrderId, so.OrderNo, so.OrderDate, so.[Status], so.PaymentMode, so.ReferenceNo,
           so.CustomerId, c.CustomerName, c.MobileNumber AS CustomerMobile, so.City,
           so.SubTotal, so.DiscountTotal, so.CGST, so.SGST, so.IGST, so.GrandTotal,
           (SELECT COUNT(*) FROM dbo.SalesOrderItems i WHERE i.SalesOrderId = so.SalesOrderId) AS LineCount,
           (SELECT SUM(i.Qty) FROM dbo.SalesOrderItems i WHERE i.SalesOrderId = so.SalesOrderId)  AS TotalQty,
           d.DespatchId, d.DespatchNo, d.DespatchDate,
           d.InstallationComplaintId, cm.ComplaintNumber AS InstallationComplaintNo, cs.StatusName AS InstallationStatus,
           so.CreatedAt,
           qt.QuotationNo, qt.RevisionNo AS QuotationRevision,
           COUNT(*) OVER() AS TotalCount
    FROM dbo.SalesOrders so
    INNER JOIN dbo.Customers c ON c.CustomerId = so.CustomerId
    OUTER APPLY (SELECT TOP 1 d.DespatchId, d.DespatchNo, d.DespatchDate, d.InstallationComplaintId
                 FROM dbo.Despatches d WHERE d.SalesOrderId = so.SalesOrderId AND d.[Status] <> 'Cancelled' ORDER BY d.DespatchId DESC) d
    LEFT JOIN dbo.Complaints cm        ON cm.ComplaintId = d.InstallationComplaintId
    LEFT JOIN dbo.ComplaintStatuses cs ON cs.StatusId = cm.StatusId
    /* the quotation the order came from: the accepted one of the converted lead */
    OUTER APPLY (SELECT TOP 1 q.QuotationNo, q.RevisionNo
                 FROM crm.Leads l INNER JOIN crm.Quotations q ON q.LeadId = l.LeadId
                 WHERE l.SalesOrderId = so.SalesOrderId AND q.Status = 'Accepted'
                 ORDER BY q.RevisionNo DESC, q.QuotationId DESC) qt
    WHERE so.IsActive = 1
      AND (@Status IS NULL OR so.[Status] = @Status)
      AND (@FromDate IS NULL OR so.OrderDate >= @FromDate)
      AND (@ToDate   IS NULL OR so.OrderDate <= @ToDate)
      AND (@SearchTerm IS NULL
           OR so.OrderNo        LIKE '%' + @SearchTerm + '%'
           OR c.CustomerName    LIKE '%' + @SearchTerm + '%'
           OR c.MobileNumber    LIKE '%' + @SearchTerm + '%'
           OR so.ReferenceNo    LIKE '%' + @SearchTerm + '%'
           -- any quotation number of the lead the order was converted from
           OR EXISTS (SELECT 1 FROM crm.Leads l INNER JOIN crm.Quotations q ON q.LeadId = l.LeadId
                      WHERE l.SalesOrderId = so.SalesOrderId AND q.QuotationNo LIKE '%' + @SearchTerm + '%')
           OR EXISTS (SELECT 1 FROM dbo.SalesOrderItems i WHERE i.SalesOrderId = so.SalesOrderId AND i.ProductName LIKE '%' + @SearchTerm + '%'))
    ORDER BY so.SalesOrderId DESC
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END
GO

/* copied from 43_Delivery_Address.sql; changed: units of a cancelled despatch are not counted; cancelled despatches come last, with their reason */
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
           (SELECT COUNT(*) FROM dbo.DespatchItems di WHERE di.SalesOrderItemId = i.SalesOrderItemId AND NOT EXISTS (SELECT 1 FROM dbo.Despatches x WHERE x.DespatchId = di.DespatchId AND x.[Status] = 'Cancelled')) AS DespatchedQty,
           (SELECT STRING_AGG(di.SerialNumber, ', ') FROM dbo.DespatchItems di WHERE di.SalesOrderItemId = i.SalesOrderItemId AND NOT EXISTS (SELECT 1 FROM dbo.Despatches x WHERE x.DespatchId = di.DespatchId AND x.[Status] = 'Cancelled')) AS SerialNumbers,
           (SELECT MIN(di.WarrantyStartDate) FROM dbo.DespatchItems di WHERE di.SalesOrderItemId = i.SalesOrderItemId AND NOT EXISTS (SELECT 1 FROM dbo.Despatches x WHERE x.DespatchId = di.DespatchId AND x.[Status] = 'Cancelled')) AS WarrantyStartDate,
           (SELECT MAX(di.WarrantyEndDate)   FROM dbo.DespatchItems di WHERE di.SalesOrderItemId = i.SalesOrderItemId AND NOT EXISTS (SELECT 1 FROM dbo.Despatches x WHERE x.DespatchId = di.DespatchId AND x.[Status] = 'Cancelled')) AS WarrantyEndDate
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
           d.CreatedAt, d.CancelledAt, d.CancelReason, cb.FullName AS CancelledByName
    FROM dbo.Despatches d
    LEFT JOIN dbo.Complaints cm        ON cm.ComplaintId = d.InstallationComplaintId
    LEFT JOIN dbo.ComplaintStatuses cs ON cs.StatusId = cm.StatusId
    LEFT JOIN dbo.Users cb             ON cb.UserId = d.CancelledBy
    WHERE d.SalesOrderId = @SalesOrderId
    ORDER BY CASE WHEN d.[Status] = 'Cancelled' THEN 1 ELSE 0 END, d.DespatchId DESC;
END
GO

/* copied from 23_Sales_Documents_Despatch_Mode.sql; changed: nothing is attached to a cancelled despatch */
CREATE OR ALTER PROCEDURE dbo.sp_SalesDocument_Save
    @SalesOrderId INT,
    @DespatchId   INT = NULL,
    @DocumentType NVARCHAR(40),
    @FileName     NVARCHAR(200),
    @Content      VARBINARY(MAX),
    @UserId       INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Status NVARCHAR(20);
    BEGIN TRANSACTION;

    SELECT @Status = [Status] FROM dbo.SalesOrders WITH (UPDLOCK, HOLDLOCK) WHERE SalesOrderId = @SalesOrderId;

    IF @Status IS NULL
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'Bill not found.' AS Message, 0 AS DocumentId; RETURN; END
    IF @Status = 'Cancelled'
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'This bill is cancelled.' AS Message, 0 AS DocumentId; RETURN; END
    IF @DespatchId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.Despatches WHERE DespatchId = @DespatchId AND SalesOrderId = @SalesOrderId AND [Status] <> 'Cancelled')
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'Despatch not found on this bill.' AS Message, 0 AS DocumentId; RETURN; END
    IF (SELECT COUNT(*) FROM dbo.SalesDocuments WHERE SalesOrderId = @SalesOrderId AND IsDeleted = 0) >= 20
    BEGIN ROLLBACK TRANSACTION; SELECT 0 AS Success, 'A bill can have at most 20 documents.' AS Message, 0 AS DocumentId; RETURN; END

    INSERT INTO dbo.SalesDocuments (SalesOrderId, DespatchId, DocumentType, FileName, FileSize, Content, UploadedBy)
    VALUES (@SalesOrderId, @DespatchId, @DocumentType, @FileName, DATALENGTH(@Content), @Content, @UserId);
    DECLARE @Id INT = SCOPE_IDENTITY();

    COMMIT TRANSACTION;
    SELECT 1 AS Success, 'Document added.' AS Message, @Id AS DocumentId;
END
GO

/* copied from New_Tenant_Database.sql; changed: a unit of a cancelled despatch is not a product of the customer */
CREATE OR ALTER PROCEDURE [dbo].[sp_Customer_GetProducts]
    @CustomerId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT p.ProductId, p.ProductName, p.SerialNumber, p.ModelNumber, p.Brand, p.Category,
           p.PurchaseDate, p.WarrantyExpiryDate, p.IsActive,
           CASE WHEN p.WarrantyExpiryDate >= CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE) THEN 1 ELSE 0 END AS IsUnderWarranty,
           (SELECT COUNT(*) FROM Complaints cmp WHERE cmp.ProductId = p.ProductId) AS TotalComplaints
    FROM Products p WHERE p.CustomerId = @CustomerId
      AND NOT (p.IsActive = 0 AND EXISTS (SELECT 1 FROM dbo.DespatchItems di
                                          INNER JOIN dbo.Despatches d ON d.DespatchId = di.DespatchId
                                          WHERE di.ProductId = p.ProductId AND d.[Status] = 'Cancelled'))
    ORDER BY p.IsActive DESC, p.CreatedAt DESC;
END;
GO

PRINT '59_Cancel_Despatch.sql done.';
GO
SET NOEXEC OFF;
GO
