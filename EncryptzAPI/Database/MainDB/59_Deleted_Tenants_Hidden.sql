/* =============================================================================
   MainDB · 59 · Deleted tenants out of the working lists
   -----------------------------------------------------------------------------
   SaaS plan, Phase 7 follow-up (docs/SaaS-Platform-Plan.md).

   A deleted (or removed) tenant is history: it is kept in the database but no longer shown
   where the team works.

   CHANGES (procedures only)
     sp_PlatformTenants_List     the Subscriptions list and every tenant search box leave out
                                 deleted tenants; @IncludeDeleted = 1 still lists them
     sp_PlatformDashboard        trials ending, grace, dropped to free, due this month,
                                 upgrade requests and set-up failed count only tenants that
                                 are not being deleted or deleted
     sp_PlatformDashboard_List   the same for the lists behind those numbers

   LIVE CLIENTS: nothing changes for a company that is not deleted. Safe to re-run.

   Run in the SaaS main database AFTER 58_Tenant_Remove.sql.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.sp_TenantRemove_Request') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 58_Tenant_Remove.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_PlatformTenants_List
    @Search        NVARCHAR(100) = NULL,
    @BillingState  NVARCHAR(20)  = NULL,
    @PartnerId     INT           = NULL,
    @AfterId       INT           = NULL,
    @Take          INT           = 50,
    @IncludeDeleted BIT          = 0      -- 1 = also the deleted tenants (MainDB 59)
AS
BEGIN
    SET NOCOUNT ON;
    SET @Take = CASE WHEN ISNULL(@Take, 0) < 1 THEN 50 WHEN @Take > 200 THEN 200 ELSE @Take END;
    SET @Search = NULLIF(LTRIM(RTRIM(ISNULL(@Search, N''))), N'');
    DECLARE @Like NVARCHAR(210) = CASE WHEN @Search IS NULL THEN NULL
        ELSE N'%' + REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[') + N'%' END;

    SELECT TOP (@Take)
           c.CompanyId, c.CompanyName, c.CompanyCode, c.City, c.IsActive, c.ProvisionStatus, c.Status, c.BillingState,
           c.CreatedAt, c.PartnerId, sp.PartnerName,
           dbo.fn_Company_UsedUsers(c.CompanyId)     AS UsedUsers,
           dbo.fn_Company_LicensedUsers(c.CompanyId) AS LicensedUsers,
           (SELECT STRING_AGG(CONCAT(m.ModuleName, N': ', p.PlanName, N' (', s.State, N')'), N' · ') WITHIN GROUP (ORDER BY m.SortOrder)
            FROM dbo.CompanySubscriptions s
            JOIN dbo.Modules m ON m.ModuleId = s.ModuleId
            JOIN dbo.Plans p   ON p.PlanId = s.PlanId
            WHERE s.CompanyId = c.CompanyId AND s.State <> N'Cancelled') AS Plans,
           (SELECT MIN(COALESCE(s.GraceEndsOn, s.TrialEndsOn, s.PeriodEndsOn))
            FROM dbo.CompanySubscriptions s
            WHERE s.CompanyId = c.CompanyId AND s.State IN (N'Trial', N'Active', N'Grace')) AS NextEndsOn
    FROM dbo.Companies c
    JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    WHERE (@AfterId IS NULL OR c.CompanyId < @AfterId)
      AND (@IncludeDeleted = 1 OR ISNULL(c.Status, N'Active') <> N'Deleted')
      AND (@BillingState IS NULL OR c.BillingState = @BillingState)
      AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
      AND (@Like IS NULL OR c.CompanyName LIKE @Like ESCAPE N'\' OR c.CompanyCode LIKE @Like ESCAPE N'\'
                         OR c.City LIKE @Like ESCAPE N'\' OR c.TenantKey LIKE @Like ESCAPE N'\')
    ORDER BY c.CompanyId DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_PlatformDashboard
    @PartnerId INT = NULL,
    @ModuleId  INT = NULL,
    @PlanId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    DECLARE @MonthStart DATE = DATEFROMPARTS(YEAR(@Today), MONTH(@Today), 1);
    DECLARE @MonthEnd DATE = EOMONTH(@Today);

    ;WITH Subs AS (
        SELECT s.SubscriptionId, s.CompanyId, s.State, s.TrialEndsOn, s.PeriodEndsOn
        FROM dbo.CompanySubscriptions s
        JOIN dbo.Companies c ON c.CompanyId = s.CompanyId
        WHERE s.State <> N'Cancelled'
          AND ISNULL(c.Status, N'Active') NOT IN (N'Deleting', N'Deleted')
          AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
          AND (@ModuleId IS NULL OR s.ModuleId = @ModuleId)
          AND (@PlanId IS NULL OR s.PlanId = @PlanId)
    ),
    Tenants AS (
        SELECT c.CompanyId, c.Status, c.IsActive, c.BillingState, c.ProvisionStatus
        FROM dbo.Companies c
        WHERE ISNULL(c.Status, N'Active') NOT IN (N'Deleting', N'Deleted')
          AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
          AND (@ModuleId IS NULL AND @PlanId IS NULL OR EXISTS (
                SELECT 1 FROM dbo.CompanySubscriptions s
                WHERE s.CompanyId = c.CompanyId AND s.State <> N'Cancelled'
                  AND (@ModuleId IS NULL OR s.ModuleId = @ModuleId) AND (@PlanId IS NULL OR s.PlanId = @PlanId)))
    )
    SELECT
        (SELECT COUNT(*) FROM Tenants WHERE Status = N'Active' AND IsActive = 1)                         AS ActiveTenants,
        (SELECT COUNT(*) FROM Subs WHERE State = N'Trial' AND TrialEndsOn BETWEEN @Today AND DATEADD(DAY, 7, @Today)) AS TrialsEnding,
        (SELECT COUNT(*) FROM Subs WHERE State = N'Grace')                                                AS InGrace,
        (SELECT COUNT(DISTINCT e.SubscriptionId) FROM dbo.SubscriptionEvents e
            JOIN Subs s ON s.SubscriptionId = e.SubscriptionId
            WHERE e.EventType = N'DroppedToFree' AND e.CreatedAt >= @MonthStart)                         AS DroppedToFree,
        (SELECT COUNT(*) FROM Subs WHERE State = N'Active' AND PeriodEndsOn BETWEEN @MonthStart AND @MonthEnd) AS DueThisMonth,
        (SELECT COUNT(*) FROM Tenants WHERE BillingState = N'Unassigned' AND Status = N'Active' AND IsActive = 1) AS Unassigned,
        (SELECT COUNT(*) FROM Tenants WHERE Status = N'Suspended' OR (IsActive = 0 AND Status = N'Active')) AS Suspended,
        (SELECT COUNT(*) FROM Tenants WHERE ProvisionStatus = N'Failed')                                  AS ProvisionFailed,
        (SELECT COUNT(*) FROM dbo.UpgradeRequests u JOIN Tenants t ON t.CompanyId = u.CompanyId
            WHERE u.Status = N'Open')                                                                      AS UpgradeRequests,
        (SELECT ISNULL(SUM(p.Amount), 0) FROM dbo.PlatformPayments p
            WHERE p.PaidOn BETWEEN @MonthStart AND @MonthEnd AND (@PartnerId IS NULL OR p.PartnerId = @PartnerId)) AS ReceivedThisMonth,
        @Today AS Today;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_PlatformDashboard_List
    @Tile      NVARCHAR(30),
    @PartnerId INT = NULL,
    @ModuleId  INT = NULL,
    @PlanId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Today DATE = CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE);
    DECLARE @MonthStart DATE = DATEFROMPARTS(YEAR(@Today), MONTH(@Today), 1);
    DECLARE @MonthEnd DATE = EOMONTH(@Today);

    IF @Tile IN (N'TrialsEnding', N'InGrace', N'DroppedToFree', N'DueThisMonth')
    BEGIN
        SELECT TOP (500) c.CompanyId, c.CompanyName, c.CompanyCode, sp.PartnerName, m.ModuleName, p.PlanName, s.State,
               CASE s.State WHEN N'Trial' THEN s.TrialEndsOn WHEN N'Active' THEN s.PeriodEndsOn WHEN N'Grace' THEN s.GraceEndsOn END AS EndsOn,
               CAST(NULL AS NVARCHAR(400)) AS Detail
        FROM dbo.CompanySubscriptions s
        JOIN dbo.Companies c      ON c.CompanyId = s.CompanyId
        JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
        JOIN dbo.Modules m        ON m.ModuleId = s.ModuleId
        JOIN dbo.Plans p          ON p.PlanId = s.PlanId
        WHERE s.State <> N'Cancelled'
          AND ISNULL(c.Status, N'Active') NOT IN (N'Deleting', N'Deleted')
          AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
          AND (@ModuleId IS NULL OR s.ModuleId = @ModuleId)
          AND (@PlanId IS NULL OR s.PlanId = @PlanId)
          AND (   (@Tile = N'TrialsEnding' AND s.State = N'Trial' AND s.TrialEndsOn BETWEEN @Today AND DATEADD(DAY, 7, @Today))
               OR (@Tile = N'InGrace' AND s.State = N'Grace')
               OR (@Tile = N'DueThisMonth' AND s.State = N'Active' AND s.PeriodEndsOn BETWEEN @MonthStart AND @MonthEnd)
               OR (@Tile = N'DroppedToFree' AND EXISTS (SELECT 1 FROM dbo.SubscriptionEvents e
                        WHERE e.SubscriptionId = s.SubscriptionId AND e.EventType = N'DroppedToFree' AND e.CreatedAt >= @MonthStart)))
        ORDER BY EndsOn, c.CompanyName;
        RETURN;
    END

    IF @Tile = N'UpgradeRequests'
    BEGIN
        SELECT TOP (500) c.CompanyId, c.CompanyName, c.CompanyCode, sp.PartnerName, m.ModuleName, wp.PlanName, u.Kind AS State,
               CAST(u.RequestedAt AS DATE) AS EndsOn,
               CONCAT(CASE WHEN u.Kind = N'Users' THEN CONCAT(u.WantedUsers, N' more users') ELSE N'Upgrade' END,
                      CASE WHEN u.Note IS NULL THEN N'' ELSE N': ' + u.Note END) AS Detail
        FROM dbo.UpgradeRequests u
        JOIN dbo.Companies c      ON c.CompanyId = u.CompanyId
        JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
        LEFT JOIN dbo.Modules m   ON m.ModuleId = u.ModuleId
        LEFT JOIN dbo.Plans wp    ON wp.PlanId = u.WantedPlanId
        WHERE u.Status = N'Open' AND ISNULL(c.Status, N'Active') NOT IN (N'Deleting', N'Deleted') AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
          AND (@ModuleId IS NULL OR u.ModuleId = @ModuleId)
        ORDER BY u.UpgradeRequestId;
        RETURN;
    END

    SELECT TOP (500) c.CompanyId, c.CompanyName, c.CompanyCode, sp.PartnerName, CAST(NULL AS NVARCHAR(100)) AS ModuleName,
           CAST(NULL AS NVARCHAR(100)) AS PlanName,
           CASE WHEN c.ProvisionStatus = N'Failed' THEN N'Failed' ELSE c.Status END AS State,
           CAST(COALESCE(c.SuspendedAt, c.CreatedAt) AS DATE) AS EndsOn,
           CASE WHEN @Tile = N'ProvisionFailed' THEN LEFT(c.ProvisionError, 400) WHEN @Tile = N'Suspended' THEN c.SuspendReason END AS Detail
    FROM dbo.Companies c
    JOIN dbo.SalesPartners sp ON sp.PartnerId = c.PartnerId
    WHERE ISNULL(c.Status, N'Active') NOT IN (N'Deleting', N'Deleted')
      AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
      AND (@ModuleId IS NULL AND @PlanId IS NULL OR EXISTS (
            SELECT 1 FROM dbo.CompanySubscriptions s
            WHERE s.CompanyId = c.CompanyId AND s.State <> N'Cancelled'
              AND (@ModuleId IS NULL OR s.ModuleId = @ModuleId) AND (@PlanId IS NULL OR s.PlanId = @PlanId)))
      AND (   (@Tile = N'ActiveTenants' AND c.Status = N'Active' AND c.IsActive = 1)
           OR (@Tile = N'Unassigned' AND c.BillingState = N'Unassigned' AND c.Status = N'Active' AND c.IsActive = 1)
           OR (@Tile = N'Suspended' AND (c.Status = N'Suspended' OR (c.IsActive = 0 AND c.Status = N'Active')))
           OR (@Tile = N'ProvisionFailed' AND c.ProvisionStatus = N'Failed'))
    ORDER BY c.CompanyId DESC;
END
GO
