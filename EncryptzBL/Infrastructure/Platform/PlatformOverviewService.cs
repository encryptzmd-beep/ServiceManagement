using System.Data;
using EncryptzBL.Common;
using EncryptzBL.DTO_s;

namespace EncryptzBL.Infrastructure.Platform
{
    /// <summary>What the caller may see on the overview: one flag per block.</summary>
    public sealed record OverviewAccess(bool Tenants, bool Money, bool Support)
    {
        public bool Any => Tenants || Money || Support;
    }

    /// <summary>
    /// The overview dashboard of the platform console (/platform, MainDB 69): needs attention,
    /// key figures, trends and two short lists. Read only. Each block is filled only for a caller
    /// with its permission (tenants.view, invoices.view, support.tickets).
    /// </summary>
    public interface IPlatformOverviewService
    {
        Task<ApiResponse<PlatformOverview>> Get(PlatformOverviewQuery query, OverviewAccess access);
    }

    public sealed class PlatformOverviewService : BaseRepository, IPlatformOverviewService
    {
        private readonly IPlatformBillingService _billing;
        private readonly ITenantHealthService _health;

        public PlatformOverviewService(MainDbHelper db, IPlatformBillingService billing, ITenantHealthService health) : base(db)
        {
            _billing = billing;
            _health = health;
        }

        public async Task<ApiResponse<PlatformOverview>> Get(PlatformOverviewQuery query, OverviewAccess access)
        {
            query ??= new();
            int? partnerId = query.PartnerId is > 0 ? query.PartnerId : null;
            int? moduleId = query.ModuleId is > 0 ? query.ModuleId : null;
            if (!access.Any) return ApiResponse<PlatformOverview>.Ok(new PlatformOverview { Today = TimeHelper.IndianNow.Date });

            var ds = await GetDataSetAsync("sp_PlatformOverview", new[]
            {
                SqlParameterHelper.Input("@PartnerId", partnerId),
                SqlParameterHelper.Input("@ModuleId", moduleId)
            });
            if (ds.Tables.Count < 8) return ApiResponse<PlatformOverview>.Fail("The overview could not be read.");

            PlatformDashboardTiles? tiles = null;
            var atRisk = 0;
            if (access.Tenants || access.Money)
            {
                var res = await _billing.Dashboard(new PlatformDashboardQuery { PartnerId = partnerId, ModuleId = moduleId });
                tiles = res.Success ? res.Data : null;
            }
            if (access.Tenants)
            {
                var res = await _health.List(new TenantHealthQuery { Filter = "AtRisk", PartnerId = partnerId });
                var rows = res.Success ? res.Data ?? new() : new();
                if (moduleId != null && rows.Count > 0)
                {
                    // the health list knows no application: keep the tenants with a subscription to it
                    var inModule = await _billing.DashboardList(new PlatformDashboardQuery { Tile = "ActiveTenants", PartnerId = partnerId, ModuleId = moduleId });
                    var ids = (inModule.Data ?? new()).Select(r => r.CompanyId).ToHashSet();
                    rows = rows.Where(r => ids.Contains(r.CompanyId)).ToList();
                }
                atRisk = rows.Count;
            }
            return ApiResponse<PlatformOverview>.Ok(Assemble(ds, tiles, atRisk, access));
        }

        /// <summary>Puts the overview together from the eight result sets of sp_PlatformOverview, the dashboard tiles and the at-risk count.</summary>
        public static PlatformOverview Assemble(DataSet ds, PlatformDashboardTiles? tiles, int atRisk, OverviewAccess access)
        {
            var f = ds.Tables[0].ToList<OverviewFigures>().FirstOrDefault() ?? new OverviewFigures { Today = TimeHelper.IndianNow.Date };
            var o = new PlatformOverview { Today = f.Today };

            if (access.Tenants)
            {
                o.Tenants = new OverviewTenants
                {
                    ActiveTenants = tiles?.ActiveTenants ?? 0,
                    NewThisMonth = f.NewThisMonth,
                    TrialsRunning = f.TrialsRunning,
                    TrialsEnding = tiles?.TrialsEnding ?? 0,
                    InGrace = tiles?.InGrace ?? 0,
                    Expiring30 = f.Expiring30,
                    UpgradeRequests = tiles?.UpgradeRequests ?? 0,
                    ProvisionFailed = tiles?.ProvisionFailed ?? 0,
                    Suspended = tiles?.Suspended ?? 0,
                    AtRisk = atRisk,
                    ActiveUsers7 = f.ActiveUsers7,
                    ActiveUsersBefore7 = f.ActiveUsersBefore7,
                    NewByMonth = ds.Tables[2].ToList<OverviewMonthCount>(),
                    ByState = ds.Tables[4].ToList<OverviewStateCount>(),
                    ByModule = ds.Tables[5].ToList<OverviewModuleCount>(),
                    EndingSoon = ds.Tables[6].ToList<OverviewEndingRow>()
                };
            }
            if (access.Money)
            {
                o.Money = new OverviewMoney
                {
                    ReceivedThisMonth = tiles?.ReceivedThisMonth ?? 0,
                    ReceivedLastMonth = f.ReceivedLastMonth,
                    ByMonth = ds.Tables[1].ToList<OverviewMonthAmount>()
                };
            }
            if (access.Support)
            {
                o.Support = new OverviewSupport
                {
                    New = f.TicketsNew,
                    UrgentNew = f.TicketsUrgentNew,
                    Unassigned = f.TicketsUnassigned,
                    Open = f.TicketsOpen,
                    Opened7 = f.TicketsOpened7,
                    OpenedBefore7 = f.TicketsOpenedBefore7,
                    ByWeek = ds.Tables[3].ToList<OverviewWeekTickets>(),
                    Latest = ds.Tables[7].ToList<OverviewTicketRow>()
                };
            }
            return o;
        }
    }
}
