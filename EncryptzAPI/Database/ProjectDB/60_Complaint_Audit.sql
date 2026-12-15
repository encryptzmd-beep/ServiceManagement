/* =============================================================================
   ProjectDB (company database) · 60 · Ticket audit
   -----------------------------------------------------------------------------
   Who registered a ticket, why it was resolved, and a ticket that is opened again
   when a technician is assigned after it was completed.

     Created by        every new ticket keeps the login that registered it (office staff,
                       or the customer's own login from the portal / quick complaint) and
                       writes "Ticket registered" on its timeline
     Mark Resolved     the API asks for a reason; with "Service.ResolveNeedsTechnician"
                       switched on (Settings › Service Workflow, OFF by default) a ticket is
                       resolved only after a technician completed work on it
     Assign            assigning a technician to a Work Completed or Closed ticket opens it
                       again (In Progress) and writes "Reopened: technician ... assigned"
     Timeline          status changes without a remark are listed on Comments too, with the
                       status they moved to; a status change is timed in India time like
                       every other timeline row (it was written in UTC)

   CHANGES
     dbo.Complaints                    new column CreatedBy (Users.UserId, NULL on older tickets)
     SystemSettings                    NEW row Service.ResolveNeedsTechnician = false
     dbo.sp_Complaint_ReopenOnAssign   NEW
     Copied and changed: sp_Complaint_UpdateStatus (from the tenant schema),
     sp_Complaint_AssignTechnician and sp_ManageComplaintDetails (from 24_QA_Product_Job_Fixes.sql),
     sp_Complaint_Create and sp_QuickComplaint_Create (from 09_Sales_Order_Despatch.sql).
     New parameters are optional and last, so an API without this change still works.

   Runs AFTER 59_Cancel_Despatch.sql. Run in EACH company database (select it in SSMS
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
ELSE IF OBJECT_ID('dbo.Complaints') IS NULL OR OBJECT_ID('dbo.ComplaintTimeline') IS NULL OR OBJECT_ID('dbo.SystemSettings') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with tickets.';
ELSE IF OBJECT_ID('dbo.sp_Sales_NextNumber') IS NULL
    SET @problem = 'Run 09_Sales_Order_Despatch.sql first.';
ELSE IF COL_LENGTH('dbo.Complaints', 'NatureOfJob') IS NULL
    SET @problem = 'Run 24_QA_Product_Job_Fixes.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF COL_LENGTH('dbo.Complaints', 'CreatedBy') IS NULL
    ALTER TABLE dbo.Complaints ADD CreatedBy INT NULL;
GO

/* off until it is switched on under Settings › Service Workflow; a re-run never changes it back */
IF NOT EXISTS (SELECT 1 FROM dbo.SystemSettings WHERE SettingKey = 'Service.ResolveNeedsTechnician')
    INSERT INTO dbo.SystemSettings (SettingKey, SettingValue, SettingGroup, DataType, Description, IsEditable, ModifiedDate)
    VALUES ('Service.ResolveNeedsTechnician', N'false', 'ServiceWorkflow', 'bool',
            N'Mark Resolved is refused until a technician has completed work on the ticket', 1,
            DATEADD(MINUTE, 330, GETUTCDATE()));
GO

/* A status change, written on the timeline by the login that made it (India time). */
CREATE OR ALTER PROCEDURE dbo.sp_Complaint_UpdateStatus
    @ComplaintId INT,
    @StatusId INT,
    @Remarks NVARCHAR(500) = NULL,
    @ActionBy INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @OldStatusId INT,
            @NewStatusName NVARCHAR(50),
            @Now DATETIME2 = DATEADD(MINUTE, 330, GETUTCDATE());

    SELECT @OldStatusId = StatusId
    FROM dbo.Complaints
    WHERE ComplaintId = @ComplaintId;

    SELECT @NewStatusName = StatusName
    FROM dbo.ComplaintStatuses
    WHERE StatusId = @StatusId;

    UPDATE dbo.Complaints
    SET StatusId = @StatusId,
        UpdatedAt = @Now,
        ClosedAt = CASE
            WHEN @NewStatusName IN ('Closed', 'WorkCompleted') THEN @Now
            ELSE ClosedAt
        END
    WHERE ComplaintId = @ComplaintId;

    INSERT INTO dbo.ComplaintTimeline
        (ComplaintId, StatusId, Remarks, ActionBy, ActionAt, CreatedAt, UpdatedAt)
    VALUES
        (@ComplaintId, @StatusId, NULLIF(LTRIM(RTRIM(@Remarks)), ''), @ActionBy, @Now, @Now, @Now);

    SELECT 1 AS Success,
           'Status updated to ' + @NewStatusName AS Message,
           @OldStatusId AS OldStatusId,
           @StatusId AS NewStatusId;
END;
GO

/* A technician assigned to a Work Completed or Closed ticket opens it again. Called by
   both ways of assigning, after the assignment row is written. */
CREATE OR ALTER PROCEDURE dbo.sp_Complaint_ReopenOnAssign
    @ComplaintId  INT,
    @TechnicianId INT,
    @By           INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @InProgress INT = (SELECT TOP 1 StatusId FROM dbo.ComplaintStatuses WHERE StatusName = 'InProgress');
    IF @InProgress IS NULL RETURN;

    IF NOT EXISTS (SELECT 1 FROM dbo.Complaints c
                   INNER JOIN dbo.ComplaintStatuses s ON s.StatusId = c.StatusId
                   WHERE c.ComplaintId = @ComplaintId AND s.StatusName IN ('WorkCompleted', 'Closed'))
        RETURN;

    DECLARE @Now DATETIME2 = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Tech NVARCHAR(150) = (SELECT TOP 1 u.FullName FROM dbo.Technicians t
                                   INNER JOIN dbo.Users u ON u.UserId = t.UserId
                                   WHERE t.TechnicianId = @TechnicianId);

    UPDATE dbo.Complaints
    SET StatusId = @InProgress, ClosedAt = NULL, UpdatedAt = @Now
    WHERE ComplaintId = @ComplaintId;

    INSERT INTO dbo.ComplaintTimeline (ComplaintId, StatusId, Remarks, ActionBy, ActionAt, CreatedAt, UpdatedAt)
    VALUES (@ComplaintId, @InProgress,
            N'Reopened: technician ' + ISNULL(@Tech, N'') + N' assigned', @By, @Now, @Now, @Now);
END
GO

CREATE OR ALTER PROCEDURE [dbo].[sp_Complaint_AssignTechnician]
    @ComplaintId       INT,
    @TechnicianId      INT,
    @AssignmentRole    NVARCHAR(20),
    @AssignedBy        INT,
    @Priority          NVARCHAR(20) = NULL,
    @Notes             NVARCHAR(500) = NULL,
    @ScheduledDate     DATE = NULL,
    @StartTime         NVARCHAR(10) = NULL,
    @EndTime           NVARCHAR(10) = NULL,
    @EstimatedDuration INT = NULL,
    @TimeSlot          NVARCHAR(20) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    IF EXISTS (SELECT 1 FROM TechnicianAssignments
        WHERE ComplaintId=@ComplaintId AND TechnicianId=@TechnicianId AND Status NOT IN ('Removed','Completed'))
    BEGIN
        SELECT -1 AS AssignmentId, 'This technician is already assigned to this complaint' AS [Message];
        RETURN;
    END

    IF NOT EXISTS (SELECT 1 FROM Complaints WHERE ComplaintId=@ComplaintId)
    BEGIN
        SELECT -2 AS AssignmentId, 'Complaint not found' AS [Message];
        RETURN;
    END

    INSERT INTO TechnicianAssignments (ComplaintId, TechnicianId, AssignmentRole, AssignedBy,
        ScheduledDate, StartTime, EndTime, EstimatedDuration, TimeSlot, Notes, Priority, AssignedAt)
    VALUES (@ComplaintId, @TechnicianId, @AssignmentRole, @AssignedBy,
        @ScheduledDate, @StartTime, @EndTime, @EstimatedDuration, @TimeSlot, @Notes, @Priority, DATEADD(MINUTE, 330, GETUTCDATE()));

    DECLARE @NewId INT = SCOPE_IDENTITY();

    DECLARE @Remark NVARCHAR(500) = 'Assigned as ' + @AssignmentRole;
    IF @ScheduledDate IS NOT NULL
        SET @Remark += ' | Scheduled: ' + CONVERT(NVARCHAR,@ScheduledDate,106) + ISNULL(' '+@StartTime+'-'+@EndTime,'');

    INSERT INTO AssignmentAuditLog (AssignmentId, ComplaintId, Action, NewTechnicianId, NewRole, ChangedBy, Remarks)
    VALUES (@NewId, @ComplaintId, 'Created', @TechnicianId, @AssignmentRole, @AssignedBy, @Remark);

    UPDATE TechnicianProfiles SET AvailabilityStatus=2
    WHERE UserId=(SELECT UserId FROM Technicians WHERE TechnicianId=@TechnicianId);

    IF EXISTS (SELECT 1 FROM Complaints WHERE ComplaintId=@ComplaintId AND StatusId=1)
        UPDATE Complaints SET StatusId=2, UpdatedAt=DATEADD(MINUTE, 330, GETUTCDATE()) WHERE ComplaintId=@ComplaintId;

    -- a completed or closed ticket is opened again
    EXEC dbo.sp_Complaint_ReopenOnAssign @ComplaintId = @ComplaintId, @TechnicianId = @TechnicianId, @By = @AssignedBy;

    IF @Priority IS NOT NULL
        UPDATE Complaints SET Priority=@Priority, UpdatedAt=DATEADD(MINUTE, 330, GETUTCDATE()) WHERE ComplaintId=@ComplaintId;

    SELECT @NewId AS AssignmentId, 'Technician assigned successfully' AS [Message];
END
GO

/* copied from 09_Sales_Order_Despatch.sql: + @CreatedBy, "Ticket registered" on the timeline */
CREATE OR ALTER PROCEDURE dbo.sp_Complaint_Create
    @CustomerId      INT,
    @ProductId       INT,
    @Subject         NVARCHAR(200),
    @Description     NVARCHAR(2000) = NULL,
    @Priority        NVARCHAR(20)   = 'Medium',
    @Latitude        DECIMAL(10,7)  = NULL,
    @Longitude       DECIMAL(10,7)  = NULL,
    @LocationAddress NVARCHAR(500)  = NULL,
    @PickedLocation  NVARCHAR(300)  = NULL,
    @CreatedBy       INT            = NULL   -- the login that registers it; NULL = the customer's own
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Subject = LTRIM(RTRIM(ISNULL(@Subject, '')));
    IF @Subject = ''
    BEGIN
        SELECT 0 AS ComplaintId, CAST(NULL AS NVARCHAR(30)) AS ComplaintNumber, 'Subject is required' AS [Message]; RETURN;
    END

    -- the product must be one of the customer's own
    IF NOT EXISTS (SELECT 1 FROM dbo.Products WHERE ProductId = @ProductId AND CustomerId = @CustomerId)
    BEGIN
        SELECT 0 AS ComplaintId, CAST(NULL AS NVARCHAR(30)) AS ComplaintNumber, 'Product not found' AS [Message]; RETURN;
    END

    IF ISNULL(@Priority, '') NOT IN ('Low', 'Medium', 'High', 'Critical') SET @Priority = 'Medium';

    DECLARE @Now DATETIME2 = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @SLAHours INT = CASE @Priority
        WHEN 'Critical' THEN 4 WHEN 'High' THEN 12
        WHEN 'Medium' THEN 24 ELSE 48 END;
    DECLARE @StatusId INT = ISNULL((SELECT TOP 1 StatusId FROM dbo.ComplaintStatuses WHERE StatusName = 'New'), 1);
    DECLARE @NewId INT, @CmpNo NVARCHAR(30);
    IF @CreatedBy IS NULL SET @CreatedBy = (SELECT UserId FROM dbo.Customers WHERE CustomerId = @CustomerId);

    BEGIN TRANSACTION;

    EXEC dbo.sp_Sales_NextNumber @Kind = 'Complaint', @Consume = 1, @Number = @CmpNo OUTPUT;

    INSERT INTO dbo.Complaints (
        ComplaintNumber, CustomerId, ProductId, Subject, Description,
        Priority, StatusId, SLADeadline, IsActive,
        CreatedAt, UpdatedAt,
        Latitude, Longitude, LocationAddress, LocationName, CreatedBy
    )
    VALUES (
        @CmpNo,
        @CustomerId, @ProductId, @Subject, @Description,
        @Priority, @StatusId, DATEADD(HOUR, @SLAHours, @Now), 1,
        @Now, @Now,
        @Latitude, @Longitude, @LocationAddress, LEFT(@PickedLocation, 200), @CreatedBy
    );

    SET @NewId = SCOPE_IDENTITY();

    INSERT INTO dbo.ComplaintTimeline (ComplaintId, StatusId, Remarks, ActionBy, ActionAt, CreatedAt, UpdatedAt)
    VALUES (@NewId, @StatusId, N'Ticket registered', @CreatedBy, @Now, @Now, @Now);

    COMMIT TRANSACTION;

    SELECT @NewId AS ComplaintId, @CmpNo AS ComplaintNumber, 'Complaint registered' AS [Message];
END
GO

/* copied from 09_Sales_Order_Despatch.sql: + @CreatedBy, "Ticket registered" on the timeline */
CREATE OR ALTER PROCEDURE dbo.sp_QuickComplaint_Create
    @CustomerId   INT,
    @Subject      NVARCHAR(200),
    @Description  NVARCHAR(2000) = NULL,
    @Category     NVARCHAR(100) = NULL,
    @BrandName    NVARCHAR(100) = NULL,
    @ModelNumber  NVARCHAR(100) = NULL,
    @Latitude     DECIMAL(10,7) = NULL,
    @Longitude    DECIMAL(10,7) = NULL,
    @LocationName NVARCHAR(200) = NULL,
    @ImageBase64  NVARCHAR(MAX) = NULL,
    @ImageName    NVARCHAR(200) = NULL,
    @ContentType  NVARCHAR(100) = NULL,
    @CreatedBy    INT           = NULL   -- the login that registers it; NULL = the customer's own
AS
BEGIN
    SET NOCOUNT ON;

    BEGIN TRY
        IF LTRIM(RTRIM(ISNULL(@Subject, ''))) = ''
        BEGIN
            SELECT 0 AS ComplaintId, CAST(NULL AS NVARCHAR(30)) AS ComplaintNumber, 'Subject is required' AS [Message]; RETURN;
        END

        DECLARE @Now DATETIME2 = DATEADD(MINUTE, 330, GETUTCDATE());
        DECLARE @StatusId INT = ISNULL((SELECT TOP 1 StatusId FROM dbo.ComplaintStatuses WHERE StatusName = 'New'), 1);
        DECLARE @NewComplaintId INT, @CmpNo NVARCHAR(30);
        IF @CreatedBy IS NULL SET @CreatedBy = (SELECT UserId FROM dbo.Customers WHERE CustomerId = @CustomerId);

        BEGIN TRANSACTION;

        EXEC dbo.sp_Sales_NextNumber @Kind = 'Complaint', @Consume = 1, @Number = @CmpNo OUTPUT;

        -- ProductId is NULL for quick complaints
        INSERT INTO dbo.Complaints (
            ComplaintNumber, CustomerId, ProductId, Subject, Description,
            Priority, StatusId, SLADeadline, IsActive,
            CreatedAt, UpdatedAt,
            Latitude, Longitude, LocationAddress,
            Category, BrandName, ModelNumber, LocationName, CreatedBy
        )
        VALUES (
            @CmpNo,
            @CustomerId, NULL, LTRIM(RTRIM(@Subject)), @Description,
            'Medium', @StatusId, DATEADD(HOUR, 24, @Now), 1,
            @Now, @Now,
            @Latitude, @Longitude, @LocationName,
            @Category, @BrandName, @ModelNumber, @LocationName, @CreatedBy
        );

        SET @NewComplaintId = SCOPE_IDENTITY();

        INSERT INTO dbo.ComplaintTimeline (ComplaintId, StatusId, Remarks, ActionBy, ActionAt, CreatedAt, UpdatedAt)
        VALUES (@NewComplaintId, @StatusId, N'Ticket registered', @CreatedBy, @Now, @Now, @Now);

        IF @ImageBase64 IS NOT NULL AND @ImageBase64 != ''
        BEGIN
            -- UploadedBy references Users: the customer's login, not the customer id
            INSERT INTO dbo.ComplaintImages (
                ComplaintId, ImagePath, ImageType, UploadedAt,
                ImageData, ImageName, ContentType, UploadedBy
            )
            SELECT @NewComplaintId, 'Base64_Image', 1, @Now,
                   @ImageBase64, @ImageName, @ContentType,
                   (SELECT UserId FROM dbo.Customers WHERE CustomerId = @CustomerId);
        END

        COMMIT TRANSACTION;

        SELECT @NewComplaintId AS ComplaintId, @CmpNo AS ComplaintNumber,
               'Quick complaint registered successfully' AS [Message];
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0
            ROLLBACK TRANSACTION;

        SELECT 0 AS ComplaintId, CAST(NULL AS NVARCHAR(30)) AS ComplaintNumber, ERROR_MESSAGE() AS [Message];
    END CATCH
END
GO

/* copied from 24_QA_Product_Job_Fixes.sql: GET + Created by and every status change on the
   comments; ASSIGN_TECHNICIAN opens a completed ticket again */
CREATE OR ALTER PROCEDURE [dbo].[sp_ManageComplaintDetails]
    @OperationType NVARCHAR(30),

    -- Complaint Parameters
    @ComplaintId INT = NULL,
    @Subject NVARCHAR(200) = NULL,
    @Description NVARCHAR(2000) = NULL,
    @NatureOfJob NVARCHAR(50) = NULL,
    @Priority NVARCHAR(20) = NULL,
    @Category NVARCHAR(100) = NULL,
    @BrandName NVARCHAR(100) = NULL,
    @ModelNumber NVARCHAR(100) = NULL,
    @PreferredDate DATE = NULL,
    @PreferredTimeSlot NVARCHAR(50) = NULL,
    @Latitude DECIMAL(10,7) = NULL,
    @Longitude DECIMAL(10,7) = NULL,
    @LocationAddress NVARCHAR(500) = NULL,
    @LocationName NVARCHAR(200) = NULL,

    -- Customer Parameters
    @CustomerId INT = NULL,
    @CustomerName NVARCHAR(200) = NULL,
    @CustomerEmail NVARCHAR(200) = NULL,
    @CustomerMobile NVARCHAR(15) = NULL,
    @AlternatePhone NVARCHAR(15) = NULL,
    @CustomerAddress NVARCHAR(500) = NULL,
    @City NVARCHAR(100) = NULL,
    @State NVARCHAR(100) = NULL,
    @PinCode NVARCHAR(10) = NULL,
    @Landmark NVARCHAR(200) = NULL,
    @CustomerLatitude DECIMAL(10,7) = NULL,
    @CustomerLongitude DECIMAL(10,7) = NULL,

    -- Product Parameters
    @ProductId INT = NULL,
    @ProductName NVARCHAR(200) = NULL,
    @SerialNumber NVARCHAR(100) = NULL,
    @ProductModelNumber NVARCHAR(100) = NULL,
    @ProductBrand NVARCHAR(100) = NULL,
    @ProductCategory NVARCHAR(100) = NULL,
    @PurchaseDate DATE = NULL,
    @WarrantyExpiryDate DATE = NULL,

    -- Assignment Parameters
    @AssignmentId INT = NULL,
    @TechnicianId INT = NULL,
    @AssignmentRole NVARCHAR(20) = NULL,
    @AssignmentNotes NVARCHAR(500) = NULL,
    @ScheduledDate DATE = NULL,
    @StartTime NVARCHAR(10) = NULL,
    @EndTime NVARCHAR(10) = NULL,
    @EstimatedDuration INT = NULL,
    @WorkDone NVARCHAR(1000) = NULL,
    @PartsUsed NVARCHAR(500) = NULL,
    @CompletionRemarks NVARCHAR(500) = NULL,
    @Status NVARCHAR(50) = NULL,

    -- Spare Part Parameters
    @SpareRequestId INT = NULL,
    @SparePartId INT = NULL,
    @SpareQuantity INT = NULL,
    @SpareUrgency NVARCHAR(20) = NULL,
    @SpareRemarks NVARCHAR(500) = NULL,
    @SpareStatus NVARCHAR(30) = NULL,

    -- Comment Parameters
    @CommentId INT = NULL,
    @CommentText NVARCHAR(MAX) = NULL,
    @IsInternal BIT = 0,

    -- Common Parameters
    @UserId INT = NULL,
    @PageNumber INT = 1,
    @PageSize INT = 50
AS
BEGIN
    SET NOCOUNT ON;

    BEGIN TRY

        -- =====================================================
        -- GET : multi-result-set read
        -- =====================================================
        IF @OperationType = 'GET'
        BEGIN
            -- 1. Complaint Basic Info
            SELECT
                c.ComplaintId, c.ComplaintNumber, c.Subject, c.Description, c.NatureOfJob,
                c.CreatedAt, c.UpdatedAt, c.Priority, c.PriorityId,
                c.StatusId, cs.StatusName, cs.StatusColor,
                CASE WHEN c.SLADeadline < ISNULL(c.ClosedAt, DATEADD(MINUTE, 330, GETUTCDATE())) THEN 1 ELSE 0 END AS IsSLABreached,
                c.SLADeadline, c.ContactNumber,
                c.PreferredDate, c.PreferredTimeSlot,
                c.Category, c.BrandName, c.ModelNumber,
                c.LocationName, c.LocationAddress, c.Latitude, c.Longitude,
                c.ClosedAt,
                c.CreatedBy, cb.FullName AS CreatedByName, COALESCE(cbr.RoleName, cb.UserType) AS CreatedByRole
            FROM Complaints c
            INNER JOIN ComplaintStatuses cs ON c.StatusId = cs.StatusId
            LEFT JOIN Users cb ON cb.UserId = c.CreatedBy
            LEFT JOIN Roles cbr ON cbr.RoleId = cb.RoleId
            WHERE c.ComplaintId = @ComplaintId;

            -- 2. Customer Details
            SELECT
                cust.CustomerId, cust.CustomerName, cust.Email, cust.MobileNumber,
                cust.AlternatePhone, cust.Address, cust.City, cust.State,
                cust.PinCode, cust.Landmark, cust.Latitude, cust.Longitude,
                cust.CreatedAt, cust.UpdatedAt
            FROM Customers cust
            INNER JOIN Complaints c ON cust.CustomerId = c.CustomerId
            WHERE c.ComplaintId = @ComplaintId;

            -- 3. Product Details (LEFT JOIN + COALESCE + HasProductRecord)
            SELECT
                p.ProductId,
                p.ProductName,
                p.SerialNumber,
                COALESCE(p.ModelNumber, c.ModelNumber) AS ModelNumber,
                COALESCE(p.Brand,       c.BrandName)   AS Brand,
                COALESCE(p.Category,    c.Category)    AS ProductCategory,
                p.PurchaseDate,
                p.WarrantyExpiryDate,
                CASE
                    WHEN p.WarrantyExpiryDate IS NULL                       THEN 'No Warranty'
                    WHEN p.WarrantyExpiryDate >= CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE) THEN 'Active'
                    ELSE 'Expired'
                END AS WarrantyStatus,
                p.CreatedAt,
                p.UpdatedAt,
                CASE WHEN p.ProductId IS NULL THEN CAST(0 AS BIT)
                                              ELSE CAST(1 AS BIT)
                END AS HasProductRecord
            FROM Complaints c
            LEFT JOIN Products p ON p.ProductId = c.ProductId
            WHERE c.ComplaintId = @ComplaintId;

            -- 4. Technician Assignments (exclude Removed)
            SELECT
                ta.AssignmentId, ta.TechnicianId,
                u.FullName AS TechnicianName,
                u.MobileNumber AS TechnicianPhone,
                tp.Specialization, tp.EmployeeCode,
                ta.AssignmentRole AS [Role],
                ta.Status,
                ta.AssignedAt, ta.CompletedAt,
                ta.ScheduledDate, ta.StartTime, ta.EndTime,
                ta.EstimatedDuration,
                ta.Notes, ta.Priority,
                ta.WorkDone, ta.PartsUsed, ta.CompletionRemarks,
                assignedBy.FullName AS AssignedByName
            FROM TechnicianAssignments ta
            INNER JOIN Technicians t ON ta.TechnicianId = t.TechnicianId
            INNER JOIN Users u ON t.UserId = u.UserId
            LEFT JOIN TechnicianProfiles tp ON t.UserId = tp.UserId
            LEFT JOIN Users assignedBy ON ta.AssignedBy = assignedBy.UserId
            WHERE ta.ComplaintId = @ComplaintId
              AND ISNULL(ta.Status, '') <> 'Removed'
            ORDER BY ta.AssignedAt DESC;

            -- 5. Spare Parts Requests
            SELECT
                spr.RequestId, spr.SparePartId,
                sp.PartName, sp.PartNumber, sp.UnitPrice,
                spr.Quantity, spr.Status, spr.UrgencyLevel,
                spr.RequestedAt, spr.ApprovedAt, spr.Remarks,
                u.FullName AS TechnicianName, spr.TechnicianId,
                appr.FullName AS ApprovedByName
            FROM SparePartRequests spr
            INNER JOIN SpareParts sp ON spr.SparePartId = sp.SparePartId
            INNER JOIN Technicians t ON spr.TechnicianId = t.TechnicianId
            INNER JOIN Users u ON t.UserId = u.UserId
            LEFT JOIN Users appr ON spr.ApprovedBy = appr.UserId
            WHERE spr.ComplaintId = @ComplaintId
            ORDER BY spr.RequestedAt DESC;

            -- 6. Comments (union of timeline + assignment notes + work-done + completion)
            --    a timeline row that moved the ticket to another status carries StatusName;
            --    status changes without a remark are listed too
            SELECT CommentId, Comment, PostedByRole, PostedBy, PostedAt, IsInternal, StatusName
            FROM (
                SELECT
                    ct.TimelineId AS CommentId,
                    ISNULL(NULLIF(LTRIM(RTRIM(ct.Remarks)), ''), N'Status changed') AS Comment,
                    ISNULL(r.RoleName, 'System') AS PostedByRole,
                    ISNULL(u.FullName, 'System') AS PostedBy,
                    ct.CreatedAt AS PostedAt,
                    CAST(0 AS BIT) AS IsInternal,
                    CASE WHEN ct.IsStatusChange = 1 THEN ct.StatusLabel END AS StatusName
                FROM (
                    SELECT t.TimelineId, t.Remarks, t.ActionBy, t.CreatedAt, s.StatusName AS StatusLabel,
                           CASE WHEN ISNULL(LAG(t.StatusId) OVER (ORDER BY t.TimelineId), -1) <> t.StatusId
                                THEN 1 ELSE 0 END AS IsStatusChange
                    FROM ComplaintTimeline t
                    LEFT JOIN ComplaintStatuses s ON s.StatusId = t.StatusId
                    WHERE t.ComplaintId = @ComplaintId
                ) ct
                LEFT JOIN Users u ON ct.ActionBy = u.UserId
                LEFT JOIN Roles r ON u.RoleId = r.RoleId
                WHERE ct.IsStatusChange = 1
                   OR NULLIF(LTRIM(RTRIM(ct.Remarks)), '') IS NOT NULL

                UNION ALL

                SELECT
                    ta.AssignmentId + 100000 AS CommentId,
                    ta.Notes AS Comment,
                    ISNULL(abr.RoleName, 'System') AS PostedByRole,
                    ISNULL(ab.FullName, 'System') AS PostedBy,
                    ta.AssignedAt AS PostedAt,
                    CAST(1 AS BIT) AS IsInternal,
                    CAST(NULL AS NVARCHAR(50)) AS StatusName
                FROM TechnicianAssignments ta
                LEFT JOIN Users ab ON ta.AssignedBy = ab.UserId
                LEFT JOIN Roles abr ON ab.RoleId = abr.RoleId
                WHERE ta.ComplaintId = @ComplaintId
                  AND ta.Notes IS NOT NULL
                  AND ISNULL(ta.Status,'') <> 'Removed'

                UNION ALL

                SELECT
                    ta.AssignmentId + 200000 AS CommentId,
                    ta.WorkDone AS Comment,
                    'Technician' AS PostedByRole,
                    u.FullName AS PostedBy,
                    ISNULL(ta.CompletedAt, ta.AssignedAt) AS PostedAt,
                    CAST(1 AS BIT) AS IsInternal,
                    CAST(NULL AS NVARCHAR(50)) AS StatusName
                FROM TechnicianAssignments ta
                INNER JOIN Technicians t ON ta.TechnicianId = t.TechnicianId
                INNER JOIN Users u ON t.UserId = u.UserId
                WHERE ta.ComplaintId = @ComplaintId
                  AND ta.WorkDone IS NOT NULL
                  AND ISNULL(ta.Status,'') <> 'Removed'

                UNION ALL

                SELECT
                    ta.AssignmentId + 300000 AS CommentId,
                    ta.CompletionRemarks AS Comment,
                    'Technician' AS PostedByRole,
                    u.FullName AS PostedBy,
                    ISNULL(ta.CompletedAt, ta.AssignedAt) AS PostedAt,
                    CAST(1 AS BIT) AS IsInternal,
                    CAST(NULL AS NVARCHAR(50)) AS StatusName
                FROM TechnicianAssignments ta
                INNER JOIN Technicians t ON ta.TechnicianId = t.TechnicianId
                INNER JOIN Users u ON t.UserId = u.UserId
                WHERE ta.ComplaintId = @ComplaintId
                  AND ta.CompletionRemarks IS NOT NULL
                  AND ISNULL(ta.Status,'') <> 'Removed'
            ) AS Combined
            ORDER BY PostedAt DESC;

            -- 7. Complaint Images  (NEW in v6)
            --    Returns ImagePath (file URL) OR ImageData (base64) so the
            --    Angular popup can render either form. UploadedByName lets
            --    the UI say who uploaded each image.
            SELECT
                ci.ImageId,
                ci.ComplaintId,
                ci.ImagePath,
                ci.ImageData,
                ci.ImageName,
                ci.ContentType,
                ci.ImageType,
                ci.UploadedAt,
                ci.UploadedBy,
                u.FullName    AS UploadedByName,
                ISNULL(r.RoleName, 'Customer') AS UploadedByRole
            FROM ComplaintImages ci
            LEFT JOIN Users u ON ci.UploadedBy = u.UserId
            LEFT JOIN Roles r ON u.RoleId = r.RoleId
            WHERE ci.ComplaintId = @ComplaintId
            ORDER BY ci.UploadedAt DESC, ci.ImageId DESC;

            -- 8. Spare Parts Dropdown
            SELECT SparePartId, PartName, PartNumber, StockQuantity, UnitPrice
            FROM SpareParts
            WHERE IsActive = 1
            ORDER BY PartName;

            -- 9. Technicians Dropdown
            SELECT
                t.TechnicianId,
                u.FullName AS TechnicianName,
                tp.Specialization,
                tp.AvailabilityStatus,
                tp.EmployeeCode
            FROM Technicians t
            INNER JOIN Users u ON t.UserId = u.UserId
            LEFT JOIN TechnicianProfiles tp ON t.UserId = tp.UserId
            WHERE t.IsActive = 1
            ORDER BY u.FullName;

            RETURN;
        END

        -- =====================================================
        -- UPDATE_COMPLAINT
        -- =====================================================
        ELSE IF @OperationType = 'UPDATE_COMPLAINT'
        BEGIN
            UPDATE Complaints
            SET Subject           = ISNULL(@Subject, Subject),
                Description       = ISNULL(@Description, Description),
                NatureOfJob       = CASE WHEN @NatureOfJob IS NULL THEN NatureOfJob ELSE LEFT(@NatureOfJob, 50) END,
                Priority          = ISNULL(@Priority, Priority),
                Category          = ISNULL(@Category, Category),
                BrandName         = ISNULL(@BrandName, BrandName),
                ModelNumber       = ISNULL(@ModelNumber, ModelNumber),
                PreferredDate     = ISNULL(@PreferredDate, PreferredDate),
                PreferredTimeSlot = ISNULL(@PreferredTimeSlot, PreferredTimeSlot),
                UpdatedAt         = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE ComplaintId = @ComplaintId;

            INSERT INTO ComplaintTimeline (ComplaintId, StatusId, Remarks, ActionBy, CreatedAt)
            SELECT @ComplaintId, StatusId, 'Complaint details updated', @UserId, DATEADD(MINUTE, 330, GETUTCDATE())
            FROM Complaints WHERE ComplaintId = @ComplaintId;

            SELECT CAST(1 AS BIT) AS Success,
                   'Complaint updated successfully' AS Message,
                   CAST(NULL AS INT) AS AssignmentId,
                   CAST(NULL AS INT) AS CommentId,
                   CAST(NULL AS INT) AS RequestId;
        END

        -- =====================================================
        -- UPDATE_CUSTOMER (also syncs the Users record)
        -- =====================================================
        ELSE IF @OperationType = 'UPDATE_CUSTOMER'
        BEGIN
            UPDATE Customers
            SET CustomerName   = ISNULL(@CustomerName, CustomerName),
                Email          = ISNULL(@CustomerEmail, Email),
                MobileNumber   = ISNULL(@CustomerMobile, MobileNumber),
                AlternatePhone = ISNULL(@AlternatePhone, AlternatePhone),
                Address        = ISNULL(@CustomerAddress, Address),
                City           = ISNULL(@City, City),
                State          = ISNULL(@State, State),
                PinCode        = ISNULL(@PinCode, PinCode),
                Landmark       = ISNULL(@Landmark, Landmark),
                Latitude       = ISNULL(@CustomerLatitude, Latitude),
                Longitude      = ISNULL(@CustomerLongitude, Longitude),
                UpdatedAt      = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE CustomerId = @CustomerId;

            UPDATE Users
            SET FullName     = ISNULL(@CustomerName, FullName),
                Email        = ISNULL(@CustomerEmail, Email),
                MobileNumber = ISNULL(@CustomerMobile, MobileNumber),
                UpdatedAt    = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE UserId = (SELECT UserId FROM Customers WHERE CustomerId = @CustomerId);

            SELECT CAST(1 AS BIT) AS Success,
                   'Customer updated successfully' AS Message,
                   CAST(NULL AS INT) AS AssignmentId,
                   CAST(NULL AS INT) AS CommentId,
                   CAST(NULL AS INT) AS RequestId;
        END

        -- =====================================================
        -- UPDATE_PRODUCT
        -- =====================================================
        ELSE IF @OperationType = 'UPDATE_PRODUCT'
        BEGIN
            UPDATE Products
            SET ProductName        = ISNULL(@ProductName, ProductName),
                SerialNumber       = ISNULL(@SerialNumber, SerialNumber),
                ModelNumber        = ISNULL(@ProductModelNumber, ModelNumber),
                Brand              = ISNULL(@ProductBrand, Brand),
                Category           = ISNULL(@ProductCategory, Category),
                PurchaseDate       = ISNULL(@PurchaseDate, PurchaseDate),
                WarrantyExpiryDate = ISNULL(@WarrantyExpiryDate, WarrantyExpiryDate),
                UpdatedAt          = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE ProductId = @ProductId;

            SELECT CAST(1 AS BIT) AS Success,
                   'Product updated successfully' AS Message,
                   CAST(NULL AS INT) AS AssignmentId,
                   CAST(NULL AS INT) AS CommentId,
                   CAST(NULL AS INT) AS RequestId;
        END

        -- =====================================================
        -- CREATE_PRODUCT  (insert new Products row + link to complaint)
        -- =====================================================
        ELSE IF @OperationType = 'CREATE_PRODUCT'
        BEGIN
            IF @ComplaintId IS NULL
            BEGIN
                SELECT CAST(0 AS BIT) AS Success,
                       'ComplaintId is required' AS Message,
                       CAST(NULL AS INT) AS AssignmentId,
                       CAST(NULL AS INT) AS CommentId,
                       CAST(NULL AS INT) AS RequestId;
                RETURN;
            END

            IF @ProductName IS NULL OR LTRIM(RTRIM(@ProductName)) = ''
            BEGIN
                SELECT CAST(0 AS BIT) AS Success,
                       'Product name is required' AS Message,
                       CAST(NULL AS INT) AS AssignmentId,
                       CAST(NULL AS INT) AS CommentId,
                       CAST(NULL AS INT) AS RequestId;
                RETURN;
            END

            DECLARE @NewCustomerId INT;
            SELECT @NewCustomerId = CustomerId FROM Complaints WHERE ComplaintId = @ComplaintId;

            -- Note: remove CustomerId column + value if your Products table
            -- doesn't have one.
            INSERT INTO Products (
                CustomerId,
                ProductName, SerialNumber, ModelNumber,
                Brand, Category, PurchaseDate, WarrantyExpiryDate,
                CreatedAt, IsActive
            )
            VALUES (
                @NewCustomerId,
                @ProductName, @SerialNumber, @ProductModelNumber,
                @ProductBrand, @ProductCategory, @PurchaseDate, @WarrantyExpiryDate,
                DATEADD(MINUTE, 330, GETUTCDATE()), 1
            );

            DECLARE @NewProductId INT = SCOPE_IDENTITY();

            UPDATE Complaints
            SET ProductId   = @NewProductId,
                Category    = ISNULL(@ProductCategory,    Category),
                BrandName   = ISNULL(@ProductBrand,       BrandName),
                ModelNumber = ISNULL(@ProductModelNumber, ModelNumber),
                UpdatedAt   = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE ComplaintId = @ComplaintId;

            INSERT INTO ComplaintTimeline (ComplaintId, StatusId, Remarks, ActionBy, CreatedAt)
            SELECT @ComplaintId, StatusId,
                   CONCAT('Product record created and linked: ', @ProductName),
                   @UserId, DATEADD(MINUTE, 330, GETUTCDATE())
            FROM Complaints WHERE ComplaintId = @ComplaintId;

            SELECT CAST(1 AS BIT) AS Success,
                   'Product created and linked successfully' AS Message,
                   CAST(NULL AS INT) AS AssignmentId,
                   CAST(NULL AS INT) AS CommentId,
                   @NewProductId AS RequestId;
        END

        -- =====================================================
        -- UPDATE_LOCATION
        -- =====================================================
        ELSE IF @OperationType = 'UPDATE_LOCATION'
        BEGIN
            UPDATE Complaints
            SET Latitude        = ISNULL(@Latitude, Latitude),
                Longitude       = ISNULL(@Longitude, Longitude),
                LocationAddress = ISNULL(@LocationAddress, LocationAddress),
                LocationName    = ISNULL(@LocationName, LocationName),
                UpdatedAt       = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE ComplaintId = @ComplaintId;

            SELECT CAST(1 AS BIT) AS Success,
                   'Location updated successfully' AS Message,
                   CAST(NULL AS INT) AS AssignmentId,
                   CAST(NULL AS INT) AS CommentId,
                   CAST(NULL AS INT) AS RequestId;
        END

        -- =====================================================
        -- ASSIGN_TECHNICIAN  (new assignment)
        -- =====================================================
        ELSE IF @OperationType = 'ASSIGN_TECHNICIAN'
        BEGIN
            INSERT INTO TechnicianAssignments (
                ComplaintId, TechnicianId, AssignmentRole, AssignedBy,
                Notes, ScheduledDate, StartTime, EndTime, EstimatedDuration,
                Priority, Status, AssignedAt
            )
            VALUES (
                @ComplaintId, @TechnicianId, ISNULL(@AssignmentRole,'Primary'), @UserId,
                @AssignmentNotes, @ScheduledDate, @StartTime, @EndTime, @EstimatedDuration,
                @Priority, 'Assigned', DATEADD(MINUTE, 330, GETUTCDATE())
            );

            SET @AssignmentId = SCOPE_IDENTITY();

            IF EXISTS (SELECT 1 FROM Complaints WHERE ComplaintId = @ComplaintId AND StatusId = 1)
            BEGIN
                UPDATE Complaints SET StatusId = 2, UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
                WHERE ComplaintId = @ComplaintId;
            END

            INSERT INTO AssignmentAuditLog
                (AssignmentId, ComplaintId, Action, NewTechnicianId, NewRole, ChangedBy, Remarks, ChangedAt)
            VALUES
                (@AssignmentId, @ComplaintId, 'Created', @TechnicianId,
                 ISNULL(@AssignmentRole,'Primary'), @UserId, 'Technician assigned', DATEADD(MINUTE, 330, GETUTCDATE()));

            -- a completed or closed ticket is opened again
            EXEC dbo.sp_Complaint_ReopenOnAssign @ComplaintId = @ComplaintId, @TechnicianId = @TechnicianId, @By = @UserId;

            SELECT CAST(1 AS BIT) AS Success,
                   'Technician assigned successfully' AS Message,
                   @AssignmentId AS AssignmentId,
                   CAST(NULL AS INT) AS CommentId,
                   CAST(NULL AS INT) AS RequestId;
        END

        -- =====================================================
        -- UPDATE_ASSIGNMENT  (handles reassign + mark complete)
        -- =====================================================
        ELSE IF @OperationType = 'UPDATE_ASSIGNMENT'
        BEGIN
            DECLARE @OldTechnicianId INT, @OldRole NVARCHAR(20),
                    @ExistingComplaintId INT, @OldStatus NVARCHAR(50);

            SELECT @OldTechnicianId     = TechnicianId,
                   @OldRole             = AssignmentRole,
                   @ExistingComplaintId = ComplaintId,
                   @OldStatus           = [Status]
            FROM TechnicianAssignments
            WHERE AssignmentId = @AssignmentId;

            UPDATE TechnicianAssignments
            SET TechnicianId       = ISNULL(@TechnicianId, TechnicianId),
                AssignmentRole     = ISNULL(@AssignmentRole, AssignmentRole),
                Notes              = ISNULL(@AssignmentNotes, Notes),
                ScheduledDate      = ISNULL(@ScheduledDate, ScheduledDate),
                StartTime          = ISNULL(@StartTime, StartTime),
                EndTime            = ISNULL(@EndTime, EndTime),
                EstimatedDuration  = ISNULL(@EstimatedDuration, EstimatedDuration),
                Priority           = ISNULL(@Priority, Priority),
                WorkDone           = ISNULL(@WorkDone, WorkDone),
                PartsUsed          = ISNULL(@PartsUsed, PartsUsed),
                CompletionRemarks  = ISNULL(@CompletionRemarks, CompletionRemarks),
                [Status]           = ISNULL(@Status, [Status]),
                CompletedAt        = CASE
                                        WHEN @Status = 'Completed' AND CompletedAt IS NULL
                                            THEN DATEADD(MINUTE, 330, GETUTCDATE())
                                        ELSE CompletedAt
                                     END,
                UpdatedAt          = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE AssignmentId = @AssignmentId;

            IF @TechnicianId IS NOT NULL AND @TechnicianId <> @OldTechnicianId
            BEGIN
                INSERT INTO AssignmentAuditLog
                    (AssignmentId, ComplaintId, Action, OldTechnicianId, NewTechnicianId,
                     OldRole, NewRole, ChangedBy, Remarks, ChangedAt)
                VALUES
                    (@AssignmentId, @ExistingComplaintId, 'Reassigned',
                     @OldTechnicianId, @TechnicianId,
                     @OldRole, ISNULL(@AssignmentRole, @OldRole),
                     @UserId, 'Technician reassigned', DATEADD(MINUTE, 330, GETUTCDATE()));
            END

            IF @Status IS NOT NULL AND @Status <> ISNULL(@OldStatus, '')
            BEGIN
                INSERT INTO AssignmentAuditLog
                    (AssignmentId, ComplaintId, Action, ChangedBy, Remarks, ChangedAt)
                VALUES
                    (@AssignmentId, @ExistingComplaintId,
                     CASE WHEN @Status = 'Completed' THEN 'Completed' ELSE 'StatusChanged' END,
                     @UserId,
                     CONCAT('Status → ', @Status), DATEADD(MINUTE, 330, GETUTCDATE()));

                IF @Status = 'Completed'
                BEGIN
                    IF NOT EXISTS (
                        SELECT 1 FROM TechnicianAssignments
                         WHERE ComplaintId = @ExistingComplaintId
                           AND ISNULL([Status],'') NOT IN ('Completed', 'Removed')
                    )
                    BEGIN
                        UPDATE Complaints
                        SET StatusId     = 3,
                            ResolvedDate = DATEADD(MINUTE, 330, GETUTCDATE()),
                            UpdatedAt    = DATEADD(MINUTE, 330, GETUTCDATE())
                        WHERE ComplaintId = @ExistingComplaintId
                          AND StatusId NOT IN (3, 4);

                        INSERT INTO ComplaintTimeline (ComplaintId, StatusId, Remarks, ActionBy, CreatedAt)
                        VALUES (@ExistingComplaintId, 3,
                                'Auto-resolved: all assignments completed',
                                @UserId, DATEADD(MINUTE, 330, GETUTCDATE()));
                    END
                END
            END
            ELSE IF @TechnicianId IS NULL OR @TechnicianId = @OldTechnicianId
            BEGIN
                INSERT INTO AssignmentAuditLog
                    (AssignmentId, ComplaintId, Action, ChangedBy, Remarks, ChangedAt)
                VALUES
                    (@AssignmentId, @ExistingComplaintId, 'Updated', @UserId,
                     'Assignment details updated', DATEADD(MINUTE, 330, GETUTCDATE()));
            END

            SELECT CAST(1 AS BIT) AS Success,
                   CASE
                       WHEN @Status = 'Completed'                              THEN 'Assignment marked complete'
                       WHEN @TechnicianId IS NOT NULL AND @TechnicianId <> @OldTechnicianId THEN 'Technician reassigned successfully'
                       ELSE 'Assignment updated successfully'
                   END AS Message,
                   @AssignmentId AS AssignmentId,
                   CAST(NULL AS INT) AS CommentId,
                   CAST(NULL AS INT) AS RequestId;
        END

        -- =====================================================
        -- UNASSIGN_TECHNICIAN
        -- =====================================================
        ELSE IF @OperationType = 'UNASSIGN_TECHNICIAN'
        BEGIN
            DECLARE @UnassignComplaintId INT;
            SELECT @UnassignComplaintId = ComplaintId
            FROM TechnicianAssignments WHERE AssignmentId = @AssignmentId;

            UPDATE TechnicianAssignments
            SET Status    = 'Removed',
                UpdatedAt = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE AssignmentId = @AssignmentId;

            INSERT INTO AssignmentAuditLog
                (AssignmentId, ComplaintId, Action, ChangedBy, Remarks, ChangedAt)
            VALUES
                (@AssignmentId, @UnassignComplaintId, 'Removed', @UserId,
                 'Technician unassigned', DATEADD(MINUTE, 330, GETUTCDATE()));

            SELECT CAST(1 AS BIT) AS Success,
                   'Technician unassigned successfully' AS Message,
                   @AssignmentId AS AssignmentId,
                   CAST(NULL AS INT) AS CommentId,
                   CAST(NULL AS INT) AS RequestId;
        END

        -- =====================================================
        -- ADD_SPARE
        -- =====================================================
        ELSE IF @OperationType = 'ADD_SPARE'
        BEGIN
            DECLARE @PartName NVARCHAR(200), @PartNumber NVARCHAR(100);
            SELECT @PartName = PartName, @PartNumber = PartNumber
            FROM SpareParts WHERE SparePartId = @SparePartId;

            INSERT INTO SparePartRequests (
                ComplaintId, TechnicianId, SparePartId, Quantity,
                UrgencyLevel, Remarks, Status, RequestedAt, CreatedAt,
                PartName, PartNumber
            )
            VALUES (
                @ComplaintId, @TechnicianId, @SparePartId, ISNULL(@SpareQuantity, 1),
                ISNULL(@SpareUrgency, 'Normal'), @SpareRemarks, 'Requested',
                DATEADD(MINUTE, 330, GETUTCDATE()), DATEADD(MINUTE, 330, GETUTCDATE()),
                @PartName, @PartNumber
            );

            SET @SpareRequestId = SCOPE_IDENTITY();

            SELECT CAST(1 AS BIT) AS Success,
                   'Spare part request added successfully' AS Message,
                   CAST(NULL AS INT) AS AssignmentId,
                   CAST(NULL AS INT) AS CommentId,
                   @SpareRequestId AS RequestId;
        END

        -- =====================================================
        -- UPDATE_SPARE
        -- =====================================================
        ELSE IF @OperationType = 'UPDATE_SPARE'
        BEGIN
            UPDATE SparePartRequests
            SET Quantity     = ISNULL(@SpareQuantity, Quantity),
                UrgencyLevel = ISNULL(@SpareUrgency, UrgencyLevel),
                Remarks      = ISNULL(@SpareRemarks, Remarks),
                Status       = ISNULL(@SpareStatus, Status),
                ApprovedBy   = CASE WHEN @SpareStatus IN ('Approved','Rejected')
                                    THEN @UserId ELSE ApprovedBy END,
                ApprovedAt   = CASE WHEN @SpareStatus IN ('Approved','Rejected')
                                    THEN DATEADD(MINUTE, 330, GETUTCDATE()) ELSE ApprovedAt END,
                UpdatedAt    = DATEADD(MINUTE, 330, GETUTCDATE())
            WHERE RequestId = @SpareRequestId;

            SELECT CAST(1 AS BIT) AS Success,
                   'Spare part request updated successfully' AS Message,
                   CAST(NULL AS INT) AS AssignmentId,
                   CAST(NULL AS INT) AS CommentId,
                   @SpareRequestId AS RequestId;
        END

        -- =====================================================
        -- DELETE_SPARE
        -- =====================================================
        ELSE IF @OperationType = 'DELETE_SPARE'
        BEGIN
            DELETE FROM SparePartRequests WHERE RequestId = @SpareRequestId;

            SELECT CAST(1 AS BIT) AS Success,
                   'Spare part request deleted successfully' AS Message,
                   CAST(NULL AS INT) AS AssignmentId,
                   CAST(NULL AS INT) AS CommentId,
                   @SpareRequestId AS RequestId;
        END

        -- =====================================================
        -- ADD_COMMENT
        -- =====================================================
        ELSE IF @OperationType = 'ADD_COMMENT'
        BEGIN
            DECLARE @CurrentStatusId INT;
            SELECT @CurrentStatusId = StatusId FROM Complaints WHERE ComplaintId = @ComplaintId;

            INSERT INTO ComplaintTimeline (ComplaintId, StatusId, Remarks, ActionBy, CreatedAt)
            VALUES (@ComplaintId, @CurrentStatusId, @CommentText, @UserId, DATEADD(MINUTE, 330, GETUTCDATE()));

            SET @CommentId = SCOPE_IDENTITY();

            SELECT CAST(1 AS BIT) AS Success,
                   'Comment added successfully' AS Message,
                   CAST(NULL AS INT) AS AssignmentId,
                   @CommentId AS CommentId,
                   CAST(NULL AS INT) AS RequestId;
        END

        -- =====================================================
        -- UPDATE_COMMENT
        -- =====================================================
        ELSE IF @OperationType = 'UPDATE_COMMENT'
        BEGIN
            UPDATE ComplaintTimeline
            SET Remarks = @CommentText
            WHERE TimelineId = @CommentId;

            SELECT CAST(1 AS BIT) AS Success,
                   'Comment updated successfully' AS Message,
                   CAST(NULL AS INT) AS AssignmentId,
                   @CommentId AS CommentId,
                   CAST(NULL AS INT) AS RequestId;
        END

        -- =====================================================
        -- DELETE_COMMENT
        -- =====================================================
        ELSE IF @OperationType = 'DELETE_COMMENT'
        BEGIN
            DELETE FROM ComplaintTimeline WHERE TimelineId = @CommentId;

            SELECT CAST(1 AS BIT) AS Success,
                   'Comment deleted successfully' AS Message,
                   CAST(NULL AS INT) AS AssignmentId,
                   @CommentId AS CommentId,
                   CAST(NULL AS INT) AS RequestId;
        END

        -- =====================================================
        -- Dropdowns
        -- =====================================================
        ELSE IF @OperationType = 'GET_SPARE_PARTS_DROPDOWN'
        BEGIN
            SELECT SparePartId, PartName, PartNumber, StockQuantity, UnitPrice
            FROM SpareParts
            WHERE IsActive = 1
            ORDER BY PartName;
        END

        ELSE IF @OperationType = 'GET_TECHNICIANS_DROPDOWN'
        BEGIN
            SELECT
                t.TechnicianId,
                u.FullName AS TechnicianName,
                tp.Specialization,
                tp.AvailabilityStatus,
                tp.EmployeeCode
            FROM Technicians t
            INNER JOIN Users u ON t.UserId = u.UserId
            LEFT JOIN TechnicianProfiles tp ON t.UserId = tp.UserId
            WHERE t.IsActive = 1
            ORDER BY u.FullName;
        END

        -- =====================================================
        -- Unknown op
        -- =====================================================
        ELSE
        BEGIN
            SELECT CAST(0 AS BIT) AS Success,
                   'Unknown operation: ' + ISNULL(@OperationType,'<null>') AS Message,
                   CAST(NULL AS INT) AS AssignmentId,
                   CAST(NULL AS INT) AS CommentId,
                   CAST(NULL AS INT) AS RequestId;
        END

    END TRY
    BEGIN CATCH
        SELECT CAST(0 AS BIT) AS Success,
               ERROR_MESSAGE() AS Message,
               CAST(NULL AS INT) AS AssignmentId,
               CAST(NULL AS INT) AS CommentId,
               CAST(NULL AS INT) AS RequestId;
    END CATCH
END
GO

PRINT 'Ticket audit objects are in place.';
GO
