import { ProfitFigures, ProfitInvoiceRow, ProfitItemRow, ProfitLeftOut, ProfitProjectRow } from '../../Models/GrossProfitModels';
import { StockGroup } from '../../Models/StockReportModels';
import { smoney } from './gst-register-rules';
import { round2, withSubGroups } from './stock-summary-rules';

/** Gross Profit (page 48, approved mock docs/mockups/finance-gross-profit.html). */
export type ProfitTab = 'invoice' | 'item' | 'project';
export const PROFIT_TABS: { id: ProfitTab; name: string }[] = [{ id: 'invoice', name: 'By invoice' }, { id: 'item', name: 'By item' }, { id: 'project', name: 'By project' }];
export type ProfitShow = 'all' | 'below' | 'unknown';
export const PROFIT_SHOWS: { id: ProfitShow; name: string }[] = [{ id: 'all', name: 'All' }, { id: 'below', name: 'Below cost' }, { id: 'unknown', name: 'Cost not known' }];

export const NOTES_NAME = 'Credit and debit notes without goods';
export const NO_PROJECT = 'No project';

/** Sold for less than the goods cost; a return or a note is not a sale. */
export const belowCost = (r: ProfitFigures & { kind?: number; costUnknown?: boolean }): boolean => !r.costUnknown && (r.kind ?? 1) === 1 && +r.sales < +r.cost;
export const marginOf = (sales: number, profit: number): number | null => sales > 0 ? Math.round((profit / sales) * 1000) / 10 : null;
export const marginText = (m: number | null): string => m === null ? '—' : `${m < 0 ? '−' : ''}${Math.abs(m).toFixed(1)}%`;

const has = (f: string, ...v: (string | null | undefined)[]) => !f || v.some(x => (x ?? '').toLowerCase().includes(f));
export function invoiceRows(rows: ProfitInvoiceRow[], show: ProfitShow, find: string): ProfitInvoiceRow[] {
  const f = find.trim().toLowerCase();
  return rows.filter(r => (show === 'below' ? belowCost(r) : show === 'unknown' ? r.costUnknown : true) && has(f, r.voucherNo, r.partyName, r.projectName, r.salesmanName, r.items));
}
export function itemRows(rows: ProfitItemRow[], groups: StockGroup[], groupId: number | null, find: string): ProfitItemRow[] {
  const f = find.trim().toLowerCase(), inGroup = groupId ? withSubGroups(groupId, groups) : null, names = new Map(groups.map(g => [g.itemGroupId, g.name]));
  return rows.filter(r => (groupId === 0 ? r.itemGroupId === null : !inGroup || inGroup.has(r.itemGroupId ?? -1)) && has(f, r.itemId === null ? NOTES_NAME : r.name, r.code, names.get(r.itemGroupId ?? -1)));
}

/** The sum of the rows shown; those whose cost is not known are not in it. */
export function sumProfit(rows: (ProfitFigures & { costUnknown?: boolean })[]): { count: number; sales: number; cost: number; profit: number; margin: number | null } {
  const known = rows.filter(r => !r.costUnknown), add = (k: 'sales' | 'cost') => round2(known.reduce((t, r) => t + +r[k], 0));
  const sales = add('sales'), cost = add('cost'), profit = round2(sales - cost);
  return { count: known.length, sales, cost, profit, margin: marginOf(sales, profit) };
}

/** The material of the projects shown, and what is left of the profit after it. */
export function sumMaterial(rows: ProfitProjectRow[]): { material: number; after: number; margin: number | null } {
  const s = sumProfit(rows), material = round2(rows.reduce((t, r) => t + +(r.material ?? 0), 0)), after = round2(s.profit - material);
  return { material, after, margin: marginOf(s.sales, after) };
}

export function leftOutText(list: ProfitLeftOut[]): string {
  if (!list.length) return '';
  const n = list[0].vouchers;
  if (n === 1) return `${list[0].voucherNo} (${smoney(list[0].sales)}) is not in the totals: the cost of ${list[0].items ?? 'its goods'} is not known yet. It comes in when the purchase is entered.`;
  return `${n} vouchers are not in the totals, the cost of their goods is not known yet: ${list.map(l => l.voucherNo).join(', ')}${n > list.length ? ' …' : ''}. They come in when the purchase is entered.`;
}
export const countText = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;
