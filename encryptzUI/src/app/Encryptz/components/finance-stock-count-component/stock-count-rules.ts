import { FinanceAuditDto, VoucherAuditDto } from '../../Models/FinanceModels';
import { COUNT_STATUS, StockCount, StockCountLine, StockCountRow, StockCountSerial } from '../../Models/StockCountModels';
import { yearEnd } from '../finance-closing-stock-component/finance-closing-stock-component';
import { dmy, isLockedDay, lockedMessage } from '../finance-vouchers-component/voucher-rules';

/** Physical Stock (page 39, approved mock docs/mockups/finance-physical-stock.html). The server's StockCountRules and fin.sp_StockCount_Save check the same. */

export const COUNT_CHIPS = [
  { id: 0, name: 'All', count: 'allCount' }, { id: 1, name: 'Counting', count: 'countingCount' }, { id: 2, name: 'Adjusted', count: 'adjustedCount' },
] as const;
export const REASONS = [{ id: 1, name: 'Difference' }, { id: 2, name: 'Wastage' }, { id: 3, name: 'Damaged' }, { id: 4, name: 'Used' }];
export const reasonName = (id: number | null | undefined): string => REASONS.find(r => r.id === (id ?? 1))?.name ?? 'Difference';
export const statusName = (s: number): string => s === COUNT_STATUS.cancelled ? 'Cancelled' : s === COUNT_STATUS.adjusted ? 'Adjusted' : 'Counting';
export const statusClass = (s: number): string => s === COUNT_STATUS.cancelled ? 'can' : s === COUNT_STATUS.adjusted ? 'done' : 'part';

/** A line on screen: what is typed, and whether the person added it. */
export interface CountLine extends StockCountLine { text: string; bad?: boolean; added?: boolean; }
export type LineChip = 'all' | 'open' | 'diff';

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const round4 = (n: number): number => Math.round((n + Number.EPSILON) * 10000) / 10000;

export function toLine(l: StockCountLine): CountLine {
  const counted = l.countedQty == null ? null : +l.countedQty;
  return { ...l, bookQty: +l.bookQty, countedQty: counted, reason: l.reason ?? null, unitCost: l.unitCost == null ? null : +l.unitCost, serials: (l.serials ?? []).map(s => ({ ...s })),
    expiryDate: l.expiryDate ? l.expiryDate.substring(0, 10) : null, text: counted == null ? '' : String(counted) };
}
export const lineKey = (l: Pick<StockCountLine, 'itemId' | 'batchNo'>): string => `${l.itemId}|${(l.batchNo ?? '').trim().toUpperCase()}`;

export const isCounted = (l: StockCountLine): boolean => l.countedQty != null;
/** Counted − book; null when not counted. */
export const difference = (l: StockCountLine): number | null => l.countedQty == null ? null : round4(l.countedQty - l.bookQty);
export const serialsOut = (l: StockCountLine): string[] => isCounted(l) ? l.serials.filter(s => s.inBook && !s.found).map(s => s.serialNo) : [];
export const serialsIn = (l: StockCountLine): string[] => isCounted(l) ? l.serials.filter(s => !s.inBook && s.found).map(s => s.serialNo) : [];
export const isDifferent = (l: StockCountLine): boolean => isCounted(l) && (difference(l) !== 0 || serialsOut(l).length > 0 || serialsIn(l).length > 0);

/** What goes out and what comes in: a serial item may do both. */
function outIn(l: StockCountLine): { out: number; in: number } {
  if (l.trackSerial) return { out: serialsOut(l).length, in: serialsIn(l).length };
  const d = difference(l) ?? 0;
  return { out: d < 0 ? -d : 0, in: d > 0 ? d : 0 };
}
/** Once adjusted, what the stock movements were costed at; before that the quantity at the cost of the date. */
export function lineValues(l: StockCountLine, adjusted: boolean): { short: number; extra: number } {
  if (adjusted) return { short: +(l.outValue ?? 0), extra: +(l.inValue ?? 0) };
  const m = outIn(l);
  return { short: round2(m.out * +(l.unitCost ?? 0)), extra: round2(m.in * +(l.unitCost ?? 0)) };
}
export function lineNet(l: StockCountLine, adjusted: boolean): number { const v = lineValues(l, adjusted); return round2(v.extra - v.short); }

export interface CountSum { lines: number; counted: number; open: number; agree: number; different: number; short: number; extra: number; net: number; reasons: { name: string; value: number }[]; }
export function sumCount(lines: StockCountLine[], adjusted: boolean): CountSum {
  const s: CountSum = { lines: lines.length, counted: 0, open: 0, agree: 0, different: 0, short: 0, extra: 0, net: 0, reasons: [] };
  const by = new Map<number, number>();
  for (const l of lines) {
    if (!isCounted(l)) { s.open++; continue; }
    s.counted++;
    if (!isDifferent(l)) { s.agree++; continue; }
    s.different++;
    const v = lineValues(l, adjusted);
    s.short += v.short; s.extra += v.extra;
    if (outIn(l).out > 0) { const r = (difference(l) ?? 0) < 0 ? l.reason ?? 1 : 1; by.set(r, (by.get(r) ?? 0) + v.short); }
  }
  s.short = round2(s.short); s.extra = round2(s.extra); s.net = round2(s.extra - s.short);
  s.reasons = REASONS.filter(r => by.has(r.id)).map(r => ({ name: r.name, value: round2(by.get(r.id)!) }));
  return s;
}

/** "12", "2.5", "=" (as the book); null = empty (not counted); undefined = not a quantity of this unit. */
export function parseCount(text: string, decimals: number, book: number): number | null | undefined {
  const t = text.replace(/[,\s]/g, '');
  if (!t) return null;
  if (t.includes('=')) return book < 0 ? 0 : book;
  if (!/^\d{1,10}(\.\d{0,4})?$/.test(t)) return undefined;
  const n = Number(t);
  return round4(n) === +n.toFixed(decimals) ? n : undefined;
}
export function setCount(l: CountLine, text: string): void {
  const n = parseCount(text, l.decimals ?? 0, l.bookQty);
  l.bad = n === undefined;
  l.text = text.includes('=') && n != null ? String(n) : text;
  l.countedQty = n ?? null;
}
/** The serial numbers of a line decide its count. */
export function countSerials(l: CountLine): void { l.countedQty = l.serials.filter(s => s.found).length; l.text = String(l.countedQty); l.bad = false; }
export function clearSerials(l: CountLine): void { l.serials = l.serials.filter(s => s.inBook); l.serials.forEach(s => s.found = false); l.countedQty = null; l.text = ''; }
/** Adds a number found: ticks it when the books have it. Returns the problem, or null. */
export function addSerial(l: CountLine, no: string, lines: CountLine[]): string | null {
  const t = no.trim();
  if (!t) return 'Type the serial number.';
  if (t.length > 60) return 'A serial number is at most 60 characters.';
  const same = (s: StockCountSerial) => s.serialNo.toUpperCase() === t.toUpperCase();
  const here = l.serials.find(same);
  if (here?.found) return `Serial number ${here.serialNo} is already ticked.`;
  if (lines.some(x => x !== l && x.itemId === l.itemId && x.serials.some(same))) return `Serial number ${t} is on another batch of ${l.itemName}.`;
  if (here) here.found = true; else l.serials.push({ serialNo: t, inBook: false, found: true });
  countSerials(l);
  return null;
}

export function filterLines(lines: CountLine[], chip: LineChip, find: string): CountLine[] {
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return lines.filter(l => {
    if (chip === 'open' && isCounted(l)) return false;
    if (chip === 'diff' && !isDifferent(l)) return false;
    if (!words.length) return true;
    const t = `${l.itemName ?? ''} ${l.itemCode ?? ''} ${l.barcode ?? ''} ${l.batchNo ?? ''} ${l.serials.map(s => s.serialNo).join(' ')}`.toLowerCase();
    return words.every(w => t.includes(w));
  });
}
/** What a scan (or Enter in Find) means: a serial number to tick, or the one line of a code, barcode or batch. */
export function scanned(lines: CountLine[], text: string): { line: CountLine; serialNo?: string } | null {
  const t = text.trim().toUpperCase();
  if (!t) return null;
  for (const line of lines) { const s = line.serials.find(x => x.serialNo.toUpperCase() === t); if (s) return { line, serialNo: s.serialNo }; }
  const exact = lines.filter(l => [l.barcode, l.itemCode, l.batchNo].some(x => (x ?? '').trim().toUpperCase() === t));
  if (exact.length === 1) return { line: exact[0] };
  const found = filterLines(lines, 'all', text);
  return found.length === 1 ? { line: found[0] } : null;
}

/** The books read again (another date or godown, or they moved): what is counted stays, against the new book. */
export function mergeSheet(now: CountLine[], sheet: StockCountLine[]): CountLine[] {
  const mine = new Map(now.filter(l => isCounted(l) || l.bad || l.added).map(l => [lineKey(l), l]));
  const out = sheet.map(s => {
    const l = toLine(s), m = mine.get(lineKey(l));
    if (!m) { l.countedQty = null; l.text = ''; l.reason = null; l.serials = l.serials.filter(x => x.inBook); l.serials.forEach(x => x.found = false); return l; }
    mine.delete(lineKey(l));
    l.text = m.text; l.bad = m.bad; l.countedQty = m.countedQty; l.reason = m.reason; l.added = m.added;
    if (l.trackSerial) {
      const found = m.serials.filter(x => x.found).map(x => x.serialNo);
      const book = l.serials.filter(x => x.inBook);
      l.serials = [...book.map(x => ({ ...x, found: found.some(f => f.toUpperCase() === x.serialNo.toUpperCase()) })),
        ...found.filter(f => !book.some(x => x.serialNo.toUpperCase() === f.toUpperCase())).map(serialNo => ({ serialNo, inBook: false, found: true }))];
    }
    return l;
  });
  // counted here, but the books have none of it now
  for (const m of mine.values()) out.push({ ...m, bookQty: 0, serials: m.serials.filter(x => x.found).map(x => ({ ...x, inBook: false })) });
  return out.sort((a, b) => (a.itemName ?? '').localeCompare(b.itemName ?? '') || (a.batchNo ?? '').localeCompare(b.batchNo ?? ''));
}

export function countProblem(c: StockCount, lines: CountLine[], today: string, lockedUpTo: string | null, adjust: boolean): string | null {
  if (!c.asOn) return 'Enter the date of the count.';
  if (isLockedDay(c.asOn, lockedUpTo)) return lockedMessage(lockedUpTo!);
  if (c.asOn > yearEnd(today)) return 'The date is after this financial year.';
  if (adjust && c.asOn > today) return `The stock on ${dmy(c.asOn)} can be adjusted from that day on. Save the count until then.`;
  if (!c.godownId) return 'Choose the godown.';
  const bad = lines.find(l => l.bad);
  if (bad) return `Type the counted quantity of ${bad.itemName} as a number${bad.decimals ? ` with at most ${bad.decimals} decimals` : ''}.`;
  const batch = lines.find(l => l.trackBatch && isCounted(l) && !(l.batchNo ?? '').trim());
  if (batch) return `Type the batch number of ${batch.itemName}.`;
  const keys = new Set<string>();
  for (const l of lines) { if (keys.has(lineKey(l))) return `${l.itemName}${l.batchNo ? ` (batch ${l.batchNo})` : ''} is on two lines.`; keys.add(lineKey(l)); }
  if (!lines.length) return 'There is nothing to count here. Add an item.';
  if (adjust && !lines.some(isCounted)) return 'Count at least one item first.';
  return null;
}

/** What is sent: a line not counted keeps its place only; one added here and left empty is not sent. */
export function toSave(c: StockCount, lines: CountLine[]): StockCount {
  return { stockCountId: c.stockCountId, asOn: c.asOn, godownId: c.godownId, itemGroupId: c.itemGroupId || null, allItems: c.allItems, countedBy: (c.countedBy ?? '').trim() || null,
    note: (c.note ?? '').trim() || null, status: c.status, version: c.version ?? null, seriesId: c.seriesId ?? null, manualNo: (c.manualNo ?? '').trim() || null,
    lines: lines.filter(l => isCounted(l) || !l.added).map(l => ({ itemId: l.itemId, itemName: l.itemName, batchNo: (l.batchNo ?? '').trim() || null, expiryDate: l.expiryDate || null, bookQty: l.bookQty, countedQty: l.countedQty,
      reason: (difference(l) ?? 0) < 0 ? l.reason ?? 1 : null, serials: isCounted(l) ? l.serials : [] })) };
}

export const signed = (n: number, text: (v: number) => string): string => (n > 0 ? '+' : n < 0 ? '−' : '') + text(Math.abs(n));
export const rowNet = (r: StockCountRow): number => round2(+(r.extraValue ?? 0) - +(r.shortValue ?? 0));

// ── History: each version is a snapshot of the correction ──
interface SnapItem { item?: string; batch?: string | null; book?: number; counted?: number; difference?: number; reason?: string | null; serialsOut?: string | null; serialsIn?: string | null; }
interface Snap { voucherNo?: string; voucherDate?: string; godown?: string; countedBy?: string | null; narration?: string | null; counted?: number; items?: SnapItem[]; reason?: string; }
const itemText = (i: SnapItem): string => [`${i.book} → ${i.counted}`, i.reason ?? '', i.serialsOut ? `out ${i.serialsOut}` : '', i.serialsIn ? `in ${i.serialsIn}` : ''].filter(Boolean).join(' · ');

export function countHistory(rows: VoucherAuditDto[]): { items: FinanceAuditDto[]; changes: Map<number, { field: string; old: string; new: string }[]> } {
  const asc = [...rows].sort((a, b) => a.version - b.version);
  const changes = new Map<number, { field: string; old: string; new: string }[]>();
  const v = (x: unknown) => (x === null || x === undefined || x === '' ? '—' : String(x));
  let p: Snap = {};
  for (const r of asc) {
    let s: Snap = {};
    try { s = JSON.parse(r.snapshot || '{}') ?? {}; } catch { /* an unreadable snapshot shows no fields */ }
    const list: { field: string; old: string; new: string }[] = [];
    if (r.action === 'X') list.push({ field: 'Cancelled', old: '', new: v(s.reason) });
    else {
      const add = (field: string, o: unknown, n: unknown) => { if (v(o) !== v(n)) list.push({ field, old: v(o), new: v(n) }); };
      add('Number', p.voucherNo, s.voucherNo);
      add('As on', p.voucherDate ? dmy(p.voucherDate) : null, s.voucherDate ? dmy(s.voucherDate) : null);
      add('Godown', p.godown, s.godown);
      add('Counted by', p.countedBy, s.countedBy);
      add('Lines counted', p.counted, s.counted);
      const name = (i: SnapItem) => (i.item ?? '') + (i.batch ? ` (${i.batch})` : '');
      const before = new Map((p.items ?? []).map(i => [name(i), itemText(i)])), after = new Map((s.items ?? []).map(i => [name(i), itemText(i)]));
      for (const k of new Set([...before.keys(), ...after.keys()])) add(k, before.get(k), after.get(k));
      add('Note', p.narration, s.narration);
      p = s;
    }
    changes.set(r.auditId, list);
  }
  return { changes, items: [...asc].reverse().map(r => ({ auditId: r.auditId, entityName: 'Voucher', entityId: 0, action: r.action, changes: '', userName: r.changedByName, at: r.changedAt })) };
}
