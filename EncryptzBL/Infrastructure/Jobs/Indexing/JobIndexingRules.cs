using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Jobs.Indexing
{
    /// <summary>The last thing Google was told about one job (jobs.SearchIndexNotices).</summary>
    public sealed record IndexNotice(int PostingId, string Url, string NoticeType, DateTime? PostingUpdatedAt);

    /// <summary>
    /// The settings of the notices to Google (section "GoogleIndexing" of the API settings). Off
    /// until both the key file and the site address are given.
    /// </summary>
    public sealed class GoogleIndexingOptions
    {
        public const string Section = "GoogleIndexing";

        /// <summary>The JSON key of a Google service account (a file on the server, never in git).</summary>
        public string? KeyFile { get; set; }

        /// <summary>The public address of the job pages, as the page server's SITE_URL: https://careers.encryptz.in.</summary>
        public string? SiteUrl { get; set; }

        /// <summary>Notices per 24 hours; Google allows 200 a day unless more is asked for.</summary>
        public int DailyLimit { get; set; } = 180;

        /// <summary>How often the open jobs are compared with what Google was told.</summary>
        public int IntervalMinutes { get; set; } = 15;

        public bool Configured => !string.IsNullOrWhiteSpace(KeyFile) && JobIndexingRules.SiteUrl(SiteUrl) != null;
    }

    /// <summary>What to tell Google, worked out without Google or a database (tested).</summary>
    public static class JobIndexingRules
    {
        public const string Updated = "URL_UPDATED";
        public const string Deleted = "URL_DELETED";

        /// <summary>The longest address the table keeps.</summary>
        public const int MaxUrlLength = 400;

        private static readonly Regex NotWordChars = new("[^a-z0-9]+", RegexOptions.CultureInvariant);

        /// <summary>
        /// The readable part of a job's address, "accountant-ernakulam": the same as jobSlug of the
        /// page (public-jobs-service.ts), so Google is told the address the page names as canonical.
        /// </summary>
        public static string Slug(string? title, string? city)
        {
            var text = $"{title ?? ""} {city ?? ""}".Normalize(NormalizationForm.FormKD);
            var plain = new StringBuilder(text.Length);
            foreach (var c in text)
                if (c < '̀' || c > 'ͯ') plain.Append(c);

            var slug = NotWordChars.Replace(plain.ToString().ToLowerInvariant(), "-").Trim('-');
            if (slug.Length > 80) slug = slug[..80];
            slug = slug.TrimEnd('-');
            return slug.Length == 0 ? "job" : slug;
        }

        /// <summary>The public address of one job, relative to the site (jobPath of the page).</summary>
        public static string JobPath(int postingId, string? title, string? city)
            => $"/jobs/{postingId.ToString(CultureInfo.InvariantCulture)}/{Slug(title, city)}";

        /// <summary>The site address without a slash at the end, or null when it is not an http(s) address of its own.</summary>
        public static string? SiteUrl(string? configured)
        {
            var url = (configured ?? "").Trim().TrimEnd('/');
            return url.Length is > 0 and <= 200
                && Uri.TryCreate(url, UriKind.Absolute, out var uri)
                && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp)
                && uri.Query.Length == 0 && uri.Fragment.Length == 0 && uri.UserInfo.Length == 0
                ? url
                : null;
        }

        /// <summary>
        /// The notices to send now, at most <paramref name="budget"/>: first the jobs that went away
        /// (closed, expired, deleted: Google must stop showing them), then the jobs that are new,
        /// changed or moved to another address, the newest change first.
        /// </summary>
        public static List<IndexNotice> Plan(IEnumerable<PublicPostingLinkDto> open, IEnumerable<IndexNotice> told, string site, int budget)
        {
            if (budget <= 0)
                return new List<IndexNotice>();

            var openById = new Dictionary<int, PublicPostingLinkDto>();
            foreach (var job in open)
                if (job.PostingId > 0) openById.TryAdd(job.PostingId, job);

            var toldById = new Dictionary<int, IndexNotice>();
            foreach (var notice in told)
                if (notice.NoticeType == Updated) toldById.TryAdd(notice.PostingId, notice);

            var gone = toldById.Values
                .Where(n => !openById.ContainsKey(n.PostingId))
                .OrderBy(n => n.PostingId)
                .Select(n => n with { NoticeType = Deleted, PostingUpdatedAt = null });

            var changed = openById.Values
                .OrderByDescending(j => j.UpdatedAt).ThenByDescending(j => j.PostingId)
                .Select(j => new IndexNotice(j.PostingId, site + JobPath(j.PostingId, j.Title, j.City), Updated, j.UpdatedAt))
                .Where(n => n.Url.Length <= MaxUrlLength)
                .Where(n => !toldById.TryGetValue(n.PostingId, out var last)
                            || last.Url != n.Url
                            || last.PostingUpdatedAt == null
                            || n.PostingUpdatedAt > last.PostingUpdatedAt);

            return gone.Concat(changed).Take(budget).ToList();
        }
    }
}
