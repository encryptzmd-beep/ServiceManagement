namespace EncryptzBL.Common.Platform
{
    /// <summary>
    /// Application subscriptions per branch (MainDB 75). Each branch has its own plan for each application;
    /// the plans made before (LocationId NULL) belong to the Head Office, the first branch of the company.
    /// Every active branch after the first gives one user license free.
    /// </summary>
    public static class BranchSubscriptionRules
    {
        /// <summary>The head office: the first branch created (lowest id), active or not; null without branches.</summary>
        public static int? HeadOffice(IEnumerable<int> allLocationIds)
        {
            var ids = allLocationIds.Where(i => i > 0).ToList();
            return ids.Count == 0 ? null : ids.Min();
        }

        /// <summary>The user licenses every active branch after the first gives free.</summary>
        public static int FreeBranchUsers(int activeBranches) => Math.Max(activeBranches - 1, 0);

        /// <summary>
        /// The branches of <paramref name="candidates"/> that do not offer the application: only when the company's
        /// plans are enforced, the head office is known and some branch has a plan for it. A branch is offered when
        /// it has its own plan (the Head Office plan counts for the head office).
        /// </summary>
        public static HashSet<int> WithoutPlan(IEnumerable<int> candidates, int? headOffice, bool limited, bool hasPlan,
            IReadOnlyCollection<int> branchesWithPlan)
        {
            if (!limited || !hasPlan || headOffice == null) return new HashSet<int>();
            return candidates.Where(l => !branchesWithPlan.Contains(l)).ToHashSet();
        }

        /// <summary>The plan of a branch is saved with the branch's id; the head office's is saved as the Head Office plan.</summary>
        public static int? StoredLocation(int? locationId, int? headOffice)
            => locationId is > 0 && locationId != headOffice ? locationId : null;

        /// <summary>Why subscriptions cannot be enforced yet: tenants with active branches that have no plan; null when none.</summary>
        public static string? EnforcementProblem(IReadOnlyList<string> tenantsWithBareBranches)
        {
            if (tenantsWithBareBranches.Count == 0) return null;
            var names = string.Join(", ", tenantsWithBareBranches.Take(5));
            var more = tenantsWithBareBranches.Count > 5 ? $" and {tenantsWithBareBranches.Count - 5} more" : "";
            return $"Some branches have no plan yet: {names}{more}. Give each branch its plans (tenant › Subscriptions) before switching enforcement on.";
        }
    }
}
