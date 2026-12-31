using System.Security.Claims;
using EncryptzAPI.Middleware;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › Banking › Bank Reconciliation (page 56): a bank account in the books beside the statement of the bank.
    /// The tenant and the person come from the token; only for who may open every branch that uses the account. No voucher is changed.
    ///   GET  api/finance/bank-reconciliation?ledgerId&amp;to              the account on a day
    ///   GET  …/cleared | choices | statements                          what is cleared; entries for a line; imported files
    ///   POST …/clear | clear-older | same | match | undo                clear dates and matches
    ///   POST …/old | old/remove                                        an entry from before the books
    ///   POST …/preview | import | take-back                             the statement; the browser reads the file with the template
    ///   GET, POST …/templates, POST …/templates/remove                  how the file of a bank is read
    /// </summary>
    [ApiController]
    [Route("api/finance/bank-reconciliation")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceBankRecController : ControllerBase
    {
        public const string Menu = "/finance/banking/reconciliation";
        private const long MostBytes = 12_000_000;

        private readonly IFinanceBankRecService _bank;
        private readonly TenantContext _tenant;

        public FinanceBankRecController(IFinanceBankRecService bank, TenantContext tenant) { _bank = bank; _tenant = tenant; }

        private Gstr1Caller Who() => new(_tenant.CompanyId, _tenant.LocationId, _tenant.MainUserId, BranchAccessRules.HasEveryBranch(User.FindFirst(ClaimTypes.Role)?.Value));
        private int Me() => User.GetTenantUserId();
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        [HttpGet]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Day([FromQuery] int ledgerId, [FromQuery] DateTime? to) => Ok(await _bank.Day(Who(), ledgerId, to));

        [HttpGet("cleared")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Cleared([FromQuery] int ledgerId, [FromQuery] DateTime? to, [FromQuery] string? find, [FromQuery] int skip) => Ok(await _bank.Cleared(Who(), ledgerId, to, find, skip));

        [HttpGet("choices")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Choices([FromQuery] int ledgerId, [FromQuery] int lineId) => Ok(await _bank.Choices(Who(), ledgerId, lineId));

        [HttpGet("statements")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Statements([FromQuery] int ledgerId) => Ok(await _bank.Statements(Who(), ledgerId));

        [HttpPost("clear")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Clear([FromBody] BankClearDto dto) => Ok(await _bank.Clear(Who(), Me(), Ip(), dto));

        [HttpPost("clear-older")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> ClearOlder([FromBody] BankOlderDto dto) => Ok(await _bank.ClearOlder(Who(), Me(), Ip(), dto));

        [HttpPost("same")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Same([FromBody] BankSameDto dto) => Ok(await _bank.Same(Who(), Me(), Ip(), dto));

        [HttpPost("match")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Match([FromBody] BankLedgerDto dto) => Ok(await _bank.Match(Who(), Me(), Ip(), dto));

        [HttpPost("undo")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Undo([FromBody] BankUndoDto dto) => Ok(await _bank.Undo(Who(), Me(), Ip(), dto));

        [HttpPost("old")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> OldSave([FromBody] BankOldEntryDto dto) => Ok(await _bank.OldSave(Who(), Me(), Ip(), dto));

        [HttpPost("old/remove")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> OldRemove([FromBody] BankUndoDto dto) => Ok(await _bank.OldRemove(Who(), Me(), Ip(), dto));

        [HttpPost("preview")]
        [MenuRight(Menu, MenuRightKind.Create)]
        [RequestSizeLimit(MostBytes)]
        public async Task<IActionResult> Preview([FromBody] BankImportDto dto) => Ok(await _bank.Preview(Who(), dto));

        [HttpPost("import")]
        [MenuRight(Menu, MenuRightKind.Create)]
        [RequestSizeLimit(MostBytes)]
        public async Task<IActionResult> Import([FromBody] BankImportDto dto) => Ok(await _bank.Import(Who(), Me(), Ip(), dto));

        [HttpPost("take-back")]
        [MenuRight(Menu, MenuRightKind.Create)]
        public async Task<IActionResult> TakeBack([FromBody] BankUndoDto dto) => Ok(await _bank.TakeBack(Who(), Me(), Ip(), dto));

        [HttpGet("templates")]
        [MenuRight(Menu, MenuRightKind.View)]
        public async Task<IActionResult> Templates() => Ok(await _bank.Templates(Who()));

        [HttpPost("templates")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> TemplateSave([FromBody] BankTemplateDto dto) => Ok(await _bank.TemplateSave(Who(), Me(), Ip(), dto));

        [HttpPost("templates/remove")]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> TemplateRemove([FromBody] BankUndoDto dto) => Ok(await _bank.TemplateRemove(Who(), Me(), Ip(), dto.Id));
    }
}
