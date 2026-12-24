import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { financeBackTo } from '../finance-shell-component/finance-back';
import { FinanceGstRegisterComponent } from './finance-gst-register-component';
import { b2, docPage, gstMatches, gstMonthLines, smoney } from './gst-register-rules';

const T = (x: any = {}) => ({ invoices: 0, returns: 0, cancelled: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, total: 0, gst: 0, ...x });
const month = (ym: number, x: any = {}) => ({ ym, from: '', to: '', ...T(x) });

/** Koratty, December 2026: two invoices and a return against the second. */
const INV1 = { voucherId: 51, voucherTypeId: 1, voucherNo: 'INV/26-27/0001', voucherDate: '2026-12-24T00:00:00', status: 1, isReturn: false, partyLedgerId: 39, partyName: 'Mary Thomas Clinic',
  gstin: null, placeOfSupply: '32', partyRefNo: null, partyRefDate: null, isReverseCharge: false, against: null, taxable: 85200, cgst: 7668, sgst: 7668, igst: 0, cess: 0, total: 100536 };
const INV4 = { ...INV1, voucherId: 54, voucherNo: 'INV/26-27/0004', partyLedgerId: 40, partyName: 'Joseph Engineering Works', gstin: '33AAACJ4521K1ZT', placeOfSupply: '33',
  taxable: 2640, cgst: 0, sgst: 0, igst: 475.2, total: 3115 };
const CN6 = { ...INV4, voucherId: 68, voucherTypeId: 7, voucherNo: 'CN/0006', isReturn: true, against: 'INV/26-27/0004', taxable: -480, igst: -86.4, total: -566 };

const MONTHS = {
  side: 'S', from: '2026-04-01T00:00:00', to: '2027-03-31T00:00:00',
  months: [month(202604), month(202605), month(202611), month(202612, { invoices: 2, returns: 1, taxable: 87360, total: 103085 }), month(202701)],
  totals: T({ invoices: 2, returns: 1, taxable: 87360, total: 103085 }), series: [{ seriesId: 3, name: 'Main' }],
};
const ROWS = { side: 'S', from: '2026-12-01T00:00:00', to: '2026-12-31T00:00:00', allCount: 3, totals: T({ invoices: 2, returns: 1, taxable: 87360, total: 103085 }), rows: [INV1, INV4, CN6], hasMore: false };

describe('GST register rules', () => {
  it('runs of empty months are one line; a month with documents its own', () => {
    const lines = gstMonthLines(MONTHS.months as any);
    expect(lines.map(l => [l.name, l.empty])).toEqual([['April – November 2026', true], ['December 2026', false], ['January 2027', true]]);
    expect(gstMonthLines([month(202612), month(202701)] as any)[0].name).toBe('December 2026 – January 2027');
  });

  it('a return shows its minus sign; find matches number, party, GSTIN, against and amount; B2B / B2C', () => {
    expect(smoney(-566)).toBe('−566.00');
    expect(smoney(3115)).toBe('3,115.00');
    expect(smoney(null)).toBe('0.00');
    expect(gstMatches(CN6 as any, 'inv/26-27/0004')).toBe(true);
    expect(gstMatches(CN6 as any, '566.00')).toBe(true);
    expect(gstMatches(INV1 as any, 'mary')).toBe(true);
    expect(gstMatches(INV1 as any, '33AAAC')).toBe(false);
    expect(b2(INV1)).toBe('B2C');
    expect(b2(INV4)).toBe('B2B');
  });

  it('the page and right of each document; Back is taken only to a Finance page', () => {
    expect(docPage('sales', false)).toMatchObject({ path: '/finance/vouchers/sales-invoice', right: 'salesInvoice' });
    expect(docPage('sales', true)).toMatchObject({ path: '/finance/vouchers/sales-return', right: 'salesReturn' });
    expect(docPage('purchase', false)).toMatchObject({ path: '/finance/vouchers/purchase', right: 'purchase' });
    expect(docPage('purchase', true)).toMatchObject({ path: '/finance/vouchers/purchase-return', right: 'purchaseReturn' });
    expect(financeBackTo('/finance/reports/sales-register?m=202612&row=68', 'Sales Register: December 2026')).toEqual({ url: '/finance/reports/sales-register?m=202612&row=68', name: 'Sales Register: December 2026' });
    expect(financeBackTo('https://evil.example/x', 'x')).toBeNull();
    expect(financeBackTo('/admin', 'x')).toBeNull();
    expect(financeBackTo(null, null)).toBeNull();
    expect(financeBackTo('/finance/reports/sales-register', ' ')!.name).toBe('Report');
  });
});

describe('FinanceGstRegisterComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  const all = { view: true, create: true, edit: true, delete: true };
  let api: any;

  const create = async (query = '', rights: any = { salesRegister: { view: true }, salesInvoice: all, salesReturn: all }) => {
    api.me = () => ok({ userId: 1, isOwner: false, enabled: true, ...rights });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinanceGstRegisterComponent],
      providers: [provideRouter([{ path: '**', component: FinanceGstRegisterComponent }]), { provide: FinanceService, useValue: api }],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(`/finance/reports/sales-register${query}`);
    const fixture = TestBed.createComponent(FinanceGstRegisterComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    return { fixture, router, c: fixture.componentInstance, text: () => (fixture.nativeElement as HTMLElement).textContent! };
  };

  beforeEach(() => {
    api = { gstRegisterMonths: vi.fn(() => ok(MONTHS)), gstRegisterRows: vi.fn(() => ok(ROWS)) };
  });

  it('opens on the months of this FY, returns in, the cursor on the first month with documents', async () => {
    const { c, text } = await create();
    expect(api.gstRegisterMonths.mock.calls[0][0]).toBe('sales');
    expect(api.gstRegisterMonths.mock.calls[0][1]).toMatchObject({ returns: true, seriesId: null });
    expect(api.gstRegisterRows).not.toHaveBeenCalled();
    expect(c.selectedLine()!.name).toBe('December 2026');
    const t = text();
    expect(t).toContain('April – November 2026');
    expect(t).toContain('1,03,085.00');
  });

  it('a month lists its documents; the return is minus and says what it is against', async () => {
    const { c, fixture, text } = await create();
    c.openMonth(c.selectedLine());
    fixture.detectChanges();
    expect(api.gstRegisterRows.mock.calls[0][1]).toMatchObject({ from: '2026-12-01', to: '2026-12-31', cancelled: false, skip: 0 });
    const t = text();
    expect(t).toContain('CN/0006');
    expect(t).toContain('against INV/26-27/0004');
    expect(t).toContain('−566.00');
  });

  it('Show returns off and Show cancelled ask again', async () => {
    const { c } = await create('?m=202612');
    c.toggleReturns();
    expect(api.gstRegisterMonths.mock.calls.at(-1)[1].returns).toBe(false);
    c.toggleCancelled();
    expect(api.gstRegisterRows.mock.calls.at(-1)[1].cancelled).toBe(true);
  });

  it('Enter opens the document with a way back to this row; without its View right it is refused', async () => {
    const { c, router } = await create('?m=202612');
    const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    c.cursor.set(2);
    c.openDoc();
    const [path, extras] = nav.mock.calls.at(-1) as any[];
    expect(path).toEqual(['/finance/vouchers/sales-return']);
    expect(extras.queryParams.open).toBe(68);
    expect(extras.queryParams.back).toContain('row=68');
    expect(extras.queryParams.backName).toBe('Sales Register: December 2026');

    const b = await create('?m=202612', { salesRegister: { view: true }, salesInvoice: all });
    const nav2 = vi.spyOn(b.router, 'navigate').mockResolvedValue(true);
    b.c.cursor.set(2);
    b.c.openDoc();
    expect(nav2).not.toHaveBeenCalled();
  });

  it('coming back with row= puts the cursor on that document', async () => {
    const { c } = await create('?m=202612&row=68');
    expect(c.selected()!.voucherNo).toBe('CN/0006');
  });

  it('without View the register is not loaded', async () => {
    const { text } = await create('', { salesRegister: { view: false }, purchaseRegister: { view: true } });
    expect(api.gstRegisterMonths).not.toHaveBeenCalled();
    expect(text()).toContain('You do not have View on Finance › Sales Register');
  });

  it('one return is "1 return"', async () => {
    const { text } = await create('?m=202612');
    expect(text()).toContain('2 invoices, 1 return (net)');
    expect(text()).not.toContain('1 returns');
  });
});
