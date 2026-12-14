using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Configuration;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>A refusal of Razorpay, in words a person can act on (never a key).</summary>
    public sealed class RazorpayException : Exception
    {
        public bool WrongKeys { get; }
        public RazorpayException(string message, bool wrongKeys = false) : base(message) => WrongKeys = wrongKeys;
    }

    public sealed record RazorpayKeys(string KeyId, string KeySecret);

    /// <summary>A payment as Razorpay has it. Amounts in paise; Status: created, authorized, captured, refunded or failed.</summary>
    public sealed record RazorpayPayment(string Id, string OrderId, long Amount, string Currency, string Status, string Method);

    /// <summary>The few Razorpay calls the billing needs (Orders and Payments API, basic authentication).</summary>
    public interface IRazorpayClient
    {
        Task<string> CreateOrderAsync(RazorpayKeys keys, long paise, string receipt, IReadOnlyDictionary<string, string> notes, CancellationToken ct);
        Task<RazorpayPayment> PaymentAsync(RazorpayKeys keys, string paymentId, CancellationToken ct);
        Task<List<RazorpayPayment>> OrderPaymentsAsync(RazorpayKeys keys, string orderId, CancellationToken ct);
        /// <summary>Takes a payment the bank has only approved; without it the money goes back by itself.</summary>
        Task<RazorpayPayment> CaptureAsync(RazorpayKeys keys, string paymentId, long paise, CancellationToken ct);
        /// <summary>Asks for nothing but whether the keys are accepted.</summary>
        Task CheckAsync(RazorpayKeys keys, CancellationToken ct);
    }

    public sealed class RazorpayClient : IRazorpayClient
    {
        private readonly HttpClient _http;
        private readonly string _api;

        /// <summary>Razorpay:ApiUrl is for tests with a local stand-in only.</summary>
        public RazorpayClient(HttpClient http, IConfiguration config)
        {
            _http = http;
            _api = (config["Razorpay:ApiUrl"] is { Length: > 0 } url ? url : "https://api.razorpay.com/v1").TrimEnd('/');
        }

        public async Task<string> CreateOrderAsync(RazorpayKeys keys, long paise, string receipt, IReadOnlyDictionary<string, string> notes, CancellationToken ct)
        {
            using var doc = await Send(keys, HttpMethod.Post, "/orders", new { amount = paise, currency = "INR", receipt, notes }, ct);
            return Text(doc.RootElement, "id") is { Length: > 0 } id ? id : throw new RazorpayException("Razorpay gave no order.");
        }

        public async Task<RazorpayPayment> PaymentAsync(RazorpayKeys keys, string paymentId, CancellationToken ct)
        {
            using var doc = await Send(keys, HttpMethod.Get, "/payments/" + Uri.EscapeDataString(paymentId), null, ct);
            return Read(doc.RootElement);
        }

        public async Task<List<RazorpayPayment>> OrderPaymentsAsync(RazorpayKeys keys, string orderId, CancellationToken ct)
        {
            using var doc = await Send(keys, HttpMethod.Get, $"/orders/{Uri.EscapeDataString(orderId)}/payments", null, ct);
            return doc.RootElement.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Array
                ? items.EnumerateArray().Select(Read).ToList() : new();
        }

        public async Task<RazorpayPayment> CaptureAsync(RazorpayKeys keys, string paymentId, long paise, CancellationToken ct)
        {
            using var doc = await Send(keys, HttpMethod.Post, $"/payments/{Uri.EscapeDataString(paymentId)}/capture", new { amount = paise, currency = "INR" }, ct);
            return Read(doc.RootElement);
        }

        public async Task CheckAsync(RazorpayKeys keys, CancellationToken ct)
        {
            using var _ = await Send(keys, HttpMethod.Get, "/payments?count=1", null, ct);
        }

        private static string Text(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";

        private static RazorpayPayment Read(JsonElement e) => new(Text(e, "id"), Text(e, "order_id"),
            e.TryGetProperty("amount", out var a) && a.TryGetInt64(out var n) ? n : 0, Text(e, "currency"), Text(e, "status"), Text(e, "method"));

        private async Task<JsonDocument> Send(RazorpayKeys keys, HttpMethod method, string path, object? body, CancellationToken ct)
        {
            using var req = new HttpRequestMessage(method, _api + path);
            req.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{keys.KeyId}:{keys.KeySecret}")));
            if (body != null) req.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
            HttpResponseMessage res;
            try { res = await _http.SendAsync(req, ct); }
            catch (Exception ex) when (ex is HttpRequestException || (ex is TaskCanceledException && !ct.IsCancellationRequested))
            {
                throw new RazorpayException("Razorpay does not answer. Please try again in a minute.");
            }
            using (res)
            {
                var text = await res.Content.ReadAsStringAsync(ct);
                if (res.IsSuccessStatusCode)
                {
                    try { return JsonDocument.Parse(text); }
                    catch (JsonException) { throw new RazorpayException("Razorpay gave an answer that cannot be read."); }
                }
                throw Refusal(res.StatusCode, text);
            }
        }

        internal static RazorpayException Refusal(HttpStatusCode status, string body)
        {
            if (status == HttpStatusCode.Unauthorized) return new RazorpayException("Razorpay refused the key ID or the key secret.", wrongKeys: true);
            var reason = "";
            try
            {
                using var doc = JsonDocument.Parse(body);
                if (doc.RootElement.TryGetProperty("error", out var e) && e.ValueKind == JsonValueKind.Object) reason = Text(e, "description");
            }
            catch (JsonException) { }
            return new RazorpayException(reason.Length is > 0 and <= 200 ? "Razorpay: " + reason : $"Razorpay refused ({(int)status}).");
        }
    }
}
