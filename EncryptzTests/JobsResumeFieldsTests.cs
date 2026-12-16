using System.Text.RegularExpressions;
using EncryptzBL.Common.Jobs;
using EncryptzBL.DTO_s;
using Xunit;

namespace EncryptzTests
{
    /// <summary>The profile fields a resume needs (PersonalDB 31): rules, script and who may read them.</summary>
    public class JobsResumeFieldsTests
    {
        private static readonly DateTime Today = new(2026, 12, 16);

        private static string RepositoryRoot()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder?.FullName ?? throw new Xunit.Sdk.XunitException("The repository root was not found");
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { RepositoryRoot() }.Concat(parts).ToArray())).Replace("\r\n", "\n");

        private static string Script() => Read("EncryptzAPI", "Database", "PersonalDB", "31_Jobs_Resume_Fields.sql");

        private static string WithoutComments(string sql)
            => Regex.Replace(Regex.Replace(sql, @"/\*.*?\*/", "", RegexOptions.Singleline), @"--[^\n]*", "");

        // ── languages ─────────────────────────────────────────────────────────

        [Fact]
        public void Languages_are_tidied_and_their_levels_spelt_as_the_list()
        {
            var req = new SaveJobLanguagesRequest
            {
                Languages = new()
                {
                    new() { Name = " Malayalam ", Level = "native" },
                    new() { Name = "", Level = "Basic" },
                    new() { Name = "English", Level = "Fluent" },
                }
            };

            Assert.Null(JobsRules.LanguagesProblem(req));
            Assert.Equal(new[] { "Malayalam:Native", "English:Fluent" }, req.Languages.Select(l => $"{l.Name}:{l.Level}"));
        }

        [Fact]
        public void A_language_without_a_known_level_or_twice_or_the_eleventh_is_refused()
        {
            Assert.Equal("Choose a level for Hindi", JobsRules.LanguagesProblem(new() { Languages = new() { new() { Name = "Hindi", Level = "Good" } } }));
            Assert.Equal("english is in the list twice", JobsRules.LanguagesProblem(new()
            {
                Languages = new() { new() { Name = "English", Level = "Fluent" }, new() { Name = "english", Level = "Basic" } }
            }));
            var eleven = new SaveJobLanguagesRequest { Languages = Enumerable.Range(1, 11).Select(i => new JobLanguageDto { Name = $"L{i}", Level = "Basic" }).ToList() };
            Assert.Equal("Add at most 10 languages", JobsRules.LanguagesProblem(eleven));
        }

        // ── projects ──────────────────────────────────────────────────────────

        [Fact]
        public void A_project_needs_a_title_and_an_https_link_if_any()
        {
            Assert.Equal("Enter the title of the project", JobsRules.ProjectProblem(new JobProjectDto { Title = "  " }, Today));
            Assert.Equal("The link must start with https:// and be a full address",
                JobsRules.ProjectProblem(new JobProjectDto { Title = "Recon", Url = "javascript:alert(1)" }, Today));
            Assert.Null(JobsRules.ProjectProblem(new JobProjectDto { Title = "Recon", Url = "https://github.com/someone/recon" }, Today));
        }

        [Fact]
        public void A_project_s_months_are_checked_like_experience()
        {
            Assert.Equal("The start cannot be in the future",
                JobsRules.ProjectProblem(new JobProjectDto { Title = "A", StartMonth = new DateTime(2027, 1, 1) }, Today));
            Assert.Equal("Enter the start month too",
                JobsRules.ProjectProblem(new JobProjectDto { Title = "A", EndMonth = new DateTime(2025, 1, 1) }, Today));
            Assert.Equal("The end cannot be before the start",
                JobsRules.ProjectProblem(new JobProjectDto { Title = "A", StartMonth = new DateTime(2025, 5, 9), EndMonth = new DateTime(2025, 4, 1) }, Today));

            var p = new JobProjectDto { Title = "A", StartMonth = new DateTime(2025, 5, 19) };
            Assert.Null(JobsRules.ProjectProblem(p, Today));
            Assert.Equal(new DateTime(2025, 5, 1), p.StartMonth);
        }

        // ── achievements, grade, personal details ─────────────────────────────

        [Fact]
        public void An_achievement_needs_a_title_and_a_year_that_has_been()
        {
            Assert.Equal("Enter the achievement or award", JobsRules.AchievementProblem(new JobAchievementDto(), 2026));
            Assert.Equal("Enter a valid year", JobsRules.AchievementProblem(new JobAchievementDto { Title = "Rank 4", Year = 2027 }, 2026));
            Assert.Null(JobsRules.AchievementProblem(new JobAchievementDto { Title = "Rank 4", Year = 2019 }, 2026));
        }

        [Fact]
        public void A_grade_is_short_text()
        {
            var e = new JobEducationDto { Institution = "MG University", Course = "B.Com", Grade = " 78% " };
            Assert.Null(JobsRules.EducationProblem(e, 2026));
            Assert.Equal("78%", e.Grade);

            e.Grade = new string('9', 21);
            Assert.Equal("The grade can have at most 20 characters, for example 78% or 8.4 CGPA", JobsRules.EducationProblem(e, 2026));
        }

        [Fact]
        public void Personal_details_take_only_the_values_of_the_lists()
        {
            var d = new JobPersonalDetailsDto { Gender = "female", MaritalStatus = "", Nationality = " Indian ", Address = "Kochi" };
            Assert.Null(JobsRules.PersonalDetailsProblem(d));
            Assert.Equal("Female", d.Gender);
            Assert.Equal("Indian", d.Nationality);

            Assert.Equal("Choose a value from the list", JobsRules.PersonalDetailsProblem(new JobPersonalDetailsDto { Gender = "X" }));
            Assert.Equal("The address can have at most 300 characters", JobsRules.PersonalDetailsProblem(new JobPersonalDetailsDto { Address = new string('a', 301) }));
        }

        // ── the script ────────────────────────────────────────────────────────

        [Theory]
        [InlineData("USE ")]
        [InlineData("DROP ")]
        [InlineData("TRUNCATE")]
        [InlineData("CREATE DATABASE")]
        public void The_script_only_adds(string forbidden)
        {
            Assert.DoesNotContain(forbidden, WithoutComments(Script()), StringComparison.OrdinalIgnoreCase);
        }

        [Fact]
        public void The_script_runs_only_in_the_personal_database_and_changes_no_procedure_that_exists()
        {
            var script = Script();
            Assert.Contains("SchemaKey = 'PERSONAL_DB'", script);
            Assert.DoesNotContain("PROCEDURE jobs.sp_Education_Save", script);
            Assert.DoesNotContain("PROCEDURE jobs.sp_Profile_Get", script);
        }

        [Fact]
        public void Every_statement_on_the_new_tables_names_the_user()
        {
            foreach (Match m in Regex.Matches(Script(), @"CREATE OR ALTER PROCEDURE jobs\.(?<name>\w+)(?<body>.*?)\nGO", RegexOptions.Singleline))
            {
                var body = WithoutComments(m.Groups["body"].Value);
                foreach (Match st in Regex.Matches(body, @"(UPDATE|DELETE FROM|FROM) jobs\.(Languages|Projects|Achievements|PersonalDetails|Education)\b[^;]*", RegexOptions.Singleline))
                    Assert.True(st.Value.Contains("UserId = @UserId") || st.Value.Contains("WHERE UserId = @UserId"),
                        $"{m.Groups["name"].Value}: {st.Value.Trim()}");
            }
        }

        // ── who may read them ─────────────────────────────────────────────────

        [Fact]
        public void Only_the_person_s_own_page_reads_the_resume_fields()
        {
            var folder = Path.Combine(RepositoryRoot(), "EncryptzBL", "Infrastructure", "Jobs");
            var readers = Directory.GetFiles(folder, "*.cs")
                .Where(f => File.ReadAllText(f).Contains("ReadResumeExtras(") || File.ReadAllText(f).Contains("sp_ResumeExtras_Get"))
                .Select(Path.GetFileName)
                .OrderBy(n => n, StringComparer.Ordinal)
                .ToArray();

            Assert.Equal(new[] { "JobsService.ResumeFields.cs", "JobsService.cs" }, readers);

            var page = Read("EncryptzBL", "Infrastructure", "Jobs", "JobsService.cs");
            var getPage = page.Substring(page.IndexOf("public Task<ApiResponse<JobProfilePageDto>> GetPage(", StringComparison.Ordinal));
            getPage = getPage.Substring(0, getPage.IndexOf("private static JobProfilePageDto MapPage", StringComparison.Ordinal));
            Assert.Contains("await ReadResumeExtras(userId, page);", getPage);
            Assert.Single(Regex.Matches(page, @"ReadResumeExtras\("));
        }

        [Fact]
        public void No_other_script_or_service_touches_the_personal_details()
        {
            var root = RepositoryRoot();
            var sql = Directory.GetFiles(Path.Combine(root, "EncryptzAPI", "Database"), "*.sql", SearchOption.AllDirectories)
                .Where(f => !f.EndsWith("31_Jobs_Resume_Fields.sql", StringComparison.Ordinal) && File.ReadAllText(f).Contains("PersonalDetails"));
            Assert.Empty(sql);

            var code = Directory.GetFiles(Path.Combine(root, "EncryptzBL"), "*.cs", SearchOption.AllDirectories)
                .Where(f => File.ReadAllText(f).Contains("PersonalDetails"))
                .Select(Path.GetFileName)
                .OrderBy(n => n, StringComparer.Ordinal)
                .ToArray();
            Assert.Equal(new[] { "IJobsService.cs", "JobsDtos.cs", "JobsRules.cs", "JobsService.ResumeFields.cs" }, code);
        }
    }
}
