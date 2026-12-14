import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from './auth-service';

describe('AuthService scope', () => {
  let http: HttpTestingController;

  const create = (): AuthService => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
    return TestBed.inject(AuthService);
  };

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it('has no scope for a fresh browser', () => {
    const auth = create();
    expect(auth.scopeState()).toEqual({ loggedIn: false, companyId: null, moduleKey: null, locationId: null });
  });

  it('keeps a session that the previous UI scoped', () => {
    localStorage.setItem('encryptz_token', 't');
    localStorage.setItem('encryptz_user', JSON.stringify({
      token: 't', fullName: 'A', role: 'Technician', userId: 5, menus: [],
      companyId: 1, projectId: 1, projectKey: 'C001-P001', locationId: 2,
    }));
    localStorage.setItem('selected_company_id', '1');
    localStorage.setItem('selected_location_id', '2');

    const auth = create();

    expect(auth.scopeState()).toEqual({ loggedIn: true, companyId: 1, moduleKey: 'SERVICE', locationId: 2 });
  });

  it('asks the API for the modules of the selected company', () => {
    const auth = create();
    let names: string[] = [];
    auth.getModules().subscribe(res => names = (res.data || []).map(m => m.moduleName));

    const req = http.expectOne(r => r.url.endsWith('/api/auth/modules'));
    expect(req.request.method).toBe('GET');
    req.flush({ success: true, message: '', data: [{ moduleId: 1, moduleKey: 'SERVICE', moduleName: 'Service Management', description: '', icon: 'build', sortOrder: 1, state: 'Available' }] });

    expect(names).toEqual(['Service Management']);
  });

  it('asks for the branches of a module', () => {
    const auth = create();
    auth.getBranches('SERVICE').subscribe();

    const req = http.expectOne(r => r.url.endsWith('/api/auth/locations'));
    expect(req.request.params.get('moduleKey')).toBe('SERVICE');
    req.flush({ success: true, message: '', data: [] });
  });

  it('stores the module and the branch when the scope is set', () => {
    localStorage.setItem('selected_company_id', '2');
    const auth = create();

    auth.setScope('SERVICE', 9, 'Elankulam').subscribe();

    const req = http.expectOne(r => r.url.endsWith('/api/auth/set-scope'));
    expect(req.request.body).toEqual({ companyId: 2, moduleKey: 'SERVICE', locationId: 9 });
    req.flush({ success: true, message: '', data: {
      token: 'scoped', fullName: 'A', role: 'Admin', userId: 5, menus: [],
      companyId: 2, projectId: 2, projectKey: 'C002-P001', moduleKey: 'SERVICE', locationId: 9,
    } });

    expect(auth.scopeState()).toEqual({ loggedIn: true, companyId: 2, moduleKey: 'SERVICE', locationId: 9 });
    expect(auth.selectedLocationName()).toBe('Elankulam');
    expect(localStorage.getItem('encryptz_token')).toBe('scoped');
    expect(localStorage.getItem('selected_module_key')).toBe('SERVICE');
  });

  it('does not store anything when the scope is refused', () => {
    localStorage.setItem('selected_company_id', '2');
    const auth = create();

    auth.setScope('SERVICE', 9).subscribe();
    http.expectOne(r => r.url.endsWith('/api/auth/set-scope'))
      .flush({ success: false, message: 'You don\'t have access to this module. Ask your administrator', data: null });

    expect(auth.selectedModuleKey()).toBeNull();
    expect(localStorage.getItem('selected_module_key')).toBeNull();
  });

  it('forgets the module and the branch when another company is selected', () => {
    localStorage.setItem('encryptz_token', 't');
    localStorage.setItem('encryptz_user', JSON.stringify({ token: 't', fullName: 'A', role: 'Admin', userId: 5, menus: [] }));
    localStorage.setItem('selected_company_id', '1');
    localStorage.setItem('selected_module_key', 'SERVICE');
    localStorage.setItem('selected_location_id', '2');
    localStorage.setItem('selected_location_name', 'Main');
    const auth = create();

    auth.selectCompany(2).subscribe();
    http.expectOne(r => r.url.endsWith('/api/auth/select-company')).flush({ success: true, message: '', data: {
      token: 'company', fullName: 'A', role: 'Admin', userId: 5, menus: [],
      companyId: 2, projectId: 0, projectKey: '', moduleKey: '', locationId: 0,
    } });

    expect(auth.scopeState()).toEqual({ loggedIn: true, companyId: 2, moduleKey: null, locationId: null });
    expect(auth.selectedLocationName()).toBe('');
    expect(localStorage.getItem('selected_module_key')).toBeNull();
    expect(localStorage.getItem('selected_location_id')).toBeNull();
  });

  it('keeps the address printed on documents over a page reload, for the selected company only', () => {
    const answer = (companyId: number) => ({ success: true, message: '', data: {
      token: 'company', fullName: 'A', role: 'Admin', userId: 5, menus: [],
      companyId, projectId: 0, projectKey: '', moduleKey: '', locationId: 0,
    } });
    localStorage.setItem('encryptz_token', 't');
    localStorage.setItem('encryptz_user', JSON.stringify({ token: 't', fullName: 'A', role: 'Admin', userId: 5, menus: [] }));
    let auth = create();
    auth.getUserCompanies().subscribe();
    http.expectOne(r => r.url.endsWith('/api/auth/user-companies')).flush({ success: true, data: [
      { companyId: 2, companyName: 'MEERA COOL CARE', companyCode: 'MEERACC', address: '14/302 Chittur Road', city: 'Palakkad', phoneNumber: '9000041871', roleInCompany: 'Admin', isLinked: true },
    ] });
    auth.selectCompany(2).subscribe();
    http.expectOne(r => r.url.endsWith('/api/auth/select-company')).flush(answer(2));

    TestBed.resetTestingModule();
    auth = create();
    expect(auth.companies()).toEqual([]);
    expect(auth.companyCard()).toMatchObject({ address: '14/302 Chittur Road', city: 'Palakkad', phoneNumber: '9000041871' });

    auth.selectCompany(3).subscribe();
    http.expectOne(r => r.url.endsWith('/api/auth/select-company')).flush(answer(3));
    expect(auth.companyCard()).toBeNull();

    auth.clearSession();
    expect(localStorage.getItem('selected_company_card')).toBeNull();
  });

  it('clears the scope on logout', () => {
    localStorage.setItem('selected_module_key', 'SERVICE');
    localStorage.setItem('selected_location_name', 'Main');
    const auth = create();

    auth.clearSession();

    expect(localStorage.getItem('selected_module_key')).toBeNull();
    expect(localStorage.getItem('selected_location_name')).toBeNull();
    expect(auth.selectedModuleKey()).toBeNull();
  });

  const scopedAnswer = {
    token: 'scoped', fullName: 'A', role: 'Admin', userId: 5, menus: [],
    companyId: 2, projectId: 2, projectKey: 'C002-P001', moduleKey: 'SERVICE', locationId: 9,
  };
  const startScoped = () => {
    localStorage.setItem('encryptz_token', 't');
    localStorage.setItem('encryptz_user', JSON.stringify({ ...scopedAnswer, token: 't' }));
    localStorage.setItem('selected_company_id', '2');
    localStorage.setItem('selected_module_key', 'SERVICE');
    localStorage.setItem('selected_location_id', '9');
    localStorage.setItem('selected_location_name', 'Elankulam');
  };
  const scoped9 = { loggedIn: true, companyId: 2, moduleKey: 'SERVICE', locationId: 9 };

  it('uses the requested branch when the answer carries none', () => {
    localStorage.setItem('selected_company_id', '2');
    const auth = create();
    auth.setScope('SERVICE', 9, 'Elankulam').subscribe();
    const { moduleKey, ...noModule } = scopedAnswer;
    http.expectOne(r => r.url.endsWith('/api/auth/set-scope'))
      .flush({ success: true, message: '', data: { ...noModule, locationId: 0 } });
    expect(auth.scopeState()).toEqual(scoped9);
  });

  it('keeps the scope over a reload', () => {
    localStorage.setItem('selected_company_id', '2');
    const auth = create();
    auth.setScope('SERVICE', 9, 'Elankulam').subscribe();
    http.expectOne(r => r.url.endsWith('/api/auth/set-scope')).flush({ success: true, message: '', data: scopedAnswer });

    TestBed.resetTestingModule();
    const again = create();

    expect(again.scopeState()).toEqual(scoped9);
    expect(again.selectedLocationName()).toBe('Elankulam');
  });

  it('keeps an existing scope when a new one is refused', () => {
    startScoped();
    const auth = create();
    auth.setScope('SERVICE', 12).subscribe();
    http.expectOne(r => r.url.endsWith('/api/auth/set-scope'))
      .flush({ success: false, message: 'no', data: null });

    expect(auth.scopeState()).toEqual(scoped9);
    expect(localStorage.getItem('selected_location_id')).toBe('9');
    expect(localStorage.getItem('selected_module_key')).toBe('SERVICE');
  });

  it('keeps an existing scope when the call fails', () => {
    startScoped();
    const auth = create();
    let failed = false;
    auth.setScope('SERVICE', 12).subscribe({ error: () => failed = true });
    http.expectOne(r => r.url.endsWith('/api/auth/set-scope'))
      .flush('x', { status: 500, statusText: 'Server Error' });

    expect(failed).toBe(true);
    expect(auth.scopeState()).toEqual(scoped9);
    expect(localStorage.getItem('selected_location_id')).toBe('9');
  });

  it('forgets company, module and branch when the selected company is cleared', () => {
    startScoped();
    const auth = create();
    auth.clearSelectedCompany();
    expect(auth.scopeState()).toEqual({ loggedIn: true, companyId: null, moduleKey: null, locationId: null });
  });

  it('is logged in with its companies after a reload on the company list', () => {
    const companies = [{ companyId: 2, companyName: 'X', companyCode: 'C002', roleInCompany: 'Admin', isLinked: false }];
    localStorage.setItem('temp_login', JSON.stringify({ token: 'login-token', userId: 5, fullName: 'A', role: 'Admin', menus: [{ menuPath: '/x' }], companies }));

    const auth = create();

    expect(auth.isLoggedIn()).toBe(true);
    expect(auth.userId()).toBe(5);
    expect(auth.companies()).toEqual(companies);
    expect(auth.menus()).toEqual([]);
    expect(auth.currentUser()?.menus).toEqual([]);
  });

  describe('changes made in another tab', () => {
    const fire = (init: StorageEventInit) => window.dispatchEvent(new StorageEvent('storage', init));
    const watch = (loggedIn = true, path = '/complaints/dashboard') => {
      if (loggedIn) {
        localStorage.setItem('encryptz_token', 't');
        localStorage.setItem('encryptz_user', JSON.stringify({ token: 't', userId: 5, role: 'Admin', menus: [] }));
      }
      const auth = create();
      vi.spyOn(auth as any, 'currentPath').mockReturnValue(path);
      const spy = vi.spyOn(auth as any, 'reloadPage').mockImplementation(() => {});
      return spy;
    };

    it('keeps its own module and branch when another tab changes them', () => {
      const spy = watch();
      fire({ key: 'selected_location_id', oldValue: '1', newValue: '2' });
      fire({ key: 'selected_module_key', oldValue: 'SERVICE', newValue: 'CRM' });
      fire({ key: 'encryptz_token', oldValue: 't', newValue: 'crm-token' });
      expect(spy).not.toHaveBeenCalled();
      expect(sessionStorage.getItem('encryptz_token')).toBe('t');
    });

    it('ends this tab too when another tab logs out', () => {
      const spy = watch();
      fire({ key: 'encryptz_token', oldValue: 't', newValue: null });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem('encryptz_token')).toBeNull();
    });

    it('does not keep the old person when another person logs in', () => {
      const spy = watch();
      fire({ key: 'encryptz_user', newValue: JSON.stringify({ userId: 9 }) });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem('encryptz_token')).toBeNull();
    });

    it('reloads when the storage was cleared', () => {
      const spy = watch();
      fire({ key: null });
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('does not reload a tab that has no session', () => {
      const spy = watch(false, '/login');
      fire({ key: 'encryptz_token', oldValue: null, newValue: 'new' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('does not reload a customer portal page', () => {
      const spy = watch(true, '/customer/dashboard');
      fire({ key: 'encryptz_token', oldValue: 'a', newValue: 'b' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('ignores an unrelated key', () => {
      const spy = watch();
      fire({ key: 'something_else', oldValue: '1', newValue: '2' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('ignores a write that did not change the value', () => {
      const spy = watch();
      fire({ key: 'encryptz_token', oldValue: 'a', newValue: 'a' });
      expect(spy).not.toHaveBeenCalled();
    });
  });
});
