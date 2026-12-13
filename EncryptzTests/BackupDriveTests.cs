using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using EncryptzAPI.Controllers;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Platform;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace EncryptzTests
{
    /// <summary>Backups copied to Google Drive, encrypted (MainDB 82).</summary>
    public class BackupDriveTests
    {
        private static string Root()
        {
            var dir = AppContext.BaseDirectory;
            while (dir != null && !File.Exists(Path.Combine(dir, "EncryptzAPI", "Program.cs")))
                dir = Path.GetDirectoryName(dir);
            Assert.NotNull(dir);
            return dir!;
        }

        private static string Script() => File.ReadAllText(Path.Combine(Root(), "EncryptzAPI", "Database", "MainDB", "82_Backup_Google_Drive.sql"));

        private static string Proc(string name)
            => Regex.Match(Script(), $@"CREATE OR ALTER PROCEDURE dbo\.{name}\b(.*?)\nGO", RegexOptions.Singleline).Groups[1].Value;

        // ── the encryption ──────────────────────────────────────────────

        private static byte[] Encrypt(byte[] plain, byte[] key)
        {
            using var s = BackupCrypto.Encrypting(new MemoryStream(plain), plain.Length, key);
            using var ms = new MemoryStream();
            s.CopyTo(ms, 7777);   // an odd buffer: chunks are read across reads
            Assert.Equal(s.Length, ms.Length);
            return ms.ToArray();
        }

        private static byte[] Decrypt(byte[] cipher, byte[] key)
        {
            using var ms = new MemoryStream();
            BackupCrypto.Decrypt(new MemoryStream(cipher), ms, key);
            return ms.ToArray();
        }

        [Theory]
        [InlineData(0)]
        [InlineData(1)]
        [InlineData(BackupCrypto.ChunkSize)]
        [InlineData(BackupCrypto.ChunkSize * 2 + 12345)]
        public void A_backup_comes_back_the_same_after_encrypting_and_its_length_is_known_up_front(int size)
        {
            var plain = RandomNumberGenerator.GetBytes(size);
            var key = BackupDriveRules.NewKey();
            var cipher = Encrypt(plain, key);
            Assert.Equal(BackupCrypto.EncryptedLength(size), cipher.Length);
            Assert.Equal(plain, Decrypt(cipher, key));
        }

        [Fact]
        public void The_copy_on_drive_does_not_show_the_backup()
        {
            var plain = System.Text.Encoding.ASCII.GetBytes(string.Concat(Enumerable.Repeat("TAPE MSSQL customer Anil Kumar ", 2000)));
            var cipher = Encrypt(plain, BackupDriveRules.NewKey());
            Assert.DoesNotContain("Anil Kumar", System.Text.Encoding.ASCII.GetString(cipher));
        }

        [Fact]
        public void A_wrong_key_a_changed_byte_or_a_cut_off_copy_is_refused()
        {
            var plain = RandomNumberGenerator.GetBytes(BackupCrypto.ChunkSize + 100);
            var key = BackupDriveRules.NewKey();
            var cipher = Encrypt(plain, key);

            Assert.ThrowsAny<CryptographicException>(() => Decrypt(cipher, BackupDriveRules.NewKey()));
            var changed = (byte[])cipher.Clone();
            changed[BackupCrypto.HeaderSize + 10] ^= 1;
            Assert.ThrowsAny<CryptographicException>(() => Decrypt(changed, key));
            Assert.ThrowsAny<Exception>(() => Decrypt(cipher[..(BackupCrypto.HeaderSize + BackupCrypto.ChunkSize + BackupCrypto.TagSize)], key));
            Assert.ThrowsAny<CryptographicException>(() => Decrypt(cipher.Concat(new byte[] { 0 }).ToArray(), key));
        }

        [Fact]
        public void The_recovery_key_reads_back_to_the_same_key_however_it_is_typed()
        {
            var key = BackupDriveRules.NewKey();
            var text = BackupDriveRules.RecoveryKey(key);
            Assert.Matches(@"^EZBK(-[A-Z2-7]{4}){13}$", text);
            Assert.Equal(key, BackupDriveRules.ParseRecoveryKey(text));
            Assert.Equal(key, BackupDriveRules.ParseRecoveryKey(text.ToLowerInvariant().Replace("-", " ")));
            Assert.Null(BackupDriveRules.ParseRecoveryKey(text[..^1]));
            Assert.Null(BackupDriveRules.ParseRecoveryKey("EZBK-1111"));
            Assert.Equal(text[^4..], BackupDriveRules.KeyHint(key));
        }

        [Fact]
        public void The_decrypt_tool_reads_a_copy_back()
        {
            var tool = Path.Combine(Root(), "tools", "backup-drive", "decrypt-backup.js");
            Assert.True(File.Exists(tool));
            string node;
            try
            {
                using var check = Process.Start(new ProcessStartInfo("node", "--version") { RedirectStandardOutput = true, UseShellExecute = false })!;
                check.WaitForExit(10000);
                node = "node";
            }
            catch (System.ComponentModel.Win32Exception) { return; }   // no node on this machine: the format is covered above

            var dir = Directory.CreateTempSubdirectory("ezbk").FullName;
            try
            {
                var plain = RandomNumberGenerator.GetBytes(BackupCrypto.ChunkSize + 999);
                var key = BackupDriveRules.NewKey();
                File.WriteAllBytes(Path.Combine(dir, "a.bak.ezbk"), Encrypt(plain, key));
                var psi = new ProcessStartInfo(node) { UseShellExecute = false, RedirectStandardError = true, RedirectStandardOutput = true };
                psi.ArgumentList.Add(tool);
                psi.ArgumentList.Add(Path.Combine(dir, "a.bak.ezbk"));
                psi.ArgumentList.Add(Path.Combine(dir, "a.bak"));
                psi.Environment["EZBK_RECOVERY_KEY"] = BackupDriveRules.RecoveryKey(key);
                using var p = Process.Start(psi)!;
                var err = p.StandardError.ReadToEnd();
                p.WaitForExit(60000);
                Assert.True(p.ExitCode == 0, err);
                Assert.Equal(plain, File.ReadAllBytes(Path.Combine(dir, "a.bak")));
            }
            finally { Directory.Delete(dir, true); }
        }

        // ── the rules ───────────────────────────────────────────────────

        [Theory]
        [InlineData("http://localhost:4200/platform/backups/drive-callback", true)]
        [InlineData("https://serviceapp.encryptz.in/platform/backups/drive-callback", true)]
        [InlineData("https://evil.example/platform/backups/drive-callback?x=1", false)]
        [InlineData("https://serviceapp.encryptz.in/other", false)]
        [InlineData("javascript:alert(1)", false)]
        [InlineData("", false)]
        public void Google_sends_the_user_back_only_to_the_drive_callback_page(string uri, bool ok)
            => Assert.Equal(ok, BackupDriveRules.RedirectProblem(uri) == null);

        [Fact]
        public void The_consent_asks_only_for_the_files_encryptz_makes_and_lasting_access()
        {
            var url = BackupDriveRules.ConsentUrl("123-abc.apps.googleusercontent.com", "http://localhost:4200/platform/backups/drive-callback", "S1");
            Assert.StartsWith("https://accounts.google.com/o/oauth2/v2/auth?", url);
            Assert.Contains("scope=" + Uri.EscapeDataString("https://www.googleapis.com/auth/drive.file"), url);
            Assert.DoesNotContain("auth%2Fdrive%20", url);
            Assert.Contains("access_type=offline", url);
            Assert.Contains("state=S1", url);
        }

        [Fact]
        public void A_file_on_drive_is_named_by_tenant_date_and_kind_without_unsafe_characters()
        {
            Assert.Equal("KM01_20261213_0200_Daily.bak.ezbk", BackupDriveRules.FileName("KM01", new DateTime(2026, 12, 13, 2, 0, 0), "Daily", "Scheduled"));
            Assert.Equal("tenant_20261213_1420_Delete.bak.ezbk", BackupDriveRules.FileName("../", new DateTime(2026, 12, 13, 14, 20, 0), null, "Delete"));
            Assert.Null(BackupDriveRules.FolderProblem("Encryptz Backups"));
            Assert.NotNull(BackupDriveRules.FolderProblem("a/b"));
        }

        [Fact]
        public void The_client_secret_is_a_secret_setting()
        {
            Assert.True(PlatformSettingRules.IsSecret(PlatformSettingRules.GoogleClientSecret));
            Assert.Equal("GOCSPX-abc", PlatformSettingRules.Validate("GoogleClientSecret", " GOCSPX-abc ").Value);
            Assert.NotNull(PlatformSettingRules.Validate("GoogleClientSecret", PlatformSettingRules.SecretMask).Error);
        }

        // ── the worker ──────────────────────────────────────────────────

        private sealed class Protector : ITenantSecretProtector
        {
            public string Protect(string plaintext) => "enc:" + plaintext;
            public string Unprotect(string ciphertext) => ciphertext.StartsWith("enc:") ? ciphertext[4..] : throw new CryptographicException("bad");
        }

        private sealed class FakeStore : IBackupDriveStore
        {
            public BackupDriveRow Row = new();
            public DriveCopyClaim? Claim;
            public readonly List<(int Id, string? FileId, string? Error, string? Folder)> Copied = new();
            public List<DriveRemoval> Remove = new();
            public readonly List<int> Removed = new();
            public (long? Used, long? Limit, string? Error)? Quota;
            public string? BegunState;
            public bool ConnectOk = true, NewKey = true;
            public string? ConnectedKeyEnc;

            public Task<BackupDriveRow> GetAsync() => Task.FromResult(Row);
            public Task BeginAsync(string state, int by) { BegunState = state; Row.OAuthState = state; Row.OAuthStateBy = by; return Task.CompletedTask; }
            public Task<(bool Ok, string Message, bool NewKey)> ConnectAsync(string state, string email, string refreshEnc, string keyEnc, string hint, PlatformCaller caller)
            { ConnectedKeyEnc = keyEnc; return Task.FromResult((ConnectOk, ConnectOk ? "Connected" : "too old", NewKey)); }
            public Task<ApiResponse<int>> DisconnectAsync(PlatformCaller caller) => Task.FromResult(ApiResponse<int>.Ok(1));
            public Task<ApiResponse<int>> SaveAsync(bool isOn, string folder, PlatformCaller caller) => Task.FromResult(ApiResponse<int>.Ok(1));
            public Task KeyShownAsync(bool saved, PlatformCaller caller) => Task.CompletedTask;
            public Task<ApiResponse<int>> CopyNowAsync(int id, PlatformCaller caller) => Task.FromResult(ApiResponse<int>.Ok(1));
            public Task<DriveCopyClaim?> ClaimAsync(Guid w) { var c = Claim; Claim = null; return Task.FromResult(c); }
            public Task CopiedAsync(int id, Guid w, string? fileId, string? error, string? folder) { Copied.Add((id, fileId, error, folder)); return Task.CompletedTask; }
            public Task<IReadOnlyList<DriveRemoval>> ToRemoveAsync() => Task.FromResult<IReadOnlyList<DriveRemoval>>(Remove);
            public Task RemovedAsync(int id) { Removed.Add(id); return Task.CompletedTask; }
            public Task QuotaAsync(long? used, long? limit, string? error) { Quota = (used, limit, error); return Task.CompletedTask; }
        }

        private sealed class FakeGoogle : IGoogleDriveClient
        {
            public bool Full, LostSignIn;
            public byte[]? Uploaded;
            public string? UploadedName, UploadedFolder;
            public readonly List<string> Deleted = new();
            public Task<string> RefreshTokenAsync(string id, string secret, string code, string redirect, CancellationToken ct) => Task.FromResult("refresh-1");
            public Task<string> AccessTokenAsync(string id, string secret, string refresh, CancellationToken ct)
                => LostSignIn ? throw new GoogleDriveException("Google no longer accepts the sign-in.", true) : Task.FromResult("access-1");
            public Task<DriveAbout> AboutAsync(string token, CancellationToken ct) => Task.FromResult(new DriveAbout("backups@example.test", 4_600_000_000, 15_000_000_000));
            public Task<string> FolderAsync(string token, string? folderId, string name, CancellationToken ct) => Task.FromResult(folderId ?? "folder-new");
            public Task<string> UploadAsync(string token, string folderId, string name, Stream content, long length, CancellationToken ct)
            {
                if (Full) throw new GoogleDriveException("The Google Drive account is full.");
                var ms = new MemoryStream();
                content.CopyTo(ms);
                Assert.Equal(length, ms.Length);
                (Uploaded, UploadedName, UploadedFolder) = (ms.ToArray(), name, folderId);
                return Task.FromResult("file-1");
            }
            public Task DeleteAsync(string token, string fileId, CancellationToken ct) { Deleted.Add(fileId); return Task.CompletedTask; }
            public Task RevokeAsync(string refresh, CancellationToken ct) => Task.CompletedTask;
        }

        private sealed class FakeFiles : IBackupFileSource
        {
            public Dictionary<string, byte[]> Files = new();
            public long Length(string path) => Files.TryGetValue(path, out var f) ? f.Length : throw new FileNotFoundException();
            public Stream Open(string path) => new MemoryStream(Files[path]);
        }

        private static readonly byte[] Key = BackupDriveRules.NewKey();

        private static (DriveBackupRunner, FakeStore, FakeGoogle, FakeFiles) Runner()
        {
            var store = new FakeStore
            {
                Row = new BackupDriveRow
                {
                    IsOn = true, ClientId = "cid", ClientSecretEnc = "enc:secret", RefreshTokenEnc = "enc:refresh-1",
                    KeyEnc = "enc:" + Convert.ToBase64String(Key), FolderName = "Encryptz Backups"
                }
            };
            var (google, files) = (new FakeGoogle(), new FakeFiles());
            return (new DriveBackupRunner(store, google, files, new Protector(), NullLogger<DriveBackupRunner>.Instance), store, google, files);
        }

        private static DriveCopyClaim Claim() => new(11, 3, "KM01", @"D:\Bk\EZ_TEN_KM01_20261213_020000.bak", "Scheduled", "Daily", new DateTime(2026, 12, 13, 2, 0, 0));

        [Fact]
        public async Task A_checked_backup_is_encrypted_and_put_in_the_drive_folder()
        {
            var (runner, store, google, files) = Runner();
            var plain = RandomNumberGenerator.GetBytes(3_000_000);
            files.Files[Claim().FilePath] = plain;
            store.Claim = Claim();

            Assert.True(await runner.CopyOnceAsync(Guid.NewGuid(), CancellationToken.None));
            Assert.Equal("KM01_20261213_0200_Daily.bak.ezbk", google.UploadedName);
            Assert.Equal("folder-new", google.UploadedFolder);
            Assert.Equal(plain, Decrypt(google.Uploaded!, Key));
            Assert.Equal((11, "file-1", (string?)null, "folder-new"), Assert.Single(store.Copied));
            Assert.False(await runner.CopyOnceAsync(Guid.NewGuid(), CancellationToken.None));
        }

        [Fact]
        public async Task A_copy_that_fails_keeps_the_reason_on_the_backup()
        {
            var (runner, store, google, files) = Runner();
            google.Full = true;
            files.Files[Claim().FilePath] = new byte[10];
            store.Claim = Claim();
            await runner.CopyOnceAsync(Guid.NewGuid(), CancellationToken.None);
            var c = Assert.Single(store.Copied);
            Assert.Null(c.FileId);
            Assert.Equal("The Google Drive account is full.", c.Error);
        }

        [Fact]
        public async Task A_backup_file_the_api_cannot_reach_or_a_lost_sign_in_is_said_plainly()
        {
            var (runner, store, _, _) = Runner();
            store.Claim = Claim();
            await runner.CopyOnceAsync(Guid.NewGuid(), CancellationToken.None);
            Assert.Contains("not reachable from the API server", Assert.Single(store.Copied).Error);

            var (runner2, store2, google2, files2) = Runner();
            google2.LostSignIn = true;
            files2.Files[Claim().FilePath] = new byte[1];
            store2.Claim = Claim();
            await runner2.CopyOnceAsync(Guid.NewGuid(), CancellationToken.None);
            Assert.Contains("no longer accepts", Assert.Single(store2.Copied).Error);
        }

        [Fact]
        public async Task Copies_of_removed_backups_are_removed_from_drive_and_the_space_is_read()
        {
            var (runner, store, google, _) = Runner();
            store.Remove = new() { new(5, "f5"), new(6, "f6") };
            Assert.Equal(2, await runner.TidyAsync(CancellationToken.None));
            Assert.Equal(new[] { "f5", "f6" }, google.Deleted);
            Assert.Equal(new[] { 5, 6 }, store.Removed);
            Assert.Equal((4_600_000_000L, 15_000_000_000L, (string?)null), store.Quota!.Value);
        }

        // ── connecting ──────────────────────────────────────────────────

        private static readonly PlatformCaller Caller = new() { PlatformUserId = 4, Ip = "127.0.0.1" };
        private const string Back = "http://localhost:4200/platform/backups/drive-callback";

        [Fact]
        public async Task Connecting_needs_the_client_secret_and_shows_the_recovery_key_once()
        {
            var store = new FakeStore { Row = new BackupDriveRow { ClientId = "cid", ClientSecretEnc = "" } };
            var service = new BackupDriveService(store, new FakeGoogle(), new Protector(), NullLogger<BackupDriveService>.Instance);
            Assert.Contains("client secret", (await service.Connect(new() { RedirectUri = Back }, Caller)).Message);

            store.Row.ClientSecretEnc = "enc:secret";
            var start = await service.Connect(new() { RedirectUri = Back }, Caller);
            Assert.True(start.Success);
            Assert.Contains("state=" + store.BegunState, start.Data);

            Assert.False((await service.Callback(new() { Code = "c", State = "other", RedirectUri = Back }, Caller)).Success);
            Assert.False((await service.Callback(new() { Code = "c", State = store.BegunState!, RedirectUri = Back }, new PlatformCaller { PlatformUserId = 9 })).Success);

            var done = await service.Callback(new() { Code = "c", State = store.BegunState!, RedirectUri = Back }, Caller);
            Assert.True(done.Success, done.Message);
            Assert.Equal("backups@example.test", done.Data!.AccountEmail);
            var key = BackupDriveRules.ParseRecoveryKey(done.Data.RecoveryKey);
            Assert.NotNull(key);
            Assert.Equal("enc:" + Convert.ToBase64String(key!), store.ConnectedKeyEnc);   // stored encrypted, the same key

            store.NewKey = false;   // a reconnect keeps the key: nothing shown again
            store.Row.KeyEnc = store.ConnectedKeyEnc;
            await service.Connect(new() { RedirectUri = Back }, Caller);
            Assert.Null((await service.Callback(new() { Code = "c", State = store.BegunState!, RedirectUri = Back }, Caller)).Data!.RecoveryKey);
        }

        // ── the API and the script ──────────────────────────────────────

        [Fact]
        public void Connecting_the_settings_and_the_key_need_settings_manage_and_the_emailed_code()
        {
            var t = typeof(PlatformBackupsController);
            foreach (var name in new[] { "DriveConnect", "DriveDisconnect", "DriveSave", "DriveKey" })
            {
                var m = t.GetMethod(name)!;
                Assert.Equal("settings.manage", m.GetCustomAttribute<PlatformPermissionAttribute>()!.Permission);
                Assert.NotNull(m.GetCustomAttribute<PlatformStepUpAttribute>());
            }
            Assert.Equal("settings.manage", t.GetMethod("Drive")!.GetCustomAttribute<PlatformPermissionAttribute>()!.Permission);
            Assert.Equal("tenants.database", t.GetMethod("DriveCopyNow")!.GetCustomAttribute<PlatformPermissionAttribute>()!.Permission);
        }

        [Fact]
        public void The_script_only_adds_and_starts_with_the_copy_off()
        {
            var s = Script();
            Assert.DoesNotMatch(@"(?i)\bDROP\s+(TABLE|COLUMN|PROCEDURE)\b", s);
            Assert.Contains("IsOn              BIT             NOT NULL CONSTRAINT DF_BackupDrive_IsOn DEFAULT (0)", s);
            Assert.Contains("IF COL_LENGTH('dbo.TenantBackups', 'DriveFileId') IS NULL", s);
            Assert.Contains("IF OBJECT_ID('dbo.BackupDrive') IS NULL", s);
        }

        [Fact]
        public void Only_checked_backups_still_on_disk_taken_since_the_copy_was_on_are_copied_at_most_3_times()
        {
            var claim = Proc("sp_BackupDrive_Claim");
            Assert.Contains("b.Verified = 1 AND b.RemovedAt IS NULL", claim);
            Assert.Contains("b.FinishedAt >= @Since", claim);
            Assert.Contains("b.DriveTries < 3", claim);
            Assert.Contains("IsOn = 1 AND RefreshTokenEnc IS NOT NULL AND KeyEnc IS NOT NULL", claim);
            Assert.Contains("WITH (UPDLOCK, READPAST)", claim);
        }

        [Fact]
        public void The_copy_cannot_be_switched_on_before_the_recovery_key_is_saved_and_a_reconnect_keeps_the_key()
        {
            Assert.Contains("KeySavedAt IS NULL", Proc("sp_BackupDrive_Save"));
            var connect = Proc("sp_BackupDrive_Connect");
            Assert.Contains("KeyEnc = ISNULL(KeyEnc, @KeyEnc)", connect);
            Assert.Contains("OAuthStateBy = @SavedBy AND OAuthStateAt >= DATEADD(MINUTE, -15, @Now)", connect);
        }

        [Fact]
        public void The_schedule_always_answers_three_results_so_the_lists_never_swap()
        {
            var p = Proc("sp_TenantBackups_Schedule");
            Assert.Contains("ELSE\n        SELECT TOP (0) CAST(0 AS INT) AS CompanyId", p.Replace("\r", ""));
            Assert.Contains("AS LastOnDriveAt", p);
        }
    }
}
