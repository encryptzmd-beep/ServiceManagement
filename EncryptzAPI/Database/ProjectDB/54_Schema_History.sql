/* =============================================================================
   ProjectDB (company database) · Schema history
   -----------------------------------------------------------------------------
   Every company database records which company scripts it has: dbo.SchemaHistory, one
   row per script (its key is the file name without .sql, for example 53_Quotation_List_
   Chronological). The platform console's script runner reads it to skip a database that
   already has a script, and to refuse one where another version of the script ran.

   The scripts 10 to 53 are recorded as Baseline (no checksum: they ran before there was
   a history), but only when the database really has 53 (its last procedure is there).
   This script itself is recorded by whoever runs it: the runner, or the API when it
   builds a new company database. Run by hand in SSMS, it records itself as Manual.

   CHANGES
     dbo.SchemaHistory   new table: ScriptKey, Checksum, AppliedAt, AppliedBy, DurationMs, Source
   Nothing else changes.

   Runs AFTER 53_Quotation_List_Chronological.sql. Run in EACH company database (select it
   in SSMS first; no USE on purpose), or from the platform console (Databases > Company
   scripts). New company databases created by the API get it automatically. SAFE TO RE-RUN.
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
ELSE IF OBJECT_ID('dbo.Locations') IS NULL OR OBJECT_ID('dbo.sp_Project_GetLocations') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is not a company database.';
ELSE IF OBJECT_ID('crm.sp_Quotation_Neighbours') IS NULL
    SET @problem = 'Run the company scripts up to 53_Quotation_List_Chronological.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF OBJECT_ID('dbo.SchemaHistory') IS NULL
CREATE TABLE dbo.SchemaHistory
(
    ScriptKey  NVARCHAR(100) NOT NULL CONSTRAINT PK_SchemaHistory PRIMARY KEY,
    Checksum   CHAR(64)      NULL,      -- SHA-256 of the script as run; NULL for Baseline rows
    AppliedAt  DATETIME2(0)  NOT NULL CONSTRAINT DF_SchemaHistory_AppliedAt DEFAULT (SYSUTCDATETIME()),
    AppliedBy  NVARCHAR(200) NULL,
    DurationMs INT           NULL,
    Source     VARCHAR(20)   NOT NULL CONSTRAINT DF_SchemaHistory_Source DEFAULT ('Manual')
        CONSTRAINT CK_SchemaHistory_Source CHECK (Source IN ('Baseline', 'Manual', 'Provision', 'Runner'))
);
GO

-- the scripts this database had before the history existed (checked above: 53 is there)
INSERT dbo.SchemaHistory (ScriptKey, Checksum, AppliedBy, Source)
SELECT b.ScriptKey, NULL, N'Baseline', 'Baseline'
FROM (VALUES
    (N'10_Branch_Access'), (N'11_Consultancy'), (N'12_Consultancy_Candidates'), (N'13_Consultancy_Candidate_Search'),
    (N'14_CRM'), (N'15_CRM_Convert_Check'), (N'16_CRM_Board_Reports'), (N'17_CRM_Product_Fixes'),
    (N'18_Service_Workflow_Settings'), (N'19_Technician_Attendance_Optional'), (N'20_Transaction_Toolbar'),
    (N'21_Product_Categories'), (N'22_CRM_Lead_Delete'), (N'23_Sales_Documents_Despatch_Mode'),
    (N'24_QA_Product_Job_Fixes'), (N'25_Unified_Despatch'), (N'26_CRM_Lead_Products'), (N'27_CRM_Lead_Data_Access'),
    (N'28_Transporter_Master'), (N'29_Document_Print'), (N'30_Sales_Order_Workflow'), (N'31_Quotation_Defaults'),
    (N'32_Job_Card'), (N'33_Customer_Master'), (N'34_Ticket_Job_Type'), (N'35_Product_Hsn_Gst'),
    (N'36_Despatch_Driver_Phone'), (N'37_Technician_Without_Login'), (N'38_Print_Template'),
    (N'39_Quotation_Optional_Items'), (N'40_Customer_History'), (N'41_Sales_Order_Prices_Incl_Gst'),
    (N'42_Job_Card_Products'), (N'43_Delivery_Address'), (N'44_Spare_Part_Hsn_Mrp'), (N'45_Spare_Parts_On_Sales'),
    (N'46_Sales_Order_Number_Prefix'), (N'47_Mobile_Optional_Sales'), (N'48_Change_Before_Despatch'),
    (N'49_Pending_Invoices'), (N'50_Quotation_Customer_Edit'), (N'51_Sales_Order_Search_Quotation'),
    (N'52_Customer_Master_From_Sales'), (N'53_Quotation_List_Chronological')
) AS b (ScriptKey)
WHERE NOT EXISTS (SELECT 1 FROM dbo.SchemaHistory h WHERE h.ScriptKey = b.ScriptKey);
GO

-- run by hand: record this script too (the runner and the API record it with its checksum instead)
IF NOT EXISTS (SELECT 1 FROM dbo.SchemaHistory WHERE ScriptKey = N'54_Schema_History')
   AND APP_NAME() NOT LIKE N'Encryptz%'
    INSERT dbo.SchemaHistory (ScriptKey, Checksum, AppliedBy, Source)
    VALUES (N'54_Schema_History', NULL, SUSER_SNAME(), 'Manual');
GO

SET NOEXEC OFF;
GO
PRINT '54_Schema_History.sql done.';
GO
