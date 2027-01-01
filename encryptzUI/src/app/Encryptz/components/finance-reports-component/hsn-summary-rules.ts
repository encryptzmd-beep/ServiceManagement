import { HsnSummaryRow } from '../../Models/HsnSummaryModels';
import { Gstr1Figures } from '../../Models/Gstr1Models';
import { gstOf, periodName, stepMonth } from './gstr1-rules';

/** HSN Summary (page 54, approved mock docs/mockups/finance-hsn-summary.html). */
export type HsnPeriod = 'month' | 'quarter' | 'year' | 'range';
export const HSN_PERIODS: { id: HsnPeriod; name: string }[] = [{ id: 'month', name: 'Month' }, { id: 'quarter', name: 'Quarter' }, { id: 'year', name: 'Year' }, { id: 'range', name: 'From – to' }];
export const HSN_DIGITS: { id: number; name: string }[] = [{ id: 0, name: 'As on the item' }, { id: 6, name: '6' }, { id: 4, name: '4' }];

const MONTHS: Record<Exclude<HsnPeriod, 'range'>, number> = { month: 1, quarter: 3, year: 12 };
const day = (ym: number, d: number): string => `${Math.floor(ym / 100)}-${String(ym % 100).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** The first month of the period a month is in; the year is April to March. */
export function firstMonth(ym: number, p: HsnPeriod): number {
  if (!ym || p === 'month' || p === 'range') return ym;
  const y = Math.floor(ym / 100), m = ym % 100;
  return p === 'quarter' ? y * 100 + Math.floor((m - 1) / 3) * 3 + 1 : (m >= 4 ? y : y - 1) * 100 + 4;
}
export function datesOf(ym: number, p: Exclude<HsnPeriod, 'range'>): { from: string; to: string } {
  const a = firstMonth(ym, p), b = moveMonths(a, MONTHS[p] - 1);
  return { from: day(a, 1), to: day(b, new Date(Math.floor(b / 100), b % 100, 0).getDate()) };
}
export function moveMonths(ym: number, by: number): number { return stepMonth(ym, by, false); }
export function stepPeriod(ym: number, by: number, p: HsnPeriod): number { return p === 'range' ? ym : moveMonths(ym, by * MONTHS[p]); }
/** December 2026, October – December 2026, 2026-27. */
export function nameOf(ym: number, p: Exclude<HsnPeriod, 'range'>): string {
  if (!ym) return '';
  const a = Math.floor(firstMonth(ym, 'year') / 100);
  return p === 'year' ? `${a}-${String((a + 1) % 100).padStart(2, '0')}` : periodName(ym, p === 'quarter');
}
/** The quarters or years to choose from, the latest first; the one shown is always in it. */
export function periodChoices(ym: number, p: 'quarter' | 'year', today: number): { id: number; name: string }[] {
  const last = Math.max(firstMonth(today, p), firstMonth(ym, p)), out: { id: number; name: string }[] = [];
  for (let m = last, i = 0; m >= 201707 - (p === 'year' ? 3 : 0) && (i < 12 || m >= firstMonth(ym, p)); m = moveMonths(m, -MONTHS[p]), i++) out.push({ id: m, name: nameOf(m, p) });
  return out;
}

export const rowKey = (r: HsnSummaryRow): string => [r.registered === null ? '' : r.registered ? 'b2b' : 'b2c', r.hsnCode, +r.rate, r.uqc, r.reverseCharge ? 'rc' : ''].join('~');
export const findRows = (rows: HsnSummaryRow[], text: string): HsnSummaryRow[] => {
  const f = text.trim().toLowerCase();
  return f ? rows.filter(r => r.hsnCode.startsWith(f) || r.description.toLowerCase().includes(f)) : rows;
};
const cents = (n: number): number => Math.round(n * 100) / 100;
export function totalOf(rows: Gstr1Figures[]): Gstr1Figures {
  const s = (k: keyof Gstr1Figures) => cents(rows.reduce((a, r) => a + +r[k], 0));
  return { taxable: s('taxable'), igst: s('igst'), cgst: s('cgst'), sgst: s('sgst'), cess: s('cess') };
}
/** Taxable value and GST together. */
export const withGst = (f: Gstr1Figures): number => cents(+f.taxable + gstOf(f));
/** How many codes, and what they are. */
export function codesOf(rows: HsnSummaryRow[]): { count: number; text: string } {
  const codes = [...new Set(rows.map(r => r.hsnCode).filter(Boolean))], services = codes.filter(c => c.startsWith('99')).length, goods = codes.length - services;
  return { count: codes.length, text: [goods ? `${goods} goods` : '', services ? `${services} service${services === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ') || 'nothing in this period' };
}
