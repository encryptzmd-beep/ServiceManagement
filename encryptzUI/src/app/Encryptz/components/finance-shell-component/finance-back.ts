/**
 * A document opened from a report (the Sales / Purchase Register) carries &back=<the report's URL>&backName=<its name>:
 * Back (Alt+←) on the document goes back there instead of to the document's own list. Only a Finance URL is taken.
 */
export interface FinanceBackTo { url: string; name: string; }

export function financeBackTo(back: string | null, name: string | null): FinanceBackTo | null {
  return back && /^\/finance\//.test(back) ? { url: back, name: (name ?? '').trim() || 'Report' } : null;
}
