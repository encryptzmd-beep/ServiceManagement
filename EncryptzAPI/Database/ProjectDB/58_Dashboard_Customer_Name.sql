/* =============================================================================
   ProjectDB (company database) - Dashboard: the right customer name
   -----------------------------------------------------------------------------
   The SLA Breached list looked the customer of a ticket up in dbo.Users (CustomerId
   taken as a UserId), so it showed the name of another person, or none. The name now
   comes from dbo.Customers. The SLA list also returns the ticket's id, so Assign on it
   opens with that ticket chosen.

   CHANGES (both copied from New_Tenant_Database.sql)
     dbo.sp_Dashboard_GetStats              customer name in the recent tickets and the SLA list;
                                            + ComplaintId in the SLA list
     dbo.sp_CustomerPortal_TrackComplaint   customer name
   Nothing else changes: the same numbers, rows and order. No table or column is added.

   Runs AFTER 54_Schema_History.sql. Run in EACH company database (select it in SSMS
   first; no USE on purpose), or from the platform console (Databases > Company scripts).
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
    SET @problem = 'You are connected to [' + DB_NAME() + ']. Select the company database first.';
ELSE IF OBJECT_ID('dbo.Complaints') IS NULL OR OBJECT_ID('dbo.Customers') IS NULL
     OR OBJECT_ID('dbo.sp_Dashboard_GetStats') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* 1. The numbers, the recent tickets and the SLA list of the dashboard. */
CREATE OR ALTER PROCEDURE [dbo].[sp_Dashboard_GetStats]
    @RoleId INT = NULL,
    @TechnicianId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    
    -- Overall stats
    SELECT 
        (SELECT COUNT(*) FROM Complaints WHERE IsActive=1) AS TotalComplaints,
        (SELECT COUNT(*) FROM Complaints WHERE StatusId=1 AND IsActive=1) AS NewComplaints,
        (SELECT COUNT(*) FROM Complaints WHERE StatusId=2 AND IsActive=1) AS InProgressComplaints,
        (SELECT COUNT(*) FROM Complaints WHERE StatusId=3 AND IsActive=1) AS ResolvedComplaints,
        (SELECT COUNT(*) FROM Complaints WHERE StatusId=4 AND IsActive=1) AS ClosedComplaints,
        (SELECT COUNT(*) FROM Complaints WHERE SLADeadline < DATEADD(MINUTE, 330, GETUTCDATE()) AND StatusId NOT IN (3,4) AND IsActive=1) AS SLABreached,
        (SELECT COUNT(*) FROM Complaints WHERE IsWarranty=1 AND IsActive=1) AS WarrantyComplaints,
        (SELECT COUNT(*) FROM TechnicianProfiles WHERE AvailabilityStatus=1 AND IsActive=1) AS AvailableTechnicians,
        (SELECT COUNT(*) FROM Schedules WHERE ScheduleDate=CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE) AND IsActive=1) AS TodaySchedules,
        (SELECT COUNT(*) FROM WarrantyReturns WHERE StatusId=1 AND IsActive=1) AS PendingReturns;

    -- Recent complaints
    SELECT  c.ComplaintId, c.ComplaintNumber AS ComplaintNo, c.Subject, c.CreatedDate,
        c.StatusId, c.PriorityId,
        cu.CustomerName,
        t.FullName AS TechnicianName
    FROM Complaints c
    LEFT JOIN Customers cu ON c.CustomerId = cu.CustomerId
    LEFT JOIN TechnicianAssignments TA ON c.ComplaintId = TA.ComplaintId
    LEFT JOIN Technicians TI ON TI.TechnicianId = TA.TechnicianId
    LEFT JOIN Users t ON TI.UserId = t.UserId
    WHERE c.IsActive = 1
    AND (@TechnicianId IS NULL OR TI.TechnicianId = @TechnicianId)
    ORDER BY c.CreatedDate DESC;

    -- SLA breach list
    SELECT  c.ComplaintId, c.ComplaintNumber AS ComplaintNo, c.Subject, c.SLADeadline,
        DATEDIFF(HOUR, c.SLADeadline, DATEADD(MINUTE, 330, GETUTCDATE())) AS HoursOverdue,
        cu.CustomerName
    FROM Complaints c
    LEFT JOIN Customers cu ON c.CustomerId = cu.CustomerId
    WHERE c.SLADeadline < DATEADD(MINUTE, 330, GETUTCDATE()) AND c.StatusId NOT IN (3,4) AND c.IsActive=1
    ORDER BY c.SLADeadline ASC;
END
GO

/* 2. Tracking a ticket in the customer portal. */
CREATE OR ALTER PROCEDURE [dbo].[sp_CustomerPortal_TrackComplaint]
    @ComplaintNo VARCHAR(50),
    @CustomerId INT
AS
BEGIN
    SET NOCOUNT ON;

    -- Get all matching complaints
    SELECT 
        c.*, 
        cu.CustomerName, 
        t.FullName AS TechnicianName
    FROM Complaints c
    LEFT JOIN Customers cu ON c.CustomerId = cu.CustomerId
    LEFT JOIN Users t ON c.AssignedTechnicianId = t.UserId
    WHERE 
        c.ComplaintNumber LIKE '%' + @ComplaintNo + '%'
        AND c.CustomerId = @CustomerId
        AND c.IsActive = 1
    ORDER BY c.CreatedDate DESC;

    -- Get status history for ALL matching complaints
    SELECT 
        csh.*, 
        u.FullName AS ChangedByName
    FROM ComplaintStatusHistory csh
    INNER JOIN Users u ON csh.ChangedBy = u.UserId
    WHERE 
        csh.ComplaintId IN (
            SELECT ComplaintId
            FROM Complaints
            WHERE 
                ComplaintNumber LIKE '%' + @ComplaintNo + '%'
                AND CustomerId = @CustomerId
                AND IsActive = 1
        )
    ORDER BY csh.ChangedDate DESC;
END
GO

PRINT '58_Dashboard_Customer_Name.sql done.';
GO
SET NOEXEC OFF;
GO
