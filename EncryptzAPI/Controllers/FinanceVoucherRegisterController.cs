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
    /// Finance › Vouchers › Voucher Register (page 19). Read only. The company and the branch come from the token (the branch
    /// chosen at the top of the screen). View on Finance › Voucher Register (MainDB 105); the tenant admin always may. Each voucher
    /// type is shown, opened and printed only when the caller may also view its own page (Journal, Contra, Receipt, Payment).
    ///   GET api/finance/vouchers/register/months?from=&amp;to=&amp;types=
    ///   GET api/finance/vouchers/register?from=&amp;to=&amp;types=&amp;ledgerId=&amp;amountFrom=&amp;amountTo=&amp;status=&amp;costCentreId=&amp;finProjectId=&amp;seriesId=&amp;enteredBy=&amp;search=&amp;skip=&amp;take=
    ///   GET api/finance/vouchers/print?ids=12,15,9      the vouchers for one print, at most 200
    /// </summary>
    [ApiController]
    [Route("api/finance/vouchers")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceVoucherRegisterController : ControllerBase
    {
        public const string Menu = "/finance/vouchers/register";

        /// <summary>Each voucher type and the page whose View right lets the caller see it in the register.</summary>
        public static readonly IReadOnlyList<(int type, string menu)> TypeMenus = new[]
        {
            (VoucherRules.Receipt, FinanceVouchersController.ReceiptMenu), (VoucherRules.Payment, FinanceVouchersController.PaymentMenu),
            (VoucherRules.Journal, FinanceVouchersController.JournalMenu), (VoucherRules.Contra, FinanceVouchersController.ContraMenu),
            (VoucherRules.CreditNote, FinanceVouchersController.CreditNoteMenu), (VoucherRules.DebitNote, FinanceVouchersController.DebitNoteMenu),
        };

        private readonly IFinanceReportService _reports;
        private readonly IFinanceVoucherService _vouchers;
        private readonly IMenuRightsService _rights;
        private readonly TenantContext _tenant;

        public FinanceVoucherRegisterController(IFinanceReportService reports, IFinanceVoucherService vouchers, IMenuRightsService rights, TenantContext tenant)
        {
            _reports = reports;
            _vouchers = vouchers;
            _rights = rights;
            _tenant = tenant;
        }

        /// <summary>The voucher types whose page View right the rights give.</summary>
        public static List<int> AllowedTypes(UserMenuRights rights)
            => TypeMenus.Where(t => FinanceMenuRightsDto.Of(rights, t.menu).View).Select(t => t.type).ToList();

        private async Task<List<int>> Allowed()
        {
            // read as MenuRightFilter reads them (FinanceController.Me does the same)
            int? location = int.TryParse(User.FindFirst("LocationId")?.Value, out var loc) && loc > 0 ? loc : null;
            var rights = await _rights.GetRights(MainIdentity.UserId(User), _tenant.CompanyId, "ACCOUNTS",
                User.FindFirst("PlatformAdmin")?.Value == "true", location);
            return AllowedTypes(rights);
        }

        [HttpGet("register/months")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Months([FromQuery] VoucherRegisterQueryDto q)
            => Ok(await _reports.VoucherRegisterMonths(_tenant.CompanyId, _tenant.LocationId, q, await Allowed()));

        [HttpGet("register")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Register([FromQuery] VoucherRegisterQueryDto q)
            => Ok(await _reports.VoucherRegister(_tenant.CompanyId, _tenant.LocationId, q, await Allowed()));

        [HttpGet("print")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Print([FromQuery] string? ids)
        {
            var (list, problem) = FinanceVoucherService.PrintIds(ids);
            if (problem != null) return Ok(ApiResponse<List<VoucherDto>>.Fail(problem));
            return Ok(await _vouchers.GetMany(_tenant.CompanyId, _tenant.LocationId, await Allowed(), list));
        }
    }
}
