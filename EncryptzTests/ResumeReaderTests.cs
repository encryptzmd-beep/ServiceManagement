using System.IO.Compression;
using System.Text;
using EncryptzBL.Common.Jobs;
using EncryptzBL.DTO_s;
using UglyToad.PdfPig.Fonts.Standard14Fonts;
using UglyToad.PdfPig.Writer;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Reading a resume to fill a profile (ResumeReader): the guesses, and the files it refuses.</summary>
    public class ResumeReaderTests
    {
        private static readonly DateTime Today = new(2026, 12, 17);

        private const string Accountant = @"ANJALI MENON
Senior Accountant
Kochi, Kerala | +91 98470 12345 | anjali.menon@example.invalid | linkedin.com/in/anjali-menon

PROFILE SUMMARY
Chartered accountant with 7 years in audit and GST compliance for trading and manufacturing firms.

WORK EXPERIENCE
Senior Accountant | Malabar Traders Pvt Ltd | Jun 2021 - Present
• Prepared monthly GST returns and reconciliations
• Led the statutory audit with the external auditors
Audit Assistant
Varghese & Co, Ernakulam
Jul 2018 – May 2021
• Vouching and verification for 40 clients

EDUCATION
CA Final, Institute of Chartered Accountants of India, 2015 - 2018
B.Com, St. Teresa's College, Ernakulam, 2012 - 2015, 82%

SKILLS
Tally Prime, GST, Audit, MS Excel; TDS | Zoho Books

LANGUAGES
English (Fluent), Malayalam (Native), Hindi (Basic)

PERSONAL DETAILS
Date of Birth: 12/03/1995
Nationality: Indian
";

        private const string Technician = @"Rahul Nair
Service Technician – HVAC
Email: rahul.nair@example.invalid
Mobile: 9446012345
Address: 12/4 Beach Road, Kozhikode, Kerala - 673001

Career Objective
To work as an HVAC technician in a growing service company.

Experience
Blue Star Limited
Senior Technician (VRF and Chiller) 2022 to till date
Cool Air Services, Calicut – Technician – 03/2019 - 12/2021
Installation and maintenance of split and cassette units

Educational Qualification
ITI Refrigeration and Air Conditioning, Govt ITI Kozhikode, 2018
SSLC, GHSS Feroke, 2016, 78%

Technical Skills
HVAC, VRF, Chiller maintenance, AutoCAD

Languages Known: Malayalam, English, Tamil
";

        [Fact]
        public void The_person_and_the_contact_are_read_from_the_top()
        {
            var r = ResumeReader.Parse(Accountant, Today);

            Assert.Equal("Anjali Menon", r.FullName);
            Assert.Equal("Senior Accountant", r.Headline);
            Assert.Equal("anjali.menon@example.invalid", r.Email);
            Assert.Equal("+91 98470 12345", r.Phone);
            Assert.Equal("Kochi", r.City);
            Assert.Equal(new DateTime(1995, 3, 12), r.DateOfBirth);
            Assert.Equal(new[] { "https://linkedin.com/in/anjali-menon" }, r.Links);
            Assert.StartsWith("Chartered accountant with 7 years", r.Summary);
        }

        [Fact]
        public void Each_job_is_read_with_its_title_organisation_period_and_description()
        {
            var r = ResumeReader.Parse(Accountant, Today);

            Assert.Equal(2, r.Experience.Count);

            var now = r.Experience[0];
            Assert.Equal("Senior Accountant", now.Title);
            Assert.Equal("Malabar Traders Pvt Ltd", now.Organisation);
            Assert.Equal(new DateTime(2021, 6, 1), now.StartMonth);
            Assert.True(now.IsCurrent);
            Assert.Null(now.EndMonth);
            Assert.Contains("Prepared monthly GST returns", now.Description);
            Assert.DoesNotContain("Audit Assistant", now.Description);

            var before = r.Experience[1];
            Assert.Equal("Audit Assistant", before.Title);
            Assert.StartsWith("Varghese & Co", before.Organisation);
            Assert.Equal(new DateTime(2018, 7, 1), before.StartMonth);
            Assert.Equal(new DateTime(2021, 5, 1), before.EndMonth);
            Assert.False(before.IsCurrent);
            Assert.Contains("Vouching", before.Description);

            // Jul 2018 to Dec 2026 without a gap
            Assert.Equal(8.5m, r.ExperienceYears);
        }

        [Fact]
        public void Education_skills_and_languages_are_read()
        {
            var r = ResumeReader.Parse(Accountant, Today);

            Assert.Equal(2, r.Education.Count);
            Assert.Equal("CA Final", r.Education[0].Course);
            Assert.Equal("Institute of Chartered Accountants of India", r.Education[0].Institution);
            Assert.Equal(2015, r.Education[0].StartYear);
            Assert.Equal(2018, r.Education[0].EndYear);
            Assert.Equal("B.Com", r.Education[1].Course);
            Assert.Equal("St. Teresa's College", r.Education[1].Institution);
            Assert.Equal("82%", r.Education[1].Grade);

            Assert.Equal(new[] { "Tally Prime", "GST", "Audit", "MS Excel", "TDS", "Zoho Books" }, r.Skills);

            Assert.Equal(new[] { "English", "Malayalam", "Hindi" }, r.Languages.Select(l => l.Name));
            Assert.Equal(new[] { "Fluent", "Native", "Basic" }, r.Languages.Select(l => l.Level));
        }

        [Fact]
        public void A_resume_in_another_layout_is_read_too()
        {
            var r = ResumeReader.Parse(Technician, Today);

            Assert.Equal("Rahul Nair", r.FullName);
            Assert.Equal("Service Technician – HVAC", r.Headline);
            Assert.Equal("9446012345", r.Phone);
            Assert.Equal("Kozhikode", r.City);
            Assert.Null(r.DateOfBirth);

            Assert.Equal(2, r.Experience.Count);
            Assert.Equal("Blue Star Limited", r.Experience[0].Organisation);
            Assert.StartsWith("Senior Technician", r.Experience[0].Title);
            Assert.Equal(new DateTime(2022, 1, 1), r.Experience[0].StartMonth);
            Assert.True(r.Experience[0].IsCurrent);
            Assert.Equal("Cool Air Services", r.Experience[1].Organisation);
            Assert.Equal("Technician", r.Experience[1].Title);
            Assert.Equal(new DateTime(2019, 3, 1), r.Experience[1].StartMonth);
            Assert.Equal(new DateTime(2021, 12, 1), r.Experience[1].EndMonth);

            Assert.Equal(2, r.Education.Count);
            Assert.StartsWith("ITI", r.Education[0].Course);
            Assert.Equal(2018, r.Education[0].EndYear);
            Assert.Equal("SSLC", r.Education[1].Course);
            Assert.Equal("78%", r.Education[1].Grade);

            Assert.Equal(new[] { "HVAC", "VRF", "Chiller maintenance", "AutoCAD" }, r.Skills);
            Assert.Equal(new[] { "Malayalam", "English", "Tamil" }, r.Languages.Select(l => l.Name));
        }

        [Fact]
        public void A_resume_without_a_heading_is_read_without_inventing_entries()
        {
            var r = ResumeReader.Parse("Meera Pillai\nmeera@example.invalid\nI like working with people.", Today);

            Assert.Equal("Meera Pillai", r.FullName);
            Assert.Equal("meera@example.invalid", r.Email);
            Assert.Empty(r.Experience);
            Assert.Empty(r.Education);
            Assert.Empty(r.Skills);
            Assert.Null(r.ExperienceYears);
        }

        [Fact]
        public void A_date_in_the_future_is_never_proposed()
        {
            var r = ResumeReader.Parse("Arun Das\nExperience\nDeveloper | Kerala Software Solutions | Jan 2025 - Mar 2030\n", Today);

            Assert.Single(r.Experience);
            Assert.Equal(new DateTime(2026, 12, 1), r.Experience[0].EndMonth);
        }

        [Fact]
        public void A_link_broken_over_two_lines_is_joined()
        {
            var r = ResumeReader.Parse("Meera Krishnan\nThrissur | meera@example.invalid | linkedin.com/in/meera-\nkrishnan\nSkills\nGST", Today);
            Assert.Equal(new[] { "https://linkedin.com/in/meera-krishnan" }, r.Links);
        }

        // ── files ─────────────────────────────────────────────────────────────

        [Fact]
        public async Task A_word_docx_is_read()
        {
            var (data, problem) = await ResumeReader.ReadAsync("Rahul_Nair.docx", Docx(Technician), Today);

            Assert.Null(problem);
            Assert.NotNull(data);
            Assert.Equal("Rahul_Nair.docx", data!.FileName);
            Assert.Equal("Rahul Nair", data.FullName);
            Assert.Equal(2, data.Experience.Count);
        }

        [Fact]
        public async Task A_pdf_is_read()
        {
            var (data, problem) = await ResumeReader.ReadAsync("Anjali.pdf", Pdf(Accountant), Today);

            Assert.Null(problem);
            Assert.Equal("Anjali Menon", data!.FullName);
            Assert.Equal("anjali.menon@example.invalid", data.Email);
            Assert.Equal(2, data.Experience.Count);
            Assert.Contains("GST", data.Skills);
        }

        [Fact]
        public async Task An_old_word_file_is_refused_with_a_way_out()
        {
            var doc = new byte[] { 0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1, 0, 0, 0, 0 };
            var (data, problem) = await ResumeReader.ReadAsync("cv.doc", doc, Today);

            Assert.Null(data);
            Assert.Equal(ResumeReader.OldWord, problem);
        }

        [Fact]
        public async Task A_file_without_text_or_a_broken_file_is_refused()
        {
            var (_, empty) = await ResumeReader.ReadAsync("scan.pdf", Pdf(""), Today);
            Assert.Equal(ResumeReader.NothingReadable, empty);

            var broken = Encoding.ASCII.GetBytes("%PDF-1.4 this is not a pdf at all");
            var (_, problem) = await ResumeReader.ReadAsync("broken.pdf", broken, Today);
            Assert.Equal(ResumeReader.NothingReadable, problem);
        }

        [Fact]
        public async Task A_file_that_is_not_what_its_name_says_is_refused()
        {
            var (_, problem) = await ResumeReader.ReadAsync("cv.pdf", Encoding.ASCII.GetBytes("<html>hello</html>"), Today);
            Assert.Equal("The content of the file does not match its type", problem);

            var (_, type) = await ResumeReader.ReadAsync("cv.txt", Encoding.ASCII.GetBytes("Anjali"), Today);
            Assert.Equal("A resume must be a PDF, DOC or DOCX file", type);
        }

        [Fact]
        public async Task A_docx_written_with_backslash_folders_is_read()
        {
            var docx = Docx(Technician);
            using var source = new ZipArchive(new MemoryStream(docx), ZipArchiveMode.Read);
            var xml = new StreamReader(source.GetEntry("word/document.xml")!.Open()).ReadToEnd();
            using var memory = new MemoryStream();
            using (var zip = new ZipArchive(memory, ZipArchiveMode.Create, true))
            {
                using var writer = new StreamWriter(zip.CreateEntry("word\\document.xml").Open());
                writer.Write(xml);
            }

            var (data, problem) = await ResumeReader.ReadAsync("cv.docx", memory.ToArray(), Today);
            Assert.Null(problem);
            Assert.Equal("Rahul Nair", data!.FullName);
        }

        // ── the first visit ───────────────────────────────────────────────────

        [Fact]
        public void A_profile_with_only_the_account_details_is_new()
        {
            var page = new JobProfilePageDto { Profile = new JobProfileDto { FullName = "Anjali Menon", ContactEmail = "a@example.invalid" } };
            Assert.True(JobsRules.IsEmptyProfile(page));

            page.Skills.Add(new JobSkillDto { SkillName = "GST", Rating = 3 });
            Assert.False(JobsRules.IsEmptyProfile(page));

            Assert.False(JobsRules.IsEmptyProfile(new JobProfilePageDto { Profile = new JobProfileDto { Headline = "Accountant" } }));
            Assert.False(JobsRules.IsEmptyProfile(new JobProfilePageDto { Resume = new JobFileInfoDto { FileId = 1 } }));
        }

        // ── test files ────────────────────────────────────────────────────────

        private static byte[] Docx(string text)
        {
            var body = new StringBuilder();
            foreach (var line in text.Replace("\r\n", "\n").Split('\n'))
                body.Append("<w:p><w:r><w:t xml:space=\"preserve\">").Append(System.Security.SecurityElement.Escape(line)).Append("</w:t></w:r></w:p>");

            using var memory = new MemoryStream();
            using (var zip = new ZipArchive(memory, ZipArchiveMode.Create, true))
            {
                var entry = zip.CreateEntry("word/document.xml");
                using var writer = new StreamWriter(entry.Open());
                writer.Write("<?xml version=\"1.0\" encoding=\"UTF-8\"?><w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>"
                             + body + "</w:body></w:document>");
            }
            return memory.ToArray();
        }

        private static byte[] Pdf(string text)
        {
            var builder = new PdfDocumentBuilder();
            var font = builder.AddStandard14Font(Standard14Font.Helvetica);
            var page = builder.AddPage(595, 842);
            double y = 800;
            foreach (var line in text.Replace("\r\n", "\n").Split('\n'))
            {
                // the standard fonts have no bullet or dash glyphs outside Latin-1
                var plain = line.Replace('•', '-').Replace('–', '-').Replace('’', '\'');
                if (plain.Length > 0)
                    page.AddText(plain, 9, new UglyToad.PdfPig.Core.PdfPoint(40, y), font);
                y -= 13;
            }
            return builder.Build();
        }
    }
}
