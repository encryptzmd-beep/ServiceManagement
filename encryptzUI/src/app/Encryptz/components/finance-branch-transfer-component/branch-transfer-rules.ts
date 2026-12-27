import { FinanceAuditDto, VoucherAuditDto } from '../../Models/FinanceModels';
import { BranchChoice, BranchPreviewLine, BranchReceipt, BranchReceiveLine, BranchTransfer, BranchTransferLine, BranchTransferPreview, BranchTransferRow } from '../../Models/BranchTransferModels';
import { GodownStockRow } from '../../Models/GodownTransferModels';
import { MoveLine, fromSaved as savedMove, fromStock as stockMove, mergeStock, parseQty, serialRows } from '../finance-godown-transfer-component/godown-transfer-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import { STATES } from '../finance-settings-component/finance-rules';
import { dmy, isLockedDay, lockedMessage } from '../finance-vouchers-component/voucher-rules';

/** Branch Transfer (page 43, approved mock docs/mockups/finance-branch-transfer.html). The server's BranchTransferRules and the procedures of ProjectDB 108 check the same. */

export const CANCELLED = 3, CHALLAN = 1, INVOICE = 2;
export const RECEIVED = 1, NOT_SENT = 2, LOST = 3, TAKEN_BACK = 4;
export type TransferState = 'way' | 'back' | 'done' | 'can';

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const round4 = (n: number): number => Math.round((n + Number.EPSILON) * 10000) / 10000;
const up = (s: string | null | undefined): string => (s ?? '').trim().toUpperCase();
const clean = (s: string | null | undefined): string | null => (s ?? '').trim() || null;

export const stateText = (code: string | null | undefined): string => code ? `${STATES[code] ?? ''} (${code})`.trim() : '';
export const documentName = (d: { document?: number; gstDocKind?: number | null }): string => d.document === INVOICE ? (d.gstDocKind === 2 ? 'Bill of supply' : 'Tax invoice') : 'Delivery challan';

/** What was not sent waits at the sender; the receiver has nothing more to do with it. */
export function stateOf(t: { status: number; onTheWay: number; toTakeBack: number }, sender: boolean): TransferState {
  return t.status === CANCELLED ? 'can' : sender && t.toTakeBack > 0 ? 'back' : t.onTheWay > 0 ? 'way' : 'done';
}
const NAMES: Record<TransferState, string> = { way: 'On the way', back: 'To take back', done: 'Received', can: 'Cancelled' };
export const stateName = (s: TransferState): string => NAMES[s];
export const stateClass = (s: TransferState): string => s === 'can' ? 'can' : s === 'done' ? 'done' : s === 'back' ? 'part' : 'open';
/** Under the status in the list: since when, or what waits. */
export function stateNote(r: BranchTransferRow, sender: boolean, today: string): string {
  const s = stateOf(r, sender);
  if (s === 'back') return `${qtyText(r.toTakeBack)} not sent`;
  if (s !== 'way') return '';
  const days = Math.round((Date.parse(today) - Date.parse(r.voucherDate.substring(0, 10))) / 86_400_000);
  const since = days <= 0 ? 'since today' : days === 1 ? 'since yesterday' : `${days} days`;
  return r.onTheWay < r.qty ? `${qtyText(r.onTheWay)} of ${qtyText(r.qty)}, ${since}` : since;
}
export const rowItems = (r: BranchTransferRow): string => (r.firstItem ?? '') + (r.lines > 1 ? ` + ${r.lines - 1} more` : '');
/** The hint under To branch. */
export function branchHint(b: BranchChoice | undefined): string {
  if (!b) return '';
  return b.document === 0 ? b.problem ?? 'Goods cannot be sent there.' : b.document === CHALLAN ? 'Same GSTIN: delivery challan, no GST' : [stateName2(b), b.gstin].filter(Boolean).join(' · ');
}
const stateName2 = (b: BranchChoice): string => STATES[b.gstin?.substring(0, 2) || b.stateCode || ''] ?? '';

// ── goods to send ──

/** A line to send: rate null = at cost; the text is what stands in the box. */
export interface SendLine extends MoveLine {
  lineNum?: number | null; rate: number | null; rateText: string; rateBad?: boolean; gstRateChoice: number | null;
  hsnCode?: string | null; gstRate?: number | null; rates: number[]; tax: number; gstNote?: string | null;
  received: number; notSent: number; lost: number; takenBack: number; onTheWay: number;
}
const plain = (n: number): string => String(round4(n));
const none = { received: 0, notSent: 0, lost: 0, takenBack: 0, onTheWay: 0 };
export const fromStock = (r: GodownStockRow): SendLine => ({ ...stockMove(r), rate: null, rateText: '', gstRateChoice: null, rates: [], tax: 0, ...none });
export function fromSaved(l: BranchTransferLine): SendLine {
  const tax = round2(+(l.cgst ?? 0) + +(l.sgst ?? 0) + +(l.igst ?? 0) + +(l.cess ?? 0));
  return { ...savedMove(l), lineNum: l.lineNum, rate: l.rate == null ? null : +l.rate, rateText: l.rate == null ? '' : plain(+l.rate), gstRateChoice: l.gstRate == null ? null : +l.gstRate,
    hsnCode: l.hsnCode, gstRate: l.gstRate == null ? null : +l.gstRate, rates: [], tax,
    received: +(l.received ?? 0), notSent: +(l.notSent ?? 0), lost: +(l.lost ?? 0), takenBack: +(l.takenBack ?? 0), onTheWay: +(l.onTheWay ?? 0) };
}
/** The stock read again (another date or godown): what is typed stays. */
export function mergeSend(lines: SendLine[], rows: GodownStockRow[]): SendLine[] {
  return mergeStock(lines, rows).map((m, i) => { const l = lines[i]; return { ...l, ...m, value: l.value }; });
}
/** Empty = at cost again. */
export function setRate(l: SendLine, text: string): void {
  const t = text.replace(/[,\s]/g, '');
  l.rateText = text;
  l.rateBad = !!t && !/^\d{1,10}(\.\d{0,4})?$/.test(t);
  l.rate = !t || l.rateBad ? null : Number(t);
}
export const rateOf = (l: SendLine): number => l.rate ?? round4(+(l.unitCost ?? 0));
export const valueOf = (l: SendLine, saved: boolean): number => saved ? +(l.value ?? 0) : round2(l.qty * rateOf(l));

export function sendProblem(t: BranchTransfer, lines: SendLine[], to: BranchChoice | undefined, today: string, lockedUpTo: string | null, fromName: string): string | null {
  if (!t.voucherDate) return 'Enter the date.';
  if (isLockedDay(t.voucherDate, lockedUpTo)) return lockedMessage(lockedUpTo!);
  if (t.voucherDate > today) return 'Goods cannot be sent on a future date.';
  if (!t.fromGodownId) return 'Choose the godown the goods leave.';
  if (!t.toLocationId) return 'Choose the branch the goods go to.';
  if (to && !to.document) return to.problem ?? 'Goods cannot be sent to this branch.';
  if (!lines.length) return 'Add at least one item to send.';
  for (const l of lines) {
    const name = `${l.itemName}${l.batchNo ? ` (batch ${l.batchNo})` : ''}`;
    if (l.bad) return `Type the quantity of ${name} as a number${l.decimals ? ` with at most ${l.decimals} decimals` : ''}.`;
    if (l.rateBad) return `Type the value of ${name} as a number.`;
    if (l.trackSerial) {
      if (!l.serials.length) return `Tick the serial numbers of ${name} that go.`;
      const gone = serialRows(l).find(s => s.gone);
      if (gone) return `Serial number ${gone.no} of ${name} is not in ${fromName}.`;
    }
    if (!(l.qty > 0)) return `Type the quantity of ${name}.`;
  }
  return null;
}
export function toSave(t: BranchTransfer, lines: SendLine[]): BranchTransfer {
  return { voucherId: t.voucherId, voucherDate: t.voucherDate, fromGodownId: t.fromGodownId, toLocationId: t.toLocationId, vehicleNo: clean(t.vehicleNo), transporter: clean(t.transporter), ewayBillNo: clean(t.ewayBillNo),
    note: clean(t.note), status: t.status, version: t.version ?? null, seriesId: t.seriesId ?? null, manualNo: clean(t.manualNo),
    lines: lines.map(l => ({ itemId: l.itemId, itemName: l.itemName, batchNo: l.batchNo || null, qty: l.qty, rate: l.rate, gstRateChoice: l.gstRateChoice, serials: l.trackSerial ? l.serials : [] })) };
}
/** The GST the server worked out, put on the lines it was asked for (in that order). */
export function applyPreview(lines: SendLine[], p: BranchTransferPreview | null): void {
  lines.forEach((l, i) => {
    const x: BranchPreviewLine | undefined = p?.lines[i];
    l.hsnCode = x?.hsnCode ?? null; l.gstRate = x ? +x.gstRate : null; l.rates = x?.rates ?? []; l.tax = +(x?.tax ?? 0); l.gstNote = x?.note ?? null;
    if (l.rates.length && !l.rates.includes(l.gstRateChoice ?? -1)) l.gstRateChoice = null;
  });
}

export interface TransferSum { lines: number; qty: string; value: number; tax: number; }
const byUnit = (parts: { unit?: string | null; qty: number }[]): string => {
  const units = new Map<string, number>();
  for (const p of parts) if (p.qty) units.set(p.unit ?? '', round4((units.get(p.unit ?? '') ?? 0) + p.qty));
  return [...units].map(([u, n]) => `${qtyText(n)} ${u}`.trim()).join(', ') || '0';
};
export function sumSend(lines: SendLine[], saved: boolean): TransferSum {
  return { lines: lines.length, qty: byUnit(lines.map(l => ({ unit: l.unitSymbol, qty: l.qty }))), value: round2(lines.reduce((t, l) => t + valueOf(l, saved), 0)), tax: round2(lines.reduce((t, l) => t + l.tax, 0)) };
}
/** What became of a saved transfer: quantities by unit. */
export function sumState(lines: SendLine[]) {
  const q = (f: (l: SendLine) => number) => byUnit(lines.map(l => ({ unit: l.unitSymbol, qty: f(l) })));
  return { received: q(l => l.received), notSent: q(l => l.notSent), lost: q(l => l.lost), onTheWay: q(l => l.onTheWay), toTakeBack: q(l => round4(l.notSent - l.takenBack)),
    any: lines.some(l => l.received || l.notSent || l.lost), left: lines.some(l => l.onTheWay > 0), back: lines.some(l => l.notSent - l.takenBack > 0) };
}
/** The value received, lost, taken back: from the receipts that stand. */
export function outcomeValue(receipts: BranchReceipt[] | undefined, outcome: number): number {
  return round2((receipts ?? []).filter(r => r.status !== CANCELLED).reduce((t, r) => t + r.lines.filter(l => l.outcome === outcome).reduce((s, l) => s + +(l.value ?? 0), 0), 0));
}
export const receiptQty = (r: BranchReceipt, lines: SendLine[]): string =>
  byUnit(r.lines.filter(l => l.outcome === (r.kind === 2 ? TAKEN_BACK : RECEIVED)).map(l => ({ unit: lines.find(x => x.lineNum === l.lineNum)?.unitSymbol, qty: +l.qty })));

/** "Aluva says 1 NOS of Compressor relay was not sent." */
export function notSentText(lines: SendLine[], toBranch: string): string {
  const back = lines.filter(l => l.notSent - l.takenBack > 0).map(l => `${qtyText(round4(l.notSent - l.takenBack))} ${l.unitSymbol ?? ''} of ${l.itemName}`);
  return back.length ? `${toBranch} says ${back.slice(0, 3).join(', ')}${back.length > 3 ? ` and ${back.length - 3} more` : ''} ${back.length === 1 && /^1 /.test(back[0]) ? 'was' : 'were'} not sent.` : '';
}

// ── receiving ──

export interface RecvSerial { no: string; /** RECEIVED, NOT_SENT, LOST, or 0 = still on the way. */ outcome: number; seen: boolean; }
/** A line that is on the way: sent = what is still to come. What is not received, not sent or lost stays on the way. */
export interface RecvLine {
  lineNum: number; itemId: number; itemName?: string | null; itemCode?: string | null; barcode?: string | null; batchNo?: string | null; expiryDate?: string | null; unitSymbol?: string | null; decimals: number; trackSerial: boolean;
  sent: number; each: number; qty: number; text: string; bad?: boolean; notSent: number; notSentText: string; lost: number; lostText: string; shortBad?: boolean; serials: RecvSerial[]; seen: number;
}
export function toReceive(lines: BranchTransferLine[]): RecvLine[] {
  return lines.filter(l => +(l.onTheWay ?? 0) > 0).map(l => ({
    lineNum: l.lineNum ?? 0, itemId: l.itemId, itemName: l.itemName, itemCode: l.itemCode, barcode: l.barcode, batchNo: l.batchNo, expiryDate: l.expiryDate ? l.expiryDate.substring(0, 10) : null, unitSymbol: l.unitSymbol, decimals: l.decimals ?? 0,
    trackSerial: !!l.trackSerial, sent: +l.onTheWay!, each: +l.qty ? +(l.value ?? 0) / +l.qty : 0, qty: +l.onTheWay!, text: String(+l.onTheWay!), notSent: 0, notSentText: '', lost: 0, lostText: '', seen: 0,
    serials: l.trackSerial ? (l.openSerials ?? []).map(no => ({ no, outcome: RECEIVED, seen: false })) : [],
  }));
}
export const short = (l: RecvLine): number => round4(l.sent - l.qty);
export const stillWay = (l: RecvLine): number => round4(l.sent - l.qty - l.notSent - l.lost);
export function setReceived(l: RecvLine, text: string): void {
  const n = parseQty(text, l.decimals, l.sent);
  l.bad = n === undefined;
  l.text = text.includes('=') && n !== undefined ? String(n) : text;
  l.qty = n ?? 0;
  if (!l.bad && short(l) <= 0) { l.notSent = l.lost = 0; l.notSentText = l.lostText = ''; l.shortBad = false; }
}
export function setShort(l: RecvLine, part: 'notSent' | 'lost', text: string): void {
  const n = parseQty(text, l.decimals, round4(stillWay(l) + l[part]));
  if (part === 'notSent') l.notSentText = text.includes('=') && n ? String(n) : text; else l.lostText = text.includes('=') && n ? String(n) : text;
  l[part] = n ?? 0;
  l.shortBad = parseQty(l.notSentText, l.decimals, 0) === undefined || parseQty(l.lostText, l.decimals, 0) === undefined;
}
/** The serial numbers decide the quantities. */
export function setOutcome(l: RecvLine, no: string, outcome: number): void {
  const s = l.serials.find(x => x.no === no);
  if (s) s.outcome = outcome;
  const n = (o: number) => l.serials.filter(x => x.outcome === o).length;
  l.qty = n(RECEIVED); l.text = String(l.qty); l.notSent = n(NOT_SENT); l.lost = n(LOST); l.bad = l.shortBad = false;
}
export function receiveAll(l: RecvLine): void {
  l.serials.forEach(s => { s.outcome = RECEIVED; });
  setReceived(l, String(l.sent));
}
/** A scan while checking: the serial number, or the item it belongs to; null = not in this transfer. */
export function checkScan(lines: RecvLine[], text: string): { line: RecvLine; serial?: RecvSerial } | null {
  const t = up(text);
  if (!t) return null;
  for (const line of lines) { const serial = line.serials.find(s => up(s.no) === t); if (serial) return { line, serial }; }
  const hit = lines.filter(l => [l.barcode, l.itemCode, l.batchNo].some(x => up(x) === t));
  // two batches of one item: the one not fully scanned yet
  return hit.length ? { line: hit.find(l => l.seen < l.sent) ?? hit[0] } : null;
}
export function receiveProblem(r: { voucherDate: string | null; godownId: number }, sentOn: string | null, lines: RecvLine[], today: string, lockedUpTo: string | null): string | null {
  if (!r.voucherDate) return 'Enter the date.';
  if (isLockedDay(r.voucherDate, lockedUpTo)) return lockedMessage(lockedUpTo!);
  if (r.voucherDate > today) return 'Goods cannot be received on a future date.';
  if (sentOn && r.voucherDate < sentOn) return `The goods were sent on ${dmy(sentOn)}. They cannot be received before that.`;
  if (!r.godownId) return 'Choose the godown the goods go into.';
  for (const l of lines) {
    if (l.bad || l.shortBad) return `Type the quantity of ${l.itemName} as a number.`;
    if (l.qty > l.sent) return `More of ${l.itemName} than was sent cannot be received (${qtyText(l.sent)} ${l.unitSymbol ?? ''}).`;
    if (stillWay(l) < 0) return `${l.itemName}: received, not sent and lost together are more than was sent.`;
  }
  return lines.some(l => l.qty + l.notSent + l.lost > 0) ? null : 'Type what was received.';
}
export function receiveLines(lines: RecvLine[]): BranchReceiveLine[] {
  const no = (l: RecvLine, o: number) => l.serials.filter(s => s.outcome === o).map(s => s.no);
  return lines.filter(l => l.qty + l.notSent + l.lost > 0)
    .map(l => ({ lineNum: l.lineNum, received: l.qty, notSent: l.notSent, lost: l.lost, receivedSerials: no(l, RECEIVED), notSentSerials: no(l, NOT_SENT), lostSerials: no(l, LOST) }));
}
export function sumReceive(lines: RecvLine[]) {
  const q = (f: (l: RecvLine) => number) => byUnit(lines.map(l => ({ unit: l.unitSymbol, qty: Math.max(0, f(l)) })));
  return { received: q(l => l.qty), notSent: q(l => l.notSent), lost: q(l => l.lost), way: q(stillWay), value: round2(lines.reduce((t, l) => t + round2(l.qty * l.each), 0)) };
}

// ── History: the transfer and its receipts, each with its own versions ──
interface SnapItem { item?: string; batch?: string | null; outcome?: string; qty?: number; unit?: string; serials?: string | null; }
interface Snap { voucherNo?: string; voucherDate?: string; fromGodown?: string; toBranch?: string; toGodown?: string; document?: string; vehicle?: string | null; transporter?: string | null; ewayBill?: string | null;
  handledBy?: string | null; narration?: string | null; items?: SnapItem[]; reason?: string; }
type Change = { field: string; old: string; new: string };

export function transferHistory(vouchers: { no: string; rows: VoucherAuditDto[] }[]): { items: FinanceAuditDto[]; changes: Map<number, Change[]> } {
  const changes = new Map<number, Change[]>();
  const v = (x: unknown) => (x === null || x === undefined || x === '' ? '—' : String(x));
  const name = (i: SnapItem) => (i.item ?? '') + (i.batch ? ` (${i.batch})` : '') + (i.outcome && i.outcome !== 'Received' && i.outcome !== 'Taken back' ? `: ${i.outcome.toLowerCase()}` : '');
  const text = (i: SnapItem) => `${qtyText(i.qty ?? 0)} ${i.unit ?? ''}${i.serials ? ' · ' + i.serials : ''}`;
  const all: VoucherAuditDto[] = [];
  for (const voucher of vouchers) {
    let p: Snap = {};
    for (const r of [...voucher.rows].sort((a, b) => a.version - b.version)) {
      all.push(r);
      let s: Snap = {};
      try { s = JSON.parse(r.snapshot || '{}') ?? {}; } catch { /* an unreadable snapshot shows no fields */ }
      const list: Change[] = [];
      if (r.action === 'X') list.push({ field: 'Cancelled', old: '', new: voucher.no }, { field: 'Reason', old: '', new: v(s.reason) });
      else {
        const add = (field: string, o: unknown, n: unknown) => { if (v(o) !== v(n)) list.push({ field, old: v(o), new: v(n) }); };
        add('Number', p.voucherNo, s.voucherNo);
        add('Date', p.voucherDate ? dmy(p.voucherDate) : null, s.voucherDate ? dmy(s.voucherDate) : null);
        add('From', p.fromGodown, s.fromGodown);
        add('To', p.toBranch ?? p.toGodown, s.toBranch ?? s.toGodown);
        const lines = (x: Snap) => new Map((x.items ?? []).map(i => [name(i), text(i)]));
        const before = lines(p), now = lines(s);
        for (const k of new Set([...before.keys(), ...now.keys()])) add(k, before.get(k), now.get(k));
        add('Document', p.document, s.document);
        add('By', p.handledBy, s.handledBy);
        add('Vehicle', p.vehicle, s.vehicle);
        add('Driver', p.transporter, s.transporter);
        add('E-way bill', p.ewayBill, s.ewayBill);
        add('Note', p.narration, s.narration);
        p = s;
      }
      changes.set(r.auditId, list);
    }
  }
  return { changes, items: all.sort((a, b) => b.auditId - a.auditId).map(r => ({ auditId: r.auditId, entityName: 'Voucher', entityId: 0, action: r.action, changes: '', userName: r.changedByName, at: r.changedAt })) };
}
