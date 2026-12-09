/* =============================================================================
   MainDB · 60 · mobile (SMS) OTP for account creation
   -----------------------------------------------------------------------------
   Run in MainDBEncryptz AFTER 38_Account_Email_Verification.sql. SAFE TO RE-RUN.

   Off by default: nothing changes until a platform administrator sets
   RegistrationMobileOtp = true and the SMS key (SmsApiKey) in Platform Admin › Settings.
   Then a new account (self-registration and customer portal) needs a verified e-mail
   AND a verified mobile number.

     SmsApiKey             the StartMessaging API key (stored encrypted by the API)
     SmsTemplateId         optional DLT template id
     RegistrationMobileOtp true = a new account must verify its mobile number by SMS

   Mobile codes live in dbo.Otp with Purpose = 'RegistrationMobile' and MobileNumber in
   E.164 form (+919876543210). They are hashed by the API, expire after five minutes,
   are rate-limited to one send per minute, allow five verification attempts and are
   consumed in the same transaction that creates the account.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb')
   OR OBJECT_ID('dbo.Users') IS NULL
   OR OBJECT_ID('dbo.Otp') IS NULL
   OR OBJECT_ID('dbo.PlatformSettings') IS NULL
   OR COL_LENGTH('dbo.Otp', 'CodeHash') IS NULL
BEGIN
    RAISERROR('Select MainDBEncryptz and run 38_Account_Email_Verification.sql before this script. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

INSERT INTO dbo.PlatformSettings (SettingKey, SettingValue)
SELECT v.SettingKey, v.SettingValue
FROM (VALUES
    ('RegistrationMobileOtp', 'false'),
    ('SmsApiKey',             ''),
    ('SmsTemplateId',         '')
) v (SettingKey, SettingValue)
WHERE NOT EXISTS (SELECT 1 FROM dbo.PlatformSettings s WHERE s.SettingKey = v.SettingKey);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Otp_Mobile_Purpose' AND object_id = OBJECT_ID('dbo.Otp'))
    CREATE INDEX IX_Otp_Mobile_Purpose ON dbo.Otp (MobileNumber, Purpose, IsUsed) INCLUDE (ExpiresAt, Attempts, CreatedAt);
GO

CREATE OR ALTER PROCEDURE dbo.sp_AccountMobileOtp_Create
    @MobileNumber NVARCHAR(20),
    @CodeHash     NVARCHAR(200),
    @ValidMinutes INT = 5
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRY
        BEGIN TRANSACTION;

        IF EXISTS
        (
            SELECT 1 FROM dbo.Otp WITH (UPDLOCK, HOLDLOCK)
            WHERE MobileNumber = @MobileNumber AND Purpose = 'RegistrationMobile'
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
        WHERE MobileNumber = @MobileNumber AND Purpose = 'RegistrationMobile' AND IsUsed = 0;

        INSERT INTO dbo.Otp
            (MobileNumber, Email, OtpCode, CodeHash, ExpiresAt, IsUsed, Purpose, UserId, Attempts, CreatedAt)
        VALUES
            (@MobileNumber, NULL, '', @CodeHash, DATEADD(MINUTE, @ValidMinutes, GETDATE()), 0,
             'RegistrationMobile', NULL, 0, GETDATE());

        COMMIT TRANSACTION;
        SELECT CAST(1 AS INT) AS Success, 'Verification code created' AS Message;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_AccountMobileOtp_Get
    @MobileNumber NVARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;

    SELECT TOP 1 OtpId, CodeHash, Attempts
    FROM dbo.Otp
    WHERE MobileNumber = @MobileNumber
      AND Purpose = 'RegistrationMobile'
      AND IsUsed = 0
      AND Attempts < 5
      AND ExpiresAt > GETDATE()
    ORDER BY OtpId DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_AccountMobileOtp_Fail
    @OtpId INT
AS
BEGIN
    SET NOCOUNT ON;

    UPDATE dbo.Otp
    SET Attempts = Attempts + 1,
        IsUsed = CASE WHEN Attempts + 1 >= 5 THEN 1 ELSE IsUsed END
    WHERE OtpId = @OtpId AND Purpose = 'RegistrationMobile' AND IsUsed = 0;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_AccountMobileOtp_Cancel
    @MobileNumber NVARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;

    UPDATE dbo.Otp
    SET IsUsed = 1
    WHERE MobileNumber = @MobileNumber AND Purpose = 'RegistrationMobile' AND IsUsed = 0;
END
GO

/* Is this mobile number already on a user? Checked BEFORE an SMS is paid for. Users.MobileNumber
   is kept as typed ("97443 61916", "+91-9744361916"), so the stored digits are compared with the
   number in E.164 form (@Digits = 919744361916) and, for an Indian number, its last ten digits. */
CREATE OR ALTER PROCEDURE dbo.sp_AccountMobileOtp_UserExists
    @Digits NVARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @Local NVARCHAR(20) = CASE WHEN LEN(@Digits) = 12 AND LEFT(@Digits, 2) = '91' THEN RIGHT(@Digits, 10) END;

    SELECT CAST(CASE WHEN EXISTS
    (
        SELECT 1
        FROM dbo.Users u
        CROSS APPLY (SELECT REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(u.MobileNumber, ' ', ''), '-', ''), '+', ''), '(', ''), ')', '') AS D) n
        WHERE u.MobileNumber IS NOT NULL
          AND (n.D = @Digits OR (@Local IS NOT NULL AND (n.D = @Local OR n.D = '0' + @Local)))
    ) THEN 1 ELSE 0 END AS INT) AS UserExists;
END
GO

/* For callers that create the account in another database (customer portal of a company):
   marks the verified mobile code used. Success = 1 when it was still valid. */
CREATE OR ALTER PROCEDURE dbo.sp_AccountMobileOtp_Consume
    @OtpId        INT,
    @MobileNumber NVARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;

    UPDATE dbo.Otp WITH (UPDLOCK, ROWLOCK)
    SET IsUsed = 1
    WHERE OtpId = @OtpId
      AND MobileNumber = @MobileNumber
      AND Purpose = 'RegistrationMobile'
      AND IsUsed = 0
      AND Attempts < 5
      AND ExpiresAt > GETDATE();

    SELECT CAST(@@ROWCOUNT AS INT) AS Success;
END
GO

/* Same as script 38, plus @MobileOtpId / @MobileE164. At least one verified code is needed:
   the e-mail code (@EmailOtpId) or the SMS code (@MobileOtpId); every code given is consumed
   in the same transaction. The API sends the mobile code only while RegistrationMobileOtp is
   on, so with it off the e-mail code stays required. */
CREATE OR ALTER PROCEDURE dbo.sp_User_SelfRegister
    @FullName      NVARCHAR(200),
    @Email         NVARCHAR(256),
    @MobileNumber  NVARCHAR(20),
    @PasswordHash  NVARCHAR(200),
    @AadhaarNumber NVARCHAR(20) = NULL,
    @ReferralToken UNIQUEIDENTIFIER = NULL,
    @InviterKey    VARCHAR(16) = NULL,
    @EmailOtpId    INT = NULL,
    @MobileOtpId   INT = NULL,
    @MobileE164    NVARCHAR(20) = NULL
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

    IF @EmailOtpId IS NULL AND @MobileOtpId IS NULL
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Verify your e-mail or mobile number before continuing' AS Message, CAST(0 AS INT) AS UserId;
        RETURN;
    END

    BEGIN TRY
        BEGIN TRANSACTION;

        IF @EmailOtpId IS NOT NULL
        BEGIN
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
        END

        IF @MobileOtpId IS NOT NULL
        BEGIN
            UPDATE dbo.Otp WITH (UPDLOCK, ROWLOCK)
            SET IsUsed = 1
            WHERE OtpId = @MobileOtpId AND MobileNumber = @MobileE164
              AND Purpose = 'RegistrationMobile' AND IsUsed = 0
              AND Attempts < 5 AND ExpiresAt > GETDATE();

            IF @@ROWCOUNT = 0
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT CAST(0 AS INT) AS Success, 'The mobile verification code is invalid or expired' AS Message, CAST(0 AS INT) AS UserId;
                RETURN;
            END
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
    @EmailOtpId   INT = NULL,
    @MobileOtpId  INT = NULL,
    @MobileE164   NVARCHAR(20) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Email = LOWER(LTRIM(RTRIM(@Email)));

    IF @EmailOtpId IS NULL AND @MobileOtpId IS NULL
    BEGIN
        SELECT CAST(0 AS INT) AS Success, 'Verify your e-mail or mobile number before continuing' AS Message;
        RETURN;
    END

    BEGIN TRY
        BEGIN TRANSACTION;

        IF EXISTS (SELECT 1 FROM dbo.CustomerPortal WITH (UPDLOCK, HOLDLOCK) WHERE Email = @Email)
        BEGIN
            ROLLBACK TRANSACTION;
            SELECT CAST(0 AS INT) AS Success, 'Email already registered' AS Message;
            RETURN;
        END

        IF @EmailOtpId IS NOT NULL
        BEGIN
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
        END

        IF @MobileOtpId IS NOT NULL
        BEGIN
            UPDATE dbo.Otp WITH (UPDLOCK, ROWLOCK)
            SET IsUsed = 1
            WHERE OtpId = @MobileOtpId AND MobileNumber = @MobileE164
              AND Purpose = 'RegistrationMobile' AND IsUsed = 0
              AND Attempts < 5 AND ExpiresAt > GETDATE();

            IF @@ROWCOUNT = 0
            BEGIN
                ROLLBACK TRANSACTION;
                SELECT CAST(0 AS INT) AS Success, 'The mobile verification code is invalid or expired' AS Message;
                RETURN;
            END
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

PRINT 'MainDB account mobile verification applied (off until RegistrationMobileOtp = true).';
GO
SET NOEXEC OFF;
GO
