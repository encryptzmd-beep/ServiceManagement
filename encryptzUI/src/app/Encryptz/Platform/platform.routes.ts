import { Routes } from '@angular/router';
import { platformGuard, platformPermissionGuard } from './platform-guards';

/**
 * The platform console (/platform): own sign-in, own layout, nothing shared with the company
 * pages. Placed before the company layout in app.routes.ts. The old Platform Admin screen
 * (settings/platform) keeps working next to it until the cutover.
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
      { path: 'account', loadComponent: () => import('./account/platform-account').then(m => m.PlatformAccountComponent), title: 'My account' },
      { path: '**', redirectTo: '' },
    ],
  },
];
