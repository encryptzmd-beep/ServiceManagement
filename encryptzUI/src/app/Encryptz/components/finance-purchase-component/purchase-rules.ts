import { FinanceAuditDto, VoucherAuditDto } from '../../Models/FinanceModels';
import { Purchase, PurchaseComputed, PurchaseItem, PurchaseOpenLine } from '../../Models/PurchaseModels';
import { money } from '../finance-ledgers-component/finance-masters';
import { dmy, round2 } from '../finance-vouchers-component/voucher-rules';
import { rateProblem, takeRates } from '../finance-shell-component/gst-rate';
import { qtyText } from '../finance-orders-component/order-rules';

export const MAX_PURCHASE_LINES = 200;
export const MAX_CHARGES = 20;
export const KIND_GRV = 12, KIND_ORDER = 10;

export function blankPurchaseItem(): PurchaseItem {
  return { voucherItemId: 0, itemId: 0, itemName: '', godownId: null, qty: 0, freeQty: 0, unitId: 0, factor: 1, rate: 0, discountPct: 0, taxable: 0, amount: 0, serials: [], sourceItemId: null };
}
export function purchaseItemUsed(i: PurchaseItem): boolean { return i.itemId > 0 || (+i.qty || 0) !== 0; }

/** Qty × rate less the discount, as the server's GST engine works it out (gross to the paisa, then the discount). */
export function lineValue(qty: number, rate: number, discountPct: number): number {
  const gross = round2((+qty || 0) * (+rate || 0));
  return round2(gross - round2(gross * (+discountPct || 0) / 100));
}

/** Base units the line brings into stock (billed + free). */
export function baseQty(i: PurchaseItem): number { return ((+i.qty || 0) + (+i.freeQty || 0)) * (+i.factor || 1); }

/** A line from a GRV: the stock came in there; its godown, unit, batch and serial numbers stay the GRV's. */
export function fromGrv(i: PurchaseItem): boolean { return i.sourceType === KIND_GRV; }

/** A line picked from an open GRV or order line: the open quantity at its rate and discount. */
export function lineFromOpen(o: PurchaseOpenLine): PurchaseItem {
  const qty = +o.openQty || 0;
  return {
    voucherItemId: 0, itemId: o.itemId, itemName: o.itemName, itemCode: o.itemCode, itemKind: o.itemKind, hsnCode: o.hsnCode,
    trackBatch: o.trackBatch, trackSerial: o.trackSerial, trackExpiry: o.trackExpiry, maintainStock: o.maintainStock,
    godownId: o.kind === KIND_GRV ? o.godownId : null, godownName: o.kind === KIND_GRV ? o.godownName : null,
    qty, freeQty: 0, unitId: o.unitId, unitSymbol: o.unitSymbol, decimals: o.decimals, factor: +o.factor || 1, rate: +o.rate || 0, discountPct: +o.discountPct || 0,
    taxable: lineValue(qty, o.rate, o.discountPct), amount: lineValue(qty, o.rate, o.discountPct), serials: [],
    batchNo: o.kind === KIND_GRV ? o.batchNo : null, expiryDate: o.kind === KIND_GRV ? o.expiryDate : null,
    sourceItemId: o.voucherItemId, sourceId: o.voucherId, sourceNo: o.voucherNo, sourceType: o.kind, openQty: qty,
  };
}

/** The quantity taken from a source line is not more than open (GRV: billed + free; order: billed). */
export function overOpen(i: PurchaseItem, all: PurchaseItem[]): boolean {
  if (!i.sourceItemId || i.openQty == null) return false;
  const taken = all.filter(x => x.sourceItemId === i.sourceItemId).reduce((s, x) => s + (+x.qty || 0) + (fromGrv(x) ? (+x.freeQty || 0) : 0), 0);
  return taken > +i.openQty + 1e-9;
}

/** The server's figures on the lines (by position: the used lines in order). */
export function applyComputed(items: PurchaseItem[], c: PurchaseComputed | null): void {
  const used = items.filter(purchaseItemUsed);
  used.forEach((i, n) => {
    const s = c?.items?.[n];
    if (s && s.itemId === i.itemId) {
      i.chargeShare = +(s.chargeShare ?? 0); i.taxable = +s.taxable; i.gstRate = s.gstRate ?? null; takeRates(i, s);
      i.cgst = +(s.cgst ?? 0); i.sgst = +(s.sgst ?? 0); i.igst = +(s.igst ?? 0); i.cess = +(s.cess ?? 0); i.amount = +s.amount; i.stockValue = s.stockValue ?? null;
    } else {
      i.chargeShare = 0; i.taxable = i.amount = lineValue(i.qty, i.rate, i.discountPct); i.gstRate = null; i.cgst = i.sgst = i.igst = i.cess = 0;
    }
  });
}

/** The tax of a line as one figure (CGST + SGST, or IGST, plus cess). */
export function lineTax(i: PurchaseItem): number { return round2((+(i.cgst ?? 0)) + (+(i.sgst ?? 0)) + (+(i.igst ?? 0)) + (+(i.cess ?? 0))); }

/** What stops a save, checked on screen (the server checks again); null = fine. */
export function purchaseProblem(p: Purchase, today: string): string | null {
  if (!p.voucherDate) return 'Enter the date.';
  if (p.voucherDate.slice(0, 10) > today) return 'A purchase cannot be on a future date.';
  if (!p.partyLedgerId) return 'Choose the supplier.';
  if (!(p.partyRefNo ?? '').trim() || !p.partyRefDate) return "Type the supplier's bill number and date.";
  if (p.partyRefDate.slice(0, 10) > p.voucherDate.slice(0, 10)) return 'The bill date cannot be after the voucher date.';
  if (p.dueDate && p.dueDate.slice(0, 10) < p.partyRefDate.slice(0, 10)) return 'The due date is before the bill date.';
  const used = p.items.filter(purchaseItemUsed);
  if (!used.length) return 'Add at least one item.';
  if (used.length > MAX_PURCHASE_LINES) return `A purchase has at most ${MAX_PURCHASE_LINES} lines.`;
  const seen = new Set<string>();
  for (const [n, i] of used.entries()) {
    if (!i.itemId) return `Line ${n + 1}: choose an item.`;
    if (!(+i.qty > 0)) return `Type the quantity of ${i.itemName || 'line ' + (n + 1)}.`;
    if (+i.freeQty < 0) return `The free quantity of ${i.itemName} cannot be below 0.`;
    if (+i.rate < 0 || +i.discountPct < 0 || +i.discountPct > 100) return `The rate of ${i.itemName} is 0 or more, the discount 0 to 100%.`;
    const rate = rateProblem(i, n);
    if (rate) return rate;
    if (overOpen(i, used)) return fromGrv(i)
      ? `Line ${n + 1} bills ${qtyText(+i.qty + (+i.freeQty || 0))} of ${i.itemName} but ${i.sourceNo} has only ${qtyText(+i.openQty!)} not billed.`
      : `Billed ${qtyText(+i.qty)} of ${i.itemName} is more than pending on ${i.sourceNo} (${qtyText(+i.openQty!)}). Take the extra on a line without the order.`;
    if (fromGrv(i)) continue;
    if (i.trackBatch && i.maintainStock !== false && !(i.batchNo ?? '').trim()) return `Type the batch number of ${i.itemName}.`;
    if (i.trackSerial && i.maintainStock !== false) {
      const need = baseQty(i);
      if (i.serials.length !== need) return `Type one serial number for each piece of ${i.itemName} (${i.serials.length} of ${qtyText(need)}).`;
      for (const s of i.serials) {
        const k = s.trim().toUpperCase();
        if (seen.has(k)) return `Serial number ${s} is typed twice.`;
        seen.add(k);
      }
    }
  }
  for (const [n, c] of p.charges.entries()) {
    if (!c.ledgerId) return `Charge ${n + 1}: choose a ledger.`;
    if (!(+c.amount > 0)) return `Charge ${n + 1}: type an amount above 0.`;
  }
  if (p.charges.length > MAX_CHARGES) return `A purchase has at most ${MAX_CHARGES} charges.`;
  return null;
}

/** The body of the save and of compute: the used lines only. */
export function purchaseToSave(p: Purchase): Purchase {
  return {
    ...p,
    postings: undefined, hsn: undefined,
    items: p.items.filter(purchaseItemUsed).map(i => ({
      ...i, qty: +i.qty || 0, freeQty: +i.freeQty || 0, rate: +i.rate || 0, discountPct: +i.discountPct || 0,
      batchNo: i.trackBatch ? (i.batchNo ?? '').trim() || null : null, expiryDate: i.trackBatch && i.trackExpiry ? i.expiryDate || null : null,
      serials: i.trackSerial && !fromGrv(i) ? i.serials.map(s => s.trim()).filter(Boolean) : [],
    })),
    charges: p.charges.filter(c => c.ledgerId || +c.amount).map(c => ({ ...c, amount: round2(+c.amount || 0) })),
  };
}

/** The difference between the bill total the supplier printed and the voucher; null when none typed. */
export function billDifference(typed: number | null | undefined, total: number): number | null {
  if (typed === null || typed === undefined || (typed as unknown) === '' || isNaN(+typed)) return null;
  return round2(+typed - total);
}

interface Snap {
  voucherNo?: string; voucherDate?: string; supplier?: string; billNo?: string; billDate?: string; dueDate?: string; purchaseLedger?: string;
  placeOfSupply?: string; reverseCharge?: boolean; reference?: string; narration?: string; amount?: number; reason?: string; event?: string; project?: string;
  items?: { lineNum: number; item: string; from?: string; qty: number; free?: number; unit: string; rate: number; discountPct?: number; gstRate?: number; godown?: string; batch?: string; amount: number }[];
  charges?: { lineNum: number; ledger: string; amount: number; addToCost?: boolean }[];
}
function parse(s: string | null | undefined): Snap { try { return s ? JSON.parse(s) as Snap : {}; } catch { return {}; } }
function itemText(i: NonNullable<Snap['items']>[number]): string {
  return `${i.item}${i.from ? ' · ' + i.from : ''} · ${qtyText(i.qty)}${i.free ? ' + ' + qtyText(i.free) + ' free' : ''} ${i.unit} × ${money(i.rate)}`
    + `${i.discountPct ? ' less ' + i.discountPct + '%' : ''}${i.gstRate != null ? ' · ' + i.gstRate + '%' : ''} = ${money(i.amount)}${i.godown ? ' · ' + i.godown : ''}${i.batch ? ' · batch ' + i.batch : ''}`;
}

/** The bill's history: what changed in each version; a cancel shows its reason. */
export function purchaseHistory(rows: VoucherAuditDto[]): { items: FinanceAuditDto[]; changes: Map<number, { field: string; old: string; new: string }[]> } {
  const asc = [...rows].sort((a, b) => a.version - b.version);
  const changes = new Map<number, { field: string; old: string; new: string }[]>();
  let prev: Snap | null = null;
  const v = (x: unknown) => (x === null || x === undefined || x === '' ? '—' : String(x));
  for (const r of asc) {
    const s = parse(r.snapshot);
    const list: { field: string; old: string; new: string }[] = [];
    if (r.action === 'X') list.push({ field: 'Cancelled', old: '', new: v(s.reason) });
    // approved in Approvals: nothing of the bill changed
    else if (s.event) list.push({ field: s.event, old: '', new: s.reason ? v(s.reason) : '' });
    else {
      const p: Snap = prev ?? {};
      const add = (field: string, o: unknown, n: unknown) => { if (r.action === 'C' || v(o) !== v(n)) list.push({ field, old: v(o), new: v(n) }); };
      const d = (x?: string) => (x ? dmy(x) : null);
      add('Number', p.voucherNo, s.voucherNo);
      add('Date', d(p.voucherDate), d(s.voucherDate));
      add('Supplier', p.supplier, s.supplier);
      add('Bill no', p.billNo, s.billNo);
      add('Bill date', d(p.billDate), d(s.billDate));
      add('Due date', d(p.dueDate), d(s.dueDate));
      add('Purchase ledger', p.purchaseLedger, s.purchaseLedger);
      if (p.project || s.project) add('Project', p.project, s.project);
      add('Reverse charge', p.reverseCharge ? 'Yes' : prev ? 'No' : null, s.reverseCharge ? 'Yes' : 'No');
      add('Bill amount', p.amount != null ? money(+p.amount) : null, s.amount != null ? money(+s.amount) : null);
      const n = Math.max(p.items?.length ?? 0, s.items?.length ?? 0);
      for (let k = 0; k < n; k++) {
        const o = p.items?.[k], c = s.items?.[k];
        const ot = o ? itemText(o) : '—', ct = c ? itemText(c) : '—';
        if (r.action === 'C' || ot !== ct) list.push({ field: `Line ${k + 1}`, old: ot, new: ct });
      }
      const m = Math.max(p.charges?.length ?? 0, s.charges?.length ?? 0);
      for (let k = 0; k < m; k++) {
        const o = p.charges?.[k], c = s.charges?.[k];
        const t = (x?: { ledger: string; amount: number; addToCost?: boolean }) => x ? `${x.ledger} ${money(+x.amount)}${x.addToCost ? ' · added to the cost' : ''}` : '—';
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
