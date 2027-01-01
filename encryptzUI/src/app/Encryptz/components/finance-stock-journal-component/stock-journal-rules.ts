import { FinanceAuditDto, VoucherAuditDto } from '../../Models/FinanceModels';
import { StockJournal, StockJournalExtra, StockJournalItem, StockJournalLine, StockJournalRow } from '../../Models/StockJournalModels';
import { MoveLine, lineValue, parseQty, serialRows } from '../finance-godown-transfer-component/godown-transfer-rules';
import { qtyText } from '../finance-orders-component/order-rules';
import { dmy, isLockedDay, lockedMessage } from '../finance-vouchers-component/voucher-rules';

/** Stock Journal (page 41, approved mock docs/mockups/finance-stock-journal.html). The server's StockJournalRules and fin.sp_StockJournal_Save check the same. */

export const CANCELLED = 3;
export const statusName = (s: number): string => s === CANCELLED ? 'Cancelled' : 'Saved';
export const statusClass = (s: number): string => s === CANCELLED ? 'can' : 'done';
export const PURPOSES = [{ id: 1, name: 'Own use' }, { id: 2, name: 'Wastage' }, { id: 3, name: 'Free sample' }, { id: 4, name: 'Other' }];
export const purposeName = (p: number | null | undefined): string => PURPOSES.find(x => x.id === p)?.name ?? '';
export const KINDS = [{ id: 1, name: 'Made' }, { id: 2, name: 'Used only' }, { id: 3, name: 'Added' }];
export const kindName = (k: number): string => KINDS.find(x => x.id === k)?.name ?? '';

/** A made item on screen: the typed texts beside the numbers. An empty cost is worked out. */
export interface MadeLine extends StockJournalLine { text: string; bad?: boolean; rateText: string; rateBad?: boolean; /** Filled from a BOM: how many serial numbers to type. */ need?: number; }
export interface ExtraLine { name: string; text: string; amount: number; bad?: boolean; }

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const up = (s: string | null | undefined): string => (s ?? '').trim().toUpperCase();
const more = (first: string | null | undefined, n: number): string => (first ?? '') + (n > 1 ? ` + ${n - 1} more` : '');
export const usedText = (r: StockJournalRow): string => more(r.usedItem, r.usedLines);
export const madeText = (r: StockJournalRow): string => more(r.madeItem, r.madeLines);

export function newMade(i: StockJournalItem): MadeLine {
  return { ...i, batchNo: null, expiryDate: null, qty: 0, text: '', serials: [], typedRate: null, rateText: '', value: null, unitCost: null };
}
export function savedMade(l: StockJournalLine): MadeLine {
  const rate = l.typedRate == null ? null : +l.typedRate;
  return { ...l, qty: +l.qty, text: String(+l.qty), typedRate: rate, rateText: rate == null ? '' : String(rate), expiryDate: l.expiryDate ? l.expiryDate.substring(0, 10) : null,
    value: l.value == null ? null : +l.value, unitCost: l.unitCost == null ? null : +l.unitCost, serials: [...(l.serials ?? [])] };
}
export const savedExtra = (e: StockJournalExtra): ExtraLine => ({ name: e.name, amount: +e.amount, text: String(+e.amount) });
export const newExtra = (): ExtraLine => ({ name: '', text: '', amount: 0 });
export const blankExtra = (e: ExtraLine): boolean => !e.name.trim() && !e.text.trim();
/** One empty row at the end to type in. */
export const withBlank = (list: ExtraLine[]): ExtraLine[] => list.length && blankExtra(list[list.length - 1]) ? list : [...list, newExtra()];

export function setMadeQty(l: MadeLine, text: string): void {
  const n = parseQty(text.replace('=', ''), l.decimals ?? 0, 0);
  l.text = text; l.bad = n === undefined; l.qty = n ?? 0;
}
/** 0 is a cost; empty is worked out; undefined = not an amount. */
export function parseMoney(text: string, decimals: number): number | null | undefined {
  const t = text.replace(/[,\s]/g, '');
  if (!t) return null;
  return new RegExp(`^\\d{1,12}(\\.\\d{0,${decimals}})?$`).test(t) ? Number(t) : undefined;
}
export function setRate(l: MadeLine, text: string): void { const n = parseMoney(text, 4); l.rateText = text; l.rateBad = n === undefined; l.typedRate = n ?? null; }
export function setExtra(e: ExtraLine, text: string): void { const n = parseMoney(text, 2); e.text = text; e.bad = n === undefined; e.amount = n ?? 0; }

/** New serial numbers typed, scanned or pasted (one a line, or with commas); those already there are left out. */
export function addSerials(l: MadeLine, text: string): string[] {
  const twice: string[] = [];
  for (const s of text.split(/[\n\r,;\t]+/).map(x => x.trim()).filter(Boolean)) { if (l.serials.some(x => up(x) === up(s))) twice.push(s); else l.serials = [...l.serials, s]; }
  setMadeQty(l, l.serials.length ? String(l.serials.length) : '');
  return twice;
}
export function removeSerial(l: MadeLine, no: string): void { l.serials = l.serials.filter(s => s !== no); setMadeQty(l, l.serials.length ? String(l.serials.length) : ''); }

export interface JournalSum { used: number; extra: number; whole: number; typed: number; rest: number; made: number; auto: number; difference: number; values: Map<MadeLine, number>; }
/** What the made goods are worth, as fin.fn_StockJournalMade works it out: the typed cost, or a share of the rest by quantity. */
export function journalSum(used: MoveLine[], made: MadeLine[], extras: ExtraLine[], saved: boolean): JournalSum {
  const u = round2(used.reduce((t, l) => t + lineValue(l, saved), 0)), extra = round2(extras.reduce((t, e) => t + e.amount, 0)), whole = round2(u + extra);
  const values = new Map<MadeLine, number>();
  const typed = round2(made.reduce((t, l) => t + (l.typedRate == null ? 0 : round2(l.qty * l.typedRate)), 0)), rest = Math.max(0, round2(whole - typed));
  const auto = made.filter(l => l.typedRate == null), all = auto.reduce((t, l) => t + l.qty, 0);
  let upTo = 0;
  for (const l of made) {
    if (saved) values.set(l, +(l.value ?? 0));
    else if (l.typedRate != null) values.set(l, round2(l.qty * l.typedRate));
    else { const before = upTo; upTo += l.qty; values.set(l, all ? round2(round2(rest * upTo / all) - round2(rest * before / all)) : 0); }
  }
  const worth = round2([...values.values()].reduce((t, v) => t + v, 0));
  return { used: u, extra, whole, typed, rest, made: worth, auto: auto.length, difference: made.length && !auto.length && used.length ? round2(whole - worth) : 0, values };
}

export interface JournalForm { form: StockJournal; used: MoveLine[]; made: MadeLine[]; extras: ExtraLine[]; showValue: boolean; }

export function journalProblem(j: JournalForm, today: string, lockedUpTo: string | null, fromName: string): string | null {
  const f = j.form, extras = j.extras.filter(e => !blankExtra(e));
  if (!f.voucherDate) return 'Enter the date.';
  if (isLockedDay(f.voucherDate, lockedUpTo)) return lockedMessage(lockedUpTo!);
  if (f.voucherDate > today) return 'Goods cannot be used or made on a future date.';
  if (!j.used.length && !j.made.length) return 'Add at least one item that is used or made.';
  if (j.used.length && !f.fromGodownId) return 'Choose the godown the goods are used from.';
  if (j.made.length && !f.toGodownId) return 'Choose the godown the made goods go into.';
  for (const l of j.used) {
    const name = `${l.itemName}${l.batchNo ? ` (batch ${l.batchNo})` : ''}`;
    if (l.bad) return badQty(name, l.decimals);
    if (l.trackSerial) {
      if (!l.serials.length) return `Tick the serial numbers of ${name} that are used.`;
      const gone = serialRows(l).find(s => s.gone);
      if (gone) return `Serial number ${gone.no} of ${name} is not in ${fromName}.`;
    }
    if (!(l.qty > 0)) return `Type the quantity of ${name}.`;
  }
  const seen = new Set<string>();
  for (const l of j.made) {
    if (j.used.some(u => u.itemId === l.itemId)) return `${l.itemName} is on both sides. An item is either used or made.`;
    if (l.trackBatch && !(l.batchNo ?? '').trim()) return `Type the batch of ${l.itemName}.`;
    if (l.bad) return badQty(l.itemName ?? '', l.decimals);
    if (l.trackSerial && !l.serials.length) return `Type the serial numbers of ${l.itemName}: one for each piece made.`;
    if (!(l.qty > 0)) return `Type the quantity of ${l.itemName}.`;
    if (l.rateBad) return `Type the cost of ${l.itemName} as an amount.`;
    const key = `${l.itemId}|${up(l.batchNo)}`;
    if (seen.has(key)) return `${l.itemName}${l.batchNo ? ` (batch ${l.batchNo})` : ''} is on two lines.`;
    seen.add(key);
  }
  for (const e of extras) if (!e.name.trim() || e.bad || !(e.amount > 0)) return 'Type what each extra cost is for, and an amount above 0.';
  if (!j.made.length) return !f.purpose ? 'Add what was made, or choose what the goods are used for.' : null;
  const auto = j.made.find(l => l.typedRate == null);
  if (!j.used.length && !extras.length && auto) return j.showValue ? `Type the cost of ${auto.itemName}: nothing is used, so it cannot be worked out.`
    : f.voucherId ? null : 'Nothing is used, so the cost has to be typed. That needs the right Finance Stock Value.';
  if (j.showValue && j.used.length && j.used.every(u => +(u.unitCost ?? 0) > 0)) {
    const s = journalSum(j.used, j.made, extras, false);
    if (s.typed > s.whole) return 'The typed costs of the made items are more than the used goods and extra costs.';
  }
  return null;
}
const badQty = (name: string, decimals?: number): string => `Type the quantity of ${name} as a number${decimals ? ` with at most ${decimals} decimals` : ''}.`;

export function toSave(j: JournalForm): StockJournal {
  const t = j.form, x = (s: string | null | undefined) => (s ?? '').trim() || null;
  return { voucherId: t.voucherId, voucherDate: t.voucherDate, fromGodownId: j.used.length ? t.fromGodownId : 0, toGodownId: j.made.length ? t.toGodownId : 0, purpose: j.made.length ? null : t.purpose || null,
    doneBy: x(t.doneBy), note: x(t.note), status: t.status, version: t.version ?? null, seriesId: t.seriesId ?? null, manualNo: x(t.manualNo), ...(t.bomItemId ? { bomItemId: t.bomItemId } : {}),
    used: j.used.map(l => ({ itemId: l.itemId, itemName: l.itemName, batchNo: l.batchNo || null, qty: l.qty, serials: l.trackSerial ? l.serials : [] })),
    made: j.made.map(l => ({ itemId: l.itemId, itemName: l.itemName, batchNo: x(l.batchNo), expiryDate: l.trackExpiry ? l.expiryDate || null : null, qty: l.qty, typedRate: l.typedRate ?? null, serials: l.trackSerial ? l.serials : [] })),
    extras: j.made.length ? j.extras.filter(e => !blankExtra(e)).map(e => ({ name: e.name.trim(), amount: e.amount })) : [] };
}

// ── History: each version is a snapshot of the journal ──
interface SnapItem { side?: number; item?: string; batch?: string | null; qty?: number; unit?: string; rate?: number | null; serials?: string | null; }
interface Snap { voucherNo?: string; voucherDate?: string; fromGodown?: string; toGodown?: string; purpose?: string; doneBy?: string | null; narration?: string | null; items?: SnapItem[]; extras?: StockJournalExtra[]; reason?: string; }

export function journalHistory(rows: VoucherAuditDto[]): { items: FinanceAuditDto[]; changes: Map<number, { field: string; old: string; new: string }[]> } {
  const asc = [...rows].sort((a, b) => a.version - b.version);
  const changes = new Map<number, { field: string; old: string; new: string }[]>();
  const v = (x: unknown) => (x === null || x === undefined || x === '' ? '—' : String(x));
  const name = (i: SnapItem) => `${i.side === 2 ? 'Made' : 'Used'}: ${i.item ?? ''}${i.batch ? ` (${i.batch})` : ''}`;
  const text = (i: SnapItem) => `${qtyText(i.qty ?? 0)} ${i.unit ?? ''}${i.rate != null ? ' at ' + cost(i.rate) : ''}${i.serials ? ' · ' + i.serials : ''}`;
  const cost = (n: number) => (+n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  let p: Snap = {};
  for (const r of asc) {
    let s: Snap = {};
    try { s = JSON.parse(r.snapshot || '{}') ?? {}; } catch { /* an unreadable snapshot shows no fields */ }
    const list: { field: string; old: string; new: string }[] = [];
    if (r.action === 'X') list.push({ field: 'Cancelled', old: '', new: v(s.reason) });
    else {
      const add = (field: string, o: unknown, n: unknown) => { if (v(o) !== v(n)) list.push({ field, old: v(o), new: v(n) }); };
      add('Number', p.voucherNo, s.voucherNo);
      add('Date', p.voucherDate ? dmy(p.voucherDate) : null, s.voucherDate ? dmy(s.voucherDate) : null);
      add('Use from', p.fromGodown, s.fromGodown);
      add('Put into', p.toGodown, s.toGodown);
      add('Used for', p.purpose, s.purpose);
      add('Done by', p.doneBy, s.doneBy);
      const before = new Map((p.items ?? []).map(i => [name(i), text(i)])), now = new Map((s.items ?? []).map(i => [name(i), text(i)]));
      for (const k of new Set([...before.keys(), ...now.keys()])) add(k, before.get(k), now.get(k));
      const was = (p.extras ?? []).map(e => `${e.name} ${cost(e.amount)}`).join(', '), is = (s.extras ?? []).map(e => `${e.name} ${cost(e.amount)}`).join(', ');
      add('Extra costs', was, is);
      add('Note', p.narration, s.narration);
      p = s;
    }
    changes.set(r.auditId, list);
  }
  return { changes, items: [...asc].reverse().map(r => ({ auditId: r.auditId, entityName: 'Voucher', entityId: 0, action: r.action, changes: '', userName: r.changedByName, at: r.changedAt })) };
}
