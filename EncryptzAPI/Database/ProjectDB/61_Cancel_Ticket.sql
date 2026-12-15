/* =============================================================================
   ProjectDB (company database) · 61 · Cancel a ticket
   -----------------------------------------------------------------------------
   Office staff can cancel a ticket from the Tickets list or the ticket window, with a reason.

     Who / when        users with the edit right of Tickets; a ticket that is not Work
                       Completed, Closed or Cancelled
     Reason            required, written on the ticket's timeline with the login and time
     Work started      a ticket with work on it (a technician In Progress or Completed, a site
                       visit, a photo, a part or a payment) is cancelled only after the user
                       confirms it; all of that stays on the ticket as history
     Despatch          an installation ticket made by a despatch is refused: the despatch is
                       cancelled instead (Sales › Despatches), which cancels its ticket
     Technicians       open assignments are marked Removed (with an audit row) and the
                       technician is free again when it was their only job; the ticket's
                       schedule is switched off
     Customer          not informed

   CHANGES
     dbo.ComplaintStatuses     row 'Cancelled' added when a database has none
     dbo.sp_Complaint_Cancel   NEW: @CheckOnly = 1 only tells what cancelling would do

   Runs AFTER 60_Complaint_Audit.sql. Run in EACH company database (select it in SSMS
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
ELSE IF OBJECT_ID('dbo.Complaints') IS NULL OR OBJECT_ID('dbo.ComplaintTimeline') IS NULL OR OBJECT_ID('dbo.ComplaintStatuses') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with tickets.';
ELSE IF OBJECT_ID('dbo.Despatches') IS NULL OR OBJECT_ID('dbo.AssignmentAuditLog') IS NULL
    SET @problem = 'Run 59_Cancel_Despatch.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.ComplaintStatuses WHERE StatusName = 'Cancelled')
    INSERT INTO dbo.ComplaintStatuses (StatusName, StatusColor, SortOrder, CompanyId, ProjectId, LocationId)
    VALUES ('Cancelled', '#DC2626', 7, 0, 0, 0);
GO

/* Cancels a ticket. One result: Success, Message, WorkStarted (cancelling then needs
   @ConfirmWorkStarted = 1), DespatchNo (made by a despatch: refused),
   the work found (Technicians, Visits, Photos, Parts, Payments) and the ticket's number,
   subject and customer for the confirmation box. @CheckOnly = 1 changes nothing. */
CREATE OR ALTER PROCEDURE dbo.sp_Complaint_Cancel
    @ComplaintId        INT,
    @Reason             NVARCHAR(500) = NULL,
    @ActionBy           INT,
    @ConfirmWorkStarted BIT = 0,
    @CheckOnly          BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Now DATETIME2 = DATEADD(MINUTE, 330, GETUTCDATE()),
            @TicketNo NVARCHAR(50), @Subject NVARCHAR(500), @Customer NVARCHAR(200),
            @StatusName NVARCHAR(50), @CancelledId INT, @DespatchNo NVARCHAR(50),
            @Technicians NVARCHAR(400), @Visits INT, @Photos INT, @Parts INT, @Payments INT,
            @Started BIT = 0, @Message NVARCHAR(400);

    SET @Reason = NULLIF(LTRIM(RTRIM(@Reason)), '');

    BEGIN TRANSACTION;

    SELECT @TicketNo = ISNULL(ISNULL(c.ComplaintNumber, c.ComplaintNo), ''), @Subject = c.Subject,
           @Customer = cu.CustomerName, @StatusName = ISNULL(cs.StatusName, '')
    FROM dbo.Complaints c WITH (UPDLOCK, HOLDLOCK)
    LEFT JOIN dbo.ComplaintStatuses cs ON cs.StatusId = c.StatusId
    LEFT JOIN dbo.Customers cu ON cu.CustomerId = c.CustomerId
    WHERE c.ComplaintId = @ComplaintId AND ISNULL(c.IsActive, 1) = 1;

    SELECT TOP 1 @CancelledId = StatusId FROM dbo.ComplaintStatuses WHERE StatusName = 'Cancelled' ORDER BY StatusId;

    SELECT TOP 1 @DespatchNo = d.DespatchNo
    FROM dbo.Despatches d
    WHERE d.InstallationComplaintId = @ComplaintId AND d.[Status] <> 'Cancelled'
    ORDER BY d.DespatchId DESC;

    /* the work already on the ticket: kept as history, but the user must confirm */
    SELECT @Technicians = STRING_AGG(CAST(x.Name AS NVARCHAR(MAX)), ', ')
    FROM (SELECT DISTINCT ISNULL(u.FullName, 'Technician') + ' (' + CASE a.[Status] WHEN 'InProgress' THEN 'In Progress' ELSE a.[Status] END + ')' AS Name
          FROM dbo.TechnicianAssignments a
          LEFT JOIN dbo.Technicians t ON t.TechnicianId = a.TechnicianId
          LEFT JOIN dbo.Users u ON u.UserId = t.UserId
          WHERE a.ComplaintId = @ComplaintId AND a.[Status] IN ('InProgress', 'Completed')) x;
    SELECT @Visits   = COUNT(*) FROM dbo.TechnicianSiteArrivals WHERE ComplaintId = @ComplaintId;
    SELECT @Photos   = COUNT(*) FROM dbo.ServiceImages          WHERE ComplaintId = @ComplaintId;
    SELECT @Parts    = (SELECT COUNT(*) FROM dbo.SparePartRequests  WHERE ComplaintId = @ComplaintId)
                     + (SELECT COUNT(*) FROM dbo.RepairPartRequests WHERE ComplaintId = @ComplaintId);
    SELECT @Payments = COUNT(*) FROM dbo.ComplaintPayments      WHERE ComplaintId = @ComplaintId;
    IF @Technicians IS NOT NULL OR @Visits > 0 OR @Photos > 0 OR @Parts > 0 OR @Payments > 0
        SET @Started = 1;

    IF @TicketNo IS NULL
        SET @Message = 'Ticket not found.';
    ELSE IF @StatusName IN ('WorkCompleted', 'Closed', 'Cancelled')
        SET @Message = 'Ticket ' + @TicketNo + ' is ' + CASE @StatusName WHEN 'WorkCompleted' THEN 'work completed' ELSE LOWER(@StatusName) END + ' and cannot be cancelled.';
    ELSE IF @DespatchNo IS NOT NULL
        SET @Message = 'This installation ticket was made by despatch ' + @DespatchNo + '. Cancel the despatch instead, on the Despatches screen.';
    ELSE IF @CancelledId IS NULL
        SET @Message = 'This database has no ticket status Cancelled.';

    IF @Message IS NULL AND @CheckOnly = 0
    BEGIN
        IF @Reason IS NULL
            SET @Message = 'Please give a reason for cancelling.';
        ELSE IF @Started = 1 AND ISNULL(@ConfirmWorkStarted, 0) = 0
            SET @Message = 'Work has already started on this ticket. Confirm to cancel it.';
    END

    IF @Message IS NOT NULL OR @CheckOnly = 1
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(CASE WHEN @Message IS NULL THEN 1 ELSE 0 END AS BIT) AS Success,
               ISNULL(@Message, 'Ticket ' + @TicketNo + ' can be cancelled.') AS Message,
               CAST(@Started AS BIT) AS WorkStarted,
               @DespatchNo AS DespatchNo, @TicketNo AS ComplaintNumber, @Subject AS Subject, @Customer AS CustomerName,
               @StatusName AS StatusName, @Technicians AS Technicians,
               ISNULL(@Visits, 0) AS Visits, ISNULL(@Photos, 0) AS Photos, ISNULL(@Parts, 0) AS Parts, ISNULL(@Payments, 0) AS Payments;
        RETURN;
    END

    DECLARE @Remark NVARCHAR(500) = LEFT('Cancelled: ' + @Reason + CASE WHEN @Started = 1 THEN ' (work had started)' ELSE '' END, 500);

    UPDATE dbo.Complaints SET StatusId = @CancelledId, UpdatedAt = @Now WHERE ComplaintId = @ComplaintId;
    INSERT INTO dbo.ComplaintTimeline (ComplaintId, StatusId, Remarks, ActionBy, ActionAt, CreatedAt, UpdatedAt)
    VALUES (@ComplaintId, @CancelledId, @Remark, @ActionBy, @Now, @Now, @Now);

    /* the technicians come off the job; finished assignments stay as they are */
    DECLARE @Off TABLE (AssignmentId INT, TechnicianId INT, AssignmentRole NVARCHAR(20));
    UPDATE dbo.TechnicianAssignments
    SET [Status] = 'Removed', UpdatedAt = @Now
    OUTPUT inserted.AssignmentId, inserted.TechnicianId, inserted.AssignmentRole INTO @Off
    WHERE ComplaintId = @ComplaintId AND ISNULL([Status], '') NOT IN ('Removed', 'Cancelled', 'Completed');

    INSERT INTO dbo.AssignmentAuditLog (AssignmentId, ComplaintId, [Action], OldTechnicianId, OldRole, ChangedBy, Remarks)
    SELECT AssignmentId, @ComplaintId, 'Removed', TechnicianId, AssignmentRole, @ActionBy, LEFT('Ticket ' + @TicketNo + ' was cancelled: ' + @Reason, 500)
    FROM @Off;

    /* free again when this was their only job, as when a technician is unassigned */
    UPDATE tp SET AvailabilityStatus = 1
    FROM dbo.TechnicianProfiles tp
    INNER JOIN dbo.Technicians t ON t.UserId = tp.UserId
    INNER JOIN @Off o ON o.TechnicianId = t.TechnicianId
    WHERE tp.AvailabilityStatus = 2
      AND NOT EXISTS (SELECT 1 FROM dbo.TechnicianAssignments a
                      WHERE a.TechnicianId = t.TechnicianId AND a.[Status] NOT IN ('Removed', 'Cancelled', 'Completed'));

    UPDATE dbo.Schedules SET IsActive = 0, ModifiedBy = @ActionBy, ModifiedDate = @Now
    WHERE ComplaintId = @ComplaintId AND ISNULL(IsActive, 1) = 1;

    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, 'Ticket ' + @TicketNo + ' cancelled.' AS Message, CAST(@Started AS BIT) AS WorkStarted,
           NULL AS DespatchNo, @TicketNo AS ComplaintNumber, @Subject AS Subject, @Customer AS CustomerName,
           'Cancelled' AS StatusName, @Technicians AS Technicians,
           ISNULL(@Visits, 0) AS Visits, ISNULL(@Photos, 0) AS Photos, ISNULL(@Parts, 0) AS Parts, ISNULL(@Payments, 0) AS Payments;
END
GO

PRINT 'Cancel ticket objects are in place.';
GO
