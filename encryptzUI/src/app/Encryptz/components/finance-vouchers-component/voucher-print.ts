import { NOTE_REASONS, VOUCHER_STATUS, VOUCHER_TYPE, VoucherDto, VoucherLineDto } from '../../Models/FinanceModels';
import { money } from '../finance-ledgers-component/finance-masters';
import { FinancePrintDoc, PrintRow } from '../finance-shell-component/finance-print';
import { amountInWords } from '../shared/document-print/document-print';
import { againstText, allocText, dmy, hasHeaderLine, instrumentText, isNote, lineUsed, totals } from './voucher-rules';

/** The voucher page's names of the types built so far. */
export const VOUCHER_TYPE_NAME: Record<number, string> = {
  [VOUCHER_TYPE.receipt]: 'Receipt', [VOUCHER_TYPE.payment]: 'Payment', [VOUCHER_TYPE.journal]: 'Journal', [VOUCHER_TYPE.contra]: 'Contra',
  [VOUCHER_TYPE.creditNote]: 'Credit Note', [VOUCHER_TYPE.debitNote]: 'Debit Note',
};

/** The cost centre or project a line is tracked by. */
export function trackText(l: Pick<VoucherLineDto, 'trackBy' | 'costCentreName' | 'projectName'>): string {
  return l.trackBy === 1 ? l.costCentreName ?? '' : l.trackBy === 2 ? l.projectName ?? '' : '';
}

/**
 * One voucher as printed (the voucher's own page, and the Voucher Register's bulk print): its lines, the received-with-thanks
 * or paid-to sentence of a Receipt / Payment, the amount in words, the narration, and a CANCELLED band when it is cancelled.
 */
export function voucherPrintDoc(f: VoucherDto, typeName = VOUCHER_TYPE_NAME[f.voucherTypeId] ?? 'Voucher', branchName = f.locationName ?? ''): FinancePrintDoc {
  const used = f.lines.filter(lineUsed);
  const t = totals(used);
  const cancelled = f.status === VOUCHER_STATUS.cancelled;
  const isReceipt = f.voucherTypeId === VOUCHER_TYPE.receipt;
  const rows: PrintRow[] = used.map(l => ({ cells: [
    String(l.lineNum), l.drCr === 'C' ? 'Cr' : 'Dr',
    [l.ledgerName ?? '', trackText(l) ? `(${trackText(l)})` : '', instrumentText(l) ? `[${instrumentText(l)}${l.drawnOn ? ' · ' + l.drawnOn : ''}]` : '',
     allocText(l) ? `{${allocText(l)}}` : '', l.lineNarration ? `— ${l.lineNarration}` : ''].filter(Boolean).join(' '),
    l.drCr === 'C' ? '' : money(+l.amount), l.drCr === 'C' ? money(+l.amount) : '',
  ] }));
  rows.push({ cls: 'total', cells: ['', '', 'Total', money(t.dr), money(t.cr)] });
  const blocks: FinancePrintDoc['blocks'] = [
    { kind: 'fields', fields: [['Number', f.voucherNo ?? ''], ['Date', dmy(f.voucherDate)], ['Branch', branchName], ['Reference', f.reference ?? '']] },
    { kind: 'table', columns: [{ title: '#' }, { title: 'Dr / Cr' }, { title: 'Particulars' }, { title: 'Debit', right: true }, { title: 'Credit', right: true }], rows },
    { kind: 'note', text: 'Amount in words: ' + amountInWords(t.dr) },
  ];
  if (hasHeaderLine(f.voucherTypeId) && used.length > 1) {
    const who = used.slice(1).map(l => l.ledgerName).filter(Boolean).join(', ');
    const by = instrumentText(used[0]) ? ' by ' + instrumentText(used[0]) : '';
    blocks.splice(1, 0, { kind: 'note', text: isReceipt
      ? `Received with thanks from ${who} the sum of ${money(t.dr)} in ${used[0].ledgerName ?? ''}${by}${used[0].drawnOn ? ', drawn on ' + used[0].drawnOn : ''}.`
      : `Paid to ${who} the sum of ${money(t.dr)} from ${used[0].ledgerName ?? ''}${by}.` });
    if (!isReceipt) blocks.push({ kind: 'note', text: 'Prepared by ………………  ·  Approved by ………………  ·  Receiver\'s signature ………………' });
  }
  if (isNote(f.voucherTypeId) && used.length > 1) {
    const reason = NOTE_REASONS.find(r => r.id === f.noteReason)?.name ?? '';
    const against = againstText(used[0]);
    blocks.splice(1, 0, { kind: 'fields', fields: [[f.voucherTypeId === VOUCHER_TYPE.creditNote ? 'Party credited' : 'Party debited', used[0].ledgerName ?? ''],
      ['Reason', reason], ['Against bill', against || 'On account']] });
  }
  if (f.narration) blocks.push({ kind: 'fields', fields: [['Narration', f.narration]] });
  if (cancelled) blocks.unshift({ kind: 'note', text: `CANCELLED by ${f.cancelledByName ?? ''} on ${dmy(f.cancelledAt)} · Reason: ${f.cancelReason ?? ''}` });
  return { title: `${typeName} · ${f.voucherNo ?? ''}`, subtitle: [dmy(f.voucherDate), cancelled ? 'Cancelled' : ''].filter(Boolean).join(' · '), blocks };
}
