using System.Collections.Concurrent;
using System.Data;
using EncryptzBL.DTO_s;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Common.Tenant
{
    /// <summary>
    /// What a company may use, read in one call (MainDB sp_Company_GetEntitlement, script 47):
    /// its status, its plans and their features, licensed and used users, feature flags and the
    /// administrators. Nothing is limited unless enforcement is on AND the company is Managed.
    /// </summary>
    public sealed class EntitlementSnapshot
    {
        public int CompanyId { get; init; }
        public string Status { get; init; } = "Active";
        public string BillingState { get; init; } = "Unassigned";
        public int Version { get; init; }
        /// <summary>PlatformSettings.SubscriptionEnforcement is on.</summary>
        public bool Enforced { get; init; }
        /// <summary>Null: no limit.</summary>
        public int? LicensedUsers { get; init; }
        public int UsedUsers { get; init; }
        /// <summary>Null: no limit (MainDB 66).</summary>
        public int? LicensedBranches { get; init; }
        /// <summary>The highest plan tier among the open subscriptions; empty when none (MainDB 66).</summary>
        public string TierName { get; init; } = "";
        public bool ShowAds { get; init; }
        public int PurchasedUsers { get; init; }
        public DateTime? LicensesValidUntil { get; init; }
        public IReadOnlyList<CompanyPlanDto> Plans { get; init; } = Array.Empty<CompanyPlanDto>();
        /// <summary>ModuleKey → FeatureKey → value (-1 = no limit).</summary>
        public IReadOnlyDictionary<string, IReadOnlyDictionary<string, int>> Features { get; init; }
            = new Dictionary<string, IReadOnlyDictionary<string, int>>();
        public IReadOnlySet<string> Flags { get; init; } = new HashSet<string>();
        public IReadOnlySet<int> AdminUserIds { get; init; } = new HashSet<int>();
        /// <summary>Why a platform user suspended the company (MainDB 48); shown to its users.</summary>
        public string? SuspendReason { get; init; }
        /// <summary>Maintenance is on for the company (MainDB 50): reading works, saving is refused.</summary>
        public bool ReadOnly { get; init; }
        public string MaintenanceMessage { get; init; } = "";
        /// <summary>The page the ads are shown from (MainDB 50, AdsFrameUrl); empty = no ads anywhere.</summary>
        public string AdsFrameUrl { get; init; } = "";

        /// <summary>Its plans are enforced right now.</summary>
        public bool Limited => Enforced && BillingState == "Managed";

        public bool OverUserLimit => Limited && LicensedUsers is { } licensed && UsedUsers > licensed;

        public bool IsOn(string flag) => Flags.Contains(flag);

        public bool IsBlockedStatus => Status is "Suspended" or "Deleting" or "Deleted" or "DeleteFailed";

        public CompanyEntitlementDto ToDto() => new()
        {
            BillingState = BillingState,
            Enforced = Enforced,
            LicensedUsers = LicensedUsers,
            LicensedBranches = LicensedBranches,
            TierName = TierName.Length > 0 ? TierName : null,
            UsedUsers = UsedUsers,
            ShowAds = Limited && ShowAds,
            AdModules = Limited && AdsFrameUrl.Length > 0
                ? Plans.Where(p => p.ShowAds).Select(p => p.ModuleKey).Distinct(StringComparer.OrdinalIgnoreCase).ToList()
                : new(),
            AdsFrameUrl = Limited && ShowAds ? AdsFrameUrl : "",
            ReadOnly = ReadOnly,
            MaintenanceMessage = ReadOnly ? MaintenanceMessage : "",
            PurchasedUsers = PurchasedUsers,
            LicensesValidUntil = LicensesValidUntil,
            Plans = Plans.ToList(),
            Flags = Flags.OrderBy(f => f, StringComparer.Ordinal).ToList()
        };

        /// <summary>The snapshot of the procedure's five result sets.</summary>
        public static EntitlementSnapshot? From(DataSet ds)
        {
            if (ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0) return null;
            DataTable T(int i) => ds.Tables.Count > i ? ds.Tables[i] : new DataTable();
            var c = ds.Tables[0].Rows[0];
            static int? NInt(object v) => v == DBNull.Value ? null : Convert.ToInt32(v);
            static DateTime? NDate(object v) => v == DBNull.Value ? null : Convert.ToDateTime(v);

            var plans = T(1).AsEnumerable().Select(r =>
            {
                var state = r["State"].ToString() ?? "";
                return new CompanyPlanDto
                {
                    ModuleKey = r["ModuleKey"].ToString() ?? "",
                    ModuleName = r["ModuleName"].ToString() ?? "",
                    PlanName = r["PlanName"].ToString() ?? "",
                    State = state,
                    BillingCycle = r["BillingCycle"] == DBNull.Value ? "" : r["BillingCycle"].ToString() ?? "",
                    EndsOn = state switch
                    {
                        "Trial" => NDate(r["TrialEndsOn"]),
                        "Active" => NDate(r["PeriodEndsOn"]),
                        "Grace" => NDate(r["GraceEndsOn"]),
                        _ => null
                    },
                    IncludedUsers = Convert.ToInt32(r["IncludedUsers"]),
                    ShowAds = r.Table.Columns.Contains("ShowAds") && r["ShowAds"] != DBNull.Value && Convert.ToBoolean(r["ShowAds"]),
                    LocationId = r.Table.Columns.Contains("LocationId") && r["LocationId"] != DBNull.Value ? Convert.ToInt32(r["LocationId"]) : null
                };
            }).ToList();

            var features = T(2).AsEnumerable()
                .GroupBy(r => r["ModuleKey"].ToString() ?? "", StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key,
                              g => (IReadOnlyDictionary<string, int>)g.GroupBy(r => r["FeatureKey"].ToString() ?? "", StringComparer.OrdinalIgnoreCase)
                                                                      .ToDictionary(x => x.Key, x => Convert.ToInt32(x.First()["Value"]), StringComparer.OrdinalIgnoreCase),
                              StringComparer.OrdinalIgnoreCase);

            return new EntitlementSnapshot
            {
                CompanyId = Convert.ToInt32(c["CompanyId"]),
                Status = c["Status"].ToString() ?? "Active",
                BillingState = c["BillingState"].ToString() ?? "Unassigned",
                Version = Convert.ToInt32(c["EntitlementVersion"]),
                Enforced = Convert.ToBoolean(c["Enforced"]),
                LicensedUsers = NInt(c["LicensedUsers"]),
                UsedUsers = Convert.ToInt32(c["UsedUsers"]),
                LicensedBranches = c.Table.Columns.Contains("LicensedBranches") ? NInt(c["LicensedBranches"]) : null,
                TierName = c.Table.Columns.Contains("TierName") ? c["TierName"]?.ToString() ?? "" : "",
                ShowAds = Convert.ToBoolean(c["ShowAds"]),
                PurchasedUsers = NInt(c["PurchasedUsers"]) ?? 0,
                LicensesValidUntil = NDate(c["LicensesValidUntil"]),
                SuspendReason = c.Table.Columns.Contains("SuspendReason") && c["SuspendReason"] != DBNull.Value ? c["SuspendReason"].ToString() : null,
                ReadOnly = c.Table.Columns.Contains("ReadOnly") && c["ReadOnly"] != DBNull.Value && Convert.ToBoolean(c["ReadOnly"]),
                MaintenanceMessage = c.Table.Columns.Contains("MaintenanceMessage") ? c["MaintenanceMessage"]?.ToString() ?? "" : "",
                AdsFrameUrl = c.Table.Columns.Contains("AdsFrameUrl") ? (c["AdsFrameUrl"]?.ToString() ?? "").Trim() : "",
                Plans = plans,
                Features = features,
                Flags = new HashSet<string>(T(3).AsEnumerable().Where(r => Convert.ToBoolean(r["IsOn"])).Select(r => r["FlagKey"].ToString() ?? ""),
                                            StringComparer.OrdinalIgnoreCase),
                AdminUserIds = new HashSet<int>(T(4).AsEnumerable().Select(r => Convert.ToInt32(r["UserId"])))
            };
        }
    }

    /// <summary>Reads a company's snapshot from the main database.</summary>
    public interface IEntitlementStore
    {
        Task<EntitlementSnapshot?> LoadAsync(int companyId);
    }

    public sealed class EntitlementStore : BaseRepository, IEntitlementStore
    {
        public EntitlementStore(MainDbHelper db) : base(db) { }

        public async Task<EntitlementSnapshot?> LoadAsync(int companyId)
            => EntitlementSnapshot.From(await GetDataSetAsync("sp_Company_GetEntitlement", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId)
            }));
    }

    /// <summary>The snapshot of a company, cached a short while (one read per company per half minute).</summary>
    public interface IEntitlementService
    {
        /// <summary>Null when it cannot be read (MainDB 47 not run yet): nothing is limited then.</summary>
        Task<EntitlementSnapshot?> GetAsync(int companyId);
        /// <summary>Drop the cached copy after a change, so this server sees it at once.</summary>
        void Invalidate(int companyId);
        /// <summary>The flag is on for the company of the current request.</summary>
        Task<bool> IsOnAsync(string flag);
    }

    /// <summary>The cached snapshots of this server (a singleton), each with the time it expires.</summary>
    public sealed class EntitlementCache
    {
        private readonly ConcurrentDictionary<int, (EntitlementSnapshot? Snapshot, DateTime Until)> _items = new();
        private readonly Func<DateTime> _now;

        public EntitlementCache() : this(() => DateTime.UtcNow) { }
        public EntitlementCache(Func<DateTime> now) => _now = now;

        public bool TryGet(int companyId, out EntitlementSnapshot? snapshot)
        {
            snapshot = null;
            if (!_items.TryGetValue(companyId, out var item)) return false;
            if (item.Until <= _now()) { _items.TryRemove(companyId, out _); return false; }
            snapshot = item.Snapshot;
            return true;
        }

        public void Set(int companyId, EntitlementSnapshot? snapshot, TimeSpan keep)
        {
            // a bounded size: a server with very many companies drops the expired ones first
            if (_items.Count > 20000)
                foreach (var old in _items.Where(i => i.Value.Until <= _now()).Select(i => i.Key).ToList())
                    _items.TryRemove(old, out _);
            _items[companyId] = (snapshot, _now() + keep);
        }

        public void Remove(int companyId) => _items.TryRemove(companyId, out _);

        /// <summary>Every company: after a change of the whole platform (maintenance, ads).</summary>
        public void Clear() => _items.Clear();
    }

    public sealed class EntitlementService : IEntitlementService
    {
        public static readonly TimeSpan CacheFor = TimeSpan.FromSeconds(30);
        private static readonly TimeSpan UnreadableFor = TimeSpan.FromMinutes(2);

        private readonly IEntitlementStore _store;
        private readonly EntitlementCache _cache;
        private readonly TenantContext _tenant;
        private readonly ILogger<EntitlementService> _logger;

        public EntitlementService(IEntitlementStore store, EntitlementCache cache, TenantContext tenant, ILogger<EntitlementService> logger)
        {
            _store = store;
            _cache = cache;
            _tenant = tenant;
            _logger = logger;
        }

                public async Task<EntitlementSnapshot?> GetAsync(int companyId)
        {
            if (companyId <= 0) return null;
            if (_cache.TryGet(companyId, out var cached)) return cached;

            EntitlementSnapshot? snapshot;
            var keep = CacheFor;
            try
            {
                snapshot = await _store.LoadAsync(companyId);
            }
            catch (Exception ex)
            {
                // a main database without script 47, or a short outage: never stop the company's work for it
                _logger.LogWarning("The entitlement of company {CompanyId} could not be read ({ExceptionType}); nothing is limited for now",
                    companyId, ex.GetType().Name);
                snapshot = null;
                keep = UnreadableFor;
            }

            _cache.Set(companyId, snapshot, keep);
            return snapshot;
        }

        public void Invalidate(int companyId) => _cache.Remove(companyId);

        public async Task<bool> IsOnAsync(string flag)
            => (await GetAsync(_tenant.CompanyId))?.IsOn(flag) == true;
    }

    /// <summary>
    /// The one rule of what a request of a company's user is refused for (SaaS plan, Phase 3).
    /// Sign-in and company selection (api/auth) and the entitlement read itself always pass, so a
    /// user can see why and leave the company.
    /// </summary>
    public static class EntitlementGate
    {
        public const int Locked = 423;
        public const string SuspendedCode = "TENANT_SUSPENDED", UserLimitCode = "USER_LIMIT", MaintenanceCode = "MAINTENANCE";

        private static readonly string[] AlwaysOpen = { "/api/auth", "/api/company/entitlement", "/api/company/billing", "/api/online-payments", "/api/pay/" };
        /// <summary>Writes that stay open while read-only: they change nothing of the company's data.</summary>
        private static readonly string[] OpenWhileReadOnly = { "/api/notifications" };

        /// <summary>A request that only reads: GET, HEAD or OPTIONS.</summary>
        public static bool IsRead(string? method)
            => string.IsNullOrEmpty(method) || HttpMethods(method) is "GET" or "HEAD" or "OPTIONS";

        private static string HttpMethods(string method) => method.Trim().ToUpperInvariant();

        /// <summary>What a user is told when saving is refused during maintenance.</summary>
        public static string ReadOnlyMessage(string? message)
        {
            var text = (message ?? "").Trim();
            return "Encryptz is under maintenance: saving is paused for now. You can still look at your data."
                   + (text.Length > 0 ? " " + text : "");
        }

        public static bool IsAlwaysOpen(string? path)
            => AlwaysOpen.Any(p => (path ?? "").StartsWith(p, StringComparison.OrdinalIgnoreCase));

        /// <summary>Null when the request may go on, else the code and message of the refusal.</summary>
        /// <param name="mainUserId">The caller's Users.UserId; 0 for a customer (portal) token, never limited by users.</param>
        /// <param name="method">The HTTP method; while the company is read-only only reads pass.</param>
        public static (string Code, string Message)? Refusal(EntitlementSnapshot? s, int mainUserId, string? path, string? method = "GET")
        {
            if (s == null || IsAlwaysOpen(path)) return null;

            if (s.IsBlockedStatus)
                return (SuspendedCode, Platform.BillingRules.SuspendedMessage(s.SuspendReason));

            if (s.ReadOnly && !IsRead(method) && !OpenWhileReadOnly.Any(p => (path ?? "").StartsWith(p, StringComparison.OrdinalIgnoreCase)))
                return (MaintenanceCode, ReadOnlyMessage(s.MaintenanceMessage));

            if (s.OverUserLimit && mainUserId > 0 && !s.AdminUserIds.Contains(mainUserId))
                return (UserLimitCode, $"Your company has more active users ({s.UsedUsers}) than user licenses ({s.LicensedUsers}). "
                                       + "Only administrators can work until an administrator deactivates users or more licenses are bought.");
            return null;
        }
    }
}
