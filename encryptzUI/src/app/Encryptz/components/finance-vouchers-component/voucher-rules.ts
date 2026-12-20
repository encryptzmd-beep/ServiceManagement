import { FinanceAuditDto, INSTRUMENTS, VoucherAuditDto, VoucherDto, VoucherLineDto, VoucherRowDto } from '../../Models/FinanceModels';
import { money } from '../finance-ledgers-component/finance-masters';

/** The rules of the voucher screen (page 9). The API checks every one of them again. */

export const MAX_LINES = 100;
export const NARRATION_MAX = 500;
export const LINE_NARRATION_MAX = 200;

export type Side = 'D' | 'C';

/** Typed in the Dr / Cr box: D, Dr, By (debit) or C, Cr, To (credit). Anything else: null. */
export function sideOf(typed: string | null | undefined): Side | null {
  const t = (typed ?? '').trim().toLowerCase();
  if (!t) return null;
  if (t === 'd' || t === 'dr' || t === 'b' || t === 'by') return 'D';
  if (t === 'c' || t === 'cr' || t === 't' || t === 'to') return 'C';
  return null;
}

/** Rounded to paise. */
export function round2(n: number): number { return Math.round((+n || 0) * 100) / 100; }

export function totals(lines: Pick<VoucherLineDto, 'drCr' | 'amount'>[]): { dr: number; cr: number; diff: number } {
  let dr = 0, cr = 0;
  for (const l of lines) {
    const a = round2(+l.amount || 0);
    if (a <= 0) continue;
    if (l.drCr === 'C') cr += a; else dr += a;
  }
  dr = round2(dr); cr = round2(cr);
  return { dr, cr, diff: round2(dr - cr) };
}

/** "4,350.00 Dr", "0.00". */
export function sideText(n: number): string { return n === 0 ? '0.00' : `${money(n)} ${n > 0 ? 'Dr' : 'Cr'}`; }

export function blankLine(lineNum: number, drCr: Side = 'D', amount = 0): VoucherLineDto {
  return { lineNum, ledgerId: 0, ledgerName: '', trackBy: 0, drCr, amount, costCentreId: null, finProjectId: null, lineNarration: null };
}

/** The next line is offered with the difference, on the side that balances it (debit short → a credit line). */
export function offeredLine(lines: VoucherLineDto[]): VoucherLineDto {
  const t = totals(lines);
  const side: Side = t.diff > 0 ? 'C' : t.diff < 0 ? 'D' : (lines.length && lines[lines.length - 1].drCr === 'D' ? 'C' : 'D');
  return blankLine(lines.length + 1, side, Math.abs(t.diff));
}

/** A line the user has started: a ledger or an amount. */
export function lineUsed(l: VoucherLineDto): boolean { return l.ledgerId > 0 || (+l.amount || 0) > 0; }

/**
 * What the screen refuses before it asks the API (the same messages as the API). Empty lines are left out.
 * Returns the first problem, with the line it is on.
 */
export function voucherProblem(v: VoucherDto): { text: string; line?: number } | null {
  if (!v.voucherDate) return { text: 'Enter the date.' };
  if (!v.seriesId) return { text: 'Choose the series.' };
  const used = v.lines.filter(lineUsed);
  if (used.length < 2) return { text: 'A voucher needs at least two lines.' };
  if (used.length > MAX_LINES) return { text: `A voucher has at most ${MAX_LINES} lines.` };
  for (const l of used) {
    const n = v.lines.indexOf(l) + 1;
    if (!l.ledgerId) return { text: `Line ${n}: choose the ledger.`, line: n };
    if (!((+l.amount || 0) > 0)) return { text: `Line ${n}: enter the amount.`, line: n };
    if (l.trackBy === 1 && !l.costCentreId) return { text: `Line ${n}: choose the cost centre of ${l.ledgerName}.`, line: n };
    if (l.trackBy === 2 && !l.finProjectId) return { text: `Line ${n}: choose the project of ${l.ledgerName}.`, line: n };
  }
  const t = totals(used);
  if (t.diff !== 0) return { text: `Debit and credit must be equal: difference ${sideText(t.diff)}.` };
  if ((v.narration ?? '').length > NARRATION_MAX) return { text: `The narration has at most ${NARRATION_MAX} characters.` };
  return null;
}

/** What is sent: used lines only, numbered 1, 2, 3 … */
export function toSave(v: VoucherDto): VoucherDto {
  const lines = v.lines.filter(lineUsed).map((l, i) => ({
    ...l, lineNum: i + 1, amount: round2(+l.amount || 0),
    costCentreId: l.trackBy === 1 ? l.costCentreId ?? null : null,
    finProjectId: l.trackBy === 2 ? l.finProjectId ?? null : null,
    lineNarration: (l.lineNarration ?? '').trim() || null,
    ...instrumentOf(l),
  }));
  return { ...v, reference: (v.reference ?? '').trim() || null, narration: (v.narration ?? '').trim() || null, manualNo: (v.manualNo ?? '').trim() || null, lines };
}

/** A bank line keeps its instrument (no number and no type: none); other lines never carry one. */
export function instrumentOf(l: VoucherLineDto): Pick<VoucherLineDto, 'instrumentType' | 'instrumentNo' | 'instrumentDate'> {
  const no = (l.instrumentNo ?? '').trim() || null;
  const type = l.instrumentType || null;
  if (l.ledgerKind !== 2 || (!no && !type)) return { instrumentType: null, instrumentNo: null, instrumentDate: null };
  return { instrumentType: type, instrumentNo: no, instrumentDate: l.instrumentDate ? ymd(l.instrumentDate) : null };
}

/** "Cheque 000231 · 20-12-2026" */
export function instrumentText(l: Pick<VoucherLineDto, 'instrumentType' | 'instrumentNo' | 'instrumentDate'>): string {
  if (!l.instrumentType && !l.instrumentNo) return '';
  const name = INSTRUMENTS.find(x => x.id === l.instrumentType)?.name ?? 'Other';
  return [name + (l.instrumentNo ? ' ' + l.instrumentNo : ''), l.instrumentDate ? dmy(l.instrumentDate) : ''].filter(Boolean).join(' · ');
}

/** The list's Ledgers column: "Rent Expense → Federal Bank + 1 more". */
export function ledgersText(r: Pick<VoucherRowDto, 'firstDebit' | 'firstCredit' | 'lineCount'>): { text: string; more: number } {
  const text = [r.firstDebit, r.firstCredit].filter(Boolean).join(' → ');
  return { text, more: Math.max(0, (r.lineCount || 0) - 2) };
}

/** yyyy-MM-dd of a date (local), or of the API's "2026-12-20T00:00:00". */
export function ymd(d: Date | string | null | undefined): string {
  if (!d) return '';
  if (typeof d === 'string') return d.slice(0, 10);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** dd-MM-yyyy */
export function dmy(d: string | null | undefined): string {
  const s = ymd(d);
  return s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : '';
}

export type Period = 'today' | 'month' | 'fy' | 'range';
export const PERIODS: { id: Period; name: string }[] = [
  { id: 'today', name: 'Today' }, { id: 'month', name: 'This month' }, { id: 'fy', name: 'This FY' }, { id: 'range', name: 'From – To' },
];

/** The dates of a period chip. The FY runs April – March. */
export function periodRange(p: Period, today: Date, range: { from: string; to: string }): { from: string; to: string } {
  if (p === 'today') return { from: ymd(today), to: ymd(today) };
  if (p === 'month') return { from: ymd(new Date(today.getFullYear(), today.getMonth(), 1)), to: ymd(new Date(today.getFullYear(), today.getMonth() + 1, 0)) };
  if (p === 'fy') {
    const y = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
    return { from: `${y}-04-01`, to: `${y + 1}-03-31` };
  }
  return { from: range.from, to: range.to };
}

// ── History: each version is a snapshot; a change is the difference with the version before ──

interface SnapLine { lineNum: number; ledger?: string; drCr?: string; amount?: number; costCentre?: string | null; project?: string | null; lineNarration?: string | null;
  instrument?: string | null; instrumentNo?: string | null; instrumentDate?: string | null; }
interface Snap { voucherNo?: string; voucherDate?: string; reference?: string | null; narration?: string | null; amount?: number; lines?: SnapLine[]; reason?: string; }

function parse(s: string | null | undefined): Snap {
  try { return (JSON.parse(s || '{}') ?? {}) as Snap; } catch { return {}; }
}

/** "Dr Rent Expense 25,000.00 · Koratty › General · ✎ rent" */
export function snapLineText(l: SnapLine | undefined): string {
  if (!l) return '—';
  return [
    `${l.drCr === 'C' ? 'Cr' : 'Dr'} ${l.ledger ?? ''} ${money(+(l.amount ?? 0))}`,
    l.project || l.costCentre || '',
    l.lineNarration ? '✎ ' + l.lineNarration : '',
    l.instrument || l.instrumentNo ? [l.instrument ?? 'Other', l.instrumentNo ?? '', l.instrumentDate ? dmy(l.instrumentDate) : ''].filter(Boolean).join(' ') : '',
  ].filter(Boolean).join(' · ');
}

/** The voucher's versions as History rows (newest first), with the fields that changed from the version before. */
export function voucherHistory(rows: VoucherAuditDto[]): { items: FinanceAuditDto[]; changes: Map<number, { field: string; old: string; new: string }[]> } {
  const asc = [...rows].sort((a, b) => a.version - b.version);
  const changes = new Map<number, { field: string; old: string; new: string }[]>();
  let prev: Snap | null = null;
  for (const r of asc) {
    const s = parse(r.snapshot);
    const list: { field: string; old: string; new: string }[] = [];
    const v = (x: unknown) => (x === null || x === undefined || x === '' ? '—' : String(x));
    if (r.action === 'X') {
      list.push({ field: 'Reason', old: '', new: v(s.reason) });
    } else {
      const p: Snap = prev ?? {};
      const add = (field: string, o: unknown, n: unknown) => { if (r.action === 'C' || v(o) !== v(n)) list.push({ field, old: v(o), new: v(n) }); };
      add('Number', p.voucherNo, s.voucherNo);
      add('Date', p.voucherDate ? dmy(p.voucherDate) : null, s.voucherDate ? dmy(s.voucherDate) : null);
      add('Reference', p.reference, s.reference);
      add('Amount', p.amount != null ? money(+p.amount) : null, s.amount != null ? money(+s.amount) : null);
      const n = Math.max(p.lines?.length ?? 0, s.lines?.length ?? 0);
      for (let i = 0; i < n; i++) {
        const o = p.lines?.[i], c = s.lines?.[i];
        const ot = o ? snapLineText(o) : '—', ct = c ? snapLineText(c) : '—';
        if (r.action === 'C' || ot !== ct) list.push({ field: `Line ${i + 1}`, old: ot, new: ct });
      }
      add('Narration', p.narration, s.narration);
      prev = s;
    }
    changes.set(r.auditId, list);
  }
  const items: FinanceAuditDto[] = [...asc].reverse().map(r => ({
    auditId: r.auditId, entityName: 'Voucher', entityId: 0, action: r.action, changes: '', userName: r.changedByName, at: r.changedAt,
  }));
  return { items, changes };
}
