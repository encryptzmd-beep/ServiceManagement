using System.Globalization;
using System.Text.Json;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.DTO_s;
using Microsoft.Data.SqlClient;

namespace EncryptzBL.Infrastructure.Finance
{
    /// <summary>The GST of the item lines of a voucher (F3.5). The item vouchers call Compute before they save.</summary>
    public interface IFinanceGstService
    {
        /// <summary>Reads the branch, party, items, rates and rounding, then runs the engine. Nothing is saved.</summary>
        Task<ApiResponse<GstResultDto>> Preview(int companyId, GstPreviewDto dto);
    }

    /// <summary>
    /// On the company database (ProjectDB 89: fin.sp_Gst_Context) and the HSN list the tenant uses (standard: MainDB 113;
    /// own: fin.sp_Hsn_RatesOn). The arithmetic is in <see cref="GstEngine"/>.
    /// </summary>
    public sealed class FinanceGstService : BaseRepository, IFinanceGstService
    {
        private readonly IFinanceHsnService _hsn;

        public FinanceGstService(DbHelper db, IFinanceHsnService hsn) : base(db) { _hsn = hsn; }

        private static SqlParameter In(string name, object? value) => SqlParameterHelper.Input(name, value ?? DBNull.Value);

        public async Task<ApiResponse<GstResultDto>> Preview(int companyId, GstPreviewDto dto)
        {
            try
            {
                if (dto == null || dto.LocationId <= 0) return ApiResponse<GstResultDto>.Fail("Choose the branch.");
                if (dto.Date == default) return ApiResponse<GstResultDto>.Fail("Give the voucher date.");
                if (dto.Side is not (GstEngine.Outward or GstEngine.Inward)) return ApiResponse<GstResultDto>.Fail("Side must be 1 (sales) or 2 (purchase).");
                var lines = dto.Lines ?? new List<GstLineInput>();
                if (lines.Count > GstEngine.MaxLines) return ApiResponse<GstResultDto>.Fail($"At most {GstEngine.MaxLines} lines in one voucher.");

                var itemIds = lines.Select(l => l.ItemId).Where(id => id > 0).Distinct().ToList();
                var ds = await GetDataSetAsync("fin.sp_Gst_Context", new[]
                {
                    In("@CompanyId", companyId), In("@LocationId", dto.LocationId), In("@LedgerId", dto.PartyLedgerId is > 0 ? dto.PartyLedgerId : null),
                    In("@ItemIds", JsonSerializer.Serialize(itemIds)), In("@AsOn", dto.Date.Date),
                });
                var branch = ds.Tables[0].ToList<GstBranchInfo>().FirstOrDefault();
                if (branch == null) return ApiResponse<GstResultDto>.Fail("Choose the branch.");
                var party = ds.Tables[1].ToList<GstPartyInfo>().FirstOrDefault();
                if (dto.PartyLedgerId is > 0 && party == null) return ApiResponse<GstResultDto>.Fail("Party ledger not found.");
                if (dto.PartyLocationId is > 0)
                {
                    var other = (await GetDataSetAsync("fin.sp_Gst_Context", new[] { In("@CompanyId", companyId), In("@LocationId", dto.PartyLocationId), In("@AsOn", dto.Date.Date) })).Tables[0].ToList<GstBranchInfo>().FirstOrDefault();
                    if (other == null) return ApiResponse<GstResultDto>.Fail("Choose the branch.");
                    party = new GstPartyInfo { Name = other.Name, Gstin = other.Gstin, RegType = other.RegType, StateCode = other.StateCode };
                }
                var items = ds.Tables[2].ToList<GstItemInfo>().ToDictionary(i => i.ItemId);
                var rounding = decimal.TryParse(ds.Tables[3].Rows.Count > 0 ? ds.Tables[3].Rows[0]["Rounding"]?.ToString() : "0",
                    NumberStyles.Number, CultureInfo.InvariantCulture, out var step) ? step : 0;

                var codes = items.Values.Where(i => i.Taxability == GstEngine.Taxable && !string.IsNullOrWhiteSpace(i.HsnCode)).Select(i => i.HsnCode!);
                var rates = await _hsn.RatesOn(companyId, codes, dto.Date);

                var result = GstEngine.Compute(new GstContext
                {
                    Date = dto.Date, Side = dto.Side, Branch = branch, Party = party, PlaceOfSupply = dto.PlaceOfSupply,
                    ReverseCharge = dto.ReverseCharge, SupplyType = dto.SupplyType, ShipToState = dto.ShipToState, ShipToThirdParty = dto.ShipToThirdParty,
                    Rounding = rounding, Lines = lines, Items = items, Rates = rates,
                });
                return ApiResponse<GstResultDto>.Ok(result, result.Problems.Count == 0 ? "OK" : result.Problems[0]);
            }
            catch (SqlException ex) when (ex.Number == 2812 || ex.Number == 208) { return ApiResponse<GstResultDto>.Fail(FinanceService.NotSetUp); }
        }
    }
}
