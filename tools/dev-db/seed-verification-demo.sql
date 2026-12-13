/* =============================================================================
   DEV ONLY · demo data for the platform console Verification page (PersonalDB)
   -----------------------------------------------------------------------------
   Five job-seekers (UserId 990001..990005), two certificates and three job postings waiting
   for review, one verified person and two rejections, so every tab of
   /platform/admin?section=verification has something to show. The users exist only in the
   jobs tables; nobody can sign in as them. Refuses to run outside an EZDEV_* database.
   Safe to re-run: does nothing once UserId 990001 has a profile.

   sqlcmd -S "(localdb)\MSSQLLocalDB" -d EZDEV_PersonalDB -I -b -f 65001 -i tools/dev-db/seed-verification-demo.sql
   ============================================================================= */
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET NOEXEC OFF;
GO
IF DB_NAME() NOT LIKE N'EZDEV[_]%'
BEGIN
    RAISERROR('Dev database only (EZDEV_*).', 16, 1);
    SET NOEXEC ON;
END
GO
IF EXISTS (SELECT 1 FROM jobs.Profiles WHERE UserId = 990001)
BEGIN
    PRINT 'Verification demo data already there.';
    SET NOEXEC ON;
END
GO
BEGIN TRANSACTION;

DECLARE @Now DATETIME = GETDATE();
DECLARE @Pdf VARBINARY(MAX) = CAST('%PDF-1.4 demo certificate' AS VARBINARY(MAX));

INSERT INTO jobs.Profiles (UserId, FullName, Headline, City, ContactEmail, ContactPhone, DateOfBirth, IsVisible, UpdatedAt, VerifiedAt, VerifiedBy)
VALUES
 (990001, N'Anil Kumar P',  N'AC technician · 6 years',        N'Chalakudy', N'anil.kumar@example.com', N'+91 90000 01234', '1994-03-03', 1, DATEADD(DAY, -3, @Now), NULL, NULL),
 (990002, N'Sneha Raj',     N'Front office and billing',       N'Kozhikode', N'sneha.raj@example.com',  N'',                NULL,         0, DATEADD(DAY, -7, @Now), NULL, NULL),
 (990003, N'Rahul Pillai',  N'Electrician, commercial',        N'Kollam',    N'rahul.p@example.com',    N'+91 90000 05678', '1990-08-21', 1, DATEADD(DAY, -15, @Now), DATEADD(DAY, -11, @Now), N'Platform Administrator'),
 (990004, N'Vishnu Mohan',  N'Fresher, ITI electrician',       N'Thrissur',  N'vishnu.m@example.com',   N'+91 90000 04321', '2003-01-12', 1, DATEADD(DAY, -4, @Now), NULL, NULL),
 (990005, N'Anjali Nair',   N'Telecaller',                     N'Kozhikode', N'anjali.n@example.com',   N'',                NULL,         1, DATEADD(DAY, -6, @Now), NULL, NULL);

-- two certificates waiting: one late (5 days), one recent
DECLARE @F1 INT, @F2 INT;
INSERT INTO jobs.Files (UserId, Kind, FileName, ContentType, SizeBytes, Content, UploadedAt)
VALUES (990001, N'Certificate', N'diploma-rac-2021.pdf', N'application/pdf', DATALENGTH(@Pdf), @Pdf, DATEADD(DAY, -5, @Now));
SET @F1 = SCOPE_IDENTITY();
INSERT INTO jobs.Files (UserId, Kind, FileName, ContentType, SizeBytes, Content, UploadedAt)
VALUES (990004, N'Certificate', N'iti-electrician-2023.pdf', N'application/pdf', DATALENGTH(@Pdf), @Pdf, DATEADD(HOUR, -3, @Now));
SET @F2 = SCOPE_IDENTITY();

INSERT INTO jobs.Certificates (UserId, Title, Issuer, IssuedOn, FileId, Status)
VALUES (990001, N'Diploma in Refrigeration and Air Conditioning', N'Govt. ITI Chalakudy', '2021-04-14', @F1, N'Uploaded'),
       (990004, N'ITI Electrician (NCVT)', N'Govt. ITI Thrissur', '2023-07-30', @F2, N'Uploaded');

-- three job postings in review, one of them changed after it was public
INSERT INTO jobs.Postings (CompanyId, CompanyName, Title, City, EmploymentType, WorkMode, ExperienceMinYears, ExperienceMaxYears,
                           SalaryMin, SalaryMax, Skills, Description, Status, ClosesOn, PostedBy, PublishedAt, CreatedAt, UpdatedAt)
VALUES
 (990101, N'ZELOVA TECHNOLOGIES', N'Service Technician, Washing Machines', N'Thrissur', N'Full-time', N'On-site', 2, 5, 18000, 26000,
  N'Washing machine repair, Two-wheeler, Malayalam',
  N'Attend home service calls for front-load and top-load washing machines across Thrissur town. Diagnose faults, replace parts, and explain the work to the customer. Two-wheeler and licence needed; fuel paid. Training on new models is given in the first two weeks.',
  N'InReview', DATEADD(DAY, 18, CAST(@Now AS DATE)), 990201, NULL, DATEADD(DAY, -2, @Now), DATEADD(DAY, -2, @Now)),
 (990102, N'Meera Home Appliances', N'Customer Care Executive', N'Kozhikode', N'Full-time', N'On-site', 1, NULL, NULL, NULL,
  N'Telecalling, Complaint booking', N'Take customer calls, book service complaints and follow up until the job is closed.',
  N'InReview', DATEADD(DAY, 7, CAST(@Now AS DATE)), 990202, DATEADD(DAY, -20, @Now), DATEADD(DAY, -20, @Now), DATEADD(DAY, -1, @Now)),
 (990103, N'Arjun Electricals', N'Accounts Assistant', N'Thrissur', N'Part-time', N'Hybrid', 0, 2, 12000, 15000,
  N'Tally, GST', N'Keep the day book, bank entries and GST returns of a small electrical shop.',
  N'InReview', NULL, 990203, NULL, DATEADD(DAY, -6, @Now), DATEADD(DAY, -6, @Now));

-- two rejections companies made (read-only list)
DECLARE @P1 INT = (SELECT PostingId FROM jobs.Postings WHERE CompanyId = 990101);
DECLARE @P2 INT = (SELECT PostingId FROM jobs.Postings WHERE CompanyId = 990102);
INSERT INTO jobs.Applications (PostingId, UserId, Status, AppliedAt, StatusAt, RejectReason)
VALUES (@P1, 990004, N'Rejected', DATEADD(DAY, -2, @Now), DATEADD(DAY, -1, @Now), N'Needs at least two years of home-appliance work; please apply again next year.'),
       (@P2, 990005, N'Rejected', DATEADD(DAY, -6, @Now), DATEADD(DAY, -4, @Now), N'Position filled before the interview.');

INSERT INTO jobs.Rejections (ApplicationId, PostingId, CompanyId, UserId, CompanyName, JobTitle, Skills, Reason, RejectedAt)
SELECT a.ApplicationId, a.PostingId, p.CompanyId, a.UserId, p.CompanyName, p.Title,
       CASE WHEN p.CompanyId = 990102 THEN N'' ELSE p.Skills END, a.RejectReason, a.StatusAt
FROM jobs.Applications a
JOIN jobs.Postings p ON p.PostingId = a.PostingId
WHERE a.UserId IN (990004, 990005);

COMMIT;
PRINT 'Verification demo data added.';
GO
SET NOEXEC OFF;
GO
