import { ALLOC, BillAllocationDto, FinanceAuditDto, INSTRUMENTS, OpenBillDto, VOUCHER_TYPE, VoucherAuditDto, VoucherDto, VoucherLineDto, VoucherRowDto } from '../../Models/FinanceModels';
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
  if (hasHeaderLine(v.voucherTypeId)) return cashBankProblem(v);
  if (isNote(v.voucherTypeId)) return noteProblem(v);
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

/** What is sent: used lines only, numbered 1, 2, 3 … (a Receipt / Payment keeps its first line, the Received in / Paid from, with the total). */
export function toSave(v: VoucherDto): VoucherDto {
  const header = hasFirstLine(v.voucherTypeId);
  const receipt = v.voucherTypeId === VOUCHER_TYPE.receipt;
  const src = header ? withHeaderTotal(v).lines.filter((l, i) => i === 0 || lineUsed(l)) : v.lines.filter(lineUsed);
  const lines = src.map((l, i) => ({
    ...l, lineNum: i + 1, amount: round2(+l.amount || 0),
    costCentreId: l.trackBy === 1 ? l.costCentreId ?? null : null,
    finProjectId: l.trackBy === 2 ? l.finProjectId ?? null : null,
    lineNarration: (l.lineNarration ?? '').trim() || null,
    ...instrumentOf(l),
    drawnOn: receipt && l.ledgerKind === 2 ? (l.drawnOn ?? '').trim() || null : null,
    allocations: cleanAllocations(l),
  }));
  return { ...v, noteReason: isNote(v.voucherTypeId) ? v.noteReason ?? null : null, reference: (v.reference ?? '').trim() || null, narration: (v.narration ?? '').trim() || null, manualNo: (v.manualNo ?? '').trim() || null, lines };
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
  instrument?: string | null; instrumentNo?: string | null; instrumentDate?: string | null; drawnOn?: string | null;
  allocations?: { type?: string; refNo?: string | null; amount?: number }[] | null; }
interface Snap { voucherNo?: string; voucherDate?: string; reference?: string | null; narration?: string | null; amount?: number; lines?: SnapLine[]; reason?: string; event?: string; }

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
    l.drawnOn ? 'drawn on ' + l.drawnOn : '',
    (l.allocations ?? []).map(a => [a.type ?? '', a.refNo ?? '', money(+(a.amount ?? 0))].filter(Boolean).join(' ')).join(', '),
  ].filter(Boolean).join(' · ');
}

/** The voucher's versions as History rows (newest first), with the fields that changed from the version before. */
export function voucherHistory(rows: VoucherAuditDto[], type = 0): { items: FinanceAuditDto[]; changes: Map<number, { field: string; old: string; new: string }[]> } {
  const asc = [...rows].sort((a, b) => a.version - b.version);
  const changes = new Map<number, { field: string; old: string; new: string }[]>();
  let prev: Snap | null = null;
  for (const r of asc) {
    const s = parse(r.snapshot);
    const list: { field: string; old: string; new: string }[] = [];
    const v = (x: unknown) => (x === null || x === undefined || x === '' ? '—' : String(x));
    if (r.action === 'X') {
      list.push({ field: 'Reason', old: '', new: v(s.reason) });
    } else if (s.event) {
      // approved in Approvals: nothing of the voucher changed
      list.push({ field: s.event, old: '', new: s.reason ? v(s.reason) : '' });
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
        if (r.action === 'C' || ot !== ct) list.push({ field: lineLabel(type, i + 1), old: ot, new: ct });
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

// ── Receipt (page 11) / Payment (page 12): line 1 is the cash / bank header (Received in Dr / Paid from Cr); the others take the other side ──

/** A Receipt or a Payment: its first line is the cash / bank header. */
export function hasHeaderLine(type: number): boolean { return type === VOUCHER_TYPE.receipt || type === VOUCHER_TYPE.payment; }

/** A Credit or Debit Note (page 21): its first line is the party, and it has a reason. */
export function isNote(type: number): boolean { return type === VOUCHER_TYPE.creditNote || type === VOUCHER_TYPE.debitNote; }

/** Its first line is a header (Received in / Paid from / Party) and carries the total of the lines below it. */
export function hasFirstLine(type: number): boolean { return hasHeaderLine(type) || isNote(type); }

/** The side of the lines below the header: a receipt's and a debit note's are credits; a payment's and a credit note's debits. */
export function bodySide(type: number): Side { return type === VOUCHER_TYPE.payment || type === VOUCHER_TYPE.creditNote ? 'D' : 'C'; }

/** "Received in" / "Paid from" / "Party", "Line 1", "Line 2" … : the first line of a Receipt / Payment / note is its header. */
export function lineLabel(type: number, lineNum: number): string {
  if (!hasFirstLine(type)) return `Line ${lineNum}`;
  return lineNum === 1 ? (type === VOUCHER_TYPE.receipt ? 'Received in' : type === VOUCHER_TYPE.payment ? 'Paid from' : 'Party') : `Line ${lineNum - 1}`;
}

/** "INV-0412" or "INV-0412, INV-0448": the bills a note's party line settles. */
export function againstText(l: Pick<VoucherLineDto, 'allocations'> | undefined): string {
  return (l?.allocations ?? []).filter(a => a.allocType === ALLOC.against && (+a.amount || 0) > 0).map(a => a.refNo ?? '').filter(Boolean).join(', ');
}

/** The header line carries the total of the lines below it, on the other side. */
export function withHeaderTotal(v: VoucherDto): VoucherDto {
  if (!hasFirstLine(v.voucherTypeId) || !v.lines.length) return v;
  const total = round2(v.lines.slice(1).filter(lineUsed).reduce((s, l) => s + (+l.amount || 0), 0));
  const side = bodySide(v.voucherTypeId);
  v.lines[0].drCr = side === 'C' ? 'D' : 'C';
  v.lines[0].amount = total;
  v.lines.slice(1).forEach(l => l.drCr = side);
  return v;
}

/** Allocated so far on a line, and what is left of its amount. */
export function allocTotals(l: Pick<VoucherLineDto, 'amount' | 'allocations'>): { allocated: number; left: number } {
  const allocated = round2((l.allocations ?? []).reduce((s, a) => s + (+a.amount || 0), 0));
  return { allocated, left: round2((+l.amount || 0) - allocated) };
}

/** The allocation of a bill on the line, if it has one. */
export function allocOf(l: Pick<VoucherLineDto, 'allocations'>, b: Pick<OpenBillDto, 'openingBillId' | 'allocationId'>): BillAllocationDto | undefined {
  return (l.allocations ?? []).find(a => a.allocType === ALLOC.against
    && ((b.openingBillId && a.openingBillId === b.openingBillId) || (b.allocationId && a.againstAllocationId === b.allocationId)));
}

/** Ticks a bill: its pending, or what is left of the line when that is less. Unticks: removed. */
export function toggleBill(l: VoucherLineDto, b: OpenBillDto): void {
  const had = allocOf(l, b);
  if (had) { l.allocations = (l.allocations ?? []).filter(a => a !== had); return; }
  const left = allocTotals(l).left;
  const amount = round2(Math.min(+b.pending, left > 0 ? left : +b.pending));
  l.allocations = [...(l.allocations ?? []), {
    allocType: ALLOC.against, openingBillId: b.openingBillId ?? null, againstAllocationId: b.allocationId ?? null, amount,
    refNo: b.refNo ?? null, billDate: b.refDate, billDueDate: b.dueDate ?? null,
  }];
}

/** What is sent: rows with an amount; Against keeps only its bill, New ref its number and due date, Advance its number. */
export function cleanAllocations(l: VoucherLineDto): BillAllocationDto[] {
  return (l.allocations ?? []).filter(a => (+a.amount || 0) > 0).map(a => ({
    allocType: a.allocType, amount: round2(+a.amount),
    refNo: a.allocType === ALLOC.newRef || a.allocType === ALLOC.advance ? (a.refNo ?? '').trim() || null : null,
    dueDate: a.allocType === ALLOC.newRef && a.dueDate ? ymd(a.dueDate) : null,
    openingBillId: a.allocType === ALLOC.against ? a.openingBillId ?? null : null,
    againstAllocationId: a.allocType === ALLOC.against ? a.againstAllocationId ?? null : null,
  }));
}

export const ALLOC_NAMES: Record<number, string> = { 1: 'Against', 2: 'New ref', 3: 'Advance', 4: 'On account' };

/** "Against INV-0412 12,500.00 · On account 2,500.00" */
export function allocText(l: Pick<VoucherLineDto, 'allocations'>): string {
  return (l.allocations ?? []).map(a => [ALLOC_NAMES[a.allocType] ?? '', a.allocType === ALLOC.onAccount ? '' : a.refNo ?? '', money(+a.amount)].filter(Boolean).join(' ')).join(' · ');
}

/** Days past the due date (0 when not due yet). */
export function overdueDays(due: string | null | undefined, today: Date): number {
  if (!due) return 0;
  const d = new Date(ymd(due) + 'T00:00:00');
  const t = new Date(ymd(today) + 'T00:00:00');
  return Math.max(0, Math.round((t.getTime() - d.getTime()) / 86400000));
}

/** Credit / Debit Note: the party (a customer or supplier), the reason, and lines that are neither the party nor cash / bank. */
function noteProblem(v: VoucherDto): { text: string; line?: number } | null {
  const head = v.lines[0];
  if (!head?.ledgerId) return { text: 'Choose the party the note is for.', line: 1 };
  if (head.ledgerKind != null && head.ledgerKind !== 1) return { text: 'The party must be a customer or supplier ledger (Sundry Debtors / Creditors or their sub-groups).', line: 1 };
  if (!v.noteReason) return { text: 'Choose the reason.' };
  const used = v.lines.slice(1).filter(lineUsed);
  if (!used.length) return { text: 'Enter what the note is for: at least one line.', line: 2 };
  if (used.length > MAX_LINES) return { text: `A voucher has at most ${MAX_LINES} lines.` };
  for (const l of used) {
    const n = v.lines.indexOf(l) + 1;
    const at = lineLabel(v.voucherTypeId, n);
    if (!l.ledgerId) return { text: `${at}: choose the ledger.`, line: n };
    if (l.ledgerId === head.ledgerId || l.ledgerKind === 2 || l.ledgerKind === 3) return { text: 'A line cannot be the party itself or a cash / bank ledger (use a Receipt or Payment).', line: n };
    if (!((+l.amount || 0) > 0)) return { text: `${at}: enter the amount.`, line: n };
    if (l.trackBy === 1 && !l.costCentreId) return { text: `${at}: choose the cost centre of ${l.ledgerName}.`, line: n };
    if (l.trackBy === 2 && !l.finProjectId) return { text: `${at}: choose the project of ${l.ledgerName}.`, line: n };
  }
  const total = round2(used.reduce((s, l) => s + (+l.amount || 0), 0));
  const allocs = (head.allocations ?? []).filter(a => (+a.amount || 0) > 0);
  if (allocs.length) {
    const t = allocTotals({ amount: total, allocations: allocs });
    if (t.left !== 0) return { text: `Allocate ${money(total)} on the party: ${money(Math.abs(t.left))} ${t.left > 0 ? 'is left' : 'too much'}.`, line: 1 };
    if (allocs.some(a => a.allocType === ALLOC.newRef && !(a.refNo ?? '').trim())) return { text: 'Party: type the number of the new reference.', line: 1 };
  }
  if ((v.narration ?? '').length > NARRATION_MAX) return { text: `The narration has at most ${NARRATION_MAX} characters.` };
  return null;
}

function cashBankProblem(v: VoucherDto): { text: string; line?: number } | null {
  const receipt = v.voucherTypeId === VOUCHER_TYPE.receipt;
  const head = v.lines[0];
  if (!head?.ledgerId) return { text: `Choose where the money is ${receipt ? 'received' : 'paid from'}: a cash or bank ledger.`, line: 1 };
  if (head.ledgerKind !== 2 && head.ledgerKind !== 3) return { text: `${lineLabel(v.voucherTypeId, 1)} must be a cash or bank ledger.`, line: 1 };
  const used = v.lines.slice(1).filter(lineUsed);
  if (!used.length) return { text: `Enter who the money is ${receipt ? 'received from' : 'paid to'}.`, line: 2 };
  if (used.length > MAX_LINES) return { text: `A voucher has at most ${MAX_LINES} lines.` };
  for (const l of used) {
    const n = v.lines.indexOf(l) + 1;
    const at = lineLabel(v.voucherTypeId, n);
    if (!l.ledgerId) return { text: `${at}: choose the ledger.`, line: n };
    if (l.ledgerKind === 2 || l.ledgerKind === 3) return { text: `${l.ledgerName} is a ${l.ledgerKind === 2 ? 'bank' : 'cash'} ledger. Use Contra to move money between cash and bank.`, line: n };
    if (!((+l.amount || 0) > 0)) return { text: `${at}: enter the amount.`, line: n };
    if (l.trackBy === 1 && !l.costCentreId) return { text: `${at}: choose the cost centre of ${l.ledgerName}.`, line: n };
    if (l.trackBy === 2 && !l.finProjectId) return { text: `${at}: choose the project of ${l.ledgerName}.`, line: n };
    const allocs = (l.allocations ?? []).filter(a => (+a.amount || 0) > 0);
    if (allocs.length) {
      const t = allocTotals({ amount: l.amount, allocations: allocs });
      if (t.left !== 0) return { text: `Allocate ${money(+l.amount)} on ${at.toLowerCase()}: ${money(Math.abs(t.left))} ${t.left > 0 ? 'is left' : 'too much'}.`, line: n };
      if (allocs.some(a => a.allocType === ALLOC.newRef && !(a.refNo ?? '').trim())) return { text: `${at}: type the number of the new reference.`, line: n };
    }
  }
  if ((v.narration ?? '').length > NARRATION_MAX) return { text: `The narration has at most ${NARRATION_MAX} characters.` };
  return null;
}

/** Books lock (Finance › Settings › Books Lock): a voucher dated on or before the lock date is closed: no add, edit or cancel. */
export function isLockedDay(date?: string | null, lockedUpTo?: string | null): boolean {
  return !!date && !!lockedUpTo && date.substring(0, 10) <= lockedUpTo.substring(0, 10);
}
/** The refusal, in the API's words. */
export function lockedMessage(lockedUpTo: string): string {
  const d = lockedUpTo.substring(0, 10);
  return `Books are locked up to ${d.substring(8, 10)}-${d.substring(5, 7)}-${d.substring(0, 4)}. Choose a later date, or reopen the books for correction.`;
}
