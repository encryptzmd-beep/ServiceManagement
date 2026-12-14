namespace EncryptzBL.DTO_s
{
    // ── Online payments and payment links (MainDB 85_Online_Payments.sql) ──────────────────────

    /// <summary>The tenant, its owner and the seller, as a payment needs them (sp_Pay_Facts, 1).</summary>
    public class PayCompany
    {
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        public string Status { get; set; } = "";
        public bool IsActive { get; set; }
        public string BillingState { get; set; } = "";
        public string? BillingName { get; set; }
        public string? BillingGstin { get; set; }
        public string? BillingStateCode { get; set; }
        public string? BillingAddress { get; set; }
        public string? Address { get; set; }
        public string? City { get; set; }
        public string? OwnerEmail { get; set; }
        public string? OwnerName { get; set; }
        public bool Enforced { get; set; }
        public string? SellerName { get; set; }
        public string? SellerGstin { get; set; }
        public string? SellerStateCode { get; set; }
        public string? SellerAddress { get; set; }
    }

    public class PaySubscription
    {
        public int ModuleId { get; set; }
        public string ModuleKey { get; set; } = "";
        public string ModuleName { get; set; } = "";
        public int PlanId { get; set; }
        public string PlanName { get; set; } = "";
        public bool IsFree { get; set; }
        /// <summary>Trial, Active, Grace or Free.</summary>
        public string State { get; set; } = "";
        public string? BillingCycle { get; set; }
        public DateTime? TrialEndsOn { get; set; }
        public DateTime? PeriodEndsOn { get; set; }
        public DateTime? GraceEndsOn { get; set; }
        public int GraceDays { get; set; }
    }

    public class PayPlan
    {
        public int PlanId { get; set; }
        public int ModuleId { get; set; }
        public string ModuleName { get; set; } = "";
        public string PlanName { get; set; } = "";
        public bool IsPublic { get; set; }
        public int IncludedUsers { get; set; }
    }

    public class PayPlanPrice
    {
        public int PlanPriceId { get; set; }
        public int PlanId { get; set; }
        public string BillingCycle { get; set; } = "";
        public decimal Price { get; set; }
        public decimal GstPercent { get; set; }
        public DateTime EffectiveFrom { get; set; }
        public DateTime? EffectiveTo { get; set; }
    }

    public class PayOpenRequest
    {
        public int UpgradeRequestId { get; set; }
        public int ModuleId { get; set; }
        public int? WantedPlanId { get; set; }
        public string? BillingCycle { get; set; }
        public decimal? Price { get; set; }
        public decimal? GstPercent { get; set; }
        public string Source { get; set; } = "";
    }

    public class PayFacts
    {
        public PayCompany Company { get; set; } = new();
        public List<PaySubscription> Subscriptions { get; set; } = new();
        public List<PayPlan> Plans { get; set; } = new();
        public List<PayPlanPrice> Prices { get; set; } = new();
        public List<PayOpenRequest> Requests { get; set; } = new();
    }

    /// <summary>What is asked for: one billing period of a plan. The price is never taken from the browser.</summary>
    public class PayPick
    {
        public int ModuleId { get; set; }
        public int PlanId { get; set; }
        public string BillingCycle { get; set; } = "";
    }

    /// <summary>One line to pay, with the price the server found. Kept as JSON with the order and the link.</summary>
    public class PayItem
    {
        public int ModuleId { get; set; }
        public string ModuleName { get; set; } = "";
        public int PlanId { get; set; }
        public string PlanName { get; set; } = "";
        public string BillingCycle { get; set; } = "";
        /// <summary>Before GST.</summary>
        public decimal Price { get; set; }
        public decimal GstPercent { get; set; }
        /// <summary>The last free day when a trial is still running.</summary>
        public DateTime? FreeUntil { get; set; }
        public DateTime? PaidFrom { get; set; }
        public DateTime? PaidUntil { get; set; }
    }

    public class PayBuyer
    {
        public string Name { get; set; } = "";
        public string? Gstin { get; set; }
        public string StateCode { get; set; } = "";
        public string? Address { get; set; }
    }

    /// <summary>May a customer pay online now, and the state of the seller (CGST + SGST or IGST).</summary>
    public class PayOptions
    {
        public bool Available { get; set; }
        public bool IsTest { get; set; }
        public string SellerStateCode { get; set; } = "";
    }

    public class PayPlanOption
    {
        public int PlanId { get; set; }
        public string PlanName { get; set; } = "";
        public int IncludedUsers { get; set; }
        /// <summary>What each billing cycle of the plan would cost and cover.</summary>
        public List<PayItem> Cycles { get; set; } = new();
    }

    /// <summary>One application on the tenant's Subscription tab.</summary>
    public class PayTenantRow
    {
        public int ModuleId { get; set; }
        public string ModuleKey { get; set; } = "";
        public string ModuleName { get; set; } = "";
        public int PlanId { get; set; }
        public string PlanName { get; set; } = "";
        public string State { get; set; } = "";
        public string? BillingCycle { get; set; }
        public DateTime? EndsOn { get; set; }
        /// <summary>When the plan moves to the Free plan without a payment (null = it does not).</summary>
        public DateTime? FreePlanOn { get; set; }
        /// <summary>What Pay would pay now; null when there is nothing to pay.</summary>
        public PayItem? Due { get; set; }
        /// <summary>Plans that can be chosen and paid here; empty while a paid period runs (a change is then asked for).</summary>
        public List<PayPlanOption> Plans { get; set; } = new();
    }

    public class PayTenantPage : PayOptions
    {
        public int CompanyId { get; set; }
        public PayBuyer Buyer { get; set; } = new();
        public List<PayTenantRow> Rows { get; set; } = new();
    }

    public class PayStartRequest
    {
        public int CompanyId { get; set; }
        /// <summary>true: what was chosen while creating the business; false: the items.</summary>
        public bool SignUp { get; set; }
        public List<PayPick> Items { get; set; } = new();
        public PayBuyer Buyer { get; set; } = new();
    }

    /// <summary>What the Razorpay window is opened with. The key id is public; the secret never leaves the server.</summary>
    public class PayStart
    {
        public Guid OrderKey { get; set; }
        public string KeyId { get; set; } = "";
        public string GatewayOrderId { get; set; } = "";
        public decimal Amount { get; set; }
        public string Description { get; set; } = "";
        public string PayerName { get; set; } = "";
        public string PayerEmail { get; set; } = "";
        public string PayerMobile { get; set; } = "";
        public bool IsTest { get; set; }
    }

    public class PayFinishRequest
    {
        public string GatewayOrderId { get; set; } = "";
        public string GatewayPaymentId { get; set; } = "";
        public string Signature { get; set; } = "";
    }

    public class PayStatus
    {
        /// <summary>Open (no money yet), Received (being recorded), Paid, Test, Twice or Refunded.</summary>
        public string State { get; set; } = "";
        public decimal Amount { get; set; }
        public string CompanyName { get; set; } = "";
        public string? InvoiceNo { get; set; }
        public List<PayItem> Items { get; set; } = new();
    }

    /// <summary>One order as stored (sp_PaymentOrder_Get).</summary>
    public class PaymentOrderRow
    {
        public int OrderId { get; set; }
        public Guid OrderKey { get; set; }
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public int? LinkId { get; set; }
        public string Source { get; set; } = "";
        public string ItemsJson { get; set; } = "";
        public decimal Amount { get; set; }
        public string BuyerName { get; set; } = "";
        public string? BuyerGstin { get; set; }
        public string BuyerStateCode { get; set; } = "";
        public string? BuyerAddress { get; set; }
        public string? PayerEmail { get; set; }
        public bool IsTest { get; set; }
        public string GatewayOrderId { get; set; } = "";
        public string Status { get; set; } = "";
        public int? UserId { get; set; }
        public DateTime CreatedAt { get; set; }
        public string? PaymentState { get; set; }
        public int? PaymentId { get; set; }
        public int? InvoiceId { get; set; }
        public string? InvoiceNo { get; set; }
    }

    // ── payment links ──────────────

    public class PaymentLinkRow
    {
        public int LinkId { get; set; }
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string ItemsJson { get; set; } = "";
        public string SentTo { get; set; } = "";
        public string TokenEnc { get; set; } = "";
        public DateTime CreatedAt { get; set; }
        public DateTime ExpiresAt { get; set; }
        public DateTime? OpenedAt { get; set; }
        /// <summary>Waiting, Paid, Cancelled or Expired.</summary>
        public string LinkState { get; set; } = "";
    }

    public class PayLinkRequest
    {
        public string Token { get; set; } = "";
        public Guid? OrderKey { get; set; }
        public PayBuyer? Buyer { get; set; }
        public PayFinishRequest? Finish { get; set; }
    }

    /// <summary>The page a payment link opens, without a sign-in.</summary>
    public class PayLinkPage : PayOptions
    {
        public string LinkState { get; set; } = "";
        public string CompanyName { get; set; } = "";
        public DateTime AskedAt { get; set; }
        public DateTime WorksUntil { get; set; }
        public List<PayItem> Items { get; set; } = new();
        public PayBuyer Buyer { get; set; } = new();
    }

    public class SendPaymentLinkRequest
    {
        public int CompanyId { get; set; }
        public List<PayPick> Items { get; set; } = new();
        public string Email { get; set; } = "";
    }

    public class PaymentLinkResult
    {
        public int LinkId { get; set; }
        public string Url { get; set; } = "";
        public DateTime ExpiresAt { get; set; }
        public bool Sent { get; set; }
        public string Problem { get; set; } = "";
    }

    /// <summary>What the Send payment link form starts with: the open requests of the tenant with their prices.</summary>
    public class PaymentLinkForm
    {
        public string CompanyName { get; set; } = "";
        public string Email { get; set; } = "";
        public string SellerStateCode { get; set; } = "";
        public string BuyerStateCode { get; set; } = "";
        /// <summary>Why a link cannot be sent now (online payments are off, seller details are missing).</summary>
        public string Problem { get; set; } = "";
        /// <summary>One row per request, with what each billing cycle costs; Chosen is the cycle asked for.</summary>
        public List<PaymentLinkFormRow> Rows { get; set; } = new();
    }

    public class PaymentLinkFormRow
    {
        public int ModuleId { get; set; }
        public int PlanId { get; set; }
        public string ModuleName { get; set; } = "";
        public string PlanName { get; set; } = "";
        public string Chosen { get; set; } = "";
        public List<PayItem> Cycles { get; set; } = new();
    }

    /// <summary>What the payment step of Create tenant and the settings need to know before anything is typed.</summary>
    public class PaymentReady
    {
        /// <summary>The seller details are filled in: every payment makes a GST invoice.</summary>
        public bool Seller { get; set; }
        public string SellerStateCode { get; set; } = "";
        /// <summary>Online payments are on, so a payment link can be sent.</summary>
        public bool Links { get; set; }
    }

    // ── Online payments page of the console ──────────────

    public class OnlinePaymentQuery
    {
        public string? Tab { get; set; }
        public string? Search { get; set; }
        public int Skip { get; set; }
        public int Take { get; set; } = 50;
    }

    public class OnlinePaymentRow
    {
        public DateTime At { get; set; }
        public int CompanyId { get; set; }
        public string CompanyName { get; set; } = "";
        public string CompanyCode { get; set; } = "";
        /// <summary>SignUp, Tenant or Link.</summary>
        public string Source { get; set; } = "";
        public string? GatewayPaymentId { get; set; }
        public string? Method { get; set; }
        public decimal Amount { get; set; }
        public bool IsTest { get; set; }
        /// <summary>Open, Received, Paid, Twice, Refunded or Test.</summary>
        public string State { get; set; } = "";
        public string? Problem { get; set; }
        public int? InvoiceId { get; set; }
        public string? InvoiceNo { get; set; }
    }

    public class OnlinePaymentCounts
    {
        public int All { get; set; }
        public int NeedsYou { get; set; }
        public int Paid { get; set; }
        public int NotFinished { get; set; }
    }

    public class OnlinePaymentPage
    {
        public List<OnlinePaymentRow> Rows { get; set; } = new();
        public OnlinePaymentCounts Counts { get; set; } = new();
        /// <summary>Off, Test or Live.</summary>
        public string Mode { get; set; } = "Off";
    }

    // ── Create tenant: how it is paid ──────────────

    public class CreateTenantPayment
    {
        /// <summary>None, Received or Link.</summary>
        public string Way { get; set; } = "None";
        /// <summary>The same key twice records one payment.</summary>
        public Guid RequestKey { get; set; }
        public string Mode { get; set; } = "";
        public DateTime? PaidOn { get; set; }
        public string? Reference { get; set; }
        public PayBuyer Buyer { get; set; } = new();
        /// <summary>Where the payment link goes.</summary>
        public string Email { get; set; } = "";
    }
}
