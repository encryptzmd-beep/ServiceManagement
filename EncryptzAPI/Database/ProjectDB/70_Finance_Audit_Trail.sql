/* =============================================================================
   ProjectDB (company database) · 70 · Finance: Audit Trail of the masters (page 7)
   -----------------------------------------------------------------------------
   Finance › Audit › Audit Trail lists every change to a Finance master, newest first,
   from fin.MasterAudit (script 62). No new table.

     IX_fin_MasterAudit_At     newest-first list of a company (keyset paging on AuditId)
     fin.sp_MasterAudit_Search filters (dates, master type, user, action, find) and the
                               record's name, looked up per master type
     fin.sp_MasterAudit_Users  the users who have changed a master, for the filter

   Runs AFTER 62_Finance_Foundation.sql. Run in EACH company database (select it in SSMS
   first; no USE on purpose). SAFE TO RE-RUN: only adds. No data is changed.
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
ELSE IF OBJECT_ID('fin.MasterAudit') IS NULL OR OBJECT_ID('dbo.Locations') IS NULL OR OBJECT_ID('dbo.Users') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no Finance foundation yet. Run 62_Finance_Foundation.sql first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Index: the newest changes of a company first
   ----------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_MasterAudit_At' AND object_id = OBJECT_ID('fin.MasterAudit'))
    CREATE INDEX IX_fin_MasterAudit_At ON fin.MasterAudit (CompanyId, AuditId DESC)
        INCLUDE (EntityName, EntityId, Action, UserId, At);
GO

/* -----------------------------------------------------------------------------
   2. Search
   @To is the last day included. @BeforeId: the smallest AuditId already shown (Load more).
   @Search matches the record's name or the text of the changes (field names and values).
   One row more than @Take is returned when there are more: the API trims it and says HasMore.
   A record that cannot be found any more shows the name its change carried, with "(removed)",
   or "#id". Runs after 63, 67, 68 and 69.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_MasterAudit_Search
    @CompanyId  INT,
    @From       DATE,
    @To         DATE,
    @EntityName VARCHAR(40)   = NULL,
    @UserId     INT           = NULL,
    @Action     CHAR(1)       = NULL,
    @Search     NVARCHAR(100) = NULL,
    @BeforeId   BIGINT        = NULL,
    @Take       INT           = 100
AS
BEGIN
    SET NOCOUNT ON;
    IF @Take IS NULL OR @Take < 1 SET @Take = 100;
    IF @Take > 500 SET @Take = 500;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    DECLARE @Like NVARCHAR(110) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';
    DECLARE @End DATETIME2(0) = DATEADD(DAY, 1, CAST(@To AS DATETIME2(0)));

    ;WITH a AS
    (
        SELECT m.AuditId, m.EntityName, m.EntityId, m.Action, m.Changes, m.UserId, m.At, m.Ip,
               CASE m.EntityName
                   WHEN 'Setting'       THEN JSON_VALUE(m.Changes, '$[0].field')
                   WHEN 'Branch'        THEN (SELECT l.LocationName FROM dbo.Locations l WHERE l.LocationId = m.EntityId AND l.CompanyId = m.CompanyId)
                   WHEN 'CostCentre'    THEN (SELECT c.Name FROM fin.CostCentre c WHERE c.CostCentreId = m.EntityId AND c.CompanyId = m.CompanyId)
                   WHEN 'Project'       THEN (SELECT p.Name FROM fin.Project p WHERE p.FinProjectId = m.EntityId AND p.CompanyId = m.CompanyId)
                   WHEN 'VoucherSeries' THEN (SELECT s.Name FROM fin.VoucherSeries s WHERE s.SeriesId = m.EntityId AND s.CompanyId = m.CompanyId)
                   WHEN 'ApprovalRule'  THEN (SELECT t.Name + N' above ' + FORMAT(r.MinAmount, N'0.##')
                                              FROM fin.ApprovalRule r INNER JOIN fin.VoucherType t ON t.VoucherTypeId = r.VoucherTypeId
                                              WHERE r.ApprovalRuleId = m.EntityId AND r.CompanyId = m.CompanyId)
                   WHEN 'FinancialYear' THEN (SELECT CAST(y.Name AS NVARCHAR(150)) FROM fin.FinancialYear y WHERE y.FinYearId = m.EntityId AND y.CompanyId = m.CompanyId)
                   WHEN 'Group'         THEN (SELECT g.Name FROM fin.AccountGroup g WHERE g.GroupId = m.EntityId AND g.CompanyId = m.CompanyId)
                   WHEN 'Ledger'        THEN (SELECT d.Name FROM fin.Ledger d WHERE d.LedgerId = m.EntityId AND d.CompanyId = m.CompanyId)
                   WHEN 'Unit'          THEN (SELECT u.Symbol FROM fin.Unit u WHERE u.UnitId = m.EntityId AND u.CompanyId = m.CompanyId)
                   WHEN 'Godown'        THEN (SELECT w.Name FROM fin.Godown w WHERE w.GodownId = m.EntityId AND w.CompanyId = m.CompanyId)
                   WHEN 'Salesman'      THEN (SELECT s.Name FROM fin.Salesman s WHERE s.SalesmanId = m.EntityId AND s.CompanyId = m.CompanyId)
               END AS RecordName,
               /* a record that is gone: the name its change carried (a create or a rename) */
               CASE WHEN JSON_VALUE(m.Changes, '$[0].field') IN ('Name', 'Symbol')
                    THEN NULLIF(JSON_VALUE(m.Changes, '$[0].new'), N'') END AS GoneName
        FROM fin.MasterAudit m
        WHERE m.CompanyId = @CompanyId
          AND m.At >= @From AND m.At < @End
          AND (@BeforeId IS NULL OR m.AuditId < @BeforeId)
          AND (@EntityName IS NULL OR m.EntityName = @EntityName)
          AND (@UserId IS NULL OR m.UserId = @UserId)
          AND (@Action IS NULL OR m.Action = @Action)
    )
    SELECT TOP (@Take + 1) a.AuditId, a.EntityName, a.EntityId, a.Action, a.Changes, a.UserId, u.FullName AS UserName, a.At, a.Ip,
           COALESCE(a.RecordName, a.GoneName + N' (removed)', N'#' + CAST(a.EntityId AS NVARCHAR(12))) AS RecordName
    FROM a
    LEFT JOIN dbo.Users u ON u.UserId = a.UserId
    WHERE @Search IS NULL OR a.RecordName LIKE @Like OR a.Changes LIKE @Like
    ORDER BY a.AuditId DESC;
END
GO

/* the users who have changed a master of this company (the filter of the page) */
CREATE OR ALTER PROCEDURE fin.sp_MasterAudit_Users
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT u.UserId, u.FullName AS UserName
    FROM dbo.Users u
    WHERE EXISTS (SELECT 1 FROM fin.MasterAudit m WHERE m.CompanyId = @CompanyId AND m.UserId = u.UserId)
    ORDER BY u.FullName;
END
GO

SET NOEXEC OFF;
GO
