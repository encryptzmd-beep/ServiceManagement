/* =============================================================================
   ProjectDB (company database) · Print template
   -----------------------------------------------------------------------------
   One company setting on Settings > Print Settings > Template: which layout the
   quotation and the sales order print in.

     Print.Template   classic   the layout every company has printed in so far (default)
                      blue      blue title bars, Customer / Quotation Details side by side,
                                and the company's IF REQUIRED list (Print.OptionalItems)
                                under the total of a quotation

   Existing values are never changed, so every company keeps printing as before
   until its admin picks another template. Runs AFTER 29_Document_Print.sql. Run in
   EACH company database (select it in SSMS first; no USE on purpose). New company
   databases created by the API get it automatically. SAFE TO RE-RUN.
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
ELSE IF OBJECT_ID('dbo.SystemSettings') IS NULL
     OR NOT EXISTS (SELECT 1 FROM dbo.SystemSettings WHERE SettingKey = 'Print.CompanyLogo')
    SET @problem = 'Run 29_Document_Print.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

MERGE dbo.SystemSettings AS t
USING (VALUES
    ('Print.Template', N'classic', 'Print', 'select:classic,blue',
     N'Layout of the printed quotation and sales order: classic, or blue with the IF REQUIRED list', 1)
) AS s (SettingKey, SettingValue, SettingGroup, DataType, Description, IsEditable)
    ON t.SettingKey = s.SettingKey
WHEN NOT MATCHED THEN
    INSERT (SettingKey, SettingValue, SettingGroup, DataType, Description, IsEditable, ModifiedDate)
    VALUES (s.SettingKey, s.SettingValue, s.SettingGroup, s.DataType, s.Description, s.IsEditable, DATEADD(MINUTE, 330, GETUTCDATE()));
GO

PRINT 'Print template is in place.';
GO
SET NOEXEC OFF;
GO
