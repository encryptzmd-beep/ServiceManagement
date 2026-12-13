/* =============================================================================
   MainDB · 69 · Platform console overview dashboard
   -----------------------------------------------------------------------------
   Mock: docs/mockups/platform-overview-dashboard.html

   The first page of the platform console (/platform) becomes a dashboard: what needs
   attention, the key figures, the trends and two short lists. It reads existing data only.

   ADDS
     sp_PlatformOverview          the figures and the series of the overview, for all tenants
                                  or one partner / application (8 result sets, see below)
     IX_SupportTickets_Created    tickets by the day they were opened, for the weekly chart
   CHANGES (CREATE OR ALTER, same parameters)
     sp_PlatformDashboard_List    three more lists: Expiring30 (paid periods ending in the
                                  next 30 days), NewThisMonth (tenants created this month),
                                  TrialsRunning (subscriptions on trial)

   LIVE CLIENTS: read only; no table changes, no company affected.

   Run in the SaaS main database AFTER 68. SAFE TO RE-RUN. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.SupportTickets') IS NULL OR OBJECT_ID('dbo.CompanyUserActivity') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (after 54_Support_Tickets.sql and 52_Tenant_Usage.sql) before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_SupportTickets_Created' AND object_id = OBJECT_ID(N'dbo.SupportTickets'))
    CREATE INDEX IX_SupportTickets_Created ON dbo.SupportTickets (CreatedAt) INCLUDE (CompanyId, ResolvedAt, Status);
GO

/* -----------------------------------------------------------------------------
   sp_PlatformOverview
     1 one row: NewThisMonth, ReceivedLastMonth, TrialsRunning, Expiring30, TicketsNew,
       TicketsUrgentNew, TicketsUnassigned, TicketsOpen, TicketsOpened7, TicketsOpenedBefore7,
       ActiveUsers7, ActiveUsersBefore7, Today
     2 money received by month, the last 12 months (Month, Amount)
     3 new tenants by month, the last 6 months (Month, Tenants)
     4 support tickets by week, the last 8 weeks from Monday (WeekStart, Opened, Resolved)
     5 tenants by state (State, Tenants): Suspended, Grace, Paid, Trial, Free
     6 active subscriptions by application (ModuleName, Subscriptions)
     7 subscriptions ending soon: in grace, or a paid period ending within 30 days (top 6)
     8 the latest open or waiting tickets (top 6)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.sp_PlatformOverview
    @PartnerId INT = NULL,
    @ModuleId  INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    DECLARE @Today DATE = CAST(@Now AS DATE);
    DECLARE @MonthStart DATE = DATEFROMPARTS(YEAR(@Today), MONTH(@Today), 1);
    DECLARE @LastMonthStart DATE = DATEADD(MONTH, -1, @MonthStart);
    -- Monday of this week, whatever DATEFIRST is
    DECLARE @WeekStart DATE = DATEADD(DAY, -((DATEDIFF(DAY, '19000101', @Today)) % 7), @Today);

    -- the tenants in scope
    DECLARE @T TABLE (CompanyId INT PRIMARY KEY, CreatedAt DATETIME2(0) NULL, Status NVARCHAR(20) NULL, IsActive BIT NULL);
    INSERT INTO @T (CompanyId, CreatedAt, Status, IsActive)
    SELECT c.CompanyId, c.CreatedAt, c.Status, c.IsActive
    FROM dbo.Companies c
    WHERE ISNULL(c.Status, N'Active') NOT IN (N'Deleting', N'Deleted')
      AND (@PartnerId IS NULL OR c.PartnerId = @PartnerId)
      AND (@ModuleId IS NULL OR EXISTS (SELECT 1 FROM dbo.CompanySubscriptions s
                                        WHERE s.CompanyId = c.CompanyId AND s.State <> N'Cancelled' AND s.ModuleId = @ModuleId));

    -- 1 the figures
    SELECT
        (SELECT COUNT(*) FROM @T WHERE CreatedAt >= @MonthStart) AS NewThisMonth,
        (SELECT ISNULL(SUM(p.Amount), 0) FROM dbo.PlatformPayments p
            WHERE p.PaidOn >= @LastMonthStart AND p.PaidOn < @MonthStart AND (@PartnerId IS NULL OR p.PartnerId = @PartnerId)) AS ReceivedLastMonth,
        (SELECT COUNT(*) FROM dbo.CompanySubscriptions s JOIN @T t ON t.CompanyId = s.CompanyId
            WHERE s.State = N'Trial' AND (@ModuleId IS NULL OR s.ModuleId = @ModuleId)) AS TrialsRunning,
        (SELECT COUNT(*) FROM dbo.CompanySubscriptions s JOIN @T t ON t.CompanyId = s.CompanyId
            WHERE s.State = N'Active' AND s.PeriodEndsOn BETWEEN @Today AND DATEADD(DAY, 30, @Today)
              AND (@ModuleId IS NULL OR s.ModuleId = @ModuleId)) AS Expiring30,
        (SELECT COUNT(*) FROM dbo.SupportTickets x JOIN @T t ON t.CompanyId = x.CompanyId
            WHERE x.Status IN (N'Open', N'WaitingOnCustomer') AND x.PlatformUnread = 1) AS TicketsNew,
        (SELECT COUNT(*) FROM dbo.SupportTickets x JOIN @T t ON t.CompanyId = x.CompanyId
            WHERE x.Status IN (N'Open', N'WaitingOnCustomer') AND x.PlatformUnread = 1 AND x.Priority = N'Urgent') AS TicketsUrgentNew,
        (SELECT COUNT(*) FROM dbo.SupportTickets x JOIN @T t ON t.CompanyId = x.CompanyId
            WHERE x.Status IN (N'Open', N'WaitingOnCustomer') AND x.AssignedTo IS NULL) AS TicketsUnassigned,
        (SELECT COUNT(*) FROM dbo.SupportTickets x JOIN @T t ON t.CompanyId = x.CompanyId
            WHERE x.Status IN (N'Open', N'WaitingOnCustomer')) AS TicketsOpen,
        (SELECT COUNT(*) FROM dbo.SupportTickets x JOIN @T t ON t.CompanyId = x.CompanyId
            WHERE x.CreatedAt >= DATEADD(DAY, -6, @Today)) AS TicketsOpened7,
        (SELECT COUNT(*) FROM dbo.SupportTickets x JOIN @T t ON t.CompanyId = x.CompanyId
            WHERE x.CreatedAt >= DATEADD(DAY, -13, @Today) AND x.CreatedAt < DATEADD(DAY, -6, @Today)) AS TicketsOpenedBefore7,
        (SELECT COUNT(*) FROM (SELECT DISTINCT a.CompanyId, a.UserId FROM dbo.CompanyUserActivity a JOIN @T t ON t.CompanyId = a.CompanyId
            WHERE a.ActivityDate > DATEADD(DAY, -7, @Today)) z) AS ActiveUsers7,
        (SELECT COUNT(*) FROM (SELECT DISTINCT a.CompanyId, a.UserId FROM dbo.CompanyUserActivity a JOIN @T t ON t.CompanyId = a.CompanyId
            WHERE a.ActivityDate > DATEADD(DAY, -14, @Today) AND a.ActivityDate <= DATEADD(DAY, -7, @Today)) z) AS ActiveUsersBefore7,
        @Today AS Today;

    -- 2 money by month (payments are the partner's when paid; the application filter does not apply)
    ;WITH m AS (SELECT 0 AS n UNION ALL SELECT n + 1 FROM m WHERE n < 11)
    SELECT DATEADD(MONTH, -m.n, @MonthStart) AS [Month],
           ISNULL((SELECT SUM(p.Amount) FROM dbo.PlatformPayments p
                   WHERE p.PaidOn >= DATEADD(MONTH, -m.n, @MonthStart) AND p.PaidOn < DATEADD(MONTH, 1 - m.n, @MonthStart)
                     AND (@PartnerId IS NULL OR p.PartnerId = @PartnerId)), 0) AS Amount
    FROM m ORDER BY [Month];

    -- 3 new tenants by month
    ;WITH m AS (SELECT 0 AS n UNION ALL SELECT n + 1 FROM m WHERE n < 5)
    SELECT DATEADD(MONTH, -m.n, @MonthStart) AS [Month],
           (SELECT COUNT(*) FROM @T t WHERE t.CreatedAt >= DATEADD(MONTH, -m.n, @MonthStart) AND t.CreatedAt < DATEADD(MONTH, 1 - m.n, @MonthStart)) AS Tenants
    FROM m ORDER BY [Month];

    -- 4 tickets by week
    ;WITH w AS (SELECT 0 AS n UNION ALL SELECT n + 1 FROM w WHERE n < 7)
    SELECT DATEADD(WEEK, -w.n, @WeekStart) AS WeekStart,
           (SELECT COUNT(*) FROM dbo.SupportTickets x JOIN @T t ON t.CompanyId = x.CompanyId
              WHERE x.CreatedAt >= DATEADD(WEEK, -w.n, @WeekStart) AND x.CreatedAt < DATEADD(WEEK, 1 - w.n, @WeekStart)) AS Opened,
           (SELECT COUNT(*) FROM dbo.SupportTickets x JOIN @T t ON t.CompanyId = x.CompanyId
              WHERE x.ResolvedAt >= DATEADD(WEEK, -w.n, @WeekStart) AND x.ResolvedAt < DATEADD(WEEK, 1 - w.n, @WeekStart)) AS Resolved
    FROM w ORDER BY WeekStart;

    -- 5 tenants by state: the most serious state of a tenant wins
    ;WITH s AS (
        SELECT t.CompanyId,
               CASE WHEN t.Status = N'Suspended' OR t.IsActive = 0 THEN N'Suspended'
                    WHEN EXISTS (SELECT 1 FROM dbo.CompanySubscriptions x WHERE x.CompanyId = t.CompanyId AND x.State = N'Grace') THEN N'Grace'
                    WHEN EXISTS (SELECT 1 FROM dbo.CompanySubscriptions x JOIN dbo.Plans p ON p.PlanId = x.PlanId
                                 WHERE x.CompanyId = t.CompanyId AND x.State = N'Active' AND p.IsFree = 0) THEN N'Paid'
                    WHEN EXISTS (SELECT 1 FROM dbo.CompanySubscriptions x WHERE x.CompanyId = t.CompanyId AND x.State = N'Trial') THEN N'Trial'
                    ELSE N'Free' END AS State
        FROM @T t
    )
    SELECT State, COUNT(*) AS Tenants FROM s GROUP BY State;

    -- 6 subscriptions by application
    SELECT m.ModuleName, COUNT(*) AS Subscriptions
    FROM dbo.CompanySubscriptions s
    JOIN @T t ON t.CompanyId = s.CompanyId
    JOIN dbo.Modules m ON m.ModuleId = s.ModuleId
    WHERE s.State IN (N'Trial', N'Active', N'Grace', N'Free') AND (@ModuleId IS NULL OR s.ModuleId = @ModuleId)
    GROUP BY m.ModuleName
    ORDER BY COUNT(*) DESC, m.ModuleName;

    -- 7 subscriptions ending soon
    SELECT TOP (6) c.CompanyId, c.CompanyName, m.ModuleName, p.PlanName, s.State,
           s.PeriodEndsOn AS EndsOn, s.GraceEndsOn
    FROM dbo.CompanySubscriptions s
    JOIN @T t ON t.CompanyId = s.CompanyId
    JOIN dbo.Companies c ON c.CompanyId = s.CompanyId
    JOIN dbo.Modules m ON m.ModuleId = s.ModuleId
    JOIN dbo.Plans p ON p.PlanId = s.PlanId
    WHERE (s.State = N'Grace' OR (s.State = N'Active' AND s.PeriodEndsOn BETWEEN @Today AND DATEADD(DAY, 30, @Today)))
      AND (@ModuleId IS NULL OR s.ModuleId = @ModuleId)
    ORDER BY CASE WHEN s.State = N'Grace' THEN 0 ELSE 1 END, s.PeriodEndsOn, c.CompanyName;

    -- 8 latest tickets
    SELECT TOP (6) x.TicketId, x.TicketNo, x.Subject, x.Status, x.Priority, x.CompanyId, c.CompanyName,
           pu.FullName AS AssignedToName, x.CreatedAt, x.PlatformUnread
    FROM dbo.SupportTickets x
    JOIN @T t ON t.CompanyId = x.CompanyId
    JOIN dbo.Companies c ON c.CompanyId = x.CompanyId
    LEFT JOIN dbo.PlatformUsers pu ON pu.PlatformUserId = x.AssignedTo
    WHERE x.Status IN (N'Open', N'WaitingOnCustomer')
    ORDER BY x.CreatedAt DESC, x.TicketId DESC;
END
GO

/* -----------------------------------------------------------------------------
   sp_PlatformDashboard_List: as in 59, plus Expiring30, NewThisMonth and TrialsRunning
   ----------------------------------------------------------------------------- */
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

    IF @Tile IN (N'TrialsEnding', N'InGrace', N'DroppedToFree', N'DueThisMonth', N'Expiring30', N'TrialsRunning')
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
               OR (@Tile = N'TrialsRunning' AND s.State = N'Trial')
               OR (@Tile = N'InGrace' AND s.State = N'Grace')
               OR (@Tile = N'DueThisMonth' AND s.State = N'Active' AND s.PeriodEndsOn BETWEEN @MonthStart AND @MonthEnd)
               OR (@Tile = N'Expiring30' AND s.State = N'Active' AND s.PeriodEndsOn BETWEEN @Today AND DATEADD(DAY, 30, @Today))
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
           OR (@Tile = N'NewThisMonth' AND c.CreatedAt >= @MonthStart)
           OR (@Tile = N'Unassigned' AND c.BillingState = N'Unassigned' AND c.Status = N'Active' AND c.IsActive = 1)
           OR (@Tile = N'Suspended' AND (c.Status = N'Suspended' OR (c.IsActive = 0 AND c.Status = N'Active')))
           OR (@Tile = N'ProvisionFailed' AND c.ProvisionStatus = N'Failed'))
    ORDER BY c.CompanyId DESC;
END
GO

PRINT '69_Platform_Overview.sql applied.';
GO
