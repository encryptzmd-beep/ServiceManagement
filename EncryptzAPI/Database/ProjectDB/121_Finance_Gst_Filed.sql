/* =============================================================================
   121_Finance_Gst_Filed.sql   (Finance page 53: Filed Returns)

   Which GSTR-1 and GSTR-3B were filed on the GST portal, with the documents as they were then. What is added, changed or
   cancelled later is found by comparing. Nothing is sent to the portal, and no save is refused.

   ADDS
     fin.GstReturnFiled             a return marked as filed (an Undo keeps the row, with the reason)
     fin.GstReturnFiledDoc          the documents of the return as filed
     fin.GstReturnChange            a change after filing that was reported in a later return
     fin.sp_GstFiled_List           the filed returns of a GSTIN between two dates, and the changes already reported
     fin.sp_GstFiled_Docs           the documents of a filed return, as filed or as reported since
     fin.sp_GstFiled_Who            who touched a voucher last
     fin.sp_GstFiled_Mark / _Undo   mark a return filed; take the mark away
     fin.sp_GstFiled_Report / _ReportUndo   a change is reported; take that away
     fin.sp_GstFiled_Ask            the filed returns a save or a cancel would touch, for the question on the voucher pages
   CHANGES
     fin.sp_MasterAudit_Search      the Audit Trail names a filed return (nothing else of it changes)

   Runs AFTER 120. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. No voucher, posting or stock is changed. Nothing changes for users until
   the page is ticked in Users & Roles (MainDB 140) and somebody marks a return as filed.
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
ELSE IF OBJECT_ID('fin.VoucherGstInfo') IS NULL OR OBJECT_ID('fin.Gstr3bAmount') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run them up to 120 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. What is kept
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.GstReturnFiled') IS NULL
CREATE TABLE fin.GstReturnFiled
(
    FiledId     INT IDENTITY  NOT NULL,
    CompanyId   INT           NOT NULL,
    ProjectId   INT           NOT NULL CONSTRAINT DF_fin_GstReturnFiled_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    Gstin       VARCHAR(15)   NOT NULL,
    ReturnType  TINYINT       NOT NULL,               -- 1 GSTR-1, 3 GSTR-3B
    FromDate    DATE          NOT NULL,
    ToDate      DATE          NOT NULL,
    IsQuarter   BIT           NOT NULL,
    FiledOn     DATE          NOT NULL,
    Arn         VARCHAR(20)   NULL,
    Note        NVARCHAR(200) NULL,
    Documents   INT           NOT NULL,
    Taxable     DECIMAL(18,2) NOT NULL,               -- GSTR-1: of the return; GSTR-3B: 3.1 (a) to (c) and (e)
    Tax         DECIMAL(18,2) NOT NULL,               -- the tax on sales
    Credit      DECIMAL(18,2) NULL,                   -- GSTR-3B only
    Cash        DECIMAL(18,2) NULL,                   -- GSTR-3B only
    MarkedBy    INT           NOT NULL,
    MarkedAt    DATETIME2(0)  NOT NULL,
    UndoneBy    INT           NULL,
    UndoneAt    DATETIME2(0)  NULL,
    UndoReason  NVARCHAR(300) NULL,
    CONSTRAINT PK_fin_GstReturnFiled PRIMARY KEY (FiledId),
    CONSTRAINT CK_fin_GstReturnFiled_Type CHECK (ReturnType IN (1, 3))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_GstReturnFiled_Period' AND object_id = OBJECT_ID('fin.GstReturnFiled'))
    CREATE UNIQUE INDEX UX_fin_GstReturnFiled_Period ON fin.GstReturnFiled (CompanyId, Gstin, ReturnType, FromDate) INCLUDE (ToDate) WHERE UndoneAt IS NULL;
GO
IF OBJECT_ID('fin.GstReturnFiledDoc') IS NULL
CREATE TABLE fin.GstReturnFiledDoc
(
    FiledId       INT           NOT NULL,
    VoucherId     INT           NOT NULL,
    CompanyId     INT           NOT NULL,
    ProjectId     INT           NOT NULL CONSTRAINT DF_fin_GstReturnFiledDoc_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId    INT           NOT NULL,
    VoucherTypeId SMALLINT      NOT NULL,
    VoucherNo     NVARCHAR(30)  NOT NULL,
    VoucherDate   DATE          NOT NULL,
    PartyName     NVARCHAR(200) NULL,
    PartyGstin    VARCHAR(15)   NULL,
    Taxable       DECIMAL(18,2) NOT NULL,             -- a credit note is minus
    Igst          DECIMAL(18,2) NOT NULL,
    Cgst          DECIMAL(18,2) NOT NULL,
    Sgst          DECIMAL(18,2) NOT NULL,
    Cess          DECIMAL(18,2) NOT NULL,
    Detail        NVARCHAR(MAX) NOT NULL,             -- the tables, rates, place of supply, HSN codes and shipping bill, to compare
    CONSTRAINT PK_fin_GstReturnFiledDoc PRIMARY KEY (FiledId, VoucherId),
    CONSTRAINT FK_fin_GstReturnFiledDoc_Filed FOREIGN KEY (FiledId) REFERENCES fin.GstReturnFiled (FiledId)
);
GO
IF OBJECT_ID('fin.GstReturnChange') IS NULL
CREATE TABLE fin.GstReturnChange
(
    ChangeId      INT IDENTITY  NOT NULL,
    FiledId       INT           NOT NULL,
    VoucherId     INT           NOT NULL,
    CompanyId     INT           NOT NULL,
    ProjectId     INT           NOT NULL CONSTRAINT DF_fin_GstReturnChange_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId    INT           NOT NULL,
    What          TINYINT       NOT NULL,             -- 1 added later, 2 changed, 3 no longer in the return
    IsGone        BIT           NOT NULL,             -- 1 = the document is not in the return any more
    VoucherTypeId SMALLINT      NOT NULL,
    VoucherNo     NVARCHAR(30)  NOT NULL,
    VoucherDate   DATE          NOT NULL,
    PartyName     NVARCHAR(200) NULL,
    PartyGstin    VARCHAR(15)   NULL,
    Taxable       DECIMAL(18,2) NOT NULL,             -- the document as reported
    Igst          DECIMAL(18,2) NOT NULL,
    Cgst          DECIMAL(18,2) NOT NULL,
    Sgst          DECIMAL(18,2) NOT NULL,
    Cess          DECIMAL(18,2) NOT NULL,
    Detail        NVARCHAR(MAX) NOT NULL,
    DiffTaxable   DECIMAL(18,2) NOT NULL,             -- the difference that was reported
    DiffTax       DECIMAL(18,2) NOT NULL,
    Text          NVARCHAR(400) NOT NULL,             -- what changed, in words
    ReportedYm    INT           NOT NULL,             -- yyyymm of the return it was reported in
    Note          NVARCHAR(200) NULL,
    ReportedBy    INT           NOT NULL,
    ReportedAt    DATETIME2(0)  NOT NULL,
    UndoneBy      INT           NULL,
    UndoneAt      DATETIME2(0)  NULL,
    CONSTRAINT PK_fin_GstReturnChange PRIMARY KEY (ChangeId),
    CONSTRAINT FK_fin_GstReturnChange_Filed FOREIGN KEY (FiledId) REFERENCES fin.GstReturnFiled (FiledId),
    CONSTRAINT CK_fin_GstReturnChange_What CHECK (What IN (1, 2, 3))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_GstReturnChange_Filed' AND object_id = OBJECT_ID('fin.GstReturnChange'))
    CREATE INDEX IX_fin_GstReturnChange_Filed ON fin.GstReturnChange (FiledId, VoucherId, ChangeId) WHERE UndoneAt IS NULL;
GO

/* -----------------------------------------------------------------------------
   2. The filed returns of a GSTIN that fall between two dates.
      Touched 1: something was saved since that can change the return, so it is worth comparing.
      Result 2: the changes already reported.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_GstFiled_List
    @CompanyId INT,
    @Gstin     VARCHAR(15),
    @From      DATE,
    @To        DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT f.FiledId, CONVERT(INT, f.ReturnType) AS ReturnType, f.FromDate, f.ToDate, f.IsQuarter, f.FiledOn, f.Arn, f.Note, f.Documents, f.Taxable, f.Tax, f.Credit, f.Cash, f.MarkedAt, u.FullName AS MarkedByName,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM fin.Voucher v WHERE v.CompanyId = @CompanyId AND v.VoucherDate >= f.FromDate AND v.VoucherDate <= f.ToDate AND v.VoucherTypeId IN (1, 2, 7, 8, 15, 16)
                                  AND (v.CreatedAt >= f.MarkedAt OR v.ModifiedAt >= f.MarkedAt OR v.CancelledAt >= f.MarkedAt))
                       OR EXISTS (SELECT 1 FROM fin.GstReturnFiledDoc d JOIN fin.Voucher v ON v.VoucherId = d.VoucherId LEFT JOIN fin.Ledger l ON l.LedgerId = v.PartyLedgerId LEFT JOIN fin.GstShippingBill s ON s.VoucherId = v.VoucherId
                                  WHERE d.FiledId = f.FiledId AND (v.ModifiedAt >= f.MarkedAt OR v.CancelledAt >= f.MarkedAt OR l.ModifiedAt >= f.MarkedAt OR s.ModifiedAt >= f.MarkedAt))
                       OR EXISTS (SELECT 1 FROM fin.GstReturnFiledDoc d JOIN fin.VoucherItem x ON x.VoucherId = d.VoucherId JOIN fin.Item i ON i.ItemId = x.ItemId WHERE d.FiledId = f.FiledId AND i.ModifiedAt >= f.MarkedAt)
                       OR EXISTS (SELECT 1 FROM fin.GstReturnChange c WHERE c.FiledId = f.FiledId AND c.UndoneAt IS NULL)
                     THEN 1 ELSE 0 END AS BIT) AS Touched
    FROM fin.GstReturnFiled f
    LEFT JOIN dbo.Users u ON u.UserId = f.MarkedBy
    WHERE f.CompanyId = @CompanyId AND f.Gstin = @Gstin AND f.UndoneAt IS NULL AND f.FromDate <= @To AND f.ToDate >= @From
    ORDER BY f.FromDate, f.ReturnType;

    SELECT c.ChangeId, c.FiledId, CONVERT(INT, f.ReturnType) AS ReturnType, f.FromDate, f.ToDate, f.IsQuarter, c.VoucherId, c.LocationId, l.LocationName AS BranchName, CONVERT(INT, c.What) AS What, c.IsGone, CONVERT(INT, c.VoucherTypeId) AS VoucherTypeId,
           t.TransferId, CAST(CASE WHEN c.VoucherTypeId IN (2, 8) OR t.Received = 1 THEN 1 ELSE 0 END AS BIT) AS Purchase, c.VoucherNo, c.VoucherDate, c.PartyName, c.DiffTaxable, c.DiffTax, c.Text, c.ReportedYm, c.Note, c.ReportedAt, u.FullName AS ReportedByName,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM fin.GstReturnChange n WHERE n.FiledId = c.FiledId AND n.VoucherId = c.VoucherId AND n.ChangeId > c.ChangeId AND n.UndoneAt IS NULL) THEN 0 ELSE 1 END AS BIT) AS IsLast
    FROM fin.GstReturnChange c
    JOIN fin.GstReturnFiled f ON f.FiledId = c.FiledId
    LEFT JOIN dbo.Locations l ON l.LocationId = c.LocationId
    LEFT JOIN dbo.Users u ON u.UserId = c.ReportedBy
    LEFT JOIN fin.BranchTransferReceipt br ON br.VoucherId = c.VoucherId
    OUTER APPLY (SELECT CASE c.VoucherTypeId WHEN 15 THEN c.VoucherId ELSE br.TransferId END AS TransferId, CASE WHEN br.Kind = 1 THEN 1 ELSE 0 END AS Received) t
    WHERE f.CompanyId = @CompanyId AND f.Gstin = @Gstin AND f.UndoneAt IS NULL AND c.UndoneAt IS NULL AND f.FromDate <= @To AND f.ToDate >= @From
    ORDER BY c.ReportedAt DESC, c.ChangeId DESC;
END
GO

/* The documents of a filed return: as filed, or as last reported. IsGone 1 = reported as no longer in the return. */
CREATE OR ALTER PROCEDURE fin.sp_GstFiled_Docs
    @CompanyId INT,
    @FiledId   INT
AS
BEGIN
    SET NOCOUNT ON;
    ;WITH c AS (SELECT c.*, ROW_NUMBER() OVER (PARTITION BY c.VoucherId ORDER BY c.ChangeId DESC) AS Rn FROM fin.GstReturnChange c WHERE c.CompanyId = @CompanyId AND c.FiledId = @FiledId AND c.UndoneAt IS NULL)
    SELECT d.VoucherId, d.LocationId, CONVERT(INT, d.VoucherTypeId) AS VoucherTypeId, d.VoucherNo, d.VoucherDate, d.PartyName, d.PartyGstin, d.Taxable, d.Igst, d.Cgst, d.Sgst, d.Cess, d.Detail, CAST(0 AS BIT) AS IsGone
    FROM fin.GstReturnFiledDoc d WHERE d.CompanyId = @CompanyId AND d.FiledId = @FiledId AND NOT EXISTS (SELECT 1 FROM c WHERE c.VoucherId = d.VoucherId)
    UNION ALL
    SELECT c.VoucherId, c.LocationId, CONVERT(INT, c.VoucherTypeId), c.VoucherNo, c.VoucherDate, c.PartyName, c.PartyGstin, c.Taxable, c.Igst, c.Cgst, c.Sgst, c.Cess, c.Detail, c.IsGone FROM c WHERE c.Rn = 1;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_GstFiled_Who
    @CompanyId INT,
    @Ids       NVARCHAR(MAX)
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.VoucherDate, CONVERT(INT, v.Status) AS Status, l.LocationName AS BranchName, u.FullName AS ByName,
           CASE WHEN v.Status = 3 THEN v.CancelledAt ELSE ISNULL(v.ModifiedAt, v.CreatedAt) END AS At,
           CASE v.VoucherTypeId WHEN 15 THEN v.VoucherId WHEN 16 THEN r.TransferId END AS TransferId
    FROM (SELECT DISTINCT CONVERT(INT, value) AS VoucherId FROM OPENJSON(@Ids)) i
    JOIN fin.Voucher v ON v.VoucherId = i.VoucherId AND v.CompanyId = @CompanyId
    LEFT JOIN dbo.Locations l ON l.LocationId = v.LocationId
    LEFT JOIN fin.BranchTransferReceipt r ON r.VoucherId = v.VoucherId
    LEFT JOIN dbo.Users u ON u.UserId = CASE WHEN v.Status = 3 THEN v.CancelledBy ELSE ISNULL(v.ModifiedBy, v.CreatedBy) END;
END
GO

/* -----------------------------------------------------------------------------
   3. Mark and undo. Who may do it (every branch of the GSTIN) is checked by the API before the return is read.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_GstFiled_Mark
    @CompanyId  INT,
    @Gstin      VARCHAR(15),
    @ReturnType TINYINT,
    @From       DATE,
    @To         DATE,
    @IsQuarter  BIT,
    @FiledOn    DATE,
    @Arn        VARCHAR(20) = NULL,
    @Note       NVARCHAR(200) = NULL,
    @Taxable    DECIMAL(18,2),
    @Tax        DECIMAL(18,2),
    @Credit     DECIMAL(18,2) = NULL,
    @Cash       DECIMAL(18,2) = NULL,
    @ReadAt     DATETIME2(0),               -- when the return was read: what is saved after it counts as a change
    @Docs       NVARCHAR(MAX),
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    IF EXISTS (SELECT 1 FROM fin.GstReturnFiled WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId AND Gstin = @Gstin AND ReturnType = @ReturnType AND UndoneAt IS NULL AND FromDate <= @To AND ToDate >= @From)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'This period, or a part of it, is already marked as filed.' AS Message, 0 AS Id;
        RETURN;
    END
    INSERT INTO fin.GstReturnFiled (CompanyId, Gstin, ReturnType, FromDate, ToDate, IsQuarter, FiledOn, Arn, Note, Documents, Taxable, Tax, Credit, Cash, MarkedBy, MarkedAt)
    VALUES (@CompanyId, @Gstin, @ReturnType, @From, @To, @IsQuarter, @FiledOn, @Arn, @Note, (SELECT COUNT(*) FROM OPENJSON(@Docs)), @Taxable, @Tax, @Credit, @Cash, @UserId, @ReadAt);
    DECLARE @id INT = SCOPE_IDENTITY();
    INSERT INTO fin.GstReturnFiledDoc (FiledId, VoucherId, CompanyId, LocationId, VoucherTypeId, VoucherNo, VoucherDate, PartyName, PartyGstin, Taxable, Igst, Cgst, Sgst, Cess, Detail)
    SELECT @id, j.VoucherId, @CompanyId, j.LocationId, j.VoucherTypeId, j.VoucherNo, j.VoucherDate, j.PartyName, j.PartyGstin, j.Taxable, j.Igst, j.Cgst, j.Sgst, j.Cess, j.Detail
    FROM OPENJSON(@Docs) WITH (VoucherId INT, LocationId INT, VoucherTypeId SMALLINT, VoucherNo NVARCHAR(30), VoucherDate DATE, PartyName NVARCHAR(200), PartyGstin VARCHAR(15), Taxable DECIMAL(18,2),
                               Igst DECIMAL(18,2), Cgst DECIMAL(18,2), Sgst DECIMAL(18,2), Cess DECIMAL(18,2), Detail NVARCHAR(MAX)) j;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @id AS Id;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_GstFiled_Undo
    @CompanyId INT,
    @Gstin     VARCHAR(15),
    @FiledId   INT,
    @Reason    NVARCHAR(300),
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE fin.GstReturnFiled SET UndoneBy = @UserId, UndoneAt = DATEADD(MINUTE, 330, GETUTCDATE()), UndoReason = @Reason
    WHERE FiledId = @FiledId AND CompanyId = @CompanyId AND Gstin = @Gstin AND UndoneAt IS NULL;
    IF @@ROWCOUNT = 0 SELECT CAST(0 AS BIT) AS Success, N'The return is not marked as filed any more. Load the page again.' AS Message, 0 AS Id;
    ELSE SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @FiledId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   4. A change was reported in a later return: the document as it is now is the one to compare with from here on.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_GstFiled_Report
    @CompanyId  INT,
    @Gstin      VARCHAR(15),
    @Rows       NVARCHAR(MAX),
    @ReportedYm INT,
    @Note       NVARCHAR(200) = NULL,
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    INSERT INTO fin.GstReturnChange (FiledId, VoucherId, CompanyId, LocationId, What, IsGone, VoucherTypeId, VoucherNo, VoucherDate, PartyName, PartyGstin, Taxable, Igst, Cgst, Sgst, Cess, Detail, DiffTaxable, DiffTax, Text, ReportedYm, Note, ReportedBy, ReportedAt)
    SELECT f.FiledId, j.VoucherId, @CompanyId, j.LocationId, j.What, j.IsGone, j.VoucherTypeId, j.VoucherNo, j.VoucherDate, j.PartyName, j.PartyGstin, j.Taxable, j.Igst, j.Cgst, j.Sgst, j.Cess, j.Detail, j.DiffTaxable, j.DiffTax, j.Text,
           @ReportedYm, @Note, @UserId, DATEADD(MINUTE, 330, GETUTCDATE())
    FROM OPENJSON(@Rows) WITH (FiledId INT, VoucherId INT, LocationId INT, What TINYINT, IsGone BIT, VoucherTypeId SMALLINT, VoucherNo NVARCHAR(30), VoucherDate DATE, PartyName NVARCHAR(200), PartyGstin VARCHAR(15),
                               Taxable DECIMAL(18,2), Igst DECIMAL(18,2), Cgst DECIMAL(18,2), Sgst DECIMAL(18,2), Cess DECIMAL(18,2), Detail NVARCHAR(MAX), DiffTaxable DECIMAL(18,2), DiffTax DECIMAL(18,2), Text NVARCHAR(400)) j
    JOIN fin.GstReturnFiled f ON f.FiledId = j.FiledId AND f.CompanyId = @CompanyId AND f.Gstin = @Gstin AND f.UndoneAt IS NULL;
    IF @@ROWCOUNT = 0 SELECT CAST(0 AS BIT) AS Success, N'The return is not marked as filed any more. Load the page again.' AS Message, 0 AS Id;
    ELSE SELECT CAST(1 AS BIT) AS Success, N'' AS Message, 1 AS Id;
END
GO

/* only the last one of a document can be taken away: a later one was compared with it */
CREATE OR ALTER PROCEDURE fin.sp_GstFiled_ReportUndo
    @CompanyId INT,
    @Gstin     VARCHAR(15),
    @Ids       NVARCHAR(MAX),
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE c SET UndoneBy = @UserId, UndoneAt = DATEADD(MINUTE, 330, GETUTCDATE())
    FROM fin.GstReturnChange c
    JOIN fin.GstReturnFiled f ON f.FiledId = c.FiledId AND f.CompanyId = @CompanyId AND f.Gstin = @Gstin AND f.UndoneAt IS NULL
    WHERE c.ChangeId IN (SELECT CONVERT(INT, value) FROM OPENJSON(@Ids)) AND c.UndoneAt IS NULL
      AND NOT EXISTS (SELECT 1 FROM fin.GstReturnChange n WHERE n.FiledId = c.FiledId AND n.VoucherId = c.VoucherId AND n.ChangeId > c.ChangeId AND n.UndoneAt IS NULL);
    IF @@ROWCOUNT = 0 SELECT CAST(0 AS BIT) AS Success, N'The document was reported again after that. Take the last one away first.' AS Message, 0 AS Id;
    ELSE SELECT CAST(1 AS BIT) AS Success, N'' AS Message, 1 AS Id;
END
GO

/* -----------------------------------------------------------------------------
   5. The question on the voucher pages: which filed returns have the day the document has, or the day it would get.
      A purchase and goods received are only in GSTR-3B. @Date NULL = the day stays, or the document is cancelled.
      Goods sent on a delivery challan (between branches of one GSTIN) are in no return.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_GstFiled_Ask
    @CompanyId  INT,
    @LocationId INT,
    @VoucherId  INT = NULL,
    @Date       DATE = NULL,
    @Inward     BIT = 0,
    @TransferId INT = NULL,                 -- the branch transfer whose goods are received or taken back
    @ToLocationId INT = NULL                -- a branch transfer to this branch
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @old DATE, @no NVARCHAR(30), @gstin VARCHAR(15);
    SELECT @old = CASE WHEN v.Status = 3 THEN NULL ELSE v.VoucherDate END, @no = v.VoucherNo, @gstin = NULLIF(RTRIM(g.BranchGstin), '')
    FROM fin.Voucher v LEFT JOIN fin.VoucherGstInfo g ON g.VoucherId = v.VoucherId
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId;
    SELECT @TransferId = ISNULL(@TransferId, CASE v.VoucherTypeId WHEN 15 THEN v.VoucherId WHEN 16 THEN r.TransferId END), @Inward = CASE WHEN v.VoucherTypeId IN (2, 8) OR r.Kind = 1 THEN 1 ELSE @Inward END
    FROM fin.Voucher v LEFT JOIN fin.BranchTransferReceipt r ON r.VoucherId = v.VoucherId
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;
    DECLARE @none BIT = CASE WHEN EXISTS (SELECT 1 FROM fin.BranchTransfer t WHERE t.VoucherId = @TransferId AND t.CompanyId = @CompanyId AND t.Document = 1)
                               OR EXISTS (SELECT 1 FROM dbo.Locations a JOIN dbo.Locations b ON b.LocationId = @ToLocationId AND b.CompanyId = a.CompanyId WHERE a.LocationId = @LocationId AND a.CompanyId = @CompanyId AND ISNULL(RTRIM(a.GSTIN), '') = ISNULL(RTRIM(b.GSTIN), ''))
                             THEN 1 ELSE 0 END;
    SELECT @gstin = ISNULL(@gstin, NULLIF(RTRIM(GSTIN), '')) FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId;
    SELECT CONVERT(INT, f.ReturnType) AS ReturnType, f.FromDate, f.ToDate, f.IsQuarter, @no AS VoucherNo, @old AS VoucherDate
    FROM fin.GstReturnFiled f
    WHERE f.CompanyId = @CompanyId AND f.Gstin = @gstin AND f.UndoneAt IS NULL AND @none = 0 AND (f.ReturnType = 3 OR ISNULL(@Inward, 0) = 0)
      AND ((@old >= f.FromDate AND @old <= f.ToDate) OR (@Date >= f.FromDate AND @Date <= f.ToDate))
    ORDER BY f.FromDate, f.ReturnType;
END
GO

/* -----------------------------------------------------------------------------
   6. The Audit Trail (script 107's) names a filed return; everything else of it stays as it is
   ----------------------------------------------------------------------------- */
DECLARE @sql NVARCHAR(MAX) = OBJECT_DEFINITION(OBJECT_ID(N'fin.sp_MasterAudit_Search')), @old NVARCHAR(60) = N'WHEN ''PriceList''', @at INT;
IF @sql IS NULL THROW 51000, N'fin.sp_MasterAudit_Search is missing: run the earlier Finance scripts first.', 1;
IF CHARINDEX(N'''GstReturn''', @sql) = 0
BEGIN
    SET @at = CHARINDEX(@old, @sql);
    IF @at = 0 OR CHARINDEX(@old, @sql, @at + 1) > 0 THROW 51000, N'fin.sp_MasterAudit_Search is not as expected; it was not changed.', 1;
    SET @sql = STUFF(@sql, @at, 0, N'WHEN ''GstReturn''     THEN (SELECT CASE f.ReturnType WHEN 1 THEN N''GSTR-1 '' ELSE N''GSTR-3B '' END + CASE f.IsQuarter WHEN 1 THEN CONVERT(NCHAR(7), f.FromDate, 120) + N'' to '' ELSE N'''' END + CONVERT(NCHAR(7), f.ToDate, 120) + N'' '' + f.Gstin
                                              FROM fin.GstReturnFiled f WHERE f.FiledId = m.EntityId AND f.CompanyId = m.CompanyId)
                   ');
    SET @at = CHARINDEX(N'PROCEDURE fin.sp_MasterAudit_Search', @sql);
    SET @sql = N'CREATE OR ALTER ' + SUBSTRING(@sql, @at, LEN(@sql));
    EXEC sys.sp_executesql @sql;
END
GO

PRINT 'Finance Filed Returns is ready. Tick it in Users & Roles after MainDB 140.';
GO
SET NOEXEC OFF;
GO
