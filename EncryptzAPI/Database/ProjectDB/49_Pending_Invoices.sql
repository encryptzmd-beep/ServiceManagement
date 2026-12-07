/* =============================================================================
   ProjectDB (company database) · Sales orders waiting for their invoice
   -----------------------------------------------------------------------------
   Sales › Pending Invoices lists every sales order that has no invoice PDF attached
   (document type Invoice, not removed). Attaching the invoice takes it off the list.
   A reopened order (its invoice became "Invoice (replaced)", 48_Change_Before_Despatch.sql)
   is listed again until the new invoice is attached. Cancelled orders are not listed.
   Orders saved before this script first ran are taken as invoiced: the first run notes the
   last order id in SystemSettings (Sales.PendingInvoicesAfterOrderId) and only later orders
   are listed, besides an older order that is reopened for changes.

   CHANGES
     dbo.sp_SalesOrder_PendingInvoices   NEW: the list, oldest first, with paging and a search
     IX_SalesDocuments_Order_Type        NEW index: finds an order's invoice without a scan
     SystemSettings                      NEW row Sales.PendingInvoicesAfterOrderId (set once, never moved)
   Nothing else changes. The rows are branch-scoped by the security policy, as every bill.

   Runs AFTER 48_Change_Before_Despatch.sql. Run in EACH company database (select it in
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
ELSE IF OBJECT_ID('dbo.SalesOrders') IS NULL OR OBJECT_ID('dbo.SalesDocuments') IS NULL OR OBJECT_ID('dbo.Customers') IS NULL
       OR OBJECT_ID('dbo.SystemSettings') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with sales orders and documents. Run 23_Sales_Documents_Despatch_Mode.sql first.';
ELSE IF COL_LENGTH('dbo.SalesOrders', 'ReopenedAt') IS NULL
    SET @problem = 'Run 48_Change_Before_Despatch.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SalesDocuments_Order_Type' AND object_id = OBJECT_ID('dbo.SalesDocuments'))
    CREATE INDEX IX_SalesDocuments_Order_Type ON dbo.SalesDocuments (SalesOrderId, DocumentType, IsDeleted);
GO

/* Orders saved so far are taken as invoiced. Set on the first run only, so a re-run never
   hides an order that is waiting. Shown read-only under Settings › Sales. */
IF NOT EXISTS (SELECT 1 FROM dbo.SystemSettings WHERE SettingKey = 'Sales.PendingInvoicesAfterOrderId')
    INSERT INTO dbo.SystemSettings (SettingKey, SettingValue, SettingGroup, DataType, Description, IsEditable, ModifiedDate)
    VALUES ('Sales.PendingInvoicesAfterOrderId',
            CAST(ISNULL((SELECT MAX(SalesOrderId) FROM dbo.SalesOrders), 0) AS NVARCHAR(12)),
            'Sales', 'int', N'Pending Invoices lists orders after this id; older ones were taken as invoiced', 0,
            DATEADD(MINUTE, 330, GETUTCDATE()));
GO

/* Sales orders (not cancelled) with no invoice PDF attached, oldest first: the orders saved
   after Pending Invoices started, and any older order reopened for changes. */
CREATE OR ALTER PROCEDURE dbo.sp_SalesOrder_PendingInvoices
    @SearchTerm NVARCHAR(100) = NULL,
    @PageNumber INT           = 1,
    @PageSize   INT           = 20
AS
BEGIN
    SET NOCOUNT ON;
    SET @SearchTerm = NULLIF(LTRIM(RTRIM(@SearchTerm)), '');
    SET @PageNumber = CASE WHEN ISNULL(@PageNumber, 0) < 1 THEN 1 ELSE @PageNumber END;
    SET @PageSize   = CASE WHEN ISNULL(@PageSize, 0) BETWEEN 1 AND 200 THEN @PageSize ELSE 20 END;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    DECLARE @AfterId INT = ISNULL((SELECT TOP 1 TRY_CONVERT(INT, SettingValue) FROM dbo.SystemSettings
                                   WHERE SettingKey = 'Sales.PendingInvoicesAfterOrderId'), 0);

    SELECT so.SalesOrderId, so.OrderNo, so.OrderDate, so.[Status], so.ReferenceNo,
           so.CustomerId, c.CustomerName, c.MobileNumber AS CustomerMobile, so.City, so.GrandTotal,
           (SELECT COUNT(*) FROM dbo.SalesOrderItems i WHERE i.SalesOrderId = so.SalesOrderId) AS LineCount,
           DATEDIFF(DAY, so.OrderDate, @Today) AS DaysWaiting,
           -- reopened for changes: the old invoice is kept as "Invoice (replaced)"
           CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.SalesDocuments r
                                  WHERE r.SalesOrderId = so.SalesOrderId AND r.DocumentType = N'Invoice (replaced)' AND r.IsDeleted = 0)
                     THEN 1 ELSE 0 END AS BIT) AS InvoiceReplaced,
           COUNT(*) OVER() AS TotalCount
    FROM dbo.SalesOrders so
    INNER JOIN dbo.Customers c ON c.CustomerId = so.CustomerId
    WHERE so.IsActive = 1
      AND so.[Status] <> 'Cancelled'
      AND (so.SalesOrderId > @AfterId OR so.ReopenedAt IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM dbo.SalesDocuments d
                      WHERE d.SalesOrderId = so.SalesOrderId AND d.DocumentType = N'Invoice' AND d.IsDeleted = 0)
      AND (@SearchTerm IS NULL
           OR so.OrderNo     LIKE '%' + @SearchTerm + '%'
           OR c.CustomerName LIKE '%' + @SearchTerm + '%'
           OR c.MobileNumber LIKE '%' + @SearchTerm + '%'
           OR so.ReferenceNo LIKE '%' + @SearchTerm + '%')
    ORDER BY so.OrderDate, so.SalesOrderId
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END
GO

PRINT 'Pending invoices list applied.';
GO
SET NOEXEC OFF;
GO
