/* =============================================================================
   103_Finance_Closing_Stock.sql   (Finance page 38: Closing Stock)

   The value of the stock of a branch on a date, entered by the user (Tally's closing balance of a
   Stock-in-Hand ledger when accounts are not integrated with inventory). The Profit & Loss and the
   Balance Sheet use the last entry on or before their last day as the closing stock, and the last entry
   before their first day as the opening stock. No entry: the balance of the Stock-in-Hand ledgers, as
   before. Nothing is posted and no cost of goods sold is booked.

     fin.ClosingStock               NEW  one amount per branch and date
     fin.fn_StockValueOn            what the stock movements of a branch are worth at cost on a date
     fin.sp_ClosingStock_List       the entries of a branch, with the stock's own value beside each
     fin.sp_ClosingStock_Value      that value on one date, and the goods received whose bill has not come
     fin.sp_ClosingStock_Save / _Delete   refused on or before the books lock and before the books start
     fin.sp_ClosingStock_ForPeriod  what the Profit & Loss and the Balance Sheet of a period use
     fin.sp_MasterAudit_Search      again (script 87's), names a closing stock on the Audit Trail

   Runs AFTER 102. Run in EACH company database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. No report changes until a closing stock is entered.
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
ELSE IF OBJECT_ID('fin.StockCostState') IS NULL OR OBJECT_ID('fin.fn_BooksLockedUpTo') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no stock costing yet. Run script 102 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. The entries
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.ClosingStock') IS NULL
CREATE TABLE fin.ClosingStock
(
    ClosingStockId INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_ClosingStock PRIMARY KEY,
    CompanyId      INT           NOT NULL,
    LocationId     INT           NOT NULL,              -- the branch (dbo.Locations)
    AsOn           DATE          NOT NULL,              -- the stock at the end of this day
    Amount         DECIMAL(18,2) NOT NULL,
    Note           NVARCHAR(200) NULL,
    CreatedBy      INT           NULL,
    CreatedAt      DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_ClosingStock_CreatedAt DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    ModifiedBy     INT           NULL,
    ModifiedAt     DATETIME2(0)  NULL,
    RowVer         ROWVERSION    NOT NULL,
    CONSTRAINT UX_fin_ClosingStock_Date UNIQUE (CompanyId, LocationId, AsOn),
    CONSTRAINT CK_fin_ClosingStock_Amount CHECK (Amount >= 0)
);
GO

/* -----------------------------------------------------------------------------
   2. The value of the movements up to and with a date: whole months from the balances
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_StockValueOn (@CompanyId INT, @LocationId INT, @On DATE)
RETURNS TABLE
AS
RETURN
    SELECT CAST(ISNULL((SELECT SUM(b.ValueIn - b.ValueOut) FROM fin.StockMonthBalance b
                        WHERE b.CompanyId = @CompanyId AND b.LocationId = @LocationId AND b.Ym < YEAR(@On) * 100 + MONTH(@On)), 0)
              + ISNULL((SELECT SUM(CASE WHEN m.QtyIn > 0 THEN ISNULL(m.Value, 0) ELSE -ISNULL(m.Value, 0) END) FROM fin.StockMove m
                        WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId
                          AND m.MoveDate >= DATEFROMPARTS(YEAR(@On), MONTH(@On), 1) AND m.MoveDate <= @On), 0) AS DECIMAL(18,2)) AS Value;
GO

/* -----------------------------------------------------------------------------
   3. The page: result 1 the branch, the books start, the lock, the opening of the Stock-in-Hand ledgers and
      of the stock itself, whether the branch keeps stock, items waiting for their cost; result 2 the entries, newest first
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ClosingStock_List
    @CompanyId  INT,
    @LocationId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT (SELECT l.LocationName FROM dbo.Locations l WHERE l.LocationId = @LocationId AND l.CompanyId = @CompanyId) AS BranchName,
           (SELECT TOP (1) y.StartDate FROM fin.FinancialYear y WHERE y.CompanyId = @CompanyId ORDER BY y.IsBooksStartYear DESC, y.StartDate) AS BooksStart,
           fin.fn_BooksLockedUpTo(@CompanyId) AS LockedUpTo,
           CAST(ISNULL((SELECT SUM(CASE o.DrCr WHEN 'D' THEN o.Amount ELSE -o.Amount END)
                        FROM fin.LedgerOpening o JOIN fin.Ledger l ON l.LedgerId = o.LedgerId AND l.CompanyId = @CompanyId
                        JOIN fin.AccountGroup g ON g.GroupId = l.GroupId AND g.CompanyId = @CompanyId AND g.LedgerKind = 7
                        WHERE o.CompanyId = @CompanyId AND o.LocationId = @LocationId), 0) AS DECIMAL(18,2)) AS OpeningStock,
           CAST(ISNULL((SELECT SUM(m.Value) FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.SourceKind = 0 AND m.SourceId = @LocationId), 0) AS DECIMAL(18,2)) AS OpeningStockValue,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId) THEN 1 ELSE 0 END AS BIT) AS HasStock,
           (SELECT COUNT(*) FROM fin.CostRecalcQueue q WHERE q.CompanyId = @CompanyId AND q.LocationId = @LocationId) AS Updating;

    SELECT c.ClosingStockId, c.AsOn, c.Amount, c.Note, v.Value AS StockValue, u.FullName AS UserName, ISNULL(c.ModifiedAt, c.CreatedAt) AS At,
           CONVERT(BIGINT, c.RowVer) AS Version
    FROM fin.ClosingStock c
    CROSS APPLY fin.fn_StockValueOn(@CompanyId, @LocationId, c.AsOn) v
    LEFT JOIN dbo.Users u ON u.UserId = ISNULL(c.ModifiedBy, c.CreatedBy)
    WHERE c.CompanyId = @CompanyId AND c.LocationId = @LocationId
    ORDER BY c.AsOn DESC;
END
GO

/* the stock's own value on a date; NotBilled: the part of it from goods received whose bill had not come by then */
CREATE OR ALTER PROCEDURE fin.sp_ClosingStock_Value
    @CompanyId  INT,
    @LocationId INT,
    @AsOn       DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT v.Value AS StockValue,
           CAST(ISNULL((SELECT SUM(g.Value * (g.Qty - g.Billed) / g.Qty)
                        FROM (SELECT x.VoucherItemId, SUM(m.Value) AS Value, SUM(m.QtyIn) AS Qty,
                                     ISNULL((SELECT SUM((c.Qty + ISNULL(c.FreeQty, 0)) * c.Factor) FROM fin.VoucherItem c
                                             JOIN fin.Voucher b ON b.VoucherId = c.VoucherId AND b.VoucherTypeId = 2 AND b.Status <> 3 AND b.VoucherDate <= @AsOn
                                             WHERE c.SourceItemId = x.VoucherItemId), 0) AS Billed
                              FROM fin.Voucher r
                              JOIN fin.VoucherItem x ON x.VoucherId = r.VoucherId
                              JOIN fin.StockMove m ON m.CompanyId = @CompanyId AND m.SourceKind = 1 AND m.SourceId = r.VoucherId AND m.SourceLine = x.LineNum AND m.QtyIn > 0
                              WHERE r.CompanyId = @CompanyId AND r.LocationId = @LocationId AND r.VoucherTypeId = 12 AND r.Status <> 3 AND r.VoucherDate <= @AsOn
                              GROUP BY x.VoucherItemId) g
                        WHERE g.Qty > g.Billed), 0) AS DECIMAL(18,2)) AS NotBilled,
           (SELECT COUNT(*) FROM fin.CostRecalcQueue q WHERE q.CompanyId = @CompanyId AND q.LocationId = @LocationId) AS Updating
    FROM fin.fn_StockValueOn(@CompanyId, @LocationId, @AsOn) v;
END
GO

/* -----------------------------------------------------------------------------
   4. Save and delete
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ClosingStock_Save
    @CompanyId      INT,
    @LocationId     INT,
    @ClosingStockId INT = 0,
    @Version        BIGINT = NULL,
    @AsOn           DATE,
    @Amount         DECIMAL(18,2),
    @Note           NVARCHAR(200) = NULL,
    @UserId         INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @old DATE, @oldVersion BIGINT, @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId), @m NVARCHAR(300),
            @start DATE = (SELECT TOP (1) StartDate FROM fin.FinancialYear WHERE CompanyId = @CompanyId ORDER BY IsBooksStartYear DESC, StartDate);

    IF NOT EXISTS (SELECT 1 FROM dbo.Locations WHERE LocationId = @LocationId AND CompanyId = @CompanyId) SET @m = N'Branch not found.';
    IF @m IS NULL AND @ClosingStockId > 0
    BEGIN
        SELECT @old = AsOn, @oldVersion = CONVERT(BIGINT, RowVer) FROM fin.ClosingStock
        WHERE ClosingStockId = @ClosingStockId AND CompanyId = @CompanyId AND LocationId = @LocationId;
        IF @old IS NULL SET @m = N'Closing stock not found.';
        ELSE IF @Version IS NULL OR @Version <> @oldVersion SET @m = N'This closing stock was changed by someone else. Open it again.';
    END
    IF @m IS NULL AND @AsOn < @start SET @m = N'The books start on ' + CONVERT(NVARCHAR(10), @start, 105) + N'. Choose a later date.';
    IF @m IS NULL AND (@AsOn <= @lock OR @old <= @lock)
        SET @m = N'Books are locked up to ' + CONVERT(NVARCHAR(10), @lock, 105) + N'. Choose a later date, or reopen the books for correction.';
    IF @m IS NULL AND EXISTS (SELECT 1 FROM fin.ClosingStock WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND AsOn = @AsOn AND ClosingStockId <> @ClosingStockId)
        SET @m = N'The closing stock on ' + CONVERT(NVARCHAR(10), @AsOn, 105) + N' is already entered. Open it to change it.';
    IF @m IS NOT NULL
    BEGIN SELECT CAST(0 AS BIT) AS Success, @m AS Message, 0 AS Id; RETURN; END

    IF ISNULL(@ClosingStockId, 0) = 0
    BEGIN
        INSERT INTO fin.ClosingStock (CompanyId, LocationId, AsOn, Amount, Note, CreatedBy) VALUES (@CompanyId, @LocationId, @AsOn, @Amount, @Note, @UserId);
        SELECT CAST(1 AS BIT) AS Success, N'Closing stock saved.' AS Message, CAST(SCOPE_IDENTITY() AS INT) AS Id;
        RETURN;
    END
    UPDATE fin.ClosingStock SET AsOn = @AsOn, Amount = @Amount, Note = @Note, ModifiedBy = @UserId, ModifiedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE ClosingStockId = @ClosingStockId AND CompanyId = @CompanyId AND LocationId = @LocationId AND CONVERT(BIGINT, RowVer) = @Version;
    IF @@ROWCOUNT = 0
    BEGIN SELECT CAST(0 AS BIT) AS Success, N'This closing stock was changed by someone else. Open it again.' AS Message, 0 AS Id; RETURN; END
    SELECT CAST(1 AS BIT) AS Success, N'Closing stock saved.' AS Message, @ClosingStockId AS Id;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_ClosingStock_Delete
    @CompanyId      INT,
    @LocationId     INT,
    @ClosingStockId INT,
    @Version        BIGINT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @lock DATE = fin.fn_BooksLockedUpTo(@CompanyId);
    IF EXISTS (SELECT 1 FROM fin.ClosingStock WHERE ClosingStockId = @ClosingStockId AND CompanyId = @CompanyId AND LocationId = @LocationId AND AsOn <= @lock)
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'Books are locked up to ' + CONVERT(NVARCHAR(10), @lock, 105) + N'. Reopen the books for correction first.' AS Message, 0 AS Id;
        RETURN;
    END
    DELETE FROM fin.ClosingStock
    WHERE ClosingStockId = @ClosingStockId AND CompanyId = @CompanyId AND LocationId = @LocationId AND CONVERT(BIGINT, RowVer) = @Version;
    IF @@ROWCOUNT = 0
        SELECT CAST(0 AS BIT) AS Success, N'This closing stock was changed or deleted by someone else. Open the page again.' AS Message, 0 AS Id;
    ELSE
        SELECT CAST(1 AS BIT) AS Success, N'Closing stock deleted.' AS Message, @ClosingStockId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   5. What a period uses (one row). OpenOn / OpenAmount: the last entry before @From; CloseOn / CloseAmount: the last
      entry on or before @To (both not before the books start; NULL = none). HasStock: the branch keeps stock.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_ClosingStock_ForPeriod
    @CompanyId  INT,
    @LocationId INT,
    @From       DATE,
    @To         DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT o.AsOn AS OpenOn, o.Amount AS OpenAmount, c.AsOn AS CloseOn, c.Amount AS CloseAmount,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM fin.StockMove m WHERE m.CompanyId = @CompanyId AND m.LocationId = @LocationId AND m.MoveDate <= @To) THEN 1 ELSE 0 END AS BIT) AS HasStock
    FROM (SELECT 1 AS One) x
    OUTER APPLY (SELECT TOP (1) AsOn, Amount FROM fin.ClosingStock WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND AsOn < @From ORDER BY AsOn DESC) o
    OUTER APPLY (SELECT TOP (1) AsOn, Amount FROM fin.ClosingStock WHERE CompanyId = @CompanyId AND LocationId = @LocationId AND AsOn <= @To ORDER BY AsOn DESC) c;
END
GO

/* -----------------------------------------------------------------------------
   6. The Audit Trail (script 87's), with ClosingStock
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_MasterAudit_Search
    @CompanyId  INT,
    @From       DATE,
    @To         DATE,
    @EntityName VARCHAR(40)   = NULL,
    @UserId     INT           = NULL,
    @Action     CHAR(1)       = NULL,
    @Search     NVARCHAR(100) = NULL,
    @BeforeId   BIGINT        = NULL,
    @Take       INT           = 100
AS
BEGIN
    SET NOCOUNT ON;
    IF @Take IS NULL OR @Take < 1 SET @Take = 100;
    IF @Take > 500 SET @Take = 500;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    DECLARE @Like NVARCHAR(110) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';
    DECLARE @End DATETIME2(0) = DATEADD(DAY, 1, CAST(@To AS DATETIME2(0)));

    ;WITH a AS
    (
        SELECT m.AuditId, m.EntityName, m.EntityId, m.Action, m.Changes, m.UserId, m.At, m.Ip,
               CASE m.EntityName
                   WHEN 'Setting'       THEN JSON_VALUE(m.Changes, '$[0].field')
                   WHEN 'Branch'        THEN (SELECT l.LocationName FROM dbo.Locations l WHERE l.LocationId = m.EntityId AND l.CompanyId = m.CompanyId)
                   WHEN 'CostCentre'    THEN (SELECT c.Name FROM fin.CostCentre c WHERE c.CostCentreId = m.EntityId AND c.CompanyId = m.CompanyId)
                   WHEN 'Project'       THEN (SELECT p.Name FROM fin.Project p WHERE p.FinProjectId = m.EntityId AND p.CompanyId = m.CompanyId)
                   WHEN 'VoucherSeries' THEN (SELECT s.Name FROM fin.VoucherSeries s WHERE s.SeriesId = m.EntityId AND s.CompanyId = m.CompanyId)
                   WHEN 'ApprovalRule'  THEN (SELECT t.Name + N' above ' + FORMAT(r.MinAmount, N'0.##')
                                              FROM fin.ApprovalRule r INNER JOIN fin.VoucherType t ON t.VoucherTypeId = r.VoucherTypeId
                                              WHERE r.ApprovalRuleId = m.EntityId AND r.CompanyId = m.CompanyId)
                   WHEN 'FinancialYear' THEN (SELECT CAST(y.Name AS NVARCHAR(150)) FROM fin.FinancialYear y WHERE y.FinYearId = m.EntityId AND y.CompanyId = m.CompanyId)
                   WHEN 'Group'         THEN (SELECT g.Name FROM fin.AccountGroup g WHERE g.GroupId = m.EntityId AND g.CompanyId = m.CompanyId)
                   WHEN 'Ledger'        THEN (SELECT d.Name FROM fin.Ledger d WHERE d.LedgerId = m.EntityId AND d.CompanyId = m.CompanyId)
                   WHEN 'Unit'          THEN (SELECT u.Symbol FROM fin.Unit u WHERE u.UnitId = m.EntityId AND u.CompanyId = m.CompanyId)
                   WHEN 'Godown'        THEN (SELECT w.Name FROM fin.Godown w WHERE w.GodownId = m.EntityId AND w.CompanyId = m.CompanyId)
                   WHEN 'Salesman'      THEN (SELECT s.Name FROM fin.Salesman s WHERE s.SalesmanId = m.EntityId AND s.CompanyId = m.CompanyId)
                   WHEN 'CustomField'   THEN (SELECT c.Label FROM fin.CustomField c WHERE c.CustomFieldId = m.EntityId AND c.CompanyId = m.CompanyId)
                   WHEN 'Item'          THEN (SELECT CAST(i.Name AS NVARCHAR(150)) FROM fin.Item i WHERE i.ItemId = m.EntityId AND i.CompanyId = m.CompanyId)
                   WHEN 'ItemGroup'     THEN (SELECT g.Name FROM fin.ItemGroup g WHERE g.ItemGroupId = m.EntityId AND g.CompanyId = m.CompanyId)
                   WHEN 'ClosingStock'  THEN COALESCE(
                        (SELECT l.LocationName + N' ' + NCHAR(183) + N' ' + CONVERT(NVARCHAR(10), c.AsOn, 105) FROM fin.ClosingStock c JOIN dbo.Locations l ON l.LocationId = c.LocationId
                         WHERE c.ClosingStockId = m.EntityId AND c.CompanyId = m.CompanyId),
                        /* a deleted one: as its own delete entry names it */
                        (SELECT TOP (1) MAX(CASE WHEN j.field = 'Branch' THEN j.old END) + N' ' + NCHAR(183) + N' ' + MAX(CASE WHEN j.field = 'As on' THEN j.old END)
                         FROM fin.MasterAudit d CROSS APPLY OPENJSON(d.Changes) WITH (field NVARCHAR(40), old NVARCHAR(200)) j
                         WHERE d.CompanyId = m.CompanyId AND d.EntityName = 'ClosingStock' AND d.EntityId = m.EntityId AND d.Action = 'D'
                         GROUP BY d.AuditId))
                   WHEN 'PriceList'     THEN (SELECT p.Name FROM fin.PriceList p WHERE p.PriceListId = m.EntityId AND p.CompanyId = m.CompanyId)
               END AS RecordName,
               CASE WHEN JSON_VALUE(m.Changes, '$[0].field') IN ('Name', 'Symbol')
                    THEN NULLIF(JSON_VALUE(m.Changes, '$[0].new'), N'') END AS GoneName
        FROM fin.MasterAudit m
        WHERE m.CompanyId = @CompanyId
          AND m.At >= @From AND m.At < @End
          AND (@BeforeId IS NULL OR m.AuditId < @BeforeId)
          AND (@EntityName IS NULL OR m.EntityName = @EntityName)
          AND (@UserId IS NULL OR m.UserId = @UserId)
          AND (@Action IS NULL OR m.Action = @Action)
    )
    SELECT TOP (@Take + 1) a.AuditId, a.EntityName, a.EntityId, a.Action, a.Changes, a.UserId, u.FullName AS UserName, a.At, a.Ip,
           COALESCE(a.RecordName, a.GoneName + N' (removed)', N'#' + CAST(a.EntityId AS NVARCHAR(12))) AS RecordName
    FROM a
    LEFT JOIN dbo.Users u ON u.UserId = a.UserId
    WHERE @Search IS NULL OR a.RecordName LIKE @Like OR a.Changes LIKE @Like
    ORDER BY a.AuditId DESC;
END
GO

PRINT 'Finance closing stock (page 38) is in place.';
GO

SET NOEXEC OFF;
GO
