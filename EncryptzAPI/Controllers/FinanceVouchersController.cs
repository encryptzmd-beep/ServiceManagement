using EncryptzAPI.Middleware;
using EncryptzBL.Common.Finance;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Vouchers (page 9): the shell, first used by Journal. The company, the person and the branch come from
    /// the token (the branch chosen at the top of the screen); a voucher of another branch is not shown or changed.
    /// Rights on Finance › Journal (MainDB 95) for api/finance/vouchers, and on Finance › Contra (MainDB 96) for
    /// api/finance/vouchers/contra: View reads, Create adds, Edit changes, the fourth tick (Delete) cancels. A voucher
    /// of another type is not shown or changed through a page's endpoints. Receipt (MainDB 97) at api/finance/vouchers/receipt, Payment (MainDB 98) at api/finance/vouchers/payment,
    /// with the open bills of a party at api/finance/vouchers/receipt/open-bills/{ledgerId}. Credit Note and Debit Note (MainDB 108) at
    /// api/finance/vouchers/credit-note and api/finance/vouchers/debit-note (page 21). The tenant admin always may.
    ///   GET  api/finance/vouchers/new?type=5&amp;date=      series, next number, default date, last narrations
    ///   GET  api/finance/vouchers?type=5&amp;from&amp;to&amp;search&amp;cancelled&amp;skip
    ///   GET  api/finance/vouchers/{id}                  POST api/finance/vouchers
    ///   POST api/finance/vouchers/{id}/cancel           GET  api/finance/vouchers/{id}/history
    ///   GET  api/finance/ledgers/{id}/balance?exclude=  the line panel
    /// </summary>
    [ApiController]
    [Route("api/finance")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceVouchersController : ControllerBase
    {
        public const string JournalMenu = "/finance/vouchers/journal";
        public const string ContraMenu = "/finance/vouchers/contra";
        public const string ReceiptMenu = "/finance/vouchers/receipt";
        public const string PaymentMenu = "/finance/vouchers/payment";
        public const string CreditNoteMenu = "/finance/vouchers/credit-note";
        public const string DebitNoteMenu = "/finance/vouchers/debit-note";

        private readonly IFinanceVoucherService _vouchers;
        private readonly TenantContext _tenant;

        public FinanceVouchersController(IFinanceVoucherService vouchers, TenantContext tenant)
        {
            _vouchers = vouchers;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private int Branch() => _tenant.LocationId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        // ── Journal (type 5): rights on Finance › Journal ──

        [HttpGet("vouchers/new")]   // the list needs it too: View is enough, the save asks for Create
        [MenuRight(JournalMenu, MenuRightKind.View)]
        public Task<IActionResult> NewVoucher([FromQuery] DateTime? date = null) => New(VoucherRules.Journal, date);

        [HttpGet("vouchers")]
        [MenuRight(JournalMenu, MenuRightKind.View)]
        public Task<IActionResult> List([FromQuery] VoucherListQueryDto q) => ListOf(VoucherRules.Journal, q);

        [HttpGet("vouchers/{id:int}")]
        [MenuRight(JournalMenu, MenuRightKind.View)]
        public Task<IActionResult> Get(int id) => GetOf(VoucherRules.Journal, id);

        [HttpGet("vouchers/{id:int}/history")]
        [MenuRight(JournalMenu, MenuRightKind.View)]
        public Task<IActionResult> History(int id) => HistoryOf(VoucherRules.Journal, id);

        /// <summary>Create for a new voucher, Edit for a change (by VoucherId).</summary>
        [HttpPost("vouchers")]
        [MenuRight(JournalMenu, MenuRightKind.Save, IdProperty = nameof(VoucherDto.VoucherId))]
        public Task<IActionResult> Save([FromBody] VoucherDto dto) => SaveOf(VoucherRules.Journal, dto);

        /// <summary>The fourth tick of Finance › Journal (Delete in Users &amp; Roles) cancels.</summary>
        [HttpPost("vouchers/{id:int}/cancel")]
        [MenuRight(JournalMenu, MenuRightKind.Delete)]
        public Task<IActionResult> Cancel(int id, [FromBody] VoucherCancelDto dto) => CancelOf(VoucherRules.Journal, id, dto);

        // ── Contra (type 6, page 10): rights on Finance › Contra ──

        [HttpGet("vouchers/contra/new")]   // the list needs it too: View is enough, the save asks for Create
        [MenuRight(ContraMenu, MenuRightKind.View)]
        public Task<IActionResult> ContraNew([FromQuery] DateTime? date = null) => New(VoucherRules.Contra, date);

        [HttpGet("vouchers/contra")]
        [MenuRight(ContraMenu, MenuRightKind.View)]
        public Task<IActionResult> ContraList([FromQuery] VoucherListQueryDto q) => ListOf(VoucherRules.Contra, q);

        [HttpGet("vouchers/contra/{id:int}")]
        [MenuRight(ContraMenu, MenuRightKind.View)]
        public Task<IActionResult> ContraGet(int id) => GetOf(VoucherRules.Contra, id);

        [HttpGet("vouchers/contra/{id:int}/history")]
        [MenuRight(ContraMenu, MenuRightKind.View)]
        public Task<IActionResult> ContraHistory(int id) => HistoryOf(VoucherRules.Contra, id);

        [HttpPost("vouchers/contra")]
        [MenuRight(ContraMenu, MenuRightKind.Save, IdProperty = nameof(VoucherDto.VoucherId))]
        public Task<IActionResult> ContraSave([FromBody] VoucherDto dto) => SaveOf(VoucherRules.Contra, dto);

        [HttpPost("vouchers/contra/{id:int}/cancel")]
        [MenuRight(ContraMenu, MenuRightKind.Delete)]
        public Task<IActionResult> ContraCancel(int id, [FromBody] VoucherCancelDto dto) => CancelOf(VoucherRules.Contra, id, dto);

        // ── Receipt (type 3, page 11): rights on Finance › Receipt ──

        [HttpGet("vouchers/receipt/new")]   // the list needs it too: View is enough, the save asks for Create
        [MenuRight(ReceiptMenu, MenuRightKind.View)]
        public Task<IActionResult> ReceiptNew([FromQuery] DateTime? date = null) => New(VoucherRules.Receipt, date);

        [HttpGet("vouchers/receipt")]
        [MenuRight(ReceiptMenu, MenuRightKind.View)]
        public Task<IActionResult> ReceiptList([FromQuery] VoucherListQueryDto q) => ListOf(VoucherRules.Receipt, q);

        [HttpGet("vouchers/receipt/{id:int}")]
        [MenuRight(ReceiptMenu, MenuRightKind.View)]
        public Task<IActionResult> ReceiptGet(int id) => GetOf(VoucherRules.Receipt, id);

        [HttpGet("vouchers/receipt/{id:int}/history")]
        [MenuRight(ReceiptMenu, MenuRightKind.View)]
        public Task<IActionResult> ReceiptHistory(int id) => HistoryOf(VoucherRules.Receipt, id);

        [HttpPost("vouchers/receipt")]
        [MenuRight(ReceiptMenu, MenuRightKind.Save, IdProperty = nameof(VoucherDto.VoucherId))]
        public Task<IActionResult> ReceiptSave([FromBody] VoucherDto dto) => SaveOf(VoucherRules.Receipt, dto);

        [HttpPost("vouchers/receipt/{id:int}/cancel")]
        [MenuRight(ReceiptMenu, MenuRightKind.Delete)]
        public Task<IActionResult> ReceiptCancel(int id, [FromBody] VoucherCancelDto dto) => CancelOf(VoucherRules.Receipt, id, dto);

        /// <summary>The bills a party owes at this branch (a receipt settles them); exclude = the receipt being changed.</summary>
        [HttpGet("vouchers/receipt/open-bills/{ledgerId:int}")]
        [MenuRight(ReceiptMenu, MenuRightKind.View)]
        public async Task<IActionResult> ReceiptOpenBills(int ledgerId, [FromQuery] int? exclude = null)
            => Ok(await _vouchers.OpenBills(Company(), Branch(), ledgerId, "D", exclude));

        // ── Payment (type 4, page 12): rights on Finance › Payment ──

        [HttpGet("vouchers/payment/new")]   // the list needs it too: View is enough, the save asks for Create
        [MenuRight(PaymentMenu, MenuRightKind.View)]
        public Task<IActionResult> PaymentNew([FromQuery] DateTime? date = null) => New(VoucherRules.Payment, date);

        [HttpGet("vouchers/payment")]
        [MenuRight(PaymentMenu, MenuRightKind.View)]
        public Task<IActionResult> PaymentList([FromQuery] VoucherListQueryDto q) => ListOf(VoucherRules.Payment, q);

        [HttpGet("vouchers/payment/{id:int}")]
        [MenuRight(PaymentMenu, MenuRightKind.View)]
        public Task<IActionResult> PaymentGet(int id) => GetOf(VoucherRules.Payment, id);

        [HttpGet("vouchers/payment/{id:int}/history")]
        [MenuRight(PaymentMenu, MenuRightKind.View)]
        public Task<IActionResult> PaymentHistory(int id) => HistoryOf(VoucherRules.Payment, id);

        [HttpPost("vouchers/payment")]
        [MenuRight(PaymentMenu, MenuRightKind.Save, IdProperty = nameof(VoucherDto.VoucherId))]
        public Task<IActionResult> PaymentSave([FromBody] VoucherDto dto) => SaveOf(VoucherRules.Payment, dto);

        [HttpPost("vouchers/payment/{id:int}/cancel")]
        [MenuRight(PaymentMenu, MenuRightKind.Delete)]
        public Task<IActionResult> PaymentCancel(int id, [FromBody] VoucherCancelDto dto) => CancelOf(VoucherRules.Payment, id, dto);

        /// <summary>What the tenant owes a party at this branch (a payment settles it: suppliers' bills, a customer's advance); exclude = the payment being changed.</summary>
        [HttpGet("vouchers/payment/open-bills/{ledgerId:int}")]
        [MenuRight(PaymentMenu, MenuRightKind.View)]
        public async Task<IActionResult> PaymentOpenBills(int ledgerId, [FromQuery] int? exclude = null)
            => Ok(await _vouchers.OpenBills(Company(), Branch(), ledgerId, "C", exclude));

        // ── Credit Note (type 7, page 21): rights on Finance › Credit Note ──

        [HttpGet("vouchers/credit-note/new")]   // the list needs it too: View is enough, the save asks for Create
        [MenuRight(CreditNoteMenu, MenuRightKind.View)]
        public Task<IActionResult> CreditNoteNew([FromQuery] DateTime? date = null) => New(VoucherRules.CreditNote, date);

        [HttpGet("vouchers/credit-note")]
        [MenuRight(CreditNoteMenu, MenuRightKind.View)]
        public Task<IActionResult> CreditNoteList([FromQuery] VoucherListQueryDto q) => ListOf(VoucherRules.CreditNote, q);

        [HttpGet("vouchers/credit-note/{id:int}")]
        [MenuRight(CreditNoteMenu, MenuRightKind.View)]
        public Task<IActionResult> CreditNoteGet(int id) => GetOf(VoucherRules.CreditNote, id);

        [HttpGet("vouchers/credit-note/{id:int}/history")]
        [MenuRight(CreditNoteMenu, MenuRightKind.View)]
        public Task<IActionResult> CreditNoteHistory(int id) => HistoryOf(VoucherRules.CreditNote, id);

        [HttpPost("vouchers/credit-note")]
        [MenuRight(CreditNoteMenu, MenuRightKind.Save, IdProperty = nameof(VoucherDto.VoucherId))]
        public Task<IActionResult> CreditNoteSave([FromBody] VoucherDto dto) => SaveOf(VoucherRules.CreditNote, dto);

        [HttpPost("vouchers/credit-note/{id:int}/cancel")]
        [MenuRight(CreditNoteMenu, MenuRightKind.Delete)]
        public Task<IActionResult> CreditNoteCancel(int id, [FromBody] VoucherCancelDto dto) => CancelOf(VoucherRules.CreditNote, id, dto);

        /// <summary>The bills a customer owes at this branch (the note credits them); exclude = the note being changed.</summary>
        [HttpGet("vouchers/credit-note/open-bills/{ledgerId:int}")]
        [MenuRight(CreditNoteMenu, MenuRightKind.View)]
        public async Task<IActionResult> CreditNoteOpenBills(int ledgerId, [FromQuery] int? exclude = null)
            => Ok(await _vouchers.OpenBills(Company(), Branch(), ledgerId, "D", exclude));

        // ── Debit Note (type 8, page 21): rights on Finance › Debit Note ──

        [HttpGet("vouchers/debit-note/new")]   // the list needs it too: View is enough, the save asks for Create
        [MenuRight(DebitNoteMenu, MenuRightKind.View)]
        public Task<IActionResult> DebitNoteNew([FromQuery] DateTime? date = null) => New(VoucherRules.DebitNote, date);

        [HttpGet("vouchers/debit-note")]
        [MenuRight(DebitNoteMenu, MenuRightKind.View)]
        public Task<IActionResult> DebitNoteList([FromQuery] VoucherListQueryDto q) => ListOf(VoucherRules.DebitNote, q);

        [HttpGet("vouchers/debit-note/{id:int}")]
        [MenuRight(DebitNoteMenu, MenuRightKind.View)]
        public Task<IActionResult> DebitNoteGet(int id) => GetOf(VoucherRules.DebitNote, id);

        [HttpGet("vouchers/debit-note/{id:int}/history")]
        [MenuRight(DebitNoteMenu, MenuRightKind.View)]
        public Task<IActionResult> DebitNoteHistory(int id) => HistoryOf(VoucherRules.DebitNote, id);

        [HttpPost("vouchers/debit-note")]
        [MenuRight(DebitNoteMenu, MenuRightKind.Save, IdProperty = nameof(VoucherDto.VoucherId))]
        public Task<IActionResult> DebitNoteSave([FromBody] VoucherDto dto) => SaveOf(VoucherRules.DebitNote, dto);

        [HttpPost("vouchers/debit-note/{id:int}/cancel")]
        [MenuRight(DebitNoteMenu, MenuRightKind.Delete)]
        public Task<IActionResult> DebitNoteCancel(int id, [FromBody] VoucherCancelDto dto) => CancelOf(VoucherRules.DebitNote, id, dto);

        /// <summary>What the tenant owes a supplier at this branch (the note debits it); exclude = the note being changed.</summary>
        [HttpGet("vouchers/debit-note/open-bills/{ledgerId:int}")]
        [MenuRight(DebitNoteMenu, MenuRightKind.View)]
        public async Task<IActionResult> DebitNoteOpenBills(int ledgerId, [FromQuery] int? exclude = null)
            => Ok(await _vouchers.OpenBills(Company(), Branch(), ledgerId, "C", exclude));

        // the type comes from the route (its right was checked), never from the caller
        private async Task<IActionResult> New(int type, DateTime? date) => Ok(await _vouchers.NewVoucher(Company(), Branch(), Caller(), type, date));
        private async Task<IActionResult> ListOf(int type, VoucherListQueryDto q)
        {
            q ??= new VoucherListQueryDto();
            q.Type = type;
            return Ok(await _vouchers.List(Company(), Branch(), q));
        }
        private async Task<IActionResult> GetOf(int type, int id) => Ok(await _vouchers.Get(Company(), Branch(), type, id));
        private async Task<IActionResult> HistoryOf(int type, int id) => Ok(await _vouchers.History(Company(), Branch(), type, id));
        private async Task<IActionResult> SaveOf(int type, VoucherDto dto) => Ok(await _vouchers.Save(Company(), Branch(), Caller(), Ip(), type, dto));
        private async Task<IActionResult> CancelOf(int type, int id, VoucherCancelDto dto) => Ok(await _vouchers.Cancel(Company(), Branch(), Caller(), Ip(), type, id, dto));

        [HttpGet("ledgers/{id:int}/balance")]
        public async Task<IActionResult> LedgerBalance(int id, [FromQuery] int? exclude = null)
            => Ok(await _vouchers.LedgerBalance(Company(), Branch(), id, exclude));
    }
}
