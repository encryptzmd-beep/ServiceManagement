using System.Data;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>true on a development computer: Test payments then work everywhere and are recorded.</summary>
    public sealed record OnlinePaymentEnvironment(bool Development);

    /// <summary>
    /// Online payments through Razorpay and payment links (MainDB 85). The server works out every amount, opens an
    /// order at Razorpay, and records a payment only after asking Razorpay for it: from the checkout window, from the
    /// webhook or from the regular check, whichever comes first. A payment is recorded once, with its GST invoice.
    /// </summary>
    public interface IOnlinePaymentService
    {
        // the customer
        Task<ApiResponse<PayOptions>> Options();
        Task<ApiResponse<PayTenantPage>> TenantPage(int companyId);
        Task<ApiResponse<PayStart>> Start(PayStartRequest req, int userId);
        Task<ApiResponse<PayStatus>> Finish(PayFinishRequest req, int userId);
        Task<ApiResponse<PayStatus>> Status(Guid orderKey, int userId);
        Task<ApiResponse<PlatformInvoice>> Invoice(Guid orderKey, int userId);

        // a payment link, without a sign-in
        Task<ApiResponse<PayLinkPage>> OpenLink(string token);
        Task<ApiResponse<PayStart>> StartLink(string token, PayBuyer? buyer);
        Task<ApiResponse<PayStatus>> FinishLink(string token, PayFinishRequest? req);
        Task<ApiResponse<PayStatus>> LinkStatus(string token, Guid orderKey);
        Task<ApiResponse<PlatformInvoice>> LinkInvoice(string token, Guid orderKey);

        // Razorpay itself
        /// <summary>false: the signature is wrong.</summary>
        Task<bool> Webhook(string body, string? signature, string? eventId);
        /// <summary>Asks Razorpay about orders without an answer, payments not recorded and refunds.</summary>
        Task<int> Reconcile(CancellationToken ct);

        // the console
        Task<ApiResponse<OnlinePaymentPage>> List(OnlinePaymentQuery query);
        Task<ApiResponse<string>> CheckConnection();
        Task<ApiResponse<PaymentReady>> Ready();
        Task<ApiResponse<PaymentLinkForm>> LinkForm(int companyId);
        Task<ApiResponse<PaymentLinkResult>> SendLink(SendPaymentLinkRequest req, PlatformCaller caller);
        Task<ApiResponse<PaymentLinkResult>> SendLinkAgain(int linkId, PlatformCaller caller);
        Task<ApiResponse<string>> LinkUrl(int linkId);
        Task<ApiResponse<int>> CancelLink(int linkId, PlatformCaller caller);
        /// <summary>Why a tenant cannot be created with this payment; null when it can.</summary>
        Task<string?> CreateTenantProblem(CreateTenantRequest req);
        /// <summary>Records the payment or sends the link of a tenant that was just created. Never undoes the tenant.</summary>
        Task AfterTenantCreated(CreateTenantRequest req, CreateTenantResult result, PlatformCaller caller);
    }

    public class OnlinePaymentService : BaseRepository, IOnlinePaymentService
    {
        private const string NotAvailable = "Online payment is not available right now.";
        private const string LinkBad = "This payment link is not valid.";
        /// <summary>One payment is recorded at a time, so the window, the webhook and the check do not meet.</summary>
        private static readonly SemaphoreSlim Recording = new(1, 1);

        private readonly PlatformSettingsReader _settings;
        private readonly ITenantSecretProtector _protector;
        private readonly IRazorpayClient _razorpay;
        private readonly IPlatformBillingService _billing;
        private readonly IEmailService _email;
        private readonly OnlinePaymentEnvironment _env;
        private readonly ILogger<OnlinePaymentService> _logger;

        public OnlinePaymentService(MainDbHelper db, PlatformSettingsReader settings, ITenantSecretProtector protector, IRazorpayClient razorpay,
            IPlatformBillingService billing, IEmailService email, OnlinePaymentEnvironment env, ILogger<OnlinePaymentService> logger) : base(db)
        {
            _settings = settings;
            _protector = protector;
            _razorpay = razorpay;
            _billing = billing;
            _email = email;
            _env = env;
            _logger = logger;
        }

        // ── settings ──────────────

        /// <summary>Keys is null when they are not set; Mode is Off when payments are switched off.</summary>
        private sealed record Config(string Mode, RazorpayKeys? Keys, string WebhookSecret, string PublicUrl)
        {
            public bool IsTest => Keys != null && OnlinePayRules.IsTestKey(Keys.KeyId);
            public bool On => Mode != "Off" && Keys != null;
        }

        private async Task<Config> ReadConfig()
        {
            var s = await _settings.ReadAll();
            string Get(string key) => s.TryGetValue(key, out var v) ? (v ?? "").Trim() : "";
            string Secret(string key)
            {
                var stored = Get(key);
                if (stored.Length == 0) return "";
                try { return _protector.Unprotect(stored); }
                catch (Exception ex) { _logger.LogWarning("The setting {SettingKey} could not be decrypted ({ExceptionType})", key, ex.GetType().Name); return ""; }
            }
            var keyId = Get(PlatformSettingRules.RazorpayKeyId);
            var secret = Secret(PlatformSettingRules.RazorpayKeySecret);
            var mode = Get(PlatformSettingRules.RazorpayMode);
            return new Config(mode is "Test" or "Live" ? mode : "Off",
                OnlinePayRules.IsKeyId(keyId) && secret.Length > 0 ? new RazorpayKeys(keyId, secret) : null,
                Secret(PlatformSettingRules.RazorpayWebhookSecret),
                Uri.TryCreate(Get(PlatformSettingRules.PublicUrl), UriKind.Absolute, out var url) ? url.ToString().TrimEnd('/') : "https://serviceapp.encryptz.in");
        }

        private bool Open(Config c) => c.On && OnlinePayRules.OpenToCustomers(c.Mode, _env.Development);

        // ── reading ──────────────

        private async Task<PayFacts?> Facts(int companyId)
        {
            var ds = await GetDataSetAsync("sp_Pay_Facts", new[] { SqlParameterHelper.Input("@CompanyId", companyId) });
            DataTable T(int i) => ds.Tables.Count > i ? ds.Tables[i] : new DataTable();
            var company = T(0).ToList<PayCompany>().FirstOrDefault();
            return company == null ? null : new PayFacts
            {
                Company = company, Subscriptions = T(1).ToList<PaySubscription>(), Plans = T(2).ToList<PayPlan>(),
                Prices = T(3).ToList<PayPlanPrice>(), Requests = T(4).ToList<PayOpenRequest>()
            };
        }

        private async Task<PaymentOrderRow?> Order(Guid? key, string? gatewayOrderId = null)
            => (await GetListAsync<PaymentOrderRow>("sp_PaymentOrder_Get", new[]
            {
                SqlParameterHelper.Input("@OrderKey", key),
                SqlParameterHelper.Input("@GatewayOrderId", gatewayOrderId)
            })).FirstOrDefault();

        private async Task<PaymentLinkRow?> Link(int? linkId, string? token = null, bool opened = false)
            => (await GetListAsync<PaymentLinkRow>("sp_PaymentLink_Get", new[]
            {
                SqlParameterHelper.Input("@LinkId", linkId),
                SqlParameterHelper.Input("@TokenHash", token == null ? null : PlatformAuthRules.Hash(token)),
                SqlParameterHelper.Input("@Opened", opened)
            })).FirstOrDefault();

        private async Task<bool> IsAdmin(int companyId, int userId)
        {
            if (companyId <= 0 || userId <= 0) return false;
            var dt = await GetDataTableAsync("sp_Pay_IsAdmin", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId), SqlParameterHelper.Input("@UserId", userId)
            });
            return dt.Rows.Count > 0 && Convert.ToBoolean(dt.Rows[0]["IsAdmin"]);
        }

        /// <summary>Null when a payment for this tenant can be taken at all.</summary>
        private static string? Closed(PayFacts facts)
            => facts.Company.Status is "Deleting" or "Deleted" ? "This business is closed."
             : !OnlinePayRules.SellerReady(facts.Company.SellerName, facts.Company.SellerGstin, facts.Company.SellerAddress) ? NotAvailable : null;

        // ── the customer ──────────────

        public async Task<ApiResponse<PayOptions>> Options()
        {
            var c = await ReadConfig();
            var profile = Open(c) ? (await _billing.Profile()).Data : null;
            var ready = profile != null && OnlinePayRules.SellerReady(profile.SellerName, profile.SellerGstin, profile.SellerAddress);
            return ApiResponse<PayOptions>.Ok(new PayOptions { Available = ready, IsTest = ready && c.IsTest, SellerStateCode = ready ? profile!.SellerStateCode : "" });
        }

        public async Task<ApiResponse<PayTenantPage>> TenantPage(int companyId)
        {
            var c = await ReadConfig();
            var facts = await Facts(companyId);
            if (facts == null) return ApiResponse<PayTenantPage>.Fail("The business was not found.");
            var open = Open(c) && Closed(facts) == null;
            return ApiResponse<PayTenantPage>.Ok(new PayTenantPage
            {
                CompanyId = companyId, Available = open, IsTest = open && c.IsTest, SellerStateCode = facts.Company.SellerStateCode ?? "",
                Buyer = OnlinePayRules.DefaultBuyer(facts.Company), Rows = OnlinePayRules.TenantRows(facts, TimeHelper.IndianNow)
            });
        }

        public async Task<ApiResponse<PayStart>> Start(PayStartRequest req, int userId)
        {
            if (req == null || !await IsAdmin(req.CompanyId, userId)) return ApiResponse<PayStart>.Fail("Only an administrator of the business can pay for it.");
            var c = await ReadConfig();
            if (!Open(c)) return ApiResponse<PayStart>.Fail(NotAvailable);
            var facts = await Facts(req.CompanyId);
            if (facts == null) return ApiResponse<PayStart>.Fail("The business was not found.");
            // at sign-up: what was written with the business, never what the browser says now
            var picks = req.SignUp
                ? facts.Requests.Where(r => r.Source == "SignUp" && r.WantedPlanId is > 0 && r.BillingCycle != null).GroupBy(r => r.ModuleId).Select(g => g.First())
                    .Select(r => new PayPick { ModuleId = r.ModuleId, PlanId = r.WantedPlanId!.Value, BillingCycle = r.BillingCycle! }).ToList()
                : req.Items;
            var (items, problem) = OnlinePayRules.Quote(facts, picks, TimeHelper.IndianNow, byPlatform: false);
            if (problem != null) return ApiResponse<PayStart>.Fail(problem);

            var dt = await GetDataTableByQueryAsync("SELECT FullName, Email, MobileNumber FROM dbo.Users WHERE UserId = @Id", new[] { SqlParameterHelper.Input("@Id", userId) });
            string Col(string name) => dt.Rows.Count > 0 ? dt.Rows[0][name]?.ToString() ?? "" : "";
            return await Open(c, facts, items, req.Buyer, req.SignUp ? "SignUp" : "Tenant", null, userId, Col("FullName"), Col("Email"), Col("MobileNumber"));
        }

        /// <summary>The order at Razorpay and here. Nothing is written when Razorpay does not answer.</summary>
        private async Task<ApiResponse<PayStart>> Open(Config c, PayFacts facts, List<PayItem> items, PayBuyer? buyer, string source, int? linkId, int? userId,
            string name, string email, string mobile)
        {
            if (Closed(facts) is { } closed) return ApiResponse<PayStart>.Fail(closed);
            if (OnlinePayRules.BuyerProblem(buyer) is { } problem) return ApiResponse<PayStart>.Fail(problem);
            var total = OnlinePayRules.Total(items, buyer!.StateCode, facts.Company.SellerStateCode);
            var key = Guid.NewGuid();
            string gatewayOrder;
            try
            {
                gatewayOrder = await _razorpay.CreateOrderAsync(c.Keys!, OnlinePayRules.Paise(total), key.ToString("N"),
                    new Dictionary<string, string> { ["business"] = facts.Company.CompanyCode, ["source"] = source }, CancellationToken.None);
            }
            catch (RazorpayException ex)
            {
                _logger.LogWarning("Razorpay order for company {CompanyId} was not made: {Reason}", facts.Company.CompanyId, ex.Message);
                return ApiResponse<PayStart>.Fail(ex.WrongKeys ? NotAvailable : "The payment could not be started. Please try again in a minute.");
            }
            await GetDataTableAsync("sp_PaymentOrder_Create", new[]
            {
                SqlParameterHelper.Input("@OrderKey", key),
                SqlParameterHelper.Input("@CompanyId", facts.Company.CompanyId),
                SqlParameterHelper.Input("@LinkId", linkId),
                SqlParameterHelper.Input("@Source", source),
                SqlParameterHelper.Input("@ItemsJson", OnlinePayRules.Json(items)),
                SqlParameterHelper.Input("@Amount", total),
                SqlParameterHelper.Input("@BuyerName", buyer.Name.Trim()),
                SqlParameterHelper.Input("@BuyerGstin", (buyer.Gstin ?? "").Trim().ToUpperInvariant()),
                SqlParameterHelper.Input("@BuyerStateCode", buyer.StateCode),
                SqlParameterHelper.Input("@BuyerAddress", (buyer.Address ?? "").Trim()),
                SqlParameterHelper.Input("@PayerEmail", email),
                SqlParameterHelper.Input("@IsTest", c.IsTest),
                SqlParameterHelper.Input("@GatewayOrderId", gatewayOrder),
                SqlParameterHelper.Input("@UserId", userId)
            });
            return ApiResponse<PayStart>.Ok(new PayStart
            {
                OrderKey = key, KeyId = c.Keys!.KeyId, GatewayOrderId = gatewayOrder, Amount = total, Description = OnlinePayRules.Description(items),
                PayerName = name, PayerEmail = email, PayerMobile = mobile, IsTest = c.IsTest
            });
        }

        public async Task<ApiResponse<PayStatus>> Finish(PayFinishRequest req, int userId)
            => await FinishCore(req, o => o.UserId == userId && userId > 0);

        private async Task<ApiResponse<PayStatus>> FinishCore(PayFinishRequest? req, Func<PaymentOrderRow, bool> mine)
        {
            const string Waiting = "Your payment is being checked. This takes a few minutes; do not pay twice.";
            var c = await ReadConfig();
            if (req == null || c.Keys == null || !OnlinePayRules.IsCheckoutSigned(req, c.Keys.KeySecret)) return ApiResponse<PayStatus>.Fail(Waiting);
            var order = await Order(null, req.GatewayOrderId);
            if (order == null || !mine(order)) return ApiResponse<PayStatus>.Fail(Waiting);
            try { await Settle(c, await _razorpay.PaymentAsync(c.Keys, req.GatewayPaymentId, CancellationToken.None), order.GatewayOrderId); }
            catch (Exception ex)
            {
                // the money is safe: the webhook or the regular check finds it again
                _logger.LogWarning("Payment {PaymentId} was not settled at once: {Error}", req.GatewayPaymentId, ex.Message);
            }
            return await StatusOf(order.OrderKey, mine);
        }

        public Task<ApiResponse<PayStatus>> Status(Guid orderKey, int userId) => StatusOf(orderKey, o => o.UserId == userId && userId > 0);

        private async Task<ApiResponse<PayStatus>> StatusOf(Guid orderKey, Func<PaymentOrderRow, bool> mine)
        {
            var order = await Order(orderKey);
            if (order == null || !mine(order)) return ApiResponse<PayStatus>.Fail("This payment was not found.");
            if (order.PaymentState == null && await AskNow(order)) order = await Order(orderKey) ?? order;
            var items = OnlinePayRules.Items(order.ItemsJson);
            if (order.PaymentState == "Paid" && await Facts(order.CompanyId) is { } facts)
                foreach (var i in items)
                    i.PaidUntil = facts.Subscriptions.FirstOrDefault(s => s.ModuleId == i.ModuleId)?.PeriodEndsOn ?? i.PaidUntil;
            return ApiResponse<PayStatus>.Ok(new PayStatus
            {
                State = order.PaymentState ?? "Open", Amount = order.Amount, CompanyName = order.CompanyName, InvoiceNo = order.InvoiceNo, Items = items
            });
        }

        /// <summary>The window was closed, but a UPI or bank payment can still have gone through: Razorpay is asked before the customer is told it failed.</summary>
        private async Task<bool> AskNow(PaymentOrderRow order)
        {
            var c = await ReadConfig();
            if (c.Keys == null || order.IsTest != c.IsTest) return false;
            using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            try
            {
                var payments = await _razorpay.OrderPaymentsAsync(c.Keys, order.GatewayOrderId, limit.Token);
                foreach (var p in payments) await Settle(c, p, order.GatewayOrderId);
                return payments.Count > 0;
            }
            catch (Exception ex) when (ex is RazorpayException or OperationCanceledException)
            {
                _logger.LogWarning("Razorpay order {OrderId} could not be asked now: {Reason}", order.GatewayOrderId, ex.Message);
                return false;   // the webhook or the regular check finds it
            }
        }

        public Task<ApiResponse<PlatformInvoice>> Invoice(Guid orderKey, int userId) => InvoiceOf(orderKey, o => o.UserId == userId && userId > 0);

        private async Task<ApiResponse<PlatformInvoice>> InvoiceOf(Guid orderKey, Func<PaymentOrderRow, bool> mine)
        {
            var order = await Order(orderKey);
            return order is { InvoiceId: { } id } && mine(order) ? await _billing.Invoice(id, order.CompanyId) : ApiResponse<PlatformInvoice>.Fail("Invoice not found.");
        }

        // ── a payment link ──────────────

        private static bool LinkOpen(PaymentLinkRow link) => link.LinkState == "Waiting";

        public async Task<ApiResponse<PayLinkPage>> OpenLink(string token)
        {
            if (!PlatformAuthRules.IsTokenShape(token) || await Link(null, token, opened: true) is not { } link) return ApiResponse<PayLinkPage>.Fail(LinkBad);
            var c = await ReadConfig();
            var facts = await Facts(link.CompanyId);
            if (facts == null) return ApiResponse<PayLinkPage>.Fail(LinkBad);
            return ApiResponse<PayLinkPage>.Ok(new PayLinkPage
            {
                Available = c.On && Closed(facts) == null, IsTest = c.IsTest, SellerStateCode = facts.Company.SellerStateCode ?? "", LinkState = link.LinkState,
                CompanyName = link.CompanyName, AskedAt = link.CreatedAt, WorksUntil = link.ExpiresAt, Buyer = OnlinePayRules.DefaultBuyer(facts.Company),
                Items = OnlinePayRules.Redate(facts, OnlinePayRules.Items(link.ItemsJson), TimeHelper.IndianNow)
            });
        }

        public async Task<ApiResponse<PayStart>> StartLink(string token, PayBuyer? buyer)
        {
            if (!PlatformAuthRules.IsTokenShape(token) || await Link(null, token) is not { } link) return ApiResponse<PayStart>.Fail(LinkBad);
            if (!LinkOpen(link)) return ApiResponse<PayStart>.Fail(link.LinkState == "Paid" ? "This is already paid." : "This link no longer works. Ask for a new one.");
            var c = await ReadConfig();
            var facts = await Facts(link.CompanyId);
            if (!c.On || facts == null) return ApiResponse<PayStart>.Fail(NotAvailable);
            var items = OnlinePayRules.Redate(facts, OnlinePayRules.Items(link.ItemsJson), TimeHelper.IndianNow);
            return await Open(c, facts, items, buyer, "Link", link.LinkId, null, facts.Company.OwnerName ?? "", link.SentTo, "");
        }

        private async Task<Func<PaymentOrderRow, bool>> OfLink(string token)
        {
            var id = PlatformAuthRules.IsTokenShape(token) ? (await Link(null, token))?.LinkId : null;
            return o => id != null && o.LinkId == id;
        }

        public async Task<ApiResponse<PayStatus>> FinishLink(string token, PayFinishRequest? req) => await FinishCore(req, await OfLink(token));
        public async Task<ApiResponse<PayStatus>> LinkStatus(string token, Guid orderKey) => await StatusOf(orderKey, await OfLink(token));
        public async Task<ApiResponse<PlatformInvoice>> LinkInvoice(string token, Guid orderKey) => await InvoiceOf(orderKey, await OfLink(token));

        // ── Razorpay ──────────────

        public async Task<bool> Webhook(string body, string? signature, string? eventId)
        {
            var c = await ReadConfig();
            if (!OnlinePayRules.IsSigned(body, signature, c.WebhookSecret)) return false;
            if (c.Keys == null || OnlinePayRules.ReadWebhook(body) is not { } hook) return true;
            var id = eventId is { Length: > 0 and <= 60 } ? eventId : PlatformAuthRules.Hash(body)[..60];
            var seen = await GetDataTableAsync("sp_GatewayEvent_Seen", new[] { SqlParameterHelper.Input("@EventId", id) });
            if (seen.Rows.Count > 0 && Convert.ToBoolean(seen.Rows[0]["Seen"])) return true;

            // what the notice says is only a hint: the payment is read from Razorpay. An error here makes Razorpay send it again.
            var payment = await _razorpay.PaymentAsync(c.Keys, hook.PaymentId, CancellationToken.None);
            if (OnlinePayRules.IsGatewayId(payment.OrderId)) await Settle(c, payment, payment.OrderId);
            await GetDataTableAsync("sp_GatewayEvent_Save", new[]
            {
                SqlParameterHelper.Input("@EventId", id),
                SqlParameterHelper.Input("@EventType", hook.Event[..Math.Min(60, hook.Event.Length)]),
                SqlParameterHelper.Input("@GatewayOrderId", payment.OrderId),
                SqlParameterHelper.Input("@GatewayPaymentId", payment.Id)
            });
            return true;
        }

        public async Task<int> Reconcile(CancellationToken ct)
        {
            var c = await ReadConfig();
            if (c.Keys == null) return 0;
            var due = await GetDataTableAsync("sp_PaymentOrders_Due", new[] { SqlParameterHelper.Input("@IsTest", c.IsTest) });
            var done = 0;
            foreach (DataRow row in due.Rows)
            {
                ct.ThrowIfCancellationRequested();
                var orderId = row["GatewayOrderId"].ToString()!;
                try
                {
                    foreach (var p in await _razorpay.OrderPaymentsAsync(c.Keys, orderId, ct)) await Settle(c, p, orderId);
                    done++;
                }
                catch (RazorpayException ex)
                {
                    _logger.LogWarning("Razorpay order {OrderId} could not be checked: {Reason}", orderId, ex.Message);
                    if (ex.WrongKeys) break;
                }
                await GetDataTableAsync("sp_PaymentOrder_Checked", new[] { SqlParameterHelper.Input("@GatewayOrderId", orderId) });
            }
            return done;
        }

        /// <summary>One payment as Razorpay has it now: taken, kept once, and recorded with its invoice.</summary>
        private async Task Settle(Config c, RazorpayPayment p, string gatewayOrderId)
        {
            if (p.OrderId != gatewayOrderId || !OnlinePayRules.IsGatewayId(p.Id) || p.Status is not ("authorized" or "captured" or "refunded")) return;
            await Recording.WaitAsync();
            try
            {
                var order = await Order(null, gatewayOrderId);
                if (order == null) { _logger.LogWarning("Razorpay payment {PaymentId} is for an order that is not ours", p.Id); return; }
                if (order.IsTest != c.IsTest) return;
                if (p.Status == "authorized") p = await _razorpay.CaptureAsync(c.Keys!, p.Id, p.Amount, CancellationToken.None);
                if (p.Status is not ("captured" or "refunded")) return;

                var saved = await GetDataTableAsync("sp_GatewayPayment_Save", new[]
                {
                    SqlParameterHelper.Input("@GatewayPaymentId", p.Id),
                    SqlParameterHelper.Input("@GatewayOrderId", gatewayOrderId),
                    SqlParameterHelper.Input("@Amount", p.Amount / 100m),
                    SqlParameterHelper.Input("@Method", OnlinePayRules.MethodText(p.Method))
                });
                if (saved.Rows.Count == 0) return;
                var rowId = Convert.ToInt32(saved.Rows[0]["GatewayPaymentRowId"]);
                if (p.Status == "refunded")
                {
                    await GetDataTableAsync("sp_GatewayPayment_Refunded", new[] { SqlParameterHelper.Input("@GatewayPaymentId", p.Id) });
                    return;
                }
                if (saved.Rows[0]["State"].ToString() == "Received") await Record(order, p, rowId);
            }
            finally { Recording.Release(); }
        }

        private async Task Record(PaymentOrderRow order, RazorpayPayment p, int rowId)
        {
            Task Result(string state, int? paymentId, string? problem) => GetDataTableAsync("sp_GatewayPayment_Result", new[]
            {
                SqlParameterHelper.Input("@GatewayPaymentRowId", rowId),
                SqlParameterHelper.Input("@State", state),
                SqlParameterHelper.Input("@PaymentId", paymentId),
                SqlParameterHelper.Input("@Problem", problem)
            });

            if (p.Currency != "INR" || p.Amount != OnlinePayRules.Paise(order.Amount))
            {
                await Result("Received", null, $"The amount is not the one asked for ({OnlinePayRules.Rupees(order.Amount)}).");
                return;
            }
            if (order.IsTest && !OnlinePayRules.RecordsTests(_env.Development)) { await Result("Test", null, null); return; }

            ApiResponse<RecordPaymentResult> recorded;
            try
            {
                var facts = await Facts(order.CompanyId) ?? throw new InvalidOperationException("The tenant was not found.");
                var now = TimeHelper.IndianNow;
                var buyer = new PayBuyer { Name = order.BuyerName, Gstin = order.BuyerGstin, StateCode = order.BuyerStateCode, Address = order.BuyerAddress };
                recorded = await _billing.RecordGatewayPayment(OnlinePayRules.ToRecord(order.OrderKey, order.CompanyId, OnlinePayRules.Mode(p.Method), p.Id, now, buyer,
                    OnlinePayRules.Redate(facts, OnlinePayRules.Items(order.ItemsJson), now)), OnlinePayRules.Provider);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Payment {PaymentId} was received but not recorded", p.Id);
                recorded = ApiResponse<RecordPaymentResult>.Fail("The database did not take it.");
            }
            if (!recorded.Success || recorded.Data == null) { await Result("Received", null, recorded.Message); return; }
            await Result("Paid", recorded.Data.PaymentId, null);
            _logger.LogInformation("Payment {PaymentId} recorded: invoice {InvoiceNo}, company {CompanyId}", p.Id, recorded.Data.InvoiceNo, order.CompanyId);
            if (!recorded.Data.Repeated) await MailInvoice(order.PayerEmail, recorded.Data.InvoiceId);
        }

        private async Task MailInvoice(string? to, int invoiceId)
        {
            if (!OnlinePayRules.IsEmail(to)) return;
            try
            {
                if ((await _billing.Invoice(invoiceId)).Data is not { } invoice) return;
                var (subject, html) = OnlinePayRules.InvoiceMail(invoice);
                await _email.SendEmailAsync(to!, subject, html);
            }
            catch (Exception ex) { _logger.LogWarning("Invoice {InvoiceId} was not e-mailed: {Error}", invoiceId, ex.Message); }
        }

        // ── the console ──────────────

        public async Task<ApiResponse<OnlinePaymentPage>> List(OnlinePaymentQuery query)
        {
            query ??= new OnlinePaymentQuery();
            var search = (query.Search ?? "").Trim();
            var ds = await GetDataSetAsync("sp_OnlinePayments_List", new[]
            {
                SqlParameterHelper.Input("@Tab", query.Tab is "NeedsYou" or "Paid" or "NotFinished" ? query.Tab : "All"),
                SqlParameterHelper.Input("@Search", search[..Math.Min(100, search.Length)]),
                SqlParameterHelper.Input("@Skip", Math.Max(0, query.Skip)),
                SqlParameterHelper.Input("@Take", Math.Clamp(query.Take, 1, 200))
            });
            return ApiResponse<OnlinePaymentPage>.Ok(new OnlinePaymentPage
            {
                Rows = ds.Tables[0].ToList<OnlinePaymentRow>(), Counts = ds.Tables[1].ToList<OnlinePaymentCounts>().FirstOrDefault() ?? new(), Mode = (await ReadConfig()).Mode
            });
        }

        public async Task<ApiResponse<string>> CheckConnection()
        {
            var c = await ReadConfig();
            if (c.Keys == null) return ApiResponse<string>.Fail("Save the key ID and the key secret first.");
            try { await _razorpay.CheckAsync(c.Keys, CancellationToken.None); }
            catch (RazorpayException ex) { return ApiResponse<string>.Fail(ex.Message); }
            var message = $"Razorpay accepts the keys ({(c.IsTest ? "test: no real money" : "live")}).";
            return ApiResponse<string>.Ok(message, message);
        }

        public async Task<ApiResponse<PaymentReady>> Ready()
        {
            var p = (await _billing.Profile()).Data;
            return ApiResponse<PaymentReady>.Ok(new PaymentReady
            {
                Seller = p != null && OnlinePayRules.SellerReady(p.SellerName, p.SellerGstin, p.SellerAddress), SellerStateCode = p?.SellerStateCode ?? "", Links = (await ReadConfig()).On
            });
        }

        private static string? LinkProblem(Config c, PayFacts facts)
            => !c.On ? "Online payments are off. Switch them on under Settings, or record the payment by hand."
             : !OnlinePayRules.SellerReady(facts.Company.SellerName, facts.Company.SellerGstin, facts.Company.SellerAddress) ? "Fill in the seller details (name, GSTIN, address) first."
             : Closed(facts);

        public async Task<ApiResponse<PaymentLinkForm>> LinkForm(int companyId)
        {
            var facts = await Facts(companyId);
            if (facts == null) return ApiResponse<PaymentLinkForm>.Fail("Tenant not found.");
            var now = TimeHelper.IndianNow;
            return ApiResponse<PaymentLinkForm>.Ok(new PaymentLinkForm
            {
                CompanyName = facts.Company.CompanyName, Email = facts.Company.OwnerEmail ?? "", SellerStateCode = facts.Company.SellerStateCode ?? "",
                BuyerStateCode = OnlinePayRules.DefaultBuyer(facts.Company).StateCode, Problem = LinkProblem(await ReadConfig(), facts) ?? "",
                Rows = facts.Requests.Where(r => r.WantedPlanId is > 0).GroupBy(r => r.ModuleId).Select(g => g.First()).Select(r =>
                {
                    var cycles = OnlinePayRules.AllCycles(facts, r.ModuleId, r.WantedPlanId!.Value, now);
                    var plan = facts.Plans.FirstOrDefault(p => p.PlanId == r.WantedPlanId);
                    return new PaymentLinkFormRow
                    {
                        ModuleId = r.ModuleId, PlanId = r.WantedPlanId.Value, ModuleName = plan?.ModuleName ?? "", PlanName = plan?.PlanName ?? "", Cycles = cycles,
                        Chosen = cycles.FirstOrDefault(i => i.BillingCycle == r.BillingCycle)?.BillingCycle ?? cycles.FirstOrDefault()?.BillingCycle ?? ""
                    };
                }).Where(r => r.PlanName.Length > 0).ToList()
            });
        }

        public async Task<ApiResponse<PaymentLinkResult>> SendLink(SendPaymentLinkRequest req, PlatformCaller caller)
        {
            var email = (req?.Email ?? "").Trim();
            if (!OnlinePayRules.IsEmail(email)) return ApiResponse<PaymentLinkResult>.Fail("Give the e-mail the payment link goes to.");
            var facts = await Facts(req!.CompanyId);
            if (facts == null) return ApiResponse<PaymentLinkResult>.Fail("Tenant not found.");
            var c = await ReadConfig();
            if (LinkProblem(c, facts) is { } off) return ApiResponse<PaymentLinkResult>.Fail(off);
            var (items, problem) = OnlinePayRules.Quote(facts, req.Items, TimeHelper.IndianNow, byPlatform: true);
            if (problem != null) return ApiResponse<PaymentLinkResult>.Fail(problem);

            var token = PlatformAuthRules.NewToken();
            var dt = await GetDataTableAsync("sp_PaymentLink_Create", new[]
            {
                SqlParameterHelper.Input("@CompanyId", req.CompanyId),
                SqlParameterHelper.Input("@ItemsJson", OnlinePayRules.Json(items)),
                SqlParameterHelper.Input("@SentTo", email),
                SqlParameterHelper.Input("@TokenHash", PlatformAuthRules.Hash(token)),
                SqlParameterHelper.Input("@TokenEnc", _protector.Protect(token)),
                SqlParameterHelper.Input("@Days", OnlinePayRules.LinkDays),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return await MailLink(c, facts, items, email, new PaymentLinkResult
            {
                LinkId = Convert.ToInt32(dt.Rows[0]["LinkId"]), ExpiresAt = Convert.ToDateTime(dt.Rows[0]["ExpiresAt"]), Url = $"{c.PublicUrl}/pay/{token}"
            });
        }

        public async Task<ApiResponse<PaymentLinkResult>> SendLinkAgain(int linkId, PlatformCaller caller)
        {
            if (await Link(linkId) is not { } link) return ApiResponse<PaymentLinkResult>.Fail("This link was not found.");
            var items = OnlinePayRules.Items(link.ItemsJson);
            // an expired link is replaced by a new one for the same plans
            if (link.LinkState == "Expired")
                return await SendLink(new SendPaymentLinkRequest
                {
                    CompanyId = link.CompanyId, Email = link.SentTo,
                    Items = items.Select(i => new PayPick { ModuleId = i.ModuleId, PlanId = i.PlanId, BillingCycle = i.BillingCycle }).ToList()
                }, caller);
            if (!LinkOpen(link)) return ApiResponse<PaymentLinkResult>.Fail("This link is already paid or cancelled.");
            var facts = await Facts(link.CompanyId);
            if (facts == null) return ApiResponse<PaymentLinkResult>.Fail("Tenant not found.");
            var c = await ReadConfig();
            if (LinkProblem(c, facts) is { } off) return ApiResponse<PaymentLinkResult>.Fail(off);
            return await MailLink(c, facts, OnlinePayRules.Redate(facts, items, TimeHelper.IndianNow), link.SentTo, new PaymentLinkResult
            {
                LinkId = link.LinkId, ExpiresAt = link.ExpiresAt, Url = $"{c.PublicUrl}/pay/{_protector.Unprotect(link.TokenEnc)}"
            });
        }

        private async Task<ApiResponse<PaymentLinkResult>> MailLink(Config c, PayFacts facts, List<PayItem> items, string email, PaymentLinkResult result)
        {
            var total = OnlinePayRules.Total(items, OnlinePayRules.DefaultBuyer(facts.Company).StateCode, facts.Company.SellerStateCode);
            var (subject, html) = OnlinePayRules.LinkMail(facts.Company.CompanyName, items, total, result.ExpiresAt, result.Url);
            try { await _email.SendEmailAsync(email, subject, html); result.Sent = true; }
            catch (Exception ex)
            {
                _logger.LogError(ex, "The payment link {LinkId} could not be e-mailed", result.LinkId);
                result.Problem = "The link is ready but the e-mail could not be sent. Copy the link and send it yourself.";
            }
            return ApiResponse<PaymentLinkResult>.Ok(result, result.Sent ? $"Payment link sent to {email}." : result.Problem);
        }

        public async Task<ApiResponse<string>> LinkUrl(int linkId)
        {
            if (await Link(linkId) is not { } link || !LinkOpen(link)) return ApiResponse<string>.Fail("This link no longer works.");
            return ApiResponse<string>.Ok($"{(await ReadConfig()).PublicUrl}/pay/{_protector.Unprotect(link.TokenEnc)}");
        }

        public async Task<ApiResponse<int>> CancelLink(int linkId, PlatformCaller caller)
        {
            var dt = await GetDataTableAsync("sp_PaymentLink_Cancel", new[]
            {
                SqlParameterHelper.Input("@LinkId", linkId),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            var message = dt.Rows[0]["Message"]?.ToString() ?? "";
            return Convert.ToInt32(dt.Rows[0]["Success"]) == 1 ? ApiResponse<int>.Ok(linkId, message) : ApiResponse<int>.Fail(message);
        }

        // ── Create tenant ──────────────

        public async Task<string?> CreateTenantProblem(CreateTenantRequest req)
        {
            if (OnlinePayRules.CreateTenantProblem(req, TimeHelper.IndianNow) is { } problem) return problem;
            if (req?.Payment is not { Way: "Received" or "Link" } p) return null;
            var profile = (await _billing.Profile()).Data;
            if (profile == null || !OnlinePayRules.SellerReady(profile.SellerName, profile.SellerGstin, profile.SellerAddress))
                return "Fill in the seller details (name, GSTIN, address) first: every payment makes a GST invoice.";
            return p.Way == "Link" && !(await ReadConfig()).On ? "Online payments are off. Choose another way, or switch them on under Settings." : null;
        }

        public async Task AfterTenantCreated(CreateTenantRequest req, CreateTenantResult result, PlatformCaller caller)
        {
            if (req.Payment is not { } p) return;
            var picks = req.Products.Where(x => x.Mode == "Trial" && OnlinePayRules.Cycles.Contains(x.BillingCycle ?? ""))
                .Select(x => new PayPick { ModuleId = x.ModuleId, PlanId = x.PlanId, BillingCycle = x.BillingCycle! }).ToList();
            if (picks.Count == 0) return;
            try
            {
                var facts = await Facts(result.CompanyId) ?? throw new InvalidOperationException("The tenant was not found.");
                var now = TimeHelper.IndianNow;
                var (items, problem) = OnlinePayRules.Quote(facts, picks, now, byPlatform: true);
                if (problem != null) { if (p.Way != "None") result.PaymentProblem = problem; return; }
                if (p.Way == "Received")
                {
                    var paid = await _billing.RecordPayment(OnlinePayRules.ToRecord(p.RequestKey, result.CompanyId, p.Mode, p.Reference?.Trim(), p.PaidOn!.Value, p.Buyer,
                        OnlinePayRules.Redate(facts, items, now), "Received when the tenant was created."), caller);
                    if (paid is { Success: true, Data: { } d }) { result.InvoiceId = d.InvoiceId; result.InvoiceNo = d.InvoiceNo; return; }
                    result.PaymentProblem = paid.Message;
                }
                // not paid yet: followed up under Upgrade requests, like a sign-up
                await GetDataTableAsync("sp_UpgradeRequest_FromPlatform", new[]
                {
                    SqlParameterHelper.Input("@CompanyId", result.CompanyId), SqlParameterHelper.Input("@ItemsJson", OnlinePayRules.Json(items))
                });
                if (p.Way != "Link") return;
                var sent = await SendLink(new SendPaymentLinkRequest { CompanyId = result.CompanyId, Items = picks, Email = p.Email }, caller);
                result.PaymentLink = sent.Data?.Url ?? "";
                result.PaymentLinkSent = sent.Data?.Sent == true;
                result.PaymentProblem = sent.Data?.Problem ?? sent.Message;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "The payment step of new tenant {CompanyId} failed", result.CompanyId);
                result.PaymentProblem = "The tenant is created, but its payment step failed. Go on under Upgrade requests.";
            }
        }
    }
}
