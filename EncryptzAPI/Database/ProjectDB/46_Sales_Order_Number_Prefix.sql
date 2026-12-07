/* =============================================================================
   ProjectDB (company database) · Sales order number starts with SO
   -----------------------------------------------------------------------------
   The sales order number is made from the setting Sales.InvoicePrefix, which was
   INV, so a sales order read INV-0001. It now reads SO-0001.

   CHANGES
     dbo.SystemSettings   Sales.InvoicePrefix: INV -> SO, and its description now says
                          it is the prefix of the sales order number. Only a company
                          still on the first default (INV, with the first description)
                          is changed; one that set its own prefix keeps it. A company
                          can set INV again in Settings › Sales; a re-run does not undo
                          that (the description has changed by then).
   The running number goes on as before; orders already saved keep their numbers.

   Runs AFTER 45_Spare_Parts_On_Sales.sql. Run in EACH company database (select it in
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
ELSE IF OBJECT_ID('dbo.Locations') IS NULL OR OBJECT_ID('dbo.SystemSettings') IS NULL OR OBJECT_ID('dbo.SalesOrders') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database with sales orders.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

UPDATE dbo.SystemSettings
SET SettingValue = N'SO',
    ModifiedDate = DATEADD(MINUTE, 330, GETUTCDATE())
WHERE SettingKey = 'Sales.InvoicePrefix'
  AND LTRIM(RTRIM(ISNULL(SettingValue, N''))) IN (N'INV', N'')
  AND Description LIKE N'Prefix of the bill (invoice) number%';

UPDATE dbo.SystemSettings
SET Description = N'Prefix of the sales order number, e.g. SO'
WHERE SettingKey = 'Sales.InvoicePrefix'
  AND Description LIKE N'Prefix of the bill (invoice) number%';

UPDATE dbo.SystemSettings
SET Description = N'Put the date (yyyyMMdd) into the sales order and despatch numbers: SO-20261009-0001'
WHERE SettingKey = 'Sales.InvoiceIncludeDate'
  AND Description LIKE N'Put the date (yyyyMMdd) into the bill number%';
GO

PRINT 'Sales order number prefix applied.';
GO
SET NOEXEC OFF;
GO
