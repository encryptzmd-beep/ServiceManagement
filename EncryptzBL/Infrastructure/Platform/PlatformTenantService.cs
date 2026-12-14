using System.Data;
using System.Net;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using Microsoft.Extensions.Logging;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>
    /// Tenants on the platform console (SaaS plan, Phase 3, MainDB 47): their plans, user licenses,
    /// partner, feature flags and the Create Tenant wizard. Each save procedure writes its audit row
    /// in its own transaction; after a change this server's cached entitlement is dropped.
    /// </summary>
    public interface IPlatformTenantService
    {
        Task<ApiResponse<List<PlatformTenantRow>>> List(PlatformTenantQuery query);
        Task<ApiResponse<PlatformTenantCounts>> Counts(PlatformTenantQuery query);
        Task<ApiResponse<TenantOptions>> Options();
        Task<ApiResponse<PlatformTenantDetail>> Get(int companyId);
        Task<ApiResponse<PlatformTenantProfile>> Profile(int companyId, bool canSeeDatabase);
        Task<ApiResponse<int>> SetSubscription(SetSubscriptionRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> CancelSubscription(int companyId, CancelSubscriptionRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> SetLicenses(SetLicensesRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> SetBillingState(SetBillingStateRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> PutOnPlans(PutOnPlansRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> SetPartner(SetTenantPartnerRequest req, PlatformCaller caller);
        Task<ApiResponse<CreateTenantResult>> Create(CreateTenantRequest req, PlatformCaller caller);
        Task<ApiResponse<string>> RenewOwnerInvite(int companyId, PlatformCaller caller);
        Task<ApiResponse<FeatureFlagsPage>> Flags();
        Task<ApiResponse<int>> SaveFlag(SaveFeatureFlagRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> SetCompanyFlag(SetCompanyFlagRequest req, PlatformCaller caller);
    }

    public class PlatformTenantService : BaseRepository, IPlatformTenantService
    {
        public const int InviteHours = 72;
        private static readonly JsonSerializerOptions Camel = new(JsonSerializerDefaults.Web);

        private readonly IEntitlementService _entitlements;
        private readonly IProvisioningQueue _queue;
        private readonly IEmailService _email;
        private readonly PlatformSettingsReader _settings;
        private readonly IBranchFactsService _branchFacts;
        private readonly ILogger<PlatformTenantService> _logger;

        public PlatformTenantService(MainDbHelper db, IEntitlementService entitlements, IProvisioningQueue queue, IEmailService email,
            PlatformSettingsReader settings, ILogger<PlatformTenantService> logger, IBranchFactsService branchFacts) : base(db)
        {
            _branchFacts = branchFacts;
            _entitlements = entitlements;
            _queue = queue;
            _email = email;
            _settings = settings;
            _logger = logger;
        }

        public async Task<ApiResponse<List<PlatformTenantRow>>> List(PlatformTenantQuery query)
        {
            query ??= new PlatformTenantQuery();
            var state = SubscriptionRules.BillingStates.Contains(query.BillingState ?? "") ? query.BillingState : null;
            var rows = await GetListAsync<PlatformTenantRow>("sp_PlatformTenants_List", new[]
            {
                SqlParameterHelper.Input("@Search", string.IsNullOrWhiteSpace(query.Search) ? null : query.Search.Trim()[..Math.Min(100, query.Search.Trim().Length)]),
                SqlParameterHelper.Input("@BillingState", state),
                SqlParameterHelper.Input("@PartnerId", query.PartnerId is > 0 ? query.PartnerId : null),
                SqlParameterHelper.Input("@AfterId", query.AfterId is > 0 ? query.AfterId : null),
                SqlParameterHelper.Input("@Take", Math.Clamp(query.Take, 1, 200))
            });
            return ApiResponse<List<PlatformTenantRow>>.Ok(rows);
        }

        /// <summary>How many tenants each billing tab holds, for the same search and partner (MainDB 79).</summary>
        public async Task<ApiResponse<PlatformTenantCounts>> Counts(PlatformTenantQuery query)
        {
            query ??= new PlatformTenantQuery();
            var search = string.IsNullOrWhiteSpace(query.Search) ? null : query.Search.Trim()[..Math.Min(100, query.Search.Trim().Length)];
            var rows = await GetListAsync<PlatformTenantCounts>("sp_PlatformTenants_Counts", new[]
            {
                SqlParameterHelper.Input("@Search", search),
                SqlParameterHelper.Input("@PartnerId", query.PartnerId is > 0 ? query.PartnerId : null)
            });
            return ApiResponse<PlatformTenantCounts>.Ok(rows.FirstOrDefault() ?? new PlatformTenantCounts());
        }

        public async Task<ApiResponse<TenantOptions>> Options()
        {
            var catalogue = await GetDataSetAsync("sp_Catalogue_Get");
            DataTable T(int i) => catalogue.Tables.Count > i ? catalogue.Tables[i] : new DataTable();
            var partners = await GetListAsync<SalesPartnerDto>("sp_SalesPartner_List", new[]
            {
                SqlParameterHelper.Input("@Search", null),
                SqlParameterHelper.Input("@IncludeInactive", false)
            });
            var servers = await GetListAsync<TenantDbServerOption>("sp_Platform_GetDbServers");
            return ApiResponse<TenantOptions>.Ok(new TenantOptions
            {
                Products = T(0).ToList<CatalogueProduct>().Where(p => p.IsActive).ToList(),
                Plans = T(1).ToList<CataloguePlan>().Where(p => p.IsActive).ToList(),
                Partners = partners,
                Servers = servers.Where(s => s.IsActive).ToList(),
                Prices = T(2).ToList<CataloguePrice>(),
                LicensePrices = await GetListAsync<UserLicensePriceRow>("sp_UserLicensePrice_List")
            });
        }

        public async Task<ApiResponse<PlatformTenantDetail>> Get(int companyId)
        {
            var ds = await GetDataSetAsync("sp_PlatformTenant_Get", new[] { SqlParameterHelper.Input("@CompanyId", companyId) });
            DataTable T(int i) => ds.Tables.Count > i ? ds.Tables[i] : new DataTable();
            var company = T(0).ToList<PlatformTenantSummary>().FirstOrDefault();
            if (company == null) return ApiResponse<PlatformTenantDetail>.Fail("Tenant not found.");
            return ApiResponse<PlatformTenantDetail>.Ok(new PlatformTenantDetail
            {
                Company = company,
                Subscriptions = T(1).ToList<TenantSubscriptionRow>(),
                PartnerHistory = T(2).ToList<TenantPartnerChange>(),
                Timeline = T(3).ToList<TenantTimelineRow>(),
                Flags = T(4).ToList<TenantFlagRow>(),
                Invites = T(5).ToList<TenantOwnerInviteRow>()
            });
        }

        public async Task<ApiResponse<PlatformTenantProfile>> Profile(int companyId, bool canSeeDatabase)
        {
            var ds = await GetDataSetAsync("sp_PlatformTenant_Profile", new[] { SqlParameterHelper.Input("@CompanyId", companyId) });
            DataTable T(int i) => ds.Tables.Count > i ? ds.Tables[i] : new DataTable();
            var company = T(0).ToList<TenantProfileCompany>().FirstOrDefault();
            if (company == null) return ApiResponse<PlatformTenantProfile>.Fail("Tenant not found.");
            var profile = new PlatformTenantProfile { Company = company, Members = T(1).ToList<TenantProfileMember>() };
            profile.HideDatabaseDetail(canSeeDatabase);
            return ApiResponse<PlatformTenantProfile>.Ok(profile);
        }

        public async Task<ApiResponse<int>> SetSubscription(SetSubscriptionRequest req, PlatformCaller caller)
        {
            if (SubscriptionRules.SubscriptionProblem(req, TimeHelper.IndianNow) is { } problem)
                return ApiResponse<int>.Fail(problem);
            // a branch plan (MainDB 75): the branch must be an active branch of the company; the head office is pinned first
            int? location = null;
            if (req.LocationId is > 0)
            {
                var facts = await _branchFacts.Refresh(req.CompanyId);
                if (facts == null) return ApiResponse<int>.Fail("Could not read the company's branches. Try again shortly.");
                var branch = facts.Branches.FirstOrDefault(b => b.LocationId == req.LocationId);
                if (branch == null) return ApiResponse<int>.Fail("Branch not found.");
                if (!branch.IsActive && string.IsNullOrEmpty(req.RowVer)) return ApiResponse<int>.Fail("This branch is inactive: make it active before giving it a plan.");
                location = BranchSubscriptionRules.StoredLocation(req.LocationId, facts.HeadOfficeLocationId);
            }
            if (await TenantClosedAsync(req.CompanyId)) return ApiResponse<int>.Fail(TenantClosedMessage);
            var dt = await GetDataTableAsync("sp_Subscription_Set", new[]
            {
                SqlParameterHelper.Input("@LocationId", location),
                SqlParameterHelper.Input("@CompanyId", req.CompanyId),
                SqlParameterHelper.Input("@ModuleId", req.ModuleId),
                SqlParameterHelper.Input("@PlanId", req.PlanId),
                SqlParameterHelper.Input("@Mode", req.Mode),
                SqlParameterHelper.Input("@BillingCycle", req.Mode == SubscriptionRules.Paid ? req.BillingCycle : null),
                SqlParameterHelper.Input("@StartDate", req.StartDate?.Date),
                SqlParameterHelper.Input("@EndsOn", req.Mode == SubscriptionRules.Free ? null : req.EndsOn?.Date),
                SqlParameterHelper.Input("@Reason", req.Reason?.Trim()),
                SqlParameterHelper.Input("@RowVer", string.IsNullOrEmpty(req.RowVer) ? null : req.RowVer),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Changed(req.CompanyId, Result(dt, "SubscriptionId"));
        }

        public async Task<ApiResponse<int>> CancelSubscription(int companyId, CancelSubscriptionRequest req, PlatformCaller caller)
        {
            if (req == null || req.SubscriptionId <= 0) return ApiResponse<int>.Fail("Nothing to cancel.");
            if (SubscriptionRules.ReasonProblem(req.Reason) is { } problem) return ApiResponse<int>.Fail(problem);
            if (!CatalogueRules.IsRowVer(req.RowVer)) return ApiResponse<int>.Fail("Open the tenant again before saving.");
            if (await TenantClosedAsync(companyId)) return ApiResponse<int>.Fail(TenantClosedMessage);

            var dt = await GetDataTableAsync("sp_Subscription_Cancel", new[]
            {
                SqlParameterHelper.Input("@SubscriptionId", req.SubscriptionId),
                SqlParameterHelper.Input("@Reason", req.Reason.Trim()),
                SqlParameterHelper.Input("@RowVer", req.RowVer),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Changed(companyId, Result(dt, null));
        }

        public async Task<ApiResponse<int>> SetLicenses(SetLicensesRequest req, PlatformCaller caller)
        {
            if (SubscriptionRules.LicensesProblem(req, TimeHelper.IndianNow) is { } problem)
                return ApiResponse<int>.Fail(problem);
            if (await TenantClosedAsync(req.CompanyId)) return ApiResponse<int>.Fail(TenantClosedMessage);

            var dt = await GetDataTableAsync("sp_CompanyLicense_Set", new[]
            {
                SqlParameterHelper.Input("@CompanyId", req.CompanyId),
                SqlParameterHelper.Input("@PurchasedUsers", req.PurchasedUsers),
                SqlParameterHelper.Input("@PurchasedBranches", req.PurchasedBranches),
                SqlParameterHelper.Input("@ValidUntil", req.PurchasedUsers > 0 || req.PurchasedBranches > 0 || req.ValidUntil != null ? req.ValidUntil?.Date : null),
                SqlParameterHelper.Input("@Reason", req.Reason?.Trim()),
                SqlParameterHelper.Input("@RowVer", string.IsNullOrEmpty(req.RowVer) ? null : req.RowVer),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Changed(req.CompanyId, Result(dt, null));
        }

        /// <summary>A tenant without plans gets a plan for each application it uses in one save (MainDB 74).</summary>
        public async Task<ApiResponse<int>> PutOnPlans(PutOnPlansRequest req, PlatformCaller caller)
        {
            if (SubscriptionRules.PutOnPlansProblem(req, TimeHelper.IndianNow) is { } problem)
                return ApiResponse<int>.Fail(problem);
            if (await TenantClosedAsync(req.CompanyId)) return ApiResponse<int>.Fail(TenantClosedMessage);

            var plans = JsonSerializer.Serialize(req.Plans.Select(p => new
            {
                moduleId = p.ModuleId,
                planId = p.PlanId,
                mode = p.Mode,
                billingCycle = p.Mode == SubscriptionRules.Paid ? p.BillingCycle : null,
                endsOn = p.Mode == SubscriptionRules.Free ? null : p.EndsOn?.ToString("yyyy-MM-dd"),
            }));
            var dt = await GetDataTableAsync("sp_PlatformTenant_PutOnPlans", new[]
            {
                SqlParameterHelper.Input("@CompanyId", req.CompanyId),
                SqlParameterHelper.Input("@Plans", plans),
                SqlParameterHelper.Input("@SwitchOff", string.Join(",", req.SwitchOff ?? new())),
                SqlParameterHelper.Input("@Reason", req.Reason.Trim()),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Changed(req.CompanyId, Result(dt, null));
        }

        public async Task<ApiResponse<int>> SetBillingState(SetBillingStateRequest req, PlatformCaller caller)
        {
            if (req == null || req.CompanyId <= 0 || !SubscriptionRules.BillingStates.Contains(req.BillingState ?? ""))
                return ApiResponse<int>.Fail("Choose Managed or Unassigned.");
            if (SubscriptionRules.ReasonProblem(req.Reason) is { } problem) return ApiResponse<int>.Fail(problem);
            if (await TenantClosedAsync(req.CompanyId)) return ApiResponse<int>.Fail(TenantClosedMessage);

            var dt = await GetDataTableAsync("sp_Company_SetBillingState", new[]
            {
                SqlParameterHelper.Input("@CompanyId", req.CompanyId),
                SqlParameterHelper.Input("@BillingState", req.BillingState),
                SqlParameterHelper.Input("@Reason", req.Reason.Trim()),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Changed(req.CompanyId, Result(dt, null));
        }

        public async Task<ApiResponse<int>> SetPartner(SetTenantPartnerRequest req, PlatformCaller caller)
        {
            if (req == null || req.CompanyId <= 0 || req.PartnerId <= 0) return ApiResponse<int>.Fail("Choose the partner.");
            if (SubscriptionRules.ReasonProblem(req.Reason) is { } problem) return ApiResponse<int>.Fail(problem);
            if (await TenantClosedAsync(req.CompanyId)) return ApiResponse<int>.Fail(TenantClosedMessage);

            var dt = await GetDataTableAsync("sp_Company_SetPartner", new[]
            {
                SqlParameterHelper.Input("@CompanyId", req.CompanyId),
                SqlParameterHelper.Input("@PartnerId", req.PartnerId),
                SqlParameterHelper.Input("@Reason", req.Reason.Trim()),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Result(dt, null);
        }

        public async Task<ApiResponse<CreateTenantResult>> Create(CreateTenantRequest req, PlatformCaller caller)
        {
            if (SubscriptionRules.CreateTenantProblem(req, TimeHelper.IndianNow) is { } problem)
                return ApiResponse<CreateTenantResult>.Fail(problem);

            var token = PlatformAuthRules.NewToken();
            var products = req.Products.Select(p => new
            {
                moduleId = p.ModuleId,
                planId = p.PlanId,
                mode = p.Mode,
                billingCycle = p.Mode == SubscriptionRules.Paid ? p.BillingCycle : null,
                endsOn = p.Mode == SubscriptionRules.Free ? null : p.EndsOn?.ToString("yyyy-MM-dd")
            });

            var dt = await GetDataTableAsync("sp_Platform_CreateTenant", new[]
            {
                SqlParameterHelper.Input("@RequestKey", req.RequestKey),
                SqlParameterHelper.Input("@CompanyName", req.CompanyName.Trim()),
                SqlParameterHelper.Input("@CompanyCode", req.CompanyCode.Trim()),
                SqlParameterHelper.Input("@Address", req.Address?.Trim()),
                SqlParameterHelper.Input("@City", req.City?.Trim()),
                SqlParameterHelper.Input("@PhoneNumber", req.PhoneNumber?.Trim()),
                SqlParameterHelper.Input("@FirstBranchName", req.FirstBranchName?.Trim()),
                SqlParameterHelper.Input("@PartnerId", req.PartnerId),
                SqlParameterHelper.Input("@OwnerEmail", req.OwnerEmail.Trim()),
                SqlParameterHelper.Input("@OwnerMobile", req.OwnerMobile?.Trim()),
                SqlParameterHelper.Input("@OwnerName", req.OwnerName?.Trim()),
                SqlParameterHelper.Input("@ProductsJson", JsonSerializer.Serialize(products, Camel)),
                SqlParameterHelper.Input("@PurchasedUsers", req.PurchasedUsers),
                SqlParameterHelper.Input("@LicenseValidUntil", req.PurchasedUsers > 0 ? req.LicenseValidUntil?.Date : null),
                SqlParameterHelper.Input("@DbServerId", req.DbServerId is > 0 ? req.DbServerId : null),
                SqlParameterHelper.Input("@InviteTokenHash", PlatformAuthRules.Hash(token)),
                SqlParameterHelper.Input("@InviteHours", InviteHours),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });

            if (dt.Rows.Count == 0) return ApiResponse<CreateTenantResult>.Fail("The tenant could not be created.");
            var row = dt.Rows[0];
            var message = row["Message"]?.ToString() ?? "";
            if (Convert.ToInt32(row["Success"]) != 1)
                return ApiResponse<CreateTenantResult>.Fail(message.Length > 0 ? message : "The tenant could not be created.");

            var result = new CreateTenantResult
            {
                CompanyId = Convert.ToInt32(row["CompanyId"]),
                Repeated = Convert.ToBoolean(row["Repeated"]),
                OwnerIsAdmin = row["OwnerUserId"] != DBNull.Value
            };
            if (result.Repeated) return ApiResponse<CreateTenantResult>.Ok(result, message);

            _queue.Enqueue(result.CompanyId);
            _logger.LogInformation("Tenant {CompanyId} created on the platform by {PlatformUserId}; database set-up queued",
                result.CompanyId, caller.PlatformUserId);

            if (Convert.ToBoolean(row["InviteCreated"]))
            {
                var error = await SendOwnerInvite(row["InviteEmail"].ToString()!, req.OwnerName, req.CompanyName.Trim().ToUpperInvariant(), token);
                result.InviteSent = error == null;
                result.InviteProblem = error ?? "";
                result.InviteLink = await InviteLink(token);
            }
            return ApiResponse<CreateTenantResult>.Ok(result, message);
        }

        public async Task<ApiResponse<string>> RenewOwnerInvite(int companyId, PlatformCaller caller)
        {
            var token = PlatformAuthRules.NewToken();
            var dt = await GetDataTableAsync("sp_OwnerInvite_Renew", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@TokenHash", PlatformAuthRules.Hash(token)),
                SqlParameterHelper.Input("@InviteHours", InviteHours),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            if (dt.Rows.Count == 0) return ApiResponse<string>.Fail("The invitation could not be renewed.");
            var row = dt.Rows[0];
            if (Convert.ToInt32(row["Success"]) != 1) return ApiResponse<string>.Fail(row["Message"]?.ToString() ?? "");

            var error = await SendOwnerInvite(row["Email"].ToString()!, row["FullName"] as string, row["CompanyName"].ToString() ?? "", token);
            return error == null
                ? ApiResponse<string>.Ok("", "A new invitation was e-mailed. The earlier link no longer works.")
                : ApiResponse<string>.Fail(error);
        }

        /// <summary>Null when sent, else what to tell the platform user.</summary>
        private async Task<string?> SendOwnerInvite(string to, string? fullName, string companyName, string token)
        {
            var link = await InviteLink(token);
            var hello = string.IsNullOrWhiteSpace(fullName) ? "Hello," : $"Hello {WebUtility.HtmlEncode(fullName.Trim())},";
            var body = $@"
                <p>{hello}</p>
                <p>An Encryptz account was opened for <strong>{WebUtility.HtmlEncode(companyName)}</strong>, with you as its administrator.</p>
                <p>Open the link, then sign in or create your account with this e-mail address ({WebUtility.HtmlEncode(to)}).</p>
                <p><a href='{WebUtility.HtmlEncode(link)}' style='display:inline-block;padding:10px 18px;background:#1b4a7a;color:#ffffff;border-radius:6px;text-decoration:none;'>Accept the invitation</a></p>
                <p>The link works once and is valid for {InviteHours} hours.</p>
                <p>Regards,<br/>Encryptz</p>";
            try
            {
                await _email.SendEmailAsync(to, $"Your Encryptz account for {companyName}", body);
                return null;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "The owner invitation could not be e-mailed");
                return "The tenant was created, but the invitation could not be e-mailed. Check the mail settings, then use Send the invitation again on the tenant.";
            }
        }

        private async Task<string> InviteLink(string token) => await PublicUrl() + "/owner-invite?token=" + Uri.EscapeDataString(token);

        private async Task<string> PublicUrl()
        {
            var settings = await _settings.ReadAll();
            return settings.TryGetValue("PublicUrl", out var url) && Uri.TryCreate(url, UriKind.Absolute, out var parsed)
                ? parsed.ToString().TrimEnd('/')
                : "https://serviceapp.encryptz.in";
        }

        public async Task<ApiResponse<FeatureFlagsPage>> Flags()
        {
            var ds = await GetDataSetAsync("sp_FeatureFlags_List");
            DataTable T(int i) => ds.Tables.Count > i ? ds.Tables[i] : new DataTable();
            return ApiResponse<FeatureFlagsPage>.Ok(new FeatureFlagsPage
            {
                Flags = T(0).ToList<FeatureFlagRow>(),
                Companies = T(1).ToList<FeatureFlagCompanyRow>()
            });
        }

        public async Task<ApiResponse<int>> SaveFlag(SaveFeatureFlagRequest req, PlatformCaller caller)
        {
            if (SubscriptionRules.FlagProblem(req) is { } problem) return ApiResponse<int>.Fail(problem);
            var dt = await GetDataTableAsync("sp_FeatureFlag_Save", new[]
            {
                SqlParameterHelper.Input("@FlagKey", req.FlagKey.Trim()),
                SqlParameterHelper.Input("@Name", req.Name.Trim()),
                SqlParameterHelper.Input("@Description", req.Description?.Trim()),
                SqlParameterHelper.Input("@DefaultOn", req.DefaultOn),
                SqlParameterHelper.Input("@IsActive", req.IsActive),
                SqlParameterHelper.Input("@RowVer", req.IsNew ? null : req.RowVer),
                SqlParameterHelper.Input("@IsNew", req.IsNew),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            // every company follows the default: their cached flags age out within half a minute
            return Result(dt, null);
        }

        public async Task<ApiResponse<int>> SetCompanyFlag(SetCompanyFlagRequest req, PlatformCaller caller)
        {
            if (req == null || req.CompanyId <= 0 || string.IsNullOrWhiteSpace(req.FlagKey)) return ApiResponse<int>.Fail("Choose the tenant and the flag.");
            if (await TenantClosedAsync(req.CompanyId)) return ApiResponse<int>.Fail(TenantClosedMessage);
            var dt = await GetDataTableAsync("sp_CompanyFeatureFlag_Set", new[]
            {
                SqlParameterHelper.Input("@CompanyId", req.CompanyId),
                SqlParameterHelper.Input("@FlagKey", req.FlagKey.Trim()),
                SqlParameterHelper.Input("@IsOn", req.IsOn),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Changed(req.CompanyId, Result(dt, null));
        }

        private ApiResponse<int> Changed(int companyId, ApiResponse<int> result)
        {
            if (result.Success) _entitlements.Invalidate(companyId);
            return result;
        }

        /// <summary>Success / Message (and the id column when there is one) of a save procedure.</summary>
        private static ApiResponse<int> Result(DataTable dt, string? idColumn)
        {
            if (dt.Rows.Count == 0)
                return ApiResponse<int>.Fail("Could not save.");
            var row = dt.Rows[0];
            var message = row["Message"]?.ToString() ?? "";
            if (Convert.ToInt32(row["Success"]) != 1)
                return ApiResponse<int>.Fail(message.Length > 0 ? message : "Could not save.");
            var id = idColumn != null && dt.Columns.Contains(idColumn) ? Convert.ToInt32(row[idColumn]) : 0;
            return ApiResponse<int>.Ok(id, message);
        }
    }
}
