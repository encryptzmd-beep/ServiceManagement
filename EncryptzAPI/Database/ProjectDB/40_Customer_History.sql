/* =============================================================================
   ProjectDB (company database) · Customer history
   -----------------------------------------------------------------------------
   The Customers screen shows what a customer has done: their quotations, sales
   orders and complaints (service jobs), with the technicians of each complaint.

   ADDS
     dbo.sp_Customer_History   four result sets for one customer:
                                 1. quotations   (latest revision of each number)
                                 2. sales orders
                                 3. complaints   (+ status, product, technicians)
                                 4. the totals of the three lists

   Branch: sales orders and complaints are filtered by the row filter
   (05_Scope_RowFilter.sql) to the branch the user picked; quotations are
   filtered here the same way, by the company and branch in SESSION_CONTEXT.
   Each list shows the latest 200.

   Runs AFTER 33_Customer_Master.sql. Run in EACH company database (select it in
   SSMS first; no USE on purpose). New company databases created by the API get
   it automatically. SAFE TO RE-RUN.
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
ELSE IF OBJECT_ID('dbo.sp_Customer_List') IS NULL OR OBJECT_ID('crm.Quotations') IS NULL OR OBJECT_ID('dbo.SalesOrders') IS NULL
    SET @problem = 'Run the sales (09), CRM (14) and customer master (33) scripts first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* a customer's quotations, sales orders and complaints (with their technicians) */
CREATE OR ALTER PROCEDURE dbo.sp_Customer_History
    @CustomerId INT
AS
BEGIN
    SET NOCOUNT ON;

    /* the caller's company and branch (none from SSMS: then nothing is filtered) */
    DECLARE @CompanyId  INT = TRY_CONVERT(INT, SESSION_CONTEXT(N'CompanyId')),
            @LocationId INT = TRY_CONVERT(INT, SESSION_CONTEXT(N'LocationId'));
    IF @CompanyId  = 0 SET @CompanyId  = NULL;
    IF @LocationId = 0 SET @LocationId = NULL;

    /* 1. quotations: the latest revision of each quotation number of the customer's leads */
    SELECT TOP 200
           q.QuotationId, q.LeadId, q.QuotationNo, q.RevisionNo, q.QuoteDate, q.ValidUntil, q.GrandTotal, q.[Status], q.CreatedAt,
           l.SalesOrderId, so.OrderNo AS SalesOrderNo
    FROM crm.Quotations q
    INNER JOIN crm.Leads l       ON l.LeadId = q.LeadId AND l.IsDeleted = 0
    LEFT JOIN dbo.SalesOrders so ON so.SalesOrderId = l.SalesOrderId
    WHERE l.CustomerId = @CustomerId
      AND (@CompanyId  IS NULL OR q.CompanyId  = @CompanyId)
      AND (@LocationId IS NULL OR l.LocationId = @LocationId)
      AND NOT EXISTS (SELECT 1 FROM crm.Quotations q2
                      WHERE q2.CompanyId = q.CompanyId AND q2.QuotationNo = q.QuotationNo AND q2.RevisionNo > q.RevisionNo)
    ORDER BY q.QuoteDate DESC, q.CreatedAt DESC, q.QuotationId DESC;

    /* 2. sales orders */
    SELECT TOP 200
           s.SalesOrderId, s.OrderNo, s.OrderDate, s.GrandTotal, s.[Status], s.CreatedAt
    FROM dbo.SalesOrders s
    WHERE s.CustomerId = @CustomerId AND s.IsActive = 1
    ORDER BY s.OrderDate DESC, s.CreatedAt DESC, s.SalesOrderId DESC;

    /* 3. complaints with their technicians (the assigned ones; removed assignments left out) */
    SELECT TOP 200
           c.ComplaintId,
           ISNULL(NULLIF(c.ComplaintNumber, ''), c.ComplaintNo)            AS ComplaintNumber,
           c.Subject,
           c.NatureOfJob,
           ISNULL(c.CreatedAt, c.CreatedDate)                              AS ComplaintDate,
           ISNULL(c.ClosedAt, c.ClosedDate)                                AS ClosedAt,
           st.StatusName,
           p.ProductName,
           ISNULL(tech.Names, legacy.FullName)                             AS TechnicianNames
    FROM dbo.Complaints c
    LEFT JOIN dbo.ComplaintStatuses st ON st.StatusId = c.StatusId
    LEFT JOIN dbo.Products p           ON p.ProductId = c.ProductId
    OUTER APPLY (
        SELECT STRING_AGG(n.FullName, N', ') AS Names
        FROM (SELECT DISTINCT u.FullName
              FROM dbo.TechnicianAssignments a
              INNER JOIN dbo.Technicians t ON t.TechnicianId = a.TechnicianId
              INNER JOIN dbo.Users u       ON u.UserId = t.UserId
              WHERE a.ComplaintId = c.ComplaintId AND ISNULL(a.[Status], '') <> 'Removed'
                AND NULLIF(LTRIM(RTRIM(u.FullName)), '') IS NOT NULL) n
    ) tech
    OUTER APPLY (
        SELECT TOP 1 u.FullName
        FROM dbo.Technicians t
        INNER JOIN dbo.Users u ON u.UserId = t.UserId
        WHERE t.TechnicianId = c.AssignedTechnicianId
    ) legacy
    WHERE c.CustomerId = @CustomerId AND ISNULL(c.IsActive, 1) = 1
    ORDER BY ISNULL(c.CreatedAt, c.CreatedDate) DESC, c.ComplaintId DESC;

    /* 4. totals (the lists above show at most 200 each) */
    SELECT
        (SELECT COUNT(DISTINCT q.QuotationNo)
         FROM crm.Quotations q
         INNER JOIN crm.Leads l ON l.LeadId = q.LeadId AND l.IsDeleted = 0
         WHERE l.CustomerId = @CustomerId
           AND (@CompanyId  IS NULL OR q.CompanyId  = @CompanyId)
           AND (@LocationId IS NULL OR l.LocationId = @LocationId))                         AS TotalQuotations,
        (SELECT COUNT(*) FROM dbo.SalesOrders s WHERE s.CustomerId = @CustomerId AND s.IsActive = 1) AS TotalOrders,
        (SELECT COUNT(*) FROM dbo.Complaints c  WHERE c.CustomerId = @CustomerId AND ISNULL(c.IsActive, 1) = 1) AS TotalComplaints;
END
GO

PRINT '40_Customer_History.sql applied.';
GO
