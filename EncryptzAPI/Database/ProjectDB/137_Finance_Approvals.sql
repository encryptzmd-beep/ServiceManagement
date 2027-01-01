/* =============================================================================
   137_Finance_Approvals.sql   (Finance > Audit > Approvals, page 59)

   With Approvals switched on (Finance Settings > Approvals), a Payment, Journal or Purchase that a rule is for waits outside the books:
   no number, no posting, no stock, until the approver role approves it. Purchase Orders wait as before (they post nothing).

   ADDS
     fin.ApprovalRequest               a voucher, or a change of one, that waits; kept after the decision
     fin.fn_Approvals                  what one person may see: what waits for their role, what they entered; the tenant admin everything
     fin.sp_Approval_Rule              is approval needed: the switch, the rules of a type and branch, a change that waits already
     fin.sp_Approval_Hold              puts a voucher in the list, or puts it back after a correction
     fin.sp_Approval_List / _Get / _Count
     fin.sp_Approval_Decide            approve, send back with a reason, withdraw
     fin.sp_Approval_Posted            writes the approval on the voucher that was posted
     fin.sp_Approval_Waiting           what waits for a party already: a warning against paying twice
     fin.sp_Approval_WithdrawBatch     a duplicate or recurring run that is undone takes its waiting copies with it
   CHANGES IN PLACE (the procedure in the database is kept as it is, with one addition)
     fin.sp_Order_Save                 the rules count only while Approvals is switched on; the switch was not read before
     fin.sp_Series_List                the roles to choose from include the ones every tenant has (Admin, Manager ...); the list was empty before

   No voucher is changed by the script itself. Approvals is off until the owner switches it on.

   Runs AFTER 136. Run in EACH tenant database (select it first; no USE on purpose), before the new API starts.
   SAFE TO RE-RUN: what is there already is left alone.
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
ELSE IF OBJECT_ID('fin.ApprovalRule') IS NULL OR OBJECT_ID('fin.sp_Order_Save') IS NULL OR OBJECT_ID('fin.sp_Voucher_NumbersTaken') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] is missing earlier Finance scripts. Run them up to 136 first.';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO

/* -----------------------------------------------------------------------------
   1. What waits
   ----------------------------------------------------------------------------- */
IF OBJECT_ID('fin.ApprovalRequest') IS NULL
CREATE TABLE fin.ApprovalRequest
(
    RequestId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_fin_ApprovalRequest PRIMARY KEY,
    CompanyId       INT           NOT NULL,
    ProjectId       INT           NOT NULL CONSTRAINT DF_fin_ApprovalRequest_ProjectId DEFAULT (ISNULL(CONVERT(INT, SESSION_CONTEXT(N'ProjectId')), 0)),
    LocationId      INT           NOT NULL,
    VoucherTypeId   SMALLINT      NOT NULL CONSTRAINT FK_fin_ApprovalRequest_Type REFERENCES fin.VoucherType (VoucherTypeId),
    VoucherId       INT           NULL CONSTRAINT FK_fin_ApprovalRequest_Voucher REFERENCES fin.Voucher (VoucherId),          -- a change of this voucher; NULL = a new one
    VoucherDate     DATE          NOT NULL,
    Amount          DECIMAL(18,2) NOT NULL,
    OldAmount       DECIMAL(18,2) NULL,
    PartyLedgerId   INT           NULL,
    PartyName       NVARCHAR(200) NULL,
    PartyRefNo      NVARCHAR(40)  NULL,
    Narration       NVARCHAR(500) NULL,
    Body            NVARCHAR(MAX) NOT NULL,          -- what was typed: saved when approved
    ViewJson        NVARCHAR(MAX) NOT NULL,          -- the same with names, for the screen
    Snapshot        NVARCHAR(MAX) NULL,              -- as the Audit Trail keeps a version
    OldSnapshot     NVARCHAR(MAX) NULL,
    BatchId         INT           NULL,
    ApproverRoleId  INT           NOT NULL,
    Status          TINYINT       NOT NULL CONSTRAINT DF_fin_ApprovalRequest_Status DEFAULT (1),   -- 1 waiting, 2 sent back, 3 approved, 4 withdrawn
    Reason          NVARCHAR(200) NULL,
    PostedVoucherId INT           NULL,
    Ip              VARCHAR(45)   NULL,
    CreatedBy       INT           NOT NULL,
    CreatedAt       DATETIME2(0)  NOT NULL CONSTRAINT DF_fin_ApprovalRequest_At DEFAULT (DATEADD(MINUTE, 330, GETUTCDATE())),      -- entered, or last corrected
    DecidedBy       INT           NULL,
    DecidedAt       DATETIME2(0)  NULL,
    RowVer          ROWVERSION    NOT NULL,
    CONSTRAINT CK_fin_ApprovalRequest_Status CHECK (Status BETWEEN 1 AND 4)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_fin_ApprovalRequest_Status' AND object_id = OBJECT_ID('fin.ApprovalRequest'))
    CREATE INDEX IX_fin_ApprovalRequest_Status ON fin.ApprovalRequest (CompanyId, Status, LocationId) INCLUDE (VoucherTypeId, ApproverRoleId, CreatedBy, PartyLedgerId, Amount);
-- one change of a voucher waits at a time
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_fin_ApprovalRequest_Open' AND object_id = OBJECT_ID('fin.ApprovalRequest'))
    CREATE UNIQUE INDEX UX_fin_ApprovalRequest_Open ON fin.ApprovalRequest (VoucherId) WHERE VoucherId IS NOT NULL AND Status IN (1, 2);
GO

/* -----------------------------------------------------------------------------
   2. What one person may see: the tenant admin everything, the approver role what needs it, the others what they entered.
      Kind R a voucher outside the books, O a purchase order. State 1 waiting, 2 sent back, 3 approved, 4 withdrawn.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION fin.fn_Approvals (@CompanyId INT, @UserId INT, @IsOwner BIT)
RETURNS TABLE
AS RETURN
    SELECT x.*, CAST(CASE WHEN x.State = 1 AND (@IsOwner = 1 OR m.RoleId = x.ApproverRoleId) THEN 1 ELSE 0 END AS BIT) AS CanDecide,
           CAST(CASE WHEN x.MadeBy = @UserId THEN 1 ELSE 0 END AS BIT) AS IsMine
    FROM (
        SELECT CAST('R' AS CHAR(1)) AS Kind, a.RequestId AS Id, a.LocationId, a.VoucherTypeId, ISNULL(a.PostedVoucherId, a.VoucherId) AS VoucherId, v.VoucherNo,
               CAST(CASE WHEN a.VoucherId IS NULL THEN 0 ELSE 1 END AS BIT) AS IsChange, a.VoucherDate, a.Amount, a.OldAmount, a.PartyName, a.PartyRefNo, a.Narration,
               a.ApproverRoleId, a.Status AS State, a.Reason, a.CreatedBy AS MadeBy, a.CreatedAt AS MadeAt, a.DecidedBy, a.DecidedAt, CONVERT(BIGINT, a.RowVer) AS Version
        FROM fin.ApprovalRequest a
        LEFT JOIN fin.Voucher v ON v.VoucherId = ISNULL(a.PostedVoucherId, a.VoucherId)
        WHERE a.CompanyId = @CompanyId
        UNION ALL
        SELECT 'O', v.VoucherId, v.LocationId, v.VoucherTypeId, v.VoucherId, v.VoucherNo, 0, v.VoucherDate, v.Amount, NULL, p.Name, v.PartyRefNo, v.Narration,
               v.ApprovalRoleId, CAST(CASE WHEN v.Status = 2 AND v.SentBackReason IS NULL THEN 1 WHEN v.Status = 2 THEN 2 ELSE 3 END AS TINYINT), v.SentBackReason,
               ISNULL(v.ModifiedBy, v.CreatedBy), ISNULL(v.ModifiedAt, v.CreatedAt),
               CASE WHEN v.Status = 2 AND v.SentBackReason IS NOT NULL THEN s.ChangedBy ELSE v.ApprovedBy END,
               CASE WHEN v.Status = 2 AND v.SentBackReason IS NOT NULL THEN s.ChangedAt ELSE v.ApprovedAt END, CONVERT(BIGINT, v.RowVer)
        FROM fin.Voucher v
        LEFT JOIN fin.Ledger p ON p.LedgerId = v.PartyLedgerId
        OUTER APPLY (SELECT TOP (1) h.ChangedBy, h.ChangedAt FROM fin.VoucherAudit h WHERE v.SentBackReason IS NOT NULL AND h.VoucherId = v.VoucherId ORDER BY h.Version DESC) s
        WHERE v.CompanyId = @CompanyId AND v.VoucherTypeId = 10 AND v.Status <> 3 AND v.ApprovalRoleId IS NOT NULL AND (v.Status = 2 OR v.ApprovedBy IS NOT NULL)
    ) x
    LEFT JOIN dbo.Users m ON m.UserId = @UserId
    WHERE @IsOwner = 1 OR m.RoleId = x.ApproverRoleId OR x.MadeBy = @UserId;
GO

/* -----------------------------------------------------------------------------
   3. Is approval needed
      Result 1: Enabled; 2: the active rules of the type at the branch; 3: the change of this voucher that waits
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Approval_Rule
    @CompanyId     INT,
    @LocationId    INT,
    @VoucherTypeId SMALLINT,
    @VoucherId     INT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SELECT CAST(CASE WHEN EXISTS (SELECT 1 FROM fin.Setting WHERE CompanyId = @CompanyId AND SettingKey = 'Approval.Enabled' AND SettingValue = N'1') THEN 1 ELSE 0 END AS BIT) AS Enabled;
    SELECT r.LocationId, r.MinAmount, r.ApproverRoleId, o.RoleName FROM fin.ApprovalRule r LEFT JOIN dbo.Roles o ON o.RoleId = r.ApproverRoleId
    WHERE r.CompanyId = @CompanyId AND r.VoucherTypeId = @VoucherTypeId AND r.IsActive = 1 AND r.LocationId IN (0, @LocationId);
    SELECT a.RequestId, a.Status, v.VoucherNo, u.FullName AS MadeByName, v.Amount FROM fin.Voucher v
    LEFT JOIN fin.ApprovalRequest a ON a.VoucherId = v.VoucherId AND a.Status IN (1, 2)
    LEFT JOIN dbo.Users u ON u.UserId = a.CreatedBy
    WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;
END
GO

/* -----------------------------------------------------------------------------
   4. Into the list; @RequestId > 0: corrected by the person who entered it, and waiting again
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Approval_Hold
    @CompanyId      INT,
    @LocationId     INT,
    @RequestId      INT,
    @Version        BIGINT = NULL,
    @VoucherTypeId  SMALLINT,
    @VoucherId      INT = NULL,
    @VoucherDate    DATE,
    @Amount         DECIMAL(18,2),
    @OldAmount      DECIMAL(18,2) = NULL,
    @PartyLedgerId  INT = NULL,
    @PartyName      NVARCHAR(200) = NULL,
    @PartyRefNo     NVARCHAR(40) = NULL,
    @Narration      NVARCHAR(500) = NULL,
    @Body           NVARCHAR(MAX),
    @ViewJson       NVARCHAR(MAX),
    @Snapshot       NVARCHAR(MAX) = NULL,
    @OldSnapshot    NVARCHAR(MAX) = NULL,
    @BatchId        INT = NULL,
    @ApproverRoleId INT = NULL,
    @UserId         INT,
    @Ip             VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE());
    IF @RequestId > 0
    BEGIN
        -- the role stays when no rule asks for one any more: what was sent back is looked at again
        UPDATE fin.ApprovalRequest
        SET VoucherDate = @VoucherDate, Amount = @Amount, OldAmount = @OldAmount, PartyLedgerId = @PartyLedgerId, PartyName = @PartyName, PartyRefNo = @PartyRefNo, Narration = @Narration,
            Body = @Body, ViewJson = @ViewJson, Snapshot = @Snapshot, OldSnapshot = @OldSnapshot, ApproverRoleId = ISNULL(@ApproverRoleId, ApproverRoleId), Status = 1, Reason = NULL,
            DecidedBy = NULL, DecidedAt = NULL, CreatedAt = @now, Ip = @Ip
        WHERE RequestId = @RequestId AND CompanyId = @CompanyId AND LocationId = @LocationId AND VoucherTypeId = @VoucherTypeId AND ISNULL(VoucherId, 0) = ISNULL(@VoucherId, 0)
          AND CreatedBy = @UserId AND Status IN (1, 2) AND CONVERT(BIGINT, RowVer) = @Version;
        IF @@ROWCOUNT = 0
        BEGIN
            SELECT CAST(0 AS BIT) AS Success, N'This voucher was decided or changed in the meantime, or was entered by someone else. Open it again from Approvals.' AS Message, 0 AS Id;
            RETURN;
        END
    END
    ELSE
    BEGIN
        INSERT INTO fin.ApprovalRequest (CompanyId, LocationId, VoucherTypeId, VoucherId, VoucherDate, Amount, OldAmount, PartyLedgerId, PartyName, PartyRefNo, Narration,
                                         Body, ViewJson, Snapshot, OldSnapshot, BatchId, ApproverRoleId, Ip, CreatedBy, CreatedAt)
        VALUES (@CompanyId, @LocationId, @VoucherTypeId, NULLIF(@VoucherId, 0), @VoucherDate, @Amount, @OldAmount, @PartyLedgerId, @PartyName, @PartyRefNo, @Narration,
                @Body, @ViewJson, @Snapshot, @OldSnapshot, @BatchId, @ApproverRoleId, @Ip, @UserId, @now);
        SET @RequestId = SCOPE_IDENTITY();
    END
    SELECT CAST(1 AS BIT) AS Success, N'Waiting for approval.' AS Message, @RequestId AS Id;
END
GO

/* -----------------------------------------------------------------------------
   5. The list, of the branches the person may open. @State 0 = all.
      Result 1: the counts (of the same filters, apart from the state); 2: the rows; 3: the branches; 4: who entered them
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Approval_List
    @CompanyId     INT,
    @MainUserId    INT,
    @IsAdmin       BIT = 0,
    @UserId        INT,
    @IsOwner       BIT = 0,
    @State         TINYINT = 1,
    @VoucherTypeId SMALLINT = NULL,
    @LocationId    INT = NULL,
    @MadeBy        INT = NULL,
    @Search        NVARCHAR(100) = NULL,
    @Skip          INT = 0,
    @Take          INT = 100
AS
BEGIN
    SET NOCOUNT ON;
    SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
    IF @Take IS NULL OR @Take < 1 OR @Take > 1000 SET @Take = 100;
    DECLARE @like NVARCHAR(210) = N'%' + REPLACE(REPLACE(REPLACE(@Search, N'[', N'[[]'), N'%', N'[%]'), N'_', N'[_]') + N'%';
    SELECT l.LocationId, l.LocationName AS Name INTO #b FROM dbo.Locations l
    WHERE l.CompanyId = @CompanyId AND (ISNULL(@IsAdmin, 0) = 1 OR EXISTS (SELECT 1 FROM dbo.UserLocationAccess a WHERE a.MainUserId = @MainUserId AND a.LocationId = l.LocationId));

    SELECT f.*, b.Name AS BranchName, t.Name AS TypeName INTO #a
    FROM fin.fn_Approvals(@CompanyId, @UserId, @IsOwner) f JOIN #b b ON b.LocationId = f.LocationId JOIN fin.VoucherType t ON t.VoucherTypeId = f.VoucherTypeId
    OPTION (RECOMPILE);
    SELECT DISTINCT a.MadeBy AS UserId, ISNULL(u.FullName, N'User ' + CAST(a.MadeBy AS NVARCHAR(10))) AS Name INTO #m FROM #a a LEFT JOIN dbo.Users u ON u.UserId = a.MadeBy;

    DELETE FROM #a
    WHERE (@VoucherTypeId IS NOT NULL AND VoucherTypeId <> @VoucherTypeId) OR (@LocationId IS NOT NULL AND LocationId <> @LocationId) OR (@MadeBy IS NOT NULL AND MadeBy <> @MadeBy)
       OR (@Search IS NOT NULL AND NOT (ISNULL(VoucherNo, N'') LIKE @like OR ISNULL(PartyName, N'') LIKE @like OR ISNULL(PartyRefNo, N'') LIKE @like OR ISNULL(Narration, N'') LIKE @like));

    SELECT ISNULL(SUM(CASE WHEN State = 1 THEN 1 ELSE 0 END), 0) AS Waiting, ISNULL(SUM(CASE WHEN State = 2 THEN 1 ELSE 0 END), 0) AS SentBack,
           ISNULL(SUM(CASE WHEN State = 3 THEN 1 ELSE 0 END), 0) AS Approved, COUNT(*) AS Total,
           ISNULL(SUM(CASE WHEN CanDecide = 1 THEN 1 ELSE 0 END), 0) AS ForMe, ISNULL(SUM(CASE WHEN CanDecide = 1 THEN Amount END), 0) AS ForMeAmount,
           MIN(CASE WHEN State = 1 THEN MadeAt END) AS Oldest,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM fin.Setting WHERE CompanyId = @CompanyId AND SettingKey = 'Approval.Enabled' AND SettingValue = N'1') THEN 1 ELSE 0 END AS BIT) AS Enabled
    FROM #a;

    -- what waits longest first; what is decided, newest first
    SELECT a.*, r.RoleName, um.FullName AS MadeByName, ud.FullName AS DecidedByName
    FROM #a a LEFT JOIN dbo.Roles r ON r.RoleId = a.ApproverRoleId LEFT JOIN dbo.Users um ON um.UserId = a.MadeBy LEFT JOIN dbo.Users ud ON ud.UserId = a.DecidedBy
    WHERE @State = 0 OR a.State = @State
    ORDER BY CASE WHEN @State IN (1, 2) THEN a.MadeAt END, CASE WHEN @State NOT IN (1, 2) THEN ISNULL(a.DecidedAt, a.MadeAt) END DESC, a.Kind, a.Id
    OFFSET @Skip ROWS FETCH NEXT @Take + 1 ROWS ONLY;
    SELECT LocationId AS Id, Name FROM #b ORDER BY Name;
    SELECT UserId AS Id, Name FROM #m ORDER BY Name;
END
GO

/* -----------------------------------------------------------------------------
   6. One of them, with what was typed. NowVersion: the voucher in the books as it is now (a change is made on it)
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Approval_Get
    @CompanyId  INT,
    @MainUserId INT,
    @IsAdmin    BIT = 0,
    @UserId     INT,
    @IsOwner    BIT = 0,
    @Kind       CHAR(1),
    @Id         INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT f.*, l.LocationName AS BranchName, t.Name AS TypeName, r.RoleName, um.FullName AS MadeByName, ud.FullName AS DecidedByName,
           a.Body, a.ViewJson, a.BatchId, a.Ip, a.PartyLedgerId, a.OldSnapshot,
           CASE WHEN f.Kind = 'R' THEN a.Snapshot
                ELSE (SELECT TOP (1) h.Snapshot FROM fin.VoucherAudit h WHERE h.VoucherId = f.VoucherId AND h.Action <> 'X' AND h.Snapshot NOT LIKE N'{"event"%' ORDER BY h.Version DESC) END AS Snapshot,
           CASE WHEN a.VoucherId IS NOT NULL THEN CONVERT(BIGINT, v.RowVer) END AS NowVersion
    FROM fin.fn_Approvals(@CompanyId, @UserId, @IsOwner) f
    JOIN dbo.Locations l ON l.LocationId = f.LocationId AND l.CompanyId = @CompanyId
    JOIN fin.VoucherType t ON t.VoucherTypeId = f.VoucherTypeId
    LEFT JOIN fin.ApprovalRequest a ON f.Kind = 'R' AND a.RequestId = f.Id
    LEFT JOIN fin.Voucher v ON v.VoucherId = f.VoucherId
    LEFT JOIN dbo.Roles r ON r.RoleId = f.ApproverRoleId LEFT JOIN dbo.Users um ON um.UserId = f.MadeBy LEFT JOIN dbo.Users ud ON ud.UserId = f.DecidedBy
    WHERE f.Kind = @Kind AND f.Id = @Id
      AND (ISNULL(@IsAdmin, 0) = 1 OR EXISTS (SELECT 1 FROM dbo.UserLocationAccess x WHERE x.MainUserId = @MainUserId AND x.LocationId = f.LocationId))
    OPTION (RECOMPILE);
END
GO

/* The number on the menu: what this person can decide, and what came back to them */
CREATE OR ALTER PROCEDURE fin.sp_Approval_Count
    @CompanyId  INT,
    @MainUserId INT,
    @IsAdmin    BIT = 0,
    @UserId     INT,
    @IsOwner    BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SELECT COUNT(*) AS Total FROM fin.fn_Approvals(@CompanyId, @UserId, @IsOwner) f
    WHERE (f.CanDecide = 1 OR (f.State = 2 AND f.IsMine = 1))
      AND EXISTS (SELECT 1 FROM dbo.Locations l WHERE l.LocationId = f.LocationId AND l.CompanyId = @CompanyId)
      AND (ISNULL(@IsAdmin, 0) = 1 OR EXISTS (SELECT 1 FROM dbo.UserLocationAccess x WHERE x.MainUserId = @MainUserId AND x.LocationId = f.LocationId))
    OPTION (RECOMPILE);
END
GO

/* -----------------------------------------------------------------------------
   7. The decision. @Action A approve, B send back with a reason, W withdraw (by the person who entered it, or the tenant admin).
      An approval is one transaction with the posting, opened by the API: when the voucher is refused, nothing is decided.
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Approval_Decide
    @CompanyId  INT,
    @MainUserId INT,
    @IsAdmin    BIT = 0,
    @UserId     INT,
    @IsOwner    BIT = 0,
    @RequestId  INT,
    @Version    BIGINT,
    @Action     CHAR(1),
    @Reason     NVARCHAR(200) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET @Reason = NULLIF(LTRIM(RTRIM(@Reason)), N'');
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @msg NVARCHAR(300), @state TINYINT, @can BIT, @mine BIT, @role NVARCHAR(50);
    SELECT @state = f.State, @can = f.CanDecide, @mine = f.IsMine, @role = r.RoleName
    FROM fin.fn_Approvals(@CompanyId, @UserId, @IsOwner) f LEFT JOIN dbo.Roles r ON r.RoleId = f.ApproverRoleId
    WHERE f.Kind = 'R' AND f.Id = @RequestId
      AND (ISNULL(@IsAdmin, 0) = 1 OR EXISTS (SELECT 1 FROM dbo.UserLocationAccess x WHERE x.MainUserId = @MainUserId AND x.LocationId = f.LocationId))
    OPTION (RECOMPILE);
    IF @state IS NULL SET @msg = N'Not found in a branch you may open.';
    ELSE IF @state IN (3, 4) OR (@state = 2 AND @Action <> 'W') SET @msg = N'This voucher is not waiting for approval any more. Reload to see the latest.';
    ELSE IF @Action IN ('A', 'B') AND @can = 0 SET @msg = N'Only the ' + ISNULL(@role, N'approver') + N' role approves this voucher.';
    ELSE IF @Action = 'W' AND @mine = 0 AND @IsOwner = 0 SET @msg = N'Only the person who entered it can withdraw it.';
    ELSE IF @Action = 'B' AND @Reason IS NULL SET @msg = N'Type why the voucher is sent back.';
    IF @msg IS NULL
    BEGIN
        UPDATE fin.ApprovalRequest
        SET Status = CASE @Action WHEN 'A' THEN 3 WHEN 'B' THEN 2 ELSE 4 END, Reason = CASE WHEN @Action = 'A' THEN NULL ELSE ISNULL(@Reason, Reason) END, DecidedBy = @UserId, DecidedAt = @now
        WHERE RequestId = @RequestId AND CompanyId = @CompanyId AND Status = @state AND CONVERT(BIGINT, RowVer) = @Version;
        IF @@ROWCOUNT = 0 SET @msg = N'This voucher was decided or changed in the meantime. Reload to see the latest.';
    END
    SELECT CAST(CASE WHEN @msg IS NULL THEN 1 ELSE 0 END AS BIT) AS Success, ISNULL(@msg, CASE @Action WHEN 'B' THEN N'Sent back.' WHEN 'W' THEN N'Withdrawn.' ELSE N'Approved.' END) AS Message;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Approval_Posted
    @CompanyId INT,
    @RequestId INT,
    @VoucherId INT,
    @UserId    INT,
    @Ip        VARCHAR(45) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @now DATETIME2(0) = DATEADD(MINUTE, 330, GETUTCDATE()), @ver INT;
    UPDATE fin.ApprovalRequest SET PostedVoucherId = @VoucherId WHERE RequestId = @RequestId AND CompanyId = @CompanyId AND Status = 3;
    UPDATE v SET ApprovedBy = @UserId, ApprovedAt = @now, ApprovalRoleId = a.ApproverRoleId, Version = v.Version + 1, @ver = v.Version + 1
    FROM fin.Voucher v JOIN fin.ApprovalRequest a ON a.RequestId = @RequestId AND a.CompanyId = v.CompanyId WHERE v.VoucherId = @VoucherId AND v.CompanyId = @CompanyId;
    INSERT INTO fin.VoucherAudit (CompanyId, VoucherId, Version, Action, Snapshot, ChangedBy, ChangedAt, Ip)
    VALUES (@CompanyId, @VoucherId, @ver, 'U', N'{"event":"Approved"}', @UserId, @now, @Ip);
END
GO

/* -----------------------------------------------------------------------------
   8. What waits for a party already. @RefNo: only this bill number of the supplier
   ----------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE fin.sp_Approval_Waiting
    @CompanyId     INT,
    @LocationId    INT,
    @VoucherTypeId SMALLINT,
    @PartyLedgerId INT,
    @RefNo         NVARCHAR(40) = NULL,
    @ExceptId      INT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SELECT a.RequestId, a.Amount, a.VoucherDate, a.PartyRefNo, a.Status AS State, u.FullName AS MadeByName
    FROM fin.ApprovalRequest a LEFT JOIN dbo.Users u ON u.UserId = a.CreatedBy
    WHERE a.CompanyId = @CompanyId AND a.Status IN (1, 2) AND a.VoucherTypeId = @VoucherTypeId AND a.RequestId <> @ExceptId
      AND (a.LocationId = @LocationId OR @RefNo IS NOT NULL) AND (@RefNo IS NULL OR a.PartyRefNo = @RefNo)
      AND (a.PartyLedgerId = @PartyLedgerId OR EXISTS (SELECT 1 FROM OPENJSON(a.Body, '$.lines') WITH (ledgerId INT) x WHERE x.ledgerId = @PartyLedgerId))
    ORDER BY a.RequestId;
END
GO

CREATE OR ALTER PROCEDURE fin.sp_Approval_WithdrawBatch
    @CompanyId INT,
    @BatchId   INT,
    @Reason    NVARCHAR(200),
    @UserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE fin.ApprovalRequest SET Status = 4, Reason = @Reason, DecidedBy = @UserId, DecidedAt = DATEADD(MINUTE, 330, GETUTCDATE())
    WHERE CompanyId = @CompanyId AND BatchId = @BatchId AND Status IN (1, 2);
    SELECT @@ROWCOUNT AS Withdrawn;
END
GO

/* -----------------------------------------------------------------------------
   9. Purchase Order: the rules count only while Approvals is switched on
   ----------------------------------------------------------------------------- */
DECLARE @sql NVARCHAR(MAX) = OBJECT_DEFINITION(OBJECT_ID(N'fin.sp_Order_Save')), @at INT, @old NVARCHAR(200) = N'r.VoucherTypeId = @VoucherTypeId AND r.IsActive = 1 AND r.LocationId IN (0, @LocationId)';
IF @sql IS NULL OR CHARINDEX(N'Approval.Enabled', @sql) = 0
BEGIN
    SET @at = CHARINDEX(N'PROCEDURE fin.sp_Order_Save', @sql);
    IF @sql IS NULL OR @at = 0 OR (LEN(@sql) - LEN(REPLACE(@sql, @old, N''))) <> LEN(@old)
        THROW 51000, N'fin.sp_Order_Save is not as expected; it was not changed.', 1;
    SET @sql = REPLACE(@sql, @old, @old + N'
                           AND EXISTS (SELECT 1 FROM fin.Setting st WHERE st.CompanyId = @CompanyId AND st.SettingKey = ''Approval.Enabled'' AND st.SettingValue = N''1'')');
    SET @at = CHARINDEX(N'PROCEDURE fin.sp_Order_Save', @sql);
    SET @sql = N'CREATE OR ALTER ' + SUBSTRING(@sql, @at, LEN(@sql));
    EXEC sys.sp_executesql @sql;
END
GO

/* -----------------------------------------------------------------------------
   10. The roles to choose from (who approves, who may use a number series): a tenant database keeps its roles with CompanyId 0
   ----------------------------------------------------------------------------- */
DECLARE @sql NVARCHAR(MAX) = OBJECT_DEFINITION(OBJECT_ID(N'fin.sp_Series_List')), @at INT, @old NVARCHAR(200) = N'WHERE r.CompanyId = @CompanyId AND ISNULL(r.IsActive, 1) = 1';
IF @sql IS NULL OR CHARINDEX(N'r.CompanyId IN (0, @CompanyId)', @sql) = 0
BEGIN
    SET @at = CHARINDEX(N'PROCEDURE fin.sp_Series_List', @sql);
    IF @sql IS NULL OR @at = 0 OR (LEN(@sql) - LEN(REPLACE(@sql, @old, N''))) <> LEN(@old)
        THROW 51000, N'fin.sp_Series_List is not as expected; it was not changed.', 1;
    SET @sql = REPLACE(@sql, @old, N'WHERE r.CompanyId IN (0, @CompanyId) AND r.RoleName <> N''Customer'' AND ISNULL(r.IsActive, 1) = 1');
    SET @at = CHARINDEX(N'PROCEDURE fin.sp_Series_List', @sql);
    SET @sql = N'CREATE OR ALTER ' + SUBSTRING(@sql, @at, LEN(@sql));
    EXEC sys.sp_executesql @sql;
END
GO

SET NOEXEC OFF;
GO
