import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { dayAmount, dayLines, dayMatches, dayParticulars, dayRange, enteredText, typesText } from './daybook-rules';
import { FinanceDaybookComponent } from './finance-daybook-component';

const line = (voucherId: number, lineNum: number, ledgerId: number, ledgerName: string, drCr: 'D' | 'C', amount: number, extra: any = {}) =>
  ({ voucherId, lineNum, ledgerId, ledgerName, ledgerKind: 0, drCr, amount, lineNarration: null, instrumentType: null, instrumentNo: null, instrumentDate: null, ...extra });

/** Koratty, December: a rent journal on the 19th; a receipt by cheque and a cancelled payment on the 21st. */
const JV = {
  rowNo: 1, voucherId: 4, voucherTypeId: 5, voucherTypeName: 'Journal', voucherNo: 'JV/0003', voucherDate: '2026-12-19T00:00:00', reference: null,
  narration: 'Koratty shop rent for December', amount: 25000, status: 1, cancelReason: null, enteredBy: 'Anitha Varghese', enteredAt: '2026-12-19T10:12:00',
  mainLedgerId: 37, mainLedger: 'Rent Koratty', side: 'D', more: 0,
  lines: [line(4, 1, 37, 'Rent Koratty', 'D', 25000), line(4, 2, 28, 'Federal Bank', 'C', 25000, { ledgerKind: 2 })], allocations: [],
};
const RV = {
  rowNo: 2, voucherId: 7, voucherTypeId: 3, voucherTypeName: 'Receipt', voucherNo: 'RV/0001', voucherDate: '2026-12-21T00:00:00', reference: null,
  narration: 'Cheque for March visits', amount: 15000, status: 1, cancelReason: null, enteredBy: 'Leo Joseph', enteredAt: '2026-12-21T09:31:00',
  mainLedgerId: 39, mainLedger: 'Mary Thomas Clinic', side: 'C', more: 0,
  lines: [line(7, 1, 28, 'Federal Bank', 'D', 15000, { ledgerKind: 2, instrumentType: 1, instrumentNo: '458812', instrumentDate: '2026-12-21' }), line(7, 2, 39, 'Mary Thomas Clinic', 'C', 15000, { ledgerKind: 1 })],
  allocations: [{ voucherId: 7, lineNum: 2, ledgerId: 39, allocType: 1, amount: 12500, refNo: 'INV-0412' }, { voucherId: 7, lineNum: 2, ledgerId: 39, allocType: 4, amount: 2500, refNo: null }],
};
const PV = {
  rowNo: 3, voucherId: 12, voucherTypeId: 4, voucherTypeName: 'Payment', voucherNo: 'PV/0003', voucherDate: '2026-12-21T00:00:00', reference: null, narration: null,
  amount: 590, status: 3, cancelReason: 'Test entry', enteredBy: 'Leo Joseph', enteredAt: '2026-12-21T11:49:00',
  mainLedgerId: 41, mainLedger: 'Courier Charges', side: 'D', more: 0,
  lines: [line(12, 1, 28, 'Federal Bank', 'C', 590, { ledgerKind: 2 }), line(12, 2, 41, 'Courier Charges', 'D', 590)], allocations: [],
};
const DAYBOOK = (items: any[]) => ({
  from: '2026-12-01T00:00:00', to: '2026-12-31T00:00:00', branchName: 'Koratty', vouchers: 2, cancelled: 1, debit: 40000, credit: 40000, rows: items.length, hasMore: false,
  types: [{ voucherTypeId: 3, voucherTypeName: 'Receipt', vouchers: 1 }, { voucherTypeId: 5, voucherTypeName: 'Journal', vouchers: 1 }],
  days: [{ voucherDate: '2026-12-19T00:00:00', vouchers: 1, amount: 25000 }, { voucherDate: '2026-12-21T00:00:00', vouchers: 1, amount: 15000 }],
  items,
});

describe('daybook rules', () => {
  it('Particulars: the main ledger, the cheque and its bills; a receipt on the Credit side', () => {
    expect(dayParticulars(RV as any)).toEqual({ name: 'Mary Thomas Clinic', more: 0, info: 'Cheque 458812 · 21-12-2026 · Against INV-0412 12,500.00 · On account 2,500.00' });
    expect(dayAmount(RV as any)).toEqual({ debit: null, credit: 15000 });
    expect(dayAmount(JV as any)).toEqual({ debit: 25000, credit: null });
    expect(dayAmount(PV as any)).toEqual({ debit: null, credit: null });
  });

  it('Detailed lists every line with its bills; find matches number, any ledger, amount and narration', () => {
    expect(dayLines(RV as any)).toEqual([
      { side: 'Dr', name: 'Federal Bank', amount: 15000, bills: '', note: '' },
      { side: 'Cr', name: 'Mary Thomas Clinic', amount: 15000, bills: 'Against INV-0412 12,500.00 · On account 2,500.00', note: '' }]);
    expect(dayMatches(RV as any, 'rv/0001')).toBe(true);
    expect(dayMatches(RV as any, 'federal')).toBe(true);
    expect(dayMatches(RV as any, '15,000')).toBe(true);
    expect(dayMatches(JV as any, 'march')).toBe(false);
    expect(dayMatches(JV as any, 'rent for december')).toBe(true);
  });

  it('periods, the types line and who entered it when', () => {
    const today = new Date(2026, 11, 21);
    expect(dayRange('today', today, { from: '', to: '' })).toEqual({ from: '2026-12-21', to: '2026-12-21' });
    expect(dayRange('yesterday', today, { from: '', to: '' })).toEqual({ from: '2026-12-20', to: '2026-12-20' });
    expect(dayRange('yesterday', new Date(2027, 0, 1), { from: '', to: '' })).toEqual({ from: '2026-12-31', to: '2026-12-31' });
    expect(typesText(DAYBOOK([]))).toBe('Receipt 1 · Journal 1');
    expect(enteredText('2026-12-21T09:31:00', '2026-12-21')).toBe('09:31');
    expect(enteredText('2026-12-19T10:12:00', '2026-12-21')).toBe('19-12 10:12');
  });
});

describe('FinanceDaybookComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let api: any;
  const all = { view: true, create: true, edit: true, delete: true };

  const create = async (query = '?p=month', rights: any = { daybook: { view: true }, receipt: all, payment: all, journal: all, contra: all }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceDaybookComponent],
      providers: [provideRouter([{ path: '**', component: FinanceDaybookComponent }]), { provide: FinanceService, useValue: api }],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/finance/reports/daybook' + query);
    const fixture = TestBed.createComponent(FinanceDaybookComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance, text: () => (fixture.nativeElement as HTMLElement).textContent! };
  };
  const key = (k: string, extra: KeyboardEventInit = {}) => { const e = new KeyboardEvent('keydown', { key: k, cancelable: true, bubbles: true, ...extra }); document.dispatchEvent(e); return e; };
  const vouchers = (nav: any) => nav.mock.calls.filter((x: any[]) => String(x[0]?.[0] ?? '').startsWith('/finance/vouchers'));

  beforeEach(() => {
    api = { daybook: vi.fn((q: any) => ok(DAYBOOK(q.cancelled ? [JV, RV, PV] : [JV, RV]))) };
  });

  it('opens Today when the URL names no period', async () => {
    await create('');
    const q = api.daybook.mock.calls[0][0];
    expect(q.from).toBe(q.to);
    expect(q).toMatchObject({ types: [], cancelled: false, skip: 0, take: 500 });
  });

  it('lists the vouchers under their day, with the totals and the types', async () => {
    const { text } = await create();
    expect(api.daybook.mock.calls[0][0].from).toMatch(/-01$/);
    const t = text();
    expect(t).toContain('19-12-2026 · Saturday · 1 voucher');
    expect(t).toContain('JV/0003');
    expect(t).toContain('Mary Thomas Clinic');
    expect(t).toContain('40,000.00');
    expect(t).toContain('Receipt 1 · Journal 1');
    expect(t).toContain('Koratty');
    expect(t).not.toContain('PV/0003');
  });

  it('a type filter and Show cancelled ask again; the cancelled voucher is greyed with its reason', async () => {
    const { c, fixture, text } = await create();
    c.toggleType(3);
    expect(api.daybook.mock.calls.at(-1)[0].types).toEqual([3]);
    c.toggleType(null);
    expect(api.daybook.mock.calls.at(-1)[0].types).toEqual([]);
    c.toggleCancelled();
    fixture.detectChanges();
    expect(api.daybook.mock.calls.at(-1)[0].cancelled).toBe(true);
    expect(text()).toContain('Cancelled · Test entry');
    expect((fixture.nativeElement as HTMLElement).querySelector('.r.cxl')).not.toBeNull();
  });

  it('without View the Daybook is not loaded', async () => {
    const { text } = await create('?p=month', { daybook: { view: false } });
    expect(api.daybook).not.toHaveBeenCalled();
    expect(text()).toContain('You do not have View on Finance › Daybook');
  });

  it('Enter opens the voucher to change with the way back; a cancelled one only to view and Alt+D refuses it', async () => {
    const { c, router } = await create('?p=month&c=1');
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    c.cursor.set(1);
    expect(key('Enter').defaultPrevented).toBe(true);
    const [path, extras] = vouchers(nav)[0];
    expect(path).toEqual(['/finance/vouchers/receipt']);
    expect(extras.queryParams).toMatchObject({ open: 7, edit: 1, backName: 'Daybook: 01-12-2026 – 31-12-2026' });
    expect(extras.queryParams.back).toContain('/finance/reports/daybook?p=month');
    c.cursor.set(2);
    key('Enter');
    expect(vouchers(nav)[1][1].queryParams.edit).toBeNull();
    key('d', { altKey: true });
    c.cancelSelected();
    expect(vouchers(nav).length).toBe(2);
  });

  it('F5 a payment on the last day, Alt+I one of the row\'s type on its date, Alt+2 a copy; F8 Sales is refused', async () => {
    const { c, router } = await create('?p=range&from=2026-12-01&to=2026-12-10');
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    key('F5');
    expect(vouchers(nav)[0][0]).toEqual(['/finance/vouchers/payment']);
    expect(vouchers(nav)[0][1].queryParams).toMatchObject({ open: 'new', date: '2026-12-10' });
    c.cursor.set(0);
    key('i', { altKey: true });
    expect(vouchers(nav)[1][0]).toEqual(['/finance/vouchers/journal']);
    expect(vouchers(nav)[1][1].queryParams.date).toBe('2026-12-19');
    key('2', { altKey: true });
    expect(vouchers(nav)[2][1].queryParams).toMatchObject({ open: 'new', copy: 4 });
    key('F8');
    expect(vouchers(nav).length).toBe(3);
  });

  it('F2 shows another day; back from a voucher its row is selected; Alt+F5 shows the lines', async () => {
    const { c, fixture, text } = await create('?p=month&mark=7');
    expect(c.cursor()).toBe(1);
    key('F5', { altKey: true });
    fixture.detectChanges();
    expect(text()).toContain('On account 2,500.00');
    expect(text()).toContain('Cheque for March visits');
    key('F2');
    expect(c.period()).toBe('range');
    expect(api.daybook.mock.calls.at(-1)[0]).toMatchObject({ from: '2026-12-21', to: '2026-12-21' });
  });
});
