/* =============================================================================
   Company database · CLEAR ALL ENTERED DATA (hand over empty for data entry)
   -----------------------------------------------------------------------------
   Deletes every row the company has entered (tickets, jobs, sales, despatches,
   quotations, leads, payments, photos records, tracking, attendance, and by
   default the customers with their registered products, technicians and
   spare parts) and KEEPS what is needed to sign in and work:

     KEPT   Companies, Locations (branches), ALL Users and CompanyUsers,
            Roles, RoleMenuAccess, MenuItems, ComplaintStatuses,
            ComplaintCategories, ProductCategories, SystemSettings,
            AppConfigurations, UPIConfigurations, UserLocationAccess(+Init),
            CompanyInvitations, CompanyJoinRequests, crm.LeadSources,
            crm.LostReasons, crm.Members,
            the PRODUCT LIST: ProductMaster
            (dbo.Products is NOT the product list: it holds the products
            registered to a customer, with serial number and warranty, and
            is cleared with the customers.)
     CLEARED every OTHER table of the database (also ones made outside the
            scripts, e.g. GeoTrackingLog). Step 1 lists them: read it.
     USERS  are NOT removed: every row of Users, CompanyUsers, branch access
            and CRM members stays. Clearing Technicians / Customers removes
            the technician and customer records only; their user rows stay
            (a technician with a login can still sign in).
     NUMBERS ticket, bill and despatch numbers start again at 1
            (SystemSettings '...NextNumber'); ids restart at 1. Quotation
            numbers follow the rows by themselves.

   HOW TO RUN (SSMS, connected to the server):
     1. Take a BACKUP of the database first. Nothing here can be undone
        once committed.
     2. Select the company database (no USE on purpose).
     3. Run as it is: @Execute = 0 is a DRY RUN. It changes nothing and lists
        every table with its rows and whether it is KEPT or CLEARED.
     4. Check the list. To keep customers / technicians / spare parts, set
        their @Clear... switch to 0.
     5. Set @Execute = 1 and run again. All of it is one transaction: on
        any error nothing is deleted.

   NOT DONE HERE
     - Uploaded files (photos, documents) stay in the server's upload folder.
     - No user is removed (see USERS).
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @ExpectedDb       SYSNAME = N'NNVEKM';  -- the database this run is meant for
DECLARE @Execute          BIT     = 0;          -- 0 = dry run (only lists), 1 = DELETE
DECLARE @ClearCustomers   BIT     = 1;          -- 0 keeps dbo.Customers and their registered dbo.Products (+ ProductImages)
DECLARE @ClearTechnicians BIT     = 1;          -- 0 keeps dbo.Technicians, dbo.TechnicianProfiles
DECLARE @ClearSpareParts  BIT     = 1;          -- 0 keeps dbo.SpareParts

/* ── guards ──────────────────────────────────────────────────────────────── */
DECLARE @db SYSNAME = DB_NAME();
IF @db <> @ExpectedDb
BEGIN
    RAISERROR('Connected to [%s], not [%s]. Select the right database (or change @ExpectedDb).', 16, 1, @db, @ExpectedDb);
    RETURN;
END;
IF OBJECT_ID('dbo.Locations') IS NULL OR OBJECT_ID('dbo.Users') IS NULL OR OBJECT_ID('dbo.SystemSettings') IS NULL
BEGIN
    RAISERROR('[%s] is not a company database (dbo.Locations / dbo.Users / dbo.SystemSettings missing).', 16, 1, @db);
    RETURN;
END;
-- the row filter (05_Scope_RowFilter.sql) shows every row only when no scope is set, as in SSMS
IF SESSION_CONTEXT(N'ProjectId') IS NOT NULL AND CONVERT(INT, SESSION_CONTEXT(N'ProjectId')) <> 0
BEGIN
    RAISERROR('This session has a ProjectId in SESSION_CONTEXT: the row filter would hide rows. Run it from a new SSMS window.', 16, 1);
    RETURN;
END;

/* ── what is kept ────────────────────────────────────────────────────────── */
DECLARE @Keep TABLE (Name NVARCHAR(300) COLLATE DATABASE_DEFAULT PRIMARY KEY);
INSERT @Keep (Name) VALUES
    (N'dbo.Companies'), (N'dbo.Locations'), (N'dbo.Users'), (N'dbo.CompanyUsers'),
    (N'dbo.Roles'), (N'dbo.RoleMenuAccess'), (N'dbo.MenuItems'),
    (N'dbo.ComplaintStatuses'), (N'dbo.ComplaintCategories'), (N'dbo.ProductCategories'),
    (N'dbo.SystemSettings'), (N'dbo.AppConfigurations'), (N'dbo.UPIConfigurations'),
    (N'dbo.UserLocationAccess'), (N'dbo.UserLocationAccessInit'),
    (N'dbo.CompanyInvitations'), (N'dbo.CompanyJoinRequests'),
    (N'crm.LeadSources'), (N'crm.LostReasons'), (N'crm.Members'),
    (N'dbo.ProductMaster'),                                                -- the product list stays
    (N'dbo.__EFMigrationsHistory'), (N'dbo.sysdiagrams');
-- dbo.Products are the customers' registered products (CustomerId is required): they go or stay with them
IF @ClearCustomers = 0   INSERT @Keep (Name) VALUES (N'dbo.Customers'), (N'dbo.Products'), (N'dbo.ProductImages');
IF @ClearTechnicians = 0 INSERT @Keep (Name) VALUES (N'dbo.Technicians'), (N'dbo.TechnicianProfiles');
IF @ClearSpareParts = 0  INSERT @Keep (Name) VALUES (N'dbo.SpareParts');

/* ── every table, with its rows ──────────────────────────────────────────── */
IF OBJECT_ID('tempdb..#T') IS NOT NULL DROP TABLE #T;
SELECT t.object_id                                           AS ObjectId,
       SCHEMA_NAME(t.schema_id) + N'.' + t.name              AS Name,
       QUOTENAME(SCHEMA_NAME(t.schema_id)) + N'.' + QUOTENAME(t.name) AS QName,
       (SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id = t.object_id AND p.index_id IN (0, 1)) AS RowsNow,
       CAST(CASE WHEN EXISTS (SELECT 1 FROM @Keep k WHERE k.Name = SCHEMA_NAME(t.schema_id) + N'.' + t.name) THEN 0 ELSE 1 END AS BIT) AS Clear
INTO #T
FROM sys.tables t
WHERE t.is_ms_shipped = 0;

/* ── step 1: what will happen ────────────────────────────────────────────── */
SELECT CASE WHEN Clear = 1 THEN 'CLEAR' ELSE 'KEEP' END AS Action, Name AS [Table], RowsNow AS [Rows]
FROM #T ORDER BY Clear DESC, Name;

SELECT (SELECT COUNT(*) FROM #T WHERE Clear = 1)                       AS TablesToClear,
       (SELECT ISNULL(SUM(RowsNow), 0) FROM #T WHERE Clear = 1)        AS RowsToDelete,
       (SELECT COUNT(*) FROM dbo.Users)                                AS UsersKept;

IF @Execute = 0
BEGIN
    PRINT 'DRY RUN: nothing was changed. Check the lists above, take a backup, then set @Execute = 1.';
    RETURN;
END;

/* ── step 2: delete (one transaction) ────────────────────────────────────── */
-- the constraints and triggers that are on now, to turn back on exactly these
IF OBJECT_ID('tempdb..#FK') IS NOT NULL DROP TABLE #FK;
SELECT fk.parent_object_id AS ObjectId, QUOTENAME(fk.name) AS QName, fk.is_not_trusted AS NotTrusted
INTO #FK FROM sys.foreign_keys fk WHERE fk.is_disabled = 0
UNION ALL
SELECT cc.parent_object_id, QUOTENAME(cc.name), cc.is_not_trusted FROM sys.check_constraints cc WHERE cc.is_disabled = 0;

IF OBJECT_ID('tempdb..#TR') IS NOT NULL DROP TABLE #TR;
SELECT tr.parent_id AS ObjectId, QUOTENAME(tr.name) AS QName
INTO #TR FROM sys.triggers tr WHERE tr.parent_class = 1 AND tr.is_disabled = 0;

DECLARE @q NVARCHAR(600), @id INT, @name NVARCHAR(300);

BEGIN TRY
    BEGIN TRANSACTION;

    -- 1. constraints and triggers off on every table (no trigger may copy a delete elsewhere)
    DECLARE c1 CURSOR LOCAL FAST_FORWARD FOR SELECT ObjectId, QName FROM #T;
    OPEN c1; FETCH NEXT FROM c1 INTO @id, @q;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        EXEC (N'ALTER TABLE ' + @q + N' NOCHECK CONSTRAINT ALL;');
        IF EXISTS (SELECT 1 FROM #TR WHERE ObjectId = @id)
            EXEC (N'DISABLE TRIGGER ALL ON ' + @q + N';');
        FETCH NEXT FROM c1 INTO @id, @q;
    END;
    CLOSE c1; DEALLOCATE c1;

    -- 2. empty the cleared tables
    DECLARE c2 CURSOR LOCAL FAST_FORWARD FOR SELECT QName, Name FROM #T WHERE Clear = 1;
    OPEN c2; FETCH NEXT FROM c2 INTO @q, @name;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        EXEC (N'DELETE FROM ' + @q + N';');
        PRINT 'Cleared ' + @name + ' (' + CAST(@@ROWCOUNT AS VARCHAR(12)) + ' rows)';
        FETCH NEXT FROM c2 INTO @q, @name;
    END;
    CLOSE c2; DEALLOCATE c2;

    -- 3. ticket, bill and despatch numbers start again at 1
    UPDATE dbo.SystemSettings SET SettingValue = N'1' WHERE SettingKey LIKE '%NextNumber';
    PRINT 'Reset ' + CAST(@@ROWCOUNT AS VARCHAR(12)) + ' running numbers to 1';

    -- 4. ids of the cleared tables start again at their first value (only tables that ever had a
    --    row: on a never-used table RESEED would make the first id one too low)
    DECLARE @reseed NVARCHAR(40);
    DECLARE c3 CURSOR LOCAL FAST_FORWARD FOR
        SELECT t.QName, CONVERT(NVARCHAR(40), CONVERT(BIGINT, ic.seed_value) - CONVERT(BIGINT, ic.increment_value))
        FROM #T t
        JOIN sys.identity_columns ic ON ic.object_id = t.ObjectId
        WHERE t.Clear = 1 AND ic.last_value IS NOT NULL;
    OPEN c3; FETCH NEXT FROM c3 INTO @q, @reseed;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        EXEC (N'DBCC CHECKIDENT (''' + @q + N''', RESEED, ' + @reseed + N') WITH NO_INFOMSGS;');
        FETCH NEXT FROM c3 INTO @q, @reseed;
    END;
    CLOSE c3; DEALLOCATE c3;

    -- 5. constraints back on, checked: a kept row that pointed at a deleted one stops the run here
    DECLARE @fk NVARCHAR(300), @nt BIT;
    DECLARE c4 CURSOR LOCAL FAST_FORWARD FOR
        SELECT t.QName, f.QName, f.NotTrusted FROM #FK f JOIN #T t ON t.ObjectId = f.ObjectId;
    OPEN c4; FETCH NEXT FROM c4 INTO @q, @fk, @nt;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        IF @nt = 0 EXEC (N'ALTER TABLE ' + @q + N' WITH CHECK CHECK CONSTRAINT ' + @fk + N';');
        ELSE       EXEC (N'ALTER TABLE ' + @q + N' WITH NOCHECK CHECK CONSTRAINT ' + @fk + N';');   -- was untrusted before
        FETCH NEXT FROM c4 INTO @q, @fk, @nt;
    END;
    CLOSE c4; DEALLOCATE c4;

    -- the triggers that were on, on again
    DECLARE c5 CURSOR LOCAL FAST_FORWARD FOR
        SELECT t.QName, r.QName FROM #TR r JOIN #T t ON t.ObjectId = r.ObjectId;
    OPEN c5; FETCH NEXT FROM c5 INTO @q, @fk;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        EXEC (N'ENABLE TRIGGER ' + @fk + N' ON ' + @q + N';');
        FETCH NEXT FROM c5 INTO @q, @fk;
    END;
    CLOSE c5; DEALLOCATE c5;

    COMMIT;
    PRINT 'DONE: the company data is cleared.';
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    DECLARE @msg NVARCHAR(2048) = ERROR_MESSAGE();
    RAISERROR('NOTHING WAS DELETED (rolled back): %s', 16, 1, @msg);
END CATCH;

/* ── step 3: what is left ────────────────────────────────────────────────── */
SELECT SCHEMA_NAME(t.schema_id) + N'.' + t.name AS [Table],
       (SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id = t.object_id AND p.index_id IN (0, 1)) AS [Rows]
FROM sys.tables t
WHERE t.is_ms_shipped = 0
  AND (SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id = t.object_id AND p.index_id IN (0, 1)) > 0
ORDER BY [Table];
