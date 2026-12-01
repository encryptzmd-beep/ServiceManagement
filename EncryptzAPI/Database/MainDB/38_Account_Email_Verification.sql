/* =============================================================================
   MainDB · 38 · email OTP for account creation
   -----------------------------------------------------------------------------
   Run in MainDBEncryptz after the MainDB platform OTP/settings scripts.
   SAFE TO RE-RUN.

   OTPs are hashed by the API, expire after five minutes, are rate-limited to one
   send per minute, and allow five verification attempts. Account-creation
   procedures consume the OTP in the same transaction that creates the account.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.Users') IS NULL
   OR OBJECT_ID('dbo.Otp') IS NULL
BEGIN
    RAISERROR('Select MainDBEncryptz and run its schema scripts before this script.', 16, 1);
    SET NOEXEC ON;
END
GO

IF COL_LENGTH('dbo.Otp', 'Purpose') IS NULL
    ALTER TABLE dbo.Otp ADD Purpose NVARCHAR(20) NOT NULL
        CONSTRAINT DF_Otp_Purpose_AccountEmail DEFAULT ('Login');
GO
IF COL_LENGTH('dbo.Otp', 'Email') IS NULL
    ALTER TABLE dbo.Otp ADD Email NVARCHAR(256) NULL;
GO
IF COL_LENGTH('dbo.Otp', 'UserId') IS NULL
    ALTER TABLE dbo.Otp ADD UserId INT NULL;
GO
IF COL_LENGTH('dbo.Otp', 'Attempts') IS NULL
    ALTER TABLE dbo.Otp ADD Attempts INT NOT NULL
        CONSTRAINT DF_Otp_Attempts_AccountEmail DEFAULT (0);
GO
IF COL_LENGTH('dbo.Otp', 'CodeHash') IS NULL
    ALTER TABLE dbo.Otp ADD CodeHash NVARCHAR(200) NULL;
GO

CREATE OR ALTER PROCEDURE dbo.sp_AccountEmailOtp_Create
    @Email NVARCHAR(256),
    @CodeHash NVARCHAR(200),
    @ValidMinutes INT = 5
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Email = LOWER(LTRIM(RTRIM(@Email)));
    BEGIN TRY
        BEGIN TRANSACTION;

        IF EXISTS
        (
            SELECT 1 FROM dbo.Otp WITH (UPDLOCK, HOLDLOCK)
            WHERE Email = @Email AND Purpose = 'Registration'
              AND CreatedAt > DATEADD(SECOND, -60, GETDATE())
        )
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success,
                   'A code was sent recently. Wait one minute before requesting another.' AS Message;
            RETURN;
        END

        UPDATE dbo.Otp
        SET IsUsed = 1
        WHERE Email = @Email AND Purpose = 'Registration' AND IsUsed = 0;

        INSERT INTO dbo.Otp
            (MobileNumber, Email, OtpCode, CodeHash, ExpiresAt, IsUsed, Purpose, UserId, Attempts, CreatedAt)
        VALUES
            ('', @Email, '', @CodeHash, DATEADD(MINUTE, @ValidMinutes, GETDATE()), 0,
             'Registration', NULL, 0, GETDATE());

        COMMIT TRANSACTION;
        SELECT CAST(1 AS INT) AS Success, 'Verification code created' AS Message;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_AccountEmailOtp_Get
    @Email NVARCHAR(256)
AS
BEGIN
    SET NOCOUNT ON;

    SELECT TOP 1 OtpId, CodeHash, Attempts
    FROM dbo.Otp
    WHERE Email = LOWER(LTRIM(RTRIM(@Email)))
      AND Purpose = 'Registration'
      AND IsUsed = 0
      AND Attempts < 5
      AND ExpiresAt > GETDATE()
    ORDER BY OtpId DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_AccountEmailOtp_Fail
    @OtpId INT
AS
BEGIN
    SET NOCOUNT ON;

    UPDATE dbo.Otp
    SET Attempts = Attempts + 1,
        IsUsed = CASE WHEN Attempts + 1 >= 5 THEN 1 ELSE IsUsed END
    WHERE OtpId = @OtpId AND Purpose = 'Registration' AND IsUsed = 0;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_AccountEmailOtp_Cancel
    @Email NVARCHAR(256)
AS
BEGIN
    SET NOCOUNT ON;

    UPDATE dbo.Otp
    SET IsUsed = 1
    WHERE Email = LOWER(LTRIM(RTRIM(@Email)))
      AND Purpose = 'Registration' AND IsUsed = 0;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_AccountEmailOtp_UserExists
    @Email NVARCHAR(256)
AS
BEGIN
    SET NOCOUNT ON;

    SELECT TOP 1 UserId
    FROM dbo.Users
    WHERE Email = LOWER(LTRIM(RTRIM(@Email)));
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_AccountEmailOtp_Consume
    @OtpId INT,
    @Email NVARCHAR(256)
AS
BEGIN
    SET NOCOUNT ON;

    UPDATE dbo.Otp WITH (UPDLOCK, ROWLOCK)
    SET IsUsed = 1
    WHERE OtpId = @OtpId
      AND Email = LOWER(LTRIM(RTRIM(@Email)))
      AND Purpose = 'Registration'
      AND IsUsed = 0
      AND Attempts < 5
      AND ExpiresAt > GETDATE();

    SELECT CAST(@@ROWCOUNT AS INT) AS Success;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Auth_Register
    @FullName     NVARCHAR(200),
    @Email        NVARCHAR(256),
    @MobileNumber NVARCHAR(20),
    @PasswordHash NVARCHAR(200),
    @RoleId       INT,
    @EmailOtpId   INT,
    @UserId       INT OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Email = LOWER(LTRIM(RTRIM(@Email)));
    SET @UserId = 0;

    BEGIN TRY
        BEGIN TRANSACTION;

        IF EXISTS (SELECT 1 FROM dbo.Users WITH (UPDLOCK, HOLDLOCK)
                   WHERE MobileNumber = @MobileNumber OR Email = @Email)
        BEGIN
            ROLLBACK TRANSACTION;
            RETURN;
        END

        UPDATE dbo.Otp WITH (UPDLOCK, ROWLOCK)
        SET IsUsed = 1
        WHERE OtpId = @EmailOtpId AND Email = @Email
          AND Purpose = 'Registration' AND IsUsed = 0
          AND Attempts < 5 AND ExpiresAt > GETDATE();

        IF @@ROWCOUNT = 0
        BEGIN
            ROLLBACK TRANSACTION;
            RETURN;
        END

        INSERT INTO dbo.Users (FullName, Email, MobileNumber, PasswordHash, RoleId, IsActive)
        VALUES (@FullName, @Email, @MobileNumber, @PasswordHash, @RoleId, 1);

        SET @UserId = SCOPE_IDENTITY();
        COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_User_SelfRegister
    @FullName      NVARCHAR(200),
    @Email         NVARCHAR(256),
    @MobileNumber  NVARCHAR(20),
    @PasswordHash  NVARCHAR(200),
    @AadhaarNumber NVARCHAR(20) = NULL,
    @ReferralToken UNIQUEIDENTIFIER = NULL,
    @InviterKey    VARCHAR(16) = NULL,
    @EmailOtpId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Email = LOWER(LTRIM(RTRIM(@Email)));
    SET @MobileNumber = NULLIF(LTRIM(RTRIM(@MobileNumber)), '');

    IF EXISTS (SELECT 1 FROM dbo.Users WHERE Email = @Email)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Email already registered' AS Message, CAST(0 AS INT) AS UserId;
        RETURN;
    END
    IF @MobileNumber IS NOT NULL AND EXISTS (SELECT 1 FROM dbo.Users WHERE MobileNumber = @MobileNumber)
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Mobile number already registered' AS Message, CAST(0 AS INT) AS UserId;
        RETURN;
    END

    BEGIN TRY
        BEGIN TRANSACTION;

        UPDATE dbo.Otp WITH (UPDLOCK, ROWLOCK)
        SET IsUsed = 1
        WHERE OtpId = @EmailOtpId AND Email = @Email
          AND Purpose = 'Registration' AND IsUsed = 0
          AND Attempts < 5 AND ExpiresAt > GETDATE();

        IF @@ROWCOUNT = 0
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'The verification code is invalid or expired' AS Message, CAST(0 AS INT) AS UserId;
            RETURN;
        END

        EXEC sys.sp_set_session_context N'ReferralToken', @ReferralToken;
        EXEC sys.sp_set_session_context N'InviterKey', @InviterKey;

        INSERT INTO dbo.Users (FullName, Email, MobileNumber, PasswordHash, AadhaarNumber, IsActive)
        VALUES (@FullName, @Email, @MobileNumber, @PasswordHash, @AadhaarNumber, 1);

        DECLARE @NewUserId INT = CAST(SCOPE_IDENTITY() AS INT);

        EXEC sys.sp_set_session_context N'ReferralToken', NULL;
        EXEC sys.sp_set_session_context N'InviterKey', NULL;
        COMMIT TRANSACTION;

        SELECT CAST(1 AS INT) AS Success, 'Registration successful' AS Message, @NewUserId AS UserId;
    END TRY
    BEGIN CATCH
        EXEC sys.sp_set_session_context N'ReferralToken', NULL;
        EXEC sys.sp_set_session_context N'InviterKey', NULL;
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_CustomerPortal_Register
    @FullName     NVARCHAR(200),
    @Email        NVARCHAR(256),
    @MobileNumber NVARCHAR(20),
    @PasswordHash NVARCHAR(200),
    @Address      NVARCHAR(400) = NULL,
    @City         NVARCHAR(100) = NULL,
    @EmailOtpId   INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Email = LOWER(LTRIM(RTRIM(@Email)));
    BEGIN TRY
        BEGIN TRANSACTION;

        IF EXISTS (SELECT 1 FROM dbo.CustomerPortal WITH (UPDLOCK, HOLDLOCK) WHERE Email = @Email)
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'Email already registered' AS Message;
            RETURN;
        END

        UPDATE dbo.Otp WITH (UPDLOCK, ROWLOCK)
        SET IsUsed = 1
        WHERE OtpId = @EmailOtpId AND Email = @Email
          AND Purpose = 'Registration' AND IsUsed = 0
          AND Attempts < 5 AND ExpiresAt > GETDATE();

        IF @@ROWCOUNT = 0
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'The verification code is invalid or expired' AS Message;
            RETURN;
        END

        INSERT INTO dbo.CustomerPortal (FullName, Email, MobileNumber, PasswordHash, Address, City)
        VALUES (@FullName, @Email, @MobileNumber, @PasswordHash, @Address, @City);

        COMMIT TRANSACTION;
        SELECT CAST(1 AS INT) AS Success, 'Registration successful' AS Message;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END
GO

PRINT 'MainDB account email verification applied.';
GO
SET NOEXEC OFF;
GO
