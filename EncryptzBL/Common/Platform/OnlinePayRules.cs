using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Platform
{
    /// <summary>
    /// The rules of online payments (MainDB 85): what a payment costs and covers, who may pay for what,
    /// the signatures of Razorpay and the settings. No database and no network, so every rule is tested.
    /// </summary>
    public static partial class OnlinePayRules
    {
        public const string Provider = "Razorpay";
        public const int LinkDays = 7;
        /// <summary>A running paid period can be paid for again by the tenant in its last days only.</summary>
        public const int RenewDays = 30;

        public static readonly string[] Cycles = { "Monthly", "Quarterly", "HalfYearly", "Yearly" };
        private static readonly JsonSerializerOptions Camel = new(JsonSerializerDefaults.Web);

        [GeneratedRegex(@"^rzp_(test|live)_[A-Za-z0-9]{6,40}\z")] private static partial Regex KeyIdPattern();
        [GeneratedRegex(@"^[^\s@<>""]+@[^\s@<>""]+\.[^\s@<>""]+\z")] private static partial Regex EmailPattern();
        [GeneratedRegex(@"^(order|pay)_[A-Za-z0-9]{4,32}\z")] private static partial Regex GatewayIdPattern();

        public static bool IsKeyId(string? value) => value != null && KeyIdPattern().IsMatch(value);
        public static bool IsTestKey(string keyId) => keyId.StartsWith("rzp_test_", StringComparison.Ordinal);
        public static bool IsGatewayId(string? value) => value != null && GatewayIdPattern().IsMatch(value);
        public static bool IsEmail(string? value) => value is { Length: > 3 and <= 256 } && EmailPattern().IsMatch(value);

        /// <summary>
        /// May customers pay on their own? Live: yes. Test takes no real money, so on a live server anyone could
        /// get a plan with a test card: there it works for payment links only, and records nothing.
        /// </summary>
        public static bool OpenToCustomers(string mode, bool development) => mode == "Live" || (mode == "Test" && development);

        /// <summary>Is a test payment recorded as if it were real? Only on a development computer.</summary>
        public static bool RecordsTests(bool development) => development;

        // ── settings ──────────────

        /// <summary>Why a Razorpay setting cannot be saved now; null when it can. <paramref name="stored"/> holds the saved settings (secrets: any text when set).</summary>
        public static string? SettingProblem(string key, string value, IReadOnlyDictionary<string, string> stored, bool sellerReady)
        {
            string Saved(string k) => stored.TryGetValue(k, out var v) ? v ?? "" : "";
            if (key == PlatformSettingRules.RazorpayMode)
            {
                if (value == "Off") return null;
                if (!sellerReady) return "Fill in the seller details (name, GSTIN, address) first: every payment makes a GST invoice.";
                var keyId = Saved(PlatformSettingRules.RazorpayKeyId);
                if (keyId.Length == 0 || Saved(PlatformSettingRules.RazorpayKeySecret).Length == 0) return "Save the key ID and the key secret first.";
                if (IsTestKey(keyId) != (value == "Test"))
                    return value == "Live" ? "This is a test key. Live needs the live key of Razorpay (rzp_live_...)." : "This is a live key. Test needs the test key of Razorpay (rzp_test_...).";
                if (value == "Live" && Saved(PlatformSettingRules.RazorpayWebhookSecret).Length == 0)
                    return "Save the webhook secret first: without it a payment can be missed when the customer closes the page.";
                return null;
            }
            var mode = Saved(PlatformSettingRules.RazorpayMode);
            if (mode is "" or "Off") return null;
            return key switch
            {
                PlatformSettingRules.RazorpayKeyId when value.Length == 0 || IsTestKey(value) != (mode == "Test") => "Switch online payments off first, then change the key.",
                PlatformSettingRules.RazorpayKeySecret when value.Length == 0 => "Switch online payments off first, then clear the secret.",
                PlatformSettingRules.RazorpayWebhookSecret when value.Length == 0 && mode == "Live" => "Switch online payments off first, then clear the secret.",
                _ => null
            };
        }

        public static bool SellerReady(string? name, string? gstin, string? address)
            => !string.IsNullOrWhiteSpace(name) && (gstin ?? "").Trim().Length == 15 && !string.IsNullOrWhiteSpace(address);

        // ── what is paid ──────────────

        /// <summary>
        /// The period a payment covers. Free days are kept: the period starts the day after a running trial, and the
        /// day after the paid period when the same plan is renewed early. Otherwise it starts today.
        /// </summary>
        public static (DateTime From, DateTime Until, DateTime? FreeUntil) Period(PaySubscription? sub, int planId, string cycle, DateTime today)
        {
            today = today.Date;
            DateTime? free = sub is { State: "Trial", TrialEndsOn: { } t } && t.Date >= today ? t.Date : null;
            var from = free?.AddDays(1)
                       ?? (sub is { State: "Active", PeriodEndsOn: { } p } && sub.PlanId == planId && p.Date >= today ? p.Date.AddDays(1) : today);
            return (from, BillingRules.PeriodEnd(from, cycle, 1), free);
        }

        /// <summary>The price on a day: the latest that has started and not ended.</summary>
        public static PayPlanPrice? PriceOn(IEnumerable<PayPlanPrice> prices, int planId, string cycle, DateTime day)
            => prices.Where(p => p.PlanId == planId && p.BillingCycle == cycle && p.EffectiveFrom.Date <= day.Date && (p.EffectiveTo == null || p.EffectiveTo.Value.Date >= day.Date))
                     .OrderByDescending(p => p.EffectiveFrom).ThenByDescending(p => p.PlanPriceId).FirstOrDefault();

        /// <summary>One period of a plan with its price, or null when it is not sold. The price shown when the plan was asked for is kept.</summary>
        public static PayItem? Item(PayFacts facts, PayPick pick, DateTime today)
        {
            var plan = facts.Plans.FirstOrDefault(p => p.PlanId == pick.PlanId && p.ModuleId == pick.ModuleId);
            if (plan == null || !Cycles.Contains(pick.BillingCycle)) return null;
            var sub = facts.Subscriptions.FirstOrDefault(s => s.ModuleId == pick.ModuleId);
            var (from, until, free) = Period(sub, plan.PlanId, pick.BillingCycle, today);
            var asked = facts.Requests.FirstOrDefault(r => r.ModuleId == plan.ModuleId && r.WantedPlanId == plan.PlanId && r.BillingCycle == pick.BillingCycle && r.Price is > 0);
            var listed = asked == null ? PriceOn(facts.Prices, plan.PlanId, pick.BillingCycle, from) : null;
            var price = asked?.Price ?? listed?.Price ?? 0;
            if (price <= 0) return null;
            return new PayItem
            {
                ModuleId = plan.ModuleId, ModuleName = plan.ModuleName, PlanId = plan.PlanId, PlanName = plan.PlanName, BillingCycle = pick.BillingCycle,
                Price = price, GstPercent = asked?.GstPercent ?? listed?.GstPercent ?? 18, FreeUntil = free, PaidFrom = from, PaidUntil = until
            };
        }

        /// <summary>The lines of a payment, or why it cannot be made. A customer pays for plans on sale; a platform user may charge any active plan.</summary>
        public static (List<PayItem> Items, string? Problem) Quote(PayFacts facts, IReadOnlyCollection<PayPick>? picks, DateTime today, bool byPlatform)
        {
            var none = new List<PayItem>();
            if (picks == null || picks.Count == 0) return (none, "There is nothing to pay.");
            if (picks.Count > 20 || picks.Select(p => p.ModuleId).Distinct().Count() != picks.Count) return (none, "Each application once.");
            var items = new List<PayItem>();
            foreach (var pick in picks)
            {
                var plan = facts.Plans.FirstOrDefault(p => p.PlanId == pick.PlanId && p.ModuleId == pick.ModuleId);
                var sub = facts.Subscriptions.FirstOrDefault(s => s.ModuleId == pick.ModuleId);
                if (plan == null || sub == null || (!byPlatform && !plan.IsPublic && sub.PlanId != plan.PlanId))
                    return (none, "This plan cannot be paid for. Open the page again.");
                if (!byPlatform && sub is { State: "Active", PeriodEndsOn: { } end } && end.Date >= today.Date)
                {
                    if (sub.PlanId != plan.PlanId) return (none, $"{sub.ModuleName} {sub.PlanName} is paid until {Day(end)}. Ask for the change instead.");
                    if (end.Date > today.Date.AddDays(RenewDays)) return (none, $"{sub.ModuleName} {sub.PlanName} is already paid until {Day(end)}.");
                }
                if (Item(facts, pick, today) is not { } item) return (none, $"{plan.ModuleName} {plan.PlanName} has no price for this billing. Choose another.");
                items.Add(item);
            }
            return (items, null);
        }

        /// <summary>Every billing cycle a plan is sold in, with its price and period.</summary>
        public static List<PayItem> AllCycles(PayFacts facts, int moduleId, int planId, DateTime today)
            => Cycles.Select(c => Item(facts, new PayPick { ModuleId = moduleId, PlanId = planId, BillingCycle = c }, today)).OfType<PayItem>().ToList();

        /// <summary>The applications of the Subscription tab: what can be paid now and the plans to choose from.</summary>
        public static List<PayTenantRow> TenantRows(PayFacts facts, DateTime today) => facts.Subscriptions.Select(s =>
        {
            var ends = s.State switch { "Trial" => s.TrialEndsOn, "Active" => s.PeriodEndsOn, "Grace" => s.GraceEndsOn, _ => null };
            var running = s.State == "Active" && s.PeriodEndsOn is { } p && p.Date >= today.Date;
            PayItem? due = null;
            if (!s.IsFree && (!running || s.PeriodEndsOn!.Value.Date <= today.Date.AddDays(RenewDays)))
            {
                var all = AllCycles(facts, s.ModuleId, s.PlanId, today);
                var asked = facts.Requests.FirstOrDefault(r => r.ModuleId == s.ModuleId && r.WantedPlanId == s.PlanId && r.BillingCycle != null)?.BillingCycle;
                due = all.FirstOrDefault(i => i.BillingCycle == (s.BillingCycle ?? asked)) ?? all.FirstOrDefault();
            }
            return new PayTenantRow
            {
                ModuleId = s.ModuleId, ModuleKey = s.ModuleKey, ModuleName = s.ModuleName, PlanId = s.PlanId, PlanName = s.PlanName, State = s.State,
                BillingCycle = s.BillingCycle, EndsOn = ends, Due = due,
                FreePlanOn = !facts.Company.Enforced || ends == null ? null
                    : s.State == "Grace" ? ends.Value.Date.AddDays(1) : ends.Value.Date.AddDays(1 + Math.Max(0, s.GraceDays)),
                Plans = running ? new() : facts.Plans.Where(pl => pl.ModuleId == s.ModuleId && pl.IsPublic)
                    .Select(pl => new PayPlanOption { PlanId = pl.PlanId, PlanName = pl.PlanName, IncludedUsers = pl.IncludedUsers, Cycles = AllCycles(facts, s.ModuleId, pl.PlanId, today) })
                    .Where(o => o.Cycles.Count > 0).ToList()
            };
        }).ToList();

        /// <summary>The same items with the period they cover now: a link opened days later still starts after the free days.</summary>
        public static List<PayItem> Redate(PayFacts facts, IEnumerable<PayItem> items, DateTime today) => items.Select(i =>
        {
            var (from, until, free) = Period(facts.Subscriptions.FirstOrDefault(s => s.ModuleId == i.ModuleId), i.PlanId, i.BillingCycle, today);
            i.PaidFrom = from; i.PaidUntil = until; i.FreeUntil = free;
            return i;
        }).ToList();

        /// <summary>The whole amount with GST, as the invoice will have it: each line rounded on its own.</summary>
        public static decimal Total(IEnumerable<PayItem> items, string buyerState, string? sellerState) => items.Sum(i =>
        {
            var (c, s, g) = BillingRules.Gst(i.Price, i.GstPercent, buyerState != (sellerState ?? ""));
            return i.Price + c + s + g;
        });

        public static long Paise(decimal amount) => (long)decimal.Round(amount * 100, 0, MidpointRounding.AwayFromZero);

        public static string? BuyerProblem(PayBuyer? b)
        {
            var name = (b?.Name ?? "").Trim();
            if (name.Length is 0 or > 200) return "Give the name on the bill (up to 200 characters).";
            if (!BillingRules.IsStateCode(b!.StateCode)) return "Choose the state.";
            var gstin = (b.Gstin ?? "").Trim().ToUpperInvariant();
            if (gstin.Length > 0 && !BillingRules.IsGstin(gstin)) return "The GSTIN is not valid.";
            if (gstin.Length > 0 && gstin[..2] != b.StateCode) return "The GSTIN does not belong to the chosen state.";
            if ((b.Address ?? "").Trim().Length > 400) return "The address is up to 400 characters.";
            return null;
        }

        /// <summary>Who was billed last time; else the business with its address, in the seller's state.</summary>
        public static PayBuyer DefaultBuyer(PayCompany c) => new()
        {
            Name = string.IsNullOrWhiteSpace(c.BillingName) ? c.CompanyName : c.BillingName,
            Gstin = c.BillingGstin ?? "",
            StateCode = !string.IsNullOrWhiteSpace(c.BillingStateCode) ? c.BillingStateCode : c.SellerStateCode ?? "",
            Address = !string.IsNullOrWhiteSpace(c.BillingAddress) ? c.BillingAddress
                : string.Join(", ", new[] { c.Address, c.City }.Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x!.Trim()))
        };

        // ── recording ──────────────

        /// <summary>The payment as the billing records it, with its GST invoice. The order's key makes it recorded once.</summary>
        public static RecordPlatformPaymentRequest ToRecord(Guid key, int companyId, string mode, string? reference, DateTime paidOn, PayBuyer buyer,
            IEnumerable<PayItem> items, string? notes = null) => new()
        {
            RequestKey = key, CompanyId = companyId, Mode = mode, Reference = reference, PaidOn = paidOn.Date, Notes = notes,
            BuyerName = buyer.Name, BuyerGstin = buyer.Gstin, BuyerStateCode = buyer.StateCode, BuyerAddress = buyer.Address,
            Lines = items.Select(i => new RecordPaymentLine
            {
                Kind = "Plan", ModuleId = i.ModuleId, PlanId = i.PlanId, BillingCycle = i.BillingCycle, Periods = 1, FromDate = i.PaidFrom, ToDate = i.PaidUntil,
                Description = $"{i.ModuleName} {i.PlanName} plan (1 × {CycleText(i.BillingCycle)}, {i.PaidFrom:yyyy-MM-dd} to {i.PaidUntil:yyyy-MM-dd})",
                Taxable = i.Price, GstPercent = i.GstPercent
            }).ToList()
        };

        /// <summary>Razorpay's method as one of the payment modes of the billing.</summary>
        public static string Mode(string? method) => method switch { "upi" => "UPI", "card" or "emi" => "Card", "netbanking" => "BankTransfer", _ => "Other" };

        /// <summary>The same, as the console shows it.</summary>
        public static string MethodText(string? method) => method switch
        {
            "upi" => "UPI", "card" => "Card", "netbanking" => "Net banking", "wallet" => "Wallet", "emi" => "EMI", "paylater" => "Pay later", _ => "Other"
        };

        // ── Create tenant ──────────────

        /// <summary>The check of the payment step of Create tenant; null when fine (or when nothing was sent, as before).</summary>
        public static string? CreateTenantProblem(CreateTenantRequest? r, DateTime today)
        {
            var p = r?.Payment;
            if (p == null || p.Way == "None") return null;
            if (p.Way is not ("Received" or "Link")) return "Choose how it is paid.";
            var paid = (r!.Products ?? new()).Where(x => x.Mode == "Trial").ToList();
            if (paid.Count == 0) return "A payment needs a paid plan.";
            if (paid.Any(x => !Cycles.Contains(x.BillingCycle ?? ""))) return "Choose the billing of each paid plan.";
            if (p.Way == "Link") return IsEmail((p.Email ?? "").Trim()) ? null : "Give the e-mail the payment link goes to.";
            if (p.RequestKey == Guid.Empty) return "Open the form again.";
            if (!BillingRules.PaymentModes.Contains(p.Mode ?? "")) return "Choose how it was paid.";
            if (p.PaidOn == null || p.PaidOn.Value.Date > today.Date) return "The payment date cannot be in the future.";
            var reference = (p.Reference ?? "").Trim();
            if (reference.Length == 0 && p.Mode != "Cash") return "Give the reference (UTR, cheque number).";
            if (reference.Length > 100) return "The reference is up to 100 characters.";
            return BuyerProblem(p.Buyer);
        }

        // ── signatures ──────────────

        public static string Sign(string text, string secret) => Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(text)));

        /// <summary>Same text, compared in constant time. An empty secret never matches.</summary>
        public static bool IsSigned(string text, string? signature, string? secret)
            => !string.IsNullOrEmpty(secret) && signature is { Length: 64 }
               && CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(Sign(text, secret)), Encoding.ASCII.GetBytes(signature.ToLowerInvariant()));

        /// <summary>What the checkout window hands back: signed order id and payment id.</summary>
        public static bool IsCheckoutSigned(PayFinishRequest f, string secret)
            => IsGatewayId(f.GatewayOrderId) && IsGatewayId(f.GatewayPaymentId) && IsSigned(f.GatewayOrderId + "|" + f.GatewayPaymentId, f.Signature, secret);

        /// <summary>The event, order and payment of a webhook; null when it is about something else.</summary>
        public static (string Event, string? OrderId, string PaymentId)? ReadWebhook(string body)
        {
            try
            {
                using var doc = JsonDocument.Parse(body);
                var root = doc.RootElement;
                var name = root.GetProperty("event").GetString() ?? "";
                var payload = root.GetProperty("payload");
                string? order = null, payment = null;
                if (payload.TryGetProperty("payment", out var p) && p.TryGetProperty("entity", out var e))
                {
                    payment = e.TryGetProperty("id", out var id) ? id.GetString() : null;
                    order = e.TryGetProperty("order_id", out var o) ? o.GetString() : null;
                }
                if (payment == null && payload.TryGetProperty("refund", out var r) && r.TryGetProperty("entity", out var re))
                    payment = re.TryGetProperty("payment_id", out var pid) ? pid.GetString() : null;
                return IsGatewayId(payment) ? (name, IsGatewayId(order) ? order : null, payment!) : null;
            }
            catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException) { return null; }
        }

        // ── words ──────────────

        public static string Json(IEnumerable<PayItem> items) => JsonSerializer.Serialize(items, Camel);
        public static List<PayItem> Items(string? json)
            => string.IsNullOrWhiteSpace(json) ? new() : JsonSerializer.Deserialize<List<PayItem>>(json, Camel) ?? new();

        public static string CycleText(string cycle) => cycle == "HalfYearly" ? "half-yearly" : cycle.ToLowerInvariant();
        public static string Day(DateTime d) => d.ToString("d MMM yyyy", CultureInfo.InvariantCulture);
        public static string Rupees(decimal amount) => "₹" + amount.ToString("#,##0.00", IndianNumbers);
        private static readonly NumberFormatInfo IndianNumbers = new() { NumberGroupSizes = new[] { 3, 2 }, NumberGroupSeparator = ",", NumberDecimalSeparator = "." };
        public static string ItemText(PayItem i) => $"{i.ModuleName} {i.PlanName}, {CycleText(i.BillingCycle)}";
        /// <summary>"CRM Basic, monthly" or "CRM Basic, monthly and 2 more".</summary>
        public static string Description(IReadOnlyList<PayItem> items)
            => items.Count == 0 ? "" : items.Count == 1 ? ItemText(items[0]) : $"{ItemText(items[0])} and {items.Count - 1} more";

        public static string PeriodText(PayItem i)
            => i.FreeUntil is { } f ? $"Free until {Day(f)}, then paid until {Day(i.PaidUntil!.Value)}" : $"{Day(i.PaidFrom!.Value)} to {Day(i.PaidUntil!.Value)}";

        // ── e-mails ──────────────

        private static string E(string? text) => WebUtility.HtmlEncode(text ?? "");
        private static string Button(string url, string text)
            => $"<p><a href='{E(url)}' style='display:inline-block;padding:10px 18px;background:#1b4a7a;color:#ffffff;border-radius:6px;text-decoration:none;'>{E(text)}</a></p>";

        public static (string Subject, string Html) LinkMail(string companyName, IEnumerable<PayItem> items, decimal total, DateTime worksUntil, string url) => (
            $"Payment for {companyName}: {Rupees(total)}",
            $"<p>Hello,</p><p>Encryptz asks for this payment for <strong>{E(companyName)}</strong>:</p><ul>"
            + string.Concat(items.Select(i => $"<li>{E(ItemText(i))}: {Rupees(i.Price)} + GST<br/><small>{E(PeriodText(i))}</small></li>"))
            + $"</ul><p>To pay: <strong>{Rupees(total)}</strong> with GST.</p>" + Button(url, "See and pay")
            + $"<p>No sign-in is needed. The link works until {Day(worksUntil)}. You pay by UPI, card or net banking on Razorpay's own page.</p>"
            + "<p>Did you not expect this? Then do not pay, and tell us.</p><p>Regards,<br/>Encryptz</p>");

        public static (string Subject, string Html) InvoiceMail(PlatformInvoice v)
        {
            string Cell(string text, bool right = false) => $"<td style='padding:6px 8px;border-bottom:1px solid #dce3ec;{(right ? "text-align:right;" : "")}'>{text}</td>";
            string Row(string name, decimal amount, bool bold = false)
                => $"<tr>{Cell(bold ? $"<strong>{name}</strong>" : name)}{Cell(bold ? $"<strong>{Rupees(amount)}</strong>" : Rupees(amount), true)}</tr>";
            string Party(string name, string? gstin, string state, string? address)
                => $"<strong>{E(name)}</strong><br/>{E(address)}<br/>{(string.IsNullOrWhiteSpace(gstin) ? "" : $"GSTIN {E(gstin)}<br/>")}{E(BillingRules.States.TryGetValue(state, out var s) ? s : state)} ({E(state)})";
            return ($"Payment received: invoice {v.InvoiceNo}",
                $"<p>Hello,</p><p>We received {Rupees(v.Total)}. Thank you. This is your tax invoice.</p>"
                + $"<p><strong>Tax invoice {E(v.InvoiceNo)}</strong>, {Day(v.InvoiceDate)}<br/>Paid: {E(v.Reference)}</p>"
                + $"<table style='border-collapse:collapse;width:100%;max-width:640px'><tr>{Cell("From<br/>" + Party(v.SellerName, v.SellerGstin, v.SellerStateCode, v.SellerAddress))}{Cell("Bill to<br/>" + Party(v.BuyerName, v.BuyerGstin, v.BuyerStateCode, v.BuyerAddress))}</tr></table>"
                + "<table style='border-collapse:collapse;width:100%;max-width:640px'>"
                + string.Concat(v.Lines.Select(l => $"<tr>{Cell($"{E(l.Description)}<br/><small>SAC {E(l.SacCode)}, GST {l.GstPercent:0.##}%</small>")}{Cell(Rupees(l.Taxable), true)}</tr>"))
                + (v.IsInterState ? Row("IGST", v.Igst) : Row("CGST", v.Cgst) + Row("SGST", v.Sgst)) + Row("Total", v.Total, true) + "</table>"
                + "<p>You can also print it under Subscription in your account.</p><p>Regards,<br/>Encryptz</p>");
        }
    }
}
