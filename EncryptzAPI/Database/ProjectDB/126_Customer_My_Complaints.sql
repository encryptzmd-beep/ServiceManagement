/* =============================================================================
   126_Customer_My_Complaints.sql   (My Complaints of the customer portal: all complaints, right counts)

     dbo.sp_Customer_GetMyComplaints   as in 09, and:
          OpenCount, ClosedCount       of all complaints of the customer, not of the page that is read;
                                       a cancelled complaint is in TotalCount only
          IsCustomerConfirmed, ClosedAt   for "You confirmed closure on ..."
          the order is fixed also for complaints of the same moment, so no complaint is on two pages or on none

   Run it before the new API is started. The API of before works with it too.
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
ELSE IF OBJECT_ID('dbo.Complaints', 'U') IS NULL OR COL_LENGTH('dbo.Complaints', 'NatureOfJob') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no complaint tables. Run the earlier scripts first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO
CREATE OR ALTER PROCEDURE dbo.sp_Customer_GetMyComplaints
    @CustomerId   INT,
    @StatusFilter INT = NULL,
    @PageNumber   INT = 1,
    @PageSize     INT = 10
AS
BEGIN
    SET NOCOUNT ON;

    IF ISNULL(@PageNumber, 0) < 1 SET @PageNumber = 1;
    IF ISNULL(@PageSize, 0)   < 1 SET @PageSize   = 10;
    IF @PageSize > 100            SET @PageSize   = 100;

    DECLARE @Offset INT = (@PageNumber - 1) * @PageSize;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);

    SELECT
        c.ComplaintId, c.ComplaintNumber, c.Subject, c.Description,
        c.Priority, c.StatusId,
        ISNULL(cs.StatusName, '') AS StatusName,
        cs.StatusColor,
        c.SLADeadline, c.CreatedAt, ISNULL(c.UpdatedAt, c.CreatedAt) AS UpdatedAt,
        p.ProductName, p.SerialNumber, p.Brand,
        c.NatureOfJob,
        CAST(ISNULL(c.IsWarranty, 0) AS BIT) AS IsWarranty,
        p.WarrantyExpiryDate,
        CASE WHEN p.ProductId IS NULL THEN NULL
             WHEN p.WarrantyExpiryDate IS NULL THEN 'No Warranty'
             WHEN p.WarrantyExpiryDate >= @Today THEN 'In Warranty'
             ELSE 'Expired' END AS WarrantyStatus,
        pt.TechnicianName,
        pt.TechnicianPhone,
        pt.AssignmentRole, pt.AssignmentStatus,
        pt.AssignedAt,
        ISNULL(c.IsCustomerConfirmed, 0) AS IsCustomerConfirmed,
        c.ClosedAt,
        COUNT(*) OVER() AS TotalCount,
        COUNT(CASE WHEN ISNULL(cs.StatusName, '') NOT IN ('Closed', 'Cancelled') THEN 1 END) OVER() AS OpenCount,
        COUNT(CASE WHEN cs.StatusName = 'Closed' THEN 1 END) OVER() AS ClosedCount
    FROM dbo.Complaints c
    LEFT JOIN dbo.ComplaintStatuses cs ON cs.StatusId = c.StatusId
    LEFT JOIN dbo.Products p ON c.ProductId = p.ProductId
    OUTER APPLY
    (
        SELECT TOP 1 tu.FullName AS TechnicianName, tu.MobileNumber AS TechnicianPhone,
               ta.AssignmentRole, ta.Status AS AssignmentStatus, ta.AssignedAt
        FROM dbo.TechnicianAssignments ta
        INNER JOIN dbo.Technicians t ON ta.TechnicianId = t.TechnicianId
        INNER JOIN dbo.Users tu      ON t.UserId = tu.UserId
        WHERE ta.ComplaintId = c.ComplaintId
          AND ta.Status IN ('Assigned', 'InProgress') AND ta.AssignmentRole = 'Primary'
        ORDER BY ta.AssignedAt DESC
    ) pt
    WHERE c.CustomerId = @CustomerId AND ISNULL(c.IsActive, 1) = 1
      AND (@StatusFilter IS NULL OR c.StatusId = @StatusFilter)
    ORDER BY c.CreatedAt DESC, c.ComplaintNumber DESC, c.ComplaintId DESC
    OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY;
END
GO
SET NOEXEC OFF;
GO
