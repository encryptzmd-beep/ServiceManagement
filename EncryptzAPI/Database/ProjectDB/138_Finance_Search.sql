/* =============================================================================
   138_Finance_Search.sql   (Finance > Search everything, Ctrl+K, page 61)

   ADDS
     IX_fin_Voucher_Search         the vouchers of one branch by amount, with the numbers that are looked through
     fin.sp_Search                 ledgers, items, serial numbers and vouchers that have the words typed; read only

   No voucher, master or existing procedure is changed.

   Runs AFTER 137. Run in EACH tenant database (select it first; no USE on purpose), before the new API starts.
   SAFE TO RE-RUN: the index is added once, the procedure is defined again.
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
ELSE IF OBJECT_ID('fin.ApprovalRequest') IS NULL OR OBJECT_ID('fin.fn_StockOn') IS NULL OR OBJECT_ID('fin.fn_SerialMoves') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run them up to 137 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_Voucher_Search' AND object_id = OBJECT_ID('fin.Voucher'))
    CREATE INDEX IX_fin_Voucher_Search ON fin.Voucher (CompanyId, LocationId, Amount)
        INCLUDE (VoucherNo, PartyRefNo, Reference, PartyLedgerId, VoucherTypeId, VoucherDate);
GO

/* -----------------------------------------------------------------------------
   What is found, a few of each kind with how many there are in all.
     @Amount    the words as an amount; NULL when they are none
     @Types     the voucher types the person may view; @Returns the notes with items (Sales / Purchase Return)
     @Ledgers .. @Serials  which kinds to look for; @Balance, @Stock: may the person see the figure beside it
   Balances, stock, serial numbers and vouchers are of the one branch.
     1 ledgers   2 items   3 serial numbers   4 vouchers: ByAmount 1 = of that amount, 0 = number, party, bill, reference or cheque
   Mobile, GSTIN and barcode count from 4 characters on: two digits are in almost every mobile number.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Search
    @CompanyId  INT,
    @LocationId INT,
    @Find       NVARCHAR(100),
    @Amount     DECIMAL(18,2) = NULL,
    @Today      DATE,
    @Types      VARCHAR(200) = '',
    @Returns    VARCHAR(20) = '',
    @Ledgers    BIT = 0,
    @Balance    BIT = 0,
    @Items      BIT = 0,
    @Stock      BIT = 0,
    @Serials    BIT = 0,
    @Skip       INT = 0,
    @Take       INT = 5
AS
BEGIN
    SET NOCOUNT ON;
    SET @Find = LTRIM(RTRIM(ISNULL(@Find, N'')));
    IF @Take IS NULL OR @Take < 1 OR @Take > 50 SET @Take = 5;
    IF @Skip IS NULL OR @Skip < 0 SET @Skip = 0;

    DECLARE @Safe NVARCHAR(320) = REPLACE(REPLACE(REPLACE(@Find, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]');
    DECLARE @Like NVARCHAR(330) = N'%' + @Safe + N'%';
    DECLARE @Words NVARCHAR(330) = N'%' + REPLACE(@Safe, N' ', N'%') + N'%';      -- "mary clinic" finds Mary Thomas Clinic
    DECLARE @First NVARCHAR(330) = REPLACE(@Safe, N' ', N'%') + N'%';
    DECLARE @Code NVARCHAR(330) = CASE WHEN LEN(REPLACE(@Find, N' ', N'')) >= 4 THEN N'%' + REPLACE(@Safe, N' ', N'') + N'%' END;
    IF LEN(@Find) < 2 RETURN;

    /* ledgers of the tenant */
    CREATE TABLE #named (LedgerId INT PRIMARY KEY, Kind TINYINT NULL);      -- by name: their vouchers are found too
    INSERT INTO #named (LedgerId, Kind)
    SELECT l.LedgerId, g.LedgerKind FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    WHERE l.CompanyId = @CompanyId AND l.Name LIKE @Words;

    CREATE TABLE #l (LedgerId INT PRIMARY KEY, Total INT, Rn INT);
    IF @Ledgers = 1
        INSERT INTO #l (LedgerId, Total, Rn)
        SELECT x.LedgerId, x.Total, x.Rn
        FROM (SELECT l.LedgerId, COUNT(*) OVER () AS Total,
                     ROW_NUMBER() OVER (ORDER BY l.IsActive DESC, CASE WHEN l.Name LIKE @First THEN 0 ELSE 1 END, l.Name, l.LedgerId) AS Rn
              FROM fin.Ledger l
              WHERE l.CompanyId = @CompanyId
                AND (EXISTS (SELECT 1 FROM #named n WHERE n.LedgerId = l.LedgerId) OR l.Alias LIKE @Words OR l.GSTIN LIKE @Code OR REPLACE(l.Mobile, ' ', '') LIKE @Code)) x
        WHERE x.Rn > @Skip AND x.Rn <= @Skip + @Take;

    DECLARE @month DATE = DATEFROMPARTS(YEAR(@Today), MONTH(@Today), 1), @ym INT = YEAR(@Today) * 100 + MONTH(@Today);
    SELECT f.Total, l.LedgerId, l.Name, g.Name AS GroupName, l.Alias, l.GSTIN, l.Mobile, l.IsActive,
           CASE WHEN @Balance = 1 THEN
               ISNULL((SELECT SUM(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END) FROM fin.LedgerOpening o WHERE o.LedgerId = l.LedgerId AND o.LocationId = @LocationId AND o.CompanyId = @CompanyId), 0)
             + ISNULL((SELECT SUM(b.Debit - b.Credit) FROM fin.LedgerMonthBalance b WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.LedgerId = l.LedgerId AND b.Ym < @ym), 0)
             + ISNULL((SELECT SUM(p.Debit - p.Credit) FROM fin.Posting p WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND p.LedgerId = l.LedgerId AND p.PostDate >= @month AND p.PostDate <= @Today), 0)
           END AS Balance
    FROM #l f JOIN fin.Ledger l ON l.LedgerId = f.LedgerId JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
    ORDER BY f.Rn;

    /* items of the tenant */
    CREATE TABLE #i (ItemId INT PRIMARY KEY, Total INT, Rn INT);
    IF @Items = 1
        INSERT INTO #i (ItemId, Total, Rn)
        SELECT x.ItemId, x.Total, x.Rn
        FROM (SELECT i.ItemId, COUNT(*) OVER () AS Total,
                     ROW_NUMBER() OVER (ORDER BY CASE WHEN i.Code = @Find OR i.Barcode = @Find THEN 0 ELSE 1 END, i.IsActive DESC, CASE WHEN i.Name LIKE @First THEN 0 ELSE 1 END, i.Name, i.ItemId) AS Rn
              FROM fin.Item i
              WHERE i.CompanyId = @CompanyId AND (i.Name LIKE @Words OR i.Code LIKE @Like OR i.Barcode LIKE @Code)) x
        WHERE x.Rn > @Skip AND x.Rn <= @Skip + @Take;

    SELECT f.Total, i.ItemId, i.Name, g.Name AS GroupName, i.Code, i.Barcode, i.IsActive, u.Symbol AS Unit,
           CASE WHEN @Stock = 1 AND i.MaintainStock = 1 THEN ISNULL((SELECT SUM(s.Qty) FROM fin.fn_StockOn(@CompanyId, @LocationId, @Today) s WHERE s.ItemId = i.ItemId), 0) END AS Stock
    FROM #i f JOIN fin.Item i ON i.ItemId = f.ItemId LEFT JOIN fin.ItemGroup g ON g.ItemGroupId = i.ItemGroupId LEFT JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
    ORDER BY f.Rn;

    /* serial numbers that were ever in this branch */
    CREATE TABLE #s (ItemId INT, SerialNo NVARCHAR(60) COLLATE DATABASE_DEFAULT, Total INT, Rn INT);
    IF @Serials = 1
        INSERT INTO #s (ItemId, SerialNo, Total, Rn)
        SELECT x.ItemId, x.SerialNo, x.Total, x.Rn
        FROM (SELECT d.ItemId, d.SerialNo, COUNT(*) OVER () AS Total, ROW_NUMBER() OVER (ORDER BY CASE WHEN d.SerialNo = @Find THEN 0 ELSE 1 END, d.SerialNo, d.ItemId) AS Rn
              FROM (SELECT DISTINCT ms.ItemId, ms.SerialNo FROM fin.StockMoveSerial ms JOIN fin.StockMove m ON m.StockMoveId = ms.StockMoveId
                    WHERE ms.CompanyId = @CompanyId AND ms.SerialNo LIKE @Like AND m.CompanyId = @CompanyId AND m.LocationId = @LocationId) d) x
        WHERE x.Rn > @Skip AND x.Rn <= @Skip + @Take;

    SELECT f.Total, f.ItemId, i.Name AS ItemName, f.SerialNo,      -- State as on Serial Tracking: 1 in stock, 2 with the customer, 3 at a job worker, 0 gone
           CASE WHEN z.Net > 0 THEN CASE WHEN g.Kind = 5 THEN 3 ELSE 1 END WHEN z.VoucherTypeId IN (1, 11) THEN 2 ELSE 0 END AS State,
           CASE WHEN z.Net > 0 THEN g.Name WHEN z.VoucherTypeId IN (1, 11) THEN p.Name END AS WhereName
    FROM #s f JOIN fin.Item i ON i.ItemId = f.ItemId
    OUTER APPLY (SELECT TOP (1) m.Net, m.VoucherTypeId, m.GodownId, m.PartyLedgerId FROM fin.fn_SerialMoves(@CompanyId, @LocationId, f.ItemId, f.SerialNo) m ORDER BY m.MoveDate DESC, m.Seq DESC) z
    LEFT JOIN fin.Godown g ON g.GodownId = z.GodownId LEFT JOIN fin.Ledger p ON p.LedgerId = z.PartyLedgerId
    ORDER BY f.Rn;

    /* vouchers of the branch. From each way of finding at most the newest @Most are taken: words that are in thousands of vouchers
       still answer at once, and the page says "1000+". The numbers are compared as plain characters in capitals, many times faster
       than by the rules of the language. */
    DECLARE @Most INT = 1001, @Plain NVARCHAR(330) = UPPER(@Like);
    CREATE TABLE #t (VoucherTypeId INT PRIMARY KEY);
    INSERT INTO #t (VoucherTypeId)
    SELECT DISTINCT TRY_CONVERT(INT, value) FROM STRING_SPLIT(@Types + ',' + @Returns, ',') WHERE TRY_CONVERT(INT, value) > 0;
    CREATE TABLE #v (VoucherId INT PRIMARY KEY WITH (IGNORE_DUP_KEY = ON), ByAmount BIT, ChequeNo NVARCHAR(60) COLLATE DATABASE_DEFAULT NULL);
    IF EXISTS (SELECT 1 FROM #t)
    BEGIN
        IF @Amount IS NOT NULL
            INSERT INTO #v (VoucherId, ByAmount)
            SELECT TOP (@Most) v.VoucherId, 1 FROM fin.Voucher v
            WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.Amount = @Amount AND v.VoucherTypeId IN (SELECT t.VoucherTypeId FROM #t t)
            ORDER BY v.VoucherDate DESC, v.VoucherId DESC;
        INSERT INTO #v (VoucherId, ByAmount, ChequeNo)
        SELECT TOP (@Most) v.VoucherId, 0, MIN(e.InstrumentNo) FROM fin.VoucherLedgerEntry e JOIN fin.Voucher v ON v.VoucherId = e.VoucherId
        WHERE e.CompanyId = @CompanyId AND e.InstrumentNo IS NOT NULL AND UPPER(e.InstrumentNo) COLLATE Latin1_General_BIN2 LIKE @Plain
          AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId IN (SELECT t.VoucherTypeId FROM #t t)
        GROUP BY v.VoucherId, v.VoucherDate ORDER BY v.VoucherDate DESC, v.VoucherId DESC OPTION (RECOMPILE);
        INSERT INTO #v (VoucherId, ByAmount)
        SELECT TOP (@Most) v.VoucherId, 0 FROM fin.Voucher v
        WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId IN (SELECT t.VoucherTypeId FROM #t t)
          AND (UPPER(v.VoucherNo) COLLATE Latin1_General_BIN2 LIKE @Plain OR UPPER(v.PartyRefNo) COLLATE Latin1_General_BIN2 LIKE @Plain OR UPPER(v.Reference) COLLATE Latin1_General_BIN2 LIKE @Plain)
        ORDER BY v.VoucherDate DESC, v.VoucherId DESC OPTION (RECOMPILE);
        INSERT INTO #v (VoucherId, ByAmount)
        SELECT TOP (@Most) v.VoucherId, 0 FROM #named n JOIN fin.Voucher v ON v.CompanyId = @CompanyId AND v.PartyLedgerId = n.LedgerId
        WHERE v.LocationId = @LocationId AND v.VoucherTypeId IN (SELECT t.VoucherTypeId FROM #t t)
        ORDER BY v.VoucherDate DESC, v.VoucherId DESC OPTION (RECOMPILE);
        -- a voucher without a party is found by its ledgers; cash and bank are in too many to help
        INSERT INTO #v (VoucherId, ByAmount)
        SELECT TOP (@Most) v.VoucherId, 0
        FROM #named n JOIN fin.VoucherLedgerEntry e ON e.CompanyId = @CompanyId AND e.LedgerId = n.LedgerId JOIN fin.Voucher v ON v.VoucherId = e.VoucherId
        WHERE ISNULL(n.Kind, 0) NOT IN (2, 3) AND v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.PartyLedgerId IS NULL AND v.VoucherTypeId IN (SELECT t.VoucherTypeId FROM #t t)
        GROUP BY v.VoucherId, v.VoucherDate ORDER BY v.VoucherDate DESC, v.VoucherId DESC OPTION (RECOMPILE);
    END

    SELECT x.ByAmount, x.Total, x.VoucherId, CAST(v.VoucherTypeId AS INT) AS VoucherTypeId, t.Name AS TypeName, x.WithItems, v.VoucherNo, v.VoucherDate, v.Amount, CAST(v.Status AS INT) AS Status,
           COALESCE(p.Name, e.Name) AS Name, v.PartyRefNo, v.Reference, x.ChequeNo
    FROM (SELECT f.VoucherId, f.ByAmount, f.ChequeNo, w.WithItems, COUNT(*) OVER (PARTITION BY f.ByAmount) AS Total,
                 ROW_NUMBER() OVER (PARTITION BY f.ByAmount ORDER BY v.VoucherDate DESC, v.VoucherId DESC) AS Rn
          FROM #v f JOIN fin.Voucher v ON v.VoucherId = f.VoucherId
          CROSS APPLY (SELECT CAST(CASE WHEN v.VoucherTypeId IN (7, 8) AND EXISTS (SELECT 1 FROM fin.VoucherItem i WHERE i.VoucherId = v.VoucherId) THEN 1 ELSE 0 END AS BIT) AS WithItems) w
          WHERE (w.WithItems = 0 AND v.VoucherTypeId IN (SELECT TRY_CONVERT(INT, value) FROM STRING_SPLIT(@Types, ',')))
             OR (w.WithItems = 1 AND v.VoucherTypeId IN (SELECT TRY_CONVERT(INT, value) FROM STRING_SPLIT(@Returns, ',')))) x
    JOIN fin.Voucher v ON v.VoucherId = x.VoucherId
    JOIN fin.VoucherType t ON t.VoucherTypeId = v.VoucherTypeId
    LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId AND p.CompanyId = v.CompanyId
    OUTER APPLY (SELECT TOP (1) l.Name FROM fin.VoucherLedgerEntry q JOIN fin.Ledger l ON l.LedgerId = q.LedgerId JOIN fin.AccountGroup g ON g.GroupId = l.GroupId
                 WHERE q.VoucherId = v.VoucherId ORDER BY CASE WHEN g.LedgerKind IN (2, 3) THEN 1 ELSE 0 END, q.Amount DESC, q.LineNum) e
    WHERE x.Rn > @Skip AND x.Rn <= @Skip + @Take
    ORDER BY x.ByAmount DESC, x.Rn;
END
GO

SET NOEXEC OFF;
GO
