/* =============================================================================
   ProjectDB (company database) · Find a sales order by its quotation number
   -----------------------------------------------------------------------------
   Sales › Sales Orders: the search also finds an order by the number of a quotation of the
   lead it was converted from (for example QT-0019), even when the order's reference does
   not hold it. The list shows that quotation (the accepted one) under the bill number.

   CHANGES
     dbo.sp_SalesOrder_GetAll   copied from 09_Sales_Order_Despatch.sql: + QuotationNo,
                                QuotationRevision; + search on the lead's quotation numbers
   Nothing else changes. No table or column is added.

   Runs AFTER 50_Quotation_Customer_Edit.sql. Run in EACH company database (select it in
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
ELSE IF OBJECT_ID('dbo.SalesOrders') IS NULL OR OBJECT_ID('crm.Leads') IS NULL OR OBJECT_ID('crm.Quotations') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with sales orders and CRM. Run 14_CRM.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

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
                 FROM dbo.Despatches d WHERE d.SalesOrderId = so.SalesOrderId ORDER BY d.DespatchId DESC) d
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

PRINT 'Sales order search by quotation number applied.';
GO
SET NOEXEC OFF;
GO
