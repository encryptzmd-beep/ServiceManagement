/* =============================================================================
   130_Finance_Gstr2b.sql   (Finance page 55: GSTR-2B Reconciliation)

   What the suppliers filed (the GSTR-2B file of the GST portal, imported by month) beside the purchases in the books.
   Nothing is sent to the portal and no purchase is changed.

   ADDS
     fin.Gstr2bFile             an imported file; a new file of the same month takes its place, the old one is kept
     fin.Gstr2bDoc              the documents of a file
     fin.Gstr2bDecision         what a person decided: the same bill, not the same bill, accepted, not ours (an Undo keeps the row)
     fin.sp_Gstr2b_Files        the imported months of a GSTIN
     fin.sp_Gstr2b_Read         documents, bills and decisions of a period, to be matched by the API
     fin.sp_Gstr2b_Import       saves a file
     fin.sp_Gstr2b_Decide / _Undo   saves a decision; takes it away
   CHANGES
     fin.sp_MasterAudit_Search  the Audit Trail names an imported month (nothing else of it changes)

   Runs AFTER 129. Run in EACH tenant database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. No voucher, posting or stock is changed. Nothing changes for users until the page is
   ticked in Users & Roles (MainDB 142) and somebody imports a file.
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
ELSE IF OBJECT_ID('fin.VoucherGstInfo') IS NULL OR OBJECT_ID('fin.GstReturnFiled') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run them up to 129 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. What is kept
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.Gstr2bFile') IS NULL
CREATE TABLE fin.Gstr2bFile
(
    FileId      INT IDENTITY  NOT NULL,
    CompanyId   INT           NOT NULL,
    ProjectId   INT           NOT NULL CONSTRAINT DF_fin_Gstr2bFile_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    Gstin       VARCHAR(15)   NOT NULL,
    Ym          INT           NOT NULL,               -- yyyymm of the GSTR-2B
    GeneratedOn DATE          NULL,                   -- the day the portal made it
    FileName    NVARCHAR(200) NOT NULL,
    Documents   INT           NOT NULL,
    Taxable     DECIMAL(18,2) NOT NULL,               -- a credit note is minus
    Tax         DECIMAL(18,2) NOT NULL,
    ImportedBy  INT           NOT NULL,
    ImportedAt  DATETIME2(0)  NOT NULL,
    ReplacedBy  INT           NULL,
    ReplacedAt  DATETIME2(0)  NULL,
    CONSTRAINT PK_fin_Gstr2bFile PRIMARY KEY (FileId)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_Gstr2bFile_Month' AND object_id = OBJECT_ID('fin.Gstr2bFile'))
    CREATE UNIQUE INDEX UX_fin_Gstr2bFile_Month ON fin.Gstr2bFile (CompanyId, Gstin, Ym) WHERE ReplacedAt IS NULL;
GO
IF OBJECT_ID('fin.Gstr2bDoc') IS NULL
CREATE TABLE fin.Gstr2bDoc
(
    Gstr2bDocId     INT IDENTITY  NOT NULL,
    FileId          INT           NOT NULL,
    CompanyId       INT           NOT NULL,
    ProjectId       INT           NOT NULL CONSTRAINT DF_fin_Gstr2bDoc_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    Kind            TINYINT       NOT NULL,           -- 1 invoice, 2 credit note, 3 debit note, 4 import of goods, 5 credit from an input service distributor
    SupplierGstin   VARCHAR(15)   NULL,
    SupplierName    NVARCHAR(200) NULL,
    DocNo           NVARCHAR(50)  NOT NULL,
    DocDate         DATE          NOT NULL,
    Amount          DECIMAL(18,2) NOT NULL,           -- the figures as in the file (a credit note is not minus here)
    Taxable         DECIMAL(18,2) NOT NULL,
    Igst            DECIMAL(18,2) NOT NULL,
    Cgst            DECIMAL(18,2) NOT NULL,
    Sgst            DECIMAL(18,2) NOT NULL,
    Cess            DECIMAL(18,2) NOT NULL,
    PlaceOfSupply   VARCHAR(2)    NULL,
    IsReverseCharge BIT           NOT NULL,
    ItcAvailable    BIT           NOT NULL,
    ItcReason       VARCHAR(5)    NULL,               -- why the credit is not available, as the portal codes it
    IsAmendment     BIT           NOT NULL,
    OriginalNo      NVARCHAR(50)  NULL,
    OriginalDate    DATE          NULL,
    CONSTRAINT PK_fin_Gstr2bDoc PRIMARY KEY (Gstr2bDocId),
    CONSTRAINT FK_fin_Gstr2bDoc_File FOREIGN KEY (FileId) REFERENCES fin.Gstr2bFile (FileId),
    CONSTRAINT CK_fin_Gstr2bDoc_Kind CHECK (Kind BETWEEN 1 AND 5)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Gstr2bDoc_File' AND object_id = OBJECT_ID('fin.Gstr2bDoc'))
    CREATE INDEX IX_fin_Gstr2bDoc_File ON fin.Gstr2bDoc (FileId);
GO
IF OBJECT_ID('fin.Gstr2bDecision') IS NULL
CREATE TABLE fin.Gstr2bDecision
(
    DecisionId INT IDENTITY  NOT NULL,
    CompanyId  INT           NOT NULL,
    ProjectId  INT           NOT NULL CONSTRAINT DF_fin_Gstr2bDecision_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    Gstin      VARCHAR(15)   NOT NULL,
    Kind       TINYINT       NOT NULL,                -- 1 the same bill, 2 not the same bill, 3 accepted as it is, 4 not ours
    DocKey     NVARCHAR(100) NULL,                    -- supplier GSTIN, kind, number and date: the same document in a file imported again
    VoucherId  INT           NULL,
    Mark       NVARCHAR(300) NULL,                    -- the figures when it was decided: it holds only while they stay the same
    Reason     NVARCHAR(300) NULL,
    DecidedBy  INT           NOT NULL,
    DecidedAt  DATETIME2(0)  NOT NULL,
    UndoneBy   INT           NULL,
    UndoneAt   DATETIME2(0)  NULL,
    CONSTRAINT PK_fin_Gstr2bDecision PRIMARY KEY (DecisionId),
    CONSTRAINT CK_fin_Gstr2bDecision_Kind CHECK (Kind BETWEEN 1 AND 4),
    CONSTRAINT CK_fin_Gstr2bDecision_Of CHECK (DocKey IS NOT NULL OR VoucherId IS NOT NULL)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Gstr2bDecision_Gstin' AND object_id = OBJECT_ID('fin.Gstr2bDecision'))
    CREATE INDEX IX_fin_Gstr2bDecision_Gstin ON fin.Gstr2bDecision (CompanyId, Gstin, DocKey, VoucherId) WHERE UndoneAt IS NULL;
GO

/* -----------------------------------------------------------------------------
   2. Read. Who may see the GSTIN (every branch of it) is checked by the API before.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Gstr2b_Files
    @CompanyId INT,
    @Gstin     VARCHAR(15)
AS
BEGIN
    SET NOCOUNT ON;
    SELECT f.FileId, f.Ym, f.GeneratedOn, f.FileName, f.Documents, f.Taxable, f.Tax, f.ImportedAt, u.FullName AS ImportedByName
    FROM fin.Gstr2bFile f LEFT JOIN dbo.Users u ON u.UserId = f.ImportedBy
    WHERE f.CompanyId = @CompanyId AND f.Gstin = @Gstin AND f.ReplacedAt IS NULL
    ORDER BY f.Ym;
END
GO

/* Result 1 the documents of the files of those months, 2 the bills and purchase returns of those days, 3 the decisions,
   4 the active suppliers by GSTIN. The GSTIN of a bill is the one its branch had when it was made, as in GSTR-3B. */
CREATE OR ALTER PROCEDURE fin.sp_Gstr2b_Read
    @CompanyId INT,
    @Gstin     VARCHAR(15),
    @From      DATE,
    @To        DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT d.Gstr2bDocId, f.Ym, CONVERT(INT, d.Kind) AS Kind, d.SupplierGstin, d.SupplierName, d.DocNo, d.DocDate, d.Amount, d.Taxable, d.Igst, d.Cgst, d.Sgst, d.Cess, d.PlaceOfSupply,
           d.IsReverseCharge, d.ItcAvailable, d.ItcReason, d.IsAmendment, d.OriginalNo, d.OriginalDate
    FROM fin.Gstr2bFile f JOIN fin.Gstr2bDoc d ON d.FileId = f.FileId
    WHERE f.CompanyId = @CompanyId AND f.Gstin = @Gstin AND f.ReplacedAt IS NULL AND f.Ym >= YEAR(@From) * 100 + MONTH(@From) AND f.Ym <= YEAR(@To) * 100 + MONTH(@To)
    ORDER BY f.Ym, d.Gstr2bDocId;

    SELECT v.VoucherId, CONVERT(INT, v.VoucherTypeId) AS VoucherTypeId, v.LocationId, l.LocationName AS BranchName, v.VoucherNo, v.VoucherDate, v.PartyLedgerId, v.Amount, ISNULL(v.IsReverseCharge, 0) AS IsReverseCharge,
           v.PartyRefNo, v.PartyRefDate, t.VoucherId AS TransferId, t.FromGstin, g.PartyGstin, g.PartyRegType, CASE WHEN g.VoucherId IS NULL THEN 1 ELSE 0 END AS NoInfo
    INTO #v
    FROM fin.Voucher v
    JOIN dbo.Locations l ON l.LocationId = v.LocationId AND l.CompanyId = @CompanyId
    LEFT JOIN fin.VoucherGstInfo g ON g.VoucherId = v.VoucherId
    LEFT JOIN fin.BranchTransferReceipt r ON r.VoucherId = v.VoucherId AND v.VoucherTypeId = 16
    LEFT JOIN fin.BranchTransfer t ON t.VoucherId = r.TransferId
    WHERE v.CompanyId = @CompanyId AND v.VoucherDate >= @From AND v.VoucherDate <= @To AND v.Status <> 3
      AND (v.VoucherTypeId IN (2, 8) OR (v.VoucherTypeId = 16 AND r.Kind = 1 AND t.Document = 2))
      AND COALESCE(CASE WHEN v.VoucherTypeId = 16 THEN t.ToGstin END, g.BranchGstin, l.GSTIN) = @Gstin;

    ;WITH x AS (
        SELECT v.VoucherId, CASE WHEN ISNULL(x.Taxability, i.Taxability) = 1 OR x.Igst + x.Cgst + x.Sgst + x.Cess <> 0 THEN ISNULL(x.Taxable, 0) ELSE 0 END AS Taxable,
               ISNULL(x.Igst, 0) AS Igst, ISNULL(x.Cgst, 0) AS Cgst, ISNULL(x.Sgst, 0) AS Sgst, ISNULL(x.Cess, 0) AS Cess, CASE WHEN ISNULL(x.ItcType, i.ItcType) = 3 THEN 0 ELSE 1 END AS Credit
        FROM #v v JOIN fin.VoucherItem x ON x.VoucherId = v.VoucherId JOIN fin.Item i ON i.ItemId = x.ItemId WHERE v.VoucherTypeId IN (2, 8)
        UNION ALL
        SELECT v.VoucherId, r.Value, r.Igst, r.Cgst, r.Sgst, r.Cess, CASE WHEN r.TaxIsCost = 1 THEN 0 ELSE 1 END
        FROM #v v JOIN fin.BranchTransferReceiptLine r ON r.VoucherId = v.VoucherId AND r.Outcome IN (1, 3) WHERE v.VoucherTypeId = 16),
    s AS (
        SELECT VoucherId, SUM(Taxable) AS Taxable, SUM(Igst) AS Igst, SUM(Cgst) AS Cgst, SUM(Sgst) AS Sgst, SUM(Cess) AS Cess, SUM(Taxable * Credit) AS CreditTaxable, SUM((Igst + Cgst + Sgst + Cess) * Credit) AS Taken
        FROM x GROUP BY VoucherId)
    SELECT v.VoucherId, v.VoucherTypeId, CONVERT(INT, CASE v.VoucherTypeId WHEN 2 THEN 1 WHEN 8 THEN 2 ELSE 3 END) AS Kind, v.TransferId, v.LocationId, v.BranchName, v.VoucherNo, v.VoucherDate, v.PartyLedgerId,
           CASE WHEN v.TransferId IS NULL THEN v.PartyRefNo ELSE sent.VoucherNo END AS RefNo, CASE WHEN v.TransferId IS NULL THEN v.PartyRefDate ELSE sent.VoucherDate END AS RefDate,
           CASE WHEN v.TransferId IS NULL THEN p.Name ELSE fl.LocationName END AS PartyName,
           CASE WHEN v.TransferId IS NOT NULL THEN NULLIF(RTRIM(v.FromGstin), '') WHEN v.NoInfo = 1 OR (v.PartyGstin IS NULL AND v.PartyRegType IN (1, 2, 5, 6)) THEN NULLIF(RTRIM(p.GSTIN), '') ELSE v.PartyGstin END AS Gstin,
           CONVERT(BIT, v.IsReverseCharge) AS IsReverseCharge, CONVERT(DECIMAL(18,2), CASE WHEN v.TransferId IS NULL THEN v.Amount ELSE s.Taxable + s.Igst + s.Cgst + s.Sgst + s.Cess END) AS Amount, CONVERT(DECIMAL(18,2), s.Taxable) AS Taxable,
           CONVERT(DECIMAL(18,2), s.Igst + ISNULL(h.Igst, 0)) AS Igst, CONVERT(DECIMAL(18,2), s.Cgst + ISNULL(h.Cgst, 0)) AS Cgst, CONVERT(DECIMAL(18,2), s.Sgst + ISNULL(h.Sgst, 0)) AS Sgst, CONVERT(DECIMAL(18,2), s.Cess + ISNULL(h.Cess, 0)) AS Cess,
           CONVERT(DECIMAL(18,2), s.Taken + CASE WHEN s.Taxable = 0 THEN 0 ELSE (ISNULL(h.Igst, 0) + ISNULL(h.Cgst, 0) + ISNULL(h.Sgst, 0) + ISNULL(h.Cess, 0)) * s.CreditTaxable / s.Taxable END) AS Taken
    FROM #v v
    JOIN s ON s.VoucherId = v.VoucherId
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
    LEFT JOIN fin.Voucher sent ON sent.VoucherId = v.TransferId
    LEFT JOIN dbo.Locations fl ON fl.LocationId = sent.LocationId
    -- under reverse charge the lines hold no tax: it is in the HSN summary of the bill
    OUTER APPLY (SELECT SUM(h.Igst) AS Igst, SUM(h.Cgst) AS Cgst, SUM(h.Sgst) AS Sgst, SUM(h.Cess) AS Cess FROM fin.VoucherGst h WHERE v.IsReverseCharge = 1 AND h.VoucherId = v.VoucherId AND h.IsReverseCharge = 1) h
    ORDER BY v.VoucherDate, v.VoucherId;
    DROP TABLE #v;

    SELECT d.DecisionId, CONVERT(INT, d.Kind) AS Kind, d.DocKey, d.VoucherId, d.Mark, d.Reason, d.DecidedAt, u.FullName AS ByName
    FROM fin.Gstr2bDecision d LEFT JOIN dbo.Users u ON u.UserId = d.DecidedBy
    WHERE d.CompanyId = @CompanyId AND d.Gstin = @Gstin AND d.UndoneAt IS NULL
    ORDER BY d.DecisionId;

    SELECT RTRIM(l.GSTIN) AS Gstin, MIN(l.LedgerId) AS LedgerId FROM fin.Ledger l JOIN fin.AccountGroup a ON a.GroupId = l.GroupId AND a.CompanyId = @CompanyId AND a.LedgerKind = 1
    WHERE l.CompanyId = @CompanyId AND l.IsActive = 1 AND l.GSTIN IS NOT NULL GROUP BY RTRIM(l.GSTIN);
END
GO

/* -----------------------------------------------------------------------------
   3. Write
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Gstr2b_Import
    @CompanyId   INT,
    @Gstin       VARCHAR(15),
    @Ym          INT,
    @GeneratedOn DATE = NULL,
    @FileName    NVARCHAR(200),
    @Taxable     DECIMAL(18,2),
    @Tax         DECIMAL(18,2),
    @Docs        NVARCHAR(MAX),
    @UserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    BEGIN TRANSACTION;
    -- two imports of one month wait for each other
    UPDATE fin.Gstr2bFile WITH (UPDLOCK, HOLDLOCK) SET ReplacedBy = @UserId, ReplacedAt = @now WHERE CompanyId = @CompanyId AND Gstin = @Gstin AND Ym = @Ym AND ReplacedAt IS NULL;
    INSERT INTO fin.Gstr2bFile (CompanyId, Gstin, Ym, GeneratedOn, FileName, Documents, Taxable, Tax, ImportedBy, ImportedAt)
    VALUES (@CompanyId, @Gstin, @Ym, @GeneratedOn, @FileName, (SELECT COUNT(*) FROM OPENJSON(@Docs)), @Taxable, @Tax, @UserId, @now);
    DECLARE @id INT = SCOPE_IDENTITY();
    INSERT INTO fin.Gstr2bDoc (FileId, CompanyId, Kind, SupplierGstin, SupplierName, DocNo, DocDate, Amount, Taxable, Igst, Cgst, Sgst, Cess, PlaceOfSupply, IsReverseCharge, ItcAvailable, ItcReason, IsAmendment, OriginalNo, OriginalDate)
    SELECT @id, @CompanyId, j.Kind, j.SupplierGstin, j.SupplierName, j.DocNo, j.DocDate, j.Amount, j.Taxable, j.Igst, j.Cgst, j.Sgst, j.Cess, j.PlaceOfSupply, j.IsReverseCharge, j.ItcAvailable, j.ItcReason, j.IsAmendment, j.OriginalNo, j.OriginalDate
    FROM OPENJSON(@Docs) WITH (Kind TINYINT, SupplierGstin VARCHAR(15), SupplierName NVARCHAR(200), DocNo NVARCHAR(50), DocDate DATE, Amount DECIMAL(18,2), Taxable DECIMAL(18,2), Igst DECIMAL(18,2), Cgst DECIMAL(18,2), Sgst DECIMAL(18,2),
                               Cess DECIMAL(18,2), PlaceOfSupply VARCHAR(2), IsReverseCharge BIT, ItcAvailable BIT, ItcReason VARCHAR(5), IsAmendment BIT, OriginalNo NVARCHAR(50), OriginalDate DATE) j;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @id AS Id;
END
GO

/* A new decision takes the place of an earlier one about the same thing. */
CREATE OR ALTER PROCEDURE fin.sp_Gstr2b_Decide
    @CompanyId INT,
    @Gstin     VARCHAR(15),
    @Kind      TINYINT,
    @DocKey    NVARCHAR(100) = NULL,
    @VoucherId INT = NULL,
    @Mark      NVARCHAR(300) = NULL,
    @Reason    NVARCHAR(300) = NULL,
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    IF @VoucherId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.Voucher WHERE VoucherId = @VoucherId AND CompanyId = @CompanyId AND Status <> 3)
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'The bill was cancelled. Load the page again.' AS Message, 0 AS Id;
        RETURN;
    END
    BEGIN TRANSACTION;
    -- the same bill: of a document, and of a bill, there is only one. The other kinds: the same pair again.
    UPDATE d SET UndoneBy = @UserId, UndoneAt = @now
    FROM fin.Gstr2bDecision d WITH (UPDLOCK, HOLDLOCK)
    WHERE d.CompanyId = @CompanyId AND d.Gstin = @Gstin AND d.UndoneAt IS NULL
      AND (   (@Kind = 1 AND d.Kind = 1 AND (d.DocKey = @DocKey OR d.VoucherId = @VoucherId))
           OR (@Kind IN (1, 2) AND d.Kind IN (1, 2) AND d.DocKey = @DocKey AND d.VoucherId = @VoucherId)
           OR (@Kind IN (3, 4) AND d.Kind IN (3, 4) AND ISNULL(d.DocKey, N'') = ISNULL(@DocKey, N'') AND ISNULL(d.VoucherId, 0) = ISNULL(@VoucherId, 0)));
    INSERT INTO fin.Gstr2bDecision (CompanyId, Gstin, Kind, DocKey, VoucherId, Mark, Reason, DecidedBy, DecidedAt) VALUES (@CompanyId, @Gstin, @Kind, @DocKey, @VoucherId, @Mark, @Reason, @UserId, @now);
    DECLARE @id INT = SCOPE_IDENTITY();
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @id AS Id;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Gstr2b_Undo
    @CompanyId  INT,
    @Gstin      VARCHAR(15),
    @DecisionId INT,
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE fin.Gstr2bDecision SET UndoneBy = @UserId, UndoneAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE DecisionId = @DecisionId AND CompanyId = @CompanyId AND Gstin = @Gstin AND UndoneAt IS NULL;
    IF @@ROWCOUNT = 0 SELECT CAST(0 AS BIT) AS Success, N'It was undone already. Load the page again.' AS Message, 0 AS Id;
    ELSE SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @DecisionId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   4. The Audit Trail names the month (the entity is an imported file). The procedure in the database is kept as it is
      and gets one more line.
   ----------------------------------------------------------------------------- */
DECLARE @sql NVARCHAR(MAX) = OBJECT_DEFINITION(OBJECT_ID(N'fin.sp_MasterAudit_Search')), @old NVARCHAR(60) = N'WHEN ''PriceList''', @at INT;
IF @sql IS NULL THROW 51000, N'fin.sp_MasterAudit_Search is missing: run the earlier Finance scripts first.', 1;
IF CHARINDEX(N'''Gstr2b''', @sql) = 0
BEGIN
    SET @at = CHARINDEX(@old, @sql);
    IF @at = 0 OR CHARINDEX(@old, @sql, @at + 1) > 0 THROW 51000, N'fin.sp_MasterAudit_Search is not as expected; it was not changed.', 1;
    SET @sql = STUFF(@sql, @at, 0, N'WHEN ''Gstr2b''        THEN (SELECT N''GSTR-2B '' + STUFF(CONVERT(NCHAR(6), f.Ym), 5, 0, N''-'') + N'' '' + f.Gstin
                                              FROM fin.Gstr2bFile f WHERE f.FileId = m.EntityId AND f.CompanyId = m.CompanyId)
                   ');
    SET @at = CHARINDEX(N'PROCEDURE fin.sp_MasterAudit_Search', @sql);
    SET @sql = N'CREATE OR ALTER ' + SUBSTRING(@sql, @at, LEN(@sql));
    EXEC sys.sp_executesql @sql;
END
GO

PRINT 'GSTR-2B Reconciliation is ready: tick the page in Users & Roles (MainDB 142).';
GO
SET NOEXEC OFF;
GO
