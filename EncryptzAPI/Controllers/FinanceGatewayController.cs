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
    /// Finance › Gateway, the Finance home (page 60). Read only. The tenant and the branch come from the token. Each part needs View on the
    /// report it is taken from, so the home never shows what the report would refuse; Recent shows only the voucher types the caller may view.
    ///   GET api/finance/gateway/money | dues | openings | recurring | reorder | batches | stock-cost | recent
    /// </summary>
    [ApiController]
    [Route("api/finance/gateway")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceGatewayController : ControllerBase
    {
        public const string OpeningsMenu = "/finance/masters/openings";

        /// <summary>Each voucher type without items and the page whose View right shows it (a note with items: ReturnMenus).</summary>
        public static readonly IReadOnlyList<(int type, string menu)> TypeMenus = FinanceVoucherRegisterController.TypeMenus.Concat(new[]
        {
            (1, FinanceSalesInvoiceController.Menu), (2, FinancePurchaseController.Menu), (10, FinanceOrdersController.Menu), (11, FinanceDeliveryNoteController.Menu), (12, FinanceGrvController.Menu),
            (13, FinanceStockJournalController.Menu), (14, FinanceStockCountController.Menu), (15, FinanceBranchTransferController.Menu), (16, FinanceBranchTransferController.Menu),
            (17, FinanceJobWorkController.Menu), (18, FinanceJobWorkController.Menu), (20, FinanceGodownTransferController.Menu), (21, FinanceProjectMaterialController.Menu), (22, FinanceProjectMaterialController.Menu),
        }).ToList();
        public static readonly IReadOnlyList<(int type, string menu)> ReturnMenus = new[] { (VoucherRules.CreditNote, FinanceSalesReturnController.Menu), (VoucherRules.DebitNote, FinancePurchaseReturnController.Menu) };

        private readonly IFinanceGatewayService _gateway;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public FinanceGatewayController(IFinanceGatewayService gateway, IMenuRightsService rights, TenantContext tenant) { _gateway = gateway; _rights = rights; _tenant = tenant; }

        public static List<int> Allowed(UserMenuRights rights, IReadOnlyList<(int type, string menu)> menus)
            => menus.Where(t => FinanceMenuRightsDto.Of(rights, t.menu).View).Select(t => t.type).ToList();

        [HttpGet("money")]
        [MenuRight(FinanceReportsController.CashBankMenu, MenuRightKind.View)]
        public async Task<IActionResult> Money() => Ok(await _gateway.Money(_tenant.CompanyId, _tenant.LocationId));

        [HttpGet("dues")]
        [MenuRight(FinanceReportsController.OutstandingMenu, MenuRightKind.View)]
        public async Task<IActionResult> Dues() => Ok(await _gateway.Dues(_tenant.CompanyId, _tenant.LocationId));

        [HttpGet("openings")]
        [MenuRight(OpeningsMenu, MenuRightKind.View)]
        public async Task<IActionResult> Openings() => Ok(await _gateway.Openings(_tenant.CompanyId, _tenant.LocationId, User.GetTenantUserId()));

        [HttpGet("recurring")]
        [MenuRight(FinanceRecurringController.RecurringMenu, MenuRightKind.View)]
        public async Task<IActionResult> Recurring() => Ok(await _gateway.Recurring(_tenant.CompanyId, _tenant.LocationId));

        [HttpGet("reorder")]
        [MenuRight(FinanceStockReportController.AnalysisMenu, MenuRightKind.View)]
        public async Task<IActionResult> Reorder() => Ok(await _gateway.Reorder(_tenant.CompanyId, _tenant.LocationId));

        [HttpGet("batches")]
        [MenuRight(FinanceStockReportController.BatchMenu, MenuRightKind.View)]
        public async Task<IActionResult> Batches() => Ok(await _gateway.Batches(_tenant.CompanyId, _tenant.LocationId));

        [HttpGet("stock-cost")]
        [MenuRight(FinanceStockReportController.ValueMenu, MenuRightKind.View)]
        public async Task<IActionResult> StockCost() => Ok(await _gateway.StockCost(_tenant.CompanyId, _tenant.LocationId));

        [HttpGet("recent")]
        public async Task<IActionResult> Recent()
        {
            // read as MenuRightFilter reads them (FinanceController.Me does the same)
            int? location = int.TryParse(User.FindFirst("LocationId")?.Value, out var loc) && loc > 0 ? loc : null;
            var rights = await _rights.GetRights(MainIdentity.UserId(User), _tenant.CompanyId, "ACCOUNTS", User.FindFirst("PlatformAdmin")?.Value == "true", location);
            return Ok(await _gateway.Recent(_tenant.CompanyId, _tenant.LocationId, Allowed(rights, TypeMenus), Allowed(rights, ReturnMenus)));
        }
    }
}
