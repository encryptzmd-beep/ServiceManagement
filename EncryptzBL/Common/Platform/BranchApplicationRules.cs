using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Platform
{
    /// <summary>
    /// Applications per branch (MainDB 72). A branch with no rows uses every application of the
    /// company; a branch with rows ("Only these") is offered, and opened, only under those.
    /// </summary>
    public static class BranchApplicationRules
    {
        /// <summary>The branch may be opened under the application.</summary>
        public static bool BranchUses(IEnumerable<BranchApplicationRuleDto> rules, int locationId, int moduleId)
        {
            var mine = rules.Where(r => r.LocationId == locationId).ToList();
            return mine.Count == 0 || mine.Any(r => r.ModuleId == moduleId);
        }

        /// <summary>
        /// Why the change cannot be saved, or null. The chosen applications must be the company's,
        /// a reason is needed, and every application of the company must keep at least one active
        /// branch (otherwise nobody could open it).
        /// </summary>
        public static string? SetProblem(
            BranchApplicationsDto current, IReadOnlyCollection<int> activeLocationIds, SetBranchApplicationsRequest req)
        {
            if (req.LocationId <= 0)
                return "Choose a branch.";
            if (string.IsNullOrWhiteSpace(req.Reason))
                return "Give the reason.";

            var chosen = (req.ModuleIds ?? new List<int>()).Distinct().ToList();
            var apps = current.Applications;
            var foreign = chosen.FirstOrDefault(id => apps.All(a => a.ModuleId != id));
            if (foreign != 0)
                return "An application chosen is not one of this company's applications.";

            // the rules after the change
            var after = current.Rules.Where(r => r.LocationId != req.LocationId)
                .Concat(chosen.Select(id => new BranchApplicationRuleDto { LocationId = req.LocationId, ModuleId = id }))
                .ToList();

            // no active branch at all: nobody can enter anyway, the rows only matter later
            if (activeLocationIds.Count == 0)
                return null;

            foreach (var app in apps)
            {
                if (!activeLocationIds.Any(l => BranchUses(after, l, app.ModuleId)))
                    return $"{app.ModuleName} would have no active branch left: keep it in at least one active branch.";
            }
            return null;
        }
    }
}
