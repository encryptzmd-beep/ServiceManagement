using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using EncryptzAPI.Provisioning;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Jobs.Indexing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Telling Google about the public job pages (Indexing API, PersonalDB script 29).</summary>
    public class JobsSearchIndexingTests
    {
        private const string Site = "https://careers.encryptz.in";
        private static readonly DateTime Monday = new(2026, 12, 7, 10, 0, 0);

        private static string Root()
        {
            var folder = new DirectoryInfo(AppContext.BaseDirectory);
            while (folder != null && !File.Exists(Path.Combine(folder.FullName, "EncryptzAPI", "Program.cs")))
                folder = folder.Parent;
            return folder!.FullName;
        }

        private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray()));

        private static PublicPostingLinkDto Job(int id, string title, string city, DateTime updated)
            => new() { PostingId = id, Title = title, City = city, UpdatedAt = updated };

        // ── the address is the one the page names as canonical ──────────────

        [Theory]
        [InlineData("PROFESSIONAL ACCOUNTANT", "Ernakulam", "professional-accountant-ernakulam")]
        [InlineData("Site Supervisor Needed", "Chalakudy", "site-supervisor-needed-chalakudy")]
        [InlineData("Café Manager (Night)", "Kochi", "cafe-manager-night-kochi")]
        [InlineData("  --C# / .NET Developer--  ", "", "c-net-developer")]
        [InlineData("", "", "job")]
        [InlineData("മലയാളം", null, "job")]
        public void The_slug_is_the_same_as_on_the_page(string title, string? city, string slug)
            => Assert.Equal(slug, JobIndexingRules.Slug(title, city));

        [Fact]
        public void A_long_slug_is_cut_at_80_without_a_dash_at_the_end()
        {
            var slug = JobIndexingRules.Slug(string.Join(" ", Enumerable.Repeat("abcdefghi", 12)), "Kochi");
            Assert.True(slug.Length <= 80);
            Assert.False(slug.EndsWith('-'));
            Assert.Equal("/jobs/7/" + slug, JobIndexingRules.JobPath(7, string.Join(" ", Enumerable.Repeat("abcdefghi", 12)), "Kochi"));
        }

        [Theory]
        [InlineData("https://careers.encryptz.in/", "https://careers.encryptz.in")]
        [InlineData("http://localhost:4000", "http://localhost:4000")]
        [InlineData("careers.encryptz.in", null)]
        [InlineData("https://careers.encryptz.in/?x=1", null)]
        [InlineData("ftp://careers.encryptz.in", null)]
        [InlineData("", null)]
        public void Only_an_http_address_of_its_own_is_a_site(string configured, string? site)
            => Assert.Equal(site, JobIndexingRules.SiteUrl(configured));

        [Fact]
        public void Nothing_is_sent_until_the_key_file_and_the_site_are_set()
        {
            Assert.False(new GoogleIndexingOptions().Configured);
            Assert.False(new GoogleIndexingOptions { KeyFile = "key.json" }.Configured);
            Assert.False(new GoogleIndexingOptions { SiteUrl = Site }.Configured);
            Assert.True(new GoogleIndexingOptions { KeyFile = "key.json", SiteUrl = Site }.Configured);

            var empty = new ConfigurationBuilder().Build();
            Assert.False(JobIndexingWorker.Read(empty).Configured);
            Assert.Equal(180, JobIndexingWorker.Read(empty).DailyLimit);
            Assert.Equal(TimeSpan.FromMinutes(5), JobIndexingWorker.Interval(new GoogleIndexingOptions { IntervalMinutes = 1 }));
        }

        // ── what to tell ─────────────────────────────────────────────────────

        [Fact]
        public void New_changed_and_moved_jobs_are_updated_and_unchanged_ones_left_alone()
        {
            var open = new[]
            {
                Job(1, "Accountant", "Kochi", Monday),                 // never told
                Job(2, "Driver", "Thrissur", Monday),                  // told, unchanged
                Job(3, "Electrician", "Kollam", Monday.AddHours(2)),  // changed since
                Job(4, "Senior Nurse", "Kochi", Monday),               // renamed: new address
            };
            var told = new[]
            {
                new IndexNotice(2, Site + "/jobs/2/driver-thrissur", JobIndexingRules.Updated, Monday),
                new IndexNotice(3, Site + "/jobs/3/electrician-kollam", JobIndexingRules.Updated, Monday),
                new IndexNotice(4, Site + "/jobs/4/nurse-kochi", JobIndexingRules.Updated, Monday),
            };

            var plan = JobIndexingRules.Plan(open, told, Site, 100);

            Assert.Equal(new[] { 3, 4, 1 }, plan.Select(n => n.PostingId));
            Assert.All(plan, n => Assert.Equal(JobIndexingRules.Updated, n.NoticeType));
            Assert.Equal(Site + "/jobs/4/senior-nurse-kochi", plan.Single(n => n.PostingId == 4).Url);
        }

        [Fact]
        public void A_job_that_went_away_is_deleted_first_at_its_old_address()
        {
            var open = new[] { Job(1, "Accountant", "Kochi", Monday) };
            var told = new[]
            {
                new IndexNotice(9, Site + "/jobs/9/welder-kochi", JobIndexingRules.Updated, Monday),
                new IndexNotice(8, Site + "/jobs/8/old-kochi", JobIndexingRules.Deleted, null),   // told already
            };

            var plan = JobIndexingRules.Plan(open, told, Site, 100);

            Assert.Equal(2, plan.Count);
            Assert.Equal(new IndexNotice(9, Site + "/jobs/9/welder-kochi", JobIndexingRules.Deleted, null), plan[0]);
            Assert.Equal(1, plan[1].PostingId);
        }

        [Fact]
        public void The_plan_keeps_within_the_allowance()
        {
            var open = Enumerable.Range(1, 50).Select(i => Job(i, "Job " + i, "Kochi", Monday.AddMinutes(i))).ToList();

            Assert.Equal(10, JobIndexingRules.Plan(open, Array.Empty<IndexNotice>(), Site, 10).Count);
            Assert.Empty(JobIndexingRules.Plan(open, Array.Empty<IndexNotice>(), Site, 0));
            Assert.Equal(50, JobIndexingRules.Plan(open, Array.Empty<IndexNotice>(), Site, 10).First().PostingId);
        }

        // ── a round ──────────────────────────────────────────────────────────

        private sealed class FakeStore : IJobIndexStore
        {
            public List<PublicPostingLinkDto> Open = new();
            public List<IndexNotice> Told = new();
            public int SentLastDay;
            public List<IndexNotice> Recorded = new();

            public Task<List<PublicPostingLinkDto>> GetOpenJobsAsync() => Task.FromResult(Open);
            public Task<(List<IndexNotice> Told, int SentLastDay)> GetToldAsync() => Task.FromResult((Told, SentLastDay));
            public Task RecordAsync(IndexNotice notice) { Recorded.Add(notice); return Task.CompletedTask; }
        }

        private sealed class FakeGoogle : IGoogleIndexingPublisher
        {
            public Queue<PublishOutcome> Answers = new();
            public List<(string Url, string Type)> Sent = new();

            public Task<PublishOutcome> PublishAsync(string url, string noticeType, CancellationToken ct)
            {
                Sent.Add((url, noticeType));
                return Task.FromResult(Answers.Count > 0 ? Answers.Dequeue() : PublishOutcome.Accepted);
            }
        }

        [Fact]
        public async Task Only_accepted_notices_are_remembered_and_a_refusal_ends_the_round()
        {
            var store = new FakeStore { Open = { Job(1, "A", "Kochi", Monday.AddMinutes(3)), Job(2, "B", "Kochi", Monday.AddMinutes(2)), Job(3, "C", "Kochi", Monday.AddMinutes(1)) } };
            var google = new FakeGoogle { Answers = new(new[] { PublishOutcome.Accepted, PublishOutcome.QuotaExceeded }) };

            var round = await new JobIndexingRunner(store, google, NullLogger.Instance).RunAsync(Site, 180, CancellationToken.None);

            Assert.Equal(new IndexingRound(1, 2, PublishOutcome.QuotaExceeded), round);
            Assert.Equal(2, google.Sent.Count);
            Assert.Equal(1, Assert.Single(store.Recorded).PostingId);
        }

        [Fact]
        public async Task The_notices_of_the_last_day_count_against_the_allowance()
        {
            var store = new FakeStore { SentLastDay = 179, Open = { Job(1, "A", "Kochi", Monday), Job(2, "B", "Kochi", Monday) } };
            var google = new FakeGoogle();

            var round = await new JobIndexingRunner(store, google, NullLogger.Instance).RunAsync(Site, 180, CancellationToken.None);

            Assert.Equal(1, round.Sent);
            Assert.Single(google.Sent);
        }

        // ── signing in to Google ─────────────────────────────────────────────

        [Fact]
        public void The_token_request_is_signed_with_the_service_account_key()
        {
            using var rsa = RSA.Create(2048);
            var key = ServiceAccountKey.Parse(JsonSerializer.Serialize(new
            {
                type = "service_account",
                client_email = "indexer@encryptz-jobs.iam.gserviceaccount.com",
                private_key = rsa.ExportPkcs8PrivateKeyPem(),
            }))!;
            var now = new DateTimeOffset(2026, 12, 7, 4, 30, 0, TimeSpan.Zero);

            var parts = GoogleIndexingClient.SignedAssertion(key, now).Split('.');
            static byte[] FromBase64Url(string s) => Convert.FromBase64String(s.Replace('-', '+').Replace('_', '/').PadRight(s.Length + (4 - s.Length % 4) % 4, '='));

            Assert.Equal(3, parts.Length);
            Assert.True(rsa.VerifyData(Encoding.ASCII.GetBytes(parts[0] + "." + parts[1]), FromBase64Url(parts[2]), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1));
            using var claims = JsonDocument.Parse(FromBase64Url(parts[1]));
            Assert.Equal("indexer@encryptz-jobs.iam.gserviceaccount.com", claims.RootElement.GetProperty("iss").GetString());
            Assert.Equal(GoogleIndexingClient.Scope, claims.RootElement.GetProperty("scope").GetString());
            Assert.Equal(GoogleIndexingClient.TokenUrl, claims.RootElement.GetProperty("aud").GetString());
            Assert.Equal(3600, claims.RootElement.GetProperty("exp").GetInt64() - claims.RootElement.GetProperty("iat").GetInt64());
        }

        [Theory]
        [InlineData(null)]
        [InlineData("not json")]
        [InlineData("{\"client_email\":\"a@b.c\"}")]
        [InlineData("{\"client_email\":\"a@b.c\",\"private_key\":\"secret\"}")]
        public void A_file_that_is_not_a_service_account_key_is_refused(string? json)
            => Assert.Null(ServiceAccountKey.Parse(json));

        // ── the script ───────────────────────────────────────────────────────

        [Fact]
        public void The_script_only_adds_is_safe_to_re_run_and_keeps_no_company_or_person()
        {
            var script = Read("EncryptzAPI", "Database", "PersonalDB", "29_Jobs_Search_Indexing.sql");

            Assert.Contains("SchemaKey = 'PERSONAL_DB'", script);
            Assert.Contains("IF OBJECT_ID('jobs.SearchIndexNotices', 'U') IS NULL", script);
            Assert.Contains("IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SearchIndexNotices_NotifiedAt'", script);
            Assert.DoesNotMatch(new Regex(@"\b(DROP|TRUNCATE|DELETE)\b"), script);
            Assert.DoesNotMatch(new Regex(@"ALTER\s+TABLE\s+jobs\.Postings"), script);
            Assert.DoesNotContain("CompanyId", script);
            Assert.DoesNotContain("UserId", script);
        }

        [Fact]
        public void The_worker_is_registered_with_its_http_client()
        {
            var registration = Read("EncryptzAPI", "SrvInjection", "ServiceRegistration.cs");
            Assert.Contains("services.AddHostedService<JobIndexingWorker>();", registration);
            Assert.Contains("services.AddHttpClient(JobIndexingWorker.HttpClientName", registration);
        }
    }
}
