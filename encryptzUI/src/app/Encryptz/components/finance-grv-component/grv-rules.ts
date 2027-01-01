import { FinanceAuditDto, VoucherAuditDto } from '../../Models/FinanceModels';
import { GRV_STATE, Grv, GrvItem, OrderLine } from '../../Models/GrvModels';
import { money } from '../finance-ledgers-component/finance-masters';
import { dmy, round2 } from '../finance-vouchers-component/voucher-rules';
import { lineTaxable, qtyText } from '../finance-orders-component/order-rules';

export const MAX_GRV_LINES = 200;

/** The list chips (sp_Grv_List @Chip). */
export const GRV_CHIPS: { id: number; name: string; count: 'notBilledCount' | 'billedCount' | 'allCount' }[] = [
  { id: 0, name: 'Not billed', count: 'notBilledCount' }, { id: 1, name: 'Billed', count: 'billedCount' }, { id: 2, name: 'All', count: 'allCount' },
];

export function grvStateName(state: number): string {
  switch (state) {
    case GRV_STATE.cancelled: return 'Cancelled';
    case GRV_STATE.billed: return 'Billed';
    case GRV_STATE.partly: return 'Partly billed';
    default: return 'Not billed';
  }
}
export function grvStateClass(state: number): string {
  switch (state) {
    case GRV_STATE.cancelled: return 'can';
    case GRV_STATE.billed: return 'done';
    case GRV_STATE.partly: return 'part';
    default: return 'apr';
  }
}

export function blankGrvItem(): GrvItem {
  return { voucherItemId: 0, itemId: 0, itemName: '', godownId: null, qty: 0, unitId: 0, factor: 1, rate: 0, discountPct: 0, taxable: 0, amount: 0, serials: [], sourceItemId: null };
}
export function grvItemUsed(i: GrvItem): boolean { return i.itemId > 0 || (+i.qty || 0) !== 0; }

/** A line picked from an open order line: the pending quantity at the order's rate and discount. */
export function lineFromOrder(o: OrderLine): GrvItem {
  const qty = +o.pending || 0;
  const i: GrvItem = {
    voucherItemId: 0, itemId: o.itemId, itemName: o.itemName, godownId: null, qty, unitId: o.unitId, unitSymbol: o.unitSymbol, factor: +o.factor || 1,
    rate: +o.rate || 0, discountPct: +o.discountPct || 0, taxable: 0, amount: 0, serials: [],
    sourceItemId: o.voucherItemId, orderId: o.voucherId, orderNo: o.voucherNo, pending: qty,
  };
  i.taxable = i.amount = lineTaxable(i.qty, i.rate, i.discountPct);
  return i;
}

/** The value of each line (qty × rate less the discount); no tax on a GRV. */
export function applyValues(items: GrvItem[]): void {
  for (const i of items) i.taxable = i.amount = lineTaxable(i.qty, i.rate, i.discountPct);
}

export interface GrvTotals { lines: number; qty: number; value: number; }
export function grvTotals(items: GrvItem[]): GrvTotals {
  const used = items.filter(grvItemUsed);
  return {
    lines: used.length,
    qty: +used.reduce((s, i) => s + (+i.qty || 0), 0).toFixed(4),
    value: round2(used.reduce((s, i) => s + lineTaxable(i.qty, i.rate, i.discountPct), 0)),
  };
}

/** Base units of the line (the stock it brings in). */
export function baseQty(i: GrvItem): number { return (+i.qty || 0) * (+i.factor || 1); }

/** The quantity of the line in the order line's unit is not more than pending: same unit as the order, so the line's own qty. */
export function overPending(i: GrvItem, all: GrvItem[]): boolean {
  if (!i.sourceItemId || i.pending == null) return false;
  const taken = all.filter(x => x.sourceItemId === i.sourceItemId).reduce((s, x) => s + (+x.qty || 0), 0);
  return taken > +i.pending + 1e-9;
}

/** What stops a save, checked on screen (the server and the stock engine check again); null = fine. */
export function grvProblem(g: Grv, today: string): string | null {
  if (!g.voucherDate) return 'Choose the date the goods came.';
  if (g.voucherDate.slice(0, 10) > today) return 'Goods cannot be received on a future date.';
  if (!g.partyLedgerId) return 'Choose the supplier.';
  if (!g.godownId) return 'Choose the godown the goods go into.';
  if (g.partyRefDate && g.partyRefDate.slice(0, 10) > g.voucherDate.slice(0, 10)) return 'The challan date is after the date the goods came.';
  const used = g.items.filter(grvItemUsed);
  if (!used.length) return 'Add at least one item.';
  if (used.length > MAX_GRV_LINES) return `A GRV has at most ${MAX_GRV_LINES} lines.`;
  const seen = new Set<string>();
  for (const [n, i] of used.entries()) {
    if (!i.itemId) return `Line ${n + 1}: choose an item.`;
    if (!(+i.qty > 0)) return `Type the quantity received of ${i.itemName || 'line ' + (n + 1)}.`;
    if (+i.rate < 0 || +i.discountPct < 0 || +i.discountPct > 100) return `The rate of ${i.itemName} is 0 or more, the discount 0 to 100%.`;
    if (overPending(i, used)) return `Received ${qtyText(+i.qty)} of ${i.itemName} is more than pending on ${i.orderNo} (${qtyText(+i.pending!)}). Take the extra on a line without the order.`;
    if (i.trackBatch && !(i.batchNo ?? '').trim()) return `${i.itemName} needs a batch.`;
    if (i.trackSerial) {
      const need = baseQty(i);
      if (i.serials.length !== need) return `${i.itemName} needs ${qtyText(need)} serial ${need === 1 ? 'number' : 'numbers'} (${i.serials.length} typed).`;
      for (const s of i.serials) {
        const k = s.trim().toUpperCase();
        if (seen.has(k)) return `Serial number ${s} is typed twice.`;
        seen.add(k);
      }
    }
  }
  return null;
}

/** The body of the save: the used lines only. */
export function grvToSave(g: Grv): Grv {
  return {
    ...g,
    items: g.items.filter(grvItemUsed).map(i => ({
      ...i, qty: +i.qty || 0, rate: +i.rate || 0, discountPct: +i.discountPct || 0,
      batchNo: i.trackBatch ? (i.batchNo ?? '').trim() || null : null, expiryDate: i.trackBatch && i.trackExpiry ? i.expiryDate || null : null,
      serials: i.trackSerial ? i.serials.map(s => s.trim()).filter(Boolean) : [],
    })),
  };
}

interface Snap {
  voucherNo?: string; voucherDate?: string; supplier?: string; challan?: string; challanDate?: string; receivedInto?: string; vehicle?: string;
  narration?: string; amount?: number; reason?: string;
  items?: { lineNum: number; item: string; order?: string; qty: number; unit: string; rate: number; godown?: string; batch?: string; amount: number }[];
}
function parse(s: string | null | undefined): Snap { try { return s ? JSON.parse(s) as Snap : {}; } catch { return {}; } }
function itemText(i: NonNullable<Snap['items']>[number]): string {
  return `${i.item}${i.order ? ' · ' + i.order : ''} · ${qtyText(i.qty)} ${i.unit} × ${money(i.rate)} = ${money(i.amount)}${i.godown ? ' · ' + i.godown : ''}${i.batch ? ' · batch ' + i.batch : ''}`;
}

/** The GRV's history: what changed in each version; a cancel shows its reason. */
export function grvHistory(rows: VoucherAuditDto[]): { items: FinanceAuditDto[]; changes: Map<number, { field: string; old: string; new: string }[]> } {
  const asc = [...rows].sort((a, b) => a.version - b.version);
  const changes = new Map<number, { field: string; old: string; new: string }[]>();
  let prev: Snap | null = null;
  const v = (x: unknown) => (x === null || x === undefined || x === '' ? '—' : String(x));
  for (const r of asc) {
    const s = parse(r.snapshot);
    const list: { field: string; old: string; new: string }[] = [];
    if (r.action === 'X') list.push({ field: 'Cancelled', old: '', new: v(s.reason) });
    else {
      const p: Snap = prev ?? {};
      const add = (field: string, o: unknown, n: unknown) => { if (r.action === 'C' || v(o) !== v(n)) list.push({ field, old: v(o), new: v(n) }); };
      add('Number', p.voucherNo, s.voucherNo);
      add('Date', p.voucherDate ? dmy(p.voucherDate) : null, s.voucherDate ? dmy(s.voucherDate) : null);
      add('Supplier', p.supplier, s.supplier);
      add('Challan', p.challan, s.challan);
      add('Challan date', p.challanDate ? dmy(p.challanDate) : null, s.challanDate ? dmy(s.challanDate) : null);
      add('Received into', p.receivedInto, s.receivedInto);
      add('Vehicle / LR', p.vehicle, s.vehicle);
      add('Value', p.amount != null ? money(+p.amount) : null, s.amount != null ? money(+s.amount) : null);
      const n = Math.max(p.items?.length ?? 0, s.items?.length ?? 0);
      for (let k = 0; k < n; k++) {
        const o = p.items?.[k], c = s.items?.[k];
        const ot = o ? itemText(o) : '—', ct = c ? itemText(c) : '—';
        if (r.action === 'C' || ot !== ct) list.push({ field: `Line ${k + 1}`, old: ot, new: ct });
      }
      add('Narration', p.narration, s.narration);
      prev = { ...s };
    }
    changes.set(r.auditId, list);
  }
  const items: FinanceAuditDto[] = [...asc].reverse().map(r => ({
    auditId: r.auditId, entityName: 'Voucher', entityId: 0, action: r.action, changes: '', userName: r.changedByName, at: r.changedAt,
  }));
  return { items, changes };
}
