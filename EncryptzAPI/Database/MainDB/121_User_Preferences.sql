/* =============================================================================
   MainDB · 121 · User preferences (first use: the Finance theme)
   A person's own choices of how the screens look, kept against the person (dbo.Users),
   so the same choice comes back on every device they sign in on.

     Finance.Theme   navy (default) | teal | light | dark

   ADDS
     dbo.UserPreference           one row per person and key
     dbo.sp_UserPreference_Get    the person's values (all keys, or the ones with a prefix)
     dbo.sp_UserPreference_Set    add or change one value of the person

   ACCESS: the API passes the signed-in person's UserId from the token; nobody can read or
   change another person's values. Which keys and values are allowed is checked by the API.
   No row of any existing table is changed. A person without a row sees the default (Navy).

   Run in the SaaS main database AFTER 120. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.Users') IS NULL
BEGIN
    RAISERROR('Run this in the SaaS main database (dbo.Users not found).', 16, 1);
    SET NOEXEC ON;
END
GO

IF OBJECT_ID('dbo.UserPreference') IS NULL
CREATE TABLE dbo.UserPreference
(
    UserId     INT           NOT NULL CONSTRAINT FK_UserPreference_User REFERENCES dbo.Users(UserId),
    PrefKey    VARCHAR(60)   NOT NULL,
    PrefValue  NVARCHAR(200) NOT NULL,
    UpdatedAt  DATETIME2(0)  NOT NULL CONSTRAINT DF_UserPreference_UpdatedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_UserPreference PRIMARY KEY (UserId, PrefKey)
);
GO

CREATE OR ALTER PROCEDURE dbo.sp_UserPreference_Get
    @UserId INT,
    @Prefix VARCHAR(60) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT PrefKey, PrefValue
    FROM dbo.UserPreference
    WHERE UserId = @UserId
      AND (@Prefix IS NULL OR PrefKey LIKE @Prefix + '%');
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_UserPreference_Set
    @UserId    INT,
    @PrefKey   VARCHAR(60),
    @PrefValue NVARCHAR(200)
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE UserId = @UserId AND IsActive = 1)
    BEGIN
        SELECT CAST(0 AS BIT) AS Saved;
        RETURN;
    END

    UPDATE dbo.UserPreference
       SET PrefValue = @PrefValue, UpdatedAt = SYSUTCDATETIME()
     WHERE UserId = @UserId AND PrefKey = @PrefKey;

    IF @@ROWCOUNT = 0
        INSERT dbo.UserPreference (UserId, PrefKey, PrefValue) VALUES (@UserId, @PrefKey, @PrefValue);

    SELECT CAST(1 AS BIT) AS Saved;
END
GO

SET NOEXEC OFF;
GO
