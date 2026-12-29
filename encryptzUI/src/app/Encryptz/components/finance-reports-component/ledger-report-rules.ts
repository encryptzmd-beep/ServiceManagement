import { FinanceMe, LedgerReportAllocDto, LedgerReportLineDto, LedgerReportRowDto, VOUCHER_TYPE } from '../../Models/FinanceModels';
import { money } from '../finance-ledgers-component/finance-masters';
import { ALLOC_NAMES, instrumentText } from '../finance-vouchers-component/voucher-rules';

/** "1,20,000.00 Dr" (+ is Dr, − is Cr); "0.00" for nothing. */
export function balText(n: number): string {
  const v = Math.round((+n || 0) * 100) / 100;
  return v === 0 ? '0.00' : `${money(Math.abs(v))} ${v > 0 ? 'Dr' : 'Cr'}`;
}

/** The voucher page of a type (the pages built so far). */
export const VOUCHER_PATH: Record<number, string> = {
  [VOUCHER_TYPE.contra]: '/finance/vouchers/contra', [VOUCHER_TYPE.payment]: '/finance/vouchers/payment',
  [VOUCHER_TYPE.receipt]: '/finance/vouchers/receipt', [VOUCHER_TYPE.journal]: '/finance/vouchers/journal',
  [VOUCHER_TYPE.creditNote]: '/finance/vouchers/credit-note', [VOUCHER_TYPE.debitNote]: '/finance/vouchers/debit-note',
};
/** The rights of a type, as /me names them. */
export const VOUCHER_RIGHT: Record<number, 'contra' | 'payment' | 'receipt' | 'journal' | 'creditNote' | 'debitNote'> = {
  [VOUCHER_TYPE.contra]: 'contra', [VOUCHER_TYPE.payment]: 'payment', [VOUCHER_TYPE.receipt]: 'receipt', [VOUCHER_TYPE.journal]: 'journal',
  [VOUCHER_TYPE.creditNote]: 'creditNote', [VOUCHER_TYPE.debitNote]: 'debitNote',
};

/** Sales Invoice (1) and Purchase (2): made on their own pages. */
const GOODS_NEW: Record<number, { path: string; right: 'salesInvoice' | 'purchase' }> = {
  1: { path: '/finance/vouchers/sales-invoice', right: 'salesInvoice' }, 2: { path: '/finance/vouchers/purchase', right: 'purchase' },
};
/** The page a new voucher of a type is made on. */
export function newPath(type: number): string { return GOODS_NEW[type]?.path ?? VOUCHER_PATH[type]; }
/** May the caller make a voucher of this type? */
export function mayMake(me: FinanceMe | null, type: number | null): boolean {
  return !!type && !!me?.[GOODS_NEW[type]?.right ?? VOUCHER_RIGHT[type]]?.create;
}

/** Tally's voucher keys: F4 Contra, F5 Payment, F6 Receipt, F7 Journal, F8 Sales, F9 Purchase. */
export const NEW_KEYS: { key: string; type: number; name: string }[] = [
  { key: 'F4', type: VOUCHER_TYPE.contra, name: 'Contra' }, { key: 'F5', type: VOUCHER_TYPE.payment, name: 'Payment' },
  { key: 'F6', type: VOUCHER_TYPE.receipt, name: 'Receipt' }, { key: 'F7', type: VOUCHER_TYPE.journal, name: 'Journal' },
  { key: 'F8', type: 1, name: 'Sales Invoice' }, { key: 'F9', type: 2, name: 'Purchase' },
];

/** Can a new voucher of this type take the ledger? A Contra takes only cash and bank, a Sales Invoice or Purchase only a party. */
export function typeTakes(type: number, ledgerKind: number): boolean {
  if (type === 1 || type === 2) return ledgerKind === 1;   // a customer or supplier
  return type !== VOUCHER_TYPE.contra || ledgerKind === 2 || ledgerKind === 3;
}

/** "Against INV-0412 12,500.00 · On account 2,500.00". */
export function allocsText(a: LedgerReportAllocDto[]): string {
  return a.map(x => [ALLOC_NAMES[x.allocType] ?? '', x.refNo ?? '', money(+x.amount)].filter(Boolean).join(' ')).join(' · ');
}

/**
 * The Particulars of a row, as Tally shows them: the other ledger of the voucher (the biggest on the other side),
 * "+ n more" for the rest; under it the cheque / transfer and the bills settled.
 */
export function particulars(row: Pick<LedgerReportRowDto, 'debit' | 'credit' | 'lines' | 'allocations'>, ledgerId: number): { name: string; more: number; info: string } {
  const others = row.lines.filter(l => l.ledgerId !== ledgerId);
  const otherSide: 'D' | 'C' = (+row.debit || 0) >= (+row.credit || 0) ? 'C' : 'D';
  const pick = [...others].sort((a, b) => (a.drCr === otherSide ? 0 : 1) - (b.drCr === otherSide ? 0 : 1) || (+b.amount) - (+a.amount))[0];
  const names = new Set(others.map(l => l.ledgerId));
  const mine = row.lines.filter(l => l.ledgerId === ledgerId);
  const ins = [...mine, ...row.lines].find(l => l.instrumentType || l.instrumentNo);
  const ownAllocs = row.allocations.filter(a => a.ledgerId === ledgerId);
  const bills = allocsText(ownAllocs.length ? ownAllocs : row.allocations);
  return {
    name: pick?.ledgerName ?? (mine[0]?.ledgerName ?? ''),
    more: Math.max(0, names.size - 1),
    info: [ins ? instrumentText({ instrumentType: ins.instrumentType, instrumentNo: ins.instrumentNo, instrumentDate: ins.instrumentDate }) : '', bills].filter(Boolean).join(' · '),
  };
}

/** Detailed (Alt+F5): every other line of the voucher, with its side and amount. */
export function detailLines(row: Pick<LedgerReportRowDto, 'lines'>, ledgerId: number): { side: 'Dr' | 'Cr'; name: string; amount: number; note: string }[] {
  return row.lines.filter(l => l.ledgerId !== ledgerId)
    .map((l: LedgerReportLineDto) => ({ side: l.drCr === 'C' ? 'Cr' as const : 'Dr' as const, name: l.ledgerName ?? '', amount: +l.amount, note: l.lineNarration ?? '' }));
}

/** Rows that match the find box: number, particulars, amount, narration. */
export function rowMatches(row: LedgerReportRowDto, ledgerId: number, find: string): boolean {
  const q = find.trim().toLowerCase();
  if (!q) return true;
  const p = particulars(row, ledgerId);
  const amounts = [row.debit, row.credit].filter(a => +a).map(a => [String(+a), money(+a)]).flat();
  return [row.voucherNo ?? '', row.voucherTypeName ?? '', p.name, p.info, row.narration ?? '', row.reference ?? '', ...row.lines.map(l => l.ledgerName ?? ''), ...amounts]
    .some(t => t.toLowerCase().includes(q));
}

/** The date a new voucher from the report gets: the selected row's (Alt+I), else today when the period runs to today, else the period's last day. */
export function newVoucherDate(period: { from: string; to: string }, today: string, rowDate?: string | null): string {
  if (rowDate) return rowDate.slice(0, 10);
  return today >= period.from && today <= period.to ? today : period.to;
}
