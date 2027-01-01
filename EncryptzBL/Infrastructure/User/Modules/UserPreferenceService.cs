using System.Data;
using EncryptzBL.Common;

namespace EncryptzBL.Infrastructure.User.Modules
{
    /// <summary>A person's own screen choices, kept against the person in the main database (MainDB 121).</summary>
    public interface IUserPreferenceService
    {
        /// <summary>The person's stored value of a key, or null (none stored, or MainDB 121 not run yet).</summary>
        Task<string?> Get(int userId, string key);

        /// <summary>Adds or changes the value. False when the person is not an active user.</summary>
        Task<bool> Set(int userId, string key, string value);
    }

    public sealed class UserPreferenceService : BaseRepository, IUserPreferenceService
    {
        public UserPreferenceService(MainDbHelper db) : base(db) { }

        public async Task<string?> Get(int userId, string key)
        {
            if (userId <= 0) return null;
            try
            {
                var t = await GetDataTableAsync("sp_UserPreference_Get", new[]
                {
                    SqlParameterHelper.Input("@UserId", userId),
                    SqlParameterHelper.Input("@Prefix", key)
                });
                foreach (DataRow r in t?.Rows.Cast<DataRow>() ?? Enumerable.Empty<DataRow>())
                    if (string.Equals(r["PrefKey"]?.ToString(), key, StringComparison.OrdinalIgnoreCase))
                        return r["PrefValue"]?.ToString();
                return null;
            }
            catch (Microsoft.Data.SqlClient.SqlException)
            {
                return null;   // script 121 not run yet: the default shows, nothing breaks
            }
        }

        public async Task<bool> Set(int userId, string key, string value)
        {
            if (userId <= 0) return false;
            var saved = await ExecuteScalarAsync("sp_UserPreference_Set", new[]
            {
                SqlParameterHelper.Input("@UserId", userId),
                SqlParameterHelper.Input("@PrefKey", key),
                SqlParameterHelper.Input("@PrefValue", value)
            });
            return saved != null && saved != DBNull.Value && Convert.ToBoolean(saved);
        }
    }
}
