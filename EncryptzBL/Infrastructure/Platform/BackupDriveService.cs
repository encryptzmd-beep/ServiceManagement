using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>The Drive account as stored (MainDB 82), secrets still encrypted.</summary>
    public sealed class BackupDriveRow
    {
        public string? AccountEmail { get; set; }
        public string? RefreshTokenEnc { get; set; }
        public DateTime? ConnectedAt { get; set; }
        public bool IsOn { get; set; }
        public DateTime? OnSince { get; set; }
        public string FolderName { get; set; } = BackupDriveRules.DefaultFolder;
        public string? FolderId { get; set; }
        public string? KeyEnc { get; set; }
        public string? KeyHint { get; set; }
        public DateTime? KeySavedAt { get; set; }
        public string? KeySavedByName { get; set; }
        public long? UsedBytes { get; set; }
        public long? LimitBytes { get; set; }
        public DateTime? QuotaAt { get; set; }
        public string? LastError { get; set; }
        public string? OAuthState { get; set; }
        public DateTime? OAuthStateAt { get; set; }
        public int? OAuthStateBy { get; set; }
        public string ClientId { get; set; } = "";
        public string ClientSecretEnc { get; set; } = "";
        public int DriveFiles { get; set; }
        public long DriveBytes { get; set; }
    }

    public sealed record DriveCopyClaim(int TenantBackupId, int CompanyId, string CompanyCode, string FilePath, string Reason, string? Tier, DateTime StartedAt);

    public sealed record DriveRemoval(int TenantBackupId, string DriveFileId);

    /// <summary>The main-database side of the Drive copy.</summary>
    public interface IBackupDriveStore
    {
        Task<BackupDriveRow> GetAsync();
        Task BeginAsync(string state, int platformUserId);
        Task<(bool Ok, string Message, bool NewKey)> ConnectAsync(string state, string email, string refreshTokenEnc, string keyEnc, string keyHint, PlatformCaller caller);
        Task<ApiResponse<int>> DisconnectAsync(PlatformCaller caller);
        Task<ApiResponse<int>> SaveAsync(bool isOn, string folderName, PlatformCaller caller);
        Task KeyShownAsync(bool saved, PlatformCaller caller);
        Task<ApiResponse<int>> CopyNowAsync(int tenantBackupId, PlatformCaller caller);
        Task<DriveCopyClaim?> ClaimAsync(Guid workerId);
        Task CopiedAsync(int tenantBackupId, Guid workerId, string? driveFileId, string? error, string? folderId);
        Task<IReadOnlyList<DriveRemoval>> ToRemoveAsync();
        Task RemovedAsync(int tenantBackupId);
        Task QuotaAsync(long? used, long? limit, string? error);
    }

    public sealed class BackupDriveStore : BaseRepository, IBackupDriveStore
    {
        public BackupDriveStore(MainDbHelper db) : base(db) { }

        private static string S(DataRow r, string c) => r[c] == DBNull.Value ? "" : r[c]?.ToString() ?? "";

        public async Task<BackupDriveRow> GetAsync()
            => (await GetListAsync<BackupDriveRow>("sp_BackupDrive_Get")).FirstOrDefault() ?? new BackupDriveRow();

        public Task BeginAsync(string state, int platformUserId)
            => ExecuteAsync("sp_BackupDrive_Begin", new[]
            {
                SqlParameterHelper.Input("@State", state),
                SqlParameterHelper.Input("@SavedBy", platformUserId)
            });

        public async Task<(bool Ok, string Message, bool NewKey)> ConnectAsync(string state, string email, string refreshTokenEnc, string keyEnc, string keyHint, PlatformCaller caller)
        {
            var dt = await GetDataTableAsync("sp_BackupDrive_Connect", new[]
            {
                SqlParameterHelper.Input("@State", state),
                SqlParameterHelper.Input("@AccountEmail", email),
                SqlParameterHelper.Input("@RefreshTokenEnc", refreshTokenEnc),
                SqlParameterHelper.Input("@KeyEnc", keyEnc),
                SqlParameterHelper.Input("@KeyHint", keyHint),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            if (dt.Rows.Count == 0) return (false, "Could not save.", false);
            var r = dt.Rows[0];
            return (Convert.ToInt32(r["Success"]) == 1, S(r, "Message"), Convert.ToBoolean(r["NewKey"]));
        }

        public async Task<ApiResponse<int>> DisconnectAsync(PlatformCaller caller)
            => TenantDeleteService.Result(await GetDataTableAsync("sp_BackupDrive_Disconnect", new[]
            {
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));

        public async Task<ApiResponse<int>> SaveAsync(bool isOn, string folderName, PlatformCaller caller)
            => TenantDeleteService.Result(await GetDataTableAsync("sp_BackupDrive_Save", new[]
            {
                SqlParameterHelper.Input("@IsOn", isOn),
                SqlParameterHelper.Input("@FolderName", folderName),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));

        public Task KeyShownAsync(bool saved, PlatformCaller caller)
            => GetDataTableAsync("sp_BackupDrive_KeyShown", new[]
            {
                SqlParameterHelper.Input("@Saved", saved),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });

        public async Task<ApiResponse<int>> CopyNowAsync(int tenantBackupId, PlatformCaller caller)
            => TenantDeleteService.Result(await GetDataTableAsync("sp_BackupDrive_CopyNow", new[]
            {
                SqlParameterHelper.Input("@TenantBackupId", tenantBackupId),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            }));

        public async Task<DriveCopyClaim?> ClaimAsync(Guid workerId)
        {
            var dt = await GetDataTableAsync("sp_BackupDrive_Claim", new[] { SqlParameterHelper.Input("@WorkerId", workerId) });
            if (dt.Rows.Count == 0) return null;
            var r = dt.Rows[0];
            return new DriveCopyClaim(Convert.ToInt32(r["TenantBackupId"]), Convert.ToInt32(r["CompanyId"]), S(r, "CompanyCode"), S(r, "FilePath"),
                                      S(r, "Reason"), r["Tier"] == DBNull.Value ? null : S(r, "Tier"), Convert.ToDateTime(r["StartedAt"]));
        }

        public Task CopiedAsync(int tenantBackupId, Guid workerId, string? driveFileId, string? error, string? folderId)
            => ExecuteAsync("sp_BackupDrive_Copied", new[]
            {
                SqlParameterHelper.Input("@TenantBackupId", tenantBackupId),
                SqlParameterHelper.Input("@WorkerId", workerId),
                SqlParameterHelper.Input("@DriveFileId", driveFileId),
                SqlParameterHelper.Input("@Error", error),
                SqlParameterHelper.Input("@FolderId", folderId)
            });

        public async Task<IReadOnlyList<DriveRemoval>> ToRemoveAsync()
        {
            var dt = await GetDataTableAsync("sp_BackupDrive_ToRemove");
            return dt.Rows.Cast<DataRow>().Select(r => new DriveRemoval(Convert.ToInt32(r["TenantBackupId"]), S(r, "DriveFileId"))).ToList();
        }

        public Task RemovedAsync(int tenantBackupId)
            => ExecuteAsync("sp_BackupDrive_Removed", new[] { SqlParameterHelper.Input("@TenantBackupId", tenantBackupId) });

        public Task QuotaAsync(long? used, long? limit, string? error)
            => ExecuteAsync("sp_BackupDrive_Quota", new[]
            {
                SqlParameterHelper.Input("@UsedBytes", used),
                SqlParameterHelper.Input("@LimitBytes", limit),
                SqlParameterHelper.Input("@Error", error)
            });
    }

    /// <summary>Backups › Settings › Copy to Google Drive (console).</summary>
    public interface IBackupDriveService
    {
        Task<ApiResponse<BackupDriveStatus>> Status();
        Task<ApiResponse<string>> Connect(BackupDriveConnectRequest req, PlatformCaller caller);
        Task<ApiResponse<BackupDriveConnected>> Callback(BackupDriveCallbackRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> Disconnect(PlatformCaller caller);
        Task<ApiResponse<int>> Save(SaveBackupDriveRequest req, PlatformCaller caller);
        Task<ApiResponse<string>> ShowKey(PlatformCaller caller);
        Task<ApiResponse<int>> KeySaved(PlatformCaller caller);
        Task<ApiResponse<int>> CopyNow(int tenantBackupId, PlatformCaller caller);
    }

    public sealed class BackupDriveService : IBackupDriveService
    {
        private readonly IBackupDriveStore _store;
        private readonly IGoogleDriveClient _google;
        private readonly ITenantSecretProtector _protector;
        private readonly ILogger<BackupDriveService> _logger;

        public BackupDriveService(IBackupDriveStore store, IGoogleDriveClient google, ITenantSecretProtector protector, ILogger<BackupDriveService> logger)
        {
            _store = store;
            _google = google;
            _protector = protector;
            _logger = logger;
        }

        private string Plain(string? enc)
        {
            if (string.IsNullOrEmpty(enc)) return "";
            try { return _protector.Unprotect(enc); }
            catch { return ""; }
        }

        public async Task<ApiResponse<BackupDriveStatus>> Status()
        {
            var d = await _store.GetAsync();
            return ApiResponse<BackupDriveStatus>.Ok(new BackupDriveStatus
            {
                Connected = !string.IsNullOrEmpty(d.RefreshTokenEnc),
                AccountEmail = d.AccountEmail,
                ConnectedAt = d.ConnectedAt,
                IsOn = d.IsOn,
                OnSince = d.OnSince,
                FolderName = d.FolderName,
                HasFolder = !string.IsNullOrEmpty(d.FolderId),
                KeyHint = d.KeyHint,
                KeySavedAt = d.KeySavedAt,
                KeySavedByName = d.KeySavedByName,
                UsedBytes = d.UsedBytes,
                LimitBytes = d.LimitBytes,
                QuotaAt = d.QuotaAt,
                DriveFiles = d.DriveFiles,
                DriveBytes = d.DriveBytes,
                LastError = d.LastError,
                CanConnect = d.ClientId.Length > 0 && Plain(d.ClientSecretEnc).Length > 0
            });
        }

        public async Task<ApiResponse<string>> Connect(BackupDriveConnectRequest req, PlatformCaller caller)
        {
            if (BackupDriveRules.RedirectProblem(req?.RedirectUri) is { } bad) return ApiResponse<string>.Fail(bad);
            var d = await _store.GetAsync();
            if (d.ClientId.Length == 0 || Plain(d.ClientSecretEnc).Length == 0)
                return ApiResponse<string>.Fail("Set the Google client ID and client secret first (Platform settings › Sign in with Google).");
            var state = BackupDriveRules.NewState();
            await _store.BeginAsync(state, caller.PlatformUserId);
            return ApiResponse<string>.Ok(BackupDriveRules.ConsentUrl(d.ClientId, req!.RedirectUri, state));
        }

        public async Task<ApiResponse<BackupDriveConnected>> Callback(BackupDriveCallbackRequest req, PlatformCaller caller)
        {
            if (req == null || string.IsNullOrWhiteSpace(req.Code) || string.IsNullOrWhiteSpace(req.State))
                return ApiResponse<BackupDriveConnected>.Fail("Google sent no sign-in back. Press Connect Google Drive again.");
            if (BackupDriveRules.RedirectProblem(req.RedirectUri) is { } bad) return ApiResponse<BackupDriveConnected>.Fail(bad);
            var d = await _store.GetAsync();
            if (string.IsNullOrEmpty(d.OAuthStateOk(req.State, caller.PlatformUserId)))
                return ApiResponse<BackupDriveConnected>.Fail("The Google sign-in was too old or not started here. Press Connect Google Drive again.");

            var secret = Plain(d.ClientSecretEnc);
            string refresh;
            DriveAbout about;
            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(30));
                refresh = await _google.RefreshTokenAsync(d.ClientId, secret, req.Code.Trim(), req.RedirectUri, cts.Token);
                var access = await _google.AccessTokenAsync(d.ClientId, secret, refresh, cts.Token);
                about = await _google.AboutAsync(access, cts.Token);
            }
            catch (GoogleDriveException ex) { return ApiResponse<BackupDriveConnected>.Fail(ex.Message); }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
            {
                _logger.LogWarning("Backup Drive: Google could not be reached ({ErrorType})", ex.GetType().Name);
                return ApiResponse<BackupDriveConnected>.Fail("Google could not be reached from the server. Try again.");
            }
            if (string.IsNullOrEmpty(about.Email)) return ApiResponse<BackupDriveConnected>.Fail("Google did not say which account this is. Connect again.");

            // a key is made only when there is none; the procedure keeps an existing one
            var key = string.IsNullOrEmpty(d.KeyEnc) ? BackupDriveRules.NewKey() : null;
            var keyEnc = key != null ? _protector.Protect(Convert.ToBase64String(key)) : d.KeyEnc!;
            var hint = key != null ? BackupDriveRules.KeyHint(key) : d.KeyHint ?? "";
            var (ok, message, newKey) = await _store.ConnectAsync(req.State, about.Email, _protector.Protect(refresh), keyEnc, hint, caller);
            if (!ok) return ApiResponse<BackupDriveConnected>.Fail(message);
            await _store.QuotaAsync(about.UsedBytes, about.LimitBytes, null);
            _logger.LogInformation("Backup Drive connected by platform user {UserId}", caller.PlatformUserId);
            return ApiResponse<BackupDriveConnected>.Ok(new BackupDriveConnected
            {
                AccountEmail = about.Email,
                RecoveryKey = newKey && key != null ? BackupDriveRules.RecoveryKey(key) : null
            }, message);
        }

        public async Task<ApiResponse<int>> Disconnect(PlatformCaller caller)
        {
            var d = await _store.GetAsync();
            var refresh = Plain(d.RefreshTokenEnc);
            var result = await _store.DisconnectAsync(caller);
            if (result.Success && refresh.Length > 0)
            {
                try
                {
                    using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(15));
                    await _google.RevokeAsync(refresh, cts.Token);
                }
                catch (Exception ex) { _logger.LogWarning("Backup Drive: the Google access could not be revoked ({ErrorType})", ex.GetType().Name); }
            }
            return result;
        }

        public async Task<ApiResponse<int>> Save(SaveBackupDriveRequest req, PlatformCaller caller)
        {
            req ??= new();
            if (BackupDriveRules.FolderProblem(req.FolderName) is { } problem) return ApiResponse<int>.Fail(problem);
            return await _store.SaveAsync(req.IsOn, (req.FolderName ?? "").Trim(), caller);
        }

        public async Task<ApiResponse<string>> ShowKey(PlatformCaller caller)
        {
            var d = await _store.GetAsync();
            var b64 = Plain(d.KeyEnc);
            if (b64.Length == 0) return ApiResponse<string>.Fail("There is no key yet: it is made when a Google account is connected.");
            await _store.KeyShownAsync(false, caller);
            return ApiResponse<string>.Ok(BackupDriveRules.RecoveryKey(Convert.FromBase64String(b64)));
        }

        public async Task<ApiResponse<int>> KeySaved(PlatformCaller caller)
        {
            await _store.KeyShownAsync(true, caller);
            return ApiResponse<int>.Ok(1, "Recovery key marked as saved.");
        }

        public Task<ApiResponse<int>> CopyNow(int tenantBackupId, PlatformCaller caller) => _store.CopyNowAsync(tenantBackupId, caller);
    }

    internal static class BackupDriveRowExtensions
    {
        /// <summary>The state when it is the one this user started in the last 15 minutes (the procedure checks it again).</summary>
        public static string? OAuthStateOk(this BackupDriveRow d, string state, int platformUserId)
            => d.OAuthState != null && d.OAuthStateBy == platformUserId
               && string.Equals(d.OAuthState, state, StringComparison.Ordinal) ? state : null;
    }

    /// <summary>A backup file as the API server reads it.</summary>
    public interface IBackupFileSource
    {
        long Length(string path);
        Stream Open(string path);
    }

    public sealed class BackupFileSource : IBackupFileSource
    {
        public long Length(string path) => new FileInfo(path).Length;
        public Stream Open(string path) => new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 20, useAsync: false);
    }

    /// <summary>
    /// The worker side: copies one checked backup at a time to Google Drive, encrypted (BackupCrypto);
    /// removes from Drive the copies of backups whose file was removed; reads how full the account is.
    /// Never throws for one backup; the reason a copy failed is kept on the backup.
    /// </summary>
    public sealed class DriveBackupRunner
    {
        private readonly IBackupDriveStore _store;
        private readonly IGoogleDriveClient _google;
        private readonly IBackupFileSource _files;
        private readonly ITenantSecretProtector _protector;
        private readonly ILogger<DriveBackupRunner> _logger;

        public DriveBackupRunner(IBackupDriveStore store, IGoogleDriveClient google, IBackupFileSource files, ITenantSecretProtector protector, ILogger<DriveBackupRunner> logger)
        {
            _store = store;
            _google = google;
            _files = files;
            _protector = protector;
            _logger = logger;
        }

        private sealed record Access(string Token, BackupDriveRow Row, byte[] Key);

        private async Task<Access> SignInAsync(BackupDriveRow d, CancellationToken ct)
        {
            string secret, refresh, key;
            try
            {
                secret = _protector.Unprotect(d.ClientSecretEnc);
                refresh = _protector.Unprotect(d.RefreshTokenEnc ?? "");
                key = string.IsNullOrEmpty(d.KeyEnc) ? "" : _protector.Unprotect(d.KeyEnc);
            }
            catch { throw new GoogleDriveException("The stored Google sign-in cannot be read on this server (another Tenant secret key?). Connect Google Drive again."); }
            if (d.ClientId.Length == 0 || secret.Length == 0) throw new GoogleDriveException("The Google client ID or secret is not set (Platform settings › Sign in with Google).");
            var token = await _google.AccessTokenAsync(d.ClientId, secret, refresh, ct);
            return new Access(token, d, key.Length == 0 ? Array.Empty<byte>() : Convert.FromBase64String(key));
        }

        /// <summary>Copies one backup. False when there was none to copy.</summary>
        public async Task<bool> CopyOnceAsync(Guid workerId, CancellationToken ct)
        {
            var c = await _store.ClaimAsync(workerId);
            if (c == null) return false;
            string? fileId = null, error = null, folderId = null;
            try
            {
                var a = await SignInAsync(await _store.GetAsync(), ct);
                if (a.Key.Length != 32) throw new GoogleDriveException("There is no encryption key. Connect Google Drive again.");
                long length;
                try { length = _files.Length(c.FilePath); }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
                { throw new GoogleDriveException("The backup file is not reachable from the API server."); }

                folderId = await _google.FolderAsync(a.Token, a.Row.FolderId, a.Row.FolderName, ct);
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(BackupDriveRules.UploadTimeout);
                await using var plain = _files.Open(c.FilePath);
                await using var encrypted = BackupCrypto.Encrypting(plain, length, a.Key);
                fileId = await _google.UploadAsync(a.Token, folderId, BackupDriveRules.FileName(c.CompanyCode, c.StartedAt, c.Tier, c.Reason),
                                                   encrypted, encrypted.Length, timeout.Token);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { await Release(c, workerId, "Stopped: the API was stopping.", folderId); throw; }
            catch (GoogleDriveException ex) { error = ex.Message; }
            catch (OperationCanceledException) { error = "The upload took longer than 6 hours."; }
            catch (Exception ex) { error = ApiErrorRules.CleanMessage(ex.GetType().Name + ": " + ex.Message) ?? "Failed."; }

            await _store.CopiedAsync(c.TenantBackupId, workerId, fileId, fileId == null ? error : null, folderId);
            if (fileId != null) _logger.LogInformation("Backup {BackupId} of tenant {CompanyId} copied to Google Drive", c.TenantBackupId, c.CompanyId);
            else _logger.LogWarning("Backup {BackupId} of tenant {CompanyId}: copy to Google Drive failed", c.TenantBackupId, c.CompanyId);
            return true;
        }

        private async Task Release(DriveCopyClaim c, Guid workerId, string error, string? folderId)
        {
            try { await _store.CopiedAsync(c.TenantBackupId, workerId, null, error, folderId); } catch { /* taken over after 6 hours */ }
        }

        /// <summary>Removes from Drive the copies of backups whose file was removed; reads how full the account is.</summary>
        public async Task<int> TidyAsync(CancellationToken ct)
        {
            var list = await _store.ToRemoveAsync();
            var d = await _store.GetAsync();
            if (string.IsNullOrEmpty(d.RefreshTokenEnc)) return 0;
            Access a;
            try { a = await SignInAsync(d, ct); }
            catch (GoogleDriveException ex) { await _store.QuotaAsync(null, null, ex.Message); return 0; }

            var removed = 0;
            foreach (var r in list)
            {
                try
                {
                    await _google.DeleteAsync(a.Token, r.DriveFileId, ct);
                    await _store.RemovedAsync(r.TenantBackupId);
                    removed++;
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch (Exception ex) { _logger.LogWarning("Backup {BackupId}: Drive copy not removed ({ErrorType})", r.TenantBackupId, ex.GetType().Name); }
            }
            try
            {
                var about = await _google.AboutAsync(a.Token, ct);
                await _store.QuotaAsync(about.UsedBytes, about.LimitBytes, null);
            }
            catch (GoogleDriveException ex) { await _store.QuotaAsync(null, null, ex.Message); }
            return removed;
        }
    }
}
