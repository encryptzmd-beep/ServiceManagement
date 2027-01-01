/* =============================================================================
   125_Internal_Note.sql   (the "Internal note" tick of a ticket comment is kept)

     dbo.ComplaintTimeline.IsInternal   (new column, 0 = no)
     dbo.sp_ManageComplaintDetails      (changed in place, comments only)
          ADD_COMMENT saves the tick (it was sent and dropped); the comments of a ticket return it (it was always 0).

   The mark is for the staff: no comment is shown to the customer, with or without it (124).
   Comments saved before this script have no mark: the tick was not kept anywhere.

   Needs 60. Run in EACH tenant database (select it first; no USE on purpose).
   SAFE TO RE-RUN: a procedure that has the change is left alone. When it is not as expected, nothing is changed.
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
ELSE IF OBJECT_ID('dbo.sp_ManageComplaintDetails', 'P') IS NULL OR OBJECT_ID('dbo.ComplaintTimeline', 'U') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no complaint tables. Run the earlier scripts first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

DECLARE @sql NVARCHAR(MAX) = OBJECT_DEFINITION(OBJECT_ID(N'dbo.sp_ManageComplaintDetails'));
DECLARE @read0 NVARCHAR(200) = N'CAST(0 AS BIT) AS IsInternal,',
        @read1 NVARCHAR(200) = N'ct.IsInternal AS IsInternal,',
        @line0 NVARCHAR(200) = N'SELECT t.TimelineId, t.Remarks, t.ActionBy, t.CreatedAt, s.StatusName AS StatusLabel,',
        @line1 NVARCHAR(200) = N'SELECT t.TimelineId, t.Remarks, t.ActionBy, t.CreatedAt, t.IsInternal, s.StatusName AS StatusLabel,',
        @cols0 NVARCHAR(200) = N'INSERT INTO ComplaintTimeline (ComplaintId, StatusId, Remarks, ActionBy, CreatedAt)',
        @cols1 NVARCHAR(200) = N'INSERT INTO ComplaintTimeline (ComplaintId, StatusId, Remarks, ActionBy, CreatedAt, IsInternal)',
        @vals0 NVARCHAR(200) = N'VALUES (@ComplaintId, @CurrentStatusId, @CommentText, @UserId, DATEADD(MINUTE, 330, GETUTCDATE()));',
        @vals1 NVARCHAR(200) = N'VALUES (@ComplaintId, @CurrentStatusId, @CommentText, @UserId, DATEADD(MINUTE, 330, GETUTCDATE()), ISNULL(@IsInternal, 0));';
DECLARE @add INT, @cols INT, @vals INT, @c INT;

BEGIN TRANSACTION;
IF COL_LENGTH('dbo.ComplaintTimeline', 'IsInternal') IS NULL
    ALTER TABLE dbo.ComplaintTimeline ADD IsInternal BIT NOT NULL CONSTRAINT DF_ComplaintTimeline_IsInternal DEFAULT (0);

IF @sql IS NULL THROW 51000, N'dbo.sp_ManageComplaintDetails cannot be read. Nothing was changed.', 1;
IF CHARINDEX(@vals1, @sql) = 0
BEGIN
    SET @add  = CHARINDEX(N'@OperationType = ''ADD_COMMENT''', @sql);
    SET @cols = CHARINDEX(@cols0, @sql, @add + 1);
    SET @vals = CHARINDEX(@vals0, @sql);
    -- the CREATE statement itself, not a comment above it
    SET @c = PATINDEX(N'%PROCEDURE [[]dbo].[[]sp_ManageComplaintDetails]%', @sql);
    IF @c = 0 SET @c = PATINDEX(N'%PROCEDURE dbo.sp_ManageComplaintDetails%', @sql);
    IF @c = 0 OR @add < @c OR @cols < @add OR @vals < @cols OR @vals - @cols > 200
       OR CHARINDEX(N'@IsInternal BIT', @sql) = 0
       OR (LEN(@sql) - LEN(REPLACE(@sql, @vals0, N''))) <> LEN(@vals0)
       OR (LEN(@sql) - LEN(REPLACE(@sql, @read0, N''))) <> LEN(@read0)
       OR (LEN(@sql) - LEN(REPLACE(@sql, @line0, N''))) <> LEN(@line0)
        THROW 51000, N'dbo.sp_ManageComplaintDetails is not as expected. Nothing was changed.', 1;
    SET @sql = STUFF(@sql, @vals, LEN(@vals0), @vals1);     -- from the end to the start: the positions stay right
    SET @sql = STUFF(@sql, @cols, LEN(@cols0), @cols1);
    SET @sql = REPLACE(REPLACE(@sql, @read0, @read1), @line0, @line1);
    SET @sql = N'CREATE OR ALTER ' + SUBSTRING(@sql, @c, LEN(@sql));
    EXEC sys.sp_executesql @sql;
END
COMMIT TRANSACTION;
GO

PRINT 'The "Internal note" tick of a ticket comment is kept.';
GO

SET NOEXEC OFF;
GO
