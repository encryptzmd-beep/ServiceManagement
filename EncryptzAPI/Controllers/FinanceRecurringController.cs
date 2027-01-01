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
    /// Duplicate to dates and recurring schedules (page 21). Rights on Finance › Recurring (MainDB 108): View reads the
    /// schedules and batches, Create makes a schedule or a duplicate run, Edit changes, pauses or posts a schedule,
    /// Delete undoes a batch. Making vouchers also needs Create on the voucher's own type (Journal, Receipt …).
    ///   POST api/finance/recurring/duplicate/preview     POST api/finance/recurring/duplicate
    ///   GET  api/finance/recurring                       GET  api/finance/recurring/{id}     GET api/finance/recurring/new?voucherId=
    ///   POST api/finance/recurring                       POST api/finance/recurring/{id}/active
    ///   POST api/finance/recurring/{id}/post             GET  api/finance/recurring/batches  POST api/finance/recurring/batches/{id}/undo
    /// </summary>
    [ApiController]
    [Route("api/finance/recurring")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceRecurringController : ControllerBase
    {
        public const string RecurringMenu = "/finance/vouchers/recurring";

        private readonly IFinanceRecurringService _recurring;
        private readonly IMenuRightsService _menuRights;
        private readonly TenantContext _tenant;

        public FinanceRecurringController(IFinanceRecurringService recurring, IMenuRightsService menuRights, TenantContext tenant)
        {
            _recurring = recurring;
            _menuRights = menuRights;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private int Branch() => _tenant.LocationId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        /// <summary>The menu of each voucher type that can be copied.</summary>
        public static string? MenuOf(int type) => type switch
        {
            VoucherRules.Journal => FinanceVouchersController.JournalMenu,
            VoucherRules.Contra => FinanceVouchersController.ContraMenu,
            VoucherRules.Receipt => FinanceVouchersController.ReceiptMenu,
            VoucherRules.Payment => FinanceVouchersController.PaymentMenu,
            VoucherRules.CreditNote => FinanceVouchersController.CreditNoteMenu,
            VoucherRules.DebitNote => FinanceVouchersController.DebitNoteMenu,
            _ => null,
        };

        /// <summary>Create on a voucher type, read as MenuRightFilter reads it.</summary>
        private async Task<Func<int, bool>> CanCreate()
        {
            int? location = int.TryParse(User.FindFirst("LocationId")?.Value, out var loc) && loc > 0 ? loc : null;
            var rights = await _menuRights.GetRights(MainIdentity.UserId(User), Company(), "ACCOUNTS", User.FindFirst("PlatformAdmin")?.Value == "true", location);
            return type => MenuOf(type) is { } path && FinanceMenuRightsDto.Of(rights, path).Create;
        }

        [HttpPost("duplicate/preview")]
        [MenuRight(RecurringMenu, MenuRightKind.Create)]
        public async Task<IActionResult> DuplicatePreview([FromBody] DuplicateRequestDto dto)
            => Ok(await _recurring.DuplicatePreview(Company(), Branch(), Caller(), dto, await CanCreate()));

        [HttpPost("duplicate")]
        [MenuRight(RecurringMenu, MenuRightKind.Create)]
        public async Task<IActionResult> Duplicate([FromBody] DuplicateRequestDto dto)
            => Ok(await _recurring.Duplicate(Company(), Branch(), Caller(), Ip(), dto, await CanCreate()));

        [HttpGet]
        [MenuRight(RecurringMenu, MenuRightKind.View)]
        public async Task<IActionResult> List() => Ok(await _recurring.Schedules(Company(), Branch()));

        [HttpGet("{id:int}")]
        [MenuRight(RecurringMenu, MenuRightKind.View)]
        public async Task<IActionResult> Get(int id) => Ok(await _recurring.Schedule(Company(), Branch(), id));

        [HttpGet("new")]
        [MenuRight(RecurringMenu, MenuRightKind.Create)]
        public async Task<IActionResult> New([FromQuery] int voucherId) => Ok(await _recurring.NewSchedule(Company(), Branch(), voucherId));

        /// <summary>Create for a new schedule, Edit for a change (by ScheduleId).</summary>
        [HttpPost]
        [MenuRight(RecurringMenu, MenuRightKind.Save, IdProperty = nameof(RecurringScheduleDto.ScheduleId))]
        public async Task<IActionResult> Save([FromBody] RecurringScheduleDto dto)
            => Ok(await _recurring.SaveSchedule(Company(), Branch(), Caller(), dto, await CanCreate()));

        [HttpPost("{id:int}/active")]
        [MenuRight(RecurringMenu, MenuRightKind.Edit)]
        public async Task<IActionResult> SetActive(int id, [FromBody] RecurringActiveDto dto)
            => Ok(await _recurring.SetActive(Company(), Branch(), Caller(), id, dto?.IsActive ?? false));

        [HttpPost("{id:int}/post")]
        [MenuRight(RecurringMenu, MenuRightKind.Edit)]
        public async Task<IActionResult> Post(int id, [FromBody] RecurringPostDto? dto)
            => Ok(await _recurring.Post(Company(), Branch(), Caller(), Ip(), id, dto ?? new RecurringPostDto(), await CanCreate()));

        [HttpGet("batches")]
        [MenuRight(RecurringMenu, MenuRightKind.View)]
        public async Task<IActionResult> Batches() => Ok(await _recurring.Batches(Company(), Branch()));

        /// <summary>The fourth tick of Finance › Recurring (Delete in Users &amp; Roles) undoes a batch.</summary>
        [HttpPost("batches/{id:int}/undo")]
        [MenuRight(RecurringMenu, MenuRightKind.Delete)]
        public async Task<IActionResult> Undo(int id, [FromBody] BatchUndoDto dto)
            => Ok(await _recurring.Undo(Company(), Branch(), Caller(), Ip(), id, dto));
    }
}
