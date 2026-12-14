using System.Data;
using System.Globalization;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>
    /// How a payment is taken. Today every payment is recorded by hand (Manual); a gateway such as
    /// Razorpay is added as another provider without changing the billing tables.
    /// </summary>
    public interface IPaymentProvider
    {
        /// <summary>Stored with the payment (PlatformPayments.Provider).</summary>
        string Name { get; }

        /// <summary>Checks a payment before it is recorded: null when it may be recorded, else the message.</summary>
        Task<string?> ConfirmAsync(RecordPlatformPaymentRequest request);
    }

    /// <summary>A payment received outside the system (cash, bank transfer, UPI, cheque) and recorded by a platform user.</summary>
    public sealed class ManualPaymentProvider : IPaymentProvider
    {
        public string Name => "Manual";
        public Task<string?> ConfirmAsync(RecordPlatformPaymentRequest request) => Task.FromResult<string?>(null);
    }

    /// <summary>
    /// Platform operations (SaaS plan, Phase 4, MainDB 48): the dashboard, extending a subscription,
    /// suspending a tenant, recording a payment with its GST invoice, the seller details and the
    /// upgrade requests of tenants. Each save procedure writes its audit row in its own transaction;
    /// a change of a tenant drops this server's cached entitlement of it.
    /// </summary>
    public interface IPlatformBillingService
    {
        Task<ApiResponse<PlatformDashboardTiles>> Dashboard(PlatformDashboardQuery query);
        Task<ApiResponse<List<PlatformDashboardRow>>> DashboardList(PlatformDashboardQuery query);
        Task<ApiResponse<int>> Extend(int companyId, ExtendSubscriptionRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> SetStatus(int companyId, SetTenantStatusRequest req, PlatformCaller caller);
        Task<ApiResponse<TenantOperations>> Operations(int companyId);
        Task<ApiResponse<BillingProfile>> Profile();
        Task<ApiResponse<int>> SaveProfile(SaveBillingProfileRequest req, PlatformCaller caller);
        Task<ApiResponse<RecordPaymentResult>> RecordPayment(RecordPlatformPaymentRequest req, PlatformCaller caller);
        /// <summary>A payment the gateway took and confirmed (MainDB 85): recorded the same way, by no platform user.</summary>
        Task<ApiResponse<RecordPaymentResult>> RecordGatewayPayment(RecordPlatformPaymentRequest req, string provider);
        Task<ApiResponse<List<InvoiceListRow>>> Invoices(InvoiceQuery query);
        Task<ApiResponse<PlatformInvoice>> Invoice(int invoiceId, int? companyId = null);
        Task<ApiResponse<List<UpgradeRequestRow>>> UpgradeRequests(string? status, int? afterId);
        Task<ApiResponse<int>> CloseUpgradeRequest(int id, CloseUpgradeRequest req, PlatformCaller caller);
    }

    public class PlatformBillingService : BaseRepository, IPlatformBillingService
    {
        private readonly IEntitlementService _entitlements;
        private readonly IPaymentProvider _provider;

        public PlatformBillingService(MainDbHelper db, IEntitlementService entitlements, IPaymentProvider provider) : base(db)
        {
            _entitlements = entitlements;
            _provider = provider;
        }

        private static Microsoft.Data.SqlClient.SqlParameter[] Filters(PlatformDashboardQuery q) => new[]
        {
            SqlParameterHelper.Input("@PartnerId", q.PartnerId is > 0 ? q.PartnerId : null),
            SqlParameterHelper.Input("@ModuleId", q.ModuleId is > 0 ? q.ModuleId : null),
            SqlParameterHelper.Input("@PlanId", q.PlanId is > 0 ? q.PlanId : null)
        };

        public async Task<ApiResponse<PlatformDashboardTiles>> Dashboard(PlatformDashboardQuery query)
        {
            query ??= new PlatformDashboardQuery();
            var tiles = (await GetListAsync<PlatformDashboardTiles>("sp_PlatformDashboard", Filters(query))).FirstOrDefault();
            return tiles == null ? ApiResponse<PlatformDashboardTiles>.Fail("The dashboard could not be read.") : ApiResponse<PlatformDashboardTiles>.Ok(tiles);
        }

        public async Task<ApiResponse<List<PlatformDashboardRow>>> DashboardList(PlatformDashboardQuery query)
        {
            query ??= new PlatformDashboardQuery();
            if (!BillingRules.DashboardTiles.Contains(query.Tile ?? "")) return ApiResponse<List<PlatformDashboardRow>>.Fail("Choose a tile.");
            var parameters = new[] { SqlParameterHelper.Input("@Tile", query.Tile) }.Concat(Filters(query)).ToArray();
            return ApiResponse<List<PlatformDashboardRow>>.Ok(await GetListAsync<PlatformDashboardRow>("sp_PlatformDashboard_List", parameters));
        }

        public async Task<ApiResponse<int>> Extend(int companyId, ExtendSubscriptionRequest req, PlatformCaller caller)
        {
            if (BillingRules.ExtendProblem(req, TimeHelper.IndianNow) is { } problem) return ApiResponse<int>.Fail(problem);
            // the subscription must be of the tenant in the address
            var owner = await Scalar("SELECT CompanyId FROM dbo.CompanySubscriptions WHERE SubscriptionId = @Id", req.SubscriptionId);
            if (owner != companyId) return ApiResponse<int>.Fail("Subscription not found.");
            if (await TenantClosedAsync(companyId)) return ApiResponse<int>.Fail(TenantClosedMessage);

            var dt = await GetDataTableAsync("sp_Subscription_Extend", new[]
            {
                SqlParameterHelper.Input("@SubscriptionId", req.SubscriptionId),
                SqlParameterHelper.Input("@NewEndsOn", req.NewEndsOn!.Value.Date),
                SqlParameterHelper.Input("@Reason", req.Reason.Trim()),
                SqlParameterHelper.Input("@RowVer", req.RowVer),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Changed(companyId, Result(dt, null));
        }

        public async Task<ApiResponse<int>> SetStatus(int companyId, SetTenantStatusRequest req, PlatformCaller caller)
        {
            if (req == null || companyId <= 0) return ApiResponse<int>.Fail("Nothing to save.");
            if (BillingRules.ReasonProblem(req.Reason) is { } problem) return ApiResponse<int>.Fail(problem);
            var dt = await GetDataTableAsync("sp_Company_SetStatus", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@Suspend", req.Suspend),
                SqlParameterHelper.Input("@Reason", req.Reason.Trim()),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Changed(companyId, Result(dt, null));
        }

        public async Task<ApiResponse<TenantOperations>> Operations(int companyId)
        {
            var ds = await GetDataSetAsync("sp_PlatformTenant_Operations", new[] { SqlParameterHelper.Input("@CompanyId", companyId) });
            DataTable T(int i) => ds.Tables.Count > i ? ds.Tables[i] : new DataTable();
            var billing = T(0).ToList<TenantBillingInfo>().FirstOrDefault();
            if (billing == null) return ApiResponse<TenantOperations>.Fail("Tenant not found.");
            return ApiResponse<TenantOperations>.Ok(new TenantOperations
            {
                Billing = billing,
                StatusHistory = T(1).ToList<TenantStatusEvent>(),
                UpgradeRequests = T(2).ToList<UpgradeRequestRow>()
            });
        }

        public async Task<ApiResponse<BillingProfile>> Profile()
        {
            var profile = (await GetListAsync<BillingProfile>("sp_PlatformBillingProfile_Get")).FirstOrDefault();
            return profile == null ? ApiResponse<BillingProfile>.Fail("Run MainDB script 48 first.") : ApiResponse<BillingProfile>.Ok(profile);
        }

        public async Task<ApiResponse<int>> SaveProfile(SaveBillingProfileRequest req, PlatformCaller caller)
        {
            if (BillingRules.ProfileProblem(req) is { } problem) return ApiResponse<int>.Fail(problem);
            var dt = await GetDataTableAsync("sp_PlatformBillingProfile_Save", new[]
            {
                SqlParameterHelper.Input("@SellerName", req.SellerName.Trim()),
                SqlParameterHelper.Input("@SellerGstin", req.SellerGstin.Trim().ToUpperInvariant()),
                SqlParameterHelper.Input("@SellerStateCode", req.SellerStateCode),
                SqlParameterHelper.Input("@SellerAddress", req.SellerAddress.Trim()),
                SqlParameterHelper.Input("@SellerEmail", req.SellerEmail?.Trim()),
                SqlParameterHelper.Input("@SellerPhone", req.SellerPhone?.Trim()),
                SqlParameterHelper.Input("@SacCode", req.SacCode.Trim()),
                SqlParameterHelper.Input("@InvoicePrefix", req.InvoicePrefix.Trim().ToUpperInvariant()),
                SqlParameterHelper.Input("@RowVer", req.RowVer),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Result(dt, null);
        }

        public async Task<ApiResponse<RecordPaymentResult>> RecordPayment(RecordPlatformPaymentRequest req, PlatformCaller caller)
        {
            if (BillingRules.PaymentProblem(req, TimeHelper.IndianNow) is { } problem) return ApiResponse<RecordPaymentResult>.Fail(problem);
            if (await _provider.ConfirmAsync(req) is { } refused) return ApiResponse<RecordPaymentResult>.Fail(refused);
            return await Record(req, _provider.Name, caller.PlatformUserId, caller.Ip);
        }

        public async Task<ApiResponse<RecordPaymentResult>> RecordGatewayPayment(RecordPlatformPaymentRequest req, string provider)
            => BillingRules.PaymentProblem(req, TimeHelper.IndianNow) is { } problem ? ApiResponse<RecordPaymentResult>.Fail(problem)
                : await Record(req, provider, null, null);

        private async Task<ApiResponse<RecordPaymentResult>> Record(RecordPlatformPaymentRequest req, string provider, int? savedBy, string? ip)
        {
            if (await TenantClosedAsync(req.CompanyId)) return ApiResponse<RecordPaymentResult>.Fail(TenantClosedMessage);

            static string Day(DateTime? d) => d!.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            var lines = JsonSerializer.Serialize(req.Lines.Select(l => new
            {
                kind = l.Kind,
                moduleId = l.Kind == "Plan" ? l.ModuleId : null,
                planId = l.Kind == "Plan" ? l.PlanId : null,
                users = l.Kind == "Users" ? l.Users : null,
                billingCycle = l.BillingCycle,
                periods = l.Periods,
                fromDate = Day(l.FromDate),
                toDate = Day(l.ToDate),
                description = l.Description.Trim(),
                taxable = l.Taxable,
                gstPercent = l.GstPercent
            }));

            var dt = await GetDataTableAsync("sp_PlatformPayment_Record", new[]
            {
                SqlParameterHelper.Input("@RequestKey", req.RequestKey),
                SqlParameterHelper.Input("@CompanyId", req.CompanyId),
                SqlParameterHelper.Input("@Mode", req.Mode),
                SqlParameterHelper.Input("@Provider", provider),
                SqlParameterHelper.Input("@Reference", req.Reference?.Trim()),
                SqlParameterHelper.Input("@PaidOn", req.PaidOn!.Value.Date),
                SqlParameterHelper.Input("@Notes", req.Notes?.Trim()),
                SqlParameterHelper.Input("@LinesJson", lines),
                SqlParameterHelper.Input("@BuyerName", req.BuyerName.Trim()),
                SqlParameterHelper.Input("@BuyerGstin", string.IsNullOrWhiteSpace(req.BuyerGstin) ? null : req.BuyerGstin.Trim().ToUpperInvariant()),
                SqlParameterHelper.Input("@BuyerStateCode", req.BuyerStateCode),
                SqlParameterHelper.Input("@BuyerAddress", req.BuyerAddress?.Trim()),
                SqlParameterHelper.Input("@UpgradeRequestId", req.UpgradeRequestId is > 0 ? req.UpgradeRequestId : null),
                SqlParameterHelper.Input("@SavedBy", savedBy),
                SqlParameterHelper.Input("@Ip", ip)
            });
            if (dt.Rows.Count == 0) return ApiResponse<RecordPaymentResult>.Fail("Could not save.");
            var row = dt.Rows[0];
            var message = row["Message"]?.ToString() ?? "";
            if (Convert.ToInt32(row["Success"]) != 1) return ApiResponse<RecordPaymentResult>.Fail(message.Length > 0 ? message : "Could not save.");
            _entitlements.Invalidate(req.CompanyId);
            return ApiResponse<RecordPaymentResult>.Ok(new RecordPaymentResult
            {
                PaymentId = Convert.ToInt32(row["PaymentId"]),
                InvoiceId = Convert.ToInt32(row["InvoiceId"]),
                InvoiceNo = row["InvoiceNo"]?.ToString() ?? "",
                Repeated = Convert.ToBoolean(row["Repeated"])
            }, message);
        }

        public async Task<ApiResponse<List<InvoiceListRow>>> Invoices(InvoiceQuery query)
        {
            query ??= new InvoiceQuery();
            var search = (query.Search ?? "").Trim();
            var rows = await GetListAsync<InvoiceListRow>("sp_PlatformInvoices_List", new[]
            {
                SqlParameterHelper.Input("@CompanyId", query.CompanyId is > 0 ? query.CompanyId : null),
                SqlParameterHelper.Input("@PartnerId", query.PartnerId is > 0 ? query.PartnerId : null),
                SqlParameterHelper.Input("@From", query.From?.Date),
                SqlParameterHelper.Input("@To", query.To?.Date),
                SqlParameterHelper.Input("@Search", search.Length == 0 ? null : search[..Math.Min(100, search.Length)]),
                SqlParameterHelper.Input("@AfterId", query.AfterId is > 0 ? query.AfterId : null),
                SqlParameterHelper.Input("@Take", Math.Clamp(query.Take, 1, 200))
            });
            return ApiResponse<List<InvoiceListRow>>.Ok(rows);
        }

        public async Task<ApiResponse<PlatformInvoice>> Invoice(int invoiceId, int? companyId = null)
        {
            var ds = await GetDataSetAsync("sp_PlatformInvoice_Get", new[]
            {
                SqlParameterHelper.Input("@InvoiceId", invoiceId),
                SqlParameterHelper.Input("@CompanyId", companyId)
            });
            var invoice = ds.Tables.Count > 0 ? ds.Tables[0].ToList<PlatformInvoice>().FirstOrDefault() : null;
            if (invoice == null) return ApiResponse<PlatformInvoice>.Fail("Invoice not found.");
            invoice.Lines = ds.Tables.Count > 1 ? ds.Tables[1].ToList<PlatformInvoiceLine>() : new();
            return ApiResponse<PlatformInvoice>.Ok(invoice);
        }

        public async Task<ApiResponse<List<UpgradeRequestRow>>> UpgradeRequests(string? status, int? afterId)
        {
            var s = status is "Open" or "Done" or "Declined" ? status : null;
            return ApiResponse<List<UpgradeRequestRow>>.Ok(await GetListAsync<UpgradeRequestRow>("sp_UpgradeRequests_List", new[]
            {
                SqlParameterHelper.Input("@Status", s ?? ""),
                SqlParameterHelper.Input("@AfterId", afterId is > 0 ? afterId : null),
                SqlParameterHelper.Input("@Take", 100)
            }));
        }

        public async Task<ApiResponse<int>> CloseUpgradeRequest(int id, CloseUpgradeRequest req, PlatformCaller caller)
        {
            if (req == null || id <= 0) return ApiResponse<int>.Fail("Nothing to close.");
            if (req.Status is not ("Done" or "Declined")) return ApiResponse<int>.Fail("Choose done or declined.");
            if (string.IsNullOrWhiteSpace(req.Note)) return ApiResponse<int>.Fail("Give a note (the tenant sees it).");
            if (req.Note.Trim().Length > 400) return ApiResponse<int>.Fail("The note is up to 400 characters.");
            var dt = await GetDataTableAsync("sp_UpgradeRequest_Close", new[]
            {
                SqlParameterHelper.Input("@UpgradeRequestId", id),
                SqlParameterHelper.Input("@Status", req.Status),
                SqlParameterHelper.Input("@Note", req.Note.Trim()),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Result(dt, null);
        }

        private async Task<int> Scalar(string sql, int id)
        {
            var dt = await GetDataTableByQueryAsync(sql, new[] { SqlParameterHelper.Input("@Id", id) });
            return dt.Rows.Count == 0 || dt.Rows[0][0] == DBNull.Value ? 0 : Convert.ToInt32(dt.Rows[0][0]);
        }

        private ApiResponse<int> Changed(int companyId, ApiResponse<int> result)
        {
            if (result.Success) _entitlements.Invalidate(companyId);
            return result;
        }

        private static ApiResponse<int> Result(DataTable dt, string? idColumn)
        {
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail("Could not save.");
            var row = dt.Rows[0];
            var message = row["Message"]?.ToString() ?? "";
            if (Convert.ToInt32(row["Success"]) != 1) return ApiResponse<int>.Fail(message.Length > 0 ? message : "Could not save.");
            var id = idColumn != null && dt.Columns.Contains(idColumn) ? Convert.ToInt32(row[idColumn]) : 0;
            return ApiResponse<int>.Ok(id, message);
        }
    }

    /// <summary>
    /// The tenant's own billing (company side): its invoices, its upgrade requests and the plans it
    /// may ask for. Only for the company's administrators; an invoice of another company is not found.
    /// </summary>
    public interface ICompanyBillingService
    {
        Task<ApiResponse<CompanyBillingPage>> Page(int companyId);
        Task<ApiResponse<int>> RequestUpgrade(int companyId, int userId, UpgradeRequestCreate req);
    }

    public class CompanyBillingService : BaseRepository, ICompanyBillingService
    {
        public CompanyBillingService(MainDbHelper db) : base(db) { }

        public async Task<ApiResponse<CompanyBillingPage>> Page(int companyId)
        {
            var ds = await GetDataSetAsync("sp_Company_Billing", new[] { SqlParameterHelper.Input("@CompanyId", companyId) });
            DataTable T(int i) => ds.Tables.Count > i ? ds.Tables[i] : new DataTable();
            return ApiResponse<CompanyBillingPage>.Ok(new CompanyBillingPage
            {
                Invoices = T(0).ToList<CompanyInvoiceRow>(),
                UpgradeRequests = T(1).ToList<UpgradeRequestRow>(),
                PlanOptions = T(2).ToList<CompanyPlanOption>()
            });
        }

        public async Task<ApiResponse<int>> RequestUpgrade(int companyId, int userId, UpgradeRequestCreate req)
        {
            if (BillingRules.UpgradeProblem(req) is { } problem) return ApiResponse<int>.Fail(problem);
            var dt = await GetDataTableAsync("sp_UpgradeRequest_Create", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@UserId", userId),
                SqlParameterHelper.Input("@Kind", req.Kind),
                SqlParameterHelper.Input("@ModuleKey", req.Kind == "Plan" ? req.ModuleKey?.Trim() : null),
                SqlParameterHelper.Input("@WantedPlanId", req.Kind == "Plan" && req.WantedPlanId is > 0 ? req.WantedPlanId : null),
                SqlParameterHelper.Input("@WantedUsers", req.Kind == "Users" ? req.WantedUsers : null),
                SqlParameterHelper.Input("@Note", req.Note?.Trim())
            });
            if (dt.Rows.Count == 0) return ApiResponse<int>.Fail("Could not send.");
            var row = dt.Rows[0];
            var message = row["Message"]?.ToString() ?? "";
            return Convert.ToInt32(row["Success"]) == 1
                ? ApiResponse<int>.Ok(Convert.ToInt32(row["UpgradeRequestId"]), message)
                : ApiResponse<int>.Fail(message.Length > 0 ? message : "Could not send.");
        }
    }
}
