namespace EncryptzBL.Common.Service
{
    /// <summary>
    /// Checks before a ticket is set to Work Completed by hand (Mark Resolved, or a status change
    /// on the ticket page). A technician's own completion does not come this way.
    /// </summary>
    public static class ComplaintResolveRules
    {
        public const string WorkCompleted = "WorkCompleted";
        /// <summary>The tenant setting (Settings › Service Workflow), off by default.</summary>
        public const string NeedsTechnicianSetting = "Service.ResolveNeedsTechnician";

        public const string NoReason = "Enter a reason to resolve the ticket.";
        public const string NoTechnicianWork =
            "No technician has worked on this ticket. Assign a technician and complete the job first.";

        /// <summary>
        /// Why the ticket may not be resolved, or null when it may.
        /// </summary>
        /// <param name="reason">The reason typed by the person resolving it.</param>
        /// <param name="needsTechnician">The tenant setting is switched on.</param>
        /// <param name="completedAssignments">Assignments of the ticket marked Completed.</param>
        public static string? Problem(string? reason, bool needsTechnician, int completedAssignments)
        {
            if (string.IsNullOrWhiteSpace(reason)) return NoReason;
            if (needsTechnician && completedAssignments <= 0) return NoTechnicianWork;
            return null;
        }

        /// <summary>A setting value of true, 1 or yes (as the procedures read it).</summary>
        public static bool IsOn(string? value)
            => (value ?? "").Trim().ToLowerInvariant() is "true" or "1" or "yes";
    }
}
