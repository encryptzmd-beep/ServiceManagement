import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { PlatformSessionService } from './platform-session';

/** Only a path inside the console, never another site or a protocol-relative URL. */
export function safePlatformReturnUrl(url: string | null | undefined): string {
  if (!url || !url.startsWith('/platform') || url.startsWith('//') || url.startsWith('/platform/login')
      || url.startsWith('/platform/set-password') || url.includes('\\'))
    return '/platform';
  return url;
}

/** Signed in to the console (or signed in again silently from the refresh cookie). */
export const platformGuard: CanActivateFn = (_route, state) => {
  const session = inject(PlatformSessionService);
  const router = inject(Router);
  return session.ensure().pipe(
    map(ok => ok ? true : router.createUrlTree(['/platform/login'], { queryParams: { returnUrl: state.url } })),
  );
};

/** The signed-in platform user has this permission (an administrator has all). */
export function platformPermissionGuard(permission: string): CanActivateFn {
  return () => {
    const session = inject(PlatformSessionService);
    return session.has(permission) ? true : inject(Router).createUrlTree(['/platform']);
  };
}

/** The signed-in platform user has at least one of these permissions. */
export function platformAnyPermissionGuard(permissions: string[]): CanActivateFn {
  return () => {
    const session = inject(PlatformSessionService);
    return permissions.some(p => session.has(p)) ? true : inject(Router).createUrlTree(['/platform']);
  };
}
