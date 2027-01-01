import { FinanceAuditDto, VoucherAuditDto } from '../../Models/FinanceModels';
import { SalesInvoice, SalesInvoiceComputed, SalesItem, SalesItemInfo } from '../../Models/SalesInvoiceModels';
import { DcOpenLine } from '../../Models/DeliveryNoteModels';
import { money } from '../finance-ledgers-component/finance-masters';
import { dmy, round2 } from '../finance-vouchers-component/voucher-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import { rateProblem, takeRates } from '../finance-shell-component/gst-rate';
import { lineValue } from '../finance-purchase-component/purchase-rules';

export const MAX_SALES_LINES = 200;
export const MAX_SALES_CHARGES = 20;

export function blankSalesItem(): SalesItem {
  return { voucherItemId: 0, itemId: 0, itemName: '', godownId: null, qty: 0, freeQty: 0, unitId: 0, factor: 1, rate: 0, discountPct: 0, taxable: 0, amount: 0, serials: [], sourceItemId: null, rateIncludesGst: null };
}
export function salesItemUsed(i: SalesItem): boolean { return i.itemId > 0 || (+i.qty || 0) !== 0; }

/** Base units the line takes out of stock. */
export function salesBase(i: SalesItem): number { return (+i.qty || 0) * (+i.factor || 1); }

/** A line picked from a delivery note line (Alt+O): what is left on it, at the DC's godown, unit, batch and rate (with GST in it when the DC says so); its serial
 *  numbers ticked when all that is left is taken. */
export function lineFromDc(o: DcOpenLine): SalesItem {
  const qty = +o.openQty || 0;
  const i: SalesItem = {
    voucherItemId: 0, itemId: o.itemId, itemName: o.itemName, itemCode: o.itemCode, itemKind: o.itemKind, hsnCode: o.hsnCode,
    trackBatch: o.trackBatch, trackSerial: o.trackSerial, trackExpiry: o.trackExpiry, maintainStock: o.maintainStock,
    godownId: o.godownId, godownName: o.godownName, qty, freeQty: 0, unitId: o.unitId, unitSymbol: o.unitSymbol, decimals: o.decimals, factor: +o.factor || 1,
    rate: +o.rate || 0, discountPct: +o.discountPct || 0, taxable: 0, amount: 0, batchNo: o.batchNo, expiryDate: null,
    serials: o.trackSerial && o.serials.length === qty * (+o.factor || 1) ? [...o.serials] : [],
    sourceItemId: o.voucherItemId, sourceId: o.sourceId, sourceNo: o.sourceNo, sourceType: 11, openQty: qty, sourceStockOut: o.stockOut, rateIncludesGst: !!o.rateIncludesGst,
  };
  i.taxable = i.amount = lineValue(i.qty, i.rate, i.discountPct);
  return i;
}

/** A line of goods that keeps stock (it takes a godown, a batch, serial numbers). */
export function keepsStock(i: SalesItem): boolean { return (i.itemKind ?? 1) === 1 && i.maintainStock !== false; }

/** The server's figures on the lines (by position: the used lines in order). */
export function applySalesComputed(items: SalesItem[], c: SalesInvoiceComputed | null): void {
  const used = items.filter(salesItemUsed);
  used.forEach((i, n) => {
    const s = c?.items?.[n];
    if (s && s.itemId === i.itemId) {
      i.chargeShare = +(s.chargeShare ?? 0); i.taxable = +s.taxable; i.gstRate = s.gstRate ?? null; takeRates(i, s);
      i.cgst = +(s.cgst ?? 0); i.sgst = +(s.sgst ?? 0); i.igst = +(s.igst ?? 0); i.cess = +(s.cess ?? 0); i.amount = +s.amount;
    } else {
      i.chargeShare = 0; i.taxable = i.amount = lineValue(i.qty, i.rate, i.discountPct); i.gstRate = null; i.cgst = i.sgst = i.igst = i.cess = 0;
    }
  });
}

/** The rate a line takes when its item is picked: the price list or sale rate per base unit, times the unit's factor. */
export function rateOf(info: SalesItemInfo | null | undefined, factor: number): number {
  const r = +(info?.rate ?? 0);
  return r > 0 ? round2(r * (+factor || 1)) : 0;
}

/** Base units in stock of a batch at a godown (null godown = the invoice's). */
export function batchQty(info: SalesItemInfo | null | undefined, godownId: number | null, batchNo: string | null | undefined): number | null {
  if (!info || !godownId) return null;
  const b = info.batches.find(x => x.godownId === godownId && (x.batchNo ?? '') === (batchNo ?? ''));
  return b ? +b.qty : 0;
}

/** The serial numbers in stock at the line's godown. */
export function serialsAt(info: SalesItemInfo | null | undefined, godownId: number | null): string[] {
  return (info?.serials ?? []).filter(s => s.godownId === godownId).map(s => s.serialNo);
}

/** What stops a save, checked on screen (the server checks again); null = fine. */
export function salesProblem(p: SalesInvoice, today: string, total: number): string | null {
  if (!p.voucherDate) return 'Enter the date.';
  if (p.voucherDate.slice(0, 10) > today) return 'An invoice cannot be on a future date.';
  if (!p.partyLedgerId) return 'Choose the customer.';
  if (p.partyRefDate && p.partyRefDate.slice(0, 10) > p.voucherDate.slice(0, 10)) return "The customer's order date cannot be after the invoice date.";
  if (p.dueDate && p.dueDate.slice(0, 10) < p.voucherDate.slice(0, 10)) return 'The due date is before the invoice date.';
  const used = p.items.filter(salesItemUsed);
  if (!used.length) return 'Add at least one item.';
  if (used.length > MAX_SALES_LINES) return `An invoice has at most ${MAX_SALES_LINES} lines.`;
  const seen = new Set<string>();
  for (const [n, i] of used.entries()) {
    if (!i.itemId) return `Line ${n + 1}: choose an item.`;
    if (!(+i.qty > 0)) return `Type the quantity of ${i.itemName || 'line ' + (n + 1)}.`;
    if (!(+i.rate > 0)) return `Line ${n + 1} rate 0.00: type the selling rate of ${i.itemName}.`;
    const rate = rateProblem(i, n);
    if (rate) return rate;
    if (+i.discountPct < 0 || +i.discountPct > 100) return `The discount of ${i.itemName} is 0 to 100%.`;
    if (i.sourceItemId && i.openQty != null && +i.qty > +i.openQty + 1e-9) return `${i.itemName}: ${qtyText(+i.qty)} is more than is left on ${i.sourceNo} (${qtyText(+i.openQty)}).`;
    if (!keepsStock(i)) continue;
    if (i.trackBatch && !(i.batchNo ?? '').trim()) return `Choose the batch of ${i.itemName}.`;
    if (i.trackSerial) {
      const need = salesBase(i);
      if (i.serials.length !== need) return `Tick one serial number for each piece of ${i.itemName} (${i.serials.length} of ${qtyText(need)}).`;
      for (const s of i.serials) {
        const k = s.trim().toUpperCase();
        if (seen.has(k)) return `Serial number ${s} is ticked twice.`;
        seen.add(k);
      }
    }
  }
  for (const [n, c] of p.charges.entries()) {
    if (!c.ledgerId) return `Charge ${n + 1}: choose a ledger.`;
    if (!(+c.amount > 0)) return `Charge ${n + 1}: type an amount above 0.`;
  }
  if (p.charges.length > MAX_SALES_CHARGES) return `An invoice has at most ${MAX_SALES_CHARGES} charges.`;
  const recd = +(p.receivedAmount || 0);
  if (recd < 0) return 'Received now cannot be below 0.';
  if (recd > 0 && !p.receivedLedgerId) return 'Received now: choose the cash or bank ledger it went into.';
  if (recd > 0 && total > 0 && recd > round2(total)) return `Received now (${money(recd)}) is more than the invoice amount (${money(total)}).`;
  return null;
}

/** The body of the save and of compute: the used lines only. */
export function salesToSave(p: SalesInvoice): SalesInvoice {
  const recd = round2(+(p.receivedAmount || 0));
  return {
    ...p,
    postings: undefined, hsn: undefined,
    receivedAmount: recd,
    receivedLedgerId: recd > 0 ? p.receivedLedgerId ?? null : null,
    receivedInstrument: recd > 0 ? p.receivedInstrument ?? null : null,
    receivedRef: recd > 0 ? (p.receivedRef ?? '').trim() || null : null,
    items: p.items.filter(salesItemUsed).map(i => ({
      ...i, qty: +i.qty || 0, freeQty: 0, rate: +i.rate || 0, discountPct: +i.discountPct || 0,
      batchNo: i.trackBatch && keepsStock(i) ? (i.batchNo ?? '').trim() || null : null, expiryDate: null,
      serials: i.trackSerial && keepsStock(i) ? i.serials.map(s => s.trim()).filter(Boolean) : [],
    })),
    charges: p.charges.filter(c => c.ledgerId || +c.amount).map(c => ({ ...c, amount: round2(+c.amount || 0), addToCost: false })),
  };
}

/** Paid, part paid or to receive, from what is left of the bill. */
export function payState(amount: number, toReceive: number | null | undefined): 'paid' | 'part' | 'open' | null {
  if (toReceive === null || toReceive === undefined) return null;
  if (+toReceive <= 0) return 'paid';
  return +toReceive < +amount ? 'part' : 'open';
}

interface Snap {
  voucherNo?: string; voucherDate?: string; customer?: string; orderNo?: string; orderDate?: string; dueDate?: string; salesLedger?: string; salesman?: string; project?: string;
  shipTo?: string; placeOfSupply?: string; reference?: string; narration?: string; amount?: number; reason?: string;
  received?: { receipt?: string; amount?: number; ledger?: string };
  items?: { lineNum: number; item: string; qty: number; unit: string; rate: number; inclGst?: boolean; discountPct?: number; gstRate?: number; godown?: string; batch?: string; amount: number }[];
  charges?: { lineNum: number; ledger: string; amount: number }[];
}
function parse(s: string | null | undefined): Snap {
  try {
    const o = s ? JSON.parse(s) as Snap : {};
    // early snapshots kept the money received as text
    if (typeof o.received === 'string') o.received = JSON.parse(o.received);
    return o;
  } catch { return {}; }
}
function itemText(i: NonNullable<Snap['items']>[number]): string {
  return `${i.item} · ${qtyText(i.qty)} ${i.unit} × ${money(i.rate)}${i.inclGst ? ' incl. GST' : ''}`
    + `${i.discountPct ? ' less ' + i.discountPct + '%' : ''}${i.gstRate != null ? ' · ' + i.gstRate + '%' : ''} = ${money(i.amount)}${i.godown ? ' · ' + i.godown : ''}${i.batch ? ' · batch ' + i.batch : ''}`;
}

/** The invoice's history: what changed in each version; a cancel shows its reason. */
export function salesHistory(rows: VoucherAuditDto[]): { items: FinanceAuditDto[]; changes: Map<number, { field: string; old: string; new: string }[]> } {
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
      const recd = (x?: Snap['received']) => x?.amount ? `${money(+x.amount)} · ${x.ledger ?? ''} · ${x.receipt ?? ''}` : null;
      add('Number', p.voucherNo, s.voucherNo);
      add('Date', d(p.voucherDate), d(s.voucherDate));
      add('Customer', p.customer, s.customer);
      add('Order no', p.orderNo, s.orderNo);
      add('Due date', d(p.dueDate), d(s.dueDate));
      add('Sales ledger', p.salesLedger, s.salesLedger);
      add('Salesman', p.salesman, s.salesman);
      if (p.project || s.project) add('Project', p.project, s.project);
      add('Ship to', p.shipTo, s.shipTo);
      add('Invoice amount', p.amount != null ? money(+p.amount) : null, s.amount != null ? money(+s.amount) : null);
      add('Received now', recd(p.received), recd(s.received));
      const n = Math.max(p.items?.length ?? 0, s.items?.length ?? 0);
      for (let k = 0; k < n; k++) {
        const o = p.items?.[k], c = s.items?.[k];
        const ot = o ? itemText(o) : '—', ct = c ? itemText(c) : '—';
        if (r.action === 'C' || ot !== ct) list.push({ field: `Line ${k + 1}`, old: ot, new: ct });
      }
      const m = Math.max(p.charges?.length ?? 0, s.charges?.length ?? 0);
      for (let k = 0; k < m; k++) {
        const o = p.charges?.[k], c = s.charges?.[k];
        const t = (x?: { ledger: string; amount: number }) => x ? `${x.ledger} ${money(+x.amount)}` : '—';
        if (r.action === 'C' || t(o) !== t(c)) list.push({ field: `Charge ${k + 1}`, old: t(o), new: t(c) });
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

/** The UPI pay link a QR carries (NPCI upi://pay): payee, name, amount to pay and the invoice number as the note. */
export function upiPayLink(upiId: string, upiName: string | null | undefined, amount: number, invoiceNo: string | null | undefined): string {
  const q = [['pa', upiId.trim()], ['pn', (upiName ?? '').trim()], ['am', (Math.round(amount * 100) / 100).toFixed(2)], ['cu', 'INR'], ['tn', (invoiceNo ?? '').trim()]]
    .filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return `upi://pay?${q}`;
}
