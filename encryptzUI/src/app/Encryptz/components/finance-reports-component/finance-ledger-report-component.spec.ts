import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FinanceLedgerReportComponent } from './finance-ledger-report-component';
import { allocsText, balText, detailLines, newVoucherDate, particulars, rowMatches, typeTakes } from './ledger-report-rules';

const line = (voucherId: number, lineNum: number, ledgerId: number, ledgerName: string, drCr: 'D' | 'C', amount: number, extra: any = {}) =>
  ({ voucherId, lineNum, ledgerId, ledgerName, ledgerKind: 0, drCr, amount, lineNarration: null, instrumentType: null, instrumentNo: null, instrumentDate: null, ...extra });

/** Federal Bank (28): a journal paying rent, and a receipt from Mary Thomas Clinic by cheque against a bill. */
const RV = {
  rowNo: 2, voucherId: 7, voucherTypeId: 3, voucherTypeName: 'Receipt', voucherNo: 'RV/0001', voucherDate: '2026-12-21', reference: null, narration: 'Cheque for March visits',
  debit: 15000, credit: 0, balance: 163500,
  lines: [line(7, 1, 28, 'Federal Bank', 'D', 15000, { ledgerKind: 2, instrumentType: 1, instrumentNo: '458812', instrumentDate: '2026-12-21' }), line(7, 2, 39, 'Mary Thomas Clinic', 'C', 15000, { ledgerKind: 1 })],
  allocations: [{ voucherId: 7, lineNum: 2, ledgerId: 39, allocType: 1, amount: 12500, refNo: 'INV-0412' }, { voucherId: 7, lineNum: 2, ledgerId: 39, allocType: 4, amount: 2500, refNo: null }],
};
const JV = {
  rowNo: 1, voucherId: 2, voucherTypeId: 5, voucherTypeName: 'Journal', voucherNo: 'JV/0001', voucherDate: '2026-12-20', reference: null, narration: null,
  debit: 0, credit: 6500, balance: 178500,
  lines: [line(2, 1, 30, 'Advance to Contractors', 'D', 6000), line(2, 2, 28, 'Federal Bank', 'C', 6500, { ledgerKind: 2 }), line(2, 3, 5, 'Discount Allowed', 'D', 500, { lineNarration: 'Early payment' })],
  allocations: [],
};
const REPORT = {
  ledger: { ledgerId: 28, name: 'Federal Bank', groupName: 'Bank Accounts', nature: 1, isBillWise: false, creditDays: null, gstin: null, address: null, pin: null, mobile: null, isActive: true, customerId: null, ledgerKind: 2 },
  from: '2026-04-01', to: '2027-03-31', opening: 185000, debit: 15000, credit: 6500, closing: 193500, entries: 2, branchName: 'Koratty', overdue: null, hasMore: false,
  rows: [JV, RV],
};

describe('ledger report rules', () => {
  it('shows a balance with its side', () => {
    expect(balText(120000)).toBe('1,20,000.00 Dr');
    expect(balText(-21000)).toBe('21,000.00 Cr');
    expect(balText(0)).toBe('0.00');
  });

  it('names the other ledger, the rest as + n more, the cheque and the bills settled', () => {
    expect(particulars(RV, 28)).toEqual({ name: 'Mary Thomas Clinic', more: 0, info: 'Cheque 458812 · 21-12-2026 · Against INV-0412 12,500.00 · On account 2,500.00' });
    expect(particulars(JV, 28)).toEqual({ name: 'Advance to Contractors', more: 1, info: '' });
    // from the party's side: the bank, and the party's own bills
    expect(particulars(RV, 39).name).toBe('Federal Bank');
    expect(allocsText([{ voucherId: 1, lineNum: 2, ledgerId: 1, allocType: 3, amount: 4000, refNo: 'ADV/PV/0002' }])).toBe('Advance ADV/PV/0002 4,000.00');
  });

  it('Detailed lists the other lines; find matches number, ledger and amount', () => {
    expect(detailLines(JV, 28)).toEqual([
      { side: 'Dr', name: 'Advance to Contractors', amount: 6000, note: '' }, { side: 'Dr', name: 'Discount Allowed', amount: 500, note: 'Early payment' }]);
    expect(rowMatches(RV, 28, 'rv/0001')).toBe(true);
    expect(rowMatches(RV, 28, 'mary')).toBe(true);
    expect(rowMatches(RV, 28, '15,000')).toBe(true);
    expect(rowMatches(JV, 28, 'mary')).toBe(false);
  });

  it('a Contra takes only cash and bank; a new voucher is dated today inside the period, else its last day', () => {
    expect(typeTakes(6, 2)).toBe(true);
    expect(typeTakes(6, 1)).toBe(false);
    expect(typeTakes(4, 1)).toBe(true);
    expect(newVoucherDate({ from: '2026-04-01', to: '2027-03-31' }, '2026-12-21')).toBe('2026-12-21');
    expect(newVoucherDate({ from: '2025-04-01', to: '2026-03-31' }, '2026-12-21')).toBe('2026-03-31');
    expect(newVoucherDate({ from: '2026-04-01', to: '2027-03-31' }, '2026-12-21', '2026-12-20T00:00:00')).toBe('2026-12-20');
  });
});

describe('FinanceLedgerReportComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;
  const all = { view: true, create: true, edit: true, delete: true };

  const create = async (query = '?ledger=28&p=fy', rights: any = { ledgerReport: { view: true }, receipt: all, payment: all, journal: all, contra: all }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceLedgerReportComponent],
      providers: [provideRouter([{ path: '**', component: FinanceLedgerReportComponent }]), { provide: FinanceService, useValue: api }],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/finance/reports/ledger' + query);
    const fixture = TestBed.createComponent(FinanceLedgerReportComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance };
  };
  const key = (k: string, extra: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true, ...extra }); document.dispatchEvent(e); return e; };

  beforeEach(() => {
    api = {
      listLedgers: vi.fn(() => ok({ rows: [
        { ledgerId: 1, name: 'Cash', groupName: 'Cash-in-Hand', ledgerKind: 3, isActive: true },
        { ledgerId: 28, name: 'Federal Bank', groupName: 'Bank Accounts', ledgerKind: 2, isActive: true },
        { ledgerId: 39, name: 'Mary Thomas Clinic', groupName: 'Sundry Debtors', ledgerKind: 1, isActive: true },
      ], hasMore: false })),
      ledgerReport: vi.fn((q: any) => ok({ ...REPORT, ledger: { ...REPORT.ledger, ledgerId: q.ledgerId, ledgerKind: q.ledgerId === 39 ? 1 : 2 } })),
      ledgerBills: vi.fn(() => ok([])),
    };
  });

  it('opens the ledger in the URL with opening, rows, running balance and closing', async () => {
    const { fixture } = await create();
    const q = api.ledgerReport.mock.calls[0][0];
    expect(q).toEqual({ ledgerId: 28, from: expect.stringMatching(/-04-01$/), to: expect.stringMatching(/-03-31$/), skip: 0, take: 500 });
    const text = (fixture.nativeElement as HTMLElement).textContent!;
    expect(text).toContain('1,85,000.00 Dr');
    expect(text).toContain('RV/0001');
    expect(text).toContain('Mary Thomas Clinic');
    expect(text).toContain('1,93,500.00 Dr');
    expect(text).toContain('Koratty');
  });

  it('without View the report is not loaded', async () => {
    const { fixture } = await create('?ledger=28', { ledgerReport: { view: false } });
    expect(api.ledgerReport).not.toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('You do not have View on Finance › Ledger Report');
  });

  it('Enter opens the selected voucher to change, with the way back to the report', async () => {
    const { c, router } = await create();
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    c.cursor.set(1);
    expect(key('Enter').defaultPrevented).toBe(true);
    const [path, extras] = nav.mock.calls[0] as any[];
    expect(path).toEqual(['/finance/vouchers/receipt']);
    expect(extras.queryParams).toMatchObject({ open: 7, edit: 1, backName: 'Ledger: Federal Bank' });
    expect(extras.queryParams.back).toContain('/finance/reports/ledger?ledger=28');
  });

  it('without Edit the voucher opens to view only', async () => {
    const { c, router } = await create('?ledger=28&p=fy', { ledgerReport: { view: true }, receipt: { view: true, create: false, edit: false, delete: false } });
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    c.cursor.set(1);
    key('Enter');
    expect((nav.mock.calls[0] as any[])[1].queryParams.edit).toBeNull();
  });

  it('F5 makes a payment for this ledger, Alt+I one on the row\'s date, Alt+2 a copy; F4 Contra and F8 Sales are refused for what they cannot take', async () => {
    const { c, router } = await create();
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    expect(key('F5').defaultPrevented).toBe(true);
    expect((nav.mock.calls[0] as any[])[0]).toEqual(['/finance/vouchers/payment']);
    expect((nav.mock.calls[0] as any[])[1].queryParams).toMatchObject({ open: 'new', ledger: 28 });
    c.cursor.set(0);
    key('i', { altKey: true });
    expect((nav.mock.calls[1] as any[])[0]).toEqual(['/finance/vouchers/journal']);
    expect((nav.mock.calls[1] as any[])[1].queryParams.date).toBe('2026-12-20');
    key('2', { altKey: true });
    expect((nav.mock.calls[2] as any[])[1].queryParams).toMatchObject({ open: 'new', copy: 2 });
    const vouchers = () => nav.mock.calls.filter(x => String((x as any[])[0]?.[0] ?? '').startsWith('/finance/vouchers')).length;
    key('F8');
    expect(vouchers()).toBe(3);
    c.choose(39);
    key('F4');
    expect(vouchers()).toBe(3);
  });

  it('opened from the Trial Balance: the navy bar, Esc goes back there on this ledger; another site is never a way back', async () => {
    const { c, fixture, router } = await create('?ledger=28&p=fy&back=%2Ffinance%2Freports%2Ftrial-balance%3Fg%3D16&backName=Trial%20Balance');
    expect((fixture.nativeElement as HTMLElement).querySelector('.backbar')?.textContent).toContain('Trial Balance');
    const nav = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    expect(key('Escape').defaultPrevented).toBe(true);
    expect(router.serializeUrl(nav.mock.calls[0][0] as any)).toBe('/finance/reports/trial-balance?g=16&row=28');
    expect(c.backTo()?.name).toBe('Trial Balance');
    const other = await create('?ledger=28&p=fy&back=https%3A%2F%2Fexample.com');
    expect(other.c.backTo()).toBeNull();
  });

  it('back from a voucher, its row is selected and marked', async () => {
    const { c } = await create('?ledger=28&p=fy&mark=7');
    expect(c.cursor()).toBe(1);
    expect(c.marked()).toBe(7);
  });

  it('Alt+F5 shows the other lines and the narration; PgDn goes to the next ledger', async () => {
    const { c, fixture } = await create();
    key('F5', { altKey: true });
    fixture.detectChanges();
    expect(c.detailed()).toBe(true);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Dr Discount Allowed');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Cheque for March visits');
    c.onNext();
    expect(c.ledgerId()).toBe(39);
    expect(api.ledgerReport.mock.calls.at(-1)[0].ledgerId).toBe(39);
  });
});
