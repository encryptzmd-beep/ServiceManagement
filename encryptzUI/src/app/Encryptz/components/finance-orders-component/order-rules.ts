import { ApprovalRuleDto, FinanceAuditDto, VoucherAuditDto } from '../../Models/FinanceModels';
import { GstResult, ORDER_STATE, Order, OrderItem } from '../../Models/OrderModels';
import { takeRates } from '../finance-shell-component/gst-rate';
import { money } from '../finance-ledgers-component/finance-masters';
import { dmy, round2 } from '../finance-vouchers-component/voucher-rules';

export const MAX_ORDER_LINES = 200;
export const PURCHASE_ORDER = 10;

/** The list chips (sp_Order_List @Chip). */
export const ORDER_CHIPS: { id: number; name: string; count: 'openCount' | 'approvalCount' | 'overdueCount' | 'closedCount' | 'allCount' }[] = [
  { id: 0, name: 'Open', count: 'openCount' }, { id: 1, name: 'Waiting approval', count: 'approvalCount' },
  { id: 2, name: 'Overdue', count: 'overdueCount' }, { id: 3, name: 'Closed', count: 'closedCount' }, { id: 4, name: 'All', count: 'allCount' },
];

export function stateName(state: number): string {
  switch (state) {
    case ORDER_STATE.waiting: return 'Waiting for approval';
    case ORDER_STATE.cancelled: return 'Cancelled';
    case ORDER_STATE.closed: return 'Closed';
    case ORDER_STATE.received: return 'Received';
    case ORDER_STATE.partly: return 'Partly received';
    default: return 'Open';
  }
}
/** The css class of the state pill. */
export function stateClass(state: number): string {
  switch (state) {
    case ORDER_STATE.waiting: return 'apr';
    case ORDER_STATE.cancelled: return 'can';
    case ORDER_STATE.closed: return 'sc';
    case ORDER_STATE.received: return 'done';
    case ORDER_STATE.partly: return 'part';
    default: return 'open';
  }
}

/** "22 of 24", with the share received (0..100). */
export function receivedText(received: number, ordered: number): { text: string; pct: number } {
  const r = +received || 0, o = +ordered || 0;
  return { text: `${qtyText(r)} of ${qtyText(o)}`, pct: o > 0 ? Math.min(100, Math.round((r / o) * 100)) : 0 };
}

export function qtyText(n: number): string { return (+n || 0).toLocaleString('en-IN', { maximumFractionDigits: 4 }); }

/** Qty × rate less the discount, to the paisa (the server's OrderRules.LineTaxable). */
export function lineTaxable(qty: number, rate: number, discountPct: number): number {
  return round2((+qty || 0) * (+rate || 0) * (1 - (+discountPct || 0) / 100));
}

/** What another page asks a new order for (&lines=item:quantity:rate,… in the base unit; Stock Analysis › Reorder). */
export interface WantedLine { itemId: number; qty: number; rate: number; }
export function wantedLines(text: string | null): WantedLine[] {
  const out = (text ?? '').split(',').map(p => p.split(':').map(Number)).filter(([id, q, r]) => Number.isInteger(id) && id > 0 && q > 0 && Number.isFinite(q) && (r ?? 0) >= 0 && Number.isFinite(r ?? 0));
  return out.filter((p, i) => out.findIndex(x => x[0] === p[0]) === i).slice(0, MAX_ORDER_LINES).map(([itemId, qty, rate]) => ({ itemId, qty, rate: rate ?? 0 }));
}
/** The quantity in a bigger unit, whole: 25 pieces = 3 boxes of 10. */
export function inUnit(baseQty: number, factor: number): number { return factor === 1 ? baseQty : Math.ceil(+(baseQty / factor).toFixed(6)); }

export function blankItem(): OrderItem {
  return { voucherItemId: 0, itemId: 0, itemName: '', qty: 0, unitId: 0, factor: 1, rate: 0, discountPct: 0, taxable: 0, gstRate: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, amount: 0, dueDate: null };
}

export function itemUsed(i: OrderItem): boolean { return i.itemId > 0 || (+i.qty || 0) !== 0 || (+i.rate || 0) !== 0; }

/** The line amounts from qty, rate and discount, and the tax of the GST estimate by line index; null estimate = no tax yet. */
export function applyGst(items: OrderItem[], gst: GstResult | null): void {
  items.forEach((i, n) => {
    i.taxable = lineTaxable(i.qty, i.rate, i.discountPct);
    const g = gst?.lines.find(x => x.key === String(n));
    i.gstRate = g?.gstRate ?? i.gstRate ?? 0;
    if (g) { takeRates(i, g); i.needsRate = !!g.needsRate; }
    const c = !!g?.charged;
    i.cgst = g && c ? g.cgst : 0; i.sgst = g && c ? g.sgst : 0; i.igst = g && c ? g.igst : 0; i.cess = g && c ? g.cess : 0;
    if (g) i.taxable = g.taxable;
    i.amount = round2(i.taxable + i.cgst + i.sgst + i.igst + i.cess);
  });
}

export interface OrderTotals { gross: number; discount: number; taxable: number; gst: number; value: number; }
export function orderTotals(items: OrderItem[]): OrderTotals {
  let gross = 0, taxable = 0, gst = 0;
  for (const i of items.filter(itemUsed)) {
    gross += round2((+i.qty || 0) * (+i.rate || 0));
    const t = lineTaxable(i.qty, i.rate, i.discountPct);
    taxable += t;
    gst += (+i.cgst || 0) + (+i.sgst || 0) + (+i.igst || 0) + (+i.cess || 0);
  }
  gross = round2(gross); taxable = round2(taxable); gst = round2(gst);
  return { gross, discount: round2(gross - taxable), taxable, gst, value: round2(taxable + gst) };
}

/** What stops a save, checked on screen (the server checks again); null = fine. */
export function orderProblem(o: Order): string | null {
  if (!o.voucherDate) return 'Choose the order date.';
  if (!o.partyLedgerId) return 'Choose the supplier.';
  if (!o.dueDate) return 'Enter the date the goods are due.';
  if (o.dueDate.slice(0, 10) < o.voucherDate.slice(0, 10)) return 'The due date is before the order date.';
  const used = o.items.filter(itemUsed);
  if (!used.length) return 'Add at least one item.';
  if (used.length > MAX_ORDER_LINES) return `An order has at most ${MAX_ORDER_LINES} lines.`;
  for (const [n, i] of used.entries()) {
    if (!i.itemId) return `Line ${n + 1}: choose an item.`;
    if (!(+i.qty > 0)) return `Type a quantity above 0 for ${i.itemName || 'line ' + (n + 1)}.`;
    if (!(+i.rate > 0)) return `Type the rate of ${i.itemName} (above 0).`;
    if (+i.discountPct < 0 || +i.discountPct > 100) return `The discount of ${i.itemName} is 0 to 100%.`;
    if (i.dueDate && i.dueDate.slice(0, 10) < o.voucherDate.slice(0, 10)) return `The due date of ${i.itemName} is before the order date.`;
  }
  return null;
}

/** The body of the save: the used lines only. */
export function orderToSave(o: Order): Order {
  return { ...o, items: o.items.filter(itemUsed).map(i => ({ ...i, qty: +i.qty || 0, rate: +i.rate || 0, discountPct: +i.discountPct || 0, dueDate: i.dueDate || null })) };
}

/** The approval rule an order of this value falls under at the branch (the highest minimum at or below it); null = none. */
export function approvalRule(rules: ApprovalRuleDto[], locationId: number, amount: number): ApprovalRuleDto | null {
  return rules.filter(r => r.isActive && r.voucherTypeId === PURCHASE_ORDER && (r.locationId === 0 || r.locationId === locationId) && +r.minAmount <= amount)
    .sort((a, b) => +b.minAmount - +a.minAmount)[0] ?? null;
}

interface Snap {
  voucherNo?: string; voucherDate?: string; supplier?: string; quoteRef?: string; dueBy?: string; deliverTo?: string; paymentDays?: number;
  narration?: string; amount?: number; status?: string; event?: string; reason?: string;
  items?: { lineNum: number; item: string; qty: number; unit: string; rate: number; discountPct: number; gstRate: number; amount: number; dueBy?: string }[];
}
function parse(s: string | null | undefined): Snap { try { return s ? JSON.parse(s) as Snap : {}; } catch { return {}; } }
function itemText(i: NonNullable<Snap['items']>[number]): string {
  return `${i.item} · ${qtyText(i.qty)} ${i.unit} × ${money(i.rate)}${+i.discountPct ? ' · ' + i.discountPct + '% off' : ''} = ${money(i.amount)}${i.dueBy ? ' · due ' + dmy(i.dueBy) : ''}`;
}

/** The order's history: what changed in each version; approve, send back and short-close show as events with the reason. */
export function orderHistory(rows: VoucherAuditDto[]): { items: FinanceAuditDto[]; changes: Map<number, { field: string; old: string; new: string }[]> } {
  const asc = [...rows].sort((a, b) => a.version - b.version);
  const changes = new Map<number, { field: string; old: string; new: string }[]>();
  let prev: Snap | null = null;
  const v = (x: unknown) => (x === null || x === undefined || x === '' ? '—' : String(x));
  for (const r of asc) {
    const s = parse(r.snapshot);
    const list: { field: string; old: string; new: string }[] = [];
    if (r.action === 'X') list.push({ field: 'Cancelled', old: '', new: v(s.reason) });
    else if (s.event) list.push({ field: s.event, old: '', new: s.reason ? v(s.reason) : '' });
    else {
      const p: Snap = prev ?? {};
      const add = (field: string, o: unknown, n: unknown) => { if (r.action === 'C' || v(o) !== v(n)) list.push({ field, old: v(o), new: v(n) }); };
      add('Number', p.voucherNo, s.voucherNo);
      add('Date', p.voucherDate ? dmy(p.voucherDate) : null, s.voucherDate ? dmy(s.voucherDate) : null);
      add('Supplier', p.supplier, s.supplier);
      add('Due by', p.dueBy ? dmy(p.dueBy) : null, s.dueBy ? dmy(s.dueBy) : null);
      add('Deliver to', p.deliverTo, s.deliverTo);
      add('Quote ref', p.quoteRef, s.quoteRef);
      add('Order value', p.amount != null ? money(+p.amount) : null, s.amount != null ? money(+s.amount) : null);
      const n = Math.max(p.items?.length ?? 0, s.items?.length ?? 0);
      for (let k = 0; k < n; k++) {
        const o = p.items?.[k], c = s.items?.[k];
        const ot = o ? itemText(o) : '—', ct = c ? itemText(c) : '—';
        if (r.action === 'C' || ot !== ct) list.push({ field: `Line ${k + 1}`, old: ot, new: ct });
      }
      add('Narration', p.narration, s.narration);
      if (s.status === 'Waiting for approval' && (r.action === 'C' || p.status !== s.status)) list.push({ field: 'Status', old: v(p.status), new: s.status });
      prev = { ...s };
    }
    changes.set(r.auditId, list);
  }
  const items: FinanceAuditDto[] = [...asc].reverse().map(r => ({
    auditId: r.auditId, entityName: 'Voucher', entityId: 0, action: r.action, changes: '', userName: r.changedByName, at: r.changedAt,
  }));
  return { items, changes };
}
