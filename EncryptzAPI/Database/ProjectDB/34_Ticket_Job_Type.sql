/* =============================================================================
   ProjectDB (company database) · Tickets list: Installation / Service / All
   -----------------------------------------------------------------------------
   CHANGES
     dbo.sp_Complaint_GetAll   copied from 09_Sales_Order_Despatch.sql:
                               + @JobType (Installation / Service) and, as a second
                               result, the number of each under the same filters.
                               Installation = the nature of the job is Installation
                               (what a despatch raises); everything else is Service.

   Runs AFTER 33_Customer_Master.sql. Run in EACH company database (select it in SSMS
   first; no USE on purpose). New company databases created by the API get it
   automatically. No data is changed. SAFE TO RE-RUN.
   TO GO BACK: run the section "8. Complaint list" of 09_Sales_Order_Despatch.sql.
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
ELSE IF OBJECT_ID('dbo.Locations') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database (dbo.Locations is missing).';
ELSE IF COL_LENGTH('dbo.Complaints', 'NatureOfJob') IS NULL
    SET @problem = 'Run 09_Sales_Order_Despatch.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Complaint_GetAll
    @StatusId INT = NULL,
    @Priority NVARCHAR(20) = NULL,
    @TechnicianId INT = NULL,
    @SearchTerm NVARCHAR(200) = NULL,
    @FromDate DATE = NULL,
    @ToDate DATE = NULL,
    @SLAStatus NVARCHAR(20) = NULL,
    @SortBy NVARCHAR(50) = 'CreatedAt',
    @SortOrder NVARCHAR(4) = 'DESC',
    @PageNumber INT = 1,
    @PageSize INT = 20,
    @JobType NVARCHAR(20) = NULL        -- Installation / Service / NULL = both
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(7) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Today DATE = CAST(@Now AS DATE);

    SELECT c.ComplaintId, c.ComplaintNumber, c.Subject, c.Description, c.Priority,
           cs.StatusId, cs.StatusName, cs.StatusColor,
           cust.CustomerId, cust.CustomerName, cust.MobileNumber AS CustomerMobile, cust.City AS CustomerCity,
           p.ProductId, p.ProductName, p.SerialNumber, p.Brand,
           c.NatureOfJob,
           CAST(ISNULL(c.IsWarranty, 0) AS BIT) AS IsWarranty,
           p.WarrantyExpiryDate,
           CASE WHEN p.ProductId IS NULL THEN NULL
                WHEN p.WarrantyExpiryDate IS NULL THEN 'No Warranty'
                WHEN p.WarrantyExpiryDate >= @Today THEN 'In Warranty'
                ELSE 'Expired' END AS WarrantyStatus,
           c.SLADeadline,
           CASE WHEN cs.StatusName IN ('Closed','WorkCompleted') THEN 'Completed'
                WHEN c.SLADeadline < @Now THEN 'Breached'
                WHEN c.SLADeadline < DATEADD(HOUR, 2, @Now) THEN 'AtRisk'
                ELSE 'OnTrack' END AS SLAStatus,
           CAST(CASE WHEN cs.StatusName NOT IN ('Closed','WorkCompleted') AND c.SLADeadline < @Now THEN 1 ELSE 0 END AS BIT) AS IsSLABreached,
           DATEDIFF(MINUTE, c.CreatedAt, ISNULL(c.ClosedAt, @Now)) AS ElapsedMinutes,
           (SELECT STRING_AGG(u2.FullName, ', ')
            FROM TechnicianAssignments ta2
            JOIN Technicians t2 ON ta2.TechnicianId = t2.TechnicianId
            JOIN Users u2 ON t2.UserId = u2.UserId
            WHERE ta2.ComplaintId = c.ComplaintId
              AND ta2.Status NOT IN ('Cancelled', 'Removed')) AS AssignedTechnicians,
           c.ClosedAt, c.CreatedAt, c.UpdatedAt, COUNT(*) OVER() AS TotalCount
    FROM Complaints c
    JOIN ComplaintStatuses cs ON c.StatusId = cs.StatusId
    JOIN Customers cust ON c.CustomerId = cust.CustomerId
    LEFT JOIN Products p ON c.ProductId = p.ProductId
    LEFT JOIN TechnicianAssignments ta ON c.ComplaintId = ta.ComplaintId AND ta.Status != 'Cancelled'
    WHERE (@StatusId IS NULL OR c.StatusId = @StatusId)
    AND (@Priority IS NULL OR c.Priority = @Priority)
    AND (@TechnicianId IS NULL OR ta.TechnicianId = @TechnicianId)
    AND (@FromDate IS NULL OR CAST(c.CreatedAt AS DATE) >= @FromDate)
    AND (@ToDate IS NULL OR CAST(c.CreatedAt AS DATE) <= @ToDate)
    AND (@SearchTerm IS NULL OR c.ComplaintNumber LIKE '%' + @SearchTerm + '%' OR c.Subject LIKE '%' + @SearchTerm + '%'
         OR cust.CustomerName LIKE '%' + @SearchTerm + '%' OR p.SerialNumber LIKE '%' + @SearchTerm + '%')
    AND (@SLAStatus IS NULL
         OR (@SLAStatus = 'Breached' AND c.SLADeadline < @Now AND cs.StatusName NOT IN ('Closed','WorkCompleted'))
         OR (@SLAStatus = 'AtRisk' AND c.SLADeadline BETWEEN @Now AND DATEADD(HOUR, 2, @Now) AND cs.StatusName NOT IN ('Closed','WorkCompleted'))
         OR (@SLAStatus = 'OnTrack' AND c.SLADeadline > DATEADD(HOUR, 2, @Now) AND cs.StatusName NOT IN ('Closed','WorkCompleted')))
    AND (@JobType IS NULL
         OR (@JobType = 'Installation' AND LTRIM(RTRIM(ISNULL(c.NatureOfJob, N''))) = N'Installation')
         OR (@JobType = 'Service' AND NOT (LTRIM(RTRIM(ISNULL(c.NatureOfJob, N''))) = N'Installation')))
    GROUP BY c.ComplaintId, c.ComplaintNumber, c.Subject, c.Description, c.Priority, cs.StatusId, cs.StatusName, cs.StatusColor,
             cust.CustomerId, cust.CustomerName, cust.MobileNumber, cust.City, p.ProductId, p.ProductName, p.SerialNumber, p.Brand,
             c.NatureOfJob, c.IsWarranty, p.WarrantyExpiryDate,
             c.SLADeadline, c.ClosedAt, c.CreatedAt, c.UpdatedAt
    ORDER BY CASE WHEN @SortBy='Priority' THEN CASE c.Priority WHEN 'Critical' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 ELSE 4 END END ASC,
             c.CreatedAt DESC
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;

    -- the tabs: how many of each job type, under the same filters
    SELECT x.AllCount, x.InstallationCount, x.AllCount - x.InstallationCount AS ServiceCount,
           CASE @JobType WHEN 'Installation' THEN x.InstallationCount
                         WHEN 'Service' THEN x.AllCount - x.InstallationCount
                         ELSE x.AllCount END AS TotalCount
    FROM (SELECT COUNT(*) AS AllCount,
                 ISNULL(SUM(CASE WHEN LTRIM(RTRIM(ISNULL(c.NatureOfJob, N''))) = N'Installation' THEN 1 ELSE 0 END), 0) AS InstallationCount
          FROM Complaints c
          JOIN ComplaintStatuses cs ON c.StatusId = cs.StatusId
          JOIN Customers cust ON c.CustomerId = cust.CustomerId
          LEFT JOIN Products p ON c.ProductId = p.ProductId
          WHERE (@StatusId IS NULL OR c.StatusId = @StatusId)
          AND (@Priority IS NULL OR c.Priority = @Priority)
          AND (@TechnicianId IS NULL OR EXISTS (SELECT 1 FROM TechnicianAssignments ta WHERE ta.ComplaintId = c.ComplaintId AND ta.Status != 'Cancelled' AND ta.TechnicianId = @TechnicianId))
          AND (@FromDate IS NULL OR CAST(c.CreatedAt AS DATE) >= @FromDate)
          AND (@ToDate IS NULL OR CAST(c.CreatedAt AS DATE) <= @ToDate)
          AND (@SearchTerm IS NULL OR c.ComplaintNumber LIKE '%' + @SearchTerm + '%' OR c.Subject LIKE '%' + @SearchTerm + '%'
               OR cust.CustomerName LIKE '%' + @SearchTerm + '%' OR p.SerialNumber LIKE '%' + @SearchTerm + '%')
          AND (@SLAStatus IS NULL
               OR (@SLAStatus = 'Breached' AND c.SLADeadline < @Now AND cs.StatusName NOT IN ('Closed','WorkCompleted'))
               OR (@SLAStatus = 'AtRisk' AND c.SLADeadline BETWEEN @Now AND DATEADD(HOUR, 2, @Now) AND cs.StatusName NOT IN ('Closed','WorkCompleted'))
               OR (@SLAStatus = 'OnTrack' AND c.SLADeadline > DATEADD(HOUR, 2, @Now) AND cs.StatusName NOT IN ('Closed','WorkCompleted')))) x;
END
GO

PRINT 'The tickets list can be filtered by Installation and Service.';
GO
SET NOEXEC OFF;
GO
