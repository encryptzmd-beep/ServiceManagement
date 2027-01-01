import { AgeingRow, AnalysisItem, MovementRow, ReorderRow } from '../../Models/StockAnalysisModels';
import { StockGroup } from '../../Models/StockReportModels';
import { round2, withSubGroups } from './stock-summary-rules';

/** Stock Analysis (page 47, approved mock docs/mockups/finance-stock-analysis.html). */
export type AnalysisTab = 'movement' | 'reorder' | 'ageing';
export const ANALYSIS_TABS: { id: AnalysisTab; name: string }[] = [{ id: 'movement', name: 'Movement' }, { id: 'reorder', name: 'Reorder' }, { id: 'ageing', name: 'Ageing' }];
export const PERIOD_DAYS = [30, 90, 180, 365];
/** The class of an item, by the number the server gives it. */
export const MOVES: { id: number; name: string; css: string }[] = [
  { id: 1, name: 'Fast', css: 'm1' }, { id: 2, name: 'Normal', css: 'm2' }, { id: 3, name: 'Slow', css: 'm3' }, { id: 4, name: 'Not moving', css: 'm4' }, { id: 5, name: 'Out of stock', css: 'm3' },
];
export const AGES = ['0 to 30 days', '31 to 60 days', '61 to 90 days', '91 to 180 days', 'Over 180 days'];
export const AGE_HEADS = ['0–30', '31–60', '61–90', '91–180', 'Over 180'];

export type ReorderShow = 'order' | 'level' | 'none';
export const REORDER_SHOWS: { id: ReorderShow; name: string }[] = [{ id: 'order', name: 'To order' }, { id: 'level', name: 'All with a level' }, { id: 'none', name: 'No level' }];

export const daysText = (n: number): string => `${n.toLocaleString('en-IN')} ${n === 1 ? 'day' : 'days'}`;
export const itemsText = (n: number): string => `${n} ${n === 1 ? 'item' : 'items'}`;

/** The group with its sub-groups (0 = no group) and the find box (name, code, group; for reorder also the supplier). */
export function filterAnalysis<T extends AnalysisItem & { supplierName?: string | null }>(rows: T[], groups: StockGroup[], groupId: number | null, find: string): T[] {
  const inGroup = groupId ? withSubGroups(groupId, groups) : null, f = find.trim().toLowerCase();
  const names = new Map(groups.map(g => [g.itemGroupId, g.name]));
  return rows.filter(r => (groupId === 0 ? r.itemGroupId === null : !inGroup || inGroup.has(r.itemGroupId ?? -1))
    && (!f || [r.name, r.code, names.get(r.itemGroupId ?? -1), r.supplierName].some(v => (v ?? '').toLowerCase().includes(f))));
}

const sum = (list: (number | null)[]): number | null => list.some(v => v !== null) ? round2(list.reduce<number>((t, v) => t + (+(v ?? 0)), 0)) : null;
export const sumValue = (rows: { value: number | null }[]): number | null => sum(rows.map(r => r.value));

/** What is wanted and not there first, then the first to run out, then the item that has not moved for the longest time. */
export function movementOrder(rows: MovementRow[]): MovementRow[] {
  const rank = (r: MovementRow) => r.moves === 5 ? 0 : r.moves === 4 ? 2 : 1;
  return [...rows].sort((a, b) => rank(a) - rank(b) || (a.lasts ?? 0) - (b.lasts ?? 0) || (rank(a) === 2 ? (a.lastOut ?? '').localeCompare(b.lastOut ?? '') : 0) || a.name.localeCompare(b.name));
}
/** The day the item last went out, or since when it lies there. */
export function lastText(r: MovementRow, dmy: (d: string) => string): string {
  return r.lastOut ? dmy(r.lastOut) : r.firstIn ? `never · here since ${dmy(r.firstIn)}` : 'never';
}

export const levelOf = (r: ReorderRow): number | null => r.branchLevel ?? r.itemLevel;
export function reorderRows(rows: ReorderRow[], show: ReorderShow, supplierId: number | null): ReorderRow[] {
  return rows.filter(r => (show === 'order' ? +r.toOrder > 0 : show === 'level' ? levelOf(r) !== null : levelOf(r) === null)
    && (supplierId === null || (r.supplierId ?? 0) === supplierId));
}
export function suppliersOf(rows: ReorderRow[]): { id: number; name: string }[] {
  const m = new Map(rows.map(r => [r.supplierId ?? 0, r.supplierId ? r.supplierName ?? '' : 'No supplier yet']));
  return [...m].map(([id, name]) => ({ id, name })).sort((a, b) => (a.id ? 0 : 1) - (b.id ? 0 : 1) || a.name.localeCompare(b.name));
}

/** The orders the ticked lines make: one for each supplier. */
export interface ReorderOrder { supplierId: number; name: string; lines: ReorderRow[]; amount: number | null; }
export function ordersOf(rows: ReorderRow[]): ReorderOrder[] {
  return suppliersOf(rows).map(s => { const lines = rows.filter(r => (r.supplierId ?? 0) === s.id); return { supplierId: s.id, name: s.name, lines, amount: sum(lines.map(l => l.amount)) }; });
}
/** The lines as the Purchase Order page reads them: item:quantity:rate, in the base unit. */
export const orderLinesParam = (rows: ReorderRow[]): string => rows.map(r => `${r.itemId}:${+r.toOrder}:${+(r.lastRate ?? 0)}`).join(',');

/** What is of each age: the value, or without the value right how many items. */
export function ageSums(rows: AgeingRow[]): { value: number | null; items: number; share: number }[] {
  const total = rows.reduce((t, r) => t + (r.ageValues ?? []).reduce((a, v) => a + v, 0), 0);
  return AGES.map((_, i) => {
    const value = sum(rows.map(r => r.ageValues ? r.ageValues[i] : null));
    return { value, items: rows.filter(r => +r.ages[i] > 0).length, share: total ? Math.round((value ?? 0) * 100 / total) : 0 };
  });
}
