namespace EncryptzBL.DTO_s
{
    /// <summary>What the quick complaint page shows of the company its link is for.</summary>
    public class PublicLinkInfoDto
    {
        public string CompanyName { get; set; } = string.Empty;
        /// <summary>The Print Settings logo (a data URL), or '' when the company has none.</summary>
        public string Logo { get; set; } = string.Empty;
        public List<string> Categories { get; set; } = new();
    }

    /// <summary>An anonymous mobile check: whether it is a customer, and the name masked (A**** H****).</summary>
    public class MobileCheckDto
    {
        public bool Exists { get; set; }
        public string MaskedName { get; set; } = string.Empty;
    }

    /// <summary>A company's customer links (Admin > Customer Links): both carry the same random code.</summary>
    public class CustomerLinksDto
    {
        public string Code { get; set; } = string.Empty;
    }
}
