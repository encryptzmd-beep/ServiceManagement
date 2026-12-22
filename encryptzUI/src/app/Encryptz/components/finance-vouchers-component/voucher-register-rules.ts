import { VOUCHER_TYPE, VoucherRegisterMonthDto, VoucherRegisterRowDto } from '../../Models/FinanceModels';
import { dmy, instrumentText } from './voucher-rules';

/** The register's period chips: This FY by default. */
export type RegPeriod = 'month' | 'fy' | 'range';
export const REG_PERIODS: { id: RegPeriod; name: string; short: string }[] = [
  { id: 'month', name: 'This month', short: 'Month' }, { id: 'fy', name: 'This FY', short: 'FY' }, { id: 'range', name: 'From – To', short: 'From–To' },
];

/** The voucher types of the register's chips, in Tally's order (the pages built so far). */
export const REG_TYPES: { id: number; name: string; short: string; letter: string }[] = [
  { id: VOUCHER_TYPE.journal, name: 'Journal', short: 'Jrnl', letter: 'J' }, { id: VOUCHER_TYPE.contra, name: 'Contra', short: 'Contra', letter: 'C' },
  { id: VOUCHER_TYPE.receipt, name: 'Receipt', short: 'Rcpt', letter: 'R' }, { id: VOUCHER_TYPE.payment, name: 'Payment', short: 'Pymt', letter: 'P' },
  { id: VOUCHER_TYPE.creditNote, name: 'Credit Note', short: 'CN', letter: 'CN' }, { id: VOUCHER_TYPE.debitNote, name: 'Debit Note', short: 'DN', letter: 'DN' },
];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** 202612 → "December 2026". */
export function monthName(ym: number): string { return `${MONTHS[(ym % 100) - 1] ?? ''} ${Math.floor(ym / 100)}`; }

/** A line of the month table: one month, or a run of empty months shown as one ("May – November 2026"). */
export interface MonthLine { key: string; name: string; from: string; to: string; empty: boolean; vouchers: number; cancelled: number; amount: number; byType: Record<number, number>; month: VoucherRegisterMonthDto | null; }

export function monthLines(months: VoucherRegisterMonthDto[]): MonthLine[] {
  const out: MonthLine[] = [];
  let run: VoucherRegisterMonthDto[] = [];
  const flush = () => {
    if (!run.length) return;
    const a = run[0], b = run[run.length - 1];
    const sameYear = Math.floor(a.ym / 100) === Math.floor(b.ym / 100);
    const name = run.length === 1 ? monthName(a.ym)
      : `${MONTHS[(a.ym % 100) - 1]}${sameYear ? '' : ' ' + Math.floor(a.ym / 100)} – ${monthName(b.ym)}`;
    out.push({ key: `e${a.ym}`, name, from: a.from, to: b.to, empty: true, vouchers: 0, cancelled: 0, amount: 0, byType: {}, month: null });
    run = [];
  };
  for (const m of months) {
    if (!m.vouchers && !m.cancelled) { run.push(m); continue; }
    flush();
    const byType: Record<number, number> = {};
    for (const t of m.byType) byType[t.voucherTypeId] = t.vouchers;
    out.push({ key: `m${m.ym}`, name: monthName(m.ym), from: m.from, to: m.to, empty: false, vouchers: m.vouchers, cancelled: m.cancelled, amount: +m.amount, byType, month: m });
  }
  flush();
  return out;
}

/** "J 4 · C 2 · R 4 · P 4" of a month's (or the period's) counts. */
export function lettersText(byType: Record<number, number>, types: number[]): string {
  return REG_TYPES.filter(t => types.includes(t.id) && byType[t.id]).map(t => `${t.letter} ${byType[t.id]}`).join(' · ');
}

/** The small line under the party: where the money went ("into Federal Bank"), or the cancel reason. */
export function otherSideText(r: Pick<VoucherRegisterRowDto, 'voucherTypeId' | 'side' | 'otherSide' | 'status' | 'cancelReason' | 'enteredBy'>): string {
  if (r.status === 3) return [r.cancelReason || 'Cancelled', r.enteredBy].filter(Boolean).join(' · ');
  if (!r.otherSide) return '';
  if (r.voucherTypeId === VOUCHER_TYPE.receipt) return `into ${r.otherSide}`;
  if (r.voucherTypeId === VOUCHER_TYPE.payment) return `from ${r.otherSide}`;
  return `${r.side === 'C' ? 'Dr' : 'Cr'} ${r.otherSide}`;
}

/** Reference and the cheque / transfer ("NEFT · FDRL2612160042"). */
export function refText(r: Pick<VoucherRegisterRowDto, 'reference' | 'lines'>): string {
  const ins = r.lines.find(l => l.instrumentType || l.instrumentNo);
  return [r.reference ?? '', ins ? instrumentText({ instrumentType: ins.instrumentType, instrumentNo: ins.instrumentNo, instrumentDate: ins.instrumentDate }) : ''].filter(Boolean).join(' · ');
}

/** "earlier than RV/0002 (18-12)". */
export function outOfOrderText(r: Pick<VoucherRegisterRowDto, 'prevNo' | 'prevDate'>): string {
  return r.prevDate ? `earlier than ${r.prevNo ?? ''} (${dmy(r.prevDate).slice(0, 5)})` : '';
}

/** The ticked vouchers: how many, and the total of the saved ones. */
export function tickedTotal(rows: VoucherRegisterRowDto[], ticked: ReadonlySet<number>): { count: number; amount: number } {
  const on = rows.filter(r => ticked.has(r.voucherId));
  return { count: on.length, amount: Math.round(on.filter(r => r.status !== 3).reduce((s, r) => s + (+r.amount || 0), 0) * 100) / 100 };
}

/** Text for the find box: number, type, ledgers, amount, narration, reference, who. */
export function regMatches(r: VoucherRegisterRowDto, find: string): boolean {
  const q = find.trim().toLowerCase();
  if (!q) return true;
  return [r.voucherNo ?? '', r.voucherTypeName ?? '', r.mainLedger ?? '', r.otherSide ?? '', r.narration ?? '', r.reference ?? '', r.enteredBy ?? '',
          ...r.lines.map(l => `${l.ledgerName ?? ''} ${l.instrumentNo ?? ''}`), String(+r.amount)].some(t => t.toLowerCase().includes(q));
}
