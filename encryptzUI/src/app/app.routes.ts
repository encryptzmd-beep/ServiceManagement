import { TechnicianAssignmentComponent } from './Encryptz/components/technician-assignment-component/technician-assignment-component';
import { LoginComponent } from './Encryptz/components/login-component/login-component';
import { RegisterComponent } from './Encryptz/components/register-component/register-component';
import { Routes } from '@angular/router';
import { MainLayoutComponent } from './Encryptz/components/main-layout-component/main-layout-component';
import { authGuard, companySelectedGuard, companyUsersRolesGuard, dashboardRedirectGuard, roleGuard, scopeGuard } from './Encryptz/Auth/guard-guard';
import { CUSTOMER_ROUTES } from './Encryptz/Routes/customer.routes';
import { PLATFORM_ROUTES } from './Encryptz/Platform/platform.routes';

export const routes: Routes = [
  // Public routes (no layout)
  {
    path: 'login',
    loadComponent: () =>
      import('../app/Encryptz/components/login-component/login-component').then(
        (m) => m.LoginComponent,
      ),
  },
  {
    path: 'register',
    loadComponent: () =>
      import('../app/Encryptz/components/register-component/register-component').then(
        (m) => m.RegisterComponent,
      ),
  },
  // The platform console: own sign-in and layout, before the company layout below
  { path: 'platform', children: PLATFORM_ROUTES },
  // The public job pages: no login, rendered on the server for search engines (app.routes.server.ts)
  {
    path: 'jobs',
    loadComponent: () => import('./Encryptz/components/public-jobs-component/public-jobs-component')
      .then(m => m.PublicJobsComponent),
  },
  // a profile a person shared with a link: no login, never indexed
  {
    path: 'p/:code',
    loadComponent: () => import('./Encryptz/components/public-profile-component/public-profile-component')
      .then(m => m.PublicProfileComponent),
  },
  ...['jobs/:id', 'jobs/:id/:slug'].map(path => ({
    path,
    loadComponent: () => import('./Encryptz/components/public-job-component/public-job-component')
      .then(m => m.PublicJobComponent),
  })),
     {
    path: 'customer',
    children: CUSTOMER_ROUTES
  },
  { path: 'select-company', loadComponent: () => import('./Encryptz/components/company-selector-component/company-selector-component').then(m => m.CompanySelectorComponent), canActivate: [authGuard], data: { stage: 'company' } },
  // the app list on select-company replaced the separate module page; old links and bookmarks land there
  { path: 'select-module', redirectTo: 'select-company', pathMatch: 'full' },
  { path: 'select-branch', loadComponent: () => import('./Encryptz/components/company-selector-component/company-selector-component').then(m => m.CompanySelectorComponent), canActivate: [authGuard], data: { stage: 'branch' } },
  { path: 'no-company', loadComponent: () => import('./Encryptz/components/no-company-component/no-company-component').then(m => m.NoCompanyComponent), canActivate: [authGuard] },
  // Users & Roles belong to the company, not to a module
  {
    path: 'company/users-roles',
    loadComponent: () => import('./Encryptz/components/company-access-component/company-access-component')
      .then(m => m.CompanyAccessComponent),
    canActivate: [authGuard, companySelectedGuard],
    data: { title: 'Users & Roles' },
  },
  // the same settings page on its Subscription tab: the link of the plan-ending reminders
  {
    path: 'company/subscription',
    loadComponent: () => import('./Encryptz/components/company-access-component/company-access-component')
      .then(m => m.CompanyAccessComponent),
    canActivate: [authGuard, companySelectedGuard],
    data: { title: 'Subscription', tab: 'subscription' },
  },
  // support access (MainDB 55): the tab the platform console opens with a one-time code; no guard (it signs the tab in)
  {
    path: 'support-session',
    loadComponent: () => import('./Encryptz/components/support-session-component/support-session-component')
      .then(m => m.SupportSessionComponent),
    data: { title: 'Support session' },
  },
  // Help: the company's requests to the Encryptz team (SaaS Phase 7, MainDB 54); ?ticket=<id> opens one
  {
    path: 'company/support',
    loadComponent: () => import('./Encryptz/components/company-support-component/company-support-component')
      .then(m => m.CompanySupportComponent),
    canActivate: [authGuard, companySelectedGuard],
    data: { title: 'Help' },
  },
  // one invoice of the company, to print (its administrators; the API gives only its own invoices)
  {
    path: 'company/invoices/:id',
    loadComponent: () => import('./Encryptz/components/company-invoice-component/company-invoice-component')
      .then(m => m.CompanyInvoiceComponent),
    canActivate: [authGuard, companySelectedGuard],
    data: { title: 'Invoice' },
  },
  // paying by a link, without a sign-in, and the invoice of a payment just made (MainDB 85)
  {
    path: 'pay/:token',
    loadComponent: () => import('./Encryptz/components/pay-link-component/pay-link-component').then(m => m.PayLinkComponent),
    data: { title: 'Pay' },
  },
  ...['pay/:token/invoice/:key', 'payment-invoice/:key'].map(path => ({
    path,
    loadComponent: () => import('./Encryptz/components/pay-link-component/pay-invoice').then(m => m.PayInvoiceComponent),
    data: { title: 'Invoice' },
  })),
  // the owner's invitation of a company made on the platform: opens signed out too (the page asks to sign in)
  {
    path: 'owner-invite',
    loadComponent: () => import('./Encryptz/components/owner-invite-component/owner-invite-component')
      .then(m => m.OwnerInviteComponent),
  },
  // Personal applications: a login is enough, no company, no layout of a company
  {
    path: 'apps/jobs',
    loadComponent: () => import('./Encryptz/components/job-dashboard-component/job-dashboard-component')
      .then(m => m.JobDashboardComponent),
    canActivate: [authGuard],
    data: { title: 'Job Portal' },
  },
  {
    path: 'apps/wallet',
    loadComponent: () => import('./Encryptz/components/wallet-component/wallet-component')
      .then(m => m.WalletComponent),
    canActivate: [authGuard],
    data: { title: 'Wallet' },
  },
  {
    path: 'apps/jobs/profile',
    loadComponent: () => import('./Encryptz/components/job-profile-component/job-profile-component')
      .then(m => m.JobProfileComponent),
    canActivate: [authGuard],
    data: { title: 'Job Portal' },
  },
  {
    path: 'apps/jobs/notifications',
    loadComponent: () => import('./Encryptz/components/job-notifications-component/job-notifications-component')
      .then(m => m.JobNotificationsComponent),
    canActivate: [authGuard],
    data: { title: 'Job Portal' },
  },
  {
    path: 'apps/jobs/messages',
    loadComponent: () => import('./Encryptz/components/messages-component/messages-component')
      .then(m => m.MessagesComponent),
    canActivate: [authGuard],
    data: { title: 'Job Portal', side: 'person' },
  },
  {
    path: 'apps/jobs/job/:id',
    loadComponent: () => import('./Encryptz/components/job-detail-component/job-detail-component')
      .then(m => m.JobDetailComponent),
    canActivate: [authGuard],
    data: { title: 'Job Portal' },
  },
  ...(['search', 'applications', 'saved'] as const).map(mode => ({
    path: `apps/jobs/${mode}`,
    loadComponent: () => import('./Encryptz/components/job-board-component/job-board-component')
      .then(m => m.JobBoardComponent),
    canActivate: [authGuard],
    data: { title: 'Job Portal', mode },
  })),
  // Job Consultancy (commercial application). Its pages work on the shared Personal DB with
  // the company that was chosen, so they need no branch and no layout of a company database;
  // the API checks on every call that the company has the application and the person may use it
  { path: 'consultancy', redirectTo: 'consultancy/dashboard', pathMatch: 'full' },
  {
    path: 'consultancy',
    canActivate: [authGuard],
    loadComponent: () => import('./Encryptz/components/consultancy-shell-component/consultancy-shell-component')
      .then(m => m.ConsultancyShellComponent),
    children: [
      { path: 'dashboard', loadComponent: () => import('./Encryptz/components/consultancy-dashboard-component/consultancy-dashboard-component').then(m => m.ConsultancyDashboardComponent), canActivate: [authGuard], data: { title: 'Job Consultancy' } },
      { path: 'postings', loadComponent: () => import('./Encryptz/components/hiring-component/hiring-component').then(m => m.HiringComponent), canActivate: [authGuard], data: { title: 'Job Consultancy' } },
      { path: 'candidates', loadComponent: () => import('./Encryptz/components/consultancy-candidates-component/consultancy-candidates-component').then(m => m.ConsultancyCandidatesComponent), canActivate: [authGuard], data: { title: 'Job Consultancy' } },
      { path: 'candidates/:key', loadComponent: () => import('./Encryptz/components/consultancy-candidates-component/consultancy-candidates-component').then(m => m.ConsultancyCandidatesComponent), canActivate: [authGuard], data: { title: 'Job Consultancy', page: true } },
      { path: 'our-candidates', loadComponent: () => import('./Encryptz/components/own-candidates-component/own-candidates-component').then(m => m.OwnCandidatesComponent), canActivate: [authGuard], data: { title: 'Job Consultancy' } },
      { path: 'messages', loadComponent: () => import('./Encryptz/components/messages-component/messages-component').then(m => m.MessagesComponent), canActivate: [authGuard], data: { title: 'Job Consultancy', side: 'company' } },
      { path: 'clients', loadComponent: () => import('./Encryptz/components/consultancy-clients-component/consultancy-clients-component').then(m => m.ConsultancyClientsComponent), canActivate: [authGuard], data: { title: 'Job Consultancy' } },
      { path: 'placements', loadComponent: () => import('./Encryptz/components/consultancy-placements-component/consultancy-placements-component').then(m => m.ConsultancyPlacementsComponent), canActivate: [authGuard], data: { title: 'Job Consultancy' } },
      { path: 'reports', redirectTo: 'reports/jobs', pathMatch: 'full' },
      { path: 'reports/:report', loadComponent: () => import('./Encryptz/components/consultancy-reports-component/consultancy-reports-component').then(m => m.ConsultancyReportsComponent), canActivate: [authGuard], data: { title: 'Job Consultancy Reports' } },
    ],
  },
  // HR & Payroll (commercial application, key PAYROLL). Its recruitment pages are those of Job
  // Consultancy in the frame of HR & Payroll: their calls say X-Hiring-App: HR (hiring-app.ts), so
  // the API checks HR & Payroll and its jobs show on Job Portal as "Direct employer". The other
  // entries of its menu have no page yet.
  { path: 'hr', redirectTo: 'hr/dashboard', pathMatch: 'full' },
  {
    path: 'hr',
    canActivate: [authGuard],
    data: { hiringApp: 'hr' },
    loadComponent: () => import('./Encryptz/components/consultancy-shell-component/consultancy-shell-component')
      .then(m => m.ConsultancyShellComponent),
    children: [
      { path: 'dashboard', loadComponent: () => import('./Encryptz/components/consultancy-dashboard-component/consultancy-dashboard-component').then(m => m.ConsultancyDashboardComponent), canActivate: [authGuard], data: { title: 'HR & Payroll' } },
      { path: 'postings', loadComponent: () => import('./Encryptz/components/hiring-component/hiring-component').then(m => m.HiringComponent), canActivate: [authGuard], data: { title: 'HR & Payroll' } },
      { path: 'candidates', loadComponent: () => import('./Encryptz/components/consultancy-candidates-component/consultancy-candidates-component').then(m => m.ConsultancyCandidatesComponent), canActivate: [authGuard], data: { title: 'HR & Payroll' } },
      { path: 'candidates/:key', loadComponent: () => import('./Encryptz/components/consultancy-candidates-component/consultancy-candidates-component').then(m => m.ConsultancyCandidatesComponent), canActivate: [authGuard], data: { title: 'HR & Payroll', page: true } },
      { path: 'messages', loadComponent: () => import('./Encryptz/components/messages-component/messages-component').then(m => m.MessagesComponent), canActivate: [authGuard], data: { title: 'HR & Payroll', side: 'company' } },
    ],
  },
  // CRM Lead Management. Works on the company database after select-branch + set-scope, like
  // Service, but has its own shell (top navigation) instead of the main layout. Pages are filled in
  // by the CRM screens; until then each is a one-line placeholder component.
  { path: 'crm', redirectTo: 'crm/dashboard', pathMatch: 'full' },
  { path: 'crm/reports/quotations', redirectTo: 'sales/reports/quotations', pathMatch: 'full' },
  ...['crm/quotations/:id/print', 'sales/quotations/:id/print'].map(path => ({ path, loadComponent: () => import('./Encryptz/components/crm-quotation-print-component/crm-quotation-print-component').then(m => m.CrmQuotationPrintComponent), canActivate: [authGuard, scopeGuard], data: { title: 'Quotation' } })),
  {
    path: 'crm',
    canActivate: [authGuard],
    canActivateChild: [scopeGuard],
    loadComponent: () => import('./Encryptz/components/crm-shell-component/crm-shell-component')
      .then(m => m.CrmShellComponent),
    children: [
      { path: 'dashboard', loadComponent: () => import('./Encryptz/components/crm-dashboard-component/crm-dashboard-component').then(m => m.CrmDashboardComponent), canActivate: [authGuard], data: { title: 'CRM Dashboard' } },
      { path: 'leads', loadComponent: () => import('./Encryptz/components/crm-leads-component/crm-leads-component').then(m => m.CrmLeadsComponent), canActivate: [authGuard], data: { title: 'Leads' } },
      { path: 'leads/new', loadComponent: () => import('./Encryptz/components/crm-lead-form-component/crm-lead-form-component').then(m => m.CrmLeadFormComponent), canActivate: [authGuard], data: { title: 'New lead' } },
      { path: 'leads/:id', loadComponent: () => import('./Encryptz/components/crm-lead-detail-component/crm-lead-detail-component').then(m => m.CrmLeadDetailComponent), canActivate: [authGuard], data: { title: 'Lead' } },
      { path: 'customers', loadComponent: () => import('./Encryptz/components/customers-component/customers-component').then(m => m.CustomersComponent), canActivate: [authGuard], data: { title: 'Customers' } },
      // the quotations of a lead; the Quotations menu is in Sales (sales/quotations)
      { path: 'quotations', loadComponent: () => import('./Encryptz/components/crm-quotations-component/crm-quotations-component').then(m => m.CrmQuotationsComponent), canActivate: [authGuard], data: { title: 'Quotations' } },
      { path: 'quotations/:id', loadComponent: () => import('./Encryptz/components/crm-quotation-component/crm-quotation-component').then(m => m.CrmQuotationComponent), canActivate: [authGuard], data: { title: 'Quotation' } },
      { path: 'reports', redirectTo: 'reports/followups', pathMatch: 'full' },
      { path: 'reports/:report', loadComponent: () => import('./Encryptz/components/crm-reports-component/crm-reports-component').then(m => m.CrmReportsComponent), canActivate: [authGuard], data: { title: 'CRM Reports' } },
      { path: 'settings', loadComponent: () => import('./Encryptz/components/crm-settings-component/crm-settings-component').then(m => m.CrmSettingsComponent), canActivate: [authGuard], data: { title: 'CRM Settings' } },
    ],
  },
  // Finance (application ACCOUNTS): its own shell with the collapsed icon menu. It opens with the Gateway, the Finance home (page 60).
  { path: 'finance', redirectTo: 'finance/gateway', pathMatch: 'full' },
  {
    path: 'finance',
    canActivate: [authGuard],
    canActivateChild: [scopeGuard],
    loadComponent: () => import('./Encryptz/components/finance-shell-component/finance-shell-component')
      .then(m => m.FinanceShellComponent),
    children: [
      { path: 'gateway', loadComponent: () => import('./Encryptz/components/finance-gateway-component/finance-gateway-component').then(m => m.FinanceGatewayComponent), canActivate: [authGuard], data: { title: 'Gateway' } },
      { path: 'settings', redirectTo: 'settings/general', pathMatch: 'full' },
      { path: 'settings/books-lock', loadComponent: () => import('./Encryptz/components/finance-books-lock-component/finance-books-lock-component').then(m => m.FinanceBooksLockComponent), canActivate: [authGuard], data: { title: 'Books Lock' } },
      ...['settings/:tab'].map(path => ({ path, loadComponent: () => import('./Encryptz/components/finance-settings-component/finance-settings-component').then(m => m.FinanceSettingsComponent), canActivate: [authGuard], data: { title: 'Finance Settings' } })),
      // Masters (page 2). A ledger opens in the same page: /finance/masters/ledgers?open=12 (or ?open=new).
      { path: 'masters', redirectTo: 'masters/ledgers', pathMatch: 'full' },
      { path: 'masters/ledgers', loadComponent: () => import('./Encryptz/components/finance-ledgers-component/finance-ledgers-component').then(m => m.FinanceLedgersComponent), canActivate: [authGuard], data: { title: 'Ledgers' } },
      // Opening balances (page 3): ?branch=1&ledger=12 opens that ledger's bills or split rows.
      { path: 'masters/openings', loadComponent: () => import('./Encryptz/components/finance-openings-component/finance-openings-component').then(m => m.FinanceOpeningsComponent), canActivate: [authGuard], data: { title: 'Opening Balances' } },
      // Units (page 4): units of measure with their GST UQC and conversion.
      { path: 'masters/units', loadComponent: () => import('./Encryptz/components/finance-units-component/finance-units-component').then(m => m.FinanceUnitsComponent), canActivate: [authGuard], data: { title: 'Units' } },
      // Godowns (page 5): godowns of each branch, one default, a per-branch In transit.
      { path: 'masters/godowns', loadComponent: () => import('./Encryptz/components/finance-godowns-component/finance-godowns-component').then(m => m.FinanceGodownsComponent), canActivate: [authGuard], data: { title: 'Godowns' } },
      // Salesman (page 6): salesmen of each branch, optional staff-user link.
      // Audit (page 7): read only; needs View on Finance Audit Trail (the page says so without it).
      // Voucher Number Gaps (page 58): /finance/audit/number-gaps?y=2026&s=missing
      { path: 'audit/number-gaps', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-number-gaps-component').then(m => m.FinanceNumberGapsComponent), canActivate: [authGuard], data: { title: 'Voucher Number Gaps' } },
      // Approvals (page 59): /finance/audit/approvals?s=2&at=R12
      { path: 'audit/approvals', loadComponent: () => import('./Encryptz/components/finance-approvals-component/finance-approvals-component').then(m => m.FinanceApprovalsComponent), canActivate: [authGuard], data: { title: 'Approvals' } },
      { path: 'audit/trail', loadComponent: () => import('./Encryptz/components/finance-audit-trail-component/finance-audit-page-component').then(m => m.FinanceAuditPageComponent), canActivate: [authGuard], data: { title: 'Audit Trail' } },
      { path: 'masters/hsn', loadComponent: () => import('./Encryptz/components/finance-hsn-component/finance-hsn-component').then(m => m.FinanceHsnComponent), canActivate: [authGuard], data: { title: 'HSN / SAC' } },
      { path: 'masters/items', loadComponent: () => import('./Encryptz/components/finance-items-component/finance-items-component').then(m => m.FinanceItemsComponent), canActivate: [authGuard], data: { title: 'Items' } },
      { path: 'masters/item-groups', loadComponent: () => import('./Encryptz/components/finance-item-groups-component/finance-item-groups-component').then(m => m.FinanceItemGroupsComponent), canActivate: [authGuard], data: { title: 'Item Groups' } },
      { path: 'masters/price-lists', loadComponent: () => import('./Encryptz/components/finance-price-lists-component/finance-price-lists-component').then(m => m.FinancePriceListsComponent), canActivate: [authGuard], data: { title: 'Price Lists' } },
      { path: 'masters/salesman', loadComponent: () => import('./Encryptz/components/finance-salesman-component/finance-salesman-component').then(m => m.FinanceSalesmanComponent), canActivate: [authGuard], data: { title: 'Salesman' } },
      { path: 'vouchers/journal', loadComponent: () => import('./Encryptz/components/finance-vouchers-component/finance-voucher-component').then(m => m.FinanceVoucherComponent), canActivate: [authGuard], data: { title: 'Journal', voucherType: 5, typeName: 'Journal' } },
      { path: 'vouchers/receipt', loadComponent: () => import('./Encryptz/components/finance-vouchers-component/finance-voucher-component').then(m => m.FinanceVoucherComponent), canActivate: [authGuard], data: { title: 'Receipt', voucherType: 3, typeName: 'Receipt' } },
      { path: 'vouchers/payment', loadComponent: () => import('./Encryptz/components/finance-vouchers-component/finance-voucher-component').then(m => m.FinanceVoucherComponent), canActivate: [authGuard], data: { title: 'Payment', voucherType: 4, typeName: 'Payment' } },
      // Credit / Debit Note (page 21): accounts only; the party first, with its bills, and a reason
      { path: 'vouchers/credit-note', loadComponent: () => import('./Encryptz/components/finance-vouchers-component/finance-voucher-component').then(m => m.FinanceVoucherComponent), canActivate: [authGuard], data: { title: 'Credit Note', voucherType: 7, typeName: 'Credit Note' } },
      { path: 'vouchers/purchase-order', loadComponent: () => import('./Encryptz/components/finance-orders-component/finance-order-component').then(m => m.FinanceOrderComponent), canActivate: [authGuard], data: { title: 'Purchase Order' } },
      { path: 'vouchers/purchase', loadComponent: () => import('./Encryptz/components/finance-purchase-component/finance-purchase-component').then(m => m.FinancePurchaseComponent), canActivate: [authGuard], data: { title: 'Purchase' } },
      { path: 'vouchers/sales-invoice', loadComponent: () => import('./Encryptz/components/finance-sales-invoice-component/finance-sales-invoice-component').then(m => m.FinanceSalesInvoiceComponent), canActivate: [authGuard], data: { title: 'Sales Invoice' } },
      { path: 'vouchers/purchase-return', loadComponent: () => import('./Encryptz/components/finance-purchase-return-component/finance-purchase-return-component').then(m => m.FinancePurchaseReturnComponent), canActivate: [authGuard], data: { title: 'Purchase Return' } },
      { path: 'vouchers/sales-return', loadComponent: () => import('./Encryptz/components/finance-sales-return-component/finance-sales-return-component').then(m => m.FinanceSalesReturnComponent), canActivate: [authGuard], data: { title: 'Sales Return' } },
      { path: 'vouchers/delivery-note', loadComponent: () => import('./Encryptz/components/finance-delivery-note-component/finance-delivery-note-component').then(m => m.FinanceDeliveryNoteComponent), canActivate: [authGuard], data: { title: 'Delivery Note' } },
      { path: 'vouchers/goods-received', loadComponent: () => import('./Encryptz/components/finance-grv-component/finance-grv-component').then(m => m.FinanceGrvComponent), canActivate: [authGuard], data: { title: 'Goods Received' } },
      { path: 'vouchers/debit-note', loadComponent: () => import('./Encryptz/components/finance-vouchers-component/finance-voucher-component').then(m => m.FinanceVoucherComponent), canActivate: [authGuard], data: { title: 'Debit Note', voucherType: 8, typeName: 'Debit Note' } },
      // Duplicate and Recurring (page 21): schedules, the Due list and batches
      { path: 'vouchers/recurring', loadComponent: () => import('./Encryptz/components/finance-vouchers-component/finance-recurring-component').then(m => m.FinanceRecurringComponent), canActivate: [authGuard], data: { title: 'Recurring' } },
      { path: 'vouchers/contra', loadComponent: () => import('./Encryptz/components/finance-vouchers-component/finance-voucher-component').then(m => m.FinanceVoucherComponent), canActivate: [authGuard], data: { title: 'Contra', voucherType: 6, typeName: 'Contra' } },
      // Voucher Register (page 19): /finance/vouchers/register?p=fy&t=3,4&m=202612&led=39&s=0
      { path: 'vouchers/register', loadComponent: () => import('./Encryptz/components/finance-vouchers-component/finance-voucher-register-component').then(m => m.FinanceVoucherRegisterComponent), canActivate: [authGuard], data: { title: 'Voucher Register' } },
      // Reports (page 13). The report's state is in the URL: /finance/reports/ledger?ledger=28&p=fy&d=1
      // Trial Balance (page 15): /finance/reports/trial-balance?p=fy&d=1&o=1&g=3
      { path: 'reports/trial-balance', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-trial-balance-component').then(m => m.FinanceTrialBalanceComponent), canActivate: [authGuard], data: { title: 'Trial Balance' } },
      // Outstanding (page 20): /finance/reports/outstanding?s=C&v=b&on=2026-12-21&b=bill&g=27&od=1&pty=39
      { path: 'reports/outstanding', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-outstanding-component').then(m => m.FinanceOutstandingComponent), canActivate: [authGuard], data: { title: 'Outstanding' } },
      // Accounts (page 20): the hub (Ctrl+R), Group Summary (the Trial Balance on the Accounts right) and Group Vouchers (?g=27&p=fy)
      { path: 'reports/accounts', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-report-hub-component').then(m => m.FinanceReportHubComponent), canActivate: [authGuard], data: { title: 'Accounts', hub: 'accounts' } },
      { path: 'reports/accounts/group-summary', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-trial-balance-component').then(m => m.FinanceTrialBalanceComponent), canActivate: [authGuard], data: { title: 'Group Summary', groupSummary: true } },
      { path: 'reports/accounts/group-vouchers', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-group-vouchers-component').then(m => m.FinanceGroupVouchersComponent), canActivate: [authGuard], data: { title: 'Group Vouchers' } },
      { path: 'reports/sales-register', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-gst-register-component').then(m => m.FinanceGstRegisterComponent), canActivate: [authGuard], data: { title: 'Sales Register', side: 'sales' } },
      { path: 'reports/purchase-register', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-gst-register-component').then(m => m.FinanceGstRegisterComponent), canActivate: [authGuard], data: { title: 'Purchase Register', side: 'purchase' } },
      // Physical Stock (page 39): /finance/inventory/physical-stock?open=5 (or ?voucher=, from the Stock Item Ledger)
      { path: 'inventory/physical-stock', loadComponent: () => import('./Encryptz/components/finance-stock-count-component/finance-stock-count-component').then(m => m.FinanceStockCountComponent), canActivate: [authGuard], data: { title: 'Physical Stock' } },
      // Job Work (page 44): /finance/inventory/job-work?open=5
      { path: 'inventory/job-work', loadComponent: () => import('./Encryptz/components/finance-job-work-component/finance-job-work-component').then(m => m.FinanceJobWorkComponent), canActivate: [authGuard], data: { title: 'Job Work' } },
      // Project Material (page 49): /finance/inventory/project-material?open=5
      { path: 'inventory/project-material', loadComponent: () => import('./Encryptz/components/finance-project-material-component/finance-project-material-component').then(m => m.FinanceProjectMaterialComponent), canActivate: [authGuard], data: { title: 'Project Material' } },
      // Branch Transfer (page 43): /finance/inventory/branch-transfer?open=5
      { path: 'inventory/branch-transfer', loadComponent: () => import('./Encryptz/components/finance-branch-transfer-component/finance-branch-transfer-component').then(m => m.FinanceBranchTransferComponent), canActivate: [authGuard], data: { title: 'Branch Transfer' } },
      // Godown Transfer (page 40): /finance/inventory/godown-transfer?open=5
      { path: 'inventory/godown-transfer', loadComponent: () => import('./Encryptz/components/finance-godown-transfer-component/finance-godown-transfer-component').then(m => m.FinanceGodownTransferComponent), canActivate: [authGuard], data: { title: 'Godown Transfer' } },
      // Stock Journal (page 41): /finance/inventory/stock-journal?open=5
      { path: 'masters/bom', loadComponent: () => import('./Encryptz/components/finance-bom-component/finance-bom-component').then(m => m.FinanceBomComponent), canActivate: [authGuard], data: { title: 'BOM' } },
      { path: 'inventory/stock-journal', loadComponent: () => import('./Encryptz/components/finance-stock-journal-component/finance-stock-journal-component').then(m => m.FinanceStockJournalComponent), canActivate: [authGuard], data: { title: 'Stock Journal' } },
      // Closing Stock (page 38): /finance/inventory/closing-stock?on=2026-12-31&new=1
      { path: 'inventory/closing-stock', loadComponent: () => import('./Encryptz/components/finance-closing-stock-component/finance-closing-stock-component').then(m => m.FinanceClosingStockComponent), canActivate: [authGuard], data: { title: 'Closing Stock' } },
      // Batch / Expiry (page 45): /finance/reports/batches?item=9&batch=B1
      { path: 'reports/batches', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-batch-expiry-component').then(m => m.FinanceBatchExpiryComponent), canActivate: [authGuard], data: { title: 'Batch / Expiry' } },
      // Serial Tracking (page 46): /finance/reports/serials?item=4&serial=SAC15-T2601
      { path: 'reports/serials', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-serial-tracking-component').then(m => m.FinanceSerialTrackingComponent), canActivate: [authGuard], data: { title: 'Serial Tracking' } },
      // Stock Analysis (page 47): /finance/reports/stock-analysis?v=reorder
      { path: 'reports/stock-analysis', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-stock-analysis-component').then(m => m.FinanceStockAnalysisComponent), canActivate: [authGuard], data: { title: 'Stock Analysis' } },
      // Gross Profit (page 48): /finance/reports/gross-profit?v=item
      { path: 'reports/gross-profit', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-gross-profit-component').then(m => m.FinanceGrossProfitComponent), canActivate: [authGuard], data: { title: 'Gross Profit' } },
      // GSTR-1 (page 51): /finance/gst/gstr1?m=202612&s=b2b
      { path: 'gst/gstr1', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-gstr1-component').then(m => m.FinanceGstr1Component), canActivate: [authGuard], data: { title: 'GSTR-1' } },
      // GSTR-3B (page 52): /finance/gst/gstr3b?m=202612&v=pay
      { path: 'gst/gstr3b', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-gstr3b-component').then(m => m.FinanceGstr3bComponent), canActivate: [authGuard], data: { title: 'GSTR-3B' } },
      // Filed Returns (page 53): /finance/gst/filed?fy=2026&v=changes
      { path: 'gst/filed', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-gst-filed-component').then(m => m.FinanceGstFiledComponent), canActivate: [authGuard], data: { title: 'Filed Returns' } },
      // HSN Summary (page 54): /finance/gst/hsn-summary?v=purchases&m=202612
      { path: 'gst/hsn-summary', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-hsn-summary-component').then(m => m.FinanceHsnSummaryComponent), canActivate: [authGuard], data: { title: 'HSN Summary' } },
      // Cheque Register (page 57): /finance/banking/cheques?v=issued&s=bounced
      { path: 'banking/cheques', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-cheque-register-component').then(m => m.FinanceChequeRegisterComponent), canActivate: [authGuard], data: { title: 'Cheque Register' } },
      // Bank Reconciliation (page 56): /finance/banking/reconciliation?b=<ledger>&d=2026-12-31&v=lines
      { path: 'banking/reconciliation', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-bank-rec-component').then(m => m.FinanceBankRecComponent), canActivate: [authGuard], data: { title: 'Bank Reconciliation' } },
      { path: 'banking/templates', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-bank-templates-component').then(m => m.FinanceBankTemplatesComponent), canActivate: [authGuard], data: { title: 'Statement templates' } },
      // GSTR-2B Reconciliation (page 55): /finance/gst/gstr2b?g=<gstin>&m=202612&v=agreed
      { path: 'gst/gstr2b', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-gstr2b-component').then(m => m.FinanceGstr2bComponent), canActivate: [authGuard], data: { title: 'GSTR-2B Reconciliation' } },
      // Project Statement (page 50): /finance/reports/project-statement?proj=3
      { path: 'reports/project-statement', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-project-statement-component').then(m => m.FinanceProjectStatementComponent), canActivate: [authGuard], data: { title: 'Project Statement' } },
      // Stock Summary and Stock Item Ledger (page 37): /finance/reports/stock-summary?v=items&item=5
      { path: 'reports/stock-summary', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-stock-summary-component').then(m => m.FinanceStockSummaryComponent), canActivate: [authGuard], data: { title: 'Stock Summary' } },
      { path: 'reports/registers', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-report-hub-component').then(m => m.FinanceReportHubComponent), canActivate: [authGuard], data: { title: 'Registers', hub: 'registers' } },
      // Balance Sheet (page 18): /finance/reports/balance-sheet?p=fy&d=1&v=1&g=3
      { path: 'reports/balance-sheet', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-balance-sheet-component').then(m => m.FinanceBalanceSheetComponent), canActivate: [authGuard], data: { title: 'Balance Sheet' } },
      // Profit & Loss (page 17): /finance/reports/profit-loss?p=fy&d=1&v=1&g=8
      { path: 'reports/profit-loss', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-profit-loss-component').then(m => m.FinanceProfitLossComponent), canActivate: [authGuard], data: { title: 'Profit & Loss' } },
      // Cash / Bank book (page 16): /finance/reports/cash-bank?p=fy&l=28&m=202612
      { path: 'reports/cash-bank', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-cash-bank-component').then(m => m.FinanceCashBankComponent), canActivate: [authGuard], data: { title: 'Cash / Bank book' } },
      // Daybook (page 14): /finance/reports/daybook?p=month&t=3,4&c=1&d=1
      { path: 'reports/daybook', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-daybook-component').then(m => m.FinanceDaybookComponent), canActivate: [authGuard], data: { title: 'Daybook' } },
      { path: 'reports/ledger', loadComponent: () => import('./Encryptz/components/finance-reports-component/finance-ledger-report-component').then(m => m.FinanceLedgerReportComponent), canActivate: [authGuard], data: { title: 'Ledger' } },
      { path: 'masters/groups', loadComponent: () => import('./Encryptz/components/finance-groups-component/finance-groups-component').then(m => m.FinanceGroupsComponent), canActivate: [authGuard], data: { title: 'Groups' } },
    ],
  },
  // Protected routes (with layout)
  {
    path: '',
    component: MainLayoutComponent,
    canActivate: [authGuard],
    canActivateChild: [scopeGuard],
    children: [
      { path: '', redirectTo: 'complaints/dashboard', pathMatch: 'full' },

      // 2.2 Dashboard (Admin, ServiceManager)
      // {
      //   path: 'complaints/dashboard',
      //   loadComponent: () =>
      //     import('../app/Encryptz/components/dashboard-component/dashboard-component').then(
      //       (m) => m.DashboardComponent,
      //     ),
      //      canActivate: [dashboardRedirectGuard],
      // },
      {
        path: 'admin/add-user',
        loadComponent: () => import('./Encryptz/components/add-user-component/add-user-component').then(m => m.AddUserComponent),
        canActivate: [companyUsersRolesGuard, roleGuard(['Admin', 'CompanyAdmin'])],
        data: { scope: 'company' },
      },

      // 2.1 Customer Portal

      // {
      //   path: 'customer/complaints',
      //   loadComponent: () =>
      //     import('../app/Encryptz/components/complaint-tracking-component/complaint-tracking-component').then(
      //       (m) => m.ComplaintTrackingComponent,
      //     ),
      // },

      // 2.2 Back Office - Complaints & Assignment
      // {
      //   path: 'complaints/dashboard',
      //   loadComponent: () =>
      //     import('../app/Encryptz/components/dashboard-component/dashboard-component').then(
      //       (m) => m.DashboardComponent,
      //     ),
      //   canActivate: [roleGuard(['Admin', 'ServiceManager'])],
      // },
      {
        path: 'complaints/list',
        loadComponent: () =>
          import('../app/Encryptz/components/complaint-list-component/complaint-list-component').then(
            (m) => m.ComplaintListComponent,
          ),
        canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager'])],
      },
      {
        path: 'complaints/assign',
        loadComponent: () =>
          import('../app/Encryptz/components/technician-assignment-component/technician-assignment-component').then(
            (m) => m.TechnicianAssignmentComponent,
          ),
        canActivate: [roleGuard(['Admin', 'ServiceManager'])],
      },

      // 2.3 Technician Portal
      {
        path: 'technicians/work-orders',
        loadComponent: () =>
          import('../app/Encryptz/components/work-orders-component/work-orders-component').then(
            (m) => m.WorkOrdersComponent,
          ),
        //canActivate: [roleGuard(['Admin', 'ServiceManager', 'Technician'])],
      },

      // 2.4 Tracking & Attendance
      {
        path: 'tracking/attendance',
        loadComponent: () =>
          import('../app/Encryptz/components/check-in-component/check-in-component').then(
            (m) => m.CheckInComponent,
          ),
        canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Technician'])],
      },
      {
        path: 'tracking/geo',
        loadComponent: () =>
          import('../app/Encryptz/components/geo-map-component/geo-map-component').then(
            (m) => m.GeoMapComponent,
          ),
        canActivate: [roleGuard(['Admin', 'ServiceManager'])],
      },

      // 2.5 Schedule
      {
        path: 'schedule/daily',
        loadComponent: () =>
          import('../app/Encryptz/components/daily-schedule-component/daily-schedule-component').then(
            (m) => m.DailyScheduleComponent,
          ),
        canActivate: [roleGuard(['Admin', 'ServiceManager', 'Technician'])],
      },

      // 2.6 Reports
      {
        path: 'reports/sla',
        loadComponent: () =>
          import('../app/Encryptz/components/sla-report-component/sla-report-component').then(
            (m) => m.SlaReportComponent,
          ),
        canActivate: [roleGuard(['Admin', 'ServiceManager'])],
      },
      {
        path: 'reports/productivity',
        loadComponent: () =>
          import('../app/Encryptz/components/productivity-report-component/productivity-report-component').then(
            (m) => m.ProductivityReportComponent,
          ),
        canActivate: [roleGuard(['Admin', 'ServiceManager'])],
      },
      {
        path: 'reports/attendance',
        loadComponent: () =>
          import('../app/Encryptz/components/attendance-report-component/attendance-report-component').then(
            (m) => m.AttendanceReportComponent,
          ),
        canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager'])],
      },
      {
        path: 'technicians/spare-requests',
        loadComponent: () =>
          import('../app/Encryptz/components/spare-request-component/spare-request-component').then(
            (m) => m.SpareRequestComponent,
          ),
        canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Technician'])],
      },
      {
        path: 'tracking/travel',
        loadComponent: () =>
          import('../app/Encryptz/components/travel-report-component/travel-report-component').then(
            (m) => m.TravelReportComponent,
          ),
        canActivate: [roleGuard(['Admin', 'ServiceManager'])],
      },
      {
        path: 'reports/complaints',
        loadComponent: () =>
          import('../app/Encryptz/components/complaint-report-component/complaint-report-component').then(
            (m) => m.ComplaintReportComponent,
          ),
        canActivate: [roleGuard(['Admin', 'ServiceManager'])],
      },
      {
        path: 'schedule/conflicts',
        loadComponent: () =>
          import('../app/Encryptz/components/schedule-conflicts-component/schedule-conflicts-component').then(
            (m) => m.ScheduleConflictsComponent,
          ),
        canActivate: [roleGuard(['Admin', 'ServiceManager'])],
      },
      {
        path: 'complaints/warranty',
        loadComponent: () =>
          import('../app/Encryptz/components/warranty-returns-component/warranty-returns-component').then(
            (m) => m.WarrantyReturnsComponent,
          ),
        canActivate: [roleGuard(['Admin', 'ServiceManager'])],
      },
      {
        path: 'technicians/list',
        loadComponent: () =>
          import('../app/Encryptz/components/technician-list-component/technician-list-component').then(
            (m) => m.TechnicianListComponent,
          ),
        canActivate: [roleGuard(['Admin', 'ServiceManager'])],
      },
      {
        path: 'complaints/dashboard',
        loadComponent: () =>
          import('../app/Encryptz/components/complaint-dashboard-component/complaint-dashboard-component').then(
            (m) => m.ComplaintDashboardComponent,
          ),
        canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Manager'])],
      },
      {
        // office staff register a complaint for a customer (quick access on the dashboard)
        path: 'complaints/register',
        loadComponent: () =>
          import('../app/Encryptz/components/staff-complaint-register-component/staff-complaint-register-component').then(
            (m) => m.StaffComplaintRegisterComponent,
          ),
        canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Manager'])],
        data: { title: 'Register Ticket' },
      },

      // 2. Customer Portal
      // {
      //   path: 'customer',
      //   loadComponent: () =>
      //     import('../app/Encryptz/components/customer-portal-component/customer-portal-component').then(
      //       (m) => m.CustomerPortalComponent,
      //     ),
      //   data: { title: 'Customer Portal', icon: '👤', menu: 'customer-portal' },
      // },

      // 3. Technicians (LIST + ADD/EDIT/DELETE all inside this component)
      {
        path: 'technicians/list',
        loadComponent: () =>
          import('../app/Encryptz/components/technician-list-component/technician-list-component').then(
            (m) => m.TechnicianListComponent,
          ),
        data: { title: 'Technicians', icon: '👷', menu: 'technicians' },
      },

      // 4. Tracking
      {
        path: 'tracking',
        loadComponent: () =>
          import('../app/Encryptz/components/tracking-component/tracking-component').then(
            (m) => m.TrackingComponent,
          ),
        data: { title: 'Live Tracking', icon: '📍', menu: 'tracking' },
      },

      // 5. Schedule (sub-routes)
      {
        path: 'schedule',
        children: [
          { path: '', redirectTo: 'daily', pathMatch: 'full' },
          {
            path: 'daily',
            loadComponent: () =>
              import('../app/Encryptz/components/daily-schedule-component/daily-schedule-component').then(
                (m) => m.DailyScheduleComponent,
              ),
            data: { title: 'Daily Schedule', icon: '📅', menu: 'schedule' },
          },
          {
            path: 'conflicts',
            loadComponent: () =>
              import('../app/Encryptz/components/schedule-conflicts-component/schedule-conflicts-component').then(
                (m) => m.ScheduleConflictsComponent,
              ),
            data: { title: 'Schedule Conflicts', icon: '⚡', menu: 'schedule' },
          },
        ],
      },

      // 6. Warranty Returns (under Complaints menu or standalone)
      {
        path: 'complaints/warranty',
        loadComponent: () =>
          import('../app/Encryptz/components/warranty-returns-component/warranty-returns-component').then(
            (m) => m.WarrantyReturnsComponent,
          ),
        data: { title: 'Warranty Returns', icon: '🛡️', menu: 'complaints' },
      },

      // 7. Reports
      {
        path: 'reports',
        loadComponent: () =>
          import('../app/Encryptz/components/reports-component/reports-component').then(
            (m) => m.ReportsComponent,
          ),
        data: { title: 'Reports', icon: '📈', menu: 'reports' },
      },

      // 8. Settings
      {
        path: 'settings/general',
        loadComponent: () =>
          import('../app/Encryptz/components/settings-component/settings-component').then(
            (m) => m.SettingsComponent,
          ),
        data: { title: 'Settings', icon: '⚙️', menu: 'settings' },
      },
      {
  path: 'settings/access-management',
  loadComponent: () => import('./Encryptz/components/auth-management-component/auth-management-component')
    .then(m => m.AuthManagementComponent),
  data: { scope: 'company' }
},
   {
  path: 'profile',
  loadComponent: () => import('./Encryptz/components/my-profile-component/my-profile-component')
    .then(m => m.MyProfileComponent),
  data: { title: 'My Profile', icon: 'person', scope: 'company' }
},
   {
  path: 'settings/platform',
  loadComponent: () => import('./Encryptz/components/platform-admin-component/platform-admin-component')
    .then(m => m.PlatformAdminComponent),
  canActivate: [roleGuard(['Admin', 'CompanyAdmin'], { platformAdmin: true })],
  data: { title: 'Platform Admin', icon: 'admin_panel_settings', menu: 'settings', scope: 'company', platformAdmin: true }
},
   {
  path: 'settings/roles',
  loadComponent: () => import('./Encryptz/components/user-roles/user-roles')
    .then(m => m.UserRoles),
  canActivate: [companyUsersRolesGuard],
  data: { scope: 'company' }
},
  {
  path: 'products',
  loadComponent: () => import('./Encryptz/components/product-list-component/product-list-component')
    .then(m => m.ProductListComponent)
},
  {
  // the category / sub category master (Products › Manage categories)
  path: 'products/categories',
  loadComponent: () => import('./Encryptz/components/product-categories-component/product-categories-component')
    .then(m => m.ProductCategoriesComponent),
  canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Manager'])],
  data: { title: 'Product Categories' }
},

 {
  path: 'spare-parts',
  loadComponent: () => import('./Encryptz/components/spare-part-master-component/spare-part-master-component')
    .then(m => m.SparePartMasterComponent)
},

{
  path: 'technicians/repair-parts',
  loadComponent: () => import('./Encryptz/components/repair-parts-management-component/repair-parts-management-component')
    .then(m => m.RepairPartsManagementComponent),
  canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager'])],
  data: { title: 'Repair Parts', icon: 'construction', menu: 'technicians' }
},


{
  path: 'settings/payments',
  loadComponent: () =>
    import('../app/Encryptz/components/payment-report-component/payment-report-component')
      .then(m => m.PaymentReportComponent),
  canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'Manager'])],
  data: { title: 'Payments Report', icon: 'account_balance_wallet', menu: 'admin' }
},

// 9. Sales: Sales Order (bill) -> Despatch -> Installation complaint -> Warranty
//    (sidebar entries: MainDB/12_Sales_Menus.sql)
{
  // the one customer master (party) of CRM, Sales and Service (sidebar entry: MainDB/37_Customers_Menu.sql)
  path: 'sales/customers',
  loadComponent: () => import('./Encryptz/components/customers-component/customers-component')
    .then(m => m.CustomersComponent),
  canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Manager'])],
  data: { title: 'Customers', icon: 'contacts', menu: 'sales' }
},
{
  path: 'sales/orders',
  loadComponent: () => import('./Encryptz/components/sales-order-list-component/sales-order-list-component')
    .then(m => m.SalesOrderListComponent),
  canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Manager'])],
  data: { title: 'Sales Orders', icon: 'receipt_long', menu: 'sales' }
},
{
  // sales orders waiting for their invoice PDF (sidebar entry: MainDB/44_Pending_Invoices_Menu.sql)
  path: 'sales/pending-invoices',
  loadComponent: () => import('./Encryptz/components/pending-invoices-component/pending-invoices-component')
    .then(m => m.PendingInvoicesComponent),
  canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Manager'])],
  data: { title: 'Pending Invoices', icon: 'pending_actions', menu: 'sales' }
},
{
  path: 'sales/orders/new',
  loadComponent: () => import('./Encryptz/components/sales-order-entry-component/sales-order-entry-component')
    .then(m => m.SalesOrderEntryComponent),
  canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Manager'])],
  data: { title: 'Sales Order', icon: 'receipt_long', menu: 'sales' }
},
{
  path: 'sales/orders/:id',
  loadComponent: () => import('./Encryptz/components/sales-order-entry-component/sales-order-entry-component')
    .then(m => m.SalesOrderEntryComponent),
  canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Manager'])],
  data: { title: 'Sales Order', icon: 'receipt_long', menu: 'sales' }
},
{ path: 'sales/quotations', loadComponent: () => import('./Encryptz/components/crm-quotations-component/crm-quotations-component').then(m => m.CrmQuotationsComponent), data: { title: 'Quotations', menu: 'sales' } },
{ path: 'sales/quotations/:id', loadComponent: () => import('./Encryptz/components/crm-quotation-component/crm-quotation-component').then(m => m.CrmQuotationComponent), data: { title: 'Quotation', menu: 'sales' } },
{ path: 'sales/settings', loadComponent: () => import('./Encryptz/components/sales-settings-component/sales-settings-component').then(m => m.SalesSettingsComponent), data: { title: 'Sales Settings', menu: 'sales' } },
{ path: 'sales/reports/quotations', loadComponent: () => import('./Encryptz/components/crm-reports-component/crm-reports-component').then(m => m.CrmReportsComponent), data: { title: 'Quotation Register', menu: 'sales', report: 'quotations' } },
{ path: 'sales/reports', redirectTo: 'sales/reports/register', pathMatch: 'full' },
{
  path: 'sales/reports/:report',
  loadComponent: () => import('./Encryptz/components/sales-reports-component/sales-reports-component')
    .then(m => m.SalesReportsComponent),
  canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Manager'])],
  data: { title: 'Sales Reports', icon: 'bar_chart', menu: 'sales' }
},
{
  path: 'sales/despatch',
  loadComponent: () => import('./Encryptz/components/despatch-list-component/despatch-list-component')
    .then(m => m.DespatchListComponent),
  // a Storekeeper sees the Spare Parts and Repair Parts tabs only
  canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Manager', 'Storekeeper'])],
  data: { title: 'Despatch', icon: 'local_shipping', menu: 'sales' }
},
{
  path: 'sales/despatch/view/:id',
  loadComponent: () => import('./Encryptz/components/despatch-entry-component/despatch-entry-component')
    .then(m => m.DespatchEntryComponent),
  canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Manager'])],
  data: { title: 'Despatch Details', icon: 'local_shipping', menu: 'sales', mode: 'view' }
},
{
  path: 'sales/despatch/:orderId',
  loadComponent: () => import('./Encryptz/components/despatch-entry-component/despatch-entry-component')
    .then(m => m.DespatchEntryComponent),
  canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Manager'])],
  data: { title: 'Despatch Bill', icon: 'local_shipping', menu: 'sales', mode: 'create' }
},
{
  path: 'sales/warranty',
  loadComponent: () => import('./Encryptz/components/warranty-lookup-component/warranty-lookup-component')
    .then(m => m.WarrantyLookupComponent),
  canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'ServiceManager', 'Manager', 'Technician'])],
  data: { title: 'Warranty Lookup', icon: 'verified_user', menu: 'sales' }
},
// {
//   path: 'settings/payments',
//   loadComponent: () =>
//     import('../app/Encryptz/components/payment-settings-component/payment-settings-component')
//       .then(m => m.PaymentSettingsComponent),
//   canActivate: [roleGuard(['Admin', 'CompanyAdmin', 'Manager'])],
//   data: { title: 'Payment Settings', icon: 'settings', menu: 'settings' }
// },





      // Fallback
      { path: '**', redirectTo: 'complaints/dashboard' },
    ],
  },

  { path: '**', redirectTo: 'login' },
];
