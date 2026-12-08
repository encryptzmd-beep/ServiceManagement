import { Routes } from '@angular/router';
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
        path: 'tenants/new',
        loadComponent: () => import('./tenants/platform-tenant-new').then(m => m.PlatformTenantNewComponent),
        canActivate: [platformPermissionGuard('tenants.create')],
        title: 'Create tenant',
      },
      {
        path: 'tenants/:id',
        loadComponent: () => import('./tenants/platform-tenant').then(m => m.PlatformTenantComponent),
        canActivate: [platformPermissionGuard('tenants.view')],
        title: 'Tenant',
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
        path: 'partners',
        loadComponent: () => import('./partners/platform-partners').then(m => m.PlatformPartnersComponent),
        canActivate: [platformPermissionGuard('partners.manage')],
        title: 'Sales partners',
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
