using System.Data;
using Microsoft.Data.SqlClient;
using EncryptzBL.Common;
using EncryptzBL.Common.Tenant;

namespace EncryptzBL.Infrastructure.User.Modules
{
    public sealed record UserMenuRights(bool FullAccess, IReadOnlyDictionary<string, MenuRightRow> Rows, IReadOnlySet<string> OutsidePlan)
    {
        public UserMenuRights(bool fullAccess, IReadOnlyDictionary<string, MenuRightRow> rows) : this(fullAccess, rows, new HashSet<string>()) { }
    }

    public interface IMenuRightsService
    {
        /// <summary>Read on every call: a right an administrator removes stops working at once.</summary>
        /// <param name="locationId">The branch the user works in (token claim): the screens of that branch's plan (MainDB 75); null = any plan.</param>
        Task<UserMenuRights> GetRights(int userId, int companyId, string moduleKey, bool isPlatformAdmin, int? locationId = null);
    }

    public sealed class MenuRightsService : BaseRepository, IMenuRightsService
    {
        private static readonly UserMenuRights None = new(false, new Dictionary<string, MenuRightRow>());

        public MenuRightsService(MainDbHelper db) : base(db) { }

        public async Task<UserMenuRights> GetRights(int userId, int companyId, string moduleKey, bool isPlatformAdmin, int? locationId = null)
        {
            if (isPlatformAdmin) return new UserMenuRights(true, None.Rows);
            if (userId <= 0 || companyId <= 0) return None;

            var actor = await GetDataTableAsync("sp_CompanyAccess_GetActor", new[]
            {
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@UserId", userId)
            });
            if (actor == null || actor.Rows.Count == 0) return None;   // not an active member
            var location = locationId is > 0 ? locationId : null;
            var outside = await OutsidePlan(companyId, moduleKey, location);
            if (Convert.ToBoolean(actor.Rows[0]["IsTenantAdmin"])) return new UserMenuRights(true, None.Rows, outside);

            var menus = await GetDataTableAsync("sp_User_GetMenusForCompany", new[]
            {
                SqlParameterHelper.Input("@UserId", userId),
                SqlParameterHelper.Input("@CompanyId", companyId),
                SqlParameterHelper.Input("@ModuleKey", moduleKey),
                SqlParameterHelper.Input("@LocationId", location)
            });

            var rows = new Dictionary<string, MenuRightRow>();
            foreach (DataRow r in menus?.Rows.Cast<DataRow>() ?? Enumerable.Empty<DataRow>())
            {
                var path = MenuRightRules.NormalizePath(r["MenuPath"]?.ToString());
                if (path.Length == 0) continue;
                rows[path] = new MenuRightRow(path, Flag(r, "CanView"), Flag(r, "CanCreate"), Flag(r, "CanEdit"), Flag(r, "CanDelete"));
            }
            return new UserMenuRights(false, rows, outside);
        }

        /// <summary>Screens the company's plan does not include. Empty when MainDB script 66 is not run yet.</summary>
        private async Task<IReadOnlySet<string>> OutsidePlan(int companyId, string moduleKey, int? locationId)
        {
            var set = new HashSet<string>();
            try
            {
                var dt = await GetDataTableAsync("sp_Company_MenusOutsidePlan", new[]
                {
                    SqlParameterHelper.Input("@CompanyId", companyId),
                    SqlParameterHelper.Input("@ModuleKey", moduleKey),
                    SqlParameterHelper.Input("@LocationId", locationId)
                });
                foreach (DataRow r in dt?.Rows.Cast<DataRow>() ?? Enumerable.Empty<DataRow>())
                {
                    var path = MenuRightRules.NormalizePath(r["MenuPath"]?.ToString());
                    if (path.Length > 0) set.Add(path);
                }
            }
            catch (SqlException ex) when (ex.Number is 4121 or 208 or 2812)
            {
            }
            return set;
        }

        private static bool Flag(DataRow r, string column) => r[column] != DBNull.Value && Convert.ToBoolean(r[column]);
    }
}
