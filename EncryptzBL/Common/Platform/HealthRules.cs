using System.Text.RegularExpressions;
using System.Threading.Channels;

namespace EncryptzBL.Common.Platform
{
    /// <summary>One row of ApiErrorLog (MainDB 51), as the API records it.</summary>
    public sealed record ApiErrorEntry(
        DateTime At, string Kind, int StatusCode, string Method, string Path, string Endpoint,
        int CompanyId, int UserId, int PlatformUserId, string CorrelationId, int DurationMs, string? ErrorType, string? Message);

    /// <summary>
    /// What the API logs about failing and slow requests (SaaS plan, Phase 7): the path without its
    /// query, the endpoint with the ids taken out (so one endpoint is counted once), and the message
    /// with connection secrets and personal data masked.
    /// </summary>
    public static partial class ApiErrorRules
    {
        public const string Error = "Error", Slow = "Slow";
        /// <summary>A request taking this long or longer is logged as slow.</summary>
        public const int SlowMs = 3000;
        public const string CorrelationHeader = "X-Correlation-Id";

        [GeneratedRegex(@"^[A-Za-z0-9\-_.:]{1,64}$")] private static partial Regex CorrelationPattern();
        // digits, a GUID, or a code / token with at least three digits (TKT-00012); never a word such as v2 or consultancy-placements
        [GeneratedRegex(@"^(\d+|[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}|(?=(?:[^\d]*\d){3})[A-Za-z0-9_\-.]{3,})$")]
        private static partial Regex IdSegment();
        [GeneratedRegex(@"(?i)\b(password|pwd|user id|uid|access token|token|secret|key)\s*[=:]\s*[^;,\s]+")] private static partial Regex SecretPattern();
        [GeneratedRegex(@"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")] private static partial Regex EmailPattern();
        [GeneratedRegex(@"(?<!\d)(\+?\d[\d \-]{8,}\d)(?!\d)")] private static partial Regex PhonePattern();

        /// <summary>The correlation id of the caller when it is safe to keep, else a new one.</summary>
        public static string CorrelationId(string? incoming)
            => !string.IsNullOrEmpty(incoming) && CorrelationPattern().IsMatch(incoming) ? incoming : Guid.NewGuid().ToString("N");

        /// <summary>/api/Tickets/123/photos/ab12… → /api/tickets/{id}/photos/{id} (up to 300 characters).</summary>
        public static string Endpoint(string? path)
        {
            var parts = (path ?? "/").Split('/', StringSplitOptions.RemoveEmptyEntries)
                .Select(p => IdSegment().IsMatch(p) ? "{id}" : p.ToLowerInvariant());
            var text = "/" + string.Join('/', parts);
            return text.Length > 300 ? text[..300] : text;
        }

        /// <summary>The path only (never the query: it can carry tokens), up to 300 characters.</summary>
        public static string CleanPath(string? path)
        {
            var p = path ?? "/";
            var q = p.IndexOf('?');
            if (q >= 0) p = p[..q];
            return p.Length > 300 ? p[..300] : p;
        }

        /// <summary>The error text without secrets, e-mail addresses and phone numbers, up to 1000 characters.</summary>
        public static string? CleanMessage(string? message)
        {
            if (string.IsNullOrWhiteSpace(message)) return null;
            var text = SecretPattern().Replace(message, m => m.Groups[1].Value + "=***");
            text = EmailPattern().Replace(text, "***@***");
            text = PhonePattern().Replace(text, "***");
            return text.Length > 1000 ? text[..1000] : text;
        }

        /// <summary>Requests that are long on purpose (live connections) are never "slow".</summary>
        public static bool IsSlow(int durationMs, string? path)
            => durationMs >= SlowMs && !(path ?? "").StartsWith("/hubs", StringComparison.OrdinalIgnoreCase);

        /// <summary>Whether the request ends in a row of the log: a server error, or a slow request.</summary>
        public static string? KindOf(int statusCode, int durationMs, string? path, bool threw)
            => threw || statusCode >= 500 ? Error : IsSlow(durationMs, path) ? Slow : null;
    }

    /// <summary>
    /// The rows waiting to be written (a singleton). A request only adds to it; ApiErrorWriter writes them
    /// in the background. When it is full (the database is down) new rows are dropped, never the request.
    /// </summary>
    public sealed class ApiErrorQueue
    {
        public const int Capacity = 5000;

        private readonly Channel<ApiErrorEntry> _channel = Channel.CreateBounded<ApiErrorEntry>(
            new BoundedChannelOptions(Capacity) { FullMode = BoundedChannelFullMode.DropWrite, SingleReader = true });

        public bool Add(ApiErrorEntry entry) => _channel.Writer.TryWrite(entry);

        public ChannelReader<ApiErrorEntry> Reader => _channel.Reader;

        /// <summary>Takes what is waiting, up to max rows.</summary>
        public List<ApiErrorEntry> Take(int max)
        {
            var list = new List<ApiErrorEntry>();
            while (list.Count < max && _channel.Reader.TryRead(out var e)) list.Add(e);
            return list;
        }
    }

    /// <summary>Alerts of the platform (MainDB 51).</summary>
    public static class AlertRules
    {
        public static readonly TimeSpan ScanEvery = TimeSpan.FromMinutes(5);
        public static readonly TimeSpan PurgeEvery = TimeSpan.FromHours(12);
        public const int ServerTimeoutSeconds = 10;

        public static string ServerKey(int dbServerId) => "server:" + dbServerId;
    }
}
