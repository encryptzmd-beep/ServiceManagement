import { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, switchMap, throwError } from 'rxjs';
import { PlatformSessionService, isOpenPlatformAuthUrl, isPlatformAuthUrl, isPlatformConsoleUrl } from './platform-session';

/** Header of the step-up token (PlatformAuthDefaults.StepUpHeader in the API). */
export const STEP_UP_HEADER = 'X-Platform-StepUp';

/**
 * Requests of the platform console (/api/sa/*) only. Adds the platform access token (never the
 * company token), the step-up token while it is valid, and the refresh cookie on the auth calls.
 * A 401 is answered by one silent refresh and a retry; when that fails, the console's sign-in.
 * A 401 here never signs the company user out.
 */
export const platformInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isPlatformConsoleUrl(req.url)) return next(req);

  const session = inject(PlatformSessionService);
  const router = inject(Router);
  const open = isOpenPlatformAuthUrl(req.url);

  const prepare = (r: HttpRequest<unknown>) => {
    const headers: Record<string, string> = {};
    if (!open) {
      const token = session.token();
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const stepUp = session.stepUpToken();
      if (stepUp) headers[STEP_UP_HEADER] = stepUp;
    }
    return r.clone({ setHeaders: headers, withCredentials: isPlatformAuthUrl(r.url) });
  };

  return next(prepare(req)).pipe(
    catchError((error: HttpErrorResponse) => {
      if (error.status !== 401 || open) return throwError(() => error);

      return session.refresh().pipe(
        switchMap(ok => {
          if (!ok) {
            const returnUrl = router.url.startsWith('/platform') && !router.url.startsWith('/platform/login') ? router.url : undefined;
            router.navigate(['/platform/login'], { queryParams: returnUrl ? { returnUrl } : {} });
            return throwError(() => error);
          }
          return next(prepare(req));
        }),
      );
    }),
  );
};
