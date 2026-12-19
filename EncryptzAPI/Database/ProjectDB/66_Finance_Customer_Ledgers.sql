/* =============================================================================
   ProjectDB (company database) · 66 · Finance: one ledger per customer (F1.7)
   -----------------------------------------------------------------------------
   A customer (dbo.Customers) gets ONE Finance ledger for the whole tenant, under
   Sundry Debtors, linked by fin.Ledger.CustomerId. The ledger is the customer's
   account in the books; the customer record, the portal and the service screens
   are not changed.

     UX_fin_Ledger_Customer          one ledger per customer (added only when no
                                      customer has two today)
     fin.fn_CustomerLedgerSource     the ledger fields a customer gives: name, mobile,
                                      e-mail, address, PIN, state, GSTIN, PAN
     fin.fn_CustomerLedgerBilling    the customers used in billing
     fin.sp_CustomerLedger_Summary   counts for Finance Settings, and the billing
                                      customers whose name is already a ledger
     fin.sp_CustomerLedger_Sync      a ledger for every billing customer (a sales
                                      order or a quotation) that has none and whose
                                      name is free; safe to run again
     fin.sp_CustomerLedger_Create    the ledger of one customer, with a name the user
                                      may give; returns the existing one if there is one
     fin.sp_CustomerLedger_Get       a customer's ledger and its balance per branch
     fin.sp_Ledger_Get               also returns the customer's name (link on the form)
     dbo.trg_Customers_FinanceLedger after a customer is saved, its ledger (if any)
                                      takes the contact fields; the name follows only
                                      while the ledger still has the customer's old name
                                      and the new one is free. Never raises an error, so
                                      a customer save is never stopped.

   Runs AFTER 63_Finance_Ledgers.sql and 64_Finance_Openings.sql. Run in EACH company
   database (select it in SSMS first; no USE on purpose). SAFE TO RE-RUN: adds an index,
   a function, procedures and a trigger; changes no existing row. Nothing happens to a
   customer until Finance creates its ledger.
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
ELSE IF OBJECT_ID('fin.Ledger') IS NULL OR OBJECT_ID('fin.LedgerOpening') IS NULL OR OBJECT_ID('dbo.Customers') IS NULL
     OR COL_LENGTH('dbo.Customers', 'GSTIN') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no Finance ledgers or customer master yet. Run 33, 62 and 63 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. One ledger per customer
   ----------------------------------------------------------------------------- */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_Ledger_Customer' AND object_id = OBJECT_ID('fin.Ledger'))
   AND NOT EXISTS (SELECT 1 FROM fin.Ledger WHERE CustomerId IS NOT NULL GROUP BY CompanyId, CustomerId HAVING COUNT(*) > 1)
    CREATE UNIQUE INDEX UX_fin_Ledger_Customer ON fin.Ledger (CompanyId, CustomerId) WHERE CustomerId IS NOT NULL;
GO

/* -----------------------------------------------------------------------------
   2. What a customer gives its ledger (one place, used by the procedures and the trigger)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_CustomerLedgerSource (@CustomerId INT)
RETURNS TABLE
AS
RETURN
    SELECT c.CustomerId,
           LEFT(LTRIM(RTRIM(c.CustomerName)), 150) AS Name,
           CASE WHEN LEN(m.Mobile) = 10 THEN m.Mobile END AS Mobile,
           LEFT(NULLIF(LTRIM(RTRIM(c.Email)), N''), 150) AS Email,
           LEFT(NULLIF(LTRIM(RTRIM(
               ISNULL(NULLIF(LTRIM(RTRIM(c.Address)), N''), N'')
               + CASE WHEN NULLIF(LTRIM(RTRIM(c.City)), N'') IS NULL OR ISNULL(c.Address, N'') LIKE N'%' + LTRIM(RTRIM(c.City)) + N'%' THEN N''
                      WHEN NULLIF(LTRIM(RTRIM(c.Address)), N'') IS NULL THEN LTRIM(RTRIM(c.City))
                      ELSE N', ' + LTRIM(RTRIM(c.City)) END)), N''), 500) AS Address,
           CASE WHEN LTRIM(RTRIM(c.PinCode)) LIKE '[1-9][0-9][0-9][0-9][0-9][0-9]' THEN CAST(LTRIM(RTRIM(c.PinCode)) AS VARCHAR(10)) END AS Pin,
           g.GSTIN,
           CAST(CASE WHEN g.GSTIN IS NOT NULL THEN 1 ELSE 3 END AS TINYINT) AS GstRegType,
           CAST(ISNULL(LEFT(g.GSTIN, 2), s.Code) AS CHAR(2)) AS StateCode,
           CAST(SUBSTRING(g.GSTIN, 3, 10) AS CHAR(10)) AS PAN
    FROM dbo.Customers c
    CROSS APPLY (SELECT CAST(dbo.fn_MobileKey(c.MobileNumber) AS VARCHAR(15)) AS Mobile) m
    CROSS APPLY (SELECT CAST(CASE WHEN UPPER(REPLACE(c.GSTIN, N' ', N'')) LIKE '[0-9][0-9][A-Z][A-Z][A-Z][A-Z][A-Z][0-9][0-9][0-9][0-9][A-Z][0-9A-Z]Z[0-9A-Z]'
                                  THEN UPPER(REPLACE(c.GSTIN, N' ', N'')) END AS CHAR(15)) AS GSTIN) g
    OUTER APPLY (SELECT TOP 1 v.Code FROM (VALUES
        ('01', N'Jammu and Kashmir'), ('02', N'Himachal Pradesh'), ('03', N'Punjab'), ('04', N'Chandigarh'), ('05', N'Uttarakhand'),
        ('06', N'Haryana'), ('07', N'Delhi'), ('08', N'Rajasthan'), ('09', N'Uttar Pradesh'), ('10', N'Bihar'), ('11', N'Sikkim'),
        ('12', N'Arunachal Pradesh'), ('13', N'Nagaland'), ('14', N'Manipur'), ('15', N'Mizoram'), ('16', N'Tripura'),
        ('17', N'Meghalaya'), ('18', N'Assam'), ('19', N'West Bengal'), ('20', N'Jharkhand'), ('21', N'Odisha'),
        ('22', N'Chhattisgarh'), ('23', N'Madhya Pradesh'), ('24', N'Gujarat'), ('26', N'Dadra and Nagar Haveli and Daman and Diu'),
        ('27', N'Maharashtra'), ('29', N'Karnataka'), ('30', N'Goa'), ('31', N'Lakshadweep'), ('32', N'Kerala'),
        ('33', N'Tamil Nadu'), ('34', N'Puducherry'), ('35', N'Andaman and Nicobar Islands'), ('36', N'Telangana'),
        ('37', N'Andhra Pradesh'), ('38', N'Ladakh')) v (Code, StateName)
        WHERE v.StateName = LTRIM(RTRIM(c.[State]))) s
    WHERE c.CustomerId = @CustomerId;
GO

/* -----------------------------------------------------------------------------
   3. Customers used in billing: a sales order, or a quotation (through its lead)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_CustomerLedgerBilling (@CompanyId INT)
RETURNS TABLE
AS
RETURN
    SELECT c.CustomerId
    FROM dbo.Customers c
    WHERE c.IsActive = 1 AND ISNULL(c.CompanyId, @CompanyId) = @CompanyId
      AND (EXISTS (SELECT 1 FROM dbo.SalesOrders s WHERE s.CustomerId = c.CustomerId)
           OR EXISTS (SELECT 1 FROM crm.Leads l JOIN crm.Quotations q ON q.LeadId = l.LeadId WHERE l.CustomerId = c.CustomerId));
GO

/* -----------------------------------------------------------------------------
   4. Finance Settings › Parties & credit › Customer ledgers
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_CustomerLedger_Summary
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @billing TABLE (CustomerId INT PRIMARY KEY);
    INSERT INTO @billing SELECT CustomerId FROM fin.fn_CustomerLedgerBilling(@CompanyId);

    /* billing customers without a ledger, and the ledger that already has their name */
    DECLARE @todo TABLE (CustomerId INT PRIMARY KEY, Name NVARCHAR(150), TakenBy INT NULL, Rn INT);
    INSERT INTO @todo
    SELECT b.CustomerId, src.Name, t.LedgerId,
           ROW_NUMBER() OVER (PARTITION BY src.Name ORDER BY b.CustomerId)
    FROM @billing b
    CROSS APPLY fin.fn_CustomerLedgerSource(b.CustomerId) src
    OUTER APPLY (SELECT TOP 1 l.LedgerId FROM fin.Ledger l WHERE l.CompanyId = @CompanyId AND l.Name = src.Name) t
    WHERE NOT EXISTS (SELECT 1 FROM fin.Ledger l WHERE l.CompanyId = @CompanyId AND l.CustomerId = b.CustomerId);

    SELECT (SELECT COUNT(*) FROM dbo.Customers c WHERE c.IsActive = 1 AND ISNULL(c.CompanyId, @CompanyId) = @CompanyId) AS Customers,
           (SELECT COUNT(*) FROM fin.Ledger l WHERE l.CompanyId = @CompanyId AND l.CustomerId IS NOT NULL) AS WithLedger,
           (SELECT COUNT(*) FROM @todo WHERE TakenBy IS NULL AND Rn = 1) AS Ready,
           (SELECT COUNT(*) FROM @todo WHERE TakenBy IS NOT NULL) AS NeedName,
           (SELECT COUNT(*) FROM dbo.Customers c
            WHERE c.IsActive = 1 AND ISNULL(c.CompanyId, @CompanyId) = @CompanyId
              AND NOT EXISTS (SELECT 1 FROM @billing b WHERE b.CustomerId = c.CustomerId)
              AND NOT EXISTS (SELECT 1 FROM fin.Ledger l WHERE l.CompanyId = @CompanyId AND l.CustomerId = c.CustomerId)) AS OnFirstUse;

    SELECT t.CustomerId, c.CustomerName, c.MobileNumber, c.City,
           l.LedgerId AS TakenByLedgerId, l.Name AS TakenByName,
           CASE WHEN l.CustomerId IS NOT NULL THEN 'customer' WHEN l.PartyRole = 2 THEN 'supplier' ELSE 'ledger' END AS TakenByKind,
           oc.City AS TakenByCity
    FROM @todo t
    JOIN dbo.Customers c ON c.CustomerId = t.CustomerId
    JOIN fin.Ledger l ON l.LedgerId = t.TakenBy
    LEFT JOIN dbo.Customers oc ON oc.CustomerId = l.CustomerId
    ORDER BY c.CustomerName, t.CustomerId;
END
GO

/* a ledger for every billing customer that has none and whose name is free (the first of two
   customers with one name gets it; the other then shows in the summary, to be named by the user) */
CREATE OR ALTER PROCEDURE fin.sp_CustomerLedger_Sync
    @CompanyId INT,
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    EXEC fin.sp_EnsureLedgerDefaults @CompanyId = @CompanyId, @UserId = @UserId;

    DECLARE @GroupId INT = (SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = @CompanyId AND SystemNo = 27);
    IF @GroupId IS NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'The group Sundry Debtors is missing.' AS Message, 0 AS Id; RETURN; END

    DECLARE @billing TABLE (CustomerId INT PRIMARY KEY);
    INSERT INTO @billing SELECT CustomerId FROM fin.fn_CustomerLedgerBilling(@CompanyId);

    DECLARE @made TABLE (LedgerId INT, Name NVARCHAR(150));
    BEGIN TRANSACTION;
    INSERT INTO fin.Ledger (CompanyId, GroupId, Name, PartyRole, GSTIN, GstRegType, StateCode, PAN, Mobile, Email, Address, Pin,
                            CustomerId, CreatedBy)
    OUTPUT inserted.LedgerId, inserted.Name INTO @made
    SELECT @CompanyId, @GroupId, x.Name, 1, x.GSTIN, x.GstRegType, x.StateCode, x.PAN, x.Mobile, x.Email, x.Address, x.Pin,
           x.CustomerId, @UserId
    FROM (SELECT src.*, ROW_NUMBER() OVER (PARTITION BY src.Name ORDER BY src.CustomerId) AS Rn
          FROM @billing b
          CROSS APPLY fin.fn_CustomerLedgerSource(b.CustomerId) src
          WHERE src.Name <> N''
            AND NOT EXISTS (SELECT 1 FROM fin.Ledger l WHERE l.CompanyId = @CompanyId AND l.CustomerId = b.CustomerId)
            AND NOT EXISTS (SELECT 1 FROM fin.Ledger l WHERE l.CompanyId = @CompanyId AND l.Name = src.Name)) x
    WHERE x.Rn = 1;

    INSERT INTO fin.MasterAudit (CompanyId, EntityName, EntityId, Action, Changes, UserId)
    SELECT @CompanyId, 'Ledger', m.LedgerId, 'C',
           N'[{"field":"Name","old":"","new":' + ISNULL(N'"' + STRING_ESCAPE(m.Name, 'json') + N'"', N'""') + N'},'
           + N'{"field":"From customer","old":"","new":"Create ledgers"}]', @UserId
    FROM @made m;
    COMMIT TRANSACTION;

    DECLARE @n INT = (SELECT COUNT(*) FROM @made);
    SELECT CAST(1 AS BIT) AS Success,
           CASE @n WHEN 0 THEN N'No new ledgers: every billing customer has one, or needs a name.'
                   WHEN 1 THEN N'1 ledger created under Sundry Debtors.'
                   ELSE CAST(@n AS NVARCHAR(10)) + N' ledgers created under Sundry Debtors.' END AS Message,
           @n AS Id;
END
GO

/* the ledger of one customer. @Name: the user's name for it (default: the customer's name).
   A taken name is refused with NameTaken = 1 and who has it, so the screen can ask for another. */
CREATE OR ALTER PROCEDURE fin.sp_CustomerLedger_Create
    @CompanyId  INT,
    @CustomerId INT,
    @Name       NVARCHAR(150) = NULL,
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @existing INT = (SELECT LedgerId FROM fin.Ledger WHERE CompanyId = @CompanyId AND CustomerId = @CustomerId);
    IF @existing IS NOT NULL
    BEGIN SELECT CAST(1 AS BIT) AS Success, N'This customer already has a ledger.' AS Message, @existing AS Id,
                 CAST(0 AS BIT) AS NameTaken, CAST(NULL AS NVARCHAR(300)) AS TakenBy; RETURN; END

    IF NOT EXISTS (SELECT 1 FROM dbo.Customers WHERE CustomerId = @CustomerId AND IsActive = 1 AND ISNULL(CompanyId, @CompanyId) = @CompanyId)
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Customer not found.' AS Message, 0 AS Id,
                 CAST(0 AS BIT) AS NameTaken, CAST(NULL AS NVARCHAR(300)) AS TakenBy; RETURN; END

    EXEC fin.sp_EnsureLedgerDefaults @CompanyId = @CompanyId, @UserId = @UserId;
    DECLARE @GroupId INT = (SELECT GroupId FROM fin.AccountGroup WHERE CompanyId = @CompanyId AND SystemNo = 27);

    DECLARE @src TABLE (Name NVARCHAR(150), Mobile VARCHAR(15), Email NVARCHAR(150), Address NVARCHAR(500), Pin VARCHAR(10),
                        GSTIN CHAR(15), GstRegType TINYINT, StateCode CHAR(2), PAN CHAR(10));
    INSERT INTO @src SELECT Name, Mobile, Email, Address, Pin, GSTIN, GstRegType, StateCode, PAN FROM fin.fn_CustomerLedgerSource(@CustomerId);
    SET @Name = ISNULL(NULLIF(LTRIM(RTRIM(@Name)), N''), (SELECT Name FROM @src));
    IF @Name IS NULL OR @Name = N''
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'Enter the ledger name.' AS Message, 0 AS Id,
                 CAST(0 AS BIT) AS NameTaken, CAST(NULL AS NVARCHAR(300)) AS TakenBy; RETURN; END

    DECLARE @takenBy NVARCHAR(300);
    SELECT TOP 1 @takenBy = CASE WHEN l.CustomerId IS NOT NULL
                                 THEN N'another customer' + ISNULL(N' (' + NULLIF(LTRIM(RTRIM(oc.City)), N'') + N', ' + oc.MobileNumber + N')',
                                                                  ISNULL(N' (' + oc.MobileNumber + N')', N''))
                                 WHEN l.PartyRole = 2 THEN N'a supplier'
                                 ELSE N'another ledger' END
    FROM fin.Ledger l LEFT JOIN dbo.Customers oc ON oc.CustomerId = l.CustomerId
    WHERE l.CompanyId = @CompanyId AND l.Name = @Name;
    IF @takenBy IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'"' + @Name + N'" is already the ledger of ' + @takenBy + N'. Type a name that tells them apart.' AS Message,
                 0 AS Id, CAST(1 AS BIT) AS NameTaken, @takenBy AS TakenBy; RETURN; END

    DECLARE @id INT;
    BEGIN TRANSACTION;
    INSERT INTO fin.Ledger (CompanyId, GroupId, Name, PartyRole, GSTIN, GstRegType, StateCode, PAN, Mobile, Email, Address, Pin, CustomerId, CreatedBy)
    SELECT @CompanyId, @GroupId, @Name, 1, GSTIN, GstRegType, StateCode, PAN, Mobile, Email, Address, Pin, @CustomerId, @UserId FROM @src;
    SET @id = SCOPE_IDENTITY();
    INSERT INTO fin.MasterAudit (CompanyId, EntityName, EntityId, Action, Changes, UserId)
    VALUES (@CompanyId, 'Ledger', @id, 'C',
            N'[{"field":"Name","old":"","new":"' + STRING_ESCAPE(@Name, 'json') + N'"},{"field":"From customer","old":"","new":"'
            + STRING_ESCAPE((SELECT CustomerName FROM dbo.Customers WHERE CustomerId = @CustomerId), 'json') + N'"}]', @UserId);
    COMMIT TRANSACTION;

    SELECT CAST(1 AS BIT) AS Success, N'Ledger created under Sundry Debtors.' AS Message, @id AS Id,
           CAST(0 AS BIT) AS NameTaken, CAST(NULL AS NVARCHAR(300)) AS TakenBy;
END
GO

/* Customers › History › Finance: the customer's ledger (none: no row) and its balance per branch
   (the openings until vouchers exist; Dr is plus, Cr is minus) */
CREATE OR ALTER PROCEDURE fin.sp_CustomerLedger_Get
    @CompanyId  INT,
    @CustomerId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @LedgerId INT = (SELECT LedgerId FROM fin.Ledger WHERE CompanyId = @CompanyId AND CustomerId = @CustomerId);

    SELECT l.LedgerId, l.Name, g.Name AS GroupName, l.PartyRole, l.IsBillWise, l.CreditDays, l.CreditLimit, l.CreditLimitMode, l.IsActive,
           ISNULL((SELECT SUM(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END) FROM fin.LedgerOpening o WHERE o.LedgerId = l.LedgerId), 0) AS Balance
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.LedgerId = @LedgerId;

    SELECT loc.LocationId, loc.LocationName,
           CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END AS Opening,
           CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END AS Balance
    FROM fin.LedgerOpening o
    JOIN dbo.Locations loc ON loc.LocationId = o.LocationId
    WHERE o.LedgerId = @LedgerId AND o.CompanyId = @CompanyId
    ORDER BY loc.IsHeadOffice DESC, loc.LocationName;
END
GO

/* one ledger: as in script 63, plus the name of the customer it is linked to */
CREATE OR ALTER PROCEDURE fin.sp_Ledger_Get
    @CompanyId INT,
    @LedgerId  INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LedgerId, l.GroupId, g.Name AS GroupName, g.LedgerKind, g.Nature, l.Name, l.Alias, l.PartyRole, l.GSTIN, l.GstRegType,
           l.StateCode, l.PAN, l.ContactPerson, l.Mobile, l.Email, l.Address, l.Pin, l.IsBillWise, l.CreditDays, l.CreditLimit,
           l.CreditLimitMode, l.BankName, l.AccountNo, l.Ifsc, l.BankBranch, l.TaxType, l.TaxSide, l.TaxRate, l.CustomerId,
           c.CustomerName, c.MobileNumber AS CustomerMobile,
           l.IsSystem, l.SystemKey, l.Notes, l.IsActive, l.TrackBy, CONVERT(BIGINT, l.RowVer) AS Version,
           l.CreatedAt, l.ModifiedAt
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    LEFT JOIN dbo.Customers c ON c.CustomerId = l.CustomerId
    WHERE l.LedgerId = @LedgerId AND l.CompanyId = @CompanyId;

    SELECT loc.LocationId, loc.LocationName, ISNULL(o.Amount, 0) AS Amount, ISNULL(o.DrCr, 'D') AS DrCr
    FROM dbo.Locations loc
    LEFT JOIN fin.LedgerOpening o ON o.LedgerId = @LedgerId AND o.LocationId = loc.LocationId
    WHERE loc.CompanyId = @CompanyId AND (loc.IsActive = 1 OR o.LedgerId IS NOT NULL)
    ORDER BY loc.IsHeadOffice DESC, loc.LocationName;

    SELECT a.AddressId, a.Label, a.Address, a.Pin, a.StateCode, a.GSTIN, a.IsDefault
    FROM fin.PartyAddress a
    WHERE a.LedgerId = @LedgerId AND a.CompanyId = @CompanyId
    ORDER BY a.IsDefault DESC, a.Label;
END
GO

/* -----------------------------------------------------------------------------
   5. A customer save updates its ledger (whatever screen saved it: Customers, Sales,
      quotations, the portal, quick complaint). Written so it cannot raise an error:
      every value is cut to the column size and a name is only taken when it is free.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER TRIGGER dbo.trg_Customers_FinanceLedger ON dbo.Customers
AFTER UPDATE
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM inserted i JOIN fin.Ledger l ON l.CustomerId = i.CustomerId) RETURN;

    DECLARE @rows TABLE (LedgerId INT PRIMARY KEY, CompanyId INT, OldName NVARCHAR(150), NewName NVARCHAR(150),
                         Mobile VARCHAR(15), Email NVARCHAR(150), Address NVARCHAR(500), Pin VARCHAR(10),
                         GSTIN CHAR(15), StateCode CHAR(2), PAN CHAR(10), FollowName BIT,
                         OMobile VARCHAR(15), OEmail NVARCHAR(150), OAddress NVARCHAR(500), OPin VARCHAR(10), OGSTIN CHAR(15));
    INSERT INTO @rows
    SELECT l.LedgerId, l.CompanyId, l.Name, src.Name, src.Mobile, src.Email, src.Address, src.Pin, src.GSTIN,
           ISNULL(src.StateCode, l.StateCode), ISNULL(src.PAN, CASE WHEN src.GSTIN IS NULL THEN l.PAN END),
           /* the name follows only while the ledger still has the customer's old name */
           CASE WHEN l.Name = LEFT(LTRIM(RTRIM(d.CustomerName)), 150) AND src.Name <> l.Name AND src.Name <> N'' THEN 1 ELSE 0 END,
           l.Mobile, l.Email, l.Address, l.Pin, l.GSTIN
    FROM inserted i
    JOIN deleted d ON d.CustomerId = i.CustomerId
    JOIN fin.Ledger l ON l.CustomerId = i.CustomerId AND (i.CompanyId IS NULL OR l.CompanyId = i.CompanyId)
    CROSS APPLY fin.fn_CustomerLedgerSource(i.CustomerId) src;

    /* a new name that another ledger has, or that two customers in this one save both take, is not used */
    UPDATE r SET FollowName = 0
    FROM @rows r
    WHERE r.FollowName = 1
      AND (EXISTS (SELECT 1 FROM fin.Ledger x WHERE x.CompanyId = r.CompanyId AND x.Name = r.NewName AND x.LedgerId <> r.LedgerId)
           OR (SELECT COUNT(*) FROM @rows y WHERE y.CompanyId = r.CompanyId AND y.NewName = r.NewName AND y.FollowName = 1) > 1);

    UPDATE l
    SET Name = CASE WHEN r.FollowName = 1 THEN r.NewName ELSE l.Name END,
        Mobile = r.Mobile, Email = r.Email, Address = r.Address, Pin = r.Pin, GSTIN = r.GSTIN,
        GstRegType = CASE WHEN r.GSTIN IS NOT NULL AND ISNULL(l.GstRegType, 3) IN (3, 4) THEN 1
                          WHEN r.GSTIN IS NULL AND l.GstRegType IN (1, 2, 5) THEN 3 ELSE l.GstRegType END,
        StateCode = r.StateCode, PAN = r.PAN,
        ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    FROM fin.Ledger l
    JOIN @rows r ON r.LedgerId = l.LedgerId
    WHERE r.FollowName = 1 OR ISNULL(l.Mobile, '') <> ISNULL(r.Mobile, '') OR ISNULL(l.Email, N'') <> ISNULL(r.Email, N'')
       OR ISNULL(l.Address, N'') <> ISNULL(r.Address, N'') OR ISNULL(l.Pin, '') <> ISNULL(r.Pin, '')
       OR ISNULL(l.GSTIN, '') <> ISNULL(r.GSTIN, '') OR ISNULL(l.StateCode, '') <> ISNULL(r.StateCode, '');

    /* the audit: what changed on the ledger, by the customer save */
    INSERT INTO fin.MasterAudit (CompanyId, EntityName, EntityId, Action, Changes, UserId)
    SELECT r.CompanyId, 'Ledger', r.LedgerId, 'U', j.Changes, NULL
    FROM @rows r
    CROSS APPLY (SELECT (SELECT v.field, v.old, v.new FROM (VALUES
                    (N'Name', r.OldName, CASE WHEN r.FollowName = 1 THEN r.NewName ELSE r.OldName END),
                    (N'Mobile', CAST(r.OMobile AS NVARCHAR(500)), CAST(r.Mobile AS NVARCHAR(500))),
                    (N'E-mail', r.OEmail, r.Email),
                    (N'Address', r.OAddress, r.Address),
                    (N'PIN', CAST(r.OPin AS NVARCHAR(500)), CAST(r.Pin AS NVARCHAR(500))),
                    (N'GSTIN', CAST(RTRIM(r.OGSTIN) AS NVARCHAR(500)), CAST(RTRIM(r.GSTIN) AS NVARCHAR(500))),
                    (N'From customer', N'', N'Customer saved')) v (field, old, new)
                  WHERE ISNULL(v.old, N'') <> ISNULL(v.new, N'') FOR JSON PATH, INCLUDE_NULL_VALUES) AS Changes) j
    WHERE r.FollowName = 1 OR ISNULL(r.OMobile, '') <> ISNULL(r.Mobile, '') OR ISNULL(r.OEmail, N'') <> ISNULL(r.Email, N'')
       OR ISNULL(r.OAddress, N'') <> ISNULL(r.Address, N'') OR ISNULL(r.OPin, '') <> ISNULL(r.Pin, '')
       OR ISNULL(r.OGSTIN, '') <> ISNULL(r.GSTIN, '');
END
GO
