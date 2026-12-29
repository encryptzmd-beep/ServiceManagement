import { rateProblem } from '../finance-shell-component/gst-rate';
import { FinanceAuditDto, VoucherAuditDto } from '../../Models/FinanceModels';
import { SalesItem } from '../../Models/SalesInvoiceModels';
import { SalesReturn, SalesReturnableLine } from '../../Models/SalesReturnModels';
import { money } from '../finance-ledgers-component/finance-masters';
import { dmy, round2 } from '../finance-vouchers-component/voucher-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import { MAX_PURCHASE_LINES, baseQty, lineValue, purchaseItemUsed } from '../finance-purchase-component/purchase-rules';
import { REASONS } from '../finance-purchase-return-component/purchase-return-rules';

export const KIND_INVOICE = 1;
export { REASONS };

/** A line that comes back on an invoice line: it keeps that line's item, unit, rate, discount, GST rate and batch. */
export function fromInvoice(i: SalesItem): boolean { return !!i.sourceItemId; }

/** The value of a line before the server works it out: a rate with GST is taken out of it at the line's rate. */
export function returnLineValue(i: { qty: number; rate: number; discountPct: number; rateIncludesGst?: boolean | null; gstRate?: number | null }): number {
  const v = lineValue(i.qty, i.rate, i.discountPct);
  return i.rateIncludesGst && i.gstRate ? round2(v / (1 + +i.gstRate / 100)) : v;
}

/** An invoice line picked (Alt+O): all that can still come back, at the invoice's rate, into the invoice line's godown, with its batch. */
export function lineFromReturnable(o: SalesReturnableLine): SalesItem {
  const qty = +o.returnable || 0;
  const value = returnLineValue({ qty, rate: +o.rate, discountPct: +o.discountPct, rateIncludesGst: o.rateIncludesGst, gstRate: o.gstRate });
  return {
    voucherItemId: 0, itemId: o.itemId, itemName: o.itemName, itemCode: o.itemCode, itemKind: o.itemKind, hsnCode: o.hsnCode,
    trackBatch: o.trackBatch, trackSerial: o.trackSerial, trackExpiry: o.trackExpiry, maintainStock: o.maintainStock,
    godownId: o.godownId, godownName: o.godownName, qty, freeQty: 0, unitId: o.unitId, unitSymbol: o.unitSymbol, decimals: o.decimals,
    factor: +o.factor || 1, rate: +o.rate || 0, rateIncludesGst: !!o.rateIncludesGst, discountPct: +o.discountPct || 0, gstRate: o.gstRate,
    taxable: value, amount: value, serials: [], batchNo: o.batchNo, expiryDate: o.expiryDate,
    sourceItemId: o.voucherItemId, sourceId: o.billId, sourceNo: o.billNo, sourceType: KIND_INVOICE, openQty: qty,
  };
}

/** The quantity coming back on an invoice line is not more than what is left to return. */
export function overReturnable(i: SalesItem, all: SalesItem[]): boolean {
  if (!i.sourceItemId || i.openQty == null) return false;
  const taken = all.filter(x => x.sourceItemId === i.sourceItemId).reduce((s, x) => s + (+x.qty || 0), 0);
  return taken > +i.openQty + 1e-9;
}

/** What stops a save, checked on screen (the server checks again); null = fine. */
export function returnProblem(p: SalesReturn, today: string): string | null {
  if (!p.voucherDate) return 'Enter the date.';
  if (p.voucherDate.slice(0, 10) > today) return 'A sales return cannot be on a future date.';
  if (!p.partyLedgerId) return 'Choose the customer.';
  if (!p.noteReason || !REASONS.includes(+p.noteReason)) return 'Choose the reason for the return.';
  if (p.partyRefDate && !(p.partyRefNo ?? '').trim()) return "Type the customer's debit note number with its date.";
  if (p.partyRefDate && p.partyRefDate.slice(0, 10) > p.voucherDate.slice(0, 10)) return "The customer's debit note date cannot be after the return date.";
  const used = p.items.filter(purchaseItemUsed);
  if (!used.length) return 'Add at least one item.';
  if (used.length > MAX_PURCHASE_LINES) return `A sales return has at most ${MAX_PURCHASE_LINES} lines.`;
  const seen = new Set<string>();
  for (const [n, i] of used.entries()) {
    if (!i.itemId) return `Line ${n + 1}: choose an item.`;
    if (!(+i.qty > 0)) return `Type the quantity of ${i.itemName || 'line ' + (n + 1)}.`;
    if (!fromInvoice(i) && !(+i.rate > 0)) return `Type the rate of ${i.itemName} (above 0).`;
    if (+i.discountPct < 0 || +i.discountPct > 100) return `The discount of ${i.itemName} is 0 to 100%.`;
    const rate = i.sourceItemId ? null : rateProblem(i, n);
    if (rate) return rate;
    if (overReturnable(i, used))
      return `Line ${n + 1} returns ${qtyText(+i.qty)} ${i.unitSymbol ?? ''} of ${i.itemName} but ${i.sourceNo} has only ${qtyText(+i.openQty!)} ${i.unitSymbol ?? ''} left to return.`;
    if (i.maintainStock === false) continue;
    if (i.trackBatch && !(i.batchNo ?? '').trim()) return `Type the batch number of ${i.itemName}.`;
    if (i.trackSerial) {
      const need = baseQty(i);
      if (i.serials.length !== need)
        return fromInvoice(i) ? `Tick one serial number for each piece of ${i.itemName} (${i.serials.length} of ${qtyText(need)}).`
          : `Type one serial number for each piece of ${i.itemName} (${i.serials.length} of ${qtyText(need)}).`;
      for (const s of i.serials) {
        const k = s.trim().toUpperCase();
        if (seen.has(k)) return `Serial number ${s} is ticked twice.`;
        seen.add(k);
      }
    }
  }
  return null;
}

/** The body of the save and of compute: the used lines only; no charges, no money received, no due date. */
export function returnToSave(p: SalesReturn): SalesReturn {
  return {
    ...p,
    postings: undefined, hsn: undefined, returns: undefined, dueDate: null, charges: [], receivedAmount: 0, receivedLedgerId: null,
    receivedInstrument: null, receivedRef: null, salesmanId: null, shipToAddressId: null,
    partyRefNo: (p.partyRefNo ?? '').trim() || null, partyRefDate: p.partyRefDate || null,
    items: p.items.filter(purchaseItemUsed).map(i => ({
      ...i, qty: +i.qty || 0, freeQty: 0, rate: +i.rate || 0, discountPct: +i.discountPct || 0, rateIncludesGst: !!i.rateIncludesGst,
      batchNo: i.trackBatch ? (i.batchNo ?? '').trim() || null : null, expiryDate: null,
      serials: i.trackSerial ? i.serials.map(s => s.trim()).filter(Boolean) : [],
    })),
    allocations: p.allocations == null ? null : p.allocations.filter(a => a.allocType === 1 && +a.amount > 0).map(a => ({ ...a, amount: round2(+a.amount) })),
  };
}

interface Snap {
  voucherNo?: string; voucherDate?: string; customer?: string; reason?: string; debitNoteNo?: string; debitNoteDate?: string; salesLedger?: string;
  placeOfSupply?: string; reference?: string; narration?: string; amount?: number;
  items?: { lineNum: number; item: string; from?: string; qty: number; unit: string; rate: number; discountPct?: number; gstRate?: number; godown?: string; batch?: string; amount: number }[];
}
function parse(s: string | null | undefined): Snap { try { return s ? JSON.parse(s) as Snap : {}; } catch { return {}; } }
function itemText(i: NonNullable<Snap['items']>[number]): string {
  return `${i.item}${i.from ? ' · ' + i.from : ' · typed'} · ${qtyText(i.qty)} ${i.unit} × ${money(i.rate)}`
    + `${i.discountPct ? ' less ' + i.discountPct + '%' : ''}${i.gstRate != null ? ' · ' + i.gstRate + '%' : ''} = ${money(i.amount)}${i.godown ? ' · ' + i.godown : ''}${i.batch ? ' · batch ' + i.batch : ''}`;
}

/** The return's history: what changed in each version; a cancel shows its reason. */
export function returnHistory(rows: VoucherAuditDto[]): { items: FinanceAuditDto[]; changes: Map<number, { field: string; old: string; new: string }[]> } {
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
      add('Reason', p.reason, s.reason);
      add('Debit note no', p.debitNoteNo, s.debitNoteNo);
      add('Debit note date', d(p.debitNoteDate), d(s.debitNoteDate));
      add('Sales ledger', p.salesLedger, s.salesLedger);
      add('Return amount', p.amount != null ? money(+p.amount) : null, s.amount != null ? money(+s.amount) : null);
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
