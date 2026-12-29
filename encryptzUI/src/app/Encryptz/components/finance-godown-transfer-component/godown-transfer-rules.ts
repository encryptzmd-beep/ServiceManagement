import { FinanceAuditDto, GodownDto, VoucherAuditDto } from '../../Models/FinanceModels';
import { GodownStockRow, GodownTransfer, GodownTransferLine, GodownTransferRow } from '../../Models/GodownTransferModels';
import { qtyText } from '../finance-orders-component/order-rules';
import { dmy, isLockedDay, lockedMessage } from '../finance-vouchers-component/voucher-rules';

/** Godown Transfer (page 40, approved mock docs/mockups/finance-godown-transfer.html). The server's GodownTransferRules and fin.sp_GodownTransfer_Save check the same. */

export const CANCELLED = 3;
export const statusName = (s: number): string => s === CANCELLED ? 'Cancelled' : 'Moved';
export const statusClass = (s: number): string => s === CANCELLED ? 'can' : 'done';

/** A line on screen: what is there, what is typed; serials = those that move, have = those in the From godown. */
export interface MoveLine extends GodownTransferLine { /** Filled from a BOM: how many serial numbers to tick. */ need?: number; fromQty: number; toQty: number; have: string[]; text: string; bad?: boolean; }

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const round4 = (n: number): number => Math.round((n + Number.EPSILON) * 10000) / 10000;
const up = (s: string | null | undefined): string => (s ?? '').trim().toUpperCase();

export const lineKey = (l: { itemId: number; batchNo?: string | null }): string => `${l.itemId}|${up(l.batchNo)}`;
export const itemText = (l: { itemName?: string | null; itemCode?: string | null }): string => (l.itemName ?? '') + (l.itemCode ? ` (${l.itemCode})` : '');
export const batchText = (l: { batchNo?: string | null; expiryDate?: string | null }): string => l.batchNo ? `${l.batchNo}${l.expiryDate ? ', exp ' + dmy(l.expiryDate) : ''}` : '';

/** In transit (9) belongs to branch transfers, a job worker's godown (5) to Job Work. */
export const usable = (g: GodownDto): boolean => g.isActive && g.kind !== 9 && g.kind !== 5;

/** A godown a voucher can choose: the usable ones, and the one it was saved with. */
export const godownOffered = (g: GodownDto, doc?: { godownId?: number | null; items?: { godownId?: number | null }[] | null } | null): boolean =>
  usable(g) || (g.isActive && !!doc && (doc.godownId === g.godownId || !!doc.items?.some(i => i.godownId === g.godownId)));

export function fromStock(r: GodownStockRow): MoveLine {
  return { ...r, fromQty: +r.fromQty, toQty: +r.toQty, unitCost: r.unitCost == null ? null : +r.unitCost, expiryDate: r.expiryDate ? r.expiryDate.substring(0, 10) : null,
    qty: 0, have: r.serials ?? [], serials: [], text: '' };
}
/** A saved line; what the godowns have is read when it is changed. */
export function fromSaved(l: GodownTransferLine): MoveLine {
  return { ...l, qty: +l.qty, unitCost: l.unitCost == null ? null : +l.unitCost, value: l.value == null ? null : +l.value, expiryDate: l.expiryDate ? l.expiryDate.substring(0, 10) : null,
    fromQty: 0, toQty: 0, have: [], serials: [...(l.serials ?? [])], text: String(+l.qty) };
}
/** The stock read again (another date or godown): what is typed stays. */
export function mergeStock(lines: MoveLine[], rows: GodownStockRow[]): MoveLine[] {
  const by = new Map(rows.map(r => [lineKey(r), r]));
  return lines.map(l => {
    const r = by.get(lineKey(l));
    if (!r) return { ...l, fromQty: 0, toQty: 0, have: [] };
    const s = fromStock(r);
    return { ...s, qty: l.qty, text: l.text, bad: l.bad, serials: l.serials, need: l.need };
  });
}

/** "12", "2.5", "=" (all of it); 0 = empty; undefined = not a quantity of this unit. */
export function parseQty(text: string, decimals: number, all: number): number | undefined {
  const t = text.replace(/[,\s]/g, '');
  if (!t) return 0;
  if (t.includes('=')) return Math.max(0, all);
  if (!/^\d{1,10}(\.\d{0,4})?$/.test(t)) return undefined;
  const n = Number(t);
  return round4(n) === +n.toFixed(decimals) ? n : undefined;
}
export function setQty(l: MoveLine, text: string): void {
  const n = parseQty(text, l.decimals ?? 0, l.fromQty);
  l.bad = n === undefined;
  l.text = text.includes('=') && n !== undefined ? (n ? String(n) : '') : text;
  l.qty = n ?? 0;
}
/** The ticked serial numbers decide the quantity. */
export function setSerials(l: MoveLine, serials: string[]): void { l.serials = serials; l.qty = serials.length; l.text = serials.length ? String(serials.length) : ''; l.bad = false; }
export function tickSerial(l: MoveLine, no: string): void {
  const on = l.serials.some(s => up(s) === up(no));
  setSerials(l, on ? l.serials.filter(s => up(s) !== up(no)) : [...l.serials, no]);
}
export const takeAll = (l: MoveLine): void => { if (l.trackSerial) setSerials(l, [...l.have]); else setQty(l, '='); };
/** Those in the godown, then those ticked that are no longer there. */
export const serialRows = (l: MoveLine): { no: string; on: boolean; gone: boolean }[] => [
  ...l.have.map(no => ({ no, on: l.serials.some(s => up(s) === up(no)), gone: false })),
  ...l.serials.filter(s => !l.have.some(h => up(h) === up(s))).map(no => ({ no, on: true, gone: true }))];

export const left = (l: MoveLine): number => round4(l.fromQty - l.qty);
export const after = (l: MoveLine): number => round4(l.toQty + l.qty);
export const lineValue = (l: MoveLine, saved: boolean): number => saved ? +(l.value ?? 0) : round2(l.qty * +(l.unitCost ?? 0));

export interface MoveSum { lines: number; qty: string; value: number; }
/** Quantities of different units are not added together. */
export function sumMoves(lines: MoveLine[], saved: boolean): MoveSum {
  const units = new Map<string, number>();
  for (const l of lines) if (l.qty) units.set(l.unitSymbol ?? '', round4((units.get(l.unitSymbol ?? '') ?? 0) + l.qty));
  return { lines: lines.length, qty: [...units].map(([u, n]) => `${qtyText(n)} ${u}`.trim()).join(', ') || '0', value: round2(lines.reduce((t, l) => t + lineValue(l, saved), 0)) };
}

export function matches(l: { itemName?: string | null; itemCode?: string | null; barcode?: string | null; batchNo?: string | null; have?: string[]; serials?: string[] }, find: string): boolean {
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const t = `${l.itemName ?? ''} ${l.itemCode ?? ''} ${l.barcode ?? ''} ${l.batchNo ?? ''} ${(l.have ?? l.serials ?? []).join(' ')}`.toLowerCase();
  return words.every(w => t.includes(w));
}
/** What a scan means: a serial number of the From godown, or the one row of a barcode, code or batch. */
export function scanned(rows: GodownStockRow[], text: string): { row: GodownStockRow; serialNo?: string } | null {
  const t = up(text);
  if (!t) return null;
  for (const row of rows) { const s = (row.serials ?? []).find(x => up(x) === t); if (s) return { row, serialNo: s }; }
  const exact = rows.filter(r => [r.barcode, r.itemCode, r.batchNo].some(x => up(x) === t));
  if (exact.length === 1) return { row: exact[0] };
  const found = rows.filter(r => matches(r, text));
  return found.length === 1 ? { row: found[0] } : null;
}

export function transferProblem(t: GodownTransfer, lines: MoveLine[], today: string, lockedUpTo: string | null, fromName: string): string | null {
  if (!t.voucherDate) return 'Enter the date.';
  if (isLockedDay(t.voucherDate, lockedUpTo)) return lockedMessage(lockedUpTo!);
  if (t.voucherDate > today) return 'Goods cannot be moved on a future date.';
  if (!t.fromGodownId) return 'Choose the godown the goods leave.';
  if (!t.toGodownId) return 'Choose the godown the goods go into.';
  if (t.fromGodownId === t.toGodownId) return 'Choose two different godowns.';
  if (!lines.length) return 'Add at least one item to move.';
  for (const l of lines) {
    const name = `${l.itemName}${l.batchNo ? ` (batch ${l.batchNo})` : ''}`;
    if (l.bad) return `Type the quantity of ${name} as a number${l.decimals ? ` with at most ${l.decimals} decimals` : ''}.`;
    if (l.trackSerial) {
      if (!l.serials.length) return `Tick the serial numbers of ${name} that move.`;
      const gone = serialRows(l).find(s => s.gone);
      if (gone) return `Serial number ${gone.no} of ${name} is not in ${fromName}.`;
    }
    if (!(l.qty > 0)) return `Type the quantity of ${name}.`;
  }
  return null;
}
export function toSave(t: GodownTransfer, lines: MoveLine[]): GodownTransfer {
  return { voucherId: t.voucherId, voucherDate: t.voucherDate, fromGodownId: t.fromGodownId, toGodownId: t.toGodownId, movedBy: (t.movedBy ?? '').trim() || null, note: (t.note ?? '').trim() || null,
    status: t.status, version: t.version ?? null, seriesId: t.seriesId ?? null, manualNo: (t.manualNo ?? '').trim() || null,
    lines: lines.map(l => ({ itemId: l.itemId, itemName: l.itemName, batchNo: l.batchNo || null, qty: l.qty, serials: l.trackSerial ? l.serials : [] })) };
}
export const rowItems = (r: GodownTransferRow): string => (r.firstItem ?? '') + (r.lines > 1 ? ` + ${r.lines - 1} more` : '');

// ── History: each version is a snapshot of the transfer ──
interface SnapItem { item?: string; batch?: string | null; qty?: number; unit?: string; serials?: string | null; }
interface Snap { voucherNo?: string; voucherDate?: string; fromGodown?: string; toGodown?: string; movedBy?: string | null; narration?: string | null; items?: SnapItem[]; reason?: string; }

export function transferHistory(rows: VoucherAuditDto[]): { items: FinanceAuditDto[]; changes: Map<number, { field: string; old: string; new: string }[]> } {
  const asc = [...rows].sort((a, b) => a.version - b.version);
  const changes = new Map<number, { field: string; old: string; new: string }[]>();
  const v = (x: unknown) => (x === null || x === undefined || x === '' ? '—' : String(x));
  const name = (i: SnapItem) => (i.item ?? '') + (i.batch ? ` (${i.batch})` : '');
  const text = (i: SnapItem) => `${qtyText(i.qty ?? 0)} ${i.unit ?? ''}${i.serials ? ' · ' + i.serials : ''}`;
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
      add('From', p.fromGodown, s.fromGodown);
      add('To', p.toGodown, s.toGodown);
      add('Moved by', p.movedBy, s.movedBy);
      const before = new Map((p.items ?? []).map(i => [name(i), text(i)])), now = new Map((s.items ?? []).map(i => [name(i), text(i)]));
      for (const k of new Set([...before.keys(), ...now.keys()])) add(k, before.get(k), now.get(k));
      add('Note', p.narration, s.narration);
      p = s;
    }
    changes.set(r.auditId, list);
  }
  return { changes, items: [...asc].reverse().map(r => ({ auditId: r.auditId, entityName: 'Voucher', entityId: 0, action: r.action, changes: '', userName: r.changedByName, at: r.changedAt })) };
}
