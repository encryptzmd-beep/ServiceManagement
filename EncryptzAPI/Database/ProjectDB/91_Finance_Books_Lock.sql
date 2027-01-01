/* =============================================================================
   ProjectDB (company database) · 91 · Finance: Books Lock (page 26)
   -----------------------------------------------------------------------------
   The accountant locks the books up to a date: no voucher dated on or before it can be
   added, edited or cancelled, whichever screen or process tries. Reopen (for a correction)
   moves the date back or removes it, with a reason. Mock: docs/mockups/finance-books-lock.html.

     fin.Setting 'Books.LockedUpTo'   yyyy-MM-dd, or '' = not locked (tenant-wide, LocationId 0);
                                      ModifiedBy / ModifiedAt say who locked and when
     fin.fn_BooksLockedUpTo           the lock date of a tenant, or NULL
     fin.trg_Voucher_BooksLock        refuses any insert, change or delete of a voucher whose date
                                      (old or new) is on or before the lock date: error 51000.
                                      A maintenance script that must touch old vouchers sets
                                      EXEC sp_set_session_context N'fin.LockBypass', 1 first.
     fin.sp_BooksLock_Get             the lock, who set it and the books start
     fin.sp_BooksLock_Set             sets or clears the date (the API checks the rules and audits)
     fin.sp_BooksLock_Count           vouchers between two dates (how many a new lock covers)

   Openings (ledger, bill-wise, stock) are checked by the API: they are locked when the lock
   date is on or after the books start.

   Runs AFTER 62 and 72. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes until someone locks the books.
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
ELSE IF OBJECT_ID('fin.Setting') IS NULL OR OBJECT_ID('fin.Voucher') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no Finance settings or vouchers yet. Run scripts 62 and 72 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The lock date of a tenant
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_BooksLockedUpTo (@CompanyId INT)
RETURNS DATE
AS
BEGIN
    RETURN (SELECT TRY_CONVERT(DATE, NULLIF(SettingValue, N''), 23)
            FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.LockedUpTo');
END
GO

/* -----------------------------------------------------------------------------
   2. Vouchers on or before the lock date cannot be added, changed or deleted
   ----------------------------------------------------------------------------- */
CREATE OR ALTER TRIGGER fin.trg_Voucher_BooksLock ON fin.Voucher
AFTER INSERT, UPDATE, DELETE
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM inserted) AND NOT EXISTS (SELECT 1 FROM deleted) RETURN;
    IF ISNULL(CONVERT(INT, SESSION_CONTEXT(N'fin.LockBypass')), 0) = 1 RETURN;

    DECLARE @upTo DATE;
    SELECT TOP (1) @upTo = l.UpTo
    FROM (SELECT CompanyId, VoucherDate FROM inserted UNION ALL SELECT CompanyId, VoucherDate FROM deleted) x
    CROSS APPLY (SELECT fin.fn_BooksLockedUpTo(x.CompanyId) AS UpTo) l
    WHERE l.UpTo IS NOT NULL AND x.VoucherDate <= l.UpTo;

    IF @upTo IS NOT NULL
    BEGIN
        DECLARE @m NVARCHAR(300) = N'Books are locked up to ' + CONVERT(NVARCHAR(10), @upTo, 105)
                                 + N'. Choose a later date, or reopen the books for correction.';
        THROW 51000, @m, 1;
    END
END
GO

/* -----------------------------------------------------------------------------
   3. Read, set and count
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_BooksLock_Get
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT fin.fn_BooksLockedUpTo(@CompanyId) AS LockedUpTo,
           s.ModifiedBy AS LockedBy,
           u.FullName AS LockedByName,
           s.ModifiedAt AS LockedAt,
           (SELECT TRY_CONVERT(DATE, NULLIF(SettingValue, N''), 23) FROM fin.Setting
            WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.StartDate') AS BooksStart
    FROM (SELECT 1 AS One) one
    LEFT JOIN fin.Setting s ON s.CompanyId = @CompanyId AND s.LocationId = 0 AND s.SettingKey = 'Books.LockedUpTo'
    LEFT JOIN dbo.Users u ON u.UserId = s.ModifiedBy;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_BooksLock_Set
    @CompanyId  INT,
    @LockedUpTo DATE = NULL,          -- NULL = no lock
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @v NVARCHAR(400) = ISNULL(CONVERT(NVARCHAR(10), @LockedUpTo, 23), N'');
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    IF EXISTS (SELECT 1 FROM fin.Setting WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.LockedUpTo')
        UPDATE fin.Setting SET SettingValue = @v, ModifiedBy = @UserId, ModifiedAt = @now
        WHERE CompanyId = @CompanyId AND LocationId = 0 AND SettingKey = 'Books.LockedUpTo';
    ELSE
        INSERT INTO fin.Setting (CompanyId, LocationId, SettingKey, SettingValue, ModifiedBy, ModifiedAt)
        VALUES (@CompanyId, 0, 'Books.LockedUpTo', @v, @UserId, @now);
    SELECT CAST(1 AS BIT) AS Success, N'' AS Message, 0 AS Id;
END
GO

/* vouchers dated after @After (NULL = from the start) up to @UpTo, cancelled ones included */
CREATE OR ALTER PROCEDURE fin.sp_BooksLock_Count
    @CompanyId INT,
    @After     DATE = NULL,
    @UpTo      DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT COUNT(*) AS Vouchers
    FROM fin.Voucher
    WHERE CompanyId = @CompanyId AND VoucherDate <= @UpTo AND (@After IS NULL OR VoucherDate > @After);
END
GO

SET NOEXEC OFF;
GO
