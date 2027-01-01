import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { NEVER, of, throwError } from 'rxjs';
import { AuthService } from '../../Auth/auth-service';
import { FinanceService } from '../../Services/finance-service';
import { FinanceGatewayComponent } from './finance-gateway-component';
import { alertsOf, entryKeys, partsOf, typeText, voucherPage } from './gateway-rules';

const V = { view: true, create: true, edit: true, delete: true };
const ALL: any = { userId: 1, isOwner: true, enabled: true, cashBank: V, outstanding: V, openings: V, recurring: V, stockAnalysis: V, batchExpiry: V, stockValue: V, stockSummary: V, daybook: V,
  salesInvoice: V, receipt: V, payment: V, purchase: V, journal: V, contra: V, salesReturn: V };
const CLERK: any = { userId: 2, isOwner: false, enabled: true, salesInvoice: V, receipt: V };
const none = { count: 0, amount: 0, first: null, days: 0 };
const DUES = { on: '2027-01-01', receive: 718400, receiveOverdue: 205300, pay: 462915, payOverdue: 0, customersLate: { count: 7, amount: 205300, first: '2026-11-20', days: 42 }, suppliersLate: none, suppliersSoon: none };
const MONEY = { on: '2027-01-01', branchName: 'Koratty', cash: 62349, cashLedgers: 2, bank: -841220.5, bankLedgers: 1, belowZero: [{ ledgerId: 11, name: 'Counter Cash', balance: -3250, lowest: -4000, first: '2026-12-29' }] };
const voucher = (x: any = {}) => ({ voucherId: 9, voucherTypeId: 3, typeName: 'Receipt', voucherNo: 'RV/0009', voucherDate: '2027-01-01', amount: 5000, status: 1, withItems: false, name: 'ABC Hospital', createdBy: 'Nisha Varghese', createdAt: '2020-01-01T10:42:00', ...x });
const today = new Date(2027, 0, 1);

describe('gateway rules', () => {
  const one = (d: any) => { const a = alertsOf(d, today); expect(a.length).toBe(1); return [a[0].level, a[0].badge, a[0].title, a[0].sub, a[0].path, a[0].query ?? null]; };
  it('tells each warning in words and where it is corrected', () => {
    expect(one({ money: MONEY })).toEqual(['bad', '!', 'Counter Cash is below zero', '−3,250.00 now, first on 29-12-2026', '/finance/reports/cash-bank', { l: 11 }]);
    expect(one({ money: { ...MONEY, belowZero: [{ ...MONEY.belowZero[0], balance: 10 }] } }).slice(0, 4)).toEqual(['warn', '!', 'Counter Cash went below zero', 'Lowest −4,000.00, first on 29-12-2026']);
    expect(one({ openings: { difference: 12500 } }).slice(2, 4)).toEqual(['Opening balances do not agree', 'Debit is more by 12,500.00']);
    expect(one({ openings: { difference: -1 } })[3]).toBe('Credit is more by 1.00');
    expect(one({ approvals: { forMe: 5, forMeAmount: 1000, oldest: '2026-12-29T10:00:00', sentBack: 2 } }).slice(1, 4)).toEqual(['5', '5 vouchers wait for your approval', '1,000.00, oldest 3 days; all your branches']);
    expect(one({ approvals: { forMe: 0, sentBack: 1 } }).slice(2)).toEqual(['1 voucher was sent back', 'To be corrected by the person who entered it', '/finance/audit/approvals', { s: 2 }]);
    expect(one({ dues: DUES }).slice(1)).toEqual(['7', '7 customer bills are overdue', '2,05,300.00, oldest 42 days', '/finance/reports/outstanding', { v: 'b', od: 1 }]);
    const soon = { count: 2, amount: 560, first: '2027-01-03', days: 2 }, late = { count: 1, amount: 40, first: '2026-12-30', days: 2 };
    expect(one({ dues: { ...DUES, customersLate: none, suppliersSoon: soon, suppliersLate: late } }).slice(2, 4)).toEqual(['2 supplier bills to pay in 7 days', '560.00, first on 03-01-2027; 1 more overdue, 40.00']);
    expect(one({ dues: { ...DUES, customersLate: none, suppliersSoon: { ...soon, count: 1, days: 0 } } }).slice(2, 4)).toEqual(['1 supplier bill to pay in 7 days', '560.00, first today']);
    expect(one({ dues: { ...DUES, customersLate: none, suppliersLate: late } }).slice(2)).toEqual(['1 supplier bill is overdue', '40.00, oldest 2 days', '/finance/reports/outstanding', { s: 'C', v: 'b', od: 1 }]);
    expect(one({ recurring: { count: 2, name: 'Rent', amount: 15000, first: '2027-01-01' } }).slice(2, 4)).toEqual(['2 recurring vouchers are due', 'Rent, 15,000.00 and 1 more']);
    expect(one({ reorder: { count: 1, name: 'Relay' } }).slice(2, 4)).toEqual(['1 item to buy', 'Below the reorder level: Relay']);
    expect(one({ batches: { soon: 3, expired: 1, days: 30 } })).toEqual(['warn', '3', '3 batches expire in 30 days', '1 more in stock expired already', '/finance/reports/batches', { soon: 30, c: 'soon' }]);
    expect(one({ batches: { soon: 0, expired: 1, days: 30 } }).slice(2)).toEqual(['1 batch in stock has expired', 'Not to be sold', '/finance/reports/batches', { soon: 30, c: 'expired' }]);
    expect(one({ 'stock-cost': { items: 4 } })[3]).toBe('4 items; stock value and profit may still change');
  });
  it('says nothing when all is well, and puts the serious first', () => {
    expect(alertsOf({ money: { ...MONEY, belowZero: [] }, openings: { difference: 0 }, batches: { soon: 0, expired: 0, days: 30 }, reorder: { count: 0, name: null } }, today)).toEqual([]);
    expect(alertsOf({ 'stock-cost': { items: 1 }, dues: DUES, openings: { difference: 5 } }, today).map(a => a.level)).toEqual(['bad', 'warn', 'info']);
  });
  it('gives each person only what they have the right for', () => {
    expect(partsOf(CLERK)).toEqual(['approvals', 'recent']);
    expect(partsOf(ALL).length).toBe(9);
    expect(partsOf({ ...CLERK, stockValue: V })).not.toContain('stock-cost');
    expect(entryKeys(ALL).map(k => k.key)).toEqual(['F8', 'F6', 'F5', 'F9', 'F7', 'F4']);
    expect(entryKeys({ ...CLERK, receipt: { ...V, create: false } }).map(k => k.name)).toEqual(['Sales Invoice']);
  });
  it('opens a voucher on its own page: a credit note with items is a Sales Return', () => {
    expect(voucherPage({ voucherTypeId: 7, withItems: true }, ALL)).toEqual({ path: '/finance/vouchers/sales-return', param: 'open' });
    expect(voucherPage({ voucherTypeId: 7, withItems: false }, ALL)).toBeNull();      // no right for Credit Note
    expect(voucherPage({ voucherTypeId: 3, withItems: false }, ALL)!.path).toBe('/finance/vouchers/receipt');
    expect([typeText(voucher({ voucherTypeId: 7, withItems: true, typeName: 'Credit Note' })), typeText(voucher())]).toEqual(['Sales Return', 'Receipt']);
  });
});

describe('FinanceGatewayComponent', () => {
  const ok = (data: any) => of({ success: true, message: '', data });
  let me: any, parts: Record<string, any>, api: any;
  beforeEach(() => {
    me = ALL;
    parts = { money: ok(MONEY), dues: ok(DUES), openings: ok({ difference: 0 }), recurring: ok({ count: 0 }), reorder: ok({ count: 0 }), batches: ok({ soon: 0, expired: 0, days: 30 }), 'stock-cost': ok({ items: 0 }), recent: ok([voucher(), voucher({ voucherId: 8, status: 3 })]) };
    api = { me: () => ok(me), gateway: vi.fn((p: string) => parts[p]), approvals: vi.fn(() => ok({ counts: { forMe: 0, sentBack: 0 } })) };
  });
  const create = async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceGatewayComponent], providers: [provideRouter([]), { provide: FinanceService, useValue: api }, { provide: AuthService, useValue: { selectedLocationName: () => 'Koratty' } }] });
    const f = TestBed.createComponent(FinanceGatewayComponent);
    f.detectChanges(); await f.whenStable(); f.detectChanges();
    return f;
  };
  const text = (f: any, s: string) => [...(f.nativeElement as HTMLElement).querySelectorAll(s)].map(e => e.textContent!.replace(/\s+/g, ' ').trim());

  it('shows the figures, the warnings, the keys and the last vouchers', async () => {
    const f = await create();
    expect(text(f, '.fig .card')).toEqual(['Cash in hand62,349.002 cash ledgers', 'Bank−8,41,220.501 account', 'To receive7,18,400.002,05,300.00 overdue', 'To pay4,62,915.00nothing overdue']);
    expect([...f.nativeElement.querySelectorAll('.fig a')].map((a: any) => a.getAttribute('href'))).toEqual(['/finance/reports/cash-bank', '/finance/reports/cash-bank', '/finance/reports/outstanding', '/finance/reports/outstanding?s=C']);
    expect(text(f, '.attn .hd span')).toEqual(['2']);
    expect(text(f, '.al b')).toEqual(['Counter Cash is below zero', '7 customer bills are overdue']);
    expect(text(f, '.vk a').length).toBe(6);
    expect(text(f, '.tb-chips')[0]).toContain('Koratty · ');
    expect(text(f, '.rv')[1]).toContain('Cancelled');
    const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    (f.nativeElement.querySelector('.rv') as HTMLButtonElement).click();
    expect(go).toHaveBeenCalledWith(['/finance/vouchers/receipt'], { queryParams: { open: 9, back: '/finance/gateway', backName: 'Gateway' } });
  });
  it('a billing clerk gets no figure and nothing of a report is asked', async () => {
    me = CLERK;
    const f = await create();
    expect(api.gateway.mock.calls.map((c: any) => c[0])).toEqual(['recent']);
    expect(text(f, '.fig')).toEqual([]);
    expect(text(f, '.vk a')).toEqual(['Sales InvoiceF8', 'ReceiptF6']);
    expect(text(f, '.attn .msg')).toEqual(['Nothing needs attention today.']);
  });
  it('one part that fails or is slow leaves the rest, and is never taken for "nothing"', async () => {
    parts['money'] = ok({ ...MONEY, belowZero: [] }); parts['dues'] = throwError(() => new Error('x')); parts['reorder'] = NEVER;
    const f = await create();
    expect(text(f, '.fig .card').slice(1)).toEqual(['Bank−8,41,220.501 account', 'To receive—could not be read', 'To pay—could not be read']);
    expect(text(f, '.attn .msg')).toEqual(['Could not check: To receive and to pay. Try again', 'Checking…']);
    parts['dues'] = ok({ ...DUES, customersLate: none });
    (f.nativeElement.querySelector('.attn .msg button') as HTMLButtonElement).click(); f.detectChanges();
    expect(text(f, '.attn .msg')).toEqual(['Checking…']);
    expect(text(f, '.fig .card')[2]).toContain('7,18,400.00');
  });
  it('asks nothing while Finance is off, and sends the owner to the settings', async () => {
    me = { ...ALL, enabled: false };
    let f = await create();
    expect(api.gateway).not.toHaveBeenCalled();
    expect(text(f, '.offn a')).toEqual(['Finance Settings']);
    me = { ...CLERK, enabled: false };
    f = await create();
    expect(text(f, '.offn')[0]).toContain('The owner switches it on');
  });
});
