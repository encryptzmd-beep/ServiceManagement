/* =============================================================================
   124_Customer_Timeline.sql   (what the customer sees in the Timeline of the own complaint)

     dbo.sp_Customer_GetComplaintDetail   (third result only; the other two are as before)
          Before: every line of the history with the remarks and the names of the staff.
          Now the customer gets, newest first:
            - Complaint registered
            - Technician assigned / changed / unassigned, Work started, Work completed, with the technician's name
            - a change of the status (On Hold, Closed, Cancelled ...), without the remark. A comment of the staff
              keeps the status it was written in, so it is not a step and is left out
            - the customer's own message, with its text
          Same columns as before; Remarks is filled for the customer's own message only, the name of who did it never.
          The times: some lines were saved in UTC, some in Indian time; here all are in Indian time, in the right order.

   Needs 09. No table or data is changed. Run in EACH tenant database (select it first; no USE on purpose).
   SAFE TO RE-RUN.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO
DECLARE @problem NVARCHAR(400);
IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
    SET @problem = 'You are connected to [' + DB_NAME() + ']. Select the tenant database first.';
ELSE IF OBJECT_ID('dbo.ComplaintTimeline', 'U') IS NULL OR OBJECT_ID('dbo.AssignmentAuditLog', 'U') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no complaint tables. Run the earlier scripts first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Customer_GetComplaintDetail
    @ComplaintId INT,
    @CustomerId  INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    -- Table 0: Complaint detail (quick complaints have no product)
    SELECT c.ComplaintId, c.ComplaintNumber, c.Subject, c.Description,
        c.Priority, c.StatusId,
        ISNULL(cs.StatusName, '') AS StatusName, cs.StatusColor,
        c.SLADeadline, c.CreatedAt, c.UpdatedAt,
        ISNULL(c.IsCustomerConfirmed, 0) AS IsCustomerConfirmed,
        ISNULL(p.ProductName, c.Category) AS ProductName, p.SerialNumber,
        ISNULL(p.Brand, c.BrandName) AS Brand,
        c.NatureOfJob,
        CAST(ISNULL(c.IsWarranty, 0) AS BIT) AS IsWarranty,
        p.WarrantyExpiryDate,
        CASE WHEN p.ProductId IS NULL THEN NULL
             WHEN p.WarrantyExpiryDate IS NULL THEN 'No Warranty'
             WHEN p.WarrantyExpiryDate >= @Today THEN 'In Warranty'
             ELSE 'Expired' END AS WarrantyStatus,
        cu.CustomerName, cu.MobileNumber, cu.City
    FROM dbo.Complaints c
    INNER JOIN dbo.Customers cu ON c.CustomerId = cu.CustomerId
    LEFT JOIN dbo.Products p ON c.ProductId = p.ProductId
    LEFT JOIN dbo.ComplaintStatuses cs ON cs.StatusId = c.StatusId
    WHERE c.ComplaintId = @ComplaintId AND c.CustomerId = @CustomerId;

    IF @@ROWCOUNT = 0
        RETURN;

    -- Table 1: All assigned technicians
    SELECT ta.AssignmentId, ta.AssignmentRole, ta.Status, ta.AssignedAt, ta.CompletedAt,
        u.FullName AS TechnicianName, u.MobileNumber AS TechnicianPhone,
        tp.Specialization, ISNULL(tp.Rating, 0) AS Rating
    FROM dbo.TechnicianAssignments ta
    INNER JOIN dbo.Technicians t ON ta.TechnicianId = t.TechnicianId
    INNER JOIN dbo.Users u ON t.UserId = u.UserId
    LEFT JOIN dbo.TechnicianProfiles tp ON t.UserId = tp.UserId
    WHERE ta.ComplaintId = @ComplaintId
      AND ta.Status <> 'Removed'
    ORDER BY ta.AssignedAt DESC;

    -- Table 2: Timeline for the customer: no remark and no name of the staff
    ;WITH Work AS
    (
        -- CreatedAt is always written by the server in UTC. ChangedAt is Indian time, or UTC when it is the same moment
        SELECT al.AuditId, al.Action, al.Remarks, al.NewRole,
               CASE WHEN al.ChangedAt IS NULL OR ABS(DATEDIFF(MINUTE, al.CreatedAt, al.ChangedAt)) < 5
                    THEN DATEADD(MINUTE, 330, al.CreatedAt) ELSE al.ChangedAt END AS At,
               CASE WHEN al.Action = 'Created' THEN 'Assigned'
                    WHEN al.Action = 'Reassigned' AND al.NewTechnicianId <> ISNULL(al.OldTechnicianId, 0) THEN 'Changed'
                    WHEN al.Action = 'Removed' THEN 'Removed'
                    WHEN al.Action = 'Completed' THEN 'Completed'
                    WHEN al.Action = 'InProgress' OR (al.Action = 'StatusChanged' AND al.Remarks LIKE 'Status % InProgress') THEN 'Started'
                    WHEN al.Action = 'CustomerReply' THEN 'Message' END AS Kind,
               u.FullName AS TechnicianName
        FROM dbo.AssignmentAuditLog al
        LEFT JOIN dbo.TechnicianAssignments ta ON ta.AssignmentId = al.AssignmentId
        LEFT JOIN dbo.Technicians t ON t.TechnicianId = COALESCE(al.NewTechnicianId, al.OldTechnicianId, ta.TechnicianId)
        LEFT JOIN dbo.Users u ON u.UserId = t.UserId
        WHERE ISNULL(al.ComplaintId, ta.ComplaintId) = @ComplaintId
    ),
    Steps AS      -- everything that says which status the complaint has
    (
        SELECT tl.TimelineId, cs.StatusName, cs.StatusColor,
               -- one of the two is Indian time: the later one. Both the same: written by the server in UTC, unless UpdatedAt is filled too
               CASE WHEN tl.UpdatedAt IS NULL AND ABS(DATEDIFF(MINUTE, tl.CreatedAt, ISNULL(tl.ActionAt, tl.CreatedAt))) < 5
                    THEN DATEADD(MINUTE, 330, tl.CreatedAt)
                    WHEN tl.ActionAt IS NULL OR tl.CreatedAt > tl.ActionAt THEN tl.CreatedAt ELSE tl.ActionAt END AS At
        FROM dbo.ComplaintTimeline tl
        INNER JOIN dbo.ComplaintStatuses cs ON cs.StatusId = tl.StatusId
        WHERE tl.ComplaintId = @ComplaintId
        UNION ALL
        SELECT NULL, CASE w.Kind WHEN 'Started' THEN 'InProgress' ELSE 'WorkCompleted' END, NULL, w.At
        FROM Work w WHERE w.Kind IN ('Started', 'Completed')
    ),
    Changes AS
    (
        SELECT s.TimelineId, s.StatusName, s.StatusColor, s.At,
               ISNULL(LAG(s.StatusName) OVER (ORDER BY s.At, ISNULL(s.TimelineId, 0)), 'New') AS Before
        FROM Steps s
    ),
    Lines AS
    (
        SELECT 0 AS TimelineId, N'Complaint registered' AS Title, '#1b4a7a' AS Color, CAST(NULL AS NVARCHAR(1000)) AS Remarks,
               c.CreatedAt AS At, CAST(NULL AS NVARCHAR(200)) AS TechnicianName, CAST(NULL AS NVARCHAR(20)) AS NewRole, 0 AS Rank
        FROM dbo.Complaints c WHERE c.ComplaintId = @ComplaintId
        UNION ALL
        SELECT ch.TimelineId, ch.StatusName, ch.StatusColor, NULL, ch.At, NULL, NULL, 2
        FROM Changes ch
        WHERE ch.TimelineId IS NOT NULL AND ch.StatusName <> ch.Before AND ch.StatusName <> 'New'
          -- assigning a technician sets In Progress by itself: that step is told by "Technician assigned" (or, for an
          -- older assignment without a line in the history, by the technicians of the complaint)
          AND NOT (ch.StatusName IN ('InProgress', 'Assigned') AND ch.Before IN ('New', 'Assigned')
                   AND EXISTS (SELECT 1 FROM Work w WHERE w.Kind = 'Assigned' AND w.At <= DATEADD(SECOND, 5, ch.At)
                               UNION ALL
                               SELECT 1 FROM dbo.TechnicianAssignments ta WHERE ta.ComplaintId = @ComplaintId AND ta.AssignedAt <= DATEADD(SECOND, 5, ch.At)))
        UNION ALL
        SELECT -w.AuditId,
               CASE w.Kind WHEN 'Assigned' THEN N'Technician assigned' WHEN 'Changed' THEN N'Technician changed'
                           WHEN 'Removed' THEN N'Technician unassigned' WHEN 'Started' THEN N'Work started'
                           WHEN 'Completed' THEN N'Work completed' ELSE N'Your message' END,
               CASE w.Kind WHEN 'Assigned' THEN '#1b4a7a' WHEN 'Changed' THEN '#1b4a7a' WHEN 'Started' THEN '#d97706'
                           WHEN 'Completed' THEN '#15803d' ELSE '#94a3b8' END,
               CASE WHEN w.Kind = 'Message' THEN w.Remarks END, w.At,
               CASE WHEN w.Kind <> 'Message' THEN w.TechnicianName END,
               CASE WHEN w.Kind <> 'Message' THEN w.NewRole END, 1
        FROM Work w
        WHERE w.Kind IS NOT NULL
          -- cancelling takes the technician off as well: "Cancelled" says it
          AND NOT (w.Kind = 'Removed' AND EXISTS (SELECT 1 FROM Changes ch WHERE ch.StatusName = 'Cancelled' AND ABS(DATEDIFF(SECOND, ch.At, w.At)) <= 5))
    )
    SELECT l.TimelineId, ABS(l.TimelineId) AS AuditId, l.Title AS StatusName, l.Color AS StatusColor, l.Title AS Action, l.Remarks,
           l.At AS ActionAt, l.At AS ChangedAt,
           CAST(NULL AS NVARCHAR(200)) AS ActionByName, CAST(NULL AS NVARCHAR(200)) AS ChangedByName,
           l.TechnicianName, l.NewRole
    FROM Lines l
    ORDER BY CASE WHEN l.Rank = 0 THEN 1 ELSE 0 END, l.At DESC, l.Rank DESC, ABS(l.TimelineId) DESC;
END
GO

PRINT 'The customer sees the steps of a complaint, not the remarks of the staff.';
GO

SET NOEXEC OFF;
GO
