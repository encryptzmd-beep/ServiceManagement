using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>
    /// Deleting a tenant from the console (SaaS plan, Phase 6, MainDB 50): what the dialog shows, the
    /// request (company code typed, reason), calling it off, and the backups. The delete itself is
    /// done by the TenantDeleteWorker: backup WITH CHECKSUM, verify, record, drop.
    /// </summary>
    public interface ITenantDeleteService
    {
        Task<ApiResponse<TenantDeleteInfo>> Check(int companyId);
        Task<ApiResponse<int>> Request(int companyId, TenantDeleteRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> Cancel(int companyId, ReasonRequest req, PlatformCaller caller);
        /// <summary>A tenant whose database is not on its server: Deleted at once, nothing dropped (MainDB 58).</summary>
        Task<ApiResponse<int>> Remove(int companyId, TenantDeleteRequest req, PlatformCaller caller);
        Task<ApiResponse<List<TenantBackupRow>>> Backups(int? companyId);
    }

    public sealed class TenantDeleteService : BaseRepository, ITenantDeleteService
    {
        private readonly IEntitlementService _entitlements;
        private readonly ITenantDatabaseProbe? _probe;

        public TenantDeleteService(MainDbHelper db, IEntitlementService entitlements, ITenantDatabaseProbe? probe = null) : base(db)
        {
            _entitlements = entitlements;
            _probe = probe;
        }

        public const string RemoveInstead = "Its database is not on its server, so there is nothing to back up: use Remove instead.";

        /// <summary>Statuses a delete or a remove may start from.</summary>
        public static bool MayClose(string? status) => status is "Active" or "Suspended" or "DeleteFailed";

        /// <summary>The check after the server was asked: a database that is surely gone can only be removed.</summary>
        public static void ApplyProbe(TenantDeleteInfo info, bool? onServer)
        {
            info.DatabaseOnServer = onServer;
            info.CanRemove = MayClose(info.Status) && onServer == false;
            if (info.CanRemove) info.Blocked = RemoveInstead;
        }

        public async Task<ApiResponse<TenantDeleteInfo>> Check(int companyId)
        {
            var ds = await GetDataSetAsync("sp_TenantDelete_Check", new[] { SqlParameterHelper.Input("@CompanyId", companyId) });
            var info = ds.Tables.Count > 0 ? ds.Tables[0].ToList<TenantDeleteInfo>().FirstOrDefault() : null;
            if (info == null) return ApiResponse<TenantDeleteInfo>.Fail("Tenant not found.");
            info.Backups = ds.Tables.Count > 1 ? ds.Tables[1].ToList<TenantBackupRow>() : new();
            info.Blocked = Blocked(info);
            if (_probe != null && MayClose(info.Status)) ApplyProbe(info, await _probe.ExistsAsync(companyId));
            return ApiResponse<TenantDeleteInfo>.Ok(info);
        }

        /// <summary>Why the console cannot delete the tenant now; null = it can (the procedure checks the same again).</summary>
        public static string? Blocked(TenantDeleteInfo i)
        {
            if (i.Status is "Deleting") return "It is being deleted.";
            if (i.Status is "Deleted") return "It was deleted.";
            if (i.Status is not ("Active" or "Suspended" or "DeleteFailed")) return "It cannot be deleted in its status.";
            if (i.ProvisionStatus != "Ready" || i.DbServerId is not > 0 || !TenantDatabaseName.IsGenerated(i.DatabaseName))
                return "Its database was not built by the platform. Delete it by hand on its server.";
            if (!i.ServerActive) return "Its database server is not active.";
            if (TenantDeleteRules.FolderProblem(i.BackupFolder) is { } folder)
                return string.IsNullOrWhiteSpace(i.BackupFolder) ? "Set the backup folder first (Maintenance and backups, or the database server)." : folder;
            return null;
        }

        public async Task<ApiResponse<int>> Request(int companyId, TenantDeleteRequest req, PlatformCaller caller)
        {
            if (TenantDeleteRules.RequestProblem(req) is { } problem) return ApiResponse<int>.Fail(problem);
            var check = await Check(companyId);
            if (!check.Success) return ApiResponse<int>.Fail(check.Message);
            if (check.Data!.Blocked is { } blocked) return ApiResponse<int>.Fail(blocked);

            var result = Result(await GetDataTableAsync("sp_TenantDelete_Request", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@ConfirmCode", req.ConfirmCode.Trim()),
                SqlParameterHelper.Input("@Reason", req.Reason.Trim()),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));
            if (result.Success) _entitlements.Invalidate(companyId);
            return result;
        }

        public async Task<ApiResponse<int>> Remove(int companyId, TenantDeleteRequest req, PlatformCaller caller)
        {
            if (TenantDeleteRules.RequestProblem(req) is { } problem) return ApiResponse<int>.Fail(problem);
            // asked again now: only a database the server says is not there is removed without a backup
            var onServer = _probe == null ? null : await _probe.ExistsAsync(companyId);
            if (onServer != false)
                return ApiResponse<int>.Fail(onServer == true
                    ? "Its database is on its server: use Delete, which backs it up first."
                    : "Could not ask its server whether the database is there. Check the Database card (Test connection) and try again.");

            var result = Result(await GetDataTableAsync("sp_TenantRemove_Request", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@ConfirmCode", req.ConfirmCode.Trim()),
                SqlParameterHelper.Input("@Reason", req.Reason.Trim()),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));
            if (result.Success) _entitlements.Invalidate(companyId);
            return result;
        }

        public async Task<ApiResponse<int>> Cancel(int companyId, ReasonRequest req, PlatformCaller caller)
        {
            if (SubscriptionRules.ReasonProblem(req?.Reason) is { } problem) return ApiResponse<int>.Fail(problem);
            var result = Result(await GetDataTableAsync("sp_TenantDelete_Cancel", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@Reason", req!.Reason.Trim()),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));
            if (result.Success) _entitlements.Invalidate(companyId);
            return result;
        }

        public async Task<ApiResponse<List<TenantBackupRow>>> Backups(int? companyId)
            => ApiResponse<List<TenantBackupRow>>.Ok(await GetListAsync<TenantBackupRow>("sp_TenantBackups_List", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId is > 0 ? companyId : null)
            }));

        internal static ApiResponse<int> Result(DataTable dt, string? idColumn = null)
        {
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail("Could not save.");
            var row = dt.Rows[0];
            var message = dt.Columns.Contains("Message") ? row["Message"]?.ToString() ?? "" : "";
            if (Convert.ToInt32(row["Success"]) != 1) return ApiResponse<int>.Fail(message.Length > 0 ? message : "Could not save.");
            var id = idColumn != null && dt.Columns.Contains(idColumn) ? Convert.ToInt32(row[idColumn]) : 0;
            return ApiResponse<int>.Ok(id, message);
        }
    }

    /// <summary>Broadcasts: written and sent in the console; read by users in their bell and as banners.</summary>
    public interface IBroadcastService
    {
        Task<ApiResponse<List<BroadcastRow>>> List();
        Task<ApiResponse<BroadcastDetail>> Get(int broadcastId);
        Task<ApiResponse<int>> Save(SaveBroadcastRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> Publish(int broadcastId, string? rowVer, PlatformCaller caller);
        Task<ApiResponse<int>> Withdraw(int broadcastId, PlatformCaller caller);
        Task<ApiResponse<int>> Delete(int broadcastId, PlatformCaller caller);
        /// <summary>The banners of a signed-in user (main-database user id).</summary>
        Task<ApiResponse<List<BroadcastBanner>>> Banners(int userId);
        Task<ApiResponse<int>> Dismiss(int userId, int broadcastId);
    }

    public sealed class BroadcastService : BaseRepository, IBroadcastService
    {
        public BroadcastService(MainDbHelper db) : base(db) { }

        public async Task<ApiResponse<List<BroadcastRow>>> List()
            => ApiResponse<List<BroadcastRow>>.Ok(await GetListAsync<BroadcastRow>("sp_Broadcasts_List"));

        public async Task<ApiResponse<BroadcastDetail>> Get(int broadcastId)
        {
            var ds = await GetDataSetAsync("sp_Broadcast_Get", new[] { SqlParameterHelper.Input("@BroadcastId", broadcastId) });
            var detail = ds.Tables.Count > 0 ? ds.Tables[0].ToList<BroadcastDetail>().FirstOrDefault() : null;
            if (detail == null) return ApiResponse<BroadcastDetail>.Fail("The broadcast was not found.");
            detail.Companies = ds.Tables.Count > 1 ? ds.Tables[1].ToList<BroadcastCompany>() : new();
            return ApiResponse<BroadcastDetail>.Ok(detail);
        }

        public async Task<ApiResponse<int>> Save(SaveBroadcastRequest req, PlatformCaller caller)
        {
            if (BroadcastRules.SaveProblem(req) is { } problem) return ApiResponse<int>.Fail(problem);
            if (req.BroadcastId > 0 && !CatalogueRules.IsRowVer(req.RowVer)) return ApiResponse<int>.Fail("Open the broadcast again before saving.");
            return TenantDeleteService.Result(await GetDataTableAsync("sp_Broadcast_Save", new[]
            {
                SqlParameterHelper.Input("@BroadcastId", req.BroadcastId),
                SqlParameterHelper.Input("@Title", req.Title.Trim()),
                SqlParameterHelper.Input("@Body", (req.Body ?? "").Trim()),
                SqlParameterHelper.Input("@Link", (req.Link ?? "").Trim()),
                SqlParameterHelper.Input("@Severity", req.Severity),
                SqlParameterHelper.Input("@Target", req.Target),
                SqlParameterHelper.Input("@TargetId", req.Target is "Product" or "Plan" or "Partner" ? req.TargetId : null),
                SqlParameterHelper.Input("@AdminsOnly", req.AdminsOnly),
                SqlParameterHelper.Input("@ShowAsBanner", req.ShowAsBanner),
                SqlParameterHelper.Input("@StartsAt", req.StartsAt),
                SqlParameterHelper.Input("@ExpiresAt", req.ExpiresAt),
                SqlParameterHelper.Input("@CompanyIdsJson", req.Target == "Companies" ? JsonSerializer.Serialize(req.CompanyIds!.Where(id => id > 0).Distinct()) : null),
                SqlParameterHelper.Input("@RowVer", req.BroadcastId > 0 ? req.RowVer : null),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }), "BroadcastId");
        }

        public async Task<ApiResponse<int>> Publish(int broadcastId, string? rowVer, PlatformCaller caller)
        {
            if (!CatalogueRules.IsRowVer(rowVer)) return ApiResponse<int>.Fail("Open the broadcast again before sending.");
            return TenantDeleteService.Result(await GetDataTableAsync("sp_Broadcast_Publish", new[]
            {
                SqlParameterHelper.Input("@BroadcastId", broadcastId),
                SqlParameterHelper.Input("@RowVer", rowVer),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));
        }

        public async Task<ApiResponse<int>> Withdraw(int broadcastId, PlatformCaller caller)
            => TenantDeleteService.Result(await GetDataTableAsync("sp_Broadcast_Withdraw", new[]
            {
                SqlParameterHelper.Input("@BroadcastId", broadcastId),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));

        public async Task<ApiResponse<int>> Delete(int broadcastId, PlatformCaller caller)
            => TenantDeleteService.Result(await GetDataTableAsync("sp_Broadcast_Delete", new[]
            {
                SqlParameterHelper.Input("@BroadcastId", broadcastId),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));

        public async Task<ApiResponse<List<BroadcastBanner>>> Banners(int userId)
        {
            if (userId <= 0) return ApiResponse<List<BroadcastBanner>>.Ok(new());
            try
            {
                return ApiResponse<List<BroadcastBanner>>.Ok(await GetListAsync<BroadcastBanner>("sp_Broadcast_Banners", new[]
                {
                    SqlParameterHelper.Input("@UserId", userId)
                }));
            }
            catch
            {
                // a main database without script 50: no banners, never an error on every page
                return ApiResponse<List<BroadcastBanner>>.Ok(new());
            }
        }

        public async Task<ApiResponse<int>> Dismiss(int userId, int broadcastId)
        {
            if (userId <= 0) return ApiResponse<int>.Fail("Please log in again");
            await ExecuteAsync("sp_Broadcast_Dismiss", new[]
            {
                SqlParameterHelper.Input("@UserId", userId),
                SqlParameterHelper.Input("@BroadcastId", broadcastId)
            });
            return ApiResponse<int>.Ok(broadcastId);
        }
    }

    /// <summary>Maintenance (read-only), the backup settings and the ads address.</summary>
    public interface IMaintenanceService
    {
        Task<ApiResponse<MaintenanceInfo>> Get();
        Task<ApiResponse<int>> Save(SaveMaintenanceRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> SetCompany(int companyId, bool on, PlatformCaller caller);
        Task<ApiResponse<int>> SaveBackups(SaveBackupSettingsRequest req, PlatformCaller caller);
        Task<ApiResponse<AdsInfo>> Ads();
        Task<ApiResponse<int>> SaveAds(SaveAdsRequest req, PlatformCaller caller);
    }

    public sealed class MaintenanceService : BaseRepository, IMaintenanceService
    {
        private readonly EntitlementCache _cache;

        public MaintenanceService(MainDbHelper db, EntitlementCache cache) : base(db) => _cache = cache;

        public async Task<ApiResponse<MaintenanceInfo>> Get()
        {
            var ds = await GetDataSetAsync("sp_Maintenance_Get");
            var info = ds.Tables.Count > 0 ? ds.Tables[0].ToList<MaintenanceInfo>().FirstOrDefault() : null;
            info ??= new MaintenanceInfo();
            info.Companies = ds.Tables.Count > 1 ? ds.Tables[1].ToList<BroadcastCompany>() : new();
            return ApiResponse<MaintenanceInfo>.Ok(info);
        }

        public async Task<ApiResponse<int>> Save(SaveMaintenanceRequest req, PlatformCaller caller)
        {
            if (MaintenanceRules.SaveProblem(req) is { } problem) return ApiResponse<int>.Fail(problem);
            var result = TenantDeleteService.Result(await GetDataTableAsync("sp_Maintenance_Save", new[]
            {
                SqlParameterHelper.Input("@Mode", req.Mode),
                SqlParameterHelper.Input("@Scope", req.Scope),
                SqlParameterHelper.Input("@Message", (req.Message ?? "").Trim()),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));
            if (result.Success) _cache.Clear();      // this server at once; the others within the cache time
            return result;
        }

        public async Task<ApiResponse<int>> SetCompany(int companyId, bool on, PlatformCaller caller)
        {
            var result = TenantDeleteService.Result(await GetDataTableAsync("sp_Maintenance_SetCompany", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@On", on),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));
            if (result.Success) _cache.Remove(companyId);
            return result;
        }

        public async Task<ApiResponse<int>> SaveBackups(SaveBackupSettingsRequest req, PlatformCaller caller)
        {
            if (req == null) return ApiResponse<int>.Fail("Nothing to save.");
            var folder = (req.Folder ?? "").Trim();
            if (folder.Length > 0 && TenantDeleteRules.FolderProblem(folder) is { } problem) return ApiResponse<int>.Fail(problem);
            if (TenantDeleteRules.RetentionProblem(req.RetentionDays) is { } days) return ApiResponse<int>.Fail(days);
            return TenantDeleteService.Result(await GetDataTableAsync("sp_Backups_SaveSettings", new[]
            {
                SqlParameterHelper.Input("@Folder", folder),
                SqlParameterHelper.Input("@RetentionDays", req.RetentionDays),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));
        }

        public async Task<ApiResponse<AdsInfo>> Ads()
        {
            var ds = await GetDataSetAsync("sp_Ads_Get");
            var info = new AdsInfo
            {
                FrameUrl = ds.Tables.Count > 0 && ds.Tables[0].Rows.Count > 0 ? ds.Tables[0].Rows[0]["FrameUrl"]?.ToString() ?? "" : "",
                AllowedOrigin = MaintenanceRules.AdsOrigin,
                Plans = ds.Tables.Count > 1 ? ds.Tables[1].ToList<AdPlanRow>() : new()
            };
            return ApiResponse<AdsInfo>.Ok(info);
        }

        public async Task<ApiResponse<int>> SaveAds(SaveAdsRequest req, PlatformCaller caller)
        {
            var url = (req?.FrameUrl ?? "").Trim();
            if (MaintenanceRules.AdsUrlProblem(url) is { } problem) return ApiResponse<int>.Fail(problem);
            var result = TenantDeleteService.Result(await GetDataTableAsync("sp_Ads_Save", new[]
            {
                SqlParameterHelper.Input("@FrameUrl", url),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));
            if (result.Success) _cache.Clear();
            return result;
        }
    }
}
