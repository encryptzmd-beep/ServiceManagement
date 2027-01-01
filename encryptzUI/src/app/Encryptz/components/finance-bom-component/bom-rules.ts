import { Bom, BomExtra, BomItem, BomLine } from '../../Models/BomModels';
import { FinanceAuditDto } from '../../Models/FinanceModels';
import { parseQty } from '../finance-godown-transfer-component/godown-transfer-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import { ExtraLine, blankExtra, parseMoney } from '../finance-stock-journal-component/stock-journal-rules';

/** BOM (page 42, approved mock docs/mockups/finance-bom.html). The server's BomRules and fin.sp_Bom_Save check the same. */

/** A line on screen: the typed texts beside the numbers. rate: the typed cost of a by-product. */
export interface BomTyped extends BomLine { text: string; bad?: boolean; lossText: string; lossBad?: boolean; rateText: string; rateBad?: boolean; }

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const clean6 = (n: number): number => Math.round(n * 1e6) / 1e6;
/** Up to the unit's decimals: 30.9 m stays, 10.3 pieces are 11. */
export function roundUp(n: number, decimals = 0): number { const t = 10 ** decimals; return Math.ceil(clean6(n * t)) / t; }
export function roundDown(n: number, decimals = 0): number { const t = 10 ** decimals; return Math.floor(clean6(n * t)) / t; }
export function roundTo(n: number, decimals = 0): number { const t = 10 ** decimals; return Math.round(clean6(n * t)) / t; }
export const withLoss = (l: BomLine): number => roundUp(l.qty * (100 + (l.lossPct ?? 0)) / 100, l.decimals ?? 0);

export const itemLine = (i: BomItem, unitCost: number | null = null): BomTyped => ({ itemId: i.itemId, itemName: i.itemName, itemCode: i.itemCode, unitSymbol: i.unitSymbol, decimals: i.decimals,
  hasBom: !!i.bomId, qty: 0, lossPct: 0, unitCost, text: '', lossText: '', rateText: '' });
export const savedLine = (l: BomLine): BomTyped => { const cost = l.unitCost == null ? null : +l.unitCost, loss = +(l.lossPct ?? 0);
  return { ...l, qty: +l.qty, lossPct: loss, unitCost: cost, text: String(+l.qty), lossText: loss ? String(loss) : '', rateText: cost == null ? '' : String(cost) }; };

export function setQty(l: BomTyped, text: string): void { const n = parseQty(text.replace('=', ''), l.decimals ?? 0, 0); l.text = text; l.bad = n === undefined; l.qty = n ?? 0; }
export function setLoss(l: BomTyped, text: string): void {
  const n = parseMoney(text.replace('%', ''), 2);
  l.lossText = text; l.lossBad = n === undefined || (n ?? 0) > 100; l.lossPct = l.lossBad ? 0 : n ?? 0;
}
export function setCost(l: BomTyped, text: string): void { const n = parseMoney(text, 4); l.rateText = text; l.rateBad = n === undefined; l.unitCost = n ?? null; }

export const compValue = (l: BomTyped): number => round2(withLoss(l) * +(l.unitCost ?? 0));
export const byValue = (l: BomTyped): number => round2(l.qty * +(l.unitCost ?? 0));
export interface BomSum { components: number; extra: number; less: number; whole: number; one: number; }
/** An estimate with today's stock cost. */
export function bomSum(comps: BomTyped[], bys: BomTyped[], extras: ExtraLine[], qty: number): BomSum {
  const components = round2(comps.reduce((t, l) => t + compValue(l), 0)), extra = round2(extras.reduce((t, e) => t + e.amount, 0)), less = round2(bys.reduce((t, l) => t + byValue(l), 0));
  const whole = round2(components + extra - less);
  return { components, extra, less, whole, one: qty > 0 ? round2(clean6(whole / qty)) : 0 };
}

/** Why an item cannot be put on a BOM; null = it can. */
export function refuse(i: BomItem): string | null {
  return i.refuse === 1 ? `${i.itemName} is a service or not kept in stock: only goods kept in stock can be on a BOM.`
    : i.refuse === 2 ? `${i.itemName} is inactive. Choose another item or activate it in Masters › Items.` : null;
}

export interface BomForm { bom: Bom; qtyText: string; qtyBad: boolean; comps: BomTyped[]; bys: BomTyped[]; extras: ExtraLine[]; showValue: boolean; }
const badQty = (l: BomTyped): string => `Type the quantity of ${l.itemName} as a number${l.decimals ? ` with at most ${l.decimals} decimals` : ''}.`;

export function bomProblem(f: BomForm): string | null {
  const b = f.bom;
  if (!b.itemId) return 'Choose the item made.';
  if (f.qtyBad || !(b.qty > 0)) return `Type how many ${b.itemName} the quantities below are for.`;
  if (!f.comps.length) return 'Add at least one component.';
  const seen = new Set<number>();
  for (const l of f.comps) {
    if (l.itemId === b.itemId) return `${l.itemName} cannot be a component of itself.`;
    if (l.bad) return badQty(l);
    if (!(l.qty > 0)) return `Type the quantity of ${l.itemName}.`;
    if (l.lossBad) return `The loss of ${l.itemName} is between 0 and 100 %.`;
    if (seen.has(l.itemId)) return `${l.itemName} is on two lines.`;
    seen.add(l.itemId);
  }
  for (const l of f.bys) {
    if (l.itemId === b.itemId) return `${l.itemName} is the item made. It cannot be a by-product too.`;
    if (f.comps.some(c => c.itemId === l.itemId)) return `${l.itemName} is a component and a by-product. An item can be only one of them.`;
    if (l.bad) return badQty(l);
    if (!(l.qty > 0)) return `Type the quantity of ${l.itemName}.`;
    if (seen.has(l.itemId)) return `${l.itemName} is on two lines.`;
    seen.add(l.itemId);
    if (f.showValue && (l.rateBad || l.unitCost == null)) return l.rateBad ? `Type the cost of ${l.itemName} as an amount.` : `Type the cost of one ${l.itemName}, or 0 when it is worth nothing.`;
  }
  for (const e of f.extras.filter(e => !blankExtra(e))) if (!e.name.trim() || e.bad || !(e.amount > 0)) return 'Type what each extra cost is for, and an amount above 0.';
  return null;
}

export function toSave(f: BomForm): Bom {
  const b = f.bom, line = (l: BomTyped, by: boolean): BomLine => ({ itemId: l.itemId, itemName: l.itemName, qty: l.qty, lossPct: by ? 0 : l.lossPct ?? 0, unitCost: by ? l.unitCost ?? null : null });
  return { bomId: b.bomId, itemId: b.itemId, itemName: b.itemName, qty: b.qty, note: (b.note ?? '').trim() || null, isActive: b.isActive, version: b.version ?? null,
    components: f.comps.map(l => line(l, false)), byProducts: f.bys.map(l => line(l, true)),
    extras: f.extras.filter(e => !blankExtra(e)).map((e): BomExtra => ({ name: e.name.trim(), amount: e.amount })) };
}

export function matchesItem(i: { itemName?: string | null; itemCode?: string | null; barcode?: string | null }, find: string): boolean {
  const t = `${i.itemName ?? ''} ${i.itemCode ?? ''} ${i.barcode ?? ''}`.toLowerCase();
  return find.trim().toLowerCase().split(/\s+/).filter(Boolean).every(w => t.includes(w));
}
export const forText = (b: { qty: number; unitSymbol?: string | null }): string => `${qtyText(+b.qty)} ${b.unitSymbol ?? ''}`.trim();

export function bomHistory(a: FinanceAuditDto): { field: string; old: string; new: string }[] {
  try {
    return (JSON.parse(a.changes || '[]') as { field: string; old: unknown; new: unknown }[]).map(c => {
      const text = (v: unknown) => v === '' || v == null ? '' : c.field === 'Active' ? (String(v) === '1' ? 'Yes' : 'No') : String(v);
      return { field: c.field, old: text(c.old), new: text(c.new) || '—' };
    });
  } catch { return []; }
}
