using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace EncryptzBL.Infrastructure.Jobs.Indexing
{
    /// <summary>What Google answered to one notice.</summary>
    public enum PublishOutcome
    {
        Accepted,
        /// <summary>The daily allowance is used up (429): try again tomorrow.</summary>
        QuotaExceeded,
        /// <summary>The key was refused or the service account does not own the site in Search Console.</summary>
        NotAllowed,
        /// <summary>Anything else: no answer, a server error. Try again at the next round.</summary>
        Failed,
    }

    /// <summary>Sends one notice to Google (an interface, so the runner can be tested without Google).</summary>
    public interface IGoogleIndexingPublisher
    {
        Task<PublishOutcome> PublishAsync(string url, string noticeType, CancellationToken ct);
    }

    /// <summary>The parts of a Google service account key that sign in: its e-mail and private key.</summary>
    public sealed record ServiceAccountKey(string ClientEmail, string PrivateKeyPem)
    {
        /// <summary>The key file Google gives (JSON), or null when it is not one.</summary>
        public static ServiceAccountKey? Parse(string? json)
        {
            if (string.IsNullOrWhiteSpace(json))
                return null;
            try
            {
                using var doc = JsonDocument.Parse(json);
                var root = doc.RootElement;
                var email = root.TryGetProperty("client_email", out var e) ? e.GetString() : null;
                var key = root.TryGetProperty("private_key", out var k) ? k.GetString() : null;
                return string.IsNullOrWhiteSpace(email) || string.IsNullOrWhiteSpace(key) || !key.Contains("PRIVATE KEY")
                    ? null
                    : new ServiceAccountKey(email.Trim(), key);
            }
            catch (JsonException)
            {
                return null;
            }
        }
    }

    /// <summary>
    /// Google's Indexing API: "this job page was added or changed" (URL_UPDATED) or "it is gone"
    /// (URL_DELETED). Signs in as a service account (a signed JWT exchanged for a token, kept for
    /// most of its hour); the service account must be an owner of the site in Search Console.
    /// </summary>
    public sealed class GoogleIndexingClient : IGoogleIndexingPublisher
    {
        public const string TokenUrl = "https://oauth2.googleapis.com/token";
        public const string PublishUrl = "https://indexing.googleapis.com/v3/urlNotifications:publish";
        public const string Scope = "https://www.googleapis.com/auth/indexing";

        private readonly HttpClient _http;
        private readonly ServiceAccountKey _key;
        private readonly Func<DateTimeOffset> _now;

        private string? _token;
        private DateTimeOffset _tokenUntil;

        public GoogleIndexingClient(HttpClient http, ServiceAccountKey key, Func<DateTimeOffset>? now = null)
        {
            _http = http;
            _key = key;
            _now = now ?? (() => DateTimeOffset.UtcNow);
        }

        private static string Base64Url(byte[] bytes)
            => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

        /// <summary>The signed request for a token (RS256), valid for an hour from <paramref name="now"/>.</summary>
        public static string SignedAssertion(ServiceAccountKey key, DateTimeOffset now)
        {
            var header = JsonSerializer.SerializeToUtf8Bytes(new { alg = "RS256", typ = "JWT" });
            var claims = JsonSerializer.SerializeToUtf8Bytes(new
            {
                iss = key.ClientEmail,
                scope = Scope,
                aud = TokenUrl,
                iat = now.ToUnixTimeSeconds(),
                exp = now.AddHours(1).ToUnixTimeSeconds(),
            });
            var unsigned = $"{Base64Url(header)}.{Base64Url(claims)}";

            using var rsa = RSA.Create();
            rsa.ImportFromPem(key.PrivateKeyPem);
            var signature = rsa.SignData(Encoding.ASCII.GetBytes(unsigned), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
            return $"{unsigned}.{Base64Url(signature)}";
        }

        private async Task<string?> TokenAsync(CancellationToken ct)
        {
            if (_token != null && _now() < _tokenUntil)
                return _token;

            using var form = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["grant_type"] = "urn:ietf:params:oauth:grant-type:jwt-bearer",
                ["assertion"] = SignedAssertion(_key, _now()),
            });
            using var answer = await _http.PostAsync(TokenUrl, form, ct);
            if (!answer.IsSuccessStatusCode)
                return null;

            using var doc = JsonDocument.Parse(await answer.Content.ReadAsStringAsync(ct));
            var token = doc.RootElement.TryGetProperty("access_token", out var t) ? t.GetString() : null;
            var seconds = doc.RootElement.TryGetProperty("expires_in", out var s) && s.TryGetInt32(out var n) ? n : 3600;
            _token = token;
            // a few minutes early, so that no notice goes out with a token about to end
            _tokenUntil = _now().AddSeconds(Math.Max(60, seconds - 300));
            return token;
        }

        public async Task<PublishOutcome> PublishAsync(string url, string noticeType, CancellationToken ct)
        {
            var token = await TokenAsync(ct);
            if (token == null)
                return PublishOutcome.NotAllowed;

            using var request = new HttpRequestMessage(HttpMethod.Post, PublishUrl)
            {
                Content = new StringContent(JsonSerializer.Serialize(new { url, type = noticeType }), Encoding.UTF8, "application/json"),
            };
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

            using var answer = await _http.SendAsync(request, ct);
            if (answer.StatusCode == HttpStatusCode.Unauthorized)
                _token = null; // the next round signs in again
            return answer.StatusCode switch
            {
                _ when answer.IsSuccessStatusCode => PublishOutcome.Accepted,
                HttpStatusCode.TooManyRequests => PublishOutcome.QuotaExceeded,
                HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden => PublishOutcome.NotAllowed,
                _ => PublishOutcome.Failed,
            };
        }
    }
}
