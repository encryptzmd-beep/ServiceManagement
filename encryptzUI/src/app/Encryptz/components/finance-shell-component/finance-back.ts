import { Router, UrlTree } from '@angular/router';

/**
 * A document opened from a report (the Sales / Purchase Register) carries &back=<the report's URL>&backName=<its name>:
 * Back (Alt+←) on the document goes back there instead of to the document's own list. Only a Finance URL is taken.
 */
export interface FinanceBackTo { url: string; name: string; }

export function financeBackTo(back: string | null, name: string | null): FinanceBackTo | null {
  return back && /^\/finance\//.test(back) ? { url: back, name: (name ?? '').trim() || 'Report' } : null;
}

/** The report's URL with the document just looked at, so its row is selected again there (issue 20 of the deep test). */
export function financeBackUrl(router: Router, back: FinanceBackTo, voucherId?: number | null): UrlTree {
  const url = router.parseUrl(back.url);
  if (voucherId && voucherId > 0) url.queryParams = { ...url.queryParams, row: String(voucherId) };
  return url;
}

/** The date a new document was asked for (&date=2026-12-29), or null. */
export function financeNewDate(date: string | null): string | null {
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}
