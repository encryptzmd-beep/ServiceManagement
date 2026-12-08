import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { PLATFORM_ID } from '@angular/core';
import { PlatformSessionService, isOpenPlatformAuthUrl, isPlatformConsoleUrl } from './platform-session';
import { STEP_UP_HEADER, platformInterceptor } from './platform-interceptor';
import { authInterceptor } from '../Auth/auth-interceptor';
import { AuthService } from '../Auth/auth-service';
import { safePlatformReturnUrl } from './platform-guards';
import { groupPermissions, platformUserProblem } from './users/platform-users';
import { passwordProblem } from './set-password/platform-set-password';
import { prettyJson } from './audit/platform-audit';
import { openedFromTenants } from './shell/platform-shell';

const me = { platformUserId: 1, fullName: 'Anita Menon', email: 'anita@example.com', mobileNumber: '', isAdmin: false, permissions: ['audit.view'] };
const session = (token = 'access-1') => ({ success: true, message: '', data: { accessToken: token, expiresInSeconds: 900, me } });

describe('Platform console', () => {
  let http: HttpTestingController;
  let client: HttpClient;
  let s: PlatformSessionService;
  let navigate: ReturnType<typeof vi.fn>;
  let companyLogout: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    navigate = vi.fn();
    companyLogout = vi.fn();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([platformInterceptor, authInterceptor])),
        provideHttpClientTesting(),
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: Router, useValue: { navigate, url: '/platform/users', createUrlTree: vi.fn() } },
        { provide: AuthService, useValue: { getToken: () => 'company-token', logout: companyLogout } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    client = TestBed.inject(HttpClient);
    s = TestBed.inject(PlatformSessionService);
  });

  afterEach(() => http.verify());

  const signIn = () => {
    s.verify('challenge-abcdefghijklmnopqrstuvwxyz', '123456').subscribe();
    http.expectOne(r => r.url.endsWith('/api/sa/auth/verify')).flush(session());
  };

  describe('URLs', () => {
    it('knows the console and its open sign-in endpoints', () => {
      expect(isPlatformConsoleUrl('http://x/api/sa/users')).toBe(true);
      expect(isPlatformConsoleUrl('http://x/api/Platform/companies')).toBe(false);
      expect(isOpenPlatformAuthUrl('http://x/api/sa/auth/login')).toBe(true);
      expect(isOpenPlatformAuthUrl('http://x/api/sa/auth/me')).toBe(false);
    });
  });

  describe('session', () => {
    it('keeps the access token in memory only', () => {
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      signIn();
      expect(s.token()).toBe('access-1');
      expect(s.me()?.fullName).toBe('Anita Menon');
      expect(setItem).not.toHaveBeenCalled();
      setItem.mockRestore();
    });

    it('checks permissions; an administrator has all', () => {
      signIn();
      expect(s.has('audit.view')).toBe(true);
      expect(s.has('platformusers.manage')).toBe(false);
      s.me.set({ ...me, isAdmin: true, permissions: [] });
      expect(s.has('platformusers.manage')).toBe(true);
    });

    it('sends one refresh for many callers', () => {
      let a: boolean | undefined, b: boolean | undefined;
      s.refresh().subscribe(v => (a = v));
      s.refresh().subscribe(v => (b = v));
      const reqs = http.match(r => r.url.endsWith('/api/sa/auth/refresh'));
      expect(reqs.length).toBe(1);
      expect(reqs[0].request.withCredentials).toBe(true);
      reqs[0].flush(session('access-2'));
      expect(a).toBe(true);
      expect(b).toBe(true);
      expect(s.token()).toBe('access-2');
    });

    it('signs out locally when the refresh is refused', () => {
      signIn();
      let ok: boolean | undefined;
      s.refresh().subscribe(v => (ok = v));
      http.expectOne(r => r.url.endsWith('/auth/refresh')).flush({ success: false, message: 'Sign in again.', data: null });
      expect(ok).toBe(false);
      expect(s.token()).toBeNull();
      expect(s.me()).toBeNull();
    });

    it('forgets everything after a password change', () => {
      signIn();
      s.changePassword('Kerala2026Blue', 'Kochi2027Green').subscribe();
      http.expectOne(r => r.url.endsWith('/auth/password/change')).flush({ success: true, message: '', data: null });
      expect(s.me()).toBeNull();
    });
  });

  describe('interceptor', () => {
    it('sends the platform token, never the company token, to the console', () => {
      signIn();
      client.get('http://api/api/sa/users').subscribe();
      const req = http.expectOne('http://api/api/sa/users');
      expect(req.request.headers.get('Authorization')).toBe('Bearer access-1');
      req.flush({});
    });

    it('sends no token to the open sign-in endpoints', () => {
      signIn();
      s.login('anita@example.com', 'x').subscribe();
      const req = http.expectOne(r => r.url.endsWith('/auth/login'));
      expect(req.request.headers.has('Authorization')).toBe(false);
      req.flush({ success: false, message: '', data: null });
    });

    it('still sends the company token to company endpoints', () => {
      client.get('http://api/api/Complaint/list').subscribe();
      const req = http.expectOne('http://api/api/Complaint/list');
      expect(req.request.headers.get('Authorization')).toBe('Bearer company-token');
      req.flush({});
    });

    it('answers a 401 with one refresh and a retry, without signing the company user out', () => {
      signIn();
      let body: unknown;
      client.get('http://api/api/sa/users').subscribe(v => (body = v));
      http.expectOne('http://api/api/sa/users').flush({}, { status: 401, statusText: 'Unauthorized' });
      http.expectOne(r => r.url.endsWith('/auth/refresh')).flush(session('access-2'));
      const retry = http.expectOne('http://api/api/sa/users');
      expect(retry.request.headers.get('Authorization')).toBe('Bearer access-2');
      retry.flush({ ok: true });
      expect(body).toEqual({ ok: true });
      expect(companyLogout).not.toHaveBeenCalled();
    });

    it('goes to the console sign-in when the refresh fails', () => {
      signIn();
      client.get('http://api/api/sa/users').subscribe({ error: () => undefined });
      http.expectOne('http://api/api/sa/users').flush({}, { status: 401, statusText: 'Unauthorized' });
      http.expectOne(r => r.url.endsWith('/auth/refresh')).flush({ success: false, message: '', data: null });
      expect(navigate).toHaveBeenCalledWith(['/platform/login'], { queryParams: { returnUrl: '/platform/users' } });
      expect(companyLogout).not.toHaveBeenCalled();
    });

    it('sends the step-up token while it is valid', () => {
      signIn();
      s.verifyStepUp('654321').subscribe();
      http.expectOne(r => r.url.endsWith('/auth/step-up/verify'))
        .flush({ success: true, message: '', data: { stepUpToken: 'step-1', validMinutes: 5 } });
      client.post('http://api/api/sa/users/save', {}).subscribe();
      const req = http.expectOne('http://api/api/sa/users/save');
      expect(req.request.headers.get(STEP_UP_HEADER)).toBe('step-1');
      req.flush({});
    });
  });

  describe('rules', () => {
    it('returns only inside the console', () => {
      expect(safePlatformReturnUrl('/platform/audit')).toBe('/platform/audit');
      expect(safePlatformReturnUrl('https://evil.example')).toBe('/platform');
      expect(safePlatformReturnUrl('//evil.example')).toBe('/platform');
      expect(safePlatformReturnUrl('/platform/login')).toBe('/platform');
      expect(safePlatformReturnUrl('/complaints/dashboard')).toBe('/platform');
      expect(safePlatformReturnUrl(null)).toBe('/platform');
    });

    it('checks a password as the API does', () => {
      expect(passwordProblem('short1')).not.toBeNull();
      expect(passwordProblem('onlyletterslong')).not.toBeNull();
      expect(passwordProblem('Kerala2026Blue')).toBeNull();
    });

    it('checks the platform user form', () => {
      const base = { platformUserId: 0, fullName: 'Ravi Kumar', email: 'ravi@example.com', mobileNumber: null, isAdmin: false, isActive: true, permissions: ['audit.view'] };
      expect(platformUserProblem(base)).toBeNull();
      expect(platformUserProblem({ ...base, email: 'ravi' })).not.toBeNull();
      expect(platformUserProblem({ ...base, permissions: [] })).not.toBeNull();
      expect(platformUserProblem({ ...base, permissions: [], isAdmin: true })).toBeNull();
    });

    it('groups permissions in server order', () => {
      const groups = groupPermissions([
        { permissionKey: 'b', name: 'B', groupName: 'Platform', isSensitive: false, sortOrder: 20 },
        { permissionKey: 'a', name: 'A', groupName: 'Tenants', isSensitive: false, sortOrder: 10 },
        { permissionKey: 'c', name: 'C', groupName: 'Tenants', isSensitive: true, sortOrder: 15 },
      ]);
      expect(groups.map(g => g.name)).toEqual(['Tenants', 'Platform']);
      expect(groups[0].items.map(p => p.permissionKey)).toEqual(['a', 'c']);
    });

    it('lists a tenant opened from the Tenants list under Tenants, not Subscriptions', () => {
      expect(openedFromTenants('/platform/tenants/5?from=tenants')).toBe(true);
      expect(openedFromTenants('/platform/tenants/5?from=tenants&action=delete')).toBe(true);
      expect(openedFromTenants('/platform/tenants/5')).toBe(false);
      expect(openedFromTenants('/platform/tenants?from=tenants')).toBe(false);
      expect(openedFromTenants('/platform/tenants/5/payment?from=tenantsX')).toBe(false);
    });

    it('shows audit values as readable JSON', () => {
      expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
      expect(prettyJson('Reset')).toBe('Reset');
      expect(prettyJson(null)).toBe('');
    });
  });
});
