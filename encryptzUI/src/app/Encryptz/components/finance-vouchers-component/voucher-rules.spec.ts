import {
  blankLine, dmy, instrumentOf, instrumentText, ledgersText, snapLineText, offeredLine, periodRange, sideOf, sideText, toSave, totals, voucherHistory, voucherProblem,
} from './voucher-rules';
import { VoucherDto } from '../../Models/FinanceModels';

const line = (n: number, ledgerId: number, drCr: 'D' | 'C', amount: number, extra: any = {}) =>
  ({ ...blankLine(n, drCr, amount), ledgerId, ledgerName: 'L' + ledgerId, ...extra });
const voucher = (lines: any[], extra: any = {}): VoucherDto =>
  ({ voucherId: 0, voucherTypeId: 5, seriesId: 5, locationId: 1, voucherDate: '2026-12-20', amount: 0, status: 1, lines, ...extra });

describe('voucher rules', () => {
  it('reads D, Dr, By as debit and C, Cr, To as credit', () => {
    expect(['d', 'Dr', 'by', 'B'].map(sideOf)).toEqual(['D', 'D', 'D', 'D']);
    expect(['c', 'CR', 'to', 'T'].map(sideOf)).toEqual(['C', 'C', 'C', 'C']);
    expect(sideOf('x')).toBeNull();
  });

  it('totals in paise and offers the next line with the difference on the side that balances it', () => {
    const ls = [line(1, 1, 'D', 25000), line(2, 2, 'D', 4350.1), line(3, 3, 'C', 25000)];
    expect(totals(ls)).toEqual({ dr: 29350.1, cr: 25000, diff: 4350.1 });
    expect(sideText(4350.1)).toBe('4,350.10 Dr');
    const next = offeredLine(ls);
    expect(next).toEqual(expect.objectContaining({ lineNum: 4, drCr: 'C', amount: 4350.1, ledgerId: 0 }));
    expect(offeredLine([line(1, 1, 'C', 100)]).drCr).toBe('D');
  });

  it('refuses before the API: two lines, a ledger, an amount, the cost centre or project, Dr = Cr', () => {
    expect(voucherProblem(voucher([line(1, 1, 'D', 10)]))!.text).toBe('A voucher needs at least two lines.');
    expect(voucherProblem(voucher([line(1, 1, 'D', 10), line(2, 0, 'C', 10)]))).toEqual({ text: 'Line 2: choose the ledger.', line: 2 });
    expect(voucherProblem(voucher([line(1, 1, 'D', 10, { trackBy: 2, ledgerName: 'Advance' }), line(2, 2, 'C', 10)]))!.text).toBe('Line 1: choose the project of Advance.');
    expect(voucherProblem(voucher([line(1, 1, 'D', 10), line(2, 2, 'C', 7)]))!.text).toBe('Debit and credit must be equal: difference 3.00 Dr.');
    // an empty line is left out, not refused
    expect(voucherProblem(voucher([line(1, 1, 'D', 10), line(2, 2, 'C', 10), blankLine(3)]))).toBeNull();
  });

  it('sends only used lines, numbered again, with the cost centre or project of their TrackBy only', () => {
    const v = voucher([line(1, 1, 'D', 10.012, { trackBy: 0, costCentreId: 4, lineNarration: '  ' }), blankLine(2), line(3, 2, 'C', 10.01, { trackBy: 2, finProjectId: 7, costCentreId: 3 })],
      { reference: '  ', narration: ' Rent ' });
    const s = toSave(v);
    expect(s.lines.map(l => [l.lineNum, l.amount, l.costCentreId, l.finProjectId, l.lineNarration])).toEqual([[1, 10.01, null, null, null], [2, 10.01, null, 7, null]]);
    expect(s.reference).toBeNull();
    expect(s.narration).toBe('Rent');
  });

  it('the list column, dates and the period chips (FY April – March)', () => {
    expect(ledgersText({ firstDebit: 'Rent', firstCredit: 'Federal Bank', lineCount: 3 })).toEqual({ text: 'Rent → Federal Bank', more: 1 });
    expect(dmy('2026-12-20T00:00:00')).toBe('20-12-2026');
    const today = new Date(2027, 1, 14);
    expect(periodRange('month', today, { from: '', to: '' })).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(periodRange('fy', today, { from: '', to: '' })).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect(periodRange('today', today, { from: '', to: '' })).toEqual({ from: '2027-02-14', to: '2027-02-14' });
  });

  it('History: created lists the values, changed only what differs from the version before, cancelled the reason', () => {
    const snap = (amount: number, nar: string) => JSON.stringify({ voucherNo: 'JV/0001', voucherDate: '2026-12-20', amount, narration: nar,
      lines: [{ lineNum: 1, ledger: 'Rent', drCr: 'D', amount }, { lineNum: 2, ledger: 'Cash', drCr: 'C', amount }] });
    const h = voucherHistory([
      { auditId: 3, version: 3, action: 'X', snapshot: JSON.stringify({ reason: 'Entered twice' }), changedByName: 'Leo Joseph', changedAt: '2026-12-20T14:05:00' },
      { auditId: 2, version: 2, action: 'U', snapshot: snap(1800, 'Tea'), changedByName: 'Anu Thomas', changedAt: '2026-12-20T11:40:00' },
      { auditId: 1, version: 1, action: 'C', snapshot: snap(1500, 'Tea'), changedByName: 'Anu Thomas', changedAt: '2026-12-20T11:32:00' },
    ]);
    expect(h.items.map(i => i.action)).toEqual(['X', 'U', 'C']);
    expect(h.changes.get(2)!.map(c => c.field)).toEqual(['Amount', 'Line 1', 'Line 2']);
    expect(h.changes.get(2)![0]).toEqual({ field: 'Amount', old: '1,500.00', new: '1,800.00' });
    expect(h.changes.get(1)!.map(c => c.field)).toContain('Narration');
    expect(h.changes.get(3)).toEqual([{ field: 'Reason', old: '', new: 'Entered twice' }]);
  });
  it('keeps an instrument only on a bank line, and writes it as "Cheque 000231 · 20-12-2026"', () => {
    const bank = line(1, 28, 'C', 5000, { ledgerKind: 2, instrumentType: 1, instrumentNo: ' 000231 ', instrumentDate: '2026-12-20T00:00:00' });
    expect(instrumentOf(bank)).toEqual({ instrumentType: 1, instrumentNo: '000231', instrumentDate: '2026-12-20' });
    expect(instrumentOf({ ...bank, ledgerKind: 3 })).toEqual({ instrumentType: null, instrumentNo: null, instrumentDate: null });   // cash: none
    expect(instrumentOf({ ...bank, instrumentType: null, instrumentNo: '  ' })).toEqual({ instrumentType: null, instrumentNo: null, instrumentDate: null });
    expect(toSave(voucher([line(1, 1, 'D', 5000, { ledgerKind: 3, instrumentNo: 'x' }), bank])).lines.map(l => l.instrumentNo)).toEqual([null, '000231']);
    expect(instrumentText({ instrumentType: 1, instrumentNo: '000231', instrumentDate: '2026-12-20' })).toBe('Cheque 000231 · 20-12-2026');
    expect(instrumentText({ instrumentType: null, instrumentNo: 'Deposit slip 4471', instrumentDate: null })).toBe('Other Deposit slip 4471');
    expect(instrumentText({ instrumentType: null, instrumentNo: null })).toBe('');
    expect(snapLineText({ lineNum: 2, ledger: 'Federal Bank', drCr: 'C', amount: 5000, instrument: 'Cheque', instrumentNo: '000232', instrumentDate: '2026-12-20' }))
      .toBe('Cr Federal Bank 5,000.00 · Cheque 000232 20-12-2026');
  });
});

