import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PLATFORM_ID, Provider } from '@angular/core';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { PlatformService } from '../../Services/platform-service';
import { PlatformNavService } from '../../Services/platform-nav-service';
import { PLATFORM_ADMIN_CONTEXT } from '../../Services/platform-admin-context';
import { AuthService } from '../../Auth/auth-service';
import { PlatformAdminComponent } from '../../components/platform-admin-component/platform-admin-component';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { platformInterceptor } from '../platform-interceptor';
import { authInterceptor } from '../../Auth/auth-interceptor';
import { CONSOLE_PLATFORM_ADMIN_PROVIDERS, SECTION_PERMISSION, isSection } from './console-platform-admin';
import { legacyAdminsToAdd } from '../platform-api';
import { PLATFORM_NAV, groupNav } from '../shell/platform-shell';

const me = (permissions: string[], isAdmin = false) =>
  ({ platformUserId: 1, fullName: 'Anita Menon', email: 'anita@example.com', mobileNumber: '', isAdmin, permissions });

describe('Platform Admin in the platform console', () => {
  let http: HttpTestingController;
  let session: PlatformSessionService;

  const setUp = (permissions: string[], isAdmin = false, extra: Provider[] = []) => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([platformInterceptor, authInterceptor])),
        provideHttpClientTesting(),
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: Router, useValue: { navigate: vi.fn(), navigateByUrl: vi.fn(() => Promise.resolve(true)), url: '/platform/admin', parseUrl: () => ({ queryParams: {} }), createUrlTree: vi.fn() } },
        { provide: AuthService, useValue: { getToken: () => 'company-token', logout: vi.fn(), currentUser: () => null, selectedCompanyId: () => null } },
        ...CONSOLE_PLATFORM_ADMIN_PROVIDERS,
        ...extra,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    session = TestBed.inject(PlatformSessionService);
    session.me.set(me(permissions, isAdmin));
  };

  afterEach(() => http?.verify());

  describe('the API', () => {
    beforeEach(() => setUp(['tenants.view']));

    it('uses the console paths and never the old access-code header', () => {
      const api = TestBed.inject(PlatformService);
      api.getCompanies().subscribe();
      const req = http.expectOne(r => r.url.endsWith('/api/sa/admin/companies'));
      expect(req.request.headers.has('X-Platform-Token')).toBe(false);
      req.flush({ success: true, message: '', data: [] });
    });

    it('is never locked', () => {
      let unlocked: boolean | undefined;
      TestBed.inject(PlatformService).isUnlocked().subscribe(r => (unlocked = r.unlocked));
      expect(unlocked).toBe(true);
    });

    it('keeps the sections in the console sidebar', () => {
      expect(TestBed.inject(PlatformNavService).inSidebar()).toBe(true);
    });
  });

  describe('sections by permission', () => {
    it('opens only what the platform user may see; the old administrators never', () => {
      setUp(['tenants.view', 'ads.manage']);
      const ctx = TestBed.inject(PLATFORM_ADMIN_CONTEXT);
      expect(ctx.console).toBe(true);
      expect(ctx.canOpen('companies')).toBe(true);
      expect(ctx.canOpen('branchAccess')).toBe(true);
      expect(ctx.canOpen('loginAds')).toBe(true);
      expect(ctx.canOpen('settings')).toBe(false);
      expect(ctx.canOpen('servers')).toBe(false);
      expect(ctx.canOpen('admins')).toBe(false);
    });

    it('opens everything but the old administrators and Branches (on the tenant page now) for a platform administrator', () => {
      setUp([], true);
      const ctx = TestBed.inject(PLATFORM_ADMIN_CONTEXT);
      expect(Object.keys(SECTION_PERMISSION).filter(t => ctx.canOpen(t as any)).sort())
        .toEqual(Object.keys(SECTION_PERMISSION).filter(t => t !== 'admins' && t !== 'locations').sort());
    });

    it('knows its sections', () => {
      expect(isSection('loginAds')).toBe(true);
      expect(isSection('toString')).toBe(false);
      expect(isSection(null)).toBe(false);
    });
  });

  describe('the screen', () => {
    const fakeApi = (calls: string[]) => ({
      isUnlocked: () => of({ success: true, unlocked: true }),
      getCompanies: () => { calls.push('companies'); return of({ success: true, message: '', data: [] }); },
      getProjects: () => { calls.push('projects'); return of({ success: true, message: '', data: [] }); },
      getLoginAds: () => { calls.push('loginAds'); return of({ success: true, message: '', data: [] }); },
      loginAdImage: () => of(new Blob()),
      lock: () => {},
    });

    const render = (permissions: string[], calls: string[]) => {
      setUp(permissions, false, [{ provide: PlatformService, useValue: fakeApi(calls) }]);
      const fixture = TestBed.createComponent(PlatformAdminComponent);
      fixture.detectChanges();
      return fixture;
    };

    it('opens on a section the user may see and reads no company list without tenants.view', () => {
      const calls: string[] = [];
      const fixture = render(['ads.manage'], calls);

      expect(fixture.componentInstance.tab()).toBe('loginAds');
      expect(calls).not.toContain('companies');
      expect(calls).not.toContain('projects');
    });

    it('has no access-code lock and no Lock button, and names the section', () => {
      const calls: string[] = [];
      const fixture = render(['tenants.view'], calls);
      const text = fixture.nativeElement.textContent as string;

      expect(text).not.toContain('Platform Admin is locked');
      expect(Array.from(fixture.nativeElement.querySelectorAll('button')).some((b: any) => b.textContent.trim() === 'Lock')).toBe(false);
      expect(fixture.nativeElement.querySelector('.fx-page-title').textContent).toContain('Tenants');
      expect(text).not.toContain('moving to the');
      expect(calls).toContain('companies');
    });

    it('does not open a section the user may not see', () => {
      const calls: string[] = [];
      const fixture = render(['tenants.view'], calls);
      fixture.componentInstance.setTab('settings');
      expect(fixture.componentInstance.tab()).toBe('companies');
    });
  });

  describe('step-up', () => {
    beforeEach(() => setUp(['settings.manage']));

    it('asks for the code when the API wants it and sends the request once more', async () => {
      const stepUp = TestBed.inject(PlatformStepUpService);
      const ensure = vi.spyOn(stepUp, 'ensure').mockResolvedValue(true);
      let body: unknown;
      TestBed.inject(HttpClient).post('http://api/api/sa/admin/settings/save', { settingKey: 'PublicUrl' }).subscribe(v => (body = v));

      http.expectOne('http://api/api/sa/admin/settings/save')
        .flush({ success: false, code: 'STEP_UP', message: 'Enter the code' }, { status: 403, statusText: 'Forbidden' });
      await Promise.resolve();
      await Promise.resolve();

      expect(ensure).toHaveBeenCalled();
      http.expectOne('http://api/api/sa/admin/settings/save').flush({ success: true, message: 'Saved', data: true });
      expect(body).toEqual({ success: true, message: 'Saved', data: true });
    });

    it('passes the 403 on when the code is cancelled', async () => {
      const stepUp = TestBed.inject(PlatformStepUpService);
      vi.spyOn(stepUp, 'ensure').mockResolvedValue(false);
      let status = 0;
      TestBed.inject(HttpClient).post('http://api/api/sa/admin/settings/save', {}).subscribe({ error: e => (status = e.status) });

      http.expectOne('http://api/api/sa/admin/settings/save')
        .flush({ success: false, code: 'STEP_UP', message: 'Enter the code' }, { status: 403, statusText: 'Forbidden' });
      await Promise.resolve();
      await Promise.resolve();

      expect(status).toBe(403);
    });

    it('leaves a plain 403 alone', () => {
      const stepUp = TestBed.inject(PlatformStepUpService);
      const ensure = vi.spyOn(stepUp, 'ensure');
      let status = 0;
      TestBed.inject(HttpClient).get('http://api/api/sa/admin/settings').subscribe({ error: e => (status = e.status) });
      http.expectOne('http://api/api/sa/admin/settings')
        .flush({ success: false, code: 'NO_PERMISSION', message: 'No' }, { status: 403, statusText: 'Forbidden' });

      expect(ensure).not.toHaveBeenCalled();
      expect(status).toBe(403);
    });
  });
});

describe('Console helpers', () => {
  it('offers only active old administrators who are not platform users yet', () => {
    const legacy = [
      { userId: 1, fullName: 'Ravi Kumar', email: 'Ravi@Example.com', mobileNumber: '', isActive: true },
      { userId: 2, fullName: 'Meera Nair', email: 'meera@example.com', mobileNumber: '', isActive: true },
      { userId: 3, fullName: 'Old Admin', email: 'old@example.com', mobileNumber: '', isActive: false },
      { userId: 4, fullName: 'No Mail', email: ' ', mobileNumber: '', isActive: true },
    ];
    const users = [{ platformUserId: 9, fullName: 'Ravi', email: 'ravi@example.com ', mobileNumber: '', isAdmin: false, isActive: true, hasPassword: true, lastLoginAt: null, createdAt: '', permissions: [] }];

    expect(legacyAdminsToAdd(legacy, users as any).map(a => a.userId)).toEqual([2]);
  });

  it('lists every section once, under its heading, in order', () => {
    const keys = PLATFORM_NAV.map(n => n.key);
    expect(new Set(keys).size).toBe(keys.length);

    const groups = groupNav(PLATFORM_NAV).map(g => g.name);
    expect(new Set(groups).size).toBe(groups.length);   // a heading is never split
    expect(groups).toEqual(['', 'Tenants', 'Billing', 'Reports', 'Catalogue', 'Content', 'Databases', 'Notices', 'Platform', 'Help', 'Account']);
  });

  it('asks in the sidebar for the permission the API asks for', () => {
    for (const item of PLATFORM_NAV.filter(n => n.section)) {
      expect(item.permission).toBe(SECTION_PERMISSION[item.section as keyof typeof SECTION_PERMISSION]);
    }
    expect(PLATFORM_NAV.some(n => n.section === 'admins')).toBe(false);
  });
});
