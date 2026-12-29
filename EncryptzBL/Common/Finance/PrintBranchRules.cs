using EncryptzBL.DTO_s;

namespace EncryptzBL.Common.Finance
{
    /// <summary>
    /// The branch in the letterhead of a Finance print: the legal name, address and GSTIN of the branch that sells, never those of
    /// another branch. The keys are read by finance-print.ts beside the Print.* settings.
    /// </summary>
    public static class PrintBranchRules
    {
        public static Dictionary<string, string> Keys(PrintBranchDto? b)
        {
            var map = new Dictionary<string, string>();
            if (b == null) return map;
            map["Branch.Name"] = b.LocationName.Trim();
            map["Branch.LegalName"] = b.LegalName?.Trim() ?? "";
            map["Branch.Address"] = Address(b);
            map["Branch.GSTIN"] = b.GstRegType == 3 ? "" : b.GSTIN?.Trim() ?? "";
            map["Branch.HeadOffice"] = b.IsHeadOffice ? "1" : "0";
            map["Branch.Unregistered"] = b.GstRegType == 3 ? "1" : "0";
            return map;
        }

        /// <summary>The invoice address, else the branch's address and city; with the PIN when it is not in it.</summary>
        public static string Address(PrintBranchDto b)
        {
            var text = string.Join(", ", (b.InvoiceAddress ?? "").Split('\n').Select(l => l.Trim().TrimEnd(',')).Where(l => l.Length > 0));
            if (text.Length == 0)
            {
                text = string.Join(", ", (b.Address ?? "").Split('\n').Select(l => l.Trim().TrimEnd(',')).Where(l => l.Length > 0));
                var city = b.City?.Trim() ?? "";
                if (city.Length > 0 && !text.Contains(city, StringComparison.OrdinalIgnoreCase)) text = text.Length == 0 ? city : text + ", " + city;
            }
            var pin = b.InvoicePin?.Trim() ?? "";
            return pin.Length > 0 && text.Length > 0 && !text.Contains(pin) ? text + " - " + pin : text;
        }
    }
}
