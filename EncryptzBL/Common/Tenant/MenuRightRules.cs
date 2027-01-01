namespace EncryptzBL.Common.Tenant
{
    /// <summary>What an action needs on its menu. Save: Create for a new record, Edit for an existing one.</summary>
    public enum MenuRightKind { Create, Edit, Delete, Save, View }

    public sealed record MenuRightRow(string Path, bool CanView, bool CanCreate, bool CanEdit, bool CanDelete);

    /// <summary>The rules of user rights, apart from where the rights are read.</summary>
    public static class MenuRightRules
    {
        /// <summary>The database holds both "sales/orders" and "/complaints/list".</summary>
        public static string NormalizePath(string? path) => (path ?? "").Trim().Trim('/').ToLowerInvariant();

        /// <summary>
        /// The module whose menu a page is in. The addresses did not change when Sales and Supply Chain became
        /// modules of their own, so the path alone does not say it. The UI has the same rule (module-paths.ts).
        /// </summary>
        public static string ModuleOf(string path)
        {
            var p = NormalizePath(path);
            if (p == "crm" || p.StartsWith("crm/")) return "CRM";
            if (p == "finance" || p.StartsWith("finance/")) return "ACCOUNTS";
            if (p == "consultancy" || p.StartsWith("consultancy/")) return "JOBCONSULTANCY";
            if (p == "hr" || p.StartsWith("hr/")) return "PAYROLL";
            if (Under(p, "sales/warranty")) return "SERVICE";
            if (SupplyChain.Any(page => Under(p, page))) return "SUPPLYCHAIN";
            if (Under(p, "sales")) return "SALES";
            return "SERVICE";
        }

        private static readonly string[] SupplyChain =
        {
            "sales/despatch", "sales/reports/pending", "sales/reports/despatch", "sales/reports/modes", "products", "spare-parts"
        };

        private static bool Under(string path, string page) => path == page || path.StartsWith(page + "/", StringComparison.Ordinal);

        /// <summary>A missing row, or a right not ticked, is no access. Every right needs View as well.</summary>
        public static bool Has(MenuRightRow? row, MenuRightKind kind, bool? isNewRecord = null)
        {
            if (row == null || !row.CanView) return false;
            return kind switch
            {
                MenuRightKind.View => true,
                MenuRightKind.Create => row.CanCreate,
                MenuRightKind.Edit => row.CanEdit,
                MenuRightKind.Delete => row.CanDelete,
                // the kind of record is not known: both rights are needed
                MenuRightKind.Save => isNewRecord == true ? row.CanCreate : isNewRecord == false ? row.CanEdit : row.CanCreate && row.CanEdit,
                _ => false
            };
        }
    }
}
