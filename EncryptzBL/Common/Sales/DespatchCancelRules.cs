namespace EncryptzBL.Common.Sales
{
    /// <summary>Cancelling a despatch saved by mistake (59_Cancel_Despatch.sql; the Despatch screen checks the same).</summary>
    public static class DespatchCancelRules
    {
        public const string Cancelled = "Cancelled";
        public const int MaxReason = 500;

        public static bool IsCancelled(string? status)
            => string.Equals(status?.Trim(), Cancelled, StringComparison.OrdinalIgnoreCase);

        /// <summary>The stage of the spare and repair list; anything unknown is what waits for despatch.</summary>
        public static string Stage(string? value)
            => IsCancelled(value) ? Cancelled
             : string.Equals(value?.Trim(), "Despatched", StringComparison.OrdinalIgnoreCase) ? "Despatched"
             : "Pending";

        /// <summary>The problem with the reason, or null when it can be saved.</summary>
        public static string? ReasonProblem(string? reason)
        {
            if (string.IsNullOrWhiteSpace(reason)) return "Please enter the reason.";
            if (reason.Trim().Length > MaxReason) return $"The reason can have at most {MaxReason} characters.";
            return InputSanitizer.Validate(("Reason", reason));
        }
    }
}
