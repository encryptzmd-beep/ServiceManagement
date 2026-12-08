import { InjectionToken, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { AuthService } from '../Auth/auth-service';
import { ApiResponse } from '../Models/ApiModels';
import { PlatformTab } from './platform-nav-service';

/**
 * Where the Platform Admin screen runs. The default is the old place (settings/platform) with
 * the company login: what the user may do comes from that login. The platform console
 * (/platform/admin) provides its own: a platform user, sections by platform permission, no
 * access-code lock (the console has its own sign-in and step-up).
 */
export interface PlatformAdminContext {
  /** True inside the platform console. */
  readonly console: boolean;
  /** May manage every company (the platform sections, every company's data). */
  isPlatformAdmin(): boolean;
  /** The company the user works in, to pre-select it (null = none). */
  selectedCompanyId(): number | null;
  /** May open this section. The old place leaves it to isPlatformAdmin and the API. */
  canOpen(tab: PlatformTab): boolean;
  /** Holds this platform permission (tenants.view, tenants.delete…). Always false outside the console. */
  can(permission: string): boolean;
  /** Queues the database set-up of a company again. */
  retryProvision(companyId: number): Observable<ApiResponse<boolean>>;
}

export const PLATFORM_ADMIN_CONTEXT = new InjectionToken<PlatformAdminContext>('PLATFORM_ADMIN_CONTEXT', {
  providedIn: 'root',
  factory: (): PlatformAdminContext => {
    const auth = inject(AuthService);
    return {
      console: false,
      isPlatformAdmin: () => !!auth.currentUser()?.isPlatformAdmin,
      selectedCompanyId: () => auth.selectedCompanyId(),
      canOpen: () => true,
      can: () => false,
      retryProvision: companyId => auth.retryProvision(companyId),
    };
  },
});
