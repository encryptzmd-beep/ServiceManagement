import { bankText, bookText, findEntries, findLines, howText, lineGroups, refText, whyText } from './bank-rec-rules';
import { Sheet, columnsOf, guessColumns, guessTitleRow, htmlToSheet, instrumentIn, newTemplate, otherAccount, readAmount, readDate, readFile, readStatement, textToSheet, titlesOf } from './bank-statement-rules';
import { smoney } from './gst-register-rules';

const APART = { ...newTemplate(), name: 'Federal', colDate: 'Date', colText: 'Particulars', colRef: 'Chq No', colOut: 'Withdrawals', colIn: 'Deposits', colBalance: 'Balance' };
const FEDERAL: Sheet = [['Account Number', '10020034567'], [], ['Date', 'Particulars', 'Chq No', 'Withdrawals', 'Deposits', 'Balance'], ['', 'OPENING BALANCE', '', '', '', '1,000.00 Cr'],
  ['03/12/2026', 'CLG JOSEPH', '000231', '100.00', '', '900.00 Cr'], ['', 'TEXTILES', '', '', '', ''], ['04-Dec-2026', 'NEFT SBIN0026123456', '', '', '1,00,250.00', '1,01,150.00 Cr'], ['Total', '', '', '100.00', '1,00,250.00', '']];

describe('the statement file of a bank', () => {
  it('dates and amounts as banks write them', () => {
    expect(['31-12-2026', '31/12/26', '31 Dec 2026', '31-DEC-26 10:20', '2026-12-31', 'Dec 31, 2026'].map(d => readDate(d, 1))).toEqual(Array(6).fill('2026-12-31'));
    expect([readDate('12/31/2026', 2), readDate('12/31/2026', 1), readDate('2026/12/31', 3), readDate('20261231', 3), readDate('31-02-2026', 1), readDate('Total', 1)]).toEqual(['2026-12-31', null, '2026-12-31', '2026-12-31', null, null]);
    expect(['1,00,250.50', '₹ 590.00 Dr', '590.00Cr', '(12.5)', '-7', '7-', '', '-', '590 DR.'].map(t => readAmount(t))).toEqual([
      { value: 100250.5, side: '' }, { value: 590, side: 'D' }, { value: 590, side: 'C' }, { value: -12.5, side: '' }, { value: -7, side: '' }, { value: -7, side: '' }, { value: 0, side: '' }, { value: 0, side: '' }, { value: 590, side: 'D' }]);
    expect(readAmount('12A')).toBeNull();
  });
  it('withdrawn and deposited apart: the description goes on, totals and the opening are no lines', () => {
    const r = readStatement(FEDERAL, APART);
    expect(r).toMatchObject({ problem: '', titleRow: 2, broken: 0, closing: 101150 });
    expect(r.lines).toEqual([{ date: '2026-12-03', text: 'CLG JOSEPH TEXTILES', refNo: '000231', withdrawn: 100, deposited: 0, balance: 900 }, { date: '2026-12-04', text: 'NEFT SBIN0026123456', refNo: null, withdrawn: 0, deposited: 100250, balance: 101150 }]);
  });
  it('one amount with Dr / Cr, or with a minus; newest first is turned round; overdrawn is minus', () => {
    const one = { ...newTemplate(), amountKind: 2, colDate: 'Txn Date', colText: 'Remarks', colAmount: 'Amount', colSide: 'Dr/Cr', colBalance: 'Balance' };
    const s: Sheet = [['Txn Date', 'Remarks', 'Amount', 'Dr/Cr', 'Balance'], ['05-12-2026', 'B', '50', 'CR', '30.00 Dr'], ['04-12-2026', 'A', '80', 'DR', '80.00 Dr']];
    const r = readStatement(s, one);
    expect(r.lines.map(l => [l.text, l.withdrawn, l.deposited, l.balance])).toEqual([['A', 80, 0, -80], ['B', 0, 50, -30]]);
    expect(r.broken).toBe(0);
    expect(readStatement([s[0], ['05-12-2026', 'B', '50', '', '']], one).problem).toContain('Row 2: there is no Dr or Cr');
    expect(readStatement([['Txn Date', 'Remarks', 'Amount'], ['05-12-2026', 'B', '590.00 Dr']], { ...one, colSide: null, colBalance: null }).lines[0].withdrawn).toBe(590);
    expect(readStatement([['Txn Date', 'Remarks', 'Amount'], ['05-12-2026', 'B', '-7'], ['06-12-2026', 'C', '9']], { ...one, amountKind: 3, colSide: null, colBalance: null }).lines.map(l => [l.withdrawn, l.deposited])).toEqual([[7, 0], [0, 9]]);
  });
  it('says what is wrong with a file', () => {
    expect(readStatement([['A', 'B', 'C']], APART).problem).toContain('the file of another bank');
    expect(readStatement([['Date', 'Particulars', 'Chq No', 'Withdrawals', 'Deposits']], APART).problem).toBe('Column "Balance" is not in this file. The bank may have changed its format, or this is the file of another bank.');
    expect(readStatement([FEDERAL[2]], APART).problem).toContain('no lines under');
    const change = (c: number, v: string) => readStatement([FEDERAL[2], FEDERAL[4].map((x, i) => i === c ? v : x)], APART).problem;
    expect([change(0, '12/31/2026'), change(3, 'abc'), change(4, '5')].map(p => p.slice(0, 30))).toEqual(['Row 2: the date "12/31/2026" c', 'Row 2: "abc" is not an amount.', 'Row 2 has an amount withdrawn ']);
    const r = readStatement([...FEDERAL.slice(0, 6), ['05-12-2026', 'X', '', '1', '', '5.00']], APART);
    expect([r.broken, r.brokenAt]).toEqual([1, 'row 7']);
  });
  it('titles and columns are guessed; the second of a name is told apart', () => {
    expect(guessTitleRow(FEDERAL)).toBe(2);
    expect(guessTitleRow([['a', 'b'], ['1', '2']])).toBe(-1);
    expect(titlesOf(['Date', 'Amount', 'amount', ''])).toEqual(['Date', 'Amount', 'amount (2)', '']);
    expect(guessColumns(['Date', 'Particulars', 'Chq No', 'Withdrawals', 'Deposits', 'Balance'])).toMatchObject({ amountKind: 1, colOut: 'Withdrawals', colIn: 'Deposits', colRef: 'Chq No' });
    expect(guessColumns(['Txn Date', 'Description', 'Amount', 'Dr/Cr', 'Balance'])).toMatchObject({ amountKind: 2, colAmount: 'Amount', colSide: 'Dr/Cr', colOut: null });
    expect(guessColumns(['Date', 'Narration', 'Amount'])).toMatchObject({ amountKind: 3, colAmount: 'Amount' });
    expect(columnsOf(3).map(c => c.key)).toEqual(['colDate', 'colText', 'colRef', 'colAmount', 'colBalance']);
  });
  it('CSV, a web page named xls, and files that cannot be read', async () => {
    expect(textToSheet('\uFEFFa,"b ""x"", y"\r\n1;2,3')).toEqual([['a', 'b "x", y'], ['1;2', '3']]);
    expect(textToSheet('a;b\n1,5;2')).toEqual([['a', 'b'], ['1,5', '2']]);
    expect(htmlToSheet('<table><tr><th colspan="2">Date</th><td> A\n b</td></tr></table>')).toEqual([['Date', '', 'A b']]);
    const file = (c: any, n = 'x') => new File([c], n);
    expect((await readFile(file('%PDF-1.7'))).problem).toContain('PDF');
    expect((await readFile(file(new Uint8Array([0xd0, 0xcf, 1, 2])))).problem).toContain('.xls');
    expect((await readFile(file(''))).problem).toContain('nothing to read');
    expect((await readFile(file('Date,Amount\n1,2'))).sheet).toHaveLength(2);
  });
  it('another account in the file; what a new voucher takes from a line', () => {
    expect([otherAccount(FEDERAL, 2, '10020034567'), otherAccount(FEDERAL, 2, '99990000111'), otherAccount(FEDERAL, 2, null)]).toEqual(['', '10020034567', '']);
    expect(otherAccount([['Account No: XXXXXXX4567']], 1, '10020034567')).toBe('');
    expect([instrumentIn('CLG CHQ JOSEPH', '000231'), instrumentIn('NEFT-SBIN0026123456-MARY', null), instrumentIn('UPI/634512340987/x', null), instrumentIn('CHEQUE BOOK CHARGES', null)])
      .toEqual([{ type: 1, no: '000231' }, { type: 2, no: 'SBIN0026123456' }, { type: 5, no: '634512340987' }, { type: 9, no: null }]);
  });
});

describe('words of the bank reconciliation', () => {
  const E = (x: any = {}): any => ({ key: 'k', voucherId: 1, oldEntryId: 0, voucherNo: 'PV/1', party: 'Joseph', refType: 1, refNo: '000231', paid: 1250, received: 0, branchName: 'Koratty', ...x });
  it('balances and the difference', () => {
    expect([bookText(5, smoney), bookText(-5, smoney), bankText(-5, smoney)]).toEqual(['5.00 Dr', '5.00 Cr', '5.00 overdrawn']);
    const w = (x: any) => whyText({ difference: 0, notExplained: 0, lineCount: 0, bankBalance: 1, lastLine: 'x', ...x }, smoney);
    expect([w({}), w({ difference: -5, lineCount: 1 }), w({ difference: 8, notExplained: 3, lineCount: 2 }), w({ bankBalance: null }), w({ bankBalance: null, lastLine: null })])
      .toEqual(['the same: reconciled', '5.00 less: 1 line to look at', '8.00 more: 2 lines to look at, 3.00 not explained', 'no balance in the file', 'nothing imported yet']);
  });
  it('find, groups and how it was cleared', () => {
    expect([refText(E()), refText(E({ refNo: null })), refText(E({ refType: null }))]).toEqual(['Cheque 000231', 'Cheque', '000231']);
    expect(['pv/1', '1,250', '000231', 'aluva'].map(f => findEntries([E()], f).length)).toEqual([1, 1, 1, 0]);
    const lines: any[] = [{ lineId: 1, text: 'A', withdrawn: 5, deposited: 0, perhaps: null }, { lineId: 2, text: 'B', withdrawn: 5, deposited: 0, perhaps: E() }];
    expect(findLines(lines, 'joseph').map(l => l.lineId)).toEqual([2]);
    expect(lineGroups(lines).map(g => g.rows[0].lineId)).toEqual([2, 1]);
    expect(lineGroups(lines, 1)).toHaveLength(1);
    expect([howText({ how: 2, byName: 'Nisha' }), howText({ how: 1, byName: 'Nisha' })]).toEqual(['statement, by number', 'date typed by Nisha']);
  });
});
