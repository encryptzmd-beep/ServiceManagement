import { FinanceMe } from '../../Models/FinanceModels';
import { StockBatch, StockFigures, StockGodownItem, StockGroup, StockItem, StockLedgerRow, StockSummary } from '../../Models/StockReportModels';

/** Stock Summary and Stock Item Ledger (page 37, approved mock docs/mockups/finance-stock-summary.html). */
export type StockView = 'groups' | 'items' | 'godowns' | 'batches';
export const STOCK_VIEWS: { id: StockView; name: string }[] = [
  { id: 'groups', name: 'Groups' }, { id: 'items', name: 'Items' }, { id: 'godowns', name: 'Godowns' }, { id: 'batches', name: 'Batches' },
];
export type StockShow = 'moved' | 'stock' | 'negative' | 'all';
export const STOCK_SHOWS: { id: StockShow; name: string }[] = [
  { id: 'moved', name: 'In stock or moved' }, { id: 'stock', name: 'In stock' }, { id: 'negative', name: 'Negative' }, { id: 'all', name: 'All items' },
];

/** The page and the right of a movement's voucher. */
interface MovePage { path: string; right: keyof FinanceMe; name: string; /** The page opens a voucher by this parameter (open when not given). */ param?: string; }
const PAGES: Record<number, MovePage> = {
  1: { path: '/finance/vouchers/sales-invoice', right: 'salesInvoice', name: 'Sales Invoice' },
  2: { path: '/finance/vouchers/purchase', right: 'purchase', name: 'Purchase' },
  7: { path: '/finance/vouchers/sales-return', right: 'salesReturn', name: 'Sales Return' },
  8: { path: '/finance/vouchers/purchase-return', right: 'purchaseReturn', name: 'Purchase Return' },
  10: { path: '/finance/vouchers/purchase-order', right: 'purchaseOrder', name: 'Purchase Order' },
  11: { path: '/finance/vouchers/delivery-note', right: 'deliveryNote', name: 'Delivery Note' },
  12: { path: '/finance/vouchers/goods-received', right: 'goodsReceived', name: 'Goods Received' },
  13: { path: '/finance/inventory/stock-journal', right: 'stockJournal', name: 'Stock Journal' },
  14: { path: '/finance/inventory/physical-stock', right: 'physicalStock', name: 'Physical Stock', param: 'voucher' },
  15: { path: '/finance/inventory/branch-transfer', right: 'branchTransfer', name: 'Branch Transfer' },
  16: { path: '/finance/inventory/branch-transfer', right: 'branchTransfer', name: 'Branch Transfer' },
  17: { path: '/finance/inventory/job-work', right: 'jobWork', name: 'Job Work' },
  18: { path: '/finance/inventory/job-work', right: 'jobWork', name: 'Job Work' },
  20: { path: '/finance/inventory/godown-transfer', right: 'godownTransfer', name: 'Godown Transfer' },
  21: { path: '/finance/inventory/project-material', right: 'projectMaterial', name: 'Project Material' },
  22: { path: '/finance/inventory/project-material', right: 'projectMaterial', name: 'Project Material' },
};
export function movePage(voucherTypeId: number): MovePage | null { return PAGES[voucherTypeId] ?? null; }
/** The page of a report's voucher: a Credit / Debit Note without items is not a goods voucher (null: its own page opens). */
export function goodsPage(r: { voucherTypeId: number | null; withItems?: boolean }): MovePage | null {
  const t = r.voucherTypeId ?? 0;
  return (t === 7 || t === 8) && !r.withItems ? null : movePage(t);
}

/** 1,200 or 2.5, with a minus sign; "" shows as a dash on the page. */
export function qty(n: number | null | undefined): string {
  const v = +(n ?? 0);
  return (v < 0 ? '−' : '') + Math.abs(v).toLocaleString('en-IN', { maximumFractionDigits: 4 });
}

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const addValue = (a: number | null, b: number | null): number | null => a === null && b === null ? null : round2((a ?? 0) + (b ?? 0));

/** The sum of the figures; unit is '' when the items have different units (their quantities are not added on the page). */
export interface StockTotals extends StockFigures { unit: string; }
export function sumStock(items: StockItem[]): StockTotals {
  const t: StockTotals = { openQty: 0, openValue: null, inQty: 0, inValue: null, outQty: 0, outValue: null, closeQty: 0, closeValue: null, unit: '' };
  for (const i of items) {
    t.openQty += +i.openQty; t.inQty += +i.inQty; t.outQty += +i.outQty; t.closeQty += +i.closeQty;
    t.openValue = addValue(t.openValue, i.openValue); t.inValue = addValue(t.inValue, i.inValue);
    t.outValue = addValue(t.outValue, i.outValue); t.closeValue = addValue(t.closeValue, i.closeValue);
  }
  const units = new Set(items.map(i => i.unitSymbol));
  t.unit = units.size === 1 ? [...units][0] : '';
  return t;
}

/** The items with a godown or a batch below zero, although the item as a whole need not be: item → 'batch B2-06: −0.75'. */
export function belowZero(d: { byGodown: StockGodownItem[]; batches: StockBatch[]; godowns: { godownId: number; name: string }[] }): Map<number, string> {
  const out = new Map<number, string>();
  const add = (id: number, text: string) => out.set(id, out.has(id) ? `${out.get(id)}, ${text}` : text);
  for (const b of d.batches) if (+b.qty < 0) add(b.itemId, `batch ${b.batchNo}: ${qty(b.qty)}`);
  for (const g of d.byGodown) if (+g.qty < 0) add(g.itemId, `${d.godowns.find(x => x.godownId === g.godownId)?.name ?? 'godown'}: ${qty(g.qty)}`);
  return out;
}

/** The chips and the find box (name or code) and the group with its sub-groups (0 = no group). */
export function filterItems(items: StockItem[], show: StockShow, find: string, groupId: number | null, groups: StockGroup[], below: Map<number, string> = new Map()): StockItem[] {
  const f = find.trim().toLowerCase();
  const inGroup = groupId === null ? null : groupId === 0 ? new Set<number>() : withSubGroups(groupId, groups);
  return items.filter(i => {
    const q = +i.closeQty;
    if (show === 'stock' && q <= 0) return false;
    if (show === 'negative' && q >= 0 && !below.has(i.itemId)) return false;
    if (inGroup && (groupId === 0 ? i.itemGroupId !== null : !inGroup.has(i.itemGroupId ?? -1))) return false;
    return !f || i.name.toLowerCase().includes(f) || (i.code ?? '').toLowerCase().includes(f);
  });
}
export function withSubGroups(id: number, groups: StockGroup[]): Set<number> {
  const out = new Set<number>([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const g of groups) if (g.parentId !== null && out.has(g.parentId) && !out.has(g.itemGroupId)) { out.add(g.itemGroupId); grew = true; }
  }
  return out;
}

/** One line of any view: a group, a godown or a batch item (they open and close), or an item / a batch. */
export interface StockLine {
  key: string; kind: 'head' | 'item' | 'batch'; depth: number; name: string; code: string | null; itemId: number | null; open: boolean;
  figures: StockFigures; unit: string; rate: number | null; expiry: string | null;
}
const head = (key: string, depth: number, name: string, open: boolean, t: StockTotals): StockLine =>
  ({ key, kind: 'head', depth, name, code: null, itemId: null, open, figures: t, unit: t.unit, rate: null, expiry: null });
const itemLine = (i: StockItem, depth: number, key = `i${i.itemId}`): StockLine =>
  ({ key, kind: 'item', depth, name: i.name, code: i.code, itemId: i.itemId, open: false, figures: i, unit: i.unitSymbol, rate: i.rate, expiry: null });

/** Groups with their sub-groups and items; a group with nothing under it is left out; items without a group come last. */
export function groupLines(items: StockItem[], groups: StockGroup[], closed: Set<string>): StockLine[] {
  const known = new Set(groups.map(g => g.itemGroupId));
  const own = new Map<number, StockItem[]>();
  for (const i of items) { const k = i.itemGroupId !== null && known.has(i.itemGroupId) ? i.itemGroupId : 0; own.set(k, [...(own.get(k) ?? []), i]); }
  const kids = (id: number | null) => groups.filter(g => (g.parentId !== null && known.has(g.parentId) ? g.parentId : null) === id);
  const under = (id: number): StockItem[] => [...(own.get(id) ?? []), ...kids(id).flatMap(k => under(k.itemGroupId))];
  const out: StockLine[] = [];
  const add = (id: number, name: string, depth: number) => {
    const all = id ? under(id) : own.get(0) ?? [];
    if (!all.length) return;
    const key = `g${id}`, open = !closed.has(key);
    out.push(head(key, depth, name, open, sumStock(all)));
    if (!open) return;
    if (id) for (const k of kids(id)) add(k.itemGroupId, k.name, depth + 1);
    for (const i of own.get(id) ?? []) out.push(itemLine(i, depth + 1));
  };
  for (const g of kids(null)) add(g.itemGroupId, g.name, 0);
  add(0, 'No group', 0);
  return out;
}

const closing = (i: StockItem, q: number, value: number | null): StockItem =>
  ({ ...i, openQty: 0, openValue: null, inQty: 0, inValue: null, outQty: 0, outValue: null, closeQty: q, closeValue: value });

/** The closing stock of each godown. */
export function godownLines(items: StockItem[], s: Pick<StockSummary, 'godowns' | 'byGodown'>, closed: Set<string>): StockLine[] {
  const byId = new Map(items.map(i => [i.itemId, i]));
  return s.godowns.flatMap(g => {
    const rows = s.byGodown.filter((b: StockGodownItem) => b.godownId === g.godownId && byId.has(b.itemId)).map(b => closing(byId.get(b.itemId)!, +b.qty, b.value));
    if (!rows.length) return [];
    rows.sort((a, b) => a.name.localeCompare(b.name));
    const key = `w${g.godownId}`, open = !closed.has(key);
    return [head(key, 0, g.name, open, sumStock(rows)), ...(open ? rows.map(i => itemLine(i, 1, `${key}-${i.itemId}`)) : [])];
  });
}

/** The closing stock of each batch, under its item; the batch that expires first comes first. */
export function batchLines(items: StockItem[], batches: StockBatch[], closed: Set<string>): StockLine[] {
  return items.filter(i => i.trackBatch).flatMap(i => {
    const own = batches.filter(b => b.itemId === i.itemId);
    if (!own.length) return [];
    const key = `b${i.itemId}`, open = !closed.has(key);
    const top: StockLine = { ...itemLine(i, 0, key), kind: 'head', open };
    return [top, ...(open ? own.map((b): StockLine => ({ key: `${key}-${b.batchNo}`, kind: 'batch', depth: 1, name: b.batchNo, code: null, itemId: i.itemId, open: false,
      figures: closing(i, +b.qty, b.value), unit: i.unitSymbol, rate: i.rate, expiry: b.expiryDate })) : [])];
  });
}

/** The ledger's find box: number, type, party, godown, batch, serial number, quantity. */
export function moveMatches(r: StockLedgerRow, find: string): boolean {
  const f = find.trim().toLowerCase();
  if (!f) return true;
  return [r.voucherNo, movePage(r.voucherTypeId)?.name, r.partyName, r.godownName, r.batchNo, r.serials].some(v => (v ?? '').toLowerCase().includes(f));
}

/** What one unit of a movement came in at or went out at. */
export function moveRate(r: StockLedgerRow): number | null { const q = +r.qtyIn || +r.qtyOut; return r.value === null || !q ? null : +r.value / q; }
