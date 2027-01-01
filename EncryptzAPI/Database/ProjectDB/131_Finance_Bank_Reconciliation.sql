/* =============================================================================
   131_Finance_Bank_Reconciliation.sql   (Finance page 56: Bank Reconciliation and its Statement templates)

   A bank account in the books beside the statement of the bank: the day each entry was cleared, the imported
   statement, and which line of it is which voucher. No voucher, posting or balance is changed.

   ADDS
     fin.BankTemplate, fin.BankAccountTemplate   how the statement file of a bank is read; which account uses which
     fin.BankStatement, fin.BankStatementLine    an imported file and its lines
     fin.BankMatch, fin.BankMatchEntry           an entry (or several) cleared on a day, by a line of the statement or by a typed date
     fin.BankOldEntry                            a cheque from before the books that the bank had not cleared yet
     fin.fn_BankEntries                          the entries of a bank account, as they are now
     fin.sp_BankRec_Banks / _Read / _Cleared     the accounts; what is open; what is cleared
     fin.sp_BankRec_Lines / _Import / _TakeBack  imported lines of some days; saves a file; takes an import back
     fin.sp_BankRec_Save / _Undo                 saves matches; takes one away
     fin.sp_BankRec_OldSave / _OldRemove         an entry from before the books
     fin.sp_BankTemplate_List / _Save / _Remove  the templates
   CHANGES
     fin.sp_MasterAudit_Search   the Audit Trail names the account and the template (nothing else of it changes)

   A match keeps the figures of its entries (side, amount, cheque number). When a voucher is changed or cancelled later
   the match no longer holds, and the entry is open again: no voucher procedure had to change for it.

   Runs AFTER 130. Run in EACH tenant database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in Users & Roles (MainDB 143).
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
ELSE IF OBJECT_ID('fin.VoucherLedgerEntry') IS NULL OR OBJECT_ID('fin.Posting') IS NULL OR OBJECT_ID('fin.sp_MasterAudit_Search') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run them up to 130 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. What is kept
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.BankTemplate') IS NULL
CREATE TABLE fin.BankTemplate
(
    TemplateId INT IDENTITY  NOT NULL,
    CompanyId  INT           NOT NULL,
    ProjectId  INT           NOT NULL CONSTRAINT DF_fin_BankTemplate_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    Name       NVARCHAR(60)  NOT NULL,
    DateOrder  TINYINT       NOT NULL,               -- 1 day-month-year, 2 month-day-year, 3 year-month-day
    AmountKind TINYINT       NOT NULL,               -- 1 withdrawn and deposited apart, 2 one amount with Dr / Cr, 3 one amount, minus is withdrawn
    ColDate    NVARCHAR(100) NOT NULL,               -- the titles of the columns in the file
    ColText    NVARCHAR(100) NOT NULL,
    ColRef     NVARCHAR(100) NULL,
    ColOut     NVARCHAR(100) NULL,
    ColIn      NVARCHAR(100) NULL,
    ColAmount  NVARCHAR(100) NULL,
    ColSide    NVARCHAR(100) NULL,
    ColBalance NVARCHAR(100) NULL,
    CreatedBy  INT           NOT NULL,
    CreatedAt  DATETIME2(0)  NOT NULL,
    ModifiedBy INT           NULL,
    ModifiedAt DATETIME2(0)  NULL,
    RemovedBy  INT           NULL,
    RemovedAt  DATETIME2(0)  NULL,
    CONSTRAINT PK_fin_BankTemplate PRIMARY KEY (TemplateId),
    CONSTRAINT CK_fin_BankTemplate_DateOrder CHECK (DateOrder BETWEEN 1 AND 3),
    CONSTRAINT CK_fin_BankTemplate_AmountKind CHECK (AmountKind BETWEEN 1 AND 3)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_BankTemplate_Name' AND object_id = OBJECT_ID('fin.BankTemplate'))
    CREATE UNIQUE INDEX UX_fin_BankTemplate_Name ON fin.BankTemplate (CompanyId, Name) WHERE RemovedAt IS NULL;
GO
IF OBJECT_ID('fin.BankAccountTemplate') IS NULL
CREATE TABLE fin.BankAccountTemplate
(
    LedgerId   INT NOT NULL,
    CompanyId  INT NOT NULL,
    ProjectId  INT NOT NULL CONSTRAINT DF_fin_BankAccountTemplate_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    TemplateId INT NOT NULL,
    CONSTRAINT PK_fin_BankAccountTemplate PRIMARY KEY (LedgerId),
    CONSTRAINT FK_fin_BankAccountTemplate_Template FOREIGN KEY (TemplateId) REFERENCES fin.BankTemplate (TemplateId)
);
GO
IF OBJECT_ID('fin.BankStatement') IS NULL
CREATE TABLE fin.BankStatement
(
    StatementId INT IDENTITY  NOT NULL,
    CompanyId   INT           NOT NULL,
    ProjectId   INT           NOT NULL CONSTRAINT DF_fin_BankStatement_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LedgerId    INT           NOT NULL,
    FileName    NVARCHAR(200) NOT NULL,
    FromDate    DATE          NOT NULL,
    ToDate      DATE          NOT NULL,
    Lines       INT           NOT NULL,               -- saved; lines that were imported before are not
    Skipped     INT           NOT NULL,
    ImportedBy  INT           NOT NULL,
    ImportedAt  DATETIME2(0)  NOT NULL,
    RemovedBy   INT           NULL,
    RemovedAt   DATETIME2(0)  NULL,
    CONSTRAINT PK_fin_BankStatement PRIMARY KEY (StatementId)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_BankStatement_Ledger' AND object_id = OBJECT_ID('fin.BankStatement'))
    CREATE INDEX IX_fin_BankStatement_Ledger ON fin.BankStatement (CompanyId, LedgerId) WHERE RemovedAt IS NULL;
GO
IF OBJECT_ID('fin.BankStatementLine') IS NULL
CREATE TABLE fin.BankStatementLine
(
    LineId      INT IDENTITY  NOT NULL,
    StatementId INT           NOT NULL,
    CompanyId   INT           NOT NULL,
    ProjectId   INT           NOT NULL CONSTRAINT DF_fin_BankStatementLine_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LedgerId    INT           NOT NULL,
    LineNum     INT           NOT NULL,               -- the order in the file, oldest first
    LineDate    DATE          NOT NULL,
    Text        NVARCHAR(400) NOT NULL,
    RefNo       NVARCHAR(60)  NULL,
    Withdrawn   DECIMAL(18,2) NOT NULL,
    Deposited   DECIMAL(18,2) NOT NULL,
    Balance     DECIMAL(18,2) NULL,                   -- minus = overdrawn
    CONSTRAINT PK_fin_BankStatementLine PRIMARY KEY (LineId),
    CONSTRAINT FK_fin_BankStatementLine_Statement FOREIGN KEY (StatementId) REFERENCES fin.BankStatement (StatementId),
    CONSTRAINT CK_fin_BankStatementLine_Side CHECK ((Withdrawn > 0 AND Deposited = 0) OR (Withdrawn = 0 AND Deposited > 0))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_BankStatementLine_Ledger' AND object_id = OBJECT_ID('fin.BankStatementLine'))
    CREATE INDEX IX_fin_BankStatementLine_Ledger ON fin.BankStatementLine (CompanyId, LedgerId, LineDate, StatementId, LineNum) INCLUDE (Withdrawn, Deposited, Balance);
GO
IF OBJECT_ID('fin.BankOldEntry') IS NULL
CREATE TABLE fin.BankOldEntry
(
    OldEntryId INT IDENTITY  NOT NULL,
    CompanyId  INT           NOT NULL,
    ProjectId  INT           NOT NULL CONSTRAINT DF_fin_BankOldEntry_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LedgerId   INT           NOT NULL,
    EntryDate  DATE          NOT NULL,
    DrCr       CHAR(1)       NOT NULL,                -- C paid, D received
    Party      NVARCHAR(150) NOT NULL,
    RefNo      NVARCHAR(30)  NULL,
    Amount     DECIMAL(18,2) NOT NULL,
    CreatedBy  INT           NOT NULL,
    CreatedAt  DATETIME2(0)  NOT NULL,
    RemovedBy  INT           NULL,
    RemovedAt  DATETIME2(0)  NULL,
    CONSTRAINT PK_fin_BankOldEntry PRIMARY KEY (OldEntryId),
    CONSTRAINT CK_fin_BankOldEntry_DrCr CHECK (DrCr IN ('D', 'C')),
    CONSTRAINT CK_fin_BankOldEntry_Amount CHECK (Amount > 0)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_BankOldEntry_Ledger' AND object_id = OBJECT_ID('fin.BankOldEntry'))
    CREATE INDEX IX_fin_BankOldEntry_Ledger ON fin.BankOldEntry (CompanyId, LedgerId) WHERE RemovedAt IS NULL;
GO
IF OBJECT_ID('fin.BankMatch') IS NULL
CREATE TABLE fin.BankMatch
(
    MatchId   INT IDENTITY NOT NULL,
    CompanyId INT          NOT NULL,
    ProjectId INT          NOT NULL CONSTRAINT DF_fin_BankMatch_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LedgerId  INT          NOT NULL,
    ClearDate DATE         NOT NULL,                  -- the day the bank cleared it
    LineId    INT          NULL,                      -- the line of the statement; NULL = the date was typed
    How       TINYINT      NOT NULL,                  -- 1 date typed, 2 by cheque number or UTR and amount, 3 said to be the same, 4 chosen by hand, 5 older entries together
    MadeBy    INT          NOT NULL,
    MadeAt    DATETIME2(0) NOT NULL,
    UndoneBy  INT          NULL,
    UndoneAt  DATETIME2(0) NULL,
    CONSTRAINT PK_fin_BankMatch PRIMARY KEY (MatchId),
    CONSTRAINT FK_fin_BankMatch_Line FOREIGN KEY (LineId) REFERENCES fin.BankStatementLine (LineId),
    CONSTRAINT CK_fin_BankMatch_How CHECK (How BETWEEN 1 AND 5)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_BankMatch_Ledger' AND object_id = OBJECT_ID('fin.BankMatch'))
    CREATE INDEX IX_fin_BankMatch_Ledger ON fin.BankMatch (CompanyId, LedgerId, ClearDate) INCLUDE (LineId, How, UndoneAt);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_BankMatch_Line' AND object_id = OBJECT_ID('fin.BankMatch'))
    CREATE UNIQUE INDEX UX_fin_BankMatch_Line ON fin.BankMatch (LineId) WHERE LineId IS NOT NULL AND UndoneAt IS NULL;
GO
IF OBJECT_ID('fin.BankMatchEntry') IS NULL
CREATE TABLE fin.BankMatchEntry
(
    MatchEntryId INT IDENTITY  NOT NULL,
    MatchId      INT           NOT NULL,
    CompanyId    INT           NOT NULL,
    ProjectId    INT           NOT NULL CONSTRAINT DF_fin_BankMatchEntry_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    VoucherId    INT           NOT NULL,              -- 0 = an entry from before the books
    OldEntryId   INT           NOT NULL,              -- 0 = a voucher
    DrCr         CHAR(1)       NOT NULL,
    Amount       DECIMAL(18,2) NOT NULL,              -- the figures when it was cleared: the match holds only while they stay the same
    RefNo        NVARCHAR(30)  NOT NULL,
    Nth          INT           NOT NULL,              -- the first, second … line of the voucher with these same figures
    CONSTRAINT PK_fin_BankMatchEntry PRIMARY KEY (MatchEntryId),
    CONSTRAINT FK_fin_BankMatchEntry_Match FOREIGN KEY (MatchId) REFERENCES fin.BankMatch (MatchId),
    CONSTRAINT CK_fin_BankMatchEntry_Of CHECK ((VoucherId > 0 AND OldEntryId = 0) OR (VoucherId = 0 AND OldEntryId > 0))
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_BankMatchEntry_Match' AND object_id = OBJECT_ID('fin.BankMatchEntry'))
    CREATE INDEX IX_fin_BankMatchEntry_Match ON fin.BankMatchEntry (MatchId) INCLUDE (VoucherId, OldEntryId, DrCr, Amount, RefNo, Nth);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_BankMatchEntry_Voucher' AND object_id = OBJECT_ID('fin.BankMatchEntry'))
    CREATE INDEX IX_fin_BankMatchEntry_Voucher ON fin.BankMatchEntry (CompanyId, VoucherId, OldEntryId);
GO

/* -----------------------------------------------------------------------------
   2. The entries of a bank account as they are now, of every branch. The postings are the books; the cheque number is
      on the line of the voucher: the nth posting of an amount is the nth line of that amount.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_BankEntries (@CompanyId INT, @LedgerId INT)
RETURNS TABLE
AS RETURN
    SELECT x.VoucherId, x.OldEntryId, x.EntryDate, x.LocationId, x.DrCr, x.Amount, x.RefNo, x.RefType, x.RefDate,
           CONVERT(INT, ROW_NUMBER() OVER (PARTITION BY x.VoucherId, x.OldEntryId, x.DrCr, x.Amount, x.RefNo ORDER BY x.Sort)) AS Nth
    FROM (
        SELECT p.VoucherId, 0 AS OldEntryId, p.PostDate AS EntryDate, p.LocationId, p.DrCr, p.Amount, ISNULL(e.InstrumentNo, N'') AS RefNo, e.InstrumentType AS RefType, e.InstrumentDate AS RefDate, p.PostingId AS Sort
        FROM (SELECT q.VoucherId, q.PostDate, q.LocationId, q.PostingId, CASE WHEN q.Debit <> 0 THEN 'D' ELSE 'C' END AS DrCr, CASE WHEN q.Debit <> 0 THEN q.Debit ELSE q.Credit END AS Amount,
                     ROW_NUMBER() OVER (PARTITION BY q.VoucherId, q.Debit, q.Credit ORDER BY q.PostingId) AS N
              FROM fin.Posting q WHERE q.CompanyId = @CompanyId AND q.LedgerId = @LedgerId AND (q.Debit <> 0 OR q.Credit <> 0)) p
        LEFT JOIN (SELECT l.VoucherId, l.DrCr, l.Amount, l.InstrumentNo, l.InstrumentType, l.InstrumentDate, ROW_NUMBER() OVER (PARTITION BY l.VoucherId, l.DrCr, l.Amount ORDER BY l.LineNum, l.EntryId) AS N
                   FROM fin.VoucherLedgerEntry l WHERE l.CompanyId = @CompanyId AND l.LedgerId = @LedgerId) e
               ON e.VoucherId = p.VoucherId AND e.DrCr = p.DrCr AND e.Amount = p.Amount AND e.N = p.N
        UNION ALL
        SELECT 0, o.OldEntryId, o.EntryDate, NULL, o.DrCr, o.Amount, ISNULL(o.RefNo, N''), NULL, NULL, o.OldEntryId
        FROM fin.BankOldEntry o WHERE o.CompanyId = @CompanyId AND o.LedgerId = @LedgerId AND o.RemovedAt IS NULL) x;
GO

/* The bank accounts, with the branches they are used in that this person cannot open. */
CREATE OR ALTER PROCEDURE fin.sp_BankRec_Banks
    @CompanyId  INT,
    @MainUserId INT,
    @IsAdmin    BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LedgerId, l.Name, l.BankName, l.AccountNo, l.IsActive, t.TemplateId,
           STUFF((SELECT N', ' + c.LocationName FROM dbo.Locations c
                  WHERE c.CompanyId = @CompanyId AND ISNULL(@IsAdmin, 0) = 0
                    AND (EXISTS (SELECT 1 FROM fin.LedgerMonthBalance b WHERE b.CompanyId = @CompanyId AND b.LedgerId = l.LedgerId AND b.LocationId = c.LocationId)
                         OR EXISTS (SELECT 1 FROM fin.LedgerOpening o WHERE o.CompanyId = @CompanyId AND o.LedgerId = l.LedgerId AND o.LocationId = c.LocationId AND o.Amount <> 0))
                    AND NOT EXISTS (SELECT 1 FROM dbo.UserLocationAccess a WHERE a.MainUserId = @MainUserId AND a.LocationId = c.LocationId)
                  ORDER BY c.LocationId FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, N'') AS Closed
    FROM fin.Ledger l
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId AND g.CompanyId = @CompanyId AND g.LedgerKind = 2
    LEFT JOIN fin.BankAccountTemplate t ON t.LedgerId = l.LedgerId AND t.CompanyId = @CompanyId
    WHERE l.CompanyId = @CompanyId
      AND (l.IsActive = 1 OR EXISTS (SELECT 1 FROM fin.LedgerMonthBalance b WHERE b.CompanyId = @CompanyId AND b.LedgerId = l.LedgerId))
    ORDER BY l.IsActive DESC, l.Name;
END
GO

/* What a person has to see on a day. Who may see the account is checked by the API before.
   Result 1  the balance of the books on @To, the statement on @To, and the first day of the books
          2  the entries that matter: open; or on the other side of @To than their clear date; and, when lines are open, the
             entries with a typed date (a line may turn out to be theirs)
          3  the lines of the statement that are open
          4  pairs of a line and an entry that a person took apart: they are not matched again by themselves
          5  the matches that no longer hold: a voucher in them was changed or cancelled */
CREATE OR ALTER PROCEDURE fin.sp_BankRec_Read
    @CompanyId INT,
    @LedgerId  INT,
    @To        DATE
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @start DATE = (SELECT TOP (1) StartDate FROM fin.FinancialYear WHERE CompanyId = @CompanyId ORDER BY IsBooksStartYear DESC, StartDate);

    SELECT * INTO #e FROM fin.fn_BankEntries(@CompanyId, @LedgerId) OPTION (RECOMPILE);      -- a plan kept from when the account was small takes minutes on a big one
    CREATE CLUSTERED INDEX IX ON #e (VoucherId, OldEntryId);

    SELECT m.MatchId, m.ClearDate, m.LineId, m.How INTO #m FROM fin.BankMatch m WHERE m.CompanyId = @CompanyId AND m.LedgerId = @LedgerId AND m.UndoneAt IS NULL;
    CREATE UNIQUE CLUSTERED INDEX IX ON #m (MatchId);
    SELECT DISTINCT m.MatchId INTO #void
    FROM #m m JOIN fin.BankMatchEntry x ON x.MatchId = m.MatchId
    LEFT JOIN #e e ON e.VoucherId = x.VoucherId AND e.OldEntryId = x.OldEntryId AND e.DrCr = x.DrCr AND e.Amount = x.Amount AND e.RefNo = x.RefNo AND e.Nth = x.Nth
    WHERE e.VoucherId IS NULL OPTION (RECOMPILE);
    DELETE m FROM #m m JOIN #void v ON v.MatchId = m.MatchId;

    -- 1
    SELECT @start AS BooksStart,
           ISNULL((SELECT SUM(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END) FROM fin.LedgerOpening o WHERE o.CompanyId = @CompanyId AND o.LedgerId = @LedgerId), 0)
         + ISNULL((SELECT SUM(CASE e.DrCr WHEN 'D' THEN e.Amount ELSE -e.Amount END) FROM #e e WHERE e.VoucherId > 0 AND e.EntryDate <= @To), 0) AS BookBalance,
           z.Balance AS BankBalance, z.LineDate AS BankDate, b.FirstLine, b.LastLine
    FROM (SELECT MIN(l.LineDate) AS FirstLine, MAX(l.LineDate) AS LastLine FROM fin.BankStatementLine l JOIN fin.BankStatement s ON s.StatementId = l.StatementId AND s.RemovedAt IS NULL
          WHERE l.CompanyId = @CompanyId AND l.LedgerId = @LedgerId) b
    OUTER APPLY (SELECT TOP (1) l.Balance, l.LineDate FROM fin.BankStatementLine l JOIN fin.BankStatement s ON s.StatementId = l.StatementId AND s.RemovedAt IS NULL
                 WHERE l.CompanyId = @CompanyId AND l.LedgerId = @LedgerId AND l.LineDate <= @To ORDER BY l.LineDate DESC, l.StatementId DESC, l.LineNum DESC) z;

    SELECT l.LineId, l.LineDate, l.Text, l.RefNo, l.Withdrawn, l.Deposited, l.StatementId, l.LineNum INTO #l
    FROM fin.BankStatementLine l JOIN fin.BankStatement s ON s.StatementId = l.StatementId AND s.RemovedAt IS NULL
    WHERE l.CompanyId = @CompanyId AND l.LedgerId = @LedgerId AND NOT EXISTS (SELECT 1 FROM #m m WHERE m.LineId = l.LineId);

    -- 2
    DECLARE @first DATE, @last DATE;
    SELECT @first = DATEADD(DAY, -120, MIN(LineDate)), @last = DATEADD(DAY, 60, MAX(LineDate)) FROM #l;
    SELECT e.*, m.MatchId, m.ClearDate, m.LineId, CONVERT(INT, m.How) AS How INTO #s
    FROM #e e
    LEFT JOIN (SELECT x.VoucherId, x.OldEntryId, x.DrCr, x.Amount, x.RefNo, x.Nth, m.MatchId, m.ClearDate, m.LineId, m.How FROM #m m JOIN fin.BankMatchEntry x ON x.MatchId = m.MatchId) m
           ON m.VoucherId = e.VoucherId AND m.OldEntryId = e.OldEntryId AND m.DrCr = e.DrCr AND m.Amount = e.Amount AND m.RefNo = e.RefNo AND m.Nth = e.Nth
    WHERE m.MatchId IS NULL OR (e.EntryDate <= @To AND m.ClearDate > @To) OR (e.EntryDate > @To AND m.ClearDate <= @To) OR (m.LineId IS NULL AND e.EntryDate >= @first AND e.EntryDate <= @last) OPTION (RECOMPILE);

    SELECT s.VoucherId, s.OldEntryId, s.EntryDate, s.LocationId, c.LocationName AS BranchName, CONVERT(INT, v.VoucherTypeId) AS VoucherTypeId, v.VoucherNo, v.Reference, s.DrCr, s.Amount, s.RefNo, CONVERT(INT, s.RefType) AS RefType, s.RefDate, s.Nth,
           COALESCE(o.Party, p.Name, y.Name) AS Party, s.MatchId, s.ClearDate, s.LineId, s.How
    FROM #s s
    LEFT JOIN fin.Voucher v ON v.VoucherId = s.VoucherId
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId AND p.LedgerId <> @LedgerId
    LEFT JOIN dbo.Locations c ON c.LocationId = s.LocationId
    LEFT JOIN fin.BankOldEntry o ON o.OldEntryId = s.OldEntryId
    OUTER APPLY (SELECT TOP (1) n.Name FROM fin.VoucherLedgerEntry q JOIN fin.Ledger n ON n.LedgerId = q.LedgerId
                 WHERE s.VoucherId > 0 AND q.VoucherId = s.VoucherId AND q.LedgerId <> @LedgerId ORDER BY CASE WHEN q.DrCr <> s.DrCr THEN 0 ELSE 1 END, q.Amount DESC, q.LineNum) y
    ORDER BY s.EntryDate, s.VoucherId, s.OldEntryId, s.Nth OPTION (RECOMPILE);

    -- 3
    SELECT LineId, LineDate, Text, RefNo, Withdrawn, Deposited FROM #l ORDER BY LineDate, StatementId, LineNum;

    -- 4
    SELECT m.LineId, x.VoucherId, x.OldEntryId, x.DrCr, x.Amount, x.RefNo, x.Nth
    FROM fin.BankMatch m JOIN #l l ON l.LineId = m.LineId JOIN fin.BankMatchEntry x ON x.MatchId = m.MatchId
    WHERE m.CompanyId = @CompanyId AND m.LedgerId = @LedgerId AND m.UndoneBy IS NOT NULL AND m.How <> 1;

    -- 5
    SELECT MatchId FROM #void;
END
GO

/* What is cleared, the latest first. */
CREATE OR ALTER PROCEDURE fin.sp_BankRec_Cleared
    @CompanyId INT,
    @LedgerId  INT,
    @To        DATE,
    @Find      NVARCHAR(100) = NULL,
    @Skip      INT = 0,
    @Take      INT = 200
AS
BEGIN
    SET NOCOUNT ON;
    SELECT * INTO #e FROM fin.fn_BankEntries(@CompanyId, @LedgerId) OPTION (RECOMPILE);
    CREATE CLUSTERED INDEX IX ON #e (VoucherId, OldEntryId);
    SELECT m.MatchId, m.ClearDate, m.LineId, m.How, m.MadeBy, m.MadeAt, e.VoucherId, e.OldEntryId, e.EntryDate, e.LocationId, e.RefType, x.DrCr, x.Amount, x.RefNo, x.Nth, x.MatchEntryId,
           MIN(CASE WHEN e.VoucherId IS NULL THEN 0 ELSE 1 END) OVER (PARTITION BY m.MatchId) AS Holds
    INTO #c
    FROM fin.BankMatch m JOIN fin.BankMatchEntry x ON x.MatchId = m.MatchId
    LEFT JOIN #e e ON e.VoucherId = x.VoucherId AND e.OldEntryId = x.OldEntryId AND e.DrCr = x.DrCr AND e.Amount = x.Amount AND e.RefNo = x.RefNo AND e.Nth = x.Nth
    WHERE m.CompanyId = @CompanyId AND m.LedgerId = @LedgerId AND m.UndoneAt IS NULL AND m.ClearDate <= @To OPTION (RECOMPILE);

    DECLARE @like NVARCHAR(220) = CASE WHEN NULLIF(LTRIM(RTRIM(@Find)), N'') IS NULL THEN NULL ELSE N'%' + REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(@Find)), N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%' END;
    SELECT c.MatchId, c.ClearDate, c.LineId, CONVERT(INT, c.How) AS How, u.FullName AS ByName, c.MadeAt, c.VoucherId, c.OldEntryId, c.EntryDate, c.LocationId, b.LocationName AS BranchName, CONVERT(INT, v.VoucherTypeId) AS VoucherTypeId, v.VoucherNo,
           c.DrCr, c.Amount, c.RefNo, CONVERT(INT, c.RefType) AS RefType, c.Nth, COALESCE(o.Party, p.Name, y.Name) AS Party, l.Text AS LineText, COUNT(*) OVER () AS Total
    FROM #c c
    LEFT JOIN fin.Voucher v ON v.VoucherId = c.VoucherId
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId AND p.LedgerId <> @LedgerId
    LEFT JOIN dbo.Locations b ON b.LocationId = c.LocationId
    LEFT JOIN fin.BankOldEntry o ON o.OldEntryId = c.OldEntryId
    LEFT JOIN fin.BankStatementLine l ON l.LineId = c.LineId
    LEFT JOIN dbo.Users u ON u.UserId = c.MadeBy
    OUTER APPLY (SELECT TOP (1) n.Name FROM fin.VoucherLedgerEntry q JOIN fin.Ledger n ON n.LedgerId = q.LedgerId
                 WHERE c.VoucherId > 0 AND q.VoucherId = c.VoucherId AND q.LedgerId <> @LedgerId ORDER BY CASE WHEN q.DrCr <> c.DrCr THEN 0 ELSE 1 END, q.Amount DESC, q.LineNum) y
    WHERE c.Holds = 1
      AND (@like IS NULL OR v.VoucherNo LIKE @like OR c.RefNo LIKE @like OR l.Text LIKE @like OR COALESCE(o.Party, p.Name, y.Name) LIKE @like OR CONVERT(VARCHAR(30), c.Amount) LIKE REPLACE(@like, N',', N''))
    ORDER BY c.ClearDate DESC, c.MatchId DESC, c.MatchEntryId
    OFFSET @Skip ROWS FETCH NEXT @Take ROWS ONLY OPTION (RECOMPILE);
END
GO

/* -----------------------------------------------------------------------------
   3. The statement
   ----------------------------------------------------------------------------- */
/* Result 1 the lines imported before for those days (a line in the new file that is there already is left out), 2 the imported files. */
CREATE OR ALTER PROCEDURE fin.sp_BankRec_Lines
    @CompanyId INT,
    @LedgerId  INT,
    @From      DATE,
    @To        DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LineDate, l.Text, l.RefNo, l.Withdrawn, l.Deposited, l.Balance
    FROM fin.BankStatementLine l JOIN fin.BankStatement s ON s.StatementId = l.StatementId AND s.RemovedAt IS NULL
    WHERE l.CompanyId = @CompanyId AND l.LedgerId = @LedgerId AND l.LineDate BETWEEN @From AND @To;

    SELECT TOP (20) s.StatementId, s.FileName, s.FromDate, s.ToDate, s.Lines, s.Skipped, s.ImportedAt, u.FullName AS ByName,
           (SELECT COUNT(*) FROM fin.BankStatementLine l JOIN fin.BankMatch m ON m.LineId = l.LineId AND m.UndoneAt IS NULL WHERE l.StatementId = s.StatementId) AS Matched
    FROM fin.BankStatement s LEFT JOIN dbo.Users u ON u.UserId = s.ImportedBy
    WHERE s.CompanyId = @CompanyId AND s.LedgerId = @LedgerId AND s.RemovedAt IS NULL
    ORDER BY s.StatementId DESC;
END
GO

/* @Known: how many lines of those days the API saw. Somebody else imported meanwhile = refused, so no line comes in twice. */
CREATE OR ALTER PROCEDURE fin.sp_BankRec_Import
    @CompanyId  INT,
    @LedgerId   INT,
    @TemplateId INT,
    @FileName   NVARCHAR(200),
    @From       DATE,
    @To         DATE,
    @Skipped    INT,
    @Known      INT,
    @Lines      NVARCHAR(MAX),
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @lock NVARCHAR(100) = CONCAT(N'fin.bank.', @CompanyId, N'.', @LedgerId), @got INT;
    BEGIN TRANSACTION;
    EXEC @got = sp_getapplock @Resource = @lock, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
    IF @got < 0 OR @Known <> (SELECT COUNT(*) FROM fin.BankStatementLine l JOIN fin.BankStatement s ON s.StatementId = l.StatementId AND s.RemovedAt IS NULL
                              WHERE l.CompanyId = @CompanyId AND l.LedgerId = @LedgerId AND l.LineDate BETWEEN @From AND @To)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Somebody imported a statement of this account just now. Choose the file again.' AS Message, 0 AS Id;
        RETURN;
    END
    INSERT INTO fin.BankStatement (CompanyId, LedgerId, FileName, FromDate, ToDate, Lines, Skipped, ImportedBy, ImportedAt)
    VALUES (@CompanyId, @LedgerId, @FileName, @From, @To, (SELECT COUNT(*) FROM OPENJSON(@Lines)), @Skipped, @UserId, @now);
    DECLARE @id INT = SCOPE_IDENTITY();
    INSERT INTO fin.BankStatementLine (StatementId, CompanyId, LedgerId, LineNum, LineDate, Text, RefNo, Withdrawn, Deposited, Balance)
    SELECT @id, @CompanyId, @LedgerId, j.LineNum, j.LineDate, j.Text, j.RefNo, j.Withdrawn, j.Deposited, j.Balance
    FROM OPENJSON(@Lines) WITH (LineNum INT, LineDate DATE, Text NVARCHAR(400), RefNo NVARCHAR(60), Withdrawn DECIMAL(18,2), Deposited DECIMAL(18,2), Balance DECIMAL(18,2)) j
    ORDER BY j.LineNum;
    -- an account without a template keeps the one it was read with
    INSERT INTO fin.BankAccountTemplate (LedgerId, CompanyId, TemplateId)
    SELECT @LedgerId, @CompanyId, t.TemplateId FROM fin.BankTemplate t
    WHERE t.TemplateId = @TemplateId AND t.CompanyId = @CompanyId AND t.RemovedAt IS NULL AND NOT EXISTS (SELECT 1 FROM fin.BankAccountTemplate a WHERE a.LedgerId = @LedgerId);
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @id AS Id;
END
GO

/* Takes an import back: its lines go out of the page, and what they had cleared is open again. */
CREATE OR ALTER PROCEDURE fin.sp_BankRec_TakeBack
    @CompanyId   INT,
    @LedgerId    INT,
    @StatementId INT,
    @UserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @lock NVARCHAR(100) = CONCAT(N'fin.bank.', @CompanyId, N'.', @LedgerId), @got INT;
    BEGIN TRANSACTION;
    EXEC @got = sp_getapplock @Resource = @lock, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
    IF @got >= 0 UPDATE fin.BankStatement SET RemovedBy = @UserId, RemovedAt = @now WHERE StatementId = @StatementId AND CompanyId = @CompanyId AND LedgerId = @LedgerId AND RemovedAt IS NULL;
    IF @got < 0 OR @@ROWCOUNT = 0
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'This import was taken back already. Load the page again.' AS Message, 0 AS Id;
        RETURN;
    END
    UPDATE m SET UndoneBy = @UserId, UndoneAt = @now FROM fin.BankMatch m JOIN fin.BankStatementLine l ON l.LineId = m.LineId WHERE l.StatementId = @StatementId AND m.UndoneAt IS NULL;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, (SELECT FileName FROM fin.BankStatement WHERE StatementId = @StatementId) AS Message, @StatementId AS Id;      -- the name is for the audit trail
END
GO

/* -----------------------------------------------------------------------------
   4. Matches
      @Matches  [{ "n": 1, "clearDate": "2026-12-31", "how": 2, "lineId": 7, "entries": [{ "voucherId": 5, "oldEntryId": 0, "drCr": "C", "amount": 100, "refNo": "000231", "nth": 1 }] }]
      @Replace  [3, 9]  matches that go: they no longer hold, or a typed date that a line of the statement takes over
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_BankRec_Save
    @CompanyId INT,
    @LedgerId  INT,
    @Matches   NVARCHAR(MAX),
    @Replace   NVARCHAR(MAX) = N'[]',
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @lock NVARCHAR(100) = CONCAT(N'fin.bank.', @CompanyId, N'.', @LedgerId), @got INT;
    SELECT j.N, j.ClearDate, j.How, j.LineId, j.Entries INTO #n
    FROM OPENJSON(@Matches) WITH (N INT '$.n', ClearDate DATE '$.clearDate', How TINYINT '$.how', LineId INT '$.lineId', Entries NVARCHAR(MAX) '$.entries' AS JSON) j;
    SELECT n.N, x.VoucherId, x.OldEntryId, x.DrCr, x.Amount, x.RefNo, x.Nth INTO #x
    FROM #n n CROSS APPLY OPENJSON(n.Entries) WITH (VoucherId INT '$.voucherId', OldEntryId INT '$.oldEntryId', DrCr CHAR(1) '$.drCr', Amount DECIMAL(18,2) '$.amount', RefNo NVARCHAR(30) '$.refNo', Nth INT '$.nth') x;

    BEGIN TRANSACTION;
    EXEC @got = sp_getapplock @Resource = @lock, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000;
    UPDATE m SET UndoneAt = @now FROM fin.BankMatch m JOIN OPENJSON(@Replace) r ON CONVERT(INT, r.value) = m.MatchId WHERE m.CompanyId = @CompanyId AND m.LedgerId = @LedgerId AND m.UndoneAt IS NULL;
    IF @got < 0
       OR EXISTS (SELECT 1 FROM #n n WHERE n.LineId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin.BankStatementLine l JOIN fin.BankStatement s ON s.StatementId = l.StatementId AND s.RemovedAt IS NULL
                                                                                WHERE l.LineId = n.LineId AND l.CompanyId = @CompanyId AND l.LedgerId = @LedgerId))
       OR EXISTS (SELECT 1 FROM #n n JOIN fin.BankMatch m ON m.LineId = n.LineId AND m.UndoneAt IS NULL)
       OR EXISTS (SELECT 1 FROM #x x JOIN fin.BankMatchEntry e ON e.CompanyId = @CompanyId AND e.VoucherId = x.VoucherId AND e.OldEntryId = x.OldEntryId AND e.DrCr = x.DrCr AND e.Amount = x.Amount AND e.RefNo = x.RefNo AND e.Nth = x.Nth
                  JOIN fin.BankMatch m ON m.MatchId = e.MatchId AND m.LedgerId = @LedgerId AND m.UndoneAt IS NULL)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'Somebody else changed this account just now. The page is loaded again.' AS Message, 0 AS Id;
        RETURN;
    END
    DECLARE @new TABLE (N INT PRIMARY KEY, MatchId INT);
    MERGE fin.BankMatch AS t USING #n AS n ON 1 = 0
    WHEN NOT MATCHED THEN INSERT (CompanyId, LedgerId, ClearDate, LineId, How, MadeBy, MadeAt) VALUES (@CompanyId, @LedgerId, n.ClearDate, n.LineId, n.How, @UserId, @now)
    OUTPUT n.N, inserted.MatchId INTO @new (N, MatchId);
    INSERT INTO fin.BankMatchEntry (MatchId, CompanyId, VoucherId, OldEntryId, DrCr, Amount, RefNo, Nth)
    SELECT w.MatchId, @CompanyId, x.VoucherId, x.OldEntryId, x.DrCr, x.Amount, x.RefNo, x.Nth FROM #x x JOIN @new w ON w.N = x.N;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'' AS Message, (SELECT COUNT(*) FROM @new) AS Id;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_BankRec_Undo
    @CompanyId INT,
    @LedgerId  INT,
    @MatchId   INT,
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE fin.BankMatch SET UndoneBy = @UserId, UndoneAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE MatchId = @MatchId AND CompanyId = @CompanyId AND LedgerId = @LedgerId AND UndoneAt IS NULL;
    IF @@ROWCOUNT = 0 SELECT CAST(0 AS BIT) AS Success, N'It was undone already. Load the page again.' AS Message, 0 AS Id;
    ELSE SELECT CAST(1 AS BIT) AS Success, @MatchId AS Id,      -- what it was, for the audit trail
         LEFT(STUFF((SELECT N', ' + COALESCE(v.VoucherNo, o.Party, N'') + N' · ' + CONVERT(NVARCHAR(30), x.Amount)
                     FROM fin.BankMatchEntry x LEFT JOIN fin.Voucher v ON v.VoucherId = x.VoucherId LEFT JOIN fin.BankOldEntry o ON o.OldEntryId = x.OldEntryId
                     WHERE x.MatchId = @MatchId ORDER BY x.MatchEntryId FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, N''), 300) AS Message;
END
GO

/* -----------------------------------------------------------------------------
   5. An entry from before the books. It is in the opening balance already.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_BankRec_OldSave
    @CompanyId INT,
    @LedgerId  INT,
    @EntryDate DATE,
    @DrCr      CHAR(1),
    @Party     NVARCHAR(150),
    @RefNo     NVARCHAR(30) = NULL,
    @Amount    DECIMAL(18,2),
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    IF @EntryDate >= (SELECT TOP (1) StartDate FROM fin.FinancialYear WHERE CompanyId = @CompanyId ORDER BY IsBooksStartYear DESC, StartDate)
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'This day is in the books: enter a voucher for it.' AS Message, 0 AS Id;
        RETURN;
    END
    INSERT INTO fin.BankOldEntry (CompanyId, LedgerId, EntryDate, DrCr, Party, RefNo, Amount, CreatedBy, CreatedAt)
    VALUES (@CompanyId, @LedgerId, @EntryDate, @DrCr, @Party, @RefNo, @Amount, @UserId, DATEADD(MINUTE, 330, GETUTCDATE()));
    SELECT CAST(1 AS BIT) AS Success, N'' AS Message, CONVERT(INT, SCOPE_IDENTITY()) AS Id;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_BankRec_OldRemove
    @CompanyId  INT,
    @LedgerId   INT,
    @OldEntryId INT,
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE o SET RemovedBy = @UserId, RemovedAt = DATEADD(MINUTE, 330, GETUTCDATE()) FROM fin.BankOldEntry o
    WHERE o.OldEntryId = @OldEntryId AND o.CompanyId = @CompanyId AND o.LedgerId = @LedgerId AND o.RemovedAt IS NULL
      AND NOT EXISTS (SELECT 1 FROM fin.BankMatchEntry x JOIN fin.BankMatch m ON m.MatchId = x.MatchId AND m.UndoneAt IS NULL WHERE x.CompanyId = @CompanyId AND x.VoucherId = 0 AND x.OldEntryId = o.OldEntryId);
    IF @@ROWCOUNT = 0 SELECT CAST(0 AS BIT) AS Success, N'This entry is cleared or was removed already. Undo it in Cleared first.' AS Message, 0 AS Id;
    ELSE SELECT CAST(1 AS BIT) AS Success, (SELECT Party + N' · ' + CONVERT(NVARCHAR(30), Amount) FROM fin.BankOldEntry WHERE OldEntryId = @OldEntryId) AS Message, @OldEntryId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   6. Templates
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_BankTemplate_List
    @CompanyId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT t.TemplateId, t.Name, CONVERT(INT, t.DateOrder) AS DateOrder, CONVERT(INT, t.AmountKind) AS AmountKind, t.ColDate, t.ColText, t.ColRef, t.ColOut, t.ColIn, t.ColAmount, t.ColSide, t.ColBalance
    FROM fin.BankTemplate t WHERE t.CompanyId = @CompanyId AND t.RemovedAt IS NULL ORDER BY t.Name;
    SELECT a.TemplateId, a.LedgerId, l.Name FROM fin.BankAccountTemplate a JOIN fin.Ledger l ON l.LedgerId = a.LedgerId WHERE a.CompanyId = @CompanyId ORDER BY l.Name;
END
GO

/* @Accounts: [28, 42] the accounts that use it; @Mine: the accounts this person may change (the others stay as they are). */
CREATE OR ALTER PROCEDURE fin.sp_BankTemplate_Save
    @CompanyId  INT,
    @TemplateId INT = 0,
    @Name       NVARCHAR(60),
    @DateOrder  TINYINT,
    @AmountKind TINYINT,
    @ColDate    NVARCHAR(100),
    @ColText    NVARCHAR(100),
    @ColRef     NVARCHAR(100) = NULL,
    @ColOut     NVARCHAR(100) = NULL,
    @ColIn      NVARCHAR(100) = NULL,
    @ColAmount  NVARCHAR(100) = NULL,
    @ColSide    NVARCHAR(100) = NULL,
    @ColBalance NVARCHAR(100) = NULL,
    @Accounts   NVARCHAR(MAX) = N'[]',
    @Mine       NVARCHAR(MAX) = N'[]',
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    BEGIN TRANSACTION;
    IF EXISTS (SELECT 1 FROM fin.BankTemplate WITH (UPDLOCK, HOLDLOCK) WHERE CompanyId = @CompanyId AND Name = @Name AND RemovedAt IS NULL AND TemplateId <> @TemplateId)
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'There is a template with this name already.' AS Message, 0 AS Id;
        RETURN;
    END
    IF @TemplateId = 0
    BEGIN
        INSERT INTO fin.BankTemplate (CompanyId, Name, DateOrder, AmountKind, ColDate, ColText, ColRef, ColOut, ColIn, ColAmount, ColSide, ColBalance, CreatedBy, CreatedAt)
        VALUES (@CompanyId, @Name, @DateOrder, @AmountKind, @ColDate, @ColText, @ColRef, @ColOut, @ColIn, @ColAmount, @ColSide, @ColBalance, @UserId, @now);
        SET @TemplateId = SCOPE_IDENTITY();
    END
    ELSE
    BEGIN
        UPDATE fin.BankTemplate SET Name = @Name, DateOrder = @DateOrder, AmountKind = @AmountKind, ColDate = @ColDate, ColText = @ColText, ColRef = @ColRef, ColOut = @ColOut, ColIn = @ColIn, ColAmount = @ColAmount, ColSide = @ColSide,
               ColBalance = @ColBalance, ModifiedBy = @UserId, ModifiedAt = @now
        WHERE TemplateId = @TemplateId AND CompanyId = @CompanyId AND RemovedAt IS NULL;
        IF @@ROWCOUNT = 0
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS BIT) AS Success, N'This template was deleted. Load the page again.' AS Message, 0 AS Id;
            RETURN;
        END
    END
    SELECT l.LedgerId INTO #a FROM OPENJSON(@Accounts) j JOIN fin.Ledger l ON l.LedgerId = CONVERT(INT, j.value) AND l.CompanyId = @CompanyId
    WHERE EXISTS (SELECT 1 FROM OPENJSON(@Mine) m WHERE CONVERT(INT, m.value) = l.LedgerId);
    DELETE a FROM fin.BankAccountTemplate a WHERE a.CompanyId = @CompanyId AND (a.TemplateId = @TemplateId OR a.LedgerId IN (SELECT LedgerId FROM #a)) AND EXISTS (SELECT 1 FROM OPENJSON(@Mine) m WHERE CONVERT(INT, m.value) = a.LedgerId);
    INSERT INTO fin.BankAccountTemplate (LedgerId, CompanyId, TemplateId) SELECT LedgerId, @CompanyId, @TemplateId FROM #a;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @TemplateId AS Id;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_BankTemplate_Remove
    @CompanyId  INT,
    @TemplateId INT,
    @UserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    UPDATE fin.BankTemplate SET RemovedBy = @UserId, RemovedAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE TemplateId = @TemplateId AND CompanyId = @CompanyId AND RemovedAt IS NULL;
    IF @@ROWCOUNT = 0
    BEGIN
        ROLLBACK TRANSACTION;
        SELECT CAST(0 AS BIT) AS Success, N'This template was deleted already.' AS Message, 0 AS Id;
        RETURN;
    END
    DELETE FROM fin.BankAccountTemplate WHERE TemplateId = @TemplateId AND CompanyId = @CompanyId;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'' AS Message, @TemplateId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   7. The Audit Trail names the account and the template. The procedure in the database is kept as it is and gets two more lines.
   ----------------------------------------------------------------------------- */
DECLARE @sql NVARCHAR(MAX) = OBJECT_DEFINITION(OBJECT_ID(N'fin.sp_MasterAudit_Search')), @old NVARCHAR(60) = N'WHEN ''PriceList''', @at INT;
IF @sql IS NULL THROW 51000, N'fin.sp_MasterAudit_Search is missing: run the earlier Finance scripts first.', 1;
IF CHARINDEX(N'''BankRec''', @sql) = 0
BEGIN
    SET @at = CHARINDEX(@old, @sql);
    IF @at = 0 OR CHARINDEX(@old, @sql, @at + 1) > 0 THROW 51000, N'fin.sp_MasterAudit_Search is not as expected; it was not changed.', 1;
    SET @sql = STUFF(@sql, @at, 0, N'WHEN ''BankRec''       THEN (SELECT l.Name FROM fin.Ledger l WHERE l.LedgerId = m.EntityId AND l.CompanyId = m.CompanyId)
                   WHEN ''BankTemplate''  THEN (SELECT b.Name FROM fin.BankTemplate b WHERE b.TemplateId = m.EntityId AND b.CompanyId = m.CompanyId)
                   ');
    SET @at = CHARINDEX(N'PROCEDURE fin.sp_MasterAudit_Search', @sql);
    SET @sql = N'CREATE OR ALTER ' + SUBSTRING(@sql, @at, LEN(@sql));
    EXEC sys.sp_executesql @sql;
END
GO

PRINT 'Bank Reconciliation is ready: tick the page in Users & Roles (MainDB 143).';
GO
SET NOEXEC OFF;
GO
