import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, catchError, finalize, from, map, of, shareReplay, tap } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface ApiResult<T> {
  success: boolean;
  message: string;
  data: T;
}

export interface PlatformMe {
  platformUserId: number;
  fullName: string;
  email: string;
  mobileNumber: string;
  isAdmin: boolean;
  permissions: string[];
}

export interface PlatformLoginChallenge {
  challenge: string;
  maskedEmail: string;
  validMinutes: number;
  /** A trusted browser (MainDB 65): already signed in, no code was sent. */
  session?: PlatformSessionData | null;
}

/** What the login page offers (MainDB 64, 65). */
export interface PlatformLoginOptions {
  googleClientId: string;
  /** Days a browser may be trusted after the code; 0 = no "Trust this browser" tick box. */
  trustBrowserDays: number;
}

/** A browser the platform user trusted (My account). */
export interface PlatformTrustedBrowser {
  id: number;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  userAgent: string;
  isThisBrowser: boolean;
}

export interface PlatformSessionData {
  accessToken: string;
  expiresInSeconds: number;
  me: PlatformMe;
}

/** The platform console API (separate login, own tokens). */
export const PLATFORM_API = `${environment.apiUrl}/api/sa`;

/** Requests of the platform console: the company interceptor leaves them alone. */
export const isPlatformConsoleUrl = (url: string) => url.toLowerCase().includes('/api/sa/');

/** Sign-in and session endpoints: open, and they carry the refresh cookie. */
export const isPlatformAuthUrl = (url: string) => url.toLowerCase().includes('/api/sa/auth/');

/** Endpoints a signed-in token is never sent to (and whose 401 is not retried). */
const OPEN_AUTH = ['/auth/login', '/auth/options', '/auth/google', '/auth/verify', '/auth/refresh', '/auth/logout', '/auth/password/forgot', '/auth/password/set'];
export const isOpenPlatformAuthUrl = (url: string) => OPEN_AUTH.some(p => url.toLowerCase().includes('/api/sa' + p));

/**
 * The platform console session. The access token lives in memory only (never in
 * localStorage); the refresh token is an httpOnly cookie the browser sends to /api/sa/auth.
 * A reload signs in again silently through refresh(). Refreshes are serialised across tabs
 * (Web Locks), because the server ends every session when one refresh token is used twice.
 */
@Injectable({ providedIn: 'root' })
export class PlatformSessionService {
  private http = inject(HttpClient);

  readonly me = signal<PlatformMe | null>(null);
  readonly signedIn = computed(() => this.me() !== null);

  private accessToken: string | null = null;
  private refreshing$: Observable<boolean> | null = null;
  private stepUp: { token: string; until: number } | null = null;

  token(): string | null {
    return this.accessToken;
  }

  /** An administrator has every permission. */
  has(permission: string): boolean {
    const me = this.me();
    return !!me && (me.isAdmin || me.permissions.includes(permission));
  }

  /** On a trusted browser the answer carries the session: signed in without a code. */
  login(email: string, password: string): Observable<ApiResult<PlatformLoginChallenge>> {
    return this.http.post<ApiResult<PlatformLoginChallenge>>(`${PLATFORM_API}/auth/login`, { email, password })
      .pipe(tap(res => this.storeTrusted(res)));
  }

  /** What the login page offers: googleClientId empty = no Google button (MainDB 64); trustBrowserDays 0 = no tick box (65). */
  loginOptions(): Observable<ApiResult<PlatformLoginOptions>> {
    return this.http.get<ApiResult<PlatformLoginOptions>>(`${PLATFORM_API}/auth/options`);
  }

  /** Continue with Google in place of the password: the e-mailed code follows (not on a trusted browser). */
  googleLogin(credential: string): Observable<ApiResult<PlatformLoginChallenge>> {
    return this.http.post<ApiResult<PlatformLoginChallenge>>(`${PLATFORM_API}/auth/google`, { credential })
      .pipe(tap(res => this.storeTrusted(res)));
  }

  /** trustBrowser: the next sign-ins on this browser ask no code (when the platform allows it). */
  verify(challenge: string, code: string, trustBrowser = false): Observable<ApiResult<PlatformSessionData>> {
    return this.http.post<ApiResult<PlatformSessionData>>(`${PLATFORM_API}/auth/verify`, { challenge, code, trustBrowser })
      .pipe(tap(res => res.success ? this.store(res.data) : null));
  }

  /** The browsers this platform user trusted. */
  trustedBrowsers(): Observable<ApiResult<PlatformTrustedBrowser[]>> {
    return this.http.get<ApiResult<PlatformTrustedBrowser[]>>(`${PLATFORM_API}/auth/trusted-browsers`);
  }

  forgetTrustedBrowser(id: number): Observable<ApiResult<null>> {
    return this.http.post<ApiResult<null>>(`${PLATFORM_API}/auth/trusted-browsers/${id}/forget`, {});
  }

  forgetAllTrustedBrowsers(): Observable<ApiResult<null>> {
    return this.http.post<ApiResult<null>>(`${PLATFORM_API}/auth/trusted-browsers/forget-all`, {});
  }

  private storeTrusted(res: ApiResult<PlatformLoginChallenge>): void {
    if (res?.success && res.data?.session?.accessToken) this.store(res.data.session);
  }

  /** Renews the access token from the cookie. True when signed in. One refresh at a time. */
  refresh(): Observable<boolean> {
    if (!this.refreshing$) {
      const call = () => this.http.post<ApiResult<PlatformSessionData>>(`${PLATFORM_API}/auth/refresh`, {}).pipe(
        map(res => {
          if (res.success && res.data?.accessToken) { this.store(res.data); return true; }
          this.clear();
          return false;
        }),
        catchError(() => { this.clear(); return of(false); }),
      );

      this.refreshing$ = withTabLock('ez-platform-refresh', call).pipe(
        finalize(() => (this.refreshing$ = null)),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    }
    return this.refreshing$;
  }

  /** Signed in already, or signed in again from the cookie. */
  ensure(): Observable<boolean> {
    return this.me() ? of(true) : this.refresh();
  }

  logout(): Observable<unknown> {
    return this.http.post(`${PLATFORM_API}/auth/logout`, {}).pipe(
      catchError(() => of(null)),
      finalize(() => this.clear()),
    );
  }

  forgot(email: string): Observable<ApiResult<null>> {
    return this.http.post<ApiResult<null>>(`${PLATFORM_API}/auth/password/forgot`, { email });
  }

  setPassword(token: string, newPassword: string): Observable<ApiResult<null>> {
    return this.http.post<ApiResult<null>>(`${PLATFORM_API}/auth/password/set`, { token, newPassword });
  }

  /** Ends every session of the user, this one too: sign in again afterwards. */
  changePassword(currentPassword: string, newPassword: string): Observable<ApiResult<null>> {
    return this.http.post<ApiResult<null>>(`${PLATFORM_API}/auth/password/change`, { currentPassword, newPassword })
      .pipe(tap(res => res.success ? this.clear() : null));
  }

  // ── Step-up: the code again, before a sensitive action ──────────────────

  /** The step-up token, while it is still valid. */
  stepUpToken(): string | null {
    return this.stepUp && this.stepUp.until > Date.now() ? this.stepUp.token : null;
  }

  sendStepUp(): Observable<ApiResult<string>> {
    return this.http.post<ApiResult<string>>(`${PLATFORM_API}/auth/step-up/send`, {});
  }

  verifyStepUp(code: string): Observable<ApiResult<{ stepUpToken: string; validMinutes: number }>> {
    return this.http.post<ApiResult<{ stepUpToken: string; validMinutes: number }>>(`${PLATFORM_API}/auth/step-up/verify`, { code })
      .pipe(tap(res => {
        if (res.success && res.data?.stepUpToken)
          // a little before the server's limit, so a call never leaves with an expired one
          this.stepUp = { token: res.data.stepUpToken, until: Date.now() + res.data.validMinutes * 60_000 - 15_000 };
      }));
  }

  /** The server refused the step-up token (expired, or the stamp changed). */
  forgetStepUp(): void {
    this.stepUp = null;
  }

  private store(data: PlatformSessionData): void {
    this.accessToken = data.accessToken;
    this.me.set({ ...data.me, permissions: data.me.permissions ?? [] });
  }

  private clear(): void {
    this.accessToken = null;
    this.stepUp = null;
    this.me.set(null);
  }
}

/** Runs the call while holding a lock shared by every tab of this site (when the browser has Web Locks). */
export function withTabLock<T>(name: string, call: () => Observable<T>): Observable<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (!locks?.request) return call();
  return from(locks.request(name, () => new Promise<T>((resolve, reject) => {
    call().subscribe({ next: resolve, error: reject });
  }))) as Observable<T>;
}
