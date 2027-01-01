import {
  blankLine, dmy, instrumentOf, instrumentText, ledgersText, snapLineText, offeredLine, periodRange, sideOf, sideText, toSave, totals, voucherHistory, voucherProblem,
} from './voucher-rules';
import { VoucherDto } from '../../Models/FinanceModels';
import { againstText, allocText, allocTotals, bodySide, cleanAllocations, hasFirstLine, isNote, lineLabel, overdueDays, toggleBill, withHeaderTotal } from './voucher-rules';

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

  it('an approval is an event of its own: nothing of the voucher shows as changed', () => {
    const r = (auditId: number, snapshot: any, action = 'U') => ({ auditId, version: auditId, action, snapshot: JSON.stringify(snapshot), changedByName: 'Leo Joseph', changedAt: '2027-01-01T09:58:00' });
    const h = voucherHistory([r(1, { voucherNo: 'PV/0008', amount: 75000 }, 'C'), r(2, { event: 'Approved' }), r(3, { voucherNo: 'PV/0008', amount: 80000 })]);
    expect(h.changes.get(2)).toEqual([{ field: 'Approved', old: '', new: '' }]);
    expect(h.changes.get(3)).toEqual([{ field: 'Amount', old: '75,000.00', new: '80,000.00' }]);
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
  it('a payment: the Paid from carries the total on the Cr side, the lines are debits; its labels', () => {
    const p = voucher([line(1, 28, 'D', 0, { ledgerKind: 2, drawnOn: 'x' }), line(2, 70, 'C', 25000), line(3, 71, 'C', 5.9)]);
    p.voucherTypeId = 4;
    withHeaderTotal(p);
    expect(p.lines.map(l => [l.drCr, l.amount])).toEqual([['C', 25005.9], ['D', 25000], ['D', 5.9]]);
    expect(toSave(p).lines[0].drawnOn).toBeNull();                       // no drawn on for a payment
    expect([lineLabel(4, 1), lineLabel(4, 2), lineLabel(3, 1), lineLabel(5, 1)]).toEqual(['Paid from', 'Line 1', 'Received in', 'Line 1']);
  });
  it('History of a receipt names its lines "Received in", "Line 1"', () => {
    const s = JSON.stringify({ voucherNo: 'RV/0001', voucherDate: '2026-12-21', amount: 15000, narration: null,
      lines: [{ lineNum: 1, ledger: 'Federal Bank', drCr: 'D', amount: 15000 }, { lineNum: 2, ledger: 'Mary Thomas Clinic', drCr: 'C', amount: 15000 }] });
    const h = voucherHistory([{ auditId: 1, version: 1, action: 'C', snapshot: s, changedByName: 'Leo Joseph', changedAt: '2026-12-21T09:58:00' }], 3);
    expect(h.changes.get(1)!.map(c => c.field)).toEqual(['Number', 'Date', 'Reference', 'Amount', 'Received in', 'Line 1', 'Narration']);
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

  it('a receipt: line labels after the header, the total on the Received in, bills ticked and allocations cleaned', () => {
    expect([lineLabel(3, 1), lineLabel(3, 2), lineLabel(5, 2)]).toEqual(['Received in', 'Line 1', 'Line 2']);
    const r = voucher([line(1, 28, 'D', 0, { ledgerKind: 2 }), line(2, 60, 'D', 15000, { ledgerKind: 1 }), line(3, 61, 'C', 350)], { voucherTypeId: 3 });
    withHeaderTotal(r);
    expect([r.lines[0].amount, r.lines[1].drCr]).toEqual([15350, 'C']);
    const party = r.lines[1];
    const bill = { source: 'O', openingBillId: 4, refNo: 'INV-0412', refDate: '2026-09-12', dueDate: '2026-10-12', refKind: 1, original: 12500, pending: 12500 };
    toggleBill(party, bill);
    expect(allocTotals(party)).toEqual({ allocated: 12500, left: 2500 });
    expect(voucherProblem(r)).toEqual({ text: 'Allocate 15,000.00 on line 1: 2,500.00 is left.', line: 2 });
    party.allocations!.push({ allocType: 4, amount: 2500, refNo: 'x' });
    expect(voucherProblem(r)).toBeNull();
    expect(allocText(party)).toBe('Against INV-0412 12,500.00 · On account 2,500.00');
    expect(cleanAllocations(party)).toEqual([
      { allocType: 1, amount: 12500, refNo: null, dueDate: null, openingBillId: 4, againstAllocationId: null },
      { allocType: 4, amount: 2500, refNo: null, dueDate: null, openingBillId: null, againstAllocationId: null },
    ]);
    toggleBill(party, bill);                                     // untick
    expect(party.allocations!.length).toBe(1);
    expect(voucherProblem(voucher([line(1, 0, 'D', 0), line(2, 60, 'C', 5)], { voucherTypeId: 3 }))!.text).toBe('Choose where the money is received: a cash or bank ledger.');
    expect(voucherProblem(voucher([line(1, 28, 'D', 5, { ledgerKind: 2 }), line(2, 1, 'C', 5, { ledgerKind: 3, ledgerName: 'Main Cash' })], { voucherTypeId: 3 }))!.text)
      .toBe('Main Cash is a cash ledger. Use Contra to move money between cash and bank.');
    expect(overdueDays('2026-10-12', new Date(2026, 11, 21))).toBe(70);
    expect(overdueDays('2027-01-09', new Date(2026, 11, 21))).toBe(0);
  });
});

describe('voucher rules: credit and debit notes', () => {
  const party = (amount = 0, extra: any = {}) => line(1, 9, 'C', amount, { ledgerKind: 1, ledgerName: 'AMC Hospital', ...extra });
  const note = (type: 7 | 8, lines: any[], extra: any = {}) => voucher(lines, { voucherTypeId: type, seriesId: type, noteReason: 1, ...extra });

  it('knows a note: the party is its first line, the lines below are on the other side', () => {
    expect(isNote(7)).toBe(true);
    expect(isNote(8)).toBe(true);
    expect(isNote(5)).toBe(false);
    expect(hasFirstLine(7)).toBe(true);
    expect(bodySide(7)).toBe('D');
    expect(bodySide(8)).toBe('C');
    expect(lineLabel(7, 1)).toBe('Party');
    expect(lineLabel(8, 3)).toBe('Line 2');
  });

  it('puts the total of the lines on the party, credit for a credit note and debit for a debit note', () => {
    const cn = withHeaderTotal(note(7, [party(), line(2, 20, 'C', 5000), line(3, 21, 'C', 900)]));
    expect(cn.lines.map(l => [l.drCr, l.amount])).toEqual([['C', 5900], ['D', 5000], ['D', 900]]);
    const dn = withHeaderTotal(note(8, [party(), line(2, 20, 'D', 1200)]));
    expect(dn.lines.map(l => l.drCr)).toEqual(['D', 'C']);
  });

  it('refuses a note without party, reason or line, or with a cash / bank or the party on a line', () => {
    expect(voucherProblem(note(7, [party(0, { ledgerId: 0 }), line(2, 20, 'D', 10)]))!.text).toBe('Choose the party the note is for.');
    expect(voucherProblem(note(7, [party(0, { ledgerKind: 2 }), line(2, 20, 'D', 10)]))!.text).toContain('customer or supplier ledger');
    expect(voucherProblem(note(7, [party(), line(2, 20, 'D', 10)], { noteReason: null }))!.text).toBe('Choose the reason.');
    expect(voucherProblem(note(7, [party(), blankLine(2)]))!.text).toBe('Enter what the note is for: at least one line.');
    expect(voucherProblem(note(7, [party(), line(2, 30, 'D', 10, { ledgerKind: 3 })]))!.text).toContain('cash / bank');
    expect(voucherProblem(note(7, [party(), line(2, 9, 'D', 10)]))!.text).toContain('the party itself');
    expect(voucherProblem(note(7, [party(), line(2, 20, 'D', 10)]))).toBeNull();
  });

  it('asks the bills allocated on the party to add up to the total', () => {
    const bill = (amount: number) => ({ allocType: 1, refNo: 'INV-0412', amount });
    expect(voucherProblem(note(7, [party(0, { allocations: [bill(4000)] }), line(2, 20, 'D', 5900)]))!.text).toBe('Allocate 5,900.00 on the party: 1,900.00 is left.');
    const ok = note(7, [party(0, { allocations: [bill(5900)] }), line(2, 20, 'D', 5900)]);
    expect(voucherProblem(ok)).toBeNull();
    expect(againstText(ok.lines[0])).toBe('INV-0412');
  });

  it('sends the reason only on a note', () => {
    expect(toSave(note(7, [party(), line(2, 20, 'D', 10)], { noteReason: 3 })).noteReason).toBe(3);
    expect(toSave(voucher([line(1, 1, 'D', 10), line(2, 2, 'C', 10)], { noteReason: 3 })).noteReason).toBeNull();
  });
});
