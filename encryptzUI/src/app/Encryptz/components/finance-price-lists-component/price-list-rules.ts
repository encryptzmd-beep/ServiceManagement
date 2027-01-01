import { ItemGroupTreeRow, PriceImportRow, PriceList, PriceRateRow, PriceRateSaveRow } from '../../Models/PriceListModels';
import { cellText } from '../shared/hsn/hsn-rules';

/** Item Groups and Price Lists (page 24): the rules both pages share with their tests. */

export const PRICE_IMPORT_COLUMNS = ['Code', 'Rate', 'Discount %', 'From qty'];
export const MAX_PRICE_ROWS = 5000;
export const ROUND_OPTIONS = [{ value: 0, label: 'None' }, { value: 1, label: '1' }, { value: 5, label: '5' }, { value: 10, label: '10' }];

/** A rate typed in the grid: '' = cleared (back to the item's rate), else a number (NaN = not a number). */
export function parseRate(v: string | number | null | undefined): number | null {
  if (v == null) return null;
  const t = String(v).replace(/[₹,\s]/g, '');
  if (t === '') return null;
  const n = Number(t);
  return isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

/** Net rate after the discount. */
export function netRate(rate: number | null | undefined, discountPct: number | null | undefined): number | null {
  if (rate == null) return null;
  return Math.round(rate * (100 - (discountPct ?? 0))) / 100;
}

/** One change typed in the grid, per item and slab ("itemId:fromQty"). */
export interface RateChange { itemId: number; fromQty: number; rate: number | null; discountPct: number | null; }
export const changeKey = (itemId: number, fromQty = 0) => `${itemId}:${fromQty}`;

/** What is wrong with the changes, or null. */
export function changesProblem(changes: RateChange[], fromDate: string): string | null {
  if (!fromDate) return 'Choose the date the rates count from.';
  if (changes.length === 0) return 'No rate is changed.';
  if (changes.length > MAX_PRICE_ROWS) return `At most ${MAX_PRICE_ROWS} rates at a time.`;
  for (const c of changes) {
    if (c.rate != null && (isNaN(c.rate) || c.rate < 0)) return 'A rate must be a number, 0 or more.';
    if (c.discountPct != null && (isNaN(c.discountPct) || c.discountPct < 0 || c.discountPct > 100)) return 'The discount is 0 to 100 %.';
    if (isNaN(c.fromQty) || c.fromQty < 0) return 'The slab quantity must be 0 or more.';
  }
  return null;
}

export function toSaveRows(changes: RateChange[]): PriceRateSaveRow[] {
  return changes.map(c => ({ itemId: c.itemId, fromQty: c.fromQty, rate: c.rate, discountPct: c.discountPct }));
}

/** Is the change different from what the grid row holds? */
export function differs(row: PriceRateRow, c: RateChange): boolean {
  if (c.fromQty === 0) return (row.rate ?? null) !== c.rate || (row.discountPct ?? null) !== c.discountPct;
  const s = row.slabList.find(x => x.fromQty === c.fromQty);
  return (s?.rate ?? null) !== c.rate || (s?.discountPct ?? null) !== c.discountPct;
}

/** The sheet rows (row 1 = titles): code, rate, discount %, from qty. A bad number becomes -1 so the check refuses it. */
export function priceImportRows(values: unknown[][]): PriceImportRow[] {
  const n = (v: unknown): number | null => {
    const t = cellText(v).replace(/[%₹,\s]/g, '');
    if (!t) return null;
    const x = Number(t);
    return isFinite(x) ? x : -1;
  };
  const rows: PriceImportRow[] = [];
  values.forEach((r, i) => {
    if (i === 0 || !r || r.every(c => cellText(c) === '')) return;
    rows.push({ line: i + 1, code: cellText(r[0]) || null, rate: n(r[1]), discountPct: n(r[2]), fromQty: n(r[3]) });
  });
  return rows;
}

/** A list's label: "Dealer · Koratty" for a one-branch list. */
export function listLabel(p: PriceList): string { return p.locationName ? `${p.name} · ${p.locationName}` : p.name; }

/** What is wrong with a list form, or null. */
export function listProblem(p: PriceList, lists: PriceList[]): string | null {
  const name = (p.name ?? '').trim();
  if (!name) return 'Enter the price list name.';
  if (name.length > 60) return 'The name is at most 60 characters.';
  const taken = lists.find(x => x.priceListId !== p.priceListId && x.name.toLowerCase() === name.toLowerCase());
  if (taken) return `"${taken.name}" is already a price list.`;
  if (p.isDefault && !p.isActive) return 'The default list cannot be inactive. Make another list the default first.';
  if (p.isDefault && p.locationId) return 'The default list is for all branches.';
  return null;
}

// ── item groups ──

/** The group and all its sub-groups (ids). */
export function descendants(groups: { itemGroupId: number; parentId: number | null }[], id: number): Set<number> {
  const out = new Set<number>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of groups) if (g.parentId != null && out.has(g.parentId) && !out.has(g.itemGroupId)) { out.add(g.itemGroupId); grew = true; }
  }
  return out;
}

/** What is wrong with a group form, or null (the server checks again). */
export function groupProblem(f: { itemGroupId: number; name: string; parentId: number | null; isActive: boolean }, groups: ItemGroupTreeRow[]): string | null {
  const name = (f.name ?? '').trim();
  if (!name) return 'Enter the group name.';
  if (name.length > 100) return 'The group name is at most 100 characters.';
  const taken = groups.find(g => g.itemGroupId !== f.itemGroupId && g.name.toLowerCase() === name.toLowerCase());
  if (taken) return `"${taken.name}" is already an item group.`;
  if (f.itemGroupId && f.parentId != null && descendants(groups, f.itemGroupId).has(f.parentId)) return 'A group cannot go under itself or one of its own sub-groups.';
  const old = groups.find(g => g.itemGroupId === f.itemGroupId);
  if (old && old.isActive && !f.isActive && old.totalCount > 0)
    return `${old.name} still has ${old.totalCount} active ${old.totalCount === 1 ? 'item' : 'items'}. Move them to another group, or deactivate them, first.`;
  return null;
}

/** "Category", "Sub-category" or "". */
export function categoryTag(level: number): string { return level === 1 ? 'Category' : level === 2 ? 'Sub-category' : ''; }

/** A net rate against the item's sales rate, in % (1 decimal); null without either. */
export function vsSales(net: number | null | undefined, salesRate: number | null | undefined): number | null {
  if (net == null || salesRate == null || !(salesRate > 0)) return null;
  return Math.round((net - salesRate) / salesRate * 1000) / 10;
}
