/* =============================================================================
   136_Finance_Voucher_Audit.sql   (Finance page 7, Audit Trail: the vouchers)

   Finance > Audit > Audit Trail also lists every voucher entered, changed, approved or cancelled. Everything is read from
   fin.VoucherAudit, which has been written with every save since the first voucher: old vouchers are in the list too.

   ADDS
     IX_fin_VoucherAudit_At          the newest changes of a tenant first
     fin.sp_VoucherAudit_Search      the changes, newest first, each with the version before it; or all versions of one voucher
     fin.sp_VoucherAudit_Summary     the counts on top of the page
     fin.sp_VoucherAudit_Filters     the branches, voucher types and users to choose from

   All three read only the branches the person may open. No data and no existing procedure is changed.

   Runs AFTER 135. Run in EACH tenant database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Seen only by those who have View on Finance Audit Trail (MainDB 94).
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
ELSE IF OBJECT_ID('fin.VoucherAudit') IS NULL OR OBJECT_ID('fin.VoucherItem') IS NULL OR OBJECT_ID('fin.Project') IS NULL OR COL_LENGTH('fin.Voucher', 'FinProjectId') IS NULL OR OBJECT_ID('fin.BranchTransferReceipt') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run them up to 135 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. Index: the newest changes of a tenant first
   ----------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_VoucherAudit_At' AND object_id = OBJECT_ID('fin.VoucherAudit'))
    CREATE INDEX IX_fin_VoucherAudit_At ON fin.VoucherAudit (CompanyId, AuditId DESC) INCLUDE (VoucherId, Version, Action, ChangedBy, ChangedAt);
GO

/* -----------------------------------------------------------------------------
   2. The changes
      @To is the last day included; @BeforeId the smallest AuditId already shown (Load more). One row more than @Take comes back when
      there are more. @Kind: N'M' changed and cancelled, C entered, U changed, E approved / sent back / closed, X cancelled, NULL all.
      An approval is a 'U' whose snapshot is {"event": ...}: it has no fields, so PrevSnapshot is the last version that has them.
      @Search: the number of the voucher, or its party, project or (of a voucher without a party) a ledger of it.
      @VoucherId: every version of that voucher; the other filters are left out, the branches never.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_VoucherAudit_Search
    @CompanyId     INT,
    @MainUserId    INT,
    @IsAdmin       BIT           = 0,
    @From          DATE          = NULL,
    @To            DATE          = NULL,
    @VoucherTypeId SMALLINT      = NULL,
    @LocationId    INT           = NULL,
    @UserId        INT           = NULL,
    @Kind          CHAR(1)       = NULL,
    @Search        NVARCHAR(100) = NULL,
    @BeforeId      BIGINT        = NULL,
    @Take          INT           = 100,
    @VoucherId     INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF @Take IS NULL OR @Take < 1 SET @Take = 100;
    IF @Take > 500 SET @Take = 500;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    IF @VoucherId IS NOT NULL SELECT @From = NULL, @To = NULL, @VoucherTypeId = NULL, @LocationId = NULL, @UserId = NULL, @Kind = NULL, @Search = NULL, @BeforeId = NULL;
    DECLARE @like NVARCHAR(210) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';
    DECLARE @start DATETIME2(0) = ISNULL(CAST(@From AS DATETIME2(0)), '2000-01-01'), @end DATETIME2(0) = DATEADD(DAY, 1, CAST(ISNULL(@To, '2200-01-01') AS DATETIME2(0)));

    CREATE TABLE #b (LocationId INT PRIMARY KEY, Name NVARCHAR(200) NULL);
    INSERT INTO #b (LocationId, Name)
    SELECT l.LocationId, l.LocationName FROM dbo.Locations l
    WHERE l.CompanyId = @CompanyId AND (@LocationId IS NULL OR l.LocationId = @LocationId)
      AND (ISNULL(@IsAdmin, 0) = 1 OR EXISTS (SELECT 1 FROM dbo.UserLocationAccess a WHERE a.MainUserId = @MainUserId AND a.LocationId = l.LocationId));

    SELECT TOP (@Take + 1)
           a.AuditId, a.VoucherId, a.Version, a.Action, a.Snapshot, p.Snapshot AS PrevSnapshot, a.ChangedBy AS UserId, u.FullName AS UserName, a.ChangedAt AS At, a.Ip,
           v.VoucherNo, v.VoucherDate, v.VoucherTypeId, t.Name AS TypeName, v.LocationId, b.Name AS BranchName, COALESCE(l.Name, j.Name) AS PartyName, v.CreatedAt AS EnteredAt,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM fin.VoucherItem i WHERE i.VoucherId = v.VoucherId) THEN 1 ELSE 0 END AS BIT) AS WithItems,
           (SELECT r.TransferId FROM fin.BranchTransferReceipt r WHERE r.VoucherId = v.VoucherId) AS TransferId
    FROM fin.VoucherAudit a
    JOIN fin.Voucher v ON v.VoucherId = a.VoucherId AND v.CompanyId = @CompanyId
    JOIN #b b ON b.LocationId = v.LocationId
    JOIN fin.VoucherType t ON t.VoucherTypeId = v.VoucherTypeId
    LEFT JOIN fin.Ledger l ON l.LedgerId = v.PartyLedgerId
    LEFT JOIN fin.Project j ON j.FinProjectId = v.FinProjectId
    LEFT JOIN dbo.Users u ON u.UserId = a.ChangedBy
    OUTER APPLY (SELECT TOP (1) x.Snapshot FROM fin.VoucherAudit x
                 WHERE x.VoucherId = a.VoucherId AND x.AuditId < a.AuditId AND x.Action <> 'X' AND x.Snapshot NOT LIKE N'{"event"%'
                 ORDER BY x.Version DESC, x.AuditId DESC) p
    WHERE a.CompanyId = @CompanyId
      AND a.ChangedAt >= @start AND a.ChangedAt < @end
      AND (@VoucherId IS NULL OR a.VoucherId = @VoucherId)
      AND (@BeforeId IS NULL OR a.AuditId < @BeforeId)
      AND (@VoucherTypeId IS NULL OR v.VoucherTypeId = @VoucherTypeId)
      AND (@UserId IS NULL OR a.ChangedBy = @UserId)
      AND (@Kind IS NULL OR (@Kind = 'M' AND a.Action IN ('U', 'X')) OR (@Kind IN ('C', 'X') AND a.Action = @Kind)
           OR (@Kind = 'E' AND a.Action = 'U' AND a.Snapshot LIKE N'{"event"%') OR (@Kind = 'U' AND a.Action = 'U' AND a.Snapshot NOT LIKE N'{"event"%'))
      AND (@Search IS NULL OR v.VoucherNo LIKE @like OR l.Name LIKE @like OR j.Name LIKE @like
           OR (v.PartyLedgerId IS NULL AND EXISTS (SELECT 1 FROM OPENJSON(CASE WHEN a.Action = 'X' THEN p.Snapshot ELSE a.Snapshot END, '$.lines') WITH (ledger NVARCHAR(200) '$.ledger') s WHERE s.ledger LIKE @like)))
    ORDER BY a.AuditId DESC
    OPTION (RECOMPILE);
END
GO

/* -----------------------------------------------------------------------------
   3. The counts on top: of the same filters, apart from the kind of change
      A later day: changed or cancelled on a day after the one the voucher was entered on.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_VoucherAudit_Summary
    @CompanyId     INT,
    @MainUserId    INT,
    @IsAdmin       BIT           = 0,
    @From          DATE,
    @To            DATE,
    @VoucherTypeId SMALLINT      = NULL,
    @LocationId    INT           = NULL,
    @UserId        INT           = NULL,
    @Search        NVARCHAR(100) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    DECLARE @like NVARCHAR(210) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';
    DECLARE @start DATETIME2(0) = CAST(@From AS DATETIME2(0)), @end DATETIME2(0) = DATEADD(DAY, 1, CAST(@To AS DATETIME2(0)));

    CREATE TABLE #b (LocationId INT PRIMARY KEY);
    INSERT INTO #b (LocationId)
    SELECT l.LocationId FROM dbo.Locations l
    WHERE l.CompanyId = @CompanyId AND (@LocationId IS NULL OR l.LocationId = @LocationId)
      AND (ISNULL(@IsAdmin, 0) = 1 OR EXISTS (SELECT 1 FROM dbo.UserLocationAccess a WHERE a.MainUserId = @MainUserId AND a.LocationId = l.LocationId));

    SELECT a.VoucherId, a.Action,
           CASE WHEN a.Snapshot LIKE N'{"event"%' THEN 1 ELSE 0 END AS IsEvent,
           CASE WHEN a.ChangedAt >= DATEADD(DAY, 1, CAST(CAST(v.CreatedAt AS DATE) AS DATETIME2(0))) THEN 1 ELSE 0 END AS Late,
           CASE WHEN a.Action = 'U' AND a.Snapshot NOT LIKE N'{"event"%'
                 AND ISNULL(TRY_CONVERT(DECIMAL(18,2), JSON_VALUE(a.Snapshot, '$.amount')), 0) <> ISNULL(TRY_CONVERT(DECIMAL(18,2), JSON_VALUE(p.Snapshot, '$.amount')), 0) THEN 1 ELSE 0 END AS AmountChanged
    INTO #a
    FROM fin.VoucherAudit a
    JOIN fin.Voucher v ON v.VoucherId = a.VoucherId AND v.CompanyId = @CompanyId
    JOIN #b b ON b.LocationId = v.LocationId
    LEFT JOIN fin.Ledger l ON l.LedgerId = v.PartyLedgerId
    LEFT JOIN fin.Project j ON j.FinProjectId = v.FinProjectId
    OUTER APPLY (SELECT TOP (1) x.Snapshot FROM fin.VoucherAudit x
                 WHERE x.VoucherId = a.VoucherId AND x.AuditId < a.AuditId AND x.Action <> 'X' AND x.Snapshot NOT LIKE N'{"event"%'
                 ORDER BY x.Version DESC, x.AuditId DESC) p
    WHERE a.CompanyId = @CompanyId AND a.Action IN ('U', 'X')
      AND a.ChangedAt >= @start AND a.ChangedAt < @end
      AND (@VoucherTypeId IS NULL OR v.VoucherTypeId = @VoucherTypeId)
      AND (@UserId IS NULL OR a.ChangedBy = @UserId)
      AND (@Search IS NULL OR v.VoucherNo LIKE @like OR l.Name LIKE @like OR j.Name LIKE @like
           OR (v.PartyLedgerId IS NULL AND EXISTS (SELECT 1 FROM OPENJSON(CASE WHEN a.Action = 'X' THEN p.Snapshot ELSE a.Snapshot END, '$.lines') WITH (ledger NVARCHAR(200) '$.ledger') s WHERE s.ledger LIKE @like)))
    OPTION (RECOMPILE);

    SELECT COUNT(CASE WHEN Action = 'U' AND IsEvent = 0 THEN 1 END) AS Changed,
           COUNT(DISTINCT CASE WHEN Action = 'U' AND IsEvent = 0 THEN VoucherId END) AS ChangedVouchers,
           COUNT(CASE WHEN AmountChanged = 1 THEN 1 END) AS AmountChanged,
           COUNT(DISTINCT CASE WHEN AmountChanged = 1 THEN VoucherId END) AS AmountVouchers,
           COUNT(DISTINCT CASE WHEN Action = 'X' THEN VoucherId END) AS Cancelled,
           COUNT(CASE WHEN Late = 1 AND IsEvent = 0 THEN 1 END) AS LaterDay
    FROM #a;
END
GO

/* -----------------------------------------------------------------------------
   4. What can be chosen: the branches this person may open; the voucher types and the users that are in their list
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_VoucherAudit_Filters
    @CompanyId  INT,
    @MainUserId INT,
    @IsAdmin    BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LocationId, l.LocationName AS Name INTO #b FROM dbo.Locations l
    WHERE l.CompanyId = @CompanyId
      AND (ISNULL(@IsAdmin, 0) = 1 OR EXISTS (SELECT 1 FROM dbo.UserLocationAccess a WHERE a.MainUserId = @MainUserId AND a.LocationId = l.LocationId));
    SELECT LocationId, Name FROM #b ORDER BY LocationId;

    SELECT t.VoucherTypeId, t.Name FROM fin.VoucherType t
    WHERE EXISTS (SELECT 1 FROM fin.Voucher v JOIN #b b ON b.LocationId = v.LocationId WHERE v.CompanyId = @CompanyId AND v.VoucherTypeId = t.VoucherTypeId)
    ORDER BY t.VoucherTypeId;

    SELECT u.UserId, u.FullName AS UserName FROM dbo.Users u
    WHERE u.UserId IN (SELECT a.ChangedBy FROM fin.VoucherAudit a JOIN fin.Voucher v ON v.VoucherId = a.VoucherId JOIN #b b ON b.LocationId = v.LocationId WHERE a.CompanyId = @CompanyId)
    ORDER BY u.FullName;
END
GO

PRINT 'The Audit Trail lists the vouchers too.';
GO

SET NOEXEC OFF;
GO
