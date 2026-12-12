using System.Data;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Platform;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>
    /// Plans, prices, features, the user license price and the sales partners (MainDB 46). Each
    /// save procedure writes its platform audit row in the same transaction.
    /// </summary>
    public interface IPlatformCatalogueService
    {
        Task<ApiResponse<CataloguePage>> Catalogue();
        Task<ApiResponse<int>> SavePlan(SavePlanRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> SetPlanPrice(SetPriceRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> SaveFeature(SaveFeatureRequest req, PlatformCaller caller);
        Task<ApiResponse<FeatureTiersPage>> FeatureTiers();
        Task<ApiResponse<int>> SaveFeatureTiers(SaveFeatureTiersRequest req, PlatformCaller caller);
        Task<ApiResponse<int>> SaveSharedFeature(SaveSharedFeatureRequest req, PlatformCaller caller);
        Task<ApiResponse<List<UserLicensePriceRow>>> LicensePrices();
        Task<ApiResponse<int>> SetLicensePrice(SetPriceRequest req, PlatformCaller caller);
        Task<ApiResponse<string>> RemovePlan(int planId, PlatformCaller caller);
        Task<ApiResponse<GrantCount>> MenuGrantPreview(int menuId);
        Task<ApiResponse<GrantCount>> MenuGrant(int menuId, PlatformCaller caller);
        Task<ApiResponse<GrantCount>> FeatureGrantPreview(int planId, string featureKey);
        Task<ApiResponse<GrantCount>> FeatureGrant(int planId, string featureKey, PlatformCaller caller);
        Task<ApiResponse<List<BranchLicensePriceRow>>> BranchLicensePrices();
        Task<ApiResponse<int>> SetBranchLicensePrice(SetPriceRequest req, PlatformCaller caller);
        Task<ApiResponse<List<SalesPartnerDto>>> Partners(string? search, bool includeInactive);
        Task<ApiResponse<int>> SavePartner(SaveSalesPartnerRequest req, PlatformCaller caller);
    }

    public class PlatformCatalogueService : BaseRepository, IPlatformCatalogueService
    {
        private static readonly JsonSerializerOptions Camel = new(JsonSerializerDefaults.Web);

        public PlatformCatalogueService(MainDbHelper db) : base(db) { }

        public async Task<ApiResponse<CataloguePage>> Catalogue()
        {
            var ds = await GetDataSetAsync("sp_Catalogue_Get");
            DataTable T(int i) => ds.Tables.Count > i ? ds.Tables[i] : new DataTable();
            return ApiResponse<CataloguePage>.Ok(new CataloguePage
            {
                Products = T(0).ToList<CatalogueProduct>(),
                Plans = T(1).ToList<CataloguePlan>(),
                Prices = T(2).ToList<CataloguePrice>(),
                Features = T(3).ToList<CatalogueFeature>(),
                PlanFeatures = T(4).ToList<CataloguePlanFeature>(),
                Tiers = T(5).ToList<PlanTierRow>(),
                BranchPrices = T(6).ToList<BranchLicensePriceRow>()
            });
        }

        public async Task<ApiResponse<int>> SavePlan(SavePlanRequest req, PlatformCaller caller)
        {
            if (CatalogueRules.PlanProblem(req) is { } problem)
                return ApiResponse<int>.Fail(problem);

            var features = (req.Features ?? new()).Select(f => new { featureKey = f.FeatureKey, value = f.Value });
            var dt = await GetDataTableAsync("sp_Plan_Save", new[]
            {
                SqlParameterHelper.Input("@PlanId", req.PlanId),
                SqlParameterHelper.Input("@ModuleId", req.ModuleId),
                SqlParameterHelper.Input("@PlanCode", req.PlanCode.Trim()),
                SqlParameterHelper.Input("@PlanName", req.PlanName.Trim()),
                SqlParameterHelper.Input("@SortOrder", req.SortOrder),
                SqlParameterHelper.Input("@Description", req.Description?.Trim()),
                SqlParameterHelper.Input("@IsFree", req.IsFree),
                SqlParameterHelper.Input("@IsDefaultTrial", req.IsDefaultTrial),
                SqlParameterHelper.Input("@TrialDays", req.TrialDays),
                SqlParameterHelper.Input("@GraceDays", req.GraceDays),
                SqlParameterHelper.Input("@IncludedUsers", req.IncludedUsers),
                SqlParameterHelper.Input("@ShowAds", req.ShowAds),
                SqlParameterHelper.Input("@IsPublic", req.IsPublic),
                SqlParameterHelper.Input("@IsActive", req.IsActive),
                SqlParameterHelper.Input("@RowVer", req.PlanId > 0 ? req.RowVer : null),
                SqlParameterHelper.Input("@TierId", req.TierId ?? (object)DBNull.Value),
                SqlParameterHelper.Input("@FeaturesJson", JsonSerializer.Serialize(features, Camel)),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Result(dt, "PlanId");
        }

        public async Task<ApiResponse<int>> SetPlanPrice(SetPriceRequest req, PlatformCaller caller)
        {
            if (CatalogueRules.PriceProblem(req, TimeHelper.IndianNow, needsPlan: true) is { } problem)
                return ApiResponse<int>.Fail(problem);

            var dt = await GetDataTableAsync("sp_PlanPrice_Set", new[]
            {
                SqlParameterHelper.Input("@PlanId", req.PlanId),
                SqlParameterHelper.Input("@BillingCycle", req.BillingCycle),
                SqlParameterHelper.Input("@Price", req.Price),
                SqlParameterHelper.Input("@GstPercent", req.GstPercent),
                SqlParameterHelper.Input("@EffectiveFrom", req.EffectiveFrom.Date),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Result(dt, null);
        }

        public async Task<ApiResponse<int>> SaveFeature(SaveFeatureRequest req, PlatformCaller caller)
        {
            if (CatalogueRules.FeatureProblem(req) is { } problem)
                return ApiResponse<int>.Fail(problem);

            var dt = await GetDataTableAsync("sp_ModuleFeature_Save", new[]
            {
                SqlParameterHelper.Input("@ModuleId", req.ModuleId),
                SqlParameterHelper.Input("@FeatureKey", req.FeatureKey.Trim()),
                SqlParameterHelper.Input("@Name", req.Name.Trim()),
                SqlParameterHelper.Input("@ValueType", req.ValueType),
                SqlParameterHelper.Input("@Description", req.Description?.Trim()),
                SqlParameterHelper.Input("@SortOrder", req.SortOrder),
                SqlParameterHelper.Input("@IsActive", req.IsActive),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Result(dt, null);
        }

        public async Task<ApiResponse<FeatureTiersPage>> FeatureTiers()
        {
            var ds = await GetDataSetAsync("sp_FeatureTier_List");
            DataTable T(int i) => ds.Tables.Count > i ? ds.Tables[i] : new DataTable();
            return ApiResponse<FeatureTiersPage>.Ok(new FeatureTiersPage
            {
                Applications = T(0).ToList<FeatureTierApp>(),
                Features = T(1).ToList<CatalogueFeature>(),
                Values = T(2).ToList<FeatureTierValue>(),
                Tiers = T(3).ToList<PlanTierRow>()
            });
        }

        public async Task<ApiResponse<int>> SaveFeatureTiers(SaveFeatureTiersRequest req, PlatformCaller caller)
        {
            if (CatalogueRules.FeatureTiersProblem(req) is { } problem)
                return ApiResponse<int>.Fail(problem);

            var values = req.Values.Select(v => new { featureKey = v.FeatureKey, tierId = v.TierId, value = v.Value });
            var dt = await GetDataTableAsync("sp_FeatureTier_Save", new[]
            {
                SqlParameterHelper.Input("@ModuleId", req.ModuleId),
                SqlParameterHelper.Input("@ValuesJson", JsonSerializer.Serialize(values, Camel)),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Result(dt, null);
        }

        public async Task<ApiResponse<int>> SaveSharedFeature(SaveSharedFeatureRequest req, PlatformCaller caller)
        {
            if (CatalogueRules.SharedFeatureProblem(req) is { } problem)
                return ApiResponse<int>.Fail(problem);

            var tiers = req.Tiers?.Select(t => new { tierId = t.TierId, value = t.Value });
            var dt = await GetDataTableAsync("sp_Feature_SaveShared", new[]
            {
                SqlParameterHelper.Input("@FeatureKey", req.FeatureKey.Trim()),
                SqlParameterHelper.Input("@Name", req.Name.Trim()),
                SqlParameterHelper.Input("@ValueType", req.ValueType),
                SqlParameterHelper.Input("@Description", req.Description?.Trim()),
                SqlParameterHelper.Input("@SortOrder", req.SortOrder),
                SqlParameterHelper.Input("@IsActive", req.IsActive),
                SqlParameterHelper.Input("@ModuleIdsJson", JsonSerializer.Serialize(req.ModuleIds.Distinct())),
                SqlParameterHelper.Input("@TiersJson", tiers == null ? null : JsonSerializer.Serialize(tiers, Camel)),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Result(dt, null);
        }

        public async Task<ApiResponse<List<UserLicensePriceRow>>> LicensePrices()
            => ApiResponse<List<UserLicensePriceRow>>.Ok(await GetListAsync<UserLicensePriceRow>("sp_UserLicensePrice_List"));

        public async Task<ApiResponse<int>> SetLicensePrice(SetPriceRequest req, PlatformCaller caller)
        {
            if (CatalogueRules.PriceProblem(req, TimeHelper.IndianNow, needsPlan: false) is { } problem)
                return ApiResponse<int>.Fail(problem);

            var dt = await GetDataTableAsync("sp_UserLicensePrice_Set", new[]
            {
                SqlParameterHelper.Input("@BillingCycle", req.BillingCycle),
                SqlParameterHelper.Input("@Price", req.Price),
                SqlParameterHelper.Input("@GstPercent", req.GstPercent),
                SqlParameterHelper.Input("@EffectiveFrom", req.EffectiveFrom.Date),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Result(dt, null);
        }

        public async Task<ApiResponse<List<BranchLicensePriceRow>>> BranchLicensePrices()
            => ApiResponse<List<BranchLicensePriceRow>>.Ok(await GetListAsync<BranchLicensePriceRow>("sp_BranchLicensePrice_List"));

        public async Task<ApiResponse<int>> SetBranchLicensePrice(SetPriceRequest req, PlatformCaller caller)
        {
            if (CatalogueRules.PriceProblem(req, TimeHelper.IndianNow, needsPlan: false) is { } problem)
                return ApiResponse<int>.Fail(problem);

            var dt = await GetDataTableAsync("sp_BranchLicensePrice_Set", new[]
            {
                SqlParameterHelper.Input("@BillingCycle", req.BillingCycle),
                SqlParameterHelper.Input("@Price", req.Price),
                SqlParameterHelper.Input("@GstPercent", req.GstPercent),
                SqlParameterHelper.Input("@EffectiveFrom", req.EffectiveFrom.Date),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Result(dt, null);
        }

        /// <summary>"deleted" when no company ever used the plan, "deactivated" when it was only switched off.</summary>
        public async Task<ApiResponse<string>> RemovePlan(int planId, PlatformCaller caller)
        {
            if (planId <= 0) return ApiResponse<string>.Fail("Choose the plan.");
            var dt = await GetDataTableAsync("sp_Plan_Remove", new[]
            {
                SqlParameterHelper.Input("@PlanId", planId),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            if (dt.Rows.Count == 0) return ApiResponse<string>.Fail("Could not remove the plan.");
            var row = dt.Rows[0];
            var message = row["Message"]?.ToString() ?? "";
            if (Convert.ToInt32(row["Success"]) != 1)
                return ApiResponse<string>.Fail(message.Length > 0 ? message : "Could not remove the plan.");
            return ApiResponse<string>.Ok(row["Result"]?.ToString() ?? "deleted", message);
        }

        public async Task<ApiResponse<GrantCount>> MenuGrantPreview(int menuId)
        {
            if (menuId <= 0) return ApiResponse<GrantCount>.Fail("Choose the screen.");
            var dt = await GetDataTableAsync("sp_Menu_GrantPreview", new[] { SqlParameterHelper.Input("@MenuId", menuId) });
            return ApiResponse<GrantCount>.Ok(new GrantCount { Companies = dt.Rows.Count == 0 ? 0 : Convert.ToInt32(dt.Rows[0]["Companies"]) });
        }

        public async Task<ApiResponse<GrantCount>> MenuGrant(int menuId, PlatformCaller caller)
        {
            if (menuId <= 0) return ApiResponse<GrantCount>.Fail("Choose the screen.");
            var dt = await GetDataTableAsync("sp_Menu_Grant", new[]
            {
                SqlParameterHelper.Input("@MenuId", menuId),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Granted(dt);
        }

        public async Task<ApiResponse<GrantCount>> FeatureGrantPreview(int planId, string featureKey)
        {
            if (planId <= 0 || string.IsNullOrWhiteSpace(featureKey)) return ApiResponse<GrantCount>.Fail("Choose the plan and the feature.");
            var dt = await GetDataTableAsync("sp_Feature_GrantPreview", new[]
            {
                SqlParameterHelper.Input("@PlanId", planId),
                SqlParameterHelper.Input("@FeatureKey", featureKey.Trim())
            });
            return ApiResponse<GrantCount>.Ok(new GrantCount { Companies = dt.Rows.Count == 0 ? 0 : Convert.ToInt32(dt.Rows[0]["Companies"]) });
        }

        public async Task<ApiResponse<GrantCount>> FeatureGrant(int planId, string featureKey, PlatformCaller caller)
        {
            if (planId <= 0 || string.IsNullOrWhiteSpace(featureKey)) return ApiResponse<GrantCount>.Fail("Choose the plan and the feature.");
            var dt = await GetDataTableAsync("sp_Feature_Grant", new[]
            {
                SqlParameterHelper.Input("@PlanId", planId),
                SqlParameterHelper.Input("@FeatureKey", featureKey.Trim()),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Granted(dt);
        }

        private static ApiResponse<GrantCount> Granted(DataTable dt)
        {
            if (dt.Rows.Count == 0) return ApiResponse<GrantCount>.Fail("Could not give it.");
            var row = dt.Rows[0];
            var message = row["Message"]?.ToString() ?? "";
            if (Convert.ToInt32(row["Success"]) != 1)
                return ApiResponse<GrantCount>.Fail(message.Length > 0 ? message : "Could not give it.");
            return ApiResponse<GrantCount>.Ok(new GrantCount { Companies = Convert.ToInt32(row["Companies"]) }, message);
        }

        public async Task<ApiResponse<List<SalesPartnerDto>>> Partners(string? search, bool includeInactive)
        {
            var q = (search ?? "").Trim();
            if (q.Length > 100) q = q[..100];
            var rows = await GetListAsync<SalesPartnerDto>("sp_SalesPartner_List", new[]
            {
                SqlParameterHelper.Input("@Search", q.Length == 0 ? null : q),
                SqlParameterHelper.Input("@IncludeInactive", includeInactive)
            });
            return ApiResponse<List<SalesPartnerDto>>.Ok(rows);
        }

        public async Task<ApiResponse<int>> SavePartner(SaveSalesPartnerRequest req, PlatformCaller caller)
        {
            if (CatalogueRules.PartnerProblem(req) is { } problem)
                return ApiResponse<int>.Fail(problem);

            var dt = await GetDataTableAsync("sp_SalesPartner_Save", new[]
            {
                SqlParameterHelper.Input("@PartnerId", req.PartnerId),
                SqlParameterHelper.Input("@PartnerCode", req.PartnerCode.Trim()),
                SqlParameterHelper.Input("@PartnerName", req.PartnerName.Trim()),
                SqlParameterHelper.Input("@ContactPerson", req.ContactPerson),
                SqlParameterHelper.Input("@Mobile", req.Mobile),
                SqlParameterHelper.Input("@Email", req.Email),
                SqlParameterHelper.Input("@GSTIN", req.GSTIN),
                SqlParameterHelper.Input("@Address", req.Address),
                SqlParameterHelper.Input("@City", req.City),
                SqlParameterHelper.Input("@State", req.State),
                SqlParameterHelper.Input("@IsActive", req.IsActive),
                SqlParameterHelper.Input("@RowVer", req.PartnerId > 0 ? req.RowVer : null),
                SqlParameterHelper.Input("@SavedBy", caller.PlatformUserId),
                SqlParameterHelper.Input("@Ip", caller.Ip)
            });
            return Result(dt, "PartnerId");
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
