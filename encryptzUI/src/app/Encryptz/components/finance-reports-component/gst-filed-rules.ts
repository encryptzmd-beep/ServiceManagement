import { GstFiledChange, GstFiledFigures, GstFiledMark, GstFiledPeriod, GstFiledYear } from '../../Models/GstFiledModels';
import { dmy } from '../finance-vouchers-component/voucher-rules';
import { smoney } from './gst-register-rules';
import { periodName, stepMonth } from './gstr1-rules';

/** Filed Returns (page 53, approved mock docs/mockups/finance-gst-filed.html). */
export type FiledTab = 'returns' | 'changes';
export type ChangeFilter = 'open' | 'done' | 'all';
export const FILTERS: { id: ChangeFilter; name: string }[] = [{ id: 'open', name: 'To report' }, { id: 'done', name: 'Reported' }, { id: 'all', name: 'All' }];

export const returnName = (type: number): string => type === 1 ? 'GSTR-1' : 'GSTR-3B';
export const fyName = (fy: number): string => fy ? `FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')}` : '';
/** yyyymm of an ISO date. */
export const ymOf = (iso: string): number => +iso.slice(0, 4) * 100 + +iso.slice(5, 7);
export const markPeriod = (m: { toDate: string; isQuarter: boolean }): string => periodName(ymOf(m.toDate), m.isQuarter);

export interface Cell { type: number; state: 'filed' | 'inside' | 'open' | 'soon'; mark: GstFiledMark | null; text: string; under: string; late: boolean; }
/** One return of a period: filed; filed with another period (a month of a filed quarter, or a quarter with a filed month); not filed; not over. */
export function cellOf(p: GstFiledPeriod, type: number, today: string): Cell {
  const mark = type === 1 ? p.gstr1 : p.gstr3b, due = type === 1 ? p.due1 : p.due3;
  if (mark && mark.fromDate.slice(0, 10) === p.from.slice(0, 10) && mark.toDate.slice(0, 10) === p.to.slice(0, 10))
    return { type, state: 'filed', mark, text: `Filed ${dmy(mark.filedOn)}`, under: [mark.arn ? `ARN ${mark.arn}` : '', mark.markedByName ?? '', mark.note ?? ''].filter(Boolean).join(' · '), late: false };
  if (mark) return { type, state: 'inside', mark, text: `Filed for ${markPeriod(mark)}`, under: mark.isQuarter ? 'See it under Quarter.' : 'See it under Month.', late: false };
  if (!p.over) return { type, state: 'soon', mark: null, text: 'The period is not over', under: '', late: false };
  return { type, state: 'open', mark: null, text: 'Not filed', under: `usually due ${dmy(due)}`, late: due.slice(0, 10) < today };
}

export const whatName = (c: Pick<GstFiledChange, 'what' | 'cancelled'>): string => c.what === 1 ? 'Added later' : c.what === 2 ? 'Changed' : c.cancelled ? 'Cancelled' : 'No longer in it';
export const returnsOf = (c: GstFiledChange): string => c.returns.map(returnName).join(', ');
export const shown = (y: GstFiledYear | null, f: ChangeFilter): GstFiledChange[] => !y ? [] : f === 'open' ? y.changes : f === 'done' ? y.reported : [...y.changes, ...y.reported];
/** The row of a change: a reported one can have the numbers of an open one. */
export const rowKey = (c: GstFiledChange): string => `${c.reportedYm ? 'r' : 'c'}${c.key}`;
/** Sales and purchases apart: a sum of both says nothing. */
export function totals(rows: GstFiledChange[]): { name: string; taxable: number; tax: number }[] {
  return [{ name: 'Sales', of: false }, { name: 'Purchases', of: true }].map(t => {
    const r = rows.filter(c => c.purchase === t.of), S = (k: 'taxable' | 'tax') => Math.round(r.reduce((s, c) => s + +c[k], 0) * 100) / 100;
    return { name: t.name, n: r.length, taxable: S('taxable'), tax: S('tax') };
  }).filter(t => t.n).map(({ name, taxable, tax }) => ({ name, taxable, tax }));
}

/** The figures of a return in words. */
export function figuresText(type: number, f: Pick<GstFiledFigures, 'taxable' | 'tax' | 'credit' | 'cash'>): string {
  return type === 1 ? `taxable ${smoney(+f.taxable)}, GST ${smoney(+f.tax)}` : `tax on sales ${smoney(+f.tax)}, credit ${smoney(+(f.credit ?? 0))}, in cash ${smoney(+(f.cash ?? 0))}`;
}

/** The months a change can be reported in: from its own period (GSTR-1A) up to this month, the newest first. */
export function reportMonths(c: Pick<GstFiledChange, 'fromDate'>, today: string): number[] {
  const r: number[] = [];
  for (let m = ymOf(today); m >= ymOf(c.fromDate) && r.length < 40; m = stepMonth(m, -1, false)) r.push(m);
  return r;
}
/** The first month after the period whose return is not filed yet, as far as the page knows; at the latest this month. */
export function firstOpen(c: Pick<GstFiledChange, 'toDate' | 'returns'>, periods: GstFiledPeriod[], today: string): number {
  const last = ymOf(today);
  let m = stepMonth(ymOf(c.toDate), 1, false);
  while (m < last && periods.some(p => ymOf(p.from) <= m && m <= p.ym && (c.returns.includes(1) ? p.gstr1 : p.gstr3b))) m = stepMonth(m, 1, false);
  return Math.min(m, last);
}

/** Why it cannot be marked; '' when it can. */
export function markProblem(filedOn: string, arn: string, to: string, today: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(filedOn)) return 'Enter the day it was filed.';
  if (filedOn <= to.slice(0, 10)) return 'It was filed after the period was over: check the date.';
  if (filedOn > today) return 'The day it was filed cannot be after today.';
  return arn.trim() && !/^[A-Za-z0-9]{15}$/.test(arn.trim()) ? 'The ARN has 15 letters and digits. Leave it empty if you do not have it.' : '';
}
