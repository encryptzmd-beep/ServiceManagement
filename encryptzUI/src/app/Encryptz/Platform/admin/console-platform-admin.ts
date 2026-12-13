import { HttpHeaders } from '@angular/common/http';
import { Injectable, Provider, computed, inject } from '@angular/core';
import { Observable, of } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { ApiResponse } from '../../Models/ApiModels';
import { PlatformService } from '../../Services/platform-service';
import { PlatformNavService, PlatformTab } from '../../Services/platform-nav-service';
import { PLATFORM_ADMIN_CONTEXT, PlatformAdminContext } from '../../Services/platform-admin-context';
import { PlatformSessionService } from '../platform-session';

/**
 * The platform permission each section of the old Platform Admin needs in the console
 * (the API checks the same keys: PlatformConsoleAdminController). Null = not in the console:
 * the old platform administrators are replaced by Platform users.
 */
export const SECTION_PERMISSION: Record<PlatformTab, string | null> = {
  companies: 'tenants.view',
  projects: 'tenants.view',
  locations: null,            // branches are on the tenant page (Branches tab)
  branchAccess: 'tenants.view',
  access: 'tenants.view',
  applications: 'plans.manage',
  verification: 'verification.review',
  servers: 'dbservers.manage',
  settings: 'settings.manage',
  loginAds: 'ads.manage',
  menus: 'menus.manage',
  admins: null,
};

export function isSection(value: string | null | undefined): value is PlatformTab {
  return !!value && Object.prototype.hasOwnProperty.call(SECTION_PERMISSION, value);
}

/**
 * The old screen's API, on the console's paths (api/sa/admin, the same sub-paths). No access-code
 * header: the console interceptor adds the platform token and the step-up token.
 */
@Injectable()
export class ConsolePlatformService extends PlatformService {
  protected override api = `${environment.apiUrl}/api/sa/admin`;

  protected override get headers(): HttpHeaders {
    return new HttpHeaders();
  }

  /** The console has its own sign-in: the screen is never locked. */
  override isUnlocked(): Observable<{ success: boolean; unlocked: boolean }> {
    return of({ success: true, unlocked: true });
  }

  override setUnlockToken(_token: string): void { /* not used in the console */ }
  override lock(): void { /* not used in the console */ }

  retryProvision(companyId: number): Observable<ApiResponse<boolean>> {
    return this.http.post<ApiResponse<boolean>>(`${this.api}/companies/${companyId}/retry-provision`, {});
  }
}

/** In the console the sections are in the console's own sidebar: the screen hides its tabs. */
@Injectable()
export class ConsolePlatformNavService extends PlatformNavService {
  override inSidebar = computed(() => true);
}

function consoleContext(): PlatformAdminContext {
  const session = inject(PlatformSessionService);
  const api = inject(PlatformService) as ConsolePlatformService;
  return {
    console: true,
    isPlatformAdmin: () => true,
    selectedCompanyId: () => null,
    canOpen: tab => {
      const key = SECTION_PERMISSION[tab];
      return key !== null && session.has(key);
    },
    can: permission => session.has(permission),
    retryProvision: companyId => api.retryProvision(companyId),
  };
}

/** Providers of the /platform/admin route. */
export const CONSOLE_PLATFORM_ADMIN_PROVIDERS: Provider[] = [
  { provide: PlatformService, useClass: ConsolePlatformService },
  { provide: PlatformNavService, useClass: ConsolePlatformNavService },
  { provide: PLATFORM_ADMIN_CONTEXT, useFactory: consoleContext },
];
