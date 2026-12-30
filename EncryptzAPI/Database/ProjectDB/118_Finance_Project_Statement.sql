/* =============================================================================
   ProjectDB · 118 · Finance › Reports › Project Statement (page 50), and the project of a purchase

   What each project (and cost centre) of the branch earned and what it cost in a period:
     income − cost of the goods sold − material issued − expenses = profit

   WHERE THE FIGURES COME FROM (nothing is stored for the report)
     Income      the postings on income ledgers (sales without GST, less returns), with the project on them
     Goods sold  the cost of the goods on sales invoices and returns, as in Gross Profit (fin.fn_GrossProfitLines)
     Material    issued less taken back, as in Project Material (fin.fn_ProjectMaterialMoves)
     Expenses    the postings on expense ledgers. Goods on a purchase are NOT an expense here: they go into stock and count when
                 they are sold or issued. Of a purchase only its services and the charges that are not in the cost of goods count.
     A sales voucher whose cost is not known is left out whole and named, as in Gross Profit.
     The General project of a branch and an empty project are both "not for a project" (0).

   ADDS
     fin.sp_ProjectStatement      1 the list, 2 the statement of some projects or of a cost centre, 3 the vouchers of a line
   CHANGES
     fin.sp_Voucher_SetProject    also a purchase (2) and a purchase return (8), which has the project of its bill

   sp_Purchase_Save and sp_PurchaseReturn_Save are not touched: a purchase without a project is saved exactly as before.

   Runs AFTER 117. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in Users & Roles (MainDB 137); the
   Project box shows on Purchase only when the branch has a project of its own besides General.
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
ELSE IF OBJECT_ID('fin.fn_GrossProfitLines') IS NULL OR OBJECT_ID('fin.fn_ProjectMaterialMoves') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 116 and 117 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The project of a sales invoice or a purchase. A return takes the project of what it returns.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Voucher_SetProject
    @CompanyId    INT,
    @LocationId   INT,
    @VoucherId    INT,
    @FinProjectId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @type SMALLINT, @old INT, @cc INT, @name NVARCHAR(150), @return BIT;
    SELECT @type = VoucherTypeId, @old = FinProjectId FROM fin.Voucher
    WHERE VoucherId = @VoucherId AND CompanyId = @CompanyId AND LocationId = @LocationId AND VoucherTypeId IN (1, 2, 7, 8) AND Status <> 3;
    IF @type IS NULL THROW 51000, N'Invoice not found in this branch.', 1;
    SET @return = CASE WHEN @type IN (7, 8) THEN 1 ELSE 0 END;
    IF @return = 1
        SELECT @FinProjectId = CASE WHEN COUNT(DISTINCT ISNULL(sv.FinProjectId, 0)) = 1 THEN MAX(sv.FinProjectId) END
        FROM fin.VoucherItem x JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
        WHERE x.VoucherId = @VoucherId;
    IF @FinProjectId IS NOT NULL
    BEGIN
        SELECT @cc = p.CostCentreId, @name = p.Name FROM fin.Project p
        WHERE p.FinProjectId = @FinProjectId AND p.CompanyId = @CompanyId AND p.LocationId = @LocationId
          AND ((p.IsActive = 1 AND p.Status = 1) OR p.FinProjectId = @old OR @return = 1);
        IF @cc IS NULL THROW 51000, N'Choose an open project of this branch.', 1;
    END

    BEGIN TRANSACTION;
    IF ISNULL(@old, 0) <> ISNULL(@FinProjectId, 0)
        UPDATE fin.Voucher SET FinProjectId = @FinProjectId WHERE VoucherId = @VoucherId;
    UPDATE e SET CostCentreId = @cc, FinProjectId = @FinProjectId
    FROM fin.VoucherLedgerEntry e JOIN fin.Ledger l ON l.LedgerId = e.LedgerId JOIN fin.AccountGroup g ON g.GroupId = l.GroupId AND g.Nature IN (3, 4)
    WHERE e.VoucherId = @VoucherId AND ISNULL(e.FinProjectId, 0) <> ISNULL(@FinProjectId, 0);
    UPDATE p SET CostCentreId = @cc, FinProjectId = @FinProjectId
    FROM fin.Posting p JOIN fin.Ledger l ON l.LedgerId = p.LedgerId JOIN fin.AccountGroup g ON g.GroupId = l.GroupId AND g.Nature IN (3, 4)
    WHERE p.VoucherId = @VoucherId AND ISNULL(p.FinProjectId, 0) <> ISNULL(@FinProjectId, 0);
    IF @name IS NOT NULL
        UPDATE a SET Snapshot = JSON_MODIFY(a.Snapshot, '$.project', @name)
        FROM fin.VoucherAudit a
        WHERE a.VoucherId = @VoucherId AND a.CompanyId = @CompanyId AND ISJSON(a.Snapshot) = 1
          AND a.Version = (SELECT MAX(b.Version) FROM fin.VoucherAudit b WHERE b.VoucherId = @VoucherId);
    COMMIT TRANSACTION;
END
GO

/* -----------------------------------------------------------------------------
   2. The report
      @View      1 the list, 2 the statement, 3 the vouchers of one line
      @Projects  JSON [3, 0]: only these projects, 0 = not for a project; NULL = all
      @Section   1 income, 2 goods sold, 3 material, 4 expenses
      @Kind      'L' a ledger, 'I' an item, 'G' the goods sold; @RefId its id
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ProjectStatement
    @CompanyId    INT,
    @LocationId   INT,
    @From         DATE,
    @To           DATE,
    @View         TINYINT = 1,
    @Projects     NVARCHAR(MAX) = NULL,
    @CostCentreId INT = NULL,
    @Section      TINYINT = NULL,
    @Kind         CHAR(1) = NULL,
    @RefId        INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @cc0 INT = (SELECT TOP (1) CostCentreId FROM fin.CostCentre WHERE CompanyId = @CompanyId AND LocationId = @LocationId ORDER BY IsDefault DESC, CostCentreId);
    DECLARE @purchase INT = (SELECT TOP (1) LedgerId FROM fin.Ledger WHERE CompanyId = @CompanyId AND SystemKey = 'PURCHASE' ORDER BY LedgerId);
    DECLARE @booksStart DATE = (SELECT TOP (1) StartDate FROM fin.FinancialYear WHERE CompanyId = @CompanyId ORDER BY IsBooksStartYear DESC, StartDate);

    CREATE TABLE #x (VoucherId INT NULL, Day DATE, Section TINYINT, Kind CHAR(1), RefId INT, Qty DECIMAL(18,4), Amount DECIMAL(18,2), FinProjectId INT NULL, CostCentreId INT NULL, NoCost BIT DEFAULT (0));
    CREATE TABLE #l (LedgerId INT PRIMARY KEY, Nature TINYINT);
    INSERT INTO #l SELECT l.LedgerId, g.Nature FROM fin.Ledger l JOIN fin.AccountGroup g ON g.GroupId = l.GroupId AND g.CompanyId = @CompanyId WHERE l.CompanyId = @CompanyId AND g.Nature IN (3, 4);

    /* income and expense ledgers */
    INSERT INTO #x (VoucherId, Day, Section, Kind, RefId, Qty, Amount, FinProjectId, CostCentreId)
    SELECT p.VoucherId, p.PostDate, CASE l.Nature WHEN 3 THEN 1 ELSE 4 END, 'L', p.LedgerId, 0, SUM(CASE l.Nature WHEN 3 THEN p.Credit - p.Debit ELSE p.Debit - p.Credit END), p.FinProjectId, p.CostCentreId
    FROM #l l
    JOIN fin.Posting p ON p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND p.LedgerId = l.LedgerId AND p.PostDate >= @From AND p.PostDate <= @To
    GROUP BY p.VoucherId, p.PostDate, l.Nature, p.LedgerId, p.FinProjectId, p.CostCentreId
    OPTION (RECOMPILE);

    /* the openings of those ledgers when the period begins with the books, as Profit & Loss has them */
    IF @From <= @booksStart
    BEGIN
        INSERT INTO #x (Day, Section, Kind, RefId, Qty, Amount, FinProjectId, CostCentreId)
        SELECT @booksStart, CASE l.Nature WHEN 3 THEN 1 ELSE 4 END, 'L', o.LedgerId, 0, CASE WHEN (l.Nature = 3 AND o.DrCr = 'C') OR (l.Nature = 4 AND o.DrCr = 'D') THEN o.Amount ELSE -o.Amount END, o.FinProjectId, o.CostCentreId
        FROM fin.OpeningSplit o JOIN #l l ON l.LedgerId = o.LedgerId
        WHERE o.CompanyId = @CompanyId AND o.LocationId = @LocationId AND EXISTS (SELECT 1 FROM fin.LedgerOpening h WHERE h.LedgerId = o.LedgerId AND h.LocationId = @LocationId AND h.CompanyId = @CompanyId);
        INSERT INTO #x (Day, Section, Kind, RefId, Qty, Amount)
        SELECT @booksStart, CASE l.Nature WHEN 3 THEN 1 ELSE 4 END, 'L', o.LedgerId, 0,
               CASE WHEN (l.Nature = 3 AND o.DrCr = 'C') OR (l.Nature = 4 AND o.DrCr = 'D') THEN o.Amount ELSE -o.Amount END - ISNULL((SELECT SUM(s.Amount) FROM #x s WHERE s.VoucherId IS NULL AND s.RefId = o.LedgerId), 0)
        FROM fin.LedgerOpening o JOIN #l l ON l.LedgerId = o.LedgerId
        WHERE o.CompanyId = @CompanyId AND o.LocationId = @LocationId AND o.Amount <> 0;
    END

    /* purchases and purchase returns with items: the goods go into (out of) stock, only the services are an expense */
    SELECT v.VoucherId, v.VoucherTypeId, v.VoucherDate, v.FinProjectId, l.LedgerId, ISNULL(p.Net, 0) - ISNULL(c.Same, 0) AS Items, ISNULL(e.InCost, 0) AS InCost,
           i.Goods, i.Services, i.Moved, i.RateOnly, i.FirstService, CONVERT(INT, NULL) AS CostCentreId
    INTO #b
    FROM fin.Voucher v
    JOIN #l l ON l.LedgerId = ISNULL(v.ItemLedgerId, @purchase) AND l.Nature = 4
    CROSS APPLY (SELECT ISNULL(SUM(x.StockValue), 0) AS Goods, COUNT(x.StockValue) AS Moved,
                        ISNULL(SUM(CASE WHEN x.StockValue IS NULL AND k.S = 1 THEN x.Taxable - ISNULL(x.ChargeShare, 0) END), 0) AS Services,
                        ISNULL(SUM(CASE WHEN x.StockValue IS NULL AND k.S = 0 THEN x.Taxable END), 0) AS RateOnly,
                        MIN(CASE WHEN x.StockValue IS NULL AND k.S = 1 THEN x.LineNum END) AS FirstService, COUNT(*) AS Lines
                 FROM fin.VoucherItem x JOIN fin.Item t ON t.ItemId = x.ItemId CROSS APPLY (SELECT CASE WHEN t.Kind = 1 AND t.MaintainStock = 1 THEN 0 ELSE 1 END AS S) k
                 WHERE x.VoucherId = v.VoucherId) i
    OUTER APPLY (SELECT SUM(q.Debit - q.Credit) AS Net FROM fin.Posting q WHERE q.VoucherId = v.VoucherId AND q.LedgerId = l.LedgerId) p
    OUTER APPLY (SELECT SUM(h.Amount) AS Same FROM fin.VoucherCharge h WHERE h.VoucherId = v.VoucherId AND h.LedgerId = l.LedgerId) c
    OUTER APPLY (SELECT SUM(h.Amount) AS InCost FROM fin.VoucherCharge h WHERE h.VoucherId = v.VoucherId AND h.AddToCost = 1) e
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId IN (2, 8) AND v.Status = 1 AND v.VoucherDate >= @From AND v.VoucherDate <= @To AND i.Lines > 0
    OPTION (RECOMPILE);
    UPDATE b SET CostCentreId = p.CostCentreId FROM #b b JOIN fin.Project p ON p.FinProjectId = b.FinProjectId;

    INSERT INTO #x (VoucherId, Day, Section, Kind, RefId, Qty, Amount, FinProjectId, CostCentreId)
    -- the items leave the purchase ledger (a price difference of goods that did not move stays)
    SELECT b.VoucherId, b.VoucherDate, 4, 'L', b.LedgerId, 0, -b.Items - CASE b.VoucherTypeId WHEN 8 THEN b.RateOnly ELSE 0 END, b.FinProjectId, b.CostCentreId FROM #b b
    UNION ALL   -- a charge that is in the cost of the goods leaves its ledger
    SELECT b.VoucherId, b.VoucherDate, 4, 'L', h.LedgerId, 0, -h.Amount, b.FinProjectId, b.CostCentreId
    FROM #b b JOIN fin.VoucherCharge h ON h.VoucherId = b.VoucherId AND h.AddToCost = 1 JOIN #l l ON l.LedgerId = h.LedgerId AND l.Nature = 4
    UNION ALL   -- each service; the first one also has the GST that is no credit and the services' part of the charges
    SELECT b.VoucherId, b.VoucherDate, 4, 'I', x.ItemId, 0,
           CASE b.VoucherTypeId WHEN 2 THEN 1 ELSE -1 END * (x.Taxable - ISNULL(x.ChargeShare, 0))
           + CASE WHEN x.LineNum <> b.FirstService THEN 0 WHEN b.VoucherTypeId = 2 THEN b.Items + b.InCost - b.Goods - b.Services WHEN b.Moved = 0 THEN b.Items + b.Services + b.RateOnly ELSE 0 END,
           b.FinProjectId, b.CostCentreId
    FROM #b b JOIN fin.VoucherItem x ON x.VoucherId = b.VoucherId AND x.StockValue IS NULL JOIN fin.Item t ON t.ItemId = x.ItemId AND NOT (t.Kind = 1 AND t.MaintainStock = 1);

    /* the cost of what was sold; a voucher whose cost is not known is left out */
    SELECT g.VoucherId, SUM(g.Cost) AS Cost, MAX(g.State) AS State, MAX(g.FinProjectId) AS FinProjectId, SUM(g.Sales) AS Sales
    INTO #g FROM fin.fn_GrossProfitLines(@CompanyId, @LocationId, @From, @To, NULL) g GROUP BY g.VoucherId OPTION (RECOMPILE);
    INSERT INTO #x (VoucherId, Day, Section, Kind, RefId, Qty, Amount, FinProjectId)
    SELECT g.VoucherId, v.VoucherDate, 2, 'G', 0, 0, g.Cost, g.FinProjectId FROM #g g JOIN fin.Voucher v ON v.VoucherId = g.VoucherId WHERE g.State <> 2 AND g.Cost <> 0;
    DELETE x FROM #x x JOIN #g g ON g.VoucherId = x.VoucherId AND g.State = 2;

    /* material */
    INSERT INTO #x (VoucherId, Day, Section, Kind, RefId, Qty, Amount, FinProjectId, NoCost)
    SELECT m.VoucherId, v.VoucherDate, 3, 'I', m.ItemId, CASE m.Kind WHEN 1 THEN m.Qty ELSE -m.Qty END, CASE m.Kind WHEN 1 THEN m.Value ELSE -m.Value END, m.FinProjectId, m.NoCost
    FROM fin.fn_ProjectMaterialMoves(@CompanyId, @LocationId, @From, @To) m JOIN fin.Voucher v ON v.VoucherId = m.VoucherId
    OPTION (RECOMPILE);

    /* General and empty are the same; a project brings its cost centre */
    UPDATE x SET CostCentreId = ISNULL(p.CostCentreId, ISNULL(x.CostCentreId, @cc0)), FinProjectId = CASE WHEN p.IsDefault = 0 THEN p.FinProjectId ELSE 0 END
    FROM #x x LEFT JOIN fin.Project p ON p.FinProjectId = x.FinProjectId;
    UPDATE g SET FinProjectId = CASE WHEN p.IsDefault = 0 THEN p.FinProjectId ELSE 0 END FROM #g g LEFT JOIN fin.Project p ON p.FinProjectId = g.FinProjectId;

    IF @Projects IS NOT NULL
    BEGIN
        DELETE FROM #x WHERE FinProjectId NOT IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(@Projects) WHERE TRY_CONVERT(INT, value) IS NOT NULL);
        DELETE FROM #g WHERE FinProjectId NOT IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(@Projects) WHERE TRY_CONVERT(INT, value) IS NOT NULL);
    END
    IF @CostCentreId IS NOT NULL
    BEGIN
        DELETE FROM #x WHERE CostCentreId <> @CostCentreId;
        DELETE g FROM #g g LEFT JOIN fin.Project p ON p.FinProjectId = g.FinProjectId WHERE ISNULL(p.CostCentreId, @cc0) <> @CostCentreId;
    END

    SELECT x.VoucherId, x.Day, x.Section, x.Kind, x.RefId, SUM(x.Qty) AS Qty, SUM(x.Amount) AS Amount, x.FinProjectId, x.CostCentreId, MAX(CONVERT(INT, x.NoCost)) AS NoCost
    INTO #y FROM #x x
    GROUP BY x.VoucherId, x.Day, x.Section, x.Kind, x.RefId, x.FinProjectId, x.CostCentreId
    HAVING SUM(x.Amount) <> 0 OR SUM(x.Qty) <> 0;

    IF @View = 3
    BEGIN
        SELECT y.VoucherId, v.VoucherTypeId, t.Name AS TypeName, v.VoucherNo, y.Day AS VoucherDate, l.Name AS PartyName, v.Narration, SUM(y.Qty) AS Qty, SUM(y.Amount) AS Amount,
               CAST(CASE WHEN EXISTS (SELECT 1 FROM fin.VoucherItem vi WHERE vi.VoucherId = y.VoucherId) THEN 1 ELSE 0 END AS BIT) AS WithItems
        FROM #y y
        LEFT JOIN fin.Voucher v ON v.VoucherId = y.VoucherId
        LEFT JOIN fin.VoucherType t ON t.VoucherTypeId = v.VoucherTypeId
        LEFT JOIN fin.Ledger l ON l.LedgerId = v.PartyLedgerId
        WHERE y.Section = @Section AND y.Kind = @Kind AND y.RefId = @RefId
        GROUP BY y.VoucherId, v.VoucherTypeId, t.Name, v.VoucherNo, y.Day, l.Name, v.Narration, v.SeqNo
        ORDER BY y.Day, v.VoucherTypeId, v.SeqNo, y.VoucherId;
        RETURN;
    END

    IF @View = 2
    BEGIN
        SELECT y.FinProjectId, y.Section, y.Kind, y.RefId, CASE WHEN y.Kind = 'G' THEN N'Goods on the invoices' WHEN y.Kind = 'I' THEN i.Name ELSE l.Name END AS Name,
               SUM(y.Qty) AS Qty, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals, SUM(y.Amount) AS Amount,
               COUNT(DISTINCT y.VoucherId) AS Vouchers, CASE WHEN COUNT(DISTINCT y.VoucherId) = 1 THEN MAX(v.VoucherNo) END AS VoucherNo, CAST(MAX(y.NoCost) AS BIT) AS NoCost
        FROM #y y
        LEFT JOIN fin.Voucher v ON v.VoucherId = y.VoucherId
        LEFT JOIN fin.Ledger l ON y.Kind = 'L' AND l.LedgerId = y.RefId
        LEFT JOIN fin.Item i ON y.Kind = 'I' AND i.ItemId = y.RefId
        LEFT JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
        GROUP BY y.FinProjectId, y.Section, y.Kind, y.RefId, i.Name, l.Name, u.Symbol, u.Decimals
        HAVING SUM(y.Amount) <> 0 OR SUM(y.Qty) <> 0 OR MAX(y.NoCost) = 1
        ORDER BY y.Section, SUM(y.Amount) DESC, 5;

        SELECT YEAR(y.Day) * 100 + MONTH(y.Day) AS Ym, SUM(CASE WHEN y.Section = 1 THEN y.Amount ELSE 0 END) AS Income, SUM(CASE WHEN y.Section > 1 THEN y.Amount ELSE 0 END) AS Cost
        FROM #y y GROUP BY YEAR(y.Day) * 100 + MONTH(y.Day) ORDER BY Ym;

        /* what the customers still owe on the invoices of the projects, today; NULL when a customer is not kept bill by bill */
        SELECT v.FinProjectId, COUNT(*) AS Invoices, CASE WHEN MIN(CONVERT(INT, l.IsBillWise)) = 1 THEN SUM(ISNULL(d.Due, 0)) END AS Due
        FROM fin.Voucher v
        LEFT JOIN fin.Ledger l ON l.LedgerId = v.PartyLedgerId
        OUTER APPLY (SELECT SUM(r.Amount - s.Settled) AS Due
                     FROM fin.BillAllocation r
                     CROSS APPLY (SELECT ISNULL(SUM(a.Amount), 0) AS Settled FROM fin.BillAllocation a JOIN fin.Voucher av ON av.VoucherId = a.VoucherId AND av.Status <> 3 WHERE a.AgainstAllocationId = r.AllocationId) s
                     WHERE r.VoucherId = v.VoucherId AND r.AllocType = 2 AND r.DrCr = 'D') d
        WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId = 1 AND v.Status = 1
          AND v.FinProjectId IN (SELECT TRY_CONVERT(INT, value) FROM OPENJSON(ISNULL(@Projects, N'[]')))
        GROUP BY v.FinProjectId;
    END
    ELSE
        SELECT y.FinProjectId, y.CostCentreId, SUM(CASE y.Section WHEN 1 THEN y.Amount ELSE 0 END) AS Income, SUM(CASE y.Section WHEN 2 THEN y.Amount ELSE 0 END) AS Goods,
               SUM(CASE y.Section WHEN 3 THEN y.Amount ELSE 0 END) AS Material, SUM(CASE y.Section WHEN 4 THEN y.Amount ELSE 0 END) AS Expenses
        FROM #y y GROUP BY y.FinProjectId, y.CostCentreId;

    SELECT p.FinProjectId, p.Name, p.CostCentreId, l.Name AS CustomerName, p.StartDate, p.EndDate, CAST(CASE WHEN p.IsActive = 1 AND p.Status = 1 THEN 1 ELSE 0 END AS BIT) AS IsOpen
    FROM fin.Project p LEFT JOIN fin.Ledger l ON l.LedgerId = p.CustomerLedgerId
    WHERE p.CompanyId = @CompanyId AND p.LocationId = @LocationId AND p.IsDefault = 0 ORDER BY p.Name;
    SELECT CostCentreId, Name, IsDefault FROM fin.CostCentre WHERE CompanyId = @CompanyId AND LocationId = @LocationId ORDER BY IsDefault, Name;

    SELECT TOP (5) h.VoucherNo, g.Sales, COUNT(*) OVER () AS Vouchers,
           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), i.Name), N', ') FROM (SELECT DISTINCT f.ItemId FROM fin.fn_GrossProfitLines(@CompanyId, @LocationId, @From, @To, g.VoucherId) f WHERE f.State = 2) d JOIN fin.Item i ON i.ItemId = d.ItemId) AS Items
    FROM #g g JOIN fin.Voucher h ON h.VoucherId = g.VoucherId WHERE g.State = 2 ORDER BY h.VoucherDate, h.VoucherId;

    SELECT q.ItemId, i.Name FROM fin.CostRecalcQueue q JOIN fin.Item i ON i.ItemId = q.ItemId WHERE q.CompanyId = @CompanyId AND q.LocationId = @LocationId ORDER BY i.Name;
END
GO

PRINT 'Finance Project Statement (page 50) is in place.';
GO
SET NOEXEC OFF;
GO
