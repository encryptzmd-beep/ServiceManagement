import { rateProblem } from '../finance-shell-component/gst-rate';
import { FinanceAuditDto, OpenBillDto, VoucherAuditDto } from '../../Models/FinanceModels';
import { PurchaseItem } from '../../Models/PurchaseModels';
import { PurchaseReturn, ReturnAllocation, ReturnableLine } from '../../Models/PurchaseReturnModels';
import { money } from '../finance-ledgers-component/finance-masters';
import { dmy, round2 } from '../finance-vouchers-component/voucher-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import { MAX_PURCHASE_LINES, baseQty, lineValue, purchaseItemUsed } from '../finance-purchase-component/purchase-rules';

export const KIND_BILL = 2;
export const REASONS = [1, 4, 6, 5];

/** A line that goes back on a bill line: it keeps that line's item, unit, rate, discount and GST rate. */
export function fromBill(i: PurchaseItem): boolean { return !!i.sourceItemId; }

/** A bill line picked (Alt+O): all that can still go back, at the bill's rate, from the bill line's godown and batch. */
export function lineFromReturnable(o: ReturnableLine): PurchaseItem {
  const qty = +o.returnable || 0;
  return {
    voucherItemId: 0, itemId: o.itemId, itemName: o.itemName, itemCode: o.itemCode, itemKind: o.itemKind, hsnCode: o.hsnCode,
    trackBatch: o.trackBatch, trackSerial: o.trackSerial, trackExpiry: o.trackExpiry, maintainStock: o.maintainStock,
    godownId: o.godownId, godownName: o.godownName, qty, freeQty: 0, unitId: o.unitId, unitSymbol: o.unitSymbol, decimals: o.decimals,
    factor: +o.factor || 1, rate: +o.rate || 0, discountPct: +o.discountPct || 0, gstRate: o.gstRate,
    taxable: lineValue(qty, o.rate, o.discountPct), amount: lineValue(qty, o.rate, o.discountPct), serials: [],
    batchNo: o.batchNo, expiryDate: o.expiryDate, sourceItemId: o.voucherItemId, sourceId: o.billId, sourceNo: o.billNo, sourceType: KIND_BILL, openQty: qty,
  };
}

/** The quantity sent back on a bill line is not more than what is left to return. */
export function overReturnable(i: PurchaseItem, all: PurchaseItem[]): boolean {
  if (!i.sourceItemId || i.openQty == null) return false;
  const taken = all.filter(x => x.sourceItemId === i.sourceItemId).reduce((s, x) => s + (+x.qty || 0), 0);
  return taken > +i.openQty + 1e-9;
}

/** What stops a save, checked on screen (the server checks again); null = fine. */
export function returnProblem(p: PurchaseReturn, today: string): string | null {
  if (!p.voucherDate) return 'Enter the date.';
  if (p.voucherDate.slice(0, 10) > today) return 'A purchase return cannot be on a future date.';
  if (!p.partyLedgerId) return 'Choose the supplier.';
  if (!p.noteReason || !REASONS.includes(+p.noteReason)) return 'Choose the reason for the return.';
  if (p.partyRefDate && !(p.partyRefNo ?? '').trim()) return "Type the supplier's credit note number with its date.";
  if (p.partyRefDate && p.partyRefDate.slice(0, 10) > p.voucherDate.slice(0, 10)) return "The supplier's credit note date cannot be after the return date.";
  const used = p.items.filter(purchaseItemUsed);
  if (!used.length) return 'Add at least one item.';
  if (used.length > MAX_PURCHASE_LINES) return `A purchase return has at most ${MAX_PURCHASE_LINES} lines.`;
  const seen = new Set<string>();
  for (const [n, i] of used.entries()) {
    if (!i.itemId) return `Line ${n + 1}: choose an item.`;
    if (!(+i.qty > 0)) return `Type the quantity of ${i.itemName || 'line ' + (n + 1)}.`;
    if (!fromBill(i) && !(+i.rate > 0)) return `Type the rate of ${i.itemName} (above 0).`;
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
        return fromBill(i) ? `Tick one serial number for each piece of ${i.itemName} (${i.serials.length} of ${qtyText(need)}).`
          : `Type one serial number for each piece of ${i.itemName} (${i.serials.length} of ${qtyText(need)}).`;
      for (const s of i.serials) {
        const k = s.trim().toUpperCase();
        if (seen.has(k)) return `Serial number ${s} is picked twice.`;
        seen.add(k);
      }
    }
  }
  return null;
}

/** The body of the save and of compute: the used lines only; no charges, no free quantity, no due date. */
export function returnToSave(p: PurchaseReturn): PurchaseReturn {
  return {
    ...p,
    postings: undefined, hsn: undefined, returns: undefined, dueDate: null, charges: [],
    partyRefNo: (p.partyRefNo ?? '').trim() || null, partyRefDate: p.partyRefDate || null,
    items: p.items.filter(purchaseItemUsed).map(i => ({
      ...i, qty: +i.qty || 0, freeQty: 0, rate: +i.rate || 0, discountPct: +i.discountPct || 0,
      batchNo: i.trackBatch ? (i.batchNo ?? '').trim() || null : null, expiryDate: i.trackBatch && i.trackExpiry ? i.expiryDate || null : null,
      serials: i.trackSerial ? i.serials.map(s => s.trim()).filter(Boolean) : [],
    })),
    allocations: p.allocations == null ? null : p.allocations.filter(a => a.allocType === 1 && +a.amount > 0).map(a => ({ ...a, amount: round2(+a.amount) })),
  };
}

/** The supplier's open bill a bill line's return comes off (its New ref, by the bill's number). */
export function billOf(bills: OpenBillDto[], voucherNo: string | null | undefined): OpenBillDto | null {
  return voucherNo ? bills.find(b => b.source === 'V' && b.refKind === 2 && b.voucherNo === voucherNo) ?? null : null;
}

/**
 * What the save does on its own (no Alt+B): each bill is taken off by its own lines, up to its pending; what is left (charges, round off)
 * goes on the bills in line order, the rest On account. As fin.sp_PurchaseReturn_Save and fin.sp_SalesReturn_Save work it out.
 */
export function autoAllocations(items: PurchaseItem[], bills: OpenBillDto[], total: number): ReturnAllocation[] {
  let left = round2(total);
  const out: ReturnAllocation[] = [];
  const nos = [...new Set(items.filter(i => purchaseItemUsed(i) && i.sourceNo).map(i => i.sourceNo!))];
  const mine = nos.map(no => ({ no, bill: billOf(bills, no), take: 0 })).filter(x => x.bill && +x.bill.pending > 0);
  for (const m of mine)
    m.take = Math.max(0, round2(Math.min(+m.bill!.pending, items.filter(i => purchaseItemUsed(i) && i.sourceNo === m.no).reduce((n, i) => n + (+i.amount || 0), 0))));
  // a round off or a minus charge can make the return less than its lines: the biggest gives way
  for (let over = round2(mine.reduce((n, m) => n + m.take, 0) - left); over > 0;) {
    const big = mine.reduce((a, b) => (b.take > a.take ? b : a));
    const cut = Math.min(big.take, over);
    big.take = round2(big.take - cut);
    over = round2(over - cut);
  }
  left = round2(left - mine.reduce((n, m) => n + m.take, 0));
  for (const m of mine) {
    const more = round2(Math.min(left, +m.bill!.pending - m.take));
    if (more > 0) { m.take = round2(m.take + more); left = round2(left - more); }
    if (m.take > 0) out.push({ allocType: 1, againstAllocationId: m.bill!.allocationId ?? null, refNo: m.bill!.refNo ?? null, billVoucherNo: m.bill!.voucherNo ?? null, amount: m.take });
  }
  if (left > 0) out.push({ allocType: 4, amount: left });
  return out;
}

/** The bills chosen by hand plus what is left On account. */
export function withOnAccount(chosen: ReturnAllocation[], total: number): ReturnAllocation[] {
  const used = chosen.filter(a => a.allocType === 1 && +a.amount > 0);
  const left = round2(total - used.reduce((s, a) => s + (+a.amount || 0), 0));
  return left > 0 ? [...used, { allocType: 4, amount: left }] : used;
}

/** A problem with the bills chosen by hand (Alt+B); null = fine. */
export function allocationProblem(chosen: ReturnAllocation[], bills: OpenBillDto[], total: number): string | null {
  let sum = 0;
  for (const a of chosen.filter(x => x.allocType === 1 && +x.amount)) {
    if (+a.amount < 0) return 'The amount taken off a bill cannot be below 0.';
    const b = bills.find(x => (a.againstAllocationId && x.allocationId === a.againstAllocationId) || (a.openingBillId && x.openingBillId === a.openingBillId));
    if (b && +a.amount > +b.pending + 0.005) return `Bill ${b.refNo ?? b.voucherNo} has only ${money(+b.pending)} pending.`;
    sum += +a.amount;
  }
  if (round2(sum) > round2(total) + 0.005) return `The bills take ${money(sum)}: more than the return (${money(total)}).`;
  return null;
}

interface Snap {
  voucherNo?: string; voucherDate?: string; supplier?: string; reason?: string; creditNoteNo?: string; creditNoteDate?: string; purchaseLedger?: string;
  placeOfSupply?: string; reverseCharge?: boolean; reference?: string; narration?: string; amount?: number;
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
      add('Supplier', p.supplier, s.supplier);
      add('Reason', p.reason, s.reason);
      add('Credit note no', p.creditNoteNo, s.creditNoteNo);
      add('Credit note date', d(p.creditNoteDate), d(s.creditNoteDate));
      add('Purchase ledger', p.purchaseLedger, s.purchaseLedger);
      add('Reverse charge', p.reverseCharge ? 'Yes' : prev ? 'No' : null, s.reverseCharge ? 'Yes' : 'No');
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
