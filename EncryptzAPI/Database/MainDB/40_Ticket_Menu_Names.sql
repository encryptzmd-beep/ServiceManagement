/* =============================================================================
   MainDB · 40 · Complaints are called Tickets in the staff menu
   -----------------------------------------------------------------------------
   Run in the SaaS main database AFTER 38_Module_Rearrange.sql. SAFE TO RE-RUN.
   Only the names of three menu rows change (paths and rights stay). An entry somebody
   renamed is left as it is. 39_Module_Rearrange_Rollback.sql puts the old names back.
   The customer portal keeps the word Complaint.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.MenuItems') IS NULL OR OBJECT_ID('dbo.Bak38_State') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (script 38 run) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

UPDATE m SET MenuName = v.NewName
FROM dbo.MenuItems m
INNER JOIN (VALUES
    (N'complaints/list',    N'All Complaints',   N'All Tickets'),
    (N'reports/complaints', N'Complaint Report', N'Ticket Report')) v (ItemPath, OldName, NewName)
        ON LOWER(LTRIM(RTRIM(m.MenuPath))) IN (v.ItemPath, N'/' + v.ItemPath) AND m.MenuName = v.OldName;

-- the group is recognised by the page in it
UPDATE g SET MenuName = N'Tickets'
FROM dbo.MenuItems g
WHERE g.MenuName = N'Complaints' AND g.ParentMenuId IS NULL
  AND EXISTS (SELECT 1 FROM dbo.MenuItems c WHERE c.ParentMenuId = g.MenuId AND LOWER(LTRIM(RTRIM(c.MenuPath))) IN (N'complaints/list', N'/complaints/list'));

PRINT 'The staff menu says Tickets. Log in again to see it.';
GO
SET NOEXEC OFF;
GO
