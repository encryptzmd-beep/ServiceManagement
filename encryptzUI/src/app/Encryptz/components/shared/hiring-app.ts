import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { ActivatedRoute, ActivatedRouteSnapshot, Router } from '@angular/router';

/**
 * The recruitment pages live in two applications: Job Consultancy (/consultancy, a recruitment
 * agency hiring for its clients) and HR & Payroll (/hr, the company hiring its own staff). The
 * pages are the same; the address says which application they are in.
 */
export type HiringApp = 'consultancy' | 'hr';

/** The application of an address: HR & Payroll under /hr, Job Consultancy otherwise. */
export function hiringAppOf(url: string | undefined | null): HiringApp {
  return /^\/hr(?:[/?#]|$)/.test(url ?? '') ? 'hr' : 'consultancy';
}

/** The application of a page: its route, or a route above it, says hiringApp: 'hr' (app.routes.ts). */
export function hiringAppOfRoute(route: ActivatedRoute | ActivatedRouteSnapshot | null | undefined): HiringApp {
  const snapshot = (route as ActivatedRoute | null | undefined)?.snapshot ?? (route as ActivatedRouteSnapshot | null | undefined);
  return snapshot?.pathFromRoot?.some(r => r.data?.['hiringApp'] === 'hr') ? 'hr' : 'consultancy';
}

/** The first part of the addresses of that application: '/hr' or '/consultancy'. */
export const hiringBase = (app: HiringApp): string => '/' + app;

/** The module key of that application in the catalogue. */
export const hiringModuleKey = (app: HiringApp): string => app === 'hr' ? 'PAYROLL' : 'JOBCONSULTANCY';

/** The name of that application, as people read it. */
export const hiringAppName = (app: HiringApp): string => app === 'hr' ? 'HR & Payroll' : 'Job Consultancy';

/** The message the API answers when the person may not use that application (HiringAccess). */
export const hiringRefusal = (app: HiringApp): string => `You don't have access to ${hiringAppName(app)}. Ask your administrator`;

/** The API calls whose application the header names (the jobs, candidates and messages of a company). */
const HIRING_CALLS = /\/api\/(company-jobs|consultancy|messages\/company)(?:[/?]|$)/i;

/** The address being opened (while a page loads) or open now. */
function currentUrl(router: Router): string {
  const navigation = router.getCurrentNavigation?.();
  return navigation?.finalUrl ? router.serializeUrl(navigation.finalUrl) : router.url;
}

/**
 * A call of an HR & Payroll page says so (X-Hiring-App: HR): the API then checks HR & Payroll
 * instead of Job Consultancy and works on the jobs posted as a direct employer.
 */
export const hiringAppInterceptor: HttpInterceptorFn = (req, next) => {
  if (!HIRING_CALLS.test(req.url)) return next(req);
  const router = inject(Router, { optional: true });
  if (!router || hiringAppOf(currentUrl(router)) !== 'hr') return next(req);
  return next(req.clone({ setHeaders: { 'X-Hiring-App': 'HR' } }));
};
