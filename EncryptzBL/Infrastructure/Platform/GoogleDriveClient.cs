using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using EncryptzBL.Common.Platform;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>A refusal of Google, in words a platform user can act on (never the token).</summary>
    public sealed class GoogleDriveException : Exception
    {
        public bool SignInLost { get; }
        public GoogleDriveException(string message, bool signInLost = false) : base(message) => SignInLost = signInLost;
    }

    public sealed record DriveAbout(string Email, long? UsedBytes, long? LimitBytes);

    /// <summary>The few Google calls the backup copy needs (OAuth token, about, folder, upload, delete).</summary>
    public interface IGoogleDriveClient
    {
        /// <summary>The refresh token for the code Google sent back to the console.</summary>
        Task<string> RefreshTokenAsync(string clientId, string clientSecret, string code, string redirectUri, CancellationToken ct);
        Task<string> AccessTokenAsync(string clientId, string clientSecret, string refreshToken, CancellationToken ct);
        Task<DriveAbout> AboutAsync(string accessToken, CancellationToken ct);
        /// <summary>The folder's id: the one given when it is still there, else a new folder with the name.</summary>
        Task<string> FolderAsync(string accessToken, string? folderId, string name, CancellationToken ct);
        Task<string> UploadAsync(string accessToken, string folderId, string name, Stream content, long length, CancellationToken ct);
        /// <summary>Deletes a file; one already gone counts as deleted.</summary>
        Task DeleteAsync(string accessToken, string fileId, CancellationToken ct);
        Task RevokeAsync(string refreshToken, CancellationToken ct);
    }

    public sealed class GoogleDriveClient : IGoogleDriveClient
    {
        private const string TokenUrl = "https://oauth2.googleapis.com/token";
        private const string Api = "https://www.googleapis.com/drive/v3";
        private const string UploadApi = "https://www.googleapis.com/upload/drive/v3/files";
        private readonly HttpClient _http;

        public GoogleDriveClient(HttpClient http) => _http = http;

        private HttpClient Client() => _http;

        public async Task<string> RefreshTokenAsync(string clientId, string clientSecret, string code, string redirectUri, CancellationToken ct)
        {
            using var doc = await Token(new Dictionary<string, string>
            {
                ["grant_type"] = "authorization_code", ["code"] = code, ["redirect_uri"] = redirectUri,
                ["client_id"] = clientId, ["client_secret"] = clientSecret
            }, ct);
            var scope = doc.RootElement.TryGetProperty("scope", out var s) ? s.GetString() ?? "" : "";
            if (!scope.Split(' ').Contains(BackupDriveRules.Scope))
                throw new GoogleDriveException("Google did not allow access to Drive. Connect again and tick the Drive box on Google's page.");
            if (!doc.RootElement.TryGetProperty("refresh_token", out var rt) || string.IsNullOrEmpty(rt.GetString()))
                throw new GoogleDriveException("Google did not give lasting access. Connect again.");
            return rt.GetString()!;
        }

        public async Task<string> AccessTokenAsync(string clientId, string clientSecret, string refreshToken, CancellationToken ct)
        {
            using var doc = await Token(new Dictionary<string, string>
            {
                ["grant_type"] = "refresh_token", ["refresh_token"] = refreshToken, ["client_id"] = clientId, ["client_secret"] = clientSecret
            }, ct);
            return doc.RootElement.GetProperty("access_token").GetString() ?? throw new GoogleDriveException("Google gave no access token.");
        }

        private async Task<JsonDocument> Token(Dictionary<string, string> form, CancellationToken ct)
        {
            using var res = await Client().PostAsync(TokenUrl, new FormUrlEncodedContent(form), ct);
            var body = await res.Content.ReadAsStringAsync(ct);
            if (res.IsSuccessStatusCode) return JsonDocument.Parse(body);
            var error = "";
            try { using var d = JsonDocument.Parse(body); error = d.RootElement.TryGetProperty("error", out var e) ? e.GetString() ?? "" : ""; } catch (JsonException) { }
            throw error switch
            {
                "invalid_grant" => new GoogleDriveException("Google no longer accepts the sign-in (access removed or expired). Connect Google Drive again.", signInLost: true),
                "invalid_client" or "unauthorized_client" => new GoogleDriveException("Google refused the client ID or secret. Check them in Platform settings › Sign in with Google."),
                "redirect_uri_mismatch" => new GoogleDriveException("This page's address is not an authorized redirect URI of the Google client."),
                _ => new GoogleDriveException($"Google refused the sign-in ({(int)res.StatusCode}{(error.Length > 0 ? ", " + error : "")}).")
            };
        }

        private static HttpRequestMessage Request(HttpMethod method, string url, string accessToken)
        {
            var req = new HttpRequestMessage(method, url);
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
            return req;
        }

        private static async Task<JsonDocument> Json(HttpResponseMessage res, CancellationToken ct)
        {
            var body = await res.Content.ReadAsStringAsync(ct);
            if (res.IsSuccessStatusCode) return JsonDocument.Parse(body);
            throw Refusal(res.StatusCode, body);
        }

        internal static GoogleDriveException Refusal(HttpStatusCode status, string body)
        {
            var reason = "";
            try
            {
                using var d = JsonDocument.Parse(body);
                if (d.RootElement.TryGetProperty("error", out var e) && e.ValueKind == JsonValueKind.Object
                    && e.TryGetProperty("errors", out var list) && list.ValueKind == JsonValueKind.Array && list.GetArrayLength() > 0
                    && list[0].TryGetProperty("reason", out var r))
                    reason = r.GetString() ?? "";
            }
            catch (JsonException) { }
            return reason switch
            {
                "storageQuotaExceeded" or "quotaExceeded" => new GoogleDriveException("The Google Drive account is full."),
                "authError" => new GoogleDriveException("Google no longer accepts the sign-in. Connect Google Drive again.", signInLost: true),
                "rateLimitExceeded" or "userRateLimitExceeded" => new GoogleDriveException("Google asked to slow down; tried again later."),
                _ => new GoogleDriveException($"Google Drive refused ({(int)status}{(reason.Length > 0 ? ", " + reason : "")}).", status == HttpStatusCode.Unauthorized)
            };
        }

        public async Task<DriveAbout> AboutAsync(string accessToken, CancellationToken ct)
        {
            using var req = Request(HttpMethod.Get, Api + "/about?fields=user(emailAddress),storageQuota(limit,usage)", accessToken);
            using var res = await Client().SendAsync(req, ct);
            using var doc = await Json(res, ct);
            var root = doc.RootElement;
            var email = root.TryGetProperty("user", out var u) && u.TryGetProperty("emailAddress", out var em) ? em.GetString() ?? "" : "";
            long? Num(string name) => root.TryGetProperty("storageQuota", out var q) && q.TryGetProperty(name, out var v)
                                      && long.TryParse(v.GetString(), out var n) ? n : null;
            return new DriveAbout(email, Num("usage"), Num("limit"));
        }

        public async Task<string> FolderAsync(string accessToken, string? folderId, string name, CancellationToken ct)
        {
            if (!string.IsNullOrEmpty(folderId))
            {
                using var check = Request(HttpMethod.Get, $"{Api}/files/{Uri.EscapeDataString(folderId)}?fields=id,trashed", accessToken);
                using var res = await Client().SendAsync(check, ct);
                if (res.IsSuccessStatusCode)
                {
                    using var doc = await Json(res, ct);
                    if (!(doc.RootElement.TryGetProperty("trashed", out var t) && t.GetBoolean())) return folderId;
                }
                else if (res.StatusCode != HttpStatusCode.NotFound)
                    throw Refusal(res.StatusCode, await res.Content.ReadAsStringAsync(ct));
            }
            using var create = Request(HttpMethod.Post, Api + "/files?fields=id", accessToken);
            create.Content = new StringContent(JsonSerializer.Serialize(new { name, mimeType = "application/vnd.google-apps.folder" }), Encoding.UTF8, "application/json");
            using var made = await Client().SendAsync(create, ct);
            using var json = await Json(made, ct);
            return json.RootElement.GetProperty("id").GetString()!;
        }

        public async Task<string> UploadAsync(string accessToken, string folderId, string name, Stream content, long length, CancellationToken ct)
        {
            // a resumable session, then the whole file in one request (streamed: never held in memory)
            using var start = Request(HttpMethod.Post, UploadApi + "?uploadType=resumable&fields=id", accessToken);
            start.Content = new StringContent(JsonSerializer.Serialize(new { name, parents = new[] { folderId }, mimeType = "application/octet-stream" }),
                                              Encoding.UTF8, "application/json");
            start.Headers.Add("X-Upload-Content-Type", "application/octet-stream");
            start.Headers.Add("X-Upload-Content-Length", length.ToString(System.Globalization.CultureInfo.InvariantCulture));
            using var session = await Client().SendAsync(start, ct);
            if (!session.IsSuccessStatusCode) throw Refusal(session.StatusCode, await session.Content.ReadAsStringAsync(ct));
            var location = session.Headers.Location ?? throw new GoogleDriveException("Google Drive gave no upload address.");

            using var put = new HttpRequestMessage(HttpMethod.Put, location);
            put.Content = new StreamContent(content, 1 << 20);
            put.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
            put.Content.Headers.ContentLength = length;
            using var res = await Client().SendAsync(put, HttpCompletionOption.ResponseContentRead, ct);
            using var doc = await Json(res, ct);
            return doc.RootElement.GetProperty("id").GetString()!;
        }

        public async Task DeleteAsync(string accessToken, string fileId, CancellationToken ct)
        {
            using var req = Request(HttpMethod.Delete, $"{Api}/files/{Uri.EscapeDataString(fileId)}", accessToken);
            using var res = await Client().SendAsync(req, ct);
            if (res.IsSuccessStatusCode || res.StatusCode == HttpStatusCode.NotFound) return;
            throw Refusal(res.StatusCode, await res.Content.ReadAsStringAsync(ct));
        }

        public async Task RevokeAsync(string refreshToken, CancellationToken ct)
        {
            using var res = await Client().PostAsync("https://oauth2.googleapis.com/revoke",
                new FormUrlEncodedContent(new Dictionary<string, string> { ["token"] = refreshToken }), ct);
            // a token Google no longer knows is already revoked: nothing to do
        }
    }
}
