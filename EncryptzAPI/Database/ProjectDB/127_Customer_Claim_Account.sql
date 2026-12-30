/* =============================================================================
   127_Customer_Claim_Account.sql   (a customer added by the office registers on the customer portal)

     dbo.sp_Customer_ClaimAccount   the customer with this mobile (last 10 digits, in the customer master) and
                                    what may be done with it. State:
          None        no such customer, or the mobile is on a login of the staff: register as before
          HasAccount  the login has an e-mail already (returned in Email): nothing is changed
          EmailTaken  the e-mail is on another login
          Office      the login is switched off, or is shared by customers with different mobiles: the office has to help
          Ready       the login has no e-mail. With @Apply = 1 the e-mail and the password are saved on it and on
                      the customer, so the earlier complaints are in the account
     The API calls it with @Apply = 1 only after the SMS code of that mobile was right.

   Needs 33 (fn_MobileKey). No table is changed and the script itself changes no data.
   Run in EACH tenant database (select it first; no USE on purpose). SAFE TO RE-RUN.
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
ELSE IF OBJECT_ID('dbo.Customers', 'U') IS NULL OR OBJECT_ID('dbo.fn_MobileKey', 'FN') IS NULL
    SET @problem = 'Database [' + DB_NAME() + '] has no customer master. Run the earlier scripts first (33).';
IF @problem IS NOT NULL
BEGIN
    RAISERROR('%s', 16, 1, @problem);
    SET NOEXEC ON;
END
GO
CREATE OR ALTER PROCEDURE dbo.sp_Customer_ClaimAccount
    @MobileNumber NVARCHAR(30),
    @Email        NVARCHAR(200),
    @PasswordHash NVARCHAR(500) = NULL,
    @Apply        BIT = 0
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Key NVARCHAR(20) = dbo.fn_MobileKey(@MobileNumber), @UserId INT, @CustomerId INT, @OldEmail NVARCHAR(200), @Active BIT, @State VARCHAR(20) = 'None';
    SET @Email = NULLIF(LTRIM(RTRIM(@Email)), N'');

    BEGIN TRANSACTION;

    IF LEN(@Key) = 10
        SELECT TOP 1 @UserId = u.UserId, @CustomerId = c.CustomerId, @OldEmail = NULLIF(LTRIM(RTRIM(u.Email)), N''), @Active = ISNULL(u.IsActive, 1)
        FROM dbo.Customers c
        INNER JOIN dbo.Users u WITH (UPDLOCK) ON u.UserId = c.UserId
        WHERE dbo.fn_MobileKey(c.MobileNumber) = @Key AND ISNULL(c.IsActive, 1) = 1
          AND u.UserType = N'Customer' AND u.MainUserId IS NULL
        -- older duplicates of one customer: the one with an account, then the one with the most complaints
        ORDER BY CASE WHEN NULLIF(LTRIM(RTRIM(u.Email)), N'') IS NULL THEN 1 ELSE 0 END, ISNULL(u.IsActive, 1) DESC,
                 (SELECT COUNT(*) FROM dbo.Complaints k WHERE k.CustomerId = c.CustomerId) DESC, c.CustomerId;

    IF @UserId IS NOT NULL
        SET @State = CASE
            WHEN @Active = 0
              OR EXISTS (SELECT 1 FROM dbo.Customers o WHERE o.UserId = @UserId AND ISNULL(o.IsActive, 1) = 1 AND dbo.fn_MobileKey(o.MobileNumber) <> @Key) THEN 'Office'
            WHEN @OldEmail IS NOT NULL THEN 'HasAccount'
            WHEN @Email IS NULL OR EXISTS (SELECT 1 FROM dbo.Users x WITH (UPDLOCK, HOLDLOCK) WHERE x.Email = @Email AND x.UserId <> @UserId) THEN 'EmailTaken'
            ELSE 'Ready' END;

    IF @Apply = 1 AND @State = 'Ready' AND NULLIF(@PasswordHash, N'') IS NOT NULL
    BEGIN
        DECLARE @Now DATETIME2 = DATEADD(MINUTE, 330, GETUTCDATE());
        UPDATE dbo.Users SET Email = @Email, PasswordHash = @PasswordHash, UpdatedAt = @Now WHERE UserId = @UserId;
        -- the customer master too, or the next save there would put its older e-mail back on the login
        UPDATE dbo.Customers SET Email = @Email, UpdatedAt = @Now WHERE UserId = @UserId;
    END

    COMMIT TRANSACTION;

    SELECT @State AS [State], CASE WHEN @State = 'HasAccount' THEN @OldEmail END AS Email, @UserId AS UserId, @CustomerId AS CustomerId;
END
GO
SET NOEXEC OFF;
GO
