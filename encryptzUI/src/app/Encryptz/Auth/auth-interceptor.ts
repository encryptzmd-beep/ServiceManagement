import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { AuthService } from './auth-service';
import { isPlatformConsoleUrl } from '../Platform/platform-session';
import { ToastService } from '../Services/toast-service';
import { tabSession } from './tab-session';

const PROJECT_KEY_STORAGE = 'customer_project_key';

/** The quick complaint page: opened by a customer link, never signed in. */
export const isPublicComplaintPage = (pathname: string) => /^\/customer\/public-complaint\/?$/.test(pathname);

/**
 * What names the company on an anonymous customer call.
 * - The quick complaint page: only the random code of its link (?c=), sent as X-Link-Code. No key, no token:
 *   a token or a key would let the server pick a company the link did not name.
 * - The portal: the company chosen at sign-in (by its link's code or its company code), kept in the browser.
 * The URL's ?project= and a configured default company are no longer read: the keys run in order, so a
 * changed digit opened another company.
 */
export function customerCompanyHeaders(pathname: string, search: string, storedKey: string | null): Record<string, string> {
  if (isPublicComplaintPage(pathname)) {
    const code = new URLSearchParams(search).get('c')?.trim();
    return code ? { 'X-Link-Code': code } : {};
  }
  return storedKey ? { 'X-Project-Key': storedKey } : {};
}

/**
 * The message of a refusal of the company's plan, meant for the user as it is: 423 (the company is
 * suspended, or over its user limit for a non-admin) or 409 with code LIMIT (one more user or branch
 * than the plan allows). Null for any other error.
 */
export function planRefusalMessage(error: HttpErrorResponse): string | null {
  const body = error?.error;
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (error?.status === 423) return message || "Your company's subscription does not allow this now. Contact your administrator.";
  if (error?.status === 409 && body?.code === 'LIMIT') return message || "Your company's plan does not allow more.";
  if (error?.status === 403 && body?.code === 'SUPPORT_NOT_HERE') return message || 'Not available in a support session.';
  return null;
}

/**
 * Reads the shell makes by itself for the person's own things (the bell, the wallet, personal apps): a
 * support session is refused them on purpose, so that refusal is not worth a toast.
 */
const PERSONAL_BACKGROUND = ['/api/notifications', '/api/wallet', '/api/auth/personal-apps', '/api/auth/company-creation'];
export function quietRefusal(error: HttpErrorResponse, method: string, url: string): boolean {
  if (error?.status !== 403 || (error.error as { code?: string } | null)?.code !== 'SUPPORT_NOT_HERE' || method !== 'GET') return false;
  const path = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0];
  return PERSONAL_BACKGROUND.some(p => path === p || path.startsWith(p + '/'));
}

/** One toast for a burst of refused calls (a page loads several at once). */
let lastRefusal = { text: '', at: 0 };
export function shouldShowRefusal(text: string, now = Date.now()): boolean {
  if (text === lastRefusal.text && now - lastRefusal.at < 5000) return false;
  lastRefusal = { text, at: now };
  return true;
}

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  // the server renders only the public job pages: no login, no storage, no window there
  if (!isPlatformBrowser(inject(PLATFORM_ID))) return next(req);
  // the platform console has its own login and tokens (platformInterceptor): never the company
  // token there, and a 401 there never signs the company user out
  if (isPlatformConsoleUrl(req.url)) return next(req);

  const auth = inject(AuthService);
  const router = inject(Router);
  const toasts = inject(ToastService);
  const url = req.url.toLowerCase();
  const isTenantResolverRequest = url.includes('/api/auth/customer/resolve-tenant') || url.includes('/api/auth/customer/resolve-link');
  const publicComplaint = isPublicComplaintPage(window.location.pathname);

  const isCustomerRequest = !isTenantResolverRequest && (
    url.includes('/api/customer') ||
    router.url.startsWith('/customer') ||
    window.location.pathname.startsWith('/customer'));

  const token = isTenantResolverRequest || publicComplaint
    ? null
    : isCustomerRequest
    ? localStorage.getItem('customer_token')
    : auth.getToken();

  const headers: Record<string, string> = {};

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  // Public customer calls (register, login, public complaint) carry no token yet:
  // the API picks the company's database from these headers. Ignored once logged in.
  if (isCustomerRequest) {
    Object.assign(headers, customerCompanyHeaders(window.location.pathname, window.location.search, localStorage.getItem(PROJECT_KEY_STORAGE)));
  }

  if (Object.keys(headers).length > 0) {
    req = req.clone({ setHeaders: headers });
  }

  return next(req).pipe(
    catchError((error: HttpErrorResponse) => {
      const refusal = planRefusalMessage(error);
      if (refusal && !quietRefusal(error, req.method, req.url) && shouldShowRefusal(refusal)) toasts.flash(refusal, 'warning', 6000);

      if (error.status === 401) {
        if (isCustomerRequest) {
          localStorage.removeItem('customer_token');
          localStorage.removeItem('customer_data');
          localStorage.removeItem('customer_menus');
          router.navigate(['/customer/login']);
        } else if (tabSession.isSupport()) {
          auth.logout();   // the support access ended: the tab says so (no sign-in page)
        } else {
          auth.logout();
          router.navigate(['/login']);
        }
      }

      return throwError(() => error);
    })
  );
};
