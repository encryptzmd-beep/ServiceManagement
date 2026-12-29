import { DaybookDto, DaybookRowDto, VOUCHER_TYPE } from '../../Models/FinanceModels';
import { money } from '../finance-ledgers-component/finance-masters';
import { instrumentText, periodRange, ymd } from '../finance-vouchers-component/voucher-rules';
import { allocsText } from './ledger-report-rules';

/** The Daybook's period chips: Today by default, as Tally. */
export type DayPeriod = 'today' | 'yesterday' | 'month' | 'fy' | 'range';
export const DAY_PERIODS: { id: DayPeriod; name: string; short: string }[] = [
  { id: 'today', name: 'Today', short: 'Today' }, { id: 'yesterday', name: 'Yesterday', short: 'Yest.' },
  { id: 'month', name: 'This month', short: 'Month' }, { id: 'fy', name: 'This FY', short: 'FY' }, { id: 'range', name: 'From – To', short: 'From–To' },
];

export function dayRange(p: DayPeriod, today: Date, range: { from: string; to: string }): { from: string; to: string } {
  if (p === 'yesterday') { const y = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1); return { from: ymd(y), to: ymd(y) }; }
  return periodRange(p, today, range);
}

/** The voucher types the Daybook can filter on: every type it lists. */
export const DAY_TYPES: { id: number; name: string }[] = [
  { id: 1, name: 'Sales Invoice' }, { id: 2, name: 'Purchase' },
  { id: VOUCHER_TYPE.receipt, name: 'Receipt' }, { id: VOUCHER_TYPE.payment, name: 'Payment' },
  { id: VOUCHER_TYPE.journal, name: 'Journal' }, { id: VOUCHER_TYPE.contra, name: 'Contra' },
  { id: VOUCHER_TYPE.creditNote, name: 'Credit Note' }, { id: VOUCHER_TYPE.debitNote, name: 'Debit Note' },
  { id: 10, name: 'Purchase Order' }, { id: 12, name: 'Goods Received' }, { id: 11, name: 'Delivery Note' },
  { id: 13, name: 'Stock Journal' }, { id: 14, name: 'Physical Stock' }, { id: 20, name: 'Godown Transfer' },
  { id: 15, name: 'Branch Transfer Out' }, { id: 16, name: 'Branch Transfer In' },
];

/** Tally's Particulars of a voucher: the main ledger, "+ n more", and under it the cheque / transfer and the bills of the main ledger. */
export function dayParticulars(r: Pick<DaybookRowDto, 'mainLedger' | 'mainLedgerId' | 'more' | 'lines' | 'allocations'>): { name: string; more: number; info: string } {
  const ins = r.lines.find(l => l.instrumentType || l.instrumentNo);
  const own = r.allocations.filter(a => a.ledgerId === r.mainLedgerId);
  return {
    name: r.mainLedger ?? r.lines[0]?.ledgerName ?? '',
    more: r.more ?? 0,
    info: [ins ? instrumentText({ instrumentType: ins.instrumentType, instrumentNo: ins.instrumentNo, instrumentDate: ins.instrumentDate }) : '',
           allocsText(own.length ? own : r.allocations)].filter(Boolean).join(' · '),
  };
}

/** Detailed (Alt+F5): every line of the voucher, with its side, amount and the bills of that line. */
export function dayLines(r: Pick<DaybookRowDto, 'lines' | 'allocations'>): { side: 'Dr' | 'Cr'; name: string; amount: number; bills: string; note: string }[] {
  return r.lines.map(l => ({
    side: l.drCr === 'C' ? 'Cr' as const : 'Dr' as const, name: l.ledgerName ?? '', amount: +l.amount,
    bills: allocsText(r.allocations.filter(a => a.lineNum === l.lineNum)), note: l.lineNarration ?? '',
  }));
}

/** Rows that match the find box: number, type, any ledger, amount, narration, reference. */
export function dayMatches(r: DaybookRowDto, find: string): boolean {
  const q = find.trim().toLowerCase();
  if (!q) return true;
  const p = dayParticulars(r);
  return [r.voucherNo ?? '', r.voucherTypeName ?? '', p.name, p.info, r.narration ?? '', r.reference ?? '', r.enteredBy ?? '',
          ...r.lines.map(l => l.ledgerName ?? ''), String(+r.amount), money(+r.amount)]
    .some(t => t.toLowerCase().includes(q));
}

/** "Debit" / "Credit" column of a row; a cancelled voucher shows no amount. */
export function dayAmount(r: Pick<DaybookRowDto, 'amount' | 'side' | 'status'>): { debit: number | null; credit: number | null } {
  if (r.status === 3) return { debit: null, credit: null };
  return r.side === 'C' ? { debit: null, credit: +r.amount } : { debit: +r.amount, credit: null };
}

/** "Journal 2 · Contra 1 · Receipt 3 · Payment 2". */
export function typesText(d: Pick<DaybookDto, 'types'>): string {
  return d.types.map(t => `${t.voucherTypeName} ${t.vouchers}`).join(' · ');
}

/** "21-12-2026 · Monday". */
export function dayName(date: string): string {
  const d = new Date(date.slice(0, 10) + 'T00:00:00');
  return d.toLocaleDateString('en-GB', { weekday: 'long' });
}

/** "09:31" for today's entries, else "21-12 09:31". */
export function enteredText(at: string | null, today: string): string {
  if (!at) return '';
  const day = at.slice(0, 10), time = at.slice(11, 16);
  return day === today ? time : `${day.slice(8, 10)}-${day.slice(5, 7)} ${time}`;
}
