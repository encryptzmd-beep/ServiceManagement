/* =============================================================================
   132_Finance_Cheque_Register.sql   (Finance page 57: Cheque Register)

   Every cheque received and issued, and what became of it. The cheques are the lines of the vouchers (script 73 / 74),
   the day a cheque was cleared comes from Bank Reconciliation (script 131). New here: a cheque that bounced. Its voucher
   stays as it is; an opposite voucher is entered on the day it came back, and the bills it settled are owed again.

   ADDS
     fin.ChequeBounce              which voucher's cheque came back, when, why, and the voucher that takes it back
     fin.ChequeBounceBill          the bill a reference that came back (INV/0412/B1) stands for
     fin.sp_Cheque_Register        the cheques of some days
     fin.sp_Cheque_BouncePlan      what the opposite voucher needs: lines, bills settled, numbers taken
     fin.sp_Cheque_BounceLink      called by the save of that voucher, in its transaction
     fin.trg_Voucher_Bounce        a voucher with a bounced cheque is not changed or cancelled; cancelling the opposite
                                   voucher undoes the bounce
   CHANGES
     fin.sp_Voucher_Save           one more parameter, @BounceOf (NULL = everything as before): with it a reference may be
                                   due before the voucher date, and the bounce is kept with the voucher
     fin.sp_ProjectStatement       what is still owed on the invoices of a project counts the references that came back

   A later script that replaces fin.sp_Voucher_Save must keep @BounceOf (three places, see part 4).

   Runs AFTER 131. Run in EACH tenant database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in Users & Roles (MainDB 144).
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
ELSE IF OBJECT_ID('fin.BankMatch') IS NULL OR OBJECT_ID('fin.sp_Voucher_Save') IS NULL OR OBJECT_ID('fin.sp_ProjectStatement') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run them up to 131 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. What is kept
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.ChequeBounce') IS NULL
CREATE TABLE fin.ChequeBounce
(
    BounceId        INT IDENTITY  NOT NULL,
    CompanyId       INT           NOT NULL,
    ProjectId       INT           NOT NULL CONSTRAINT DF_fin_ChequeBounce_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId      INT           NOT NULL,
    VoucherId       INT           NOT NULL,              -- the voucher of the cheque
    LineNum         INT           NOT NULL,              -- its bank line
    BounceVoucherId INT           NOT NULL,              -- the opposite voucher
    BounceDate      DATE          NOT NULL,
    Reason          TINYINT       NOT NULL,              -- 1 funds insufficient, 2 signature differs, 3 payment stopped, 4 account closed, 5 date of the cheque, 6 words and figures differ, 9 other
    Note            NVARCHAR(100) NULL,
    MadeBy          INT           NOT NULL,
    MadeAt          DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_ChequeBounce_MadeAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    UndoneBy        INT           NULL,
    UndoneAt        DATETIME2(0)  NULL,                  -- the opposite voucher was cancelled
    CONSTRAINT PK_fin_ChequeBounce PRIMARY KEY (BounceId),
    CONSTRAINT FK_fin_ChequeBounce_Voucher FOREIGN KEY (VoucherId) REFERENCES fin.Voucher (VoucherId),
    CONSTRAINT FK_fin_ChequeBounce_BounceVoucher FOREIGN KEY (BounceVoucherId) REFERENCES fin.Voucher (VoucherId),
    CONSTRAINT CK_fin_ChequeBounce_Reason CHECK (Reason IN (1, 2, 3, 4, 5, 6, 9))
);
GO
IF OBJECT_ID('fin.ChequeBounceBill') IS NULL
CREATE TABLE fin.ChequeBounceBill
(
    BounceBillId    INT IDENTITY NOT NULL,
    BounceId        INT          NOT NULL,
    CompanyId       INT          NOT NULL,
    ProjectId       INT          NOT NULL CONSTRAINT DF_fin_ChequeBounceBill_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    AllocationId    INT          NOT NULL,               -- the reference that came back (fin.BillAllocation)
    OriginVoucherId INT          NOT NULL,               -- the invoice it stands for
    CONSTRAINT PK_fin_ChequeBounceBill PRIMARY KEY (BounceBillId),
    CONSTRAINT FK_fin_ChequeBounceBill_Bounce FOREIGN KEY (BounceId) REFERENCES fin.ChequeBounce (BounceId)
);
GO
-- a cheque bounces once, until it is undone
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_ChequeBounce_Voucher' AND object_id = OBJECT_ID('fin.ChequeBounce'))
    CREATE UNIQUE INDEX UX_fin_ChequeBounce_Voucher ON fin.ChequeBounce (VoucherId) WHERE UndoneAt IS NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_ChequeBounce_BounceVoucher' AND object_id = OBJECT_ID('fin.ChequeBounce'))
    CREATE UNIQUE INDEX UX_fin_ChequeBounce_BounceVoucher ON fin.ChequeBounce (BounceVoucherId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_ChequeBounceBill_Origin' AND object_id = OBJECT_ID('fin.ChequeBounceBill'))
    CREATE INDEX IX_fin_ChequeBounceBill_Origin ON fin.ChequeBounceBill (OriginVoucherId) INCLUDE (AllocationId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_ChequeBounceBill_Allocation' AND object_id = OBJECT_ID('fin.ChequeBounceBill'))
    CREATE INDEX IX_fin_ChequeBounceBill_Allocation ON fin.ChequeBounceBill (AllocationId) INCLUDE (OriginVoucherId);
GO

/* -----------------------------------------------------------------------------
   2. The register: bank lines paid by cheque, of the branches this person may open. The vouchers that take a cheque back
      are not cheques of their own.
      Result 1 the branches; 2 the bank accounts; 3 the cheques, the newest voucher first
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Cheque_Register
    @CompanyId  INT,
    @MainUserId INT,
    @IsAdmin    BIT = 0,
    @Issued     BIT = 0,
    @From       DATE,
    @To         DATE,
    @LedgerId   INT = NULL,
    @LocationId INT = NULL,
    @Take       INT = 5000
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LocationId, l.LocationName AS Name INTO #b FROM dbo.Locations l
    WHERE l.CompanyId = @CompanyId AND (ISNULL(@IsAdmin, 0) = 1 OR EXISTS (SELECT 1 FROM dbo.UserLocationAccess a WHERE a.MainUserId = @MainUserId AND a.LocationId = l.LocationId));
    SELECT LocationId, Name FROM #b ORDER BY LocationId;

    SELECT l.LedgerId, l.Name FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId AND g.LedgerKind = 2
    WHERE l.CompanyId = @CompanyId ORDER BY l.IsActive DESC, l.Name;

    SELECT e.VoucherId, e.LineNum, e.LedgerId, e.DrCr, e.Amount, e.InstrumentNo, e.InstrumentDate, e.DrawnOn,
           v.VoucherTypeId, v.VoucherNo, v.VoucherDate, v.LocationId, v.SeqNo,
           ROW_NUMBER() OVER (PARTITION BY e.VoucherId, e.LedgerId, e.DrCr, e.Amount, ISNULL(e.InstrumentNo, N'') ORDER BY e.LineNum) AS Nth
    INTO #c
    FROM fin.Voucher v
    JOIN #b b ON b.LocationId = v.LocationId
    JOIN fin.VoucherLedgerEntry e ON e.VoucherId = v.VoucherId AND e.InstrumentType = 1 AND e.DrCr = CASE WHEN @Issued = 1 THEN 'C' ELSE 'D' END
    JOIN fin.Ledger l ON l.LedgerId = e.LedgerId
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId AND g.LedgerKind = 2
    WHERE v.CompanyId = @CompanyId AND v.Status <> 3 AND v.VoucherDate BETWEEN @From AND @To
      AND (@LocationId IS NULL OR v.LocationId = @LocationId)
      AND NOT EXISTS (SELECT 1 FROM fin.ChequeBounce x WHERE x.BounceVoucherId = v.VoucherId)
    OPTION (RECOMPILE);

    SELECT TOP (@Take) c.VoucherId, c.LineNum, c.VoucherTypeId, c.VoucherNo, c.VoucherDate, c.LocationId, b.Name AS BranchName, c.LedgerId, l.Name AS BankName,
           c.Amount, c.InstrumentNo AS ChequeNo, ISNULL(c.InstrumentDate, c.VoucherDate) AS ChequeDate, c.DrawnOn,
           p.Party, p.Others, m.ClearDate, x.BounceId, x.BounceDate, x.Reason, x.Note, x.BounceVoucherId, bv.VoucherNo AS BounceVoucherNo, bv.VoucherTypeId AS BounceVoucherTypeId, u.FullName AS BouncedBy
    FROM #c c
    JOIN #b b ON b.LocationId = c.LocationId
    JOIN fin.Ledger l ON l.LedgerId = c.LedgerId
    OUTER APPLY (SELECT MIN(CASE WHEN o.N = 1 THEN o.Name END) AS Party, COUNT(*) - 1 AS Others
                 FROM (SELECT ol.Name, ROW_NUMBER() OVER (ORDER BY MIN(oe.LineNum)) AS N FROM fin.VoucherLedgerEntry oe JOIN fin.Ledger ol ON ol.LedgerId = oe.LedgerId
                       WHERE oe.VoucherId = c.VoucherId AND oe.DrCr <> c.DrCr GROUP BY ol.LedgerId, ol.Name) o) p
    -- cleared in Bank Reconciliation, while the vouchers of that match still have the figures they had
    OUTER APPLY (SELECT TOP (1) k.ClearDate
                 FROM fin.BankMatchEntry q JOIN fin.BankMatch k ON k.MatchId = q.MatchId AND k.UndoneAt IS NULL AND k.LedgerId = c.LedgerId
                 WHERE q.CompanyId = @CompanyId AND q.VoucherId = c.VoucherId AND q.OldEntryId = 0 AND q.DrCr = c.DrCr AND q.Amount = c.Amount AND q.RefNo = ISNULL(c.InstrumentNo, N'') AND q.Nth = c.Nth
                   AND NOT EXISTS (SELECT 1 FROM fin.BankMatchEntry y WHERE y.MatchId = k.MatchId AND y.VoucherId > 0 AND y.VoucherId <> c.VoucherId
                                     AND y.Nth > CASE WHEN y.RefNo <> N''
                                        THEN (SELECT COUNT(*) FROM fin.VoucherLedgerEntry z JOIN fin.Voucher zv ON zv.VoucherId = z.VoucherId AND zv.Status <> 3
                                              WHERE z.VoucherId = y.VoucherId AND z.LedgerId = k.LedgerId AND z.DrCr = y.DrCr AND z.Amount = y.Amount AND z.InstrumentNo = y.RefNo)
                                        ELSE (SELECT COUNT(*) FROM fin.Posting z WHERE z.VoucherId = y.VoucherId AND z.LedgerId = k.LedgerId AND CASE y.DrCr WHEN 'D' THEN z.Debit ELSE z.Credit END = y.Amount)
                                           - (SELECT COUNT(*) FROM fin.VoucherLedgerEntry z WHERE z.VoucherId = y.VoucherId AND z.LedgerId = k.LedgerId AND z.DrCr = y.DrCr AND z.Amount = y.Amount AND ISNULL(z.InstrumentNo, N'') <> N'') END)
                   AND NOT EXISTS (SELECT 1 FROM fin.BankMatchEntry y JOIN fin.BankOldEntry o ON o.OldEntryId = y.OldEntryId AND o.RemovedAt IS NOT NULL WHERE y.MatchId = k.MatchId AND y.OldEntryId > 0)
                 ORDER BY k.MatchId DESC) m
    LEFT JOIN fin.ChequeBounce x ON x.VoucherId = c.VoucherId AND x.UndoneAt IS NULL
    LEFT JOIN fin.Voucher bv ON bv.VoucherId = x.BounceVoucherId
    LEFT JOIN dbo.Users u ON u.UserId = x.MadeBy
    WHERE @LedgerId IS NULL OR c.LedgerId = @LedgerId
    ORDER BY c.VoucherDate DESC, c.SeqNo DESC, c.VoucherId DESC, c.LineNum
    OPTION (RECOMPILE);
END
GO

/* -----------------------------------------------------------------------------
   3. What the opposite voucher needs
      Result 1 the voucher (with its bounce, and whether this person may open its branch); 2 its lines
             3 its bill-wise rows: what each settled or made, what of it later vouchers use, and the invoice it stands for
             4 the numbers with /B… that its parties have already
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Cheque_BouncePlan
    @CompanyId  INT,
    @MainUserId INT,
    @IsAdmin    BIT = 0,
    @VoucherId  INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.VoucherId, v.VoucherTypeId, v.VoucherNo, v.VoucherDate, v.LocationId, v.Status, CONVERT(BIGINT, v.RowVer) AS Version, x.BounceVoucherId, bv.VoucherNo AS BounceVoucherNo, bv.VoucherTypeId AS BounceVoucherTypeId,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM fin.ChequeBounce y WHERE y.BounceVoucherId = v.VoucherId) THEN 1 ELSE 0 END AS BIT) AS TakesBack,
           CAST(CASE WHEN ISNULL(@IsAdmin, 0) = 1 OR EXISTS (SELECT 1 FROM dbo.UserLocationAccess a WHERE a.MainUserId = @MainUserId AND a.LocationId = v.LocationId) THEN 1 ELSE 0 END AS BIT) AS MayOpen
    FROM fin.Voucher v
    LEFT JOIN fin.ChequeBounce x ON x.VoucherId = v.VoucherId AND x.UndoneAt IS NULL
    LEFT JOIN fin.Voucher bv ON bv.VoucherId = x.BounceVoucherId
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;

    SELECT e.LineNum, e.LedgerId, l.Name AS LedgerName, g.LedgerKind, l.IsBillWise, e.DrCr, e.Amount, e.CostCentreId, e.FinProjectId, e.InstrumentType, e.InstrumentNo, e.InstrumentDate, e.DrawnOn
    FROM fin.VoucherLedgerEntry e JOIN fin.Ledger l ON l.LedgerId = e.LedgerId JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE e.VoucherId = @VoucherId AND e.CompanyId = @CompanyId ORDER BY e.LineNum;

    SELECT a.LineNum, a.AllocType, a.AllocationId, a.Amount, COALESCE(a.RefNo, ob.BillNo, t.RefNo) AS RefNo,
           CAST(CASE WHEN ob.RefType = 2 OR t.AllocType = 3 THEN 1 ELSE 0 END AS BIT) AS OfAdvance,
           COALESCE(ob.DueDate, t.DueDate, ob.BillDate, t.RefDate) AS DueDate,
           ISNULL((SELECT SUM(s.Amount) FROM fin.BillAllocation s WHERE s.AgainstAllocationId = a.AllocationId), 0) AS Used,
           COALESCE((SELECT TOP (1) c.OriginVoucherId FROM fin.ChequeBounceBill c WHERE c.AllocationId = t.AllocationId), t.VoucherId) AS OriginVoucherId
    FROM fin.BillAllocation a
    LEFT JOIN fin.OpeningBill ob ON ob.OpeningBillId = a.OpeningBillId
    LEFT JOIN fin.BillAllocation t ON t.AllocationId = a.AgainstAllocationId
    WHERE a.VoucherId = @VoucherId AND a.CompanyId = @CompanyId ORDER BY a.LineNum, a.AllocationId;

    SELECT DISTINCT r.LedgerId, r.RefNo
    FROM fin.BillAllocation r JOIN fin.Voucher v ON v.VoucherId = @VoucherId AND v.LocationId = r.LocationId
    WHERE r.CompanyId = @CompanyId AND r.LedgerId IN (SELECT LedgerId FROM fin.BillAllocation WHERE VoucherId = @VoucherId) AND r.RefNo LIKE N'%/B[0-9]%';
END
GO

/* Called by fin.sp_Voucher_Save before its commit. A refusal is thrown: the save rolls back. */
CREATE OR ALTER PROCEDURE fin.sp_Cheque_BounceLink
    @CompanyId       INT,
    @LocationId      INT,
    @BounceVoucherId INT,
    @BounceDate      DATE,
    @UserId          INT,
    @BounceOf        NVARCHAR(MAX)       -- { voucherId, version, lineNum, reason, note, origins: [{ ledgerId, refNo, voucherId }] }
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @id INT, @version BIGINT, @line INT, @reason TINYINT, @note NVARCHAR(100), @no NVARCHAR(30), @row BIGINT, @date DATE, @m NVARCHAR(300);
    SELECT @id = voucherId, @version = version, @line = lineNum, @reason = reason, @note = NULLIF(LTRIM(RTRIM(note)), N'')
    FROM OPENJSON(@BounceOf) WITH (voucherId INT, version BIGINT, lineNum INT, reason TINYINT, note NVARCHAR(100));
    SELECT @no = v.VoucherNo, @row = CONVERT(BIGINT, v.RowVer), @date = v.VoucherDate
    FROM fin.Voucher v WITH (UPDLOCK, HOLDLOCK) WHERE v.VoucherId = @id AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.Status = 1;

    IF @no IS NULL SET @m = N'The voucher of this cheque was cancelled. Reload the register.';
    ELSE IF EXISTS (SELECT 1 FROM fin.ChequeBounce WITH (UPDLOCK, HOLDLOCK) WHERE VoucherId = @id AND UndoneAt IS NULL) SET @m = N'This cheque of ' + @no + N' is marked as bounced already.';
    ELSE IF EXISTS (SELECT 1 FROM fin.ChequeBounce WHERE BounceVoucherId = @id) SET @m = @no + N' takes a bounced cheque back: it has no cheque of its own.';
    ELSE IF @row <> ISNULL(@version, 0) SET @m = @no + N' was changed by someone else. Open the cheque again.';
    ELSE IF @BounceDate < @date SET @m = N'The cheque cannot come back before ' + CONVERT(NVARCHAR(10), @date, 105) + N', the date of ' + @no + N'.';
    ELSE IF NOT EXISTS (SELECT 1 FROM fin.VoucherLedgerEntry WHERE VoucherId = @id AND LineNum = @line AND InstrumentType = 1) SET @m = N'That line of ' + @no + N' is no cheque.';
    IF @m IS NOT NULL THROW 51000, @m, 1;

    INSERT INTO fin.ChequeBounce (CompanyId, LocationId, VoucherId, LineNum, BounceVoucherId, BounceDate, Reason, Note, MadeBy)
    VALUES (@CompanyId, @LocationId, @id, @line, @BounceVoucherId, @BounceDate, @reason, @note, @UserId);
    DECLARE @bounce INT = SCOPE_IDENTITY();
    INSERT INTO fin.ChequeBounceBill (BounceId, CompanyId, AllocationId, OriginVoucherId)
    SELECT @bounce, @CompanyId, a.AllocationId, j.voucherId
    FROM OPENJSON(@BounceOf, '$.origins') WITH (ledgerId INT, refNo NVARCHAR(40), voucherId INT) j
    JOIN fin.BillAllocation a ON a.VoucherId = @BounceVoucherId AND a.LedgerId = j.ledgerId AND a.RefNo = j.refNo;
END
GO

/* -----------------------------------------------------------------------------
   4. The save of a voucher takes a bounce. The procedure in the database is kept as it is and gets three additions.
   ----------------------------------------------------------------------------- */
DECLARE @sql NVARCHAR(MAX) = OBJECT_DEFINITION(OBJECT_ID(N'fin.sp_Voucher_Save')), @at INT;
IF CHARINDEX(N'@BounceOf', @sql) = 0
BEGIN
    DECLARE @p NVARCHAR(100) = N'@BatchId       INT = NULL', @d NVARCHAR(100) = N'WHERE AllocType = 2 AND DueDate < @VoucherDate', @c NVARCHAR(100) = N'COMMIT TRANSACTION;';
    IF (LEN(@sql) - LEN(REPLACE(@sql, @p, N''))) <> LEN(@p) OR (LEN(@sql) - LEN(REPLACE(@sql, @d, N''))) <> LEN(@d) OR (LEN(@sql) - LEN(REPLACE(@sql, @c, N''))) <> LEN(@c)
        THROW 51000, N'fin.sp_Voucher_Save is not as expected; it was not changed.', 1;
    SET @sql = REPLACE(@sql, @p, @p + N',
    @BounceOf      NVARCHAR(MAX) = NULL');
    SET @sql = REPLACE(@sql, @d, @d + N' AND @BounceOf IS NULL AND NOT EXISTS (SELECT 1 FROM fin.ChequeBounce b WHERE b.BounceVoucherId = @VoucherId AND b.UndoneAt IS NULL)');      -- a change of the opposite voucher is refused by the trigger, with its reason
    SET @sql = REPLACE(@sql, @c, N'IF @BounceOf IS NOT NULL
        EXEC fin.sp_Cheque_BounceLink @CompanyId = @CompanyId, @LocationId = @LocationId, @BounceVoucherId = @VoucherId, @BounceDate = @VoucherDate, @UserId = @UserId, @BounceOf = @BounceOf;
    ' + @c);
    SET @at = CHARINDEX(N'PROCEDURE fin.sp_Voucher_Save', @sql);
    SET @sql = N'CREATE OR ALTER ' + SUBSTRING(@sql, @at, LEN(@sql));
    EXEC sys.sp_executesql @sql;
END
GO

/* -----------------------------------------------------------------------------
   5. A voucher with a bounced cheque stays as it is, whichever page or procedure tries; so does the voucher that takes it
      back. Cancelling that one undoes the bounce.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER TRIGGER fin.trg_Voucher_Bounce ON fin.Voucher
AFTER UPDATE
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT (UPDATE(Version) OR UPDATE(Status)) RETURN;
    IF NOT EXISTS (SELECT 1 FROM inserted i JOIN fin.ChequeBounce b ON (b.VoucherId = i.VoucherId OR b.BounceVoucherId = i.VoucherId) AND b.UndoneAt IS NULL) RETURN;
    DECLARE @m NVARCHAR(300);
    SELECT TOP (1) @m = i.VoucherNo + N' has a bounced cheque (' + v.VoucherNo + N'). Undo the bounce in Finance › Banking › Cheque Register before you change or cancel it.'
    FROM inserted i JOIN fin.ChequeBounce b ON b.VoucherId = i.VoucherId AND b.UndoneAt IS NULL JOIN fin.Voucher v ON v.VoucherId = b.BounceVoucherId
    WHERE NOT EXISTS (SELECT 1 FROM inserted o WHERE o.VoucherId = b.BounceVoucherId AND o.Status = 3);
    IF @m IS NULL
        SELECT TOP (1) @m = i.VoucherNo + N' takes back the bounced cheque of ' + v.VoucherNo + N' and is not changed. If it is wrong, undo the bounce in Finance › Banking › Cheque Register.'
        FROM inserted i JOIN fin.ChequeBounce b ON b.BounceVoucherId = i.VoucherId AND b.UndoneAt IS NULL JOIN fin.Voucher v ON v.VoucherId = b.VoucherId
        WHERE i.Status <> 3;
    IF @m IS NOT NULL THROW 51000, @m, 1;
    UPDATE b SET UndoneAt = DATEADD(MINUTE, 330, GETUTCDATE()), UndoneBy = i.CancelledBy
    FROM fin.ChequeBounce b JOIN inserted i ON i.VoucherId = b.BounceVoucherId AND i.Status = 3 WHERE b.UndoneAt IS NULL;
END
GO

/* -----------------------------------------------------------------------------
   6. What is still owed on the invoices of a project: with what came back
   ----------------------------------------------------------------------------- */
DECLARE @sql NVARCHAR(MAX) = OBJECT_DEFINITION(OBJECT_ID(N'fin.sp_ProjectStatement')), @old NVARCHAR(100) = N'WHERE r.VoucherId = v.VoucherId AND r.AllocType = 2 AND r.DrCr = ''D''', @at INT;
IF CHARINDEX(N'fin.ChequeBounceBill', @sql) = 0
BEGIN
    IF (LEN(@sql) - LEN(REPLACE(@sql, @old, N''))) <> LEN(@old) THROW 51000, N'fin.sp_ProjectStatement is not as expected; it was not changed.', 1;
    SET @sql = REPLACE(@sql, @old, N'WHERE (r.VoucherId = v.VoucherId OR r.AllocationId IN (SELECT cb.AllocationId FROM fin.ChequeBounceBill cb WHERE cb.OriginVoucherId = v.VoucherId)) AND r.AllocType = 2 AND r.DrCr = ''D''');
    SET @at = CHARINDEX(N'PROCEDURE fin.sp_ProjectStatement', @sql);
    SET @sql = N'CREATE OR ALTER ' + SUBSTRING(@sql, @at, LEN(@sql));
    EXEC sys.sp_executesql @sql;
END
GO

PRINT 'Cheque Register is ready: tick the page in Users & Roles (MainDB 144).';
GO
SET NOEXEC OFF;
GO
