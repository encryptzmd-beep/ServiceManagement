import { inject } from '@angular/core';
import { CanActivateChildFn, CanActivateFn, Router } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { ToastService } from '../Services/toast-service';
import { AuthService } from './auth-service';
import { moduleNameOf, moduleOfMenu } from './module-paths';
import { nextScopeStep, routeForStep, ScopeNeed } from './scope-flow';


export const authGuard: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  // Do not apply admin auth logic to customer portal routes
  if (state.url.startsWith('/customer')) {
    return true;
  }

  if (auth.isLoggedIn()) {
    return true;
  }

  return router.createUrlTree(['/login']);
};


/**
 * `platformAdmin: true` also lets a platform administrator in, whatever their role
 * in the selected company is (same rule as the Administration link on the module screen).
 */
export const roleGuard = (allowedRoles: string[], options: { platformAdmin?: boolean } = {}): CanActivateFn => {
  return (_, state) => {
    const auth = inject(AuthService);
    const router = inject(Router);
    if (!auth.isLoggedIn()) return router.createUrlTree(['/login']);

    const routePath = state.url.split(/[?#]/, 1)[0].replace(/\/+$/, '') || '/';
    if (auth.hasAccess(routePath)) return true;

    if (allowedRoles.includes(auth.userRole())) return true;
    if (options.platformAdmin && auth.currentUser()?.isPlatformAdmin) return true;
    return router.createUrlTree(['/select-company']);
  };
};
/** A page of the company itself, outside the modules: a company must be selected. */
export const companySelectedGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.selectedCompanyId() ? true : inject(Router).createUrlTree(['/select-company']);
};

/**
 * The old users and roles screens edit roles shared by every company: only the platform
 * keeps them. Everybody else goes to the company's own Users & Roles.
 */
export const companyUsersRolesGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.currentUser()?.isPlatformAdmin ? true : inject(Router).createUrlTree(['/company/users-roles']);
};

// guard-guard.ts — update authGuard

// Add a new dashboardRedirectGuard for the '' → dashboard redirect
export const dashboardRedirectGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);

  if (auth.userRole() === 'Technician') {
    router.navigate(['/technicians/work-orders']);
    return false;
  }
  return true; // let dashboard load for Admin/ServiceManager
};

/**
 * Pages inside the application need a company, a module and a branch; pages marked
 * `data: { scope: 'company' }` (administration, profile) need only a company, and pages
 * marked `data: { scope: 'none' }` (personal applications) need only a login.
 * A session that is not there yet is sent to the step it is missing.
 * A platform administrator opens pages marked `data: { platformAdmin: true }` without a company,
 * and is sent to Platform Admin from any other page that needs one.
 *
 * A session works in one module at a time (the API refuses the others). A page of another module is
 * entered in that module first, at the same branch, so a link may lead from one module into another.
 */
export const scopeGuard: CanActivateChildFn = (childRoute, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  if (childRoute.data?.['platformAdmin'] && auth.isLoggedIn() && auth.currentUser()?.isPlatformAdmin) return true;

  const scope = childRoute.data?.['scope'];
  const need: ScopeNeed = scope === 'company' || scope === 'none' ? scope : 'full';
  const scopeState = auth.scopeState();
  const step = nextScopeStep(scopeState, need);
  if (step === 'ready') {
    const module = need === 'full' && state?.url ? moduleOfMenu(state.url) : null;
    if (!module || module === scopeState.moduleKey?.toUpperCase()) return true;

    const toasts = inject(ToastService);
    // a link that leads nowhere leaves the person on the page they are on; an address opened directly goes to the apps
    const refused = (message?: string) => {
      toasts.flash(message || `You cannot open ${moduleNameOf(module)}. Ask your administrator.`, 'error');
      return router.navigated ? false : router.createUrlTree(['/select-company']);
    };
    return auth.setScope(module, scopeState.locationId!, auth.selectedLocationName()).pipe(
      map(res => (res.success && res.data ? true : refused(res.message))),
      catchError(() => of(refused())),
    );
  }

  // A platform administrator without a company lands on Platform Admin, not on the company list.
  if (step === 'company' && auth.isLoggedIn() && auth.currentUser()?.isPlatformAdmin) {
    return router.createUrlTree(['/settings/platform']);
  }
  return router.createUrlTree([routeForStep(step)]);
};
