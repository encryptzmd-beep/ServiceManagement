using System.Security.Claims;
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
    /// Finance (application ACCOUNTS). Page 1: Finance Settings. The person and the company come from
    /// the token, never from the request. Everyone with Finance may read; only the owner (company admin)
    /// changes settings.
    ///   GET  api/finance/me                    PUT api/finance/me/theme
    ///   GET  api/finance/settings              PUT api/finance/settings
    ///   GET  api/finance/structure             branches, cost centres, projects
    ///   PUT  api/finance/branches/{id}         GST details and code of a branch
    ///   POST api/finance/cost-centres          POST api/finance/projects
    ///   GET  api/finance/series                POST api/finance/series     POST api/finance/series/preview
    ///   POST api/finance/series/user-default
    ///   GET  api/finance/approval-rules        POST api/finance/approval-rules
    ///   GET  api/finance/audit/{entity}?id=
    /// </summary>
    [ApiController]
    [Route("api/finance")]
    [Authorize]
    [AppModule("ACCOUNTS")]
    public class FinanceController : ControllerBase
    {
        public const string OwnerOnly = "Only the owner (company admin) can change Finance Settings.";

        private readonly IFinanceService _finance;
        private readonly TenantContext _tenant;

        public FinanceController(IFinanceService finance, TenantContext tenant)
        {
            _finance = finance;
            _tenant = tenant;
        }

        private int Caller() => User.GetTenantUserId();
        private int Company() => _tenant.CompanyId;
        private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();

        /// <summary>Decided by the token's role, never by the request.</summary>
        private bool IsOwner() => ModuleAccess.IsCompanyAdminRole(User.FindFirst(ClaimTypes.Role)?.Value);

        private IActionResult Refused() => StatusCode(StatusCodes.Status403Forbidden, ApiResponse<object>.Fail(OwnerOnly));

        [HttpGet("me")]
        public async Task<IActionResult> Me([FromServices] EncryptzBL.Infrastructure.User.Modules.IMenuRightsService menuRights, [FromServices] IFinanceBooksLockService booksLock,
            [FromServices] EncryptzBL.Infrastructure.User.Modules.IUserPreferenceService prefs)
        {
            var settings = await _finance.GetSettings(Company());
            // read as MenuRightFilter reads them, so a screen offers only what the save will allow
            int? location = int.TryParse(User.FindFirst("LocationId")?.Value, out var loc) && loc > 0 ? loc : null;
            var rights = await menuRights.GetRights(MainIdentity.UserId(User), Company(), "ACCOUNTS",
                User.FindFirst("PlatformAdmin")?.Value == "true", location);
            var locked = await booksLock.Get(Company());
            var theme = FinanceThemeRules.OrDefault(await prefs.Get(MainIdentity.UserId(User), FinanceThemeRules.Key));
            return Ok(ApiResponse<FinanceMeDto>.Ok(new FinanceMeDto
            {
                UserId = Caller(),
                IsOwner = IsOwner(),
                Enabled = settings.Success && settings.Data!.Values.GetValueOrDefault("Finance.Enabled") == "1",
                Groups = FinanceMenuRightsDto.Of(rights, "/finance/masters/groups"),
                Ledgers = FinanceMenuRightsDto.Of(rights, "/finance/masters/ledgers"),
                Openings = FinanceMenuRightsDto.Of(rights, "/finance/masters/openings"),
                Units = FinanceMenuRightsDto.Of(rights, "/finance/masters/units"),
                Godowns = FinanceMenuRightsDto.Of(rights, "/finance/masters/godowns"),
                Salesman = FinanceMenuRightsDto.Of(rights, "/finance/masters/salesman"),
                AuditTrail = FinanceMenuRightsDto.Of(rights, FinanceAuditTrailController.Menu),
                Journal = FinanceMenuRightsDto.Of(rights, FinanceVouchersController.JournalMenu),
                Contra = FinanceMenuRightsDto.Of(rights, FinanceVouchersController.ContraMenu),
                Receipt = FinanceMenuRightsDto.Of(rights, FinanceVouchersController.ReceiptMenu),
                Payment = FinanceMenuRightsDto.Of(rights, FinanceVouchersController.PaymentMenu),
                LedgerReport = FinanceMenuRightsDto.Of(rights, FinanceReportsController.LedgerMenu),
                Daybook = FinanceMenuRightsDto.Of(rights, FinanceReportsController.DaybookMenu),
                TrialBalance = FinanceMenuRightsDto.Of(rights, FinanceReportsController.TrialBalanceMenu),
                CashBank = FinanceMenuRightsDto.Of(rights, FinanceReportsController.CashBankMenu),
                ProfitLoss = FinanceMenuRightsDto.Of(rights, FinanceReportsController.ProfitLossMenu),
                BalanceSheet = FinanceMenuRightsDto.Of(rights, FinanceReportsController.BalanceSheetMenu),
                VoucherRegister = FinanceMenuRightsDto.Of(rights, FinanceVoucherRegisterController.Menu),
                Outstanding = FinanceMenuRightsDto.Of(rights, FinanceReportsController.OutstandingMenu),
                Accounts = FinanceMenuRightsDto.Of(rights, FinanceReportsController.AccountsMenu),
                CreditNote = FinanceMenuRightsDto.Of(rights, FinanceVouchersController.CreditNoteMenu),
                DebitNote = FinanceMenuRightsDto.Of(rights, FinanceVouchersController.DebitNoteMenu),
                Recurring = FinanceMenuRightsDto.Of(rights, FinanceRecurringController.RecurringMenu),
                Hsn = FinanceMenuRightsDto.Of(rights, FinanceHsnController.Menu),
                Items = FinanceMenuRightsDto.Of(rights, FinanceItemsController.Menu),
                ItemGroups = FinanceMenuRightsDto.Of(rights, FinanceItemGroupsController.Menu),
                PriceLists = FinanceMenuRightsDto.Of(rights, FinancePriceListsController.Menu),
                BooksLock = FinanceMenuRightsDto.Of(rights, FinanceBooksLockController.Menu),
                PurchaseOrder = FinanceMenuRightsDto.Of(rights, FinanceOrdersController.Menu),
                GoodsReceived = FinanceMenuRightsDto.Of(rights, FinanceGrvController.Menu),
                Purchase = FinanceMenuRightsDto.Of(rights, FinancePurchaseController.Menu),
                PurchaseReturn = FinanceMenuRightsDto.Of(rights, FinancePurchaseReturnController.Menu),
                SalesInvoice = FinanceMenuRightsDto.Of(rights, FinanceSalesInvoiceController.Menu),
                DeliveryNote = FinanceMenuRightsDto.Of(rights, FinanceDeliveryNoteController.Menu),
                SalesReturn = FinanceMenuRightsDto.Of(rights, FinanceSalesReturnController.Menu),
                SalesRegister = FinanceMenuRightsDto.Of(rights, FinanceGstRegisterController.SalesMenu),
                PurchaseRegister = FinanceMenuRightsDto.Of(rights, FinanceGstRegisterController.PurchaseMenu),
                StockSummary = FinanceMenuRightsDto.Of(rights, FinanceStockReportController.Menu),
                StockValue = FinanceMenuRightsDto.Of(rights, FinanceStockReportController.ValueMenu),
                ClosingStock = FinanceMenuRightsDto.Of(rights, FinanceClosingStockController.Menu),
                PhysicalStock = FinanceMenuRightsDto.Of(rights, FinanceStockCountController.Menu),
                GodownTransfer = FinanceMenuRightsDto.Of(rights, FinanceGodownTransferController.Menu),
                StockJournal = FinanceMenuRightsDto.Of(rights, FinanceStockJournalController.Menu),
                Bom = FinanceMenuRightsDto.Of(rights, FinanceBomController.Menu),
                BranchTransfer = FinanceMenuRightsDto.Of(rights, FinanceBranchTransferController.Menu),
                JobWork = FinanceMenuRightsDto.Of(rights, FinanceJobWorkController.Menu),
                ProjectMaterial = FinanceMenuRightsDto.Of(rights, FinanceProjectMaterialController.Menu),
                ProjectStatement = FinanceMenuRightsDto.Of(rights, FinanceProjectStatementController.Menu),
                Gstr1 = FinanceMenuRightsDto.Of(rights, FinanceGstr1Controller.Menu),
                Gstr3b = FinanceMenuRightsDto.Of(rights, FinanceGstr3bController.Menu),
                GstFiled = FinanceMenuRightsDto.Of(rights, FinanceGstFiledController.Menu),
                HsnSummary = FinanceMenuRightsDto.Of(rights, FinanceHsnSummaryController.Menu),
                Gstr2b = FinanceMenuRightsDto.Of(rights, FinanceGstr2bController.Menu),
                BankRec = FinanceMenuRightsDto.Of(rights, FinanceBankRecController.Menu),
                Cheques = FinanceMenuRightsDto.Of(rights, FinanceChequeController.Menu),
                NumberGaps = FinanceMenuRightsDto.Of(rights, FinanceNumberGapController.Menu),
                BatchExpiry = FinanceMenuRightsDto.Of(rights, FinanceStockReportController.BatchMenu),
                SerialTracking = FinanceMenuRightsDto.Of(rights, FinanceStockReportController.SerialMenu),
                StockAnalysis = FinanceMenuRightsDto.Of(rights, FinanceStockReportController.AnalysisMenu),
                GrossProfit = FinanceMenuRightsDto.Of(rights, FinanceStockReportController.ProfitMenu),
                LockedUpTo = locked.Success ? locked.Data!.LockedUpTo : null,
                Theme = theme,
            }));
        }

        /// <summary>The person chooses how Finance looks; kept against the person (MainDB 121), for every device.</summary>
        [HttpPut("me/theme")]
        public async Task<IActionResult> SaveTheme([FromBody] FinanceThemeDto dto, [FromServices] EncryptzBL.Infrastructure.User.Modules.IUserPreferenceService prefs)
        {
            var theme = FinanceThemeRules.Parse(dto?.Theme);
            if (theme == null) return BadRequest(ApiResponse<object>.Fail("Choose one of the themes: " + string.Join(", ", FinanceThemeRules.All) + "."));
            var userId = MainIdentity.UserId(User);
            if (userId <= 0) return StatusCode(StatusCodes.Status403Forbidden, ApiResponse<object>.Fail("Sign in to keep a theme."));
            var saved = await prefs.Set(userId, FinanceThemeRules.Key, theme);
            return saved ? Ok(ApiResponse<string>.Ok(theme)) : BadRequest(ApiResponse<object>.Fail("The theme could not be kept."));
        }

        /// <summary>The letterhead keys of Settings › Print, which every Finance print is framed in.</summary>
        public static readonly string[] PrintHeaderKeys =
        {
            "Print.CompanyName", "Print.CompanyGSTIN", "Print.CompanyMSME", "Print.CompanyPhone", "Print.CompanyEmail", "Print.CompanyAddress",
            "Print.CompanyLogo", "Print.HeaderMode", "Print.HeaderText", "Print.HeaderImage", "Print.FooterMode", "Print.FooterText", "Print.FooterImage",
        };

        /// <summary>
        /// Read only, for every Finance user: the tenant's letterhead (name, address, GSTIN, logo, header and footer) and, as Branch.*,
        /// the branch the print is of: the branch worked in, or @branch (a transfer sent by another branch).
        /// Bank details, terms and the rest of Settings › Print are not sent; changing them stays with the admin.
        /// </summary>
        [HttpGet("print-header")]
        public async Task<IActionResult> PrintHeader([FromServices] EncryptzBL.Infrastructure.Settings.Modules.ISettingsService settings, [FromQuery] int branch = 0)
        {
            var rows = await settings.GetAll("Print");
            var map = rows.Where(r => PrintHeaderKeys.Contains(r.SettingKey))
                .ToDictionary(r => r.SettingKey, r => r.SettingValue ?? string.Empty);
            if (branch <= 0) int.TryParse(User.FindFirst("LocationId")?.Value, out branch);
            foreach (var (key, value) in EncryptzBL.Common.Finance.PrintBranchRules.Keys(await _finance.GetPrintBranch(Company(), branch))) map[key] = value;
            return Ok(ApiResponse<Dictionary<string, string>>.Ok(map));
        }

        [HttpGet("settings")]
        public async Task<IActionResult> GetSettings()
        {
            // new branches get their cost centre, project and series the first time the page opens
            await _finance.EnsureDefaults(Company(), Caller());
            return Ok(await _finance.GetSettings(Company()));
        }

        [HttpPut("settings")]
        public async Task<IActionResult> SaveSettings([FromBody] FinanceSettingsSaveDto dto)
            => IsOwner() ? Ok(await _finance.SaveSettings(Company(), Caller(), Ip(), dto)) : Refused();

        [HttpGet("structure")]
        public async Task<IActionResult> GetStructure([FromQuery] bool includeInactive = false)
            => Ok(await _finance.GetStructure(Company(), includeInactive));

        [HttpPut("branches/{id:int}")]
        public async Task<IActionResult> SaveBranch(int id, [FromBody] FinanceBranchDto dto)
        {
            if (!IsOwner()) return Refused();
            dto.LocationId = id;
            return Ok(await _finance.SaveBranch(Company(), Caller(), Ip(), dto));
        }

        [HttpPost("cost-centres")]
        public async Task<IActionResult> SaveCostCentre([FromBody] CostCentreDto dto)
            => IsOwner() ? Ok(await _finance.SaveCostCentre(Company(), Caller(), Ip(), dto)) : Refused();

        [HttpPost("projects")]
        public async Task<IActionResult> SaveProject([FromBody] FinProjectDto dto)
            => IsOwner() ? Ok(await _finance.SaveProject(Company(), Caller(), Ip(), dto)) : Refused();

        [HttpGet("series")]
        public async Task<IActionResult> GetSeries() => Ok(await _finance.GetSeries(Company()));

        /// <summary>The number a series would give today; changes nothing.</summary>
        [HttpPost("series/preview")]
        public IActionResult PreviewSeries([FromBody] VoucherSeriesDto dto)
            => Ok(ApiResponse<SeriesPreviewDto>.Ok(_finance.PreviewSeries(dto, TimeHelper.IndianNow)));

        [HttpPost("series")]
        public async Task<IActionResult> SaveSeries([FromBody] VoucherSeriesDto dto)
            => IsOwner() ? Ok(await _finance.SaveSeries(Company(), Caller(), Ip(), dto)) : Refused();

        [HttpPost("series/user-default")]
        public async Task<IActionResult> SaveUserSeriesDefault([FromBody] UserSeriesDefaultDto dto)
            => IsOwner() ? Ok(await _finance.SaveUserSeriesDefault(Company(), dto)) : Refused();

        [HttpGet("approval-rules")]
        public async Task<IActionResult> GetApprovalRules() => Ok(await _finance.GetApprovalRules(Company()));

        [HttpPost("approval-rules")]
        public async Task<IActionResult> SaveApprovalRule([FromBody] ApprovalRuleDto dto)
            => IsOwner() ? Ok(await _finance.SaveApprovalRule(Company(), Caller(), Ip(), dto)) : Refused();

        [HttpGet("audit/{entity}")]
        public async Task<IActionResult> GetAudit(string entity, [FromQuery] int? id = null)
            => Ok(await _finance.GetAudit(Company(), entity, id));
    }
}
