import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, provideRouter, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { AuthService } from './auth-service';
import { firstValueFrom, isObservable, of, throwError } from 'rxjs';
import { scopeGuard } from './guard-guard';
import { ScopeState } from './scope-flow';

describe('scopeGuard', () => {
  const run = (scope: ScopeState, data: Record<string, unknown> = {}, isPlatformAdmin = false) => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideRouter([]), {
        provide: AuthService,
        useValue: { scopeState: () => scope, isLoggedIn: () => scope.loggedIn, currentUser: () => ({ isPlatformAdmin }) },
      }],
    });
    const route = { data } as unknown as ActivatedRouteSnapshot;
    const result = TestBed.runInInjectionContext(() => scopeGuard(route, {} as RouterStateSnapshot));
    return result instanceof UrlTree ? TestBed.inject(Router).serializeUrl(result) : result;
  };

  const full: ScopeState = { loggedIn: true, companyId: 2, moduleKey: 'SERVICE', locationId: 9 };

  describe('a page of another module', () => {
    const open = async (url: string, setScope: any) => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [provideRouter([]), { provide: AuthService, useValue: {
          scopeState: () => full, isLoggedIn: () => true, currentUser: () => ({}), selectedLocationName: () => 'Kochi', setScope,
        } }],
      });
      const result: any = TestBed.runInInjectionContext(() => scopeGuard({ data: {} } as any, { url } as RouterStateSnapshot));
      const value = isObservable(result) ? await firstValueFrom(result) : result;
      return value instanceof UrlTree ? TestBed.inject(Router).serializeUrl(value) : value;
    };

    it('is entered in its own module at the same branch', async () => {
      const setScope = vi.fn(() => of({ success: true, data: {} }));
      expect(await open('/sales/despatch?source=spare', setScope)).toBe(true);
      expect(setScope).toHaveBeenCalledWith('SUPPLYCHAIN', 9, 'Kochi');
    });

    it('needs no switch within the module', async () => {
      const setScope = vi.fn();
      expect(await open('/sales/warranty', setScope)).toBe(true);
      expect(setScope).not.toHaveBeenCalled();
    });

    it('is refused without access to the module', async () => {
      expect(await open('/sales/orders', () => of({ success: false, message: 'No access' }))).toBe('/select-company');
      expect(await open('/crm/leads', () => throwError(() => new Error('offline')))).toBe('/select-company');
    });
  });

  it('lets a fully scoped session into a business page', () => {
    expect(run(full)).toBe(true);
  });

  it('sends a session with only a company to the module screen', () => {
    expect(run({ ...full, moduleKey: null, locationId: null })).toBe('/select-company');
  });

  it('sends a session without a branch to the branch screen', () => {
    expect(run({ ...full, locationId: null })).toBe('/select-branch');
  });

  it('sends a session without a company to the company screen', () => {
    expect(run({ ...full, companyId: null })).toBe('/select-company');
  });

  it('sends a visitor to login', () => {
    expect(run({ ...full, loggedIn: false })).toBe('/login');
  });

  it('lets a session with only a company into a company-only page', () => {
    expect(run({ ...full, moduleKey: null, locationId: null }, { scope: 'company' })).toBe(true);
  });

  it('still asks for a company on a company-only page', () => {
    expect(run({ ...full, companyId: null }, { scope: 'company' })).toBe('/select-company');
  });

  it('sends a platform administrator without a company to Platform Admin', () => {
    expect(run({ ...full, companyId: null, moduleKey: null, locationId: null }, {}, true)).toBe('/settings/platform');
  });

  it('asks a platform administrator in a company for the module as usual', () => {
    expect(run({ ...full, moduleKey: null, locationId: null }, {}, true)).toBe('/select-company');
  });
});
