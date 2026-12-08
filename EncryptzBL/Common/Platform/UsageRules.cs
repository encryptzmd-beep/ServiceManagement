namespace EncryptzBL.Common.Platform
{
    /// <summary>One user's work in one company on one day (India date), as sent to sp_CompanyActivity_Record.</summary>
    public sealed record CompanyActivityRow(int CompanyId, int UserId, string Day, DateTime FirstAt, DateTime LastAt, int Requests, int Sessions);

    /// <summary>The rules of tenant usage (SaaS plan, Phase 7, MainDB 52).</summary>
    public static class UsageRules
    {
        /// <summary>Work after this much quiet counts as a new session (there is no login history per tenant).</summary>
        public static readonly TimeSpan SessionGap = TimeSpan.FromMinutes(30);
        public static readonly TimeSpan FlushEvery = TimeSpan.FromMinutes(1);
        /// <summary>The nightly collection starts after this India time, for the days before today.</summary>
        public static readonly TimeSpan CollectAfter = new(1, 30, 0);
        public static readonly TimeSpan CheckEvery = TimeSpan.FromMinutes(30);
        /// <summary>How many days back a missed night is still collected.</summary>
        public const int CatchUpDays = 3;
        /// <summary>Company databases read at the same time.</summary>
        public const int Parallel = 4;
        public const int ReadTimeoutSeconds = 60;
        /// <summary>The most users and days kept in memory between two flushes.</summary>
        public const int MaxPending = 50_000;

        public static DateTime IndiaNow(DateTime utcNow) => utcNow.AddMinutes(330);

        /// <summary>The days to collect at this moment, oldest first: none before 01:30, else the last few days before today.</summary>
        public static IReadOnlyList<DateOnly> DaysToCollect(DateTime utcNow)
        {
            var india = IndiaNow(utcNow);
            if (india.TimeOfDay < CollectAfter) return Array.Empty<DateOnly>();
            var today = DateOnly.FromDateTime(india);
            return Enumerable.Range(1, CatchUpDays).Select(i => today.AddDays(-i)).Reverse().ToList();
        }

        /// <summary>
        /// The usage of a tenant over two weeks: NoActivity when nobody worked for 14 days, Falling when its
        /// trial ends within 7 days and its sessions fell by half or more; a suspended tenant is not at risk.
        /// The same rule as sp_TenantHealth_List.
        /// </summary>
        public static string? Risk(string? status, DateTime? lastActivity, DateTime createdAt, DateOnly? trialEndsOn,
                                   int sessions7, int sessionsBefore7, DateTime indiaNow)
        {
            if (string.Equals(status, "Suspended", StringComparison.OrdinalIgnoreCase)) return null;
            if ((lastActivity ?? createdAt) < indiaNow.AddDays(-14)) return "NoActivity";
            if (trialEndsOn is { } end && end <= DateOnly.FromDateTime(indiaNow).AddDays(7) && sessionsBefore7 > 0 && sessions7 * 2 <= sessionsBefore7)
                return "Falling";
            return null;
        }
    }

    /// <summary>
    /// Counts the requests of the users of each company in memory and hands them out every minute
    /// (CompanyActivityWriter). Never waits on the database; when too much piles up, new users of the
    /// minute are dropped, never the request.
    /// </summary>
    public sealed class CompanyActivityTracker
    {
        private sealed class Acc
        {
            public DateTime FirstAt, LastAt;
            public int Requests, Sessions;
        }

        private readonly object _lock = new();
        private readonly Dictionary<(int Company, int User), DateTime> _lastSeen = new();
        private Dictionary<(int Company, int User, DateOnly Day), Acc> _pending = new();

        /// <summary>One request of a user of a company, at India time.</summary>
        public void Hit(int companyId, int userId, DateTime indiaNow)
        {
            if (companyId <= 0 || userId <= 0) return;
            var at = new DateTime(indiaNow.Year, indiaNow.Month, indiaNow.Day, indiaNow.Hour, indiaNow.Minute, indiaNow.Second);
            lock (_lock)
            {
                var who = (companyId, userId);
                var newSession = !_lastSeen.TryGetValue(who, out var last) || at - last >= UsageRules.SessionGap;
                var key = (companyId, userId, DateOnly.FromDateTime(at));
                if (!_pending.TryGetValue(key, out var acc))
                {
                    if (_pending.Count >= UsageRules.MaxPending) return;
                    _pending[key] = acc = new Acc { FirstAt = at, LastAt = at };
                }
                if (at < acc.FirstAt) acc.FirstAt = at;
                if (at > acc.LastAt) acc.LastAt = at;
                acc.Requests++;
                if (newSession) acc.Sessions++;
                _lastSeen[who] = at;
            }
        }

        /// <summary>Everything counted since the last call; forgets users quiet for longer than a session.</summary>
        public IReadOnlyList<CompanyActivityRow> Drain(DateTime indiaNow)
        {
            Dictionary<(int Company, int User, DateOnly Day), Acc> taken;
            lock (_lock)
            {
                taken = _pending;
                _pending = new();
                foreach (var who in _lastSeen.Where(p => indiaNow - p.Value >= UsageRules.SessionGap).Select(p => p.Key).ToList())
                    _lastSeen.Remove(who);
            }
            return taken.Select(p => new CompanyActivityRow(p.Key.Company, p.Key.User, p.Key.Day.ToString("yyyy-MM-dd"),
                                                            p.Value.FirstAt, p.Value.LastAt, p.Value.Requests, p.Value.Sessions)).ToList();
        }

        /// <summary>Puts back rows that could not be written (the next flush tries again).</summary>
        public void Return(IReadOnlyList<CompanyActivityRow> rows)
        {
            lock (_lock)
            {
                foreach (var r in rows)
                {
                    var key = (r.CompanyId, r.UserId, DateOnly.ParseExact(r.Day, "yyyy-MM-dd"));
                    if (!_pending.TryGetValue(key, out var acc))
                    {
                        if (_pending.Count >= UsageRules.MaxPending) continue;
                        _pending[key] = new Acc { FirstAt = r.FirstAt, LastAt = r.LastAt, Requests = r.Requests, Sessions = r.Sessions };
                        continue;
                    }
                    if (r.FirstAt < acc.FirstAt) acc.FirstAt = r.FirstAt;
                    if (r.LastAt > acc.LastAt) acc.LastAt = r.LastAt;
                    acc.Requests += r.Requests;
                    acc.Sessions += r.Sessions;
                }
            }
        }
    }
}
