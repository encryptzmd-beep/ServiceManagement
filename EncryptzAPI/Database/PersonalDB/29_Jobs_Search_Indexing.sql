/* =============================================================================
   PersonalDB · 29 · Job Portal: telling Google about the public job pages
   -----------------------------------------------------------------------------
   Run AFTER 17_Jobs_Public_Sitemap.sql, in the Personal DB. SAFE TO RE-RUN.
   It adds one table and two procedures; it changes no existing table or row.

   The API tells Google (Indexing API) when a public job page appears, changes or
   goes away, so that Google for Jobs shows it within minutes instead of days. It
   compares the open jobs (jobs.sp_Public_Posting_Sitemap) with what it told Google
   last, and keeps that here. Nothing happens until the API is given a Google key
   (GoogleIndexing in its settings): without one this table stays empty.

     jobs.SearchIndexNotices       the last thing Google was told about each job:
                                   its address, "updated" or "deleted", the change
                                   of the job it was about, and when.
     jobs.sp_SearchIndex_List      the jobs Google was last told are open, and how
                                   many notices went out in the last 24 hours (Google
                                   allows about 200 a day).
     jobs.sp_SearchIndex_Record    remembers one notice that Google accepted.

   A platform table: a job id and its public address only, never a company id, a
   person or a description (the page itself is public).
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.SchemaInfo') IS NULL
   OR OBJECT_ID('jobs.sp_Public_Posting_Sitemap', 'P') IS NULL
BEGIN
    RAISERROR('Select the Personal DB and run 17_Jobs_Public_Sitemap.sql in it before running this script.', 16, 1);
    SET NOEXEC ON;
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SchemaInfo WHERE SchemaKey = 'PERSONAL_DB')
BEGIN
    RAISERROR('This database is not marked as the Personal DB. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

IF OBJECT_ID('jobs.SearchIndexNotices', 'U') IS NULL
BEGIN
    CREATE TABLE jobs.SearchIndexNotices
    (
        PostingId        INT           NOT NULL CONSTRAINT PK_SearchIndexNotices PRIMARY KEY,
        Url              NVARCHAR(400) NOT NULL,
        NoticeType       VARCHAR(20)   NOT NULL
            CONSTRAINT CK_SearchIndexNotices_NoticeType CHECK (NoticeType IN ('URL_UPDATED', 'URL_DELETED')),
        PostingUpdatedAt DATETIME      NULL,
        NotifiedAt       DATETIME      NOT NULL CONSTRAINT DF_SearchIndexNotices_NotifiedAt DEFAULT (GETDATE())
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SearchIndexNotices_NotifiedAt' AND object_id = OBJECT_ID('jobs.SearchIndexNotices'))
    CREATE INDEX IX_SearchIndexNotices_NotifiedAt ON jobs.SearchIndexNotices (NotifiedAt);
GO

/* The jobs Google was last told are open (a closed job among them is told "deleted"
   next), then the notices of the last 24 hours. */
CREATE OR ALTER PROCEDURE jobs.sp_SearchIndex_List
AS
BEGIN
    SET NOCOUNT ON;

    SELECT n.PostingId, n.Url, n.NoticeType, n.PostingUpdatedAt
    FROM jobs.SearchIndexNotices n
    WHERE n.NoticeType = 'URL_UPDATED';

    SELECT COUNT(*) AS SentLastDay
    FROM jobs.SearchIndexNotices n
    WHERE n.NotifiedAt >= DATEADD(HOUR, -24, GETDATE());
END
GO

/* One notice Google accepted: the last one per job is kept. */
CREATE OR ALTER PROCEDURE jobs.sp_SearchIndex_Record
    @PostingId        INT,
    @Url              NVARCHAR(400),
    @NoticeType       VARCHAR(20),
    @PostingUpdatedAt DATETIME = NULL
AS
BEGIN
    SET NOCOUNT ON;

    IF ISNULL(@PostingId, 0) <= 0 OR NULLIF(LTRIM(RTRIM(@Url)), '') IS NULL
       OR @NoticeType NOT IN ('URL_UPDATED', 'URL_DELETED')
    BEGIN
        SELECT CAST(0 AS BIT) AS Success, N'Not a notice' AS Message;
        RETURN;
    END

    UPDATE jobs.SearchIndexNotices
    SET Url = @Url, NoticeType = @NoticeType, PostingUpdatedAt = @PostingUpdatedAt, NotifiedAt = GETDATE()
    WHERE PostingId = @PostingId;

    IF @@ROWCOUNT = 0
        INSERT INTO jobs.SearchIndexNotices (PostingId, Url, NoticeType, PostingUpdatedAt)
        VALUES (@PostingId, @Url, @NoticeType, @PostingUpdatedAt);

    SELECT CAST(1 AS BIT) AS Success, N'Recorded' AS Message;
END
GO

PRINT 'Job Portal: the notices to Google about the public job pages are in place.';
GO
SET NOEXEC OFF;
GO
