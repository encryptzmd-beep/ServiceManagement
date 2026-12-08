using System.Data;

namespace EncryptzBL.Common.Tenant
{
    public sealed record SubscriptionSweepResult(bool Enforced, int EnteredGrace, int DroppedToFree, int Reminders, IReadOnlyList<int> Companies);

    /// <summary>
    /// The daily move of subscriptions (MainDB sp_Subscription_Sweep): Trial / Active past the end
    /// date → Grace, Grace past its end → the product's Free plan, and the reminders 7, 3 and 1 days
    /// before an end date. Does nothing while enforcement is off. Safe to run any number of times.
    /// </summary>
    public interface ISubscriptionSweepStore
    {
        Task<SubscriptionSweepResult> RunAsync(DateTime? today = null);
    }

    public sealed class SubscriptionSweepStore : BaseRepository, ISubscriptionSweepStore
    {
        public SubscriptionSweepStore(MainDbHelper db) : base(db) { }

        public async Task<SubscriptionSweepResult> RunAsync(DateTime? today = null)
        {
            var ds = await GetDataSetAsync("sp_Subscription_Sweep", new[]
            {
                SqlParameterHelper.Input("@Today", today?.Date)
            });
            if (ds.Tables.Count == 0 || ds.Tables[0].Rows.Count == 0)
                return new SubscriptionSweepResult(false, 0, 0, 0, Array.Empty<int>());
            var r = ds.Tables[0].Rows[0];
            var companies = ds.Tables.Count > 1
                ? ds.Tables[1].AsEnumerable().Select(x => Convert.ToInt32(x["CompanyId"])).ToList()
                : new List<int>();
            return new SubscriptionSweepResult(Convert.ToBoolean(r["Enforced"]), Convert.ToInt32(r["EnteredGrace"]),
                Convert.ToInt32(r["DroppedToFree"]), Convert.ToInt32(r["Reminders"]), companies);
        }
    }
}
