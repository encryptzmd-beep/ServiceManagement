/* =============================================================================
   DEV ONLY · demo data for the platform console overview (MainDB 69)
   -----------------------------------------------------------------------------
   Six demo tenants (codes DEMOOV1..DEMOOV6) with subscriptions, support tickets and payments
   spread over the last months, so every card, figure and chart of /platform has something to
   show. Refuses to run outside an EZDEV_* database. Safe to re-run: does nothing once
   DEMOOV1 exists.

   sqlcmd -S "(localdb)\MSSQLLocalDB" -d EZDEV_MainDB -I -b -i tools/dev-db/seed-overview-demo.sql
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO
IF DB_NAME() NOT LIKE N'EZDEV[_]%'
BEGIN
    RAISERROR('Dev database only (EZDEV_*).', 16, 1);
    SET NOEXEC ON;
END
GO
IF EXISTS (SELECT 1 FROM dbo.Companies WHERE CompanyCode = N'DEMOOV1')
BEGIN
    PRINT 'Overview demo data already there.';
    SET NOEXEC ON;
END
GO
BEGIN TRANSACTION;

DECLARE @Now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
DECLARE @Today DATE = CAST(@Now AS DATE);
DECLARE @Partner INT = (SELECT MIN(PartnerId) FROM dbo.SalesPartners);
DECLARE @User INT = (SELECT MIN(UserId) FROM dbo.Users);
DECLARE @PU INT = (SELECT MIN(PlatformUserId) FROM dbo.PlatformUsers);
DECLARE @Paid INT = (SELECT TOP 1 PlanId FROM dbo.Plans WHERE IsFree = 0 AND IsActive = 1 ORDER BY PlanId);
DECLARE @PaidModule INT = (SELECT ModuleId FROM dbo.Plans WHERE PlanId = @Paid);
DECLARE @FreeOps INT = (SELECT TOP 1 PlanId FROM dbo.Plans WHERE IsFree = 1 AND ModuleId = 1);

DECLARE @C TABLE (Code NVARCHAR(20), Name NVARCHAR(100), City NVARCHAR(50), DaysAgo INT);
INSERT INTO @C VALUES
 (N'DEMOOV1', N'Kavitha Cooling Services', N'Kochi', 150),
 (N'DEMOOV2', N'Arjun Electricals', N'Thrissur', 110),
 (N'DEMOOV3', N'Meera Home Appliances', N'Kozhikode', 75),
 (N'DEMOOV4', N'Rahul Aqua Systems', N'Kollam', 40),
 (N'DEMOOV5', N'Fathima Solar Solutions', N'Kannur', 9),
 (N'DEMOOV6', N'Suresh Auto Care', N'Palakkad', 4);

INSERT INTO dbo.Companies (CompanyName, CompanyCode, City, PartnerId, Status, IsActive, CreatedAt)
SELECT Name, Code, City, @Partner, N'Active', 1, DATEADD(DAY, -DaysAgo, @Now) FROM @C;

DECLARE @k1 INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'DEMOOV1'),
        @k2 INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'DEMOOV2'),
        @k3 INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'DEMOOV3'),
        @k4 INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'DEMOOV4'),
        @k5 INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'DEMOOV5'),
        @k6 INT = (SELECT CompanyId FROM dbo.Companies WHERE CompanyCode = N'DEMOOV6');

-- subscriptions: one in grace, two paid ending soon, one paid later, two trials (one ending this week)
INSERT INTO dbo.CompanySubscriptions (CompanyId, ModuleId, PlanId, State, StartDate, PeriodEndsOn, GraceEndsOn, TrialEndsOn)
VALUES (@k1, @PaidModule, @Paid, N'Grace',  DATEADD(DAY, -150, @Today), DATEADD(DAY, -4, @Today), DATEADD(DAY, 3, @Today), NULL),
       (@k2, @PaidModule, @Paid, N'Active', DATEADD(DAY, -110, @Today), DATEADD(DAY, 6, @Today), NULL, NULL),
       (@k3, @PaidModule, @Paid, N'Active', DATEADD(DAY, -75, @Today),  DATEADD(DAY, 19, @Today), NULL, NULL),
       (@k4, @PaidModule, @Paid, N'Active', DATEADD(DAY, -40, @Today),  DATEADD(DAY, 140, @Today), NULL, NULL),
       (@k5, 1, @FreeOps, N'Trial', DATEADD(DAY, -9, @Today), NULL, NULL, DATEADD(DAY, 5, @Today)),
       (@k6, 1, @FreeOps, N'Trial', DATEADD(DAY, -4, @Today), NULL, NULL, DATEADD(DAY, 10, @Today));

-- support tickets over the last weeks
INSERT INTO dbo.SupportTickets (CompanyId, RaisedBy, ModuleId, Subject, Status, Priority, AssignedTo, CreatedAt, UpdatedAt, ResolvedAt, PlatformUnread)
VALUES (@k2, @User, 1, N'Invoice print comes out blank', N'Open', N'Urgent', NULL, DATEADD(HOUR, -5, @Now), DATEADD(HOUR, -5, @Now), NULL, 1),
       (@k1, @User, 1, N'Cannot add a technician', N'Open', N'Urgent', @PU, DATEADD(HOUR, -20, @Now), DATEADD(HOUR, -20, @Now), NULL, 1),
       (@k4, @User, 1, N'Customer SMS not received', N'Open', N'High', NULL, DATEADD(DAY, -2, @Now), DATEADD(DAY, -2, @Now), NULL, 1),
       (@k3, @User, 1, N'How to add a second branch', N'WaitingOnCustomer', N'Normal', @PU, DATEADD(DAY, -5, @Now), DATEADD(DAY, -3, @Now), NULL, 0),
       (@k5, @User, 1, N'GST rate on spare parts', N'Open', N'Normal', NULL, DATEADD(DAY, -8, @Now), DATEADD(DAY, -8, @Now), NULL, 0),
       (@k2, @User, 1, N'Report export to Excel', N'Resolved', N'Normal', @PU, DATEADD(DAY, -16, @Now), DATEADD(DAY, -12, @Now), DATEADD(DAY, -12, @Now), 0),
       (@k1, @User, 1, N'Warranty date wrong on job card', N'Resolved', N'High', @PU, DATEADD(DAY, -24, @Now), DATEADD(DAY, -20, @Now), DATEADD(DAY, -20, @Now), 0),
       (@k3, @User, 1, N'Reset a user password', N'Resolved', N'Normal', @PU, DATEADD(DAY, -38, @Now), DATEADD(DAY, -37, @Now), DATEADD(DAY, -37, @Now), 0),
       (@k4, @User, 1, N'Logo not shown on quotation', N'Resolved', N'Normal', @PU, DATEADD(DAY, -45, @Now), DATEADD(DAY, -41, @Now), DATEADD(DAY, -41, @Now), 0);

-- payments with their invoices, this month and the months before
DECLARE @P TABLE (CompanyId INT, Amount DECIMAL(12,2), PaidOn DATE, Mode NVARCHAR(20));
INSERT INTO @P VALUES
 (@k2, 14160, DATEADD(DAY, -1, @Today), N'UPI'),
 (@k3, 28320, DATEADD(DAY, -3, @Today), N'BankTransfer'),
 (@k4, 11800, DATEADD(MONTH, -1, @Today), N'UPI'),
 (@k1, 14160, DATEADD(MONTH, -2, @Today), N'Cheque'),
 (@k2, 14160, DATEADD(MONTH, -3, @Today), N'UPI'),
 (@k3, 28320, DATEADD(MONTH, -4, @Today), N'BankTransfer');

DECLARE @cid INT, @amt DECIMAL(12,2), @on DATE, @mode NVARCHAR(20), @pid INT, @n INT = 0;
DECLARE c CURSOR LOCAL FAST_FORWARD FOR SELECT CompanyId, Amount, PaidOn, Mode FROM @P ORDER BY PaidOn;
OPEN c;
FETCH NEXT FROM c INTO @cid, @amt, @on, @mode;
WHILE @@FETCH_STATUS = 0
BEGIN
    SET @n += 1;
    INSERT INTO dbo.PlatformPayments (RequestKey, CompanyId, PartnerId, Amount, Mode, PaidOn, RecordedBy, Notes)
    VALUES (NEWID(), @cid, @Partner, @amt, @mode, @on, @PU, N'Overview demo');
    SET @pid = SCOPE_IDENTITY();
    INSERT INTO dbo.PlatformInvoices (InvoiceNo, InvoiceDate, PaymentId, CompanyId, SellerName, SellerGstin, SellerStateCode, SellerAddress,
                                      BuyerName, BuyerStateCode, IsInterState, Taxable, Cgst, Sgst, Igst, Total, CreatedBy)
    SELECT CONCAT('DEMO/', @n), @on, @pid, @cid, N'Encryptz (demo)', '32AAAAA0000A1Z5', '32', N'Kochi', c.CompanyName, '32', 0,
           ROUND(@amt / 1.18, 2), ROUND(@amt / 1.18 * 0.09, 2), ROUND(@amt / 1.18 * 0.09, 2), 0, @amt, @PU
    FROM dbo.Companies c WHERE c.CompanyId = @cid;
    FETCH NEXT FROM c INTO @cid, @amt, @on, @mode;
END
CLOSE c; DEALLOCATE c;

-- some use in the last two weeks (the at-risk and active-user figures read it)
INSERT INTO dbo.CompanyUserActivity (CompanyId, ActivityDate, UserId, FirstAt, LastAt, Requests, Sessions)
SELECT k.CompanyId, DATEADD(DAY, -d.n, @Today), @User, DATEADD(DAY, -d.n, @Now), DATEADD(DAY, -d.n, @Now), 40, 2
FROM (VALUES (@k2), (@k3), (@k4), (@k5)) k(CompanyId)
CROSS JOIN (VALUES (1), (2), (3), (5), (8), (9), (11)) d(n);
UPDATE dbo.Companies SET LastActivityAt = DATEADD(DAY, -1, @Now) WHERE CompanyId IN (@k2, @k3, @k4, @k5);

COMMIT;
PRINT 'Overview demo data added.';
GO
