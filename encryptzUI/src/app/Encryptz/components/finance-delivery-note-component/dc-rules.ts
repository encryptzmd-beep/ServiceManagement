import { FinanceAuditDto, VoucherAuditDto } from '../../Models/FinanceModels';
import { DC_STATE, DcItem, DeliveryNote } from '../../Models/DeliveryNoteModels';
import { SalesItemInfo } from '../../Models/SalesInvoiceModels';
import { money } from '../finance-ledgers-component/finance-masters';
import { dmy, round2 } from '../finance-vouchers-component/voucher-rules';
import { lineTaxable, qtyText } from '../finance-orders-component/order-rules';

export const MAX_DC_LINES = 200;

/** The list chips (sp_DeliveryNote_List @Chip). */
export const DC_CHIPS: { id: number; name: string; count: 'notInvoicedCount' | 'partCount' | 'invoicedCount' | 'allCount' }[] = [
  { id: 0, name: 'Not invoiced', count: 'notInvoicedCount' }, { id: 1, name: 'Part invoiced', count: 'partCount' },
  { id: 2, name: 'Invoiced', count: 'invoicedCount' }, { id: 3, name: 'All', count: 'allCount' },
];

export function dcStateName(state: number): string {
  switch (state) {
    case DC_STATE.cancelled: return 'Cancelled';
    case DC_STATE.invoiced: return 'Invoiced';
    case DC_STATE.part: return 'Part invoiced';
    default: return 'Not invoiced';
  }
}
export function dcStateClass(state: number): string {
  switch (state) {
    case DC_STATE.cancelled: return 'can';
    case DC_STATE.invoiced: return 'done';
    case DC_STATE.part: return 'part';
    default: return 'apr';
  }
}

export function blankDcItem(): DcItem {
  return { voucherItemId: 0, itemId: 0, itemName: '', godownId: null, qty: 0, unitId: 0, factor: 1, rate: 0, rateIncludesGst: false, discountPct: 0, taxable: 0, amount: 0, serials: [], sourceItemId: null };
}
export function dcItemUsed(i: DcItem): boolean { return i.itemId > 0 || (+i.qty || 0) !== 0; }

/** Base units of the line (the stock it sends). */
export function dcBase(i: DcItem): number { return (+i.qty || 0) * (+i.factor || 1); }

/** The value of each line (qty × rate less the discount); no GST is added on a DC. */
export function applyDcValues(items: DcItem[]): void {
  for (const i of items) i.taxable = i.amount = lineTaxable(i.qty, i.rate, i.discountPct);
}

export interface DcTotals { lines: number; qty: number; value: number; }
export function dcTotals(items: DcItem[]): DcTotals {
  const used = items.filter(dcItemUsed);
  return {
    lines: used.length,
    qty: +used.reduce((s, i) => s + (+i.qty || 0), 0).toFixed(4),
    value: round2(used.reduce((s, i) => s + lineTaxable(i.qty, i.rate, i.discountPct), 0)),
  };
}

/** The serial numbers of an item in stock at a godown. */
export function dcSerialsAt(info: SalesItemInfo | null | undefined, godownId: number | null): string[] {
  return (info?.serials ?? []).filter(s => s.godownId === godownId).map(s => s.serialNo);
}

/** What stops a save, checked on screen (the server and the stock engine check again); null = fine. */
export function dcProblem(d: DeliveryNote, today: string): string | null {
  if (!d.voucherDate) return 'Enter the date.';
  if (d.voucherDate.slice(0, 10) > today) return 'A delivery note cannot be on a future date.';
  if (!d.partyLedgerId) return 'Choose the customer.';
  if (!d.godownId) return 'Choose the godown the goods go from.';
  if (d.partyRefDate && d.partyRefDate.slice(0, 10) > d.voucherDate.slice(0, 10)) return "The customer's order date cannot be after the delivery note date.";
  const used = d.items.filter(dcItemUsed);
  if (!used.length) return 'Add at least one item.';
  if (used.length > MAX_DC_LINES) return `A delivery note has at most ${MAX_DC_LINES} lines.`;
  const seen = new Set<string>();
  for (const [n, i] of used.entries()) {
    if (!i.itemId) return `Line ${n + 1}: choose an item.`;
    if (!(+i.qty > 0)) return `Type the quantity of ${i.itemName || 'line ' + (n + 1)}.`;
    if (+i.rate < 0 || +i.discountPct < 0 || +i.discountPct > 100) return `The rate of ${i.itemName} is 0 or more, the discount 0 to 100%.`;
    if (i.maintainStock === false) continue;
    if (i.trackBatch && !(i.batchNo ?? '').trim()) return `Choose the batch of ${i.itemName}.`;
    if (i.trackSerial) {
      const need = dcBase(i);
      if (i.serials.length !== need) return `Tick one serial number for each piece of ${i.itemName} (${i.serials.length} of ${qtyText(need)}).`;
      for (const s of i.serials) {
        const k = s.trim().toUpperCase();
        if (seen.has(k)) return `Serial number ${s} is ticked twice.`;
        seen.add(k);
      }
    }
  }
  return null;
}

/** The body of the save: the used lines only. */
export function dcToSave(d: DeliveryNote): DeliveryNote {
  return {
    ...d,
    items: d.items.filter(dcItemUsed).map(i => ({
      ...i, qty: +i.qty || 0, rate: +i.rate || 0, rateIncludesGst: !!i.rateIncludesGst, discountPct: +i.discountPct || 0, sourceItemId: null,
      batchNo: i.trackBatch ? (i.batchNo ?? '').trim() || null : null, expiryDate: null,
      serials: i.trackSerial ? i.serials.map(s => s.trim()).filter(Boolean) : [],
    })),
  };
}

interface Snap {
  voucherNo?: string; voucherDate?: string; customer?: string; orderNo?: string; orderDate?: string; despatchFrom?: string; salesman?: string; shipTo?: string;
  vehicle?: string; transport?: string; narration?: string; amount?: number; stock?: string; reason?: string;
  items?: { lineNum: number; item: string; qty: number; unit: string; rate: number; inclGst?: boolean; discountPct?: number; godown?: string; batch?: string; amount: number; serials?: string }[];
}
function parse(s: string | null | undefined): Snap { try { return s ? JSON.parse(s) as Snap : {}; } catch { return {}; } }
function itemText(i: NonNullable<Snap['items']>[number]): string {
  return `${i.item} · ${qtyText(i.qty)} ${i.unit} × ${money(i.rate)}${i.inclGst ? ' incl. GST' : ''}${i.discountPct ? ' less ' + i.discountPct + '%' : ''} = ${money(i.amount)}`
    + `${i.godown ? ' · ' + i.godown : ''}${i.batch ? ' · batch ' + i.batch : ''}${i.serials ? ' · ' + i.serials : ''}`;
}

/** The DC's history: what changed in each version; a cancel shows its reason. */
export function dcHistory(rows: VoucherAuditDto[]): { items: FinanceAuditDto[]; changes: Map<number, { field: string; old: string; new: string }[]> } {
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
      const d = (x?: string) => (x ? dmy(x) : null);
      add('Number', p.voucherNo, s.voucherNo);
      add('Date', d(p.voucherDate), d(s.voucherDate));
      add('Customer', p.customer, s.customer);
      add('Order no', p.orderNo, s.orderNo);
      add('Order date', d(p.orderDate), d(s.orderDate));
      add('Despatch from', p.despatchFrom, s.despatchFrom);
      add('Salesman', p.salesman, s.salesman);
      add('Ship to', p.shipTo, s.shipTo);
      add('Vehicle', p.vehicle, s.vehicle);
      add('Transporter / LR', p.transport, s.transport);
      add('Stock', p.stock, s.stock);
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
