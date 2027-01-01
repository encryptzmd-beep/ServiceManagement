import { inject } from '@angular/core';
import { Router, Routes } from '@angular/router';
import { platformAnyPermissionGuard, platformGuard, platformPermissionGuard } from './platform-guards';
import { CONSOLE_PLATFORM_ADMIN_PROVIDERS, SECTION_PERMISSION } from './admin/console-platform-admin';

/**
 * The platform console (/platform): own sign-in, own layout, nothing shared with the company
 * pages. Placed before the company layout in app.routes.ts. The old Platform Admin screen runs
 * here at /platform/admin against api/sa/admin; its old place (settings/platform) keeps working
 * until PlatformAdmin:LegacyConsole is switched off.
 */
export const PLATFORM_ROUTES: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./login/platform-login').then(m => m.PlatformLoginComponent),
    title: 'Platform console sign-in',
  },
  {
    path: 'set-password',
    loadComponent: () => import('./set-password/platform-set-password').then(m => m.PlatformSetPasswordComponent),
    title: 'Set password',
  },
  {
    // one invoice to read or print, without the sidebar; the permission is checked once the session is back
    path: 'invoice/:id',
    canActivate: [platformGuard],
    children: [{
      path: '',
      loadComponent: () => import('./billing/platform-invoice-view').then(m => m.PlatformInvoiceViewComponent),
      canActivate: [platformPermissionGuard('invoices.view')],
      title: 'Invoice',
    }],
  },
  {
    path: '',
    loadComponent: () => import('./shell/platform-shell').then(m => m.PlatformShellComponent),
    canActivate: [platformGuard],
    children: [
      { path: '', loadComponent: () => import('./home/platform-home').then(m => m.PlatformHomeComponent), title: 'Platform console' },
      {
        path: 'users',
        loadComponent: () => import('./users/platform-users').then(m => m.PlatformUsersComponent),
        canActivate: [platformPermissionGuard('platformusers.manage')],
        title: 'Platform users',
      },
      {
        path: 'audit',
        loadComponent: () => import('./audit/platform-audit').then(m => m.PlatformAuditComponent),
        canActivate: [platformPermissionGuard('audit.view')],
        title: 'Audit log',
      },
      {
        // the old Platform Admin screen, one section per sidebar item (?section=companies, …)
        path: 'admin',
        loadComponent: () => import('./admin/platform-admin-host').then(m => m.PlatformAdminHostComponent),
        providers: CONSOLE_PLATFORM_ADMIN_PROVIDERS,
        canActivate: [platformAnyPermissionGuard(Object.values(SECTION_PERMISSION).filter((p): p is string => !!p))],
        title: 'Platform administration',
      },
      {
        path: 'tenants',
        loadComponent: () => import('./tenants/platform-tenants').then(m => m.PlatformTenantsComponent),
        canActivate: [platformPermissionGuard('tenants.view')],
        title: 'Subscriptions',
      },
      {
        path: 'tenant-health',
        loadComponent: () => import('./health/tenant-health').then(m => m.TenantHealthComponent),
        canActivate: [platformPermissionGuard('tenants.view')],
        title: 'Tenant health',
      },
      {
        path: 'support',
        loadComponent: () => import('./support/platform-support').then(m => m.PlatformSupportComponent),
        canActivate: [platformPermissionGuard('support.tickets')],
        title: 'Support tickets',
      },
      {
        path: 'support/:id',
        loadComponent: () => import('./support/platform-support-ticket').then(m => m.PlatformSupportTicketComponent),
        canActivate: [platformPermissionGuard('support.tickets')],
        title: 'Support ticket',
      },
      {
        path: 'tenants/new',
        loadComponent: () => import('./tenants/platform-tenant-new').then(m => m.PlatformTenantNewComponent),
        canActivate: [platformPermissionGuard('tenants.create')],
        title: 'Create tenant',
      },
      {
        path: 'dashboard',
        loadComponent: () => import('./billing/platform-dashboard').then(m => m.PlatformDashboardComponent),
        canActivate: [platformPermissionGuard('tenants.view')],
        title: 'Dashboard',
      },
      {
        path: 'invoices',
        loadComponent: () => import('./billing/platform-invoices').then(m => m.PlatformInvoicesComponent),
        canActivate: [platformPermissionGuard('invoices.view')],
        title: 'Payments and invoices',
      },
      {
        path: 'upgrade-requests',
        loadComponent: () => import('./billing/platform-upgrades').then(m => m.PlatformUpgradesComponent),
        canActivate: [platformPermissionGuard('tenants.view')],
        title: 'Upgrade requests',
      },
      {
        path: 'online-payments',
        loadComponent: () => import('./billing/platform-online-payments').then(m => m.PlatformOnlinePaymentsComponent),
        canActivate: [platformPermissionGuard('invoices.view')],
        title: 'Online payments',
      },
      {
        path: 'tenants/:id/payment',
        loadComponent: () => import('./billing/platform-payment').then(m => m.PlatformPaymentComponent),
        canActivate: [platformPermissionGuard('tenants.view'), platformPermissionGuard('invoices.view'), platformPermissionGuard('payments.record')],
        title: 'Record a payment',
      },
      {
        path: 'tenants/:id',
        loadComponent: () => import('./tenants/platform-tenant').then(m => m.PlatformTenantComponent),
        canActivate: [platformPermissionGuard('tenants.view')],
        title: 'Tenant',
      },
      { path: 'reports', pathMatch: 'full', redirectTo: 'reports/tickets' },
      {
        path: 'reports/tickets',
        loadComponent: () => import('./reports/platform-reports').then(m => m.PlatformReportsComponent),
        canActivate: [platformPermissionGuard('support.tickets')],
        data: { kind: 'tickets' },
        title: 'Ticket report',
      },
      {
        path: 'reports/onboarding',
        loadComponent: () => import('./reports/platform-reports').then(m => m.PlatformReportsComponent),
        canActivate: [platformPermissionGuard('tenants.view')],
        data: { kind: 'onboarding' },
        title: 'Onboarding report',
      },
      {
        path: 'reports/sms',
        loadComponent: () => import('./reports/platform-reports').then(m => m.PlatformReportsComponent),
        canActivate: [platformPermissionGuard('settings.manage')],
        data: { kind: 'sms' },
        title: 'SMS log',
      },
      {
        path: 'flags',
        loadComponent: () => import('./flags/platform-flags').then(m => m.PlatformFlagsComponent),
        canActivate: [platformPermissionGuard('settings.manage')],
        title: 'Feature flags',
      },
      {
        path: 'plans',
        loadComponent: () => import('./plans/platform-plans').then(m => m.PlatformPlansComponent),
        canActivate: [platformPermissionGuard('plans.manage')],
        title: 'Plans and prices',
      },
      {
        path: 'features',
        loadComponent: () => import('./features/platform-features').then(m => m.PlatformFeaturesComponent),
        canActivate: [platformPermissionGuard('plans.manage')],
        title: 'Features',
      },
      {
        path: 'hsn',
        loadComponent: () => import('./hsn/platform-hsn').then(m => m.PlatformHsnComponent),
        canActivate: [platformPermissionGuard('hsn.manage')],
        title: 'HSN / SAC',
      },
      {
        path: 'partners',
        loadComponent: () => import('./partners/platform-partners').then(m => m.PlatformPartnersComponent),
        canActivate: [platformPermissionGuard('partners.manage')],
        title: 'Sales partners',
      },
      {
        path: 'scripts',
        loadComponent: () => import('./scripts/platform-scripts').then(m => m.PlatformScriptsComponent),
        canActivate: [platformPermissionGuard('scripts.view')],
        title: 'Database scripts',
      },
      {
        // New script is a popup on the list since 2026-12-13: the old address opens it there.
        path: 'scripts/new',
        redirectTo: () => inject(Router).createUrlTree(['/platform/scripts'], { queryParams: { new: 1 } }),
      },
      {
        path: 'scripts/runs/:runId',
        loadComponent: () => import('./scripts/platform-script-run').then(m => m.PlatformScriptRunComponent),
        canActivate: [platformPermissionGuard('scripts.view')],
        title: 'Script run',
      },
      {
        path: 'scripts/:id',
        loadComponent: () => import('./scripts/platform-script').then(m => m.PlatformScriptComponent),
        canActivate: [platformPermissionGuard('scripts.view')],
        title: 'Database script',
      },
      {
        path: 'db-maintenance',
        loadComponent: () => import('./db-maintenance/db-maintenance').then(m => m.DbMaintenanceComponent),
        canActivate: [platformPermissionGuard('scripts.run')],
        title: 'DB maintenance',
      },
      {
        path: 'db-maintenance/updates/:id',
        loadComponent: () => import('./db-maintenance/db-update').then(m => m.DbUpdateComponent),
        canActivate: [platformPermissionGuard('scripts.run')],
        title: 'Database update',
      },
      {
        path: 'maintenance',
        loadComponent: () => import('./maintenance/maintenance-mode').then(m => m.MaintenanceModeComponent),
        canActivate: [platformPermissionGuard('settings.manage')],
        title: 'Maintenance mode',
      },
      {
        path: 'backups',
        loadComponent: () => import('./maintenance/backups').then(m => m.PlatformBackupsComponent),
        canActivate: [platformPermissionGuard('settings.manage')],
        title: 'Backups',
      },
      {
        // Google sends the user back here after Connect Google Drive (MainDB 82)
        path: 'backups/drive-callback',
        loadComponent: () => import('./maintenance/drive-callback').then(m => m.PlatformDriveCallbackComponent),
        canActivate: [platformPermissionGuard('settings.manage')],
        title: 'Google Drive',
      },
      {
        path: 'broadcasts',
        loadComponent: () => import('./notices/platform-broadcasts').then(m => m.PlatformBroadcastsComponent),
        canActivate: [platformPermissionGuard('broadcasts.send')],
        title: 'Broadcasts',
      },
      {
        path: 'health',
        loadComponent: () => import('./health/platform-health').then(m => m.PlatformHealthComponent),
        canActivate: [platformPermissionGuard('health.view')],
        title: 'Errors and alerts',
      },
      {
        path: 'ads',
        loadComponent: () => import('./notices/platform-ads').then(m => m.PlatformAdsComponent),
        canActivate: [platformPermissionGuard('ads.manage')],
        title: 'Ads',
      },
      {
        // the system workflow and the database schema (docs/ in git), for every platform user
        path: 'docs',
        loadComponent: () => import('./docs/platform-docs').then(m => m.PlatformDocsComponent),
        title: 'Documentation',
      },
      { path: 'account', loadComponent: () => import('./account/platform-account').then(m => m.PlatformAccountComponent), title: 'My account' },
      { path: '**', redirectTo: '' },
    ],
  },
];
