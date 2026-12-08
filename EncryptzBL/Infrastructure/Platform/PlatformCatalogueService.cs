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
        Task<ApiResponse<List<UserLicensePriceRow>>> LicensePrices();
        Task<ApiResponse<int>> SetLicensePrice(SetPriceRequest req, PlatformCaller caller);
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
                PlanFeatures = T(4).ToList<CataloguePlanFeature>()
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
