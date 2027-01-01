import { Bom } from '../../Models/BomModels';
import { FinanceAuditDto, VoucherAuditDto } from '../../Models/FinanceModels';
import { JobWork, JobWorkCost, JobWorkLine, JobWorkMaterial, JobWorkPendingRow, JobWorkReceipt, JobWorkRow } from '../../Models/JobWorkModels';
import { StockJournalLine } from '../../Models/StockJournalModels';
import { MoveLine, lineKey, parseQty, serialRows } from '../finance-godown-transfer-component/godown-transfer-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import { fillPlan } from '../finance-stock-journal-component/bom-fill';
import { MadeLine, journalSum, parseMoney } from '../finance-stock-journal-component/stock-journal-rules';
import { dmy, isLockedDay, lockedMessage } from '../finance-vouchers-component/voucher-rules';

/** Job Work (page 44, approved mock docs/mockups/finance-job-work.html). The server's JobWorkRules and fin.sp_JobWork_Send / _Receive check the same. */

export const CANCELLED = 3;
export const MADE = 2, USED = 3, BACK = 4, LOST = 5;
export const RETURNS = [{ id: 1, name: '1 year: material' }, { id: 2, name: '3 years: machines' }, { id: 3, name: 'No limit: moulds, dies' }];
/** Shown as due soon this many days before the return date. */
export const SOON = 60;

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const round4 = (n: number): number => Math.round((n + Number.EPSILON) * 10000) / 10000;
const clean = (s: string | null | undefined): string | null => (s ?? '').trim() || null;
const named = (l: { itemName?: string | null; batchNo?: string | null }): string => `${l.itemName}${l.batchNo ? ` (batch ${l.batchNo})` : ''}`;
const badQty = (l: { itemName?: string | null; batchNo?: string | null; decimals?: number }): string => `Type the quantity of ${named(l)} as a number${l.decimals ? ` with at most ${l.decimals} decimals` : ''}.`;

export type JobState = 'with' | 'part' | 'done' | 'can';
export function stateOf(r: { status: number; state: number }): JobState { return r.status === CANCELLED ? 'can' : r.state === 3 ? 'done' : r.state === 2 ? 'part' : 'with'; }
export const stateName = (s: JobState): string => ({ with: 'With job worker', part: 'Partly back', done: 'Closed', can: 'Cancelled' })[s];
export const stateClass = (s: JobState): string => ({ with: 'part', part: 'part', done: 'done', can: 'can' })[s];
/** Of an opened challan, from its lines. */
export function docState(j: JobWork): JobState {
  const open = j.lines.some(l => +(l.pending ?? 0) > 0), moved = (j.receipts ?? []).some(r => r.status !== CANCELLED);
  return stateOf({ status: j.status, state: !open ? 3 : moved ? 2 : 1 });
}
/** Partly back: "6 NOS there", or how many items. */
export const rowThere = (r: JobWorkRow): string => r.status === CANCELLED || r.state !== 2 ? '' : r.openLines === 1 ? `${qtyText(r.openQty)} ${r.openUnit ?? ''} there` : `${r.openLines} items there`;
export const rowItems = (r: JobWorkRow): string => (r.firstItem ?? '') + (r.lines > 1 ? ` + ${r.lines - 1} more` : '');
export const makeText = (r: { makeItem?: string | null; makeQty?: number | null; makeUnit?: string | null }): string => r.makeItem ? `${r.makeItem} · ${qtyText(+(r.makeQty ?? 0))} ${r.makeUnit ?? ''}`.trim() : '';

// ── the day the goods must be back (GST law: one year, three years for machines) ──
export function returnByOf(date: string | null | undefined, kind: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? '');
  if (!m || kind === 3) return null;
  const y = +m[1] + (kind === 2 ? 3 : 1), leap = m[2] === '02' && m[3] === '29';
  return `${y}-${m[2]}-${leap && new Date(y, 1, 29).getMonth() !== 1 ? '28' : m[3]}`;
}
const dayNo = (d: string): number => Math.round(Date.UTC(+d.substring(0, 4), +d.substring(5, 7) - 1, +d.substring(8, 10)) / 86400000);
/** Days left on a day; null = no limit. */
export const daysLeft = (returnBy: string | null | undefined, on: string): number | null => returnBy ? dayNo(returnBy) - dayNo(on) : null;
export type Due = 'ok' | 'soon' | 'over';
export function dueOf(returnBy: string | null | undefined, on: string): Due { const n = daysLeft(returnBy, on); return n === null || n > SOON ? 'ok' : n < 0 ? 'over' : 'soon'; }
export function dueText(returnBy: string | null | undefined, on: string): string {
  const n = daysLeft(returnBy, on);
  if (n === null || n > SOON) return '';
  const d = (x: number) => `${x} ${x === 1 ? 'day' : 'days'}`;
  return n < 0 ? `${d(-n)} over the time` : n === 0 ? 'today is the last day' : `${d(n)} left`;
}

// ── sending ──
export function sendProblem(f: JobWork, lines: MoveLine[], today: string, lockedUpTo: string | null, fromName: string): string | null {
  if (!f.voucherDate) return 'Enter the date.';
  if (isLockedDay(f.voucherDate, lockedUpTo)) return lockedMessage(lockedUpTo!);
  if (f.voucherDate > today) return 'Material cannot be sent on a future date.';
  if (!f.workerLedgerId) return 'Choose the job worker.';
  if (!f.godownId) return 'Choose the godown the material leaves.';
  if (f.makeItemId && !(+(f.makeQty ?? 0) > 0)) return `Type the quantity to be made of ${f.makeItem}.`;
  if (!lines.length) return 'Add at least one item to send.';
  for (const l of lines) {
    if (l.itemId === f.makeItemId) return `${l.itemName} is sent itself. Choose another item to be made, or leave it empty.`;
    if (l.bad) return badQty(l);
    if (l.trackSerial) {
      if (!l.serials.length) return `Tick the serial numbers of ${named(l)} that go.`;
      const gone = serialRows(l).find(s => s.gone);
      if (gone) return `Serial number ${gone.no} of ${named(l)} is not in ${fromName}.`;
    }
    if (!(l.qty > 0)) return `Type the quantity of ${named(l)}.`;
  }
  return null;
}
export function toSave(f: JobWork, lines: MoveLine[]): JobWork {
  return { voucherId: f.voucherId, voucherDate: f.voucherDate, workerLedgerId: f.workerLedgerId, godownId: f.godownId, makeItemId: f.makeItemId || null, makeQty: f.makeItemId ? f.makeQty ?? null : null, returnKind: f.returnKind,
    workText: clean(f.workText), vehicleNo: clean(f.vehicleNo), transporter: clean(f.transporter), ewayBillNo: clean(f.ewayBillNo), note: clean(f.note), status: f.status, version: f.version ?? null,
    seriesId: f.seriesId ?? null, manualNo: clean(f.manualNo), lines: lines.map(l => ({ itemId: l.itemId, itemName: l.itemName, batchNo: l.batchNo || null, qty: l.qty, serials: l.trackSerial ? l.serials : [] })) };
}
/** A saved line as it is changed. */
export function moveLine(l: JobWorkLine): MoveLine {
  return { itemId: l.itemId, itemName: l.itemName, itemCode: l.itemCode, barcode: l.barcode, unitSymbol: l.unitSymbol, decimals: l.decimals, trackBatch: l.trackBatch, trackSerial: l.trackSerial, trackExpiry: l.trackExpiry,
    batchNo: l.batchNo, expiryDate: l.expiryDate ? l.expiryDate.substring(0, 10) : null, qty: +l.qty, text: String(+l.qty), unitCost: l.rate == null ? null : +l.rate, value: l.value == null ? null : +l.value,
    fromQty: 0, toQty: 0, have: [], serials: [...(l.serials ?? [])] };
}

// ── receiving: every quantity of material is used, back unused, lost, or still there ──
export type Part = 'used' | 'back' | 'lost';
export const PARTS: { id: Part; side: number; name: string }[] = [{ id: 'used', side: USED, name: 'Used' }, { id: 'back', side: BACK, name: 'Back unused' }, { id: 'lost', side: LOST, name: 'Lost' }];
export interface MatLine {
  lineNum: number; itemId: number; itemName?: string | null; itemCode?: string | null; unitSymbol?: string | null; decimals?: number; trackSerial?: boolean; batchNo?: string | null; expiryDate?: string | null;
  there: number; used: number; back: number; lost: number; usedText: string; backText: string; lostText: string; bad: Part | null; unitCost: number | null;
  /** side 0 = still there. */ serials: { no: string; side: number }[];
}
export function toReceive(lines: JobWorkLine[]): MatLine[] {
  return lines.filter(l => +(l.pending ?? 0) > 0).map(l => ({ lineNum: l.lineNum ?? 0, itemId: l.itemId, itemName: l.itemName, itemCode: l.itemCode, unitSymbol: l.unitSymbol, decimals: l.decimals, trackSerial: l.trackSerial,
    batchNo: l.batchNo, expiryDate: l.expiryDate, there: +(l.pending ?? 0), used: 0, back: 0, lost: 0, usedText: '', backText: '', lostText: '', bad: null, unitCost: l.rate == null ? null : +l.rate,
    serials: (l.openSerials ?? []).map(no => ({ no, side: 0 })) }));
}
export const still = (l: MatLine): number => round4(l.there - l.used - l.back - l.lost);
export const partText = (l: MatLine, p: Part): string => p === 'used' ? l.usedText : p === 'back' ? l.backText : l.lostText;
/** "=" takes what is left of the line. */
export function setPart(l: MatLine, p: Part, text: string): void {
  const n = parseQty(text, l.decimals ?? 0, round4(still(l) + l[p]));
  const t = text.includes('=') && n !== undefined ? (n ? String(n) : '') : text;
  l[p] = n ?? 0;
  if (p === 'used') l.usedText = t; else if (p === 'back') l.backText = t; else l.lostText = t;
  l.bad = n === undefined ? p : l.bad === p ? null : l.bad;
}
/** Ticks a serial number on one side, or takes it off. */
export function setSide(l: MatLine, no: string, side: number): void {
  l.serials = l.serials.map(s => s.no === no ? { ...s, side } : s);
  for (const p of PARTS) { const n = l.serials.filter(s => s.side === p.side).length; l[p.id] = n; setPart(l, p.id, n ? String(n) : ''); }
}
export const matValue = (l: MatLine): number => round2(l.used * +(l.unitCost ?? 0));

/** The charge and the other costs: typed for each, or in all. */
export interface CostRow { kind: number; name: string; eachText: string; totalText: string; by: 'each' | 'total'; amount: number; bad: boolean; }
export const newCost = (kind: number, name = '', amount = 0): CostRow => ({ kind, name, eachText: '', totalText: amount ? String(amount) : '', by: 'total', amount, bad: false });
export const blankCost = (c: CostRow): boolean => (c.kind === 1 || !c.name.trim()) && !c.totalText.trim() && !c.eachText.trim();
/** The amount follows the received quantity when it is typed for each. */
export function workCost(c: CostRow, qty: number): void {
  const n = parseMoney(c.by === 'each' ? c.eachText : c.totalText, c.by === 'each' ? 4 : 2);
  c.bad = n === undefined;
  c.amount = c.by === 'each' ? round2((n ?? 0) * qty) : n ?? 0;
}
export const costEach = (c: CostRow, qty: number): number => qty > 0 ? c.amount / qty : 0;

/** What the received goods cost: as fin.fn_StockJournalInValue works it out, the used material and the costs, less what is typed. */
export function receiveSum(mats: MatLine[], made: MadeLine[], costs: CostRow[]) {
  const pseudo = (l: MatLine): MoveLine => ({ itemId: l.itemId, qty: l.used, unitCost: l.unitCost, serials: [], fromQty: 0, toQty: 0, have: [], text: '' });
  const s = journalSum(mats.map(pseudo), made, costs.map(c => ({ name: c.name, text: '', amount: c.amount })), false);
  const value = (f: (l: MatLine) => number) => round2(mats.reduce((t, l) => t + round2(f(l) * +(l.unitCost ?? 0)), 0));
  return { ...s, back: value(l => l.back), lost: value(l => l.lost), there: value(still) };
}
/** The quantity the costs are shared by. */
export const autoQty = (made: MadeLine[]): number => round4(made.filter(l => l.typedRate == null).reduce((t, l) => t + l.qty, 0));

// ── the BOM of the item to be made ──
/** Challan line → what the BOM says is used for this many; more than is there stays on the last line of the item. */
export function bomNeeds(bom: Bom | null, qty: number, mats: MatLine[]): Map<number, number> {
  const out = new Map<number, number>();
  if (!bom || !(qty > 0)) return out;
  for (const r of fillPlan(bom, qty, []).rows) {
    const lines = mats.filter(l => l.itemId === r.line.itemId);
    let rest = r.needed;
    lines.forEach((l, i) => { const n = i === lines.length - 1 ? rest : Math.min(rest, l.there); out.set(l.lineNum, n); rest = round4(rest - n); });
  }
  return out;
}
/** Told only, it can be saved: "31 used where the BOM says 30: 1 MTR more". */
export function bomTold(needs: Map<number, number>, mats: MatLine[]): string {
  return mats.filter(l => needs.has(l.lineNum) && l.used > 0 && round4(l.used - needs.get(l.lineNum)!) !== 0).map(l => {
    const n = needs.get(l.lineNum)!, d = round4(l.used - n);
    return `${l.itemName}: ${qtyText(l.used)} used where the BOM says ${qtyText(n)}: ${qtyText(Math.abs(d))} ${l.unitSymbol ?? ''} ${d > 0 ? 'more' : 'less'}`;
  }).join(' · ');
}

export interface ReceiveForm { voucherDate: string; godownId: number; workerDocNo: string; handledBy: string; note: string; seriesId: number | null; manualNo: string; }

export function receiveProblem(r: ReceiveForm, j: JobWork, mats: MatLine[], made: MadeLine[], costs: CostRow[], today: string, lockedUpTo: string | null): string | null {
  if (!r.voucherDate) return 'Enter the date.';
  const sent = (j.voucherDate ?? '').substring(0, 10);
  if (r.voucherDate < sent) return `The date is before the challan date ${dmy(sent)}.`;
  if (isLockedDay(r.voucherDate, lockedUpTo)) return lockedMessage(lockedUpTo!);
  if (r.voucherDate > today) return 'Goods cannot be received on a future date.';
  if (!r.godownId) return 'Choose the godown the goods go into.';
  const seen = new Set<string>();
  for (const l of made) {
    if (j.lines.some(x => x.itemId === l.itemId)) return `${l.itemName} was sent on ${j.voucherNo}. What comes back as it was goes under Back unused.`;
    if (l.trackBatch && !(l.batchNo ?? '').trim()) return `Type the batch of ${l.itemName}.`;
    if (l.bad) return badQty(l);
    if (l.trackSerial && !l.serials.length) return `Type the serial numbers of ${l.itemName}: one for each piece received.`;
    if (!(l.qty > 0)) return `Type the quantity of ${l.itemName}.`;
    if (l.rateBad) return `Type the cost of ${l.itemName} as an amount.`;
    if (seen.has(lineKey(l))) return `${named(l)} is on two lines.`;
    seen.add(lineKey(l));
  }
  for (const l of mats) {
    if (l.bad) return badQty(l);
    if (still(l) < 0) return `${named(l)}: ${qtyText(round4(l.used + l.back + l.lost))} ${l.unitSymbol ?? ''} entered, only ${qtyText(l.there)} ${l.unitSymbol ?? ''} is with ${j.worker} on ${j.voucherNo}.`;
  }
  const used = mats.some(l => l.used > 0), typed = costs.filter(c => !blankCost(c));
  if (!made.length && !mats.some(l => l.used + l.back + l.lost > 0)) return 'Type what was received, used, came back or was lost.';
  const auto = made.find(l => l.typedRate == null);
  if (auto && !used) return `${auto.itemName} is received but no material is used. Enter the used material.`;
  if (!made.length && used) return 'Material is used but nothing is received. Enter the finished goods.';
  for (const c of typed) if (c.bad || !c.name.trim() || !(c.amount > 0)) return 'Type what each cost is for, and an amount above 0.';
  if (!made.length && typed.length) return 'The charge and the other costs go into the finished goods: enter what was received.';
  if (used && mats.every(l => !l.used || +(l.unitCost ?? 0) > 0)) {
    const s = receiveSum(mats, made, typed);
    if (s.typed > s.whole) return 'The typed costs of the received items are more than the used material and the costs.';
  }
  return null;
}
export const receiveMaterial = (mats: MatLine[]): JobWorkMaterial[] => mats.filter(l => l.used + l.back + l.lost > 0).map(l => {
  const of = (side: number) => l.serials.filter(s => s.side === side).map(s => s.no);
  return { lineNum: l.lineNum, used: l.used, back: l.back, lost: l.lost, usedSerials: of(USED), backSerials: of(BACK), lostSerials: of(LOST) };
});
export const receiveMade = (made: MadeLine[]): StockJournalLine[] => made.map(l => ({ itemId: l.itemId, itemName: l.itemName, batchNo: clean(l.batchNo), expiryDate: l.trackExpiry ? l.expiryDate || null : null, qty: l.qty,
  typedRate: l.typedRate ?? null, serials: l.trackSerial ? l.serials : [] }));
export const receiveCosts = (costs: CostRow[]): JobWorkCost[] => costs.filter(c => !blankCost(c)).map(c => ({ kind: c.kind, name: c.name.trim(), amount: c.amount }));

/** "Outdoor unit stand · 12 NOS", or what came back when nothing was made. */
export function receiptText(r: JobWorkReceipt): string {
  const of = (side: number) => r.lines.filter(l => l.side === side), text = (l: { itemName?: string | null; qty: number; unitSymbol?: string | null }) => `${l.itemName} · ${qtyText(+l.qty)} ${l.unitSymbol ?? ''}`.trim();
  const made = of(MADE), back = of(BACK), lost = of(LOST);
  if (made.length) return made.map(text).join(', ');
  return [back.length ? 'Back unused: ' + back.map(text).join(', ') : '', lost.length ? 'Lost: ' + lost.map(text).join(', ') : ''].filter(Boolean).join(' · ');
}

// ── With job workers: the pending material report ──
export interface PendingGroup { key: string; name: string; unit: string; rows: JobWorkPendingRow[]; pending: number; value: number; }
export type PendingBy = 'challan' | 'item';
export function pendingRows(rows: JobWorkPendingRow[], find: string, due: 'all' | 'soon' | 'over', on: string): JobWorkPendingRow[] {
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(r => (due === 'all' || dueOf(r.returnBy, on) === due)
    && words.every(w => `${r.worker ?? ''} ${r.itemName ?? ''} ${r.itemCode ?? ''} ${r.batchNo ?? ''} ${r.voucherNo ?? ''}`.toLowerCase().includes(w)));
}
/** By job worker (then challan), or by item; the rows keep their order. */
export function pendingGroups(rows: JobWorkPendingRow[], by: PendingBy): PendingGroup[] {
  const out = new Map<string, PendingGroup>();
  for (const r of rows) {
    const key = by === 'item' ? 'i' + r.itemId : 'w' + r.workerLedgerId;
    const g = out.get(key) ?? { key, name: (by === 'item' ? r.itemName : r.worker) ?? '', unit: by === 'item' ? r.unitSymbol ?? '' : '', rows: [], pending: 0, value: 0 };
    g.rows.push(r); g.pending = round4(g.pending + +r.pending); g.value = round2(g.value + +(r.value ?? 0));
    out.set(key, g);
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
/** Phone: one card a challan. */
export function pendingCards(rows: JobWorkPendingRow[]): { row: JobWorkPendingRow; text: string; value: number }[] {
  const by = new Map<number, JobWorkPendingRow[]>();
  for (const r of rows) by.set(r.voucherId, [...(by.get(r.voucherId) ?? []), r]);
  return [...by.values()].map(l => ({ row: l[0], text: l.length === 1 ? `${l[0].itemName} · ${qtyText(+l[0].pending)} ${l[0].unitSymbol ?? ''}` : `${l.length} items`, value: round2(l.reduce((t, r) => t + +(r.value ?? 0), 0)) }));
}

// ── History: the challan and its receipts, each version a snapshot ──
interface SnapItem { side?: number; item?: string; batch?: string | null; qty?: number; unit?: string; rate?: number | null; serials?: string | null; }
interface Snap { [key: string]: unknown; items?: SnapItem[]; extras?: { name: string; amount: number }[]; reason?: string; }
const FIELDS: [string, string][] = [['voucherNo', 'Number'], ['voucherDate', 'Date'], ['worker', 'Job worker'], ['challan', 'Challan'], ['fromGodown', 'From godown'], ['toGodown', 'Put into'], ['makeItem', 'To be made'], ['makeQty', 'Quantity to be made'],
  ['returnBy', 'Return by'], ['work', 'Work'], ['vehicleNo', 'Vehicle'], ['transporter', 'Transporter / driver'], ['ewayBillNo', 'E-way bill'], ['workerDocNo', "Job worker's challan no"], ['handledBy', 'Received by']];

export function jobHistory(docs: { no: string; receipt: boolean; rows: VoucherAuditDto[] }[]): { items: FinanceAuditDto[]; changes: Map<number, { field: string; old: string; new: string }[]> } {
  const changes = new Map<number, { field: string; old: string; new: string }[]>(), items: FinanceAuditDto[] = [];
  const v = (x: unknown): string => x === null || x === undefined || x === '' ? '—' : /^\d{4}-\d{2}-\d{2}(T|$)/.test(String(x)) ? dmy(String(x)) : String(x);
  const cost = (n: number) => (+n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const side = (s: number | undefined) => s === USED ? 'Used: ' : s === BACK ? 'Back unused: ' : s === LOST ? 'Lost: ' : s === MADE ? 'Received: ' : '';
  const name = (i: SnapItem) => `${side(i.side)}${i.item ?? ''}${i.batch ? ` (${i.batch})` : ''}`;
  const text = (i: SnapItem) => `${qtyText(i.qty ?? 0)} ${i.unit ?? ''}${i.rate != null ? ' at ' + cost(i.rate) : ''}${i.serials ? ' · ' + i.serials : ''}`;
  for (const d of docs) {
    let p: Snap = {};
    for (const r of [...d.rows].sort((a, b) => a.version - b.version)) {
      let s: Snap = {};
      try { s = JSON.parse(r.snapshot || '{}') ?? {}; } catch { /* an unreadable snapshot shows no fields */ }
      const list: { field: string; old: string; new: string }[] = [];
      if (r.action === 'X') list.push({ field: d.receipt ? `${d.no} cancelled` : 'Cancelled', old: '', new: v(s.reason) });
      else {
        const add = (field: string, o: unknown, n: unknown) => { if (v(o) !== v(n)) list.push({ field, old: v(o), new: v(n) }); };
        for (const [key, title] of FIELDS) add(title, p[key], s[key]);
        const before = new Map((p.items ?? []).map(i => [name(i), text(i)])), now = new Map((s.items ?? []).map(i => [name(i), text(i)]));
        for (const k of new Set([...before.keys(), ...now.keys()])) add(k, before.get(k), now.get(k));
        const extras = (x: Snap) => (x.extras ?? []).map(e => `${e.name} ${cost(e.amount)}`).join(', ');
        add('Costs', extras(p), extras(s));
        add('Note', p['narration'], s['narration']);
        p = s;
      }
      changes.set(r.auditId, list);
      items.push({ auditId: r.auditId, entityName: 'Voucher', entityId: 0, action: r.action, changes: '', userName: r.changedByName, at: r.changedAt });
    }
  }
  return { changes, items: items.sort((a, b) => a.at === b.at ? b.auditId - a.auditId : a.at < b.at ? 1 : -1) };
}
