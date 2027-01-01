

using EncryptzAPI.Provisioning;
using EncryptzBL.Common;
using EncryptzBL.Common.Provisioning;
using EncryptzBL.Common.Tenant;
using EncryptzAPI.Hubs;
using EncryptzBL.Infrastructure.Crm;
using EncryptzBL.Infrastructure.Jobs;
using EncryptzBL.Infrastructure.LoginAds;
using EncryptzBL.Infrastructure.Notifications;
using EncryptzBL.Infrastructure.Wallet;
using EncryptzBL.Infrastructure.Complients.Modules;
using EncryptzBL.Infrastructure.Customer.Modules;
using EncryptzBL.Infrastructure.CustomerPortal.Modules;
using EncryptzBL.Infrastructure.Dashboard.Modules;
using EncryptzBL.Infrastructure.Products.Modules;
using EncryptzBL.Infrastructure.Provisioning;
using EncryptzBL.Infrastructure.Report.Modules;
using EncryptzBL.Infrastructure.Schedule.Modules;
using EncryptzBL.Infrastructure.Settings.Modules;
using EncryptzBL.Infrastructure.Spareparts.Modules;
using EncryptzBL.Infrastructure.Technician.modules;
using EncryptzBL.Infrastructure.Technician.Modules;
using EncryptzBL.Infrastructure.Tracking.Modules;
using EncryptzBL.Infrastructure.User.Modules;
using EncryptzBL.Infrastructure.WarrantyReturn.Modules;
using EncryptzBL.Infrastructure.RepairPart.Modules;
using EncryptzBL.Infrastructure.Payments.Modules;
using EncryptzBL.Infrastructure.Platform;
using EncryptzBL.Infrastructure.Sales.Modules;

namespace EncryptzAPI.SrvInjection
{
    public static class ServiceRegistration
    {
        // 🔥 SINGLE METHOD TO INJECT EVERYTHING
        public static IServiceCollection AddApplicationServices(this IServiceCollection services)
        {
            // 🔹 Multi-tenant infrastructure
            services.AddScoped<TenantContext>();                                   // per-request tenant state
            services.AddSingleton<ITenantSecretProtector, AesTenantSecretProtector>();
            services.AddSingleton<IConnectionResolver, ConnectionResolver>();      // ClientKey -> ServiceDB conn (cached)
            services.AddScoped<MainDbHelper>();                                     // fixed MainDB executor (control-plane)
            services.AddScoped<PersonalDbHelper>();                                 // Personal DB executor (personal applications)
            services.AddScoped<INotificationService, NotificationService>();      // notifications of every application (MainDB)
            services.AddSingleton<INotificationPush, HubNotificationPush>();        // ... sent at once to the open pages (SignalR)
            services.AddHttpContextAccessor();
            services.AddScoped<EncryptzBL.Common.Jobs.IHiringAppContext, EncryptzAPI.Middleware.HttpHiringAppContext>(); // Job Consultancy or HR & Payroll (X-Hiring-App)
            services.AddScoped<IJobsService, JobsService>();                        // Job Portal (personal application, Personal DB)
            services.AddScoped<IJobPostingsService, JobsService>();                 // Job Portal: jobs as a person uses them
            services.AddScoped<ICompanyJobsService, JobsService>();                 // Job Portal: the jobs and applicants of a company
            services.AddScoped<IVerificationService, JobsService>();                // Job Portal: what the platform administrator checks
            services.AddScoped<IPublicJobsService, JobsService>();                  // Job Portal: the public job pages, no login
            services.AddScoped<IMessagesService, JobsService>();
            services.AddScoped<IOwnCandidatesService, JobsService>();               // Job Consultancy: candidates a company adds itself                    // messages between a person and a company
            services.AddScoped<IConsultancyService, JobsService>();                 // Job Consultancy: candidates, clients, placements
            services.AddScoped<ITenantUserSyncService, TenantUserSyncService>();    // MainDB users -> project DB mirror

            // company creation: the database of a new company is built in the background
            services.AddSingleton<ProvisioningQueue>();
            services.AddSingleton<IProvisioningQueue>(sp => sp.GetRequiredService<ProvisioningQueue>());
            // read at the first set-up and kept; a read that failed (file missing or locked) is tried again
            services.AddSingleton(TenantScript.LoadLazily(TenantScript.DefaultPath));
            services.AddSingleton<ITenantDatabaseServer, SqlTenantDatabaseServer>();
            services.AddScoped<IProvisionStore, ProvisionStore>();
            services.AddScoped<TenantProvisioner>();
            services.AddHostedService<ProvisioningWorker>();

            // the public job pages are told to Google (Indexing API); idle until GoogleIndexing is set
            services.AddHttpClient(JobIndexingWorker.HttpClientName, c => c.Timeout = TimeSpan.FromSeconds(30));
            services.AddHostedService<JobIndexingWorker>();

            // after Tenant:SecretKey is replaced, the stored passwords are written again with the
            // new key; idle unless Tenant:PreviousSecretKeys is set
            services.AddScoped<ITenantSecretStore, TenantSecretStore>();
            services.AddHostedService<TenantSecretRotationWorker>();

            // subscriptions (SaaS plan, Phase 3): what a company may use, cached half a minute per company;
            // the hourly sweep moves ended trials and periods to grace and then to the Free plan
            services.AddSingleton<EntitlementCache>();
            services.AddScoped<IEntitlementStore, EntitlementStore>();
            services.AddScoped<IEntitlementService, EntitlementService>();
            services.AddScoped<ISubscriptionSweepStore, SubscriptionSweepStore>();
            services.AddHostedService<SubscriptionSweepWorker>();

            // company database scripts (SaaS plan, Phase 5): the registry in the console, and the runner
            // that works through the runs started there (idle until a run is started)
            services.AddSingleton<IShippedScripts>(new ShippedScriptsFolder());
            services.AddScoped<IPlatformScriptService, PlatformScriptService>();
            services.AddScoped<IDbScriptRunStore, DbScriptRunStore>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.IDbMaintenanceService, EncryptzBL.Infrastructure.Platform.DbMaintenanceService>();
            services.AddSingleton<IDbScriptExecutor, SqlDbScriptExecutor>();
            services.AddScoped<DbScriptRunner>();
            services.AddHostedService<DbScriptRunWorker>();

            // tenant delete, broadcasts, maintenance and ads (SaaS plan, Phase 6, MainDB 50)
            services.AddScoped<ITenantDatabaseProbe, TenantDatabaseProbe>();
            services.AddScoped<ITenantDeleteService, TenantDeleteService>();
            services.AddScoped<IBroadcastService, BroadcastService>();
            services.AddScoped<IMaintenanceService, MaintenanceService>();
            services.AddScoped<ITenantDeleteStore, TenantDeleteStore>();
            services.AddSingleton<ITenantBackupServer, SqlTenantBackupServer>();
            services.AddSingleton<IBackupFiles, BackupFiles>();
            services.AddScoped<TenantDeleteRunner>();
            services.AddHostedService<TenantDeleteWorker>();

            // errors, slow requests and alerts (SaaS Phase 7, MainDB 51)
            services.AddSingleton<EncryptzBL.Common.Platform.ApiErrorQueue>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.IPlatformHealthService, EncryptzBL.Infrastructure.Platform.PlatformHealthService>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.IPlatformMonitorStore, EncryptzBL.Infrastructure.Platform.PlatformMonitorStore>();
            services.AddSingleton<EncryptzBL.Infrastructure.Platform.IServerProbe, EncryptzBL.Infrastructure.Platform.SqlServerProbe>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.PlatformMonitor>();
            services.AddHostedService<ApiErrorWriter>();
            services.AddHostedService<PlatformMonitorWorker>();

            // tenant activity, daily usage and health (SaaS Phase 7, MainDB 52)
            services.AddSingleton<EncryptzBL.Common.Platform.CompanyActivityTracker>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.ITenantHealthService, EncryptzBL.Infrastructure.Platform.TenantHealthService>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.ITenantUsageStore, EncryptzBL.Infrastructure.Platform.TenantUsageStore>();
            services.AddSingleton<EncryptzBL.Infrastructure.Platform.ICompanyUsageReader, EncryptzBL.Infrastructure.Platform.SqlCompanyUsageReader>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.TenantUsageCollector>();
            services.AddHostedService<CompanyActivityWriter>();
            services.AddHostedService<TenantUsageWorker>();

            // scheduled backups and restore (SaaS Phase 7, MainDB 53)
            services.AddScoped<EncryptzBL.Infrastructure.Platform.ITenantBackupService, EncryptzBL.Infrastructure.Platform.TenantBackupService>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.IScheduledBackupStore, EncryptzBL.Infrastructure.Platform.ScheduledBackupStore>();
            services.AddSingleton<EncryptzBL.Infrastructure.Platform.IBackupSqlServer, EncryptzBL.Infrastructure.Platform.SqlBackupServer>();
            services.AddSingleton<EncryptzBL.Infrastructure.Platform.IBackupCopier, EncryptzBL.Infrastructure.Platform.FileBackupCopier>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.ScheduledBackupRunner>();
            // backups copied to Google Drive (MainDB 82): no timeout of its own, an upload has its own limit
            services.AddHttpClient<EncryptzBL.Infrastructure.Platform.IGoogleDriveClient, EncryptzBL.Infrastructure.Platform.GoogleDriveClient>(c => c.Timeout = System.Threading.Timeout.InfiniteTimeSpan);
            services.AddSingleton<EncryptzBL.Infrastructure.Platform.IBackupFileSource, EncryptzBL.Infrastructure.Platform.BackupFileSource>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.IBackupDriveStore, EncryptzBL.Infrastructure.Platform.BackupDriveStore>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.IBackupDriveService, EncryptzBL.Infrastructure.Platform.BackupDriveService>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.DriveBackupRunner>();
            services.AddHostedService<ScheduledBackupWorker>();

            // support tickets (SaaS Phase 7, MainDB 54)
            services.AddScoped<EncryptzBL.Infrastructure.Platform.ISupportTicketService, EncryptzBL.Infrastructure.Platform.SupportTicketService>();
            // support notifications and e-mails (MainDB 77): the headset list now, the e-mails in the background
            services.AddSingleton<EncryptzBL.Common.Platform.SupportMailQueue>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.ISupportNotifier, EncryptzBL.Infrastructure.Platform.SupportNotifier>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.ISupportMailStore, EncryptzBL.Infrastructure.Platform.SupportMailStore>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.IPlatformNotificationService, EncryptzBL.Infrastructure.Platform.PlatformNotificationService>();
            services.AddHostedService<SupportMailWorker>();
            // support access (SaaS Phase 7, MainDB 55)
            services.AddScoped<EncryptzBL.Infrastructure.Platform.ISupportAccessService, EncryptzBL.Infrastructure.Platform.SupportAccessService>();
            // onboarding checklist (SaaS Phase 7, MainDB 56): read from the company databases every hour and on an administrator's visit
            services.AddScoped<EncryptzBL.Infrastructure.Platform.IOnboardingStore, EncryptzBL.Infrastructure.Platform.OnboardingStore>();
            services.AddSingleton<EncryptzBL.Infrastructure.Platform.IOnboardingFactsReader, EncryptzBL.Infrastructure.Platform.SqlOnboardingFactsReader>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.OnboardingRunner>();
            services.AddScoped<EncryptzBL.Infrastructure.Platform.IOnboardingService, EncryptzBL.Infrastructure.Platform.OnboardingService>();
            services.AddHostedService<OnboardingWorker>();

            // On shutdown a running set-up is cancelled and then cleans up: it asks the main
            // database, drops its half-built database (up to about two minutes) and records
            // the failure. The default of 30 seconds would cut that off and leave the database.
            services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromMinutes(3));

            services.AddScoped<DbHelper>();                                         // tenant ServiceDB executor (business)
            services.AddScoped<DbTransactionHelper>();
            services.AddScoped<IAuthService, AuthService>();
            services.AddScoped<ICompanyProvisioningService, CompanyProvisioningService>();
            services.AddScoped<IPlatformService, PlatformService>();                // MainDB registry administration
            services.AddScoped<ICompanyAccessService, CompanyAccessService>();      // a company's users and roles (MainDB)
            services.AddScoped<IMenuRightsService, MenuRightsService>();            // add / edit / delete rights of a user (MainDB)
            services.AddScoped<IUserPreferenceService, UserPreferenceService>();      // a person's own screen choices: Finance theme (MainDB 121)
            services.AddScoped<IPlatformUnlockService, PlatformUnlockService>();    // e-mailed access code for Platform Admin
            services.AddScoped<IPlatformAuthService, PlatformAuthService>();        // platform console sign-in (own users, own tokens)
            services.AddScoped<IPlatformUserService, PlatformUserService>();        // platform users, permissions and the audit log
            services.AddScoped<IPlatformAuditService, PlatformAuditService>();      // audit rows of the platform console
            services.AddScoped<IPlatformCatalogueService, PlatformCatalogueService>(); // plans, prices, features, license price, sales partners
            services.AddScoped<IBranchFactsService, BranchFactsService>();          // head office and active branches of a company (MainDB 75)
            services.AddScoped<IPlatformTenantService, PlatformTenantService>();    // tenants: plans, licenses, partner, flags, Create Tenant
            services.AddScoped<IOwnerInviteService, OwnerInviteService>();          // the owner's invitation of a tenant made on the platform
            services.AddSingleton<IPaymentProvider, ManualPaymentProvider>();       // payments recorded by hand; a gateway is another provider
            services.AddScoped<IPlatformBillingService, PlatformBillingService>();  // dashboard, extend, suspend, payments, GST invoices
            // online payments through Razorpay and payment links (MainDB 85): off until switched on under Settings
            services.AddSingleton(sp => new OnlinePaymentEnvironment(sp.GetRequiredService<IHostEnvironment>().IsDevelopment()));
            services.AddHttpClient<IRazorpayClient, RazorpayClient>(c => c.Timeout = TimeSpan.FromSeconds(20));
            services.AddScoped<IOnlinePaymentService, OnlinePaymentService>();
            services.AddHostedService<OnlinePaymentWorker>();
            services.AddScoped<IPlatformOverviewService, PlatformOverviewService>(); // the overview dashboard of the platform console (MainDB 69)
            services.AddScoped<IPlatformReportService, PlatformReportService>(); // Reports page of the platform console (MainDB 83)
            services.AddScoped<ICompanyBillingService, CompanyBillingService>();    // the tenant's own invoices and upgrade requests
            services.AddScoped<IWalletService, WalletService>();                    // credits and invites of an individual (MainDB)
            services.AddScoped<ILoginAdService, LoginAdService>();                  // login page advertisements (MainDB)
            services.AddScoped<IComplaintService, ComplaintService>();
            services.AddScoped<IDashboardService, DashboardService>();
            services.AddScoped<ITechnicianService, TechnicianService>();
            services.AddScoped<IWarrantyReturnService, WarrantyReturnService>();
            services.AddScoped<IScheduleService, ScheduleService>();
           // services.AddScoped<ITrackingService, TrackingService>();
            services.AddScoped<ICustomerPortalService, CustomerPortalService>();
            services.AddScoped<IReportService, ReportService>();
            services.AddScoped<ISettingsService, SettingsService>();
            services.AddScoped<ICustomerService, CustomerService>();
            services.AddScoped<ISparePartService, SparePartService>();
            services.AddScoped<ITrackingService, TrackingService>();
            services.AddScoped<IProductMasterService, ProductMasterService>();
            services.AddScoped<IRepairPartService, RepairPartService>();
            services.AddScoped<PlatformSettingsReader>();                           // platform settings for mail, links and credits (MainDB)
            services.AddScoped<IEmailService, EmailService>();
            services.AddScoped<IAccountEmailOtpService, AccountEmailOtpService>();
            services.AddHttpClient<ISmsSender, StartMessagingSmsSender>(c => c.Timeout = TimeSpan.FromSeconds(15)); // SMS codes (StartMessaging)
            services.AddScoped<IAccountMobileOtpService, AccountMobileOtpService>();
            services.AddScoped<GoogleSignInSettings>();                             // Google sign-in (MainDB 61): the client id setting
            services.AddSingleton<IGoogleIdTokenValidator, EncryptzAPI.Middleware.GoogleIdTokenValidator>(); // Google's keys, cached
            services.AddScoped<IPaymentService, PaymentService>();
            services.AddScoped<ISalesService, SalesService>();                      // sales order -> despatch -> warranty
            services.AddScoped<ICrmService, CrmService>();                          // CRM lead management (company database, schema crm)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceService, EncryptzBL.Infrastructure.Finance.FinanceService>();   // Finance (company database, schema fin)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceLedgerService, EncryptzBL.Infrastructure.Finance.FinanceLedgerService>();   // Finance groups and ledgers
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceUnitService, EncryptzBL.Infrastructure.Finance.FinanceUnitService>();       // Finance units
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceGodownService, EncryptzBL.Infrastructure.Finance.FinanceGodownService>();   // Finance godowns
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceSalesmanService, EncryptzBL.Infrastructure.Finance.FinanceSalesmanService>(); // Finance salesmen
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceAuditTrailService, EncryptzBL.Infrastructure.Finance.FinanceAuditTrailService>(); // Finance audit trail
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceCustomFieldService, EncryptzBL.Infrastructure.Finance.FinanceCustomFieldService>(); // Finance custom fields
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceVoucherService, EncryptzBL.Infrastructure.Finance.FinanceVoucherService>(); // Finance vouchers (Journal)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceOpeningService, EncryptzBL.Infrastructure.Finance.FinanceOpeningService>(); // Finance opening balances
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceReportService, EncryptzBL.Infrastructure.Finance.FinanceReportService>(); // Finance reports (Ledger)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceRecurringService, EncryptzBL.Infrastructure.Finance.FinanceRecurringService>(); // Finance duplicate / recurring (page 21)
            services.AddScoped<EncryptzBL.Infrastructure.Platform.IHsnStandardService, EncryptzBL.Infrastructure.Platform.HsnStandardService>(); // the standard HSN / SAC list (MainDB 109)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceHsnService, EncryptzBL.Infrastructure.Finance.FinanceHsnService>(); // Finance HSN / SAC (page 22)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceItemService, EncryptzBL.Infrastructure.Finance.FinanceItemService>(); // Finance items (page 23)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinancePriceListService, EncryptzBL.Infrastructure.Finance.FinancePriceListService>(); // Finance item groups and price lists (page 24)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceBooksLockService, EncryptzBL.Infrastructure.Finance.FinanceBooksLockService>(); // Finance books lock (page 26)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceStockOpeningService, EncryptzBL.Infrastructure.Finance.FinanceStockOpeningService>(); // Finance stock openings (page 25)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceStockService, EncryptzBL.Infrastructure.Finance.FinanceStockService>(); // Finance stock engine (ProjectDB 93)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceOrderService, EncryptzBL.Infrastructure.Finance.FinanceOrderService>(); // Finance purchase order (ProjectDB 94)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceGrvService, EncryptzBL.Infrastructure.Finance.FinanceGrvService>(); // Finance goods received (ProjectDB 95)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinancePurchaseService, EncryptzBL.Infrastructure.Finance.FinancePurchaseService>(); // Finance purchase invoice (ProjectDB 96)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinancePurchaseReturnService, EncryptzBL.Infrastructure.Finance.FinancePurchaseReturnService>(); // Finance purchase return (ProjectDB 97)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceSalesInvoiceService, EncryptzBL.Infrastructure.Finance.FinanceSalesInvoiceService>(); // Finance sales invoice (ProjectDB 98)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceDeliveryNoteService, EncryptzBL.Infrastructure.Finance.FinanceDeliveryNoteService>(); // Finance delivery note (ProjectDB 99)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceSalesReturnService, EncryptzBL.Infrastructure.Finance.FinanceSalesReturnService>(); // Finance sales return (ProjectDB 100)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceGstRegisterService, EncryptzBL.Infrastructure.Finance.FinanceGstRegisterService>(); // Finance sales / purchase register (ProjectDB 101)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceStockCostingService, EncryptzBL.Infrastructure.Finance.FinanceStockCostingService>(); // what stock costs (ProjectDB 102)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceStockReportService, EncryptzBL.Infrastructure.Finance.FinanceStockReportService>(); // Finance stock summary, item ledger (ProjectDB 102)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceGstService, EncryptzBL.Infrastructure.Finance.FinanceGstService>(); // Finance GST engine (F3.5)
            services.AddHostedService<FinanceRecurringWorker>();   // the night run: off until PlatformSettings.FinanceRecurringAutoPost = 1
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceClosingStockService, EncryptzBL.Infrastructure.Finance.FinanceClosingStockService>(); // Finance closing stock, entered by the user (ProjectDB 103)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceStockCountService, EncryptzBL.Infrastructure.Finance.FinanceStockCountService>(); // Finance physical stock: count and correct (ProjectDB 104)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceGodownTransferService, EncryptzBL.Infrastructure.Finance.FinanceGodownTransferService>(); // Finance godown transfer: goods from one godown to another (ProjectDB 105)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceStockJournalService, EncryptzBL.Infrastructure.Finance.FinanceStockJournalService>(); // Finance stock journal: goods used and goods made from them (ProjectDB 106)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceBomService, EncryptzBL.Infrastructure.Finance.FinanceBomService>(); // Finance BOM: what an item is made of (ProjectDB 107)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceBranchTransferService, EncryptzBL.Infrastructure.Finance.FinanceBranchTransferService>(); // Finance branch transfer: goods sent to another branch and received there (ProjectDB 108)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceJobWorkService, EncryptzBL.Infrastructure.Finance.FinanceJobWorkService>(); // Finance job work: material sent to a job worker, finished goods received (ProjectDB 112)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceProjectMaterialService, EncryptzBL.Infrastructure.Finance.FinanceProjectMaterialService>(); // Finance project material: goods issued to a project and taken back (ProjectDB 117)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceProjectStatementService, EncryptzBL.Infrastructure.Finance.FinanceProjectStatementService>(); // Finance project statement (ProjectDB 118)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceGstr1Service, EncryptzBL.Infrastructure.Finance.FinanceGstr1Service>(); // Finance GSTR-1 (ProjectDB 119)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceGstr3bService, EncryptzBL.Infrastructure.Finance.FinanceGstr3bService>(); // Finance GSTR-3B (ProjectDB 120)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceGstFiledService, EncryptzBL.Infrastructure.Finance.FinanceGstFiledService>(); // Finance Filed Returns (ProjectDB 121)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceHsnSummaryService, EncryptzBL.Infrastructure.Finance.FinanceHsnSummaryService>(); // Finance HSN Summary (ProjectDB 129)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceGstr2bService, EncryptzBL.Infrastructure.Finance.FinanceGstr2bService>(); // Finance GSTR-2B Reconciliation (ProjectDB 130)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceBankRecService, EncryptzBL.Infrastructure.Finance.FinanceBankRecService>(); // Finance Bank Reconciliation (ProjectDB 131)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceChequeService, EncryptzBL.Infrastructure.Finance.FinanceChequeService>(); // Finance Cheque Register (ProjectDB 132)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceNumberGapService, EncryptzBL.Infrastructure.Finance.FinanceNumberGapService>(); // Voucher Number Gaps (ProjectDB 133)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceApprovalService, EncryptzBL.Infrastructure.Finance.FinanceApprovalService>(); // Finance Approvals (ProjectDB 137)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceGatewayService, EncryptzBL.Infrastructure.Finance.FinanceGatewayService>(); // Finance Gateway, the Finance home (page 60)
            services.AddScoped<EncryptzBL.Infrastructure.Finance.IFinanceSearchService, EncryptzBL.Infrastructure.Finance.FinanceSearchService>(); // Finance, Search everything (page 61)
            services.AddHostedService<FinanceStockCostingWorker>();   // stock costs in the background: off until PlatformSettings.FinanceStockCosting = 1

            return services;
        }
    }
}
