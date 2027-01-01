using EncryptzAPI.Middleware;
using EncryptzBL.Common;
using EncryptzBL.Common.Tenant;
using EncryptzBL.DTO_s;
using EncryptzBL.Infrastructure.Finance;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace EncryptzAPI.Controllers
{
    /// <summary>
    /// Finance › Settings › Books Lock (page 26, ProjectDB 91, MainDB 114). Everyone with Finance may read the lock date
    /// (the voucher screens show it); locking and reopening need Edit on Finance › Books Lock (the owner always may).
    /// Moving the date back or clearing it reopens the books and needs a reason.
    ///   GET  api/finance/books-lock               the date, who set it and when, the books start
    ///   POST api/finance/books-lock               lock up to a date, or reopen (an earlier date or none, with a reason)
    ///   GET  api/finance/books-lock/count?upTo=   vouchers a new date would add to the locked period
    /// History: GET api/finance/audit/BooksLock?id=0 (FinanceController).
    /// </summary>
    [ApiController]
    [Route("api/finance/books-lock")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceBooksLockController : ControllerBase
    {
        public const string Menu = "/finance/settings/books-lock";

        private readonly IFinanceBooksLockService _lock;
        private readonly TenantContext _tenant;

        public FinanceBooksLockController(IFinanceBooksLockService booksLock, TenantContext tenant)
        {
            _lock = booksLock;
            _tenant = tenant;
        }

        [HttpGet]
        public async Task<IActionResult> Get() => Ok(await _lock.Get(_tenant.CompanyId));

        [HttpPost]
        [MenuRight(Menu, MenuRightKind.Edit)]
        public async Task<IActionResult> Save([FromBody] BooksLockSaveDto dto)
            => Ok(await _lock.Save(_tenant.CompanyId, User.GetTenantUserId(), HttpContext.Connection.RemoteIpAddress?.ToString(), dto ?? new()));

        [HttpGet("count")]
        public async Task<IActionResult> Count([FromQuery] DateTime upTo) => Ok(await _lock.Count(_tenant.CompanyId, upTo));
    }
}
