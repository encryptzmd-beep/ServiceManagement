/* =============================================================================
   123_Complaint_Status_Text.sql   (the history of a complaint shows an arrow, not a question mark)

     dbo.sp_ManageComplaintDetails   (changed in place, one text only)
          An assignment changed by this procedure wrote "Status ? Completed" to the history: the text had an arrow
          but was not written as Unicode. Now it is the real arrow. The API of today starts and completes a job
          with sp_Assignment_UpdateStatus ("Status changed to ..."), so this is for an older API only.
     dbo.AssignmentAuditLog
          The lines already written by the system with the wrong sign get the arrow. Only lines with the action
          StatusChanged or Completed whose text starts with that very text; no other remark is touched.

   Needs 60. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: a procedure that has the change is left alone. When it is not as expected, nothing is changed.
   The arrow is written as NCHAR(8594), so the script gives the same result however the file is read.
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
ELSE IF OBJECT_ID('dbo.sp_ManageComplaintDetails', 'P') IS NULL OR OBJECT_ID('dbo.AssignmentAuditLog', 'U') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no complaint tables. Run the earlier scripts first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

DECLARE @sql NVARCHAR(MAX) = OBJECT_DEFINITION(OBJECT_ID(N'dbo.sp_ManageComplaintDetails'));
DECLARE @new NVARCHAR(100) = N'CONCAT(N''Status '', NCHAR(8594), N'' '', @Status)';
DECLARE @from NVARCHAR(40) = N'CONCAT(''Status ', @to NVARCHAR(40) = N' '', @Status)';
DECLARE @a INT, @b INT, @c INT;

BEGIN TRANSACTION;
IF @sql IS NULL THROW 51000, N'dbo.sp_ManageComplaintDetails cannot be read. Nothing was changed.', 1;
IF CHARINDEX(@new, @sql) = 0
BEGIN
    SET @a = CHARINDEX(@from, @sql);
    SET @b = CHARINDEX(@to, @sql, @a + 1);
    -- the CREATE statement itself, not a comment above it
    SET @c = PATINDEX(N'%PROCEDURE [[]dbo].[[]sp_ManageComplaintDetails]%', @sql);
    IF @c = 0 SET @c = PATINDEX(N'%PROCEDURE dbo.sp_ManageComplaintDetails%', @sql);
    IF @a = 0 OR @b = 0 OR @c = 0 OR @c > @a OR @b - (@a + DATALENGTH(@from) / 2) > 3   -- the arrow, or the 3 signs it was read as
       OR CHARINDEX(@from, @sql, @a + 1) > 0
        THROW 51000, N'dbo.sp_ManageComplaintDetails is not as expected. Nothing was changed.', 1;
    SET @sql = STUFF(@sql, @a, @b + DATALENGTH(@to) / 2 - @a, @new);
    SET @sql = N'CREATE OR ALTER ' + SUBSTRING(@sql, @c, LEN(@sql));
    EXEC sys.sp_executesql @sql;
END

-- the lines already written: "?" (or the 3 signs of a script read with the wrong code page) becomes the arrow
DECLARE @bad3 NVARCHAR(3) = NCHAR(226) + NCHAR(8224) + NCHAR(8217);
UPDATE dbo.AssignmentAuditLog
SET Remarks = CASE WHEN LEFT(Remarks, 9) = N'Status ? ' THEN STUFF(Remarks, 8, 1, NCHAR(8594)) ELSE STUFF(Remarks, 8, 3, NCHAR(8594)) END
WHERE [Action] IN (N'StatusChanged', N'Completed')
  AND (LEFT(Remarks, 9) = N'Status ? ' OR LEFT(Remarks, 11) COLLATE Latin1_General_BIN2 = N'Status ' + @bad3 + N' ');
PRINT CONCAT(@@ROWCOUNT, N' old line(s) of the complaint history corrected.');
COMMIT TRANSACTION;
GO

PRINT 'The history of a complaint shows the arrow in "Status -> ...".';
GO

SET NOEXEC OFF;
GO
