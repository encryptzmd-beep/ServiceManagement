using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using EncryptzBL.Infrastructure.User.Modules;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › Inventory › Closing Stock (page 38): the value of the branch's stock on a date, entered by the user; the
    /// Profit &amp; Loss and the Balance Sheet use it. The company, the branch and the person come from the token. Rights on the
    /// menu Finance Closing Stock (MainDB 125); the stock's own value at cost is sent only with View on Finance Stock Value.
    ///   GET    api/finance/closing-stock
    ///   GET    api/finance/closing-stock/value?asOn=
    ///   POST   api/finance/closing-stock
    ///   DELETE api/finance/closing-stock/{id}?version=
    /// History: GET api/finance/audit/ClosingStock?id= (FinanceController).
    /// </summary>
    [ApiController]
    [Route("api/finance/closing-stock")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceClosingStockController : ControllerBase
    {
        public const string Menu = "/finance/inventory/closing-stock";

        private readonly IFinanceClosingStockService _stock;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public FinanceClosingStockController(IFinanceClosingStockService stock, IMenuRightsService rights, TenantContext tenant)
        {
            _stock = stock;
            _rights = rights;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        private async Task<bool> MaySeeValue()
        {
            int? location = int.TryParse(User.FindFirst("LocationId")?.Value, out var loc) && loc > 0 ? loc : null;
            var rights = await _rights.GetRights(MainIdentity.UserId(User), _tenant.CompanyId, "ACCOUNTS",
                User.FindFirst("PlatformAdmin")?.Value == "true", location);
            return FinanceMenuRightsDto.Of(rights, FinanceStockReportController.ValueMenu).View;
        }

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Page() => Ok(await _stock.Page(_tenant.CompanyId, _tenant.LocationId, await MaySeeValue()));

        [HttpGet("value")]
        [MenuRight(FinanceStockReportController.ValueMenu, MenuRightKind.View)]
        public async Task<IActionResult> Value([FromQuery] DateTime? asOn) => Ok(await _stock.Value(_tenant.CompanyId, _tenant.LocationId, asOn));

        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Save, IdProperty = nameof(ClosingStockDto.ClosingStockId))]
        public async Task<IActionResult> Save([FromBody] ClosingStockDto dto) => Ok(await _stock.Save(_tenant.CompanyId, _tenant.LocationId, Caller(), Ip(), dto));

        [HttpDelete("{id:int}")]
        [MenuRight(Menu, MenuRightKind.Delete)]
        public async Task<IActionResult> Delete(int id, [FromQuery] long version) => Ok(await _stock.Delete(_tenant.CompanyId, _tenant.LocationId, Caller(), Ip(), id, version));
    }
}
