/* =============================================================================
   MainDB · 113 · The standard HSN / SAC rate rows of some codes on a date
   -----------------------------------------------------------------------------
   The Finance GST engine (F3.5, ProjectDB 89) works out the tax of a voucher line from the
   rate rows of its HSN / SAC code that are valid on the voucher date: the full rate, a rate
   that depends on the value per unit (up to / above), cess and whether the rate is verified.
   Tenants on the standard list read them here; tenants with their own list read
   fin.sp_Hsn_RatesOn in their company database.

   ADDS
     dbo.sp_Hsn_RatesOn     @Codes (JSON array of codes), @AsOn: the rate rows valid on the date

   Reads only; changes no row. Run in the SaaS main database AFTER 109. SAFE TO RE-RUN.
   Select the SaaS main database in SSMS before running. No USE statement on purpose.
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET NOEXEC OFF;
GO

IF DB_NAME() IN ('master', 'model', 'msdb', 'tempdb') OR OBJECT_ID('dbo.HsnSac') IS NULL OR OBJECT_ID('dbo.HsnSacRate') IS NULL
BEGIN
    RAISERROR('Select the SaaS main database (script 109 run) before running this script. Nothing was changed.', 16, 1);
    SET NOEXEC ON;
END
GO

CREATE OR ALTER PROCEDURE dbo.sp_Hsn_RatesOn
    @Codes NVARCHAR(MAX),            -- ["8415","996511"]
    @AsOn  DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT h.Code, r.HsnSacRateId, r.HsnSacId, r.FromDate, r.ToDate, r.CondType, r.CondValue, r.CondText, r.GstRate,
           r.CessType, r.CessPercent, r.CessPerUnit, r.IsVerified
    FROM dbo.HsnSac h
    JOIN dbo.HsnSacRate r ON r.HsnSacId = h.HsnSacId
    WHERE h.Code IN (SELECT CONVERT(VARCHAR(8), value) FROM OPENJSON(ISNULL(@Codes, N'[]')))
      AND r.FromDate <= @AsOn AND (r.ToDate IS NULL OR r.ToDate >= @AsOn)
    ORDER BY h.Code, r.CondType, r.CondValue, r.GstRate;
END
GO
