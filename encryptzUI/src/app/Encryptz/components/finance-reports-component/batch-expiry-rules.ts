import { BatchDetail, BatchItem, BatchList, BatchRow } from '../../Models/BatchExpiryModels';
import { round2, withSubGroups } from './stock-summary-rules';

/** Batch / Expiry (page 45, approved mock docs/mockups/finance-batch-expiry.html). */
export type BatchView = 'expiry' | 'item';
export type Bucket = 'expired' | 'soon' | 'mid' | 'later' | 'none';
export const SOON_DAYS = [15, 30, 60, 90];

/** Days from the day of the report to the expiry; 0 = it expires that day (still good), below 0 = expired. */
export function daysLeft(expiry: string | null, on: string): number | null {
  if (!expiry || !on) return null;
  const day = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  return Math.round((day(expiry) - day(on)) / 86400000);
}
export function bucketOf(days: number | null, soon: number): Bucket {
  return days === null ? 'none' : days < 0 ? 'expired' : days <= soon ? 'soon' : days <= 90 ? 'mid' : 'later';
}
/** The groups of the list and the cards; with "Soon = 90 days" there is nothing between soon and later. */
export function buckets(soon: number): { id: Bucket; name: string }[] {
  return [{ id: 'expired' as Bucket, name: 'Expired' }, { id: 'soon' as Bucket, name: `Next ${soon} days` }, ...(soon < 90 ? [{ id: 'mid' as Bucket, name: `${soon + 1} to 90 days` }] : []),
    { id: 'later' as Bucket, name: 'Later' }, { id: 'none' as Bucket, name: 'No expiry date' }];
}
export function leftText(days: number | null): string {
  if (days === null) return 'no date';
  if (days === 0) return 'expires today';
  const n = Math.abs(days);
  return `${n} ${n === 1 ? 'day' : 'days'} ${days < 0 ? 'ago' : 'left'}`;
}

export interface BatchLine extends BatchRow { item: BatchItem; godown: string; days: number | null; bucket: Bucket; }

/** The rows as the filters show them (before a card is chosen), the first to expire first. */
export function batchRows(d: BatchList, f: { soon: number; groupId: number | null; godownId: number | null; find: string }): BatchLine[] {
  const items = new Map(d.items.map(i => [i.itemId, i])), godowns = new Map(d.godowns.map(g => [g.godownId, g.name]));
  const inGroup = f.groupId ? withSubGroups(f.groupId, d.groups) : null, find = f.find.trim().toLowerCase();
  const out: BatchLine[] = [];
  for (const r of d.rows) {
    const item = items.get(r.itemId);
    if (!item || (f.godownId && r.godownId !== f.godownId)) continue;
    if (f.groupId === 0 ? item.itemGroupId !== null : inGroup && !inGroup.has(item.itemGroupId ?? -1)) continue;
    if (find && ![item.name, item.code, r.batchNo, r.inFrom].some(v => (v ?? '').toLowerCase().includes(find))) continue;
    const days = daysLeft(r.expiryDate, d.on);
    out.push({ ...r, item, godown: godowns.get(r.godownId) ?? '', days, bucket: bucketOf(days, f.soon) });
  }
  return out.sort((a, b) => (a.days ?? 1e9) - (b.days ?? 1e9) || a.item.name.localeCompare(b.item.name) || a.batchNo.localeCompare(b.batchNo) || a.godown.localeCompare(b.godown));
}

export interface BatchSum { batches: number; value: number | null; }
/** How many batches have stock (one in two godowns is one batch), and what they are worth. */
export function sumBatches(rows: BatchLine[]): BatchSum {
  const seen = new Set(rows.filter(r => +r.qty).map(r => `${r.itemId}|${r.batchNo}`));
  const value = rows.some(r => r.value !== null) ? round2(rows.reduce((t, r) => t + (r.value ?? 0), 0)) : null;
  return { batches: seen.size, value };
}
export const batchesText = (n: number): string => `${n} ${n === 1 ? 'batch' : 'batches'}`;

/** One line of the table: a heading (days, or an item that opens and closes) or a batch. */
export interface ListLine { key: string; head: boolean; name: string; sum: BatchSum | null; open: boolean; item: BatchItem | null; qty: number | null; row: BatchLine | null; }
const line = (r: BatchLine): ListLine => ({ key: `${r.itemId}|${r.batchNo}|${r.godownId}`, head: false, name: r.batchNo, sum: null, open: false, item: r.item, qty: null, row: r });

export function expiryLines(rows: BatchLine[], soon: number): ListLine[] {
  return buckets(soon).flatMap(b => {
    const own = rows.filter(r => r.bucket === b.id);
    return own.length ? [{ key: `d-${b.id}`, head: true, name: b.name, sum: sumBatches(own), open: true, item: null, qty: null, row: null }, ...own.map(line)] : [];
  });
}
/** The items by name, each with its batches. */
export function itemLines(rows: BatchLine[], closed: Set<string>): ListLine[] {
  const by = new Map<number, BatchLine[]>();
  for (const r of rows) { const l = by.get(r.itemId); if (l) l.push(r); else by.set(r.itemId, [r]); }
  return [...by.values()].sort((a, b) => a[0].item.name.localeCompare(b[0].item.name)).flatMap(own => {
    const key = `i${own[0].itemId}`, open = !closed.has(key);
    return [{ key, head: true, name: own[0].item.name, sum: sumBatches(own), open, item: own[0].item, qty: own.reduce((t, r) => t + +r.qty, 0), row: null }, ...(open ? own.map(line) : [])];
  });
}

/** One batch: what is in stock, what it is worth and what the customers have. */
export function batchTotals(d: BatchDetail): { stock: number; value: number | null; out: number } {
  return { stock: d.rows.reduce((t, r) => t + +r.qty, 0), value: d.showValue ? round2(d.rows.reduce((t, r) => t + (r.value ?? 0), 0)) : null,
           out: d.customers.reduce((t, c) => t + +c.sold - +c.returned, 0) };
}

/** The day a batch of the stock list expired, when that is before the day of the voucher; null = not expired, or no date. */
export function expiredOn(batches: { batchNo?: string | null; expiryDate?: string | null }[] | undefined, batchNo: string | null | undefined, on: string): string | null {
  if (!batchNo) return null;
  const last = (batches ?? []).filter(b => b.batchNo === batchNo).reduce<string>((m, b) => (b.expiryDate ?? '') > m ? b.expiryDate! : m, '');
  return last && (daysLeft(last, on) ?? 0) < 0 ? last : null;
}
