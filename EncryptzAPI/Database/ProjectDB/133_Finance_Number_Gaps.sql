/* =============================================================================
   133_Finance_Number_Gaps.sql   (Finance page 58: Voucher Number Gaps)

   The numbers of every voucher series in a year: which are missing, which were cancelled and by whom. The numbers are read
   from the vouchers and the counters of the series; new here is only the reason a person writes for numbers that are missing.

   ADDS
     fin.NumberGapReason           why numbers of a series are missing, who wrote it and when
     fin.sp_NumberGaps             the series of a year: their numbers as runs without a hole, the counters, the cancelled ones, the reasons
     fin.sp_NumberGap_ReasonSave   writes or changes a reason

   No voucher, number or existing procedure is changed.

   Runs AFTER 132. Run in EACH tenant database (select it first; no USE on purpose).
   SAFE TO RE-RUN: only adds. Nothing changes for users until the page is ticked in Users & Roles (MainDB 145).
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
ELSE IF OBJECT_ID('fin.ChequeBounce') IS NULL OR OBJECT_ID('fin.SeriesCounter') IS NULL OR OBJECT_ID('fin.VoucherItem') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run them up to 132 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. What is kept
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.NumberGapReason') IS NULL
CREATE TABLE fin.NumberGapReason
(
    GapReasonId INT IDENTITY  NOT NULL CONSTRAINT PK_fin_NumberGapReason PRIMARY KEY,
    CompanyId   INT           NOT NULL,
    ProjectId   INT           NOT NULL CONSTRAINT DF_fin_NumberGapReason_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId  INT           NOT NULL,
    SeriesId    INT           NOT NULL CONSTRAINT FK_fin_NumberGapReason_Series REFERENCES fin.VoucherSeries (SeriesId),
    PeriodKey   VARCHAR(7)    NOT NULL,                  -- as fin.SeriesCounter: 2027-28, 2027-12 or ALL
    Stem        NVARCHAR(30)  NOT NULL CONSTRAINT DF_fin_NumberGapReason_Stem DEFAULT (N''),  -- the text before the number, in a series typed by hand (CB-)
    FromNo      INT           NOT NULL,
    ToNo        INT           NOT NULL,
    Reason      NVARCHAR(200) NOT NULL,
    WrittenBy   INT           NULL,
    WrittenAt   DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_NumberGapReason_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),
    CONSTRAINT UQ_fin_NumberGapReason UNIQUE (SeriesId, PeriodKey, Stem, FromNo, ToNo),
    CONSTRAINT CK_fin_NumberGapReason_Range CHECK (FromNo >= 1 AND ToNo >= FromNo)
);
GO

/* -----------------------------------------------------------------------------
   2. The series of a year (1 April to 31 March)
      Result 1 the financial years; 2 the branches this person may open; 3 their series; 4 the counters
             5 the numbers used, as runs without a hole. Typed = 0: up to the counter; 1: above it, or in a series without one, apart
               by the text before the number (Stem). Yr 0 / 1 / 2: before, in and after the year (a series that never restarts)
             6 the cancelled ones of the year; 7 the reasons
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_NumberGaps
    @CompanyId  INT,
    @MainUserId INT,
    @IsAdmin    BIT = 0,
    @From       DATE,
    @To         DATE,
    @YearKey    VARCHAR(7),
    @Take       INT = 5000
AS
BEGIN
    SET NOCOUNT ON;
    SELECT Name, StartDate FROM fin.FinancialYear WHERE CompanyId = @CompanyId ORDER BY StartDate DESC;

    SELECT l.LocationId, l.LocationName AS Name, l.LocationCode INTO #b FROM dbo.Locations l
    WHERE l.CompanyId = @CompanyId AND (ISNULL(@IsAdmin, 0) = 1 OR EXISTS (SELECT 1 FROM dbo.UserLocationAccess a WHERE a.MainUserId = @MainUserId AND a.LocationId = l.LocationId));
    SELECT LocationId, Name FROM #b ORDER BY LocationId;

    SELECT s.SeriesId, s.VoucherTypeId, t.Name AS TypeName, s.LocationId, b.Name AS BranchName, s.Name, s.PrefixText, s.SuffixText, s.Separator, s.IncludeBranch, b.LocationCode AS BranchCode,
           s.FyFormat, s.IncludeMonth, s.PartOrder, s.Digits, s.StartNo, s.RestartOn, s.Method, s.IsActive
    INTO #s
    FROM fin.VoucherSeries s JOIN #b b ON b.LocationId = s.LocationId JOIN fin.VoucherType t ON t.VoucherTypeId = s.VoucherTypeId
    WHERE s.CompanyId = @CompanyId;
    SELECT * FROM #s ORDER BY VoucherTypeId, LocationId, Name;

    SELECT DISTINCT c.PeriodKey INTO #k
    FROM (SELECT PeriodKey FROM fin.SeriesCounter WHERE SeriesId IN (SELECT SeriesId FROM #s)
          UNION SELECT PeriodKey FROM fin.Voucher WHERE CompanyId = @CompanyId AND SeriesId IN (SELECT SeriesId FROM #s)) c
    WHERE c.PeriodKey IN ('ALL', @YearKey) OR (TRY_CONVERT(DATE, c.PeriodKey + '-01', 23) BETWEEN @From AND @To);

    SELECT c.SeriesId, c.PeriodKey, c.LastNo INTO #c
    FROM fin.SeriesCounter c JOIN #s s ON s.SeriesId = c.SeriesId JOIN #k k ON k.PeriodKey = c.PeriodKey;
    SELECT SeriesId, PeriodKey, LastNo FROM #c;

    SELECT v.VoucherId, v.SeriesId, v.PeriodKey, ISNULL(v.SeqNo, 0) AS SeqNo, v.VoucherNo, v.VoucherDate, v.Status, x.Typed,
           CASE WHEN x.Typed = 0 THEN N'' WHEN ISNULL(v.SeqNo, 0) = 0 THEN v.VoucherNo
                ELSE LEFT(v.VoucherNo, LEN(v.VoucherNo) - CASE WHEN x.At = 0 THEN LEN(v.VoucherNo) ELSE x.At - 1 END) END AS Stem,
           CASE WHEN v.PeriodKey <> 'ALL' THEN 1 WHEN v.VoucherDate < @From THEN 0 WHEN v.VoucherDate > @To THEN 2 ELSE 1 END AS Yr
    INTO #v
    FROM fin.Voucher v
    JOIN #s s ON s.SeriesId = v.SeriesId
    JOIN #k k ON k.PeriodKey = v.PeriodKey
    LEFT JOIN #c c ON c.SeriesId = v.SeriesId AND c.PeriodKey = v.PeriodKey
    CROSS APPLY (SELECT CASE WHEN v.SeqNo >= 1 AND v.SeqNo <= c.LastNo THEN 0 ELSE 1 END AS Typed, PATINDEX(N'%[^0-9]%', REVERSE(v.VoucherNo)) AS At) x
    WHERE v.CompanyId = @CompanyId;
    CREATE CLUSTERED INDEX IX_v ON #v (SeriesId, PeriodKey, Typed, Stem, Yr, SeqNo);

    ;WITH n AS (SELECT SeriesId, PeriodKey, Typed, Stem, Yr, SeqNo, Status,
                       SeqNo - DENSE_RANK() OVER (PARTITION BY SeriesId, PeriodKey, Typed, Stem, Yr ORDER BY SeqNo) AS Grp FROM #v),
          r AS (SELECT SeriesId, PeriodKey, Typed, Stem, Yr, MIN(SeqNo) AS FromNo, MAX(SeqNo) AS ToNo, COUNT(*) AS Used, SUM(CASE WHEN Status = 3 THEN 1 ELSE 0 END) AS Cancelled
                FROM n GROUP BY SeriesId, PeriodKey, Typed, Stem, Yr, Grp)
    SELECT r.*, a.VoucherId AS FirstId, a.VoucherNo AS FirstNo, a.VoucherDate AS FirstDate, CAST(CASE WHEN EXISTS (SELECT 1 FROM fin.VoucherItem i WHERE i.VoucherId = a.VoucherId) THEN 1 ELSE 0 END AS BIT) AS FirstItems,
           z.VoucherId AS LastId, z.VoucherNo AS LastNo, z.VoucherDate AS LastDate, CAST(CASE WHEN EXISTS (SELECT 1 FROM fin.VoucherItem i WHERE i.VoucherId = z.VoucherId) THEN 1 ELSE 0 END AS BIT) AS LastItems
    FROM r
    CROSS APPLY (SELECT TOP (1) v.VoucherId, v.VoucherNo, v.VoucherDate FROM #v v WHERE v.SeriesId = r.SeriesId AND v.PeriodKey = r.PeriodKey AND v.Typed = r.Typed AND v.Stem = r.Stem AND v.Yr = r.Yr AND v.SeqNo = r.FromNo ORDER BY v.VoucherId) a
    CROSS APPLY (SELECT TOP (1) v.VoucherId, v.VoucherNo, v.VoucherDate FROM #v v WHERE v.SeriesId = r.SeriesId AND v.PeriodKey = r.PeriodKey AND v.Typed = r.Typed AND v.Stem = r.Stem AND v.Yr = r.Yr AND v.SeqNo = r.ToNo ORDER BY v.VoucherId DESC) z
    ORDER BY r.SeriesId, r.PeriodKey, r.FromNo, r.ToNo;

    SELECT TOP (@Take) v.VoucherId, v.SeriesId, v.PeriodKey, v.Typed, v.Stem, v.SeqNo, v.VoucherNo, v.VoucherDate, f.CancelReason, f.CancelledAt, u.FullName AS CancelledBy,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM fin.VoucherItem i WHERE i.VoucherId = v.VoucherId) THEN 1 ELSE 0 END AS BIT) AS WithItems
    FROM #v v JOIN fin.Voucher f ON f.VoucherId = v.VoucherId LEFT JOIN dbo.Users u ON u.UserId = f.CancelledBy
    WHERE v.Status = 3 AND v.Yr = 1
    ORDER BY v.VoucherDate DESC, v.VoucherId DESC;

    SELECT g.SeriesId, g.PeriodKey, g.Stem, g.FromNo, g.ToNo, g.Reason, g.WrittenAt, u.FullName AS WrittenBy
    FROM fin.NumberGapReason g JOIN #s s ON s.SeriesId = g.SeriesId JOIN #k k ON k.PeriodKey = g.PeriodKey LEFT JOIN dbo.Users u ON u.UserId = g.WrittenBy
    WHERE g.CompanyId = @CompanyId
    ORDER BY g.WrittenAt DESC, g.GapReasonId DESC;
END
GO

/* -----------------------------------------------------------------------------
   3. A reason: written, or changed (the API has checked that the numbers are missing). Gives the reason that stood there.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_NumberGap_ReasonSave
    @CompanyId INT,
    @SeriesId  INT,
    @PeriodKey VARCHAR(7),
    @Stem      NVARCHAR(30),
    @FromNo    INT,
    @ToNo      INT,
    @Reason    NVARCHAR(200),
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    DECLARE @loc INT = (SELECT LocationId FROM fin.VoucherSeries WHERE SeriesId = @SeriesId AND CompanyId = @CompanyId), @old NVARCHAR(200), @id INT;
    IF @loc IS NULL BEGIN SELECT CAST(0 AS BIT) AS Success, N'Series not found.' AS Message, 0 AS Id, CAST(NULL AS NVARCHAR(200)) AS OldReason; RETURN; END
    BEGIN TRANSACTION;
    SELECT @id = GapReasonId, @old = Reason FROM fin.NumberGapReason WITH (UPDLOCK, HOLDLOCK)
    WHERE SeriesId = @SeriesId AND PeriodKey = @PeriodKey AND Stem = @Stem AND FromNo = @FromNo AND ToNo = @ToNo;
    IF @id IS NULL
    BEGIN
        INSERT INTO fin.NumberGapReason (CompanyId, LocationId, SeriesId, PeriodKey, Stem, FromNo, ToNo, Reason, WrittenBy)
        VALUES (@CompanyId, @loc, @SeriesId, @PeriodKey, @Stem, @FromNo, @ToNo, @Reason, @UserId);
        SET @id = SCOPE_IDENTITY();
    END
    ELSE
        UPDATE fin.NumberGapReason SET Reason = @Reason, WrittenBy = @UserId, WrittenAt = DATEADD(MINUTE, 330, GETUTCDATE()) WHERE GapReasonId = @id;
    COMMIT TRANSACTION;
    SELECT CAST(1 AS BIT) AS Success, N'Reason saved.' AS Message, @id AS Id, @old AS OldReason;
END
GO

PRINT 'Voucher Number Gaps is ready. Tick it in Users & Roles (MainDB 145).';
GO

SET NOEXEC OFF;
GO
