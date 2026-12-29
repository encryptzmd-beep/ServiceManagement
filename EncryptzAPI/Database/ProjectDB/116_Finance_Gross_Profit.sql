/* =============================================================================
   ProjectDB · 116 · Finance › Reports › Gross Profit (page 48), and the project of a sales invoice

   What was earned on the sales of the branch in a period, by invoice, item and project: the sales without GST, less the
   cost the goods left the stock at (the cost of the Stock Summary). Nothing is stored for the report.

   ADDS
     fin.Voucher.FinProjectId         the project a sales invoice belongs to (empty = none); a sales return has its invoice's
     fin.fn_GrossProfitLines          every sales line of the vouchers of a period with its cost
     fin.sp_GrossProfit               the report: by invoice, by item, by project, or the lines of one voucher
     fin.sp_Voucher_SetProject        the project of an invoice, also on its income postings and in its history

   sp_SalesInvoice_Save and sp_SalesReturn_Save are not touched: an invoice without a project is saved exactly as before.

   Runs AFTER 115. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in Users & Roles (MainDB 135); the
   Project box shows on the Sales Invoice only when the branch has a project of its own besides General.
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
ELSE IF OBJECT_ID('fin.sp_StockAnalysis_Movement') IS NULL OR OBJECT_ID('fin.Project') IS NULL OR COL_LENGTH('fin.Voucher', 'DcStockOut') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run 62 to 115 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

IF COL_LENGTH('fin.Voucher', 'FinProjectId') IS NULL
    ALTER TABLE fin.Voucher ADD FinProjectId INT NULL CONSTRAINT FK_fin_Voucher_Project REFERENCES fin.Project (FinProjectId);
GO

/* -----------------------------------------------------------------------------
   The sales lines of a period (or of one voucher).
     Sales invoice   the taxable value of the line, with its share of the charges. The cost is the value its stock went out at:
                     with the invoice, or with the delivery note it was picked from (then the part that is invoiced)
     Sales return    the same with a minus; the project is the one of the invoice it came back from
     A credit or debit note without goods: what it takes from (or adds to) the sales and direct incomes; it has no item
   Kind 1 invoice, 2 return, 3 note. State 0 the cost is known, 1 a service or an item kept without stock (no cost), 2 goods
   whose cost is not known.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_GrossProfitLines (@CompanyId INT, @LocationId INT, @From DATE, @To DATE, @VoucherId INT)
RETURNS TABLE
AS
RETURN
    SELECT v.VoucherId, x.LineNum, CONVERT(TINYINT, CASE v.VoucherTypeId WHEN 1 THEN 1 ELSE 2 END) AS Kind, x.ItemId,
           CASE v.VoucherTypeId WHEN 1 THEN 1 ELSE -1 END * CONVERT(DECIMAL(18,4), x.Qty * x.Factor) AS Qty,
           CASE v.VoucherTypeId WHEN 1 THEN 1 ELSE -1 END * ISNULL(x.Taxable, 0) AS Sales,
           CASE v.VoucherTypeId WHEN 1 THEN 1 ELSE -1 END * CONVERT(DECIMAL(18,2), CASE
               WHEN m.Qty IS NULL THEN 0
               WHEN dv.VoucherId IS NOT NULL THEN ROUND(m.Value * (x.Qty * x.Factor) / NULLIF(m.Qty, 0), 2)
               ELSE m.Value END) AS Cost,
           CONVERT(TINYINT, CASE WHEN m.Qty IS NULL AND (i.MaintainStock = 0 OR v.VoucherTypeId = 7) THEN 1 WHEN ISNULL(m.Value, 0) = 0 THEN 2 ELSE 0 END) AS State,
           CASE v.VoucherTypeId WHEN 1 THEN v.FinProjectId ELSE sv.FinProjectId END AS FinProjectId
    FROM fin.Voucher v
    JOIN fin.VoucherItem x ON x.VoucherId = v.VoucherId
    JOIN fin.Item i ON i.ItemId = x.ItemId
    LEFT JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId
    LEFT JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId AND sv.VoucherTypeId = 1
    LEFT JOIN fin.Voucher dv ON dv.VoucherId = s.VoucherId AND v.VoucherTypeId = 1 AND dv.VoucherTypeId = 11 AND dv.DcStockOut = 1
    OUTER APPLY (SELECT SUM(k.QtyIn + k.QtyOut) AS Qty, SUM(k.Value) AS Value
                 FROM fin.StockMove k
                 WHERE k.CompanyId = @CompanyId AND k.SourceKind = 1
                   AND k.SourceId = ISNULL(dv.VoucherId, v.VoucherId) AND k.SourceLine = CASE WHEN dv.VoucherId IS NULL THEN x.LineNum ELSE s.LineNum END) m
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId IN (1, 7) AND v.Status = 1
      AND v.VoucherDate >= @From AND v.VoucherDate <= @To AND (@VoucherId IS NULL OR v.VoucherId = @VoucherId)
    UNION ALL
    SELECT v.VoucherId, 1, 3, NULL, 0, SUM(p.Credit - p.Debit), 0, 1, MAX(p.FinProjectId)
    FROM fin.Voucher v
    JOIN fin.Posting p ON p.VoucherId = v.VoucherId
    JOIN fin.Ledger l ON l.LedgerId = p.LedgerId
    JOIN fin.AccountGroup g ON g.GroupId = l.GroupId AND g.Nature = 3 AND g.AffectsGrossProfit = 1
    WHERE v.CompanyId = @CompanyId AND v.LocationId = @LocationId AND v.VoucherTypeId IN (7, 8) AND v.Status = 1
      AND v.VoucherDate >= @From AND v.VoucherDate <= @To AND (@VoucherId IS NULL OR v.VoucherId = @VoucherId)
      AND NOT EXISTS (SELECT 1 FROM fin.VoucherItem x WHERE x.VoucherId = v.VoucherId)
    GROUP BY v.VoucherId
    HAVING SUM(p.Credit - p.Debit) <> 0;
GO

/* -----------------------------------------------------------------------------
   The report.
     @View 1 by invoice, 2 by item, 3 by project, 4 the lines of @VoucherId
     @ItemId, @FinProjectId   only that item (0 = the notes without goods) or project (0 = no project)
   A voucher with goods whose cost is not known is left out of every total and of the items and projects; it is listed by
   invoice and told in result 3. So the three views add up to the same.
     1  the totals   2  the rows   3  the vouchers left out (at most 5, with how many)   4  the item groups (by item)
     5  the items whose cost is being worked out
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_GrossProfit
    @CompanyId    INT,
    @LocationId   INT,
    @From         DATE,
    @To           DATE,
    @View         TINYINT = 1,
    @ItemId       INT = NULL,
    @FinProjectId INT = NULL,
    @VoucherId    INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    IF @View = 4
    BEGIN
        SELECT x.LineNum, x.ItemId, i.Name, x.Kind, x.Qty, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals, x.Sales, x.Cost, x.State
        FROM fin.fn_GrossProfitLines(@CompanyId, @LocationId, '19000101', '99991231', @VoucherId) x
        LEFT JOIN fin.Item i ON i.ItemId = x.ItemId
        LEFT JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
        ORDER BY x.LineNum
        OPTION (RECOMPILE);
        RETURN;
    END

    SELECT x.VoucherId, x.Kind, x.ItemId, x.Qty, x.Sales, x.Cost, x.State, x.FinProjectId,
           MAX(CASE WHEN x.State = 2 THEN 1 ELSE 0 END) OVER (PARTITION BY x.VoucherId) AS LeftOut
    INTO #x
    FROM fin.fn_GrossProfitLines(@CompanyId, @LocationId, @From, @To, NULL) x
    OPTION (RECOMPILE);

    IF @ItemId IS NOT NULL       DELETE FROM #x WHERE ISNULL(ItemId, 0) <> @ItemId;
    IF @FinProjectId IS NOT NULL DELETE FROM #x WHERE ISNULL(FinProjectId, 0) <> @FinProjectId;

    SELECT x.VoucherId, MIN(x.Kind) AS Kind, SUM(x.Sales) AS Sales, SUM(x.Cost) AS Cost, MAX(x.LeftOut) AS LeftOut,
           MIN(CASE WHEN x.State = 1 THEN 1 ELSE 0 END) AS NoCost, MAX(x.FinProjectId) AS FinProjectId
    INTO #v FROM #x x GROUP BY x.VoucherId;

    SELECT COUNT(*) AS Vouchers, ISNULL(SUM(v.Sales), 0) AS Sales, ISNULL(SUM(v.Cost), 0) AS Cost,
           ISNULL(SUM(CASE WHEN v.Kind = 1 AND v.Sales < v.Cost THEN 1 ELSE 0 END), 0) AS BelowCount,
           ISNULL(SUM(CASE WHEN v.Kind = 1 AND v.Sales < v.Cost THEN v.Cost - v.Sales END), 0) AS BelowLoss
    FROM #v v WHERE v.LeftOut = 0;

    IF @View = 2
        SELECT x.ItemId, i.Name, i.Code, i.ItemGroupId, u.Symbol AS UnitSymbol, CONVERT(INT, u.Decimals) AS Decimals,
               SUM(x.Qty) AS Qty, SUM(x.Sales) AS Sales, SUM(x.Cost) AS Cost, CAST(MIN(CASE WHEN x.State = 1 THEN 1 ELSE 0 END) AS BIT) AS NoCost
        FROM #x x
        LEFT JOIN fin.Item i ON i.ItemId = x.ItemId
        LEFT JOIN fin.Unit u ON u.UnitId = i.BaseUnitId
        WHERE x.LeftOut = 0
        GROUP BY x.ItemId, i.Name, i.Code, i.ItemGroupId, u.Symbol, u.Decimals
        ORDER BY SUM(x.Sales) - SUM(x.Cost) DESC, i.Name;
    ELSE IF @View = 3
        SELECT x.FinProjectId, p.Name, c.Name AS CostCentre, COUNT(DISTINCT x.VoucherId) AS Vouchers, SUM(x.Sales) AS Sales, SUM(x.Cost) AS Cost,
               CAST(MIN(CASE WHEN x.State = 1 THEN 1 ELSE 0 END) AS BIT) AS NoCost
        FROM #x x
        LEFT JOIN fin.Project p ON p.FinProjectId = x.FinProjectId
        LEFT JOIN fin.CostCentre c ON c.CostCentreId = p.CostCentreId
        WHERE x.LeftOut = 0
        GROUP BY x.FinProjectId, p.Name, c.Name
        ORDER BY CASE WHEN x.FinProjectId IS NULL THEN 1 ELSE 0 END, SUM(x.Sales) - SUM(x.Cost) DESC, p.Name;
    ELSE
        SELECT v.VoucherId, h.VoucherTypeId, h.VoucherNo, h.VoucherDate, h.PartyLedgerId, v.Kind, l.Name AS PartyName, p.Name AS ProjectName, s.Name AS SalesmanName,
               v.Sales, v.Cost, CAST(v.LeftOut AS BIT) AS CostUnknown, CAST(v.NoCost AS BIT) AS NoCost, t.Items
        FROM #v v
        JOIN fin.Voucher h ON h.VoucherId = v.VoucherId
        LEFT JOIN fin.Ledger l ON l.LedgerId = h.PartyLedgerId
        LEFT JOIN fin.Project p ON p.FinProjectId = v.FinProjectId
        LEFT JOIN fin.Salesman s ON s.SalesmanId = h.SalesmanId
        LEFT JOIN (SELECT d.VoucherId, STRING_AGG(CONVERT(NVARCHAR(MAX), i.Name), N' · ') AS Items
                   FROM (SELECT DISTINCT VoucherId, ItemId FROM #x WHERE ItemId IS NOT NULL) d JOIN fin.Item i ON i.ItemId = d.ItemId
                   GROUP BY d.VoucherId) t ON t.VoucherId = v.VoucherId
        ORDER BY h.VoucherDate, h.VoucherTypeId, h.SeqNo, h.VoucherId;

    SELECT TOP (5) h.VoucherNo, v.Sales, COUNT(*) OVER () AS Vouchers,
           (SELECT STRING_AGG(CONVERT(NVARCHAR(MAX), i.Name), N', ') FROM (SELECT DISTINCT x.ItemId FROM #x x WHERE x.VoucherId = v.VoucherId AND x.State = 2) d
            JOIN fin.Item i ON i.ItemId = d.ItemId) AS Items
    FROM #v v JOIN fin.Voucher h ON h.VoucherId = v.VoucherId
    WHERE v.LeftOut = 1 ORDER BY h.VoucherDate, h.VoucherId;

    SELECT g.ItemGroupId, g.ParentId, g.Name FROM fin.ItemGroup g WHERE g.CompanyId = @CompanyId AND @View = 2 ORDER BY g.Name;

    SELECT q.ItemId, i.Name FROM fin.CostRecalcQueue q JOIN fin.Item i ON i.ItemId = q.ItemId
    WHERE q.CompanyId = @CompanyId AND q.LocationId = @LocationId ORDER BY i.Name;
END
GO

/* -----------------------------------------------------------------------------
   The project of a sales invoice, set right after it is saved. A sales return takes the project of its invoice (none when it
   takes back from invoices of different projects; the report reads each line's own invoice). The income and expense lines of
   the voucher carry the project and its cost centre, and the newest version in the history names it.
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
    DECLARE @type SMALLINT, @old INT, @cc INT, @name NVARCHAR(150);
    SELECT @type = VoucherTypeId, @old = FinProjectId FROM fin.Voucher
    WHERE VoucherId = @VoucherId AND CompanyId = @CompanyId AND LocationId = @LocationId AND VoucherTypeId IN (1, 7) AND Status <> 3;
    IF @type IS NULL THROW 51000, N'Invoice not found in this branch.', 1;
    IF @type = 7
        SELECT @FinProjectId = CASE WHEN COUNT(DISTINCT ISNULL(sv.FinProjectId, 0)) = 1 THEN MAX(sv.FinProjectId) END
        FROM fin.VoucherItem x JOIN fin.VoucherItem s ON s.VoucherItemId = x.SourceItemId JOIN fin.Voucher sv ON sv.VoucherId = s.VoucherId
        WHERE x.VoucherId = @VoucherId;
    IF @FinProjectId IS NOT NULL
    BEGIN
        SELECT @cc = p.CostCentreId, @name = p.Name FROM fin.Project p
        WHERE p.FinProjectId = @FinProjectId AND p.CompanyId = @CompanyId AND p.LocationId = @LocationId
          AND ((p.IsActive = 1 AND p.Status = 1) OR p.FinProjectId = @old OR @type = 7);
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

PRINT 'Gross Profit report and the project of a sales invoice are ready.';
GO

SET NOEXEC OFF;
GO
